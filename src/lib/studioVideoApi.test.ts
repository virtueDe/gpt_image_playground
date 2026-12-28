import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildStudioVideoRequest, createStudioVideo, getStudioVideoModel, loadStudioVideoContent, queryStudioVideo, StudioVideoHttpError } from './studioVideoApi'
import { getStudioVideoReferenceKind, removeStudioVideoMention } from './studioVideoReferences'

const first = new File(['first'], 'first.png', { type: 'image/png' })
const last = new File(['last'], 'last.webp', { type: 'image/webp' })
const video = new File(['video'], 'clip.mp4', { type: 'video/mp4' })
const audio = new File(['audio'], 'beat.mp3', { type: 'audio/mpeg' })
const firstUrl = 'https://storage.example/first.png'
const lastUrl = 'https://storage.example/last.webp'
const videoUrl = 'https://storage.example/clip.mp4'
const audioUrl = 'https://storage.example/beat.mp3'
const upload = async (file: File) => `https://storage.example/${file.name}`
const input = { model: 'kling-v4.0', prompt: '镜头推进', seconds: 5, ratio: '16:9', resolution: '720p', audio: true, first, last }
const happyWanInput = { ...input, model: 'happywan', groupId: 70, first: undefined, last: undefined }
const museInput = { ...input, model: 'muse-video-2.0', groupId: 74, first: undefined, last: undefined }
const signal = new AbortController().signal

afterEach(() => vi.restoreAllMocks())

describe('Studio video', () => {
  it('Muse 仅支持两档分辨率、六种画幅和 4～30 整秒，文生视频不传素材和声音开关', async () => {
    const ratios = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']
    expect(getStudioVideoModel(museInput.model, 74)).toMatchObject({
      seconds: Array.from({ length: 27 }, (_, i) => i + 4), resolutions: ['720p', '1080p'], ratios,
      first: false, last: false, audio: false, referenceLimits: { image: 20, video: 5, audio: 5 },
    })
    for (const ratio of ratios) {
      expect(JSON.parse(await buildStudioVideoRequest({ ...museInput, seconds: 4, ratio }))).toEqual({
        model: 'muse-video-2.0', prompt: '镜头推进', duration: 4, aspect_ratio: ratio, resolution: '720p',
      })
    }
    for (const invalid of [{ seconds: 3 }, { seconds: 4.5 }, { seconds: 31 }, { resolution: '480p' }, { resolution: '2160p' }, { ratio: 'adaptive' }]) {
      await expect(buildStudioVideoRequest({ ...museInput, ...invalid })).rejects.toThrow('时长、画幅和分辨率')
    }
    await expect(buildStudioVideoRequest({ ...museInput, first })).rejects.toThrow('不支持首帧')
    await expect(buildStudioVideoRequest({ ...museInput, last })).rejects.toThrow('尾帧')
    await expect(buildStudioVideoRequest({ ...museInput, prompt: '影'.repeat(20_001) })).rejects.toThrow('20,000')
  })

  it('Muse 1080p 将本地图片、音频和视频链接提交为 media，保留公开模型名', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ url: firstUrl }))
      .mockResolvedValueOnce(Response.json({ url: audioUrl }))
      .mockResolvedValueOnce(Response.json({ id: 'video_muse' }))
    await expect(createStudioVideo('test-key', {
      ...museInput, resolution: '1080p', seconds: 30, ratio: '21:9',
      references: { image: [first, lastUrl], video: [videoUrl], audio: [audio] },
    }, signal)).resolves.toBe('video_muse')
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/v1/studio/video-assets', '/v1/studio/video-assets', '/v1/videos'])
    expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).toEqual({
      model: 'muse-video-2.0', prompt: '镜头推进', duration: 30, aspect_ratio: '21:9', resolution: '1080p',
      media: [
        { role: 'reference_image', url: firstUrl }, { role: 'reference_image', url: lastUrl },
        { role: 'reference_video', url: videoUrl }, { role: 'reference_audio', url: audioUrl },
      ],
    })
  })

  it('Muse 根据画幅、分辨率和提示词长度校验素材合计数量及各类上限', async () => {
    const references = { image: Array(20).fill(firstUrl), video: Array(5).fill(videoUrl), audio: Array(5).fill(audioUrl) }
    const request = { ...museInput, references }
    expect(JSON.parse(await buildStudioVideoRequest({ ...request, prompt: '影'.repeat(15_000) })).media).toHaveLength(30)
    for (const change of [{ ratio: '4:3' }, { resolution: '1080p' }, { prompt: '影'.repeat(15_001) }]) {
      await expect(buildStudioVideoRequest({ ...request, ...change })).rejects.toThrow('20 份')
    }
    for (const kind of ['image', 'video', 'audio'] as const) {
      await expect(buildStudioVideoRequest({ ...request, references: { [kind]: [...references[kind], references[kind][0]] } })).rejects.toThrow('当前模型最多支持')
    }
  })

  it('Muse 提交前拒绝不支持的链接、文件格式和超限文件', async () => {
    const send = vi.fn(upload)
    const tooLarge = new File(['audio'], 'long.wav', { type: 'audio/wav' })
    Object.defineProperty(tooLarge, 'size', { value: 40 * 1024 * 1024 + 1 })
    for (const references of [{ image: ['http://example.com/ref.png'] }, { image: ['https://example.com/ref.gif?v=1'] },
      { video: ['https://example.com/ref.webm'] }, { audio: [tooLarge] }]) {
      await expect(buildStudioVideoRequest({ ...museInput, resolution: '1080p', references }, send)).rejects.toThrow(/HTTPS|PNG|MP4|40 MB/)
    }
    expect(send).not.toHaveBeenCalled()
  })

  it('Muse 在上传前检查本地视频单段和累计时长，混合链接时计入每段最短时长', async () => {
    const durations = [3.9, 15, 16, 27, 4, 26]
    const send = vi.fn(upload)
    vi.stubGlobal('document', { createElement: () => {
      const player = { duration: durations.shift(), onloadedmetadata: () => {} }
      queueMicrotask(() => player.onloadedmetadata())
      return player
    } })
    try {
      const build = (videos: (File | string)[]) => buildStudioVideoRequest({ ...museInput, references: { image: [first], video: videos } }, send)
      await expect(build([video])).rejects.toThrow('至少 4 秒')
      await expect(build([video, video])).rejects.toThrow('总时长')
      await expect(build([video, videoUrl])).rejects.toThrow('总时长')
      expect(send).not.toHaveBeenCalled()
      expect(JSON.parse(await build([video, video])).media).toHaveLength(3)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('HappyWan 支持 4～45 秒及三档分辨率，提交标准文生视频请求', async () => {
    const options = getStudioVideoModel('happywan', 70)
    expect(options?.seconds).toEqual(Array.from({ length: 42 }, (_, i) => i + 4))
    expect(options?.resolutions).toEqual(['480p', '720p', '1080p'])
    expect(JSON.parse(await buildStudioVideoRequest({ ...happyWanInput, seconds: 45, resolution: '1080p' }))).toEqual({
      model: 'happywan', content: [{ type: 'text', text: '镜头推进' }], resolution: '1080p', ratio: '16:9',
      duration: 45, omni_reference_task_type: 'auto', generate_audio: true,
    })
    for (const seconds of [-1, 3, 4.5, 46]) {
      await expect(buildStudioVideoRequest({ ...happyWanInput, seconds })).rejects.toThrow('时长、画幅和分辨率')
    }
    await expect(buildStudioVideoRequest({ ...happyWanInput, resolution: '4K' })).rejects.toThrow('时长、画幅和分辨率')
    await expect(buildStudioVideoRequest({ ...happyWanInput, prompt: '影'.repeat(20_001) })).rejects.toThrow('20,000 字符')
  })

  it('HappyWan 单首帧和首尾帧分别使用独立角色，接受文件和 Base64 图片', async () => {
    const dataUrl = 'data:image/png;base64,YWJj'
    const request = { ...happyWanInput, seconds: 4, first: dataUrl }
    expect(JSON.parse(await buildStudioVideoRequest(request)).content).toEqual([
      { type: 'text', text: '镜头推进' },
      { type: 'image_url', role: 'first_frame', image_url: { url: dataUrl } },
    ])
    expect(JSON.parse(await buildStudioVideoRequest({ ...request, last }, upload)).content[2]).toEqual({
      type: 'image_url', role: 'last_frame', image_url: { url: lastUrl },
    })
    await expect(buildStudioVideoRequest({ ...happyWanInput, last })).rejects.toThrow('尾帧需与首帧配合')
    await expect(buildStudioVideoRequest({ ...request, references: { video: [videoUrl] } })).rejects.toThrow('首尾帧和参考素材需要分开使用')
  })

  it('HappyWan 按各类素材保留顺序和原生引用，支持 50 图、10 视频和 10 音频', async () => {
    const references = {
      image: Array.from({ length: 50 }, (_, i) => `${firstUrl}?i=${i + 1}`),
      video: Array.from({ length: 10 }, (_, i) => `${videoUrl}?i=${i + 1}`),
      audio: Array.from({ length: 10 }, (_, i) => `${audioUrl}?i=${i + 1}`),
    }
    const request = { ...happyWanInput, prompt: '参考@图片50、＠视频10和@音频10', references, ratio: 'adaptive', happyWanTaskType: 'reference' as const }
    const body = JSON.parse(await buildStudioVideoRequest(request))
    expect(body.omni_reference_task_type).toBe('reference')
    expect(body.ratio).toBe('adaptive')
    expect(body.content).toEqual([
      { type: 'text', text: '参考@图50、@视频10和@音频10' },
      ...references.image.map((url) => ({ type: 'image_url', role: 'reference_image', image_url: { url } })),
      ...references.video.map((url) => ({ type: 'video_url', role: 'reference_video', video_url: { url } })),
      ...references.audio.map((url) => ({ type: 'audio_url', role: 'reference_audio', audio_url: { url } })),
    ])
    for (const kind of ['image', 'video', 'audio'] as const) {
      await expect(buildStudioVideoRequest({ ...request, references: { ...references, [kind]: [...references[kind], references[kind][0]] } })).rejects.toThrow('当前模型最多支持')
    }
    expect(removeStudioVideoMention('@图50 和 @图49', 'image', 49)).toBe('@图49 和 ')
  })

  it.each(['edit', 'extend'] as const)('HappyWan %s 需要一段参考视频', async (happyWanTaskType) => {
    const request = { ...happyWanInput, happyWanTaskType }
    await expect(buildStudioVideoRequest(request)).rejects.toThrow('需要添加参考视频')
    expect(JSON.parse(await buildStudioVideoRequest({ ...request, references: { video: [videoUrl] }, ratio: 'adaptive' }))).toMatchObject({
      omni_reference_task_type: happyWanTaskType, content: [
        { type: 'text', text: '镜头推进' }, { type: 'video_url', role: 'reference_video', video_url: { url: videoUrl } },
      ],
    })
  })

  it('HappyWan 校验自适应画幅、孤立参考音频和本地视频格式', async () => {
    await expect(buildStudioVideoRequest({ ...happyWanInput, ratio: 'adaptive' })).rejects.toThrow('自适应画幅需要添加参考视频')
    await expect(buildStudioVideoRequest({ ...happyWanInput, references: { audio: [audioUrl] } })).rejects.toThrow('参考音频需要搭配')
    const webm = new File(['video'], 'clip.webm', { type: 'video/webm' })
    await expect(buildStudioVideoRequest({ ...happyWanInput, references: { video: [webm] } }, upload)).rejects.toThrow('MP4 或 MOV')
  })

  it('HappyWan 保留 Duomi 创建响应的 id，查询采用持久成片地址', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ id: 'video_duomi', task_id: 'task_upstream' }))
      .mockResolvedValueOnce(Response.json({ status: 'completed', url: 'https://storage.example/other.mp4', video_url: videoUrl }))
    await expect(createStudioVideo('test-key', happyWanInput, signal)).resolves.toBe('video_duomi')
    await expect(queryStudioVideo('test-key', 'video_duomi', signal, 'happywan')).resolves.toMatchObject({ directUrl: videoUrl })
  })

  it('仅第 63 组使用 magi-2 的 1080p 按次请求', async () => {
    const request = { ...input, model: 'magi-2', groupId: 63, resolution: '1080p', first: undefined, last: undefined }
    expect(getStudioVideoModel('magi-2', 64)).toBeNull()
    expect(getStudioVideoModel('magi-2', 63)?.resolutions).toEqual(['1080p'])
    expect(JSON.parse(await buildStudioVideoRequest(request))).toEqual({
      model: 'magi-2', prompt: input.prompt, duration: 5, aspect_ratio: '16:9', resolution: '1080p',
    })
  })

  it.each(['Magi-New', 'seedance2.0'])('按次分组使用服务端返回的模型名 %s 和默认分辨率', async (model) => {
    const request = { ...input, model, groupId: 63, resolution: '', first: undefined, last: undefined, references: { video: [videoUrl] } }
    expect(JSON.parse(await buildStudioVideoRequest(request))).toEqual({
      model, prompt: input.prompt, duration: 5, aspect_ratio: '16:9',
      media: [{ role: 'reference_video', url: videoUrl }],
    })
    expect(JSON.parse(await buildStudioVideoRequest({ ...request, resolution: '1080p' }))).toMatchObject({ resolution: '1080p' })
  })

  it('其他视频分组的新模型可提交基本文生视频请求', async () => {
    const request = { ...input, model: 'Video-New', groupId: 64, first: undefined, last: undefined }
    expect(JSON.parse(await buildStudioVideoRequest(request))).toEqual({
      model: 'Video-New', prompt: input.prompt, duration: 5, aspect_ratio: '16:9', resolution: '720p',
    })
  })

  it('第 64 组先上传本地参考素材，再使用 JSON 提交视频', async () => {
    const remote = 'https://example.com/existing.png'
    const urls = ['https://storage.example/first.png', 'https://storage.example/clip.mp4', 'https://storage.example/beat.mp3']
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    for (const url of urls) fetchMock.mockResolvedValueOnce(Response.json({ url }, { status: 201 }))
    fetchMock.mockResolvedValueOnce(Response.json({ id: 'video_sdj' }))

    const id = await createStudioVideo('test-key', {
      ...input, model: 'sd-2.0-fast', groupId: 64, audio: false, first: undefined, last: undefined,
      references: { image: [remote, first], video: [video], audio: [audio] },
    }, signal)

    expect(id).toBe('video_sdj')
    expect(fetchMock.mock.calls.map(([path, options]) => [path, new Headers(options?.headers).get('Authorization')])).toEqual([
      ['/v1/studio/video-assets', 'Bearer test-key'], ['/v1/studio/video-assets', 'Bearer test-key'],
      ['/v1/studio/video-assets', 'Bearer test-key'], ['/v1/videos', 'Bearer test-key'],
    ])
    expect(fetchMock.mock.calls.slice(0, 3).map(([, options]) => options?.body)).toEqual([first, video, audio])
    expect(new Headers(fetchMock.mock.calls[3][1]?.headers).get('Content-Type')).toBe('application/json')
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toMatchObject({
      model: 'sd-2.0-fast', duration: 5, generate_audio: false,
      referenceImages: [remote, urls[0]], referenceVideos: [urls[1]], referenceAudios: [urls[2]],
    })
  })

  it('第 64 组同时支持本地首帧和公网尾帧', async () => {
    const firstUrl = 'https://storage.example/frame.png'
    const lastUrl = 'https://example.com/last.webp'
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ url: firstUrl }))
      .mockResolvedValueOnce(Response.json({ id: 'video_sdj_frames' }))

    await createStudioVideo('test-key', { ...input, model: 'sd-2.5', groupId: 64, last: lastUrl }, signal)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0][1]?.body).toBe(first)
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({ first_image: firstUrl, last_image: lastUrl })
  })

  it('素材上传失败时停止提交并显示错误', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ error: { message: '素材存储暂不可用' } }, { status: 503 }))

    const request = createStudioVideo('test-key', { ...input, model: 'sd-2.0', groupId: 64 }, signal)
    await expect(request).rejects.toThrow('素材存储暂不可用')
    await expect(request).rejects.not.toBeInstanceOf(StudioVideoHttpError)
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(['/v1/studio/video-assets'])
  })

  it('其他视频分组也先上传本地素材，已有地址和文生视频直接提交', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) =>
      path === '/v1/studio/video-assets'
        ? Response.json({ url: 'https://storage.example/frame.png' }, { status: 201 })
        : Response.json({ id: 'video_other' }),
    )
    await createStudioVideo('test-key', { ...input, model: 'sd-2.0-fast', groupId: 62, last: undefined }, signal)
    const link = 'https://example.com/existing.webp'
    await createStudioVideo('test-key', { ...input, model: 'sd-2.0-fast', groupId: 64, first: link, last: undefined }, signal)
    await createStudioVideo('test-key', { ...input, model: 'sd-2.0-fast', groupId: 64, first: undefined, last: undefined }, signal)

    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(['/v1/studio/video-assets', '/v1/videos', '/v1/videos', '/v1/videos'])
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toMatchObject({ first_image: 'https://storage.example/frame.png' })
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toMatchObject({ first_image: link })
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toMatchObject({ duration: 5 })
  })

  it('生成参数有误时不上传素材', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    await expect(createStudioVideo('test-key', { ...input, model: 'sd-2.0-fast', groupId: 64, seconds: 0 }, signal))
      .rejects.toThrow('请选择当前模型支持的时长、画幅和分辨率')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('按各供应商协议编码首尾帧、时长和画幅', async () => {
    const kling = await buildStudioVideoRequest(input, upload)
    expect(JSON.parse(String(kling))).toEqual({
      model: 'kling-v4.0', prompt: '镜头推进', seconds: '5', size: '1280x720', audio: true,
      input_reference: firstUrl, last_frame_image: lastUrl,
    })
    const veo = await buildStudioVideoRequest({ ...input, model: 'veo-3.1-fast', seconds: 8, ratio: '9:16', resolution: '1080p' }, upload)
    expect(JSON.parse(String(veo))).toEqual({
      model: 'veo-3.1-fast', prompt: '镜头推进', duration: 8, aspect_ratio: '9:16', resolution: '1080p',
      reference_images: [{ url: firstUrl, role: 'first_frame' }, { url: lastUrl, role: 'last_frame' }],
    })
    const seedance = await buildStudioVideoRequest({ ...input, model: 'sdtj-2.0-720p', ratio: 'adaptive' }, upload)
    expect(JSON.parse(seedance)).toEqual({
      model: 'sdtj-2.0-720p', prompt: '镜头推进', duration: 5, ratio: 'adaptive', resolution: '720p', generate_audio: true, first_image: firstUrl, last_image: lastUrl,
    })
  })

  it('使用 Seedance 公共模型名和独立的分辨率字段', async () => {
    const textOnly = await buildStudioVideoRequest({ ...input, model: 'seedance2.5', resolution: '2160p', first: undefined, last: undefined })
    expect(JSON.parse(String(textOnly))).toEqual({
      model: 'seedance2.5', prompt: '镜头推进', duration: 5, ratio: '16:9', resolution: '2160p', generate_audio: true,
    })
    const frames = await buildStudioVideoRequest({ ...input, model: 'seedance2.0', resolution: '480p' }, upload)
    expect(JSON.parse(frames)).toMatchObject({
      model: 'seedance2.0', resolution: '480p', first_image: firstUrl, last_image: lastUrl,
    })
  })

  it.each([
    { model: 'sd-2.0', resolutions: ['480p', '720p', '1080p', '2160p'] },
    { model: 'sd-2.0-fast', resolutions: ['480p', '720p'] },
    { model: 'sd-2.0-mini', resolutions: ['480p', '720p'] },
    { model: 'sd-2.5', resolutions: ['480p', '720p', '1080p', '2160p'] },
    { model: 'sd-2.5-flash', resolutions: ['480p', '720p'] },
    { model: 'sd-2.6-flash', resolutions: ['480p', '720p'] },
  ])('识别 $model 并按对应分辨率提交公开模型名', async ({ model, resolutions }) => {
    expect(getStudioVideoModel(model)?.resolutions).toEqual(resolutions)
    for (const resolution of resolutions) {
      const request = await buildStudioVideoRequest({ ...input, model, resolution, first: undefined, last: undefined })
      expect(JSON.parse(String(request))).toMatchObject({ model, duration: 5, resolution })
    }
    if (!resolutions.includes('2160p')) {
      await expect(buildStudioVideoRequest({ ...input, model, resolution: '2160p' }))
        .rejects.toThrow('请选择当前模型支持的时长、画幅和分辨率')
    }
  })

  it('Seedance 2.6 模型显示参考素材并使用视频接口协议', async () => {
    const options = getStudioVideoModel('sd-2.6-flash')
    expect(options).toMatchObject({
      family: 'seedance', referenceLimits: { image: 9, video: 10, audio: Infinity },
    })
    const body = await buildStudioVideoRequest({
      ...input, model: 'sd-2.6-flash', first: undefined, last: undefined,
      references: { image: [firstUrl], video: [videoUrl], audio: [audioUrl] },
    })
    expect(JSON.parse(String(body))).toMatchObject({
      model: 'sd-2.6-flash', duration: 5, ratio: '16:9', resolution: '720p', generate_audio: true,
      referenceImages: [firstUrl], referenceVideos: [videoUrl], referenceAudios: [audioUrl],
    })
  })

  it('第 63 组固定 720p，使用 v2 字段并限制为普通参考素材', async () => {
    const request = { ...input, model: 'seedance2.5', seconds: 30, groupId: 63 }
    const textOnly = await buildStudioVideoRequest({ ...request, audio: false, first: undefined, last: undefined })
    expect(JSON.parse(String(textOnly))).toEqual({
      model: 'seedance2.5', prompt: '镜头推进', duration: 30, aspect_ratio: '16:9', resolution: '720p',
    })
    await expect(buildStudioVideoRequest({ ...request, last: undefined })).rejects.toThrow('不支持首帧')
    await expect(buildStudioVideoRequest(request)).rejects.toThrow('支持首尾帧的模型')
    expect(getStudioVideoModel(request.model, request.groupId)).toMatchObject({
      audio: false, first: false, last: false, resolutions: ['720p'],
      ratios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    })
    const otherGroup = await buildStudioVideoRequest({ ...request, groupId: 65 }, upload)
    expect(JSON.parse(otherGroup)).toMatchObject({ duration: 30, ratio: '16:9', generate_audio: true })
  })

  it('第 63 组上传本地素材并按原顺序提交带角色的 HTTPS 地址', async () => {
    const taskId = 'video_a2xpbmc6cGFzc3Rocm91Z2g6MjM4Oi92Mi92aWRlb3M6dGFza19leGFtcGxl'
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ url: 'https://storage.example/first.png' }, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ url: 'https://storage.example/beat.mp3' }, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ id: taskId, status: 'queued', status_url: '/v2/videos/upstream-id' }))
      .mockResolvedValueOnce(Response.json({
        id: taskId, status: 'completed', progress: 100, model: 'seedance2.5', video_url: videoUrl,
      }))
    await expect(createStudioVideo('studio-key', {
      ...input, model: 'seedance2.5', groupId: 63,
      first: undefined, last: undefined, seconds: 30, prompt: '用@图片2和@视频1，参考@音频1',
      references: {
        image: ['https://example.com/cover.jpg?token=abc', first],
        video: ['https://example.com/clip.mp4'],
        audio: [audio],
      },
    }, signal)).resolves.toBe(taskId)

    expect(fetch.mock.calls.slice(0, 2).map(([path, init]) => [path, init?.body])).toEqual([
      ['/v1/studio/video-assets', first], ['/v1/studio/video-assets', audio],
    ])
    const [path, init] = fetch.mock.calls[2]
    expect(path).toBe('/v1/videos')
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json')
    expect(JSON.parse(String(init?.body))).toEqual({
      model: 'seedance2.5', prompt: '用image_2（第2张参考图片）和video_1（第1段参考视频），参考audio_1（第1段参考音频）',
      duration: 30, aspect_ratio: '16:9', resolution: '720p',
      media: [
        { role: 'reference_image', url: 'https://example.com/cover.jpg?token=abc' },
        { role: 'reference_image', url: 'https://storage.example/first.png' },
        { role: 'reference_video', url: 'https://example.com/clip.mp4' },
        { role: 'reference_audio', url: 'https://storage.example/beat.mp3' },
      ],
    })
    await expect(queryStudioVideo('studio-key', taskId, signal)).resolves.toMatchObject({
      status: 'completed', progress: 100, model: 'seedance2.5', directUrl: videoUrl,
    })
    expect(fetch.mock.calls[3][0]).toBe(`/v1/videos/${taskId}`)
  })

  it('校验按次线路的网络素材协议及数量', async () => {
    const request = {
      ...input, model: 'seedance2.5', groupId: 63,
      first: undefined, last: undefined,
    }
    await expect(buildStudioVideoRequest({
      ...request, references: { image: ['http://example.com/local.png'] },
    })).rejects.toThrow('HTTPS')
    await expect(buildStudioVideoRequest({
      ...request, references: { audio: Array.from({ length: 11 }, () => audio) },
    })).rejects.toThrow('最多支持 10 个参考音频')
  })

  it('Seedance 按秒保留图片、视频、音频链接及混合素材的顺序', async () => {
    const request = {
      ...input, model: 'sdtj-2.5-720p',
      first: undefined, last: undefined, prompt: '参考@图片2和@视频1',
    }
    const body = await buildStudioVideoRequest({
      ...request, references: {
        image: [first, '  https://example.com/image?token=a%2Fb  '],
        video: ['https://example.com/clip.mp4'], audio: ['https://example.com/beat.mp3'],
      },
    }, upload)
    expect(JSON.parse(String(body))).toMatchObject({
      prompt: '参考image_2（第2张参考图片）和video_1（第1段参考视频）',
      generate_audio: true,
      referenceImages: [firstUrl, 'https://example.com/image?token=a%2Fb'],
      referenceVideos: ['https://example.com/clip.mp4'],
      referenceAudios: ['https://example.com/beat.mp3'],
    })
  })

  it.each([
    ['kling-v2.1', 5, 'input_reference'],
    ['veo-3.1-quality', 8, 'reference_images'],
  ])('%s 接受网络首帧', async (model, seconds, field) => {
    const url = 'https://example.com/first.png'
    const body = await buildStudioVideoRequest({
      ...input, model, seconds, first: undefined, last: undefined,
      prompt: '使用@图片1', references: { image: [url] },
    })
    expect(JSON.parse(String(body))).toMatchObject({
      prompt: '使用first_frame（首帧参考图片）',
      [field]: field === 'reference_images' ? [{ url, role: 'first_frame' }] : url,
    })
  })

  it.each(['kling-v4.0', 'veo-3.1-fast', 'sdtj-2.0-720p', 'seedance2.5'])('%s 接受首尾帧链接和本地文件混用', async (model) => {
    const url = 'https://example.com/first.png'
    const body = await buildStudioVideoRequest({
      ...input, model, prompt: '从@首帧过渡到@尾帧', first: url, seconds: model.startsWith('veo') ? 8 : 5,
    }, upload)
    const frames = model.startsWith('kling') ? { input_reference: url, last_frame_image: lastUrl }
      : model.startsWith('veo') ? { reference_images: [{ url, role: 'first_frame' }, { url: lastUrl, role: 'last_frame' }] }
        : { first_image: url, last_image: lastUrl }
    expect(JSON.parse(String(body))).toMatchObject({ prompt: '从first_frame（首帧图片）过渡到last_frame（尾帧图片）', ...frames })
  })

  it.each(['kling-v4.0-flash', 'veo-3.1-lite', 'omni-1.2-flash'])('%s 按素材顺序提交网络图片和本地图片', async (model) => {
    const url = 'https://example.com/image'
    const kling = model.startsWith('kling')
    const body = await buildStudioVideoRequest({
      ...input, model, seconds: kling ? 11 : 8, first: undefined, last: undefined, audio: false,
      references: { image: [url, first] },
    }, upload)
    expect(JSON.parse(String(body))).toMatchObject({
      reference_images: [url, firstUrl],
      ...(kling ? { seconds: '11', ratio: '16:9', audio: true } : {}),
    })
  })

  it('Kling 动作控制允许网络动作视频及本地角色图', async () => {
    const url = 'https://example.com/clip.mp4'
    const body = await buildStudioVideoRequest({
      ...input, model: 'kling-v2.6-motion-control', first: undefined, last: undefined,
      references: { image: [first], video: [url] },
    }, upload)
    expect(JSON.parse(String(body))).toMatchObject({
      input_reference: firstUrl, reference_video: url, orientation: 'FULL', keep_sound: true,
    })
  })

  it('按模型拒绝不受支持的时长和尾帧', async () => {
    await expect(buildStudioVideoRequest({ ...input, model: 'veo-3.1-fast' })).rejects.toThrow('时长')
    await expect(buildStudioVideoRequest({ ...input, seconds: 31 })).rejects.toThrow('时长')
    await expect(buildStudioVideoRequest({ ...input, first: undefined })).rejects.toThrow('尾帧')
    await expect(buildStudioVideoRequest({ ...input, model: 'kling-v2.1', first: undefined, last: undefined })).rejects.toThrow('首帧')
    await expect(buildStudioVideoRequest({ ...input, model: 'omni-1.2-flash', seconds: 15, last: undefined })).rejects.toThrow('竖屏')
  })

  it.each([
    ['kling-v4.0', 'seconds', '30'],
    ['veo-3.1-fast', 'duration', 30],
    ['omni-1.2-flash', 'duration', 30],
    ['seedance2.5', 'duration', 30],
  ])('%s 按协议提交 30 秒时长', async (model, field, value) => {
    const body = await buildStudioVideoRequest({ ...input, model, seconds: 30, ratio: '9:16', first: undefined, last: undefined })
    expect(JSON.parse(String(body))[field]).toBe(value)
  })

  it('按上传顺序提交 Seedance 的本地图片、视频和音频，并在提示词中标明素材', async () => {
    const body = JSON.parse(await buildStudioVideoRequest({
      ...input, model: 'seedance2.0', first: undefined, last: undefined, prompt: '让@图片2跟随＠视频1的动作，使用@音频1',
      references: { image: [first, last], video: [video], audio: [audio] },
    }, upload))
    expect(body).toMatchObject({
      referenceImages: [firstUrl, lastUrl], referenceVideos: [videoUrl], referenceAudios: [audioUrl],
      prompt: '让image_2（第2张参考图片）跟随video_1（第1段参考视频）的动作，使用audio_1（第1段参考音频）',
    })
    expect(body).not.toHaveProperty('first_image')
  })

  it('Kling 多图提交时长并开启音频，Google 多图以无首尾帧角色的数组提交', async () => {
    const refs = { ...input, first: undefined, last: undefined, prompt: '让@图片1动起来', references: { image: [first, last] } }
    const kling = await buildStudioVideoRequest({ ...refs, seconds: 30, audio: false }, upload)
    expect(JSON.parse(kling)).toMatchObject({ reference_images: [firstUrl, lastUrl], seconds: '30', audio: true })
    const google = await buildStudioVideoRequest({ ...refs, model: 'veo-3.1-lite', seconds: 8 }, upload)
    expect(JSON.parse(String(google)).reference_images).toEqual([firstUrl, lastUrl])
    const omni = await buildStudioVideoRequest({ ...refs, model: 'omni-1.2-flash', seconds: 8 }, upload)
    expect(JSON.parse(String(omni)).reference_images).toEqual(JSON.parse(String(google)).reference_images)
  })

  it('仅支持首帧的模型用统一入口的图片作为首帧', async () => {
    const refs = { ...input, first: undefined, last: undefined, prompt: '使用@图片1', references: { image: [first] } }
    const kling = await buildStudioVideoRequest({ ...refs, model: 'kling-v2.1' }, upload)
    expect(JSON.parse(String(kling))).toMatchObject({
      prompt: '使用first_frame（首帧参考图片）',
      input_reference: firstUrl,
    })
    const veo = await buildStudioVideoRequest({ ...refs, model: 'veo-3.1-quality', seconds: 8 }, upload)
    expect(JSON.parse(String(veo)).reference_images).toEqual([{ url: firstUrl, role: 'first_frame' }])
    await expect(buildStudioVideoRequest({ ...refs, model: 'veo-3.1-quality', seconds: 8, references: { image: [first, last] } })).rejects.toThrow('最多支持 1 个')
  })

  it('Kling 动作控制提交角色图和动作视频，时长由视频决定', async () => {
    const motion = { ...input, model: 'kling-v2.6-motion-control', first: undefined, last: undefined, prompt: '让@图片1跟随@视频1', references: { image: [first], video: [video] } }
    const body = await buildStudioVideoRequest(motion, upload)
    expect(JSON.parse(body)).toEqual({
      model: motion.model, prompt: '让image_1（第1张参考图片）跟随video_1（第1段参考视频）',
      input_reference: firstUrl, reference_video: videoUrl, orientation: 'FULL', keep_sound: true, resolution: '720p',
    })
    await expect(buildStudioVideoRequest({ ...motion, prompt: '镜头推进', references: { image: [first] } })).rejects.toThrow('一段动作参考视频')
    const mov = new File(['video'], 'clip.mov', { type: 'video/quicktime' })
    await expect(buildStudioVideoRequest({ ...motion, references: { image: [first], video: [mov] } })).rejects.toThrow('MP4 或 WebM')
  })

  it('在统一上传入口中识别媒体类型，包括浏览器标作 MP4 的 M4A 音频', () => {
    const m4a = new File(['audio'], 'beat.m4a', { type: 'video/mp4' })
    const unknown = new File(['text'], 'notes.txt', { type: 'text/plain' })
    expect([first, video, audio, m4a, unknown].map(getStudioVideoReferenceKind)).toEqual(['image', 'video', 'audio', 'audio', undefined])
  })

  it('拒绝悬空引用、冲突模式和当前模型不支持的素材', async () => {
    await expect(buildStudioVideoRequest({ ...input, prompt: '使用@图片1' })).rejects.toThrow('@图片1')
    await expect(buildStudioVideoRequest({ ...input, prompt: '使用@图片0' })).rejects.toThrow('@图片0')
    await expect(buildStudioVideoRequest({ ...input, references: { image: [first] } })).rejects.toThrow('分开使用')
    await expect(buildStudioVideoRequest({ ...input, first: undefined, last: undefined, references: { audio: [audio] } })).rejects.toThrow('不支持参考音频')
    expect(removeStudioVideoMention('使用@图片1、@图片2和@音频1', 'image', 1)).toBe('使用、@图片1和@音频1')
  })

  it('用 409 返回的任务 ID 继续查询原任务并读取成片', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ error: { code: 'submission_unconfirmed' }, data: { task_id: 'video_abc' } }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ status: 'completed', progress: 100, url: '/v1/videos/video_abc/content' }))
      .mockResolvedValueOnce(new Response('video bytes', { headers: { 'Content-Type': 'video/mp4' } }))
    const key = 'test-key'
    const id = await createStudioVideo(key, { ...input, model: 'sdtj-2.0-720p', first: undefined, last: undefined }, signal)
    expect(id).toBe('video_abc')
    expect(await queryStudioVideo(key, id, signal)).toMatchObject({ status: 'completed', progress: 100, directUrl: undefined })
    expect((await loadStudioVideoContent(key, id, signal)).type).toBe('video/mp4')
    expect(fetchMock.mock.calls.map(([path, options]) => [path, new Headers(options?.headers).get('Authorization')])).toEqual([
      ['/v1/videos', 'Bearer test-key'], ['/v1/videos/video_abc', 'Bearer test-key'], ['/v1/videos/video_abc/content', 'Bearer test-key'],
    ])
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('Content-Type')).toBe('application/json')
  })
})
