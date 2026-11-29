<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from '@/i18n'
import { useToast } from '@/composables/useToast'
import type { RequestProvenance } from '@/types'

const props = defineProps<{
  model: string
  duration?: number
  provenance?: RequestProvenance
  resultTime?: string
}>()

const { t } = useI18n()
const { toast } = useToast()
const notRecorded = computed(() => t('home.inference.not_recorded'))
const durationDisplay = computed(() => {
  const duration = props.duration
  if (duration == null || !Number.isFinite(duration) || duration < 0) return notRecorded.value
  return duration >= 1000 ? `${(duration / 1000).toFixed(2)} s` : `${Math.round(duration)} ms`
})
const cacheDisplay = computed(() => {
  switch (props.provenance?.cacheStatus) {
    case 'hit': return t('home.provenance.cache_hit')
    case 'miss': return t('home.provenance.cache_miss')
    default: return t('home.provenance.unknown')
  }
})

function displayTime(value?: string) {
  const raw = value?.trim() ?? ''
  const offset = raw.match(/(Z|[+-]\d{2}:?\d{2})$/i)?.[0]
  return {
    raw,
    clock: (offset ? raw.slice(0, -offset.length) : raw).replace('T', ' ').trimEnd(),
    zone: offset
      ? offset.toUpperCase() === 'Z' ? 'UTC' : `UTC${offset.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`
      : t('home.inference.timezone_unknown')
  }
}

const times = computed(() => [
  { label: t('home.inference.request_time'), ...displayTime(props.provenance?.requestedAt) },
  { label: t('home.provenance.result_time'), ...displayTime(props.provenance?.resultCreatedAt || props.resultTime) }
])
const identifiers = computed(() => {
  const revision = props.provenance?.serviceRevision.trim() ?? ''
  const weights = props.provenance?.weightsSha256.trim() ?? ''
  return [
    {
      key: 'service',
      label: t('home.provenance.service_revision'),
      value: revision.toLowerCase() === 'unknown' ? '' : revision
    },
    {
      key: 'weights',
      label: t('home.provenance.weights_revision'),
      value: /^[a-f0-9]{64}$/i.test(weights) ? weights : ''
    }
  ]
})

async function copyIdentifier(event: MouseEvent, value: string): Promise<void> {
  const button = event.currentTarget as HTMLButtonElement
  const display = button.parentElement?.querySelector('code')
  try {
    await navigator.clipboard.writeText(value)
    toast.success(t('home.inference.copied'))
  } catch {
    const selection = window.getSelection()
    if (selection && display?.isConnected && display.getClientRects().length) {
      display.focus({ preventScroll: true })
      const range = document.createRange()
      range.selectNodeContents(display)
      selection.removeAllRanges()
      selection.addRange(range)
    }
    toast.error(t('home.inference.copy_failed'))
  }
}
</script>

<template>
  <div class="inference-details glass-card">
    <dl class="inference-summary">
      <div>
        <dt>{{ t('home.model.label') }}</dt>
        <dd>{{ model || notRecorded }}</dd>
      </div>
      <div>
        <dt>{{ t('home.result.duration') }}</dt>
        <dd>{{ durationDisplay }}</dd>
      </div>
      <div>
        <dt>{{ t('home.provenance.cache') }}</dt>
        <dd class="cache-value">{{ cacheDisplay }}</dd>
      </div>
    </dl>

    <dl class="inference-fields">
      <div v-for="time in times" :key="time.label" class="inference-field">
        <dt>{{ time.label }}</dt>
        <dd>
          <time v-if="time.raw" :datetime="time.raw">
            {{ time.clock }} <span class="inference-zone">{{ time.zone }}</span>
          </time>
          <span v-else class="inference-missing">{{ notRecorded }}</span>
        </dd>
      </div>
      <div v-for="identifier in identifiers" :key="identifier.key" class="inference-field">
        <dt :id="`inference-label-${identifier.key}`">{{ identifier.label }}</dt>
        <dd v-if="identifier.value" class="inference-identifier">
          <code tabindex="-1">{{ identifier.value }}</code>
          <button
            type="button"
            :aria-labelledby="`inference-copy-${identifier.key} inference-label-${identifier.key}`"
            @click="copyIdentifier($event, identifier.value)"
          ><span :id="`inference-copy-${identifier.key}`">{{ t('home.inference.copy') }}</span></button>
        </dd>
        <dd v-else class="inference-missing">{{ notRecorded }}</dd>
      </div>
    </dl>
  </div>
</template>

<style scoped>
.inference-details {
  padding: var(--space-5);
}
.inference-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-3);
  margin: 0 0 var(--space-5);
}
.inference-summary > div {
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--card-hover);
}
.inference-summary dt,
.inference-field dt {
  color: var(--muted);
  font-size: 14px;
}
.inference-summary dd {
  margin: var(--space-1) 0 0;
  font-size: clamp(16px, 2vw, 22px);
  font-weight: 700;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.cache-value { text-transform: capitalize; }
.inference-fields { margin: 0; }
.inference-field {
  display: grid;
  grid-template-columns: minmax(0, 11rem) minmax(0, 1fr);
  align-items: center;
  gap: var(--space-3);
  min-height: 48px;
  padding: var(--space-2) 0;
  border-top: 1px solid var(--border);
}
.inference-field dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}
.inference-field time,
.inference-summary dd { font-variant-numeric: tabular-nums; }
.inference-zone {
  margin-inline-start: var(--space-1);
  white-space: nowrap;
}
.inference-zone,
.inference-missing { color: var(--muted); }
.inference-identifier {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--space-3);
}
.inference-identifier code {
  min-width: 0;
  overflow-wrap: anywhere;
  user-select: text;
}
.inference-identifier button {
  min-height: 44px;
  padding: var(--space-1) var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  color: var(--foam);
  white-space: nowrap;
}
.inference-identifier button:hover {
  background: var(--card-hover);
  border-color: var(--border-hover);
}
@media (max-width: 600px) {
  .inference-details { padding: var(--space-4); }
  .inference-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-2);
    margin-bottom: var(--space-4);
  }
  .inference-summary > div:first-child { grid-column: 1 / -1; }
  .inference-field {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-1);
  }
}
</style>
