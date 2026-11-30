import { test, expect, type Page, type Route } from '@playwright/test'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'

type Fixture = {
  freshness_level: 0 | 1 | 2
  confidence_score: number
  description?: string
}

const samplePath = resolve(process.cwd(), 'public/assets/samples/fresh.webp')

function responseFor(fixture: Fixture, model = 'v2'): object {
  return {
    prediction: {
      freshness_level: fixture.freshness_level,
      freshness_label: fixture.freshness_level,
      confidence_score: fixture.confidence_score,
      all_probabilities: fixture.freshness_level === 0
        ? { 0: fixture.confidence_score, 1: 0.08, 2: 0.02 }
        : fixture.freshness_level === 1
          ? { 0: 0.12, 1: fixture.confidence_score, 2: 0.08 }
          : { 0: 0.08, 1: 0.32, 2: fixture.confidence_score },
      description: fixture.description ?? 'Deterministic browser fixture',
      model_version: model,
      timestamp: '2026-08-20T12:34:56.000Z'
    },
    heatmap_image: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAJUlEQVR4nGMUWbCAgYFBTu4NAwMDEwMSYPywypyBgeHNdH50GQC+SgXm21VQBAAAAABJRU5ErkJggg=='
  }
}

async function mockApi(page: Page, fixture: Fixture): Promise<string[]> {
  const models: string[] = []
  await page.route('**/health*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok' })
  }))
  await page.route('**/predict_with_gradcam**', (route) => {
    const model = new URL(route.request().url()).searchParams.get('model_version') ?? ''
    models.push(model)
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(responseFor(fixture, model))
    })
  })
  return models
}

async function dismissGuide(page: Page): Promise<void> {
  const dismiss = page.getByTestId('guide-dismiss')
  if (await dismiss.count()) await dismiss.click()
}

async function prepareSample(page: Page, index = 1): Promise<void> {
  await page.locator('.sample-thumb').nth(index).click()
  await expect(page.locator('#preview-card')).toBeVisible()
}

async function analyze(page: Page): Promise<void> {
  await page.locator('.preview-actions .btn').first().click()
  await expect.poll(() => page.locator('#result-section').count()).toBe(1)
  await expect.poll(
    () => page.locator('#result-section').evaluate((element) => getComputedStyle(element).opacity),
    { timeout: 2_000, message: 'analysis results should be revealed after completion' }
  ).toBe('1')
}

test('opens a pre-generated sample report without sending an inference request', async ({ page }) => {
  let predictions = 0
  await page.route('**/predict_with_gradcam**', (route) => { predictions++; return route.abort() })
  await page.route('**/health*', (route) => route.fulfill({ status: 503 }))
  await page.goto('/')
  await dismissGuide(page)
  await expect(page.getByRole('link', { name: '查看示例报告' })).toBeVisible({ timeout: 3000 })
  const popupPromise = page.waitForEvent('popup')
  await page.getByRole('link', { name: '查看示例报告' }).click()
  const popup = await popupPromise
  await expect(popup.locator('body')).toContainText('85f37e938b73ddc05ac2e3c441164b62783a3a8b')
  await expect(popup.locator('body')).toContainText('2026-11-23')
  await expect(popup.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await popup.close()
  await page.locator('.lang-option[data-locale="en"]').click()
  const englishPopup = page.waitForEvent('popup')
  await page.getByRole('link', { name: 'View sample report' }).click()
  const englishReport = await englishPopup
  await expect(englishReport).toHaveURL(/sample-report-en\.html$/)
  await expect(englishReport.locator('html')).toHaveAttribute('lang', 'en')
  await expect(englishReport.locator('.pdf-page')).toContainText('96.78%')
  expect(predictions).toBe(0)
  await expect(page.locator('.history-item')).toHaveCount(0)
})

test('uploads a JPEG at the oriented dimensions after a glare warning', async ({ page }) => {
  await page.route('**/health*', (route) => route.fulfill({ status: 200, json: { status: 'ok' } }))
  const multipartBodies: Buffer[] = []
  await page.route('**/predict_with_gradcam**', (route) => {
    const body = route.request().postDataBuffer()
    if (body) multipartBodies.push(body)
    return route.fulfill({ json: responseFor({ freshness_level: 0, confidence_score: 0.92 }) })
  })
  await page.goto('/')
  await dismissGuide(page)

  const jpegBase64 = await page.evaluate(async () => {
    const image = new Image()
    image.src = './assets/samples/fresh.webp'
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 1600
    canvas.height = 800
    const context = canvas.getContext('2d')!
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    context.fillStyle = 'white'
    context.fillRect(0, 0, 320, canvas.height)
    return canvas.toDataURL('image/jpeg').split(',')[1]
  })
  const jpeg = Buffer.from(jpegBase64, 'base64')
  // JPEG APP1 containing an EXIF Orientation value of 6 (rotate 90° clockwise).
  const orientation = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010006000000000000', 'hex')
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'oriented.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.concat([jpeg.subarray(0, 2), orientation, jpeg.subarray(2)])
  })

  await expect(page.locator('.preview-info')).toContainText('800 × 1600')
  await expect(page.getByTestId('image-quality').locator('li')).toHaveCount(1)
  await expect(page.getByTestId('image-quality')).toContainText('反光')
  expect(multipartBodies).toHaveLength(0)
  await analyze(page)
  expect(multipartBodies).toHaveLength(1)

  const body = multipartBodies[0]
  const imageStart = body.indexOf('\r\n\r\n') + 4
  const imageEnd = body.lastIndexOf('\r\n--')
  expect(body.subarray(0, imageStart).toString()).toContain('Content-Type: image/jpeg')
  expect(body.subarray(imageStart, imageStart + 3).toString('hex')).toBe('ffd8ff')
  const uploadDimensions = await page.evaluate(async (bytes) => {
    const decoded = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }))
    const dimensions = [decoded.width, decoded.height]
    decoded.close()
    return dimensions
  }, [...body.subarray(imageStart, imageEnd)])
  expect(uploadDimensions).toEqual([512, 1024])
})

test('prechecks pasted and dropped photos and clears warnings from the previous photo', async ({ page }) => {
  const predictions = await mockApi(page, { freshness_level: 0, confidence_score: 0.92 })
  await page.goto('/')
  await dismissGuide(page)

  await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 400
    const context = canvas.getContext('2d')!
    context.fillStyle = '#080808'
    context.fillRect(0, 0, 400, 400)
    return new Promise<void>((resolve) => {
      canvas.toBlob((image) => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([image!], 'dropped.png', { type: 'image/png' }))
        document.querySelector('#uploadZone .upload-zone')!.dispatchEvent(
          new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true })
        )
        resolve()
      })
    })
  })
  await expect(page.locator('.preview-info')).toContainText('dropped.png')
  await expect(page.getByTestId('image-quality')).toContainText('偏暗')

  await page.evaluate(async () => {
    const sample = await fetch('./assets/samples/fresh.webp')
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([await sample.blob()], 'pasted.webp', { type: 'image/webp' }))
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData, cancelable: true }))
  })
  await expect(page.locator('.preview-info')).toContainText('pasted.webp')
  await expect(page.getByTestId('image-quality')).toHaveCount(0)
  expect(predictions).toHaveLength(0)
})

for (const viewport of [{ name: 'desktop', width: 1280, height: 800 }, { name: 'mobile', width: 390, height: 844 }]) {
test(`keeps the photo after a 503 and retries only on user action (${viewport.name})`, async ({ page }) => {
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await page.route('**/health*', (route) => route.fulfill({ status: 200, json: { v2_loaded: false } }))
  let calls = 0
  await page.route('**/predict_with_gradcam**', (route) => {
    calls++
    return calls === 1
      ? route.fulfill({ status: 503, json: { detail: 'Unavailable' } })
      : route.fulfill({ status: 200, json: responseFor({ freshness_level: 1, confidence_score: 0.9 }) })
  })
  await page.goto('/')
  await dismissGuide(page)
  await expect(page.getByTestId('model-readiness')).toContainText('不可用')
  await prepareSample(page)
  await page.locator('.preview-actions .btn').first().click()
  await expect(page.locator('#preview-card .error-msg')).toContainText('暂时不可用')
  expect(calls).toBe(1)
  await page.locator('.preview-actions .btn').first().click()
  await expect(page.locator('#result-section')).toBeVisible()
  expect(calls).toBe(2)
})
}

test('completes the mocked analysis workflow and protects interaction state', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  const models = await mockApi(page, { freshness_level: 2, confidence_score: 0.42 })

  await page.goto('/')
  await expect(page.getByTestId('guide-dismiss')).toBeVisible()
  await dismissGuide(page)

  await page.locator('#model-version-select').selectOption('v1')
  await expect(page.locator('#model-version-select')).toHaveValue('v1')
  await prepareSample(page)
  await analyze(page)
  await expect.poll(() => models.length).toBe(1)
  expect(models[0]).toBe('v1')

  await expect(page.locator('.freshness-card')).toContainText('本次无法可靠分级')
  await expect(page.locator('[role="dialog"]')).toContainText('AI 对这张图片的判断不够确定')
  await page.getByTestId('low-confidence-view').click()
  await expect(page.locator('[role="dialog"]')).toHaveCount(0)

  const dismissWarning = page.getByRole('button', { name: '关闭警告' })
  expect((await dismissWarning.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await dismissWarning.press('Enter')
  await expect(dismissWarning).toHaveCount(0)
  await expect(page.getByRole('tab', { name: '概览' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'AI 视觉分析' })).toBeFocused()
  await expect(page.locator('.compare-slider')).toBeVisible()
  await page.locator('.compare-slider').press('ArrowLeft')
  await expect(page.locator('.compare-slider')).toHaveAttribute('aria-valuenow', '45')

  await page.getByRole('tab', { name: '推理记录' }).click()
  await expect(page.getByRole('tabpanel', { name: '推理记录' })).toContainText('FishFreshNetV1')

  const historyItem = page.locator('.history-item').first()
  await expect(historyItem).toBeVisible()
  await expect(historyItem).toContainText('本次无法可靠分级')
  await historyItem.locator('.history-open').click()
  await expect(page.locator('.freshness-card')).toContainText('本次无法可靠分级')
  const reportPopup = page.waitForEvent('popup')
  await page.getByRole('button', { name: '导出 PDF 报告' }).click()
  const report = await reportPopup
  await expect(report.locator('.pdf-level-badge')).toContainText('本次无法可靠分级')
  await expect(report.locator('.pdf-advice-grid')).not.toContainText('刺身')
  await report.close()
  await page.locator('.lang-option[data-locale="en"]').click()
  await expect(page.locator('.freshness-card')).toContainText('This image cannot be reliably graded')
  const englishPopup = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Export PDF report' }).click()
  const englishReport = await englishPopup
  await expect(englishReport.locator('.pdf-level-badge')).toContainText('This image cannot be reliably graded')
  const downloadPromise = englishReport.waitForEvent('download')
  await englishReport.locator('#download-report').click()
  const download = await downloadPromise
  const downloadedHtml = await readFile(await download.path(), 'utf8')
  expect(downloadedHtml).toContain('This image cannot be reliably graded')
  expect(downloadedHtml).not.toMatch(/sashimi|deep.freeze|within 12 hours/i)
  await englishReport.close()
  await page.locator('.lang-option[data-locale="zh"]').click()
  await historyItem.locator('.icon-btn').first().click()
  await expect(historyItem.locator('.icon-btn').first()).toHaveClass(/active/)
  await historyItem.locator('.icon-btn.del').click()
  await expect(page.locator('.history-list')).toHaveCount(0)

  await page.locator('.preview-actions .btn.alt').click()
  await expect(page.locator('#preview-card')).toHaveCount(0)
  await prepareSample(page, 0)
  await analyze(page)
  await page.getByTestId('low-confidence-retry').click()
  await expect(page.locator('#preview-card')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('announces the real analysis waiting state without inventing percentage progress', async ({ page }) => {
  await page.route('**/health*', (route) => route.fulfill({ status: 200, json: { status: 'ok' } }))
  await page.route('**/predict_with_gradcam**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500))
    await route.fulfill({ status: 200, json: responseFor({ freshness_level: 1, confidence_score: 0.9 }) })
  })
  await page.goto('/')
  await dismissGuide(page)
  await prepareSample(page)
  await page.locator('.preview-actions .btn').first().click()

  const waiting = page.getByTestId('analysis-status')
  await expect(waiting).toHaveRole('status')
  await expect(waiting).toHaveAttribute('aria-live', 'polite')
  await expect(waiting).toContainText('正在等待服务返回分析结果')
  await expect(page.getByRole('progressbar')).toHaveCount(0)
  await expect(page.locator('#result-section')).toBeVisible()
})

test('ignores a stale response after a replacement file starts a newer analysis', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  await page.route('**/health*', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ status: 'ok' })
  }))
  const pending: Route[] = []
  await page.route('**/predict_with_gradcam**', (route) => { pending.push(route) })

  await page.goto('/')
  await dismissGuide(page)
  await prepareSample(page, 0)
  await page.locator('.preview-actions .btn').first().click()
  await expect.poll(() => pending.length).toBe(1)

  await page.locator('input[type="file"]').first().setInputFiles(samplePath)
  await expect(page.locator('#preview-card')).toBeVisible()
  await expect(page.locator('#preview-card')).toContainText('fresh.webp')
  await page.locator('.preview-actions .btn').first().click()
  await expect.poll(() => pending.length).toBe(2)

  await pending[1].fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(responseFor({ freshness_level: 0, confidence_score: 0.96 }))
  })
  await expect(page.locator('#result-section')).toContainText('高度新鲜')

  await pending[0].fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(responseFor({ freshness_level: 2, confidence_score: 0.42 }))
  })
  await page.waitForTimeout(150)
  await expect(page.locator('[role="dialog"]')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('waits for the old service to wake, resends one prepared image and saves one result', async ({ page }) => {
  let probes = 0
  const submitted: string[] = []
  await page.route('**/health*', route => {
    probes++
    return probes === 1
      ? route.fulfill({ status: 503, body: 'Starting' })
      : route.fulfill({ status: 200, json: { v1_loaded: true, v2_loaded: true } })
  })
  await page.route('**/predict_with_gradcam**', route => {
    submitted.push(new URL(route.request().url()).searchParams.get('model_version') ?? '')
    return submitted.length === 1
      ? route.fulfill({ status: 503, body: 'Starting' })
      : route.fulfill({ status: 200, json: responseFor({ freshness_level: 1, confidence_score: 0.9 }) })
  })
  await page.goto('/')
  await dismissGuide(page)
  await expect(page.getByTestId('model-readiness')).toContainText('正在启动')
  await page.locator('#model-version-select').selectOption('v1')
  await prepareSample(page)
  await page.locator('.preview-actions .btn').first().click()
  await expect(page.getByTestId('analysis-status')).toContainText('唤醒云端推理服务')
  await expect(page.locator('#result-section')).toBeVisible()
  await expect(page.locator('.history-item')).toHaveCount(1)
  await expect(page.getByTestId('model-readiness')).toContainText('已就绪')
  expect(submitted).toEqual(['v1', 'v1'])
})

test('keeps the upload destination and local history disclosure visible before analysis', async ({ page }) => {
  await mockApi(page, { freshness_level: 0, confidence_score: 0.9 })
  await page.goto('/')
  await dismissGuide(page)
  const privacy = page.locator('#uploadZone .privacy-note')
  await expect(privacy).toBeVisible()
  await expect(privacy).toContainText('照片会发送至 FreshEye 的 Hugging Face 推理服务')
  await expect(privacy).toContainText('历史记录保存在此设备')
  await expect(page.locator('#uploadZone .privacy-details')).toHaveCount(0)
  await page.locator('.lang-option[data-locale="en"]').click()
  await expect(privacy).toContainText('FreshEye’s Hugging Face inference service')
  await expect(privacy).toContainText('History stays on this device')
})

test('centers both real operation toasts below the navigation while the preview stays in place', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => localStorage.setItem('fresheye-onboarded', '1'))
  const predictions = await mockApi(page, { freshness_level: 1, confidence_score: 0.92 })
  await page.goto('/')
  await prepareSample(page)
  const notices = page.locator('.toast:not([inert])')
  await expect(notices).toHaveText([/开始分析/])
  expect(predictions).toEqual([])
  await notices.first().focus()
  await page.locator('.preview-actions .btn').first().click()
  await expect(notices).toHaveText([/开始分析/, /模型分数较高，结果仅供参考/])
  expect(predictions).toEqual(['v2'])

  const announcements = page.locator('[role=status][aria-relevant=additions] > span')
  await expect(announcements).toHaveText([/开始分析/, /模型分数较高，结果仅供参考/])
  await expect(page.locator('.toast [role=status]')).toHaveCount(0)
  const header = page.locator('.navbar')
  const previewTop = () => page.locator('#preview-card').evaluate(el => el.getBoundingClientRect().top + scrollY)
  const stationary = await previewTop()
  let initialToastTops: number[] = []
  let gapPoints: { x: number; y: number }[] = []
  for (const floating of [false, true]) {
    await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), floating ? 340 : 0)
    if (floating) await expect(header).toHaveClass(/is-scrolled/)
    else await expect(header).not.toHaveClass(/is-scrolled/)
    const geometry = await notices.evaluateAll(elements => {
      const [first, second] = elements.map(el => el.getBoundingClientRect())
      const nav = document.querySelector('.navbar')!.getBoundingClientRect()
      return {
        viewportCenter: document.documentElement.clientWidth / 2,
        viewportHeight: innerHeight,
        navBottom: nav.bottom,
        toasts: [first!, second!].map(box => ({ x: box.x, right: box.right, top: box.top, bottom: box.bottom, width: box.width }))
      }
    })
    const [first, second] = geometry.toasts
    for (const notice of geometry.toasts) {
      expect(Math.abs(notice.x + notice.width / 2 - geometry.viewportCenter)).toBeLessThanOrEqual(2)
      expect(notice.bottom).toBeLessThan(geometry.viewportHeight)
    }
    expect(first!.top - geometry.navBottom).toBeGreaterThanOrEqual(12)
    expect(second!.top - first!.bottom).toBeGreaterThan(0)
    expect(first!.width).toBeLessThan(second!.width)
    expect(await previewTop()).toBeCloseTo(stationary, 0)
    const tops = geometry.toasts.map(item => item.top)
    if (floating) expect(tops).toEqual(initialToastTops)
    else initialToastTops = tops
    gapPoints = [
      { x: first!.x - 5, y: (first!.top + first!.bottom) / 2 },
      { x: first!.right + 5, y: (first!.top + first!.bottom) / 2 },
      { x: geometry.viewportCenter, y: (first!.bottom + second!.top) / 2 }
    ]
  }
  expect(await page.evaluate(points => points.every(({ x, y }) => {
    const target = document.elementFromPoint(x, y)
    return target && !target.closest('.toast-container')
  }), gapPoints)).toBe(true)
  await page.evaluate(() => {
    document.addEventListener('click', event => {
      if (event.target instanceof Element && !event.target.closest('.toast-container')) {
        document.body.dataset.operationToastGapClicked = 'true'
      }
    }, { once: true })
  })
  await page.mouse.click(gapPoints[2]!.x, gapPoints[2]!.y)
  await expect(page.locator('body')).toHaveAttribute('data-operation-toast-gap-clicked', 'true')
  await notices.last().click()
  await expect(notices).toHaveCount(1)
  expect(await previewTop()).toBeCloseTo(stationary, 0)
})

for (const { width, height, safeArea } of [
  { width: 320, height: 720, safeArea: false },
  { width: 375, height: 812, safeArea: false },
  { width: 844, height: 390, safeArea: true }
]) {
  test(`keeps a long error readable and the header usable at ${width}×${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript(() => {
      localStorage.setItem('fresheye-onboarded', '1')
      localStorage.setItem('fresheye-language', 'en')
    })
    await mockApi(page, { freshness_level: 1, confidence_score: 0.92 })
    await page.goto('/')
    if (safeArea) {
      await page.addStyleTag({ content: ':root { --safe-area-left: 44px; --safe-area-right: 17px; --safe-area-top: 18px; }' })
    }
    const nav = page.locator('.navbar')
    const english = nav.getByRole('button', { name: 'English' })
    await expect(english).toHaveAttribute('aria-pressed', 'true')
    await page.evaluate(() => window.scrollTo({ top: 260, behavior: 'instant' }))
    await expect(nav).toHaveClass(/is-scrolled/)
    await english.focus()
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'phone-photo.heic', mimeType: 'image/heic', buffer: Buffer.from('HEIC fixture')
    })
    const toast = page.locator('.toast')
    await expect(toast).toContainText('HEIC/HEIF files are not supported. Convert to JPEG or use the in-app camera.')
    await expect(english).toBeFocused()
    const box = await toast.evaluate(el => {
      const notice = el.getBoundingClientRect()
      const text = el.querySelector('.toast-message')!
      const lineHeight = parseFloat(getComputedStyle(text).lineHeight)
      const mark = el.querySelector('.toast-mark')!.getBoundingClientRect()
      const close = el.querySelector('.toast-dismiss')!.getBoundingClientRect()
      return {
        left: notice.left, right: notice.right, bottom: notice.bottom,
        gap: notice.top - document.querySelector('.navbar')!.getBoundingClientRect().bottom,
        visualWidth: document.documentElement.clientWidth,
        documentWidth: document.documentElement.scrollWidth,
        lines: Math.round(text.getBoundingClientRect().height / lineHeight),
        iconsInside: [mark, close].every(box => box.width > 0 && box.left >= notice.left && box.right <= notice.right
          && box.top >= notice.top && box.bottom <= notice.bottom)
      }
    })
    const left = safeArea ? 44 : 12
    const right = box.visualWidth - (safeArea ? 17 : 12)
    expect(Math.abs((box.left + box.right) / 2 - (left + right) / 2)).toBeLessThanOrEqual(2)
    expect(box.left).toBeGreaterThanOrEqual(left)
    expect(box.right).toBeLessThanOrEqual(right)
    expect(box.bottom).toBeLessThanOrEqual(height)
    expect(box.gap).toBeGreaterThanOrEqual(12)
    expect(box.lines).toBeGreaterThan(1)
    expect(box.iconsInside).toBe(true)
    expect(box.documentWidth).toBe(box.visualWidth)

    await nav.getByRole('button', { name: '中文' }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    const toggle = nav.locator('.nav-toggle')
    await toggle.click()
    await expect(page.locator('#navOverlay')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(toggle).toBeFocused()
  })
}
