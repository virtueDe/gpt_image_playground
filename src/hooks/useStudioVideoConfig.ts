import { useEffect, useState } from 'react'
import { loadStudioModels, type EligibleSub2APIStudioKey } from '../lib/sub2apiStudio'

export function useStudioVideoConfig(keys: EligibleSub2APIStudioKey[], enabled: boolean) {
  const [selection, setSelection] = useState<{ keyId: number }>()
  const [modelsByKey, setModelsByKey] = useState<Record<number, string>>({})
  const [result, setResult] = useState<{ key: EligibleSub2APIStudioKey; selection: typeof selection; models: string[]; error: string }>()
  const key = keys.find((item) => item.id === selection?.keyId) ?? keys[0]

  useEffect(() => {
    if (!enabled || !key) return
    const controller = new AbortController()
    loadStudioModels(window.location.origin, key.key, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]))
      .then((models) => {
        if (!controller.signal.aborted) setResult({ key, selection, models, error: '' })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResult({ key, selection, models: [], error: error instanceof Error ? error.message : String(error) })
      })
    return () => controller.abort()
  }, [enabled, key, selection])

  const current = enabled && result?.key === key && result?.selection === selection ? result : undefined
  const models = current?.models ?? []
  const preferred = key && modelsByKey[key.id]
  const model = preferred && models.includes(preferred) ? preferred : models[0] ?? ''
  return {
    keys,
    selectedKey: key,
    keyId: key?.id,
    model,
    models,
    loading: Boolean(key && !current),
    error: current?.error ?? '',
    selectKey: (keyId: number) => setSelection({ keyId }),
    selectModel: (next: string) => {
      if (key && models.includes(next)) setModelsByKey((previous) => ({ ...previous, [key.id]: next }))
    },
  }
}
