import { useCallback, useEffect, useRef, useState } from 'react'
import type { EligibleSub2APIStudioKey } from '../lib/sub2apiStudio'
import { createStudioVideo, loadStudioVideoContent, queryStudioVideo, StudioVideoHttpError, type StudioVideoInput } from '../lib/studioVideoApi'
import { loadStudioVideoRecoveries, saveStudioVideoRecovery, STUDIO_VIDEO_TASKS_CLEARED, type StudioVideoRecovery } from '../lib/studioVideoRecovery'

interface VideoTask {
  localId: number
  keyId: number
  createdAt: number
  remoteId?: string
  model: string
  prompt: string
  status: 'submitting' | 'queued' | 'running' | 'unknown' | 'loading' | 'completed' | 'failed' | 'paused'
  progress?: number
  error?: string
  url?: string
  blob?: Blob
}

const POLL_INTERVAL = 10_000
const POLL_TIMEOUT = 30 * 60_000

function persistRecovery(record: StudioVideoRecovery, reportError: (message: string) => void) {
  try {
    saveStudioVideoRecovery(record)
  } catch (error) {
    console.warn('保存视频任务恢复信息失败', error)
    reportError('无法保存视频任务。请复制任务 ID，以便重新打开后查询。')
  }
}

export function useStudioVideoTasks(keys: EligibleSub2APIStudioKey[], ready: boolean) {
  const [tasks, setTasks] = useState<VideoTask[]>([])
  const active = useRef(new Map<number, AbortController>())
  const lookup = useRef(new Set<string>())
  const urls = useRef(new Set<string>())
  const nextId = useRef(0)
  const submitting = useRef(false)
  const [storageError, setStorageError] = useState('')

  useEffect(() => {
    const reset = () => {
      for (const controller of active.current.values()) controller.abort()
      active.current.clear()
      lookup.current.clear()
      submitting.current = false
      for (const url of urls.current) URL.revokeObjectURL(url)
      urls.current.clear()
    }
    const onClear = () => {
      reset()
      setTasks([])
      setStorageError('')
    }
    window.addEventListener(STUDIO_VIDEO_TASKS_CLEARED, onClear)
    return () => {
      window.removeEventListener(STUDIO_VIDEO_TASKS_CLEARED, onClear)
      reset()
    }
  }, [])

  const update = (localId: number, patch: Partial<VideoTask>) => {
    setTasks((previous) => previous.map((task) => task.localId === localId ? { ...task, ...patch } : task))
  }

  const run = useCallback(async (task: VideoTask, key: string, input?: StudioVideoInput) => {
    if (active.current.has(task.localId)) return
    const controller = new AbortController()
    active.current.set(task.localId, controller)
    const { signal } = controller
    let id = task.remoteId
    try {
      if (input) {
        try {
          id = await createStudioVideo(key, input, signal)
          signal.throwIfAborted()
          lookup.current.add(`${task.keyId}:${id}`)
          persistRecovery({ ...task, remoteId: id }, setStorageError)
          update(task.localId, { remoteId: id, status: 'queued' })
        } finally {
          if (active.current.get(task.localId) === controller) submitting.current = false
        }
      }
      if (!id) return

      const deadline = Date.now() + POLL_TIMEOUT
      let lastQueryError = ''
      while (!signal.aborted && Date.now() < deadline) {
        const result = await queryStudioVideo(key, id, signal).catch((error: unknown) => {
          if (signal.aborted) throw error
          if (!(error instanceof TypeError) && !(error instanceof DOMException && error.name === 'TimeoutError') &&
            !(error instanceof StudioVideoHttpError && (error.status === 408 || error.status === 429 || error.status >= 500))) throw error
          lastQueryError = error instanceof Error ? error.message : String(error)
          return null
        })
        signal.throwIfAborted()
        if (result) {
          lastQueryError = ''
          const model = result.model || task.model
          if (result.status === 'failed') {
            const error = result.error || '视频生成失败'
            persistRecovery({ ...task, remoteId: id, model, outcome: 'failed', error }, setStorageError)
            update(task.localId, { model, status: 'failed', error })
            return
          }
          if (result.status === 'completed') {
            update(task.localId, { model, status: 'loading', progress: 100 })
            try {
              const blob = await loadStudioVideoContent(key, id, signal)
              signal.throwIfAborted()
              const url = URL.createObjectURL(blob)
              urls.current.add(url)
              update(task.localId, { url, blob, status: 'completed' })
              persistRecovery({ ...task, remoteId: id, model, outcome: 'completed' }, setStorageError)
            } catch (error) {
              signal.throwIfAborted()
              if (!result.directUrl) throw error
              update(task.localId, { url: result.directUrl, status: 'completed' })
              persistRecovery({ ...task, remoteId: id, model, outcome: 'completed' }, setStorageError)
            }
            return
          }
          const status = result.status === 'in_progress' ? 'running' : result.status === 'queued' ? 'queued' : 'unknown'
          update(task.localId, { model, status, progress: result.progress })
        }
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(() => {
            signal.removeEventListener('abort', cancel)
            resolve()
          }, POLL_INTERVAL)
          function cancel() {
            window.clearTimeout(timer)
            resolve()
          }
          signal.addEventListener('abort', cancel, { once: true })
        })
      }
      signal.throwIfAborted()
      update(task.localId, { status: 'paused', error: lastQueryError || '本次查询已超时，可继续查询原任务' })
    } catch (error) {
      if (!signal.aborted) {
        const message = error instanceof Error ? error.message : String(error)
        update(task.localId, { status: id ? 'paused' : 'failed', error: !id && (error instanceof TypeError || error instanceof DOMException || (error instanceof StudioVideoHttpError && (error.status >= 500 || error.status === 409 || error.status === 200)))
          ? `${message}。提交状态待确认，请在主站核对任务。` : message })
      }
    } finally {
      if (active.current.get(task.localId) === controller) active.current.delete(task.localId)
    }
  }, [])

  useEffect(() => {
    if (!ready || !keys.length) return
    const byId = new Map(keys.map((key) => [key.id, key.key]))
    let records: StudioVideoRecovery[]
    try {
      records = loadStudioVideoRecoveries(new Set(byId.keys()))
    } catch (error) {
      console.warn('读取视频任务恢复信息失败', error)
      setStorageError('无法读取已保存的视频任务，可使用任务 ID 查询。')
      return
    }
    for (const record of records) {
      const key = byId.get(record.keyId)
      const identity = `${record.keyId}:${record.remoteId}`
      if (!key || lookup.current.has(identity)) continue
      lookup.current.add(identity)
      const task: VideoTask = { ...record, localId: ++nextId.current, status: record.outcome ?? 'queued' }
      setTasks((previous) => [task, ...previous.filter((item) => item.keyId !== task.keyId || item.remoteId !== task.remoteId)])
      if (!record.outcome) void run(task, key)
    }
  }, [keys, ready, run])

  return {
    tasks: tasks.filter((task) => keys.some((key) => key.id === task.keyId)),
    storageError,
    submit: (key: EligibleSub2APIStudioKey, input: StudioVideoInput) => {
      if (submitting.current) return
      submitting.current = true
      const task: VideoTask = { localId: ++nextId.current, keyId: key.id, createdAt: Date.now(), model: input.model, prompt: input.prompt.trim(), status: 'submitting' }
      setTasks((previous) => [task, ...previous])
      void run(task, key.key, input)
    },
    resume: (key: EligibleSub2APIStudioKey, remoteId: string) => {
      const identity = `${key.id}:${remoteId}`
      if (lookup.current.has(identity)) return
      lookup.current.add(identity)
      const task: VideoTask = { localId: ++nextId.current, createdAt: Date.now(), keyId: key.id, remoteId, model: '', prompt: '', status: 'queued' }
      setTasks((previous) => [task, ...previous])
      persistRecovery({ ...task, remoteId }, setStorageError)
      void run(task, key.key)
    },
    retry: (task: VideoTask) => {
      const key = keys.find((item) => item.id === task.keyId)?.key
      if (!key || !task.remoteId || active.current.has(task.localId)) return
      if (task.blob && task.url && urls.current.delete(task.url)) URL.revokeObjectURL(task.url)
      update(task.localId, { status: 'queued', error: undefined, url: undefined, blob: undefined })
      void run(task, key)
    },
  }
}
