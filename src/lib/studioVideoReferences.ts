export const STUDIO_VIDEO_REFERENCE_TYPES = {
  image: { label: '图片', accept: 'image/png,image/jpeg,image/webp,image/gif', formats: 'PNG、JPEG、WebP 或 GIF' },
  video: { label: '视频', accept: 'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm', formats: 'MP4、MOV 或 WebM' },
  audio: { label: '音频', accept: 'audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a', formats: 'MP3、WAV 或 M4A' },
}

export type StudioVideoReferenceKind = keyof typeof STUDIO_VIDEO_REFERENCE_TYPES
export type StudioVideoReferences = Partial<Record<StudioVideoReferenceKind, File[]>>

export const STUDIO_VIDEO_REFERENCE_KINDS = Object.keys(STUDIO_VIDEO_REFERENCE_TYPES) as StudioVideoReferenceKind[]

const MENTION = /[@＠](?:(图片|视频|音频)(\d+)|(首帧|尾帧))/g

export function getStudioVideoReferenceFileError(kind: StudioVideoReferenceKind, file: File) {
  const { label, accept, formats } = STUDIO_VIDEO_REFERENCE_TYPES[kind]
  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0]
  const types = accept.split(',')
  const matches = types.includes(file.type) || (kind !== 'image' && extension && types.includes(extension) &&
    (!file.type || file.type === 'application/octet-stream' || (extension === '.m4a' && file.type === 'video/mp4')))
  if (!file.size || !matches) return `请选择非空的 ${formats} ${label}文件`
  if (kind === 'image' && file.size > 20 * 1024 * 1024) return '单张图片不能超过 20 MB'
  return ''
}

export function formatStudioVideoPrompt(prompt: string, references: StudioVideoReferences, first?: File, last?: File) {
  return prompt.replace(MENTION, (mention, label: string | undefined, rawNumber: string | undefined, frame: string | undefined) => {
    if (frame) {
      if (!(frame === '首帧' ? first : last)) throw new Error(`请上传${mention}指定的素材，或移除这处引用`)
      return frame === '首帧' ? 'first_frame（首帧图片）' : 'last_frame（尾帧图片）'
    }
    const kind = STUDIO_VIDEO_REFERENCE_KINDS.find((item) => STUDIO_VIDEO_REFERENCE_TYPES[item].label === label)!
    const number = Number(rawNumber)
    if (!references[kind]?.[number - 1]) throw new Error(`请上传${mention}指定的素材，或移除这处引用`)
    return `${kind}_${number}（第${number}${kind === 'image' ? '张' : '段'}参考${label}）`
  }).trim()
}

export function removeStudioVideoMention(prompt: string, kind: StudioVideoReferenceKind, number: number) {
  const label = STUDIO_VIDEO_REFERENCE_TYPES[kind].label
  return prompt.replace(MENTION, (mention, type: string | undefined, rawNumber: string | undefined) => {
    if (type !== label) return mention
    const current = Number(rawNumber)
    if (current === number) return ''
    return current > number ? `@${label}${current - 1}` : mention
  })
}
