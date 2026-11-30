import { expect, test, type Page } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

for (const scenario of [
  { language: 'zh', width: 375, height: 812, dpr: 1, icon: 76, action: 'click', title: '欢迎使用鲜眸' },
  { language: 'en', width: 1440, height: 900, dpr: 2, icon: 192, action: 'Enter', title: 'Welcome to FreshEye' },
  { language: 'zh', width: 1920, height: 900, dpr: 2, icon: 192, action: 'Escape', title: '欢迎使用鲜眸' }
] as const) {
  test.describe(`welcome in ${scenario.language} at ${scenario.width}px`, () => {
    test.use({ viewport: { width: scenario.width, height: scenario.height }, deviceScaleFactor: scenario.dpr })

    test(`uses an official mark and returns keyboard focus after ${scenario.action}`, async ({ page }) => {
      const requests: string[] = []
      page.on('request', request => requests.push(request.url()))
      if (scenario.language === 'en') await page.addInitScript(() => localStorage.setItem('fresheye-language', 'en'))
      await page.route('**/health*', route => route.fulfill({ json: { status: 'ok' } }))
      await page.goto('/')

      const dialog = page.getByRole('dialog', { name: scenario.title })
      const mark = dialog.locator('img.brand-logo')
      const dismiss = page.getByTestId('guide-dismiss')
      await expect(mark).toBeVisible()
      await expect(mark).toHaveAttribute('alt', '')
      await expect(mark).toHaveAttribute('width', '60')
      await expect(mark).toHaveAttribute('height', '60')
      await expect.poll(() => mark.evaluate((img: HTMLImageElement) => img.currentSrc))
        .toMatch(new RegExp(`/assets/fresheye-icon-${scenario.icon}\\.png$`))
      await expect(dialog).toBeInViewport({ ratio: 1 })
      await expect(dialog).toHaveCSS('border-top-color', 'rgba(141, 243, 230, 0.2)')
      await expect(dismiss).toBeInViewport({ ratio: 1 })
      await expect(dismiss).toBeFocused()
      expect(requests.some(url => url.endsWith(`/assets/fresheye-icon-${scenario.icon}.png`))).toBe(true)
      expect(requests.some(url => url.endsWith('/fresheye-icon-source.png'))).toBe(false)

      if (scenario.action === 'click') await dismiss.click()
      else await page.keyboard.press(scenario.action)
      await expect(dialog).toHaveCount(0)
      await expect(page.locator('.hero-action-primary')).toBeFocused()
      await page.reload()
      await expect(page.locator('#hero-title')).toBeVisible()
      await expect(dialog).toHaveCount(0)
    })
  })
}

async function imageDetails(page: Page, url: string) {
  const response = await page.request.get(url)
  expect(response.ok()).toBe(true)
  expect(response.headers()['content-type']).toBe('image/png')
  return page.evaluate(async (src) => {
    const image = new Image()
    image.src = src
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    const corner = Array.from(context.getImageData(0, 0, 1, 1).data)
    return { width: canvas.width, height: canvas.height, corner }
  }, url)
}

test('public entries declare the same working favicon and app entries declare the touch icon', async ({ page }) => {
  await page.route('**/health*', route => route.fulfill({ status: 200, json: { status: 'ok' } }))
  const cspErrors: string[] = []
  page.on('console', message => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) cspErrors.push(message.text())
  })
  const appEntries = ['/', '/guide.html', '/fish.html', '/about.html']
  for (const path of [...appEntries, '/404.html', '/sample-report.html', '/sample-report-en.html', '/unknown/deep/link']) {
    await page.goto(path, { waitUntil: 'domcontentloaded' })
    const favicon = page.locator('link[rel="icon"]')
    await expect(favicon).toHaveCount(1)
    await expect(favicon).toHaveAttribute('type', 'image/png')
    await expect(favicon).toHaveAttribute('sizes', '32x32')
    const origin = new URL(page.url()).origin
    const url = await favicon.evaluate((link: HTMLLinkElement) => link.href)
    expect(url).toBe(`${origin}/assets/fresheye-icon-32.png`)
    const details = await imageDetails(page, url)
    expect(details).toMatchObject({ width: 32, height: 32 })
    expect(details.corner[3]).toBe(0)

    if (appEntries.includes(path)) {
      await expect(page.locator('.navbar .brand-logo')).toBeVisible()
      const touchIcon = page.locator('link[rel="apple-touch-icon"]')
      await expect(touchIcon).toHaveAttribute('sizes', '180x180')
      const touchUrl = await touchIcon.evaluate((link: HTMLLinkElement) => link.href)
      expect(touchUrl).toBe(`${origin}/assets/fresheye-icon-180.png`)
      expect(await imageDetails(page, touchUrl)).toEqual({ width: 180, height: 180, corner: [4, 22, 43, 255] })
    }
  }
  expect(cspErrors).toEqual([])
})

test('navbar and footer share the high-density mark and keep the home link accessible', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, deviceScaleFactor: 2, reducedMotion: 'reduce' })
  try {
    const page = await context.newPage()
    await page.route('**/health*', route => route.fulfill({ status: 200, json: { status: 'ok' } }))
    await page.goto('/guide.html')
    const header = page.locator('.navbar')
    const brandLink = header.getByRole('link', { name: '返回鲜眸首页' })
    const footerLink = page.locator('footer').getByRole('link', { name: '返回鲜眸首页' })
    for (const link of [brandLink, footerLink]) {
      await expect(link).toHaveAttribute('href', '/')
      const mark = link.locator('img')
      await expect(mark).toHaveAttribute('alt', '')
      await expect(mark).toHaveAttribute('width', '38')
      await expect(mark).toHaveAttribute('height', '38')
      await expect.poll(() => mark.evaluate((img: HTMLImageElement) => img.currentSrc)).toMatch(/\/assets\/fresheye-icon-76\.png$/)
    }
    await brandLink.focus()
    await page.evaluate(() => window.scrollTo(0, 200))
    await expect(header).toHaveClass(/is-scrolled/)
    await expect(brandLink).toBeFocused()
    await expect(brandLink.locator('img')).toBeVisible()
    await brandLink.press('Enter')
    await expect(page.locator('#hero-title')).toBeVisible()
  } finally {
    await context.close()
  }
})

test('the install manifest exposes square app icons separately from opaque maskable icons', async ({ page }) => {
  await page.goto('/404.html')
  const manifestUrl = new URL('/manifest.json', page.url())
  const result = await page.request.get(manifestUrl.href)
  expect(result.ok()).toBe(true)
  const manifest = await result.json()
  for (const purpose of ['any', 'maskable']) {
    for (const size of [192, 512]) {
      const matching = manifest.icons.filter((icon: { purpose: string, sizes: string }) =>
        icon.purpose === purpose && icon.sizes === `${size}x${size}`)
      expect(matching).toHaveLength(1)
      const [icon] = matching
      expect(icon.type).toBe('image/png')
      expect(icon.src).toMatch(/^\.\/assets\/fresheye-icon-/)
      const details = await imageDetails(page, new URL(icon.src, manifestUrl).href)
      expect(details).toMatchObject({ width: size, height: size })
      expect(details.corner[3]).toBe(purpose === 'any' ? 0 : 255)
    }
  }
})
