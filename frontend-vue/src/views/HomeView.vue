<script setup lang="ts">
// 鲜眸 FreshEye · 首页检测视图
// Hero（动态鱼眼 + countUp）+ 上传区（拖拽/粘贴/拍照/示例）+ 分析报告
// + 历史记录（搜索/过滤/收藏）+ PDF 导出 + 骨架屏 + 新手引导
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick, defineAsyncComponent } from 'vue'
import { useI18n } from '@/i18n'
import { useToast } from '@/composables/useToast'
import { useHistory, type DeletedHistoryRecord } from '@/composables/useHistory'
import { useApi, ApiError, type ServiceReadiness } from '@/composables/useApi'
import { GUIDE_KEY, HISTORY_KEY, LEGACY_GUIDE_KEY, LEGACY_MODEL_KEY, MAX_HISTORY, MODEL_KEY } from '@/config'
import type { PredictionResult, FreshnessLabel, HistoryRecord, RequestProvenance } from '@/types'
import { blobToDataUrl, MAX_IMAGE_FILE_BYTES, prepareImageAssets, type ImageQualityWarning } from '@/utils/imageAssets'
import { confidenceLevel, freshnessSearchTerms } from '@/utils/prediction'
import { compareHistoryDateKeys, formatHistoryDate, historyDayKeys, parseHistoryDate } from '@/utils/historyDate'
import { useMotionPreference } from '@/composables/useMotionPreference'
import { PUPIL_LIMIT, useEyeTilt } from '@/composables/useEyeTilt'
import AccessibleDialog from '@/components/AccessibleDialog.vue'
import AppBrandIcon from '@/components/AppBrandIcon.vue'
import ModelStatusCard from '@/components/ModelStatusCard.vue'
import GradCamComparisonCard from '@/components/GradCamComparisonCard.vue'
import InferenceDetails from '@/components/InferenceDetails.vue'
import PhotoCaptureExample from '@/components/PhotoCaptureExample.vue'
import { photoExampleHash, type PhotoExampleState } from '@/utils/photoExample'
import type { PdfReportInput } from '@/utils/pdfReport'

const CameraCaptureDialog = defineAsyncComponent(() => import('@/components/CameraCaptureDialog.vue'))

const { t, tm, locale } = useI18n()
const baseUrl = import.meta.env.BASE_URL
const { toast } = useToast()
const { history, storageError, legacyCleanupFailed, initHistory, refreshStoredHistory, addHistoryRecord, deleteHistory,
  restoreHistoryRecord, clearAllHistory, toggleFavorite } = useHistory()
const { checkModelReadiness, callPredictApi } = useApi()
const { canHover, coarsePointer, allowDecorativeMotion, pageVisible, reduceMotion } = useMotionPreference()

// ============ 模型版本（持久化） ============
const modelVersion = ref<'v1' | 'v2'>('v2')
try {
  const saved = localStorage.getItem(MODEL_KEY) ?? localStorage.getItem(LEGACY_MODEL_KEY)
  if (saved === 'v1' || saved === 'v2') modelVersion.value = saved
} catch { /* ignore */ }
watch(modelVersion, (v, previous) => {
  try { localStorage.setItem(MODEL_KEY, v) } catch { /* ignore */ }
  if (previous && v !== previous) {
    cancelAnalysis()
    lastResult.value = null
    lastHeatmap.value = ''
    lastOriginalImage.value = ''
    lastOriginalBlob.value = null
    setComparisonImage(null)
    lastProvenance.value = undefined
    lastImageOrigin.value = 'current'
    errorMsg.value = ''
  }
})

// ============ 文件 / 预览 ============
const fileInput = ref<HTMLInputElement | null>(null)
const cameraInput = ref<HTMLInputElement | null>(null)
const cameraModal = ref(false)
const selectedFile = ref<File | null>(null)
const previewUrl = ref<string>('')
const previewBlob = ref<Blob | null>(null)
const uploadFile = ref<File | null>(null)
const thumbnailDataUrl = ref<string>('')
const imageDimensions = ref<{ width: number; height: number } | null>(null)
const qualityWarnings = ref<ImageQualityWarning[]>([])
const photoExampleMode = ref<PhotoExampleState | null>(null)
const qualityExampleModes: Partial<Record<ImageQualityWarning, PhotoExampleState>> = { blurry: 'blur', bright: 'glare' }
const dragging = ref(false)
const sampleLoading = ref(false)
const preparingFile = ref(false)

const ACCEPT_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']

// ============ 分析状态 ============
const analyzing = ref(false)
const wakingForAnalysis = ref(false)
const errorMsg = ref<string>('')
const lastResult = ref<PredictionResult | null>(null)
const lastHeatmap = ref<string>('')
const lastOriginalImage = ref<string>('')
const lastOriginalBlob = ref<Blob | null>(null)
const comparisonImage = ref('')
const comparisonKey = ref('')
const lastDuration = ref<number>()
const lastProvenance = ref<RequestProvenance | undefined>()
const lastImageOrigin = ref<'current' | 'history'>('current')
const resultHistoryUnsaved = ref(false)
const serviceReadiness = ref<ServiceReadiness | null>(null)
const apiHealthy = computed(() => serviceReadiness.value?.online ?? null)
const readinessBusy = ref(false)
const readinessLifetime = new AbortController()
let readinessRequest: Promise<void> | null = null
let readinessRevision = 0
const showLowConfidenceModal = ref(false)
const showMidWarning = ref(true)
const showLowWarning = ref(true)
const showOnboardingTip = ref(false)
let fileGeneration = 0
let analysisGeneration = 0
let analysisAbortController: AbortController | null = null
const guideDialogTitleId = 'home-guide-dialog-title'
const guideDialogDescriptionId = 'home-guide-dialog-description'
const lowConfidenceDialogTitleId = 'home-low-confidence-dialog-title'
const lowConfidenceDialogDescriptionId = 'home-low-confidence-dialog-description'

// ============ Tab ============
const resultTabs = ['overview', 'vision', 'inference'] as const
type ResultTab = typeof resultTabs[number]
const activeTab = ref<ResultTab>('overview')

// ============ 历史记录 ============
const searchQuery = ref('')
const historySearch = ref<HTMLInputElement | null>(null)
const historyViewportInset = ref(0)
const historyHeading = ref<HTMLElement | null>(null)
const historyClearCancel = ref<HTMLButtonElement | null>(null)
const historyUndo = ref<HTMLButtonElement | null>(null)
const clearingIds = ref<string[] | null>(null)
const clearScopeChanged = ref(false)
const clearWriteFailed = ref(false)
const clearBusy = ref(false)
const pendingDeletion = ref<DeletedHistoryRecord | null>(null)
const UNDO_WINDOW_MS = 8_000
let undoTimer: number | null = null
let undoStartedAt = 0
let undoRemaining = UNDO_WINDOW_MS
let historyViewActive = true
let historySearchFrame = 0
const filterType = ref<'all' | 'high' | 'mid' | 'low' | 'fav'>('all')
const historyRefreshKey = ref(0)
let historyTimer: number | null = null

const historyEntries = computed(() => history.value.map((record) => {
  const date = parseHistoryDate(record.timestamp)
  const formatted = date ? formatHistoryDate(date, locale.value) : null
  return { record, date, formatted }
}))

const filteredHistory = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  return historyEntries.value.filter(({ record: r, date }) => {
    if (filterType.value === 'fav' && !r.favorite) return false
    if (filterType.value !== 'all' && filterType.value !== 'fav') {
      const level = r.prediction?.freshness_level
      const expected: FreshnessLabel = filterType.value === 'high' ? 0 : filterType.value === 'mid' ? 1 : 2
      if (level !== expected) return false
    }
    if (!q || q === date?.dayKey) return true
    const grade = r.prediction?.freshness_level
    return [r.id, ...(r.searchLabels ?? []), ...(grade === undefined ? [] : freshnessSearchTerms(grade))]
      .some((label) => label.toLowerCase().includes(q))
  })
})

const historyCalendar = computed(() => {
  void historyRefreshKey.value
  return historyDayKeys()
})

const historyGroups = computed(() => {
  const groups = new Map<string | null, typeof filteredHistory.value>()
  for (const entry of filteredHistory.value) {
    const key = entry.date?.dayKey ?? null
    const entries = groups.get(key)
    if (entries) entries.push(entry)
    else groups.set(key, [entry])
  }
  return Array.from(groups, ([key, entries]) => ({ key, entries }))
    .sort((left, right) => compareHistoryDateKeys(left.key, right.key))
})

function historyGroupTitle(key: string | null, formattedDate?: string): string {
  if (key === historyCalendar.value.today) return t('home.history.today')
  if (key === historyCalendar.value.yesterday) return t('home.history.yesterday')
  return formattedDate ?? t('home.history.unknown_date')
}

function clearHistoryFilters(): void {
  searchQuery.value = ''
  filterType.value = 'all'
  historySearch.value?.focus()
}

function focusUpload(): void {
  document.getElementById('upload-title')?.focus({ preventScroll: true })
  document.getElementById('uploadZone')?.scrollIntoView({ block: 'start', behavior: 'instant' })
}

function setComparisonImage(source: Blob | string | null): void {
  if (comparisonImage.value.startsWith('blob:')) URL.revokeObjectURL(comparisonImage.value)
  comparisonImage.value = source instanceof Blob ? URL.createObjectURL(source) : source ?? ''
}

// ============ Hero 鱼眼 ============
const pupilX = ref(0)
const pupilY = ref(0)
const heroEyeWrap = ref<HTMLElement | null>(null)
const startAssessmentLink = ref<HTMLAnchorElement | null>(null)
const {
  canEnable: tiltAvailable, inView: eyeInView, engaged: tiltEngaged,
  pending: tiltPending, failed: tiltFailed, toggle: toggleEyeTilt
} = useEyeTilt(heroEyeWrap, { coarsePointer, pageVisible, reduceMotion }, ({ x, y }) => {
  pupilX.value = x
  pupilY.value = y
})
const allowEyeIdle = computed(() => allowDecorativeMotion.value && eyeInView.value && !tiltEngaged.value)
const shouldTrackMouse = computed(() => canHover.value && !coarsePointer.value && allowEyeIdle.value)
const tiltButtonLabel = computed(() => {
  if (tiltPending.value) return t('home.tilt.cancel')
  return t(tiltEngaged.value ? 'home.tilt.disable' : 'home.tilt.enable')
})
let idleTimer: number | null = null
let lastMoveTime = 0

// ============ 新手引导 ============
const showGuide = ref(false)

// ============ 工具函数 ============
function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function formatMessage(key: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((message, [name, value]) => {
    return message.replace(new RegExp(`\\{\\{${name}\\}\\}`, 'g'), String(value))
  }, t(key))
}

function freshnessMeta(level: FreshnessLabel | undefined): { color: string; label: string; key: string } {
  if (level === 0) return { color: 'var(--fresh-high)', label: t('home.result.high'), key: 'high' }
  if (level === 1) return { color: 'var(--fresh-mid)', label: t('home.result.mid'), key: 'mid' }
  if (level === 2) return { color: 'var(--fresh-low)', label: t('home.result.low'), key: 'low' }
  return { color: 'var(--muted)', label: '-', key: 'all' }
}

function modelDisplayName(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (normalized.includes('v1')) return t('home.model.v1')
  if (normalized.includes('v2')) return t('home.model.v2')
  return value.trim() || t('home.provenance.unknown')
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function cancelAnalysis(): void {
  analysisGeneration += 1
  analysisAbortController?.abort()
  analysisAbortController = null
  analyzing.value = false
  wakingForAnalysis.value = false
}

function resetPreparedFile(message = ''): void {
  selectedFile.value = null
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  previewUrl.value = ''
  previewBlob.value = null
  uploadFile.value = null
  thumbnailDataUrl.value = ''
  imageDimensions.value = null
  qualityWarnings.value = []
  lastResult.value = null
  lastHeatmap.value = ''
  lastOriginalImage.value = ''
  lastOriginalBlob.value = null
  setComparisonImage(null)
  lastDuration.value = undefined
  lastProvenance.value = undefined
  lastImageOrigin.value = 'current'
  activeTab.value = 'overview'
  errorMsg.value = message
}

// ============ 文件校验 & 处理 ============
function validateFile(file: File): boolean {
  const type = file.type.toLowerCase()
  if (file.size === 0) {
    toast.error(t('home.errors.format'))
    return false
  }
  const hasSupportedExtension = !type && /\.(?:jpe?g|png|webp)$/i.test(file.name)
  if (!ACCEPT_TYPES.includes(type) && !hasSupportedExtension) {
    toast.error(t(/\.hei[cf]$/i.test(file.name) || type.includes('hei') ? 'home.errors.heic' : 'home.errors.format'))
    return false
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    toast.error(t('home.errors.size'))
    return false
  }
  return true
}

function beginPhotoPreparation(): number {
  const generation = ++fileGeneration
  preparingFile.value = true
  cancelAnalysis()
  errorMsg.value = ''
  showLowConfidenceModal.value = false
  qualityWarnings.value = []
  return generation
}

async function preparePhoto(source: File | HTMLCanvasElement, generation: number): Promise<boolean> {
  try {
    const assets = await prepareImageAssets(source)
    if (generation !== fileGeneration) return false
    const thumbnail = await blobToDataUrl(assets.thumbnail)
    if (generation !== fileGeneration) return false

    const file = source instanceof File ? source : null
    const name = file ? file.name.replace(/\.[^.]+$/, '') || 'upload' : 'fresheye-camera'
    const jpeg = new File([assets.upload], `${name}.jpg`, { type: assets.upload.type })
    const nextPreviewUrl = URL.createObjectURL(assets.preview)
    if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
    selectedFile.value = file ?? jpeg
    previewUrl.value = nextPreviewUrl
    previewBlob.value = assets.preview
    uploadFile.value = jpeg
    thumbnailDataUrl.value = thumbnail
    imageDimensions.value = { width: assets.width, height: assets.height }
    qualityWarnings.value = assets.qualityWarnings
    lastResult.value = null
    lastHeatmap.value = ''
    lastOriginalImage.value = ''
    lastOriginalBlob.value = null
    setComparisonImage(null)
    lastDuration.value = undefined
    lastProvenance.value = undefined
    lastImageOrigin.value = 'current'
    activeTab.value = 'overview'
  } catch {
    if (generation === fileGeneration) {
      resetPreparedFile(t('home.errors.preprocess'))
      toast.error(t('home.errors.preprocess'))
    }
    return false
  } finally {
    if (generation === fileGeneration) preparingFile.value = false
  }
  toast.info(t('home.upload.analyze'))
  showOnboardingTip.value = false
  return true
}

function handleFile(file: File): void {
  if (validateFile(file)) void preparePhoto(file, beginPhotoPreparation())
}

function onPickFile(): void {
  fileInput.value?.click()
}

function onFileChange(e: Event): void {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) handleFile(file)
  input.value = ''
}

function onCameraChange(e: Event): void {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) {
    cameraModal.value = false
    handleFile(file)
  }
  input.value = ''
}

function onDragEnter(e: DragEvent): void {
  e.preventDefault()
  dragging.value = true
}
function onDragOver(e: DragEvent): void {
  e.preventDefault()
}
function onDragLeave(e: DragEvent): void {
  if (e.currentTarget === e.target) dragging.value = false
}
function onDrop(e: DragEvent): void {
  e.preventDefault()
  dragging.value = false
  const file = e.dataTransfer?.files?.[0]
  if (file) handleFile(file)
}

function onPaste(e: ClipboardEvent): void {
  if (photoExampleMode.value !== null) return
  const target = e.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
  const items = e.clipboardData?.items
  if (!items) return
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) {
        handleFile(file)
        e.preventDefault()
        return
      }
    }
  }
}

function openQualityExample(warning: ImageQualityWarning, event: MouseEvent): void {
  const mode = qualityExampleModes[warning]
  if (!mode || analyzing.value) return
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true })
  photoExampleMode.value = mode
}

function onCameraCapture(frame: HTMLCanvasElement): void {
  cameraModal.value = false
  void preparePhoto(frame, beginPhotoPreparation())
}

function onCameraFallback(): void {
  cameraModal.value = false
  cameraInput.value?.click()
}

function openCamera(event: MouseEvent): void {
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true })
  cameraModal.value = true
}

const samples = computed(() => [
  { name: 'highly-fresh', src: `${import.meta.env.BASE_URL}assets/samples/highly-fresh.webp`, thumb: `${import.meta.env.BASE_URL}assets/samples/highly-fresh_thumb.webp`, label: t('home.result.high') },
  { name: 'fresh', src: `${import.meta.env.BASE_URL}assets/samples/fresh.webp`, thumb: `${import.meta.env.BASE_URL}assets/samples/fresh_thumb.webp`, label: t('home.result.mid') },
  { name: 'not-fresh', src: `${import.meta.env.BASE_URL}assets/samples/not-fresh.webp`, thumb: `${import.meta.env.BASE_URL}assets/samples/not-fresh_thumb.webp`, label: t('home.result.low') }
])

async function loadSample(src: string): Promise<void> {
  if (sampleLoading.value || analyzing.value) return
  sampleLoading.value = true
  const generation = beginPhotoPreparation()
  try {
    const res = await fetch(src)
    if (!res.ok) throw new Error(`sample request failed: ${res.status}`)
    const blob = await res.blob()
    if (generation !== fileGeneration) return
    const extension = src.endsWith('.png') ? 'png' : 'webp'
    const file = new File([blob], `sample.${extension}`, { type: blob.type || `image/${extension}` })
    if (validateFile(file) && await preparePhoto(file, generation)) {
      await nextTick()
      if (generation === fileGeneration) {
        document.getElementById('preview-card')?.scrollIntoView({ behavior: reduceMotion.value ? 'instant' : 'smooth', block: 'center' })
      }
    }
  } catch {
    if (generation === fileGeneration) toast.error(t('home.errors.network'))
  } finally {
    if (generation === fileGeneration) preparingFile.value = false
    sampleLoading.value = false
  }
}

// ============ 分析 ============
const scanLabel = computed(() => t(wakingForAnalysis.value ? 'home.scan.waking' : 'home.scan.waiting'))

async function analyze(): Promise<void> {
  if (preparingFile.value) return
  if (!selectedFile.value || !uploadFile.value) {
    toast.error(t('home.upload.hint'))
    return
  }
  if (analyzing.value) return
  analysisAbortController?.abort()
  const request = ++analysisGeneration
  const controller = new AbortController()
  analysisAbortController = controller
  const sourceFile = selectedFile.value
  const sourcePreviewBlob = previewBlob.value
  const sourceThumbnailDataUrl = thumbnailDataUrl.value
  const sourceUploadFile = uploadFile.value
  const sourcePreviewUrl = previewUrl.value
  const sourceModel = modelVersion.value
  analyzing.value = true
  errorMsg.value = ''
  showLowConfidenceModal.value = false
  showMidWarning.value = true
  showLowWarning.value = true
  const start = performance.now()
  try {
    const { prediction, heatmap_image, provenance } = await callPredictApi(sourceUploadFile, sourceModel, controller.signal, {
      initialReadiness: serviceReadiness.value,
      onWaking: (waking) => {
        if (request === analysisGeneration) wakingForAnalysis.value = waking
      },
      onReadiness: (status) => {
        if (request === analysisGeneration) {
          readinessRevision += 1
          serviceReadiness.value = status
        }
      }
    })
    if (request !== analysisGeneration || controller.signal.aborted || sourceFile !== selectedFile.value || sourceUploadFile !== uploadFile.value) return
    const duration = Math.round(performance.now() - start)
    resultHistoryUnsaved.value = false
    lastResult.value = prediction
    lastHeatmap.value = heatmap_image
    lastOriginalImage.value = sourcePreviewUrl
    lastOriginalBlob.value = sourcePreviewBlob
    // Use the orientation-baked JPEG actually sent to Pillow for the current comparison.
    setComparisonImage(sourceUploadFile)
    comparisonKey.value = `request:${request}`
    lastDuration.value = duration
    lastProvenance.value = provenance
    lastImageOrigin.value = 'current'
    activeTab.value = 'overview'
    const lvl = confidenceLevel(prediction.confidence_score)
    if (lvl === 'low') showLowConfidenceModal.value = true
    const saved = await addHistoryRecord(sourceThumbnailDataUrl, duration, prediction, heatmap_image,
      () => request === analysisGeneration && !controller.signal.aborted && sourceFile === selectedFile.value,
      provenance, 'full-frame')
    if (request !== analysisGeneration || controller.signal.aborted || sourceFile !== selectedFile.value) return
    resultHistoryUnsaved.value = !saved
    toast[!saved ? 'error' : 'success'](!saved
      ? t('home.history.result_not_saved')
      : lvl === 'low'
        ? t('home.confidence_warn.low')
        : lvl === 'mid' ? t('home.confidence_warn.mid') : t('home.confidence_warn.high'))
  } catch (err) {
    if (request !== analysisGeneration || controller.signal.aborted || (err instanceof ApiError && err.code === 'cancelled')) return
    if (err instanceof ApiError) {
      errorMsg.value = t(`home.errors.${err.code}`)
    } else {
      errorMsg.value = t('home.errors.network')
    }
    toast.error(errorMsg.value)
  } finally {
    if (request === analysisGeneration) {
      analyzing.value = false
      wakingForAnalysis.value = false
      if (analysisAbortController === controller) analysisAbortController = null
    }
  }
}

function resetAll(): void {
  fileGeneration += 1
  preparingFile.value = false
  cancelAnalysis()
  showLowConfidenceModal.value = false
  resetPreparedFile()
  showMidWarning.value = true
  showLowWarning.value = true
}

function scrollToSection(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion.value ? 'instant' : 'smooth', block: 'start' })
}

function retryLowConfidence(): void {
  showLowConfidenceModal.value = false
  resetAll()
  scrollToSection('uploadZone')
}

// ============ 加载历史记录 ============
function loadHistoryRecord(rec: HistoryRecord): void {
  if (rec.prediction) {
    fileGeneration += 1
    preparingFile.value = false
    cancelAnalysis()
    showLowConfidenceModal.value = false
    if (previewUrl.value && previewUrl.value.startsWith('blob:')) URL.revokeObjectURL(previewUrl.value)
    selectedFile.value = null
    uploadFile.value = null
    previewBlob.value = null
    thumbnailDataUrl.value = ''
    imageDimensions.value = null
    qualityWarnings.value = []
    resultHistoryUnsaved.value = false
    lastResult.value = rec.prediction
    lastHeatmap.value = rec.heatmap || ''
    lastOriginalImage.value = rec.data
    lastOriginalBlob.value = null
    setComparisonImage(rec.comparisonFrame === 'full-frame' ? rec.data : null)
    const historyKey = `history:${rec.id}`
    if (comparisonKey.value !== historyKey) activeTab.value = 'overview'
    comparisonKey.value = historyKey
    lastDuration.value = rec.duration
    lastProvenance.value = rec.provenance
    lastImageOrigin.value = 'history'
    previewUrl.value = rec.data
    errorMsg.value = ''
    nextTick(() => scrollToSection('result-section'))
    toast.info(t('home.history.title'))
  }
}

function dismissUndo(): void {
  if (undoTimer !== null) window.clearTimeout(undoTimer)
  undoTimer = null
  pendingDeletion.value = null
}

function pauseUndo(): void {
  if (undoTimer === null) return
  window.clearTimeout(undoTimer)
  undoTimer = null
  undoRemaining = Math.max(0, undoRemaining - (performance.now() - undoStartedAt))
  if (undoRemaining === 0) dismissUndo()
}

function resumeUndo(): void {
  if (!pendingDeletion.value || undoTimer !== null) return
  undoStartedAt = performance.now()
  undoTimer = window.setTimeout(dismissUndo, undoRemaining)
}

async function onDeleteHistory(id: string, event: MouseEvent): Promise<void> {
  const deletion = await deleteHistory(id)
  if (!historyViewActive) return
  if (!deletion) {
    toast.error(t('home.history.storage_failed'))
    return
  }
  dismissUndo()
  pendingDeletion.value = deletion
  undoRemaining = UNDO_WINDOW_MS
  resumeUndo()
  if (event.detail === 0) void nextTick(() => historyUndo.value?.focus())
}

async function undoHistoryDeletion(): Promise<void> {
  const deletion = pendingDeletion.value
  if (!deletion) return
  const result = await restoreHistoryRecord(deletion, () => pendingDeletion.value === deletion
    && (undoTimer === null || performance.now() - undoStartedAt < undoRemaining))
  if (!historyViewActive || pendingDeletion.value !== deletion) return
  if (result === 'failed' || result === 'full') {
    toast.error(t(result === 'full' ? 'home.history.undo_full' : 'home.history.storage_failed'))
    return
  }
  dismissUndo()
  void nextTick(() => historyHeading.value?.focus({ preventScroll: true }))
}

function requestClearHistory(event: MouseEvent): void {
  if (!history.value.length) return
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
  clearingIds.value = history.value.map((record) => record.id)
  clearScopeChanged.value = false
  clearWriteFailed.value = false
}

function cancelClearHistory(): void {
  clearingIds.value = null
  if (!history.value.length && !showLowConfidenceModal.value) void nextTick(() => historyHeading.value?.focus())
}

async function confirmClearHistory(): Promise<void> {
  const ids = clearingIds.value
  if (!ids?.length || clearBusy.value) return
  clearBusy.value = true
  clearWriteFailed.value = false
  const outcome = await clearAllHistory(ids, () => clearingIds.value === ids)
  clearBusy.value = false
  if (outcome === 'cancelled' || !historyViewActive) return
  if (outcome === 'scope-changed') {
    clearingIds.value = history.value.map((record) => record.id)
    clearScopeChanged.value = true
    void nextTick(() => historyClearCancel.value?.focus())
    return
  }
  if (outcome === 'failed') {
    clearWriteFailed.value = true
    void nextTick(() => historyClearCancel.value?.focus())
    return
  }
  cancelClearHistory()
  dismissUndo()
  toast.info(t('home.history.cleared'))
}

function onHistoryStorage(event: StorageEvent): void {
  if (event.storageArea !== localStorage || (event.key !== HISTORY_KEY && event.key !== null)) return
  refreshStoredHistory()
  if (event.newValue === '[]' || !history.value.length) dismissUndo()
}

async function onToggleFavorite(id: string, event: MouseEvent): Promise<void> {
  const trigger = event.currentTarget
  if (!await toggleFavorite(id)) {
    toast.error(t('home.history.storage_failed'))
    return
  }
  await nextTick()
  if (event.detail === 0 && trigger instanceof HTMLElement && !trigger.isConnected && document.activeElement === document.body) {
    historySearch.value?.focus()
  }
}

function syncHistoryViewportInset(): void {
  const viewport = window.visualViewport
  historyViewportInset.value = viewport && window.innerWidth <= 640 && viewport.scale === 1
    ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
    : 0
}

function keepHistorySearchVisible(): void {
  const search = historySearch.value
  if (!search || search !== document.activeElement || window.innerWidth > 640) return
  cancelAnimationFrame(historySearchFrame)
  historySearchFrame = requestAnimationFrame(() => {
    if (search !== document.activeElement) return
    const viewport = window.visualViewport
    const viewportTop = viewport?.offsetTop ?? 0
    const headerBottom = document.querySelector('.navbar')?.getBoundingClientRect().bottom ?? 0
    const viewportHeight = viewport?.height ?? window.innerHeight
    const visibleTop = Math.max(viewportTop, headerBottom) + 8
    const visibleBottom = viewportTop + viewportHeight - 8
    const bounds = search.getBoundingClientRect()
    const firstMatch = viewportHeight <= 500 ? search.closest('section')?.querySelector('.history-item') : null
    const wantedBottom = firstMatch?.getBoundingClientRect().bottom ?? bounds.bottom
    const spaceAbove = Math.floor(bounds.top - visibleTop)
    // Keep the first match reachable when it fits alongside the focused field.
    const scroll = Math.min(spaceAbove, Math.max(0, Math.ceil(wantedBottom - visibleBottom)))
    if (scroll !== 0) window.scrollBy({ top: scroll, behavior: 'instant' })
  })
}

function onHistoryViewportResize(): void {
  syncHistoryViewportInset()
  keepHistorySearchVisible()
}

// ============ Tab 键盘导航 ============
function activateResultTab(tab: ResultTab, focus = false): void {
  activeTab.value = tab
  if (focus) nextTick(() => document.getElementById(`result-tab-${tab}`)?.focus())
}

function dismissConfidenceWarning(kind: 'mid' | 'low', event: MouseEvent): void {
  const restoreFocus = document.activeElement === event.currentTarget
  if (kind === 'mid') showMidWarning.value = false
  else showLowWarning.value = false
  if (restoreFocus) {
    void nextTick(() => document.getElementById(`result-tab-${activeTab.value}`)?.focus({ preventScroll: true }))
  }
}

function onTabKeydown(e: KeyboardEvent): void {
  const index = resultTabs.indexOf(activeTab.value)
  let next: ResultTab
  switch (e.key) {
    case 'ArrowRight': next = resultTabs[(index + 1) % resultTabs.length]; break
    case 'ArrowLeft': next = resultTabs[(index + resultTabs.length - 1) % resultTabs.length]; break
    case 'Home': next = resultTabs[0]; break
    case 'End': next = resultTabs[resultTabs.length - 1]; break
    default: return
  }
  e.preventDefault()
  activateResultTab(next, true)
}

// ============ Hero 鱼眼追踪 ============
function onMouseMove(e: MouseEvent): void {
  if (!shouldTrackMouse.value) return
  lastMoveTime = performance.now()
  if (!heroEyeWrap.value) return
  const rect = heroEyeWrap.value.getBoundingClientRect()
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const dx = e.clientX - cx
  const dy = e.clientY - cy
  const dist = Math.sqrt(dx * dx + dy * dy)
  const angle = Math.atan2(dy, dx)
  const offset = Math.min(PUPIL_LIMIT, dist / 12)
  pupilX.value = Math.cos(angle) * offset
  pupilY.value = Math.sin(angle) * offset
}

function startIdleDrift(): void {
  if (idleTimer !== null || !allowEyeIdle.value) return
  idleTimer = window.setInterval(() => {
    if (allowEyeIdle.value && performance.now() - lastMoveTime > 2000) {
      pupilX.value = (Math.random() * 2 - 1) * 8
      pupilY.value = (Math.random() * 2 - 1) * 6
    }
  }, 2500)
}

function stopIdleDrift(): void {
  if (idleTimer !== null) window.clearInterval(idleTimer)
  idleTimer = null
}

// ============ 鱼眼随置信度变色 ============
const eyeColors = computed(() => {
  const lvl = lastResult.value ? confidenceLevel(lastResult.value.confidence_score) : 'high'
  if (lvl === 'high') return { deep: '#0a2a3a', mid: '#0f5666', sea: '#1185b8', aqua: '#27d0c4' }
  if (lvl === 'mid') return { deep: '#3a2a0a', mid: '#8a5a0a', sea: '#d97706', aqua: '#f0a020' }
  return { deep: '#3a0a0a', mid: '#8a0a0a', sea: '#c41818', aqua: '#ef4444' }
})

// ============ 结果元信息 ============
const evidenceItems = computed(() => [
  { value: t('home.hero.evidence_mfed_value'), label: t('home.hero.evidence_mfed') },
  { value: t('home.hero.evidence_classes_value'), label: t('home.hero.evidence_classes') },
  { value: t('home.hero.evidence_explainable_value'), label: t('home.hero.evidence_explainable') }
])

const fileInfo = computed(() => {
  if (!selectedFile.value) return null
  const dimensions = imageDimensions.value
  return {
    name: selectedFile.value.name,
    size: formatFileSize(selectedFile.value.size),
    dimensions: dimensions ? `${dimensions.width} × ${dimensions.height}` : '—'
  }
})

const healthLabel = computed(() => apiHealthy.value === null
  ? t('home.status.checking')
  : apiHealthy.value ? t('home.status.online') : t('home.status.offline'))
const modelReadinessState = computed(() => {
  const status = serviceReadiness.value
  if (wakingForAnalysis.value || status?.waking) return 'waking'
  if (!status) return 'checking'
  if (!status.online) return 'unreachable'
  return status[modelVersion.value]
})

const modelReadinessLabel = computed(() => {
  const state = modelReadinessState.value
  const key = state === 'checking' || state === 'waking' || state === 'unreachable'
    ? state : `model_${state}`
  return t(`home.status.${key}`)
})

function refreshReadiness(): Promise<void> {
  if (readinessRequest) return readinessRequest
  readinessBusy.value = true
  const revision = ++readinessRevision
  readinessRequest = checkModelReadiness(readinessLifetime.signal)
    .then(status => {
      if (!readinessLifetime.signal.aborted && revision === readinessRevision) serviceReadiness.value = status
    })
    .finally(() => {
      readinessRequest = null
      if (!readinessLifetime.signal.aborted) readinessBusy.value = false
    })
  return readinessRequest
}

// ============ 相对时间 ============
// ============ 置信度仪表盘 ============
const gaugeRadius = 52
const gaugeCircumference = 2 * Math.PI * gaugeRadius
const gaugeOffset = computed(() => {
  const score = lastResult.value?.confidence_score ?? 0
  return gaugeCircumference * (1 - clamp(score, 0, 1))
})
const gaugeColor = computed(() => {
  const lvl = confidenceLevel(lastResult.value?.confidence_score ?? 0)
  return lvl === 'high' ? 'var(--fresh-high)' : lvl === 'mid' ? 'var(--fresh-mid)' : 'var(--fresh-low)'
})

// ============ 概率分布 ============
const probEntries = computed(() => {
  const p = lastResult.value?.all_probabilities
  if (!p) return []
  return ([0, 1, 2] as FreshnessLabel[]).map((k) => {
    const meta = freshnessMeta(k)
    return { level: k, value: p[k] ?? 0, color: meta.color, label: meta.label }
  })
})

// ============ 导出报告的等级说明 ============
const detailSections = computed(() => {
  const lvl = lastResult.value?.freshness_level
  const conf = lastResult.value?.confidence_score ?? 0
  const meta = freshnessMeta(lvl)
  const predictionKey = confidenceLevel(conf) === 'low' ? 'unknown' : lvl === 0 ? 'high' : lvl === 1 ? 'mid' : lvl === 2 ? 'low' : 'unknown'
  const appearanceText = t(`home.prediction.${predictionKey}.appearance`)
  const trendText = t(`home.prediction.${predictionKey}.trend`)
  const standardText = t(`home.prediction.${predictionKey}.knowledge`)
  return [
    {
      key: 'appearance',
      title: t('home.result.appearance'),
      items: [
        t('home.detail.appearance_items.cornea'),
        t('home.detail.appearance_items.pupil'),
        t('home.detail.appearance_items.lens'),
        t('home.detail.appearance_items.tissue')
      ],
      desc: appearanceText
    },
    {
      key: 'trend',
      title: t('home.result.trend'),
      items: [
        `${t('home.detail.trend_current')}: ${confidenceLevel(conf) === 'low' ? t('home.result.unreliable') : meta.label}`,
        `${t('home.detail.trend_confidence')}: ${(conf * 100).toFixed(1)}%`,
        t('home.detail.trend_note')
      ],
      desc: trendText
    },
    {
      key: 'standard',
      title: t('home.result.standard'),
      items: [
        t('home.detail.standard_high'),
        t('home.detail.standard_mid'),
        t('home.detail.standard_low'),
        t('home.detail.standard_ref')
      ],
      desc: standardText
    }
  ]
})

// ============ 导出报告的处理建议 ============
const adviceSections = computed(() => {
  if (!lastResult.value || confidenceLevel(lastResult.value.confidence_score) === 'low') return []
  return [
    {
      key: 'safety',
      title: t('home.result.safety'),
      desc: '',
      items: [t('home.result.generic_safety')]
    }
  ]
})

// ============ 置信度横幅 ============
const confBannerType = computed<'high' | 'mid' | 'low' | null>(() => {
  if (!lastResult.value) return null
  return confidenceLevel(lastResult.value.confidence_score)
})

const resultActionText = computed(() => {
  const level = lastResult.value?.freshness_level
  const predictionKey = confidenceLevel(lastResult.value?.confidence_score ?? 0) === 'low'
    ? 'unknown'
    : level === 0 ? 'high' : level === 1 ? 'mid' : level === 2 ? 'low' : 'unknown'
  return t(`home.prediction.${predictionKey}.action`)
})

// ============ PDF 导出 ============
function showReportPreparation(doc: Document, title: string): void {
  doc.title = title
  doc.documentElement.lang = document.documentElement.lang
  const viewport = document.querySelector('meta[name="viewport"]')
  if (viewport) doc.head.append(doc.importNode(viewport, true))
  const theme = getComputedStyle(document.body)
  Object.assign(doc.body.style, {
    margin: '0', minHeight: '100vh', display: 'grid', placeItems: 'center',
    backgroundColor: theme.backgroundColor, color: theme.color, fontFamily: theme.fontFamily
  })
  const status = doc.createElement('p')
  status.setAttribute('role', 'status')
  status.textContent = t('home.pdf.preparing')
  doc.body.append(status)
}

async function exportPDF(): Promise<void> {
  if (!lastResult.value) {
    toast.info(t('home.upload.analyze'))
    return
  }
  const current = lastResult.value
  const originalBlob = lastOriginalBlob.value
  const reportInput: PdfReportInput = {
    locale: locale.value,
    prediction: current,
    durationMs: lastDuration.value,
    timestamp: lastProvenance.value?.requestedAt || '',
    modelVersion: current.model_version,
    modelDisplayName: modelDisplayName(current.model_version),
    imageOrigin: lastImageOrigin.value,
    provenance: lastProvenance.value,
    originalImage: lastOriginalImage.value,
    heatmapImage: lastHeatmap.value,
    localizedDescription: detailSections.value[1]?.desc,
    detailSections: detailSections.value,
    adviceSections: adviceSections.value,
    labels: {
      title: t('home.pdf.title'),
      heading: t('home.pdf.h1'),
      time: t('home.pdf.time'),
      duration: t('home.pdf.duration'),
      model: t('home.pdf.model'),
      freshness: t('home.result.freshness'),
      confidence: t('home.result.confidence'),
      distribution: t('home.result.distribution'),
      original: t('home.result.original'),
      heatmap: t('home.result.heatmap'),
      evidence: t('home.pdf.evidence'),
      trend: t('home.pdf.trend'),
      advice: t('home.pdf.advice'),
      limitation: t('home.pdf.limitation'),
      limitationText: t('home.pdf.limitation_text'),
      footer: t('home.pdf.footer'),
      print: t('home.pdf.print'),
      download: t('home.pdf.download'),
      close: t('home.pdf.close'),
      noImage: t('home.pdf.no_image'),
      unknown: t('home.provenance.unknown'),
      currentImage: t('home.provenance.current_image'),
      historyImage: t('home.provenance.history_image'),
      requestTime: t('home.provenance.request_time'),
      resultTime: t('home.provenance.result_time'),
      timezoneUnknown: t('home.provenance.timezone_unknown'),
      cache: t('home.provenance.cache'),
      cacheHit: t('home.provenance.cache_hit'),
      cacheMiss: t('home.provenance.cache_miss'),
      serviceRevision: t('home.provenance.service_revision'),
      weightsRevision: t('home.provenance.weights_revision'),
      probabilityNote: `${t('home.pdf.probability_note')} ${t('home.result.score_rule')}`,
      lowConfidence: t('home.result.unreliable'),
      probabilityLabels: [t('home.result.high'), t('home.result.mid'), t('home.result.low')]
    }
  }
  // Reserve the window during the click. A cold module or image read can outlast user activation.
  const win = window.open('', '_blank')
  if (!win) {
    toast.error(t('home.pdf.popup_error'))
    return
  }
  win.opener = null
  const reportDocument = win.document
  let leftReport = false
  win.addEventListener('pagehide', () => { leftReport = true }, { once: true })
  try {
    showReportPreparation(reportDocument, reportInput.labels.title)
    const { buildReportHtml } = await import('@/utils/pdfReport')
    if (originalBlob) reportInput.originalImage = await blobToDataUrl(originalBlob)
    if (win.closed || leftReport) return
    const report = buildReportHtml(reportInput)
    reportDocument.open()
    reportDocument.write(report.html)
    reportDocument.close()
  } catch {
    if (!win.closed && !leftReport) {
      win.close()
      toast.error(t('home.pdf.prepare_error'))
    }
    return
  }
  const printWhenReady = async (): Promise<void> => {
    try {
      await Promise.all(Array.from(reportDocument.images).map((image) => image.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
          image.addEventListener('load', () => resolve(), { once: true })
          image.addEventListener('error', () => resolve(), { once: true })
        })))
      if (reportDocument.fonts?.ready) await reportDocument.fonts.ready
      if (win.closed || win.document !== reportDocument) return
      win.focus()
      win.print()
    } catch { /* 用户仍可使用报告工具栏手动打印 */ }
  }
  window.setTimeout(() => { void printWhenReady() }, 350)
}

// ============ 生命周期 ============
let mouseMoveHandler: ((e: MouseEvent) => void) | null = null
let mouseTrackingEnabled = false

function syncMouseTracking(enabled: boolean): void {
  if (!mouseMoveHandler || enabled === mouseTrackingEnabled) return
  mouseTrackingEnabled = enabled
  if (enabled) window.addEventListener('mousemove', mouseMoveHandler)
  else window.removeEventListener('mousemove', mouseMoveHandler)
}

watch(shouldTrackMouse, syncMouseTracking)
watch(allowEyeIdle, (allowed) => {
  if (allowed) startIdleDrift()
  else stopIdleDrift()
})

onMounted(() => {
  const resizeTarget = window.visualViewport ?? window
  resizeTarget.addEventListener('resize', onHistoryViewportResize, { passive: true })
  window.visualViewport?.addEventListener('scroll', syncHistoryViewportInset, { passive: true })
  initHistory()
  window.addEventListener('storage', onHistoryStorage)
  // 静默 API 健康检查（预热 HF Spaces）
  void refreshReadiness()
  // 鼠标追踪
  mouseMoveHandler = onMouseMove
  syncMouseTracking(shouldTrackMouse.value)
  if (allowEyeIdle.value) startIdleDrift()
  // 粘贴监听
  window.addEventListener('paste', onPaste)
  // 历史相对时间每分钟刷新
  historyTimer = window.setInterval(() => { historyRefreshKey.value++ }, 60000)
  // 新手引导
  try {
    if (!localStorage.getItem(GUIDE_KEY) && !localStorage.getItem(LEGACY_GUIDE_KEY)) {
      showGuide.value = true
      showOnboardingTip.value = true
    }
  } catch { /* ignore */ }
})

onBeforeUnmount(() => {
  readinessLifetime.abort()
  const resizeTarget = window.visualViewport ?? window
  resizeTarget.removeEventListener('resize', onHistoryViewportResize)
  window.visualViewport?.removeEventListener('scroll', syncHistoryViewportInset)
  cancelAnimationFrame(historySearchFrame)
  fileGeneration += 1
  cancelAnalysis()
  syncMouseTracking(false)
  stopIdleDrift()
  window.removeEventListener('paste', onPaste)
  window.removeEventListener('storage', onHistoryStorage)
  historyViewActive = false
  clearingIds.value = null
  dismissUndo()
  if (historyTimer) window.clearInterval(historyTimer)
  setComparisonImage(null)
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
})

function dismissGuide(): void {
  showGuide.value = false
  try { localStorage.setItem(GUIDE_KEY, '1') } catch { /* ignore */ }
  void nextTick(() => {
    const focused = document.activeElement
    // The welcome dialog opens automatically, so there may be no trigger to restore.
    if (!focused || focused === document.body || focused.closest('.welcome-dialog-panel')) {
      startAssessmentLink.value?.focus({ preventScroll: true })
    }
  })
}

function closeLowConfidenceModal(): void {
  showLowConfidenceModal.value = false
}
</script>

<template>
  <CameraCaptureDialog
    v-if="cameraModal"
    :open="cameraModal"
    @close="cameraModal = false"
    @fallback="onCameraFallback"
    @capture="onCameraCapture"
  />

  <!-- 新手引导弹窗 -->
  <AccessibleDialog
    :open="showGuide"
    :title-id="guideDialogTitleId"
    :description-id="guideDialogDescriptionId"
    panel-class="guide-dialog-panel welcome-dialog-panel"
    @close="dismissGuide"
  >
    <div class="guide-modal">
      <AppBrandIcon class="welcome-mark" :size="60" />
      <h3 :id="guideDialogTitleId" class="guide-title">{{ t('home.guide_modal.title') }}</h3>
      <p :id="guideDialogDescriptionId" class="guide-text">{{ t('home.guide_modal.text') }}</p>
      <button data-testid="guide-dismiss" class="btn" type="button" :aria-label="t('home.guide_modal.close')" @click="dismissGuide">{{ t('home.guide_modal.button') }}</button>
    </div>
  </AccessibleDialog>

  <!-- 低置信度警告弹窗 -->
  <AccessibleDialog
    :open="showLowConfidenceModal && clearingIds === null && photoExampleMode === null"
    :title-id="lowConfidenceDialogTitleId"
    :description-id="lowConfidenceDialogDescriptionId"
    panel-class="guide-dialog-panel"
    @close="closeLowConfidenceModal"
  >
    <div class="guide-modal">
      <div class="warning-mark" aria-hidden="true">!</div>
      <h3 :id="lowConfidenceDialogTitleId" class="guide-title">{{ t('home.low_conf_modal.title') }}</h3>
      <p :id="lowConfidenceDialogDescriptionId" class="guide-text">
        {{ formatMessage('home.low_conf_modal.text', { confidence: Math.round((lastResult?.confidence_score ?? 0) * 100) }) }}
        <br />{{ t('home.low_conf_modal.advice') }}
      </p>
      <div class="confidence-modal-actions">
        <button data-testid="low-confidence-retry" class="btn" type="button" @click="retryLowConfidence">{{ t('home.low_conf_modal.retry') }}</button>
        <button data-testid="low-confidence-view" class="btn alt" type="button" :aria-label="t('home.low_conf_modal.close')" @click="closeLowConfidenceModal">{{ t('home.low_conf_modal.view_anyway') }}</button>
      </div>
    </div>
  </AccessibleDialog>

  <AccessibleDialog
    :open="clearingIds !== null"
    title-id="history-clear-title"
    description-id="history-clear-description"
    panel-class="guide-dialog-panel"
    @close="cancelClearHistory"
  >
    <div class="guide-modal">
      <h3 id="history-clear-title" class="guide-title">{{ t('home.history.clear_title') }}</h3>
      <p id="history-clear-description" class="guide-text">
        {{ formatMessage(clearingIds?.length === 1 ? 'home.history.clear_description_one' : 'home.history.clear_description', { count: clearingIds?.length ?? 0 }) }}
      </p>
      <p v-if="clearScopeChanged" class="guide-text" role="status">{{ t('home.history.clear_changed') }}</p>
      <p v-if="clearWriteFailed" class="storage-warning" role="alert">{{ t('home.history.storage_failed') }}</p>
      <div class="confidence-modal-actions">
        <button ref="historyClearCancel" class="btn" type="button" @click="cancelClearHistory">{{ t('home.history.cancel') }}</button>
        <button class="btn alt" type="button" :disabled="clearBusy || !clearingIds?.length" @click="confirmClearHistory">{{ t('home.history.clear') }}</button>
      </div>
    </div>
  </AccessibleDialog>

  <AccessibleDialog
    :open="photoExampleMode !== null"
    title-id="photo-example-dialog-title"
    panel-class="photo-example-panel"
    @close="photoExampleMode = null"
  >
    <div class="photo-dialog-heading">
      <h2 id="photo-example-dialog-title">{{ t('home.quality.example_title') }}</h2>
      <button class="btn alt small" type="button" @click="photoExampleMode = null">{{ t('home.quality.close_example') }}</button>
    </div>
    <PhotoCaptureExample v-if="photoExampleMode !== null" v-model:mode="photoExampleMode" />
    <a
      v-if="photoExampleMode !== null"
      class="text-link source-link photo-guide-link"
      :href="`${baseUrl}guide.html${photoExampleHash(photoExampleMode)}`"
      target="_blank"
      rel="noopener noreferrer"
    >{{ t('home.quality.guide_link') }}</a>
  </AccessibleDialog>

  <Teleport to="body">
    <div v-if="pendingDeletion" class="history-undo" :style="{ '--history-viewport-inset': historyViewportInset + 'px' }">
      <span role="status">{{ t('home.history.deleted') }}</span>
      <button ref="historyUndo" class="btn alt small" type="button" @focus="pauseUndo" @blur="resumeUndo" @click="undoHistoryDeletion">
        {{ t('home.history.undo') }}
      </button>
    </div>
  </Teleport>

  <!-- ============ Hero ============ -->
  <section class="hero" aria-labelledby="hero-title">
    <div class="hero-visual" :class="{ 'is-tilting': tiltEngaged }">
      <div ref="heroEyeWrap" class="hero-eye-wrap" role="img" :aria-label="t('home.hero.title')">
        <svg class="hero-eye" viewBox="0 0 240 240" width="240" height="240" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <defs>
            <radialGradient id="irisGrad" cx="50%" cy="45%" r="55%">
              <stop offset="0%" :stop-color="eyeColors.deep" />
              <stop offset="22%" :stop-color="eyeColors.mid" />
              <stop offset="52%" :stop-color="eyeColors.sea" />
              <stop offset="80%" :stop-color="eyeColors.aqua" />
              <stop offset="100%" stop-color="#bdf6ef" />
            </radialGradient>
            <radialGradient id="pupilGrad" cx="38%" cy="32%" r="68%">
              <stop offset="0%" stop-color="#1a2238" />
              <stop offset="60%" stop-color="#000814" />
              <stop offset="100%" stop-color="#000000" />
            </radialGradient>
            <radialGradient id="corneaGrad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#ffffff" stop-opacity="0" />
              <stop offset="76%" stop-color="#ffffff" stop-opacity="0" />
              <stop offset="90%" :stop-color="eyeColors.aqua" stop-opacity="0.16" />
              <stop offset="100%" stop-color="#04162b" stop-opacity="0.5" />
            </radialGradient>
            <radialGradient id="blushGrad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#ff9eb5" stop-opacity="0.55" />
              <stop offset="100%" stop-color="#ff9eb5" stop-opacity="0" />
            </radialGradient>
            <radialGradient id="hlGrad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stop-color="#ffffff" stop-opacity="0.98" />
              <stop offset="55%" stop-color="#ffffff" stop-opacity="0.45" />
              <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
            </radialGradient>
            <radialGradient id="glowGrad" cx="50%" cy="50%" r="50%">
              <stop offset="0%" :stop-color="eyeColors.aqua" stop-opacity="0.6" />
              <stop offset="100%" :stop-color="eyeColors.aqua" stop-opacity="0" />
            </radialGradient>
            <radialGradient id="scleraGrad" cx="50%" cy="42%" r="62%">
              <stop offset="0%" stop-color="#ffffff" />
              <stop offset="70%" stop-color="#eaf4f9" />
              <stop offset="100%" stop-color="#cfe2ec" />
            </radialGradient>
            <clipPath id="eyeClip"><circle cx="120" cy="120" r="78" /></clipPath>
          </defs>
          <circle cx="120" cy="120" r="120" fill="url(#glowGrad)" opacity="0.6" />
          <circle cx="120" cy="120" r="114" fill="#0c2236" />
          <circle cx="120" cy="120" r="106" fill="none" :stroke="eyeColors.aqua" stroke-width="3" opacity="0.55" />
          <g :fill="eyeColors.aqua" opacity="0.85">
            <circle cx="120" cy="14" r="4.5" /><circle cx="177" cy="30" r="4.5" />
            <circle cx="218" cy="71" r="4.5" /><circle cx="230" cy="120" r="4.5" />
            <circle cx="218" cy="169" r="4.5" /><circle cx="177" cy="210" r="4.5" />
            <circle cx="120" cy="226" r="4.5" /><circle cx="63" cy="210" r="4.5" />
            <circle cx="22" cy="169" r="4.5" /><circle cx="10" cy="120" r="4.5" />
            <circle cx="22" cy="71" r="4.5" /><circle cx="63" cy="30" r="4.5" />
          </g>
          <circle cx="120" cy="120" r="92" fill="url(#scleraGrad)" />
          <circle cx="120" cy="120" r="92" fill="none" stroke="#9fc1d4" stroke-width="1" opacity="0.5" />
          <circle cx="120" cy="120" r="78" fill="url(#irisGrad)" />
          <g clip-path="url(#eyeClip)" opacity="0.2" stroke="#0a2a3a" stroke-width="0.6" fill="none">
            <line x1="120" y1="42" x2="120" y2="198" /><line x1="42" y1="120" x2="198" y2="120" />
            <line x1="65" y1="65" x2="175" y2="175" /><line x1="175" y1="65" x2="65" y2="175" />
          </g>
          <circle cx="120" cy="120" r="55" fill="none" :stroke="eyeColors.aqua" stroke-width="1.5" opacity="0.3" />
          <g data-testid="eye-pupil" :transform="`translate(${pupilX} ${pupilY})`">
            <circle cx="120" cy="120" r="41" fill="url(#pupilGrad)" />
          </g>
          <circle cx="120" cy="120" r="78" fill="url(#corneaGrad)" />
          <ellipse cx="92" cy="83" rx="27" ry="22" fill="url(#hlGrad)" transform="rotate(-22 92 83)" />
          <circle cx="96" cy="80" r="4" fill="#ffffff" opacity="0.95" />
          <circle cx="150" cy="150" r="7" fill="#ffffff" opacity="0.65" />
          <circle cx="150" cy="150" r="3.5" fill="#ffffff" />
          <ellipse cx="68" cy="153" rx="17" ry="10" fill="url(#blushGrad)" />
          <ellipse cx="172" cy="153" rx="17" ry="10" fill="url(#blushGrad)" />
          <path d="M 70 92 Q 120 64 170 92" fill="none" stroke="#ffffff" stroke-width="2.5" opacity="0.3" stroke-linecap="round" />
          <path d="M 196 70 l 2 6 6 2 -6 2 -2 6 -2 -6 -6 -2 6 -2 z" fill="#bdf6ef" opacity="0.9" />
        </svg>
        <span class="hero-sparkle hero-sparkle--1" aria-hidden="true">✦</span>
        <span class="hero-sparkle hero-sparkle--2" aria-hidden="true">✧</span>
        <span class="hero-sparkle hero-sparkle--3" aria-hidden="true">✦</span>
      </div>
      <div v-if="tiltAvailable" class="hero-tilt">
        <button
          class="hero-tilt-control"
          type="button"
          :aria-busy="tiltPending"
          :aria-describedby="tiltPending || tiltFailed ? 'hero-tilt-status' : undefined"
          @click="toggleEyeTilt"
        >{{ tiltButtonLabel }}</button>
        <p id="hero-tilt-status" class="hero-tilt-status" role="status">{{ tiltPending ? t('home.tilt.waiting') : tiltFailed ? t('home.tilt.unavailable') : '' }}</p>
      </div>
    </div>
    <h1 id="hero-title" class="hero-title">{{ t('home.hero.title') }}</h1>
    <p class="hero-desc">{{ t('home.hero.subtitle') }}</p>
    <div class="hero-actions" :aria-label="t('home.hero.quick_start')">
      <a ref="startAssessmentLink" class="hero-action-primary" href="#upload-title" @click.prevent="scrollToSection('upload-title')">{{ t('home.hero.start') }} <span aria-hidden="true">→</span></a>
      <a class="hero-action-secondary" href="#sample-card" @click.prevent="scrollToSection('sample-card')">{{ t('home.hero.view_sample') }}</a>
      <a
        class="hero-action-secondary"
        :href="baseUrl + (locale === 'zh' ? 'sample-report.html' : 'sample-report-en.html')"
        :hreflang="locale === 'zh' ? 'zh-CN' : 'en'"
        target="_blank"
        rel="noopener"
      >{{ t('home.hero.sample_report') }}</a>
    </div>
    <div class="hero-badges hero-evidence-strip" role="list" :aria-label="t('home.hero.evidence_label')">
      <span v-for="item in evidenceItems" :key="item.value + item.label" class="hero-evidence-item" role="listitem"><strong>{{ item.value }}</strong> {{ item.label }}</span>
    </div>
  </section>

  <!-- ============ 上传区 ============ -->
  <section id="uploadZone" aria-labelledby="upload-title">
    <div class="section-head">
      <h2 id="upload-title" class="section-title" tabindex="-1">{{ t('home.upload.title') }}</h2>
      <span class="section-hint">{{ t('home.upload.section_hint') }}</span>
    </div>
    <ModelStatusCard
      :state="modelReadinessState"
      :label="modelReadinessLabel"
      :model-version="modelVersion"
      :busy="readinessBusy"
      @select-model="modelVersion = $event"
      @refresh="refreshReadiness"
    />

    <template v-if="!previewUrl">
    <div
      class="upload-zone"
      :class="{ 'is-drag': dragging }"
      role="button"
      tabindex="0"
      @click="onPickFile"
      @keydown.enter.prevent="onPickFile"
      @keydown.space.prevent="onPickFile"
      @dragenter="onDragEnter"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <div class="upload-icon" aria-hidden="true">
        <span class="upload-eye"></span>
      </div>
      <p class="upload-text">{{ previewUrl ? t('home.upload.analyze') : t('home.upload.hint') }}</p>
      <p class="upload-meta">{{ t('home.upload.formats') }} · ≤25MB · {{ t(coarsePointer ? 'home.upload.paste_mobile' : 'home.upload.paste_desktop') }}</p>
      <p class="privacy-note">{{ t('home.upload.privacy') }}</p>
      <div class="upload-cta-group">
        <button class="upload-cta" type="button" @click.stop="onPickFile">{{ t('home.upload.choose_photo') }}</button>
        <button class="upload-cta alt" type="button" @click.stop="openCamera">{{ t('home.upload.camera') }}</button>
      </div>
    </div>

    <p v-if="errorMsg && !previewUrl" class="error-msg upload-error">{{ errorMsg }}</p>

    <!-- 示例图片 -->
    <div id="sample-card" class="samples">
      <span class="samples-label">{{ t('home.upload.samples') }}：</span>
      <button
        v-for="s in samples"
        :key="s.name"
        type="button"
        class="sample-thumb"
        :class="{ 'is-loading': sampleLoading }"
        :disabled="sampleLoading"
        :aria-busy="sampleLoading"
        :aria-label="s.label"
        @click="loadSample(s.src)"
      >
        <img :src="s.thumb" :alt="s.label" loading="lazy" decoding="async" />
        <span class="sample-tag">{{ s.label }}</span>
      </button>
    </div>
    </template>

    <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="onFileChange" />
    <input ref="cameraInput" type="file" accept="image/*" capture="environment" hidden @change="onCameraChange" />

    <!-- 预览卡片 + 分析按钮 -->
    <div v-if="previewUrl" id="preview-card" class="preview-card glass-card">
      <div class="preview-img-wrap" :class="{ scanning: analyzing }">
        <img :src="previewUrl" :alt="t('home.upload.preview_alt')" class="preview-img" />
        <div v-if="analyzing" class="scan-line"></div>
        <div v-if="analyzing" class="scan-overlay">
          <span class="spinner"></span>
          <span data-testid="analysis-status" class="scan-text" role="status" aria-live="polite" aria-atomic="true">{{ scanLabel }}</span>
        </div>
      </div>
      <div v-if="fileInfo" class="preview-info" aria-live="polite">
        <span><strong>{{ fileInfo.name }}</strong></span>
        <span><strong>{{ fileInfo.size }}</strong></span>
        <span><strong>{{ fileInfo.dimensions }}</strong></span>
      </div>
      <div v-if="qualityWarnings.length" data-testid="image-quality" class="quality-hints" role="status">
        <strong>{{ t('home.quality.intro') }}</strong>
        <ul>
          <li v-for="warning in qualityWarnings" :key="warning">
            {{ t(`home.quality.${warning}`) }}
            <button
              v-if="qualityExampleModes[warning]"
              class="text-link quality-example-link"
              type="button"
              :disabled="analyzing"
              :aria-label="`${t('home.quality.example')} · ${t(`guide.examples.${qualityExampleModes[warning]}.label`)}`"
              @click="openQualityExample(warning, $event)"
            >{{ t('home.quality.example') }}</button>
          </li>
        </ul>
      </div>
      <div class="preview-actions">
        <button v-if="selectedFile && uploadFile" class="btn" type="button" :disabled="analyzing || preparingFile" @click="analyze">
          <span v-if="analyzing" class="spinner small"></span>
          {{ analyzing ? t('home.upload.analyzing') : (errorMsg ? t('home.upload.retry') : t('home.upload.analyze')) }}
        </button>
        <button v-if="analyzing" data-testid="cancel-analysis" class="btn alt" type="button" @click="cancelAnalysis">{{ t('home.upload.cancel') }}</button>
        <button class="btn alt" type="button" @click="resetAll">{{ t('home.upload.clear') }}</button>
      </div>
      <p v-if="errorMsg" class="error-msg">{{ errorMsg }}</p>
      <div v-if="showOnboardingTip" class="onboarding-tip">{{ t('home.upload.onboarding') }}</div>
    </div>
  </section>

  <!-- ============ 骨架屏 ============ -->
  <section v-if="analyzing && !lastResult">
    <div class="section-head">
      <h2 class="section-title">{{ t('home.result.analyzing') }}</h2>
    </div>
    <div class="skeleton-grid">
      <div class="skeleton tall"></div>
      <div class="skeleton"></div>
      <div class="skeleton"></div>
      <div class="skeleton"></div>
    </div>
  </section>

  <!-- ============ 结果区 ============ -->
  <section v-if="lastResult" id="result-section">
    <div class="section-head">
      <h2 class="section-title">{{ t('home.result.report_title') }}</h2>
      <div class="result-toolbar">
        <span class="health-chip" :class="{ online: apiHealthy, offline: apiHealthy === false }">{{ healthLabel }}</span>
        <button class="btn alt small" type="button" @click="exportPDF">{{ t('home.export') }}</button>
      </div>
    </div>

    <p v-if="resultHistoryUnsaved" class="storage-warning" role="status">{{ t('home.history.result_not_saved') }}</p>

    <!-- 置信度横幅 -->
    <div v-if="confBannerType === 'mid' && showMidWarning" class="conf-banner mid">
      <span>{{ formatMessage('home.result.warning_mid', { confidence: Math.round((lastResult.confidence_score ?? 0) * 100) }) }}</span>
      <button class="warning-dismiss" type="button" :aria-label="t('home.result.close_warning')" @click="dismissConfidenceWarning('mid', $event)">✕</button>
    </div>
    <div v-if="confBannerType === 'low' && showLowWarning && !showLowConfidenceModal" class="conf-banner low">
      <span>{{ formatMessage('home.result.warning_low', { confidence: Math.round((lastResult.confidence_score ?? 0) * 100) }) }}</span>
      <button class="warning-dismiss" type="button" :aria-label="t('home.result.close_warning')" @click="dismissConfidenceWarning('low', $event)">✕</button>
    </div>

    <div class="tabs" role="tablist" :aria-label="t('home.result.report_title')" @keydown="onTabKeydown">
      <button
        v-for="tab in resultTabs"
        :key="tab"
        :id="`result-tab-${tab}`"
        type="button"
        role="tab"
        :aria-controls="`result-panel-${tab}`"
        :aria-selected="activeTab === tab"
        :tabindex="activeTab === tab ? 0 : -1"
        :class="['tab', { active: activeTab === tab }]"
        @click="activateResultTab(tab)"
      >{{ t(`home.result.tabs.${tab}`) }}</button>
    </div>

    <div v-show="activeTab === 'overview'" id="result-panel-overview" role="tabpanel" aria-labelledby="result-tab-overview" class="tab-panel">
      <div class="result-primary-card glass-card">
        <figure v-if="lastOriginalImage || previewUrl" class="result-photo">
          <img :src="lastOriginalImage || previewUrl" :alt="t('home.upload.preview_alt')" />
          <figcaption>{{ t(lastImageOrigin === 'history' ? 'home.provenance.history_image' : 'home.provenance.current_image') }}</figcaption>
        </figure>
        <figure v-else class="result-photo result-photo-empty">
          <figcaption>{{ t('home.pdf.no_image') }}</figcaption>
        </figure>
        <div class="result-primary-copy">
          <span class="result-kicker">{{ t('home.result.result_kicker') }}</span>
          <div class="freshness-card" :class="`freshness-${confidenceLevel(lastResult.confidence_score) === 'low' ? 'all' : freshnessMeta(lastResult.freshness_level).key}`">
            <span class="freshness-indicator" aria-hidden="true"></span>
            <div><strong>{{ confidenceLevel(lastResult.confidence_score) === 'low' ? t('home.result.unreliable') : freshnessMeta(lastResult.freshness_level).label }}</strong></div>
          </div>
          <div class="result-action-block">
            <span class="result-action-label">{{ t('home.result.result_action_label') }}</span>
            <p class="result-action">{{ resultActionText }}</p>
            <button class="result-link" type="button" @click="activateResultTab('vision', true)">
              {{ t('home.result.show_details') }} <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
        <div class="result-primary-confidence">
          <span class="panel-title">{{ t('home.result.confidence') }}</span>
          <div class="primary-gauge-wrap">
            <svg class="primary-gauge" viewBox="0 0 120 120" width="140" height="140" aria-hidden="true">
              <circle cx="60" cy="60" :r="gaugeRadius" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="10" />
              <circle
                cx="60" cy="60" :r="gaugeRadius" fill="none" :stroke="gaugeColor" stroke-width="10"
                stroke-linecap="round" :stroke-dasharray="gaugeCircumference" :stroke-dashoffset="gaugeOffset"
                transform="rotate(-90 60 60)" class="gauge-arc"
              />
              <text x="60" y="57" text-anchor="middle" dominant-baseline="central" class="primary-gauge-num">
                {{ Math.round((lastResult.confidence_score ?? 0) * 100) }}%
              </text>
              <text x="60" y="75" text-anchor="middle" class="primary-gauge-cap">{{ t('home.result.confidence_model_score') }}</text>
            </svg>
          </div>
          <small>{{ t('home.result.score_rule') }}</small>
        </div>
      </div>

      <div class="prob-card glass-card">
        <h3 class="block-title">{{ t('home.result.distribution') }}</h3>
        <div v-for="p in probEntries" :key="p.level" class="prob-row">
          <span class="prob-label" :style="{ color: p.color }">{{ p.label }}</span>
          <div class="prob-bar">
            <div class="prob-fill" :style="{ width: (p.value * 100) + '%', background: p.color }"></div>
          </div>
          <span class="prob-val">{{ (p.value * 100).toFixed(1) }}%</span>
        </div>
      </div>
    </div>

    <div v-show="activeTab === 'vision'" id="result-panel-vision" role="tabpanel" aria-labelledby="result-tab-vision" class="tab-panel">
      <GradCamComparisonCard
        :key="comparisonKey"
        :original="comparisonImage || lastOriginalImage"
        :heatmap="lastHeatmap"
        :aligned="Boolean(comparisonImage)"
      />
    </div>

    <div v-show="activeTab === 'inference'" id="result-panel-inference" role="tabpanel" aria-labelledby="result-tab-inference" class="tab-panel" tabindex="0">
      <InferenceDetails
        :model="lastResult.model_version ? modelDisplayName(lastResult.model_version) : ''"
        :duration="lastDuration"
        :provenance="lastProvenance"
        :result-time="lastResult.timestamp"
      />
    </div>
  </section>

  <!-- ============ 历史记录 ============ -->
  <section>
    <div class="section-head">
      <h2 ref="historyHeading" class="section-title" tabindex="-1">{{ t('home.history.title') }} ({{ history.length }}/{{ MAX_HISTORY }})</h2>
      <button v-if="history.length" class="btn alt small" type="button" @click="requestClearHistory">{{ t('home.history.clear') }}</button>
    </div>
    <div class="history-controls">
      <input
        ref="historySearch"
        v-model="searchQuery"
        class="history-search"
        type="search"
        :aria-label="t('home.history.search')"
        :placeholder="t('home.history.search_placeholder')"
        @focus="keepHistorySearchVisible"
        @input="keepHistorySearchVisible"
      />
      <div class="select-field">
        <select v-model="filterType" class="select-field__native" :aria-label="t('home.history.title')">
          <option value="all">{{ t('home.history.filter_all') }}</option>
          <option value="high">{{ t('home.history.filter_high') }}</option>
          <option value="mid">{{ t('home.history.filter_mid') }}</option>
          <option value="low">{{ t('home.history.filter_low') }}</option>
          <option value="fav">{{ t('home.history.filter_fav') }}</option>
        </select>
        <span class="select-field__chevron" aria-hidden="true">⌄</span>
      </div>
    </div>
    <p v-if="storageError" class="storage-warning" role="alert">{{ t('home.history.storage_failed') }}</p>
    <p v-if="legacyCleanupFailed" class="storage-warning" role="status">{{ t('home.history.legacy_cleanup_failed') }}</p>
    <p class="sr-only" data-testid="history-match-status" role="status">
      {{ !history.length ? t('home.history.empty') : formatMessage('home.history.match_count', { count: filteredHistory.length }) }}
    </p>
    <div v-if="!history.length" class="glass-card empty-state">
      <h3>{{ t('home.history.empty') }}</h3>
      <p>{{ t('home.history.empty_help') }}</p>
      <a class="btn alt small" href="#uploadZone" @click.prevent="focusUpload">{{ t('home.history.go_upload') }}</a>
    </div>
    <div v-else-if="filterType === 'fav' && !history.some((record) => record.favorite)" class="glass-card empty-state">
      <h3>{{ t('home.history.empty_favorites') }}</h3>
      <p>{{ t('home.history.favorites_help') }}</p>
      <button class="btn alt small" type="button" @click="clearHistoryFilters">{{ t('home.history.show_all') }}</button>
    </div>
    <div v-else-if="!historyGroups.length" class="glass-card empty-state">
      <h3>{{ t('home.history.no_matches') }}</h3>
      <button class="btn alt small" type="button" @click="clearHistoryFilters">{{ t('home.history.clear_filters') }}</button>
    </div>
    <div v-else class="history-groups">
      <section v-for="{ key, entries } in historyGroups" :key="key ?? 'unknown'" class="history-group">
        <h3 class="history-group-title">
          <time v-if="key" :datetime="key" :title="entries[0].formatted?.date">{{ historyGroupTitle(key, entries[0].formatted?.date) }}</time>
          <template v-else>{{ t('home.history.unknown_date') }}</template>
        </h3>
        <ul class="history-list">
          <li v-for="{ record: rec, date, formatted } in entries" :key="rec.id" class="history-item">
            <button class="history-open" type="button" @click="loadHistoryRecord(rec)">
              <img v-if="rec.data" :src="rec.data" class="history-thumb" alt="" loading="lazy" />
              <span v-else class="history-thumb history-thumb-empty" aria-hidden="true">—</span>
              <span class="history-info">
                <span class="history-level" :style="{ color: rec.prediction && confidenceLevel(rec.prediction.confidence_score) === 'low' ? 'var(--muted)' : freshnessMeta(rec.prediction?.freshness_level).color }">
                  {{ rec.prediction && confidenceLevel(rec.prediction.confidence_score) === 'low' ? t('home.result.unreliable') : freshnessMeta(rec.prediction?.freshness_level).label }}
                </span>
                <span class="history-conf">
                  {{ rec.prediction ? ((rec.prediction.confidence_score ?? 0) * 100).toFixed(0) + '%' : '-' }}
                </span>
                <time v-if="date && formatted?.time" class="history-time" :datetime="date.dateTime">
                  <span class="sr-only">{{ t('home.history.recorded_time') }}</span>{{ formatted.time }}
                </time>
              </span>
            </button>
            <div class="history-actions">
              <button
                class="icon-btn"
                type="button"
                :class="{ active: rec.favorite }"
                :aria-label="t('home.history.filter_fav')"
                :aria-pressed="Boolean(rec.favorite)"
                @click="onToggleFavorite(rec.id, $event)"
              >{{ rec.favorite ? '★' : '☆' }}</button>
              <button
                class="icon-btn del"
                type="button"
                :aria-label="t('home.history.delete_record')"
                @click="onDeleteHistory(rec.id, $event)"
              >✕</button>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>

<style scoped>
/* ============ Hero ============ */
.hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: var(--space-3) 0 var(--space-4);
  gap: var(--space-3);
}
.hero-visual {
  display: grid;
  justify-items: center;
  align-items: center;
  min-width: 0;
}
.hero-eye-wrap {
  position: relative;
  width: clamp(136px, 35vw, 232px);
  aspect-ratio: 1;
  margin-bottom: var(--space-2);
}
.hero-tilt {
  display: grid;
  justify-items: center;
  align-content: center;
  text-align: center;
}
.hero-tilt-control {
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--surface-stroke);
  border-radius: var(--radius-md);
  background-color: var(--surface-panel);
  color: var(--foam);
  font-size: .8125rem;
  line-height: 1.25;
}
.hero-tilt-control:active { background-color: var(--surface-selected); }
.hero-tilt-status {
  max-width: 32ch;
  margin: 0;
  color: var(--muted);
  font-size: .75rem;
  line-height: 1.4;
}
.hero-eye-wrap::before {
  content: "";
  position: absolute;
  inset: -14px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(39, 208, 196, 0.35), transparent 70%);
  filter: blur(12px);
  z-index: -1;
  animation: pulseGlow 4s ease-in-out infinite;
}
.hero-eye {
  width: 100%; height: 100%;
  border-radius: 50%;
  border: 3px solid rgba(39, 208, 196, 0.5);
  box-shadow: 0 0 50px rgba(39, 208, 196, 0.3), inset 0 0 40px rgba(4, 22, 43, 0.5);
  animation: floatEye 6s ease-in-out infinite;
  transition: filter 0.6s var(--ease-decel);
  overflow: hidden;
}
.hero-visual.is-tilting .hero-eye { animation-play-state: paused; }
@keyframes floatEye { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
.hero-sparkle {
  position: absolute; color: #bdf6ef; line-height: 1; pointer-events: none;
  text-shadow: 0 0 8px rgba(39, 208, 196, 0.8); opacity: 0;
  animation: sparkleTwinkle 3.2s ease-in-out infinite; z-index: 2;
}
.hero-sparkle--1 { top: 4%; right: 8%; font-size: 18px; }
.hero-sparkle--2 { bottom: 12%; left: 4%; font-size: 13px; animation-delay: 1.1s; }
.hero-sparkle--3 { top: 16%; left: 2%; font-size: 12px; animation-delay: 2.1s; }
@keyframes sparkleTwinkle {
  0%, 100% { opacity: 0; transform: scale(0.6) rotate(0deg); }
  50% { opacity: 0.9; transform: scale(1) rotate(20deg); }
}
@keyframes pulseGlow { 0%, 100% { opacity: 0.65; transform: scale(0.96); } 50% { opacity: 1; transform: scale(1.04); } }
.hero-title {
  font-family: var(--font-display);
  font-size: clamp(28px, 4.5vw, 56px);
  font-weight: 700;
  line-height: 1.24;
  letter-spacing: 0.01em;
  margin: 0;
  color: var(--page-title-color);
  overflow-wrap: anywhere;
  text-wrap: balance;
}
.hero-desc { font-size: clamp(15px, 1.45vw, 18px); color: var(--muted); margin: 0 0 var(--space-2); max-width: 53ch; }
.hero-actions {
  display: flex; align-items: stretch; justify-content: center; flex-wrap: wrap;
  gap: var(--space-2);
}
.hero-action-primary, .hero-action-secondary {
  display: inline-flex; align-items: center; justify-content: center;
  min-height: 44px; padding: 10px 18px; border-radius: var(--radius-md);
  font-size: 14px; font-weight: 700; text-decoration: none;
  transition: transform var(--transition-fast), background-color var(--transition-fast),
    border-color var(--transition-fast), box-shadow var(--transition-fast);
}
.hero-action-primary { gap: var(--space-3); color: var(--ink); background: var(--action-fill); box-shadow: var(--action-shadow); }
.hero-action-secondary { color: var(--foam); border: 1px solid var(--border-hover); background: rgba(255, 255, 255, 0.035); }
.hero-action-secondary:is(:focus-visible, :active) { border-color: var(--aqua); background: var(--surface-selected); }
.hero-actions a:focus-visible { border-radius: var(--radius-md); }
.hero-badges { display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-3); }
.hero-evidence-strip { gap: var(--space-1) 0; margin-top: var(--space-1); }
.hero-evidence-item {
  display: inline-flex; align-items: baseline; gap: 5px; padding: 0 14px;
  color: var(--muted); font-size: 12px; line-height: 1.4;
  border-right: 1px solid rgba(189, 246, 239, 0.16); background: transparent;
}
.hero-evidence-item:first-child { padding-left: 0; }
.hero-evidence-item:last-child { border-right: 0; }
.hero-evidence-item strong { color: var(--foam); font-weight: 700; font-variant-numeric: tabular-nums; }

@media (min-width: 1024px), (min-width: 550px) and (max-height: 500px) and (orientation: landscape) {
  .hero {
    min-height: clamp(360px, 49vh, 500px);
    display: grid;
    grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr);
    align-content: center;
    align-items: start;
    gap: var(--space-4) clamp(24px, 5vw, 72px);
    text-align: start;
  }
  .hero-visual {
    grid-column: 2;
    grid-row: 1 / span 4;
    place-self: center;
    width: 100%;
  }
  .hero-eye-wrap {
    width: min(100%, 290px);
    margin: 0;
  }
  .hero > :not(.hero-visual) { grid-column: 1; }
  .hero-actions, .hero-badges { justify-content: flex-start; }
}

@media (min-width: 550px) and (max-height: 500px) and (orientation: landscape) {
  :global(main:has(> .hero)) { padding-block-start: calc(var(--navbar-h) + var(--space-4)); }
  .hero {
    min-height: auto;
    grid-template-columns: minmax(0, 1fr) clamp(104px, 20vw, 168px);
    gap: var(--space-2) var(--space-3);
    padding-block-start: 0;
  }
  .hero-title { font-size: clamp(26px, 4vw, 40px); }
  .hero-desc { margin: 0; line-height: 1.5; }
  .hero-eye-wrap { width: 100%; }
}

@media (max-width: 360px) and (max-height: 680px) {
  .hero { gap: var(--space-2); }
  .hero-visual:has(.hero-tilt) { grid-template-columns: auto minmax(0, 1fr); gap: var(--space-3); }
  .hero-eye-wrap { width: 96px; margin-bottom: 0; }
  .hero-desc { margin-bottom: var(--space-1); }
}

/* ============ 上传区 ============ */
.section-hint { color: var(--muted); font-size: 12px; }
.upload-zone {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center;
  padding: clamp(32px, 6vw, 56px) var(--space-5);
  border: 2px dashed var(--border);
  border-radius: var(--radius-xl);
  background: var(--card);
  backdrop-filter: blur(10px);
  cursor: pointer;
  transition: border-color var(--transition), background var(--transition), transform var(--transition);
  min-height: 240px;
}
.upload-zone:hover, .upload-zone:focus-visible {
  border-color: var(--aqua); background: var(--card-hover);
  outline: none;
}
.upload-zone.is-drag {
  border-color: var(--aqua);
  background: rgba(39, 208, 196, 0.1);
  transform: scale(1.01);
}
.upload-icon {
  width: 72px; height: 72px; margin-bottom: var(--space-4); border-radius: 50%;
  display: grid; place-items: center;
  background: radial-gradient(circle at 30% 30%, rgba(39, 208, 196, 0.25), rgba(17, 133, 184, 0.15));
  border: 1px solid var(--border-hover);
}
.upload-eye {
  width: 34px; height: 34px; border-radius: 50%;
  background: radial-gradient(circle, var(--ink) 0%, var(--ink) 34%, var(--aqua) 36%, #bdf6ef 100%);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.18), 0 0 14px rgba(39, 208, 196, 0.35);
}
.upload-text { font-size: 17px; font-weight: 600; color: var(--foam); margin: 0 0 var(--space-2); }
.upload-meta { font-size: 13px; color: var(--muted); margin: 0; line-height: 1.7; }
.privacy-note { margin: 12px auto 0; max-width: 560px; color: var(--muted); font-size: 12px; line-height: 1.6; text-align: center; }
.upload-cta-group { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; margin-top: var(--space-4); }
.upload-cta {
  padding: 10px 22px; min-height: 44px; border-radius: var(--radius-md);
  background: var(--action-fill);
  color: var(--ink); font-weight: 600; font-size: 14px;
  box-shadow: var(--action-shadow);
  transition: transform var(--transition-fast), box-shadow var(--transition-fast),
    border-color var(--transition-fast), background-color var(--transition-fast);
}
.upload-cta.alt {
  background: var(--card); color: var(--foam); border: 1px solid var(--border);
  box-shadow: none;
}
.upload-cta.alt:is(:focus-visible, :active) { border-color: var(--border-hover); background: var(--card-hover); }
:is(.hero-action-primary, .hero-action-secondary, .upload-cta):active:not(:disabled) {
  box-shadow: var(--action-press-shadow);
}

/* ============ 示例图片 ============ */
.samples {
  display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3);
  margin-top: var(--space-4);
}
.samples-label { font-size: 13px; color: var(--muted); }
.sample-thumb {
  position: relative; width: 88px; height: 88px; border-radius: var(--radius-md);
  overflow: hidden; border: 1px solid var(--border); padding: 0;
  transition: transform var(--transition), border-color var(--transition);
}
.sample-thumb:hover { border-color: var(--border-hover); }
.sample-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.sample-tag {
  position: absolute; left: 6px; right: 6px; bottom: 6px;
  font-size: 10.5px; color: var(--foam); text-align: center;
  padding: 3px 6px; border-radius: 999px;
  background: rgba(4, 22, 43, 0.92);
  border: 1px solid rgba(39, 208, 196, 0.45);
}
@media (max-width: 480px) {
  .samples { display: grid; grid-template-columns: repeat(3, minmax(0, 88px)); gap: var(--space-2); }
  .samples-label { grid-column: 1 / -1; }
  .sample-thumb { width: 100%; height: auto; aspect-ratio: 1; }
}

/* ============ 预览卡片 ============ */
.preview-card { margin-top: var(--space-5); }
.preview-img-wrap {
  position: relative; border-radius: var(--radius-lg); overflow: hidden;
  max-height: 420px; background: var(--ink);
}
.preview-img { width: 100%; max-height: 420px; object-fit: contain; display: block; }
.preview-img-wrap.scanning::after {
  content: ""; position: absolute; left: 0; right: 0; top: 0; height: 3px;
  background: linear-gradient(90deg, transparent, var(--aqua), transparent);
  box-shadow: 0 0 16px var(--aqua);
  animation: scan 1.6s linear infinite;
}
@keyframes scan { 0% { top: 0; } 100% { top: 100%; } }
.scan-line {
  position: absolute; left: 0; right: 0; top: 0; height: 3px;
  background: linear-gradient(90deg, transparent, var(--aqua), transparent);
  box-shadow: 0 0 16px var(--aqua);
  animation: scan 1.6s linear infinite;
}
.scan-overlay {
  position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 10px;
  background: rgba(4, 22, 43, 0.55); backdrop-filter: blur(2px);
}
.scan-text { color: var(--aqua); font-size: 14px; font-weight: 600; letter-spacing: 1px; }
.spinner {
  width: 28px; height: 28px; border-radius: 50%;
  border: 3px solid rgba(255,255,255,0.18); border-top-color: var(--aqua);
  animation: spin 0.9s linear infinite;
}
.spinner.small { width: 16px; height: 16px; border-width: 2px; border-top-color: var(--ink); }
@keyframes spin { to { transform: rotate(360deg); } }
.preview-actions {
  display: flex; gap: 12px; flex-wrap: wrap; margin-top: var(--space-4);
}
.preview-info {
  display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-3);
  margin-top: var(--space-3); color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums;
}
.preview-info span { display: inline-flex; align-items: center; gap: 5px; }
.preview-info strong { color: var(--foam); font-weight: 600; }
.onboarding-tip {
  position: relative; width: fit-content; margin: var(--space-4) auto 0;
  padding: 10px 18px; border-radius: 12px; color: var(--ink);
  background: linear-gradient(135deg, var(--aqua), var(--sea));
  font-size: 13px; font-weight: 600; box-shadow: 0 8px 28px rgba(39, 208, 196, 0.3);
}
.onboarding-tip::before {
  content: ""; position: absolute; top: -7px; left: 50%; width: 14px; height: 14px;
  background: var(--aqua); transform: translateX(-50%) rotate(45deg);
}
.btn.small { padding: 9px 14px; font-size: 13px; min-height: 44px; }
.btn:disabled { opacity: 0.6; cursor: not-allowed; transform: none; }
.btn .spinner { margin-right: 2px; }
.error-msg {
  margin: var(--space-3) 0 0; color: var(--fresh-low); font-size: 13.5px;
  padding: 10px 14px; background: rgba(239, 68, 68, 0.1);
  border: 1px solid rgba(239, 68, 68, 0.3); border-radius: var(--radius-md);
}
.upload-error { margin-inline: 0; }
.quality-hints {
  margin-top: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--surface-stroke);
  border-inline-start: 3px solid var(--aqua);
  border-radius: var(--radius-md);
  background: var(--surface-panel);
  color: var(--foam);
  font-size: 13.5px;
}
.quality-hints ul { margin: var(--space-1) 0 0; padding-inline-start: var(--space-5); }
.quality-example-link { display: block; min-height: 44px; padding: 0; border: 0; background: none; font: inherit; text-align: start; cursor: pointer; }
:global(.app-dialog-surface.photo-example-panel) { width: min(100%, 750px); }
.photo-dialog-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-4); }
.photo-dialog-heading h2 { margin: 0; font-size: 1.25rem; }
.photo-dialog-heading button { min-height: 44px; }
.photo-guide-link { margin-top: var(--space-2); }

/* ============ 骨架屏 ============ */
.skeleton-grid {
  display: grid; grid-template-columns: 1.4fr 1fr; gap: var(--space-4);
}
.skeleton {
  height: 120px; border-radius: var(--radius-lg);
  background: linear-gradient(100deg, var(--card) 30%, var(--card-hover) 50%, var(--card) 70%);
  background-size: 200% 100%;
  animation: shimmer 1.4s ease-in-out infinite;
}
.skeleton.tall { height: 240px; grid-row: span 2; }
@keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

/* ============ 置信度横幅 ============ */
.conf-banner {
  display: flex; align-items: center; gap: 8px; padding: 10px 12px 10px 16px; border-radius: var(--radius-md);
  font-size: 13.5px; font-weight: 600; margin-bottom: var(--space-4);
  border: 1px solid transparent;
}
.warning-dismiss { margin-inline-start: auto; min-width: 44px; min-height: 44px; border-radius: var(--radius-sm); color: inherit; }
.warning-dismiss:hover { opacity: 1; background: rgba(255, 255, 255, 0.08); }
.warning-dismiss:focus-visible { outline: 2px solid var(--aqua); outline-offset: 2px; }
.conf-banner.mid {
  color: var(--fresh-mid);
  background: rgba(217, 119, 6, 0.12);
  border-color: rgba(217, 119, 6, 0.35);
}
.conf-banner.low {
  color: var(--fresh-low);
  background: rgba(239, 68, 68, 0.12);
  border-color: rgba(239, 68, 68, 0.35);
}

/* ============ 结果首屏层级 ============ */
.result-toolbar {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  max-width: 100%;
  padding: 4px;
  border: 1px solid rgba(189, 246, 239, 0.12);
  border-radius: var(--radius-card);
  background: rgba(0, 8, 20, 0.2);
}
.health-chip {
  display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px;
  border: 1px solid var(--border); border-radius: 999px; color: var(--muted); font-size: 11px;
}
.health-chip::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.health-chip.online { color: var(--fresh-high); border-color: rgba(16, 185, 129, 0.28); }
.health-chip.offline { color: var(--fresh-low); border-color: rgba(239, 68, 68, 0.3); }
.result-primary-card {
  display: grid;
  grid-template-columns: minmax(0, 210px) minmax(0, 1.35fr) minmax(168px, 0.65fr);
  gap: var(--space-4);
  align-items: center; margin-bottom: var(--space-4); padding: clamp(20px, 4vw, 28px);
  border: 1px solid rgba(39, 208, 196, 0.28); border-left: 3px solid var(--aqua);
  border-radius: var(--radius-xl);
  background: linear-gradient(135deg, rgba(13, 62, 78, 0.62), rgba(6, 24, 44, 0.9));
  box-shadow: 0 18px 45px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(189, 246, 239, 0.08);
}
.result-photo {
  position: relative; margin: 0; aspect-ratio: 1; overflow: hidden;
  border-radius: var(--radius-lg); background: var(--ink);
  border: 1px solid var(--border);
}
.result-photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
.result-photo figcaption { position: absolute; right: 8px; bottom: 8px; left: 8px; padding: 4px 8px; border-radius: 6px; background: rgba(0, 8, 20, .78); color: var(--foam); font-size: 11px; text-align: center; }
.result-photo-empty { display: flex; align-items: center; justify-content: center; color: var(--muted); }
.result-photo-empty figcaption { position: static; background: transparent; }
.result-primary-copy { display: flex; flex-direction: column; justify-content: center; min-width: 0; }
.result-kicker, .result-action-label { display: block; color: var(--aqua); font-size: 12px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; }
.freshness-card { display: flex; align-items: center; gap: 12px; margin-top: 10px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: rgba(0, 8, 20, 0.2); }
.freshness-card strong { display: block; font-family: var(--font-display); font-size: clamp(24px, 4.4vw, 38px); line-height: 1.15; }
.freshness-indicator { width: 11px; height: 48px; flex: 0 0 11px; border-radius: 999px; background: var(--muted); box-shadow: 0 0 18px currentColor; }
.freshness-high { color: var(--fresh-high); }
.freshness-mid { color: var(--fresh-mid); }
.freshness-low { color: var(--fresh-low); }
.freshness-high .freshness-indicator, .freshness-mid .freshness-indicator, .freshness-low .freshness-indicator { background: currentColor; }
.result-action-block { margin-top: 24px; padding-top: 16px; border-top: 1px solid rgba(189, 246, 239, 0.14); }
.result-action { margin: 7px 0 0; max-width: 46em; color: var(--foam); font-size: 15px; line-height: 1.7; }
.result-link {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 44px;
  margin-top: var(--space-2);
  padding: var(--space-2) 0;
  color: var(--aqua);
  font-size: 13px;
  font-weight: 700;
}
.result-link:hover { color: var(--foam); }
.result-primary-confidence { display: flex; flex-direction: column; justify-content: center; min-width: 0; padding: 16px; border: 1px solid rgba(189, 246, 239, 0.1); border-radius: var(--radius-lg); background: rgba(0, 8, 20, 0.34); }
.result-primary-confidence .panel-title { margin-bottom: 8px; color: var(--foam); font-size: 14px; font-weight: 700; }
.primary-gauge-wrap { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.primary-gauge { display: block; max-width: 100%; }
.primary-gauge-num { fill: var(--foam); font-family: var(--font-display); font-size: 21px; font-weight: 800; }
.primary-gauge-cap { fill: var(--muted); font-size: 8px; }

/* ============ Tabs ============ */
.tabs {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-1); padding: var(--space-1);
  border-radius: var(--radius-md); background: var(--card);
  border: 1px solid var(--border); margin-bottom: var(--space-4);
}
.tab {
  min-width: 0; min-height: 44px; padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm);
  font-size: 13.5px; font-weight: 600; color: var(--muted);
  border: 1px solid transparent;
  transition: color var(--transition-fast), background-color var(--transition-fast), border-color var(--transition-fast);
  line-height: 1.25;
}
.tab:is(:focus-visible, :active) { color: var(--foam); }
.tab.active {
  color: var(--foam);
  background-color: var(--card-hover);
  background-color: var(--surface-selected);
  border-color: var(--border-hover);
  border-block-end-color: var(--aqua);
}

/* ============ 概览 ============ */
.gauge-arc { transition: stroke-dashoffset 1s var(--ease-decel); }

.prob-card { margin-bottom: var(--space-4); }
.block-title { font-size: 15px; font-weight: 700; color: var(--foam); margin: 0 0 var(--space-3); }
.prob-row {
  display: grid; grid-template-columns: 90px 1fr 56px; align-items: center;
  gap: var(--space-3); margin-bottom: var(--space-2);
}
.prob-label { font-size: 13px; font-weight: 600; }
.prob-bar { height: 10px; border-radius: 999px; background: rgba(255,255,255,0.12); overflow: hidden; }
.prob-fill { height: 100%; border-radius: 999px; transition: width 0.8s var(--ease-decel); }
.prob-val { font-size: 12.5px; color: var(--muted); text-align: right; font-variant-numeric: tabular-nums; }

/* ============ 空状态 ============ */
.empty-state {
  text-align: center; padding: var(--space-6); color: var(--muted); font-size: 14px;
}
.empty-state h3 { margin: 0; color: var(--foam); font-size: 1rem; }
.empty-state p { margin: var(--space-2) 0 0; }
.empty-state .btn { display: inline-flex; align-items: center; min-height: 44px; margin-top: var(--space-3); }

/* ============ 历史记录 ============ */
.history-controls {
  display: flex; gap: var(--space-3); margin-bottom: var(--space-4); flex-wrap: wrap;
}
.history-search {
  flex: 1; min-width: min(180px, 100%); min-height: 44px; padding: 10px 14px;
  scroll-margin-block: var(--navbar-anchor-offset, calc(var(--navbar-h) + var(--space-5))) var(--space-3);
  border-radius: var(--radius-md); background: var(--card);
  border: 1px solid var(--border); color: var(--foam); font-size: 14px;
  font-family: inherit;
  transition: border-color var(--transition);
}
.history-search:focus { border-color: var(--aqua); }
.history-search:focus-visible { border-radius: var(--radius-md); }
.history-search::placeholder { color: var(--muted); }
@media (max-width: 640px) {
  .history-search { font-size: 16px; }
}
.history-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
.history-groups { display: grid; gap: var(--space-5); }
.history-group { margin-bottom: 0; }
.history-group-title { margin: 0 0 var(--space-2); color: var(--foam); font-size: 14px; }
.history-item {
  display: flex; align-items: center; gap: var(--space-3); padding: 10px 14px;
  border-radius: var(--radius-md); background: var(--card); border: 1px solid var(--border);
  transition: border-color var(--transition-fast), background-color var(--transition-fast);
}
.history-item:hover, .history-item:focus-within { border-color: var(--border-hover); background: var(--card-hover); }
.history-open {
  display: flex; align-items: center; gap: var(--space-3); flex: 1; min-width: 0; min-height: 44px;
  padding: 0; text-align: start; overflow-wrap: anywhere;
}
.history-thumb {
  width: 48px; height: 48px; border-radius: var(--radius-sm); object-fit: cover;
  flex-shrink: 0; border: 1px solid var(--border);
}
.history-info { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.history-level { font-size: 14px; font-weight: 700; }
.history-conf { font-size: 12px; color: var(--muted); }
.history-time { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
.history-thumb-empty { display: inline-grid; place-items: center; color: var(--muted); background: var(--card-hover); }
.storage-warning { margin: 0 0 var(--space-4); padding: 12px 14px; border: 1px solid rgba(226, 112, 89, .55); border-radius: var(--radius-md); color: var(--foam); background: rgba(133, 43, 39, .22); font-size: 13px; line-height: 1.6; }
.history-undo {
  position: fixed; z-index: var(--z-toast); inset-inline: var(--space-3);
  inset-block-end: calc(max(var(--safe-area-bottom), var(--history-viewport-inset)) + var(--space-4));
  max-width: 440px; margin-inline: auto;
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-hover); border-radius: var(--radius-md);
  background: var(--surface-panel); color: var(--foam); box-shadow: var(--shadow-popover);
}
.history-undo button { min-height: 44px; }
.history-actions { display: flex; gap: 4px; flex-shrink: 0; }
.icon-btn {
  width: 44px; height: 44px; border-radius: 8px; display: grid; place-items: center;
  font-size: 14px; color: var(--muted); background: transparent;
  border: 1px solid var(--border); transition: all var(--transition);
}
.icon-btn:hover { color: var(--aqua); border-color: var(--border-hover); background: var(--card-hover); }
.icon-btn.active { color: #f0a020; border-color: rgba(240, 160, 32, 0.5); }
.icon-btn.del:hover { color: var(--fresh-low); border-color: rgba(239, 68, 68, 0.5); }

/* ============ 引导弹窗 ============ */
:global(.guide-dialog-panel) {
  width: min(100%, 420px);
}
:global(.app-dialog-surface.welcome-dialog-panel) {
  border-color: var(--surface-stroke);
}
.guide-modal {
  text-align: center;
}
.welcome-mark {
  margin: 0 auto var(--space-4);
}
.warning-mark {
  margin-bottom: var(--space-3);
  width: 80px; height: 80px; margin-inline: auto;
  display: grid; place-items: center; border-radius: 50%;
  background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.4);
  font-size: 34px; font-weight: 700; color: var(--fresh-low);
}
.guide-title {
  font-family: var(--font-display); font-size: 20px; font-weight: 800;
  color: var(--white); margin: 0 0 var(--space-2);
}
.guide-text {
  font-size: 13.5px; color: var(--muted); line-height: 1.7;
  margin: 0 0 var(--space-5);
}
.confidence-modal-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; }
.confidence-modal-actions .btn { flex: 1 1 150px; }

@media (hover: hover) and (pointer: fine) {
  .hero-action-primary:hover:not(:active), .upload-cta:hover:not(.alt, :disabled, :active) { box-shadow: var(--action-hover-shadow); }
  .hero-action-secondary:hover { border-color: var(--aqua); background: var(--surface-selected); }
  .upload-zone:hover { transform: translateY(-2px); }
  .upload-cta.alt:hover { border-color: var(--border-hover); background: var(--card-hover); }
  .sample-thumb:hover { transform: translateY(-3px) scale(1.04); }
  .tab:hover:not(.active) { color: var(--foam); background-color: var(--card-hover); }
}

@media (prefers-reduced-motion: no-preference) {
  :is(.hero-action-primary, .hero-action-secondary, .upload-cta):active:not(:disabled) {
    transform: scale(var(--action-press-scale));
  }
  .quality-hints, .history-undo { animation: feedback-appear var(--motion-fast) var(--ease-decel) both; }
}

/* ============ 响应式 ============ */
@media (max-width: 900px) {
  .result-primary-card { grid-template-columns: minmax(0, 180px) minmax(0, 1fr); }
  .result-primary-confidence { grid-column: 1 / -1; }
}
@media (max-width: 768px) {
  .hero-actions { width: 100%; }
  .hero-action-primary, .hero-action-secondary { flex: 1 1 0; min-width: 0; padding-inline: 12px; }
  .hero-evidence-strip { width: 100%; flex-wrap: wrap; }
  .hero-evidence-item { min-width: 0; padding-inline: 9px; }
  .hero-evidence-item:first-child { padding-left: 0; }
  .skeleton-grid { grid-template-columns: 1fr; }
  .skeleton.tall { grid-row: auto; height: 160px; }
  .section-head { flex-direction: column; align-items: flex-start; gap: 8px; }
  .prob-row { grid-template-columns: 72px 1fr 48px; }
}
@media (max-width: 640px) {
  .hero-action-primary { flex-basis: 100%; }
  .hero-action-secondary { flex: 1 1 calc(50% - var(--space-2)); }
  .hero-evidence-strip { column-gap: var(--space-3); }
  .hero-evidence-item { font-size: 11px; padding-inline: 0; border: 0; }
  .preview-info { gap: 8px 12px; font-size: 11px; }
  .preview-info span { min-width: 0; max-width: 100%; }
  .preview-info strong { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
  .result-toolbar { width: 100%; justify-content: space-between; }
  .result-primary-card { grid-template-columns: 1fr; padding: 18px 16px; gap: 16px; }
  .result-photo { width: 100%; max-width: 220px; margin-inline: auto; }
  .result-primary-confidence { grid-column: auto; padding: 14px 10px; }
  .tab { padding-inline: var(--space-1); font-size: 12.5px; }
  .history-thumb { width: 40px; height: 40px; }
  .preview-actions { flex-direction: column; }
  .preview-actions .btn { width: 100%; }
}

/* ============ 减少动画偏好 ============ */
@media (prefers-reduced-motion: reduce) {
  .hero-eye, .scan-line, .preview-img-wrap.scanning::after,
  .skeleton, .spinner { animation: none !important; }
  .hero-sparkle { animation: none !important; opacity: 1 !important; }
  .hero-eye-wrap::before { animation: none !important; opacity: 0.6 !important; }
  .gauge-arc, .prob-fill, .hero-action-primary, .hero-action-secondary { transition: none !important; }
}
</style>
