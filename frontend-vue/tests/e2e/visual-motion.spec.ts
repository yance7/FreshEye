import { expect, test, type Page } from '@playwright/test'

type HeadingFrame = {
  headingOpacity: number
  ctaOpacity: number | null
  ctaReachable: boolean | null
  blurred: boolean
}

type MotionProbe = {
  frames: Record<string, HeadingFrame>
  entries: { target: string; duration: number }[]
}

declare global {
  interface Window {
    freshEyeMotionProbe: MotionProbe
  }
}

async function trackHeadingMotion(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('fresheye-onboarded', '1')
    const probe: MotionProbe = { frames: {}, entries: [] }
    window.freshEyeMotionProbe = probe
    const sampled = new WeakSet<Element>()

    function appearance(element: Element) {
      let opacity = 1
      let blurred = false
      for (let node: Element | null = element; node; node = node.parentElement) {
        const style = getComputedStyle(node)
        opacity *= Number(style.opacity)
        blurred ||= style.filter.includes('blur(')
      }
      return { opacity, blurred }
    }

    new MutationObserver(() => {
      const heading = document.querySelector('main h1')
      if (!heading || sampled.has(heading)) return
      sampled.add(heading)
      requestAnimationFrame(() => {
        const title = appearance(heading)
        const cta = document.querySelector('.hero-action-primary')
        const box = cta?.getBoundingClientRect()
        const hit = box && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        probe.frames[location.pathname] = {
          headingOpacity: title.opacity,
          blurred: title.blurred,
          ctaOpacity: cta ? appearance(cta).opacity : null,
          ctaReachable: cta ? Boolean(hit && cta.contains(hit)) : null
        }
      })
    }).observe(document, { childList: true, subtree: true })

    document.addEventListener('animationstart', (event) => {
      if (event.animationName !== 'heading-rise' || !(event.target instanceof HTMLElement) ||
          !event.target.matches('.hero-title, .hero-eye-wrap, .page-hero-title')) return
      const animation = event.target.getAnimations().find(item => (item as CSSAnimation).animationName === event.animationName)
      probe.entries.push({
        target: event.target.classList[0]!,
        duration: Number(animation?.effect?.getComputedTiming().activeDuration)
      })
    })
  })
}

test.beforeEach(async ({ page }) => {
  await page.route('**/health*', route => route.fulfill({ json: { status: 'ok' } }))
  await trackHeadingMotion(page)
})

test('keeps the first frame readable and plays heading entry once per page in a tab', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const probe = () => page.evaluate(() => window.freshEyeMotionProbe)
  await expect.poll(async () => (await probe()).frames['/']?.headingOpacity).toBeGreaterThanOrEqual(0.9)
  expect((await probe()).frames['/']).toMatchObject({ ctaOpacity: 1, ctaReachable: true, blurred: false })
  await expect.poll(async () => (await probe()).entries.map(entry => entry.target).sort()).toEqual(['hero-eye-wrap', 'hero-title'])

  await page.locator('.lang-option[data-locale="en"]').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.locator('.nav-links a[href="/guide.html"]').press('Enter')
  await expect(page).toHaveURL(/\/guide\.html$/)
  await expect(page.locator('main')).toBeFocused()
  await expect.poll(async () => (await probe()).frames['/guide.html']?.headingOpacity).toBeGreaterThanOrEqual(0.9)
  expect((await probe()).frames['/guide.html']?.blurred).toBe(false)
  await expect.poll(async () => (await probe()).entries).toHaveLength(3)
  for (const entry of (await probe()).entries) {
    expect(entry.duration).toBeGreaterThanOrEqual(240)
    expect(entry.duration).toBeLessThanOrEqual(360)
  }

  await page.goBack()
  await expect(page.locator('#hero-title')).toBeVisible()
  await expect(page.locator('#hero-title')).toHaveCSS('animation-name', 'none')
  expect((await probe()).entries).toHaveLength(3)
  await page.reload()
  await expect.poll(async () => (await probe()).frames['/']?.headingOpacity).toBe(1)
  expect((await probe()).entries).toEqual([])
})

test('shows reduced-motion mobile screens and focused deep links immediately', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('fresheye-language', 'en'))
  await page.goto('/')
  const probe = () => page.evaluate(() => window.freshEyeMotionProbe)
  await expect.poll(async () => (await probe()).frames['/']?.headingOpacity).toBe(1)
  expect((await probe()).frames['/']).toMatchObject({ ctaOpacity: 1, ctaReachable: true, blurred: false })
  expect((await probe()).entries).toEqual([])
  await page.goto('/guide.html#photo-glare')
  const section = page.locator('#photo-examples')
  await expect(section.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(section.getByRole('radio', { name: 'Strong glare' })).toBeChecked()
  await expect(section).toHaveCSS('opacity', '1')
  await expect(page.locator('.page-hero-title')).toHaveCSS('animation-name', 'none')
  expect(await section.evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(72)
})

test('keeps the upload action above the fold in short English viewports', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fresheye-language', 'en'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  const primary = page.locator('.hero-action-primary')
  await expect(primary).toHaveText(/Start assessment/)
  await expect(primary).toBeInViewport({ ratio: 1 })
  for (const viewport of [{ width: 568, height: 320 }, { width: 740, height: 360 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport)
    await expect(primary).toBeInViewport({ ratio: 1 })
    await expect(page.locator('#hero-title')).toBeInViewport({ ratio: 1 })
  }
})
