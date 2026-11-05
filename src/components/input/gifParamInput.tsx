import { useEffect, useRef, useState } from 'react'
import type { TaskParams } from '../../types'
import { GIF_PARAM_LIMITS, normalizeGifParams } from '../../lib/gifParams'

export default function GifParamInput({ paramKey, value, onChange }: {
  paramKey: 'frame_count' | 'frame_duration_ms'
  value: number
  onChange: (patch: Partial<TaskParams>) => void
}) {
  const [input, setInput] = useState(String(value))
  const latestRef = useRef({ input, value, onChange, paramKey })
  latestRef.current = { input, value, onChange, paramKey }
  const limits = GIF_PARAM_LIMITS[paramKey]

  useEffect(() => setInput(String(value)), [value])
  // 弹层卸载可能不会触发 blur，保留最后一次输入。
  useEffect(() => () => {
    const latest = latestRef.current
    const next = normalizeGifParams({ [latest.paramKey]: latest.input.trim() ? Number(latest.input) : latest.value })[latest.paramKey]
    if (next !== latest.value) latest.onChange({ [latest.paramKey]: next })
  }, [])

  return (
    <label className="relative flex items-center justify-between gap-3">
      <span className="text-gray-500 dark:text-gray-400">{paramKey === 'frame_count' ? '帧数' : '每帧时长（毫秒）'}</span>
      <input
        type="number"
        min={limits.min}
        max={limits.max}
        step={1}
        value={input}
        onChange={(e) => {
          setInput(e.target.value)
          const next = Number(e.target.value)
          if (e.target.value.trim() && Number.isInteger(next) && next >= limits.min && next <= limits.max) {
            onChange({ [paramKey]: next })
          }
        }}
        onBlur={() => {
          const next = normalizeGifParams({ [paramKey]: input.trim() ? Number(input) : value })[paramKey]
          setInput(String(next))
          if (next !== value) onChange({ [paramKey]: next })
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        title={`${limits.min}～${limits.max}`}
        className="w-28 px-3 py-1.5 rounded-xl border border-transparent bg-black/[0.04] dark:bg-white/[0.06] focus:border-blue-300 dark:focus:border-blue-500/50 focus:outline-none text-xs transition-all duration-200"
      />
    </label>
  )
}
