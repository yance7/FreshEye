import { expect, test } from '@playwright/test'

test('footer omits contestant badge in both languages and keeps the remaining badges', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/about.html')
  const footer = page.locator('footer.competition-footer')
  await expect(footer.locator('.competition-info .badge')).toHaveCount(2)
  await expect(footer).not.toContainText('参赛者 · 祈雨柒')
  await page.locator('.lang-option[data-locale="en"]').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(footer).not.toContainText('Contestant · Qiyuqi')
  await expect(footer.locator('.competition-info .badge')).toHaveCount(2)
})

test('narrow About comparison tables are keyboard-focusable scroll regions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/about.html')
  const table = page.locator('#comparison .table-wrap')
  await expect(table).toHaveAttribute('tabindex', '0')
  await expect(table).toHaveAttribute('role', 'region')
  await expect(table).toHaveAttribute('aria-label', /.+/)
  await table.focus()
  await expect(table).toBeFocused()
  await expect.poll(() => table.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true)
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => table.evaluate(node => node.scrollLeft)).toBeGreaterThan(0)
})

test('About starts its reading content with a left-aligned bilingual Overview and preserves the project journey', async ({ page }) => {
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 812 })
    await page.goto('/about.html')
    const overview = page.locator('#evidence-card')
    const title = overview.getByRole('heading', { level: 2 })
    const currentLanguage = await page.locator('html').getAttribute('lang')
    if (currentLanguage === 'en') {
      await page.locator('.lang-option[data-locale="zh"]').click()
    }
    await expect(title).toHaveText('概览')
    const directoryToggle = page.locator('.about-toc-toggle')
    if (await directoryToggle.isVisible()) await directoryToggle.click()
    await expect(page.locator('.about-toc a[href="#evidence-card"]')).toHaveText('概览')
    const card = overview.locator('.evidence-card')
    expect(Math.abs((await title.boundingBox())!.x - (await card.boundingBox())!.x)).toBeLessThanOrEqual(1)
    await expect(overview.locator('a[href="#model-card"]')).toBeAttached()
    await expect(page.locator('#journey')).toBeAttached()
    await expect(page.locator('#trae-workflow')).toHaveCount(0)
    await page.locator('.lang-option[data-locale="en"]').click()
    await expect(title).toHaveText('Overview')
    await expect(page.locator('.about-toc a[href="#evidence-card"]')).toHaveText('Overview')
  }
})
