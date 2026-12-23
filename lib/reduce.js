import {formatStateCapOmission} from './state-cap-identity.js'
import { validateLifecycle } from './lifecycle-contract.js'
/**
 * Reduce stage: one handoff written from the whole region's candidates.
 *
 * The map stage extracts relations per segment and cannot tell "the edit ran"
 * from "the request is finished" — that judgement needs the whole picture. This
 * stage is the only model call that decides anything: which requests are done
 * and verified, which are open, what the next action is, and which relations a
 * resuming model actually needs.
 *
 * Its output is small on purpose. Paying reasoning tokens once beats paying them
 * sixty times, and a single writer produces a handoff rather than a pile of
 * fragments.
 */

export const REDUCE_PROMPT = [
  'You are merging a compacted region into a handoff for a different model. Inputs: the',
  'user requests in order (u1..uN, newest last), the relations extracted from the region',
  '(each with a key), and the edits and checks that actually ran. Return only a JSON object:',
  '{"done":[{"req":<u>,"fact":"<the outcome, with its source when it matters>","check":<number or 0>}],' +
    '"open":[{"req":<u>,"fact":"<what is missing>"}],' +
    '"next":[{"text":"<the next concrete action>","req":<u>}],' +
    '"omitted":[{"req":<u>,"why":"<why no state>"}],' +
    '"nextState":"none|unknown","keep":["<key>"]}',
  'Rules:',
  '- done means the work finished AND a check that ran afterwards passed; a check that errored,',
  '  aborted or reported failures leaves the request open. Two completions need no check:',
  '  answered in place, and a request to compact that this handoff fulfills \u2014 both go in',
  '  done with check 0. The engine publishes the checkpoint, so never put "call compact_context"',
  '  or "verify the checkpoint or compactions log" in next or open.',
  '- Every request appears in exactly one of done/open/next/omitted; "omitted" takes one short',
  '  reason each and never an answered-in-place request. A repeated request is one request.',
  '- No action for the newest request: "next": [] with "nextState": "none". Cannot attribute',
  '  one: "next": [] with "nextState": "unknown".',
  '- "keep" lists only the relation keys a resuming model needs; drop a relation no current',
  '  request depends on, and one an earlier relation supersedes.',
  '- A ratio is written passed/scored/total whenever those counts differ.',
  '- Never invent a request number.',
  'Output only the JSON object. Do not call any tool and do not write a transcript.',
].join('\n')

const clip = (text, limit) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`
}

/**
 * Render the three lists the reduce stage reads.
 *
 * @param {{ controls: Array<{ text: string }>, entries: object[],
 *   receipts: object[], entryLimit?: number }} input
 * @returns {string}
 */
export function buildReduceInput(input) {
  const controls = Array.isArray(input.controls) ? input.controls : []
  const entries = Array.isArray(input.entries) ? input.entries : []
  const receipts = Array.isArray(input.receipts) ? input.receipts : []
  const limit = Number.isInteger(input.entryLimit) && input.entryLimit > 0 ? input.entryLimit : 400
  const lines = []

  lines.push(`User requests (u1..u${controls.length}, newest last):`)
  controls.forEach((control, index) => {
    lines.push(`u${index + 1}: ${clip(control?.text ?? '', 300)}`)
  })
  if (controls.length === 0) lines.push('(none)')

  lines.push('')
  lines.push('Candidate relations (key | text):')
  const kept = entries.slice(-limit)
  for (const entry of kept) {
    const status = (entry.status ?? 'active') !== 'active' ? ' [superseded]' : ''
    lines.push(`${entry.key ?? '(no key)'}${status} | ${clip(entry.text ?? '', 200)}`)
  }
  if (kept.length === 0) lines.push('(none)')
  if (entries.length > kept.length) {
    lines.push(`(${entries.length - kept.length} older relations omitted)`)
  }

  lines.push('')
  lines.push('Edits and checks that ran, in order:')
  for (const receipt of receipts) {
    const edit = `edit #${receipt.edit} ${receipt.path}`
    if (Number.isInteger(receipt.check)) {
      const summary = receipt.summary?.kind === 'summary'
        ? `${receipt.summary.pass ?? 0} pass / ${receipt.summary.fail ?? 0} fail`
        : clip(receipt.result ?? '', 80)
      lines.push(`${edit}; check #${receipt.check} ${clip(receipt.command ?? '', 50)} -> ${summary}`)
    } else {
      lines.push(`${edit}; no check after it`)
    }
  }
  if (receipts.length === 0) lines.push('(no edits)')
  return lines.join('\n')
}

const asRequestNumber = (value, count) => {
  // Accept the transcript's exact uN label as well as the JSON integer.
  // Do not coerce prose, mN message labels or arbitrary numeric strings.
  const n = typeof value === 'string' && /^u[1-9][0-9]*$/.test(value)
    ? Number(value.slice(1)) : value
  return Number.isSafeInteger(n) && n >= 1 && n <= count ? n : null
}

// A row that states values keeps its values. The budget is counted in
// `name=value` pairs, not characters: a character cap is what lost
// MAX_RETRIES/TIMEOUT_MS in the first place, just at a different offset.
const FACT_PAIRS = 8
const FACT_CHARS = 320
const PAIR = /[A-Za-z_$][\w.$-]*\s*=\s*[^\s,;]+/g
const clipFact = (text) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  const pairs = value.match(PAIR) ?? []
  if (value.length <= FACT_CHARS && pairs.length <= FACT_PAIRS) return value
  // Drop the oldest pairs first, then trim the prose around what remains.
  const kept = pairs.slice(-FACT_PAIRS)
  const rest = value.split(PAIR).map((part) => part.trim()).filter((part) => part !== '')
  const prose = rest.join(' ')
  const head = prose.length <= FACT_CHARS - kept.join(' ').length
    ? prose
    : `${prose.slice(0, Math.max(0, FACT_CHARS - kept.join(' ').length - 1)).replace(/\s+\S*$/, '')}`
  const dropped = pairs.length - kept.length
  return [head, kept.join(' '), dropped > 0 ? `(+${dropped} earlier pairs dropped)` : '']
    .filter((part) => part !== '').join(' ')
}

/**
 * Bound the model's reading of the newest request.
 *
 * Five fields, matching how a request constrains later work: what to achieve,
 * what not to touch, how to answer, what was inferred rather than stated, and
 * what has not started. `assumption` is the one that earns its bytes — an
 * inferred number that nobody labelled as inferred is exactly the failure this
 * block exists to prevent.
 *
 * @param {object} parsed model JSON object
 * @param {number} count number of requests the model saw
 * @returns {{ req: number, goal: string, constraint: string, preference: string,
 *   assumption: string, pending: string } | null}
 */
export function parseIntent(parsed, count) {
  const raw = parsed?.intent
  // The headline is the one line a resuming model reads first. It is a separate
  // field rather than intent.goal because the two answer different questions:
  // goal says what done looks like, the headline says how to read the state now.
  const headline = clip(parsed?.headline ?? '', 140)
  const headlineReq = asRequestNumber(parsed?.headline_req, count)
  if (raw === null || typeof raw !== 'object') {
    if (headline === '') return null
    return {
      req: headlineReq ?? count, headline, headlineReq: headlineReq ?? count,
      goal: '', constraint: '', preference: '', assumption: '', pending: '',
    }
  }
  const req = asRequestNumber(raw.req, count) ?? count
  if (req < 1) return null
  const field = (value) => clip(value ?? '', 100)
  const intent = {
    req,
    headline,
    // The headline may derive from an older request than the newest one (a bare
    // "继续" carries no instruction), so its source travels with it.
    headlineReq: headlineReq ?? req,
    goal: field(raw.goal),
    constraint: field(raw.constraint),
    preference: field(raw.preference),
    assumption: field(raw.assumption),
    pending: field(raw.pending),
  }
  const any = Object.entries(intent)
    .some(([key, value]) => key !== 'req' && key !== 'headlineReq' && value !== '')
  return any ? intent : null
}

/**
 * Bound a `{done, open, next, nextState}` object to real request ordinals.
 *
 * Shared by the reduce stage and the single-pass stage: both must reject an
 * invented request number, report a request once, and never let a next row
 * coexist with an explicit "no action" verdict.
 *
 * @param {object} parsed model JSON object
 * @param {{ controlCount: number, keys?: Set<string>, maxRows?: number }} limits
 */
export function parseStateObject(parsed, limits) {
  const count = Math.max(0, limits?.controlCount ?? 0)
  const keys = limits?.keys instanceof Set ? limits.keys : new Set()
  // Producer-side per-field row cap; the engine default is 6.
  const maxRows = Number.isInteger(limits?.maxRows) && limits.maxRows >= 1
    ? Math.min(24, limits.maxRows) : 6
  const lifecycle = limits?.strictLifecycle === true
    ? validateLifecycle(parsed, { requestIds: limits.requestIds, controlCount: count, maxRows, doneArchive: limits.doneArchive }) : null
  const seen = new Set()
  const done = []
  const open = []
  const next = lifecycle === null ? [] : lifecycle.actions.map(row => row.text)

  for (const row of Array.isArray(parsed?.done) ? parsed.done : []) {
    const req = asRequestNumber(row?.req, count)
    if (req === null || seen.has(req)) continue
    seen.add(req)
    // The fact is the part a later turn must be able to quote (a value, a
    // decision, a test result); `why` is how we got there and is expendable.
    // Rendering the fact first means a clipped row still carries the answer.
    const fact = clipFact(row?.fact ?? '')
    const check = Number.isInteger(row?.check) && row.check > 0 ? ` (check #${row.check})` : ''
    done.push(`req#${req}; ${fact || 'finished'}${check}`)
  }
  for (const row of Array.isArray(parsed?.open) ? parsed.open : []) {
    const req = asRequestNumber(row?.req, count)
    if (req === null || seen.has(req)) continue
    seen.add(req)
    const fact = clipFact(row?.fact ?? '')
    open.push(`req#${req}; ${fact || 'not finished'}`)
  }
  for (const row of lifecycle !== null ? [] : (Array.isArray(parsed?.next) ? parsed.next : [])) {
    const req = asRequestNumber(row?.req, count)
    const value = clip(row?.text ?? '', 160)
    if (value === '') continue
    // `next` is an action, not a request summary. The ordinal is dropped on
    // purpose: prefixing it made the line read as "what the user asked", and the
    // only thing a reader needs there is what to do next.
    next.push(value)
    if (next.length >= 3) break
  }

  const declared = String(parsed?.nextState ?? '').trim().toLowerCase()
  const nextState = lifecycle !== null ? lifecycle.nextState
    : (next.length > 0 ? '' : (declared === 'none' || declared === 'unknown' ? declared : ''))
  const keep = [...new Set((Array.isArray(parsed?.keep) ? parsed.keep : [])
    .filter((key) => typeof key === 'string' && keys.has(key)))]
  // A request with no state is accounted for here rather than left silent. The
  // reader cannot distinguish "not needed" from "not seen", so the reason is
  // what makes the omission auditable.
  const omitted = []
  for (const row of Array.isArray(parsed?.omitted) ? parsed.omitted : []) {
    const req = asRequestNumber(row?.req, count)
    if (req === null || seen.has(req)) continue
    seen.add(req)
    const why = clip(row?.why ?? '', 60)
    // The parser never decides what a free-text reason means. The model owns
    // the semantic field choice; a request answered in place belongs in done,
    // and one with no state stays in omitted. Guessing from words is both
    // language-dependent and unreliable.
    omitted.push(`req#${req} (${why || 'no state'})`)
  }

  // Work rows keep the newest requests, matching `asCheckpointState` and the
  // state renderer. The old producer-side break kept the first rows and then
  // let the consumer drop the newest ones silently (the current request could
  // disappear). Older dropped rows are disclosed in unknown instead.
  const droppedDone = lifecycle?.archivedDone?.length
    ? lifecycle.archivedDone.map(row => `req#${row.req};`)
    : done.length > maxRows ? done.slice(0, done.length - maxRows) : []
  const droppedOpen = open.length > maxRows ? open.slice(0, open.length - maxRows) : []
  const keptDone = done.slice(-maxRows)
  const keptOpen = open.slice(-maxRows)
  const unknown = []
  if (droppedDone.length > 0 || droppedOpen.length > 0) {
    unknown.push(formatStateCapOmission(droppedDone, droppedOpen))
  }
  // Omitted requests are intentionally not capped here: the engine turns each
  // into a diagnostic row and applies the row cap with a disclosure.
  if (lifecycle !== null && lifecycle.requestIds.length === 0) unknown.push('No human request identity in this region.')
  return {
    done: keptDone, open: keptOpen, next, unknown, nextState, keep, omitted,
    intent: parseIntent(parsed, count),
    ...(lifecycle === null ? {} : { lifecycleContract: true }),
  }
}

/**
 * Parse and bound the reduce answer.
 *
 * @param {string} answer raw model text
 * @param {{ controlCount: number, keys: Set<string> }} limits
 * @returns {{ done: string[], open: string[], next: string[], unknown: string[],
 *   nextState: ''|'none'|'unknown', keep: string[] } | null}
 */
export function parseReduce(answer, limits) {
  const text = String(answer ?? '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  let parsed
  try { parsed = JSON.parse(text.slice(start, end + 1)) } catch { return null }
  if (parsed === null || typeof parsed !== 'object') return null
  return parseStateObject(parsed, limits)
}
