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
  const model = card.getByRole('combobox', { name: '检测模型' })
  await expect(card).toHaveAttribute('data-status', 'ready')
  await expect(model).toHaveValue('v2')
  await expect(card.getByRole('status')).toContainText('FishFreshNetV2')
  await model.selectOption('v1')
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
  await model.selectOption('v2')
  await expect(card).toHaveAttribute('data-status', 'ready')
  await model.selectOption('v1')
  await expect(card).toHaveAttribute('data-status', 'on_demand')
  release()
  await expect(card).toHaveAttribute('data-status', 'ready')
  await expect(card.getByRole('status')).toContainText('FishFreshNetV1')
  await expect(refresh).toHaveAttribute('aria-busy', 'false')
  const box = await refresh.boundingBox()
  expect(box?.width).toBeGreaterThanOrEqual(44)
  expect(box?.height).toBeGreaterThanOrEqual(44)
  await page.locator('.lang-option[data-locale="en"]').click()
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

test('exposes a single model control and handles missing or invalid legacy fields at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.addInitScript(() => {
    localStorage.setItem('fresheye-onboarded', '1')
    localStorage.setItem('fresheye-language', 'en')
  })
  let health: Record<string, unknown> = { v1_loaded: false, v2_loaded: true }
  await page.route('**/health*', route => route.fulfill({ json: health }))
  let predictions = 0
  await page.route('**/predict_with_gradcam*', route => {
    predictions++
    return route.abort()
  })
  await page.goto('/')
  const card = page.getByTestId('model-readiness')
  const model = card.getByRole('combobox', { name: 'Detection model' })
  const refresh = card.getByRole('button', { name: 'Refresh status' })
  const status = card.getByRole('status')
  await expect(model).toBeVisible()
  await expect(model).toHaveValue('v2')
  await expect(model.locator('option')).toHaveText(['FishFreshNetV2', 'FishFreshNetV1'])
  await expect(page.locator('.advanced-settings')).toHaveCount(0)
  await expect(card).toHaveAttribute('data-status', 'ready')
  await model.focus()
  await expect(model).toBeFocused()
  await expect(model).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Tab')
  await expect(refresh).toBeFocused()
  await model.selectOption('v1')
  await expect(card).toHaveAttribute('data-status', 'unavailable')
  await expect(status).toContainText('FishFreshNetV1')

  await page.reload()
  await expect(model).toHaveValue('v1')
  await expect(card).toHaveAttribute('data-status', 'unavailable')
  health = { models: { v1: { status: 'bogus' } }, v1_loaded: 'false' }
  await refresh.click()
  await expect(card).toHaveAttribute('data-status', 'unknown')
  await expect(status).toContainText('unknown')
  health = {}
  await refresh.click()
  await expect(refresh).toHaveAttribute('aria-busy', 'false')
  await expect(card).toHaveAttribute('data-status', 'unknown')
  const geometry = await card.evaluate(node => {
    const bounds = (selector: string) => node.querySelector(selector)!.getBoundingClientRect().toJSON()
    return { model: bounds('select'), status: bounds('[role="status"]'), refresh: bounds('button'), width: document.documentElement.scrollWidth }
  })
  expect(geometry.width).toBe(320)
  expect(geometry.model.bottom).toBeLessThanOrEqual(geometry.status.top)
  expect(geometry.status.right).toBeLessThanOrEqual(geometry.refresh.left)
  expect(geometry.refresh.right).toBeLessThan(320)
  expect(predictions).toBe(0)
})

test('preserves the selected photo and binds the actual prediction to the chosen model', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fresheye-onboarded', '1'))
  await page.route('**/health*', route => route.fulfill({
    json: { models: { v1: { status: 'on_demand' }, v2: { status: 'ready' } } }
  }))
  const predictions: string[] = []
  await page.route('**/predict_with_gradcam*', route => {
    const version = new URL(route.request().url()).searchParams.get('model_version')!
    predictions.push(version)
    return route.fulfill({
      json: { prediction: {
        freshness_label: 1, confidence_score: 0.93, all_probabilities: [0.03, 0.93, 0.04],
        model_version: version
      } }
    })
  })
  await page.goto('/')
  await page.locator('.sample-thumb').nth(1).click()
  const preview = page.locator('#preview-card img').first()
  await expect(preview).toHaveAttribute('src', /^blob:/)
  const src = await preview.getAttribute('src')
  await page.getByTestId('model-readiness').getByRole('combobox').selectOption('v1')
  await expect(page.getByTestId('model-readiness')).toHaveAttribute('data-status', 'on_demand')
  await expect(preview).toHaveAttribute('src', src!)
  expect(predictions).toEqual([])
  await page.locator('.preview-actions button').first().click()
  await page.getByRole('tab', { name: '推理记录' }).click()
  await expect(page.getByRole('tabpanel', { name: '推理记录' })).toContainText('FishFreshNetV1')
  expect(predictions).toEqual(['v1'])
})
