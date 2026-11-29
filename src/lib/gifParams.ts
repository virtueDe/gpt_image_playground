import { DEFAULT_PARAMS, GIF_FRAME_COUNT_RANGE, GIF_FRAME_DURATION_RANGE, type TaskParams } from '../types'

export const GIF_PARAM_LIMITS = {
  frame_count: GIF_FRAME_COUNT_RANGE,
  frame_duration_ms: GIF_FRAME_DURATION_RANGE,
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
