import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import ToastContainer from '@/components/ToastContainer.vue'
import { useToast } from '@/composables/useToast'

const { showToast, removeToast, toasts } = useToast()
let wrapper: VueWrapper | undefined

beforeEach(() => vi.useFakeTimers())

afterEach(() => {
  wrapper?.unmount()
  for (const { id } of [...toasts.value]) removeToast(id)
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('ToastContainer', () => {
  it('keeps a notification available while its dismiss control has focus', async () => {
    const sender = document.createElement('button')
    document.body.append(sender)
    sender.focus()
    wrapper = mount(ToastContainer, { attachTo: document.body })

    showToast('Unsupported format', 'error', 250)
    await nextTick()
    const dismiss = wrapper.get<HTMLButtonElement>('button.toast')
    dismiss.element.focus()
    await vi.advanceTimersByTimeAsync(1000)

    expect(document.activeElement).toBe(dismiss.element)
    expect(wrapper.get('button.toast').text()).toContain('Unsupported format')
  })

  it('restores the preceding focus when a focused notification is dismissed', async () => {
    const sender = document.createElement('a')
    sender.href = '#content'
    document.body.append(sender)
    sender.focus()
    wrapper = mount(ToastContainer, { attachTo: document.body })

    showToast('History saved', 'success', 0)
    await nextTick()
    const dismiss = wrapper.get<HTMLButtonElement>('button.toast')
    dismiss.element.focus()
    await dismiss.trigger('click')

    expect(wrapper.find('button.toast').exists()).toBe(false)
    expect(document.activeElement).toBe(sender)
  })

  it('restarts expiry after the dismiss control loses focus', async () => {
    const sender = document.createElement('button')
    document.body.append(sender)
    wrapper = mount(ToastContainer, { attachTo: document.body })
    showToast('Photo ready', 'info', 250)
    await nextTick()

    const dismiss = wrapper.get<HTMLButtonElement>('button.toast')
    dismiss.element.focus()
    await vi.advanceTimersByTimeAsync(1000)
    sender.focus()
    await vi.advanceTimersByTimeAsync(250)
    await nextTick()

    expect(wrapper.find('button.toast').exists()).toBe(false)
    expect(document.activeElement).toBe(sender)
  })
})
