---
title: FreshEye
emoji: 🐟
colorFrom: blue
colorTo: indigo
sdk: docker
app_file: app.py
pinned: false
---

# FreshEye API

基于鱼眼图像的水产品新鲜度智能评估 API 服务。

> 🏆 使用 TRAE IDE 开发 · TRAE AI 创造力大赛 · 社会服务赛道 · 作者：祈雨柒

## 端点

- `GET /` - 服务状态
- `GET /health` - 健康检查
- `POST /predict` - 预测新鲜度（上传文件）
- `POST /predict_with_gradcam` - 预测 + Grad-CAM 热力图

## 模型

- FishFreshNetV1（经典版）
- FishFreshNetV2（推荐，默认）

## 就绪、版本和兼容性

`GET /health` 的 `status: ok` 表示进程可响应。启动只加载和预热 V2。V1 权重存在时，`models.v1.status` 为 `on_demand`，首次有效 V1 请求从任一推理端点触发同一次加载。加载期间状态为 `loading`，完成后为 `ready`，并公布权重文件的 SHA-256。加载失败时返回带 `X-FreshEye-Error: model_unavailable` 的 503，在 15 秒冷却后才允许下一次有效请求重试。缺少 V1 权重时状态为 `unavailable`。

`readiness: ready` 表示 V2 已就绪，V1 已就绪、可按需加载或正在加载。仅部分模型可用时为 `degraded`，都不可用时为 `unavailable`。若 V2 初始化失败，有 V1 权重时仍可显式选择 V1。旧的 `v1_loaded`、`v2_loaded` 仅在各模型实际就绪后为 `true`。Space 平台可能在应用以外返回休眠或启动中的 503。

`revision` 由部署者设置的 `FRESHEYE_REVISION` 提供，未设置时为 `unknown`；它是部署声明，不是容器自证的 Git 提交。将 `hf-space/` 从指定 GitHub 提交部署到 Space 时，记录源提交、Space 提交及权重文件 SHA-256，在 Space 的环境变量中将 `FRESHEYE_REVISION` 设置为对应的完整 GitHub SHA，完成部署后核对 `/health` 的声明和权重指纹。不要将凭据写入版本字段或仓库。Space 发布及环境变量修改须按单独授权执行。

预测 JSON 的已有字段不变。成功响应头 `X-FreshEye-Cache` 为 `hit` 或 `miss`，`X-FreshEye-Revision` 为部署者声明的源版本，`X-FreshEye-Weights-SHA256` 为本次运行加载的权重指纹；应用启动重新加载模型时清空两个缓存。缓存命中时预测中的时间戳仍是该缓存结果首次创建时间，不是本次请求时间。应用返回的错误可用 `X-FreshEye-Error` 区分 `model_unavailable`、`queue_busy` 与 `rate_limited`；平台代理生成的 503 可能没有该头，客户端应视为状态未知。这些头均通过 CORS 暴露。Grad-CAM 失败时仍可返回预测，`heatmap_image` 为空字符串。

`prediction_request` JSON 日志记录状态、分类、缓存状态和服务端总耗时，不记录上传文件名或图像。`inference_lock` 分别记录等待推理锁的时间和持锁工作时间；持锁时间可能包括预处理和热力图生成，不能视为纯模型前向耗时。已有 `metrics.avg_inference_ms` 是整个工作线程调用时间，包含排队和图像处理。缓存命中不会产生推理锁日志。
