<script setup lang="ts">
// 404 视图：深海主题的页面找不到提示
import { useI18n } from '@/i18n'

const { t } = useI18n()
</script>

<template>
  <section class="notfound-panel" aria-labelledby="notfound-title">
    <p class="notfound-code" aria-hidden="true">{{ t('notfound.code') }}</p>
    <h1 id="notfound-title" class="notfound-title">{{ t('notfound.title') }}</h1>
    <p class="notfound-desc">{{ t('notfound.desc') }}</p>
    <router-link to="/" class="btn notfound-home">{{ t('notfound.home') }}</router-link>
  </section>
</template>

<style scoped>
.notfound-panel {
  display: grid;
  justify-items: center;
  gap: var(--section-heading-gap);
  width: min(100%, 620px);
  margin-inline: auto;
  padding: clamp(24px, 6vw, var(--space-7));
  border: 1px solid var(--surface-stroke);
  border-radius: var(--radius-xl);
  background: var(--surface-panel);
  box-shadow: var(--surface-shadow);
  text-align: center;
  overflow-wrap: anywhere;
}
.notfound-code {
  margin: 0;
  color: var(--aqua);
  font: 800 clamp(48px, 12vw, 76px)/1 var(--font-display);
  letter-spacing: .04em;
}
.notfound-title {
  margin: 0;
  color: var(--page-title-color);
  font: 800 clamp(24px, 5vw, 34px)/1.22 var(--font-display);
  text-wrap: balance;
}
.notfound-desc {
  margin: 0;
  max-width: 44ch;
  color: var(--muted);
  font-size: clamp(14px, 4vw, 16px);
  line-height: 1.7;
}
.notfound-home {
  max-width: 100%;
  margin-top: var(--space-2);
  padding-inline: 18px;
  background: var(--aqua);
  box-shadow: none;
  font-weight: 700;
  text-decoration: none;
  transition: background-color var(--transition-fast);
}
.notfound-home:is(:hover, :focus-visible) {
  background-color: var(--action-fill-hover);
  box-shadow: none;
}
.notfound-home:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 3px;
  border-radius: var(--radius-sm);
}
.notfound-home:active { transform: none; }
@media (prefers-reduced-motion: reduce) {
  .notfound-home { transition: none; }
}
</style>
