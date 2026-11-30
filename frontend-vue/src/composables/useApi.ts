// 鲜眸 FreshEye · API 调用 composable
// 封装健康检查与 /predict_with_gradcam 推理请求，含 AbortController 超时控制。
import { API_BASE_URL, API_TIMEOUT } from '@/config'
import type { GradCAMResult } from '@/types'
import { hasPredictionScores, normalizePrediction } from '@/utils/prediction'

/** 自定义 API 错误，附带可读的错误码便于上层 i18n 提示 */
export class ApiError extends Error {
  readonly code: 'timeout' | 'cancelled' | 'network' | 'server' | 'format' | 'size' | 'rate_limit' | 'unavailable' | 'queue_busy'
  readonly retryHint?: 'gateway' | 'timeout'

  constructor(code: ApiError['code'], message: string, retryHint?: ApiError['retryHint']) {
    super(message)
    this.code = code
    this.retryHint = retryHint
    this.name = 'ApiError'
  }
}

/** 创建一个带超时的 AbortController */
function createTimeoutController(timeout = API_TIMEOUT): {
  controller: AbortController
  timer: number
} {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeout)
  return { controller, timer }
}

/** 判断响应是否正常，否则抛出对应 ApiError */
async function handleResponse(res: Response): Promise<unknown> {
  if (res.status === 413) throw new ApiError('size', '图片过大')
  if (res.status === 429) throw new ApiError('rate_limit', '请求过于频繁')
  if ([502, 503, 504].includes(res.status)) {
    const reason = res.headers?.get('X-FreshEye-Error')
    if (reason === 'queue_busy') throw new ApiError('queue_busy', '模型推理队列繁忙')
    const retryHint = !reason || reason === 'cold_start' ? 'gateway' : undefined
    throw new ApiError('unavailable', '模型服务暂时不可用', retryHint)
  }
  if (res.status === 400 || res.status === 415 || res.status === 422) {
    throw new ApiError('format', '图片格式或识别模式不支持')
  }
  if (!res.ok) throw new ApiError('server', `AI服务暂时不可用 (${res.status})`)
  try {
    return await res.json()
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError('server', '无法读取识别结果')
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

export type ModelReadiness = 'ready' | 'on_demand' | 'loading' | 'unavailable' | 'unknown'
export interface ServiceReadiness {
  online: boolean
  v1: ModelReadiness
  v2: ModelReadiness
  waking?: true
}

interface StartupRecovery {
  initialReadiness: ServiceReadiness | null
  onWaking?: (waking: boolean) => void
  onReadiness?: (readiness: ServiceReadiness) => void
}

const HEALTH_TIMEOUT = 5000
const STARTUP_BUDGET = 75_000
const WAKE_DELAYS = [600, 1400, 3000] as const
const UNKNOWN_READINESS = { online: false, v1: 'unknown', v2: 'unknown' } as const

function ensureActive(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ApiError('cancelled', '已取消分析')
}

function waitForWake(delay: number, signal?: AbortSignal): Promise<void> {
  ensureActive(signal)
  return new Promise((resolve, reject) => {
    const abort = (): void => {
      window.clearTimeout(timer)
      reject(new ApiError('cancelled', '已取消分析'))
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, delay)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

export function useApi() {
  async function checkModelReadiness(signal?: AbortSignal, timeout = HEALTH_TIMEOUT): Promise<ServiceReadiness> {
    if (signal?.aborted) return UNKNOWN_READINESS
    const { controller, timer } = createTimeoutController(timeout)
    const cancel = () => controller.abort()
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      const res = await fetch(`${API_BASE_URL}/health`, {
        method: 'GET', cache: 'no-store', signal: controller.signal
      })
      if (!res.ok) {
        if (res.status === 503 && !res.headers?.get('X-FreshEye-Error')) {
          return { ...UNKNOWN_READINESS, waking: true }
        }
        return UNKNOWN_READINESS
      }
      const payload: unknown = await res.json()
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return UNKNOWN_READINESS
      const data = asRecord(payload)
      const models = asRecord(data.models)
      const modelStatus = (name: 'v1' | 'v2'): ModelReadiness => {
        const status = asRecord(models[name]).status
        if (status === 'ready' || status === 'on_demand' || status === 'loading' || status === 'unavailable') return status
        // Old health responses only report whether each specific model is loaded.
        const legacy = data[`${name}_loaded`]
        return legacy === true ? 'ready' : legacy === false ? 'unavailable' : 'unknown'
      }
      return { online: true, v1: modelStatus('v1'), v2: modelStatus('v2') }
    } catch {
      return UNKNOWN_READINESS
    } finally {
      signal?.removeEventListener('abort', cancel)
      window.clearTimeout(timer)
    }
  }

  async function checkApiHealth(): Promise<boolean> {
    return (await checkModelReadiness()).online
  }

  /**
   * 调用 /predict_with_gradcam 接口进行鱼眼新鲜度分析
   * @param file 图片文件
   * @param modelVersion 模型版本：'v1' 经典版 / 'v2' 高精度版
   * @returns { prediction, heatmap_image }
   */
  async function predictOnce(
    file: File,
    modelVersion: 'v1' | 'v2' = 'v2',
    signal?: AbortSignal,
    timeout = API_TIMEOUT
  ): Promise<GradCAMResult> {
    ensureActive(signal)
    const { controller, timer } = createTimeoutController(timeout)
    const abortFromCaller = (): void => controller.abort()
    signal?.addEventListener('abort', abortFromCaller, { once: true })
    try {
      const formData = new FormData()
      formData.append('file', file)

      // 后端 FastAPI 按原版契约从 query 参数读取模型版本，不能只放在 multipart 表单里。
      const query = new URLSearchParams({ model_version: modelVersion })
      const requestedAt = new Date().toISOString()
      const res = await fetch(`${API_BASE_URL}/predict_with_gradcam?${query.toString()}`, {
        method: 'POST',
        body: formData,
        signal: controller.signal
      })

      const raw = asRecord(await handleResponse(res))

      // 适配后端返回结构：prediction 字段 + heatmap_image 字段
      const scores = { ...raw, ...asRecord(raw.prediction) }
      if (!hasPredictionScores(scores)) throw new ApiError('server', '识别结果缺少有效的置信度或分类概率')
      const prediction = normalizePrediction(scores, modelVersion, '')

      const candidate = raw.heatmap_image ?? raw.heatmap
      let heatmap = typeof candidate === 'string' ? candidate.trim() : ''
      // 补全 data URI 前缀
      if (heatmap && !heatmap.startsWith('data:')) {
        heatmap = `data:image/jpeg;base64,${heatmap}`
      }

      const cache = res.headers?.get('X-FreshEye-Cache')
      const hash = res.headers?.get('X-FreshEye-Weights-SHA256') || ''
      const revision = res.headers?.get('X-FreshEye-Revision') || ''
      return { prediction, heatmap_image: heatmap, provenance: {
        requestedAt,
        resultCreatedAt: typeof scores.timestamp === 'string' ? scores.timestamp : '',
        cacheStatus: cache === 'hit' || cache === 'miss' ? cache : 'unknown',
        serviceRevision: revision === 'unknown' ? '' : revision,
        weightsSha256: /^[a-f0-9]{64}$/i.test(hash) ? hash : ''
      } }
    } catch (err) {
      ensureActive(signal)
      if (err instanceof ApiError) throw err
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw new ApiError('timeout', '请求超时，请重试', 'timeout')
      }
      throw new ApiError('network', '网络错误，请检查连接')
    } finally {
      signal?.removeEventListener('abort', abortFromCaller)
      window.clearTimeout(timer)
    }
  }

  async function callPredictApi(
    file: File,
    model: 'v1' | 'v2' = 'v2',
    signal?: AbortSignal,
    recovery?: StartupRecovery
  ): Promise<GradCAMResult> {
    const started = Date.now()
    const previous = recovery?.initialReadiness
    try {
      return await predictOnce(file, model, signal, previous?.online === false ? 15_000 : API_TIMEOUT)
    } catch (error) {
      if (!recovery || !(error instanceof ApiError) || !error.retryHint || previous?.[model] === 'unavailable') throw error
      if (error.retryHint === 'timeout' && previous?.online) throw error

      const remaining = () => STARTUP_BUDGET - (Date.now() - started)
      const probe = async () => {
        ensureActive(signal)
        const status = await checkModelReadiness(signal, Math.min(HEALTH_TIMEOUT, remaining()))
        ensureActive(signal)
        recovery.onReadiness?.(status)
        return status
      }
      if (remaining() <= 0) throw error
      let status = await probe()
      const wasOffline = previous?.online === false || !status.online
      if (!wasOffline && (previous?.online || error.retryHint === 'timeout')) throw error
      if (status[model] === 'unavailable') throw error

      recovery.onWaking?.(true)
      try {
        for (const delay of WAKE_DELAYS) {
          if (remaining() < delay + 3000) break
          await waitForWake(delay, signal)
          if (status[model] !== 'ready' && status[model] !== 'on_demand') status = await probe()
          if (status[model] === 'unavailable') break
          if (status[model] === 'ready' || status[model] === 'on_demand') break
        }
      } finally {
        recovery.onWaking?.(false)
      }
      if ((status[model] !== 'ready' && status[model] !== 'on_demand') || remaining() < 3000) throw error
      return predictOnce(file, model, signal, Math.min(API_TIMEOUT, remaining()))
    }
  }

  return { checkApiHealth, checkModelReadiness, callPredictApi }
}
