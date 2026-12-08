export const STUDIO_VIDEO_REFERENCE_TYPES = {
  image: { label: '图片', accept: 'image/png,image/jpeg,image/webp,image/gif', formats: 'PNG、JPEG、WebP 或 GIF' },
  video: { label: '视频', accept: 'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm', formats: 'MP4、MOV 或 WebM' },
  audio: { label: '音频', accept: 'audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a', formats: 'MP3、WAV 或 M4A' },
}

export type StudioVideoReferenceKind = keyof typeof STUDIO_VIDEO_REFERENCE_TYPES
export type StudioVideoReferenceSource = File | string
export type StudioVideoReferences = Partial<Record<StudioVideoReferenceKind, StudioVideoReferenceSource[]>>
export type StudioVideoReference = { kind: StudioVideoReferenceKind; source: StudioVideoReferenceSource }

export const STUDIO_VIDEO_REFERENCE_KINDS = Object.keys(STUDIO_VIDEO_REFERENCE_TYPES) as StudioVideoReferenceKind[]
const MENTION = /[@＠](?:(图片|图|视频|音频)(\d+)|(首帧|尾帧))/g

export function getStudioVideoReferenceKind(file: File) {
  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0]
  // 部分浏览器会把 M4A 识别成 video/mp4。
  if (extension === '.m4a' && file.type === 'video/mp4') return 'audio'
  const type = !file.type || file.type === 'application/octet-stream' ? extension : file.type
  return STUDIO_VIDEO_REFERENCE_KINDS.find((kind) => STUDIO_VIDEO_REFERENCE_TYPES[kind].accept.split(',').some((item) => item === type))
}

export function getStudioVideoReferenceFileError(kind: StudioVideoReferenceKind, file: File) {
  const { label, formats } = STUDIO_VIDEO_REFERENCE_TYPES[kind]
  if (!file.size || getStudioVideoReferenceKind(file) !== kind) return `请选择非空的 ${formats} ${label}文件`
  if (kind === 'image' && file.size > 20 * 1024 * 1024) return '单张图片不能超过 20 MB'
  return ''
}

export function getStudioVideoReferenceSourceError(kind: StudioVideoReferenceKind, source: StudioVideoReferenceSource) {
  if (typeof source !== 'string') return getStudioVideoReferenceFileError(kind, source)
  const link = source.trim()
  try {
    const url = new URL(link)
    if (/^https?:\/\/[^/]/i.test(link) && !/[\s\\]/.test(link) && !url.username && !url.password) return ''
  } catch {
    // URL 无法解析时，使用与协议不匹配相同的提示。
  }
  return '请输入有效的 HTTP 或 HTTPS 素材链接'
}

export function formatStudioVideoPrompt(prompt: string, references: StudioVideoReferences, first?: StudioVideoReferenceSource, last?: StudioVideoReferenceSource, referenceIsFirstFrame = false, happyWan = false) {
  const text = prompt.replace(MENTION, (mention, label: string | undefined, rawNumber: string | undefined, frame: string | undefined) => {
    if (frame) {
      if (!(frame === '首帧' ? first : last)) throw new Error(`请添加${mention}指定的素材，或移除这处引用`)
      return frame === '首帧' ? 'first_frame（首帧图片）' : 'last_frame（尾帧图片）'
    }
    const kind = label === '图' ? 'image' : STUDIO_VIDEO_REFERENCE_KINDS.find((item) => STUDIO_VIDEO_REFERENCE_TYPES[item].label === label)!
    const number = Number(rawNumber)
    if (!references[kind]?.[number - 1]) throw new Error(`请添加${mention}指定的素材，或移除这处引用`)
    if (happyWan) return `@${kind === 'image' ? '图' : label}${number}`
    if (kind === 'image' && number === 1 && referenceIsFirstFrame) return 'first_frame（首帧参考图片）'
    return `${kind}_${number}（第${number}${kind === 'image' ? '张' : '段'}参考${label}）`
  }).trim()
  if (happyWan && Array.from(text).length > 20_000) throw new Error('视频提示词不能超过 20,000 字符')
  return text
}

export function removeStudioVideoMention(prompt: string, kind: StudioVideoReferenceKind, number: number) {
  const label = STUDIO_VIDEO_REFERENCE_TYPES[kind].label
  return prompt.replace(MENTION, (mention, type: string | undefined, rawNumber: string | undefined) => {
    if (type !== label && !(kind === 'image' && type === '图')) return mention
    const current = Number(rawNumber)
    if (current === number) return ''
    return current > number ? `@${type}${current - 1}` : mention
  })
}
