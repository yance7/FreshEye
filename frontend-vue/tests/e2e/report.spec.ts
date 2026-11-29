import { test, expect, type Page } from '@playwright/test'

function responseFor(): object {
  return {
    prediction: {
      freshness_level: 0,
      freshness_label: 0,
      confidence_score: 0.96,
      all_probabilities: { 0: 0.96, 1: 0.03, 2: 0.01 },
      description: 'Deterministic report fixture',
      model_version: 'v2',
      timestamp: '2026-08-20T12:34:56.000Z'
    },
    heatmap_image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAJUlEQVR4nGMUWbCAgYFBTu4NAwMDEwMSYPywypyBgeHNdH50GQC+SgXm21VQBAAAAABJRU5ErkJggg=='
  }
}

async function mockApi(page: Page): Promise<void> {
  await page.route('**/health*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok' })
  }))
  await page.route('**/predict_with_gradcam**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    headers: {
      'Access-Control-Expose-Headers': 'X-FreshEye-Cache, X-FreshEye-Revision, X-FreshEye-Weights-SHA256',
      'X-FreshEye-Cache': 'hit',
      'X-FreshEye-Revision': 'fixture-revision',
      'X-FreshEye-Weights-SHA256': 'a'.repeat(64)
    },
    body: JSON.stringify(responseFor())
  }))
}

async function dismissGuide(page: Page): Promise<void> {
  const dismiss = page.getByTestId('guide-dismiss')
  if (await dismiss.count()) await dismiss.click()
}

async function analyze(page: Page): Promise<void> {
  await page.locator('.sample-thumb').first().click()
  await expect(page.locator('#preview-card')).toBeVisible()
  await page.locator('.preview-actions .btn').first().click()
  await expect(page.locator('#result-section')).toBeVisible()
}

async function exportReport(page: Page): Promise<import('@playwright/test').Page> {
  const popupPromise = page.waitForEvent('popup')
  await page.locator('#result-section .btn').first().click()
  const popup = await popupPromise
  await popup.waitForLoadState('domcontentloaded')
  return popup
}

test('exports a self-contained Chinese and English single-page report', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear())
  await mockApi(page)
  await page.goto('/')
  await dismissGuide(page)
  await analyze(page)

  await page.getByRole('tab', { name: 'AI 视觉分析' }).click()
  await expect(page.getByRole('heading', { name: '热力图怎么看' })).toBeVisible()
  await expect(page.locator('.compare-wrap')).toContainText('暖色区域对本次分类的相对贡献更大。')
  await expect(page.locator('.compare-wrap .vision-explain')).toHaveCount(1)
  await page.getByRole('tab', { name: '推理记录' }).click()
  await expect(page.getByRole('tabpanel', { name: '推理记录' })).toContainText('fixture-revision')

  const reportChunks = () => page.evaluate(() => performance.getEntriesByType('resource')
    .map((entry) => new URL(entry.name).pathname)
    .filter((path) => path.endsWith('.js')))
  expect((await reportChunks()).some((path) => /\/pdfReport-[^/]+\.js$/.test(path))).toBe(false)

  const zhPopup = await exportReport(page)
  await expect.poll(async () => (await reportChunks()).some((path) => /\/pdfReport-[^/]+\.js$/.test(path))).toBe(true)
  const zhRemoteRequests: string[] = []
  zhPopup.on('request', (request) => { if (/^https?:/i.test(request.url())) zhRemoteRequests.push(request.url()) })
  await expect(zhPopup.locator('.pdf-page')).toHaveCount(1)
  await expect(zhPopup.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(zhPopup.locator('.pdf-page')).toContainText('FishFreshNetV2')
  await expect(zhPopup.locator('.pdf-page')).toContainText('本次输入图')
  await expect(zhPopup.locator('.pdf-page')).toContainText('缓存状态: 命中')
  await expect(zhPopup.locator('.pdf-page')).toContainText('fixture-revision')
  await expect(zhPopup.locator('.pdf-page')).toContainText('高度新鲜')
  await expect(zhPopup.locator('.pdf-page')).toContainText('该等级的典型鱼眼外观。')
  await expect(zhPopup.locator('.pdf-page')).toContainText('本报告提供基于鱼眼照片的视觉新鲜度参考')
  await expect(zhPopup.locator('.pdf-page')).toContainText('第 1 页 / 共 1 页')
  expect(await zhPopup.locator('.pdf-page').evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true)
  await expect(zhPopup.locator('img')).toHaveCount(2)
  expect(zhRemoteRequests).toEqual([])
  await zhPopup.close()

  await page.locator('button.lang-switch:visible').first().click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.getByRole('tab', { name: 'AI Vision' }).click()
  await expect(page.getByRole('heading', { name: 'Reading the heatmap' })).toBeVisible()
  await expect(page.locator('.compare-wrap')).toContainText('Warmer colors indicate a greater relative contribution to this classification.')
  await page.getByRole('tab', { name: 'Inference Details' }).click()
  await expect(page.getByRole('tabpanel', { name: 'Inference Details' })).toContainText('fixture-revision')
  const enPopup = await exportReport(page)
  const enRemoteRequests: string[] = []
  enPopup.on('request', (request) => { if (/^https?:/i.test(request.url())) enRemoteRequests.push(request.url()) })
  await expect(enPopup.locator('.pdf-page')).toHaveCount(1)
  await expect(enPopup.locator('html')).toHaveAttribute('lang', 'en')
  await expect(enPopup.locator('.pdf-page')).toContainText('FishFreshNetV2')
  await expect(enPopup.locator('.pdf-page')).toContainText('Current input image')
  await expect(enPopup.locator('.pdf-page')).toContainText('Cache status: hit')
  await expect(enPopup.locator('.pdf-page')).toContainText('fixture-revision')
  await expect(enPopup.locator('.pdf-page')).toContainText('Highly Fresh')
  await expect(enPopup.locator('.pdf-page')).toContainText('Typical appearance for this visual grade.')
  await expect(enPopup.locator('.pdf-page')).toContainText('Page 1 / 1')
  await expect(enPopup.locator('.pdf-page')).toContainText('cannot determine food safety')
  expect(await enPopup.locator('.pdf-page').evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true)
  await expect(enPopup.locator('img')).toHaveCount(2)
  expect(enRemoteRequests).toEqual([])
  await expect(enPopup.locator('#close-report')).toBeVisible()
})

test('exports a historical thumbnail and leaves missing legacy image and provenance explicit', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear()
    localStorage.setItem('fresheye-history', JSON.stringify([{
      id: 'legacy-no-image',
      prediction: {
        freshness_level: 1,
        freshness_label: 1,
        confidence_score: 0.7,
        all_probabilities: { 0: 0.1, 1: 0.7, 2: 0.2 },
        model_version: '',
        timestamp: ''
      }
    }]))
  })
  await mockApi(page)
  await page.goto('/')
  await dismissGuide(page)
  await page.locator('button.lang-switch:visible').first().click()
  await page.locator('.history-open').click()
  await expect(page.locator('#result-section')).toBeVisible()
  await expect(page.locator('.result-photo-empty')).toContainText('No image available')
  await page.getByRole('tab', { name: 'Inference Details' }).click()
  await expect(page.getByRole('tabpanel', { name: 'Inference Details' })).toContainText('Not recorded')

  const popup = await exportReport(page)
  await expect(popup.locator('.pdf-page')).toContainText('History thumbnail')
  await expect(popup.locator('.pdf-page')).toContainText('No image available')
  await expect(popup.locator('.pdf-page')).toContainText('Request time (UTC): Unknown')
  await expect(popup.locator('.pdf-page')).toContainText('Cache status: Unknown')
  await expect(popup.locator('.pdf-page')).toContainText('Weight SHA-256: Unknown')
  await expect(popup.locator('.pdf-page')).toContainText('Model Unknown')
  await expect(popup.locator('.pdf-page')).toHaveCount(1)
  await expect(popup.locator('img')).toHaveCount(0)
  expect(await popup.locator('.pdf-page').evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true)
  await popup.close()
})

test('keeps the current result visible and warns when history cannot be saved', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear()
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key: string, value: string): void {
      if (key === 'fresheye-history') throw new DOMException('Storage full', 'QuotaExceededError')
      setItem.call(this, key, value)
    }
  })
  await mockApi(page)
  await page.goto('/')
  await dismissGuide(page)
  await page.locator('button.lang-switch:visible').first().click()
  await analyze(page)
  await expect(page.locator('#result-section')).toBeVisible()
  await expect(page.locator('#result-section .storage-warning')).toContainText('This result was not saved to history.')
  await expect(page.locator('.history-item')).toHaveCount(0)
  const popup = await exportReport(page)
  await expect(popup.locator('.pdf-page img')).toHaveCount(2)
  await popup.close()
})
