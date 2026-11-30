<script setup lang="ts">
import { useI18n } from '@/i18n'
import type { ModelReadiness } from '@/composables/useApi'

const props = defineProps<{
  state: ModelReadiness | 'checking' | 'waking' | 'unreachable'
  label: string
  modelVersion: 'v1' | 'v2'
  busy: boolean
}>()
const emit = defineEmits<{ 'select-model': [version: 'v1' | 'v2']; refresh: [] }>()
const { t } = useI18n()

function selectModel(event: Event): void {
  const version = (event.target as HTMLSelectElement).value
  if (version === 'v2' || version === 'v1') emit('select-model', version)
}

function refresh(): void {
  if (!props.busy) emit('refresh')
}
</script>

<template>
  <div class="model-status-card" data-testid="model-readiness" :data-status="state">
    <div class="model-choice">
      <label for="model-version-select">{{ t('home.model.control_label') }}</label>
      <div class="select-field">
        <select id="model-version-select" class="select-field__native" :value="modelVersion" @change="selectModel">
          <option value="v2">{{ t('home.model.v2') }}</option>
          <option value="v1">{{ t('home.model.v1') }}</option>
        </select>
        <span class="select-field__chevron" aria-hidden="true">⌄</span>
      </div>
    </div>
    <div class="model-status-summary" role="status" aria-live="polite" aria-atomic="true">
      <span class="model-status-dot" aria-hidden="true"></span>
      <strong><span class="sr-only">{{ t(`home.model.${modelVersion}`) }} </span>{{ label }}</strong>
    </div>
    <button
      class="model-status-refresh"
      type="button"
      :aria-label="t('home.status.refresh')"
      :aria-disabled="busy"
      :aria-busy="busy"
      @click="refresh"
    >
      <span aria-hidden="true">↻</span>
      {{ t(busy ? 'home.status.refreshing' : 'home.status.refresh') }}
    </button>
  </div>
</template>

<style scoped>
.model-status-card {
  --model-status-color: var(--status-unknown);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-2) var(--space-3);
  margin-block-end: var(--space-4);
  border: 1px solid var(--surface-stroke);
  border-radius: var(--radius-card);
  background: var(--surface-panel);
}
.model-choice {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--space-3);
  color: var(--foam);
  font-size: 0.875rem;
  font-weight: 700;
}
.model-choice .select-field__native {
  width: 100%;
}
.model-status-card[data-status='ready'] { --model-status-color: var(--status-ready); }
.model-status-card:is([data-status='on_demand'], [data-status='loading'], [data-status='checking']) {
  --model-status-color: var(--status-pending);
}
.model-status-card:is([data-status='waking'], [data-status='unreachable']) {
  --model-status-color: var(--status-warning);
}
.model-status-card[data-status='unavailable'] { --model-status-color: var(--status-error); }
.model-status-summary {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
  color: var(--foam);
  font-size: 0.8125rem;
  line-height: 1.45;
}
.model-status-dot {
  flex: none;
  width: var(--space-2);
  height: var(--space-2);
  margin-top: 0.33em;
  border-radius: 50%;
  background: var(--model-status-color);
}
.model-status-refresh {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-width: 44px;
  min-height: 44px;
  padding-inline: var(--space-3);
  border-radius: var(--radius-sm);
  color: var(--aqua);
  font-size: 0.8125rem;
  font-weight: 650;
  line-height: 1.3;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}
.model-status-refresh:is(:focus-visible, :active):not([aria-disabled='true']) {
  background: var(--card-hover);
  color: var(--foam);
}
@media (hover: hover) and (pointer: fine) {
  .model-status-refresh:hover:not([aria-disabled='true']) {
    background: var(--card-hover);
    color: var(--foam);
  }
}
@media (max-width: 680px) {
  .model-status-card { grid-template-columns: minmax(0, 1fr) auto; }
  .model-choice { grid-column: 1 / -1; }
  .model-choice .select-field__native { min-width: 0; }
  .model-status-refresh { padding-inline: var(--space-2); }
}
</style>
