import { expect, test, type Page } from '@playwright/test'

async function seedHistory(page: Page, count = 20): Promise<void> {
  await page.addInitScript((size) => {
    localStorage.setItem('fresheye-onboarded', '1')
    localStorage.setItem('fresheye-language', 'en')
    if (!localStorage.getItem('fresheye-history')) {
      const initial = Array.from({ length: size }, (_, index) => ({
        id: index === 0 ? 'only-match' : 'history-' + index,
        favorite: index === 0,
        timestamp: '2026-11-29T10:00:00Z',
        prediction: { freshness_level: index % 3, confidence_score: 0.98 - index / 100 }
      }))
      localStorage.setItem('fresheye-history', JSON.stringify(initial))
    }
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'fresheye-history' && localStorage.getItem('test-history-write-blocked')) {
        throw new DOMException('Storage full', 'QuotaExceededError')
      }
      setItem.call(this, key, value)
    }
  }, count)
  await page.route('**/health*', (route) => route.fulfill({ json: { status: 'ok' } }))
  await page.goto('/')
}

test('confirms the total, includes favorites, and restores focus when clearing a filtered history', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await seedHistory(page)
  await page.getByRole('searchbox').fill('only-match')
  await expect(page.locator('.history-item')).toHaveCount(1)
  const clear = page.getByRole('main').getByRole('button', { name: 'Clear All', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Clear history?' })
  await clear.click()
  await expect(dialog).toContainText('20 records')
  await expect(dialog).toContainText('including favorites')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(clear).toBeFocused()
  await clear.click()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(clear).toBeFocused()
  await expect(page.locator('.history-item')).toHaveCount(1)
  await clear.click()
  await dialog.getByRole('button', { name: 'Clear All', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'History (0/50)' })).toBeFocused()
  await expect(page.locator('.history-item')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'History (0/50)' })).toBeVisible()
})

test('reconfirms when another tab adds a record while the clear dialog is open', async ({ page, context }) => {
  await seedHistory(page, 2)
  await page.getByRole('button', { name: 'Clear All', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Clear history?' })
  await expect(dialog).toContainText('2 records')
  const other = await context.newPage()
  await other.goto('/404.html')
  await other.evaluate(() => {
    const prior = JSON.parse(localStorage.getItem('fresheye-history')!)
    localStorage.setItem('fresheye-history', JSON.stringify([...prior, { ...prior[0], id: 'from-other-tab' }]))
  })
  await other.close()
  await expect(page.getByRole('heading', { name: 'History (3/50)' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Clear All', exact: true }).click()
  await expect(dialog).toContainText('3 records')
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await expect(page.locator('.history-item')).toHaveCount(3)
})

test('rechecks persisted records even before a storage notification arrives', async ({ page }) => {
  await seedHistory(page, 2)
  await page.getByRole('button', { name: 'Clear All', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Clear history?' })
  await expect(dialog).toContainText('2 records')
  // A same-document write lets us test the stale view deterministically without waiting for a storage event.
  await page.evaluate(() => {
    const prior = JSON.parse(localStorage.getItem('fresheye-history')!)
    localStorage.setItem('fresheye-history', JSON.stringify([...prior, { ...prior[0], id: 'not-yet-observed' }]))
  })
  await dialog.getByRole('button', { name: 'Clear All', exact: true }).click()
  await expect(dialog).toContainText('3 records')
  await expect(page.locator('.history-item')).toHaveCount(3)
})

test('keeps favorites and deletions consistent when storage write fails', async ({ page }) => {
  await seedHistory(page, 3)
  await page.evaluate(() => localStorage.setItem('test-history-write-blocked', '1'))
  const rows = page.locator('.history-item')
  await rows.nth(1).getByRole('button', { name: 'Favorites' }).click()
  await expect(rows.nth(1).getByRole('button', { name: 'Favorites' })).toHaveAttribute('aria-pressed', 'false')
  await rows.nth(1).getByRole('button', { name: 'Delete this result' }).click()
  await expect(rows).toHaveCount(3)
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await page.getByRole('main').getByRole('button', { name: 'Clear All', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Clear history?' })
  await dialog.getByRole('button', { name: 'Clear All', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Could not save')
  await page.reload()
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(1).getByRole('button', { name: 'Favorites' })).toHaveAttribute('aria-pressed', 'false')
})

test('shows the undo action in the mobile viewport after deleting a far-down record', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await seedHistory(page)
  const rows = page.locator('.history-item')
  await rows.last().getByRole('button', { name: 'Delete this result' }).click()
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await expect(undo).toBeInViewport()
  await undo.click()
  await expect(rows).toHaveCount(20)
})

test('undoes only the most recent deletion and pauses while the undo button has focus', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.clock.install({ time: new Date('2026-11-29T12:00:00.000Z') })
  await seedHistory(page, 4)
  const rows = page.locator('.history-item')
  const remove = () => rows.first().getByRole('button', { name: 'Delete this result' })
  await remove().click()
  await remove().click()
  await expect(rows).toHaveCount(2)
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await expect(undo).toBeInViewport()
  await undo.focus()
  await page.clock.fastForward(10000)
  await expect(undo).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(3)
  await expect(rows.first()).toContainText('97%')
  await expect(undo).toHaveCount(0)
  await remove().click()
  await page.getByRole('button', { name: 'Clear All', exact: true }).click()
  await page.getByRole('dialog', { name: 'Clear history?' }).getByRole('button', { name: 'Clear All', exact: true }).click()
  await expect(undo).toHaveCount(0)
  await expect(rows).toHaveCount(0)
})
