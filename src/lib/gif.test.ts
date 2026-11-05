import { afterEach, describe, expect, it, vi } from 'vitest'
import { unzipSync } from 'fflate'
import { DEFAULT_PARAMS } from '../types'
import { callImageApi } from './api'
import { callAgentResponsesApi, callBatchImageSingle } from './agentApi'
import { createDefaultOpenAIProfile, DEFAULT_SETTINGS, normalizeSettings } from './apiProfiles'
import { normalizeGifParams } from './gifParams'
import { normalizeParamsForSettings } from './paramCompatibility'
import { normalizePersistedState } from './persistedState'
import { fromImageRecord, toImageRecord } from './imageBlob'
import { base64ToBytes } from './dataUrl'
import { fetchImageUrlAsDataUrl, normalizeBase64Image } from './imageApiShared'
import { downloadImageEntriesAsZip, downloadImageIds } from './downloadImages'
import { saveFile } from './saveFile'
import { DEFAULT_CUSTOM_PROVIDER_JSON } from './settingsCustomProvider'

vi.mock('./saveFile', () => ({ saveFile: vi.fn(async () => 'saved'), saveFileToDir: vi.fn(), pickSaveDir: vi.fn() }))

// 两帧黑白循环动画，每帧 200 毫秒。
const GIF_BASE64 = 'R0lGODlhAQABAIAAAAAAAP///yH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAQABAAACAkQBACH5BAAUAAAALAAAAAABAAEAAAICTAEAOw=='
const GIF = `data:image/gif;base64,${GIF_BASE64}`
const INPUT = 'data:image/png;base64,iVBORw0KGgo='

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('GIF 参数与历史兼容', () => {
  it.each([
    [{}, { frame_count: 9, frame_duration_ms: 200 }],
    [{ frame_count: 2, frame_duration_ms: 20 }, { frame_count: 2, frame_duration_ms: 20 }],
    [{ frame_count: 64, frame_duration_ms: 2000 }, { frame_count: 64, frame_duration_ms: 2000 }],
    [{ frame_count: -3, frame_duration_ms: 9999 }, { frame_count: 2, frame_duration_ms: 2000 }],
    [{ frame_count: 9.6, frame_duration_ms: 200.4 }, { frame_count: 10, frame_duration_ms: 200 }],
    [{ frame_count: NaN, frame_duration_ms: Infinity }, { frame_count: 9, frame_duration_ms: 200 }],
    [{ frame_count: '12', frame_duration_ms: null }, { frame_count: 9, frame_duration_ms: 200 }],
  ])('校验帧参数 %j', (input, expected) => {
    expect(normalizeGifParams(input)).toEqual(expected)
  })

  it('恢复 GIF 设置、补齐旧记录，并关闭静态透明后处理和压缩', () => {
    const fallback = {
      settings: DEFAULT_SETTINGS, params: DEFAULT_PARAMS, dismissedCodexCliPrompts: [],
      agentConversations: [], favoriteCollections: [], defaultFavoriteCollectionId: null,
    }
    const params = { ...DEFAULT_PARAMS, output_format: 'gif' as const, frame_count: 64, frame_duration_ms: 20 }
    const restored = normalizePersistedState({ params }, fallback)!
    expect(restored.state.params).toEqual(params)
    const legacy = { ...params, frame_count: undefined, frame_duration_ms: undefined }
    expect(normalizePersistedState({ params: legacy }, fallback)!.state.params).toMatchObject({ frame_count: 9, frame_duration_ms: 200 })
    expect(normalizeParamsForSettings({ ...params, transparent_output: true, output_compression: 60 }, DEFAULT_SETTINGS)).toMatchObject({
      output_format: 'gif', frame_count: 64, frame_duration_ms: 20, transparent_output: false, output_compression: null,
    })
  })
})

describe('GIF 请求', () => {
  it.each(['generations', 'edits', 'responses', 'async-generations', 'async-edits', 'custom-generations', 'custom-edits'] as const)('%s 发送帧参数且返回 GIF 原图', async (route) => {
    const asyncRoute = route.startsWith('async-')
    const customRoute = route.startsWith('custom-')
    const profile = createDefaultOpenAIProfile({
      apiKey: 'test-key', baseUrl: 'https://api.example.com/v1', model: 'gpt-image-2.6',
      imageGenerationModel: 'gpt-image-2.6', apiMode: route === 'responses' ? 'responses' : 'images', streamImages: false,
    })
    if (asyncRoute) profile.provider = 'sb2api-async'
    if (customRoute) profile.provider = 'custom-gif'
    const realFetch = globalThis.fetch
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).startsWith('data:')) return realFetch(url)
      if (String(url).endsWith('/async')) return Response.json({ task_id: 'gif-task' })
      if (asyncRoute) return Response.json({ status: 'completed', result: { data: [{ b64_json: GIF_BASE64 }] } })
      if (route === 'responses') return Response.json({ output: [{ type: 'image_generation_call', result: GIF_BASE64, output_format: 'gif', frame_count: 12, frame_duration_ms: 80 }] })
      return Response.json({ data: [{ b64_json: GIF_BASE64, output_format: 'gif', frame_count: 12, frame_duration_ms: 80 }] })
    })
    const result = await callImageApi({
      settings: normalizeSettings({
        ...DEFAULT_SETTINGS, profiles: [profile], activeProfileId: profile.id,
        customProviders: customRoute ? [{ ...JSON.parse(DEFAULT_CUSTOM_PROVIDER_JSON), id: 'custom-gif' }] : [],
      }),
      prompt: '黑白交替的动画', params: { ...DEFAULT_PARAMS, output_format: 'gif', frame_count: 12, frame_duration_ms: 80, output_compression: 60 },
      inputImageDataUrls: route.endsWith('edits') ? [INPUT] : [],
    })
    const body = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body
    if (body instanceof FormData) {
      expect(body.get('output_format')).toBe('gif')
      expect(body.get('frame_count')).toBe('12')
      expect(body.get('frame_duration_ms')).toBe('80')
      expect(body.has('output_compression')).toBe(false)
      expect(body.get('model')).toBe('gpt-image-2.6')
    } else {
      const json = JSON.parse(String(body))
      const request = route === 'responses' ? json.tools[0] : json
      expect(request).toMatchObject({ model: 'gpt-image-2.6', output_format: 'gif', frame_count: 12, frame_duration_ms: 80 })
      expect(request).not.toHaveProperty('output_compression')
    }
    expect(result.images).toEqual([GIF])
    if (!asyncRoute && !customRoute) expect(result.actualParamsList?.[0]).toMatchObject({ output_format: 'gif', frame_count: 12, frame_duration_ms: 80 })
  })

  it.each(['openai', 'sb2api-async'] as const)('%s 静态图不发送帧参数', async (provider) => {
    const profile = { ...createDefaultOpenAIProfile({ apiKey: 'test-key', streamImages: false }), provider }
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).endsWith('/async')) return Response.json({ task_id: 'static-task' })
      return Response.json({ status: 'completed', result: { data: [{ b64_json: 'aW1hZ2U=' }] }, data: [{ b64_json: 'aW1hZ2U=' }] })
    })
    await callImageApi({ settings: normalizeSettings({ profiles: [profile] }), prompt: '静态图', params: DEFAULT_PARAMS, inputImageDataUrls: [] })
    const request = JSON.parse(String(fetchMock.mock.calls[0][1]?.body))
    expect(request).not.toHaveProperty('frame_count')
    expect(request).not.toHaveProperty('frame_duration_ms')
  })

  it('Images 流式完成事件保留 GIF 和实际帧参数', async () => {
    const event = { type: 'image_generation.completed', b64_json: GIF_BASE64, output_format: 'gif', frame_count: 2, frame_duration_ms: 200 }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } }))
    const profile = createDefaultOpenAIProfile({ apiKey: 'test-key', streamImages: true })
    const result = await callImageApi({ settings: normalizeSettings({ profiles: [profile] }), prompt: '动画', params: { ...DEFAULT_PARAMS, output_format: 'gif' }, inputImageDataUrls: [] })
    expect(result.images).toEqual([GIF])
    expect(result.actualParams).toMatchObject({ output_format: 'gif', frame_count: 2, frame_duration_ms: 200 })
  })

  it.each(['agent', 'batch'] as const)('%s 图像工具发送 GIF 默认帧参数', async (route) => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ output: [{ type: 'image_generation_call', result: GIF_BASE64 }] }))
    const profile = createDefaultOpenAIProfile({ apiKey: 'test-key', apiMode: 'responses', streamImages: false })
    const params = { ...DEFAULT_PARAMS, output_format: 'gif' as const, output_compression: 70 }
    if (route === 'agent') {
      const result = await callAgentResponsesApi({ settings: DEFAULT_SETTINGS, profile, params, input: '动画' })
      expect(result.images[0].dataUrl).toBe(GIF)
    } else {
      const result = await callBatchImageSingle({ profile, params, batchItemId: 'one', prompt: '动画', referenceImageDataUrls: [] })
      expect(result.image?.dataUrl).toBe(GIF)
    }
    const tool = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).tools[0]
    expect(tool).toMatchObject({ output_format: 'gif', frame_count: 9, frame_duration_ms: 200 })
    expect(tool).not.toHaveProperty('output_compression')
  })
})

describe('GIF 原图保存与下载', () => {
  it.each(['image/gif', 'application/octet-stream', ''])('URL 响应 MIME 为 %s 时保持动画字节', async (mime) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array(base64ToBytes(GIF_BASE64)).buffer, { headers: { 'Content-Type': mime } }))
    expect(await fetchImageUrlAsDataUrl('https://example.com/animation', 'image/gif')).toBe(GIF)
    expect(normalizeBase64Image(GIF_BASE64, 'image/png')).toBe(GIF)
  })

  it('存储往返、单张下载与 ZIP 下载保持 GIF 原始字节和扩展名', async () => {
    const original = { id: 'animation', dataUrl: GIF, source: 'generated' as const }
    expect(await fromImageRecord(toImageRecord(original))).toEqual(original)
    expect(await downloadImageIds([GIF], 'animation')).toMatchObject({ successCount: 1, failCount: 0 })
    const [blob, name] = vi.mocked(saveFile).mock.calls[0]
    expect(name).toBe('animation.gif')
    expect(new Uint8Array(await (blob as Blob).arrayBuffer())).toEqual(base64ToBytes(GIF_BASE64))
    await downloadImageEntriesAsZip([{ imageId: GIF, fileNameBase: 'animation' }])
    const zip = vi.mocked(saveFile).mock.calls[1][0] as Blob
    expect(unzipSync(new Uint8Array(await zip.arrayBuffer()))['animation.gif']).toEqual(base64ToBytes(GIF_BASE64))
  })
})
