import { expect, test } from '@playwright/test'

test.use({ hasTouch: true, viewport: { width: 320, height: 568 } })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('fresheye-onboarded', '1')
    localStorage.setItem('fresheye-language', 'en')
  })
  await page.route('**/health*', route => route.fulfill({ json: { v2_loaded: true } }))
})

test('keeps the sample trio in view as one group on a narrow phone', async ({ page }, testInfo) => {
  await page.goto('/')
  const grid = page.locator('#sample-card')
  await grid.scrollIntoViewIfNeeded()
  const samples = grid.getByRole('button')
  await expect(samples).toHaveCount(3)
  await expect.poll(() => grid.locator('img').evaluateAll(images =>
    images.every(image => (image as HTMLImageElement).naturalWidth > 0))).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('320-en-sample-trio.png') })
  const [label, ...cards] = await grid.locator(':scope > *').evaluateAll(children => children.map(el => {
    const rect = el.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  }))
  expect(label!.y + label!.height).toBeLessThan(cards[0]!.y)
  for (const card of cards) {
    expect(card.y).toBeCloseTo(cards[0]!.y, 0)
    expect(card.width).toBeCloseTo(cards[0]!.width, 0)
    expect(card.width).toBeGreaterThanOrEqual(44)
  }
  await samples.nth(1).tap()
  await expect(page.locator('#preview-card')).toBeVisible()
})

test('provides press feedback and releases the menu during a quick close and reopen', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 430, height: 932 })
  await page.goto('/')
  const toggle = page.locator('.nav-toggle')
  const bounds = (await toggle.boundingBox())!
  const open = page.locator('#navOverlay')
  const inactive = await toggle.evaluate(el => getComputedStyle(el).backgroundColor)
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(200)
  const pressed = await toggle.evaluate(el => getComputedStyle(el).backgroundColor)
  await page.screenshot({ path: testInfo.outputPath('430-en-menu-pressed.png') })
  await page.mouse.up()
  await expect(open).toBeVisible()
  await expect(open.getByRole('link').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(toggle).toBeFocused()
  await toggle.tap()
  await expect(open.getByRole('link').first()).toBeFocused()
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')
  await page.keyboard.press('Escape')
  await expect(open).toHaveCount(0)
  await expect(toggle).toBeFocused()
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('')
  expect(pressed).not.toEqual(inactive)
})

test('keeps the first history match and undo within the simulated keyboard viewport', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('fresheye-history', JSON.stringify(['mobile-keyboard', 'other-fish', 'older-fish'].map(id => ({
      id,
      prediction: {
        freshness_level: 1, freshness_label: 1, confidence_score: 0.94,
        all_probabilities: [0.04, 0.94, 0.02], model_version: 'v2',
        timestamp: '2026-11-29T10:05:13.000Z'
      }
    }))))
  })
  await page.goto('/')
  const search = page.getByRole('searchbox')
  await search.focus()
  await search.evaluate(async el => {
    await new Promise(requestAnimationFrame)
    window.scrollBy({ top: el.getBoundingClientRect().top - 385, behavior: 'instant' })
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 420 })
    window.visualViewport!.dispatchEvent(new Event('resize'))
  })
  await search.fill('mobile-keyboard')
  const match = page.locator('.history-item')
  await expect(match).toHaveCount(1)
  await expect(search).toBeFocused()
  const withinKeyboardViewport = (element: Element) => {
    const rect = element.getBoundingClientRect()
    return rect.top >= 0 && rect.bottom <= window.visualViewport!.height
  }
  await expect.poll(() => search.evaluate(withinKeyboardViewport)).toBe(true)
  await expect.poll(() => match.evaluate(withinKeyboardViewport), { timeout: 1200 }).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('375-en-history-keyboard.png'), clip: { x: 0, y: 0, width: 375, height: 420 } })

  await match.locator('button.del').tap()
  const undo = page.locator('.history-undo button')
  expect.soft(await undo.evaluate(withinKeyboardViewport)).toBe(true)
  await undo.tap()
  await expect(match).toHaveCount(1)
  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport!, 'height')
    window.visualViewport!.dispatchEvent(new Event('resize'))
  })
  await search.fill('')
  await expect(match).toHaveCount(3)
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('')
})
