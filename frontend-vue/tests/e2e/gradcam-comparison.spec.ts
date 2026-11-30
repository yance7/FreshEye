import { expect, test, type Locator, type Page } from '@playwright/test'

const prediction = {
  freshness_level: 0,
  freshness_label: 0,
  confidence_score: 0.96,
  all_probabilities: { 0: 0.96, 1: 0.03, 2: 0.01 },
  description: 'Fish-eye landmark fixture',
  model_version: 'v2',
  timestamp: '2026-11-29T04:00:00.000Z'
}
const originalColor = [216, 59, 51]
const heatmapColor = [34, 82, 216]
const landmarkColor = [75, 223, 101]

async function landmarkImage(page: Page, width: number, height: number, heatmap = false, exif = false) {
  const encoded = await page.evaluate(({ width, height, heatmap, exif }) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const drawing = canvas.getContext('2d')!
    drawing.fillStyle = heatmap ? '#2252d8' : '#d83b33'
    drawing.fillRect(0, 0, width, height)
    drawing.fillStyle = '#4bdf65'
    drawing.fillRect(0.16 * width, 0.22 * height, 0.68 * width, 0.10 * height)
    drawing.fillRect(0.68 * width, 0.60 * height, 0.10 * width, 0.21 * height)
    if (!exif) return canvas.toDataURL('image/png')

    const stored = document.createElement('canvas')
    stored.width = height
    stored.height = width
    const raw = stored.getContext('2d')!
    raw.setTransform(0, -1, 1, 0, 0, width)
    raw.drawImage(canvas, 0, 0)
    return stored.toDataURL('image/jpeg', 0.95)
  }, { width, height, heatmap, exif })
  if (!exif) return encoded

  const jpeg = Buffer.from(encoded.split(',')[1], 'base64')
  // EXIF orientation 6 rotates the stored pixels 90 degrees clockwise.
  const orientation = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex')
  return 'data:image/jpeg;base64,' + Buffer.concat([jpeg.subarray(0, 2), orientation, jpeg.subarray(2)]).toString('base64')
}

async function openHome(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('fresheye-onboarded', '1')
    localStorage.setItem('fresheye-language', 'en')
  })
  await page.route('**/health*', (route) => route.fulfill({ json: { status: 'ok' } }))
  await page.goto('/')
}

async function analyze(page: Page, original: string, heatmap: string) {
  await page.route('**/predict_with_gradcam**', (route) => route.fulfill({
    json: { prediction, heatmap_image: heatmap }
  }), { times: 1 })
  const jpeg = original.startsWith('data:image/jpeg')
  await page.locator('input[type="file"]').first().setInputFiles({
    name: jpeg ? 'phone.jpg' : 'landmarks.png',
    mimeType: jpeg ? 'image/jpeg' : 'image/png',
    buffer: Buffer.from(original.split(',')[1], 'base64')
  })
  await page.locator('.preview-actions .btn').first().click()
  await page.getByRole('tab', { name: 'AI Vision' }).click()
}

async function expectPixels(page: Page, frame: Locator, samples: { x: number; y: number; color: number[] }[]) {
  const screenshot = await frame.screenshot({ animations: 'disabled' })
  const pixels = await page.evaluate(async ({ data, samples }) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0)
    return samples.map(({ x, y }) => Array.from(context.getImageData(
      Math.round(image.width * x), Math.round(image.height * y), 1, 1
    ).data).slice(0, 3))
  }, { data: screenshot.toString('base64'), samples })
  for (const [index, { color }] of samples.entries()) {
    const largestChannelError = Math.max(...pixels[index].map((value, channel) => Math.abs(value - color[channel])))
    expect(largestChannelError, `point ${index}: saw ${pixels[index]}, expected ${color}`).toBeLessThan(18)
  }
}

test('the comparison shows heatmap on the left and supports keyboard endpoints', async ({ page }) => {
  await openHome(page)
  await analyze(page, await landmarkImage(page, 650, 340), await landmarkImage(page, 224, 224, true))

  const slider = page.getByRole('slider', { name: 'Heatmap visibility' })
  const frame = page.locator('.compare-frame')
  const left = { x: 0.28, y: 0.42 }
  const right = { x: 0.82, y: 0.42 }
  await expect(slider).toHaveAttribute('aria-valuenow', '50')
  await expect(slider).toHaveAttribute('aria-valuetext', '50%')
  const heatmapLabel = await frame.getByText('Heatmap', { exact: true }).boundingBox()
  const originalLabel = await frame.getByText('Original', { exact: true }).boundingBox()
  expect(heatmapLabel!.x).toBeLessThan(originalLabel!.x)
  await expectPixels(page, frame, [
    { ...left, color: heatmapColor }, { ...right, color: originalColor }
  ])

  await page.getByRole('tab', { name: 'AI Vision' }).focus()
  await page.keyboard.press('Tab')
  await expect(slider).toBeFocused()
  await expect(slider).toHaveCSS('outline-style', 'solid')
  await slider.press('ArrowRight')
  await expect(slider).toHaveAttribute('aria-valuenow', '55')
  await page.getByRole('tab', { name: 'Overview' }).click()
  await page.getByRole('tab', { name: 'AI Vision' }).click()
  await expect(slider).toHaveAttribute('aria-valuenow', '55')

  await slider.press('Home')
  await expect(slider).toHaveAttribute('aria-valuenow', '0')
  await expectPixels(page, frame, [
    { ...left, color: originalColor }, { ...right, color: originalColor }
  ])
  await slider.press('End')
  await expect(slider).toHaveAttribute('aria-valuenow', '100')
  await expectPixels(page, frame, [
    { ...left, color: heatmapColor }, { ...right, color: heatmapColor }
  ])

  const bounds = (await slider.boundingBox())!
  const centerY = bounds.y + bounds.height * 0.5
  await page.mouse.move(bounds.x + bounds.width * 0.4, centerY)
  await page.mouse.down()
  await expect(slider).toHaveAttribute('aria-valuenow', '40')
  await page.mouse.move(bounds.x + bounds.width * 0.7, centerY, { steps: 5 })
  await page.mouse.up()
  await expect(slider).toHaveAttribute('aria-valuenow', '70')
})

for (const { name, width, height, exif } of [
  { name: 'landscape', width: 650, height: 340 },
  { name: 'portrait', width: 340, height: 650 },
  { name: 'square', width: 430, height: 430 },
  { name: 'phone JPEG with EXIF rotation', width: 420, height: 640, exif: true }
]) {
  test(`landmarks align on the ${name} model input`, async ({ page }) => {
    await openHome(page)
    await analyze(page, await landmarkImage(page, width, height, false, exif), await landmarkImage(page, 224, 224, true))

    const slider = page.getByRole('slider', { name: 'Heatmap visibility' })
    const frame = page.locator('.compare-frame')
    await expect(slider).toHaveAttribute('aria-valuenow', '50')
    const box = await frame.boundingBox()
    expect(box!.height).toBeCloseTo(box!.width, 0)
    await expectPixels(page, frame, [
      { x: 0.30, y: 0.27, color: landmarkColor },
      { x: 0.73, y: 0.27, color: landmarkColor },
      { x: 0.73, y: 0.70, color: landmarkColor },
      { x: 0.73, y: 0.85, color: originalColor }
    ])
    await slider.press('End')
    await expectPixels(page, frame, [
      { x: 0.73, y: 0.70, color: landmarkColor },
      { x: 0.73, y: 0.85, color: heatmapColor }
    ])
  })
}

test.describe('touch comparison', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, reducedMotion: 'reduce' })

  test('taps and horizontal drag adjust the split while vertical swipes scroll', async ({ page, context, browserName }) => {
    test.skip(browserName !== 'chromium', 'Trusted synthetic swipes and touch cancel use Chromium CDP')
    await openHome(page)
    await analyze(page, await landmarkImage(page, 650, 340), await landmarkImage(page, 224, 224, true))
    const slider = page.getByRole('slider', { name: 'Heatmap visibility' })
    await slider.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
    const box = (await slider.boundingBox())!
    const point = (x: number, y: number) => ({ x: Math.round(box.x + box.width * x), y: Math.round(box.y + box.height * y) })
    const tap = point(0.25, 0.5)
    await page.touchscreen.tap(tap.x, tap.y)
    await expect(slider).toHaveAttribute('aria-valuenow', '25')

    const touch = await context.newCDPSession(page)
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', touchPoints: { x: number; y: number }[]) =>
      touch.send('Input.dispatchTouchEvent', { type, touchPoints })
    await send('touchStart', [point(0.25, 0.5)])
    for (const x of [0.4, 0.55, 0.70, 0.78]) await send('touchMove', [point(x, 0.5)])
    await send('touchEnd', [])
    await expect(slider).toHaveAttribute('aria-valuenow', '78')

    const initialY = await page.evaluate(() => window.scrollY)
    await send('touchStart', [point(0.45, 0.75)])
    for (const y of [0.66, 0.58, 0.49, 0.41, 0.3]) await send('touchMove', [point(0.45, y)])
    await send('touchEnd', [])
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(initialY + 25)
    await expect(slider).toHaveAttribute('aria-valuenow', '78')

    await slider.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
    const cancelBox = (await slider.boundingBox())!
    const cancelPoint = (x: number) => ({
      x: Math.round(cancelBox.x + cancelBox.width * x), y: Math.round(cancelBox.y + cancelBox.height * 0.5)
    })
    await send('touchStart', [cancelPoint(0.50)])
    await send('touchMove', [cancelPoint(0.80)])
    await expect(slider).toHaveAttribute('aria-valuenow', '80')
    await send('touchCancel', [])
    await expect(slider).toHaveAttribute('aria-valuenow', '80')
    const next = cancelPoint(0.40)
    await page.touchscreen.tap(next.x, next.y)
    await expect(slider).toHaveAttribute('aria-valuenow', '40')

    await page.setViewportSize({ width: 320, height: 700 })
    await slider.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
    const resized = (await slider.boundingBox())!
    await page.touchscreen.tap(Math.round(resized.x + resized.width * 0.6), Math.round(resized.y + resized.height * 0.5))
    await expect(slider).toHaveAttribute('aria-valuenow', '60')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  })
})

test('saved comparisons reset across results and legacy or missing sources have useful fallbacks', async ({ page }) => {
  await openHome(page)
  const landscape = await landmarkImage(page, 650, 340)
  const portrait = await landmarkImage(page, 340, 650)
  const heatmap = await landmarkImage(page, 224, 224, true)
  await page.evaluate(({ prediction, landscape, heatmap }) => {
    localStorage.setItem('fresheye-history', JSON.stringify([
      { id: 'legacy', data: landscape, heatmap, prediction },
      { id: 'heatmap-only', heatmap, prediction },
      { id: 'broken-heatmap', data: landscape, heatmap: '/missing-heatmap.jpg', prediction },
      { id: 'no-images', prediction }
    ]))
  }, { prediction, landscape, heatmap })
  await page.reload()
  await analyze(page, landscape, heatmap)
  const slider = page.getByRole('slider', { name: 'Heatmap visibility' })
  await slider.press('Home')
  await analyze(page, portrait, heatmap)
  await expect(slider).toHaveAttribute('aria-valuenow', '50')
  await expect(page.locator('.history-item')).toHaveCount(6)

  const openRecord = async (index: number) => {
    await page.locator('.history-open').nth(index).click()
    await page.getByRole('tab', { name: 'AI Vision' }).click()
  }
  await openRecord(0)
  await slider.press('End')
  await openRecord(1)
  await expect(slider).toHaveAttribute('aria-valuenow', '50')
  await page.reload()
  await openRecord(1)
  await expect(slider).toHaveAttribute('aria-valuenow', '50')

  await openRecord(2)
  await expect(slider).toHaveCount(0)
  await expect(page.getByText('The saved thumbnail cannot be reliably aligned with the heatmap.')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Heatmap', exact: true })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Original', exact: true })).toHaveCount(0)

  await openRecord(3)
  await expect(page.getByText('The original image is unavailable.')).toBeVisible()
  await expect(page.getByRole('img', { name: 'Heatmap', exact: true })).toBeVisible()

  await openRecord(4)
  await expect(page.getByText('No heatmap available', { exact: true })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Original', exact: true })).toBeVisible()
  await expect(slider).toHaveCount(0)

  await openRecord(5)
  await expect(page.getByText('No image is available for this result.')).toBeVisible()
  await expect(slider).toHaveCount(0)
})

test('the frame stays put while the heatmap is loading', async ({ page }) => {
  await openHome(page)
  const original = await landmarkImage(page, 650, 340)
  const heatmap = await landmarkImage(page, 224, 224, true)
  await page.evaluate(({ prediction, original }) => {
    localStorage.setItem('fresheye-history', JSON.stringify([
      { id: 'loading', data: original, heatmap: '/slow-heatmap.png', comparisonFrame: 'full-frame', prediction }
    ]))
  }, { prediction, original })
  let releaseHeatmap!: () => void
  const waiting = new Promise<void>((resolve) => { releaseHeatmap = resolve })
  await page.route('**/slow-heatmap.png', async (route) => {
    await waiting
    await route.fulfill({ contentType: 'image/png', body: Buffer.from(heatmap.split(',')[1], 'base64') })
  })
  await page.reload()
  await page.locator('.history-open').click()
  await page.getByRole('tab', { name: 'AI Vision' }).click()
  await expect(page.getByText('Loading comparison images…')).toBeVisible()
  const square = page.locator('.compare-frame')
  const before = (await square.boundingBox())!
  await expect(page.getByRole('slider')).toHaveCount(0)

  releaseHeatmap()
  await expect(page.getByRole('slider', { name: 'Heatmap visibility' })).toBeVisible()
  const after = (await square.boundingBox())!
  expect(after.width).toBe(before.width)
  expect(after.height).toBe(before.height)
})
