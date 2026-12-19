/**
 * Engine-owned work state, ported from `live.py::engine_state` and
 * `receipts_from_events`.
 *
 * The ledger keeps conclusions; this projection keeps the relations a resume
 * decision needs: the latest edit payload, whether it still matches an active
 * requirement, what the check covers, and who originated the requirement. No
 * model call is involved.
 */
import { toolResultOf } from './projection.js'
import { checkSummary, checkSummaryText } from './check-summary.js'
import { looksLikeError, relativePath, termsOf } from './values.js'
import { MAX_STATE_ROWS } from './checkpoint-state.js'

const THIN_PATH = /[A-Za-z0-9_./\\-]+\.(?:py|js|mjs|ts|tsx|json|md|yml|yaml|txt|cjs)/g
const STATE_STOP = new Set(['round', 'change', 'file', 'source', 'test', 'tests', 'pass', 'result', 'ok',
  'continue', 'latest', 'current', 'after', 'before', 'edit', 'edits', 'path',
  'requirement', 'requirements', 'policy', 'the', 'and', 'for', 'with'])
const STATE_WORDS = ['async', 'await', 'synchronous', 'asynchronous']
const REQ_STOP = new Set(['requirement', 'must', 'should', 'then', 'with', 'from', 'that', 'this',
  'have', 'also', 'only', 'will', 'using', 'use', 'the', 'and', 'for', 'not',
  'exact', 'current', 'version', 'file', 'files', 'continue', 'please'])
// A check must be an actual test/gate invocation. A bare substring match made
// `Test-Path`, `Select-Object …CommandLine` and process listings count as
// checks, so unrelated edits were reported as verified.
export const TEST_COMMAND = /(?:\bnode\s+--test\b|\b(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b|\b(?:py|python)(?:3(?:\.\d+)?)?\s+-m\s+pytest\b|\bpytest\b|\bvitest\b|\bjest\b|\bgo\s+test\b|\bcargo\s+test\b|\bcheck_gate\b|\bchangedetect\s+check\b)/i
// Anchored at a line start: a documentation sentence that merely mentions
// "next:" is not a recorded action. The value stops at the line end so one
// example cannot swallow the following prose.
const NEXT_LINE = /^[ \t]*(?:[-*+]\s+)?next(?:\s+(?:step|action))?\s*:\s*(.+?)[ \t]*$/gim
const CHANGE_WORDS = /(?:\b(?:change|changed|instead|no longer|do not|don't|revert|undo|replace|cancel|restore)\b|改为|改成|不再|不要|撤销|回退|替换|取消|恢复)/i
// user asks for a report, not for a change that state could be open about.
// is not a work request, so it cannot become the promoted next step.
const GOAL_OBJECTIVE = /Objective:\s*"([\s\S]*?)"\s*(?:\n\s*Round:|\s*$)/
const PATH_LIKE = /[\\/]|\.[A-Za-z0-9]{1,5}$/

// Scan in source order from the end; receipt order is not necessarily seq order.
function lastMatching(rows, predicate) {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (i in rows && predicate(rows[i])) return rows[i]
  }
  return undefined
}

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

/**
 * The objective of a goal-round message, without the round counter. The goal
 * is the task scope the user authorized, so it belongs in the control list;
 * repeating rounds differ only in their progress line.
 *
 * @param {string} text goal-round message body.
 * @returns {string} the objective, or '' when the body has none.
 */
export function goalObjective(text) {
  const match = String(text ?? '').match(GOAL_OBJECTIVE)
  return match === null ? '' : clean(match[1])
}

// Tool output may quote a document whose example starts with "next:"; fenced,
// indented and quoted blocks are not the conversation's own words.
const stripCode = (text) => String(text ?? '')
  .replace(/```[\s\S]*?```/g, ' ')
  .replace(/~~~[\s\S]*?~~~/g, ' ')
  .replace(/```[\s\S]*$/g, ' ')
  .replace(/^(?: {4,}|\t).*$/gm, ' ')
  .replace(/^\s*>\s?.*$/gm, ' ')
const nextText = (message) => {
  const blocks = Array.isArray(message?.content) ? message.content : []
  if (blocks.some((block) => block?.type === 'tool-result')) return ''
  const texts = blocks
    .filter((block) => block?.type === 'text')
    .map((block) => String(block?.text ?? ''))
    .join('\n')
  const text = texts !== '' ? texts : typeof message?.content === 'string' ? message.content : ''
  return stripCode(text)
}
const clip = (text, limit) => {
  const value = clean(text)
  if (value.length <= limit) return value.replace(/[ ;,]+$/, '')
  return `${value.slice(0, limit).replace(/\s+\S*$/, '').replace(/[ ;,]+$/, '')}…`
}
// `name=value` tokens are what a later turn quotes; keep them ahead of prose
// when the row has to be shortened. Deterministic: no model input involved.
const assignments = (text) => {
  const pairs = clean(text).match(/[A-Za-z_$][\w.$-]*\s*=\s*[^\s,;]+/g) ?? []
  return pairs.map((pair) => pair.replace(/\s*=\s*/, '=')).join(' ')
}
const clipKeepValues = (text, limit) => {
  const value = clean(text)
  if (value.length <= limit) return value.replace(/[ ;,]+$/, '')
  const kept = assignments(value)
  const head = value.slice(0, limit).replace(/\s+\S*$/, '').replace(/[ ;,]+$/, '')
  // Mark the cut explicitly: a bare ellipsis reads as "the output ended here",
  // and the reader stops instead of opening the receipt for the full text.
  if (kept === '' || head.includes('=')) return `${head}… [truncated]`
  const room = Math.max(0, limit - kept.length - 14)
  const prefix = room > 24 ? `${head.slice(0, room).replace(/\s+\S*$/, '').replace(/[ ;,]+$/, '')} ` : ''
  return `${prefix}${kept}… [truncated]`
}
const clipKeepErrors = (text, limit) => {
  const value = clean(text)
  if (value.length <= limit) return value.replace(/[ ;,]+$/, '')
  const error = /\b(?:error|fail(?:ed|ure)?|denied|refused|traceback|exception)\b/i.exec(value)
  if (error === null || error.index < limit - 24) return clip(text, limit)
  const start = Math.max(0, error.index - 18)
  const kept = value.slice(start, start + limit - 2).replace(/\s+\S*$/, '')
  const room = Math.max(0, limit - kept.length - 3)
  const prefix = room > 12 ? `${value.slice(0, room).replace(/\s+\S*$/, '')}… ` : ''
  return `${prefix}${kept}…`
}
const quote = (text) => {
  const value = clean(text)
  return value === '' ? '(empty)' : `"${value.slice(0, 40)}"`
}
const parseArgs = (value) => {
  if (value !== null && typeof value === 'object') return value
  try { return JSON.parse(value) } catch { return {} }
}
const pathOf = (args) => ['path', 'file_path', 'target_file', 'notebook_path']
  .map((key) => args?.[key])
  .find((value) => typeof value === 'string' && value !== '') ?? ''

/** Literals, quoted spans and identifier words from a requirement. */
export function significantTerms(text) {
  const found = termsOf(text ?? '', 12)
  for (const quoted of String(text ?? '').match(/"([^"\n]{2,48})"/g) ?? []) {
    const value = quoted.slice(1, -1)
    if (!found.includes(value)) found.push(value)
  }
  const lowered = String(text ?? '').toLowerCase()
  for (const word of STATE_WORDS) {
    if (new RegExp(`\\b${word}\\b`).test(lowered)) found.push(word)
  }
  return [...new Set(found)].filter((term) => term.length >= 3 && !STATE_STOP.has(term.toLowerCase()))
}

const CJK_STOP = new Set(['我们', '你们', '这个', '那个', '可以', '需要', '然后', '现在', '继续',
  '一个', '一下', '进行', '如果', '因为', '所以', '就是', '还是', '已经', '没有', '不是',
  '什么', '怎么', '如何', '这样', '那样', '目前', '当前', '之后', '之前', '并且', '以及'])
const CJK_RUN = /[\u3400-\u9fff]{2,}/g

/** Chinese requests have no ASCII identifiers; bigrams keep them matchable. */
export function cjkTerms(text) {
  const terms = []
  for (const run of String(text ?? '').match(CJK_RUN) ?? []) {
    for (let index = 0; index + 2 <= run.length; index += 1) {
      const term = run.slice(index, index + 2)
      if (!CJK_STOP.has(term) && !terms.includes(term)) terms.push(term)
    }
  }
  return terms.slice(0, 16)
}

/** Anchors from the requirement itself; plain identifiers stay anchors. */
export function requirementTerms(text) {
  const found = significantTerms(text)
  for (const term of cjkTerms(text)) {
    if (!found.includes(term)) found.push(term)
  }
  const lowered = String(text ?? '').toLowerCase()
  for (const match of lowered.matchAll(/\b([a-z_][a-z0-9_]*)\s+(?:to|=)\s+([a-z0-9_./-]+)/g)) {
    for (const term of [match[1], match[2]]) {
      if (REQ_STOP.has(term) || STATE_STOP.has(term) || found.includes(term)) continue
      found.push(term)
    }
  }
  return found
}

/**
 * Mechanical receipts: which edit each later test-like check actually covers.
 *
 * @param {Array<{ seq: number, message: object }>} rows region rows.
 * @returns {Array<object>} one receipt per edit, in edit order.
 */
export function receiptsFromRows(rows) {
  const calls = new Map()
  const failed = new Set()
  for (const row of rows) {
    for (const block of row.message?.content ?? []) {
      if (block?.type === 'tool-call' && typeof block.id === 'string') {
        calls.set(block.id, { name: block.name, args: parseArgs(block.arguments) })
      }
    }
    const result = toolResultOf(row.message)
    if (result !== undefined && looksLikeError(result.text, result.isError === true)) failed.add(result.callId)
  }
  const edits = []
  const checks = []
  rows.forEach((row, index) => {
    const position = index + 1
    for (const block of row.message?.content ?? []) {
      if (block?.type !== 'tool-call') continue
      if (block.name !== 'edit' && block.name !== 'write') continue
      if (failed.has(block.id)) continue
      const args = parseArgs(block.arguments)
      const path = relativePath(pathOf(args))
      if (path === '') continue
      const next = typeof args.new_string === 'string' ? args.new_string
        : typeof args.content === 'string' ? args.content : ''
      edits.push({ at: position, seq: row.seq ?? position, path, text: next })
    }
    const result = toolResultOf(row.message)
    if (result === undefined) return
    const call = calls.get(result.callId)
    const command = String(call?.args?.command ?? call?.args?.cmd ?? '')
    if (!TEST_COMMAND.test(command)) return
    checks.push({
      at: position,
      seq: row.seq ?? position,
      command: command.slice(0, 80),
      result: clipKeepErrors(String(result.text ?? '').split('\n').find((line) => line.trim() !== '') ?? '', 120),
      summary: checkSummary(result.text),
      synthetic: /synthetic/i.test(`${command} ${result.text ?? ''}`),
    })
  })
  // Next edit of the same path, precomputed per path group (edits are in
  // position order, so each group is too); the covering check is then the
  // last check before that edit, found by binary search instead of a scan.
  const byPath = new Map()
  for (const edit of edits) {
    const group = byPath.get(edit.path)
    if (group === undefined) byPath.set(edit.path, [edit])
    else group.push(edit)
  }
  const laterOf = new Map()
  for (const group of byPath.values()) {
    let later
    for (let index = group.length - 1; index >= 0; index -= 1) {
      laterOf.set(group[index], later)
      if (index === 0 || group[index - 1].at < group[index].at) later = group[index]
    }
  }
  const lastCheckBefore = (at, before) => {
    let low = 0
    let high = checks.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (checks[mid].at < before) low = mid + 1
      else high = mid
    }
    const candidate = checks[low - 1]
    return candidate !== undefined && candidate.at > at ? candidate : undefined
  }
  return edits.map((edit) => {
    const later = laterOf.get(edit)
    const last = lastCheckBefore(edit.at, later?.at ?? Infinity)
    return {
      path: edit.path,
      edit: edit.at,
      editSeq: edit.seq,
      editText: edit.text,
      check: last === undefined ? null : last.at,
      checkSeq: last === undefined ? null : last.seq,
      command: last?.command ?? '',
      result: last?.result ?? '',
      summary: last?.summary ?? null,
      synthetic: last?.synthetic === true,
      stale: later !== undefined && last !== undefined,
    }
  })
}

// A tool call may address a file by absolute path while the user wrote the
// region's short form; both name the same edit.
const normalizePath = (value) => String(value ?? '').toLowerCase().replace(/\\/g, '/')
const samePath = (a, b) => {
  const left = normalizePath(a)
  const right = normalizePath(b)
  if (left === '' || right === '') return false
  return left === right || left.endsWith(`/${right}`) || right.endsWith(`/${left}`)
}

const entryAuthority = (entry, rows) => {
  const cites = Array.isArray(entry?.cites) ? entry.cites : []
  if (cites.length === 0) return null
  const roles = cites.map((n) => rows[n - 1]?.message?.role)
  return roles.every((role) => role === 'assistant') ? 'assistant' : null
}
const tag = (text, authority) => (authority === 'assistant' ? `(assistant-originated) ${text}` : text)
const stateClean = (text) => clean(text).replace(/^(requirement|constraint|change)\s*:\s*/i, '')

/**
 * A check completes an edit only when it actually passed.
 *
 * "Has a check" is not enough: an aborted or failing command still leaves a
 * receipt. Treating that as done is the same class of error as reading a
 * rejected entry as a relation.
 */
const checkPassed = (receipt) => {
  const summary = receipt?.summary
  if (summary?.kind === 'summary') {
    return (summary.fail ?? 0) === 0 && (summary.pass ?? 0) > 0
  }
  const text = String(receipt?.result ?? '')
  if (text.trim() === '') return false
  if (/\b(?:error|aborted|failed|failing|exception|traceback)\b|✖|✗|×/i.test(text)) return false
  return true
}

/**
 * Project done/open/next/unknown for the current region.
 *
 * @param {Array<object>} entries active ledger entries.
 * @param {Array<{ seq: number, message: object }>} rows region rows.
 * @param {Array<object>} receipts rows from {@link receiptsFromRows}.
 * @param {{ controls?: string[], isSynthetic?: (message: object) => boolean,
 *   served?: number[], controlEntries?: Array<{ text: string, seq: number }> }} [options]
 *   accumulated control messages in order; a predicate for engine notices that
 *   are user-role messages but carry no user request; the control ordinals the
 *   extractor declared this region serves, and the control list those ordinals
 *   index into.
 */

// A fact's file path is model-written prose, so a wrong segment (a directory
// that was never read) can send the resuming model to the wrong file. Split a
// path on either separator and replace any segment that does not appear in the
// set of segments the session actually touched with a visible '?', so the
// reader sees the path is uncertain instead of following it blindly.
const pathSep = /[\\/]+/
const pathSegmentsOf = (paths) => {
  const out = new Set()
  for (const p of paths ?? []) {
    if (typeof p !== 'string') continue
    for (const seg of p.split(pathSep)) if (seg && seg !== '.') out.add(seg)
  }
  return out
}
const verifyFactPath = (raw, segs) => {
  if (segs.size === 0) return raw
  const parts = raw.split(/([\\/]+)/)
  return parts.map((seg, i) => (i % 2 === 1 || seg === '' || seg === '.' ? seg : (segs.has(seg) ? seg : '?'))).join('')
}
export const verifyFactPaths = (text, segments) => {
  if (typeof text !== 'string' || text.length === 0 || segments === undefined) return text
  return text.replace(THIN_PATH, (match) => verifyFactPath(match, segments))
}
export { pathSegmentsOf }

export function engineState(entries, rows, receipts, options = {}) {
  const synthetic = typeof options.isSynthetic === 'function' ? options.isSynthetic : () => false
  // Per-field row cap. The reference keeps six; `stateRows` raises it for
  // sessions whose requests outnumber the cap.
  const rowLimit = Number.isInteger(options.stateRows) && options.stateRows >= 1
    ? Math.min(MAX_STATE_ROWS, options.stateRows) : 10
  const userRowsOnly = rows.filter((row) =>
    row.message?.role === 'user' && synthetic(row.message) !== true)
  const state = { done: [], open: [], next: [], unknown: [] }
  const gapKeys = new Set()
  const active = entries.filter((entry) => (entry.status ?? 'active') === 'active')
  const requirements = active.filter((entry) => ['requirement', 'constraint'].includes(entry.kind))
  // Fenced and indented blocks are quoted material, not the request itself;
  // they must not synthesize requirements from a pasted example. An explicitly
  // supplied list (even empty) is authoritative: falling back to every
  // user-role row would turn runtime context and goal rounds into requirements
  // the checkpoint never exposes.
  const controls = Array.isArray(options.controls) ? options.controls : null
  const rawControls = controls !== null
    ? controls.map((text) => clean(stripCode(text)))
    : userRowsOnly
      .map((row) => clean(stripCode(projectText(row.message))))
  // Ordinals come from the position in the accumulated control list, not from
  // the de-duplicated view. The checkpoint prints `N. "<text>"` with that
  // position, so `req#N` in the state has to name the same request.
  const controlNo = new Map()
  rawControls.forEach((text, index) => {
    if (text === '' || controlNo.has(text)) return
    controlNo.set(text, index + 1)
  })
  const controlTexts = [...controlNo.keys()]
  const covered = new Set(requirements.flatMap((entry) => significantTerms(entry.text ?? '')))
  for (const entry of active) {
    if (entry.kind !== 'fact' && entry.kind !== 'decision') continue
    if (!/\b(?:pending|remaining|todo)\b/i.test(entry.text ?? '')) continue
    const terms = new Set(significantTerms(entry.text ?? ''))
    if ([...terms].some((term) => covered.has(term))) continue
    requirements.push(entry)
    for (const term of terms) covered.add(term)
  }
  // A request enters the work state because a region declared it served, not
  // because its text happened to contain a file path. The path test was the
  // same kind of guess as the deleted verb list: it decided meaning from
  // spelling, and it dropped every request written in prose.
  const served = new Set(Array.isArray(options.served) ? options.served : [])
  // Seq lookup has to use the same normalization as the control list, or a
  // request with a code fence in it resolves to no position and every receipt
  // in the region is treated as following it.
  const controlSeqs = new Map()
  for (const entry of Array.isArray(options.controlEntries) ? options.controlEntries : []) {
    const text = clean(stripCode(String(entry?.text ?? '')))
    if (text === '' || controlSeqs.has(text) || !Number.isInteger(entry?.seq)) continue
    controlSeqs.set(text, entry.seq)
  }
  for (const text of controlTexts) {
    const number = controlNo.get(text)
    if (!served.has(number)) continue
    const cleaned = stateClean(text)
    if (cleaned === '' || cleaned.replace(/\.$/, '').toLowerCase() === 'continue') continue
    if (requirements.some((entry) => clean(entry.text ?? '') === cleaned)) continue
    requirements.push({
      kind: 'requirement', text: cleaned, status: 'active',
      ...(Number.isInteger(controlSeqs.get(text)) ? { seq: controlSeqs.get(text) } : {}),
      control_no: number, synthesized: true, order: number, served: true,
    })
  }
  if (served.size === 0 && controlTexts.length > 0) {
    // No declaration at all: the newest request is still the one a resuming
    // model has to satisfy, so it enters as an unverified item instead of
    // leaving the block empty. This is a stated degradation, not a second
    // mechanism — it never claims the work was done.
    const text = controlTexts.at(-1)
    const cleaned = stateClean(text)
    if (cleaned !== '') {
      const number = controlNo.get(text)
      requirements.push({
        kind: 'requirement', text: cleaned, status: 'active',
        ...(Number.isInteger(controlSeqs.get(text)) ? { seq: controlSeqs.get(text) } : {}),
        control_no: number, synthesized: true, order: number, unverified: true,
      })
    }
  }

  const edits = receipts.map((receipt) => ({ at: receipt.edit, path: receipt.path, new: receipt.editText }))
  const byPath = new Map(edits.map((edit) => [edit.path, edit]))
  const editFor = (path) => byPath.get(path) ?? edits.find((edit) => samePath(edit.path, path))
  // A relation the extractor declared as serving request N settles that
  // request without the engine comparing words. Term overlap is only the
  // fallback for requests no relation claims.
  const coveredByRequest = new Map()
  for (const row of entries ?? []) {
    for (const number of row?.covers ?? []) {
      if (!Number.isInteger(number) || coveredByRequest.has(number)) continue
      coveredByRequest.set(number, String(row.text ?? '').slice(0, 120))
    }
  }
  // Request boundaries, used to give each served request its own edit window.
  const servedSeqs = [...new Set(requirements
    .filter((entry) => entry.served === true && Number.isInteger(entry.seq) && entry.seq > 0)
    .map((entry) => entry.seq))].sort((a, b) => a - b)
  for (const entry of requirements) {
    const text = stateClean(verifyFactPaths(entry.text ?? '', options.pathSegments)).replace(/[. ]+$/, '')
    if (text === '') continue
    const declared = entry.control_no === undefined ? undefined : coveredByRequest.get(entry.control_no)
    if (declared !== undefined) {
      state.done.push(`req#${entry.control_no}; addressed by: ${declared}`)
      continue
    }
    const brief = entry.control_no ? `req#${entry.control_no}` : clip(text, 160)
    // A request the extractor declared as served is judged by the receipts that
    // follow it: edit plus check is done, edit without a check is open, and a
    // declaration with no recorded edit is an honest unknown.
    if (entry.unverified === true) {
      state.unknown.push(tag(`${brief}; not attributed to any recorded work in this region`,
        entryAuthority(entry, rows)))
      continue
    }
    if (entry.served === true) {
      const authority = entryAuthority(entry, rows)
      const from = Number.isInteger(entry.seq) && entry.seq > 0 ? entry.seq : null
      // A request owns the edits between it and the next declared request. Using
      // "everything after it" made every request resolve to the same last edit,
      // so six requests all reported the newest receipt as their own.
      const until = from === null
        ? null
        : (servedSeqs.find((seq) => seq > from) ?? null)
      const last = lastMatching(receipts, (row) => {
        const at = row.editSeq ?? row.edit
        if (from !== null && at < from) return false
        if (until !== null && at >= until) return false
        return true
      })
      if (last === undefined) {
        state.unknown.push(tag(`${brief}; declared as served here but no edit was recorded`, authority))
      } else if (last.check && checkPassed(last)) {
        const command = String(last.command ?? '').slice(0, 40)
        const detail = last.summary?.kind === 'summary'
          ? checkSummaryText(last.summary)
          : clipKeepValues(last.result ?? '', 160)
        state.done.push(tag(`${brief} (edit #${last.edit}, check #${last.check}`
          + (command || detail ? ` ${command}: ${detail}` : '') + ')', authority))
      } else if (last.check) {
        // A check that ran and failed is not a completion. It stays open, and
        // the failure is named so the next model does not read it as green.
        const detail = last.summary?.kind === 'summary'
          ? checkSummaryText(last.summary)
          : clipKeepValues(last.result ?? '', 160)
        state.open.push(tag(`${brief}; check #${last.check} did not pass: ${detail}`, authority))
      } else {
        state.open.push(tag(`${brief}; edit #${last.edit} to ${last.path} matches but has no post-edit check`,
          authority))
      }
      continue
    }
    const terms = [...new Set(requirementTerms(clean(entry.text ?? '')))]
    const paths = (entry.text ?? '').match(THIN_PATH)
    const path = paths?.[0]
    const edit = path ? editFor(path) : edits.at(-1)
    const authority = entryAuthority(entry, rows)
    if (edit === undefined) {
      // A request stated before this region names work whose edit may be in an
      // earlier region; "open" would be a claim this region cannot make.
      if (entry.synthesized === true) {
        state.unknown.push(tag(`${brief}; no edit in this region`, authority))
        continue
      }
      const where = path ? `no edit to ${path} found` : 'no target file identified'
      state.open.push(tag(`${brief}; ${where}`, authority))
      continue
    }
    const matches = (candidate) => {
      const next = String(candidate.new ?? '').toLowerCase()
      const found = terms.filter((term) => next.includes(term.toLowerCase()) && term.toLowerCase() !== (path ?? '').toLowerCase())
      if (/\bsynchronous\b|\bsync\b/i.test(text) && /(?<!async )\bdef\s+/.test(next)) found.push('def')
      return found
    }
    const matched = matches(edit)
    const receipt = receipts.find((row) => samePath(row.path, edit.path) && row.edit === edit.at)
    if (matched.length > 0) {
      if (receipt?.check) {
        const detail = receipt.summary?.kind === 'summary'
          ? checkSummaryText(receipt.summary)
          : clipKeepValues(receipt.result ?? '', 160)
        const command = String(receipt.command ?? '').slice(0, 40)
        state.done.push(tag(`${brief} (edit #${edit.at}, check #${receipt.check}`
          + (command || detail ? ` ${command}: ${detail}` : '') + ')', authority))
      } else {
        state.open.push(tag(`${brief}; edit #${edit.at} to ${edit.path} matches but has no post-edit check`, authority))
      }
    } else {
      const earlier = lastMatching(edits, (candidate) => (!path || samePath(candidate.path, path))
        && candidate.at < edit.at && matches(candidate).length > 0)
      if (earlier !== undefined) {
        state.unknown.push(tag(`${brief}; latest edit #${edit.at} to ${edit.path} wrote `
          + `${quote(edit.new)}; earlier edit #${earlier.at} matched; current state unverified`, authority))
      } else {
        state.open.push(tag(`${brief}; latest edit to ${edit.path} wrote ${quote(edit.new)}`, authority))
      }
    }
    if (receipt?.check) {
      for (const [kind, row] of [
        ['synthetic', `check at #${receipt.check} is synthetic; it does not verify ${edit.path}`],
        ['stale', `${edit.path} changed after the check at #${receipt.check}`],
      ]) {
        const key = `${edit.path}:${receipt.check}:${kind}`
        if (receipt[kind] && !gapKeys.has(key)) {
          gapKeys.add(key)
          state.unknown.push(row)
        }
      }
    }
  }

  let nextPosition = -1
  let nextValue = ''
  let nextRole = null
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const message = rows[index].message
    if (message?.role !== 'user' && message?.role !== 'assistant') continue
    if (synthetic(message)) continue
    const text = nextText(message)
    if (text === '') continue
    const matches = [...text.matchAll(NEXT_LINE)]
    const match = matches.at(-1)
    if (match === undefined) continue
    const value = clip(match[1].replace(/\s*\(assistant-originated\)\s*$/i, ''), 120)
    if (value === '') continue
    nextPosition = index
    nextValue = value
    nextRole = message.role
    break
  }
  if (nextValue !== '') {
    const terms = new Set(significantTerms(nextValue))
    let stale = ''
    for (const row of rows.slice(nextPosition + 1)) {
      if (row.message?.role !== 'user') continue
      const text = clean(projectText(row.message))
      if (!CHANGE_WORDS.test(text)) continue
      if ([...significantTerms(text)].some((term) => terms.has(term))) {
        stale = text.slice(0, 120)
        break
      }
    }
    if (stale !== '') state.unknown.push(`recorded next action may be stale after a later change: ${stale}`)
    else state.next.push(`${nextValue}${nextRole === 'assistant' ? ' (assistant-originated)' : ''}`)
  }
  if (state.next.length > 0) {
    const value = state.next[0].replace(/\s*\([^)]*originated\)$/, '').slice(0, 60).toLowerCase()
    state.open = state.open.filter((row) => !row.toLowerCase().includes(value))
  }
  // Deterministic promotion is gone on purpose. Deciding "which request is the
  // next action" needs meaning, and a word list cannot supply it: it promoted an
  // older request whenever the newest one contained a word like "什么". The
  // extractor now declares `next` / `nextState`, and the renderer states
  // "no next action attributable" when it declares nothing.
  // An open item with no next action is reported as-is. The state renderer
  // carries the explicit "no action" marker; inventing an unknown row here made
  // every "do nothing" request look like a lost state.
  for (const key of ['done', 'open', 'next', 'unknown']) {
    const rows = [...new Set(state[key].map((row) => row.slice(0, 200)))]
    // The newest requests matter most to a resuming model. A long region can
    // fill `done` with older ones and push the current request past the cap, so
    // work fields keep the tail while `unknown` keeps its diagnostic head.
    state[key] = key === 'unknown' ? rows.slice(0, rowLimit) : rows.slice(-rowLimit)
  }
  return state
}

/** One receipt per path: the latest edit and the check that followed it. */
export function recentReceipts(receipts) {
  const seen = new Set()
  const kept = []
  for (const receipt of [...(receipts ?? [])].reverse()) {
    if (seen.has(receipt.path)) continue
    seen.add(receipt.path)
    kept.push(receipt)
  }
  return kept.reverse()
}

/**
 * The latest distinct edits as a compact recency block.
 *
 * A ranked ledger keeps conclusions, not the newest concrete change; resume
 * questions about what just changed need the edit itself. One line per path,
 * newest first, from the receipt the state projection already computes.
 *
 * @param {Array<object>} receipts rows from {@link receiptsFromRows}.
 * @param {number} [limit] maximum paths to show.
 * @returns {string} rendered lines, or '' when nothing was edited.
 */
export function recentChanges(receipts, limit = 3) {
  const seen = new Set()
  const lines = []
  for (const receipt of [...(receipts ?? [])].reverse()) {
    if (seen.has(receipt.path) || lines.length >= limit) continue
    seen.add(receipt.path)
    const changed = String(receipt.editText ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line !== '')
    const check = Number.isInteger(receipt.check) ? `, check #${receipt.check}` : ''
    lines.push(`- ${receipt.path} (edit #${receipt.edit}${check})` + (changed ? `: ${clip(changed, 120)}` : ''))
  }
  return lines.join('\n')
}

/** Message text without tool output: state reads user/assistant prose only. */
function projectText(message) {
  const blocks = Array.isArray(message?.content) ? message.content : []
  return blocks
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

/**
 * Normalize a projection for `parseCheckpointState`, which rejects an open item
 * without a next action. Keeping the item visible as unknown is the same fact
 * the reference states in prose.
 */
export function asCheckpointState(state, options = {}) {
  const rowLimit = Number.isInteger(options.stateRows) && options.stateRows >= 1
    ? Math.min(MAX_STATE_ROWS, options.stateRows) : 10
  const normalized = {
    done: [...state.done], open: [...state.open], next: [...state.next], unknown: [...state.unknown],
  }
  // `open` stays `open`. Demoting it into `unknown` hid the one field a resuming
  // model reads first, and the renderer now has a marker for "no next action".
  for (const key of ['done', 'open', 'next', 'unknown']) {
    const seen = new Set()
    const rows = []
    for (const row of normalized[key]) {
      const value = row.replace(/\s+/g, ' ').trim()
      if (seen.has(value)) continue
      seen.add(value)
      rows.push(value.length <= STATE_ROW_CHARS
        ? value : `${value.slice(0, STATE_ROW_CHARS - 1)}…`)
    }
    // Same rule as `engineState`: keep the newest work rows, keep the first
    // diagnostic rows.
    normalized[key] = key === 'unknown' ? rows.slice(0, rowLimit) : rows.slice(-rowLimit)
  }
  return normalized
}

const STATE_ROW_CHARS = 200

/**
 * Fold omitted requests into one diagnostic row.
 *
 * The reasons stay in the session log; the row only names which requests have
 * no state, so the bounded unknown rows remain available for real unknowns.
 * Consecutive request numbers collapse to a range (`req#1..req#21`) to stay
 * inside the 200-character row bound; a list too long even for that falls back
 * to the count alone.
 *
 * @param {readonly string[]} omitted rows shaped `req#N (reason)`.
 * @returns {string[]}
 */
export function notTrackedRows(omitted) {
  const rows = (Array.isArray(omitted) ? omitted : [])
    .filter((row) => typeof row === 'string' && row.trim() !== '')
    .map((row) => row.trim())
  if (rows.length === 0) return []
  const numbers = rows.map((row) => Number(/^req#(\d+)/.exec(row)?.[1]))
  const parts = []
  if (numbers.every((n) => Number.isInteger(n))) {
    for (let i = 0; i < numbers.length; i += 1) {
      let j = i
      while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j += 1
      parts.push(j > i ? `req#${numbers[i]}..req#${numbers[j]}` : `req#${numbers[i]}`)
      i = j
    }
  } else {
    for (const row of rows) parts.push(/^req#\d+/.exec(row)?.[0] ?? row)
  }
  const listed = `Not tracked: ${rows.length} requests (${parts.join(', ')}); reasons in session log`
  if (listed.length <= STATE_ROW_CHARS) return [listed]
  return [`Not tracked: ${rows.length} requests; reasons in session log`]
}

/** Render the projection in the reference's `done: … open: …` form. */
export function renderEngineState(state) {
  return ['done', 'open', 'next', 'unknown']
    .filter((key) => state[key]?.length > 0)
    .map((key) => `${key}: ${state[key].join('; ')}`)
    .join('\n')
}
