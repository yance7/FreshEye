import { expect, test } from '@playwright/test'

test('directly selects either language and keeps the committed state across navigation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 })
  await page.goto('/guide.html')
  const group = page.getByRole('group', { name: '界面语言' })
  const chinese = page.locator('.lang-option[data-locale="zh"]')
  const english = page.locator('.lang-option[data-locale="en"]')
  await expect(group).toBeVisible()
  await expect(chinese).toHaveAttribute('aria-pressed', 'true')
  await expect(english).toHaveAttribute('aria-pressed', 'false')
  for (const option of [chinese, english]) {
    const rect = (await option.boundingBox())!
    expect(rect.width).toBeGreaterThanOrEqual(44)
    expect(rect.height).toBeGreaterThanOrEqual(44)
  }
  const tools = page.locator('.nav-tools')
  const oldRect = await tools.boundingBox()
  await chinese.click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await chinese.focus()
  await page.keyboard.press('Tab')
  await expect(english).toBeFocused()
  await expect(english).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Space')
  await expect(page.getByRole('group', { name: 'Interface language' })).toBeVisible()
  await expect(english).toHaveAttribute('aria-pressed', 'true')
  await expect(chinese).toHaveAttribute('aria-pressed', 'false')
  await english.click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  expect(await tools.boundingBox()).toEqual(oldRect)
  await page.locator('.nav-toggle').click()
  await page.locator('#navOverlay a[href="/fish.html"]').click()
  await expect(page).toHaveURL(/fish\.html$/)
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.reload()
  await expect(english).toHaveAttribute('aria-pressed', 'true')
  await chinese.click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
})

test('draws rounded outer ends around the two language buttons and their keyboard focus rings', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/guide.html')
  const header = page.locator('.navbar')
  const group = header.locator('.lang-switch')
  const chinese = group.getByRole('button', { name: '中文' })
  const english = group.getByRole('button', { name: 'English' })
  const corners = (node: Element) => {
    const style = getComputedStyle(node)
    return {
      radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius].map(parseFloat),
      halfHeight: node.getBoundingClientRect().height / 2
    }
  }

  for (const scrollY of [0, 200]) {
    await page.evaluate(top => window.scrollTo({ top, behavior: 'instant' }), scrollY)
    if (scrollY) await expect(header).toHaveClass(/is-scrolled/)
    const shell = await group.evaluate(corners)
    expect(shell.radii.every(radius => radius >= shell.halfHeight)).toBe(true)

    const tools = await header.locator('.nav-tools').boundingBox()
    const brandX = (await header.locator('.brand').boundingBox())!.x
    await chinese.focus()
    await page.keyboard.press('Tab')
    await expect(english).toBeFocused()
    await expect(english).toHaveCSS('outline-style', 'solid')
    const right = await english.evaluate(corners)
    expect(right.radii).toEqual([0, expect.any(Number), expect.any(Number), 0])
    expect(Math.min(right.radii[1]!, right.radii[2]!)).toBeGreaterThanOrEqual(right.halfHeight)
    await page.keyboard.press('Space')
    await expect(english).toHaveAttribute('aria-pressed', 'true')

    await page.keyboard.press('Shift+Tab')
    await expect(chinese).toBeFocused()
    await expect(chinese).toHaveCSS('outline-style', 'solid')
    const left = await chinese.evaluate(corners)
    expect(left.radii).toEqual([expect.any(Number), 0, 0, expect.any(Number)])
    expect(Math.min(left.radii[0]!, left.radii[3]!)).toBeGreaterThanOrEqual(left.halfHeight)
    await page.keyboard.press('Space')
    await expect(chinese).toHaveAttribute('aria-pressed', 'true')
    expect(await header.locator('.nav-tools').boundingBox()).toEqual(tools)
    expect((await header.locator('.brand').boundingBox())!.x).toBe(brandX)
  }
})
