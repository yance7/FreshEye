import { expect, test, type Page } from '@playwright/test'

type PermissionMode = 'granted' | 'denied' | 'reject' | 'delayed' | 'implicit' | 'unsupported'

declare global {
  interface Window {
    tiltTest: {
      emit: (beta: number | null, gamma: number | null) => void
      rotate: (angle: number) => void
      visibility: (hidden: boolean) => void
      grant: () => void
      counters: () => { requests: number; listeners: number; userGesture: boolean | undefined }
    }
  }
}

async function installTiltFixture(page: Page, mode: PermissionMode): Promise<void> {
  await page.addInitScript(permission => {
    localStorage.setItem('fresheye-language', 'en')
    let requests = 0
    let hidden = false
    let resolvePermission: (state: string) => void = () => {}
    let userGesture: boolean | undefined
    const listeners = new Set<EventListenerOrEventListenerObject>()
    const add = window.addEventListener.bind(window)
    const remove = window.removeEventListener.bind(window)
    window.addEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === 'deviceorientation') listeners.add(listener)
      add(type, listener, options)
    }
    window.removeEventListener = (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
      if (type === 'deviceorientation') listeners.delete(listener)
      remove(type, listener, options)
    }
    const screenState = Object.assign(new EventTarget(), { angle: 0 })
    Object.defineProperty(screen, 'orientation', { configurable: true, value: screenState })
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' })
    const deviceEvent = class extends Event {}
    if (permission !== 'implicit' && permission !== 'unsupported') {
      Object.defineProperty(deviceEvent, 'requestPermission', {
        value: () => {
          requests++
          userGesture = navigator.userActivation?.isActive
          if (permission === 'delayed') return new Promise<string>(resolve => { resolvePermission = resolve })
          if (permission === 'reject') return Promise.reject(new Error('unavailable'))
          return Promise.resolve(permission)
        }
      })
    }
    Object.defineProperty(window, 'DeviceOrientationEvent', {
      configurable: true, value: permission === 'unsupported' ? undefined : deviceEvent
    })
    window.tiltTest = {
      emit: (beta, gamma) => window.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta, gamma })),
      rotate: angle => {
        screenState.angle = angle
        screenState.dispatchEvent(new Event('change'))
      },
      visibility: value => {
        hidden = value
        document.dispatchEvent(new Event('visibilitychange'))
      },
      grant: () => resolvePermission('granted'),
      counters: () => ({ requests, listeners: listeners.size, userGesture })
    }
  }, mode)
  await page.route('**/health*', route => route.fulfill({ json: { v2_loaded: true } }))
}

const startTilt = (page: Page) => page.getByRole('button', { name: 'Enable tilt interaction' })
const cancelTilt = (page: Page) => page.getByRole('button', { name: 'Cancel enabling tilt' })
const stopTilt = (page: Page) => page.getByRole('button', { name: 'Turn off tilt interaction' })
const counts = (page: Page) => page.evaluate(() => window.tiltTest.counters())
const emit = (page: Page, beta: number | null, gamma: number | null) =>
  page.evaluate(([b, g]) => window.tiltTest.emit(b, g), [beta, gamma] as const)
async function position(page: Page): Promise<number[]> {
  const value = await page.getByTestId('eye-pupil').getAttribute('transform')
  return value!.slice('translate('.length, -1).trim().split(/\s+/).map(Number)
}
async function openHome(page: Page, mode: PermissionMode): Promise<void> {
  await installTiltFixture(page, mode)
  await page.goto('/')
  await page.getByTestId('guide-dismiss').press('Enter')
  await expect(page.getByTestId('guide-dismiss')).toHaveCount(0)
}

test.describe('phone tilt', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } })

  test('requires a gesture, calibrates the dead zone, rotates the axes and releases tracking', async ({ page }) => {
    await openHome(page, 'granted')
    expect(await counts(page)).toMatchObject({ requests: 0, listeners: 0 })
    await startTilt(page).click()
    expect(await counts(page)).toMatchObject({ requests: 1, listeners: 1 })
    if ((await counts(page)).userGesture !== undefined) expect((await counts(page)).userGesture).toBe(true)
    await expect(cancelTilt(page)).toHaveAttribute('aria-busy', 'true')
    await emit(page, null, 0)
    await expect(cancelTilt(page)).toHaveAttribute('aria-busy', 'true')
    await emit(page, 40, 5)
    await expect(stopTilt(page)).toHaveAttribute('aria-busy', 'false')
    await emit(page, 41, 6)
    await expect.poll(() => position(page)).toEqual([0, 0])
    await emit(page, 40, 15)
    await expect.poll(async () => (await position(page))[0]).toBeGreaterThan(5)
    await emit(page, 60, 25)
    await expect.poll(async () => Math.abs(Math.hypot(...await position(page)) - 14)).toBeLessThan(1e-8)
    const fixed = await position(page)
    await page.waitForTimeout(2700)
    expect(await position(page)).toEqual(fixed)
    await emit(page, 40, 5)
    await expect.poll(() => position(page)).toEqual([0, 0])

    for (const [rotation, delta] of [[90, 12], [270, -12]]) {
      await page.evaluate(angle => window.tiltTest.rotate(angle), rotation!)
      await emit(page, 60, 0)
      await expect.poll(() => position(page)).toEqual([0, 0])
      await emit(page, 60 + delta!, 0)
      await expect.poll(async () => (await position(page))[0]).toBeGreaterThan(7)
    }
    await stopTilt(page).click()
    expect(await counts(page)).toMatchObject({ requests: 1, listeners: 0 })
    await expect.poll(() => position(page)).toEqual([0, 0])
    await startTilt(page).click()
    await expect.poll(async () => (await counts(page)).listeners).toBe(1)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect.poll(async () => (await counts(page)).listeners).toBe(0)
    await expect.poll(() => position(page)).toEqual([0, 0])
  })

  test('pauses out of view or in the background and uses a new neutral on resume', async ({ page }) => {
    await openHome(page, 'implicit')
    await startTilt(page).click()
    await emit(page, 25, 3)
    await emit(page, 25, 16)
    await expect.poll(async () => (await position(page))[0]).toBeGreaterThan(7)
    await page.evaluate(() => window.tiltTest.visibility(true))
    await expect.poll(async () => (await counts(page)).listeners).toBe(0)
    await expect.poll(() => position(page)).toEqual([0, 0])
    await page.evaluate(() => window.tiltTest.visibility(false))
    await expect.poll(async () => (await counts(page)).listeners).toBe(1)
    await emit(page, 50, 23)
    await expect.poll(() => position(page)).toEqual([0, 0])
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }))
    await expect.poll(async () => (await counts(page)).listeners).toBe(0)
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
    await expect.poll(async () => (await counts(page)).listeners).toBe(1)
    expect((await counts(page)).requests).toBe(0)
    await page.locator('.nav-toggle').click()
    await page.locator('#navOverlay a[href="/guide.html"]').click()
    await expect.poll(async () => (await counts(page)).listeners).toBe(0)
    await page.goBack()
    await expect(startTilt(page)).toBeVisible()
    expect((await counts(page)).listeners).toBe(0)
  })

  for (const reason of ['denied', 'reject'] as const) {
    test(`lets the user recover from ${reason} permission`, async ({ page }) => {
      await openHome(page, reason)
      await startTilt(page).click()
      await expect(page.getByText('Tilt interaction is unavailable. You can still assess photos.')).toBeVisible()
      await expect(startTilt(page)).toBeEnabled()
      expect(await counts(page)).toMatchObject({ requests: 1, listeners: 0 })
      await expect(page.locator('.upload-cta').first()).toBeEnabled()
      await startTilt(page).click()
      await expect.poll(async () => (await counts(page)).requests).toBe(2)
    })
  }

  test('times out when all available readings are null', async ({ page }) => {
    await openHome(page, 'implicit')
    await startTilt(page).click()
    await emit(page, null, null)
    await expect(cancelTilt(page)).toHaveAttribute('aria-busy', 'true')
    await expect(page.getByText('Tilt interaction is unavailable. You can still assess photos.')).toBeVisible({ timeout: 5000 })
    expect(await counts(page)).toMatchObject({ requests: 0, listeners: 0 })
    await startTilt(page).click()
    await emit(page, 30, 3)
    await expect(stopTilt(page)).toHaveAttribute('aria-busy', 'false')
  })

  test('does not turn late permission into a listener after navigating away', async ({ page }) => {
    await openHome(page, 'delayed')
    await startTilt(page).click()
    expect(await counts(page)).toMatchObject({ requests: 1, listeners: 0 })
    await page.locator('.nav-toggle').click()
    await page.locator('#navOverlay a[href="/guide.html"]').click()
    await expect(page).toHaveURL(/guide\.html$/)
    await page.evaluate(() => window.tiltTest.grant())
    expect(await counts(page)).toMatchObject({ requests: 1, listeners: 0 })
    await page.goBack()
    await expect(startTilt(page)).toBeVisible()
    expect((await counts(page)).listeners).toBe(0)
  })

  test('keeps the normal upload flow on devices without orientation events', async ({ page }) => {
    await openHome(page, 'unsupported')
    await expect(startTilt(page)).toHaveCount(0)
    await expect(page.locator('.upload-cta').first()).toBeEnabled()
    await page.locator('.sample-thumb').first().click()
    await expect(page.locator('#preview-card')).toBeVisible()
    expect(await counts(page)).toMatchObject({ requests: 0, listeners: 0 })
  })
})

test('keeps desktop pointer tracking without subscribing to orientation', async ({ page }) => {
  await openHome(page, 'granted')
  await expect(startTilt(page)).toHaveCount(0)
  const eye = (await page.locator('.hero-eye-wrap').boundingBox())!
  await page.mouse.move(eye.x + eye.width + 80, eye.y + eye.height / 2)
  await expect.poll(async () => (await position(page))[0]).toBeGreaterThan(5)
  expect(await counts(page)).toMatchObject({ requests: 0, listeners: 0 })
})
