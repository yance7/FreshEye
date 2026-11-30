import { test, expect, type Page } from '@playwright/test'
import { resolve } from 'node:path'

const viewports = [
  { width: 320, height: 568 },
  { width: 360, height: 800 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 844, height: 390 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 }
]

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
    await expect(dismiss).toHaveCount(0)
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear())
  await mockHealth(page)
})

test('keeps the page within the viewport matrix and preserves touch target sizes', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize(viewports[0]!)
  await page.goto('/')
  await expect(page.getByTestId('guide-dismiss')).toBeVisible()
  await dismissGuide(page)

  for (const viewport of viewports) {
    await page.setViewportSize(viewport)

    const dimensions = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth
    }))
    expect(dimensions.documentWidth, `${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(dimensions.viewportWidth)

    const undersizedControls = await page.locator('.btn, .upload-cta, .nav-toggle, .lang-option, .select-field__native').evaluateAll((elements) => elements
      .filter((element) => {
        const rect = element.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && (rect.width < 44 || rect.height < 44)
      })
      .map((element) => {
        const rect = element.getBoundingClientRect()
        return `${element.tagName}.${element.className} ${Math.round(rect.width)}x${Math.round(rect.height)} ${element.textContent?.trim().slice(0, 40) ?? ''}`
      }))
    expect(undersizedControls, `${viewport.width}x${viewport.height}`).toEqual([])
  }

  expect(errors).toEqual([])
})

test('closes the mobile menu with Escape and restores focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await dismissGuide(page)

  const toggle = page.locator('.nav-toggle')
  await toggle.click()
  await expect(page.locator('#navOverlay')).toBeVisible()
  await page.locator('#navOverlay').press('Escape')
  await expect(page.locator('#navOverlay')).toHaveCount(0)
  await expect(toggle).toBeFocused()
})

test('only exposes back to top after scrolling and returns keyboard focus to main', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/guide.html')
  await expect(page.locator('main h1')).toBeVisible()
  const back = page.getByRole('button', { name: '回到顶部' })
  await expect(back).toHaveCount(0)
  await page.evaluate(() => window.scrollTo({ top: innerHeight, behavior: 'instant' }))
  await expect(back).toBeInViewport()
  await back.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('main')).toBeFocused()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await expect(back).toHaveCount(0)
})

test('keeps reduced motion final states and landscape dialogs reachable', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 844, height: 390 })
  await page.goto('/')
  await dismissGuide(page)

  await expect(page.locator('#hero-title')).toHaveCSS('opacity', '1')
  await expect(page.locator('#hero-title')).toHaveCSS('animation-name', 'none')
  await expect(page.locator('.bubble')).toHaveCount(0)

  const cameraChunks = () => page.evaluate(() => performance.getEntriesByType('resource')
    .map((entry) => new URL(entry.name).pathname)
    .filter((path) => path.endsWith('.js')))
  expect((await cameraChunks()).some((path) => /\/CameraCaptureDialog-[^/]+\.js$/.test(path))).toBe(false)

  await page.locator('.upload-cta.alt').click()
  const dialog = page.locator('.app-dialog-surface')
  await expect(dialog).toBeVisible()
  await expect.poll(async () => (await cameraChunks()).some((path) => /\/CameraCaptureDialog-[^/]+\.js$/.test(path))).toBe(true)
  await expect(page.locator('.camera-viewfinder video')).toHaveCSS('object-fit', 'contain')
  await expect(dialog).toHaveCSS('overflow', 'auto')
  await page.locator('.camera-dialog-head .icon-btn').click()
  await expect(dialog).toHaveCount(0)
})

test('keeps the guide centered and the camera controls clickable above a mobile safe area', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'The simulated hardware safe area uses Chromium CDP')
  test.setTimeout(45_000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async ({ video } = {}) => {
      const facingMode = typeof video === 'object' ? video.facingMode : undefined
      const front = typeof facingMode === 'object' && facingMode.ideal === 'user'
      const canvas = document.createElement('canvas')
      canvas.width = front ? 540 : 960
      canvas.height = front ? 960 : 540
      const context = canvas.getContext('2d')!
      const stream = canvas.captureStream()
      const [track] = stream.getVideoTracks()
      const draw = window.setInterval(() => {
        if (track.readyState === 'ended') {
          window.clearInterval(draw)
          return
        }
        context.fillStyle = '#527779'
        context.fillRect(0, 0, canvas.width, canvas.height)
      }, 30)
      return stream
    }
  })
  const cdp = await page.context().newCDPSession(page)
  for (const viewport of [{ width: 320, height: 568 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(viewport)
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, right: 0, bottom: 34, left: 0 } })
    await page.goto('/')
    await dismissGuide(page)
    const camera = page.getByRole('button', { name: '拍照', exact: true })
    await camera.click()
    const close = page.getByRole('button', { name: '关闭取景器' })
    await expect(close).toBeInViewport({ ratio: 1 })
    await close.click()
    await expect(camera).toBeFocused()
    await camera.click()

    const video = page.locator('.camera-viewfinder video')
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth)).toBe(960)
    await page.getByTestId('camera-flip').click()
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth)).toBe(540)

    const ring = page.locator('.camera-guide-ring')
    await expect(ring).toBeVisible()
    await expect(page.locator('.camera-actions')).toHaveCSS('padding-bottom', '34px')
    const ringBox = (await ring.boundingBox())!
    const videoBox = (await video.boundingBox())!
    expect(Math.abs(ringBox.width - ringBox.height)).toBeLessThan(1)
    expect(Math.abs(ringBox.x + ringBox.width / 2 - videoBox.x - videoBox.width / 2)).toBeLessThan(1)
    expect(Math.abs(ringBox.y + ringBox.height / 2 - videoBox.y - videoBox.height / 2)).toBeLessThan(1)
    expect(ringBox.width).toBeLessThan(Math.min(videoBox.width, videoBox.height * 540 / 960))

    const shutter = page.getByTestId('camera-capture')
    await expect(shutter).toBeInViewport({ ratio: 1 })
    const shutterBox = (await shutter.boundingBox())!
    expect(shutterBox.y + shutterBox.height).toBeLessThanOrEqual(viewport.height - 34)
    await shutter.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('.preview-info')).toContainText('540 × 960')
  }
})

test('keeps photo selection available after camera permission is denied in landscape', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Fixture: denied', 'NotAllowedError') }
  })
  await page.goto('/')
  await dismissGuide(page)
  const camera = page.locator('.upload-cta.alt')
  await camera.click()
  const fallback = page.getByTestId('camera-fallback')
  await expect(fallback).toBeInViewport({ ratio: 1 })
  const close = page.locator('.camera-dialog-head .icon-btn')
  await expect(close).toBeInViewport({ ratio: 1 })
  await close.click()
  await expect(camera).toBeFocused()
  await camera.click()
  const chooser = page.waitForEvent('filechooser')
  await fallback.click()
  await (await chooser).setFiles(resolve('public/assets/samples/fresh.webp'))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('#preview-card')).toBeVisible()
  await expect(page.locator('.preview-actions .btn').first()).toBeEnabled()
})
