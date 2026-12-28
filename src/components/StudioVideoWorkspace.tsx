import { useEffect, useId, useRef, useState } from 'react'
import type { useStudioVideoConfig } from '../hooks/useStudioVideoConfig'
import { useStudioVideoTasks } from '../hooks/useStudioVideoTasks'
import { useTooltip } from '../hooks/useTooltip'
import { saveFile } from '../lib/saveFile'
import { getHappyWanMediaError, getMuseMediaRules, getStudioVideoImageSourceError, getStudioVideoReferenceError, getStudioVideoSeconds, HAPPYWAN_TASK_TYPES, resolveStudioVideoModel } from '../lib/studioVideoApi'
import { formatStudioVideoPrompt, getStudioVideoReferenceKind, removeStudioVideoMention, STUDIO_VIDEO_REFERENCE_KINDS, STUDIO_VIDEO_REFERENCE_TYPES, type StudioVideoReference, type StudioVideoReferences, type StudioVideoReferenceSource } from '../lib/studioVideoReferences'
import { useStore } from '../store'
import { TrashIcon } from './icons'
import Select from './Select'
import StudioGroupModelPicker from './StudioGroupModelPicker'
import { VideoLinkInput, VideoPromptInput, VideoReferenceUpload } from './StudioVideoReferenceInput'
import ViewportTooltip from './ViewportTooltip'

const FIELD = 'w-full rounded-lg border border-gray-200 bg-white px-2 text-sm text-gray-700 dark:border-white/[0.08] dark:bg-white/[0.05] dark:text-gray-200'
const SECONDARY = 'text-sm font-medium text-blue-600 hover:underline dark:text-blue-400'
const SETTINGS_SCROLL = 'custom-scrollbar min-h-0 space-y-2 overflow-y-auto overscroll-contain p-2 sm:px-3'
const STATUS_LABELS = { submitting: '正在提交', queued: '等待生成', running: '生成中', unknown: '正在确认任务状态', loading: '正在读取成片', completed: '已完成', failed: '生成失败', paused: '查询暂停' }
const HAPPYWAN_TASK_LABELS = { auto: '自动', reference: '多模态参考', edit: '视频编辑', extend: '视频延长' }

function getSourceLabel(source: StudioVideoReferenceSource) {
  if (typeof source !== 'string') return source.name
  return /^data:image\//i.test(source) ? 'Base64 图片' : source
}

function FrameUpload({ label, source, onChange }: { label: string; source?: StudioVideoReferenceSource; onChange: (source?: StudioVideoReferenceSource) => boolean }) {
  const [preview, setPreview] = useState('')
  const [linkOpen, setLinkOpen] = useState(false)
  const linkId = useId()
  const file = typeof source === 'string' ? undefined : source
  useEffect(() => {
    if (!file) {
      setPreview('')
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  return (
    <div className="min-w-0 rounded-lg border border-dashed border-gray-300 px-2 py-1 dark:border-white/[0.14]">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded focus-within:outline focus-within:outline-2 focus-within:outline-blue-500">
          {file && preview && <img src={preview} alt="" className="h-7 w-10 shrink-0 rounded object-cover" />}
          <span className="min-w-0">
            <span className="block text-sm font-medium">{label}</span>
            <span className="block truncate text-xs text-gray-500">{source ? getSourceLabel(source) : '上传图片'}</span>
          </span>
          <input type="file" aria-label={label} accept={STUDIO_VIDEO_REFERENCE_TYPES.image.accept} className="sr-only" onChange={(event) => {
            const next = event.currentTarget.files?.[0]
            if (next && onChange(next)) setLinkOpen(false)
            event.currentTarget.value = ''
          }} />
        </label>
        <button type="button" aria-label={`添加${label}链接`} aria-expanded={linkOpen} aria-controls={linkOpen ? linkId : undefined}
          onClick={() => setLinkOpen(!linkOpen)} className="shrink-0 text-xs font-medium text-blue-600 dark:text-blue-400">添加链接</button>
        {source && <button type="button" aria-label={`移除${label}`} onClick={() => onChange()} className={`shrink-0 ${SECONDARY}`}>移除</button>}
      </div>
      {linkOpen && <div id={linkId} className="mt-1 text-sm">
        <VideoLinkInput label={`${label}链接`} onAdd={(link) => { if (onChange(link)) setLinkOpen(false) }} />
      </div>}
    </div>
  )
}

function VideoComposer({ config, submit, submitting, onSync }: {
  config: ReturnType<typeof useStudioVideoConfig>
  submit: ReturnType<typeof useStudioVideoTasks>['submit']
  submitting: boolean
  onSync: () => void
}) {
  const key = config.selectedKey
  const options = resolveStudioVideoModel(config.model, key?.groupId)
  const [prompt, setPrompt] = useState('')
  const [secondsChoice, setSeconds] = useState(5)
  const [ratioChoice, setRatio] = useState('16:9')
  const [resolutionChoice, setResolution] = useState<{ keyId: number; model: string; value: string }>()
  const [audio, setAudio] = useState(false)
  const [happyWanTaskType, setHappyWanTaskType] = useState<typeof HAPPYWAN_TASK_TYPES[number]>('auto')
  const [first, setFirst] = useState<StudioVideoReferenceSource>()
  const [last, setLast] = useState<StudioVideoReferenceSource>()
  const [frameMode, setFrameMode] = useState(false)
  const [references, setReferences] = useState<StudioVideoReference[]>([])
  const [mediaError, setMediaError] = useState('')
  const modelPicker = <StudioGroupModelPicker label="视频" {...config} compact menuInViewport />
  const syncButton = config.error && <button type="button" onClick={onSync} className={SECONDARY}>重新同步</button>
  if (!options || !key) return <div className={SETTINGS_SCROLL}>{modelPicker}{syncButton}</div>

  const happyWan = options.family === 'happywan'
  const preferredResolution = resolutionChoice?.keyId === key.id && resolutionChoice.model === config.model
    ? resolutionChoice.value : options.resolutions[0] === '' ? '' : '720p'
  const resolution = options.resolutions.includes(preferredResolution) ? preferredResolution : options.resolutions[0]
  const videoRequired = happyWan && (happyWanTaskType === 'edit' || happyWanTaskType === 'extend')
  const referenceKinds = STUDIO_VIDEO_REFERENCE_KINDS.filter((kind) => options.referenceLimits[kind])
  const usingReferences = referenceKinds.length > 0 && (!options.last || !frameMode || videoRequired)
  const currentReferences: StudioVideoReferences = {}
  const items = usingReferences ? references.map(({ kind, source }) => {
    const sources = currentReferences[kind] ??= []
    const number = sources.push(source)
    const label = happyWan && kind === 'image' ? '图' : STUDIO_VIDEO_REFERENCE_TYPES[kind].label
    return { label: `@${label}${number}`, name: getSourceLabel(source), source, kind, number }
  }) : []
  let referenceError = ''
  for (const item of items) {
    const error = getStudioVideoReferenceError(options, item.kind, item.number, item.source, resolution)
    if (error) {
      referenceError = `${item.label.slice(1)}：${error}`
      break
    }
  }
  const firstFrame = options.first && !usingReferences ? first : undefined
  const lastFrame = options.last && firstFrame ? last : undefined
  const mentions = usingReferences ? items : [
    ...(firstFrame ? [{ label: '@首帧', name: getSourceLabel(firstFrame) }] : []),
    ...(lastFrame ? [{ label: '@尾帧', name: getSourceLabel(lastFrame) }] : []),
  ]
  const motion = options.referenceMode === 'motion'
  const firstReference = options.referenceMode === 'first_frame'
  const secondsOptions = getStudioVideoSeconds(options, items.length > 0)
  const seconds = secondsOptions.includes(secondsChoice) ? secondsChoice : (secondsOptions[0] ?? secondsChoice)
  const ratios = options.family === 'omni' && seconds > 10 ? ['9:16'] : options.ratios.filter((value) =>
    value !== 'adaptive' || !happyWan || currentReferences.video?.length,
  )
  const ratio = ratios.includes(ratioChoice) ? ratioChoice : (ratios[0] ?? ratioChoice)
  const muse = options.family === 'muse' ? getMuseMediaRules(resolution, ratio, prompt, currentReferences) : undefined
  if (muse?.error) referenceError ||= muse.error
  const updateFrame = (source: StudioVideoReferenceSource | undefined, setFrame: (source?: StudioVideoReferenceSource) => void) => {
    const error = source === undefined ? '' : getStudioVideoImageSourceError(options, source)
    setMediaError(error)
    if (error) return false
    setFrame(source)
    return true
  }
  const uploadReferences = (files: File[]) => {
    const next = [...references]
    const counts = { image: currentReferences.image?.length ?? 0, video: currentReferences.video?.length ?? 0, audio: currentReferences.audio?.length ?? 0 }
    let error = ''
    for (const file of files) {
      const kind = getStudioVideoReferenceKind(file)
      if (!kind) {
        error ||= `${file.name}：请选择支持格式的图片、视频或音频文件`
        continue
      }
      const fileError = getStudioVideoReferenceError(options, kind, counts[kind] + 1, file, resolution)
      if (fileError) {
        error ||= `${file.name}：${fileError}`
        continue
      }
      next.push({ kind, source: file })
      counts[kind] += 1
    }
    setReferences(next)
    setMediaError(error)
  }
  const klingReferences = items.length > 0 && options.family === 'kling' && Boolean(options.referenceSeconds)
  const happyWanMediaError = happyWan ? getHappyWanMediaError(happyWanTaskType, currentReferences, ratio) : ''
  const cannotSubmit = !prompt.trim() || submitting || Boolean(referenceError || happyWanMediaError)
    || (options.needsFirst && !firstFrame && !currentReferences.image?.length)
    || (motion && (!currentReferences.image?.length || !currentReferences.video?.length))
  const supportedReferences = referenceKinds.map((kind) => {
    const limit = options.referenceLimits[kind]
    return `${STUDIO_VIDEO_REFERENCE_TYPES[kind].label}${Number.isFinite(limit) ? `（最多 ${limit} 个）` : ''}`
  }).join('、')
  const referenceHint = motion ? '添加一张角色图片和一段 2.5–13 秒的 MP4 或 WebM 动作视频'
    : muse ? `参考图最多 20 张（PNG、JPG、WebP，每张 ≤ 20 MB），视频和音频各最多 5 段（每段 ≤ 40 MB），合计最多 ${muse.limit} 份。视频用 ${resolution === '1080p' ? 'MP4 或 MOV' : 'MP4、MOV 或 WebM'}，每段至少 4 秒，总时长不超过 30 秒。支持公网 HTTPS 直链。`
      : firstReference ? `添加一张图片作为首帧${options.needsFirst ? '（必填）' : ''}`
        : happyWan ? `${supportedReferences}。视频须为 2–45 秒的 MP4 或 MOV。${happyWanTaskType === 'extend' ? '时长为新增片段的秒数。' : ''}`
          : `当前模型支持${supportedReferences}`

  return (
    <>
      <div className={SETTINGS_SCROLL}>
        <div className="grid items-start gap-2 lg:grid-cols-[minmax(0,1fr)_auto]">
          {modelPicker}
          <div className="flex flex-wrap items-end gap-2">
            {happyWan && <div role="group" aria-label="任务模式" className="w-24">
              <span className="mb-0.5 block text-xs text-gray-500 dark:text-gray-400">任务模式</span>
              <Select value={happyWanTaskType} options={HAPPYWAN_TASK_TYPES.map((value) => ({ value, label: HAPPYWAN_TASK_LABELS[value] }))}
                onChange={(value) => {
                  const taskType = HAPPYWAN_TASK_TYPES.find((item) => item === value)
                  if (!taskType) return
                  setHappyWanTaskType(taskType)
                  if (taskType === 'edit' || taskType === 'extend') setFrameMode(false)
                  setMediaError('')
                }} className={`${FIELD} h-8`} menuInViewport />
            </div>}
            {[
              ...(motion ? [] : [
                { label: '时长', value: seconds, options: secondsOptions.map((value) => ({ value, label: `${value} 秒` })), change: (value: string | number) => setSeconds(Number(value)) },
                { label: '画幅', value: ratio, options: ratios.map((value) => ({ value, label: value === 'adaptive' ? '自适应' : value })), change: (value: string | number) => setRatio(String(value)) },
              ]),
              { label: '分辨率', value: resolution, options: options.resolutions.map((value) => ({ value, label: value || '自动' })), change: (value: string | number) => setResolution({ keyId: key.id, model: config.model, value: String(value) }) },
            ].map((field) => (
              <div key={field.label} role="group" aria-label={field.label} className={field.label === '分辨率' ? 'w-24' : 'w-[4.75rem]'}>
                <span className="mb-0.5 block text-xs text-gray-500 dark:text-gray-400">{field.label}</span>
                <Select value={field.value} options={field.options} onChange={field.change} disabled={field.options.length === 1} className={`${FIELD} h-8`} menuInViewport />
              </div>
            ))}
            {options.audio && <label className="flex h-8 items-center gap-1.5 text-xs"><input type="checkbox" checked={audio || klingReferences} disabled={klingReferences} onChange={(event) => setAudio(event.target.checked)} />生成声音</label>}
          </div>
        </div>
        {syncButton}
        {options.last && !videoRequired && <div role="group" aria-label="视频素材模式" className="inline-flex rounded-lg bg-gray-100 p-0.5 text-xs font-medium dark:bg-white/[0.06]">
          {['参考素材', '首尾帧'].map((label, index) => (
            <button key={label} type="button" aria-pressed={frameMode === Boolean(index)} onClick={() => { setFrameMode(Boolean(index)); setMediaError('') }}
              className={`rounded-md px-2 py-1 ${frameMode === Boolean(index) ? 'bg-white text-blue-600 shadow-sm dark:bg-gray-800 dark:text-blue-400' : 'text-gray-500 dark:text-gray-400'}`}>{label}</button>
          ))}
        </div>}
        {usingReferences ? (
          <VideoReferenceUpload items={items} hint={referenceHint} kinds={referenceKinds} onAdd={uploadReferences}
            accept={muse ? `image/png,image/jpeg,image/webp,video/mp4,video/quicktime,.mp4,.mov,${resolution === '720p' ? 'video/webm,.webm,' : ''}${STUDIO_VIDEO_REFERENCE_TYPES.audio.accept}` : undefined}
            onAddLink={(kind, link) => {
              const error = getStudioVideoReferenceError(options, kind, (currentReferences[kind]?.length ?? 0) + 1, link, resolution)
              setMediaError(error)
              if (error) return false
              setReferences((current) => [...current, { kind, source: link }])
              return true
            }}
            onRemove={(index) => {
              const item = items[index]
              setReferences(references.filter((_, position) => position !== index))
              setPrompt((value) => removeStudioVideoMention(value, item.kind, item.number))
              setMediaError('')
            }} />
        ) : options.first && (
          <div className="grid gap-2 sm:grid-cols-2">
            <FrameUpload label={options.needsFirst ? '首帧（必填）' : '首帧'} source={firstFrame}
              onChange={(source) => updateFrame(source, (next) => {
                setFirst(next)
                if (!next) {
                  setLast(undefined)
                  setPrompt((value) => value.replace(/[@＠](?:首帧|尾帧)/g, ''))
                }
              })} />
            {options.last && firstFrame && <FrameUpload label="尾帧" source={lastFrame} onChange={(source) => updateFrame(source, (next) => {
              setLast(next)
              if (!next) setPrompt((value) => value.replace(/[@＠]尾帧/g, ''))
            })} />}
            {options.last && !firstFrame && <div className="flex items-center rounded-lg border border-dashed border-gray-200 px-2 py-1 text-xs text-gray-500 dark:border-white/[0.10]">添加首帧后可添加尾帧</div>}
          </div>
        )}
      </div>
      <form className="shrink-0 space-y-1 border-t border-gray-100 p-2 dark:border-white/[0.08] sm:px-3" onSubmit={(event) => {
        event.preventDefault()
        if (cannotSubmit) return
        try {
          formatStudioVideoPrompt(prompt, currentReferences, firstFrame, lastFrame, firstReference, happyWan)
        } catch (error) {
          setMediaError(error instanceof Error ? error.message : String(error))
          return
        }
        setMediaError('')
        submit(key, { model: config.model, groupId: key.groupId, prompt, seconds, ratio, resolution, audio: options.audio && (audio || klingReferences), first: firstFrame, last: lastFrame, references: currentReferences, ...(happyWan ? { happyWanTaskType } : {}) })
      }}>
        {(mediaError || referenceError || happyWanMediaError) && <p role="alert" className="break-words text-sm text-red-500">{mediaError || referenceError || happyWanMediaError}</p>}
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <VideoPromptInput value={prompt} onChange={(value) => { setPrompt(value); setMediaError('') }} mentions={mentions} className={`${FIELD} block min-h-9 max-h-[20dvh] resize-y py-1.5 supports-[field-sizing:content]:resize-none [field-sizing:content]`} />
          </div>
          <button type="submit" disabled={cannotSubmit}
            className="h-9 shrink-0 rounded-lg bg-blue-600 px-3 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45">{submitting ? '正在提交…' : '生成视频'}</button>
        </div>
      </form>
    </>
  )
}

function VideoTaskCard({ task, onRetry, onDelete }: {
  task: ReturnType<typeof useStudioVideoTasks>['tasks'][number]
  onRetry: () => void
  onDelete: () => void
}) {
  const [actionError, setActionError] = useState('')
  const [copied, setCopied] = useState(false)
  const deleteTooltip = useTooltip()
  const id = task.remoteId
  const blob = task.blob
  const fileName = `${id ?? 'video'}.${task.blob?.type === 'video/webm' ? 'webm' : 'mp4'}`
  return (
    <article className="min-w-0 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-white/[0.08] dark:bg-gray-900">
      {task.url ? (
        <video key={task.url} src={task.url} controls playsInline preload="metadata" className="aspect-video w-full bg-black object-contain" aria-label="生成的视频"
          onError={() => setActionError('视频播放失败，可重新读取成片')} />
      ) : (
        <div className="grid aspect-video place-content-center gap-2 bg-gray-50 px-5 text-center dark:bg-white/[0.04]">
          <p role="status" className="text-sm text-gray-500 dark:text-gray-400">{STATUS_LABELS[task.status]}{task.progress != null && task.status === 'running' ? ` ${Math.round(task.progress)}%` : ''}</p>
          {task.progress != null && task.status === 'running' && <progress max={100} value={task.progress} aria-label="生成进度" className="mx-auto h-1.5 w-28 accent-blue-500" />}
          {task.error && <p className="line-clamp-4 break-words text-xs text-red-500">{task.error}</p>}
        </div>
      )}
      <div className="space-y-1.5 p-3">
        <div className="flex items-start justify-end gap-2">
          {task.prompt && <p className="min-w-0 flex-1 line-clamp-2 break-words text-sm text-gray-800 dark:text-gray-100">{task.prompt}</p>}
          <span className="relative inline-flex shrink-0" {...deleteTooltip.handlers}>
            <button type="button" aria-label="删除任务" onClick={onDelete}
              className="rounded-md p-1.5 text-gray-400 transition hover:bg-red-500/[0.1] hover:text-red-600 dark:hover:bg-red-500/[0.16] dark:hover:text-red-400">
              <TrashIcon className="h-4 w-4" />
            </button>
            <ViewportTooltip visible={deleteTooltip.visible} className="whitespace-nowrap">删除任务</ViewportTooltip>
          </span>
        </div>
        {task.model && <p className="truncate text-xs text-gray-500">{task.model}</p>}
        {id && <div className="flex flex-wrap items-center justify-between gap-2">
          <button type="button" aria-label="复制任务 ID" className="min-w-0 max-w-full truncate font-mono text-xs text-gray-500 hover:text-blue-600" onClick={async () => {
            try {
              await navigator.clipboard.writeText(id)
              setCopied(true)
            } catch {
              setActionError('复制失败，请手动选择任务 ID')
            }
          }}>{copied ? '已复制任务 ID' : id}</button>
          {blob && <button type="button" className={SECONDARY} onClick={() => {
            void saveFile(blob, fileName).catch((error: unknown) => setActionError(error instanceof Error ? error.message : '下载失败'))
          }}>下载视频</button>}
          {!task.blob && task.url && <a href={task.url} target="_blank" rel="noreferrer" className={SECONDARY}>打开成片</a>}
          {task.status === 'completed' && !task.url && <button type="button" className={SECONDARY} onClick={onRetry}>读取成片</button>}
          {(task.status === 'paused' || (task.status === 'completed' && actionError)) && <button type="button" className={SECONDARY} onClick={() => { setActionError(''); onRetry() }}>继续查询</button>}
        </div>}
        {actionError && <p role="alert" className="text-xs text-red-500">{actionError}</p>}
      </div>
    </article>
  )
}

export default function StudioVideoWorkspace({ active, ready, privacyStartedAt, composerEpoch, config, onSync }: {
  active: boolean
  ready: boolean
  privacyStartedAt?: number
  composerEpoch: number
  config: ReturnType<typeof useStudioVideoConfig>
  onSync: () => void
}) {
  const { tasks, submit, retry, remove, storageError } = useStudioVideoTasks(config.keys, ready)
  const visibleTasks = tasks.filter((task) => privacyStartedAt == null || task.createdAt >= privacyStartedAt)
  const setConfirmDialog = useStore((state) => state.setConfirmDialog)
  const showToast = useStore((state) => state.showToast)
  const composerRef = useRef<HTMLElement>(null)
  const [composerHeight, setComposerHeight] = useState(0)

  useEffect(() => {
    const composer = composerRef.current
    if (!active || !composer) return
    const measure = () => setComposerHeight(composer.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(composer)
    return () => observer.disconnect()
  }, [active])

  return (
    <>
      <main hidden={!active} className="safe-area-x mx-auto max-w-7xl pt-4"
        style={{ paddingBottom: `calc(${composerHeight}px + 3rem + var(--safe-area-bottom))` }}>
        {storageError && <p role="alert" className="mb-3 text-center text-sm text-red-500">{storageError}</p>}
        {active && (visibleTasks.length ? (
          <section aria-label="视频任务" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleTasks.map((task) => (
              <VideoTaskCard key={task.localId} task={task} onRetry={() => retry(task)} onDelete={() => {
                setConfirmDialog({
                  title: '删除任务',
                  message: '确定要删除这个视频任务的本地记录吗？',
                  action: () => {
                    if (remove(task.localId)) showToast('任务已删除', 'success')
                    else showToast('删除失败，请重试', 'error')
                  },
                })
              }} />
            ))}
          </section>
        ) : config.model && <p className="py-12 text-center text-sm text-gray-400">生成的视频会显示在这里</p>)}
      </main>
      <div hidden={!active} className="safe-area-x fixed bottom-[max(1rem,var(--safe-area-bottom))] left-[calc((100%-var(--page-scrollbar-width))/2)] z-30 w-[calc(100%-var(--page-scrollbar-width))] max-w-4xl -translate-x-1/2 sm:bottom-[max(1.5rem,var(--safe-area-bottom))]">
        <section ref={composerRef} aria-label="视频输入" className="flex max-h-[52dvh] flex-col rounded-2xl border border-white/50 bg-white/75 text-gray-700 shadow-[0_8px_30px_rgb(0,0,0,0.08)] ring-1 ring-black/5 backdrop-blur-2xl dark:border-white/[0.08] dark:bg-gray-900/75 dark:text-gray-200 dark:shadow-[0_8px_30px_rgb(0,0,0,0.3)] dark:ring-white/10 sm:max-h-[min(65dvh,calc(100dvh-var(--header-height)-3rem))]">
          {config.keys.length ? (
            <VideoComposer key={composerEpoch} config={config} submit={submit} onSync={onSync} submitting={tasks.some((task) => task.status === 'submitting')} />
          ) : (
            <div className={`${SETTINGS_SCROLL} text-center`}>
              <h2 className="text-sm font-medium">暂无可用视频分组</h2>
              <p className="text-sm text-gray-500">在主站创建绑定 Muse、Kling、Google Veo 等视频分组的 API Key，即可生成视频。</p>
              <div className="flex justify-center gap-4 pt-1">
                <a href="/keys" target="_blank" rel="noreferrer" className={SECONDARY}>管理主站 API Key</a>
                <button type="button" onClick={onSync} className={SECONDARY}>重新同步</button>
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
