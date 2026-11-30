import { expect, test } from '@playwright/test'
import { resolve } from 'node:path'

const heatmap = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAJUlEQVR4nGMUWbCAgYFBTu4NAwMDEwMSYPywypyBgeHNdH50GQC+SgXm21VQBAAAAABJRU5ErkJggg=='
const weights = '1234567890abcdef'.repeat(4)

const flows = [
  { viewport: { width: 375, height: 812 }, dpr: 1, touch: true, language: 'zh', vision: 'AI 视觉分析', inference: '推理记录', grade: '新鲜' },
  { viewport: { width: 390, height: 844 }, dpr: 1, touch: true, language: 'en', vision: 'AI Vision', inference: 'Inference Details', grade: 'Fresh' },
  { viewport: { width: 1440, height: 900 }, dpr: 1, touch: false, language: 'en', vision: 'AI Vision', inference: 'Inference Details', grade: 'Fresh' },
  // The CSS viewport and device scale of a 1440×900 display at 200% browser zoom.
  { viewport: { width: 720, height: 450 }, dpr: 2, touch: false, language: 'en', vision: 'AI Vision', inference: 'Inference Details', grade: 'Fresh' }
] as const

for (const flow of flows) {
  test(`completes photo analysis, inference details and export at ${flow.viewport.width}px in ${flow.language}`, async ({ browser, baseURL }, testInfo) => {
    const context = await browser.newContext({
      baseURL, viewport: flow.viewport, deviceScaleFactor: flow.dpr, hasTouch: flow.touch,
      reducedMotion: 'reduce', serviceWorkers: 'block'
    })
    try {
      await context.addInitScript(language => {
        localStorage.setItem('fresheye-onboarded', '1')
        localStorage.setItem('fresheye-language', language)
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: { writeText: () => Promise.reject(new Error('Fixture: clipboard denied')) }
        })
      }, flow.language)
      const page = await context.newPage()
      await page.route('**/health*', route => route.fulfill({ status: 200, json: {
        status: 'ok', v1_loaded: true, v2_loaded: true
      } }))
      let submissions = 0
      await page.route('**/predict_with_gradcam**', route => {
        submissions += 1
        return route.fulfill({
          status: 200,
          headers: {
            'Access-Control-Expose-Headers': 'X-FreshEye-Cache, X-FreshEye-Revision, X-FreshEye-Weights-SHA256',
            'X-FreshEye-Cache': 'miss',
            'X-FreshEye-Revision': 'a'.repeat(40),
            'X-FreshEye-Weights-SHA256': weights
          },
          json: { prediction: {
            freshness_level: 1, freshness_label: 1, confidence_score: 0.94,
            all_probabilities: [0.04, 0.94, 0.02], model_version: 'v2',
            timestamp: '2026-11-29T10:05:13.000Z'
          }, heatmap_image: heatmap }
        })
      })
      await page.goto('/')
      await expect(page.getByTestId('model-readiness')).toHaveAttribute('data-status', 'ready')
      if (flow.touch) {
        await page.locator('.nav-toggle').click()
        await expect(page.locator('#navOverlay')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.locator('.nav-toggle')).toBeFocused()
      }
      await page.locator('input[type="file"]').first().setInputFiles(resolve('public/assets/samples/fresh.webp'))
      await expect(page.locator('#preview-card')).toBeVisible()
      await page.locator('.preview-actions .btn').first().click()
      const overview = page.locator('#result-panel-overview')
      const vision = page.locator('#result-tab-vision')
      const inference = page.locator('#result-tab-inference')
      await expect(overview).toBeVisible()
      await expect(page.locator('.freshness-card')).toContainText(flow.grade)
      await expect(page.getByRole('tab')).toHaveCount(3)
      await page.locator('#result-section').scrollIntoViewIfNeeded()
      await page.screenshot({ path: testInfo.outputPath(`${flow.viewport.width}-${flow.language}-overview.png`) })

      await expect(vision).toHaveText(flow.vision)
      await vision.click()
      const slider = page.getByRole('slider')
      await expect(slider).toHaveAttribute('aria-valuenow', '50')
      if (flow.touch) {
        await slider.scrollIntoViewIfNeeded()
        const box = (await slider.boundingBox())!
        await slider.tap({ position: { x: Math.round(box.width * 0.72), y: Math.round(box.height * 0.55) } })
        await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBeGreaterThan(60)
      } else {
        await slider.press('End')
        await expect(slider).toHaveAttribute('aria-valuenow', '100')
      }
      await page.screenshot({ path: testInfo.outputPath(`${flow.viewport.width}-${flow.language}-vision.png`) })

      await expect(inference).toHaveText(flow.inference)
      await inference.click()
      const details = page.locator('#result-panel-inference')
      await expect(details).toContainText(weights)
      await expect(details).toContainText('FishFreshNetV2')
      expect(await details.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
      await details.scrollIntoViewIfNeeded()
      await page.screenshot({ path: testInfo.outputPath(`${flow.viewport.width}-${flow.language}-inference.png`) })
      await details.getByRole('button', { name: /SHA-256/i }).click()
      await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(weights)

      const popup = page.waitForEvent('popup')
      await page.locator('#result-section').getByRole('button', { name: /导出 PDF 报告|Export PDF report/i }).click()
      const report = await popup
      await expect(report.locator('.pdf-page')).toContainText(weights)
      await expect(report.locator('.pdf-level-badge')).toContainText(flow.grade)
      await expect(report.locator('img')).toHaveCount(2)
      await report.screenshot({ path: testInfo.outputPath(`${flow.viewport.width}-${flow.language}-report.png`) })
      await report.close()
      expect(submissions).toBe(1)
      await page.locator('.history-open').first().click()
      await expect(overview).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(flow.viewport.width)
    } finally {
      await context.close()
    }
  })
}

test('keeps native history actions and the focused search reachable in a shortened mobile viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('fresheye-onboarded', '1')
    localStorage.setItem('fresheye-language', 'en')
    localStorage.setItem('fresheye-history', JSON.stringify([{
      id: 'keyboard-history-record',
      prediction: {
        freshness_level: 1, freshness_label: 1, confidence_score: 0.94,
        all_probabilities: [0.04, 0.94, 0.02], model_version: 'v2',
        timestamp: '2026-11-29T10:05:13.000Z'
      }
    }]))
  })
  await page.route('**/health*', route => route.fulfill({ status: 200, json: { status: 'ok', v2_loaded: true } }))
  await page.goto('/')
  const search = page.getByRole('searchbox')
  await search.focus()
  await page.setViewportSize({ width: 375, height: 440 })
  await search.fill('keyboard')
  await expect(search).toHaveCSS('font-size', '16px')
  await expect(search).toBeFocused()
  await expect.poll(() => search.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const header = document.querySelector('.navbar')!.getBoundingClientRect()
    return rect.top >= header.bottom && rect.bottom <= innerHeight
  })).toBe(true)
  const row = page.locator('.history-item')
  const open = row.getByRole('button', { name: /Fresh/i })
  const favorite = row.getByRole('button', { name: /favorites/i })
  const remove = row.locator('button.del')
  await expect(row.getByRole('button')).toHaveCount(3)
  for (const button of [open, favorite, remove]) {
    const bounds = await button.boundingBox()
    expect(bounds?.width).toBeGreaterThanOrEqual(44)
    expect(bounds?.height).toBeGreaterThanOrEqual(44)
  }
  await favorite.focus()
  await favorite.press('Space')
  await expect(favorite).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#result-section')).toHaveCount(0)
  await row.scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('375-en-short-viewport-history.png') })
  await open.focus()
  await open.press('Space')
  await expect(page.locator('#result-section')).toBeVisible()
})
