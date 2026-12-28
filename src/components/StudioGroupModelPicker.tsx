import type { EligibleSub2APIStudioKey } from '../lib/sub2apiStudio'
import Select from './Select'

interface StudioGroupModelPickerProps {
  label: string
  keys: EligibleSub2APIStudioKey[]
  keyId?: number
  model: string
  models: string[]
  loading: boolean
  error?: string
  disabled?: boolean
  compact?: boolean
  menuInViewport?: boolean
  selectKey: (id: number) => void
  selectModel: (model: string) => void
}

const SELECT_CLASS = 'border border-gray-200/70 bg-white/70 text-gray-700 shadow-sm dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-gray-200'

export default function StudioGroupModelPicker({ label, keys, keyId, model, models, loading, error, disabled, compact, menuInViewport, selectKey, selectModel }: StudioGroupModelPickerProps) {
  const selectClass = `${SELECT_CLASS} ${compact ? 'h-8 rounded-lg px-2 text-sm' : 'h-10 rounded-xl px-3 text-sm'}`
  const labelClass = `block text-xs text-gray-500 dark:text-gray-400 ${compact ? 'mb-0.5' : 'mb-1'}`
  return (
    <div className="space-y-1.5">
      <div className={`grid ${compact ? 'grid-cols-2 gap-2 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : 'grid-cols-1 gap-3 sm:grid-cols-2'}`}>
        <div className="min-w-0" role="group" aria-label={`${label}分组`}>
          <span className={labelClass}>{label}分组</span>
          <Select value={keyId ?? '暂无可用分组'} onChange={(value) => selectKey(Number(value))}
            options={keys.map((key) => ({ label: `${key.groupName} · ${key.name}`, value: key.id }))}
            disabled={disabled || !keys.length} className={selectClass} showValueTooltips menuInViewport={menuInViewport} />
        </div>
        <div className="min-w-0" role="group" aria-label={`${label}模型`}>
          <span className={labelClass}>{label}模型</span>
          <Select value={model || '请选择模型'} onChange={(value) => selectModel(String(value))}
            options={models.map((id) => ({ label: id, value: id }))}
            disabled={disabled || loading || !models.length} className={selectClass} showValueTooltips menuInViewport={menuInViewport} />
        </div>
      </div>
      {loading && <p role="status" className="text-xs text-gray-500">正在获取模型…</p>}
      {!loading && error && <p role="alert" className="text-xs text-red-500">模型列表获取失败（{error}）</p>}
      {!loading && !error && keys.length > 0 && !models.length && <p className="text-xs text-gray-500">当前分组暂无可用模型</p>}
    </div>
  )
}
