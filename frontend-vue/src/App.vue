<script setup lang="ts">
// 鲜眸 FreshEye · 根组件
// 深海背景 + 导航栏 + 路由出口 + 页脚 + Toast + 滚动进度条 + 回到顶部
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DeepBackground from '@/components/DeepBackground.vue'
import AppNavbar from '@/components/AppNavbar.vue'
import AppFooter from '@/components/AppFooter.vue'
import ToastContainer from '@/components/ToastContainer.vue'
import { useI18n } from '@/i18n'
import { useMotionPreference } from '@/composables/useMotionPreference'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const { reduceMotion } = useMotionPreference()
const languageAnnouncement = ref('')
const headingEntry = ref(false)

const scrollProgress = ref(0)
const showBackTop = ref(false)
const progressEl = ref<HTMLElement | null>(null)
let removeAfterEach: (() => void) | null = null
let popstateNavigation = false

function syncDocumentMetadata(): void {
  if (typeof document === 'undefined') return
  const key = String(route.meta.metaKey ?? 'home')
  const title = t(`meta.${key}.title`)
  const description = t(`meta.${key}.description`)
  document.title = title
  document.documentElement.lang = locale.value === 'zh' ? 'zh-CN' : 'en'
  const descriptionMeta = document.querySelector<HTMLMetaElement>('meta[name="description"]')
  if (descriptionMeta) descriptionMeta.content = description
  const canonicalPath = route.meta.canonicalPath
  const canonicalUrl = canonicalPath && route.meta.noindex !== true
    ? new URL(String(canonicalPath), 'https://fresheye.yance.me').href
    : null
  let canonicalLink = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
  let ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]')
  let robotsMeta = document.querySelector<HTMLMetaElement>('meta[name="robots"]')

  if (canonicalUrl) {
    if (!canonicalLink) {
      canonicalLink = document.createElement('link')
      canonicalLink.rel = 'canonical'
      document.head.append(canonicalLink)
    }
    canonicalLink.href = canonicalUrl
    if (!ogUrl) {
      ogUrl = document.createElement('meta')
      ogUrl.setAttribute('property', 'og:url')
      document.head.append(ogUrl)
    }
    ogUrl.content = canonicalUrl
    robotsMeta?.remove()
  } else {
    canonicalLink?.remove()
    ogUrl?.remove()
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta')
      robotsMeta.name = 'robots'
      document.head.append(robotsMeta)
    }
    robotsMeta.content = 'noindex, nofollow'
  }
  for (const selector of ['meta[property="og:title"]', 'meta[name="twitter:title"]']) {
    const meta = document.querySelector<HTMLMetaElement>(selector)
    if (meta) meta.content = title
  }
  for (const selector of ['meta[property="og:description"]', 'meta[name="twitter:description"]']) {
    const meta = document.querySelector<HTMLMetaElement>(selector)
    if (meta) meta.content = description
  }
}

watch([locale, () => route.meta.metaKey], ([nextLocale], [previousLocale]) => {
  syncDocumentMetadata()
  if (previousLocale && nextLocale !== previousLocale) languageAnnouncement.value = t('common.language_changed')
}, { immediate: true })

/** 滚动监听：更新进度条与回到顶部按钮可见性 */
function onScroll(): void {
  const doc = document.documentElement
  const scrollTop = window.scrollY || doc.scrollTop
  const max = doc.scrollHeight - window.innerHeight
  scrollProgress.value = max > 0 ? Math.min(1, scrollTop / max) : 0
  if (progressEl.value) {
    progressEl.value.style.transform = `scaleX(${scrollProgress.value})`
  }
  showBackTop.value = scrollTop > window.innerHeight * 0.6
}

/** 回到顶部 */
function backToTop(): void {
  document.getElementById('main-content')?.focus({ preventScroll: true })
  window.scrollTo({ top: 0, behavior: reduceMotion.value ? 'instant' : 'smooth' })
}

// Play once per tab. Restored pages and fragment destinations are visible immediately.
watch(() => route.name, (name, previousName) => {
  headingEntry.value = false
  if (typeof name !== 'string') return
  try {
    const key = `fresheye-entered-${name}`
    if (sessionStorage.getItem(key)) return
    sessionStorage.setItem(key, '1')
  } catch {
    return
  }
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  const restoring = popstateNavigation || (!previousName && navigation && navigation.type !== 'navigate')
  headingEntry.value = !route.hash && !restoring && !reduceMotion.value
}, { immediate: true, flush: 'sync' })

watch(() => route.hash, (hash) => {
  if (hash) headingEntry.value = false
})
watch(reduceMotion, (reduced) => {
  if (reduced) headingEntry.value = false
})

function finishHeadingEntry(event: AnimationEvent): void {
  if (event.animationName === 'heading-rise' && event.target instanceof HTMLHeadingElement) {
    headingEntry.value = false
  }
}

function onPopState(): void {
  popstateNavigation = true
}

function focusMainAfterRoute(keepFocus: boolean): void {
  const wasPopstate = popstateNavigation
  popstateNavigation = false
  if (wasPopstate || keepFocus) return
  void nextTick(() => {
    document.getElementById('main-content')?.focus({ preventScroll: true })
  })
}

onMounted(() => {
  window.addEventListener('scroll', onScroll, { passive: true })
  onScroll()

  window.addEventListener('popstate', onPopState)
  removeAfterEach = router.afterEach((to, from, failure) => {
    if (!failure) focusMainAfterRoute(to.name === 'guide' && from.name === 'guide' && to.hash !== from.hash)
  })
})
onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('popstate', onPopState)
  removeAfterEach?.()
  removeAfterEach = null
})
</script>

<template>
  <a href="#main-content" class="skip-link">{{ t('common.skip') }}</a>

  <!-- 深海动态背景层 -->
  <DeepBackground />

  <!-- 导航栏（含语言切换） -->
  <AppNavbar />

  <!-- 主内容区 -->
  <main id="main-content" tabindex="-1" :class="{ 'is-entering': headingEntry }" @animationend="finishHeadingEntry">
    <router-view />
  </main>

  <div class="sr-only" aria-live="polite" aria-atomic="true">{{ languageAnnouncement }}</div>

  <!-- 页脚 -->
  <AppFooter />

  <!-- Toast 通知容器 -->
  <ToastContainer />

  <!-- 滚动进度条 -->
  <div ref="progressEl" class="scroll-progress" aria-hidden="true"></div>

  <!-- 回到顶部按钮 -->
  <button
    class="back-to-top"
    :class="{ 'is-visible': showBackTop }"
    :inert="!showBackTop"
    type="button"
    :aria-label="t('common.back_top')"
    @click="backToTop"
  >
    ↑
  </button>
</template>
