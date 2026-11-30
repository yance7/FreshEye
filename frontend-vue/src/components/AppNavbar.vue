<script setup lang="ts">
// 导航栏：品牌 + 5 个路由链接 + 语言切换 + 移动端汉堡菜单
import { ref, onMounted, onBeforeUnmount, nextTick, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from '@/i18n'
import AppBrandIcon from './AppBrandIcon.vue'

const { t, locale, setLocale } = useI18n()
const languageChoices = [
  { value: 'zh', label: '中', name: '中文', lang: 'zh-CN' },
  { value: 'en', label: 'EN', name: 'English', lang: 'en' }
] as const
const route = useRoute()

const isScrolled = ref(false)
const menuOpen = ref(false)
const toggleBtn = ref<HTMLElement | null>(null)
type FocusTarget = HTMLElement | { $el?: HTMLElement }
const overlayFirstLink = ref<FocusTarget | null>(null)
const lastFocused = ref<HTMLElement | null>(null)
let previousBodyOverflow = ''
let desktopQuery: MediaQueryList | null = null
let scrollFrame: number | null = null

function focusTarget(target: FocusTarget | null): void {
  const element = target instanceof HTMLElement ? target : target?.$el
  element?.focus()
}

/** 两个阈值避免在导航边界来回滚动时反复切换。 */
function syncScrollState(): void {
  if (window.scrollY > 64) isScrolled.value = true
  else if (window.scrollY <= 32) isScrolled.value = false
}

function scheduleScrollState(): void {
  if (scrollFrame !== null) return
  scrollFrame = window.requestAnimationFrame(() => {
    scrollFrame = null
    syncScrollState()
  })
}

/** 打开/关闭移动端菜单 */
async function toggleMenu(open: boolean, restoreFocus = true): Promise<void> {
  if (menuOpen.value === open) return
  if (open) {
    // WebKit does not always focus a clicked button; the menu was opened by this control.
    lastFocused.value = toggleBtn.value ?? (document.activeElement as HTMLElement | null)
    previousBodyOverflow = document.body.style.overflow
  }
  menuOpen.value = open
  if (open) {
    document.body.style.overflow = 'hidden'
    await nextTick()
    if (menuOpen.value) focusTarget(overlayFirstLink.value)
  } else {
    document.body.style.overflow = previousBodyOverflow
    const target = restoreFocus ? (lastFocused.value ?? toggleBtn.value) : null
    lastFocused.value = null
    target?.focus({ preventScroll: true })
  }
}

function makeInert(element: Element): void {
  element.setAttribute('inert', '')
}

function onDesktopChange(event: MediaQueryListEvent): void {
  if (event.matches && menuOpen.value) void toggleMenu(false, false)
}

function addDesktopListener(): void {
  if (!desktopQuery) return
  if (typeof desktopQuery.addEventListener === 'function') desktopQuery.addEventListener('change', onDesktopChange)
  else desktopQuery.addListener?.(onDesktopChange)
}

function removeDesktopListener(): void {
  if (!desktopQuery) return
  if (typeof desktopQuery.removeEventListener === 'function') desktopQuery.removeEventListener('change', onDesktopChange)
  else desktopQuery.removeListener?.(onDesktopChange)
  desktopQuery = null
}

watch(() => route.fullPath, () => {
  if (menuOpen.value) void toggleMenu(false)
})

/** 遮罩内键盘处理：Escape 关闭，Tab 在菜单内循环 */
function onOverlayKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    toggleMenu(false)
    return
  }
  if (e.key !== 'Tab') return
  const focusable = Array.from(document.querySelectorAll<HTMLElement>('#navOverlay a, #navOverlay button'))
  if (focusable.length === 0) return
  const index = focusable.indexOf(document.activeElement as HTMLElement)
  if (e.shiftKey && index === 0) {
    e.preventDefault()
    focusable[focusable.length - 1].focus()
  } else if (!e.shiftKey && index === focusable.length - 1) {
    e.preventDefault()
    focusable[0].focus()
  }
}

onMounted(() => {
  window.addEventListener('scroll', scheduleScrollState, { passive: true })
  window.addEventListener('pageshow', scheduleScrollState)
  syncScrollState()
  desktopQuery = window.matchMedia('(min-width: 901px)')
  addDesktopListener()
})
onBeforeUnmount(() => {
  window.removeEventListener('scroll', scheduleScrollState)
  window.removeEventListener('pageshow', scheduleScrollState)
  if (scrollFrame !== null) window.cancelAnimationFrame(scrollFrame)
  removeDesktopListener()
  if (menuOpen.value) document.body.style.overflow = previousBodyOverflow
})
</script>

<template>
  <header class="navbar" :class="{ 'is-scrolled': isScrolled }" role="banner">
    <div class="navbar-inner">
      <router-link to="/" class="brand" :aria-label="t('nav.brand_aria')">
        <AppBrandIcon />
        <span class="brand-text">
          <span class="brand-title">FreshEye</span>
          <span class="brand-sub">{{ t('nav.brand_subtitle') }}</span>
        </span>
      </router-link>

      <nav class="nav-links" :aria-label="t('nav.aria')">
        <router-link to="/" exact-active-class="is-current">{{ t('nav.home') }}</router-link>
        <router-link to="/guide.html" exact-active-class="is-current">{{ t('nav.guide') }}</router-link>
        <router-link to="/fish.html" exact-active-class="is-current">{{ t('nav.fish') }}</router-link>
        <router-link to="/about.html" exact-active-class="is-current">{{ t('nav.about') }}</router-link>
        <a href="https://github.com/yance7/FreshEye" target="_blank" rel="noopener noreferrer">{{ t('nav.source') }}</a>
      </nav>

      <div class="nav-tools">
        <div class="lang-switch" role="group" :aria-label="t('nav.language')">
          <button
            v-for="choice in languageChoices"
            :key="choice.value"
            class="lang-option"
            type="button"
            :data-locale="choice.value"
            :lang="choice.lang"
            :aria-label="choice.name"
            :aria-pressed="locale === choice.value"
            @click="setLocale(choice.value)"
          >{{ choice.label }}</button>
        </div>
        <button
          ref="toggleBtn"
          class="nav-toggle"
          :class="{ 'is-open': menuOpen }"
          type="button"
          :aria-label="menuOpen ? t('nav.menu_close') : t('nav.menu_open')"
          :aria-expanded="menuOpen"
          aria-controls="navOverlay"
          @click="toggleMenu(!menuOpen)"
        >
          <span class="nav-toggle-bar"></span>
          <span class="nav-toggle-bar"></span>
          <span class="nav-toggle-bar"></span>
        </button>
      </div>
    </div>
  </header>

  <!-- 移动端全屏导航遮罩 -->
  <Transition name="nav-menu" @before-leave="makeInert">
    <div
      v-if="menuOpen"
      id="navOverlay"
      class="nav-overlay"
      :class="{ 'is-scrolled': isScrolled }"
      role="dialog"
      aria-modal="true"
      :aria-label="t('nav.mobile_aria')"
      @keydown="onOverlayKeydown"
    >
      <nav class="nav-overlay-links" :aria-label="t('nav.mobile_aria')">
        <router-link ref="overlayFirstLink" to="/" exact-active-class="is-current" @click="toggleMenu(false)">{{ t('nav.home') }}</router-link>
        <router-link to="/guide.html" exact-active-class="is-current" @click="toggleMenu(false)">{{ t('nav.guide') }}</router-link>
        <router-link to="/fish.html" exact-active-class="is-current" @click="toggleMenu(false)">{{ t('nav.fish') }}</router-link>
        <router-link to="/about.html" exact-active-class="is-current" @click="toggleMenu(false)">{{ t('nav.about') }}</router-link>
        <a href="https://github.com/yance7/FreshEye" target="_blank" rel="noopener noreferrer" @click="toggleMenu(false)">{{ t('nav.source') }}</a>
        <button class="nav-menu-close" type="button" @click="toggleMenu(false)">{{ t('nav.menu_close') }}</button>
      </nav>
    </div>
  </Transition>
</template>
