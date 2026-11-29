import { describe, expect, it } from 'vitest'
import { compareHistoryDateKeys, formatHistoryDate, historyDayKeys, parseHistoryDate } from '@/utils/historyDate'

describe('saved history dates', () => {
  it.each([0, 23])('uses the local calendar date at hour %i', (hour) => {
    const localTime = new Date(2026, 10, 29, hour, 30)
    expect(parseHistoryDate(localTime.toISOString())?.dayKey).toBe('2026-11-29')
  })

  it('recognizes equivalent instants with different UTC offsets', () => {
    expect(parseHistoryDate('2026-11-30T08:30:00+0800')).toEqual({
      kind: 'instant',
      dayKey: parseHistoryDate('2026-11-30T00:30:00Z')?.dayKey,
      dateTime: '2026-11-30T08:30:00+08:00'
    })
  })

  it('keeps a date-only entry on that day and displays no time', () => {
    const date = parseHistoryDate('2024-02-29')!
    expect(date).toEqual({ kind: 'date', dayKey: '2024-02-29', dateTime: '2024-02-29' })
    expect(formatHistoryDate(date, 'en')).toEqual({ date: 'February 29, 2024', time: null })
    expect(formatHistoryDate(date, 'zh')).toEqual({ date: '2024年2月29日', time: null })
  })

  it.each(['2026/3/8 2:35:00', '2026-03-08 02:35:00'])('preserves the recorded wall clock in %s', (saved) => {
    const date = parseHistoryDate(saved)!
    expect(date).toEqual({ kind: 'local', dayKey: '2026-03-08', dateTime: '2026-03-08T02:35:00' })
    expect(formatHistoryDate(date, 'en').time).toMatch(/^2:35\sAM$/)
  })

  it.each([
    undefined,
    null,
    '',
    'not a date',
    '2025-02-29',
    '2026-04-31T08:30:00Z',
    '2026/11-29',
    '2026/11/29 24:01',
    '2026-11-29T11:20:00+08:61'
  ])('returns no date for %s', (saved) => {
    expect(parseHistoryDate(saved)).toBeNull()
  })

  it('orders days newest first and puts unknown dates last', () => {
    const days = [null, '2025-12-31', '2026-01-03', '2026-01-02', null]
    expect(days.sort(compareHistoryDateKeys)).toEqual(['2026-01-03', '2026-01-02', '2025-12-31', null, null])
  })

  it.each([
    [new Date(2026, 2, 9, 0, 30), '2026-03-09', '2026-03-08'],
    [new Date(2026, 10, 1, 23, 30), '2026-11-01', '2026-10-31'],
    [new Date(2027, 0, 1, 12), '2027-01-01', '2026-12-31']
  ] as const)('derives yesterday from the local calendar at %s', (now, today, yesterday) => {
    expect(historyDayKeys(now)).toEqual({ today, yesterday })
  })
})

