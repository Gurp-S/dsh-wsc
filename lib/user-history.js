/**
 * Traceable user wording.
 *
 * The checkpoint carried every request verbatim: 44-50% of its bytes by round
 * 40, almost all of it work that had already finished. Those bytes are the
 * source of the state, not the state itself. Distilled intent with a pointer
 * back to the source is what the design calls for, and the wording lives in an
 * append-only log the reader opens by request number.
 *
 * Two rules keep this from turning into silent data loss:
 *  - the engine writes the log from the real messages, never the model, so the
 *    stored text is byte-exact and no paraphrase can creep in;
 *  - when the log cannot be verified, the caller quotes everything instead.
 *    A pointer that does not resolve is worse than no pointer at all.
 */
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** Short, stable fingerprint of one request's exact wording. */
export const userHash = (text) =>
  createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex').slice(0, 8)

// Visit one parsed row at a time without retaining line and parsed arrays.
function scanUserLog(file, visit) {
  if (typeof file !== 'string' || file === '' || !existsSync(file)) return
  const source = readFileSync(file, 'utf8')
  for (let start = 0; start < source.length;) {
    const newline = source.indexOf('\n', start)
    const end = newline === -1 ? source.length : newline
    const line = source.slice(start, end)
    start = end + 1
    if (line.trim() === '') continue
    let row
    try { row = JSON.parse(line) } catch { continue }
    if (row !== null && Number.isInteger(row.u) && typeof row.text === 'string') visit(row)
  }
}

/**
 * Read the log. Malformed lines are dropped rather than thrown: a damaged log
 * degrades to "unverified", which the caller answers by quoting in full.
 *
 * @param {string} file
 * @returns {Array<{ u: number, hash: string, text: string }>}
 */
export function readUserLog(file) {
  try {
    const rows = []
    scanUserLog(file, (row) => rows.push(row))
    return rows
  } catch {
    return []
  }
}

/**
 * Append requests the log does not hold yet.
 *
 * Idempotent by request number: compacting the same session twice never
 * duplicates a line, and a request that was rewritten in place keeps its first
 * recorded wording — that is what the checkpoint already quoted.
 *
 * @param {string} file
 * @param {readonly string[]} texts
 * @returns {boolean} whether the log now holds every text
 */
export function writeUserLog(file, texts) {
  try {
    if (typeof file !== 'string' || file === '' || !Array.isArray(texts) || texts.length === 0) return false
    const known = new Set()
    try { scanUserLog(file, (row) => known.add(row.u)) } catch { known.clear() }
    const rows = []
    texts.forEach((text, index) => {
      const u = index + 1
      if (known.has(u)) return
      rows.push(JSON.stringify({ u, hash: userHash(text), text: String(text) }))
    })
    if (rows.length > 0) {
      mkdirSync(dirname(file), { recursive: true })
      if (!existsSync(file)) writeFileSync(file, '')
      appendFileSync(file, `${rows.join('\n')}\n`, 'utf8')
    }
    return true
  } catch {
    return false
  }
}

/** Compress a sorted id list into closed ranges. */
export function rangesOf(ids) {
  const ranges = []
  for (const id of [...ids].sort((left, right) => left - right)) {
    const last = ranges.at(-1)
    if (last !== undefined && id === last.to + 1) last.to = id
    else ranges.push({ from: id, to: id })
  }
  return ranges
}

/** `u1-u7, u9-u34` — one range per contiguous run. */
export const rangeText = (ranges) => ranges
  .map((range) => (range.from === range.to ? `u${range.from}` : `u${range.from}-u${range.to}`))
  .join(', ')

/**
 * Which requests stay in the checkpoint's own bytes.
 *
 * The newest few plus every request still open. Those are the only ones whose
 * exact wording can still change the next action: the newest because it is the
 * instruction, the open ones because the work is unfinished and the phrasing
 * carries the scope. Everything else keeps its wording in the log.
 *
 * @param {readonly string[]} texts requests in order, u1 first
 * @param {{ recent?: number, open?: Set<number> }} [options]
 * @returns {{ kept: Array<{ u: number, text: string }>, ranges: Array<{from:number,to:number}>,
 *   total: number, omitted: number }}
 */
export function verbatimSelection(texts, options = {}) {
  const all = Array.isArray(texts) ? texts : []
  const total = all.length
  const recent = Number.isInteger(options.recent) && options.recent >= 0 ? options.recent : 3
  const open = options.open instanceof Set ? options.open : new Set()
  const ids = new Set()
  for (let u = Math.max(1, total - recent + 1); u <= total; u += 1) ids.add(u)
  for (const u of open) if (Number.isInteger(u) && u >= 1 && u <= total) ids.add(u)
  const kept = []
  const ranges = []
  let from = 1
  for (const u of [...ids].sort((left, right) => left - right)) {
    if (u > from) ranges.push({ from, to: u - 1 })
    kept.push({ u, text: String(all[u - 1] ?? '') })
    from = u + 1
  }
  if (from <= total) ranges.push({ from, to: total })
  return { kept, ranges, total, omitted: total - kept.length }
}

/**
 * Check that every omitted request is really in the log with the same wording.
 *
 * @param {string} file
 * @param {{ ranges: Array<{from:number,to:number}> }} selection
 * @param {readonly string[]} texts
 * @returns {{ ok: number, broken: number[] }}
 */
export function verifyUserLog(file, selection, texts) {
  const hashes = new Map()
  try { scanUserLog(file, (row) => hashes.set(row.u, row.hash)) } catch { hashes.clear() }
  let ok = 0
  const broken = []
  for (const range of selection.ranges) {
    for (let u = range.from; u <= range.to; u += 1) {
      if (hashes.has(u) && hashes.get(u) === userHash(texts[u - 1])) ok += 1
      else broken.push(u)
    }
  }
  return { ok, broken }
}

const INTENT_FIELDS = [
  ['goal', 'goal'],
  ['constraint', 'constraint'],
  ['preference', 'preference'],
  ['assumption', 'assumption'],
  ['pending', 'pending'],
]

/**
 * Render the head: derived intent, then the wording a reader must not take on
 * trust, then a pointer for the rest.
 *
 * The intent block is bracketed so the boundary is not a matter of reading
 * comprehension. Everything inside the brackets is a reading of the request;
 * everything after it is the request. A resuming model that cites the bracketed
 * text as the user's own words is quoting a summary, and the brackets say so.
 *
 * @param {{ intent?: object|null, texts: readonly string[], logFile?: string,
 *   logDisplay?: string, recent?: number, open?: Set<number> }} input
 * @returns {{ text: string, kept: number, omitted: number, verified: boolean,
 *   degraded: boolean }}
 */
export function buildHead(input) {
  const texts = Array.isArray(input.texts) ? input.texts.map((text) => String(text ?? '')) : []
  const recent = input.recent
  const open = input.open instanceof Set ? input.open : new Set()
  let selection = verbatimSelection(texts, { recent, open })

  // Nothing is omitted unless the log can prove it holds the wording.
  const check = selection.omitted === 0
    ? { ok: 0, broken: [] }
    : (writeUserLog(input.logFile, texts)
        ? verifyUserLog(input.logFile, selection, texts)
        : { ok: 0, broken: selection.ranges.flatMap((range) => {
            const ids = []
            for (let u = range.from; u <= range.to; u += 1) ids.push(u)
            return ids
          }) })
  const verified = check.broken.length === 0
  const degraded = !verified && selection.omitted > 0
  if (degraded) selection = verbatimSelection(texts, { recent: texts.length, open: new Set() })

  const parts = []
  const intent = input.intent !== null && typeof input.intent === 'object' ? input.intent : null
  if (intent !== null) {
    const source = Number.isInteger(intent.req) ? ` - u${intent.req}` : ''
    const lines = [`[当前的用户意图（压缩后）]${source}`]
    // The headline is the line a resuming model reads first. It may derive from
    // an older request than the newest one — a bare "继续" carries no
    // instruction — so its own source is named rather than assumed.
    const headline = String(intent.headline ?? '').trim()
    if (headline !== '') {
      const from = Number.isInteger(intent.headlineReq) && intent.headlineReq !== intent.req
        ? ` (承 u${intent.headlineReq})`
        : ''
      lines.push(`headline: ${headline}${from}`)
    }
    for (const [key, label] of INTENT_FIELDS) {
      const value = String(intent[key] ?? '').trim()
      if (value !== '') lines.push(`${label}: ${value}`)
    }
    lines.push('[/当前的用户意图（压缩后）]')
    if (lines.length > 2) parts.push(lines.join('\n'))
  }

  if (selection.kept.length > 0) {
    // The quotes are exact; the label says so, so a reader does not re-derive a
    // settled requirement from a workspace that never contained it.
    const label = selection.kept.length === selection.total
      ? `User requests (verbatim from the session log; authoritative over the workspace, u1-u${selection.total}):`
      : `User requests (verbatim from the session log; authoritative over the workspace; newest ${recent ?? 3} plus every open one):`
    parts.push(`${label}\n${selection.kept.map((row) => `u${row.u}: "${row.text}"`).join('\n')}`)
  }

  if (degraded) {
    parts.push(`The wording log could not be verified, so every request is quoted above; no pointer is used.`)
  } else if (selection.ranges.length > 0) {
    const where = String(input.logDisplay ?? input.logFile ?? '').trim()
    parts.push(`${rangeText(selection.ranges)} quoted verbatim at ${where}`
      + ` (${check.ok} hashes verified, ${selection.kept.length} quoted above).`)
  }

  return {
    text: parts.join('\n\n'),
    kept: selection.kept.length,
    omitted: selection.omitted,
    verified,
    degraded,
  }
}
