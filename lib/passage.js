/**
 * One deterministic passage for the nosig checkpoint, ported from
 * `src/wsc/passage.py`.
 *
 * The rendered order is control, the work state, the working set, the ranked
 * ledger, the mechanical checks, the engine value ledger and the discovery
 * index. When the passage exceeds the budget it gives up index slots first,
 * then the oldest values, and only then the lowest-ranked ledger entry; the
 * control text is never trimmed.
 */
import { byteLength } from './bytes.js'
import { checkSummaryText } from './check-summary.js'
import { cleanEntryText, hasValue } from './ledger-denoise.js'

const LABELS = {
  constraint: 'Constraint',
  requirement: 'Requirement',
  decision: 'Decision',
  verification: 'Verification',
  fact: 'Context',
}
// A relation that names its own key is the only one the renderer can fold or
// count later, so it outranks an anonymous one. Kind is presentation, not
// value: ranking by kind made the renderer decide which conclusions matter.
const entryRank = (entry) => (entry?.key === undefined || entry?.key === '' ? 0 : 1)
const normalizedLedgerText = (text) => String(text ?? '').toLowerCase().replace(/\s+/g, ' ').replace(/[.。]+$/, '').trim()
const STATE_KEYS = ['done', 'open', 'next', 'unknown']

/**
 * Keep a bounded ledger: high rank first, newest first within a rank, then
 * restore chronological order for display. Without this the ledger grows with
 * every compaction and eventually crowds out state/values/index.
 *
 * @param {readonly object[]} ledger
 * @param {number} maxBytes 0 keeps every entry.
 * @returns {{ entries: object[], omitted: number }}
 */
export function capLedger(ledger, maxBytes, options = {}) {
  const active = (ledger ?? []).filter((entry) => (entry.status ?? 'active') === 'active')
  if (!(maxBytes > 0)) return { entries: active, omitted: 0 }
  // A value-bearing claim is what a later probe can ask for; when the cap has
  // to cut, keep it ahead of plain prose of the same kind.
  // A probe-able fact outranks a decision; decisions are history, values are
  // what a later question asks for. Relevance to the newest request is added on
  // top so an unrelated fact cannot outrank a decision the request depends on.
  const rankOf = (entry) => {
    const base = entryRank(entry)
    const relevance = options.scoreOf === undefined ? 0 : options.scoreOf(entry) * 0.1
    if (options.valueFirst !== true || !hasValue(entry.text)) return base + relevance
    return (entry.kind === 'fact' ? 2.5 : base + 0.5) + relevance
  }
  const ranked = [...active].sort((a, b) => rankOf(b) - rankOf(a) ||
    (b.seq ?? b.order ?? 0) - (a.seq ?? a.order ?? 0))
  const kept = []
  let bytes = 0
  for (const entry of ranked) {
    const cost = byteLength(String(entry.text ?? '')) + 64 + (multiSource(entry) ? byteLength(pointerFor(entry)) - byteLength(legacyPointer(entry)) : 0)
    if (bytes + cost > maxBytes) {
      // A ledger with entries must never render as an empty section: keep the
      // top-ranked claim even when it alone exceeds the cap.
      if (kept.length === 0 && options.floor !== false) {
        kept.push(entry)
        bytes += cost
      }
      continue
    }
    kept.push(entry)
    bytes += cost
  }
  kept.sort((a, b) => (a.seq ?? a.order ?? 0) - (b.seq ?? b.order ?? 0))
  return { entries: kept, omitted: active.length - kept.length }
}

const blockedBy = (text, blocked) =>
  blocked.some((phrase) => String(text ?? '').includes(phrase))
const dropPeriod = (text) => String(text ?? '').replace(/\.+$/, '')

const CONFIG_TOPIC = /(?:\bdefaults?\b|\bconfig(?:uration)?\b|\.json\b|\.ya?ml\b|\.toml\b|\b(?:port|timeout|max|min|retry|interval|ttl|limit|tokens?|version|ratio|threshold)\b|=)/i
const TEST_TOPIC = /(?:\btest(?:s|ing)?\b|\bassert\w*\b|\bpass(?:ed)?\b|\bfail(?:ed|ing)?\b|\bspec\b|\bfixture\b|\bmanifest\b|\.test\.[a-z]+)/i
const HISTORY_TOPIC = /(?:[A-Za-z]:)?[\\/][^\s:]+\.\w+|(?:read|edit|write|edited)\s+#\d+|was edited at/i

/**
 * Coarse topic counts for entries the ledger cap had to drop. This is a
 * direction finder, not a precise taxonomy: the counts are labelled as
 * approximate and never replace the exact omitted total.
 */
const reportedText = (receipt, summary) => {
  if (summary === true && receipt.summary?.kind === 'summary') return checkSummaryText(receipt.summary)
  if (summary === true && receipt.summary?.kind === 'first-case') {
    const line = dropPeriod(receipt.result)
    return `${line === '' ? 'first case visible' : line}; no suite summary in the output`
  }
  const line = dropPeriod(receipt.result)
  return line === '' ? '(no output)' : line
}

/**
 * Ledger entries as one ranked sentence list.
 *
 * Constraint and requirement outrank decisions, which outrank facts; within a
 * rank the older entry stays first and the same claim is stated once.
 *
 * @param {ReadonlyArray<object>} ledger active or historical entries.
 * @param {readonly string[]} [blocked] phrases that invalidate an entry.
 * @returns {string}
 */
// A relation's source address makes the exact bytes one call away. Only the
// newest few carry it, so the pointer cannot crowd the ledger budget.
const POINTER_CAP = 8
// Multi-source addresses are stable event seqs from one explicit cite set.
// No partial pointer: the whole list travels with any displayed relation;
// the existing whole-row budget and omission disclosure still apply.
const multiSource = entry => Array.isArray(entry?.sourceSeqs) && entry.sourceSeqs.length > 1 &&
  entry.sourceSeqs.every(seq => Number.isSafeInteger(seq) && seq >= 0) &&
  new Set(entry.sourceSeqs).size === entry.sourceSeqs.length
const legacyPointer = entry => Number.isInteger(entry?.sourceSeq) ? ` (read_history #${entry.sourceSeq})` : ''
const pointerFor = entry => multiSource(entry)
  ? ' (read_history ' + entry.sourceSeqs.map(seq => '#' + seq).join(', ') + '; cited events)'
  : legacyPointer(entry)
const pointerIdentity = entry => entry.id ?? `#${entry.sourceSeq}`
const displayIdentity = (entry, text) => multiSource(entry) ? JSON.stringify([text,entry.sourceSeqs]) : text
// The old prompt wrote a refusal marker into the relation; even if a stale
// answer carries it, the visible checkpoint never does.
const sanitizeEntry = (text) => String(text ?? '').replace(/\s*\[anchor missing\]/gi, '')
const pointerSet = (active) => new Set([...active]
  .filter((entry) => Number.isInteger(entry.sourceSeq))
  .sort((a, b) => (b.order ?? b.seq ?? 0) - (a.order ?? a.seq ?? 0))
  .slice(0, POINTER_CAP)
  .map((entry) => entry.id ?? `#${entry.sourceSeq}`))

export function ledgerSentences(ledger, blocked = []) {
  const active = (ledger ?? [])
    .filter((entry) => (entry.status ?? 'active') === 'active' && !blockedBy(entry.text, blocked))
    .sort((a, b) => (entryRank(b) - entryRank(a)) ||
      (a.seq ?? a.order ?? 0) - (b.seq ?? b.order ?? 0) ||
      String(a.id ?? '').localeCompare(String(b.id ?? '')))
  const pointed = pointerSet(active)
  const sentences = []
  const seen = new Set()
  for (const entry of active) {
    const identity = displayIdentity(entry, entry.text)
    if (seen.has(identity)) continue
    seen.add(identity)
    const pointer = multiSource(entry) || pointed.has(pointerIdentity(entry)) ? pointerFor(entry) : ''
    sentences.push(`${LABELS[entry.kind] ?? 'Context'}: ${dropPeriod(sanitizeEntry(entry.text))}${pointer}.`)
  }
  return sentences.join(' ')
}

/**
 * One line per current ledger entry, for the denoised rendering.
 *
 * Same rank order as `ledgerSentences`, but each claim stays on its own line
 * and the duplicated kind label / literal escapes are cleaned first.
 *
 * @param {ReadonlyArray<object>} ledger entries after version folding.
 * @param {readonly string[]} [blocked] phrases that invalidate an entry.
 * @returns {string[]}
 */
export function ledgerLines(ledger, blocked = []) {
  const active = (ledger ?? [])
    .filter((entry) => (entry.status ?? 'active') === 'active' && !blockedBy(entry.text, blocked))
    .sort((a, b) => (entryRank(b) - entryRank(a)) ||
      (a.seq ?? a.order ?? 0) - (b.seq ?? b.order ?? 0) ||
      String(a.id ?? '').localeCompare(String(b.id ?? '')))
  const pointed = pointerSet(active)
  const lines = []
  const seen = new Set()
  for (const entry of active) {
    const text = sanitizeEntry(cleanEntryText(entry.text))
    const identity = displayIdentity(entry, text)
    if (text === '' || seen.has(identity)) continue
    seen.add(identity)
    const pointer = multiSource(entry) || pointed.has(pointerIdentity(entry)) ? pointerFor(entry) : ''
    lines.push(`${LABELS[entry.kind] ?? 'Context'}: ${dropPeriod(text)}${pointer}.`)
  }
  return lines
}

/** @param {object} state @param {readonly string[]} [blocked] @param {readonly string[]} [skip] */
export function stateText(state, blocked = [], skip = []) {
  if (state === null || typeof state !== 'object') return ''
  const parts = []
  for (const key of STATE_KEYS) {
    if (skip.includes(key)) continue
    const rows = (Array.isArray(state[key]) ? state[key] : []).filter((row) => !blockedBy(row, blocked))
    if (rows.length > 0) parts.push(`${key}: ${dropPeriod(rows.join('; '))}`)
  }
  return parts.length > 0 ? `State: ${parts.join('. ')}.` : ''
}

/** A recorded next action gets its own line, not a clause inside State. */
export function nextText(state, blocked = []) {
  const rows = (Array.isArray(state?.next) ? state.next : []).filter((row) => !blockedBy(row, blocked))
  if (rows.length === 0) return ''
  let row = rows.join('; ')
  const suffix = ' (assistant-originated)'
  if (row.replace(/\.+$/, '').endsWith(suffix)) {
    row = row.replace(/\.+$/, '').slice(0, -suffix.length)
    return `Next action (recorded by assistant): ${dropPeriod(row)}.`
  }
  return `Next action (recorded): ${dropPeriod(row)}.`
}

/**
 * One sentence per mechanical receipt, newest four.
 *
 * @param {ReadonlyArray<object>} receipts receipt rows in edit order.
 * @param {readonly string[]} [represented] state rows that already state a check.
 * @returns {string}
 */
export function receiptsText(receipts, represented = [], options = {}) {
  const groups = new Map()
  const unchecked = []
  for (const receipt of (receipts ?? []).slice(-4)) {
    if (represented.some((row) => String(row).includes(receipt.path) &&
      String(row).includes(`#${receipt.check}`))) continue
    if (receipt.check === null || receipt.check === undefined) {
      unchecked.push(`${receipt.path} was edited at #${receipt.edit} ` +
        'and no later check covers it.')
      continue
    }
    const reported = reportedText(receipt, options.summary)
    const key = `${receipt.check}|${receipt.command}|${reported}`
    const group = groups.get(key) ?? { check: receipt.check, command: receipt.command, reported, files: [] }
    group.files.push(`${receipt.path} (edit #${receipt.edit}${receipt.stale === true ? ', later edit not covered' : ''})`)
    groups.set(key, group)
  }
  const sentences = []
  for (const group of groups.values()) {
    sentences.push(`check #${group.check} (${group.command} → ${group.reported}) covers ` +
      `${group.files.join(', ')}.`)
  }
  sentences.push(...unchecked)
  return sentences.length > 0 ? `Checks: ${sentences.join(' ')}` : ''
}

const distinctTerms = (terms, label, limit) => {
  const lowered = String(label ?? '').toLowerCase()
  const extra = [...new Set((terms ?? [])
    .filter((term) => !lowered.includes(String(term).toLowerCase())))]
    .filter((term) => ![...new Set((terms ?? []))]
      .some((other) => other !== term && String(other).toLowerCase().includes(String(term).toLowerCase())))
  return extra.slice(0, limit).map((term) => String(term).slice(0, 32))
}

/**
 * Engine-owned exact values, newest first; archived keys stay addressable.
 *
 * @param {ReadonlyArray<object>} values value rows in event order.
 * @param {readonly string[]} [blocked]
 * @param {number} [shown] newest rows to render; default all.
 * @param {{ compact?: boolean }} [options] `compact` renders key-only pointers.
 * @returns {string}
 */
export function valuesText(values, blocked = [], shown = undefined, options = {}) {
  const ordered = [...(values ?? [])]
    .filter((row) => !blockedBy(row.text, blocked))
    .reverse()
  const total = ordered.length
  const keep = shown === undefined ? total : Math.max(0, Math.min(shown, total))
  const lines = []
  for (const row of ordered.slice(0, keep)) {
    // A value a ledger row already states does not need its text twice: the key
    // is enough to fetch it. Only unreferenced values (never rendered) keep the
    // full label.
    if (options.compact === true) {
      lines.push(`[${row.key}] read_history #${row.seq}`)
      continue
    }
    const extra = distinctTerms(row.terms, row.label, 6)
    const terms = extra.length > 0 ? ` | terms: ${extra.join(', ')}` : ''
    lines.push(`[${row.key}] ${row.label}${terms} (read_history #${row.seq})`)
  }
  if (lines.length === 0) {
    if (total === 0) return ''
    const keys = ordered.map((row) => row.key)
    return `Observed values archived: fetch ${listKeys(keys)}.`
  }
  let text = `Observed values (fetch by key): ${lines.join('; ')}.`
  if (total > keep) {
    const keys = ordered.slice(keep).map((row) => row.key)
    text += ` ${total - keep} older values archived: fetch ${listKeys(keys)}.`
  }
  return text
}

const listKeys = (keys) => (keys.length <= 10 ? keys.join(', ')
  : `${keys[0]}..${keys[keys.length - 1]}`)

/**
 * Keep the newest control messages verbatim under a byte cap.
 *
 * Long sessions accumulate one quoted user request per round; because control
 * is mandatory, the quotes would otherwise crowd the ledger and values out of
 * the checkpoint. The cut is disclosed and the oldest whole messages go first,
 * so what remains is still verbatim. The newest message is never cut.
 *
 * @param {readonly string[]} texts control messages in order.
 * @param {number} maxBytes 0 or negative disables the total cap; the per-item
 *   bound still applies.
 * @param {{ itemMaxBytes?: number, protected?: Set<number> }} [options] optional
 *   bound for older items; an oversized earlier request is omitted whole rather
 *   than crowding out newer ones. Indices in `protected` (the model-declared
 *   open requests) are never omitted by the per-item bound.
 * @returns {{ texts: string[], indices: number[], omitted: number }} kept
 *   texts with their original positions, so numbering survives a middle drop.
 */
export function windowControl(texts, maxBytes, options = {}) {
  if (texts.length === 0) return { texts: [], indices: [], omitted: 0 }
  const itemMax = Number.isInteger(options.itemMaxBytes) && options.itemMaxBytes > 0
    ? options.itemMaxBytes
    : 0
  const protectedIndices = options.protected instanceof Set ? options.protected : new Set()
  // The per-item bound is independent of the total cap: the newest request is
  // always kept, while an older oversized request is omitted even when no
  // total cap is configured.
  const totalCap = maxBytes > 0 ? maxBytes : Infinity
  const kept = []
  let total = 0
  for (let index = texts.length - 1; index >= 0; index -= 1) {
    const size = byteLength(texts[index]) + 3
    if (kept.length > 0 && itemMax > 0 && size - 3 > itemMax
        && !protectedIndices.has(index)) continue
    if (kept.length > 0 && total + size > totalCap) break
    kept.unshift({ text: texts[index], index })
    total += size
  }
  return {
    texts: kept.map((row) => row.text),
    indices: kept.map((row) => row.index),
    omitted: texts.length - kept.length,
  }
}

/**
 * Deterministically shorten oversized earlier requests for display only.
 *
 * The newest request and any protected (open) request is never shortened. An
 * older request above `maxBytes` becomes a head/tail excerpt plus a
 * read_history pointer, so the full wording remains addressable. The decision
 * uses size, position and the explicit open set only — no content class or
 * relevance judgement.
 *
 * @param {readonly string[]} texts requests in order.
 * @param {readonly (number|null)[]} seqs session seq per request.
 * @param {{ maxBytes?: number, chars?: number, protectedIds?: Set<number> }} options
 *   maxBytes 0 disables previews; protectedIds are 1-based request numbers.
 * @returns {string[]}
 */
export function previewLongControls(texts, seqs, options = {}) {
  const maxBytes = Number.isInteger(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes : 0
  if (maxBytes === 0 || !Array.isArray(texts) || texts.length === 0) return [...(texts ?? [])]
  const chars = Number.isInteger(options.chars) && options.chars >= 40 ? options.chars : 300
  const protectedIds = options.protectedIds instanceof Set ? options.protectedIds : new Set()
  return texts.map((text, index) => {
    const value = String(text ?? '')
    if (index === texts.length - 1 || protectedIds.has(index + 1)) return value
    if (byteLength(value) <= maxBytes || value.length <= chars) return value
    const seq = Array.isArray(seqs) ? seqs[index] : undefined
    if (!Number.isInteger(seq)) return value
    const head = Math.max(1, Math.floor(chars * 0.7))
    const tail = Math.max(0, chars - head)
    const marker = ` … [${byteLength(value)} bytes; full text read_history #${seq}] … `
    return tail > 0
      ? `${value.slice(0, head)}${marker}${value.slice(-tail)}`
      : `${value.slice(0, head)}${marker}`
  })
}

/**
 * Discovery index over the shadowed region, one line per source.
 *
 * @param {ReadonlyArray<object>} index index rows in event order.
 * @param {readonly string[]} [blocked]
 * @param {number} [dropped] sources without an index slot.
 * @param {{ compact?: boolean, labelChars?: number }} [options] compact drops
 *   the terms field and bounds each label; row selection is unchanged.
 * @returns {string}
 */
export function indexText(index, blocked = [], dropped = 0, options = {}) {
  const rows = (index ?? []).filter((row) => !blockedBy(row.text, blocked))
  if (rows.length === 0) return ''
  const compact = options.compact === true
  const labelChars = Number.isInteger(options.labelChars) && options.labelChars >= 16
    ? Math.min(200, options.labelChars) : 48
  const lines = rows.map((row) => {
    const rawLabel = String(row.label ?? '')
    const label = compact && rawLabel.length > labelChars
      ? `${rawLabel.slice(0, labelChars - 1)}…` : rawLabel
    const extra = compact ? [] : distinctTerms(row.terms, row.label, row.kind === 'value' ? 6 : 2)
    const terms = extra.length > 0 ? ` | terms: ${extra.join(', ')}` : ''
    return `[${row.key}] ${label}${terms} (read_history #${row.seq})`
  })
  let text = `${options.compactLabels === true ? 'Evidence index (by key)' : 'Evidence index (fetch by key)'}: ${lines.join('; ')}.`
  if (dropped > 0) text += ` ${dropped} further sources are archived without an index slot.`
  return text
}

/**
 * Compose the passage and trim it to the byte budget.
 *
 * @param {{ control?: readonly string[], commandState?: string, board?: string, ledger?: readonly object[],
 *   state?: object, receipts?: readonly object[], index?: readonly object[],
 *   values?: readonly object[], budget: number, blocked?: readonly string[],
 *   dropped?: number, indexCompact?: boolean, indexLabelChars?: number,
 *   nextBanner?: boolean, recent?: string,
 *   latestControl?: string }} options
 * @returns {string}
 */
/**
 * Mechanical relevance of one row to the newest request.
 *
 * Term overlap only: no similarity model, no synonym table, no judgement about
 * meaning. A row that shares no term with the request scores 0 and keeps its
 * original position, so a passage without a latest request renders exactly as
 * before.
 *
 * @param {unknown} text row text.
 * @param {readonly string[]} terms significant terms of the newest request.
 * @returns {number} number of terms the row mentions.
 */
export function relevanceScore(text, terms) {
  if (!Array.isArray(terms) || terms.length === 0) return 0
  const lowered = String(text ?? '').toLowerCase()
  let hit = 0
  for (const term of terms) {
    const needle = String(term ?? '').toLowerCase()
    if (needle !== '' && lowered.includes(needle)) hit += 1
  }
  return hit
}

/**
 * Score every entry once, in chronological order, so "first mention of a key"
 * is stable no matter how the caller ordered the array.
 *
 * @param {readonly object[]} entries ledger rows.
 * @param {readonly string[]} terms newest-request terms.
 * @returns {Map<object, number>} score per row.
 */
function scoreEntries(entries, terms) {
  const scores = new Map()
  const seen = new Set()
  const chronological = [...(entries ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  for (const entry of chronological) {
    const hit = relevanceScore(entry.text, terms)
    const key = String(entry.key ?? '')
    let novelty = 0
    if (key !== '') {
      novelty = seen.has(key) ? 0 : 1
      seen.add(key)
    }
    scores.set(entry, hit * 4 + novelty * 2)
  }
  return scores
}

/**
 * Expand an ambiguous pass rate to `passed/scored/total`.
 *
 * The model writes what the source wrote ("317/809"), while the same ledger also
 * records that 769 of those 809 were scored. Two denominators then read as one,
 * and the next model cannot tell whether 317 is out of 809 or 769. When the
 * scored count is present, the rate is rewritten mechanically instead of asking
 * the model to do arithmetic over two separate rows.
 *
 * @param {object[]} rows ledger entries
 * @returns {object[]} entries with expanded rates (same objects when unchanged)
 */
export function expandRates(rows) {
  const scored = new Map()
  for (const row of rows) {
    const match = /(\d{1,6})\s*\/\s*(\d{1,6})[^.;\n]{0,40}?\bscored\b/i.exec(String(row.text ?? ''))
    if (match === null) continue
    const part = Number(match[1])
    const total = Number(match[2])
    if (total > 0 && part >= 0 && part <= total) scored.set(total, part)
  }
  if (scored.size === 0) return rows
  return rows.map((row) => {
    const text = String(row.text ?? '')
    const next = text.replace(/(\d{1,6})\s*\/\s*(\d{1,6})(?!\s*\/)/g, (all, passed, total) => {
      const denominator = Number(total)
      const part = scored.get(denominator)
      // Only rewrite when the count is genuinely a subset of the scored rows;
      // otherwise the two numbers describe different populations.
      if (part === undefined || part >= denominator || Number(passed) >= part) return all
      return `${passed}/${part}/${total}`
    })
    return next === text ? row : { ...row, text: next }
  })
}

export function renderPassage(options) {
  const budget = Math.max(0, options.budget ?? 0)
  // Requests are numbered by seq upstream (two identical wordings at different
  // seqs are two requests). When controlNumbers is supplied the entries are
  // already ordered and unique by address, so keep every position for a 1:1
  // map; only the number-less path falls back to deduping identical text.
  const numberedControls = Array.isArray(options.controlNumbers) ? options.controlNumbers : null
  const control = (numberedControls !== null
    ? (options.control ?? []).filter((text) => text)
    : [...new Set((options.control ?? []).filter((text) => text))]).map(String)
  const terms = Array.isArray(options.relevanceTerms) ? options.relevanceTerms : []
  // Older rounds' entries stay in the journal and render as a bounded index
  // (label + read_history pointer), never as full claim lines: only what this
  // compaction wrote earns full-text space in the checkpoint.
  const splitIds = options.ledgerCurrentIds === undefined || options.ledgerCurrentIds === null
    ? null : new Set(options.ledgerCurrentIds)
  const ledgerSource = Array.isArray(options.ledger) ? options.ledger : []
  const ledgerPastEntries = splitIds === null ? []
    : ledgerSource.filter((entry) => (entry.status ?? 'active') === 'active' && !splitIds.has(entry.id))
  const ledgerCurrent = splitIds === null
    ? ledgerSource
    : ledgerSource.filter((entry) => (entry.status ?? 'active') === 'active' && splitIds.has(entry.id))
  const ledgerScores = terms.length === 0 ? null : scoreEntries(ledgerCurrent, terms)
  const capped = capLedger(ledgerCurrent, options.ledgerMaxBytes ?? 0,
    {
      valueFirst: options.bullets === true,
      floor: options.ledgerFloor !== false,
      ...(ledgerScores === null ? {} : { scoreOf: (entry) => ledgerScores.get(entry) ?? 0 }),
    })
  const ledger = expandRates(capped.entries)
  const sourceIndex = Array.isArray(options.index) ? options.index : []
  let index = sourceIndex
  const values = Array.isArray(options.values) ? options.values : []
  // A value is addressable only when a ledger row states both its name and its
  // exact value. Plain substring matching let `MAX_LINES = 2` ride on
  // `MAX_LINES = 24`, and `lastIndexOf(':')` cut a Windows drive letter.
  const statementOf = (row) => {
    const label = String(row.label ?? '')
    const at = label.indexOf(': ')
    return (at === -1 ? label : label.slice(at + 2)).trim()
  }
  const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Compile each statement's matcher once, not once per entry pair; the
  // includes() coarse screen keeps the regexes off texts that cannot match.
  const statesValue = (statement) => {
    const match = /^([A-Za-z_$][\w.$-]*)\s*=\s*(.+)$/.exec(statement)
    if (match === null) return (text) => text.includes(statement)
    const name = match[1]
    const value = match[2].trim()
    const nameRe = new RegExp(`(^|[^\\w.$-])${escapeRe(name)}(?![\\w.$-])`)
    const valueRe = new RegExp(`(^|[^\\w.])${escapeRe(value)}(?![\\w.])`)
    return (text) => text.includes(name) && text.includes(value)
      && nameRe.test(text) && valueRe.test(text)
  }
  const referencedValues = values.filter((row) => {
    const statement = statementOf(row)
    if (statement === '') return false
    const states = statesValue(statement)
    return capped.entries.some((entry) => states(String(entry.text ?? '')))
  })
  const unreferencedValues = values.length - referencedValues.length
  // `valuesText` reverses before slicing, so sort ascending by relevance: the
  // row the newest request depends on ends up first after that reverse, and the
  // oldest-only cut still holds when no request is known.
  const valuesForRender = terms.length === 0
    ? referencedValues
    : referencedValues.sort((a, b) => relevanceScore(a.text, terms) - relevanceScore(b.text, terms))
  const blocked = [...(options.blocked ?? [])]
  const nextBanner = options.nextBanner === true
  let shownValues = valuesForRender.filter((row) => !blockedBy(row.text, blocked)).length
  let budgetTrimmed = 0

  const controlOmitted = Math.max(0, options.controlOmitted ?? 0)
  const controlPreviews = Math.max(0, Number(options.controlPreviews) || 0)
  const latest = typeof options.latestControl === 'string' ? options.latestControl.trim() : ''
  const commandText = typeof options.commandState === 'string' ? options.commandState.trim() : ''
  // A caller that owns the head (derived intent plus a verified selection of
  // verbatim requests) hands the finished block over. The quotes are not
  // rendered a second time here, but the newest request is restated above it:
  // a resuming model should meet the instruction before the reading of it, and
  // the reading is then visibly derived from something already stated.
  const headText = typeof options.headText === 'string' ? options.headText.trim() : ''
  // The restated line is truncated, so it points rather than quotes: the verbatim
  // list below stays the record, and the two cannot disagree about a long request.
  // A cut that is not marked reads as a complete instruction, and the clause a cut
  // removes is usually the constraint at the end of the sentence.
  const latestId = Number.isInteger(options.latestNumber) && options.latestNumber > 0
    ? options.latestNumber
    : null
  const latestNo = latestId === null ? '' : ` (u${latestId})`
  const cut = latest.length > 240
    ? `${latest.slice(0, 237)}… [truncated; full text ${latestId === null ? 'below' : `at u${latestId}`}]`
    : latest
  const latestText = latest !== '' && (control.length > 4 || commandText !== '' || headText !== '')
    && !(options.latestDedupe === true && control.includes(latest))
    ? `${options.compactLabels === true ? 'Latest' : 'Latest request'}${latestNo}: "${cut}"`
    : ''
  const controlOffset = Math.max(0, Number.isInteger(options.controlOffset) ? options.controlOffset : 0)
  const controlNumbers = numberedControls
  const numberAt = (index) => (controlNumbers !== null && Number.isInteger(controlNumbers[index])
    ? controlNumbers[index]
    : controlOffset + index + 1)
  // The quotes are exact, so the label says so. Without it a reader treats a
  // requirement as a lossy summary and goes to the workspace to re-derive what
  // the user already decided.
  const controlText = control.length > 0
    ? (options.numbered === true
        ? `${options.compactLabels === true
          ? 'User requirements (verbatim; session log; authoritative over workspace):'
          : 'User requirements (verbatim from the session log; authoritative over the workspace):'}\n${control.map((text, index) => `${numberAt(index)}. "${text}"`).join('\n')}` +
          (controlOmitted > 0
            ? `\n${controlOmitted} earlier requests omitted; later instructions and the ledger carry their state.`
            : '') +
          (controlPreviews > 0
            ? `\n${controlPreviews} oversized older requests are shown as previews with read_history pointers; their full wording remains in the session log.`
            : '')
        : `${options.compactLabels === true
          ? 'User requirements (quoted verbatim; session log; authoritative over workspace):'
          : 'User requirements (quoted verbatim from the session log; authoritative over the workspace):'} ${control.map((text) => `"${text}"`).join(' ')}.` +
          (controlOmitted > 0
            ? ` ${controlOmitted} earlier requests omitted; later instructions and the ledger carry their state.`
            : '') +
          (controlPreviews > 0
            ? ` ${controlPreviews} oversized older requests are shown as previews with read_history pointers; their full wording remains in the session log.`
            : ''))
    : commandText
  const recentText = typeof options.recent === 'string' && options.recent !== ''
    ? `## Recent changes\n${options.recent}`
    : ''
  const stateRows = options.state
    ? Object.values(options.state).flat().map(String)
    : []

  // The state paragraph is either the engine-rendered DSH block (a caller that
  // must publish a parseable checkpoint state hands us the exact text) or the
  // reference's `State: done: …` sentence.
  const stateParagraph = typeof options.stateBlock === 'string' && options.stateBlock !== ''
    ? options.stateBlock
    : options.state ? stateText(options.state, blocked, nextBanner ? ['next'] : []) : ''

  // The old rows and their ranking stay fixed as the current ledger shrinks.
  // Only deduplication against the surviving current rows must be recomputed.
  const orderedPast = ledgerPastEntries
    .filter((entry) => !blockedBy(entry.text, blocked))
    .sort((a, b) => (entryRank(b) - entryRank(a)) ||
      (b.seq ?? b.order ?? 0) - (a.seq ?? a.order ?? 0) ||
      String(a.id ?? '').localeCompare(String(b.id ?? '')))
  const pastByText = new Map()
  for (const entry of orderedPast) {
    const text = sanitizeEntry(cleanEntryText(entry.text))
    const norm = displayIdentity(entry, normalizedLedgerText(text))
    if (text === '' || pastByText.has(norm)) continue
    const label = text.length > 32 ? `${text.slice(0, 32)}…` : text
    const pointer = pointerFor(entry)
    pastByText.set(norm, `${label}${pointer}`)
  }
  const pastLedger = () => {
    const cap = Number.isInteger(options.ledgerPastCap) ? options.ledgerPastCap : 30
    if (pastByText.size === 0) return { lines: [], total: 0 }
    const seen = new Set(ledger.map((entry) => displayIdentity(entry, normalizedLedgerText(entry.text))))
    const lines = []
    let total = 0
    for (const [norm, line] of pastByText) {
      if (seen.has(norm)) continue
      total += 1
      if (lines.length < cap) lines.push(line)
    }
    return { lines, total }
  }
  const ledgerSection = () => {
    const omissions = []
    const compactNotes = options.compactNotes === true
    if (capped.omitted > 0) {
      omissions.push(`${capped.omitted} lower-priority ledger entries omitted by the byte cap`)
    }
    if (budgetTrimmed > 0) {
      omissions.push(`${budgetTrimmed} more removed to fit the checkpoint budget`)
    }
    const archived = Math.max(0, Number(options.archived) || 0)
    if (archived > 0) {
      const archivedNote = compactNotes
        ? `${archived} older ledger entries archived outside current scope`
        : `${archived} older ledger entries archived outside the current request's scope`
      omissions.push(archivedNote)
    }
    const supersededCount = Math.max(0, Number(options.superseded) || 0)
    // The count of folded versions is process bookkeeping the reader cannot act
    // on; the fact that older versions were folded and their sources stay in the
    // journal is what it needs.
    const supersededNote = supersededCount > 0
      ? (compactNotes
        ? 'older versions folded; sources in journal'
        : 'Older versions folded into the current state; their sources stay in the journal.')
      : ''
    const notes = compactNotes
      ? (omissions.length > 0
        ? `${omissions.join('; ')}${supersededNote === '' ? '.' : `; ${supersededNote}.`}`
        : (supersededNote === '' ? '' : `${supersededNote}.`))
      : [
          omissions.length > 0 ? `${omissions.join('; ')}.` : '',
          supersededNote,
        ].filter((note) => note !== '').join(' ')
    const ledgerLabel = options.compactLabels === true ? 'Current ledger' : 'Ledger (current)'
    const past = pastLedger()
    const pastBlock = past.lines.length === 0 ? ''
      : `Past ledger (index; older rounds):\n${past.lines.map((line) => `- ${line}`).join('\n')}` +
        (past.total > past.lines.length
          ? `\n- ${past.total - past.lines.length} further older ledger entries in journal (read_history query fetches them)`
          : '')
    if (options.bullets === true) {
      const lines = ledgerLines(ledger, blocked)
      if (lines.length === 0 && pastBlock === '') return `${ledgerLabel}:\n- (none extracted in this region).`
      const head = `${ledgerLabel}:\n${lines.length === 0
        ? '- (none extracted in this region).'
        : lines.map((line) => `- ${line}`).join('\n')}`
      return [head, pastBlock, notes].filter((part) => part !== '').join('\n')
    }
    const sentences = ledgerSentences(ledger, blocked)
    if (sentences === '' && pastBlock === '') return `${ledgerLabel}: (none extracted in this region).`
    const pastLine = past.lines.length === 0 ? '' : ` Past ledger index: ${past.lines.join('; ')}.`
    return `${ledgerLabel}: ${sentences === '' ? '(none extracted in this region)' : sentences}${pastLine}` +
      (notes === '' ? '' : ` ${notes}`)
  }
  // All sections except ledger/values/index are immutable within this
  // synchronous renderer. Count the exact UTF-8 bytes once instead of
  // rebuilding the entire (possibly very long) verbatim control passage on
  // every budget probe. The join inserts two ASCII bytes between nonempty
  // sections; no Unicode code point can span that separator.
  const nextParagraph = nextBanner ? nextText(options.state, blocked) : ''
  const renderedReceipts = receiptsText(options.receipts, stateRows, { summary: options.checkSummary === true })
  const part = (text) => ({ text, size: 0 })
  const ledgerPart = part(ledgerSection())
  const valuePart = part(valuesText(valuesForRender, blocked, shownValues, { compact: true }))
  const renderIndex = () => indexText(index, blocked, options.dropped ?? 0, {
    compact: options.indexCompact === true,
    labelChars: options.indexLabelChars,
    compactLabels: options.compactLabels === true,
  })
  const renderIndexOmission = () => index.length === 0 && (options.index?.length ?? 0) > 0
    ? `Evidence index omitted: ${options.index.length} sources archived by the budget.`
    : ''
  const indexPart = part(renderIndex())
  const omittedIndexPart = part(renderIndexOmission())
  const parts = [
    ...[
      latestText, headText !== '' ? headText : controlText,
      typeof options.board === 'string' ? options.board : '',
      nextParagraph, stateParagraph,
      typeof options.errorPin === 'string' ? options.errorPin : '',
      typeof options.progress === 'string' ? options.progress : '',
      typeof options.workingSet === 'string' ? options.workingSet : '',
    ].map(part),
    ledgerPart, part(recentText), part(renderedReceipts), valuePart,
    part(unreferencedValues > 0
      ? `${unreferencedValues} values not referenced by any relation archived.`
      : ''),
    indexPart, omittedIndexPart,
  ]
  // The overwhelmingly common already-fitting path still assembles once,
  // with one UTF-8 count, exactly like the previous renderer. Only an actual
  // trim needs per-section accounting. Drop the provisional full text.
  const build = () => parts.map(slot => slot.text).filter(text => text !== '').join('\n\n')
  let initial = build()
  if (!(byteLength(initial) > budget) || (index.length === 0 && shownValues === 0 && ledger.length <= 1)) return initial
  initial = undefined
  let bytes = parts.reduce((sum, slot) => sum + (slot.size = byteLength(slot.text)), 0)
  let nonempty = parts.reduce((count, slot) => count + (slot.text !== '' ? 1 : 0), 0)
  const setPart = (slot, text) => {
    bytes -= slot.size
    nonempty -= slot.text !== '' ? 1 : 0
    slot.text = text
    slot.size = byteLength(text)
    bytes += slot.size
    nonempty += text !== '' ? 1 : 0
  }
  const measure = () => bytes + Math.max(0, nonempty - 1) * 2
  const updateIndex = () => {
    setPart(indexPart, renderIndex())
    // The old zero-prefix omission notice is not monotone; retain its
    // original special handling rather than assume binary-search monotonicity.
    setPart(omittedIndexPart, renderIndexOmission())
  }
  if (measure() > budget && index.length > 0) {
    // Only nonempty prefixes are monotone. Zero adds an omission notice.
    let low = 0
    let high = index.length
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2)
      index = sourceIndex.slice(0, mid)
      updateIndex()
      if (measure() <= budget) low = mid
      else high = mid
    }
    index = sourceIndex.slice(0, low)
    updateIndex()
  }
  while (measure() > budget && shownValues > 0) {
    shownValues -= 1
    setPart(valuePart, valuesText(valuesForRender, blocked, shownValues, { compact: true }))
  }
  while (measure() > budget && ledger.length > 1) {
    let worst = -1
    let worstRank = Infinity
    ledger.forEach((entry, position) => {
      if ((entry.status ?? 'active') !== 'active') return
      const rank = entryRank(entry)
      if (rank < worstRank) {
        worstRank = rank
        worst = position
      }
    })
    if (worst === -1) break
    ledger.splice(worst, 1)
    budgetTrimmed += 1
    setPart(ledgerPart, ledgerSection())
  }
  return build()
}
