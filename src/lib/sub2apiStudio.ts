import type { ApiProfile, AppSettings } from '../types'
import { DEFAULT_API_TIMEOUT, normalizeSettings } from './apiProfiles'
import { readRuntimeEnv } from './runtimeEnv'

const STUDIO_PROFILE_PREFIX = 'sub2api-studio-key-'
const STUDIO_AGENT_PROFILE_PREFIX = 'sub2api-studio-agent-'
const STUDIO_EMPTY_PROFILE_ID = 'sub2api-studio-empty'
const API_KEY_PAGE_SIZE = 100

export const SUB2API_STUDIO_MODE = readRuntimeEnv(import.meta.env.VITE_SUB2API_STUDIO_MODE) === 'true'

export interface Sub2APIStudioGroup {
  id: number
  name: string
  platform: string
  status: string
  allow_image_generation: boolean
}

export interface Sub2APIStudioKey {
  id: number
  name: string
  key: string
  group_id: number | null
  status: string
  expires_at: string | null
}

export interface EligibleSub2APIStudioKey {
  id: number
  name: string
  key: string
  groupId: number
  groupName: string
  groupPlatform: string
}

export class Sub2APIStudioAuthError extends Error {}

interface Sub2APIApiEnvelope<T> {
  code: number
  message?: string
  data: T
}

export function unwrapSub2APIResponse<T>(payload: T | Sub2APIApiEnvelope<T>): T {
  if (payload && typeof payload === 'object' && 'code' in payload) {
    if (payload.code !== 0) throw new Error(payload.message || '主站接口请求失败')
    return payload.data
  }
  return payload
}

export function isSub2APIStudioProfile(profile: ApiProfile) {
  return profile.id.startsWith(STUDIO_PROFILE_PREFIX)
}

export type StudioAgentStatus = 'loading' | 'ready' | 'empty' | 'error'

type StudioAgentSelection = Pick<EligibleSub2APIStudioKey, 'id' | 'name' | 'key' | 'groupName'> & { models: string[] }

function studioProfileId(keyId: number) {
  return `${STUDIO_PROFILE_PREFIX}${keyId}`
}

function createStudioProfile(
  id: string,
  name: string,
  apiKey: string,
  origin: string,
  platform: string,
): ApiProfile {
  // Gemini 使用原始地址，不拼接 /v1
  const baseUrl = platform === 'gemini'
    ? origin.replace(/\/+$/, '')
    : `${origin.replace(/\/+$/, '')}/v1`

  const providerDraft = {
    baseUrl,
    model: '',
    apiMode: 'images' as const,
    codexCli: false,
    apiProxy: false,
    streamImages: false,
    transparentBackgroundMethod: 'api' as const,
  }

  return {
    id,
    name,
    provider: 'sb2api-async',
    studioGroupPlatform: platform === 'gemini' || platform === 'grok' ? platform : 'openai',
    baseUrl,
    apiKey,
    model: '',
    timeout: DEFAULT_API_TIMEOUT,
    apiMode: 'images',
    codexCli: false,
    apiProxy: false,
    streamImages: false,
    transparentBackgroundMethod: 'api',
    providerDrafts: {
      openai: providerDraft,
      'sb2api-async': providerDraft,
    },
  }
}

export function filterEligibleSub2APIKeys(
  groups: Sub2APIStudioGroup[],
  keys: Sub2APIStudioKey[],
  now = new Date(),
  purpose: 'image' | 'agent' = 'image',
): EligibleSub2APIStudioKey[] {
  const availableGroups = new Map(
    groups
      .filter((group) => (
        group.status === 'active' &&
        (purpose === 'agent'
          ? group.platform === 'openai'
          : group.allow_image_generation && (group.platform === 'openai' || group.platform === 'grok' || group.platform === 'gemini'))
      ))
      .map((group) => [group.id, group]),
  )

  return keys.flatMap((key) => {
    if (key.status !== 'active' || !key.key.trim() || key.group_id == null) return []
    if (key.expires_at) {
      const expiresAt = Date.parse(key.expires_at)
      if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return []
    }
    const group = availableGroups.get(key.group_id)
    if (!group) return []
    return [{
      id: key.id,
      name: key.name,
      key: key.key,
      groupId: group.id,
      groupName: group.name,
      groupPlatform: group.platform,
    }]
  })
}

export function buildSub2APIStudioSettings(
  current: AppSettings,
  keys: EligibleSub2APIStudioKey[],
  origin: string,
  agent?: StudioAgentSelection,
): AppSettings {
  const profiles = keys.map((key) => {
    const id = studioProfileId(key.id)
    const previous = current.profiles.find((profile) => profile.id === id)
    return {
      ...createStudioProfile(id, `${key.name} · ${key.groupName}`, key.key, origin, key.groupPlatform),
      selectedModel: previous?.selectedModel || previous?.model || undefined,
    }
  })
  const studioProfiles = profiles.length
    ? profiles
    : [createStudioProfile(STUDIO_EMPTY_PROFILE_ID, '暂无可用 Key', '', origin, 'openai')]
  const activeProfileId = studioProfiles.some((profile) => profile.id === current.activeProfileId)
    ? current.activeProfileId
    : studioProfiles[0].id
  const agentId = agent ? `${STUDIO_AGENT_PROFILE_PREFIX}${agent.id}` : null
  const textProfile: ApiProfile | undefined = agent && agentId ? {
    ...createStudioProfile(agentId, `${agent.name} · ${agent.groupName}`, agent.key, origin, 'openai'),
    provider: 'openai',
    apiMode: 'responses',
    model: agent.models.join(', '),
    selectedModel: current.profiles.find((profile) => profile.id === agentId)?.selectedModel,
    providerDrafts: undefined,
  } : undefined

  const normalized = normalizeSettings({
    ...current,
    customProviders: [],
    providerOrder: ['openai', 'sb2api-async'],
    profiles: textProfile ? [...studioProfiles, textProfile] : studioProfiles,
    activeProfileId,
    agentApiConfigMode: 'hybrid',
    agentTextProfileId: agentId,
    agentImageProfileId: activeProfileId,
  })

  return {
    ...normalized,
    profiles: normalized.profiles.map((profile) => isSub2APIStudioProfile(profile)
      ? {
        ...profile,
        model: '',
        providerDrafts: {
          ...profile.providerDrafts,
          openai: { ...profile.providerDrafts?.openai, model: '' },
          'sb2api-async': { ...profile.providerDrafts?.['sb2api-async'], model: '' },
        },
      }
      : profile),
  }
}

export function stripSub2APIStudioProfileKeys(settings: AppSettings): AppSettings {
  const isManagedProfile = (profile: ApiProfile) => isSub2APIStudioProfile(profile) || profile.id.startsWith(STUDIO_AGENT_PROFILE_PREFIX)
  return {
    ...settings,
    apiKey: settings.profiles.some((profile) => isManagedProfile(profile) && profile.apiKey === settings.apiKey)
      ? ''
      : settings.apiKey,
    profiles: settings.profiles.map((profile) => (
      isManagedProfile(profile) ? { ...profile, apiKey: '' } : profile
    )),
  }
}

async function fetchStudioJson<T>(path: string, token: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    },
    signal,
  })
  if (response.status === 401 || response.status === 403) {
    throw new Sub2APIStudioAuthError('主站登录状态已失效')
  }
  if (!response.ok) throw new Error(`主站接口请求失败：HTTP ${response.status}`)

  const payload = await response.json() as T | Sub2APIApiEnvelope<T>
  return unwrapSub2APIResponse(payload)
}

export async function loadEligibleSub2APIStudioKeys(signal?: AbortSignal) {
  const token = localStorage.getItem('auth_token')?.trim()
  if (!token) throw new Sub2APIStudioAuthError('请先登录主站')

  const groups = await fetchStudioJson<Sub2APIStudioGroup[]>('/api/v1/groups/available', token, signal)
  const keys: Sub2APIStudioKey[] = []
  let page = 1
  let total = Number.POSITIVE_INFINITY

  while (keys.length < total && page <= 100) {
    const result = await fetchStudioJson<{
      items: Sub2APIStudioKey[]
      total: number
    }>(`/api/v1/keys?page=${page}&page_size=${API_KEY_PAGE_SIZE}`, token, signal)
    const items = Array.isArray(result.items) ? result.items : []
    keys.push(...items)
    total = Number.isFinite(result.total) ? result.total : keys.length
    if (items.length < API_KEY_PAGE_SIZE) break
    page += 1
  }

  const now = new Date()
  return {
    imageKeys: filterEligibleSub2APIKeys(groups, keys, now),
    agentKeys: filterEligibleSub2APIKeys(groups, keys, now, 'agent'),
  }
}

export async function loadStudioModels(baseUrl: string, key: string, signal: AbortSignal): Promise<string[]> {
  const modelsUrl = `${baseUrl.replace(/\/+$/, '').replace(/\/v1(?:beta)?$/, '')}/v1/models`
  const response = await fetch(modelsUrl, {
    headers: { Accept: 'application/json', Authorization: `Bearer ${key}` },
    signal,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const payload = await response.json() as { data?: Array<{ id?: string }> }
  if (!Array.isArray(payload.data)) throw new Error('主站返回了无效的模型列表')
  return [...new Set(payload.data.flatMap((item) => typeof item?.id === 'string' && item.id.trim() ? [item.id.trim()] : []))]
}

export async function loadStudioAgentSelection(keys: EligibleSub2APIStudioKey[], origin: string, imageKeys: EligibleSub2APIStudioKey[], signal: AbortSignal) {
  const imageGroups = new Set(imageKeys.map((key) => key.groupId))
  const candidates = [...keys].sort((a, b) => Number(imageGroups.has(a.groupId)) - Number(imageGroups.has(b.groupId)) || a.id - b.id)
  let lookupFailed = false
  const checkedGroups = new Set<number>()
  for (const key of candidates) {
    if (checkedGroups.has(key.groupId)) continue
    try {
      const models = (await loadStudioModels(origin, key.key, AbortSignal.any([signal, AbortSignal.timeout(5_000)])))
        .filter((id) => !/(?:^|[\/_-])(?:images?|embeddings?|moderation|rerank|audio|tts|whisper|realtime|video|sora|dall[._-]?e|transcribe|banana)(?:$|[\/_-])/i.test(id))
      if (models.length) return { status: 'ready' as const, selection: { ...key, models } }
      checkedGroups.add(key.groupId)
    } catch {
      signal.throwIfAborted()
      lookupFailed = true
    }
  }
  return { status: lookupFailed ? 'error' as const : 'empty' as const }
}

export function getSub2APIStudioBackPath() {
  try {
    const user = JSON.parse(localStorage.getItem('auth_user') ?? 'null') as { role?: string } | null
    return user?.role === 'admin' ? '/admin/dashboard' : '/dashboard'
  } catch {
    return '/dashboard'
  }
}
