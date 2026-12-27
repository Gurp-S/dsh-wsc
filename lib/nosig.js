/**
 * nosig ledger extraction: numbered segments, cited entries, literal
 * verification and an append-only journal.
 *
 * The model never paraphrases its own context here. Each segment is projected
 * as a numbered transcript and sent in its own request; every accepted entry
 * must cite a message in that segment. Presentation is engine-owned.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { byteLength } from './bytes.js'
import { isToolResult, messageText } from './projection.js'
import { hasToolCallShape, readSingle, SINGLE_PROMPT, lifecycleSinglePrompt, authorizationSinglePrompt, doneArchiveSinglePrompt, omitUnusedSingleFields } from './single.js'
import { singleEvidence } from './single-evidence.js'

export const NOSIG_EXT = [
  'The transcript above is a numbered coding-session region: each message is labelled [m<number> <role>]; user messages also carry [u<number> …].',
  'Extract the durable relations a later model turn cannot recompute from the events. Return only a JSON object:',
  '{"entries":[{"kind":"decision|fact","key":"<subject>#<predicate>","text":"<one relation>","cites":[<message numbers>],"covers":[<u numbers>]}],' +
    '"revise":[{"key":"<subject>#<predicate>","ref":"<current ref>","text":"<new relation>","cites":[<message numbers>]}],' +
    '"serves":[<u numbers>],' +
    '"next":[{"text":"<the next concrete action>","user":<user number>}],' +
    '"nextState":"none|unknown"}',
  'Rules:',
  '- Relevance gate: a relation is durable only if a later model turn needs it to continue the newest user request. A value that the newest user request does not depend on is not durable; omit it even when it is exact.',
  '- Prefer the shape "<subject>: <state or decision> (<why>)" over "<path>: <name> = <value>". Use the value shape only when the value itself is the decision (a limit, a version, a hash); never for line numbers, counts of files unrelated to the request, or file metadata.',
  '- Copy exact values from tool results; never paraphrase a value, path, identifier or number.',
  '- Do not restate user messages. Do not describe commands or edits.',
  '- Every entry and revision must carry "key": "<subject>#<predicate>" — subject is a path or module name without spaces, predicate is at most 24 characters. The same relation appearing in more than one segment must use the same key. Reuse the key from an existing "revise" entry instead of writing a second entry for the same relation.',
  '- At most {entries} entries and {revisions} revisions. One relation each, at most 100 characters; the key does not count toward this limit.',
  '- revise only a current relation this round contradicts or narrows; quote its ref. Never keep both current.',
  '- cites are the [m<number>] labels above; omit an entry you cannot cite. Omit rather than guess.',
  '- When a relation\'s fact comes from tool output, cite the tool-result message (the [mN tool] label), not only the assistant call or a user message.',
  '- "serves": [<u numbers>] lists the user requests this region\'s work serves — every request whose work appears here, even when the result is a fact. The engine derives progress from it, so omit it only when the region works on no request at all.',
  '- If one relation by itself settles a user request, add "covers": [<u numbers>] on that entry; "serves" already covers the region-level case.',
  '- At most {next} next actions, one sentence each, at most 160 characters. Name the concrete step that follows from the work in this region: not a completed item, not the overall goal.',
  '- "user" is the u<number> on a user label, exactly one per action; goal messages carry no u number and must not be cited.',
  '- "next" is a decision, not an option: if the newest user message explicitly asks for no action, return "next": [] and add "nextState": "none"; if an action is attributable, return it in "next" with "user": <the u number it serves> and omit "nextState"; if you cannot attribute an action, return "next": [] and "nextState": "unknown" — do not invent one.',
  '- If an action depends on unfinished work, name the blocking step first. Do not split one step into two items and do not restate the same step.',
  '- One line, no newline, no "|", no markdown.',
  'Output only the JSON object. Do not call any tool and do not write a transcript.',
].join('\n')

export const NOSIG_EXT_QUOTE = [
  NOSIG_EXT.slice(0, NOSIG_EXT.indexOf('Output only the JSON object.')).trimEnd(),
  '- Every entry and revision must also carry "quote": the exact supporting text from the cited message.',
  'Output only the JSON object. Do not call any tool and do not write a transcript.',
].join('\n')

const EXTENSIONS = 'py|js|mjs|cjs|ts|tsx|json|md|yml|yaml|txt|toml|ini'
const ANCHORS = [
  new RegExp(`[A-Za-z0-9_./\\\\-]+\\.(?:${EXTENSIONS})\\b`, 'g'),
  /\b[A-Z]{2,}-\d+\b/g,
  /\b[A-Z][A-Z0-9_]{2,}\b/g,
  /\b[a-z]+[A-Z][A-Za-z0-9]+\b/g,
  /\b[a-z][a-z0-9]*_[a-z0-9_]+\b/g,
  /\b\d{2,}\b/g,
  /`[^`]{2,80}`/g,
]

/** @param {string} text @returns {string[]} identifying literals, de-duplicated. */
export function anchorsOf(text) {
  const found = []
  const seen = new Set()
  for (const pattern of ANCHORS) {
    for (const raw of String(text ?? '').match(pattern) ?? []) {
      const value = raw.replace(/^`|`$/g, '').trim()
      if (!value || /["\\{}[\]]/.test(value)) continue
      const key = value.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        found.push(value)
      }
    }
  }
  return found
}

/** @param {string} text @param {number} maxBytes @returns {string} */
function clipBytes(text, maxBytes) {
  if (byteLength(text) <= maxBytes) return text
  let cut = text
  while (cut.length > 0 && byteLength(cut) > maxBytes) cut = cut.slice(0, -1)
  return `${cut}…`
}

/**
 * Split a region into ordered segments at message boundaries.
 *
 * A segment is what one nosig call sees; the segment size is a safety bound,
 * not a compaction trigger.
 *
 * @param {ReadonlyArray<object>} messages
 * @param {{ maxBytes?: number, project?: (message: object) => string }} [options]
 * @returns {object[][]}
 */
export function segmentMessages(messages, options = {}) {
  const maxBytes = Math.max(1024, options.maxBytes ?? 24000)
  const project = options.project ?? ((message) => messageText(message, { toolText: true, toolCalls: true }))
  const segments = []
  let current = []
  let size = 0
  for (const message of messages) {
    const text = project(message)
    const cost = byteLength(text) + 64
    // A single oversized message stays alone: splitting it would break a tool
    // call from its result, and the extractor cannot rejoin the halves.
    if (current.length > 0 && size + cost > maxBytes) {
      segments.push(current)
      current = []
      size = 0
    }
    current.push(message)
    size += cost
  }
  if (current.length > 0) segments.push(current)
  return segments
}

/**
 * Numbered transcript for one segment. Labels are local to the segment; the
 * journal stores the segment ordinal alongside the cite.
 *
 * @param {ReadonlyArray<object>} messages
 * @returns {{ text: string, items: Array<{ index: number, role: string, text: string }> }}
 */
export function numberedSegment(messages, options = {}) {
  const labelOf = typeof options.labelOf === 'function' ? options.labelOf : () => undefined
  // Source event addresses let a ledger entry point back at the shadowed bytes
  // it was read from. Callers without an address keep the region-local index,
  // which is what the offline E4 harness uses.
  const seqOf = typeof options.seqOf === 'function' ? options.seqOf : null
  const items = messages.map((message, index) => {
    const role = isToolResult(message) ? 'tool' : String(message.role ?? 'user')
    const text = messageText(message, { toolText: true, toolCalls: true })
    const user = labelOf(message)
    const seq = seqOf === null ? index + 1 : seqOf(message)
    return { index: index + 1, role, text, user, ...(Number.isInteger(seq) ? { seq } : {}) }
  })
  const text = items
    .map((item) => `[${Number.isInteger(item.user) ? `u${item.user} ` : ''}m${item.index} ${item.role}] ${item.text}`)
    .join('\n\n')
  return { text, items }
}

/**
 * Model-written next actions, bounded and attributable.
 *
 * The user number must appear on a label in the segment, so an action can only
 * be attributed to a message the model actually saw. Anything malformed is
 * dropped; the engine falls back to its deterministic promotion.
 *
 * @param {object} parsed model JSON
 * @param {{ items: Array<{ user?: number }> }} numbered the transcript labels
 * @param {number} limit
 * @returns {Array<{ text: string, user: number }>}
 */
export function parseNext(parsed, numbered, limit = 3) {
  const rows = Array.isArray(parsed?.next) ? parsed.next : []
  const users = new Set((numbered?.items ?? [])
    .map((item) => item.user)
    .filter((user) => Number.isInteger(user)))
  if (!Number.isInteger(limit) || limit < 1) return []
  let newest = 0
  for (const user of users) newest = Math.max(newest, user)
  const out = []
  for (const row of rows) {
    if (row === null || typeof row !== 'object') continue
    if (typeof row.text !== 'string') continue
    const text = row.text.replace(/\s+/g, ' ').trim()
    const user = Number.isInteger(row.user) ? row.user : undefined
    if (text === '' || text.length > 160 || user === undefined) continue
    if (!users.has(user)) continue
    const duplicate = out.find(item => item.text === text)
    if (duplicate) {
      if (user === newest) duplicate.user = user
    } else if (out.length < limit) {
      out.push({ text, user })
    } else if (user === newest) {
      out[limit - 1] = { text, user }
    }
    if (out.length === limit && out.some(item => item.user === newest)) break
  }
  return out
}

/**
 * Requests this region's work serves, restricted to labels the model saw.
 *
 * @param {object} parsed model JSON
 * @param {{ items: Array<{ user?: number }> }} numbered the transcript labels
 * @param {number} [limit]
 * @returns {number[]} control ordinals
 */
export function parseServed(parsed, numbered, limit = 12) {
  const rows = Array.isArray(parsed?.serves) ? parsed.serves : []
  const users = new Set((numbered?.items ?? [])
    .map((item) => item.user)
    .filter((user) => Number.isInteger(user)))
  const out = []
  for (const raw of rows) {
    if (!Number.isInteger(raw) || !users.has(raw) || out.includes(raw)) continue
    out.push(raw)
    if (out.length >= limit) break
  }
  return out
}

/** True when this segment is the one holding the newest user request. */
export function carriesLatestUser(numbered, latestUser) {
  if (!Number.isInteger(latestUser) || latestUser < 1) return false
  return (numbered?.items ?? []).some((item) => item.user === latestUser)
}

/** @param {string} text @param {{ entries?: number, revisions?: number }} options */
const DELTA_RULE = '- Do not restate an unchanged relation. ' +
  'Emit only relations this region adds or changes; use "revise" for one it narrows or contradicts.'
const withDelta = (text, delta) => delta === true
  ? text.replace('Output only the JSON object.', `${DELTA_RULE}\nOutput only the JSON object.`)
  : text

/** @param {{ entries?: number, revisions?: number, next?: number, delta?: boolean }} [options] */
export function extInstruction(options = {}) {
  return withDelta(NOSIG_EXT
    .replace('{entries}', String(options.entries ?? 5))
    .replace('{revisions}', String(options.revisions ?? 3))
    .replace('{next}', String(options.next ?? 3)), options.delta)
}

/** @param {string} text @param {{ entries?: number, revisions?: number, next?: number, delta?: boolean }} options */
export function extQuoteInstruction(options = {}) {
  return withDelta(NOSIG_EXT_QUOTE
    .replace('{entries}', String(options.entries ?? 5))
    .replace('{revisions}', String(options.revisions ?? 3))
    .replace('{next}', String(options.next ?? 3)), options.delta)
}

function asCites(value, total) {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((n) => Number.isInteger(n) && n >= 1 && n <= total))]
}

function entryText(value) {
  return String(value?.text ?? '').split(/\s+/).filter(Boolean).join(' ').slice(0, 220)
}

/**
 * The relation key the model declares for an entry.
 *
 * Declarative keys are what let the renderer fold the same relation across
 * segments without comparing prose: the engine never guesses similarity, it
 * only groups rows that name themselves the same. A key is `<subject>#<predicate>`
 * with no spaces in the subject and a short predicate.
 *
 * @param {unknown} value raw entry from the model.
 * @returns {string} normalized key, or '' when absent or malformed.
 */
export function entryKey(value) {
  const raw = String(value?.key ?? '').trim()
  if (raw === '' || raw.length > 120) return ''
  const at = raw.indexOf('#')
  if (at <= 0 || at === raw.length - 1) return ''
  const subject = raw.slice(0, at).trim()
  const predicate = raw.slice(at + 1).trim()
  if (subject === '' || /\s/.test(subject) || predicate === '' || predicate.length > 24) return ''
  return `${subject}#${predicate}`
}

/** The explicit next-state declaration a segment may carry. */
export function parseNextState(parsed) {
  const value = String(parsed?.nextState ?? '').trim().toLowerCase()
  return value === 'none' || value === 'unknown' ? value : ''
}

/**
 * Verify extracted entries against the segment.
 *
 * Modes:
 * - literal (default): a cite is required, and every identifying literal in
 *   the entry must appear in at least one cited message. Prose entries without
 *   literals are accepted with cite provenance.
 * - cite: only the cite is checked.
 * - quote: the entry must carry a verbatim quote found in a cited message.
 *
 * Rejected entries are reported with a reason and never enter the ledger.
 *
 * @param {object} parsed model JSON.
 * @param {{ items: Array<{ index: number, role: string, text: string }> }} segment
 * @param {{ mode?: string, entries?: number, revisions?: number }} [options]
 * @returns {{ entries: object[], revise: object[], rejected: object[], cites: number[][],
 *   recovered: number }}
 */
export function verifyExtraction(parsed, segment, options = {}) {
  const mode = options.mode ?? 'literal'
  const entryCap = Math.max(1, options.entries ?? 5)
  const revisionCap = Math.max(1, options.revisions ?? 3)
  const total = segment.items.length
  const textAt = (cites) => cites.map((n) => segment.items[n - 1]?.text ?? '').join('\n')
  const accepted = []
  const revisions = []
  const rejected = []
  const citesUsed = []
  let recovered = 0

  // A cited number can be off by one while the literal itself is still in the
  // segment. Re-locating it keeps the entry and repairs provenance; a literal
  // that is nowhere in the segment stays rejected. Bare integers are too common
  // to locate a relation, so only an identifier, path or decimal may re-cite.
  const locate = (text) => {
    const anchors = anchorsOf(text)
    const strong = anchors.filter((anchor) => !/^\d+$/.test(anchor))
    if (strong.length === 0) return []
    return segment.items
      .filter((item) => strong.some((anchor) => item.text.includes(anchor)))
      .map((item) => item.index)
      .slice(0, 4)
  }

  const checkOne = (raw, revision) => {
    const text = entryText(raw)
    if (!text) return null
    const key = entryKey(raw)
    // A cover names a request by the ordinal printed on its label. Anything
    // outside this segment's labels is a guess and must not reach the state.
    const covers = asCites(raw?.covers, 99)
      .filter((number) => segment.items.some((item) => item.user === number))
    let cites = asCites(raw?.cites, total)
    let relocated = false
    const reason = (why) => rejected.push({
      kind: revision ? 'revise' : 'entry', text, reason: why, cites,
    })
    // A relation without a declared key cannot be folded later, and folding is
    // the only dedupe this design allows. Callers that still want the old
    // permissive behaviour leave `requireKey` off.
    if (options.requireKey === true && key === '') {
      reason('key-missing')
      return null
    }
    if (mode === 'quote') {
      if (cites.length === 0) {
        reason('no-valid-cite')
        return null
      }
      const quote = String(raw?.quote ?? '').trim()
      if (quote.length < 8 || quote.length > 1200) {
        reason('quote-missing-or-length')
        return null
      }
      if (!cites.some((n) => segment.items[n - 1].text.includes(quote))) {
        reason('quote-not-found')
        return null
      }
    }
    if (mode === 'literal') {
      const anchors = anchorsOf(text)
      const cited = textAt(cites)
      if (anchors.some((anchor) => cited.includes(anchor))) {
        // Cites support the entry; keep them.
      } else if (anchors.length === 0 && cites.length > 0) {
        // Prose without literals can only be checked by its cite.
      } else {
        const located = locate(text)
        if (located.length > 0) {
          cites = located
          relocated = true
          recovered += 1
        } else {
          reason(cites.length === 0 ? 'no-valid-cite' : 'literal-not-in-cite')
          return null
        }
      }
    }
    // Numeric and flag-level fidelity: a paraphrased entry that changes a
    // decimal or a --flag is drift, even when the prose anchor still matches.
    const tokens = [...new Set([
      ...(String(text).match(/\b\d+\.\d+\b/g) ?? []),
      ...(String(text).match(/--[a-z][a-z-]+/g) ?? []),
    ])]
    if (tokens.length > 0 && !tokens.every((token) => textAt(cites).includes(token))) {
      reason('value-not-in-cite')
      return null
    }
    // Direct, model-declared citations carry stable event addresses only when
    // the host supplied an actual seq mapping. Never turn fallback-local m
    // labels or relocated literals into durable direct source addresses.
    let sourceSeqs
    if (options.preserveMultiSources === true && options.stableSourceAddresses === true &&
        !relocated && cites.length > 1) {
      const addresses = cites.map(n => segment.items[n - 1]?.seq)
      if (addresses.some(seq => !Number.isSafeInteger(seq) || seq < 0) ||
          new Set(addresses).size !== addresses.length) {
        reason('invalid-direct-source-identity')
        return null
      }
      sourceSeqs = addresses
    }
    citesUsed.push(cites)
    // Relocated literals are search hints. Only a directly cited tool result
    // may provide a read_evidence address.
    let sourceSeq
    if (!relocated) {
      for (const n of cites) {
        const item = segment.items[n - 1]
        if (item?.role === 'tool' && Number.isInteger(item.seq)) {
          sourceSeq = item.seq
          break
        }
      }
    }
    return {
      kind: String(raw?.kind ?? (revision ? 'decision' : 'fact')),
      text,
      cites,
      ...(sourceSeq === undefined ? {} : { sourceSeq }),
      ...(sourceSeqs === undefined ? {} : { sourceSeqs }),
      ...(key === '' ? {} : { key }),
      ...(covers.length === 0 ? {} : { covers }),
      ...(revision ? { ref: String(raw?.ref ?? '') } : {}),
      ...(raw?.quote ? { quote: String(raw.quote).slice(0, 1200) } : {}),
    }
  }

  for (const raw of Array.isArray(parsed?.entries) ? parsed.entries.slice(0, entryCap) : []) {
    const entry = checkOne(raw, false)
    if (entry) accepted.push(entry)
  }
  for (const raw of Array.isArray(parsed?.revise) ? parsed.revise.slice(0, revisionCap) : []) {
    const entry = checkOne(raw, true)
    if (entry) revisions.push(entry)
  }
  return { entries: accepted, revise: revisions, rejected, cites: citesUsed, recovered }
}

const RETRY_WAIT_MS = [2000, 6000, 10000]
const RETRY_ENTRY_CAP = 3
const RETRY_REVISION_CAP = 1
const RETRY_MAX_TOKENS = 4096
const RETRY_WAIT_BUDGET_MS = 20000
// A pass may spend this many retries in total. Past it, a failed segment is
// reported as a gap and the pass keeps its earlier segments instead of parking
// the whole compaction on one region.
const RETRY_BUDGET = 8
// How many times each failure kind is worth re-asking. A truncated answer is
// not retried at all: the same input overflows again, so the caller splits the
// segment instead. A non-JSON answer gets one chance to correct itself.
const RETRY_LIMIT = { json: 1, length: 0, transport: 3 }

const failureReason = (error) => {
  const text = error instanceof Error && error.message !== '' ? error.message : 'request failed'
  return text.slice(0, 240)
}

// Cancellation is not a degraded segment: the caller stopped the turn, so the
// whole compression must fail and leave history untouched.
const cancelledFailure = (error) => {
  if (error?.code === 'ABORTED') return true
  return /abort|cancel/i.test(failureReason(error))
}

const cancelledError = (reason) => {
  const error = new Error(`wsc nosig extraction cancelled: ${reason}`)
  error.code = 'ABORTED'
  error.retryable = false
  return error
}

// Outcomes that a retry cannot fix: the request or configuration must change.
const PERMANENT_FAILURE_TEXT =
  /abort|cancel|context (?:length|window)|maximum context|too many (?:tokens|messages)|invalid[ _]request|content[ _]filter|unsupported|authentication|model not found|insufficient[ _-](?:quota|balance|credits?)|quota[ _-](?:exceeded|exhausted|reached)/i

// A caller that knows the provider code can set `retryable`; otherwise a
// permanent outcome is final and everything else is transport.
const retryableFailure = (error) => {
  if (typeof error?.retryable === 'boolean') return error.retryable
  const text = failureReason(error)
  if (PERMANENT_FAILURE_TEXT.test(text)) return false
  return !/\b(?:400|401|403|404|413|422)\b/.test(text)
}

const retryNote = (reason) => {
  if (reason === 'no JSON object') {
    return 'The previous reply was not a JSON object. Return only the JSON object.'
  }
  if (/length|max.?tokens|truncat|cut off/i.test(reason)) {
    return 'The previous answer was cut off. Return at most 3 entries, each text at most 120 characters, and no prose.'
  }
  return 'The previous request did not finish. Return only a smaller JSON object.'
}

const instructionFor = (mode, caps, delta, note) => {
  const base = mode === 'quote'
    ? extQuoteInstruction({ entries: caps.entries, revisions: caps.revisions, delta })
    : extInstruction({ entries: caps.entries, revisions: caps.revisions, delta })
  return note === '' ? base : `${base}\n${note}`
}

const capsFor = (entryCap, revisionCap, retry) => (retry
  ? {
      entries: Math.min(entryCap, RETRY_ENTRY_CAP),
      revisions: Math.min(revisionCap, RETRY_REVISION_CAP),
      next: 1,
      maxTokens: RETRY_MAX_TOKENS,
    }
  : { entries: entryCap, revisions: revisionCap, next: 3, maxTokens: undefined })

const emptyResult = (mode) => ({
  segments: 0, accepted: 0, rejected: 0, gaps: [], mode, reasons: {},
  recovered: 0, converted: 0, attempted: 0, usable: 0, retried: 0, failed: 0, maxOrder: 0,
  next: [], nextState: '', served: [],
})

const countReasons = (result, rejected) => {
  for (const row of rejected) {
    const reason = String(row?.reason ?? 'unknown')
    result.reasons[reason] = (result.reasons[reason] ?? 0) + 1
  }
}

const extractionContext = (options) => {
  const budget = { left: options.waitBudgetMs ?? RETRY_WAIT_BUDGET_MS }
  // Retries are capped per compaction, not per segment: one pathological region
  // must not multiply the pass cost by three.
  const retries = { left: Number.isInteger(options.retryBudget) ? options.retryBudget : RETRY_BUDGET }
  return {
    mode: options.mode ?? 'literal',
    delta: options.delta === true,
    requireKey: options.requireKey === true,
    preserveMultiSources: options.preserveMultiSources === true,
    latestUser: Number.isInteger(options.latestUser) ? options.latestUser : 0,
    segmentDelayMs: Number.isInteger(options.segmentDelayMs) && options.segmentDelayMs > 0
      ? options.segmentDelayMs : 0,
    sleep: async (ms) => {
      if (ms > 0 && typeof options.wait === 'function') await options.wait(ms)
    },
    retries,
    labelOf: typeof options.labelOf === 'function' ? options.labelOf : undefined,
    seqOf: typeof options.seqOf === 'function' ? options.seqOf : undefined,
    callModel: options.callModel,
    onProgress: typeof options.onProgress === 'function' ? options.onProgress : undefined,
    // Waits are spent from one per-compaction budget, so a degraded provider
    // delays the turn by seconds, not minutes. An absent wait keeps tests fast.
    pause: async (ms) => {
      if (budget.left <= 0 || typeof options.wait !== 'function') return
      const delay = Math.min(ms * (0.9 + Math.random() * 0.2), budget.left)
      budget.left -= delay
      if (delay > 0) await options.wait(delay)
    },
  }
}

async function attemptSegment(segment, journal, ctx, spec) {
  const { order, label, caps, note, result } = spec
  const numbered = numberedSegment(segment, { labelOf: ctx.labelOf, seqOf: ctx.seqOf })
  const prior = renderLedger(journal.entries(), { maxBytes: 8000 })
  result.attempted += 1
  let answer
  try {
    answer = await ctx.callModel(
      numbered,
      prior === '' ? 'Current ledger: empty.' : prior,
      instructionFor(ctx.mode, caps, ctx.delta, note),
      { maxTokens: caps.maxTokens },
    )
  } catch (error) {
    const reason = failureReason(error)
    if (cancelledFailure(error)) return { status: 'cancelled', reason, retryable: false }
    // A truncated answer is classified apart from transport: re-asking the same
    // oversized segment overflows again, so the caller splits it instead.
    const kind = /length|max.?tokens|truncat|cut off/i.test(reason) ? 'length' : 'transport'
    return { status: 'failed', reason, retryable: retryableFailure(error), kind }
  }
  const parsed = parseJsonObject(answer)
  if (parsed === undefined) {
    return { status: 'failed', reason: 'no JSON object', retryable: true, kind: 'json' }
  }
  result.usable += 1
  const nexts = parseNext(parsed, numbered, caps.next ?? 3)
  if (nexts.length > 0) result.next = nexts
  // A region's work is attributed to the requests it serves. This is the low
  // bar the old `covers` lacked: "this region worked on request 3" is
  // answerable from the transcript, while "this relation settles request 3"
  // is not — and the engine needs the former to derive done/open.
  const served = parseServed(parsed, numbered)
  if (served.length > 0) result.served = [...new Set([...result.served, ...served])]
  // An explicit "no action needed" is a decision the state renderer must be
  // able to show; without it the engine cannot tell it apart from a gap.
  // The declaration only counts in the region that carries the newest request:
  // a quiet middle segment saying "none" must not overwrite the verdict for
  // the request this compaction is actually about.
  const declared = parseNextState(parsed)
  if (declared !== '' && carriesLatestUser(numbered, ctx.latestUser)) result.nextState = declared
  const verified = verifyExtraction(parsed, numbered, {
    mode: ctx.mode, entries: caps.entries, revisions: caps.revisions,
    requireKey: ctx.requireKey === true,
    preserveMultiSources: ctx.preserveMultiSources, stableSourceAddresses: typeof ctx.seqOf === 'function',
  })
  result.recovered += verified.recovered
  if (verified.entries.length === 0 && verified.revise.length === 0) {
    result.rejected += verified.rejected.length
    countReasons(result, verified.rejected)
    // An empty answer over a quiet region is not a gap; only rejections are.
    if (verified.rejected.length > 0) {
      result.gaps.push(`${label}: all ${verified.rejected.length} entries rejected`)
      return { status: 'rejected' }
    }
    return { status: 'empty' }
  }
  const applied = applyExtraction(journal.ledger, verified, {
    prefix: `n${Math.floor(order) + 1}`, order,
  })
  journal.commit(applied.added, applied.applied)
  result.maxOrder = Math.max(result.maxOrder, Math.floor(order) + 1)
  result.segments += 1
  result.accepted += applied.added.length + applied.applied.length
  result.converted += applied.converted.length
  result.rejected += applied.rejected.length
  countReasons(result, applied.rejected)
  if (applied.rejected.length > 0) {
    result.gaps.push(`${label}: ${applied.rejected.length} entries rejected`)
  }
  return { status: 'applied' }
}

// Spaced retries with a smaller output request, bounded by the failure kind and
// by one per-compaction budget. The input stays the same: the provider reports
// tpm/rpm, so splitting would add requests, not reduce pressure; a smaller JSON
// answer is cheaper to finish and to parse.
async function retrySegment(segment, journal, ctx, spec) {
  const { order, label, caps, reason, result } = spec
  const kind = spec.kind ?? 'transport'
  const limit = RETRY_LIMIT[kind] ?? RETRY_WAIT_MS.length
  let last = { status: 'failed', reason, retryable: true, kind }
  // A truncated segment is split by the caller; re-asking it would reproduce the
  // same overflow and pay for it twice.
  if (limit === 0) {
    return { ...last, retryable: false, split: Array.isArray(segment) && segment.length > 1 }
  }
  for (let step = 0; step < Math.min(limit, RETRY_WAIT_MS.length); step += 1) {
    if (ctx.retries !== undefined && ctx.retries.left <= 0) break
    if (ctx.retries !== undefined) ctx.retries.left -= 1
    await ctx.pause(RETRY_WAIT_MS[step])
    result.retried += 1
    last = await attemptSegment(segment, journal, ctx, {
      order, label, caps, note: retryNote(last.reason), result,
    })
    if (last.status === 'cancelled') return last
    if (last.status !== 'failed' || !last.retryable) return last
  }
  return last
}

/**
 * One extraction pass over the whole region: a single request, then three
 * spaced retries with a smaller output demand when the answer is cut off, is
 * not JSON, or the transport fails. A caller can tell whether anything was usable
 * (`usable`) and how many calls were spent (`attempted`).
 *
 * @param {ReadonlyArray<object>} messages the shadowed region.
 * @param {LedgerJournal} journal current ledger.
 * @param {{ mode?: string, entries?: number, revisions?: number,
 *   wait?: (ms: number) => Promise<void>, waitBudgetMs?: number,
 *   callModel: Function }} options same call contract as {@link runExtraction}.
 */
export async function runExtractionOnce(messages, journal, options = {}) {
  const ctx = extractionContext(options)
  const entryCap = options.entries ?? 5
  const revisionCap = options.revisions ?? 3
  const result = emptyResult(ctx.mode)
  result.maxOrder = Math.floor(journal.order)
  const order = Math.floor(journal.order)
  let outcome = await attemptSegment(messages, journal, ctx, {
    order, label: 'region', caps: capsFor(entryCap, revisionCap, false), note: '', result,
  })
  if (outcome.status === 'cancelled') {
    journal.order = Math.max(journal.order, result.maxOrder)
    throw cancelledError(outcome.reason)
  }
  if (outcome.status === 'failed' && outcome.retryable) {
    outcome = await retrySegment(messages, journal, ctx, {
      order, label: 'region', caps: capsFor(entryCap, revisionCap, true),
      reason: outcome.reason, result,
    })
    if (outcome.status === 'cancelled') {
      journal.order = Math.max(journal.order, result.maxOrder)
      throw cancelledError(outcome.reason)
    }
  }
  ctx.onProgress?.({ done: 1, total: 1, result })
  if (outcome.status === 'failed') {
    result.failed = 1
    result.gaps.push(`region: ${outcome.reason}`)
  }
  journal.order = Math.max(journal.order, result.maxOrder)
  return result
}

/**
 * One-call handoff over the whole region.
 *
 * The segmented pass exists because a single extraction answer could not hold
 * sixty segments' worth of relations. That is a limit of the per-segment output
 * shape, not of the model window: the same region fits in one request, and one
 * request is the difference between 60 calls and 1.
 *
 * @param {Array<object>} messages the whole region in order
 * @param {LedgerJournal} journal
 * @param {{ mode?: string, labelOf?: Function, requireKey?: boolean,
 *   controlCount?: number, relationsCap?: number, singleMaxTokens?: number,
 *   callModel: Function }} options
 * @returns {Promise<object>} extraction result, with `single` holding the state
 */
export async function runSinglePass(messages, journal, options = {}) {
  if (options.strictAuthorization === true && (options.strictLifecycle !== true || typeof options.authorizeNext !== 'function' || !options.authorizationContext || typeof options.authorizationContext.hostBlock !== 'string' || typeof options.authorizationContext.controlBlock !== 'string')) throw new Error('wsc authorization context required')
  const ctx = extractionContext(options)
  const result = emptyResult(ctx.mode)
  result.maxOrder = Math.floor(journal.order)
  const numbered = numberedSegment(messages, { labelOf: ctx.labelOf, seqOf: ctx.seqOf })
  const cap = Number.isInteger(options.relationsCap) && options.relationsCap > 0
    ? options.relationsCap : 60
  const evidence = options.evidence === true ? singleEvidence(messages, { labelOf: ctx.labelOf }) : ''
  // `prompt` is a test seam: the default is the shipped text, and an A/B can
  // pass an alternative with the same schema and placeholders.
  let prompt = (options.strictAuthorization === true ? authorizationSinglePrompt(options.requestIds)
    : options.strictLifecycle === true ? lifecycleSinglePrompt(options.requestIds)
    : (typeof options.prompt === 'string' && options.prompt !== '' ? options.prompt : SINGLE_PROMPT))
    .replace('{relations}', String(cap))
  // Quote verification already consumes one exact excerpt per relation, not one per cite.
  if (ctx.mode === 'quote') {
    prompt = prompt.replace('"cites":[<m numbers>]', '"cites":[<m numbers>],"quote":"<exact substring of any one cited message; 8-1200 UTF-16 code units after trimming>"')
  }
  let omittedPromptBytes=0
  if (options.omitUnusedWriterFields === true) {
    if (options.strictAuthorization !== true || options.strictLifecycle !== true) throw Error('writer consumer contract requires strict lifecycle and authorization')
    const originalBytes=Buffer.byteLength(prompt)
    prompt = omitUnusedSingleFields(prompt)
    omittedPromptBytes=originalBytes-Buffer.byteLength(prompt)
  }
  const doneArchive = options.doneArchive === undefined ? undefined : { ...options.doneArchive, numberedCount: numbered.items.length }
  if (doneArchive !== undefined) {
    if (options.strictAuthorization !== true || options.strictLifecycle !== true) throw Error('done archive requires authorization lifecycle')
    prompt = doneArchiveSinglePrompt(prompt, options.stateRows)
  }
  const baseInstruction = evidence === '' ? prompt : `${evidence}\n\n${prompt}`
  const instruction = typeof options.correction === 'string' && options.correction !== ''
    ? `${baseInstruction}\n${options.correction}` : baseInstruction
  let answer
  // A rate-limited single call is retried in place: falling back to segments
  // spends two to four calls to answer the same region, and on the measured
  // chains most single-pass failures were 429s, not shape errors.
  const retryDelays = options.strictLifecycle === true ? [] : [2000, 6000]
  for (let attempt = 0; ; attempt += 1) {
    result.attempted += 1
    try {
      const callNumbered = options.strictAuthorization === true ? {...numbered, text: numbered.text + '\n\n' + options.authorizationContext.hostBlock} : numbered
      const prior = options.strictAuthorization === true ? 'Current ledger: empty.\n\n' + options.authorizationContext.controlBlock : 'Current ledger: empty.'
      answer = await ctx.callModel(callNumbered, prior, instruction,
        { maxTokens: options.singleMaxTokens ?? 32768 })
      break
    } catch (error) {
      const reason = failureReason(error)
      if (cancelledFailure(error)) throw cancelledError(reason)
      const retryable = retryableFailure(error)
      if (retryable && attempt < retryDelays.length) {
        result.retried += 1
        const ms = retryDelays[attempt]
        if (typeof options.wait === 'function') await options.wait(ms)
        else await new Promise((resolve) => setTimeout(resolve, ms))
        continue
      }
      result.failed = 1
      result.retryable = retryable
      result.gaps.push(`single: ${reason}`)
      return result
    }
  }
  const read = readSingle(answer, { controlCount: options.controlCount ?? 0, maxRows: options.stateRows,
    strictLifecycle: options.strictLifecycle === true, requestIds: options.requestIds, strictAuthorization: options.strictAuthorization === true, authorizeNext: options.authorizeNext, doneArchive,omitUnusedWriterFields:options.omitUnusedWriterFields })
  if (read === null) {
    result.failed = 1
    const text = String(answer ?? '')
    const toolCall = hasToolCallShape(text)
    result.gaps.push(`single: answer was not a JSON object (${text.length} chars${toolCall ? '; tool-call transcript' : ''})`)
    return result
  }
  result.usable += 1
  result.single = read.state
  if(options.omitUnusedWriterFields === true)result.consumerContract={omittedPromptBytes,responseBytes:Buffer.byteLength(String(answer??'')),unusedTopLevelFields:read.unusedWriterFields.topLevel,unusedRelationServes:read.unusedWriterFields.relationServes}
  const verified = verifyExtraction({ entries: read.relations }, numbered, {
    mode: ctx.mode,
    entries: cap,
    revisions: 0,
    requireKey: ctx.requireKey === true,
    preserveMultiSources: ctx.preserveMultiSources, stableSourceAddresses: typeof ctx.seqOf === 'function',
  })
  result.recovered = verified.recovered
  if (verified.entries.length === 0) {
    result.rejected = verified.rejected.length
    countReasons(result, verified.rejected)
  } else {
    // applyExtraction already includes the verification rejections.
    // Allocate after the model call so a completed pass on this journal
    // cannot be overwritten or mistaken for a relation from an older round.
    const order = Math.floor(journal.order)
    const applied = applyExtraction(journal.ledger, verified, {
      prefix: `s${order + 1}`, order,
    })
    journal.commit(applied.added, applied.applied)
    result.segments = 1
    result.accepted = applied.added.length + applied.applied.length
    result.rejected += applied.rejected.length
    countReasons(result, applied.rejected)
    journal.order = result.maxOrder = order + 1
  }
  if (read.state.done.length === 0 && read.state.open.length === 0) {
    result.gaps.push('single: no request state in the answer')
  }
  return result
}

/**
 * Run one extraction pass over ordered segments.
 *
 * Each segment is attempted once; a retryable failure is retried in place with
 * a smaller output demand before the next segment starts, so the visible
 * progress never parks at the last segment. `usable` counts segments that
 * returned a JSON object; the engine uses
 * `attempted > 0 && usable === 0` to decline the compaction instead of
 * publishing a checkpoint with an empty ledger.
 *
 * @param {Array<Array<object>>} segments
 * @param {LedgerJournal} journal
 * @param {{ mode?: string, entries?: number, revisions?: number,
 *   wait?: (ms: number) => Promise<void>, waitBudgetMs?: number,
 *   callModel: (transcript: { text: string, items: object[] }, prior: string,
 *     instruction: string, budget?: { maxTokens?: number }) => Promise<string> }} options
 * @returns {Promise<{ segments: number, accepted: number, rejected: number,
 *   gaps: string[], mode: string, attempted: number, usable: number,
 *   retried: number, failed: number }>}
 */
export async function runExtraction(segments, journal, options = {}) {
  const ctx = extractionContext(options)
  const entryCap = options.entries ?? 5
  const revisionCap = options.revisions ?? 3
  const result = emptyResult(ctx.mode)
  const baseOrder = Math.floor(journal.order)
  result.maxOrder = baseOrder
  const fullCaps = capsFor(entryCap, revisionCap, false)
  const retryCaps = capsFor(entryCap, revisionCap, true)
  // One order slot per segment keeps chronology stable.
  const states = segments.map((messages, index) => ({
    messages, order: baseOrder + index, label: `segment ${index + 1}`, outcome: null,
  }))
  for (let index = 0; index < states.length; index += 1) {
    const state = states[index]
    // Providers rate-limit by request frequency, not by tokens. Sixty segments
    // fired back to back lost 51 of 69 attempts to 429s in one measured run; a
    // short gap keeps the pass inside the limit without changing extraction.
    // The gap is outside the retry-wait budget on purpose: waiting to stay under
    // a limit is not a retry.
    if (index > 0 && ctx.segmentDelayMs > 0) await ctx.sleep(ctx.segmentDelayMs)
    state.outcome = await attemptSegment(state.messages, journal, ctx, {
      order: state.order, label: state.label, caps: fullCaps, note: '', result,
    })
    // Cancellation ends the pass: later segments are aborted too, and a
    // partial checkpoint must not install. Keep the order of entries the
    // completed segments already committed.
    if (state.outcome.status === 'cancelled') {
      journal.order = Math.max(journal.order, result.maxOrder)
      throw cancelledError(state.outcome.reason)
    }
    // A truncated answer means the segment itself is too large for the output
    // budget. Re-asking it pays twice for the same overflow, so the segment is
    // split in half and each half is attempted once.
    if (state.outcome.status === 'failed' && state.outcome.split === true) {
      const half = Math.ceil(state.messages.length / 2)
      const parts = [state.messages.slice(0, half), state.messages.slice(half)]
        .filter((messages) => messages.length > 0)
      states.splice(index + 1, 0, ...parts.map((messages, offset) => ({
        messages, order: state.order + offset * 0.5,
        label: `${state.label}.${offset + 1}`, outcome: null,
      })))
      state.outcome = { status: 'split' }
      continue
    }
    // Retry a failed segment in place, before moving on. A separate second
    // pass over the failures left the whole run parked at "segment N/N" while
    // it retried, which reads as a loop even though it is bounded; retrying
    // inline keeps the visible progress monotonic and the tail empty.
    if (state.outcome.status === 'failed' && state.outcome.retryable) {
      state.outcome = await retrySegment(state.messages, journal, ctx, {
        order: state.order, label: state.label, caps: retryCaps,
        reason: state.outcome.reason, kind: state.outcome.kind, result,
      })
      if (state.outcome.status === 'cancelled') {
        journal.order = Math.max(journal.order, result.maxOrder)
        throw cancelledError(state.outcome.reason)
      }
    }
    ctx.onProgress?.({ done: index + 1, total: states.length, result })
  }
  for (const state of states) {
    if (state.outcome.status !== 'failed') continue
    result.failed += 1
    result.gaps.push(`${state.label}: ${state.outcome.reason}`)
  }
  journal.order = Math.max(journal.order, result.maxOrder)
  return result
}

/** Current active entries, ordered by creation. @param {Map<string, object>} ledger */
export function activeEntries(ledger) {
  return [...ledger.values()]
    .filter((entry) => entry.status === 'active')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

/**
 * Apply verified entries and revisions to a ledger.
 *
 * A revision resolves only a current ref. A stale ref is rejected: rewriting an
 * older relation would resurrect content the session already moved past. A ref
 * that names no entry is converted to an addition when its text is new, so a
 * verified relation is not lost merely because the model mistyped the ref.
 *
 * @param {Map<string, object>} ledger
 * @param {{ entries: object[], revise: object[], rejected: object[] }} verified
 * @param {{ prefix: string, order: number, seq?: number }} context
 * @returns {{ added: object[], applied: object[], converted: object[], rejected: object[] }}
 */
export function applyExtraction(ledger, verified, context) {
  const added = []
  const applied = []
  const converted = []
  const rejected = [...verified.rejected]
  let position = 0
  for (const entry of verified.entries) {
    const id = `${context.prefix}-${position + 1}`
    const record = {
      id, rev: 1, kind: entry.kind, text: entry.text, cites: entry.cites,
      status: 'active', order: context.order + position / 100,
      ...(entry.key === undefined ? {} : { key: entry.key }),
      ...(entry.covers === undefined ? {} : { covers: entry.covers }),
      ...(entry.sourceSeq === undefined ? {} : { sourceSeq: entry.sourceSeq }),
      ...(entry.sourceSeqs === undefined ? {} : { sourceSeqs: entry.sourceSeqs }),
      segment: context.prefix, ...(context.seq === undefined ? {} : { seq: context.seq }),
    }
    ledger.set(id, record)
    added.push(record)
    position += 1
  }
  const activeText = (text) => [...ledger.values()].some((item) =>
    item.status === 'active' && String(item.text ?? '').trim() === text)
  for (const revision of verified.revise) {
    const match = /^(.+)@(\d+)$/.exec(revision.ref ?? '')
    const old = match ? ledger.get(match[1]) : undefined
    const current = old && old.status === 'active' && old.rev === Number(match[2])
    if (!current) {
      if (old !== undefined) {
        rejected.push({ kind: 'revise', text: revision.text, reason: 'stale-ref', cites: revision.cites })
        continue
      }
      if (activeText(revision.text.trim())) continue
      const record = {
        id: `${context.prefix}-r${position + 1}`, rev: 1,
        kind: revision.kind || 'fact', text: revision.text, cites: revision.cites,
        status: 'active',
        order: context.order + 0.75 + position / 100,
        ...(revision.key === undefined ? {} : { key: revision.key }),
        ...(revision.sourceSeq === undefined ? {} : { sourceSeq: revision.sourceSeq }),
        ...(revision.sourceSeqs === undefined ? {} : { sourceSeqs: revision.sourceSeqs }),
        segment: context.prefix, ...(context.seq === undefined ? {} : { seq: context.seq }),
      }
      ledger.set(record.id, record)
      added.push(record)
      converted.push(record)
      position += 1
      continue
    }
    const inheritOldSource = revision.sourceSeq === undefined && revision.sourceSeqs === undefined && revision.text === old.text
    const sourceSeq = revision.sourceSeq ?? (inheritOldSource ? old.sourceSeq : undefined)
    const sourceSeqs = revision.sourceSeqs ?? (inheritOldSource ? old.sourceSeqs : undefined)
    const record = {
      id: old.id, rev: old.rev + 1, kind: revision.kind || old.kind, text: revision.text,
      cites: revision.cites, status: 'active',
      ...(revision.key === undefined ? (old.key === undefined ? {} : { key: old.key }) : { key: revision.key }),
      ...(sourceSeq === undefined ? {} : { sourceSeq }),
      ...(sourceSeqs === undefined ? {} : { sourceSeqs }),
      order: context.order + 0.5 + position / 100,
      segment: context.prefix, ...(context.seq === undefined ? {} : { seq: context.seq }),
    }
    old.status = 'superseded'
    ledger.set(record.id, record)
    applied.push(record)
    position += 1
  }
  return { added, applied, converted, rejected }
}

/**
 * Append-only journal for one session.
 *
 * Every accepted addition/revision is one JSON line; a restart replays the
 * lines into the same active set. A rejected entry never reaches the journal.
 */
export class LedgerJournal {
  constructor(file) {
    this.file = file
    this.ledger = new Map()
    this.order = 0
    // The journal file is session-scoped. The ordered rows, not spelling, own request IDs.
    this.controlRows = []
    this.controlBySeq = new Map()
    this.legacyControlTexts = new Set()
    this.controlFormatSession = null
    this.legacyControlOps = false
    this.controlJournalMalformed = false
    // Compatibility views only: a text occurring twice has no unique seq.
    this.controls = []
    this.controlSet = new Set()
    this.controlSeqs = new Map()
    this.values = []
    this.valueByIdentity = new Map()
    this.valueByKey = new Map()
    this.legacyValueByTargetName = new Map()
    this.legacyValueByName = new Map()
    this.maxValueKey = null
    this.receipts = []
    this.receiptEdits = new Set()
    this.checks = []
    this.checkSet = new Set()
    this.dirReady = false
    // A journal I/O failure degrades persistence, not compaction: the caller
    // publishes this checkpoint with a visible gap instead of declining.
    this.storage = { readFailed: false, writeFailed: false, error: '' }
  }

  // Values are keyed by identity when they have one, else by their text.
  // Both spellings are indexed (text as an alias) so a row first seen
  // without an identity and later with one — or the reverse — updates the
  // same value instead of minting a duplicate key. When an update changes
  // the identity or the text, stale map keys are dropped and the new ones
  // installed, so the map never points at a value under a dead name.
  #valueName(value) {
    return value.name ?? /^([A-Za-z_$][\w$]*)\s*=/.exec(value.text ?? '')?.[1]
  }

  #legacyKey(value) {
    const name = this.#valueName(value)
    if (name === undefined) return undefined
    const label = typeof value.label === 'string' ? value.label : ''
    const marker = `: ${name} =`
    const target = label.includes(marker) ? label.slice(0, label.indexOf(marker)) : ''
    return { name, target, key: `${target}#${name}` }
  }

  #findValue(row) {
    if (row.key !== undefined) {
      const byKey = this.valueByKey.get(row.key)
      if (byKey !== undefined) return byKey
    }
    const identity = row.identity ?? row.text
    const byIdentity = this.valueByIdentity.get(identity)
    if (byIdentity !== undefined) return byIdentity
    if (row.identity !== undefined) {
      if (typeof row.text === 'string') {
        const byText = this.valueByIdentity.get(row.text)
        // Only merge into a legacy row that had no identity of its own; a
        // same-text value under a different identity is a different value.
        if (byText !== undefined && byText.identity === undefined) return byText
      }
      // A legacy row predates identities and its text carries the old
      // value, so neither identity nor text matches. Its label still
      // names target and constant; fall back to that, then to a unique
      // name-only legacy row.
      const hash = row.identity.lastIndexOf('#')
      if (hash > 0) {
        const target = row.identity.slice(0, hash)
        const name = row.identity.slice(hash + 1)
        const exact = this.legacyValueByTargetName.get(`${target}#${name}`)
        if (exact !== undefined) return exact
        const byName = this.legacyValueByName.get(name)
        if (byName !== undefined && byName !== null
            && this.#legacyKey(byName)?.target === '') return byName
      }
    }
    return undefined
  }

  #indexValue(value, previous) {
    const identity = value.identity ?? value.text
    for (const key of [previous?.identity ?? previous?.text, previous?.text]) {
      if (key !== undefined && key !== identity && key !== value.text
          && this.valueByIdentity.get(key) === value) {
        this.valueByIdentity.delete(key)
      }
    }
    this.valueByIdentity.set(identity, value)
    if (typeof value.text === 'string' && value.text !== identity
        && !this.valueByIdentity.has(value.text)) {
      this.valueByIdentity.set(value.text, value)
    }
    if (value.key !== undefined) this.valueByKey.set(value.key, value)
    // Legacy indexes only hold identity-less rows; gaining an identity
    // (or a new label) moves the row out of them. Removal is by the
    // previous spelling only, never a scan of either map.
    if (previous !== undefined && previous.identity === undefined) {
      const legacy = this.#legacyKey(previous)
      if (legacy !== undefined) {
        if (this.legacyValueByTargetName.get(legacy.key) === value) {
          this.legacyValueByTargetName.delete(legacy.key)
        }
        if (this.legacyValueByName.get(legacy.name) === value) {
          this.legacyValueByName.delete(legacy.name)
        }
      }
    }
    if (value.identity === undefined) {
      const legacy = this.#legacyKey(value)
      if (legacy !== undefined) {
        this.legacyValueByTargetName.set(legacy.key, value)
        const held = this.legacyValueByName.get(legacy.name)
        this.legacyValueByName.set(legacy.name,
          held === undefined || held === value ? value : null)
      }
    }
  }

  load() {
    if (!this.file || !existsSync(this.file)) return this
    let text
    try {
      text = readFileSync(this.file, 'utf8')
    } catch (error) {
      this.storage.readFailed = true
      this.storage.error = error instanceof Error ? error.message : String(error)
      return this
    }
    for (const line of text.split(/\r?\n/)) {
      if (line.trim() === '') continue
      let row
      try {
        row = JSON.parse(line)
      } catch {
        this.controlJournalMalformed = true
        continue
      }
      if ((row.op === 'add' || row.op === 'revise') && row.entry?.sourceSeqs !== undefined) {
        const refs = row.entry.sourceSeqs
        if (!Array.isArray(refs) || refs.length < 2 ||
            refs.some(seq => !Number.isSafeInteger(seq) || seq < 0) ||
            new Set(refs).size !== refs.length ||
            (row.entry.sourceSeq !== undefined && !refs.includes(row.entry.sourceSeq))) {
          throw new Error('wsc ledger: invalid direct source identities')
        }
      }
      if (row.op === 'add' && row.entry) {
        this.ledger.set(row.entry.id, { ...row.entry, status: 'active' })
        this.order = Math.max(this.order, Math.floor(Number(row.entry.order ?? 0)) + 1)
      } else if (row.op === 'revise' && row.entry) {
        const old = this.ledger.get(row.entry.id)
        if (old) old.status = 'superseded'
        this.ledger.set(row.entry.id, { ...row.entry, status: 'active' })
        this.order = Math.max(this.order, Math.floor(Number(row.entry.order ?? 0)) + 1)
      } else if (row.op === 'supersede' && row.ref) {
        const old = this.ledger.get(row.ref)
        if (old) old.status = 'invalidated'
      } else if (row.op === 'control-format') {
        if (row.version !== 2 || typeof row.sessionId !== 'string' || row.sessionId === '' ||
            (this.controlFormatSession !== null && this.controlFormatSession !== row.sessionId)) {
          throw new Error('wsc control identity: incompatible journal format or session')
        }
        this.controlFormatSession = row.sessionId
      } else if (row.op === 'control') {
        if (row.identityVersion !== 2 || this.controlFormatSession === null) this.legacyControlOps = true
        if (typeof row.text !== 'string' || row.text.trim() === '') {
          this.controlJournalMalformed = true
          continue
        }
        this.#rememberControl(row.text, row.seq)
      } else if (row.op === 'receipt' && row.receipt && Number.isInteger(row.receipt.edit)) {
        const receipt = row.receipt
        if (!this.receiptEdits.has(receipt.edit)) {
          this.receiptEdits.add(receipt.edit)
          this.receipts.push(receipt)
          if (Number.isInteger(receipt.check) && !this.checkSet.has(receipt.check)) {
            this.checkSet.add(receipt.check)
            this.checks.push(receipt.check)
          }
        }
      } else if (row.op === 'value' && row.value && typeof row.value.text === 'string') {
        // The value ledger spans every shadowed region, as the reference's
        // events_all does; keys are assigned once, at first discovery.
        const existing = this.#findValue(row.value)
        if (existing !== undefined) {
          const previous = { identity: existing.identity, text: existing.text, label: existing.label, name: existing.name }
          Object.assign(existing, row.value, { key: existing.key ?? row.value.key })
          this.#indexValue(existing, previous)
        } else {
          const value = { ...row.value, key: row.value.key ?? this.#nextValueKey() }
          this.values.push(value)
          this.#indexValue(value)
        }
        this.maxValueKey = null
      }
    }
    return this
  }

  append(row) {
    if (!this.file || this.storage.writeFailed) return this
    try {
      if (!this.dirReady) {
        mkdirSync(dirname(this.file), { recursive: true })
        this.dirReady = true
      }
      try {
        appendFileSync(this.file, `${JSON.stringify(row)}\n`, 'utf8')
      } catch (error) {
        // The directory may have been removed after the first append.
        if (error?.code !== 'ENOENT') throw error
        mkdirSync(dirname(this.file), { recursive: true })
        appendFileSync(this.file, `${JSON.stringify(row)}\n`, 'utf8')
      }
    } catch (error) {
      // Stop retrying every subsequent row; the in-memory ledger stays usable.
      this.storage.writeFailed = true
      this.storage.error = error instanceof Error ? error.message : String(error)
    }
    return this
  }

  commit(added, applied) {
    for (const entry of added) this.append({ op: 'add', entry })
    for (const entry of applied) this.append({ op: 'revise', entry })
    return this
  }

  /**
   * Persist the edit/check evidence of one region so a command from an older
   * region can still be proven complete without a model call.
   */
  addReceipts(rows) {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!Number.isInteger(row?.edit) || typeof row.path !== 'string' || row.path === '') continue
      if (this.receiptEdits.has(row.edit)) continue
      const receipt = {
        path: row.path,
        edit: row.edit,
        check: Number.isInteger(row.check) ? row.check : null,
        terms: Array.isArray(row.terms) ? row.terms.slice(0, 12) : [],
      }
      this.receiptEdits.add(receipt.edit)
      this.receipts.push(receipt)
      if (Number.isInteger(receipt.check) && !this.checkSet.has(receipt.check)) {
        this.checkSet.add(receipt.check)
        this.checks.push(receipt.check)
      }
      this.append({ op: 'receipt', receipt })
    }
    return this
  }

  // No prior ordinal may be silently remapped when upgrading a legacy journal.
  // The caller can explicitly rebuild from authoritative events and reissue a
  // checkpoint in a separately authorized migration. This method never migrates.
  beginControlIdentity(sessionId, { hasPriorCheckpoint = false } = {}) {
    if (typeof sessionId !== 'string' || sessionId === '') throw new Error('wsc control identity: missing session id')
    if (this.storage.readFailed || this.storage.writeFailed || this.controlJournalMalformed) {
      throw new Error('wsc control identity: journal unavailable or malformed; compaction declined')
    }
    if (this.legacyControlOps || (this.controlFormatSession === null &&
        (hasPriorCheckpoint || this.controlRows.length > 0 || this.ledger.size > 0))) {
      throw new Error('wsc control identity: legacy checkpoint/journal requires verified rebuild; compaction declined')
    }
    if (this.controlFormatSession !== null && this.controlFormatSession !== sessionId) {
      throw new Error('wsc control identity: journal session mismatch; compaction declined')
    }
    if (this.controlRows.some((entry) => entry.seq === null)) {
      throw new Error('wsc control identity: unaddressed legacy control; compaction declined')
    }
    if (this.controlFormatSession === null) {
      this.append({ op: 'control-format', version: 2, sessionId })
      if (this.storage.writeFailed) throw new Error('wsc control identity: format write failed; compaction declined')
      this.controlFormatSession = sessionId
    }
    return this
  }

  #rememberControl(text, seq) {
    const value = String(text ?? '').trim()
    if (value === '') return false
    const address = seq === undefined || seq === null ? null : seq
    if (address !== null && (!Number.isSafeInteger(address) || address < 0)) {
      throw new Error('wsc control identity: invalid event address')
    }
    if (address !== null) {
      const previous = this.controlBySeq.get(address)
      if (previous !== undefined) {
        if (previous.text !== value) throw new Error('wsc control identity: conflicting text at same event address')
        return false
      }
    } else if (this.legacyControlTexts.has(value)) return false
    const entry = { text: value, seq: address }
    this.controlRows.push(entry)
    if (address !== null) this.controlBySeq.set(address, entry)
    else this.legacyControlTexts.add(value)
    // Never give an ambiguous text a supposedly authoritative address.
    if (!this.controlSet.has(value) && address !== null) this.controlSeqs.set(value, address)
    else this.controlSeqs.delete(value)
    this.controlSet.add(value)
    this.controls.push(value)
    return true
  }

  addControl(text, seq) {
    const value = String(text ?? '').trim()
    if (!this.#rememberControl(value, seq)) return this
    this.append({ op: 'control', identityVersion: 2, text: value,
      ...(Number.isSafeInteger(seq) ? { seq } : {}) })
    return this
  }

  /**
   * Absorb the value rows of one region, assigning a global key at first sight.
   *
   * @param {Array<object>} rows rows from `regionValueRows` (no key).
   * @returns {LedgerJournal}
   */
  // Keys are dense: only a genuinely new value consumes the next number,
  // and a row that already carries a key never burns one.
  #nextValueKey() {
    if (this.maxValueKey === null) {
      this.maxValueKey = this.values.reduce(
        (max, row) => Math.max(max, Number(/^V(\d+)$/.exec(row.key ?? '')?.[1] ?? 0)), 0)
    }
    this.maxValueKey += 1
    return `V${this.maxValueKey}`
  }

  addValues(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return this
    for (const row of rows) {
      const existing = this.#findValue(row)
      if (existing !== undefined) {
        // A re-read of the same constant updates the value but keeps its key;
        // otherwise a changed default would appear as a second, conflicting row.
        if (existing.text === row.text && existing.seq === row.seq
            && existing.identity === row.identity) continue
        const previous = { identity: existing.identity, text: existing.text, label: existing.label, name: existing.name }
        const key = existing.key
        Object.assign(existing, row, { key })
        this.#indexValue(existing, previous)
        this.append({ op: 'value', value: existing })
        continue
      }
      const value = { ...row, key: row.key ?? this.#nextValueKey() }
      if (this.maxValueKey !== null) {
        this.maxValueKey = Math.max(
          this.maxValueKey, Number(/^V(\d+)$/.exec(value.key ?? '')?.[1] ?? 0))
      }
      this.values.push(value)
      this.#indexValue(value)
      this.append({ op: 'value', value })
    }
    return this
  }

  entries() {
    return activeEntries(this.ledger)
  }
}

/**
 * Render the ledger as one bounded section. Newest entries survive trimming;
 * the cut is disclosed so a later reader knows entries were omitted.
 *
 * @param {object[]} entries
 * @param {{ maxBytes?: number }} [options]
 * @returns {string}
 */
export function renderLedger(entries, options = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return ''
  const maxBytes = Math.max(400, options.maxBytes ?? 24000)
  const header = '## Ledger (model-extracted; cite-checked)'
  const line = (entry) => {
    const refs = entry.cites.map((n) => `${entry.segment ?? 'segment'}:m${n}`).join(',')
    return `- [${entry.kind}] ${entry.text} (${entry.id}@${entry.rev}; ${refs})`
  }
  const rows = []
  const seen = new Set()
  let dropped = 0
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    // A retried or overlapping extraction can re-state the same fact; the
    // newest copy is enough, and hiding older copies keeps the budget for
    // facts that only appear once.
    const key = String(entry.text ?? '').trim().toLowerCase()
    if (key !== '' && seen.has(key)) {
      dropped += 1
      continue
    }
    const candidate = line(entry)
    if (byteLength([header, candidate, ...rows].join('\n')) > maxBytes) {
      dropped += 1
      continue
    }
    seen.add(key)
    rows.unshift(candidate)
  }
  if (rows.length === 0) return ''
  const note = dropped > 0 ? `\n(${dropped} older ledger entries omitted for budget.)` : ''
  return [header, ...rows].join('\n') + note
}

/**
 * Read the first JSON object from a model answer, tolerating a fenced block.
 *
 * @param {string} text
 * @returns {object|undefined}
 */
export function parseJsonObject(text) {
  const source = String(text ?? '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  const start = source.indexOf('{')
  const end = source.lastIndexOf('}')
  if (start < 0 || end <= start) return undefined
  try {
    const parsed = JSON.parse(source.slice(start, end + 1))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** @param {string} text @param {number} limit */
export function clipLedgerText(text, limit) {
  return clipBytes(text, limit)
}
