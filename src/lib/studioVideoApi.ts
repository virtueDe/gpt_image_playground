import { blobToDataUrl } from './dataUrl'

const KLING_MODELS = {
  'kling-v2.1': { seconds: [5, 10], audio: true, needsFirst: true },
  'kling-v2.6': { seconds: [5, 10] },
  'kling-v3.0': { seconds: [10], last: true },
  'kling-v4.0': { seconds: [5], last: true, audio: true },
  'kling-v4.0-flash': { seconds: [5, 10], audio: true },
} satisfies Record<string, { seconds: number[]; audio?: boolean; needsFirst?: boolean; last?: boolean }>

const KLING_SIZES: Record<string, string> = { '16:9': '1280x720', '9:16': '720x1280', '1:1': '720x720' }

export function getStudioVideoModel(id: string) {
  const model = id.toLowerCase()
  const kling = Object.prototype.hasOwnProperty.call(KLING_MODELS, model) ? KLING_MODELS[model as keyof typeof KLING_MODELS] : undefined
  if (kling) return {
    family: 'kling' as const, seconds: kling.seconds, ratios: Object.keys(KLING_SIZES), resolutions: ['720p'],
    last: 'last' in kling, needsFirst: 'needsFirst' in kling, audio: 'audio' in kling,
  }
  if (/^veo-3\.1-(?:lite|fast|quality)$/.test(model)) return {
    family: 'veo' as const, seconds: [8], ratios: ['16:9', '9:16'], resolutions: ['720p', '1080p'],
    last: true, needsFirst: false, audio: false,
  }
  if (/^omni-1\.[12]-flash$/.test(model)) return {
    family: 'omni' as const, seconds: model === 'omni-1.2-flash' ? Array.from({ length: 13 }, (_, i) => i + 3) : [4, 6, 8, 10],
    ratios: ['16:9', '9:16'], resolutions: ['720p'], last: false, needsFirst: false, audio: false,
  }
  const seedanceTier = /^sdtj-2\.[05]-(480p|720p|1080p|4k)$/.exec(model)?.[1]
  if (seedanceTier || /^seedance2\.[05]$/.test(model)) return {
    family: 'seedance' as const, seconds: Array.from({ length: 12 }, (_, i) => i + 4),
    ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9', '9:21', 'adaptive'],
    resolutions: seedanceTier ? [seedanceTier === '4k' ? '4K' : seedanceTier] : ['480p', '720p', '1080p', '2160p'],
    last: true, needsFirst: false, audio: true,
  }
  return null
}

export const VIDEO_FRAME_TYPES = 'image/png,image/jpeg,image/webp,image/gif'

export function isStudioVideoFrame(file: File) {
  return VIDEO_FRAME_TYPES.split(',').includes(file.type) && file.size > 0 && file.size <= 20 * 1024 * 1024
}

export function isStudioVideoTaskId(id: string) {
  return /^[\w-]+$/.test(id)
}

export interface StudioVideoInput {
  model: string
  prompt: string
  seconds: number
  ratio: string
  resolution: string
  audio: boolean
  first?: File
  last?: File
}

export async function buildStudioVideoRequest(input: StudioVideoInput) {
  const options = getStudioVideoModel(input.model)
  if (!options) throw new Error('请选择支持的视频模型')
  const prompt = input.prompt.trim()
  if (!prompt) throw new Error('请输入视频提示词')
  if (!options.seconds.includes(input.seconds) || !options.ratios.includes(input.ratio) || !options.resolutions.includes(input.resolution)) {
    throw new Error('请选择当前模型支持的时长、画幅和分辨率')
  }
  if (options.family === 'omni' && input.seconds > 10 && input.ratio !== '9:16') throw new Error('超过 10 秒的 Omni 视频仅支持竖屏')
  if (input.last && (!options.last || !input.first)) throw new Error('尾帧需要与首帧一起上传，并使用支持首尾帧的模型')
  if (options.needsFirst && !input.first) throw new Error('当前模型需要上传首帧')
  for (const file of [input.first, input.last]) {
    if (file && !isStudioVideoFrame(file)) {
      throw new Error('请上传不超过 20 MB 的 PNG、JPEG、WebP 或 GIF 图片')
    }
  }

  const fields = { model: input.model, prompt }
  if (options.family === 'seedance') {
    const params = { ...fields, duration: input.seconds, ratio: input.ratio, resolution: input.resolution, generate_audio: input.audio }
    if (!input.first) return JSON.stringify(params)
    const body = new FormData()
    for (const [name, value] of Object.entries(params)) body.set(name, String(value))
    body.set('first_image', input.first)
    if (input.last) body.set('last_image', input.last)
    return body
  }

  const [first, last] = await Promise.all([input.first && blobToDataUrl(input.first), input.last && blobToDataUrl(input.last)])
  if (options.family === 'kling') return JSON.stringify({
    ...fields, seconds: String(input.seconds), size: KLING_SIZES[input.ratio],
    ...(options.audio ? { audio: input.audio } : {}),
    ...(first ? { input_reference: first } : {}),
    ...(last ? { last_frame_image: last } : {}),
  })
  return JSON.stringify({
    ...fields, duration: input.seconds, aspect_ratio: input.ratio, resolution: input.resolution,
    ...(first ? { reference_images: options.family === 'omni' ? [first] : [
      { url: first, role: 'first_frame' },
      ...(last ? [{ url: last, role: 'last_frame' }] : []),
    ] } : {}),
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
