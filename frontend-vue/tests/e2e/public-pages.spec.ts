import { test, expect, type Browser, type Page } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

const routes = ['/', '/guide.html', '/fish.html', '/about.html', '/404.html']

function collectRuntimeErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  return errors
}

async function mockHealth(page: Page): Promise<void> {
  await page.route('**/health*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok' })
  }))
}

async function dismissGuide(page: Page): Promise<void> {
  const dismiss = page.getByTestId('guide-dismiss')
  if (await dismiss.count()) {
    await dismiss.click()
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('fresheye-e2e-clean') !== '1') {
      localStorage.clear()
      sessionStorage.setItem('fresheye-e2e-clean', '1')
    }
  })
  await mockHealth(page)
})

test('all public routes render canonical content without horizontal overflow', async ({ page }) => {
  const errors = collectRuntimeErrors(page)

  for (const route of routes) {
    const response = await page.goto(route)
    if (route === '/404.html') {
      expect(response?.status()).toBe(200)
      await expect(page.locator('main > .code')).toHaveText('404')
      await expect(page.locator('a[href="/"]')).toContainText('Back to home')
      await expect(page.locator('#app')).toHaveCount(0)
      await expect(page.locator('script')).toHaveCount(0)
    } else {
      await expect(page.locator('main#main-content')).toBeVisible()
    }
    await expect(page.locator('h1').first()).toBeVisible()
    await expect(page).toHaveTitle(/FreshEye|鲜眸|页面不存在|Page Not Found/)
    expect(page.url()).not.toContain('#')

    const dimensions = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth
    }))
    expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth)
  }

  expect(errors).toEqual([])
})

test('selecting English updates document metadata and persists after reload', async ({ page }) => {
  const errors = collectRuntimeErrors(page)
  await page.goto('/')
  await dismissGuide(page)

  await page.locator('.lang-option[data-locale="en"]').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page).toHaveTitle(/FreshEye/)
  await expect(page.locator('h1').first()).toContainText('See the eye')

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('h1').first()).toContainText('See the eye')
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://fresheye.yance.me/')
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://fresheye.yance.me/')
  expect(await page.evaluate(() => localStorage.getItem('fresheye-language'))).toBe('en')
  expect(errors).toEqual([])
})

test('publishes page-specific metadata and useful content without JavaScript', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  await context.route(/^https:\/\/fonts\./, (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }))
  const page = await context.newPage()
  const pages = [
    { path: '/', canonical: 'https://fresheye.yance.me/', summary: 'home-summary', content: '上传鱼眼照片' },
    { path: '/guide.html', canonical: 'https://fresheye.yance.me/guide.html', summary: 'guide-summary', content: '正对鱼眼' },
    { path: '/fish.html', canonical: 'https://fresheye.yance.me/fish.html', summary: 'fish-summary', content: 'MFED' },
    { path: '/about.html', canonical: 'https://fresheye.yance.me/about.html', summary: 'about-summary', content: '4°C' }
  ]
  const descriptions = new Set<string>()

  for (const route of pages) {
    const response = await page.goto(route.path, { waitUntil: 'domcontentloaded' })
    expect(response?.status()).toBe(200)
    await expect(page.locator(`noscript main[data-noscript="${route.summary}"]`)).toBeVisible()
    await expect(page.locator(`noscript main[data-noscript="${route.summary}"]`)).toContainText(route.content)
    await expect(page.locator(`noscript main[data-noscript="${route.summary}"] h1`)).toBeVisible()
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', route.canonical)
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', route.canonical)
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://fresheye.yance.me/assets/og-cover.png')
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute('content', 'https://fresheye.yance.me/assets/og-cover.png')

    const description = await page.locator('meta[name="description"]').getAttribute('content')
    expect(description?.trim().length).toBeGreaterThan(20)
    expect(description).not.toMatch(/99%\+|99\.29%/)
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /.+/)
    await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute('content', /.+/)
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute('content', description ?? '')
    await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute('content', description ?? '')
    descriptions.add(description ?? '')
  }

  expect(descriptions.size).toBe(pages.length)

  await page.goto('/404.html', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
  await expect(page.locator('meta[property="og:url"]')).toHaveCount(0)

  const robotsResponse = await page.request.get('/robots.txt')
  expect(robotsResponse.status()).toBe(200)
  const robots = await robotsResponse.text()
  expect(robots).toContain('User-agent: *')
  expect(robots).toContain('Sitemap: https://fresheye.yance.me/sitemap.xml')

  const sitemapResponse = await page.request.get('/sitemap.xml')
  expect(sitemapResponse.status()).toBe(200)
  const sitemap = await sitemapResponse.text()
  const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
  expect(sitemapUrls).toEqual(pages.map((route) => route.canonical))
  expect(sitemap).not.toContain('/404.html')

  await context.close()
})

test('updates canonical and share URLs during in-app navigation', async ({ page }) => {
  await page.goto('/about.html')
  await page.locator('a[href="/guide.html"]').first().click()
  await expect(page).toHaveURL(/\/guide\.html$/)
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://fresheye.yance.me/guide.html')
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', 'https://fresheye.yance.me/guide.html')
})

test('keeps notification focus during expiry and restores it after Enter', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  await page.goto('/')
  await dismissGuide(page)
  const previous = page.locator('footer a').last()
  await previous.focus()
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'unsupported.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image')
  })
  const notification = page.getByRole('button', { name: '关闭通知' })
  await expect(notification).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(notification).toBeFocused()
  await page.clock.fastForward(4000)
  await expect(notification).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(notification).toHaveCount(0)
  await expect(previous).toBeFocused()
})

test('keeps keyboard focus visible inside clipped model disclosures', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 375, height: 844 })
  await page.goto('/about.html')
  const summary = page.locator('.model-detail summary').first()
  await summary.focus()
  await expect(summary).toHaveCSS('outline-offset', '-3px')
  const panelRadius = await summary.evaluate((node) => getComputedStyle(node.parentElement!).borderTopLeftRadius)
  await expect(summary).toHaveCSS('border-top-left-radius', panelRadius)
  await summary.press('Space')
  await expect(summary).toBeFocused()
  await expect(page.locator('.model-detail').first()).toHaveAttribute('open', '')
})

test('keeps sources easy to activate and reading cards still', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 844 })
  await page.goto('/guide.html')
  const source = page.locator('.viewfinder-guide-note a')
  await expect(source).toHaveCSS('min-height', '44px')
  await source.focus()
  await expect(source).toHaveCSS('text-decoration-line', 'underline')
  await expect(source).toBeFocused()

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/fish.html')
  const dataset = page.getByRole('link', { name: 'MFED', exact: true }).first()
  await expect(dataset).toHaveCSS('min-height', '44px')
  const species = page.locator('.species-card').first()
  await species.hover()
  await expect(species).toHaveCSS('transition-duration', '0s')
  await expect(species).toHaveCSS('transform', 'none')
})

test('loads the English language chunk only after the visitor switches languages', async ({ page }) => {
  await page.goto('/')
  await dismissGuide(page)
  const scriptPaths = () => page.evaluate(() => performance.getEntriesByType('resource')
    .map((entry) => new URL(entry.name).pathname)
    .filter((path) => path.endsWith('.js')))

  const initialScripts = await scriptPaths()
  expect(initialScripts.some((path) => /\/en-[^/]+\.js$/.test(path))).toBe(false)

  await page.locator('.lang-option[data-locale="en"]').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect.poll(async () => (await scriptPaths()).some((path) => /\/en-[^/]+\.js$/.test(path))).toBe(true)
})

test('public evidence identifies dataset scope and links primary sources', async ({ page }) => {
  await page.goto('/about.html')
  await expect(page.locator('.pain-card.solution')).not.toContainText('99%+')
  await expect(page.locator('.pain-card.solution')).toContainText('98.88%')
  await expect(page.locator('.pain-card.solution')).toContainText('MFED')
  await expect(page.locator('#evidence-card')).toContainText('4°C')
  await expect(page.locator('#evidence-card')).toContainText('数据集内')
  await expect(page.locator('#references a[href="https://data.mendeley.com/datasets/67nmx3mhwh/2"]')).toBeVisible()
  await page.locator('.lang-option[data-locale="en"]').click()
  await expect(page.locator('.pain-card.solution')).not.toContainText('99%+')
  await expect(page.locator('.pain-card.solution')).toContainText('98.88%')
  await expect(page.locator('.pain-card.solution')).toContainText('MFED')
  await expect(page.locator('#evidence-card')).toContainText('in-dataset')
  await page.goto('/fish.html')
  await expect(page.locator('main')).toContainText('for education only')
  await expect(page.locator('main a[href="https://data.mendeley.com/datasets/67nmx3mhwh/2"]')).toBeVisible()
})

test('English remains selected across public pages and updates page metadata', async ({ page }) => {
  await page.goto('/')
  await dismissGuide(page)
  await page.locator('.lang-option[data-locale="en"]').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  for (const [path, title] of [['/guide.html', /User Guide/], ['/fish.html', /Species Guide/], ['/about.html', /About FreshEye/]] as const) {
    await page.goto(path)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page).toHaveTitle(title)
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /[A-Za-z]{5}/)
    await expect(page.locator('body')).not.toContainText('nav.home')
  }
})

test('a failed English download leaves the current language usable', async ({ page }) => {
  await page.route(/\/en-[^/]+\.js$/, route => route.abort())
  await page.goto('/')
  await dismissGuide(page)
  const failedChunk = page.waitForEvent('requestfailed', request => /\/en-[^/]+\.js$/.test(request.url()))
  const english = page.locator('.lang-option[data-locale="en"]')
  await english.click()
  await failedChunk
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(english).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('nav.nav-links')).toContainText('首页')
  expect(await page.evaluate(() => localStorage.getItem('fresheye-language'))).toBe('zh')
})

for (const chooseChinese of [false, true]) {
  test(`saved English survives a startup download failure unless Chinese is explicitly selected (choose Chinese: ${chooseChinese})`, async ({ page }) => {
    await page.goto('/guide.html')
    await page.getByRole('button', { name: 'English' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await page.route(/\/en-[^/]+\.js$/, route => route.abort(), { times: 1 })
    await page.reload()
    const chinese = page.getByRole('button', { name: '中文' })
    await expect(chinese).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    expect(await page.evaluate(() => localStorage.getItem('fresheye-language'))).toBe('en')
    if (chooseChinese) await chinese.click()

    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', chooseChinese ? 'zh-CN' : 'en')
    await expect(page.locator('nav.nav-links')).toContainText(chooseChinese ? '首页' : 'Home')
  })
}

test('the last rapid language selection wins while English is loading', async ({ page }) => {
  const englishChunk = /\/en-[^/]+\.js$/
  let release!: () => void
  const pendingEnglish = new Promise<void>(resolve => { release = resolve })
  await page.route(englishChunk, async route => {
    await pendingEnglish
    await route.continue()
  })
  await page.goto('/')
  await dismissGuide(page)
  const english = page.locator('.lang-option[data-locale="en"]')
  const chinese = page.locator('.lang-option[data-locale="zh"]')
  const startsLoading = page.waitForRequest(englishChunk)
  const finishesLoading = page.waitForResponse(englishChunk)
  try {
    await english.click()
    await startsLoading
    await expect(chinese).toHaveAttribute('aria-pressed', 'true')
    await chinese.click()
  } finally {
    release()
  }
  expect((await finishesLoading).ok()).toBe(true)
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(entry => /\/en-[^/]+\.js$/.test(entry.name)))
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(chinese).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => localStorage.getItem('fresheye-language'))).toBe('zh')
  await english.click()
  await expect(english).toHaveAttribute('aria-pressed', 'true')
})
