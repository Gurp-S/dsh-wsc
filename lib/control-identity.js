import {goalObjective} from './state.js'
import {messageText,toolResultOf} from './projection.js'

// The journal's order is authoritative for ordinal identity. Prove that the
// controls of every earlier published range still exist in this order, and
// that any extra (unpublished retry) controls point to real events. A complete
// old journal cannot be reconstructed from unaddressed checkpoint quotes.
export function validateControlHistory(events, deriveEventMessage, controlRows, options = {}) {
  const fail = (reason) => { throw new Error('wsc control identity: '+reason+'; compaction declined') }
  const end = options.throughSeq
  if (!Number.isSafeInteger(end)) fail('selected range end unavailable')
  if (!Array.isArray(events) || typeof deriveEventMessage !== 'function') fail('original event history unavailable')
  const bySeq = new Map()
  const operations = []
  for (const event of events) {
    const seq = event?.seq
    if (!Number.isSafeInteger(seq) || seq > end) continue
    if (bySeq.has(seq) && bySeq.get(seq) !== event) fail('duplicate original event address')
    bySeq.set(seq,event)
    if (event.type === 'compaction/summary' || event.type === 'compaction/prune') operations.push(event)
  }
  if (options.hasPriorCheckpoint && !operations.some((event) => event.type === 'compaction/summary')) {
    fail('prior checkpoint history unavailable')
  }
  const controlText = (event) => {
    if (event === undefined) fail('original source event missing')
    if (event.type !== 'user/message') return ''
    let message
    try { message = deriveEventMessage(event) } catch { fail('original user event could not be derived') }
    if (message?.role !== 'user') fail('original user event shape unavailable')
    if (toolResultOf(message) !== undefined) return ''
    if (message.source?.kind === 'goal') return goalObjective(messageText(message))
    if (message.source?.kind === 'user') return messageText(message).trim()
    if (typeof message.source?.kind !== 'string') fail('original user origin unavailable')
    return ''
  }
  const byControl = new Map()
  for (const [ordinal, row] of controlRows.entries()) {
    if (!Number.isSafeInteger(row.seq) || byControl.has(row.seq)) fail('invalid or duplicate durable control address')
    const source = controlText(bySeq.get(row.seq))
    if (source === '' || row.text !== source) fail('durable control is not the matching original event')
    byControl.set(row.seq, ordinal)
  }
  operations.sort((a,b)=>a.seq-b.seq)
  const seen = new Set()
  let previousOrdinal = -1
  for (const operation of operations) {
    const shadowed = operation.data?.shadowedSeqs
    if (!Array.isArray(shadowed) || shadowed.some((seq)=>!Number.isSafeInteger(seq)||seq<0||seq>=operation.seq)) {
      fail('prior compaction source addresses unavailable or invalid')
    }
    for (const seq of [...new Set(shadowed)].sort((a,b)=>a-b)) {
      if (seen.has(seq)) continue
      seen.add(seq)
      const text = controlText(bySeq.get(seq))
      if (text === '') continue
      const ordinal = byControl.get(seq)
      if (ordinal === undefined || ordinal <= previousOrdinal) fail('published source control missing or out of order')
      previousOrdinal = ordinal
    }
  }
}


/**
 * Nosig controls are the one durable, source-addressed ordinal space.
 * Selected typed user/goal events append to the validated journal. Legacy
 * continuity wording/runtime is a separate selective/deterministic
 * mechanism; it cannot supply or reassign these identities.
 */
export function collectNosigControlEntries(rows, journal) {
  const entries = []
  const bySeq = new Map()
  const push = (text, seq) => {
    const value = String(text ?? '').trim()
    if (value === '') return
    if (!Number.isSafeInteger(seq) || seq < 0) {
      throw new Error('wsc control identity: invalid event address')
    }
    const previous = bySeq.get(seq)
    if (previous !== undefined) {
      if (previous.text !== value) throw new Error('wsc control identity: conflicting text at same event address')
      return
    }
    const entry = { text: value, seq }
    entries.push(entry)
    bySeq.set(seq, entry)
  }
  for (const entry of journal.controlRows) push(entry.text, entry.seq)
  for (const row of rows) {
    if (row.message?.role !== 'user') continue
    const source = row.message.source?.kind
    if (source === 'goal') {
      const objective = goalObjective(messageText(row.message))
      if (objective !== '') push(objective, row.seq)
      continue
    }
    if (source !== 'user' || toolResultOf(row.message) !== undefined) continue
    push(messageText(row.message), row.seq)
  }
  for (const entry of entries) journal.addControl(entry.text, entry.seq)
  if (journal.storage.writeFailed === true) throw new Error('wsc control identity: journal write failed; compaction declined')
  return entries
}

