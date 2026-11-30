import { expect, test, type Page } from '@playwright/test'

async function expectBelowHeader(page: Page, id: string) {
  await expect.poll(async () => page.evaluate(sectionId => {
    const heading = document.querySelector(`#${sectionId} h2`)
    const header = document.querySelector('.navbar')
    if (!heading || !header) return false
    const rect = heading.getBoundingClientRect()
    return rect.top >= header.getBoundingClientRect().bottom && rect.top < innerHeight
  }, id)).toBe(true)
}

async function expectAlignedFragment(page: Page, id: string) {
  await expect.poll(() => page.locator(`#${id}`).evaluate(section =>
    Math.abs(section.getBoundingClientRect().top - parseFloat(getComputedStyle(section).scrollMarginTop))))
    .toBeLessThanOrEqual(2)
}

test('wide About keeps the ordered directory sticky and follows reading position in both languages', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/about.html')
  await page.evaluate(() => document.fonts.ready)
  const toc = page.getByRole('navigation', { name: '本页目录' })
  await expect(toc).toBeVisible()
  const links = toc.getByRole('link')
  const ids = await links.evaluateAll(nodes => nodes.map(link => (link as HTMLAnchorElement).hash.slice(1)))
  const sections = await page.locator('.about-content > section[id]').evaluateAll(nodes => nodes.map(el => el.id))
  expect(ids).toEqual(sections)
  expect(ids.slice(0, 3)).toEqual(['evidence-card', 'comparison', 'model-card'])
  await expect.poll(() => page.evaluate(() => {
    const directory = document.querySelector('.about-toc')!.getBoundingClientRect()
    const content = document.querySelector('#evidence-card')!.getBoundingClientRect()
    return directory.right < content.left && Math.abs(directory.top - content.top) <= 1
  })).toBe(true)

  await toc.locator('a[href="#model-card"]').click()
  await expect(page).toHaveURL(/#model-card$/)
  await expectBelowHeader(page, 'model-card')
  await expect(toc.locator('[aria-current="location"]')).toHaveAttribute('href', '#model-card')
  await expect(page.locator('#model-card h2')).toBeFocused()
  await expectAlignedFragment(page, 'model-card')

  await page.locator('.lang-option[data-locale="en"]').click()
  const english = page.getByRole('navigation', { name: 'On this page' })
  await expect(english.getByRole('link').first()).toHaveText('Overview')
  await expect(english.locator('[aria-current="location"]')).toHaveAttribute('href', '#model-card')
  await page.locator('#references').evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await expect(english.locator('[aria-current="location"]')).toHaveAttribute('href', '#references')
  await page.locator('#comparison').evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await expect(english.locator('[aria-current="location"]')).toHaveAttribute('href', '#comparison')
  await expect(page).toHaveURL(/#model-card$/)
  await page.setViewportSize({ width: 1920, height: 600 })
  const tocBounds = await english.evaluate(el => el.closest('aside')!.getBoundingClientRect().toJSON())
  expect(tocBounds.bottom).toBeLessThanOrEqual(600)
  await page.locator('footer').evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }))
  const noOverlap = await page.evaluate(() => document.querySelector('.about-toc')!.getBoundingClientRect().bottom <= document.querySelector('footer')!.getBoundingClientRect().top)
  expect(noOverlap).toBe(true)
})

test('mobile About starts collapsed and positions native fragments below the island', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/about.html#model-card')
  await expectBelowHeader(page, 'model-card')
  await expectAlignedFragment(page, 'model-card')
  await page.reload()
  await expectBelowHeader(page, 'model-card')
  await expectAlignedFragment(page, 'model-card')

  const toc = page.getByRole('navigation', { name: '本页目录' })
  const toggle = page.getByRole('button', { name: '本页目录' })
  await expect(toc).toBeHidden()
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await toggle.focus()
  await expect(toggle).toBeInViewport({ ratio: 1 })
  await toggle.press('Enter')
  // The directory should follow reading position once the user returns to the top.
  await expect(toc.locator('[aria-current="location"]')).toHaveAttribute('href', '#evidence-card')
  const link = toc.locator('a[href="#comparison"]')
  const hit = await link.boundingBox()
  expect(hit?.height).toBeGreaterThanOrEqual(44)
  await link.focus()
  await link.press('Enter')
  await expect(page).toHaveURL(/#comparison$/)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expectBelowHeader(page, 'comparison')
  await expect(page.locator('#comparison h2')).toBeFocused()

  await page.goBack()
  await expect(page).toHaveURL(/#model-card$/)
  await expectBelowHeader(page, 'model-card')
  await page.goForward()
  await expect(page).toHaveURL(/#comparison$/)
  await expectBelowHeader(page, 'comparison')

  await page.locator('#evidence-card a[href="#model-card"]').click()
  await expectBelowHeader(page, 'model-card')
  for (const width of [320, 768, 1099]) {
    await page.setViewportSize({ width, height: 700 })
    await expect(toggle).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
})
