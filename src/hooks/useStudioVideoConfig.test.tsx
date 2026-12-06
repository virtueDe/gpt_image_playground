// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useStudioVideoConfig } from './useStudioVideoConfig'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => { vi.restoreAllMocks() })

describe('useStudioVideoConfig', () => {
  it('按所选分组获取所有模型，重新选择时刷新，并忽略旧分组请求', async () => {
    const keys = [
      { id: 1, name: 'A', key: 'key-a', groupId: 63, groupName: '特价视频', groupPlatform: 'openai' },
      { id: 2, name: 'B', key: 'key-b', groupId: 64, groupName: '视频', groupPlatform: 'openai' },
    ]
    const pending: Array<(response: Response) => void> = []
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise((resolve) => pending.push(resolve)))
    const root = createRoot(document.createElement('div'))
    let config!: ReturnType<typeof useStudioVideoConfig>
    function Harness() {
      config = useStudioVideoConfig(keys, true)
      return null
    }

    try {
      await act(async () => root.render(<Harness />))
      await act(async () => config.selectKey(2))
      expect(fetchMock.mock.calls.map(([url, init]) => [url, new Headers(init?.headers).get('Authorization')])).toEqual([
        [`${window.location.origin}/v1/models`, 'Bearer key-a'],
        [`${window.location.origin}/v1/models`, 'Bearer key-b'],
      ])
      expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true)

      await act(async () => pending[1](Response.json({ data: [{ id: 'Studio/Current-Alias' }, { id: 'second-alias' }] })))
      await act(async () => pending[0](Response.json({ data: [{ id: 'outdated-alias' }] })))
      expect(config.models).toEqual(['Studio/Current-Alias', 'second-alias'])
      expect(config.model).toBe('Studio/Current-Alias')
      await act(async () => config.selectModel('second-alias'))
      expect(config.model).toBe('second-alias')

      await act(async () => config.selectKey(2))
      expect(config).toMatchObject({ models: [], model: '', loading: true })
      expect(new Headers(fetchMock.mock.calls[2][1]?.headers).get('Authorization')).toBe('Bearer key-b')
      await act(async () => config.selectKey(2))
      expect(fetchMock.mock.calls[2][1]?.signal?.aborted).toBe(true)
      await act(async () => pending[3](Response.json({ data: [{ id: 'Studio/Replacement-Alias' }] })))
      await act(async () => pending[2](Response.json({ data: [{ id: 'second-alias' }] })))
      expect(config).toMatchObject({ models: ['Studio/Replacement-Alias'], model: 'Studio/Replacement-Alias', loading: false })
    } finally {
      act(() => root.unmount())
    }
  })
})
