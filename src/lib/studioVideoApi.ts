import { blobToDataUrl } from './dataUrl'
import { formatStudioVideoPrompt, getStudioVideoReferenceFileError, STUDIO_VIDEO_REFERENCE_KINDS, STUDIO_VIDEO_REFERENCE_TYPES, type StudioVideoReferenceKind, type StudioVideoReferences, type StudioVideoReferenceSource } from './studioVideoReferences'

const KLING_MODELS: Readonly<Record<string, { seconds: number[]; audio?: boolean; needsFirst?: boolean; last?: boolean; referenceSeconds?: number[] }>> = {
  'kling-v2.1': { seconds: [5, 10], audio: true, needsFirst: true },
  'kling-v2.6': { seconds: [5, 10] },
  'kling-v3.0': { seconds: [10], last: true },
  'kling-v4.0': { seconds: [5], last: true, audio: true, referenceSeconds: [6] },
  'kling-v4.0-flash': { seconds: [5, 10], audio: true, referenceSeconds: [11] },
}

const KLING_SIZES: Record<string, string> = { '16:9': '1280x720', '9:16': '720x1280', '1:1': '720x720' }

interface StudioVideoModel {
  family: 'kling' | 'veo' | 'omni' | 'seedance'
  seconds: number[]
  ratios: string[]
  resolutions: string[]
  first: boolean
  last: boolean
  needsFirst: boolean
  audio: boolean
  referenceLimits: Partial<Record<StudioVideoReferenceKind, number>>
  referenceSeconds?: number[]
  referenceMode?: 'first_frame' | 'motion'
  referenceUrls?: boolean
}

export function getStudioVideoModel(id: string, groupName?: string): StudioVideoModel | null {
  const model = id.toLowerCase()
  if (model === 'kling-v2.6-motion-control') return {
    family: 'kling', seconds: [], ratios: [], resolutions: ['720p'],
    first: false, last: false, needsFirst: false, audio: false,
    referenceLimits: { image: 1, video: 1 }, referenceMode: 'motion',
  }
  const kling = Object.prototype.hasOwnProperty.call(KLING_MODELS, model) ? KLING_MODELS[model] : undefined
  if (kling) return {
    family: 'kling' as const, seconds: kling.seconds, ratios: Object.keys(KLING_SIZES), resolutions: ['720p'],
    first: true, last: kling.last ?? false, needsFirst: kling.needsFirst ?? false, audio: kling.audio ?? false,
    referenceLimits: { image: kling.referenceSeconds ? 10 : 1 },
    referenceSeconds: kling.referenceSeconds,
    referenceMode: kling.referenceSeconds ? undefined : 'first_frame',
  }
  if (/^veo-3\.1-(?:lite|fast|quality)$/.test(model)) return {
    family: 'veo' as const, seconds: [8], ratios: ['16:9', '9:16'], resolutions: ['720p', '1080p'],
    first: true, last: true, needsFirst: false, audio: false,
    referenceLimits: { image: model === 'veo-3.1-quality' ? 1 : 7 },
    referenceMode: model === 'veo-3.1-quality' ? 'first_frame' : undefined,
  }
  if (/^omni-1\.[12]-flash$/.test(model)) return {
    family: 'omni' as const, seconds: model === 'omni-1.2-flash' ? Array.from({ length: 13 }, (_, i) => i + 3) : [4, 6, 8, 10],
    ratios: ['16:9', '9:16'], resolutions: ['720p'], first: false, last: false, needsFirst: false, audio: false,
    referenceLimits: { image: 7 },
  }
  const seedanceTier = /^sdtj-2\.[05]-(480p|720p|1080p|4k)$/.exec(model)?.[1]
  const referenceUrls = model === 'seedance2.5' && groupName === '【sendance】特价2.0/2.5 - 按次计费'
  if (seedanceTier || /^seedance2\.[05]$/.test(model)) return {
    family: 'seedance' as const, seconds: Array.from({ length: 12 }, (_, i) => i + 4),
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9', '9:21', 'adaptive'],
    resolutions: seedanceTier ? [seedanceTier === '4k' ? '4K' : seedanceTier] : ['480p', '720p', '1080p', '2160p'],
    first: true, last: true, needsFirst: false,
    audio: !referenceUrls,
    referenceLimits: referenceUrls ? { image: 30, video: 10, audio: 10 } : { image: 9, video: 10, audio: Infinity },
    referenceUrls,
  }
  return null
}

export function getStudioVideoSeconds(options: StudioVideoModel, hasReferences: boolean) {
  const seconds = (hasReferences && options.referenceSeconds) || options.seconds
  if (!seconds.length) return seconds
  const max = seconds[seconds.length - 1]
  return [...seconds, ...Array.from({ length: 30 - max }, (_, i) => max + i + 1)]
}

export function isStudioVideoTaskId(id: string) {
  return /^[\w-]+$/.test(id)
}

export function getStudioVideoReferenceError(options: StudioVideoModel, kind: StudioVideoReferenceKind, count: number, source: StudioVideoReferenceSource) {
  const limit = options.referenceLimits[kind]
  const label = STUDIO_VIDEO_REFERENCE_TYPES[kind].label
  if (!limit) return `当前模型不支持参考${label}`
  if (count > limit) return `当前模型最多支持 ${limit} 个参考${label}`
  if (typeof source === 'string') {
    if (!options.referenceUrls) return '当前模型需要上传本地素材'
    const link = source.trim()
    try {
      const url = new URL(link)
      if (/^https?:\/\/[^/\s]/i.test(link) && !/\s/.test(link) && !url.username && !url.password) return ''
    } catch {
      return '请输入有效的 HTTP 或 HTTPS 素材链接'
    }
    return '请输入有效的 HTTP 或 HTTPS 素材链接'
  }
  const file = source
  const error = getStudioVideoReferenceFileError(kind, file)
  if (error) return error
  if (options.referenceMode === 'motion' && kind === 'video' && (file.type === 'video/quicktime' || /\.mov$/i.test(file.name))) {
    return '动作参考视频须使用 MP4 或 WebM 格式'
  }
  return ''
}

export interface StudioVideoInput {
  model: string
  groupName?: string
  prompt: string
  seconds: number
  ratio: string
  resolution: string
  audio: boolean
  first?: File
  last?: File
  references?: StudioVideoReferences
}

export async function buildStudioVideoRequest(input: StudioVideoInput) {
  const options = getStudioVideoModel(input.model, input.groupName)
  if (!options) throw new Error('请选择支持的视频模型')
  const { first, last } = input
  // Omni 的单张普通参考图也接受既有的 first 参数。
  const omniImage = options.family === 'omni' && !input.references && !last ? first : undefined
  const explicitFrame = omniImage ? undefined : first
  const references = input.references ?? (omniImage ? { image: [omniImage] } : {})
  const hasReferences = STUDIO_VIDEO_REFERENCE_KINDS.some((kind) => references[kind]?.length)
  const prompt = formatStudioVideoPrompt(input.prompt, references, explicitFrame, last, options.referenceMode === 'first_frame')
  if (!prompt) throw new Error('请输入视频提示词')
  if (hasReferences && explicitFrame) throw new Error('首尾帧和参考素材需要分开使用')
  if (last && (!options.last || !explicitFrame)) throw new Error('尾帧需要与首帧一起上传，并使用支持首尾帧的模型')
  if (explicitFrame && !options.first) throw new Error('当前模型不支持首帧')
  const firstReference = references.image?.[0]
  const firstFrame = explicitFrame ?? (options.referenceMode === 'first_frame' && typeof firstReference !== 'string' ? firstReference : undefined)
  if (options.needsFirst && !firstFrame) throw new Error('当前模型需要上传首帧')
  for (const file of [explicitFrame, last]) {
    if (!file) continue
    const error = getStudioVideoReferenceFileError('image', file)
    if (error) throw new Error(error)
  }
  for (const kind of STUDIO_VIDEO_REFERENCE_KINDS) {
    const files = references[kind] ?? []
    for (const file of files) {
      const error = getStudioVideoReferenceError(options, kind, files.length, file)
      if (error) throw new Error(error)
    }
  }
  const seconds = getStudioVideoSeconds(options, hasReferences)
  if ((seconds.length && !seconds.includes(input.seconds)) || (options.ratios.length && !options.ratios.includes(input.ratio)) || !options.resolutions.includes(input.resolution)) {
    throw new Error('请选择当前模型支持的时长、画幅和分辨率')
  }
  if (options.family === 'omni' && input.seconds > 10 && input.ratio !== '9:16') throw new Error('超过 10 秒的 Omni 视频仅支持竖屏')

  const fields = { model: input.model, prompt }
  if (options.referenceMode === 'motion') {
    const image = references.image?.[0]
    const video = references.video?.[0]
    if (!image || !video || typeof image === 'string' || typeof video === 'string') throw new Error('请上传一张角色图片和一段动作参考视频')
    const body = new FormData()
    for (const [name, value] of Object.entries({ ...fields, resolution: input.resolution, orientation: 'FULL', keep_sound: 'true' })) {
      body.set(name, value)
    }
    body.set('input_reference', image)
    body.set('reference_video', video)
    return body
  }
  if (options.family === 'seedance') {
    const params = {
      ...fields, duration: input.seconds, ratio: input.ratio, resolution: input.resolution,
      ...(options.audio ? { generate_audio: input.audio } : {}),
    }
    if (options.referenceUrls && hasReferences) {
      const media = await Promise.all(([
        ['image', 'images'], ['video', 'videos'], ['audio', 'audios'],
      ] as const).map(async ([kind, name]) => {
        const urls = await Promise.all((references[kind] ?? []).map((source) =>
          typeof source === 'string' ? source.trim() : blobToDataUrl(source)))
        return [name, urls] as const
      }))
      return JSON.stringify({ ...params, ...Object.fromEntries(media.filter(([, urls]) => urls.length)) })
    }
    if (!firstFrame && !hasReferences) return JSON.stringify(params)
    const body = new FormData()
    for (const [name, value] of Object.entries(params)) body.set(name, String(value))
    if (firstFrame) body.set('first_image', firstFrame)
    if (last) body.set('last_image', last)
    for (const [kind, name] of [['image', 'referenceImages'], ['video', 'referenceVideos'], ['audio', 'referenceAudios']] as const) {
      for (const file of references[kind] ?? []) {
        if (typeof file !== 'string') body.append(name, file)
      }
    }
    return body
  }

  if (options.family === 'kling' && hasReferences && options.referenceSeconds) {
    const body = new FormData()
    for (const [name, value] of Object.entries({ ...fields, seconds: input.seconds, ratio: input.ratio, resolution: input.resolution, audio: true })) {
      body.set(name, String(value))
    }
    for (const file of references.image ?? []) {
      if (typeof file !== 'string') body.append('reference_images[]', file)
    }
    return body
  }

  const [firstUrl, lastUrl] = await Promise.all([firstFrame && blobToDataUrl(firstFrame), last && blobToDataUrl(last)])
  if (options.family === 'kling') return JSON.stringify({
    ...fields, seconds: String(input.seconds), size: KLING_SIZES[input.ratio],
    ...(options.audio ? { audio: input.audio } : {}),
    ...(firstUrl ? { input_reference: firstUrl } : {}),
    ...(lastUrl ? { last_frame_image: lastUrl } : {}),
  })
  const images = firstUrl ? [{ url: firstUrl, role: 'first_frame' }, ...(lastUrl ? [{ url: lastUrl, role: 'last_frame' }] : [])]
    : await Promise.all((references.image ?? []).filter((file) => typeof file !== 'string').map((file) => blobToDataUrl(file)))
  return JSON.stringify({
    ...fields, duration: input.seconds, aspect_ratio: input.ratio, resolution: input.resolution,
    ...(images.length ? { reference_images: images } : {}),
  })
}

interface VideoResponse {
  id?: string
  model?: string
  status?: string
  progress?: number
  url?: string
  result_url?: string
  output?: { url?: string }[]
  code?: string
  message?: string
  error?: { code?: string; message?: string } | string
  data?: { task_id?: string }
}

export class StudioVideoHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

function videoError(payload: VideoResponse | null) {
  const message = typeof payload?.error === 'string' ? payload.error : payload?.error?.message
  return message || payload?.message
}

export async function createStudioVideo(key: string, input: StudioVideoInput, signal: AbortSignal) {
  const body = await buildStudioVideoRequest(input)
  const response = await fetch('/v1/videos', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}) },
    body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
  })
  const payload = await response.json().catch(() => null) as VideoResponse | null
  const code = payload?.code || (typeof payload?.error === 'object' ? payload.error?.code : payload?.error)
  const id = response.status === 409 && code === 'submission_unconfirmed' ? payload?.data?.task_id : response.ok ? payload?.id : undefined
  if (typeof id === 'string' && isStudioVideoTaskId(id.trim())) return id.trim()
  throw new StudioVideoHttpError(videoError(payload) || (response.ok ? '主站未返回视频任务 ID' : `视频提交失败（HTTP ${response.status}）`), response.status)
}

export async function queryStudioVideo(key: string, id: string, signal: AbortSignal) {
  const response = await fetch(`/v1/videos/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    cache: 'no-store',
  })
  const payload = await response.json().catch(() => null) as VideoResponse | null
  if (!response.ok) throw new StudioVideoHttpError(videoError(payload) || `查询视频任务失败（HTTP ${response.status}）`, response.status)
  if (typeof payload?.status !== 'string') throw new Error('主站返回了无效的视频任务状态')
  const directUrl = [payload.url, payload.result_url, payload.output?.[0]?.url].find((url) => {
    if (typeof url !== 'string') return false
    try {
      const parsed = new URL(url)
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.pathname.startsWith('/v1/videos/')
    } catch {
      return false
    }
  })
  return {
    status: payload.status,
    model: typeof payload.model === 'string' ? payload.model : undefined,
    progress: typeof payload.progress === 'number' ? Math.min(100, Math.max(0, payload.progress)) : undefined,
    error: videoError(payload),
    directUrl,
  }
}

export async function loadStudioVideoContent(key: string, id: string, signal: AbortSignal) {
  const response = await fetch(`/v1/videos/${encodeURIComponent(id)}/content`, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    cache: 'no-store',
  })
  if (!response.ok) throw new StudioVideoHttpError(`视频成片读取失败（HTTP ${response.status}）`, response.status)
  const blob = await response.blob()
  if (!blob.size || /^(?:text\/|application\/json)/i.test(blob.type)) throw new Error('主站返回了无效的视频内容')
  return blob
}
