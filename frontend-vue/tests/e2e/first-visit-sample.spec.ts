import { test, expect, type Page } from '@playwright/test'

const originals = ['highly-fresh.webp', 'fresh.webp', 'not-fresh.webp']

interface ImageBox {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
  decoded: boolean
}

interface Viewport {
  images: ImageBox[]
  width: number
  height: number
  scroll: number
}

function measure(page: Page): Promise<Viewport> {
  return page.evaluate(() => ({
    images: [...document.querySelectorAll<HTMLImageElement>('.sample-thumb img')].map((image) => {
      const { left, right, top, bottom, width, height } = image.getBoundingClientRect()
      return { left, right, top, bottom, width, height, decoded: image.complete && image.naturalWidth > 0 }
    }),
    width: innerWidth,
    height: innerHeight,
    scroll: scrollY
  }))
}

async function darkening(page: Page, screenshot: Buffer, before: Viewport, after: Viewport): Promise<number[]> {
  return page.evaluate(async ({ captureUrl, originals, before, after }) => {
    const capture = new Image()
    capture.src = captureUrl
    await capture.decode()
    const actual = document.createElement('canvas')
    actual.width = capture.width
    actual.height = capture.height
    const screen = actual.getContext('2d')!
    screen.drawImage(capture, 0, 0)
    const sx = actual.width / before.width
    const sy = actual.height / before.height

    return Promise.all(originals.map(async (name, index) => {
      const box = before.images[index]
      const width = Math.round(box.width * sx)
      const height = Math.round(box.height * sy)
      const baseline = new Image()
      baseline.src = new URL('./assets/samples/' + name, location.href).href
      await baseline.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const reference = canvas.getContext('2d')!
      const aspect = Math.max(width / baseline.naturalWidth, height / baseline.naturalHeight)
      const w = baseline.naturalWidth * aspect
      const h = baseline.naturalHeight * aspect
      reference.drawImage(baseline, (width - w) / 2, (height - h) / 2, w, h)
      const expected = reference.getImageData(0, 0, width, height).data

      function compare(pixels: Uint8ClampedArray, xStart: number, xEnd: number, absolute: boolean): number {
        let sum = 0
        let count = 0
        // Both patches sit below the rounded edge and above the labels.
        for (let y = Math.round(height * .13); y < Math.round(height * .40); y++) {
          for (let x = Math.round(width * xStart); x < Math.round(width * xEnd); x++) {
            for (let channel = 0; channel < 3; channel++) {
              const i = (y * width + x) * 4 + channel
              const error = pixels[i] - expected[i]
              sum += absolute ? Math.abs(error) : error
              count++
            }
          }
        }
        return sum / count
      }

      const left = Math.round(box.left * sx)
      const y1 = Math.round(box.top * sy)
      const y2 = Math.round(after.images[index].top * sy)
      let pixels: Uint8ClampedArray | undefined
      let leastError = Infinity
      // A wheel frame can move before the screenshot is read back. Register using the adjacent clean patch.
      for (let top = Math.max(0, Math.min(y1, y2) - 2); top <= Math.min(actual.height - height, Math.max(y1, y2) + 2); top++) {
        const candidate = screen.getImageData(left, top, width, height).data
        const error = compare(candidate, .72, .82, true)
        if (error < leastError) {
          pixels = candidate
          leastError = error
        }
      }
      if (!pixels) return -Infinity
      return compare(pixels, .88, .96, false) - compare(pixels, .72, .82, false)
    }))
  }, { captureUrl: 'data:image/png;base64,' + screenshot.toString('base64'), originals, before, after })
}

for (const dpr of [1, 2]) {
  test.describe('DPR ' + dpr, () => {
    test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: dpr })

    test('compares the first complete view and settled sample corners to the originals', async ({ page }, testInfo) => {
      await page.route('**/health*', route => route.fulfill({ json: { status: 'ok' } }))
      await page.goto('/', { waitUntil: 'domcontentloaded' })
      await page.getByTestId('guide-dismiss').click()
      await page.mouse.move(1400, 400)

      let first = await measure(page)
      for (let step = 0; step < 20; step++) {
        await page.mouse.wheel(0, 120)
        for (let frame = 0; frame < 7; frame++) {
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
          first = await measure(page)
          if (first.images.length === 3 && first.images.every(box => box.top >= 0 && box.bottom <= first.height)) break
        }
        if (first.images.length === 3 && first.images.every(box => box.top >= 0 && box.bottom <= first.height)) break
      }
      expect(first.images).toHaveLength(3)
      expect(first.images.every(box => box.top >= 0 && box.bottom <= first.height && box.decoded)).toBe(true)
      const firstCapture = await page.screenshot({ path: testInfo.outputPath('first-visible-viewport.png'), scale: 'device' })
      const firstAfter = await measure(page)

      let stable = firstAfter
      await expect.poll(async () => {
        const previous = stable.scroll
        stable = await measure(page)
        return stable.scroll === previous
      }, { intervals: [120, 120], timeout: 3000 }).toBe(true)
      const stableCapture = await page.screenshot({ path: testInfo.outputPath('settled-viewport.png'), scale: 'device' })
      const stableAfter = await measure(page)

      const frames = [
        ['first visible', await darkening(page, firstCapture, first, firstAfter)],
        ['settled', await darkening(page, stableCapture, stable, stableAfter)]
      ] as const
      await testInfo.attach('corner-comparison', { body: JSON.stringify({ dpr, frames }), contentType: 'application/json' })
      for (const [phase, differences] of frames) {
        for (const [index, difference] of differences.entries()) {
          // The threshold is in RGB levels. Compensate for global luminance with the adjacent patch.
          expect(difference, phase + ' - ' + originals[index]).toBeGreaterThan(-12)
        }
      }
    })
  })
}
