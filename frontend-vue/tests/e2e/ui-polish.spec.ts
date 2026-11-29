import { test, expect, type Page } from '@playwright/test'

const heatmap = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAJUlEQVR4nGMUWbCAgYFBTu4NAwMDEwMSYPywypyBgeHNdH50GQC+SgXm21VQBAAAAABJRU5ErkJggg=='

async function prepareAnalysis(page: Page, options: { withoutHeatmap?: boolean } = {}): Promise<void> {
  await page.addInitScript(() => {
    localStorage.clear()
    localStorage.setItem('fresheye-onboarded', '1')
  })
  await page.route('**/health*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok' })
  }))
  await page.route('**/predict_with_gradcam**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      prediction: {
        freshness_level: 1,
        freshness_label: 1,
        confidence_score: 0.95,
        all_probabilities: { 0: 0.08, 1: 0.95, 2: 0.02 },
        description: 'Browser UI fixture',
        model_version: 'v2',
        timestamp: '2026-10-12T12:00:00.000Z'
      },
      heatmap_image: options.withoutHeatmap ? '' : heatmap
    })
  }))
  await page.goto('/')
  await page.locator('.sample-thumb').nth(1).click()
  await expect(page.locator('#preview-card')).toBeVisible()
  await page.locator('.preview-actions .btn').first().click()
  await expect(page.locator('#result-section')).toBeVisible()
  await page.getByRole('tab', { name: '详细报告' }).click()
}

test('accordion panels hide collapsed content and keep one report item open', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await prepareAnalysis(page)

  const firstToggle = page.locator('#detail-toggle-appearance')
  const secondToggle = page.locator('#detail-toggle-trend')
  const closedPanel = page.locator('#detail-panel-trend')

  await expect(firstToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(secondToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(closedPanel).toHaveAttribute('aria-hidden', 'true')
  await expect.poll(() => closedPanel.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(2)
  await expect(closedPanel).toHaveCSS('visibility', 'hidden')

  await secondToggle.click()
  await expect(firstToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(secondToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(closedPanel).toHaveAttribute('aria-hidden', 'false')
  await expect.poll(() => closedPanel.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThan(20)

  await secondToggle.click()
  await expect(secondToggle).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(() => closedPanel.evaluate((element) => element.getBoundingClientRect().height)).toBeLessThan(2)
})

test('Grad-CAM comparison uses two compact columns on desktop and stacks on phones', async ({ page }) => {
  await prepareAnalysis(page)
  await page.getByRole('tab', { name: 'AI视觉分析' }).click()

  const card = page.getByRole('region', { name: 'Grad-CAM 热力图' })
  const frame = page.getByRole('slider', { name: '热力图显示比例' })
  const explanation = page.getByRole('heading', { name: '热力图怎么看' })
  await expect(frame).toBeVisible()
  for (const width of [1440, 1920, 375, 320]) {
    await page.setViewportSize({ width, height: 900 })
    const image = (await frame.boundingBox())!
    const heading = (await explanation.boundingBox())!
    if (width >= 1440) {
      expect(image.width).toBeGreaterThanOrEqual(320)
      expect(image.width).toBeLessThanOrEqual(480)
      expect(image.width / (await card.boundingBox())!.width).toBeGreaterThanOrEqual(0.4)
      expect(heading.x - image.x - image.width).toBeGreaterThanOrEqual(24)
    } else {
      expect(heading.y).toBeGreaterThan(image.y + image.height)
      expect(image.x + image.width).toBeLessThanOrEqual(width)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  }
})

test('an unavailable heatmap still shows the result original', async ({ page }) => {
  await prepareAnalysis(page, { withoutHeatmap: true })
  await page.getByRole('tab', { name: 'AI视觉分析' }).click()

  await expect(page.getByText('暂无热力图数据')).toBeVisible()
  await expect(page.getByRole('img', { name: '原图', exact: true })).toBeVisible()
  await expect(page.getByRole('slider')).toHaveCount(0)
})

test('desktop footer uses a compact two-level layout', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => localStorage.setItem('fresheye-onboarded', '1'))
  await page.goto('/')

  const footer = page.locator('footer.competition-footer')
  await footer.scrollIntoViewIfNeeded()
  const box = await footer.boundingBox()
  expect(box?.height ?? Number.POSITIVE_INFINITY).toBeLessThan(380)
  await expect(page.locator('.footer-links')).toHaveCSS('flex-direction', 'row')
  await expect(page.locator('.footer-bottom')).toHaveCSS('flex-direction', 'row')
})

test('mobile footer remains compact without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('fresheye-onboarded', '1'))
  await page.goto('/')

  const footer = page.locator('footer.competition-footer')
  await footer.scrollIntoViewIfNeeded()
  const box = await footer.boundingBox()
  expect(box?.height ?? Number.POSITIVE_INFINITY).toBeLessThan(560)

  const widths = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth
  }))
  expect(widths.content).toBeLessThanOrEqual(widths.viewport)
})
