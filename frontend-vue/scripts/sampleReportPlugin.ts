import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import en from '../src/i18n/en'
import zh from '../src/i18n/zh'
import type { Locale } from '../src/types'
import { buildReportHtml, reportToolbarScript, sampleReportPages, type PdfReportInput } from '../src/utils/pdfReport'

const locales = ['zh', 'en'] as const
const resultCreatedAt = '2026-11-23T08:16:30.705007'
const observedAt = '2026-11-23 16:16 CST (UTC+08:00)'
const spaceRevision = '85f37e938b73ddc05ac2e3c441164b62783a3a8b'
const sourceUrl = 'https://github.com/yance7/FreshEye/blob/c5d901979731603f18fca83c526bd1272ab90bd6/frontend-vue/public/assets/samples/fresh.webp'
const scriptHash = createHash('sha256').update(reportToolbarScript).digest('base64')

const sampleCopy = {
  zh: {
    title: '鲜眸预生成示例报告',
    heading: '视觉评估',
    notice: '这份预生成报告记录了鲜眸公开示例照片的模型结果。',
    imageLabel: '公开示例原图',
    observedAtLabel: '观察时间',
    sourceLabel: '在 GitHub 查看原图（fresh.webp）',
    alternateLocaleLabel: 'English',
    homeLabel: '鲜眸首页',
    resultTime: '服务返回的生成时间',
    serviceRevision: '历史 Space 修订',
    limitationText: '本报告提供基于鱼眼照片的视觉新鲜度参考。照片和模型分数不能用于判断食用安全或预测保质期。'
  },
  en: {
    title: 'FreshEye Pre-generated Sample Report',
    heading: 'Visual assessment',
    notice: 'This pre-generated report records the model’s result for FreshEye’s public example photo.',
    imageLabel: 'Public example photo',
    observedAtLabel: 'Observed',
    sourceLabel: 'View the source photo on GitHub (fresh.webp)',
    alternateLocaleLabel: '简体中文',
    homeLabel: 'FreshEye home',
    resultTime: 'Service generation time',
    serviceRevision: 'Historical Space revision',
    limitationText: 'This report provides a visual freshness reference from a fish-eye photo. The photo and model score cannot determine food safety or predict shelf life.'
  }
}

type SampleImages = Pick<PdfReportInput, 'originalImage' | 'heatmapImage'>

async function readSampleImages(projectRoot: string): Promise<SampleImages> {
  const [original, heatmap] = await Promise.all([
    readFile(resolve(projectRoot, 'public/assets/samples/fresh.webp')),
    readFile(resolve(projectRoot, 'scripts/fixtures/sample-report-gradcam.jpg'))
  ])
  return {
    originalImage: 'data:image/webp;base64,' + original.toString('base64'),
    heatmapImage: 'data:image/jpeg;base64,' + heatmap.toString('base64')
  }
}

function renderSampleReport(locale: Locale, images: SampleImages) {
  const { pdf, provenance, result } = (locale === 'zh' ? zh : en).home
  const copy = sampleCopy[locale]
  return buildReportHtml({
    ...images,
    locale,
    modelVersion: 'v2',
    modelDisplayName: 'FishFreshNetV2',
    timestamp: '',
    prediction: {
      freshness_level: 1,
      freshness_label: 1,
      confidence_score: 0.9678,
      all_probabilities: { 0: 0.0178, 1: 0.9678, 2: 0.0144 },
      description: '',
      model_version: 'v2',
      timestamp: resultCreatedAt
    },
    provenance: {
      requestedAt: '',
      resultCreatedAt,
      cacheStatus: 'unknown',
      serviceRevision: spaceRevision,
      weightsSha256: ''
    },
    detailSections: [{ key: 'gradcam', title: result.compare_reading, desc: result.compare_desc }],
    adviceSections: [],
    labels: {
      title: copy.title,
      heading: copy.heading,
      time: pdf.time,
      duration: pdf.duration,
      model: pdf.model,
      freshness: result.freshness,
      confidence: result.confidence_model_score,
      distribution: result.distribution,
      original: result.original,
      heatmap: result.compare_title,
      evidence: pdf.evidence,
      trend: pdf.trend,
      advice: pdf.advice,
      limitation: pdf.limitation,
      limitationText: copy.limitationText,
      footer: pdf.footer,
      print: pdf.print,
      download: pdf.download,
      close: pdf.close,
      noImage: pdf.no_image,
      probabilityNote: pdf.probability_note,
      lowConfidence: result.unreliable,
      unknown: provenance.unknown,
      currentImage: provenance.current_image,
      historyImage: provenance.history_image,
      requestTime: provenance.request_time,
      resultTime: copy.resultTime,
      timezoneUnknown: provenance.timezone_unknown,
      cache: provenance.cache,
      cacheHit: provenance.cache_hit,
      cacheMiss: provenance.cache_miss,
      serviceRevision: copy.serviceRevision,
      weightsRevision: provenance.weights_revision,
      probabilityLabels: [result.high, result.mid, result.low]
    },
    sample: {
      notice: copy.notice,
      imageLabel: copy.imageLabel,
      observedAtLabel: copy.observedAtLabel,
      observedAt,
      sourceLabel: copy.sourceLabel,
      sourceUrl,
      alternateLocaleLabel: copy.alternateLocaleLabel,
      homeLabel: copy.homeLabel,
      scriptHash
    }
  })
}

export function sampleReportPlugin(projectRoot: string): Plugin {
  return {
    name: 'fresheye-sample-report',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.method !== 'GET' && request.method !== 'HEAD') return next()
        const pathname = request.url?.split('?', 1)[0]
        const locale = locales.find((lang) => pathname === server.config.base + sampleReportPages[lang])
        if (!locale) return next()

        try {
          const { html } = renderSampleReport(locale, await readSampleImages(projectRoot))
          response.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': Buffer.byteLength(html),
            'Cache-Control': 'no-cache'
          })
          response.end(request.method === 'HEAD' ? undefined : html)
        } catch (error) {
          next(error)
        }
      })
    },
    async generateBundle() {
      const images = await readSampleImages(projectRoot)
      for (const locale of locales) {
        const { filename, html } = renderSampleReport(locale, images)
        this.emitFile({ type: 'asset', fileName: filename, source: html })
      }
    }
  }
}
