import { useEffect, useState } from 'react'
import type { useStudioVideoConfig } from '../hooks/useStudioVideoConfig'
import { useStudioVideoTasks } from '../hooks/useStudioVideoTasks'
import { saveFile } from '../lib/saveFile'
import { getStudioVideoModel, isStudioVideoFrame, isStudioVideoTaskId, VIDEO_FRAME_TYPES } from '../lib/studioVideoApi'
import Select from './Select'
import StudioGroupModelPicker from './StudioGroupModelPicker'

const FIELD = 'w-full rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-700 dark:border-white/[0.08] dark:bg-white/[0.05] dark:text-gray-200'
const SECONDARY = 'text-sm font-medium text-blue-600 hover:underline dark:text-blue-400'
const STATUS_LABELS = { submitting: '正在提交', queued: '等待生成', running: '生成中', unknown: '正在确认任务状态', loading: '正在读取成片', completed: '已完成', failed: '生成失败', paused: '查询暂停' }

function FrameUpload({ label, file, onChange }: { label: string; file?: File; onChange: (file?: File) => void }) {
  const [preview, setPreview] = useState('')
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
    <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-dashed border-gray-300 px-3 py-2 dark:border-white/[0.14]">
      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded focus-within:outline focus-within:outline-2 focus-within:outline-blue-500">
        {file && preview && <img src={preview} alt="" className="h-9 w-12 shrink-0 rounded object-cover" />}
        <span className="min-w-0">
          <span className="block text-sm font-medium">{label}</span>
          <span className="block truncate text-xs text-gray-500">{file?.name ?? '上传图片'}</span>
        </span>
        <input type="file" aria-label={label} accept={VIDEO_FRAME_TYPES} className="sr-only" onChange={(event) => {
          const next = event.currentTarget.files?.[0]
          if (next) onChange(next)
          event.currentTarget.value = ''
        }} />
      </label>
      {file && <button type="button" onClick={() => onChange()} className={SECONDARY}>移除</button>}
    </div>
  )
}

function VideoComposer({ config, submit, submitting }: {
  config: ReturnType<typeof useStudioVideoConfig>
  submit: ReturnType<typeof useStudioVideoTasks>['submit']
  submitting: boolean
}) {
  const options = getStudioVideoModel(config.model)
  const [prompt, setPrompt] = useState('')
  const [secondsChoice, setSeconds] = useState(5)
  const [ratioChoice, setRatio] = useState('16:9')
  const [resolutionChoice, setResolution] = useState('720p')
  const [audio, setAudio] = useState(false)
  const [first, setFirst] = useState<File>()
  const [last, setLast] = useState<File>()
  const [frameError, setFrameError] = useState('')
  const key = config.selectedKey
  if (!options || !key) return null

  const seconds = options.seconds.includes(secondsChoice) ? secondsChoice : options.seconds[0]
  const ratios = options.family === 'omni' && seconds > 10 ? ['9:16'] : options.ratios
  const ratio = ratios.includes(ratioChoice) ? ratioChoice : ratios[0]
  const resolution = options.resolutions.includes(resolutionChoice) ? resolutionChoice : options.resolutions[0]
  const upload = (file: File | undefined, setFrame: (file?: File) => void) => {
    if (file && !isStudioVideoFrame(file)) {
      setFrameError('请上传不超过 20 MB 的 PNG、JPEG、WebP 或 GIF 图片')
      return
    }
    setFrameError('')
    setFrame(file)
  }

  return (
    <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault()
      if (!prompt.trim() || submitting || (options.needsFirst && !first)) return
      submit(key, { model: config.model, prompt, seconds, ratio, resolution, audio: options.audio && audio, first, last: options.last ? last : undefined })
    }}>
      <textarea aria-label="视频提示词" placeholder="描述主体、动作和镜头…" rows={3} required value={prompt}
        onChange={(event) => setPrompt(event.target.value)} className={`${FIELD} resize-y py-2.5`} />
      <div className="grid grid-cols-2 gap-3">
        <FrameUpload label={options.family === 'omni' ? '参考图' : options.needsFirst ? '首帧（必填）' : '首帧'} file={first}
          onChange={(file) => upload(file, (next) => { setFirst(next); if (!next) setLast(undefined) })} />
        {options.last && first && <FrameUpload label="尾帧" file={last} onChange={(file) => upload(file, setLast)} />}
        {options.last && !first && <div className="flex items-center rounded-xl border border-dashed border-gray-200 px-3 text-xs text-gray-500 dark:border-white/[0.10]">上传首帧后可添加尾帧</div>}
      </div>
      {frameError && <p role="alert" className="text-sm text-red-500">{frameError}</p>}
      <div className="flex flex-wrap items-end gap-2 sm:gap-3">
        {[
          { label: '时长', value: seconds, options: options.seconds.map((value) => ({ value, label: `${value} 秒` })), change: (value: string | number) => setSeconds(Number(value)) },
          { label: '画幅', value: ratio, options: ratios.map((value) => ({ value, label: value === 'adaptive' ? '自适应' : value })), change: (value: string | number) => setRatio(String(value)) },
          { label: '分辨率', value: resolution, options: options.resolutions.map((value) => ({ value, label: value })), change: (value: string | number) => setResolution(String(value)) },
        ].map((field) => (
          <div key={field.label} role="group" aria-label={field.label} className="min-w-[5.25rem] flex-1 sm:max-w-32">
            <span className="mb-1 block text-xs text-gray-500">{field.label}</span>
            <Select value={field.value} options={field.options} onChange={field.change} disabled={field.options.length === 1} className={`${FIELD} h-9`} />
          </div>
        ))}
        {options.audio && <label className="flex h-9 items-center gap-2 px-1 text-sm"><input type="checkbox" checked={audio} onChange={(event) => setAudio(event.target.checked)} />生成声音</label>}
        <button type="submit" disabled={!prompt.trim() || submitting || (options.needsFirst && !first)}
          className="ml-auto h-9 rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45">{submitting ? '正在提交…' : '生成视频'}</button>
      </div>
    </form>
  )
}

function VideoTaskCard({ task, onRetry }: { task: ReturnType<typeof useStudioVideoTasks>['tasks'][number]; onRetry: () => void }) {
  const [actionError, setActionError] = useState('')
  const [copied, setCopied] = useState(false)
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
      <div className="space-y-2 p-3">
        {task.prompt && <p className="line-clamp-2 break-words text-sm text-gray-800 dark:text-gray-100">{task.prompt}</p>}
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
  const { tasks, submit, resume, retry, storageError } = useStudioVideoTasks(config.keys, ready)
  const visibleTasks = tasks.filter((task) => privacyStartedAt == null || task.createdAt >= privacyStartedAt)
  const [resumeId, setResumeId] = useState('')
  const taskId = resumeId.trim()
  const canResume = Boolean(config.selectedKey && isStudioVideoTaskId(taskId))
  return (
    <main hidden={!active} className="safe-area-x mx-auto max-w-7xl px-3 pb-12 pt-4 sm:px-6">
      <section className="mx-auto mb-6 max-w-4xl space-y-4 rounded-2xl border border-gray-200 bg-white p-3 text-gray-700 shadow-sm dark:border-white/[0.08] dark:bg-gray-900 dark:text-gray-200 sm:p-4">
        {config.keys.length ? (
          <>
            <StudioGroupModelPicker label="视频" {...config} />
            <VideoComposer key={composerEpoch} config={config} submit={submit} submitting={tasks.some((task) => task.status === 'submitting')} />
            <div className="flex flex-wrap items-start justify-between gap-3 border-t border-gray-100 pt-3 dark:border-white/[0.08]">
              <details className="text-xs text-gray-500 dark:text-gray-400">
                <summary className="cursor-pointer">查询已有任务</summary>
                <form className="mt-2 flex flex-wrap gap-2" onSubmit={(event) => {
                  event.preventDefault()
                  if (config.selectedKey && canResume) {
                    resume(config.selectedKey, taskId)
                    setResumeId('')
                  }
                }}>
                  <input aria-label="视频任务 ID" placeholder="video_…" value={resumeId} onChange={(event) => setResumeId(event.target.value)} className={`${FIELD} h-9 max-w-64`} />
                  <button type="submit" className={`${SECONDARY} disabled:opacity-50`} disabled={!canResume}>查询</button>
                  <p className="w-full">请选择提交任务时使用的分组和 Key。</p>
                </form>
              </details>
              {config.error && <button type="button" onClick={onSync} className={SECONDARY}>重新同步</button>}
            </div>
          </>
        ) : (
          <div className="space-y-2 py-3 text-center">
            <h2 className="text-sm font-medium">暂无可用视频分组</h2>
            <p className="text-sm text-gray-500">在主站创建绑定 Kling、Google Veo 或 Seedance 视频分组的 API Key，即可生成视频。</p>
            <div className="flex justify-center gap-4 pt-1">
              <a href="/keys" target="_blank" rel="noreferrer" className={SECONDARY}>管理主站 API Key</a>
              <button type="button" onClick={onSync} className={SECONDARY}>重新同步</button>
            </div>
          </div>
        )}
      </section>
      {storageError && <p role="alert" className="mb-3 text-center text-sm text-red-500">{storageError}</p>}
      {active && (visibleTasks.length ? (
        <section aria-label="视频任务" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleTasks.map((task) => (
            <VideoTaskCard key={task.localId} task={task} onRetry={() => retry(task)} />
          ))}
        </section>
      ) : config.model && <p className="py-12 text-center text-sm text-gray-400">生成的视频会显示在这里</p>)}
    </main>
  )
}
