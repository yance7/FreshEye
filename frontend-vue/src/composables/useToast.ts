// 鲜眸 FreshEye · Toast 通知 composable
// 模块级响应式单例：所有组件共享同一份 Toast 列表。
import { ref } from 'vue'
import type { ToastItem, ToastType } from '@/types'

/** 全局共享的 Toast 列表 */
const toasts = ref<ToastItem[]>([])
const expiryTimers = new Map<number, number>()
let seed = 0

function pauseToast(id: number): void {
  const timer = expiryTimers.get(id)
  if (timer !== undefined) window.clearTimeout(timer)
  expiryTimers.delete(id)
}

function removeToast(id: number): void {
  pauseToast(id)
  toasts.value = toasts.value.filter((item) => item.id !== id)
}

function resumeToast(id: number): void {
  pauseToast(id)
  const item = toasts.value.find((toast) => toast.id === id)
  if (item && item.duration > 0) {
    expiryTimers.set(id, window.setTimeout(() => removeToast(id), item.duration))
  }
}
/**
 * 展示一条 Toast 通知
 * @param message 文案
 * @param type 类型：error / success / info
 * @param duration 持续时间（毫秒），默认 3000
 */
function showToast(message: string, type: ToastType = 'error', duration = 3000): void {
  const id = ++seed
  toasts.value.push({ id, message, type, duration })
  resumeToast(id)
}

/** 便捷方法 */
const toast = {
  error: (msg: string, duration = 3000) => showToast(msg, 'error', duration),
  success: (msg: string, duration = 3000) => showToast(msg, 'success', duration),
  info: (msg: string, duration = 3000) => showToast(msg, 'info', duration)
}

export function useToast() {
  return { toasts, showToast, pauseToast, resumeToast, removeToast, toast }
}
