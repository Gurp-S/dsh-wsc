/**
 * Pressure decision, ported from XENYON `memory/wsc_timing.py::decide`.
 *
 * Integer cross multiplication keeps floor rounding from admitting a request
 * below the real threshold on small or non-round capacities.
 *
 * @param {number} inputTokens current complete-request estimate.
 * @param {number} capacity declared context capacity.
 * @param {{ modelRequested?: boolean, notified?: boolean, warnPercent?: number, forcePercent?: number }} options
 * @returns {{ tokens: number, capacity: number, action: 'capacity'|'model'|'keep', notify: boolean }}
 */
export function decide(inputTokens, capacity, options = {}) {
  const tokens = Math.max(0, Math.trunc(inputTokens || 0))
  const limit = Math.max(0, Math.trunc(capacity || 0))
  const warnTokens = Number.isFinite(options.warnTokens) ? Math.trunc(options.warnTokens) : null
  const forceTokens = Number.isFinite(options.forceTokens) ? Math.trunc(options.forceTokens) : null
  const warnPercent = Math.trunc(options.warnPercent ?? 80)
  const forcePercent = Math.trunc(options.forcePercent ?? 85)
  const forced = limit > 0
    && (forceTokens !== null ? tokens >= forceTokens : tokens * 100 >= limit * forcePercent)
  const warned = limit > 0
    && (warnTokens !== null ? tokens >= warnTokens : tokens * 100 >= limit * warnPercent)
  const notify = warned && options.notified !== true
  const action = forced ? 'capacity' : options.modelRequested === true ? 'model' : 'keep'
  return { tokens, capacity: limit, action, notify }
}

/**
 * Resolve the soft and hard lines for one session.
 *
 * Ratio mode is the historical behavior. Token mode is for deployments whose
 * window does not fit a ratio: the soft line is an absolute threshold and the
 * hard line is that threshold plus a margin of the model window, so the model
 * owns ordinary compaction and the hard line still bounds the delay.
 *
 * @param {{ warnTokens?: number, forceMarginRatio?: number, forceMarginTokens?: number,
 *   warnRatio?: number, forceRatio?: number, budget?: number, capacity?: number }} input
 * @returns {{ mode: 'ratio'|'tokens', warnTokens: number|null, forceTokens: number|null,
 *   warnPercent: number, forcePercent: number }}
 */
export function thresholdPlan(input = {}) {
  const budget = Math.max(0, Math.trunc(input.budget || 0))
  const capacity = Math.max(0, Math.trunc(input.capacity || 0))
  const warnTokens = Number.isFinite(input.warnTokens) ? Math.trunc(input.warnTokens) : 0
  if (warnTokens > 0 && budget > 0 && warnTokens < budget) {
    const marginRatio = Math.min(0.2, Math.max(0, Number(input.forceMarginRatio ?? 0.03)))
    const marginTokens = Number.isFinite(input.forceMarginTokens) && input.forceMarginTokens > 0
      ? Math.trunc(input.forceMarginTokens)
      : Math.round(capacity * marginRatio)
    const forceTokens = Math.min(budget, warnTokens + Math.max(0, marginTokens))
    return {
      mode: 'tokens',
      warnTokens,
      forceTokens,
      warnPercent: Math.ceil((warnTokens * 100) / budget),
      forcePercent: Math.ceil((forceTokens * 100) / budget),
    }
  }
  const warnPercent = Math.round(Number(input.warnRatio ?? 0.8) * 100)
  const forcePercent = Math.max(warnPercent, Math.round(Number(input.forceRatio ?? 0.8) * 100))
  return { mode: 'ratio', warnTokens: null, forceTokens: null, warnPercent, forcePercent }
}

/**
 * Cooperative override, ported from `memory/wsc_cooperative_compaction.py::adjust`.
 *
 * Below the hard boundary an early pressure action becomes a soft request, so
 * the model owns ordinary compaction and the declared capacity owns the hard
 * boundary.
 *
 * @param {{ action: string, tokens: number, capacity: number, notify: boolean }} timing
 * @param {number} forcePercent hard boundary percentage.
 * @returns the same timing, or one with `action: 'keep'`.
 */
export function adjust(timing, forcePercent = 85, forceTokens = null) {
  const forced = Number.isFinite(forceTokens) && forceTokens > 0
    ? timing.tokens >= forceTokens
    : timing.tokens * 100 >= timing.capacity * Math.trunc(forcePercent)
  if (
    timing.capacity > 0 &&
    timing.action === 'capacity' &&
    !forced
  ) {
    return { ...timing, action: 'keep' }
  }
  return timing
}

/**
 * Percentage of capacity currently used, truncated to one decimal.
 *
 * @param {number} tokens measured tokens.
 * @param {number} capacity declared capacity.
 * @returns {number} percentage, or 0 without capacity.
 */
export function usedPercent(tokens, capacity) {
  if (!(capacity > 0)) return 0
  return Math.round((tokens * 1000) / capacity) / 10
}
