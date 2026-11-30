import { blobToDataUrl } from './dataUrl'
import { formatStudioVideoPrompt, getStudioVideoReferenceKind, getStudioVideoReferenceSourceError, STUDIO_VIDEO_REFERENCE_KINDS, STUDIO_VIDEO_REFERENCE_TYPES, type StudioVideoReferenceKind, type StudioVideoReferences, type StudioVideoReferenceSource } from './studioVideoReferences'

const KLING_MODELS: Readonly<Record<string, { seconds: number[]; audio?: boolean; needsFirst?: boolean; last?: boolean; referenceSeconds?: number[] }>> = {
  'kling-v2.1': { seconds: [5, 10], audio: true, needsFirst: true },
  'kling-v2.6': { seconds: [5, 10] },
  'kling-v3.0': { seconds: [10], last: true },
  'kling-v4.0': { seconds: [5], last: true, audio: true, referenceSeconds: [6] },
  'kling-v4.0-flash': { seconds: [5, 10], audio: true, referenceSeconds: [11] },
}

const KLING_SIZES: Record<string, string> = { '16:9': '1280x720', '9:16': '720x1280', '1:1': '720x720' }
const SEEDANCE_PER_REQUEST_GROUP_ID = 63
const SDJ_GROUP_ID = 64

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
  seedancePerRequest?: boolean
}

export function getStudioVideoModel(id: string, groupId?: number): StudioVideoModel | null {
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
  const seedancePerRequest = model === 'seedance2.5' && groupId === SEEDANCE_PER_REQUEST_GROUP_ID
  const seedance480p720p = /^sd-(?:2\.0-(?:fast|mini)|2\.5-flash)$/.test(model)
  if (seedanceTier || seedance480p720p || /^(?:seedance|sd-)2\.[05]$/.test(model)) return {
    family: 'seedance' as const, seconds: Array.from({ length: 12 }, (_, i) => i + 4),
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9', '9:21', 'adaptive'],
    resolutions: seedanceTier
      ? [seedanceTier === '4k' ? '4K' : seedanceTier]
      : ['480p', '720p', ...(seedance480p720p ? [] : ['1080p', '2160p'])],
    first: true, last: true, needsFirst: false,
    audio: !seedancePerRequest,
    referenceLimits: seedancePerRequest ? { image: 30, video: 10, audio: 10 } : { image: 9, video: 10, audio: Infinity },
    seedancePerRequest,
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
  const error = getStudioVideoReferenceSourceError(kind, source)
  if (error || typeof source === 'string') return error
  if (options.referenceMode === 'motion' && kind === 'video' && (source.type === 'video/quicktime' || /\.mov$/i.test(source.name))) {
    return '动作参考视频须使用 MP4 或 WebM 格式'
  }
  return ''
}

export interface StudioVideoInput {
  model: string
  groupId?: number
  prompt: string
  seconds: number
  ratio: string
  resolution: string
  audio: boolean
  first?: StudioVideoReferenceSource
  last?: StudioVideoReferenceSource
  references?: StudioVideoReferences
}

function studioVideoSourceUrl(source: StudioVideoReferenceSource) {
  return typeof source === 'string' ? source.trim() : blobToDataUrl(source)
}

export async function buildStudioVideoRequest(input: StudioVideoInput, uploadAsset?: (file: File) => Promise<string>) {
  const options = getStudioVideoModel(input.model, input.groupId)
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
  if (last && (!options.last || !explicitFrame)) throw new Error('尾帧需与首帧配合使用，并选择支持首尾帧的模型')
  if (explicitFrame && !options.first) throw new Error('当前模型不支持首帧')
  const firstFrame = explicitFrame ?? (options.referenceMode === 'first_frame' ? references.image?.[0] : undefined)
  if (options.needsFirst && !firstFrame) throw new Error('当前模型需要添加首帧')
  for (const source of [explicitFrame, last]) {
    if (source === undefined) continue
    const error = getStudioVideoReferenceSourceError('image', source)
    if (error) throw new Error(error)
  }
  for (const kind of STUDIO_VIDEO_REFERENCE_KINDS) {
    const sources = references[kind] ?? []
    for (const source of sources) {
      const error = getStudioVideoReferenceError(options, kind, sources.length, source)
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
    if (!image || !video) throw new Error('请添加一张角色图片和一段动作参考视频')
    const params = { ...fields, resolution: input.resolution, orientation: 'FULL', keep_sound: true }
    if (typeof image === 'string' || typeof video === 'string') {
      const [imageUrl, videoUrl] = await Promise.all([studioVideoSourceUrl(image), studioVideoSourceUrl(video)])
      return JSON.stringify({ ...params, input_reference: imageUrl, reference_video: videoUrl })
    }
    const body = new FormData()
    for (const [name, value] of Object.entries(params)) body.set(name, String(value))
    body.set('input_reference', image)
    body.set('reference_video', video)
    return body
  }
  if (options.family === 'seedance') {
    const params = {
      ...fields, duration: input.seconds, ratio: input.ratio, resolution: input.resolution,
      ...(options.audio ? { generate_audio: input.audio } : {}),
    }
    const fieldsByKind = options.seedancePerRequest
      ? { image: 'images', video: 'videos', audio: 'audios' }
      : { image: 'referenceImages', video: 'referenceVideos', audio: 'referenceAudios' }
    if (input.groupId === SDJ_GROUP_ID) {
      const toUrl = (source: StudioVideoReferenceSource) => {
        if (typeof source === 'string') return source.trim()
        if (!uploadAsset) throw new Error('请先上传 SDJ 视频素材')
        return uploadAsset(source)
      }
      const media: Record<string, string | string[]> = {}
      if (firstFrame) media.first_image = await toUrl(firstFrame)
      if (last) media.last_image = await toUrl(last)
      for (const kind of STUDIO_VIDEO_REFERENCE_KINDS) {
        const urls: string[] = []
        for (const source of references[kind] ?? []) urls.push(await toUrl(source))
        if (urls.length) media[fieldsByKind[kind]] = urls
      }
      return JSON.stringify({ ...params, ...media })
    }
    const hasLinks = Object.values(references).some((sources) => sources?.some((source) => typeof source === 'string'))
    if (hasReferences && (options.seedancePerRequest || hasLinks)) {
      const media = await Promise.all(STUDIO_VIDEO_REFERENCE_KINDS.map(async (kind) => {
        const urls = await Promise.all((references[kind] ?? []).map(studioVideoSourceUrl))
        return [fieldsByKind[kind], urls] as const
      }))
      return JSON.stringify({ ...params, ...Object.fromEntries(media.filter(([, urls]) => urls.length)) })
    }
    if (!firstFrame && !hasReferences) return JSON.stringify(params)
    if (firstFrame && (typeof firstFrame === 'string' || typeof last === 'string')) {
      const [firstUrl, lastUrl] = await Promise.all([studioVideoSourceUrl(firstFrame), last && studioVideoSourceUrl(last)])
      return JSON.stringify({ ...params, first_image: firstUrl, ...(lastUrl ? { last_image: lastUrl } : {}) })
    }
    const body = new FormData()
    for (const [name, value] of Object.entries(params)) body.set(name, String(value))
    if (firstFrame) body.set('first_image', firstFrame)
    if (last) body.set('last_image', last)
    for (const kind of STUDIO_VIDEO_REFERENCE_KINDS) {
      for (const source of references[kind] ?? []) body.append(fieldsByKind[kind], source)
    }
    return body
  }

  if (options.family === 'kling' && hasReferences && options.referenceSeconds) {
    const params = { ...fields, seconds: String(input.seconds), ratio: input.ratio, resolution: input.resolution, audio: true }
    const images = references.image ?? []
    if (images.some((source) => typeof source === 'string')) {
      return JSON.stringify({ ...params, reference_images: await Promise.all(images.map(studioVideoSourceUrl)) })
    }
    const body = new FormData()
    for (const [name, value] of Object.entries(params)) body.set(name, String(value))
    for (const source of images) body.append('reference_images[]', source)
    return body
  }

  const [firstUrl, lastUrl] = await Promise.all([firstFrame && studioVideoSourceUrl(firstFrame), last && studioVideoSourceUrl(last)])
  if (options.family === 'kling') return JSON.stringify({
    ...fields, seconds: String(input.seconds), size: KLING_SIZES[input.ratio],
    ...(options.audio ? { audio: input.audio } : {}),
    ...(firstUrl ? { input_reference: firstUrl } : {}),
    ...(lastUrl ? { last_frame_image: lastUrl } : {}),
  })
  const images = firstUrl ? [{ url: firstUrl, role: 'first_frame' }, ...(lastUrl ? [{ url: lastUrl, role: 'last_frame' }] : [])]
    : await Promise.all((references.image ?? []).map(studioVideoSourceUrl))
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
  const body = await buildStudioVideoRequest(input, async (file) => {
    const contentType = getStudioVideoReferenceKind(file) === 'audio' && /\.m4a$/i.test(file.name) ? 'audio/mp4' : file.type
    const response = await fetch('/v1/studio/video-assets', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, ...(contentType ? { 'Content-Type': contentType } : {}) },
      body: file,
      signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    }).catch((error: unknown) => {
      signal.throwIfAborted()
      throw new Error(error instanceof DOMException && error.name === 'TimeoutError' ? '素材上传超时' : '素材上传失败，请检查网络后重试')
    })
    const payload = await response.json().catch(() => null) as VideoResponse | null
    if (!response.ok) throw new Error(videoError(payload) || `素材上传失败（HTTP ${response.status}）`)
    if (typeof payload?.url !== 'string' || getStudioVideoReferenceSourceError('image', payload.url)) {
      throw new Error('主站未返回有效的素材链接')
    }
    return payload.url.trim()
  })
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
