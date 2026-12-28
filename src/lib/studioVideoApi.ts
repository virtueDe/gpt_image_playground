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
export const HAPPYWAN_TASK_TYPES = ['auto', 'reference', 'edit', 'extend'] as const
type HappyWanTaskType = typeof HAPPYWAN_TASK_TYPES[number]

interface StudioVideoModel {
  family: 'kling' | 'veo' | 'omni' | 'seedance' | 'happywan' | 'muse' | 'generic'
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
  mediaArray?: boolean
}

export function getStudioVideoModel(id: string, groupId?: number): StudioVideoModel | null {
  const model = id.toLowerCase()
  if (model === 'muse-video-2.0') return {
    family: 'muse', seconds: Array.from({ length: 27 }, (_, i) => i + 4),
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], resolutions: ['720p', '1080p'],
    first: false, last: false, needsFirst: false, audio: false, mediaArray: true,
    referenceLimits: { image: 20, video: 5, audio: 5 },
  }
  if (model === 'happywan') return {
    family: 'happywan', seconds: Array.from({ length: 42 }, (_, i) => i + 4),
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'],
    resolutions: ['480p', '720p', '1080p'], first: true, last: true, needsFirst: false, audio: true,
    referenceLimits: { image: 50, video: 10, audio: 10 },
  }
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
  const seedanceTier = /^sdtj-2\.[056]-(480p|720p|1080p|4k)$/.exec(model)?.[1]
  if ((model === 'seedance2.5' || model === 'magi-2') && groupId === SEEDANCE_PER_REQUEST_GROUP_ID) {
    return seedancePerRequestModel([model === 'magi-2' ? '1080p' : '720p'])
  }
  const seedance480p720p = /^sd-(?:2\.0-(?:fast|mini)|2\.[56]-flash)$/.test(model)
  if (seedanceTier || seedance480p720p || /^(?:seedance|sd-)2\.[056]$/.test(model)) return {
    family: 'seedance' as const, seconds: Array.from({ length: 12 }, (_, i) => i + 4),
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9', '9:21', 'adaptive'],
    resolutions: seedanceTier
      ? [seedanceTier === '4k' ? '4K' : seedanceTier]
      : ['480p', '720p', ...(seedance480p720p ? [] : ['1080p', '2160p'])],
    first: true, last: true, needsFirst: false,
    audio: true, referenceLimits: { image: 9, video: 10, audio: Infinity },
  }
  return null
}

function seedancePerRequestModel(resolutions: string[]): StudioVideoModel {
  return {
    family: 'seedance', seconds: Array.from({ length: 27 }, (_, i) => i + 4),
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'], resolutions,
    first: false, last: false, needsFirst: false, audio: false,
    referenceLimits: { image: 30, video: 10, audio: 10 }, mediaArray: true,
  }
}

export function resolveStudioVideoModel(id: string, groupId?: number): StudioVideoModel | null {
  if (!id.trim()) return null
  const known = getStudioVideoModel(id, groupId)
  if (groupId === SEEDANCE_PER_REQUEST_GROUP_ID && !known?.mediaArray) return seedancePerRequestModel(['', '720p', '1080p'])
  if (known || groupId == null) return known
  return {
    family: 'generic', seconds: [5], ratios: ['16:9', '9:16', '1:1'], resolutions: ['720p', '480p', '1080p', '2160p'],
    first: false, last: false, needsFirst: false, audio: false, referenceLimits: {},
  }
}

export function getStudioVideoSeconds(options: StudioVideoModel, hasReferences: boolean) {
  const seconds = (hasReferences && options.referenceSeconds) || options.seconds
  if (!seconds.length || options.family === 'happywan') return seconds
  const max = seconds[seconds.length - 1]
  return [...seconds, ...Array.from({ length: 30 - max }, (_, i) => max + i + 1)]
}

export function isStudioVideoTaskId(id: string) {
  return /^[\w-]+$/.test(id)
}

export function getStudioVideoImageSourceError(options: StudioVideoModel, source: StudioVideoReferenceSource) {
  if (options.family === 'happywan' && typeof source === 'string' && /^data:/i.test(source.trim())) {
    const data = source.trim()
    const header = /^data:image\/[a-z\d.+-]+;base64,/i.exec(data)
    if (!header) return '请输入有效的 Base64 图片地址'
    const base64 = data.slice(header[0].length)
    if (!base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return '请输入有效的 Base64 图片地址'
    const bytes = base64.length / 4 * 3 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0)
    return bytes > 30 * 1024 * 1024 ? '单张图片不能超过 30 MB' : ''
  }
  return getStudioVideoReferenceSourceError('image', source)
}

export function getStudioVideoReferenceError(options: StudioVideoModel, kind: StudioVideoReferenceKind, count: number, source: StudioVideoReferenceSource, resolution: string) {
  const limit = options.referenceLimits[kind]
  const label = STUDIO_VIDEO_REFERENCE_TYPES[kind].label
  if (!limit) return `当前模型不支持参考${label}`
  if (count > limit) return `当前模型最多支持 ${limit} 个参考${label}`
  const error = kind === 'image' ? getStudioVideoImageSourceError(options, source) : getStudioVideoReferenceSourceError(kind, source)
  if (error) return error
  if (options.family === 'muse') {
    const path = typeof source === 'string' ? new URL(source.trim()).pathname : source.name
    const type = typeof source === 'string' ? '' : source.type
    if (kind === 'image' && (type === 'image/gif' || /\.gif$/i.test(path))) return 'Muse 参考图片须使用 PNG、JPG 或 WebP 格式'
    if (kind === 'video' && resolution === '1080p' && (type === 'video/webm' || /\.webm$/i.test(path))) return 'Muse 1080p 参考视频须使用 MP4 或 MOV 格式'
    if (typeof source !== 'string' && source.size > 40 * 1024 * 1024) return 'Muse 参考视频和音频每个文件不能超过 40 MB'
  }
  if (typeof source === 'string') {
    if (options.mediaArray && !/^https:\/\//i.test(source.trim())) return '当前分组的素材链接必须使用 HTTPS'
    return ''
  }
  if (options.referenceMode === 'motion' && kind === 'video' && (source.type === 'video/quicktime' || /\.mov$/i.test(source.name))) {
    return '动作参考视频须使用 MP4 或 WebM 格式'
  }
  if (options.family === 'happywan' && kind === 'video') {
    if (source.type === 'video/webm' || /\.webm$/i.test(source.name)) return 'HappyWan 参考视频须使用 MP4 或 MOV 格式'
    if (source.size > 64 * 1024 * 1024) return '超过 64 MB 的视频请使用公网直链'
  }
  return ''
}

export function getMuseMediaRules(resolution: string, ratio: string, prompt: string, references: StudioVideoReferences) {
  const length = Array.from(prompt.trim()).length
  const limit = resolution === '720p' && ['16:9', '9:16', '1:1'].includes(ratio) && length <= 15_000 ? 30 : 20
  const count = STUDIO_VIDEO_REFERENCE_KINDS.reduce((sum, kind) => sum + (references[kind]?.length ?? 0), 0)
  const error = length > 20_000 ? '视频提示词不能超过 20,000 字符'
    : count > limit ? `当前参数组合最多支持 ${limit} 份参考素材` : ''
  return { limit, error }
}

// 公网直链由上游读取。提交前只读取本地视频的元数据，避免先上传不合规的素材。
async function validateMuseVideos(sources: StudioVideoReferenceSource[]) {
  let total = 0
  for (const source of sources) {
    if (typeof source === 'string') {
      // 即使直链的实际时长未知，每段也至少要占用 4 秒。
      total += 4
      continue
    }
    const video = document.createElement('video')
    const url = URL.createObjectURL(source)
    try {
      const duration = await new Promise<number>((resolve, reject) => {
        const fail = () => reject(new Error(`无法读取「${source.name}」的时长，请检查文件或使用 HTTPS 直链`))
        const timer = setTimeout(fail, 10_000)
        video.onloadedmetadata = () => {
          clearTimeout(timer)
          if (Number.isFinite(video.duration)) resolve(video.duration)
          else fail()
        }
        video.onerror = () => { clearTimeout(timer); fail() }
        video.preload = 'metadata'
        video.src = url
      })
      if (duration < 4) throw new Error('Muse 每段参考视频至少 4 秒')
      total += duration
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  if (total > 30) throw new Error('Muse 参考视频总时长不能超过 30 秒')
}

export function getHappyWanMediaError(taskType: HappyWanTaskType, references: StudioVideoReferences, ratio: string) {
  if (references.video?.length) return ''
  if (taskType === 'edit' || taskType === 'extend') return '视频编辑和视频延长需要添加参考视频'
  if (ratio === 'adaptive') return '自适应画幅需要添加参考视频'
  if (references.audio?.length && !references.image?.length) return '参考音频需要搭配参考图片或参考视频'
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
  happyWanTaskType?: HappyWanTaskType
}

export async function buildStudioVideoRequest(input: StudioVideoInput, uploadAsset?: (file: File) => Promise<string>) {
  const options = resolveStudioVideoModel(input.model, input.groupId)
  if (!options) throw new Error('请选择支持的视频模型')
  const { first, last } = input
  // Omni 的单张普通参考图也接受既有的 first 参数。
  const omniImage = options.family === 'omni' && !input.references && !last ? first : undefined
  const explicitFrame = omniImage ? undefined : first
  const references = input.references ?? (omniImage ? { image: [omniImage] } : {})
  const hasReferences = STUDIO_VIDEO_REFERENCE_KINDS.some((kind) => references[kind]?.length)
  const happyWan = options.family === 'happywan'
  const taskType = input.happyWanTaskType ?? 'auto'
  const prompt = formatStudioVideoPrompt(input.prompt, references, explicitFrame, last, options.referenceMode === 'first_frame', happyWan)
  if (!prompt) throw new Error('请输入视频提示词')
  if (hasReferences && explicitFrame) throw new Error('首尾帧和参考素材需要分开使用')
  if (last && (!options.last || !explicitFrame)) throw new Error('尾帧需与首帧配合使用，并选择支持首尾帧的模型')
  if (explicitFrame && !options.first) throw new Error('当前模型不支持首帧')
  const firstFrame = explicitFrame ?? (options.referenceMode === 'first_frame' ? references.image?.[0] : undefined)
  if (options.needsFirst && !firstFrame) throw new Error('当前模型需要添加首帧')
  if (happyWan) {
    if (!HAPPYWAN_TASK_TYPES.includes(taskType)) throw new Error('请选择 HappyWan 任务模式')
    const error = getHappyWanMediaError(taskType, references, input.ratio)
    if (error) throw new Error(error)
  }
  for (const source of [explicitFrame, last]) {
    if (source === undefined) continue
    const error = getStudioVideoImageSourceError(options, source)
    if (error) throw new Error(error)
  }
  for (const kind of STUDIO_VIDEO_REFERENCE_KINDS) {
    const sources = references[kind] ?? []
    for (const source of sources) {
      const error = getStudioVideoReferenceError(options, kind, sources.length, source, input.resolution)
      if (error) throw new Error(error)
    }
  }
  const seconds = getStudioVideoSeconds(options, hasReferences)
  if ((seconds.length && !seconds.includes(input.seconds)) || (options.ratios.length && !options.ratios.includes(input.ratio)) || !options.resolutions.includes(input.resolution)) {
    throw new Error('请选择当前模型支持的时长、画幅和分辨率')
  }
  if (options.family === 'omni' && input.seconds > 10 && input.ratio !== '9:16') throw new Error('超过 10 秒的 Omni 视频仅支持竖屏')
  if (options.family === 'muse') {
    const { error } = getMuseMediaRules(input.resolution, input.ratio, prompt, references)
    if (error) throw new Error(error)
    if (references.video?.length) await validateMuseVideos(references.video)
  }

  const toUrl = (source: StudioVideoReferenceSource) => {
    if (typeof source === 'string') return source.trim()
    if (!uploadAsset) throw new Error('请先上传本地视频素材')
    return uploadAsset(source)
  }
  const fields = { model: input.model, prompt }
  if (options.referenceMode === 'motion') {
    const image = references.image?.[0]
    const video = references.video?.[0]
    if (!image || !video) throw new Error('请添加一张角色图片和一段动作参考视频')
    return JSON.stringify({
      ...fields, resolution: input.resolution, orientation: 'FULL', keep_sound: true,
      input_reference: await toUrl(image), reference_video: await toUrl(video),
    })
  }

  const firstUrl = firstFrame && await toUrl(firstFrame)
  const lastUrl = last && await toUrl(last)
  const urls: Record<StudioVideoReferenceKind, string[]> = { image: [], video: [], audio: [] }
  for (const kind of STUDIO_VIDEO_REFERENCE_KINDS) {
    const sources = references[kind] ?? []
    const start = kind === 'image' && options.referenceMode === 'first_frame' ? 1 : 0
    for (const source of sources.slice(start)) {
      urls[kind].push(await toUrl(source))
    }
  }

  if (happyWan) {
    const content = [
      { type: 'text', text: prompt },
      ...(firstUrl ? [{ type: 'image_url', role: 'first_frame', image_url: { url: firstUrl } }] : []),
      ...(lastUrl ? [{ type: 'image_url', role: 'last_frame', image_url: { url: lastUrl } }] : []),
      ...STUDIO_VIDEO_REFERENCE_KINDS.flatMap((kind) => {
        const type = `${kind}_url`
        return urls[kind].map((url) => ({ type, role: `reference_${kind}`, [type]: { url } }))
      }),
    ]
    return JSON.stringify({
      model: input.model, content, resolution: input.resolution, ratio: input.ratio, duration: input.seconds,
      omni_reference_task_type: taskType, generate_audio: input.audio,
    })
  }

  if (options.mediaArray) {
    const media = STUDIO_VIDEO_REFERENCE_KINDS.flatMap((kind) =>
      urls[kind].map((url) => ({ role: `reference_${kind}`, url })),
    )
    return JSON.stringify({
      ...fields, duration: input.seconds, aspect_ratio: input.ratio,
      ...(input.resolution ? { resolution: input.resolution } : {}),
      ...(media.length ? { media } : {}),
    })
  }

  if (options.family === 'seedance') {
    return JSON.stringify({
      ...fields, duration: input.seconds, ratio: input.ratio, resolution: input.resolution,
      generate_audio: input.audio,
      ...(firstUrl ? { first_image: firstUrl } : {}),
      ...(lastUrl ? { last_image: lastUrl } : {}),
      ...(urls.image.length ? { referenceImages: urls.image } : {}),
      ...(urls.video.length ? { referenceVideos: urls.video } : {}),
      ...(urls.audio.length ? { referenceAudios: urls.audio } : {}),
    })
  }

  if (options.family === 'kling' && hasReferences && options.referenceSeconds) {
    return JSON.stringify({
      ...fields, seconds: String(input.seconds), ratio: input.ratio, resolution: input.resolution,
      audio: true, reference_images: urls.image,
    })
  }

  if (options.family === 'kling') return JSON.stringify({
    ...fields, seconds: String(input.seconds), size: KLING_SIZES[input.ratio],
    ...(options.audio ? { audio: input.audio } : {}),
    ...(firstUrl ? { input_reference: firstUrl } : {}),
    ...(lastUrl ? { last_frame_image: lastUrl } : {}),
  })
  const images = firstUrl ? [{ url: firstUrl, role: 'first_frame' }, ...(lastUrl ? [{ url: lastUrl, role: 'last_frame' }] : [])]
    : urls.image
  return JSON.stringify({
    ...fields, duration: input.seconds, aspect_ratio: input.ratio, resolution: input.resolution,
    ...(images.length ? { reference_images: images } : {}),
  })
}

interface VideoResponse {
  id?: string
  task_id?: string
  model?: string
  status?: string
  progress?: number
  url?: string
  video_url?: string
  result_url?: string
  output?: { url?: string }[]
  metadata?: { url?: string }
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
    if (typeof payload?.url !== 'string' || !/^https:\/\//i.test(payload.url.trim()) || getStudioVideoReferenceSourceError('image', payload.url)) {
      throw new Error('主站未返回有效的素材链接')
    }
    return payload.url.trim()
  })
  const response = await fetch('/v1/videos', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(input.model.toLowerCase() === 'happywan' ? { 'Idempotency-Key': `happywan-${crypto.randomUUID()}` } : {}),
    },
    body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
  })
  const payload = await response.json().catch(() => null) as VideoResponse | null
  const code = payload?.code || (typeof payload?.error === 'object' ? payload.error?.code : payload?.error)
  const id = response.status === 409 && code === 'submission_unconfirmed' ? payload?.data?.task_id : response.ok ? payload?.id || payload?.task_id : undefined
  if (typeof id === 'string' && isStudioVideoTaskId(id.trim())) return id.trim()
  throw new StudioVideoHttpError(videoError(payload) || (response.ok ? '主站未返回视频任务 ID' : `视频提交失败（HTTP ${response.status}）`), response.status)
}

export async function queryStudioVideo(key: string, id: string, signal: AbortSignal, model?: string) {
  const response = await fetch(`/v1/videos/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    cache: 'no-store',
  })
  const payload = await response.json().catch(() => null) as VideoResponse | null
  if (!response.ok) throw new StudioVideoHttpError(videoError(payload) || `查询视频任务失败（HTTP ${response.status}）`, response.status)
  if (typeof payload?.status !== 'string') throw new Error('主站返回了无效的视频任务状态')
  const directUrls = [payload.url, payload.video_url, payload.result_url, payload.output?.[0]?.url]
  if ((model ?? payload.model)?.toLowerCase() === 'happywan') directUrls.unshift(payload.video_url, payload.metadata?.url)
  const directUrl = directUrls.find((url) => {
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
