import { expect, test } from '@playwright/test'

test('status card switches model readiness and deduplicates refresh while keeping focus', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(() => localStorage.setItem('fresheye-onboarded', '1'))
  let probes = 0
  let release!: () => void
  const nextResponse = new Promise<void>(resolve => { release = resolve })
  await page.route('**/health*', async route => {
    const probe = ++probes
    if (probe === 2) await nextResponse
    await route.fulfill({ status: 200, json: probe === 1
      ? { models: { v1: { status: 'on_demand' }, v2: { status: 'ready' } } }
      : { v1_loaded: true, v2_loaded: true }
    })
  })
  await page.goto('/')
  const card = page.getByTestId('model-readiness')
  await expect(card).toHaveAttribute('data-status', 'ready')
  await expect(card.getByRole('status')).toContainText('FishFreshNetV2')
  await page.locator('.advanced-settings summary').click()
  await page.locator('#model-version-select').selectOption('v1')
  await expect(card).toHaveAttribute('data-status', 'on_demand')
  await expect(card.getByRole('status')).toContainText('首次使用时加载')
  expect(probes).toBe(1)
  const refresh = card.getByRole('button', { name: '刷新状态' })
  await refresh.focus()
  await refresh.press('Enter')
  await expect(refresh).toHaveAttribute('aria-busy', 'true')
  await expect(refresh).toBeFocused()
  await refresh.press('Enter')
  expect(probes).toBe(2)
  release()
  await expect(card).toHaveAttribute('data-status', 'ready')
  await expect(card.getByRole('status')).toContainText('FishFreshNetV1')
  await expect(refresh).toHaveAttribute('aria-busy', 'false')
  const box = await refresh.boundingBox()
  expect(box?.width).toBeGreaterThanOrEqual(44)
  expect(box?.height).toBeGreaterThanOrEqual(44)
  await page.locator('.navbar .lang-switch').click()
  await expect(card.getByRole('status')).toContainText('Model ready')
})

test('status card distinguishes gateway startup from a lost connection and recovers', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fresheye-onboarded', '1'))
  let probes = 0
  await page.route('**/health*', route => {
    probes += 1
    if (probes === 1) return route.fulfill({ status: 503 })
    if (probes === 2) return route.abort()
    return route.fulfill({ status: 200, json: { v2_loaded: true } })
  })
  await page.goto('/')
  const card = page.getByTestId('model-readiness')
  const refresh = card.getByRole('button', { name: '刷新状态' })
  await expect(card).toHaveAttribute('data-status', 'waking')
  await refresh.click()
  await expect(card).toHaveAttribute('data-status', 'unreachable')
  await refresh.click()
  await expect(card).toHaveAttribute('data-status', 'ready')
  await expect(page.locator('.upload-cta').first()).toBeEnabled()
})
