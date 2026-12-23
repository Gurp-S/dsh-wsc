import {parseStateCapOmission,retainStateCapRows} from './state-cap-identity.js'
import { parseAuthorizationActionRow } from './authorization-row.js'
import { byteLength } from './bytes.js'

const FIELDS = ['done', 'open', 'next', 'unknown']
// The reference field cap is 6 rows. `stateRows` raises the producer-side cap,
// so every reader must accept what a configured run can publish; the default
// producer still writes 6.
export const MAX_STATE_ROWS = 24
export const CURRENT_STATE_HEADING = '## Current state (model account; unverified)'
// Explicit "no next action" markers. They are decisions, not gaps: a request
// that asks for nothing must not read as an unknown state, and an unattributable
// action must not read as "nothing to do".
export const NEXT_NONE = 'None (latest request asks for no action)'
export const NEXT_UNKNOWN = 'No next action attributable'
export const LIFECYCLE_NEXT_HEADING = '## Next step (current authorization; model account)'
export const AUTH_NEXT_HEADING = '## Next step (current authorization; source-bound model account)'
export const LIFECYCLE_NEXT_NONE = 'None (no currently authorized action)'
const LIFECYCLE_OPEN = 'Open (work remaining; not authorization)'
const LIFECYCLE_STATE = Symbol('wsc lifecycle state')
const isLifecycle = state => state?.[LIFECYCLE_STATE] === true
const markLifecycle = state => {
  if (state && !isLifecycle(state)) Object.defineProperty(state, LIFECYCLE_STATE, { value: true })
  return state
}
const AUTH_STATE = Symbol('wsc source-bound authorization state')
const isAuthorization = state => state?.[AUTH_STATE] === true
export const markAuthorization = state => {
  markLifecycle(state)
  if (state && !isAuthorization(state)) Object.defineProperty(state, AUTH_STATE, { value: true })
  return state
}
const copyStateMode = (target, source) => isAuthorization(source) ? markAuthorization(target) : isLifecycle(source) ? markLifecycle(target) : target

export function parseCheckpointState(value, maxRows = MAX_STATE_ROWS) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== FIELDS.length) return null
  const limit = Number.isInteger(maxRows) && maxRows >= 1 ? Math.min(MAX_STATE_ROWS, maxRows) : 6
  const state = {}
  for (const key of FIELDS) {
    const rows = value[key]
    if (!Array.isArray(rows) || rows.length > limit ||
        rows.some(row => typeof row !== 'string' || !row.trim() || /[\r\n]/.test(row))) return null
    state[key] = rows.map(row => row.trim())
  }
  // An open item without a next action is a legitimate state: the newest request
  // may ask for nothing, and the renderer says so explicitly. Rejecting it here
  // used to force the caller to demote every open row into `unknown`.
  return FIELDS.some(key => state[key].length) ? copyStateMode(state, value) : null
}

export function mechanicalCheckpointState(prior = '') {
  const unknown = prior.trim().replace(/\s+/g, ' ')
  return { done: [], open: [], next: [], unknown: [
    unknown ? `Prior model account: ${unknown}` : 'No verified work state recorded in this region.',
  ] }
}

const PRIOR_SCOPE = 'Previous handoff state. Current applicability unverified.'
const PRIOR_OPEN = 'Previous open item; no transition in current account: '

function priorOpenItem(note) {
  const row = note.startsWith(`${PRIOR_SCOPE} `) ? note.slice(PRIOR_SCOPE.length + 1) : note
  return row.startsWith(PRIOR_OPEN) ? row.slice(PRIOR_OPEN.length) : null
}

export function carryCheckpointState(value, maxRows = MAX_STATE_ROWS) {
  const state = parseCheckpointState(value, maxRows)
  if (!state) return null
  // New-mode Next rows are prior proposals, never a currently authorized
  // action after carrying. Keep their account but remove their active effect.
  const priorActions = isLifecycle(state) ? state.next.map(row =>
    `Previous proposed action; current authorization unverified: ${row}`) : []
  if (isLifecycle(state)) state.next = []
  // Exact cap disclosures remain historical even if the narrow row cap
  // displaces the ordinary leading prior-scope marker.
  state.unknown = state.unknown.map(row => parseStateCapOmission(row) && !row.startsWith(PRIOR_SCOPE) ? `${PRIOR_SCOPE} ${row}` : row)
  if (state.unknown[0]?.startsWith(PRIOR_SCOPE)) {
    state.unknown = retainStateCapRows([state.unknown[0], ...priorActions, ...state.unknown.slice(1)], maxRows)
    return state.unknown === null ? null : state
  }
  const [first, ...rest] = state.unknown
  // The field cap is the configured row cap; carrying the prior-scope note
  // must not push the object past it, or `parseCheckpointState` rejects the
  // whole state.
  state.unknown = retainStateCapRows([first ? `${PRIOR_SCOPE} ${first}` : PRIOR_SCOPE, ...priorActions, ...rest], maxRows)
  return state.unknown === null ? null : state
}

export function preservePriorOpenScope(fresh, previous, maxRows = MAX_STATE_ROWS) {
  const state = parseCheckpointState(fresh, maxRows)
  if (!state || !previous) return state
  const priorOpen = [...previous.open, ...previous.unknown.map(priorOpenItem).filter(Boolean)]
  const notes = priorOpen.filter(item => !state.open.includes(item)).map(item => `${PRIOR_OPEN}${item}`)
  const unknown = [...new Set([...state.unknown, ...notes])]
  const combined = { ...state, unknown }
  return parseCheckpointState(copyStateMode(combined, state), maxRows)
}

export function fitCheckpointState(state, budget, nextState = '', maxRows = MAX_STATE_ROWS) {
  // The fit has to measure the block the caller will actually publish: a state
  // with an empty `next` and an explicit marker renders one line longer.
  const limit = Number.isInteger(maxRows) && maxRows >= 1 ? Math.min(MAX_STATE_ROWS, maxRows) : 6
  const fits = candidate => byteLength(renderCheckpointState(candidate, nextState, { lifecycle: isLifecycle(state), authorization: isAuthorization(state) })) <= budget
  if (fits(state)) return state
  const scope = state.unknown[0]?.startsWith(PRIOR_SCOPE) ? `${PRIOR_SCOPE} ` : ''
  const unresolved = state.unknown.filter(note => priorOpenItem(note) !== null || parseStateCapOmission(note) !== null)
  const packed = { done: [], open: [...state.open], next: [...state.next],
    unknown: [`${scope}Some state entries omitted due to checkpoint budget.`, ...unresolved] }
  if (packed.unknown.length > limit) return null
  if (!fits(packed)) return null
  for (const field of ['unknown', 'done']) {
    for (const entry of state[field]) {
      if (packed[field].length >= limit) break
      if (packed[field].includes(entry)) continue
      const next = { ...packed, [field]: [...packed[field], entry] }
      if (fits(next)) packed[field].push(entry)
    }
  }
  return copyStateMode(packed, state)
}

const CATEGORY_ROW = /^(?:Acceptance|Blocker|Gap) — /
// In the rendered summary each unknown row is a list item (`- …`).
const CATEGORY_ROW_PREFIX = /^- (?:Acceptance|Blocker|Gap) — /

/**
 * Render the state block.
 *
 * @param {object} state four-field state.
 * @param {''|'none'|'unknown'} [nextState] explicit declaration when `next` is empty.
 */
export function renderCheckpointState(state, nextState = '', { lifecycle = isLifecycle(state), authorization = isAuthorization(state) } = {}) {
  if (authorization) { lifecycle = true; for (const row of state.next) parseAuthorizationActionRow(row) }
  const marker = lifecycle && state.next.length === 0 && nextState === '' ? 'unknown' : nextState
  const items = (key, label) => state[key].map((row) =>
    `- ${label === 'Unknown' && CATEGORY_ROW.test(row) ? '' : `${label}: `}${row}`)
  const nextRows = state.next.length > 0
    ? items('next', 'Next')
    : marker === 'none'
      ? [`- ${lifecycle ? LIFECYCLE_NEXT_NONE : NEXT_NONE}`]
      : marker === 'unknown'
        ? [`- ${NEXT_UNKNOWN}`]
        : []
  return [
    CURRENT_STATE_HEADING, ...items('done', 'Done'),
    authorization ? AUTH_NEXT_HEADING : lifecycle ? LIFECYCLE_NEXT_HEADING : '## Next step', ...nextRows,
    // "Open" is settled work that is not implemented yet; the label says so,
    // because a bare Open row reads as "the user never decided".
    '## Open / Unknown', ...items('open', lifecycle ? LIFECYCLE_OPEN : 'Open (action pending)'), ...items('unknown', 'Unknown'),
  ].join('\n')
}

/** Recognize the contiguous, engine-rendered state block of a prior handoff. */
export function readCheckpointState(text) {
  if (typeof text !== 'string') return null
  const lines = text.split(/\r?\n/)
  const start = lines.indexOf(CURRENT_STATE_HEADING)
  if (start < 0) return null
  const state = { done: [], open: [], next: [], unknown: [] }
  let at = start + 1
  const take = (key, ...labels) => {
    const prefixes = labels.map((label) => `- ${label}: `)
    for (;;) {
      const prefix = prefixes.find((candidate) => lines[at]?.startsWith(candidate))
      if (prefix === undefined) break
      state[key].push(lines[at++].slice(prefix.length))
    }
  }
  take('done', 'Done')
  const heading = lines[at++]
  const authorization = heading === AUTH_NEXT_HEADING
  const lifecycle = authorization || heading === LIFECYCLE_NEXT_HEADING
  if (!lifecycle && heading !== '## Next step') return null
  // The markers are declarations; never turn a no-authorized-action verdict into Next.
  let markers = 0
  while (at < lines.length && [ `- ${NEXT_NONE}`, `- ${LIFECYCLE_NEXT_NONE}`, `- ${NEXT_UNKNOWN}` ].includes(lines[at])) {
    if (lifecycle && lines[at] === `- ${NEXT_NONE}`) return null
    markers += 1; at += 1
  }
  take('next', 'Next')
  if (lifecycle && (state.next.length ? markers !== 0 || state.next.some(row => !/\(承 u[1-9]\d*\)$/.test(row)) : markers !== 1)) return null
  if (authorization) { try { for (const row of state.next) parseAuthorizationActionRow(row) } catch { return null } }
  if (lines[at++] !== '## Open / Unknown') return null
  // Old handoffs wrote `Open:`; new ones say the work is settled but pending.
  take('open', LIFECYCLE_OPEN, 'Open (action pending)', 'Open')
  // Categorised rows (`Acceptance — …`, `Blocker — …`, `Gap — …`) render
  // without the `Unknown: ` prefix; the parser must read them back as unknown
  // rows, otherwise the state read from the summary no longer equals the state
  // the engine wrote and the whole checkpoint is rejected as state_required.
  const takeUnknown = () => {
    const prefix = '- Unknown: '
    while (at < lines.length) {
      const line = lines[at]
      if (line.startsWith(prefix)) {
        state.unknown.push(line.slice(prefix.length))
        at += 1
        continue
      }
      if (CATEGORY_ROW_PREFIX.test(line)) {
        state.unknown.push(line.slice(2))
        at += 1
        continue
      }
      break
    }
  }
  takeUnknown()
  return !lines[at] || lines[at].startsWith('## ') ? parseCheckpointState(authorization ? markAuthorization(state) : lifecycle ? markLifecycle(state) : state) : null
}

/** Read the explicit next-state marker from a rendered block. */
export function readNextState(text) {
  if (typeof text !== 'string') return ''
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex(line => line === '## Next step' || line === LIFECYCLE_NEXT_HEADING || line === AUTH_NEXT_HEADING)
  if (start < 0) return ''
  for (let at = start + 1; at < lines.length; at += 1) {
    if (lines[at] === '## Open / Unknown') return ''
    if (lines[at] === `- ${NEXT_NONE}` || lines[at] === `- ${LIFECYCLE_NEXT_NONE}`) return 'none'
    if (lines[at] === `- ${NEXT_UNKNOWN}`) return 'unknown'
  }
  return ''
}

export function assertCheckpointState(checkpoint) {
  const state = parseCheckpointState(checkpoint?.state)
  if (!state) throw new Error('wsc: state_required')
  const published = checkpointStateFromSummary(checkpoint.summary)
  const nextState = checkpoint?.nextState ?? readNextState(summaryText(checkpoint?.summary))
  const mode = { lifecycle: isLifecycle(published), authorization: isAuthorization(published) }
  if (checkpoint?.authorizationContract === true && !mode.authorization) throw new Error('wsc: state_required')
  if (!published || (mode.lifecycle && readNextState(summaryText(checkpoint?.summary)) !== nextState) ||
      renderCheckpointState(state, nextState, mode) !== renderCheckpointState(published, nextState, mode)) {
    throw new Error('wsc: state_required')
  }
}

function summaryText(summary) {
  return Array.isArray(summary) ? summary.find(block => block?.type === 'text')?.text : undefined
}

export function checkpointStateFromSummary(summary) {
  return readCheckpointState(summaryText(summary))
}
