import { expect, test, type Page } from '@playwright/test'

test.use({ timezoneId: 'America/Los_Angeles' })
const fixedNow = new Date('2026-11-30T20:00:00Z')
const samples = [
  { id: 'ID-Late', timestamp: '2026-12-01T02:30:00Z', freshnessLevel: 'Not Fresh', confidenceScore: 0.87, favorite: true },
  { id: 'ID-Legacy', timestamp: '2026/11/30 2:15:00', freshnessLevel: 'Fresh', freshnessLabel: 'legacy-refresh', confidenceScore: 0.92 },
  { id: 'ID-Prior', timestamp: '2026-11-30T00:30:00Z', freshnessLevel: 'Highly Fresh', confidenceScore: 0.94, favorite: true },
  { id: 'ID-Older', timestamp: '2026-11-20', freshnessLevel: 'Fresh', confidenceScore: 0.91 },
  { id: 'ID-Unknown', timestamp: '', freshnessLevel: 'Fresh', confidenceScore: 0.90 },
  { id: 'ID-Invalid', timestamp: '2026-02-31T05:00:00Z', freshnessLevel: 'Not Fresh', confidenceScore: 0.89 }
]

async function openHistory(page: Page, language: 'zh' | 'en', records = samples): Promise<void> {
  await page.clock.setFixedTime(fixedNow)
  await page.addInitScript(([locale, list]) => {
    localStorage.setItem('fresheye-onboarded', '1')
    if (!localStorage.getItem('fresheye-language')) localStorage.setItem('fresheye-language', locale)
    if (!localStorage.getItem('fresheye-history')) localStorage.setItem('fresheye-history', JSON.stringify(list))
  }, [language, records] as const)
  await page.route('**/health*', (route) => route.fulfill({ json: { status: 'ok' } }))
  await page.goto('/')
}

test('groups by local calendar day and searches old IDs, labels, languages and dates', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await openHistory(page, 'en')
  const search = page.getByRole('searchbox')
  const rows = page.locator('.history-item')
  const headings = page.locator('.history-group h3')
  await expect(search).toHaveAttribute('placeholder', /YYYY-MM-DD/)
  await expect(headings).toHaveText(['Today', 'Yesterday', 'November 20, 2026', 'Unknown date'])
  await expect(rows.nth(0)).toContainText('6:30 PM')
  await expect(rows.nth(1)).toContainText('2:15 AM')
  await expect(rows.nth(2)).toContainText('4:30 PM')
  await expect(rows.nth(3).locator('.history-time')).toHaveCount(0)
  await search.fill('  id-PrIoR ')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Highly Fresh')
  await search.fill('Legacy-Refresh')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('92%')
  await search.fill('2026-11-30')
  await expect(rows).toHaveCount(2)
  await expect(page.getByTestId('history-match-status')).toHaveText('Matching records: 2')
  await expect(headings).toHaveText(['Today'])
  await search.fill('高度新鲜')
  await expect(rows).toHaveCount(1)
  await page.locator('button.lang-switch:visible').first().click()
  await expect(search).toHaveValue('高度新鲜')
  await expect(rows.first()).toContainText('高度新鲜')
  await search.fill('NOT FRESH')
  await expect(rows).toHaveCount(2)
  await page.locator('.history-controls select').selectOption('mid')
  await expect(rows).toHaveCount(0)
  await expect(page.getByRole('button', { name: '清除筛选' })).toBeVisible()
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(search).toHaveValue('')
  await expect(page.locator('.history-controls select')).toHaveValue('all')
  await rows.first().locator('.history-open').click()
  await expect(page.locator('#result-section')).toBeVisible()
})

test('shows useful empty states and keeps favorite, delete and undo working with active filters', async ({ page }) => {
  await openHistory(page, 'en')
  const filter = page.locator('.history-controls select')
  const rows = page.locator('.history-item')
  await filter.selectOption('fav')
  await expect(rows).toHaveCount(2)
  await rows.first().getByRole('button', { name: 'Favorites' }).click()
  await expect(rows).toHaveCount(1)
  await rows.first().getByRole('button', { name: 'Favorites' }).focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(0)
  await expect(page.getByRole('searchbox')).toBeFocused()
  await expect(page.getByText('No favorites yet', { exact: true })).toBeVisible()
  await filter.selectOption('all')
  await page.getByRole('searchbox').fill('ID-Legacy')
  await rows.first().getByRole('button', { name: 'Delete this result' }).click()
  await expect(rows).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Clear filters' })).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('92%')
})

test('takes new users from empty history to the upload control', async ({ page }) => {
  await openHistory(page, 'en', [])
  await page.getByRole('link', { name: 'Go to upload' }).click()
  await expect(page.locator('#upload-title')).toBeFocused()
  await expect(page.locator('#upload-title')).toBeInViewport()
})
