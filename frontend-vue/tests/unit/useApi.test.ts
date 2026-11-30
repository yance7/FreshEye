import { afterEach, describe, expect, it, vi } from 'vitest'
import { useApi } from '@/composables/useApi'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('prediction API adapter', () => {
  it('captures request time and response provenance without inventing old-service metadata', async () => {
    const payload = { prediction: { freshness_label: 0, confidence_score: 0.8, all_probabilities: [0.8, 0.1, 0.1], timestamp: '2026-01-01T00:00:00' } }
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { headers: { 'X-FreshEye-Cache': 'hit', 'X-FreshEye-Revision': 'abc123', 'X-FreshEye-Weights-SHA256': 'a'.repeat(64) } }))
      .mockResolvedValueOnce(new Response(JSON.stringify(payload))))
    const api = useApi()
    const current = await api.callPredictApi(new File(['image'], 'image.jpg'))
    expect(current.provenance).toMatchObject({ cacheStatus: 'hit', serviceRevision: 'abc123', weightsSha256: 'a'.repeat(64), resultCreatedAt: '2026-01-01T00:00:00' })
    expect(current.provenance?.requestedAt).toMatch(/Z$/)
    const old = await api.callPredictApi(new File(['image'], 'image.jpg'))
    expect(old.provenance).toMatchObject({ cacheStatus: 'unknown', serviceRevision: '', weightsSha256: '' })
  })
  it('reports model readiness and tolerates old health payloads', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'ok', models: { v1: { status: 'ready' }, v2: { status: 'unavailable' } } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'ok' })))
    vi.stubGlobal('fetch', fetchMock)
    const api = useApi()
    await expect(api.checkModelReadiness()).resolves.toEqual({ online: true, v1: 'ready', v2: 'unavailable' })
    await expect(api.checkModelReadiness()).resolves.toEqual({ online: true, v1: 'unknown', v2: 'unknown' })
  })
  it.each([
    {},
    { prediction: { freshness_label: 0, confidence_score: 0.8 } },
    { prediction: { confidence_score: 'invalid', all_probabilities: [0.8, 0.1, 0.1] } },
    { prediction: { confidence_score: 0.8, all_probabilities: [0.8, null, 0.2] } },
    { prediction: { confidence_score: 0, all_probabilities: [0, 0, 0] } }
  ])('rejects incomplete or invalid prediction scores: %j', async (payload) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(payload))))

    await expect(useApi().callPredictApi(new File(['fish eye'], 'fish-eye.jpg')))
      .rejects.toMatchObject({ name: 'ApiError', code: 'server' })
  })

  it('preserves top-level prediction fields when a nested prediction omits them', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({
        prediction: { freshness_level: 'Fresh' },
        all_probabilities: [5, 90, 5],
        confidence_score: '90',
        description: 'Top-level response description',
        model_version: 'v1',
        timestamp: '2026-08-20T00:00:00.000Z'
      })
    }))

    const result = await useApi().callPredictApi(
      new File(['fish eye'], 'fish-eye.jpg', { type: 'image/jpeg' })
    )

    expect(result.prediction).toEqual({
      freshness_level: 1,
      freshness_label: 1,
      confidence_score: 0.9,
      all_probabilities: { 0: 0.05, 1: 0.9, 2: 0.05 },
      description: 'Top-level response description',
      model_version: 'v1',
      timestamp: '2026-08-20T00:00:00.000Z'
    })
  })

  it('distinguishes caller cancellation from timeout', async () => {
    const external = new AbortController()
    vi.stubGlobal('fetch', vi.fn((_: RequestInfo | URL, init?: RequestInit) => new Promise<never>((_, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('aborted', 'AbortError'))
      }, { once: true })
    })))

    const request = useApi().callPredictApi(
      new File(['fish eye'], 'fish-eye.jpg', { type: 'image/jpeg' }),
      'v2',
      external.signal
    )
    external.abort()

    await expect(request).rejects.toMatchObject({ name: 'ApiError', code: 'cancelled' })
  })
})

describe('cloud startup recovery', () => {
  const upload = new File(['prepared JPEG'], 'fish-eye.jpg', { type: 'image/jpeg' })
  const response = () => Response.json({ prediction: {
    freshness_label: 0, confidence_score: 0.9, all_probabilities: [0.9, 0.08, 0.02]
  } })
  const offline = { online: false, v1: 'unknown', v2: 'unknown' } as const
  const ready = { online: true, v1: 'on_demand', v2: 'ready' } as const
  const gateway = () => new Response('gateway warming', { status: 503 })
  const failed = (failure: string, status = 503) => new Response('', { status, headers: { 'X-FreshEye-Error': failure } })
  const health = () => Response.json({ models: { v1: { status: 'on_demand' }, v2: { status: 'ready' } }, v1_loaded: false })

  it('parses new model states and ignores invalid legacy flags', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ models: { v1: { status: 'loading' }, v2: { status: 'ready' } }, v1_loaded: false }))
      .mockResolvedValueOnce(Response.json({ v1_loaded: true, v2_loaded: false }))
      .mockResolvedValueOnce(Response.json({ status: 'ok', v1_loaded: 'true' }))
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(new Response('<html>loading</html>')))
    const api = useApi()
    await expect(api.checkModelReadiness()).resolves.toEqual({ online: true, v1: 'loading', v2: 'ready' })
    await expect(api.checkModelReadiness()).resolves.toEqual({ online: true, v1: 'ready', v2: 'unavailable' })
    await expect(api.checkModelReadiness()).resolves.toEqual({ online: true, v1: 'unknown', v2: 'unknown' })
    await expect(api.checkModelReadiness()).resolves.toEqual({ online: true, v1: 'unknown', v2: 'unknown' })
    await expect(api.checkModelReadiness()).resolves.toEqual(offline)
  })

  it('probes for readiness and retries the same prepared image just once after startup', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(gateway())
      .mockResolvedValueOnce(gateway())
      .mockResolvedValueOnce(health())
      .mockResolvedValueOnce(response())
    vi.stubGlobal('fetch', fetchMock)
    const onWaking = vi.fn()
    const result = useApi().callPredictApi(upload, 'v2', undefined, { initialReadiness: offline, onWaking })
    const resolved = expect(result).resolves.toMatchObject({ prediction: { confidence_score: 0.9 } })
    await vi.runAllTimersAsync()
    await resolved
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(posts).toHaveLength(2)
    expect(posts.map(([url, init]) => [url, init.body.get('file')])).toEqual([
      [expect.stringContaining('model_version=v2'), upload], [expect.stringContaining('model_version=v2'), upload]
    ])
    expect(onWaking.mock.calls).toEqual([[true], [false]])
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'GET').every(([, init]) => init.cache === 'no-store')).toBe(true)
  })

  it('bounds retries when the cloud stays unavailable', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(gateway()))
    vi.stubGlobal('fetch', fetchMock)
    const result = useApi().callPredictApi(upload, 'v2', undefined, { initialReadiness: offline })
    const rejected = expect(result).rejects.toMatchObject({ code: 'unavailable' })
    await vi.runAllTimersAsync()
    await rejected
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(5)
  })

  it.each([['model_unavailable', 503, 'unavailable'], ['queue_busy', 503, 'queue_busy'], ['rate_limited', 429, 'rate_limit'],
    ['format_error', 400, 'format'], ['size_error', 413, 'size']])('does not resend a %s error', async (reason, status, code) => {
    const fetchMock = vi.fn().mockResolvedValue(failed(reason, status))
    vi.stubGlobal('fetch', fetchMock)
    await expect(useApi().callPredictApi(upload, 'v2', undefined, { initialReadiness: offline })).rejects.toMatchObject({ code })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('uses the startup budget after a cold timeout and never resends a second failure', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn()
      .mockImplementationOnce((_: RequestInfo | URL, init?: RequestInit) => new Promise<never>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
      }))
      .mockResolvedValueOnce(health())
      .mockResolvedValueOnce(gateway())
    vi.stubGlobal('fetch', fetchMock)
    const onWaking = vi.fn()
    const result = useApi().callPredictApi(upload, 'v2', undefined, { initialReadiness: offline, onWaking })
    const rejected = expect(result).rejects.toMatchObject({ code: 'unavailable' })
    await vi.advanceTimersByTimeAsync(14_999)
    expect(fetchMock).toHaveBeenCalledOnce()
    await vi.runAllTimersAsync()
    await rejected
    expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET', 'POST'])
    expect(onWaking.mock.calls).toEqual([[true], [false]])
  })

  it('leaves an online timeout for manual retry', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_: RequestInfo | URL, init?: RequestInit) => new Promise<never>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    }))
    vi.stubGlobal('fetch', fetchMock)
    const onWaking = vi.fn()
    const result = useApi().callPredictApi(upload, 'v2', undefined, { initialReadiness: ready, onWaking })
    const rejected = expect(result).rejects.toMatchObject({ code: 'timeout' })
    await vi.runAllTimersAsync()
    await rejected
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(onWaking).not.toHaveBeenCalled()
  })

  it('does not resend after cancelling while waiting for the cloud', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(gateway()))
    vi.stubGlobal('fetch', fetchMock)
    const cancel = new AbortController()
    const onWaking = vi.fn(waking => { if (waking) cancel.abort() })
    const result = useApi().callPredictApi(upload, 'v2', cancel.signal, { initialReadiness: offline, onWaking })
    const rejected = expect(result).rejects.toMatchObject({ code: 'cancelled' })
    await vi.runAllTimersAsync()
    await rejected
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  })
})
