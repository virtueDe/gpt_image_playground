import { useEffect, useState } from 'react'
import { loadStudioModels, type EligibleSub2APIStudioKey } from '../lib/sub2apiStudio'
import { getStudioVideoModel } from '../lib/studioVideoApi'

export function useStudioVideoConfig(keys: EligibleSub2APIStudioKey[], enabled: boolean) {
  const [keyId, setKeyId] = useState<number>()
  const [modelsByKey, setModelsByKey] = useState<Record<number, string>>({})
  const [result, setResult] = useState<{ key: EligibleSub2APIStudioKey; models: string[]; error: string }>()
  const key = keys.find((item) => item.id === keyId) ?? keys[0]

  useEffect(() => {
    if (!enabled || !key) return
    const controller = new AbortController()
    loadStudioModels(window.location.origin, key.key, AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]))
      .then((models) => {
        if (!controller.signal.aborted) setResult({ key, models: models.filter((id) => getStudioVideoModel(id, key.groupId)), error: '' })
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResult({ key, models: [], error: error instanceof Error ? error.message : String(error) })
      })
    return () => controller.abort()
  }, [enabled, key])

  const current = enabled && result?.key === key ? result : undefined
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
    selectKey: setKeyId,
    selectModel: (next: string) => {
      if (key && models.includes(next)) setModelsByKey((previous) => ({ ...previous, [key.id]: next }))
    },
  }
}
