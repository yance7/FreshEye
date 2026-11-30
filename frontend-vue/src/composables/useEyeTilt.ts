import { computed, onBeforeUnmount, onMounted, readonly, ref, watch, type Ref } from 'vue'

export const PUPIL_LIMIT = 14
const DEAD_ZONE = 2
const FULL_TILT = 18
const READING_TIMEOUT = 3000

type OrientationWithPermission = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>
}
type Tilt = { beta: number; gamma: number }
type Point = { x: number; y: number }
const center: Point = { x: 0, y: 0 }

function currentScreenAngle(): number {
  const angle = window.screen.orientation?.angle ?? window.orientation ?? 0
  return ((angle % 360) + 360) % 360
}

export function relativeTiltOffset(neutral: Tilt, sample: Tilt, screenAngle: number): Point {
  const beta = ((sample.beta - neutral.beta + 540) % 360) - 180
  const gamma = sample.gamma - neutral.gamma
  // The direction event uses the device's natural axes, while the pupil moves along the displayed axes.
  const offset = screenAngle === 90 ? { x: beta, y: -gamma }
    : screenAngle === 180 ? { x: -gamma, y: -beta }
      : screenAngle === 270 ? { x: -beta, y: gamma } : { x: gamma, y: beta }
  const length = Math.hypot(offset.x, offset.y)
  if (length <= DEAD_ZONE) return center
  const radius = Math.min(1, (length - DEAD_ZONE) / (FULL_TILT - DEAD_ZONE)) * PUPIL_LIMIT
  return { x: offset.x / length * radius, y: offset.y / length * radius }
}

export function useEyeTilt(
  eye: Readonly<Ref<HTMLElement | null>>,
  preferences: {
    coarsePointer: Readonly<Ref<boolean>>
    pageVisible: Readonly<Ref<boolean>>
    reduceMotion: Readonly<Ref<boolean>>
  },
  movePupil: (position: Point) => void
) {
  const supported = ref(false)
  const inView = ref(true)
  const engaged = ref(false)
  const confirmed = ref(false)
  const failed = ref(false)
  const canEnable = computed(() => supported.value && preferences.coarsePointer.value && !preferences.reduceMotion.value)
  const pending = computed(() => engaged.value && !confirmed.value)
  let generation = 0
  let granted = false
  let observer: IntersectionObserver | undefined
  let disposeScreenChange: (() => void) | undefined
  let deadline: number | undefined
  let frame: number | undefined
  let previousTime: number | undefined
  let neutral: Tilt | undefined
  let screenAngle = 0
  let target = center
  let displayed = center

  function clearDeadline(): void {
    window.clearTimeout(deadline)
    deadline = undefined
  }

  function centerPupil(): void {
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    frame = undefined
    previousTime = undefined
    target = displayed = center
    movePupil(center)
  }

  function disable(): void {
    generation++
    granted = false
    if (disposeScreenChange) stopListening()
    else if (engaged.value) centerPupil()
    engaged.value = false
    confirmed.value = false
  }

  function unavailable(): void {
    disable()
    failed.value = true
  }

  function recalibrate(angle: number): void {
    // A new orientation, visible viewport, or foreground session can have a different resting tilt.
    neutral = undefined
    screenAngle = angle
    centerPupil()
    clearDeadline()
    deadline = window.setTimeout(unavailable, READING_TIMEOUT)
  }

  function draw(time: number): void {
    frame = undefined
    const dx = target.x - displayed.x
    const dy = target.y - displayed.y
    if (Math.hypot(dx, dy) < 0.05) {
      displayed = target
      previousTime = undefined
    } else {
      const elapsed = previousTime === undefined ? 16 : Math.min(50, time - previousTime)
      const blend = 1 - Math.exp(-elapsed / 55)
      displayed = { x: displayed.x + dx * blend, y: displayed.y + dy * blend }
      previousTime = time
      frame = window.requestAnimationFrame(draw)
    }
    movePupil(displayed)
  }

  function onScreenChange(): void {
    const angle = currentScreenAngle()
    if (angle !== screenAngle) recalibrate(angle)
  }

  function onReading(event: DeviceOrientationEvent): void {
    const { beta, gamma } = event
    if (typeof beta !== 'number' || typeof gamma !== 'number' || !Number.isFinite(beta) || !Number.isFinite(gamma)) return
    onScreenChange()
    const sample = { beta, gamma }
    if (!neutral) {
      neutral = sample
      confirmed.value = true
      clearDeadline()
      return
    }
    target = relativeTiltOffset(neutral, sample, screenAngle)
    if (frame === undefined && (target.x !== displayed.x || target.y !== displayed.y)) {
      frame = window.requestAnimationFrame(draw)
    }
  }

  function stopListening(): void {
    window.removeEventListener('deviceorientation', onReading)
    disposeScreenChange?.()
    disposeScreenChange = undefined
    neutral = undefined
    clearDeadline()
    centerPupil()
  }

  function syncListening(): void {
    const shouldListen = engaged.value && granted && preferences.pageVisible.value && inView.value && canEnable.value
    if (!shouldListen) {
      if (disposeScreenChange) stopListening()
      return
    }
    if (disposeScreenChange) return
    const orientation = window.screen.orientation
    if (typeof orientation?.addEventListener === 'function') {
      orientation.addEventListener('change', onScreenChange)
      disposeScreenChange = () => orientation.removeEventListener('change', onScreenChange)
    } else {
      window.addEventListener('orientationchange', onScreenChange)
      disposeScreenChange = () => window.removeEventListener('orientationchange', onScreenChange)
    }
    recalibrate(currentScreenAngle())
    window.addEventListener('deviceorientation', onReading, { passive: true })
  }

  function toggle(): void {
    if (engaged.value) {
      disable()
      return
    }
    if (!canEnable.value || !preferences.pageVisible.value) return
    const orientation = window.DeviceOrientationEvent as OrientationWithPermission | undefined
    if (!window.isSecureContext || !orientation) {
      unavailable()
      return
    }
    const current = ++generation
    engaged.value = true
    failed.value = false
    centerPupil()
    if (!orientation.requestPermission) {
      granted = true
      syncListening()
      return
    }
    try {
      // The browser must see the permission request in the original button gesture.
      void orientation.requestPermission().then(permission => {
        if (current !== generation) return
        if (permission !== 'granted') {
          unavailable()
          return
        }
        granted = true
        syncListening()
      }).catch(() => {
        if (current === generation) unavailable()
      })
    } catch {
      unavailable()
    }
  }

  watch([canEnable, preferences.pageVisible], ([enabled, visible]) => {
    if (engaged.value && (!enabled || (!visible && !granted))) disable()
    else syncListening()
  }, { flush: 'sync' })
  watch(inView, syncListening, { flush: 'sync' })

  onMounted(() => {
    supported.value = window.isSecureContext && typeof window.DeviceOrientationEvent === 'function'
    if (eye.value && typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(([entry]) => {
        if (entry) inView.value = entry.isIntersecting
      })
      observer.observe(eye.value)
    }
  })
  onBeforeUnmount(() => {
    observer?.disconnect()
    disable()
  })

  return { canEnable, inView: readonly(inView), engaged: readonly(engaged), pending, failed: readonly(failed), toggle }
}
