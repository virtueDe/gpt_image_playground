// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { DEFAULT_PARAMS } from '../../types'
import GifParamInput from './gifParamInput'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('GIF 帧参数输入', () => {
  it('允许逐位输入时长，在失焦和关闭弹层时修正越界值', async () => {
    let saved = { ...DEFAULT_PARAMS }
    function Panel() {
      const [params, setParams] = useState(saved)
      return <GifParamInput paramKey="frame_duration_ms" value={params.frame_duration_ms} onChange={(patch) => {
        saved = { ...saved, ...patch }
        setParams(saved)
      }} />
    }
    const el = document.createElement('div')
    document.body.append(el)
    const root = createRoot(el)
    await act(async () => root.render(<Panel />))
    const input = el.querySelector('input')!
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    try {
      expect(input.value).toBe('200')
      expect(input.min).toBe('20')
      expect(input.max).toBe('2000')
      await act(async () => {
        setValue.call(input, '1')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(input.value).toBe('1')
      expect(saved.frame_duration_ms).toBe(200)
      await act(async () => {
        setValue.call(input, '100')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(saved.frame_duration_ms).toBe(100)
      await act(async () => {
        setValue.call(input, '2500')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
      expect(input.value).toBe('2000')
      expect(saved.frame_duration_ms).toBe(2000)
      await act(async () => {
        setValue.call(input, '19')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    } finally {
      await act(async () => root.unmount())
      el.remove()
    }
    expect(saved.frame_duration_ms).toBe(20)
  })
})
