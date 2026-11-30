import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear())
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/health*', route => route.fulfill({ status: 200, json: { status: 'ok' } }))
})

test('desktop header separates the brand, navigation and language control in both languages', async ({ page }) => {
  for (const width of [1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/guide.html')
    for (const language of ['zh-CN', 'en']) {
      await expect(page.locator('html')).toHaveAttribute('lang', language)
      const brand = page.locator('.navbar .brand')
      const links = page.locator('.navbar .nav-links')
      const tools = page.locator('.navbar .nav-tools')
      await expect(brand).toBeVisible()
      await expect(links).toBeVisible()
      await expect(tools.locator('.lang-switch')).toBeVisible()
      await expect(links.locator('a')).toHaveCount(5)
      await expect(links.locator('a[aria-current="page"]')).toHaveAttribute('href', '/guide.html')
      await expect(links.locator('a[href="https://github.com/yance7/FreshEye"]')).toHaveAttribute('target', '_blank')
      const box = await page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().toJSON()
        return {
          brand: rect('.navbar .brand'), links: rect('.navbar .nav-links'), tools: rect('.navbar .nav-tools'),
          nav: rect('.navbar'), viewport: document.documentElement.clientWidth,
          documentWidth: document.documentElement.scrollWidth
        }
      })
      const minimumGutter = width === 1920 ? 220 : width === 1440 ? 40 : 20
      expect(box.nav.left).toBe(0)
      expect(box.nav.right).toBe(box.viewport)
      expect(box.documentWidth).toBe(box.viewport)
      expect(box.brand.left).toBeGreaterThanOrEqual(minimumGutter)
      expect(box.viewport - box.tools.right).toBeGreaterThanOrEqual(minimumGutter)
      expect(Math.abs(box.brand.left - (box.viewport - box.tools.right))).toBeLessThanOrEqual(1)
      expect(box.brand.right).toBeLessThanOrEqual(box.links.left)
      expect(box.links.right).toBeLessThanOrEqual(box.tools.left)
      expect((box.links.left + box.links.right) / 2 / box.nav.width).toBeGreaterThan(0.40)
      expect((box.links.left + box.links.right) / 2 / box.nav.width).toBeLessThan(0.50)

      await page.evaluate(() => window.scrollTo({ top: 300, behavior: 'instant' }))
      const header = page.locator('.navbar')
      await expect(header).toHaveClass(/is-scrolled/)
      await expect.poll(async () => (await header.boundingBox())!.width)
        .toBeLessThanOrEqual(width >= 1440 ? 1120 : width - 8)
      const compact = await header.evaluate((node) => {
        const shell = node.getBoundingClientRect()
        const control = (name: string) => node.querySelector(name)!.getBoundingClientRect().toJSON()
        return { shell: shell.toJSON(), brand: control('.brand'), nav: control('.nav-links'), tools: control('.nav-tools'),
          nowrap: getComputedStyle(node.querySelector('.nav-links')!).whiteSpace, viewport: document.documentElement.clientWidth }
      })
      expect(Math.abs(compact.shell.left - (compact.viewport - compact.shell.right))).toBeLessThanOrEqual(1)
      if (width >= 1440) expect(compact.shell.width).toBeLessThanOrEqual(1120)
      expect(compact.brand.left - compact.shell.left).toBeCloseTo(compact.shell.right - compact.tools.right, 0)
      expect(compact.brand.right).toBeLessThan(compact.nav.left)
      expect(compact.nav.right).toBeLessThan(compact.tools.left)
      expect(compact.nowrap).toBe('nowrap')
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
      await expect(header).not.toHaveClass(/is-scrolled/)
      await expect.poll(async () => (await header.boundingBox())!.width).toBeCloseTo(box.viewport, 0)

      await links.locator('a[href="/about.html"]').click()
      await expect(links.locator('a[aria-current="page"]')).toHaveAttribute('href', '/about.html')
      expect((await brand.boundingBox())!.x).toBeCloseTo(box.brand.left, 0)
      expect((await tools.boundingBox())!.x).toBeCloseTo(box.tools.left, 0)
      await links.locator('a[href="/guide.html"]').click()
      if (language === 'zh-CN') await tools.locator('.lang-option[data-locale="en"]').click()
    }
    await page.locator('.lang-option[data-locale="zh"]').click()
  }
})

test('mobile language and menu remain accessible, with a trapped menu and restored focus', async ({ page }) => {
  for (const width of [320, 375, 390, 430, 768]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/guide.html')
    const toggle = page.locator('.nav-toggle')
    const language = page.locator('.navbar .lang-switch')
    await expect(language).toBeVisible()
    await expect(toggle).toBeVisible()
    await expect(page.locator('.nav-links')).toBeHidden()
    for (const locale of ['zh-CN', 'en']) {
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      for (const scrollY of [0, 100]) {
        await page.evaluate((top) => window.scrollTo(0, top), scrollY)
        const header = page.locator('.navbar')
        if (scrollY) await expect(header).toHaveClass(/is-scrolled/)
        else await expect(header).not.toHaveClass(/is-scrolled/)
        const box = await header.evaluate((node) => {
          const rect = (selector: string) => node.querySelector(selector)!.getBoundingClientRect().toJSON()
          return {
            brand: rect('.brand-text'), language: rect('.lang-switch'), toggle: rect('.nav-toggle'),
            header: node.getBoundingClientRect().toJSON(),
            viewport: document.documentElement.clientWidth, documentWidth: document.documentElement.scrollWidth
          }
        })
        expect(box.brand.left).toBeGreaterThanOrEqual(box.header.left)
        expect(box.brand.right).toBeLessThanOrEqual(box.language.left)
        expect(box.language.right).toBeLessThanOrEqual(box.toggle.left)
        expect(box.toggle.right).toBeLessThanOrEqual(box.header.right)
        expect(box.documentWidth).toBe(box.viewport)
      }
      if (locale === 'zh-CN') await language.locator('[data-locale="en"]').click()
    }
    await toggle.click()
    const dialog = page.locator('#navOverlay')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('a[aria-current="page"]')).toHaveAttribute('href', '/guide.html')
    await expect(dialog.locator('.lang-switch')).toHaveCount(0)
    await expect(dialog.locator('a').first()).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.locator('button').last()).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(toggle).toBeFocused()
    await expect(dialog).toHaveCount(0)
  }
})

test('closes the mobile menu and restores scrolling when the viewport becomes desktop', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 844 })
  await page.goto('/guide.html')
  await page.locator('.nav-toggle').click()
  await expect(page.locator('#navOverlay')).toBeVisible()
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden')
  await page.setViewportSize({ width: 901, height: 844 })
  await expect(page.locator('#navOverlay')).toHaveCount(0)
  await expect(page.locator('.nav-links')).toBeVisible()
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')
})
