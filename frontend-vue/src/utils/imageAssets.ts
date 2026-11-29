export interface PreparedImageAssets {
  preview: Blob
  upload: Blob
  thumbnail: Blob
  width: number
  height: number
  qualityWarnings: ImageQualityWarning[]
}

export type ImageQualityWarning = 'low_resolution' | 'dark' | 'bright' | 'blurry'

export const MAX_IMAGE_FILE_BYTES = 25 * 1024 * 1024
const PREVIEW_MAX_EDGE = 1600
const UPLOAD_MAX_EDGE = 1024
const THUMBNAIL_MAX_EDGE = 160
const QUALITY_SAMPLE_MAX_EDGE = 96
const JPEG_MIME_TYPE = 'image/jpeg'

type ImageRaster = ImageBitmap | HTMLCanvasElement
type QualitySample = Pick<ImageData, 'width' | 'height' | 'data'>

function boundedDimensions(width: number, height: number, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  }
}

function hasSoftDetail(gray: Uint8Array, width: number, height: number): boolean {
  if (Math.min(width, height) < 12) return false
  const count = (width - 2) * (height - 2)
  let gradientPixels = 0
  let laplacianSum = 0
  let laplacianSquares = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const left = gray[i - 1]
      const right = gray[i + 1]
      const above = gray[i - width]
      const below = gray[i + width]
      const gradient = Math.abs(right - left) + Math.abs(below - above)
      if (gradient >= 8) gradientPixels++
      const laplacian = 4 * gray[i] - left - right - above - below
      laplacianSum += laplacian
      laplacianSquares += laplacian * laplacian
    }
  }
  // Flat scenes give low variance even in focus. Require visible gradients first.
  const variance = laplacianSquares / count - (laplacianSum / count) ** 2
  return gradientPixels / count >= 0.08 && variance < 24
}

/** Advisory thresholds calibrated on fixed sharp, blurred and exposure variants. */
export function assessImageQuality(width: number, height: number, sample?: QualitySample): ImageQualityWarning[] {
  const warnings: ImageQualityWarning[] = []
  if (Math.min(width, height) < 224) warnings.push('low_resolution')
  if (!sample?.data.length) return warnings

  const { data, width: sampleWidth, height: sampleHeight } = sample
  const gray = new Uint8Array(sampleWidth * sampleHeight)
  let total = 0
  let clipped = 0
  for (let i = 0; i < gray.length; i++) {
    const offset = i * 4
    const light = Math.round(0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2])
    gray[i] = light
    total += light
    if (light >= 250) clipped++
  }
  const mean = total / gray.length
  if (mean < 20) warnings.push('dark')
  else {
    if (mean > 245 || clipped / gray.length >= 0.12) warnings.push('bright')
    if (!warnings.includes('low_resolution') && hasSoftDetail(gray, sampleWidth, sampleHeight)) warnings.push('blurry')
  }
  return warnings
}

function sampleQuality(source: ImageRaster): ImageQualityWarning[] {
  let sample: ImageData | undefined
  try {
    const canvas = document.createElement('canvas')
    const { width, height } = boundedDimensions(source.width, source.height, QUALITY_SAMPLE_MAX_EDGE)
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (context) {
      context.imageSmoothingQuality = 'high'
      context.fillStyle = '#fff'
      context.fillRect(0, 0, width, height)
      context.drawImage(source, 0, 0, width, height)
      sample = context.getImageData(0, 0, width, height)
    }
  } catch {
    // A browser can deny pixel readback while still allowing JPEG encoding.
  }
  return assessImageQuality(source.width, source.height, sample)
}

function renderJpeg(source: ImageRaster, maxEdge: number, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const { width, height } = boundedDimensions(source.width, source.height, maxEdge)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) {
      reject(new Error('Canvas 2D context is unavailable'))
      return
    }
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    context.drawImage(source, 0, 0, width, height)
    canvas.toBlob((blob) => {
      if (!blob?.size || blob.size > MAX_IMAGE_FILE_BYTES || blob.type !== JPEG_MIME_TYPE) {
        reject(new Error('Image encoding failed'))
        return
      }
      resolve(blob)
    }, JPEG_MIME_TYPE, quality)
  })
}

/** Decode files once and use camera frames directly, applying the same encoders to both. */
export async function prepareImageAssets(input: File | HTMLCanvasElement): Promise<PreparedImageAssets> {
  const source = input instanceof File
    ? await createImageBitmap(input, { imageOrientation: 'from-image' })
    : input
  try {
    const { width, height } = source
    if (!width || !height) throw new Error('Image has no pixels')
    const qualityWarnings = sampleQuality(source)
    const [preview, upload, thumbnail] = await Promise.all([
      renderJpeg(source, PREVIEW_MAX_EDGE, 0.88),
      renderJpeg(source, UPLOAD_MAX_EDGE, 0.85),
      renderJpeg(source, THUMBNAIL_MAX_EDGE, 0.7)
    ])
    return {
      preview,
      upload,
      thumbnail,
      width,
      height,
      qualityWarnings
    }
  } finally {
    if ('close' in source) source.close()
  }
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error ?? new Error('Blob reading failed'))
    reader.readAsDataURL(blob)
  })
}
