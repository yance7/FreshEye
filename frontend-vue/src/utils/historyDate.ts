export interface HistoryDate {
  dayKey: string
  dateTime: string
  kind: 'date' | 'local' | 'instant'
}

const savedDatePattern = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:(?:T| +)(\d{1,2}):(\d{2})(:\d{2}(?:\.\d+)?)?(?: *(Z|[+-]\d{2}:?\d{2}))?)?$/i

function localDayKey(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function parseHistoryDate(saved: unknown): HistoryDate | null {
  const match = typeof saved === 'string' ? savedDatePattern.exec(saved.trim()) : null
  if (!match) return null

  const [, year, , month, day, hour, minute, seconds = '', offset = ''] = match
  const dayKey = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  const calendarDate = new Date(`${dayKey}T00:00:00Z`)
  if (year === '0000' || !Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== dayKey) return null
  if (hour === undefined) return { dayKey, dateTime: dayKey, kind: 'date' }
  if (Number(hour) > 23) return null

  const zone = offset.toUpperCase().replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')
  const dateTime = `${dayKey}T${hour.padStart(2, '0')}:${minute}${seconds}${zone}`
  const date = new Date(zone ? dateTime : `${dateTime}Z`)
  if (!Number.isFinite(date.getTime())) return null
  if (!zone) return { dayKey, dateTime, kind: 'local' }
  if (date.getFullYear() < 1 || date.getFullYear() > 9999) return null
  return { dayKey: localDayKey(date), dateTime, kind: 'instant' }
}

export function compareHistoryDateKeys(left: string | null, right: string | null): number {
  if (left === right) return 0
  if (left === null) return 1
  if (right === null) return -1
  return left < right ? 1 : -1
}

export function historyDayKeys(now = new Date()): { today: string; yesterday: string } {
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  return { today: localDayKey(now), yesterday: localDayKey(yesterday) }
}

export function formatHistoryDate(recorded: HistoryDate, locale: 'zh' | 'en'): { date: string; time: string | null } {
  const language = locale === 'zh' ? 'zh-CN' : 'en-US'
  const date = new Date(`${recorded.dayKey}T00:00:00Z`).toLocaleDateString(language, {
    dateStyle: 'long', timeZone: 'UTC'
  })
  if (recorded.kind === 'date') return { date, time: null }

  // Preserve a saved wall clock even when that hour is skipped by the current time zone.
  const isLocal = recorded.kind === 'local'
  const clock = new Date(isLocal ? `${recorded.dateTime}Z` : recorded.dateTime)
  const time = clock.toLocaleTimeString(language, { timeStyle: 'short', timeZone: isLocal ? 'UTC' : undefined })
  return { date, time }
}
