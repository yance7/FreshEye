<script setup lang="ts">
// 使用指南视图：页头 + 三步流程 + 拍照教程 + FAQ
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from '@/i18n'
import PhotoCaptureExample from '@/components/PhotoCaptureExample.vue'
import { photoExampleFromHash, photoExampleHash, type PhotoExampleState } from '@/utils/photoExample'

const { t, tm, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const photoExamples = ref<HTMLElement | null>(null)
const photoMode = computed(() => photoExampleFromHash(route.hash) ?? 'clear')

function selectPhotoMode(mode: PhotoExampleState): void {
  void router.push({ query: route.query, hash: photoExampleHash(mode) })
}

function alignPhotoExamples(): void {
  if (photoExampleFromHash(route.hash)) photoExamples.value?.scrollIntoView({ block: 'start', behavior: 'instant' })
}

onMounted(() => {
  if (!photoExampleFromHash(route.hash)) return
  alignPhotoExamples()
  photoExamples.value?.querySelector('h2')?.focus({ preventScroll: true })
})
watch(() => route.hash, (_hash, previous) => {
  if (!photoExampleFromHash(previous)) alignPhotoExamples()
}, { flush: 'post' })

interface Step { num: string; title: string; text: string }
interface Faq { q: string; a: string; open: boolean }
interface PhotoCheck { title: string; text: string }
interface Tip { icon: string; title: string; text: string }

const steps = computed<Step[]>(() => tm<Step[]>('guide.steps'))
const correctChecks = computed<PhotoCheck[]>(() => tm<PhotoCheck[]>('guide.correct_checks'))
const incorrectChecks = computed<PhotoCheck[]>(() => tm<PhotoCheck[]>('guide.incorrect_checks'))
const tips = computed<Tip[]>(() => tm<Tip[]>('guide.tips'))

const faqs = ref<Faq[]>([])

// 初始化 FAQ，标记第一个为展开
function resetFaqs(): void {
  const raw = tm<{ q: string; a: string }[]>('guide.faqs')
  faqs.value = raw.map((f, i) => ({ ...f, open: i === 0 }))
}

watch(locale, resetFaqs, { immediate: true })

function toggleFaq(idx: number): void {
  const faq = faqs.value[idx]
  if (!faq) return
  const shouldOpen = !faq.open
  faqs.value.forEach((item) => { item.open = false })
  faq.open = shouldOpen
}
</script>

<template>
  <!-- 页头 -->
  <header class="page-hero reveal">
    <span class="page-hero-eyebrow">{{ t('guide.eyebrow') }}</span>
    <h1 class="page-hero-title">{{ t('guide.title') }}</h1>
    <p class="page-hero-sub">{{ t('guide.subtitle') }}</p>
  </header>

  <!-- 三步使用流程 -->
  <section class="reveal">
    <div class="section-head">
      <h2 class="section-title">{{ t('guide.steps_title') }}</h2>
    </div>
    <div class="users-grid">
      <div v-for="s in steps" :key="s.num" class="card user-card step-card">
        <span class="step-num" aria-hidden="true">{{ s.num }}</span>
        <h3 class="user-title">{{ s.title }}</h3>
        <p class="user-text">{{ s.text }}</p>
      </div>
    </div>
  </section>

  <!-- 拍照教程 -->
  <section id="photo-examples" ref="photoExamples" class="reveal">
    <div class="section-head">
      <h2 class="section-title" tabindex="-1">{{ t('guide.photo_title') }}</h2>
    </div>
    <p class="intro-sub">{{ t('guide.photo_intro') }}</p>
    <div class="photo-examples-card glass-card">
      <PhotoCaptureExample :mode="photoMode" @update:mode="selectPhotoMode" />
      <p class="photo-examples-note">{{ t('guide.photo_text') }}</p>
    </div>
    <div class="photo-check-grid">
      <article class="card photo-check-card">
        <div class="photo-check-card-head">
          <span class="photo-check-status" aria-hidden="true">✓</span>
          <div><span class="photo-check-kicker">{{ t('guide.kicker_pass') }}</span><h3>{{ t('guide.correct_title') }}</h3></div>
        </div>
        <p class="photo-check-lead">{{ t('guide.correct_intro') }}</p>
        <ul class="photo-check-list">
          <li v-for="item in correctChecks" :key="item.title" class="photo-check-item">
            <span class="photo-check-mark" aria-hidden="true">✓</span>
            <span><strong>{{ item.title }}</strong><small>{{ item.text }}</small></span>
          </li>
        </ul>
      </article>
      <article class="card photo-check-card is-incorrect">
        <div class="photo-check-card-head">
          <span class="photo-check-status" aria-hidden="true">!</span>
          <div><span class="photo-check-kicker">{{ t('guide.kicker_check') }}</span><h3>{{ t('guide.incorrect_title') }}</h3></div>
        </div>
        <p class="photo-check-lead">{{ t('guide.incorrect_intro') }}</p>
        <ul class="photo-check-list">
          <li v-for="item in incorrectChecks" :key="item.title" class="photo-check-item">
            <span class="photo-check-mark" aria-hidden="true">!</span>
            <span><strong>{{ item.title }}</strong><small>{{ item.text }}</small></span>
          </li>
        </ul>
      </article>
    </div>
  </section>

  <!-- 常见问题 FAQ -->
  <section class="reveal">
    <div class="section-head">
      <h2 class="section-title">{{ t('guide.faq_title') }}</h2>
    </div>
    <div class="faq-list">
      <div
        v-for="(f, i) in faqs"
        :key="i"
        class="accordion"
        :class="{ 'is-open': f.open }"
      >
        <button
          :id="`guide-faq-toggle-${i}`"
          class="accordion-head"
          type="button"
          :aria-expanded="f.open"
          :aria-controls="`guide-faq-panel-${i}`"
          @click="toggleFaq(i)"
        >
          <span class="accordion-title">{{ f.q }}</span>
          <span class="accordion-chevron" aria-hidden="true"></span>
        </button>
        <div
          :id="`guide-faq-panel-${i}`"
          class="accordion-body"
          role="region"
          :aria-labelledby="`guide-faq-toggle-${i}`"
          :aria-hidden="!f.open"
          :inert="!f.open"
        >
          <div class="accordion-inner">
            <p style="margin:0; font-size:13.5px; color:var(--foam); line-height:1.7;">{{ f.a }}</p>
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- 最佳实践 -->
  <section class="reveal">
    <div class="section-head">
      <h2 class="section-title">{{ t('guide.tips_title') }}</h2>
    </div>
    <div class="tips-grid">
      <div v-for="tip in tips" :key="tip.title" class="tip-card">
        <div class="tip-icon" aria-hidden="true">{{ tip.icon }}</div>
        <h3>{{ tip.title }}</h3>
        <p>{{ tip.text }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
.users-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--space-5);
}
.user-card {
  position: relative;
  border-radius: var(--radius-xl);
  text-align: center;
}
.step-card { padding-top: calc(var(--space-5) + var(--space-2)); }
.step-num {
  position: absolute;
  top: -14px; left: 50%;
  transform: translateX(-50%);
  width: 32px; height: 32px;
  border-radius: 50%;
  display: grid; place-items: center;
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 15px;
  color: var(--ink);
  background: linear-gradient(135deg, var(--aqua), var(--sea));
  box-shadow: 0 6px 18px rgba(39, 208, 196, 0.4);
}
.user-title { font-size: 17px; font-weight: 700; color: var(--white); margin: 0 0 var(--space-2); }
.user-text { font-size: 13px; color: var(--muted); line-height: 1.7; margin: 0; }

.photo-examples-card { margin-bottom: var(--space-5); }
.photo-examples-note { margin: var(--space-4) 0 0; color: var(--muted); line-height: 1.75; font-size: 13.5px; }
.photo-check-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-5);
  margin-bottom: var(--space-5);
}
.photo-check-card {
  --photo-check-accent: var(--status-ready, var(--aqua));
  min-width: 0;
  border-radius: var(--radius-feature);
  border-color: color-mix(in srgb, var(--photo-check-accent) 32%, transparent);
}
.photo-check-card.is-incorrect { --photo-check-accent: var(--status-error, var(--bad)); }
.photo-check-card-head { display: flex; align-items: center; gap: var(--space-3); }
.photo-check-status {
  display: grid; place-items: center; width: 34px; height: 34px; flex: 0 0 34px;
  border-radius: 50%; font-size: 17px; font-weight: 800;
}
.photo-check-status, .photo-check-mark {
  color: color-mix(in srgb, var(--photo-check-accent) 75%, var(--foam));
  background: color-mix(in srgb, var(--photo-check-accent) 14%, transparent);
}
.photo-check-kicker { display: block; margin-bottom: 2px; color: var(--muted); font-size: 10px; font-weight: 800; letter-spacing: .14em; }
.photo-check-card h3 { margin: 0; color: var(--white); font-size: 17px; }
.photo-check-lead { margin: var(--space-4) 0; color: var(--muted); font-size: 13px; line-height: 1.7; }
.photo-check-list { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.photo-check-item { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: var(--space-2); align-items: start; padding: var(--space-2) var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--card); }
.photo-check-mark { display: grid; place-items: center; width: 22px; height: 22px; border-radius: var(--radius-sm); font-size: 12px; font-weight: 800; }
.photo-check-item strong { display: block; color: var(--foam); font-size: 13px; line-height: 1.45; }
.photo-check-item small { display: block; margin-top: 2px; color: var(--muted); font-size: 12px; line-height: 1.6; }
.tips-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--space-4); }
.tip-card { padding: var(--space-4); border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--card); }
.tip-icon { font-size: 28px; margin-bottom: var(--space-2); }
.tip-card h3 { margin: 0 0 var(--space-2); color: var(--white); font-size: 15px; }
.tip-card p { margin: 0; color: var(--muted); font-size: 12.5px; line-height: 1.7; }

.faq-list { display: flex; flex-direction: column; gap: var(--space-3); }
@media (max-width: 640px) {
  .users-grid { grid-template-columns: 1fr; }
  .photo-check-grid { grid-template-columns: 1fr; }
}
</style>
