import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/health*', route => route.fulfill({ status: 200, json: { status: 'ok' } }))
})

for (const width of [390, 1440, 1920]) {
  test(`keeps a stable floating header and control focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/guide.html')
    const header = page.locator('.navbar')
    const language = header.locator('.lang-switch')
    await expect(header).not.toHaveClass(/is-scrolled/)
    await language.focus()
    await page.evaluate(() => { (document.querySelector('.lang-switch') as HTMLElement & { original?: boolean }).original = true; window.scrollTo(0, 100) })
    await expect(header).toHaveClass(/is-scrolled/)
    await expect(language).toBeFocused()
    expect(await language.evaluate((node: HTMLElement & { original?: boolean }) => node.original)).toBe(true)
    const geometry = await header.boundingBox()
    expect(geometry!.x).toBeGreaterThan(0)
    expect(geometry!.y).toBe(width === 390 ? 12 : 16)
    expect(geometry!.width).toBeLessThan(width)
    const duration = await header.evaluate(node => Math.max(...getComputedStyle(node).transitionDuration.split(',').map(parseFloat)))
    expect(duration).toBeLessThan(0.01)
    await page.evaluate(() => window.scrollTo(0, 50))
    await expect(header).toHaveClass(/is-scrolled/)
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(header).not.toHaveClass(/is-scrolled/)
    await expect(language).toBeFocused()
  })

  test(`animates the floating shell without shifting the navigation controls sideways at ${width}px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/guide.html')
    const header = page.locator('.navbar')
    await expect(header).toBeVisible()
    const frames = await header.evaluate(async (node) => {
      await document.fonts.ready
      const language = node.querySelector('.lang-switch')!
      const brand = node.querySelector('.brand')!
      const main = document.querySelector('main')!
      const measure = () => {
        const box = node.getBoundingClientRect()
        const style = getComputedStyle(node)
        return {
          width: box.width,
          top: box.top,
          height: box.height,
          radius: parseFloat(style.borderTopLeftRadius),
          color: style.backgroundColor,
          filter: style.getPropertyValue('backdrop-filter') || style.getPropertyValue('-webkit-backdrop-filter'),
          brandX: brand.getBoundingClientRect().x,
          languageX: language.getBoundingClientRect().x,
          mainTop: main.getBoundingClientRect().top + window.scrollY
        }
      }
      const samples = [measure()]
      const transitions = await new Promise<Animation[]>((resolve) => {
        const observer = new MutationObserver(() => {
          if (!node.classList.contains('is-scrolled')) return
          observer.disconnect()
          const active = node.getAnimations()
          active.forEach(animation => animation.pause())
          resolve(active)
        })
        observer.observe(node, { attributes: true, attributeFilter: ['class'] })
        window.scrollTo({ top: 140, behavior: 'instant' })
      })
      for (const progress of [0.25, 0.5, 0.75]) {
        transitions.forEach((animation) => {
          animation.currentTime = animation.effect!.getComputedTiming().activeDuration * progress
        })
        samples.push(measure())
      }
      transitions.forEach(animation => animation.finish())
      samples.push(measure())
      return samples
    })
    const [rest] = frames
    const floating = frames.at(-1)!
    expect(floating.top).toBe(width === 390 ? 12 : 16)
    expect(floating.radius).toBe(width === 390 ? 24 : 32)
    expect(floating.height).toBe(rest.height)
    expect(floating.filter).toContain('blur(')
    expect(frames.some(frame => frame.width < rest.width - 1 && frame.width > floating.width + 1)).toBe(true)
    expect(frames.some(frame => frame.top > 0 && frame.top < floating.top)).toBe(true)
    expect(frames.some(frame => frame.radius > 0 && frame.radius < floating.radius)).toBe(true)
    expect(frames.some(frame => frame.color !== rest.color && frame.color !== floating.color)).toBe(true)
    expect(frames.every(frame => Math.abs(frame.brandX - rest.brandX) < 1)).toBe(true)
    expect(frames.every(frame => Math.abs(frame.languageX - rest.languageX) < 1)).toBe(true)
    expect(frames.every(frame => Math.abs(frame.mainTop - rest.mainTop) < 1)).toBe(true)
  })
}

test('mobile floating menu remains above the page and returns focus after Escape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/guide.html')
  await page.addStyleTag({ content: ':root { --safe-area-top: 47px; --safe-area-bottom: 34px; }' })
  expect((await page.locator('.navbar').boundingBox())!.height).toBe(111)
  expect(await page.locator('main').evaluate(node => node.getBoundingClientRect().top + parseFloat(getComputedStyle(node).paddingTop))).toBe(159)
  await page.evaluate(() => window.scrollTo(0, 300))
  const header = page.locator('.navbar')
  await expect(header).toHaveClass(/is-scrolled/)
  expect((await header.boundingBox())!.y).toBe(59)
  const toggle = page.locator('.nav-toggle')
  await toggle.click()
  const overlay = page.locator('#navOverlay')
  await expect(overlay).toBeVisible()
  expect((await overlay.boundingBox())!.y).toBe(123)
  await expect(overlay.locator('a').first()).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(overlay.locator('button').last()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(toggle).toBeFocused()
})

test('native anchor and browser Back clear the header while restoring route scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/about.html')
  await page.evaluate(() => document.fonts.ready)
  await page.locator('.evidence-card-link[href="#model-card"]').click()
  await expect(page).toHaveURL(/#model-card$/)
  const header = page.locator('.navbar')
  const modelCard = page.locator('#model-card')
  await expect(header).toHaveClass(/is-scrolled/)
  await expect.poll(() => modelCard.locator('h2').evaluate(node => {
    const heading = node.getBoundingClientRect()
    return heading.top - document.querySelector('.navbar')!.getBoundingClientRect().bottom
  })).toBeGreaterThanOrEqual(8)
  await expect(modelCard.locator('h2')).toBeInViewport()
  const anchorScroll = await page.evaluate(() => window.scrollY)

  await header.locator('a[href="/guide.html"]').click()
  await expect(page).toHaveURL(/\/guide\.html$/)
  await expect(header).not.toHaveClass(/is-scrolled/)
  await page.goBack()
  await expect(page).toHaveURL(/\/about\.html#model-card$/)
  await expect(header).toHaveClass(/is-scrolled/)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(anchorScroll)
})
