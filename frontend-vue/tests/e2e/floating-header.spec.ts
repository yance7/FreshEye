import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/health*', route => route.fulfill({ status: 200, json: { status: 'ok' } }))
})

for (const width of [375, 1440, 1920]) {
  test(`keeps a stable floating header and control focus at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/guide.html')
    const header = page.locator('.navbar')
    const language = header.locator('.lang-option[data-locale="zh"]')
    await expect(header).not.toHaveClass(/is-scrolled/)
    await language.focus()
    await language.evaluate(node => {
      (node as HTMLElement & { original?: boolean }).original = true
      window.scrollTo(0, 100)
    })
    await expect(header).toHaveClass(/is-scrolled/)
    await expect(language).toBeFocused()
    expect(await language.evaluate((node: HTMLElement & { original?: boolean }) => node.original)).toBe(true)
    const geometry = await header.boundingBox()
    expect(geometry!.x).toBeGreaterThan(0)
    expect(geometry!.y).toBe(width === 375 ? 12 : 16)
    expect(geometry!.width).toBeLessThan(width)
    const duration = await header.evaluate(node => Math.max(...getComputedStyle(node).transitionDuration.split(',').map(parseFloat)))
    expect(duration).toBeLessThan(0.01)
    await page.evaluate(() => window.scrollTo(0, 50))
    await expect(header).toHaveClass(/is-scrolled/)
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(header).not.toHaveClass(/is-scrolled/)
    await expect(language).toBeFocused()
  })

  test(`contracts and expands the shell and its controls together at ${width}px`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/guide.html')
    const header = page.locator('.navbar')
    await expect(header).toBeVisible()
    const frames = await header.evaluate(async (node) => {
      await document.fonts.ready
      const inner = node.querySelector('.navbar-inner')!
      const language = node.querySelector('.lang-switch')!
      const brand = node.querySelector('.brand')!
      const nav = node.querySelector('.nav-links')!
      const main = document.querySelector('main')!
      const measure = () => {
        const box = node.getBoundingClientRect()
        const style = getComputedStyle(node)
        return {
          width: box.width,
          left: box.left,
          right: box.right,
          center: (box.left + box.right) / 2,
          viewport: document.documentElement.clientWidth,
          top: box.top,
          height: box.height,
          radius: parseFloat(style.borderTopLeftRadius),
          color: style.backgroundColor,
          filter: style.getPropertyValue('backdrop-filter') || style.getPropertyValue('-webkit-backdrop-filter'),
          brandX: brand.getBoundingClientRect().x,
          brandRight: brand.getBoundingClientRect().right,
          navLeft: getComputedStyle(nav).display === 'none' ? null : nav.getBoundingClientRect().left,
          navRight: getComputedStyle(nav).display === 'none' ? null : nav.getBoundingClientRect().right,
          toolsLeft: inner.querySelector('.nav-tools')!.getBoundingClientRect().left,
          toolsRight: inner.querySelector('.nav-tools')!.getBoundingClientRect().right,
          languageX: language.getBoundingClientRect().x,
          mainTop: main.getBoundingClientRect().top + window.scrollY
        }
      }
      async function recordTransition(target: number, floating: boolean) {
        const samples = [measure()]
        const transitions = await new Promise<Animation[]>((resolve) => {
          const observer = new MutationObserver(() => {
            if (node.classList.contains('is-scrolled') !== floating) return
            observer.disconnect()
            const active = [...node.getAnimations(), ...inner.getAnimations()]
            active.forEach(animation => animation.pause())
            resolve(active)
          })
          observer.observe(node, { attributes: true, attributeFilter: ['class'] })
          window.scrollTo({ top: target, behavior: 'instant' })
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
      }
      return { entering: await recordTransition(140, true), leaving: await recordTransition(0, false) }
    })
    const [rest] = frames.entering
    const floating = frames.entering.at(-1)!
    expect(floating.top).toBe(width === 375 ? 12 : 16)
    expect(floating.radius).toBe(width === 375 ? 24 : 32)
    expect(floating.height).toBe(rest.height)
    expect(floating.filter).toContain('blur(')
    if (width >= 1440) {
      expect(floating.width).toBeGreaterThanOrEqual(960)
      expect(floating.width).toBeLessThanOrEqual(1120)
    }
    for (const transition of [frames.entering, frames.leaving]) {
      expect(transition.some(frame => frame.width < rest.width - 1 && frame.width > floating.width + 1)).toBe(true)
      expect(transition.slice(1, -1).some(frame => frame.brandX > rest.brandX && frame.brandX < floating.brandX)).toBe(true)
      expect(transition.slice(1, -1).some(frame => frame.languageX < rest.languageX && frame.languageX > floating.languageX)).toBe(true)
    }
    expect(frames.entering.some(frame => frame.top > 0 && frame.top < floating.top)).toBe(true)
    expect(frames.entering.some(frame => frame.radius > 0 && frame.radius < floating.radius)).toBe(true)
    expect(frames.entering.some(frame => frame.color !== rest.color && frame.color !== floating.color)).toBe(true)
    for (const frame of [...frames.entering, ...frames.leaving]) {
      expect(Math.abs(frame.center - frame.viewport / 2)).toBeLessThanOrEqual(1)
      expect(frame.brandX - frame.left).toBeGreaterThan(4)
      expect(frame.right - frame.toolsRight).toBeGreaterThan(4)
      expect(frame.brandRight).toBeLessThan(frame.navLeft ?? frame.toolsLeft)
      if (frame.navRight !== null) expect(frame.navRight).toBeLessThan(frame.toolsLeft)
      expect(Math.abs(frame.mainTop - rest.mainTop)).toBeLessThan(1)
    }
    const returned = frames.leaving.at(-1)!
    expect(returned.width).toBeCloseTo(rest.width, 0)
    expect(returned.brandX).toBeCloseTo(rest.brandX, 0)
    expect(returned.languageX).toBeCloseTo(rest.languageX, 0)
  })
}

test('mobile floating menu remains above the page and returns focus after Escape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/guide.html')
  await page.addStyleTag({ content: ':root { --safe-area-top: 47px; --safe-area-bottom: 34px; --safe-area-left: 34px; }' })
  const header = page.locator('.navbar')
  const brand = header.locator('.brand')
  expect((await header.boundingBox())!.height).toBe(111)
  expect((await brand.boundingBox())!.x).toBe(42)
  expect(await page.locator('main').evaluate(node => node.getBoundingClientRect().top + parseFloat(getComputedStyle(node).paddingTop))).toBe(159)
  await page.evaluate(() => window.scrollTo(0, 300))
  await expect(header).toHaveClass(/is-scrolled/)
  await expect.poll(async () => (await header.boundingBox())!.x).toBe(34)
  expect((await header.boundingBox())!.y).toBe(59)
  expect((await brand.boundingBox())!.x - (await header.boundingBox())!.x).toBe(17)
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
  const distanceFromAnchor = () => modelCard.evaluate((section) =>
    Math.abs(section.getBoundingClientRect().top - parseFloat(getComputedStyle(section).scrollMarginTop)))
  await expect.poll(distanceFromAnchor).toBeLessThanOrEqual(1)

  await header.locator('a[href="/guide.html"]').click()
  await expect(page).toHaveURL(/\/guide\.html$/)
  await expect(header).not.toHaveClass(/is-scrolled/)
  await page.goBack()
  await expect(page).toHaveURL(/\/about\.html#model-card$/)
  await expect(header).toHaveClass(/is-scrolled/)
  await expect.poll(distanceFromAnchor).toBeLessThanOrEqual(1)
})
