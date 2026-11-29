<script setup lang="ts">
import { useI18n } from '@/i18n'
import type { ModelReadiness } from '@/composables/useApi'

const props = defineProps<{
  state: ModelReadiness | 'checking' | 'waking' | 'unreachable'
  label: string
  model: string
  busy: boolean
}>()
const emit = defineEmits<{ refresh: [] }>()
const { t } = useI18n()

function refresh(): void {
  if (!props.busy) emit('refresh')
}
</script>

<template>
  <div class="model-status-card" data-testid="model-readiness" :data-status="state">
    <div class="model-status-summary" role="status" aria-live="polite" aria-atomic="true">
      <span class="model-status-dot" aria-hidden="true"></span>
      <div class="model-status-text">
        <strong>{{ label }}</strong>
        <span>{{ model }}</span>
      </div>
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
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
  padding: var(--space-2) var(--space-3);
  margin-block-end: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  background: var(--card);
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
}
.model-status-dot {
  flex: none;
  width: var(--space-2);
  height: var(--space-2);
  margin-top: var(--space-2);
  border-radius: 50%;
  background: var(--model-status-color);
}
.model-status-text { display: grid; line-height: 1.45; }
.model-status-text strong { font-size: 0.875rem; }
.model-status-text span { color: var(--muted); font-size: 0.75rem; }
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
  transition: background var(--transition-fast), color var(--transition-fast);
}
.model-status-refresh:hover:not([aria-disabled='true']) {
  background: var(--card-hover);
  color: var(--foam);
}
</style>
