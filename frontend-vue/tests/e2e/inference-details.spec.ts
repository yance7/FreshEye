import { expect, test, type Page } from '@playwright/test'

const hash = '0123456789abcdef'.repeat(4)
const serviceRevision = 'services/fresheye-production-release-2026-11-29-aad173e'
const prediction = {
  freshness_level: 0,
  freshness_label: 0,
  confidence_score: 0.97,
  all_probabilities: { 0: 0.97, 1: 0.02, 2: 0.01 },
  description: 'Inference record fixture',
  model_version: 'v2',
  timestamp: '2026-11-29T10:12:13'
}
const heatmap = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAJUlEQVR4nGMUWbCAgYFBTu4NAwMDEwMSYPywypyBgeHNdH50GQC+SgXm21VQBAAAAABJRU5ErkJggg=='

async function openHome(page: Page, records: object[] = []) {
  await page.addInitScript((history) => {
    localStorage.setItem('fresheye-onboarded', '1')
    localStorage.setItem('fresheye-language', 'en')
    localStorage.setItem('fresheye-model', 'v2')
    localStorage.setItem('fresheye-history', JSON.stringify(history))
  }, records)
  await page.route('**/health*', (route) => route.fulfill({ json: { status: 'ok' } }))
  await page.goto('/')
}

async function analyze(page: Page, cache: 'hit' | 'miss') {
  await page.route('**/predict_with_gradcam**', (route) => route.fulfill({
    json: { prediction, heatmap_image: heatmap },
    headers: {
      'Access-Control-Expose-Headers': 'X-FreshEye-Cache, X-FreshEye-Revision, X-FreshEye-Weights-SHA256',
      'X-FreshEye-Cache': cache,
      'X-FreshEye-Revision': serviceRevision,
      'X-FreshEye-Weights-SHA256': hash
    }
  }), { times: 1 })
  await page.locator('.sample-thumb').first().click()
  await page.locator('.preview-actions .btn').first().click()
}

test('three result tabs use stable links and retain the selected tab across languages', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openHome(page)
  await analyze(page, 'miss')

  const tabs = page.getByRole('tablist', { name: 'Analysis Report' }).getByRole('tab')
  await expect(tabs).toHaveText(['Overview', 'AI Vision', 'Inference Details'])
  const overview = tabs.nth(0)
  const vision = tabs.nth(1)
  const inference = tabs.nth(2)
  await expect(overview).toHaveAttribute('aria-selected', 'true')
  for (const [index, key] of ['overview', 'vision', 'inference'].entries()) {
    const tab = tabs.nth(index)
    const panelId = `result-panel-${key}`
    await expect(tab).toHaveAttribute('id', `result-tab-${key}`)
    await expect(tab).toHaveAttribute('aria-controls', panelId)
    await expect(page.locator(`#${panelId}`)).toHaveAttribute('aria-labelledby', `result-tab-${key}`)
  }
  await expect(page.getByRole('tabpanel', { name: 'Overview' })).toContainText('Probability')
  await expect(page.getByRole('tabpanel', { name: 'Overview' })).not.toContainText(serviceRevision)

  await overview.focus()
  await page.keyboard.press('ArrowRight')
  await expect(vision).toBeFocused()
  await expect(vision).toHaveCSS('outline-style', 'solid')
  await expect(overview).toHaveAttribute('tabindex', '-1')
  await expect(vision).toHaveAttribute('tabindex', '0')
  await expect(page.getByRole('tabpanel', { name: 'AI Vision' })).toHaveCSS('animation-name', 'none')
  await expect(page.getByRole('tabpanel', { name: 'AI Vision' })).toHaveCSS('opacity', '1')
  await expect(page.getByRole('slider', { name: 'Heatmap visibility' })).toBeVisible()
  await page.keyboard.press('End')
  await expect(inference).toBeFocused()
  await expect(page.getByRole('tabpanel', { name: 'Inference Details' }).getByText(/^miss$/i)).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(overview).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(inference).toBeFocused()
  await page.keyboard.press('Home')
  await expect(overview).toBeFocused()
  await inference.click()
  await page.locator('.lang-option[data-locale="zh"]').click()

  const zhTabs = page.getByRole('tablist', { name: '分析报告' }).getByRole('tab')
  await expect(zhTabs).toHaveText(['概览', 'AI 视觉分析', '推理记录'])
  await expect(zhTabs.nth(2)).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tabpanel', { name: '推理记录' })).toContainText('未命中')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('live inference exposes full identifiers, labels zone-less timestamps, and handles blocked copy', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.setViewportSize({ width: 375, height: 812 })
  await openHome(page)
  await analyze(page, 'hit')
  await page.getByRole('tab', { name: 'Inference Details' }).click()
  const details = page.getByRole('tabpanel', { name: 'Inference Details' })
  await expect(details).toContainText('FishFreshNetV2')
  await expect(details.getByText(/^hit$/i)).toBeVisible()
  await expect(details.getByText(/^\d+(?:\.\d+)? (ms|s)$/)).toBeVisible()
  await expect(details.locator('time').nth(0)).toContainText('UTC')
  await expect(details.locator('time').nth(1)).toHaveAttribute('datetime', '2026-11-29T10:12:13')
  await expect(details.locator('time').nth(1)).toContainText('Time zone unknown')
  const codes = details.locator('code')
  await expect(codes).toHaveText([serviceRevision, hash])
  for (const code of await codes.all()) {
    expect(await code.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  }
  const copy = details.getByRole('button', { name: /copy/i })
  await copy.nth(0).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(serviceRevision)
  await copy.nth(1).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(hash)

  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', {
    configurable: true,
    value: () => Promise.reject(new DOMException('Blocked', 'NotAllowedError'))
  }))
  await copy.nth(1).click()
  await expect(page.locator('.toast.is-error .toast-message')).toHaveText(/could not copy/i)
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(hash)
})

test('history keeps its own model, times, and provenance and leaves missing values unrecorded', async ({ page }) => {
  const currentProvenance = {
    requestedAt: '2026-11-29T10:15:42+08:00',
    resultCreatedAt: '2026-11-28T23:10:05-04:30',
    cacheStatus: 'hit',
    serviceRevision,
    weightsSha256: hash
  }
  await openHome(page, [
    { id: 'recorded', duration: 3650, timestamp: '2026-11-29T10:15:45+08:00', prediction: { ...prediction, model_version: 'v1' }, provenance: currentProvenance },
    { id: 'legacy', processingTime: '250', freshnessLevel: 0, freshnessLabel: 0, confidenceScore: 0.97, modelVersion: 'v1', timestamp: '2026-11-28T07:30:00Z' },
    { id: 'no-recorded-input', duration: 0, prediction: { ...prediction, timestamp: '', model_version: '' } }
  ])
  let extraInference = 0
  await page.route('**/predict_with_gradcam**', (route) => { extraInference++; return route.abort() })
  const openRecord = async (index: number) => {
    await page.locator('.history-open').nth(index).click()
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('tab', { name: 'Inference Details' }).click()
    return page.getByRole('tabpanel', { name: 'Inference Details' })
  }
  const known = await openRecord(0)
  await expect(known).toContainText('FishFreshNetV1')
  await expect(known).toContainText('3.65 s')
  await expect(known.locator('time').nth(0)).toHaveAttribute('datetime', '2026-11-29T10:15:42+08:00')
  await expect(known.locator('time').nth(0)).toContainText('UTC+08:00')
  await expect(known.locator('time').nth(1)).toHaveAttribute('datetime', '2026-11-28T23:10:05-04:30')
  await expect(known.locator('time').nth(1)).toContainText('UTC-04:30')

  const opened = page.waitForEvent('popup')
  await page.locator('#result-section .btn').first().click()
  const report = await opened
  await expect(report.locator('.pdf-page')).toContainText('FishFreshNetV1')
  await expect(report.locator('.pdf-page')).toContainText(serviceRevision)
  await expect(report.locator('.pdf-page')).toContainText(hash)
  await report.close()

  const legacy = await openRecord(1)
  await expect(legacy).toContainText('FishFreshNetV1')
  await expect(legacy).toContainText('250 ms')
  await expect(legacy).toContainText('Unknown')
  await expect(legacy.locator('time')).toHaveCount(0)
  await expect(legacy.getByRole('button', { name: /copy/i })).toHaveCount(0)

  const unrecorded = await openRecord(2)
  await expect(unrecorded.getByText('Not recorded', { exact: true })).toHaveCount(6)
  await expect(unrecorded).toContainText('Unknown')
  await expect(unrecorded).not.toContainText('0 ms')
  expect(extraInference).toBe(0)
})

test('a pending export keeps the chosen history result when another record opens', async ({ page }) => {
  await openHome(page, [
    { id: 'exported', duration: 320, prediction: { ...prediction, model_version: 'v1' },
      provenance: { cacheStatus: 'hit', serviceRevision: 'original-service-revision' } },
    { id: 'next', duration: 1240, prediction, provenance: { cacheStatus: 'miss', serviceRevision: 'later-service-revision' } }
  ])
  let releaseModule!: () => void
  const waiting = new Promise<void>((resolve) => { releaseModule = resolve })
  await page.route('**/pdfReport-*.js', async (route) => {
    await waiting
    await route.continue()
  })
  await page.locator('.history-open').first().click()
  const requestedReport = page.waitForRequest(/\/pdfReport-.*\.js/)
  await page.getByRole('button', { name: 'Export PDF report' }).click()
  await requestedReport
  let report: Page
  try {
    await expect.poll(() => page.context().pages().length).toBe(2)
    report = page.context().pages()[1]!
    await expect(report.getByRole('status')).toHaveText(/preparing/i)
    await page.locator('.history-open').nth(1).click()
    await page.getByRole('tab', { name: 'Inference Details' }).click()
    await expect(page.getByRole('tabpanel', { name: 'Inference Details' })).toContainText('later-service-revision')
  } finally {
    releaseModule()
  }
  await expect(report.locator('.pdf-page')).toContainText('FishFreshNetV1')
  await expect(report.locator('.pdf-page')).toContainText('original-service-revision')
  await expect(report.locator('.pdf-page')).toContainText('320 ms')
  await expect(report.locator('.pdf-page')).not.toContainText('later-service-revision')
  await report.close()
})

test('a report download failure closes the pending window and explains how to retry', async ({ page, context }) => {
  await openHome(page, [{ id: 'saved', prediction }])
  await page.route('**/pdfReport-*.js', route => route.abort(), { times: 1 })
  await page.locator('.history-open').click()
  await page.getByRole('button', { name: 'Export PDF report' }).click()
  await expect(page.locator('.toast.is-error .toast-message')).toHaveText(/reload.*try again/i)
  await expect.poll(() => context.pages().length).toBe(1)
  await expect(page.locator('#result-section')).toBeVisible()
})

test('the guide names all three result views in both languages', async ({ page }) => {
  await page.goto('/guide.html')
  const steps = page.locator('.step-card')
  await expect(steps.filter({ hasText: '查看分析报告' })).toContainText('在推理记录查看本次调用信息')
  await page.locator('.lang-option[data-locale="en"]').click()
  const resultStep = steps.filter({ hasText: 'View Analysis Report' })
  await expect(resultStep).toContainText('Overview')
  await expect(resultStep).toContainText('AI Vision')
  await expect(resultStep).toContainText('Inference Details')
})
