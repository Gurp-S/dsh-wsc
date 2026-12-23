import { indexToolReceipts } from './continuity-links.js'
import { toolResultOf } from './projection.js'
import { runtimeObservations } from './verification.js'
import { receiptWriteOrder } from './receipt-write-order.js'
import { sessionEvents } from './session.js'

// Native DSH uses startSeq/endSeq; older replay fixtures use start/end.
// Mixed conflicting or half-present forms are never proof of a replacement.
function isSingleReplacement(patch, source) {
  if (patch?.op !== 'replace' || !Number.isSafeInteger(source)) return false
  const forms = [[patch.startSeq,patch.endSeq],[patch.start,patch.end]]
    .filter(([a,b])=>a!==undefined || b!==undefined)
  return forms.length>0 && forms.every(([a,b])=>a===source && b===source)
}

export function originalReceiptEvents(events, derive) {
  const originals = []
  const receipts = new Map()
  events.forEach((event, index) => {
    if (!['assistant/message', 'tool/result'].includes(event.type)) return
    const message = derive(event)
    if (!message) return
    if (event.type === 'tool/result') {
      const id = toolResultOf(message)?.callId
      const source = event.sourceEventSeqs?.[0]
      const prior = events[index - 1]
      const patch = event.surfaceOp
      const isPrune = typeof id === 'string' && receipts.get(source) === id &&
        event.sourceEventSeqs?.length === 1 && prior?.type === 'compaction/prune' &&
        prior.data?.shadowedSeqs?.length === 1 && prior.data.shadowedSeqs[0] === source &&
        source < prior.seq && prior.seq < event.seq && isSingleReplacement(patch, source)
      receipts.set(event.seq, id)
      if (isPrune) return
    }
    originals.push({ seq: event.seq, message })
  })
  return originals
}

function excerpt(text, matchOffset = null) {
  const limit = 2500
  const offset = matchOffset === null ? 0 : Math.max(0, matchOffset - 250)
  const end = Math.min(offset + limit, text.length)
  return { text: text.slice(offset, end), total_chars: text.length, truncated: offset > 0 || end < text.length,
    ...(matchOffset === null ? {} : { offset_chars: offset, end_chars: end, match_offset_chars: matchOffset }) }
}

/** One original invocation and its exact associated response, scoped to this session. */
function validateReceiptAddress(seq, query) {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new Error('read_history: invalid receipt_seq')
  if (query !== undefined && (typeof query !== 'string' || !query.trim() || query.length > 200)) {
    throw new Error('read_history: invalid receipt_query')
  }
}
export function readReceiptHistory(session, seq, { query, includeWriteOrder = false, events = sessionEvents(session) } = {}) {
  validateReceiptAddress(seq, query)
  if (!Array.isArray(events)) throw new Error('read_history: receipt event snapshot unavailable')
  const rows = originalReceiptEvents(events, event => session.deriveEventMessage(event))
  const receipt = rows.find(row => row.seq === seq)
  const result = toolResultOf(receipt?.message)
  const observations = runtimeObservations(rows.map(row => row.message))
  const pairs = indexToolReceipts(rows, observations)
  const pair = pairs.get(result?.callId)
  if (!pair || pair.receipt !== receipt) throw new Error(`read_history: unbound tool receipt #${seq}`)
  const { call, callEvent } = pair
  const args = typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {})
  const matchOffset = query === undefined ? null : result.text.indexOf(query)
  if (matchOffset === -1) throw new Error(`read_history: no literal match in receipt #${seq}`)
  const writeOrder = includeWriteOrder ? receiptWriteOrder(pairs, pair) : null
  return {
    text: JSON.stringify({
      call_seq: callEvent.seq, receipt_seq: seq, tool: call.name,
      arguments: excerpt(args), result: excerpt(result.text, matchOffset),
      tool_error: result.isError, process_status: call.status === 'passed' ? 'completed' : call.status,
      ...(writeOrder ? { write_order: writeOrder } : {}),
    }),
    matches: 1,
  }
}

// Public async Session API in DSH 0.3.0-rc.4, immutable snapshot at call start.
// Older supported event-array hosts retain their contract. A failed native
// snapshot is an error, never a silent fallback to guessed/private data.
export async function readReceiptHistoryFromSession(session, seq, options = {}) {
  validateReceiptAddress(seq, options.query)
  const events = typeof session?.readEvents === 'function'
    ? await session.readEvents() : sessionEvents(session)
  return readReceiptHistory(session, seq, { ...options, events })
}
