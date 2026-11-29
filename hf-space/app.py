"""FreshEye - Fish Freshness Detection API with V1/V2 model support

Developed with TRAE IDE during the TRAE AI Creativity Competition.
Social Service Track · Author: 祈雨柒
"""
import os
import sys
import io
import json
import base64
import logging
import asyncio
import hashlib
import time
import threading
from collections import OrderedDict
from datetime import datetime
from contextlib import asynccontextmanager, contextmanager
from typing import Optional, Tuple, Dict, Any, Callable, Iterator

import torch
import torch.nn as nn
import torch.nn.functional as F
from torchvision import transforms
from torchvision.models import efficientnet_b0, EfficientNet_B0_Weights
from PIL import Image, UnidentifiedImageError
# 与 MAX_IMAGE_DIM(4096) 保持自洽：4096x4096=16,777,216 为上限，
# 避免出现"文档允许 4096x4096，实际却被炸弹阈值拦截"的矛盾。
Image.MAX_IMAGE_PIXELS = 4096 * 4096
import numpy as np
from fastapi import FastAPI, File, UploadFile, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from pydantic import BaseModel
import uvicorn
import cv2

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from src.fishfreshnet_v2_model import FishFreshNetV2

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

HEATMAP_JPEG_QUALITY = 85
PREDICTION_CACHE_TTL = 1800  # 30 分钟：鱼眼新鲜度是确定性结果，同一张图结果不变
CACHE_MAX_SIZE = 128
CORS_MAX_AGE = 600
MAX_IMAGE_DIM = 4096

APP_DIR = os.path.dirname(os.path.abspath(__file__))
_v1_model_path_candidates = ["src/storage/fishfreshnet_v1.pth"]
_v2_model_path_candidates = ["src/storage/fishfreshnet_v2.pth"]
_VALID_MODEL_VERSIONS = {"v1", "v2"}


def _resolve_model_path(env_var: str, candidates: list) -> str:
    env_val = os.getenv(env_var, "").strip()
    if env_val:
        env_path = os.path.expanduser(env_val)
        if not os.path.isabs(env_path):
            env_path = os.path.join(APP_DIR, env_path)
        if os.path.exists(env_path):
            return env_path
    for p in candidates:
        candidate_path = p if os.path.isabs(p) else os.path.join(APP_DIR, p)
        if os.path.exists(candidate_path):
            return candidate_path
    return os.path.join(APP_DIR, candidates[0])


V1_MODEL_PATH = _resolve_model_path("V1_MODEL_PATH", _v1_model_path_candidates)
V2_MODEL_PATH = _resolve_model_path("V2_MODEL_PATH", _v2_model_path_candidates)
_weight_revisions: Dict[str, Optional[str]] = {"v1": None, "v2": None}


def _deployment_revision() -> str:
    value = os.getenv("FRESHEYE_REVISION", "").strip()
    return value if 0 < len(value) <= 80 and value.isascii() and all(c.isalnum() or c in "-_." for c in value) else "unknown"


def _set_prediction_revision(response: Response, version: str) -> None:
    response.headers["X-FreshEye-Revision"] = _deployment_revision()
    fingerprint = _weight_revisions.get(version)
    if fingerprint:
        response.headers["X-FreshEye-Weights-SHA256"] = fingerprint


def _weight_sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _env_int(name: str, default: int) -> int:
    """安全解析整数型环境变量，非法值回退默认，避免启动崩溃。"""
    try:
        return int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        logger.warning(f"环境变量 {name} 解析失败，使用默认值 {default}")
        return default


MAX_IMAGE_MB = _env_int("FISHFRESHNET_MAX_IMAGE_MB", 25)
MAX_IMAGE_BYTES = MAX_IMAGE_MB * 1024 * 1024


class ChannelAttention(nn.Module):
    def __init__(self, channels: int, ratio: int = 16) -> None:
        super().__init__()
        hidden_channels = max(1, channels // ratio)
        self.avg_pool = nn.AdaptiveAvgPool2d(1)
        self.max_pool = nn.AdaptiveMaxPool2d(1)
        self.fc1 = nn.Conv2d(channels, hidden_channels, kernel_size=1, bias=False)
        self.relu = nn.ReLU(inplace=True)
        self.fc2 = nn.Conv2d(hidden_channels, channels, kernel_size=1, bias=False)
        self.sigmoid = nn.Sigmoid()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        avg_out = self.fc2(self.relu(self.fc1(self.avg_pool(x))))
        max_out = self.fc2(self.relu(self.fc1(self.max_pool(x))))
        return self.sigmoid(avg_out + max_out)


class SpatialAttention(nn.Module):
    def __init__(self, kernel_size: int = 7) -> None:
        super().__init__()
        padding = 3 if kernel_size == 7 else 1
        self.conv = nn.Conv2d(2, 1, kernel_size, padding=padding, bias=False)
        self.sigmoid = nn.Sigmoid()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        avg_out = torch.mean(x, dim=1, keepdim=True)
        max_out, _ = torch.max(x, dim=1, keepdim=True)
        attention = torch.cat([avg_out, max_out], dim=1)
        return self.sigmoid(self.conv(attention))


class CBAM(nn.Module):
    def __init__(self, channels: int, ratio: int = 16, kernel_size: int = 7) -> None:
        super().__init__()
        self.channel_attention = ChannelAttention(channels, ratio)
        self.spatial_attention = SpatialAttention(kernel_size)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        x = x * self.channel_attention(x)
        return x * self.spatial_attention(x)


class FishFreshNetV1(nn.Module):
    def __init__(self, num_classes: int = 3, dropout: float = 0.5, pretrained: bool = False) -> None:
        super().__init__()
        if pretrained:
            backbone = efficientnet_b0(weights=EfficientNet_B0_Weights.IMAGENET1K_V1)
        else:
            backbone = efficientnet_b0(weights=None)
        self.features = backbone.features
        self.attention = CBAM(channels=1280)
        self.pool = nn.AdaptiveAvgPool2d((1, 1))
        self.classifier = nn.Sequential(
            nn.Dropout(p=dropout),
            nn.Linear(1280, num_classes),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        features = self.features(x)
        features = self.attention(features)
        features = self.pool(features)
        features = torch.flatten(features, 1)
        return self.classifier(features)


def _load_state_dict_strict(
    model: nn.Module,
    checkpoint_path: str,
    dev: str,
    key_aliases: Optional[Dict[str, str]] = None,
) -> nn.Module:
    try:
        checkpoint = torch.load(checkpoint_path, map_location=dev, weights_only=True)
    except Exception as exc:
        raise RuntimeError(f"Failed to load weights from {checkpoint_path}: {exc}") from exc
    if isinstance(checkpoint, dict):
        for key in ["model", "state_dict", "model_state_dict"]:
            if key in checkpoint:
                checkpoint = checkpoint[key]
                break
    if key_aliases:
        checkpoint = OrderedDict(
            (key_aliases.get(key, key), value)
            for key, value in checkpoint.items()
        )
    model.load_state_dict(checkpoint, strict=True)
    for parameter in model.parameters():
        parameter.requires_grad_(False)
    model.eval()
    model.to(dev)
    return model


def load_v1_model(dev: str) -> FishFreshNetV1:
    model = FishFreshNetV1(num_classes=3, pretrained=False)
    # 早期 V1 权重使用 att.ca / att.sa 命名；当前模型类采用更清晰的
    # attention.channel_attention / spatial_attention。两者结构完全一致，
    # 只映射键名后继续严格加载，避免 V1 因命名差异被误判为不可用。
    aliases = {
        "att.ca.fc1.weight": "attention.channel_attention.fc1.weight",
        "att.ca.fc2.weight": "attention.channel_attention.fc2.weight",
        "att.sa.conv.weight": "attention.spatial_attention.conv.weight",
    }
    return _load_state_dict_strict(model, V1_MODEL_PATH, dev, key_aliases=aliases)


def load_v2_model(dev: str) -> FishFreshNetV2:
    model = FishFreshNetV2(num_classes=3, pretrained=False)
    return _load_state_dict_strict(model, V2_MODEL_PATH, dev)


preprocess = transforms.Compose([
    transforms.Resize((224, 224)),
    transforms.ToTensor(),
    transforms.Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225])
])

FRESHNESS_LABELS: Dict[int, str] = {0: "高度新鲜", 1: "新鲜", 2: "不新鲜"}
FRESHNESS_DESCRIPTIONS: Dict[int, str] = {
    0: "鱼眼清澈明亮，角膜透明，瞳孔清晰，表面有光泽",
    1: "鱼眼基本清澈，角膜略有浑浊，瞳孔可见，表面光泽减弱",
    2: "鱼眼浑浊，角膜不透明，瞳孔模糊，表面无光泽"
}


class PredictionResult(BaseModel):
    freshness_level: str
    freshness_label: int
    confidence_score: float
    all_probabilities: dict
    description: str
    timestamp: str
    model_version: str


class GradCAMResult(BaseModel):
    heatmap_image: str
    prediction: PredictionResult


v1_model: Optional[nn.Module] = None
v2_model: Optional[nn.Module] = None
device: Optional[str] = None
# One lifespan and event loop per worker. Publish the model and fingerprint together.
_v1_load_task: Optional[asyncio.Task] = None
_v1_retry_at = 0.0
V1_RETRY_COOLDOWN_SECONDS = 15
# 模型推理锁：Grad-CAM 依赖模块级 forward/backward hook，
# 并发推理会触发彼此已注册的 hook 导致特征/梯度串扰，故所有模型前向统一串行。
_inference_lock = threading.Lock()
_cache_lock = threading.Lock()


class _TTLCache:
    def __init__(self, maxsize: int = CACHE_MAX_SIZE, ttl: float = PREDICTION_CACHE_TTL):
        self._cache: "OrderedDict[str, Tuple[float, Any]]" = OrderedDict()
        self._maxsize = maxsize
        self._ttl = ttl

    def get(self, key: str) -> Optional[Any]:
        with _cache_lock:
            entry = self._cache.get(key)
            if entry is None:
                return None
            ts, val = entry
            if time.monotonic() - ts > self._ttl:
                del self._cache[key]
                return None
            self._cache.move_to_end(key)
            return val

    def set(self, key: str, val: Any) -> None:
        with _cache_lock:
            self._cache[key] = (time.monotonic(), val)
            self._cache.move_to_end(key)
            while len(self._cache) > self._maxsize:
                self._cache.popitem(last=False)

    def __len__(self) -> int:
        with _cache_lock:
            return len(self._cache)

    def clear(self) -> None:
        with _cache_lock:
            self._cache.clear()


_prediction_cache = _TTLCache()
_gradcam_cache = _TTLCache()


class _RateLimiter:
    """滑动窗口速率限制器（单实例内存版，适用于 HF Spaces 单副本部署）。

    - 桶数量有上限（_max_buckets），超过时淘汰最久未活动条目，防止伪造 IP 造成内存 DoS。
    - check() 每次调用顺带清理过期时间戳，保持桶内数据量受控。
    """

    def __init__(self, max_requests: int = 15, window_seconds: int = 60, max_buckets: int = 10000):
        self._max = max_requests
        self._window = window_seconds
        self._max_buckets = max_buckets
        self._buckets: "dict[str, list[float]]" = {}
        self._last_activity: "dict[str, float]" = {}
        self._lock = threading.Lock()

    def check(self, client_id: str) -> bool:
        now = time.monotonic()
        with self._lock:
            cutoff = now - self._window
            timestamps = self._buckets.get(client_id, [])
            timestamps = [t for t in timestamps if t > cutoff]
            if len(timestamps) >= self._max:
                self._buckets[client_id] = timestamps
                self._last_activity[client_id] = now
                return False
            # 桶数量超限时，淘汰最久未活动条目
            if client_id not in self._buckets and len(self._buckets) >= self._max_buckets:
                if self._last_activity:
                    oldest = min(self._last_activity, key=self._last_activity.get)
                    self._buckets.pop(oldest, None)
                    self._last_activity.pop(oldest, None)
            timestamps.append(now)
            self._buckets[client_id] = timestamps
            self._last_activity[client_id] = now
            return True


class _Metrics:
    """运行时指标统计，用于 /health 端点运维监控。"""

    def __init__(self):
        self._lock = threading.Lock()
        self.total_requests = 0
        self.cache_hits = 0
        self.total_inference_ms = 0.0
        self.inference_count = 0

    def record_request(self, inference_ms: float = 0.0, cache_hit: bool = False):
        with self._lock:
            self.total_requests += 1
            if cache_hit:
                self.cache_hits += 1
            if inference_ms > 0:
                self.total_inference_ms += inference_ms
                self.inference_count += 1

    def snapshot(self) -> dict:
        with self._lock:
            avg_ms = (self.total_inference_ms / self.inference_count) if self.inference_count else 0.0
            hit_rate = (self.cache_hits / self.total_requests) if self.total_requests else 0.0
            return {
                "total_requests": self.total_requests,
                "cache_hits": self.cache_hits,
                "cache_hit_rate": round(hit_rate, 4),
                "avg_inference_ms": round(avg_ms, 1),
                "inference_count": self.inference_count,
            }


_rate_limiter = _RateLimiter(max_requests=15, window_seconds=60)
_metrics = _Metrics()


def _cache_key(data: bytes, model_version: str) -> str:
    h = hashlib.blake2b(data, digest_size=16)
    return f"{h.hexdigest()}:{model_version}"


def _warmup_model(model: nn.Module, dev: str) -> None:
    dummy = torch.randn(1, 3, 224, 224, device=dev)
    with torch.no_grad():
        _ = model(dummy)
    if dev == "cuda":
        torch.cuda.synchronize()


def _prepare_model(
    loader: Callable[[str], nn.Module], weight_path: str, dev: str
) -> Tuple[nn.Module, str]:
    model = loader(dev)
    _warmup_model(model, dev)
    return model, _weight_sha256(weight_path)


async def _load_v1_once(dev: str) -> None:
    global v1_model, _v1_retry_at
    try:
        model, fingerprint = await asyncio.to_thread(_prepare_model, load_v1_model, V1_MODEL_PATH, dev)
    except Exception as exc:
        _v1_retry_at = time.monotonic() + V1_RETRY_COOLDOWN_SECONDS
        logger.warning("FishFreshNetV1 load failed: %s", exc)
    else:
        v1_model = model
        _weight_revisions["v1"] = fingerprint
        _v1_retry_at = 0.0
        logger.info("FishFreshNetV1 ready")


def _v1_status() -> str:
    if v1_model is not None:
        return "ready"
    if _v1_load_task is not None and not _v1_load_task.done():
        return "loading"
    if device is None or time.monotonic() < _v1_retry_at or not os.path.isfile(V1_MODEL_PATH):
        return "unavailable"
    return "on_demand"


@asynccontextmanager
async def lifespan(app: FastAPI):
    global v1_model, v2_model, device, _v1_load_task, _v1_retry_at

    device = "cuda" if torch.cuda.is_available() else "cpu"
    v1_model = v2_model = None
    _v1_load_task = None
    _v1_retry_at = 0.0
    _prediction_cache.clear()
    _gradcam_cache.clear()
    _weight_revisions.update(v1=None, v2=None)
    logger.info("Device: %s", device)

    try:
        v2_model, _weight_revisions["v2"] = await asyncio.to_thread(
            _prepare_model, load_v2_model, V2_MODEL_PATH, device
        )
    except Exception as exc:
        logger.warning("FishFreshNetV2 initialization failed: %s", exc)
    else:
        logger.info("FishFreshNetV2 ready")

    try:
        yield
    finally:
        if _v1_load_task is not None and not _v1_load_task.done():
            await asyncio.shield(_v1_load_task)


app = FastAPI(title="FreshEye API", version="2.0.0", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)

_cors_env = os.getenv("CORS_ORIGINS", "").strip()
if _cors_env == "*":
    _cors_origins = ["*"]
elif _cors_env:
    _cors_origins = [o.strip() for o in _cors_env.split(",") if o.strip()]
else:
    _cors_origins = [
        "https://fresheye.yance.me",
        "https://yance777.github.io",
        "https://yance77777.github.io",
        "http://localhost:8080",
        "http://localhost:3000",
        "http://127.0.0.1:8080",
        "http://127.0.0.1:3000",
    ]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
    expose_headers=["X-FreshEye-Cache", "X-FreshEye-Error", "X-FreshEye-Revision", "X-FreshEye-Weights-SHA256"],
    max_age=CORS_MAX_AGE,
)


@app.middleware("http")
async def log_prediction_request(request: Request, call_next):
    if request.url.path not in ("/predict", "/predict_with_gradcam"):
        return await call_next(request)
    started = time.monotonic()
    try:
        response = await call_next(request)
    except Exception:
        logger.info(json.dumps({"event": "prediction_request", "endpoint": request.url.path,
                                "outcome": "server_error", "status_code": 500,
                                "duration_ms": round((time.monotonic() - started) * 1000, 1)}))
        raise
    status = response.status_code
    outcome = "success" if status < 400 else "client_error" if status < 500 else "server_error"
    logger.info(json.dumps({"event": "prediction_request", "endpoint": request.url.path,
                            "outcome": outcome, "status_code": status,
                            "error_category": response.headers.get("X-FreshEye-Error"),
                            "cache": response.headers.get("X-FreshEye-Cache"),
                            "duration_ms": round((time.monotonic() - started) * 1000, 1)}))
    return response


class HealthCheckFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            msg = record.getMessage()
            if "/health" in msg and ("200" in msg or "GET /health" in msg):
                return False
        except Exception:
            pass
        return True


for _uvicorn_logger_name in ("uvicorn.access",):
    _ulog = logging.getLogger(_uvicorn_logger_name)
    _ulog.addFilter(HealthCheckFilter())


def _validate_model_version(model_version: str) -> str:
    if model_version not in _VALID_MODEL_VERSIONS:
        raise HTTPException(status_code=422, detail=f"无效的模型版本 '{model_version}'，请使用 v1 或 v2")
    return model_version


def _log_inference(endpoint: str, version: str, label: str, confidence: float,
                    duration_ms: float, cache_hit: bool, extra: Optional[Dict] = None) -> None:
    """结构化日志：单行 JSON，便于后续聚合分析模型线上表现。"""
    payload = {
        "event": "inference",
        "endpoint": endpoint,
        "model_version": version,
        "label": label,
        "confidence": round(confidence, 4),
        "duration_ms": round(duration_ms, 1),
        "cache_hit": cache_hit,
        "timestamp": datetime.now().isoformat(),
    }
    if extra:
        payload.update(extra)
    logger.info(json.dumps(payload, ensure_ascii=False))


async def get_model(version: str) -> nn.Module:
    global _v1_load_task
    if version == "v1":
        status = _v1_status()
        if status == "on_demand" and device is not None:
            _v1_load_task = asyncio.create_task(_load_v1_once(device))
        if status in {"on_demand", "loading"} and _v1_load_task is not None:
            # Cancelling a single request must not discard work shared by other callers.
            await asyncio.shield(_v1_load_task)
        model = v1_model
    else:
        model = v2_model
    if model is None:
        alternative = "V2" if version == "v1" else "V1"
        raise HTTPException(
            status_code=503,
            detail=f"FishFreshNet{version.upper()} 当前不可用，请改用 {alternative} 或稍后重试",
            headers={"X-FreshEye-Error": "model_unavailable"},
        )
    return model


def overlay_heatmap(original_image: np.ndarray, heatmap: np.ndarray, alpha: float = 0.4) -> np.ndarray:
    if original_image.shape[:2] != (224, 224):
        original_image = np.array(Image.fromarray(original_image).resize((224, 224)))
    heatmap_colored = cv2.applyColorMap(np.uint8(np.clip(heatmap, 0, 1) * 255), cv2.COLORMAP_JET)
    heatmap_colored = cv2.cvtColor(heatmap_colored, cv2.COLOR_BGR2RGB)
    overlay = cv2.addWeighted(original_image, 1 - alpha, heatmap_colored, alpha, 0)
    return overlay


def _build_prediction_result(probs: torch.Tensor, predicted: torch.Tensor,
                              confidence: torch.Tensor, model_version_str: str) -> PredictionResult:
    label_idx = int(predicted.item())
    all_probs = probs[0].detach().cpu().numpy()
    return PredictionResult(
        freshness_level=FRESHNESS_LABELS[label_idx],
        freshness_label=label_idx,
        confidence_score=round(float(confidence.item()), 4),
        all_probabilities={FRESHNESS_LABELS[i]: float(all_probs[i]) for i in range(3)},
        description=FRESHNESS_DESCRIPTIONS[label_idx],
        timestamp=datetime.now().isoformat(),
        model_version=model_version_str
    )


def _acquire_inference_lock() -> Tuple[float, float]:
    started = time.monotonic()
    acquired = _inference_lock.acquire(timeout=30)
    entered = time.monotonic()
    if not acquired:
        logger.info(json.dumps({"event": "inference_lock", "outcome": "queue_busy",
                                "queue_wait_ms": round((entered - started) * 1000, 1)}))
        raise HTTPException(status_code=503, detail="模型推理队列繁忙，请稍后重试", headers={"X-FreshEye-Error": "queue_busy"})
    return started, entered


def _release_inference_lock(started: float, entered: float) -> None:
    elapsed = time.monotonic()
    _inference_lock.release()
    logger.info(json.dumps({"event": "inference_lock", "outcome": "released",
                            "queue_wait_ms": round((entered - started) * 1000, 1),
                            "locked_work_ms": round((elapsed - entered) * 1000, 1)}))


def predict_image_with_model(image: Image.Image, model: nn.Module,
                              model_version_str: str, current_device: str) -> PredictionResult:
    input_tensor = preprocess(image).unsqueeze(0).to(current_device)
    lock_started, lock_entered = _acquire_inference_lock()
    try:
        with torch.no_grad():
            outputs = model(input_tensor)
            probs = F.softmax(outputs, dim=1)
            confidence, predicted = torch.max(probs, 1)
    finally:
        _release_inference_lock(lock_started, lock_entered)
    return _build_prediction_result(probs, predicted, confidence, model_version_str)


def load_image_from_bytes(data: bytes) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(data))
        # 尺寸预校验：仅解析文件头即可获得宽高，无需完整解码，避免内存浪费
        w, h = img.size
        if w > MAX_IMAGE_DIM or h > MAX_IMAGE_DIM:
            raise HTTPException(status_code=400, detail=f"图片尺寸过大，最大允许 {MAX_IMAGE_DIM}x{MAX_IMAGE_DIM} 像素")
        img.load()
        return img.convert("RGB")
    except Image.DecompressionBombError as exc:
        raise HTTPException(status_code=400, detail="图片像素数过大，请压缩后重试") from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail="图片损坏或格式无效，请上传有效的 JPG/PNG/WebP 图片") from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail="无法解析图片文件") from exc


ALLOWED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}


def _is_webp_signature(data: bytes) -> bool:
    # WebP 容器为 RIFF 格式，但 RIFF 也可能承载 WAV/AVI 等文件，
    # 需精确校验第 8-12 字节的 "WEBP" 标识，避免误放行非 WebP 的 RIFF 文件。
    return len(data) >= 12 and data.startswith(b"RIFF") and data[8:12] == b"WEBP"


def validate_image_format(file: UploadFile, data: bytes) -> None:
    ct = (file.content_type or "").lower()
    if ct and ct not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(status_code=400, detail="图片格式不支持，请上传 JPG/PNG/WebP")
    is_jpeg = data.startswith(b"\xff\xd8\xff")
    is_png = data.startswith(b"\x89PNG\r\n\x1a\n")
    if not (is_jpeg or is_png or _is_webp_signature(data)):
        raise HTTPException(status_code=400, detail="图片内容与格式不匹配")


async def read_limited_upload(file: UploadFile) -> bytes:
    if file.size is not None and file.size > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail=f"图片过大，最大允许 {MAX_IMAGE_MB}MB")
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail=f"图片过大，最大允许 {MAX_IMAGE_MB}MB")
    validate_image_format(file, data)
    return data


@contextmanager
def _gradcam_hooks(model: nn.Module) -> Iterator[Tuple[list, list]]:
    gradients_list: list = []
    feature_maps_list: list = []

    def save_grad(module: nn.Module, grad_input: tuple, grad_output: tuple) -> None:
        gradients_list.append(grad_output[0])

    def save_fmap(module: nn.Module, module_input: tuple, module_output: torch.Tensor) -> None:
        feature_maps_list.append(module_output)

    last_conv = model.features[-1]
    hook_grad = last_conv.register_full_backward_hook(save_grad)
    hook_fwd = last_conv.register_forward_hook(save_fmap)
    try:
        yield gradients_list, feature_maps_list
    finally:
        hook_grad.remove()
        hook_fwd.remove()


def _compute_cam_vectorized(gradients: torch.Tensor, feature_maps: torch.Tensor) -> np.ndarray:
    pooled = gradients.mean(dim=[0, 2, 3])
    cam = torch.einsum("c,chw->hw", pooled, feature_maps[0])
    cam = F.relu(cam)
    cam = cam - cam.min()
    cam_max = cam.max()
    if cam_max > 1e-8:
        cam = cam / cam_max
    else:
        cam = torch.zeros_like(cam)
    cam = F.interpolate(
        cam.unsqueeze(0).unsqueeze(0),
        size=(224, 224),
        mode="bilinear",
        align_corners=False,
    ).squeeze()
    return cam.detach().cpu().numpy()


def _encode_heatmap(overlay: np.ndarray) -> str:
    buf = io.BytesIO()
    Image.fromarray(overlay).save(buf, format="JPEG", quality=HEATMAP_JPEG_QUALITY, optimize=True)
    return base64.b64encode(buf.getvalue()).decode()


def _predict_and_gradcam_sync(image: Image.Image, model: nn.Module,
                               model_version_str: str, current_device: str) -> Tuple[PredictionResult, str]:
    # 整个 Grad-CAM 流程（hook 注册、前向、反向）必须在推理锁内执行，
    # 否则并发请求会触发彼此注册的模块级 hook，导致热力图数据串扰。
    lock_started, lock_entered = _acquire_inference_lock()
    try:
        input_tensor = preprocess(image).unsqueeze(0).to(current_device)
        model.eval()

        with _gradcam_hooks(model) as (gradients_list, feature_maps_list):
            input_tensor_gc = input_tensor.requires_grad_(True)
            try:
                with torch.enable_grad():
                    outputs = model(input_tensor_gc)
                    probs = F.softmax(outputs, dim=1)
                    confidence, predicted = torch.max(probs, 1)
                    label_idx = int(predicted.item())
                    torch.autograd.grad(outputs[0, label_idx], input_tensor_gc)
            except Exception as exc:
                logger.warning(f"前向/反向传播失败，降级为纯预测: {exc}")
                with torch.no_grad():
                    outputs = model(input_tensor)
                    probs = F.softmax(outputs, dim=1)
                    confidence, predicted = torch.max(probs, 1)
                prediction = _build_prediction_result(probs, predicted, confidence, model_version_str)
                return prediction, ""

        prediction = _build_prediction_result(probs, predicted, confidence, model_version_str)

        if not gradients_list or not feature_maps_list:
            return prediction, ""
        try:
            heatmap = _compute_cam_vectorized(gradients_list[0], feature_maps_list[0].detach())
            if not np.isfinite(heatmap).all() or not np.any(heatmap > 0):
                return prediction, ""
            original = np.array(image.resize((224, 224)))
            overlay = overlay_heatmap(original, heatmap)
            return prediction, _encode_heatmap(overlay)
        except Exception as exc:
            logger.warning(f"Grad-CAM 生成失败，返回纯预测: {exc}")
            return prediction, ""
    finally:
        _release_inference_lock(lock_started, lock_entered)


@app.get("/")
async def root():
    return {
        "status": "online",
        "service": "FreshEye",
        "v1_available": v1_model is not None,
        "v2_available": v2_model is not None,
        "device": device,
        "timestamp": datetime.now().isoformat()
    }


@app.get("/health")
async def health():
    models = {"v1": _v1_status(), "v2": "ready" if v2_model is not None else "unavailable"}
    if models["v2"] == "ready":
        readiness = "degraded" if models["v1"] == "unavailable" else "ready"
    else:
        readiness = "unavailable" if models["v1"] == "unavailable" else "degraded"
    return {
        "status": "ok",
        "service": "FreshEye",
        "readiness": readiness,
        "models": {name: {"status": status,
                          "weights_sha256": _weight_revisions[name] if status == "ready" else None}
                   for name, status in models.items()},
        "revision": _deployment_revision(),
        "v1_loaded": v1_model is not None,
        "v2_loaded": v2_model is not None,
        "device": device,
        "cuda_available": torch.cuda.is_available(),
        "prediction_cache_size": len(_prediction_cache),
        "gradcam_cache_size": len(_gradcam_cache),
        "metrics": _metrics.snapshot(),
        "timestamp": datetime.now().isoformat(),
    }


def _check_rate_limit(request: Request):
    # 防绕过：客户端标识 = 连接 IP + X-Forwarded-For 最后一个转发地址。
    # HF Space 等反向代理会把真实客户端 IP *追加*到 XFF 末尾，而攻击者自填的
    # 伪造 XFF 只会出现在前面的位置——取末位 + 连接 IP 组合，攻击者无法仅靠伪造
    # XFF 头改变标识，从而规避按真实客户端的限流。
    connect_ip = request.client.host if request.client else "unknown"
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        forwarded_ips = [p.strip() for p in forwarded.split(",") if p.strip()]
        xff_last = forwarded_ips[-1] if forwarded_ips else "none"
    else:
        xff_last = "none"
    client_id = f"{connect_ip}|{xff_last}"
    if not _rate_limiter.check(client_id):
        raise HTTPException(status_code=429, detail="请求过于频繁，请稍后重试（每分钟限 15 次）", headers={"X-FreshEye-Error": "rate_limited"})


@app.post("/predict", response_model=PredictionResult)
async def predict_freshness(
    request: Request,
    response: Response,
    file: UploadFile = File(...),
    model_version: str = Query("v2", description="Model version: v1 or v2")
):
    _check_rate_limit(request)
    try:
        version_str = _validate_model_version(model_version)
        # Preserve V2 availability errors. V1 can load only after a valid image is decoded.
        model = await get_model(version_str) if version_str == "v2" else v1_model
        data = await read_limited_upload(file)
        key = _cache_key(data, version_str)
        cached = _prediction_cache.get(key)
        if cached is not None and model is not None:
            _set_prediction_revision(response, version_str)
            response.headers["X-FreshEye-Cache"] = "hit"
            _log_inference("/predict", version_str, cached.freshness_level,
                           cached.confidence_score, 0.0, cache_hit=True)
            _metrics.record_request(cache_hit=True)
            return cached
        t0 = time.monotonic()
        image = await asyncio.to_thread(load_image_from_bytes, data)
        if model is None:
            model = await get_model(version_str)
        _set_prediction_revision(response, version_str)
        result = await asyncio.to_thread(predict_image_with_model, image, model, version_str, device)
        duration_ms = (time.monotonic() - t0) * 1000
        _prediction_cache.set(key, result)
        response.headers["X-FreshEye-Cache"] = "miss"
        _log_inference("/predict", version_str, result.freshness_level,
                       result.confidence_score, duration_ms, cache_hit=False)
        _metrics.record_request(inference_ms=duration_ms)
        return result
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("predict failed")
        raise HTTPException(status_code=500, detail="图片预测失败，请稍后重试") from exc


@app.post("/predict_with_gradcam", response_model=GradCAMResult)
async def predict_with_gradcam(
    request: Request,
    response: Response,
    file: UploadFile = File(...),
    model_version: str = Query("v2", description="Model version: v1 or v2")
):
    _check_rate_limit(request)
    try:
        version_str = _validate_model_version(model_version)
        # Preserve V2 availability errors. V1 can load only after a valid image is decoded.
        model = await get_model(version_str) if version_str == "v2" else v1_model
        data = await read_limited_upload(file)
        key = _cache_key(data, version_str)
        cached = _gradcam_cache.get(key)
        if cached is not None and model is not None:
            _set_prediction_revision(response, version_str)
            response.headers["X-FreshEye-Cache"] = "hit"
            _log_inference("/predict_with_gradcam", version_str, cached.prediction.freshness_level,
                           cached.prediction.confidence_score, 0.0, cache_hit=True)
            _metrics.record_request(cache_hit=True)
            return cached
        t0 = time.monotonic()
        image = await asyncio.to_thread(load_image_from_bytes, data)
        if model is None:
            model = await get_model(version_str)
        _set_prediction_revision(response, version_str)
        prediction, heatmap_b64 = await asyncio.to_thread(
            _predict_and_gradcam_sync, image, model, version_str, device
        )
        duration_ms = (time.monotonic() - t0) * 1000
        result = GradCAMResult(heatmap_image=heatmap_b64, prediction=prediction)
        _gradcam_cache.set(key, result)
        response.headers["X-FreshEye-Cache"] = "miss"
        _log_inference("/predict_with_gradcam", version_str, prediction.freshness_level,
                       prediction.confidence_score, duration_ms, cache_hit=False)
        _metrics.record_request(inference_ms=duration_ms)
        return result
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("predict_with_gradcam failed")
        raise HTTPException(status_code=500, detail="图片预测失败，请稍后重试") from exc


if __name__ == "__main__":
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    port = int(os.getenv("PORT", "8000"))
    uvicorn.run(app, host="0.0.0.0", port=port, log_level="info")
