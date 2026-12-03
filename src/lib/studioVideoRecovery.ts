import { isStudioVideoTaskId } from './studioVideoApi'

const PREFIX = 'gpt-image-playground:video-task:'
export const STUDIO_VIDEO_TASKS_CLEARED = 'studio-video-tasks-cleared'

export interface StudioVideoRecovery {
  keyId: number
  remoteId: string
  createdAt: number
  model: string
  prompt: string
  outcome?: 'completed' | 'failed'
  error?: string
}

function storageKey(keyId: number, remoteId: string) {
  return `${PREFIX}${keyId}:${remoteId}`
}

export function saveStudioVideoRecovery(task: StudioVideoRecovery) {
  const { keyId, remoteId, createdAt, model, prompt, outcome, error } = task
  localStorage.setItem(storageKey(keyId, remoteId), JSON.stringify({ keyId, remoteId, createdAt, model, prompt, outcome, error }))
}

export function removeStudioVideoRecovery(keyId: number, remoteId: string) {
  localStorage.removeItem(storageKey(keyId, remoteId))
}

export function clearStudioVideoRecoveries() {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PREFIX)) localStorage.removeItem(key)
  }
  window.dispatchEvent(new Event(STUDIO_VIDEO_TASKS_CLEARED))
}

export function loadStudioVideoRecoveries(keyIds: Set<number>) {
  const tasks: StudioVideoRecovery[] = []
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(PREFIX)) continue
    const keyId = Number(key.slice(PREFIX.length).split(':', 1)[0])
    if (!keyIds.has(keyId)) continue
    let task: Partial<StudioVideoRecovery> | null
    try {
      task = JSON.parse(localStorage.getItem(key) ?? 'null')
    } catch {
      continue
    }
    if (task?.keyId !== keyId || typeof task.remoteId !== 'string' || !isStudioVideoTaskId(task.remoteId) || key !== storageKey(keyId, task.remoteId) ||
      typeof task.createdAt !== 'number' || !Number.isFinite(task.createdAt) || typeof task.model !== 'string' || typeof task.prompt !== 'string') continue
    const outcome = task.outcome === 'completed' || task.outcome === 'failed' ? task.outcome : undefined
    const error = outcome === 'failed' && typeof task.error === 'string' ? task.error : undefined
    tasks.push({ keyId, remoteId: task.remoteId, createdAt: task.createdAt, model: task.model, prompt: task.prompt, outcome, error })
  }
  return tasks.sort((a, b) => a.createdAt - b.createdAt)
}
