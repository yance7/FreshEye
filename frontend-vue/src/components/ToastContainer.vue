<script setup lang="ts">
import { useToast } from '@/composables/useToast'
import { useI18n } from '@/i18n'

const { toasts, pauseToast, resumeToast, removeToast } = useToast()
const { t } = useI18n()
const statusIcons = { success: '✓', error: '!', info: 'i' }
let focusBeforeToast: HTMLElement | null = null

function onToastFocus(id: number, event: FocusEvent): void {
  pauseToast(id)
  const previous = event.relatedTarget
  if (previous instanceof HTMLElement && previous.closest('.toast-container')) return
  focusBeforeToast = previous instanceof HTMLElement ? previous : null
}

function dismissToast(id: number, event: MouseEvent): void {
  if (document.activeElement === event.currentTarget) {
    if (focusBeforeToast?.isConnected) focusBeforeToast.focus({ preventScroll: true })
    if (document.activeElement === event.currentTarget) {
      document.getElementById('main-content')?.focus({ preventScroll: true })
    }
  }
  removeToast(id)
}
</script>

<template>
  <div class="sr-only" role="status" aria-atomic="false" aria-relevant="additions">
    <span v-for="item in toasts" :key="item.id">{{ t(`notifications.${item.type}`) }} {{ item.message }}</span>
  </div>
  <TransitionGroup
    name="toast-fade"
    tag="div"
    class="toast-container"
    @before-leave="(element) => element.setAttribute('inert', '')"
  >
    <button
      v-for="item in toasts"
      :key="item.id"
      type="button"
      class="toast"
      :class="`is-${item.type}`"
      :aria-label="t('notifications.dismiss')"
      :aria-describedby="`toast-message-${item.id}`"
      @focus="onToastFocus(item.id, $event)"
      @blur="resumeToast(item.id)"
      @click="dismissToast(item.id, $event)"
    >
      <span class="toast-mark" aria-hidden="true">{{ statusIcons[item.type] }}</span>
      <span :id="`toast-message-${item.id}`" class="toast-message">{{ item.message }}</span>
      <span class="toast-dismiss" aria-hidden="true">×</span>
    </button>
  </TransitionGroup>
</template>
