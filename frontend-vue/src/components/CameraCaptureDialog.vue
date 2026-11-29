<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AccessibleDialog from '@/components/AccessibleDialog.vue'
import { useI18n } from '@/i18n'
import { useToast } from '@/composables/useToast'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  capture: [frame: HTMLCanvasElement]
  close: []
  fallback: []
}>()

const { t } = useI18n()
const { toast } = useToast()

let idSeed = 0
const dialogId = `camera-dialog-${++idSeed}`
const titleId = `${dialogId}-title`
const descriptionId = `${dialogId}-description`

const video = ref<HTMLVideoElement | null>(null)
const facingMode = ref<'environment' | 'user'>('environment')
const cameraStarting = ref(false)
const cameraError = ref(false)
const frameRatio = ref(16 / 9)

let stream: MediaStream | null = null
let requestGeneration = 0

function stopStream(target: MediaStream | null): void {
  target?.getTracks().forEach((track) => track.stop())
}

function stopActiveStream(): void {
  const active = stream
  stream = null
  if (video.value?.srcObject === active) video.value.srcObject = null
  stopStream(active)
}

function invalidateAndStop(): void {
  requestGeneration += 1
  stopActiveStream()
  cameraStarting.value = false
}

async function startCamera(): Promise<void> {
  const request = ++requestGeneration
  cameraStarting.value = true
  cameraError.value = false
  frameRatio.value = 16 / 9
  stopActiveStream()

  await nextTick()
  if (!props.open || request !== requestGeneration) return

  const getUserMedia = navigator.mediaDevices?.getUserMedia
  if (typeof getUserMedia !== 'function') {
    cameraError.value = true
    cameraStarting.value = false
    return
  }

  try {
    const nextStream = await getUserMedia.call(navigator.mediaDevices, {
      video: {
        facingMode: { ideal: facingMode.value },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    })

    if (!props.open || request !== requestGeneration) {
      stopStream(nextStream)
      return
    }

    const target = video.value
    if (!target) {
      stopStream(nextStream)
      cameraError.value = true
      return
    }

    stream = nextStream
    target.srcObject = nextStream
    try {
      await target.play()
    } catch {
      // Some browsers resolve the stream before autoplay is permitted; the user can still press Capture.
    }

    if (!props.open || request !== requestGeneration) {
      if (stream === nextStream) stopActiveStream()
      else stopStream(nextStream)
    }
  } catch {
    if (props.open && request === requestGeneration) cameraError.value = true
  } finally {
    if (request === requestGeneration) cameraStarting.value = false
  }
}

function handleClose(): void {
  invalidateAndStop()
  emit('close')
}

function handleDialogClose(): void {
  handleClose()
}

function handleFallback(): void {
  invalidateAndStop()
  emit('fallback')
}

async function flipCamera(): Promise<void> {
  if (cameraStarting.value || !props.open) return
  facingMode.value = facingMode.value === 'environment' ? 'user' : 'environment'
  await startCamera()
}

function updateFrameRatio(): void {
  const target = video.value
  if (target?.videoWidth && target.videoHeight) frameRatio.value = target.videoWidth / target.videoHeight
}

function captureCamera(): void {
  const target = video.value
  if (!stream || !target?.videoWidth || !target.videoHeight) {
    toast.error(t('home.camera.not_ready'))
    return
  }

  const frame = document.createElement('canvas')
  frame.width = target.videoWidth
  frame.height = target.videoHeight
  try {
    const context = frame.getContext('2d')
    if (!context) throw new Error('Camera frame cannot be drawn')
    context.drawImage(target, 0, 0, frame.width, frame.height)
  } catch {
    toast.error(t('home.camera.capture_failed'))
    return
  }

  emit('capture', frame)
  handleClose()
}

watch(() => props.open, (open) => {
  if (open) void startCamera()
  else invalidateAndStop()
}, { immediate: true, flush: 'post' })

onBeforeUnmount(invalidateAndStop)
</script>

<template>
  <AccessibleDialog
    :open="open"
    :title-id="titleId"
    :description-id="descriptionId"
    panel-class="camera-dialog-shell"
    @close="handleDialogClose"
  >
    <div class="camera-dialog">
      <div class="camera-dialog-head">
        <h2 :id="titleId">{{ t('home.camera.title') }}</h2>
        <button class="icon-btn" type="button" :aria-label="t('home.camera.close')" @click="handleClose">✕</button>
      </div>

      <p :id="descriptionId" class="camera-description">{{ t('home.camera.guide') }}</p>

      <div class="camera-viewfinder">
        <video ref="video" autoplay playsinline muted @loadedmetadata="updateFrameRatio" @resize="updateFrameRatio"></video>
        <div class="camera-guide" :style="{ '--camera-frame-ratio': frameRatio }" aria-hidden="true">
          <span class="camera-guide-ring"></span>
        </div>
        <div v-if="cameraStarting" class="camera-status" role="status" aria-live="polite"><span class="spinner"></span>{{ t('home.camera.starting') }}</div>
        <div v-else-if="cameraError" class="camera-status camera-error" role="alert">{{ t('home.camera.error') }}</div>
      </div>

      <p v-if="cameraError" class="camera-help">{{ t('home.camera.fallback_help') }}</p>
      <div class="camera-actions action-row">
        <button data-testid="camera-flip" class="btn alt" type="button" :disabled="cameraStarting || cameraError" @click="flipCamera">↻ {{ t('home.camera.flip') }}</button>
        <button data-testid="camera-capture" class="btn" type="button" :disabled="cameraStarting || cameraError" @click="captureCamera">⌾ {{ t('home.camera.capture') }}</button>
        <button v-if="cameraError" data-testid="camera-fallback" class="btn alt" type="button" @click="handleFallback">{{ t('home.camera.fallback') }}</button>
      </div>
    </div>
  </AccessibleDialog>
</template>

<style scoped>
:global(.app-dialog-surface.camera-dialog-shell) {
  width: min(100%, 620px);
  max-height: calc(100dvh - max(var(--space-4), env(safe-area-inset-top, 0px)) - max(var(--space-4), env(safe-area-inset-bottom, 0px)));
  margin-block: 0;
  padding: clamp(var(--space-3), 3vw, var(--space-5));
}

.camera-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.camera-dialog-head h2 { margin: 0; font-size: 18px; }
.camera-dialog-head .icon-btn { width: 44px; height: 44px; flex: none; }
.camera-description { margin: 0 0 var(--space-3); color: var(--muted); font-size: 13px; line-height: 1.6; }

.camera-viewfinder {
  position: relative;
  height: clamp(120px, 45dvh, 360px);
  container-type: size;
  overflow: hidden;
  border-radius: var(--radius-lg);
  background: var(--abyss);
  border: 1px solid var(--border);
}

.camera-viewfinder video { display: block; width: 100%; height: 100%; object-fit: contain; }
.camera-guide { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none; }
.camera-guide-ring {
  width: min(58%, 180px);
  /* Keep the circle inside the smaller edge of the visible, contained video. */
  width: min(68cqw, 68cqh, calc(68cqw / var(--camera-frame-ratio)), calc(68cqh * var(--camera-frame-ratio)), 16rem);
  aspect-ratio: 1;
  border: 2px solid var(--aqua);
  border-radius: 50%;
  box-shadow: 0 0 0 1px var(--abyss);
}
.camera-status {
  position: absolute;
  inset: auto var(--space-3) var(--space-3);
  display: flex;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--abyss);
  color: var(--foam);
  font-size: 13px;
  text-align: center;
}
.camera-error { border-color: var(--bad); }
.camera-help { margin: var(--space-2) 0 0; color: var(--muted); font-size: 13px; text-align: center; }
.camera-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-2);
  margin-top: var(--space-3);
  padding-bottom: env(safe-area-inset-bottom, 0px);
}

@media (max-width: 480px) {
  .camera-actions > * { flex: 1 1 auto; }
}

@media (max-height: 520px) and (orientation: landscape) {
  .camera-viewfinder { height: clamp(84px, 38dvh, 220px); }
  .camera-description { margin-bottom: var(--space-2); }
}
</style>
