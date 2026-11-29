// 鲜眸 FreshEye · 历史记录 composable
// localStorage 持久化，最多 50 条，缩略图自动压缩。
import { ref } from 'vue'
import { FAVORITES_KEY, HISTORY_KEY, LEGACY_FAVORITES_KEYS, LEGACY_HISTORY_KEYS, MAX_HISTORY } from '@/config'
import type { HistoryRecord, PredictionResult, RequestProvenance } from '@/types'
import { normalizePrediction } from '@/utils/prediction'

/** 全局共享的历史记录列表 */
const history = ref<HistoryRecord[]>([])
const storageError = ref(false)
const legacyCleanupFailed = ref(false)
let storedHistory: string | null = null

export interface DeletedHistoryRecord {
  record: HistoryRecord
  previousIds: string[]
  nextIds: string[]
}

type ClearOutcome = 'cleared' | 'legacy-cleanup-failed' | 'scope-changed' | 'cancelled' | 'failed'
type RestoreOutcome = 'restored' | 'already-present' | 'invalidated' | 'full' | 'failed'

/** 从 localStorage 读取历史记录 */
function loadHistory(): { records: unknown[]; legacy: boolean } {
  for (const key of [HISTORY_KEY, ...LEGACY_HISTORY_KEYS]) {
    try {
      const raw = localStorage.getItem(key)
      if (key === HISTORY_KEY) storedHistory = raw
      if (!raw) continue
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed) && (key === HISTORY_KEY || parsed.length > 0)) {
        return { records: parsed, legacy: key !== HISTORY_KEY }
      }
    } catch {
      // 当前键损坏时继续读取兼容键，避免旧记录被遮蔽。
      storageError.value = true
    }
  }
  return { records: [], legacy: false }
}

function loadFavoriteIds(): Set<string> {
  const ids = new Set<string>()
  for (const key of [FAVORITES_KEY, ...LEGACY_FAVORITES_KEYS]) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) parsed.forEach((id) => ids.add(String(id)))
    } catch {
      // 某个兼容键损坏时继续读取其他收藏键。
      storageError.value = true
    }
  }
  return ids
}

/** 写入 localStorage */
function saveHistory(list: HistoryRecord[]): boolean {
  try {
    const serialized = JSON.stringify(list)
    localStorage.setItem(HISTORY_KEY, serialized)
    storedHistory = serialized
    storageError.value = false
    return true
  } catch {
    storageError.value = true
    return false
  }
}

function removeLegacyCopies(): boolean {
  let removed = true
  for (const key of [...LEGACY_HISTORY_KEYS, FAVORITES_KEY, ...LEGACY_FAVORITES_KEYS]) {
    try { localStorage.removeItem(key) }
    catch { removed = false }
  }
  legacyCleanupFailed.value = !removed
  return removed
}

function commitHistory(list: HistoryRecord[]): boolean {
  if (!saveHistory(list)) return false
  history.value = list
  return true
}

function normalizeRecords(records: unknown[], legacy: boolean): HistoryRecord[] {
  const favoriteIds = loadFavoriteIds()
  return records.map((record) => normalizeRecord(record, favoriteIds, legacy))
    .filter((record): record is HistoryRecord => record !== null)
    .slice(0, MAX_HISTORY)
}

function refreshStoredHistory(): boolean {
  try {
    const raw = localStorage.getItem(HISTORY_KEY)
    if (raw === storedHistory) return true
    const records: unknown = raw === null ? [] : JSON.parse(raw)
    if (!Array.isArray(records)) {
      storageError.value = true
      return false
    }
    history.value = normalizeRecords(records, false)
    storedHistory = raw
    return true
  } catch {
    storageError.value = true
    return false
  }
}

/** Serialize cooperating tabs where Web Locks are available. Always reread before changing data. */
async function updateHistory<Result>(failure: Result, update: (changed: boolean) => Result): Promise<Result> {
  function execute(): Result {
    const previousStorage = storedHistory
    return refreshStoredHistory() ? update(storedHistory !== previousStorage) : failure
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return await navigator.locks.request(HISTORY_KEY, execute)
    }
    return execute()
  } catch {
    storageError.value = true
    return failure
  }
}

/** 兼容旧版 HTML 前端写入的历史记录字段，避免迁移后历史记录“消失”。 */
function normalizeRecord(raw: unknown, favoriteIds: Set<string>, legacy: boolean): HistoryRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const source = raw as Record<string, unknown>
  const nestedPrediction = source.prediction && typeof source.prediction === 'object'
    ? source.prediction as Record<string, unknown>
    : {}
  const rawLabel = nestedPrediction.freshness_label ?? nestedPrediction.freshnessLabel ?? source.freshnessLabel
  const hasPrediction = Boolean(source.prediction) || 'freshnessLevel' in source || 'freshnessLabel' in source || 'confidenceScore' in source || 'probabilityValues' in source
  const prediction: PredictionResult | undefined = hasPrediction
    ? normalizePrediction({
        freshness_level: nestedPrediction.freshness_level ?? nestedPrediction.freshnessLevel ?? source.freshnessLevel ?? rawLabel,
        freshness_label: rawLabel,
        confidence_score: nestedPrediction.confidence_score ?? nestedPrediction.confidenceScore ?? source.confidenceScore,
        all_probabilities: nestedPrediction.all_probabilities ?? nestedPrediction.probabilityValues ?? source.probabilityValues ?? source.probabilities,
        description: nestedPrediction.description ?? source.description,
        model_version: nestedPrediction.model_version ?? nestedPrediction.modelVersion ?? source.modelVersion,
        // Older migrations could copy the history save time into the prediction.
        timestamp: nestedPrediction.timestamp === source.timestamp ? '' : nestedPrediction.timestamp
      }, 'v2', '')
    : undefined
  const recordedModel = nestedPrediction.model_version ?? nestedPrediction.modelVersion ?? source.modelVersion
  if (prediction && (typeof recordedModel !== 'string' || !recordedModel.trim())) prediction.model_version = ''
  const data = source.data ?? source.thumbnail
  if ((!data || typeof data !== 'string') && !prediction) return null
  const rawDuration = source.duration ?? source.processingTime
  const duration = typeof rawDuration === 'number' || typeof rawDuration === 'string' ? Number(rawDuration) : NaN
  const rawProvenance = source.provenance && typeof source.provenance === 'object' ? source.provenance as Record<string, unknown> : null
  const provenance: RequestProvenance | undefined = rawProvenance ? {
    requestedAt: typeof rawProvenance.requestedAt === 'string' ? rawProvenance.requestedAt : '',
    resultCreatedAt: typeof rawProvenance.resultCreatedAt === 'string' ? rawProvenance.resultCreatedAt : '',
    cacheStatus: rawProvenance.cacheStatus === 'hit' || rawProvenance.cacheStatus === 'miss' ? rawProvenance.cacheStatus : 'unknown',
    serviceRevision: typeof rawProvenance.serviceRevision === 'string' ? rawProvenance.serviceRevision : '',
    weightsSha256: typeof rawProvenance.weightsSha256 === 'string' ? rawProvenance.weightsSha256 : ''
  } : undefined
  const id = String(source.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  const retainedLabels: unknown[] = Array.isArray(source.searchLabels) ? source.searchLabels : []
  const labels = new Set([...retainedLabels, rawLabel, nestedPrediction.freshness_level,
    nestedPrediction.freshnessLevel, source.freshnessLevel]
    .filter((label): label is string => typeof label === 'string' && Boolean(label.trim()) && !/^[012]$/.test(label.trim()))
    .map((label) => label.trim()))
  return {
    id,
    data: typeof data === 'string' ? data : '',
    duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
    timestamp: typeof source.timestamp === 'string' ? source.timestamp : '',
    favorite: Boolean(source.favorite) || ((legacy || source.favorite == null) && favoriteIds.has(id)),
    prediction,
    searchLabels: labels.size ? [...labels] : undefined,
    heatmap: String(source.heatmap ?? source.heatmapThumbnail ?? ''),
    comparisonFrame: source.comparisonFrame === 'full-frame' ? 'full-frame' : undefined,
    provenance
  }
}

/**
 * 压缩缩略图：将原图绘制到 canvas 并缩放至最大边 160px，输出 JPEG data URL。
 * 失败时回退为原图。
 */
function compressThumbnail(dataUrl: string, maxSize = 160): Promise<string> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') return resolve(dataUrl)
    const img = new Image()
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height))
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) return resolve(dataUrl)
        ctx.drawImage(img, 0, 0, w, h)
        resolve(canvas.toDataURL('image/jpeg', 0.7))
      } catch {
        resolve(dataUrl)
      }
    }
    img.onerror = () => resolve(dataUrl)
    img.src = dataUrl
  })
}

/** 初始化：从 localStorage 载入到响应式列表 */
function initHistory(): void {
  storageError.value = false
  legacyCleanupFailed.value = false
  const { records, legacy } = loadHistory()
  history.value = normalizeRecords(records, legacy)
  if (legacy) void updateHistory(false, (changed) => !changed && saveHistory(history.value) && removeLegacyCopies())
}

/**
 * 新增一条历史记录
 * @param data 原图 data URL（会被压缩为缩略图）
 * @param duration 分析耗时（毫秒）
 * @param prediction 预测结果（可选）
 * @param heatmap 热力图 data URL（可选）
 */
async function addHistoryRecord(
  data: string,
  duration: number,
  prediction?: PredictionResult,
  heatmap?: string,
  shouldSave: () => boolean = () => true,
  provenance?: RequestProvenance,
  comparisonFrame?: HistoryRecord['comparisonFrame']
): Promise<HistoryRecord | null> {
  const [thumb, heatThumb] = await Promise.all([
    compressThumbnail(data),
    heatmap ? compressThumbnail(heatmap, 320) : Promise.resolve('')
  ])
  return updateHistory<HistoryRecord | null>(null, () => {
    if (!shouldSave()) return null
    const record: HistoryRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      data: thumb,
      duration,
      timestamp: new Date().toISOString(),
      favorite: false,
      prediction,
      heatmap: heatThumb,
      comparisonFrame,
      provenance
    }
    return commitHistory([record, ...history.value].slice(0, MAX_HISTORY)) ? record : null
  })
}

/** 删除指定历史记录 */
function deleteHistory(id: string): Promise<DeletedHistoryRecord | null> {
  return updateHistory<DeletedHistoryRecord | null>(null, () => {
    const current = history.value
    const index = current.findIndex((record) => record.id === id)
    if (index === -1) return null
    const deletion = {
      record: current[index],
      previousIds: current.slice(0, index).map((record) => record.id).reverse(),
      nextIds: current.slice(index + 1).map((record) => record.id)
    }
    return commitHistory(current.filter((record) => record.id !== id)) ? deletion : null
  })
}

function restoreHistoryRecord(deletion: DeletedHistoryRecord, canRestore = () => true): Promise<RestoreOutcome> {
  return updateHistory<RestoreOutcome>('failed', (changed) => {
    const current = history.value
    if (!canRestore() || (changed && !current.length)) return 'invalidated'
    if (current.some((record) => record.id === deletion.record.id)) return 'already-present'
    if (current.length >= MAX_HISTORY) return 'full'

    const next = current.findIndex((record) => deletion.nextIds.includes(record.id))
    const previousId = deletion.previousIds.find((id) => current.some((record) => record.id === id))
    const previous = current.findIndex((record) => record.id === previousId)
    const index = next >= 0 ? next : previous >= 0 ? previous + 1 : current.length
    const candidate = [...current]
    candidate.splice(index, 0, deletion.record)
    return commitHistory(candidate) ? 'restored' : 'failed'
  })
}

/** 清空全部历史记录 */
function clearAllHistory(expectedIds?: readonly string[], canClear = () => true): Promise<ClearOutcome> {
  return updateHistory<ClearOutcome>('failed', () => {
    if (!canClear()) return 'cancelled'
    const current = history.value
    if (expectedIds && (current.length !== expectedIds.length
      || current.some((record, index) => record.id !== expectedIds[index]))) return 'scope-changed'
    if (!commitHistory([])) return 'failed'
    return removeLegacyCopies() ? 'cleared' : 'legacy-cleanup-failed'
  })
}

/** 切换收藏状态 */
function toggleFavorite(id: string): Promise<boolean> {
  return updateHistory(false, () => {
    const target = history.value.find((record) => record.id === id)
    if (!target) return false
    return commitHistory(history.value.map((record) => record === target
      ? { ...record, favorite: !record.favorite }
      : record))
  })
}

export function useHistory() {
  return {
    history,
    storageError,
    legacyCleanupFailed,
    initHistory,
    refreshStoredHistory,
    addHistoryRecord,
    deleteHistory,
    restoreHistoryRecord,
    clearAllHistory,
    toggleFavorite
  }
}
