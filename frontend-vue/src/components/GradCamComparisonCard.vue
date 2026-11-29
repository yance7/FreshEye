<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from '@/i18n'

const props = defineProps<{
  original: string
  heatmap: string
  aligned: boolean
}>()

const { t } = useI18n()
const position = ref(50)
const originalState = ref<'loading' | 'ready' | 'error'>('loading')
const heatmapState = ref<'loading' | 'ready' | 'error'>('loading')
const squareHeatmap = ref(false)
const loading = computed(() =>
  (props.original && originalState.value === 'loading') || (props.heatmap && heatmapState.value === 'loading')
)
const heatmapReady = computed(() => Boolean(props.heatmap) && heatmapState.value === 'ready')
const originalReady = computed(() => Boolean(props.original) && originalState.value === 'ready')
const canCompare = computed(() => props.aligned && originalReady.value && heatmapReady.value && squareHeatmap.value)
const showOriginal = computed(() => originalReady.value && (canCompare.value || !heatmapReady.value))
const noImages = computed(() => !originalReady.value && !heatmapReady.value)
const fallbackMessage = computed(() => {
  if (!heatmapReady.value) return 'home.result.no_heatmap'
  if (!originalReady.value) return 'home.result.no_original'
  if (!props.aligned) return 'home.result.compare_history_unaligned'
  return 'home.result.compare_unaligned'
})

function onHeatmapLoad(event: Event): void {
  const image = event.currentTarget as HTMLImageElement
  squareHeatmap.value = image.naturalWidth === image.naturalHeight
  heatmapState.value = 'ready'
}

let pointer: { id: number; x: number; y: number; drag: boolean } | null = null
const touchSlop = 8

function setPosition(event: PointerEvent): void {
  const { left, width } = (event.currentTarget as HTMLElement).getBoundingClientRect()
  if (width > 0) position.value = Math.round(Math.max(0, Math.min(100, (event.clientX - left) / width * 100)))
}

function onPointerDown(event: PointerEvent): void {
  if (!event.isPrimary || event.button !== 0 || pointer) return
  const target = event.currentTarget as HTMLElement
  pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, drag: event.pointerType !== 'touch' }
  target.setPointerCapture(event.pointerId)
  if (pointer.drag) {
    target.focus({ preventScroll: true })
    setPosition(event)
  }
}

function onPointerMove(event: PointerEvent): void {
  if (!pointer || pointer.id !== event.pointerId) return
  const dx = Math.abs(event.clientX - pointer.x)
  const dy = Math.abs(event.clientY - pointer.y)
  if (dx >= touchSlop && dx > dy) pointer.drag = true
  if (pointer.drag) setPosition(event)
}

function onPointerUp(event: PointerEvent): void {
  if (!pointer || pointer.id !== event.pointerId) return
  const distance = Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y)
  if (pointer.drag || distance < touchSlop) setPosition(event)
  pointer = null
}

function clearPointer(event: PointerEvent): void {
  if (pointer?.id === event.pointerId) pointer = null
}

function onKeydown(event: KeyboardEvent): void {
  const steps: Record<string, number> = {
    ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, Home: -100, End: 100
  }
  const step = steps[event.key]
  if (typeof step !== 'number') return
  event.preventDefault()
  position.value = Math.max(0, Math.min(100, position.value + step))
}
</script>

<template>
  <section class="compare-wrap glass-card" aria-labelledby="gradcam-title">
    <h3 id="gradcam-title">{{ t('home.result.compare_title') }}</h3>
    <div class="compare-layout">
      <div class="compare-frame" :class="{ 'is-comparing': canCompare }" :style="{ '--compare-position': `${position}%` }">
        <img
          v-if="original"
          v-show="showOriginal"
          :src="original"
          :alt="t('home.result.original')"
          @load="originalState = 'ready'"
          @error="originalState = 'error'"
        />
        <img
          v-if="heatmap"
          v-show="heatmapReady"
          class="compare-heatmap"
          :src="heatmap"
          :alt="t('home.result.heatmap')"
          @load="onHeatmapLoad"
          @error="heatmapState = 'error'"
        />
        <div
          v-if="canCompare"
          class="compare-slider"
          role="slider"
          tabindex="0"
          :aria-label="t('home.result.compare_aria')"
          aria-describedby="gradcam-compare-hint"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="position"
          :aria-valuetext="`${position}%`"
          @pointerdown="onPointerDown"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="clearPointer"
          @lostpointercapture="clearPointer"
          @keydown="onKeydown"
        >
          <span class="compare-divider" aria-hidden="true"></span>
          <span class="compare-handle" aria-hidden="true">↔</span>
        </div>
        <span v-if="heatmapReady" class="compare-tag compare-tag--heatmap" aria-hidden="true">{{ t('home.result.heatmap') }}</span>
        <span v-if="showOriginal" class="compare-tag compare-tag--original" aria-hidden="true">{{ t('home.result.original') }}</span>
        <p v-if="loading || noImages" class="compare-placeholder" role="status">
          {{ t(loading ? 'home.result.compare_loading' : 'home.result.no_comparison_images') }}
        </p>
      </div>
      <div class="compare-copy">
        <h4>{{ t('home.result.compare_reading') }}</h4>
        <p class="vision-explain">{{ t('home.result.compare_desc') }}</p>
        <p v-if="canCompare" id="gradcam-compare-hint" class="compare-hint">{{ t('home.result.compare_hint') }}</p>
        <p v-else-if="!loading && !noImages" class="compare-hint" role="status">{{ t(fallbackMessage) }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.compare-wrap {
  container-type: inline-size;
  padding: var(--space-3);
}
.compare-wrap h3 {
  margin: 0 0 var(--space-4);
  color: var(--foam);
  font-size: 16px;
}
.compare-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  gap: var(--space-4);
}
.compare-frame {
  position: relative;
  width: min(100%, 480px);
  aspect-ratio: 1;
  overflow: hidden;
  isolation: isolate;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--ink);
}
.compare-frame img,
.compare-slider {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.compare-frame img {
  object-fit: contain;
  pointer-events: none;
  -webkit-user-drag: none;
}
/* The Space resizes the complete uploaded frame to a square before composing Grad-CAM. */
.is-comparing img {
  object-fit: fill;
}
.is-comparing .compare-heatmap {
  clip-path: inset(0 calc(100% - var(--compare-position)) 0 0);
}
.compare-slider {
  cursor: ew-resize;
  touch-action: pan-y pinch-zoom;
  user-select: none;
}
.compare-slider:focus-visible {
  outline-offset: -2px;
  border-radius: inherit;
}
.compare-divider,
.compare-handle {
  position: absolute;
  pointer-events: none;
  background: var(--foam);
}
.compare-divider {
  inset-block: 0;
  left: var(--compare-position);
  width: 2px;
  transform: translateX(-50%);
  box-shadow: 0 0 var(--space-1) var(--ink);
}
.compare-handle {
  top: 50%;
  left: clamp(calc(var(--space-4) + 1px), var(--compare-position), calc(100% - var(--space-4) - 1px));
  display: grid;
  place-items: center;
  width: var(--space-6);
  height: var(--space-6);
  transform: translate(-50%, -50%);
  border: 1px solid var(--ink);
  border-radius: 50%;
  color: var(--ink);
  font-size: 19px;
  line-height: 1;
}
.compare-tag,
.compare-placeholder {
  position: absolute;
  margin: 0;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-sm);
  color: var(--foam);
  background: var(--abyss);
  pointer-events: none;
}
.compare-tag {
  top: var(--space-2);
  font-size: 12px;
  font-weight: 700;
}
.compare-tag--heatmap { left: var(--space-2); }
.compare-tag--original { right: var(--space-2); }
.compare-placeholder {
  top: 50%;
  left: 50%;
  width: max-content;
  max-width: calc(100% - var(--space-4));
  transform: translate(-50%, -50%);
  text-align: center;
}
.compare-copy {
  max-width: 49ch;
}
.compare-copy h4 {
  margin: 0 0 var(--space-2);
  color: var(--foam);
  font-size: 16px;
}
.vision-explain,
.compare-hint {
  margin: 0;
  color: var(--muted);
  line-height: 1.65;
}
.compare-hint {
  margin-top: var(--space-3);
  font-size: 14px;
}
@media (min-width: 800px) {
  .compare-wrap { padding: var(--space-5); }
}
@container (min-width: 736px) {
  .compare-layout {
    grid-template-columns: minmax(0, min(46%, 480px)) minmax(0, 1fr);
    gap: var(--space-6);
  }
}
</style>
