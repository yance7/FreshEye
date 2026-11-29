import { test, expect, type Page } from '@playwright/test'

test('explains HEIC and damaged files and permits a normal sample', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fresheye-onboarded', '1'))
  await page.route('**/health*', (route) => route.fulfill({ status: 200, json: { status: 'ok' } }))
  await page.goto('/')
  const input = page.locator('input[type=file]').first()
  await input.setInputFiles({ name: 'photo.heic', mimeType: 'image/heic', buffer: Buffer.from('not a photo') })
  await expect(page.locator('.toast-message')).toHaveText('暂不支持 HEIC/HEIF 文件；请转换为 JPEG，或使用应用内相机重新拍摄。')
  await input.setInputFiles({ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a jpeg') })
  await expect(page.locator('.upload-error')).toContainText('图像读取或处理失败')
  await page.locator('.sample-thumb').first().click()
  await expect(page.locator('#preview-card')).toBeVisible()
  await expect(page.locator('.preview-actions .btn').first()).toBeEnabled()
})

async function warningImage(page: Page, mode: 'blur' | 'glare' | 'both'): Promise<Buffer> {
  const encoded = await page.evaluate((kind) => {
    const canvas = document.createElement('canvas')
    canvas.width = 384
    canvas.height = 256
    const context = canvas.getContext('2d')!
    const bitmap = context.createImageData(canvas.width, canvas.height)
    for (let index = 0; index < bitmap.data.length; index += 4) {
      const column = Math.floor(((index / 4) % canvas.width) / 4)
      const softened = 120 + 42 * Math.cos(column * Math.PI / 16)
      const blend = Math.max(0, Math.min(1, (column - 16) / 20))
      const eased = blend * blend * (3 - 2 * blend)
      const glare = column < 16 ? 255 : column % 8 < 4 ? 96 : 144
      const value = kind === 'glare' ? glare : kind === 'blur' ? softened : 255 + (softened - 255) * eased
      bitmap.data[index] = bitmap.data[index + 1] = bitmap.data[index + 2] = Math.round(value)
      bitmap.data[index + 3] = 255
    }
    context.putImageData(bitmap, 0, 0)
    return canvas.toDataURL('image/png').split(',')[1]
  }, mode)
  return Buffer.from(encoded, 'base64')
}

for (const { kind, width, states } of [
  { kind: 'blur', width: 320, states: [['blur', 'Out of focus']] },
  { kind: 'glare', width: 1440, states: [['glare', 'Strong glare']] },
  { kind: 'both', width: 375, states: [['glare', 'Strong glare'], ['blur', 'Out of focus']] }
] as const) {
  test(`opens the ${kind} photo example and keeps the image ready for analysis`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript(() => {
      localStorage.setItem('fresheye-onboarded', '1')
      localStorage.setItem('fresheye-language', 'en')
    })
    await page.route('**/health*', (route) => route.fulfill({ json: { status: 'ok' } }))
    const predictionCalls: string[] = []
    await page.route('**/predict_with_gradcam*', (route) => {
      predictionCalls.push(route.request().method())
      return route.fulfill({ json: { prediction: { freshness_level: 1, freshness_label: 1, confidence_score: 0.94, all_probabilities: { 0: 0.03, 1: 0.94, 2: 0.03 } } } })
    })
    await page.goto('/')
    await page.locator('input[type=file]').first().setInputFiles({
      name: kind + '.png', mimeType: 'image/png', buffer: await warningImage(page, kind)
    })
    const preview = page.locator('#preview-card img').first()
    const originalSrc = await preview.getAttribute('src')
    expect(originalSrc).toMatch(/^blob:/)
    const warnings = page.getByTestId('image-quality')
    await expect(warnings.getByRole('button', { name: /View photo example/ })).toHaveCount(states.length)
    for (const [hash, label] of states) {
      const trigger = warnings.getByRole('button', { name: new RegExp('View photo example.*' + label) })
      await trigger.click()
      const dialog = page.getByRole('dialog', { name: 'Photo examples' })
      await expect(dialog.getByRole('radio', { name: label })).toBeChecked()
      await expect.poll(() => dialog.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(600)
      await expect(dialog.getByRole('link', { name: 'Open the guide in a new tab' })).toHaveAttribute('href', './guide.html#photo-' + hash)
      await dialog.getByRole('radio', { name: 'Clear', exact: true }).check()
      await expect(dialog.getByRole('link', { name: 'Open the guide in a new tab' })).toHaveAttribute('href', './guide.html#photo-clear')
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(trigger).toBeFocused()
      await expect(preview).toHaveAttribute('src', originalSrc!)
      expect(predictionCalls).toHaveLength(0)
    }
    await page.locator('.preview-actions .btn').first().click()
    await expect(page.locator('#result-section')).toBeVisible()
    expect(predictionCalls).toEqual(['POST'])
  })
}

test('returns focus to the photo example link after a result dialog waits for it to close', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('fresheye-onboarded', '1')
    localStorage.setItem('fresheye-language', 'en')
  })
  await page.route('**/health*', (route) => route.fulfill({ json: { status: 'ok' } }))
  let sendResult!: () => void
  const ready = new Promise<void>((resolve) => { sendResult = resolve })
  await page.route('**/predict_with_gradcam*', async (route) => {
    await ready
    await route.fulfill({ json: { prediction: { freshness_level: 1, freshness_label: 1, confidence_score: 0.46, all_probabilities: { 0: 0.31, 1: 0.46, 2: 0.23 } } } })
  })
  await page.goto('/')
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'blur.png', mimeType: 'image/png', buffer: await warningImage(page, 'blur')
  })
  await page.locator('.preview-actions .btn').first().click()
  const trigger = page.getByTestId('image-quality').getByRole('button', { name: /View photo example/ })
  await trigger.click()
  const photoDialog = page.getByRole('dialog', { name: 'Photo examples' })
  await expect(photoDialog.getByRole('button', { name: 'Close' })).toBeFocused()
  sendResult()
  await expect(page.locator('#result-section')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(photoDialog).toBeHidden()
  await expect(page.getByTestId('low-confidence-retry')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
})
