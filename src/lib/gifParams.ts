import { DEFAULT_PARAMS, type TaskParams } from '../types'

export const GIF_PARAM_LIMITS = {
  frame_count: { min: 2, max: 64 },
  frame_duration_ms: { min: 20, max: 2000 },
}

export function normalizeGifParams(params: { frame_count?: unknown; frame_duration_ms?: unknown }) {
  const result = {
    frame_count: DEFAULT_PARAMS.frame_count,
    frame_duration_ms: DEFAULT_PARAMS.frame_duration_ms,
  }
  for (const key of ['frame_count', 'frame_duration_ms'] as const) {
    const value = params[key]
    if (typeof value === 'number' && Number.isFinite(value)) {
      result[key] = Math.min(GIF_PARAM_LIMITS[key].max, Math.max(GIF_PARAM_LIMITS[key].min, Math.round(value)))
    }
  }
  return result
}

export function getGifRequestParams(params: TaskParams) {
  return params.output_format === 'gif' ? normalizeGifParams(params) : {}
}
