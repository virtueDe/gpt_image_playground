import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, getAgentImageApiProfile, getAgentTextApiProfile, normalizeSettings } from './apiProfiles'
import {
  buildSub2APIStudioSettings,
  filterEligibleSub2APIKeys,
  loadEligibleSub2APIStudioKeys,
  loadStudioAgentSelection,
  stripSub2APIStudioProfileKeys,
  unwrapSub2APIResponse,
  type Sub2APIStudioGroup,
  type Sub2APIStudioKey,
} from './sub2apiStudio'

const groups: Sub2APIStudioGroup[] = [
  { id: 1, name: '图片组', platform: 'openai', status: 'active', allow_image_generation: true },
  { id: 2, name: '普通组', platform: 'openai', status: 'active', allow_image_generation: false },
  { id: 3, name: 'Gemini 图片组', platform: 'gemini', status: 'active', allow_image_generation: true },
]

const keys: Sub2APIStudioKey[] = [
  { id: 11, name: '可用 Key', key: 'sk-available', group_id: 1, status: 'active', expires_at: null },
  { id: 12, name: '错误分组', key: 'sk-wrong-group', group_id: 2, status: 'active', expires_at: null },
  { id: 13, name: '错误平台', key: 'sk-wrong-platform', group_id: 3, status: 'active', expires_at: null },
  { id: 14, name: '已停用', key: 'sk-inactive', group_id: 1, status: 'inactive', expires_at: null },
  { id: 15, name: '已过期', key: 'sk-expired', group_id: 1, status: 'active', expires_at: '2026-01-01T00:00:00Z' },
]

describe('sub2api studio', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('只返回绑定了可用图片分组的有效 Key', () => {
    expect(filterEligibleSub2APIKeys(groups, keys, new Date('2026-09-02T00:00:00Z'))).toEqual([
      {
        id: 11,
        name: '可用 Key',
        key: 'sk-available',
        groupId: 1,
        groupName: '图片组',
        groupPlatform: 'openai',
      },
      {
        id: 13,
        name: '错误平台',
        key: 'sk-wrong-platform',
        groupId: 3,
        groupName: 'Gemini 图片组',
        groupPlatform: 'gemini',
      },
    ])
  })

  it('生成锁定的异步生图配置并保留上次选择', () => {
    const eligible = [
      { id: 11, name: '第一把', key: 'sk-one', groupId: 1, groupName: '图片组', groupPlatform: 'openai' },
      { id: 16, name: '第二把', key: 'sk-two', groupId: 1, groupName: '图片组', groupPlatform: 'openai' },
    ]
    const settings = buildSub2APIStudioSettings(
      { ...DEFAULT_SETTINGS, activeProfileId: 'sub2api-studio-key-16' },
      eligible,
      'https://subapi.example.com',
    )

    expect(settings.activeProfileId).toBe('sub2api-studio-key-16')
    expect(settings.customProviders).toEqual([])
    expect(settings.profiles).toHaveLength(2)
    expect(settings.profiles[0]).toMatchObject({
      id: 'sub2api-studio-key-11',
      name: '第一把 · 图片组',
      provider: 'sb2api-async',
      baseUrl: 'https://subapi.example.com/v1',
      apiKey: 'sk-one',
      model: '',
      apiMode: 'images',
    })
    expect(settings.profiles[0].providerDrafts?.openai).toMatchObject({
      baseUrl: 'https://subapi.example.com/v1',
      model: '',
      apiMode: 'images',
    })
    expect(settings.profiles[0].providerDrafts?.['sb2api-async']).toMatchObject({
      baseUrl: 'https://subapi.example.com/v1',
      model: '',
      apiMode: 'images',
    })
  })

  it('持久化前移除站内 profile 的原始 Key', () => {
    const settings = buildSub2APIStudioSettings(
      DEFAULT_SETTINGS,
      [{ id: 11, name: '可用 Key', key: 'sk-secret', groupId: 1, groupName: '图片组', groupPlatform: 'openai' }],
      'https://subapi.example.com',
    )

    const stripped = stripSub2APIStudioProfileKeys(settings)
    expect(stripped.profiles[0].apiKey).toBe('')
    expect(settings.profiles[0].apiKey).toBe('sk-secret')
  })

  it('从用户的分组和 Key 列表发现对话模型，保留 Gemini 生图配置', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'test-session' })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('/groups/available')) return Response.json({ code: 0, data: groups })
      if (String(url).includes('/keys?')) return Response.json({ code: 0, data: { items: keys, total: keys.length } })
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer sk-wrong-group')
      return Response.json({ data: [{ id: 'gpt-image-2.6' }, { id: 'gpt-6.1-sol' }] })
    })
    const { imageKeys, agentKeys } = await loadEligibleSub2APIStudioKeys()
    const origin = 'https://studio.example.com'
    const agent = await loadStudioAgentSelection(agentKeys, origin, imageKeys, new AbortController().signal)
    expect(agent.status).toBe('ready')
    const settings = normalizeSettings(buildSub2APIStudioSettings(
      { ...DEFAULT_SETTINGS, activeProfileId: 'sub2api-studio-key-13' }, imageKeys, origin, agent.selection,
    ))

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(settings.agentApiConfigMode).toBe('hybrid')
    expect(getAgentTextApiProfile(settings)).toMatchObject({ provider: 'openai', apiMode: 'responses', model: 'gpt-6.1-sol' })
    expect(getAgentImageApiProfile(settings)).toMatchObject({ id: 'sub2api-studio-key-13', studioGroupPlatform: 'gemini' })
    expect(JSON.stringify(stripSub2APIStudioProfileKeys(settings))).not.toMatch(/sk-(?:available|wrong-group|wrong-platform)/)
  })

  it('区分没有可用文本模型和主站模型列表读取失败', async () => {
    const agentKeys = filterEligibleSub2APIKeys(groups, keys, undefined, 'agent')
    const origin = 'https://studio.example.com'
    const signal = new AbortController().signal
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    await expect(loadStudioAgentSelection([], origin, [], signal)).resolves.toEqual({ status: 'empty' })
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockImplementation(async () => Response.json({ data: [{ id: 'gpt-image-2.6' }] }))
    await expect(loadStudioAgentSelection(agentKeys, origin, [], signal)).resolves.toEqual({ status: 'empty' })
    fetchMock.mockImplementation(async () => new Response(null, { status: 503 }))
    await expect(loadStudioAgentSelection(agentKeys, origin, [], signal)).resolves.toEqual({ status: 'error' })
    expect(getAgentTextApiProfile(buildSub2APIStudioSettings(DEFAULT_SETTINGS, [], origin))).toBeNull()
  })

  it('视频只使用已创建且有效的视频分组 Key', () => {
    const videoGroups = [
      ...groups,
      { id: 4, name: '【sendance】特价2.0/2.5', platform: 'openai', status: 'active', allow_image_generation: false },
      { id: 5, name: '自定义组', platform: 'openai', status: 'active', allow_image_generation: false, allow_video_generation: true },
      { id: 6, name: 'Kling 视频', platform: 'openai', status: 'active', allow_image_generation: false, allow_video_generation: false },
      { id: 7, name: 'Veo 视频', platform: 'openai', status: 'active', allow_image_generation: false },
      { id: 74, name: '【Muse】', platform: 'openai', status: 'active', allow_image_generation: false },
    ]
    const userKeys = [...keys, ...[4, 5, 6, 74].map((group_id) => ({ ...keys[0], id: 10 + group_id, group_id }))]
    expect(filterEligibleSub2APIKeys(videoGroups, userKeys, undefined, 'video').map((key) => key.groupId)).toEqual([4, 5, 74])
    expect(filterEligibleSub2APIKeys(videoGroups, userKeys, undefined, 'agent').map((key) => key.groupId)).not.toContain(4)
  })

  it('解包 Sub2API 标准响应并保留兼容直返数据', () => {
    expect(unwrapSub2APIResponse({ code: 0, message: 'success', data: { total: 1 } })).toEqual({ total: 1 })
    expect(unwrapSub2APIResponse([{ id: 1 }])).toEqual([{ id: 1 }])
    expect(() => unwrapSub2APIResponse({ code: 1001, message: '读取失败', data: null })).toThrow('读取失败')
  })
})
