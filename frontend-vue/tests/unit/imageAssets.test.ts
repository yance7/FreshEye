import { afterEach, describe, expect, it, vi } from 'vitest'
import { assessImageQuality, prepareImageAssets } from '@/utils/imageAssets'

const photo = new File(['fish-eye'], 'fish-eye.jpg', { type: 'image/jpeg' })

function mockBitmap(width: number, height: number) {
  const bitmap = { width, height, close: vi.fn() }
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap))
  return bitmap
}

function mockEncoder() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({ drawImage: vi.fn(), fillRect: vi.fn() } as unknown as CanvasRenderingContext2D)
  return vi.spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation(function (this: HTMLCanvasElement, callback, type, quality) {
      callback(new Blob([`${this.width}x${this.height}/${quality}`], { type }))
    })
}

function encodedDimensions(blob: Blob): Promise<string> {
  const reader = new FileReader()
  return new Promise((resolve) => {
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(blob)
  })
}

function graySample(pixel: (x: number, y: number) => number) {
  const width = 96
  const height = 64
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = pixel(x, y)
      data.set([value, value, value, 255], 4 * (y * width + x))
    }
  }
  return { width, height, data }
}

const sharpStripe = (x: number) => x % 8 < 4 ? 96 : 144

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('image asset preparation', () => {
  it.each([
    { source: [4000, 2000], upload: '1024x512/0.85' },
    { source: [1800, 3600], upload: '512x1024/0.85' },
    { source: [321, 479], upload: '321x479/0.85' }
  ])('encodes $source as a bounded aspect-preserving JPEG', async ({ source, upload }) => {
    const bitmap = mockBitmap(source[0], source[1])
    mockEncoder()

    const result = await prepareImageAssets(photo)

    expect(result).toMatchObject({ width: source[0], height: source[1] })
    expect(result.upload.type).toBe('image/jpeg')
    expect(await encodedDimensions(result.upload)).toBe(upload)
    expect(createImageBitmap).toHaveBeenCalledOnce()
    expect(createImageBitmap).toHaveBeenCalledWith(photo, { imageOrientation: 'from-image' })
    expect(bitmap.close).toHaveBeenCalledOnce()
  })

  it('keeps the display and history encodings independent of the upload', async () => {
    mockBitmap(2000, 1000)
    mockEncoder()

    const { preview, thumbnail } = await prepareImageAssets(photo)

    expect(await encodedDimensions(preview)).toBe('1600x800/0.88')
    expect(await encodedDimensions(thumbnail)).toBe('160x80/0.7')
  })

  it('encodes a raw camera frame without an intermediate file decode', async () => {
    const encoder = mockEncoder()
    vi.stubGlobal('createImageBitmap', vi.fn())
    const frame = document.createElement('canvas')
    frame.width = 1920
    frame.height = 1080

    const { upload } = await prepareImageAssets(frame)

    expect(await encodedDimensions(upload)).toBe('1024x576/0.85')
    expect(createImageBitmap).not.toHaveBeenCalled()
    expect(encoder).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['no blob', () => null],
    ['an empty JPEG', () => new Blob([], { type: 'image/jpeg' })],
    ['a fallback PNG', () => new Blob(['fallback'], { type: 'image/png' })],
    ['an oversized JPEG', () => new Blob([new Uint8Array(25 * 1024 * 1024 + 1)], { type: 'image/jpeg' })]
  ] as const)('rejects %s from the JPEG encoder and releases the bitmap', async (_, fallback) => {
    const bitmap = mockBitmap(4000, 2000)
    const encoder = mockEncoder()
    encoder.mockImplementationOnce((callback) => callback(fallback()))

    await expect(prepareImageAssets(photo)).rejects.toThrow('Image encoding failed')
    expect(bitmap.close).toHaveBeenCalledOnce()
  })

  it('fails preparation if Canvas cannot draw the image', async () => {
    const bitmap = mockBitmap(4000, 2000)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)

    await expect(prepareImageAssets(photo)).rejects.toThrow('Canvas 2D context is unavailable')
    expect(bitmap.close).toHaveBeenCalledOnce()
  })
})

describe('image quality hints', () => {
  it('passes a sharp textured photo', () => {
    expect(assessImageQuality(640, 480, graySample(sharpStripe))).toEqual([])
  })

  it('warns if textured detail has soft transitions', () => {
    const blurred = graySample((x) => 120 + 42 * Math.cos(x * Math.PI / 16))
    expect(assessImageQuality(640, 480, blurred)).toEqual(['blurry'])
  })

  it('skips blur assessment for a sample without discernible gradients', () => {
    expect(assessImageQuality(640, 480, graySample(() => 120))).toEqual([])
  })

  it('warns once for a large patch of saturated highlights in an otherwise normal image', () => {
    const glare = graySample((x) => x < 16 ? 255 : sharpStripe(x))
    expect(assessImageQuality(640, 480, glare)).toEqual(['bright'])
  })

  it('warns once for an overexposed image', () => {
    expect(assessImageQuality(640, 480, graySample(() => 250))).toEqual(['bright'])
  })

  it('passes an evenly lit, bright photo with only a small specular highlight', () => {
    const bright = graySample((x, y) => x < 6 && y < 6 ? 255 : sharpStripe(x) + 80)
    expect(assessImageQuality(640, 480, bright)).toEqual([])
  })

  it('warns if the image is dark', () => {
    expect(assessImageQuality(640, 480, graySample(() => 12))).toEqual(['dark'])
  })

  it('uses the resolution hint instead of a second sharpness hint for small images', () => {
    const blurred = graySample((x) => 120 + 42 * Math.cos(x * Math.PI / 16))
    expect(assessImageQuality(100, 500, blurred)).toEqual(['low_resolution'])
    expect(assessImageQuality(100, 500)).toEqual(['low_resolution'])
  })
})
