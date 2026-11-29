import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHistory } from '@/composables/useHistory'
import { HISTORY_KEY, LEGACY_FAVORITES_KEYS, LEGACY_HISTORY_KEYS } from '@/config'

const legacyRecord = { id: 'legacy', data: 'data:image/jpeg;base64,AA==' }
const { history, storageError, initHistory, clearAllHistory, deleteHistory, toggleFavorite } = useHistory()

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem(LEGACY_HISTORY_KEYS[0], JSON.stringify([legacyRecord]))
  localStorage.setItem(LEGACY_FAVORITES_KEYS[0], JSON.stringify([legacyRecord.id]))
})

describe('legacy history migration', () => {
  it('reports storage failures instead of claiming records were cleared', async () => {
    initHistory()
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    try {
      expect(await clearAllHistory()).toBe('failed')
      expect(useHistory().storageError.value).toBe(true)
      expect(history.value.map(({ id }) => id)).toEqual(['legacy'])
      initHistory()
      expect(history.value.map(({ id }) => id)).toEqual(['legacy'])
    } finally { write.mockRestore() }
  })

  it('warns when browser history cannot be read', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError') })
    try {
      initHistory()
      expect(history.value).toEqual([])
      expect(storageError.value).toBe(true)
    } finally { read.mockRestore() }
  })

  it('keeps a legacy prediction without an image and does not invent model or time', () => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify([{ id: 'old', prediction: { freshness_label: 1, confidence_score: 0.7, all_probabilities: [0.1, 0.7, 0.2] } }]))
    initHistory()
    expect(history.value).toHaveLength(1)
    expect(history.value[0].data).toBe('')
    expect(history.value[0].prediction?.model_version).toBe('')
    expect(history.value[0].prediction?.timestamp).toBe('')
    expect(history.value[0].timestamp).toBe('')
  })

  it('preserves older search labels without using the prediction time as the record time', async () => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify([{
      id: 'older', freshnessLevel: 'Fresh', freshnessLabel: 'custom-record-label',
      prediction: { confidence_score: 0.9, timestamp: '2026-11-29T10:15:00Z' }
    }]))
    initHistory()
    expect(history.value[0].prediction?.timestamp).toBe('2026-11-29T10:15:00Z')
    expect(history.value[0].prediction?.freshness_level).toBe(1)
    expect(history.value[0].timestamp).toBe('')
    expect(history.value[0].searchLabels).toContain('custom-record-label')
    await toggleFavorite('older')
    initHistory()
    expect(history.value[0].searchLabels).toContain('custom-record-label')
  })

  it('retains request and cache provenance after reload', async () => {
    initHistory()
    vi.stubGlobal('Image', class { onerror: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onerror?.()) } })
    const provenance = { requestedAt: '2026-11-23T10:00:00.000Z', resultCreatedAt: '2026-11-23T09:55:00', cacheStatus: 'hit' as const, serviceRevision: 'abc123', weightsSha256: 'a'.repeat(64) }
    try {
      await useHistory().addHistoryRecord('data:image/jpeg;base64,AA==', 10, undefined, '', () => true, provenance)
      initHistory()
      expect(history.value[0].provenance).toEqual(provenance)
    } finally { vi.unstubAllGlobals() }
  })
  it('does not save an analysis cancelled while thumbnails are being prepared', async () => {
    initHistory()
    vi.stubGlobal('Image', class { onerror: (() => void) | null = null; set src(_: string) { queueMicrotask(() => this.onerror?.()) } })
    try {
      const result = await useHistory().addHistoryRecord('data:image/jpeg;base64,AA==', 10, undefined, '', () => false)
      expect(result).toBeNull()
      expect(history.value).toHaveLength(1)
    } finally { vi.unstubAllGlobals() }
  })
  it('keeps a cleared history empty across reloads', async () => {
    initHistory()
    expect(history.value).toHaveLength(1)
    await clearAllHistory()
    initHistory()
    expect(history.value).toEqual([])
    expect(localStorage.getItem(HISTORY_KEY)).toBe('[]')
    for (const key of [...LEGACY_HISTORY_KEYS, ...LEGACY_FAVORITES_KEYS]) expect(localStorage.getItem(key)).toBeNull()
  })

  it('reports legacy-key removal failures after clearing the current history', async () => {
    initHistory()
    localStorage.setItem(LEGACY_HISTORY_KEYS[0], JSON.stringify([legacyRecord]))
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError') })
    try {
      expect(await clearAllHistory()).toBe('legacy-cleanup-failed')
      expect(useHistory().legacyCleanupFailed.value).toBe(true)
      expect(history.value).toEqual([])
      expect(localStorage.getItem(HISTORY_KEY)).toBe('[]')
      initHistory()
      expect(history.value).toEqual([])
    } finally { remove.mockRestore() }
  })

  it('keeps the last legacy record deleted across reloads', async () => {
    initHistory()
    await deleteHistory(legacyRecord.id)
    initHistory()
    expect(history.value).toEqual([])
  })

  it('imports legacy favorites once and preserves an explicit unfavorite', async () => {
    initHistory()
    expect(history.value[0].favorite).toBe(true)
    await toggleFavorite(legacyRecord.id)
    initHistory()
    expect(history.value[0].favorite).toBe(false)
  })

  it('reads the second legacy key when the first legacy key is empty', () => {
    localStorage.setItem(LEGACY_HISTORY_KEYS[0], '[]')
    localStorage.setItem(LEGACY_HISTORY_KEYS[1], JSON.stringify([legacyRecord]))
    initHistory()
    expect(history.value[0].id).toBe(legacyRecord.id)
  })
})

describe('history mutations', () => {
  const { addHistoryRecord, restoreHistoryRecord } = useHistory()

  function seed(ids: string[]): void {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(ids.map((id) => ({ ...legacyRecord, id, favorite: false }))))
    initHistory()
  }

  beforeEach(() => {
    vi.stubGlobal('Image', class {
      onerror: (() => void) | null = null
      set src(_: string) { queueMicrotask(() => this.onerror?.()) }
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the same records and favorites when a write fails, including after reload', async () => {
    seed(['first', 'second'])
    const existing = history.value[0]
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    try {
      expect(await toggleFavorite('first')).toBe(false)
      expect(existing.favorite).toBe(false)
      expect(await deleteHistory('second')).toBeNull()
      expect(await addHistoryRecord(legacyRecord.data, 10)).toBeNull()
      expect(history.value.map(({ id }) => id)).toEqual(['first', 'second'])
      expect(storageError.value).toBe(true)
    } finally {
      write.mockRestore()
    }
    initHistory()
    expect(history.value.map(({ id, favorite }) => [id, favorite])).toEqual([['first', false], ['second', false]])
  })

  it('restores only the deleted record at its prior position and preserves newer changes', async () => {
    seed(['first', 'second', 'third'])
    const deleted = (await deleteHistory('second'))!
    expect(await toggleFavorite('third')).toBe(true)
    const inserted = await addHistoryRecord(legacyRecord.data, 10)
    expect(await restoreHistoryRecord(deleted)).toBe('restored')
    expect(await restoreHistoryRecord(deleted)).toBe('already-present')
    expect(history.value.map(({ id }) => id)).toEqual([inserted?.id, 'first', 'second', 'third'])
    expect(history.value.at(-1)?.favorite).toBe(true)
    initHistory()
    expect(history.value.map(({ id }) => id)).toEqual([inserted?.id, 'first', 'second', 'third'])
  })

  it('merges an undo with a persisted write that the current view has yet to observe', async () => {
    seed(['first', 'second', 'third'])
    const deleted = (await deleteHistory('second'))!
    const external = [...history.value.map((record) => ({ ...record, favorite: true })), { ...legacyRecord, id: 'external', favorite: false }]
    localStorage.setItem(HISTORY_KEY, JSON.stringify(external))
    expect(await restoreHistoryRecord(deleted)).toBe('restored')
    expect(history.value.map(({ id, favorite }) => [id, favorite])).toEqual([
      ['first', true], ['second', false], ['third', true], ['external', false]
    ])
  })

  it('uses surviving anchors when other writes remove both immediate neighbors', async () => {
    seed(['first', 'older', 'deleted', 'newer', 'last'])
    const removed = (await deleteHistory('deleted'))!
    await deleteHistory('older')
    await deleteHistory('newer')
    expect(await restoreHistoryRecord(removed)).toBe('restored')
    expect(history.value.map(({ id }) => id)).toEqual(['first', 'deleted', 'last'])
  })

  it('keeps all current records when a reversal would exceed the limit or cannot be stored', async () => {
    seed(Array.from({ length: 50 }, (_, index) => String(index)))
    const deleted = (await deleteHistory('0'))!
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    try {
      expect(await restoreHistoryRecord(deleted)).toBe('failed')
      expect(history.value).toHaveLength(49)
    } finally { write.mockRestore() }
    const inserted = await addHistoryRecord(legacyRecord.data, 10)
    expect(await restoreHistoryRecord(deleted)).toBe('full')
    expect(history.value).toHaveLength(50)
    expect(history.value[0].id).toBe(inserted?.id)
  })
})
