/**
 * Read one session event by sequence number.
 *
 * Harness builds differ in how a Session exposes its append-only log: some
 * carry an `eventAt(seq)` accessor, others expose an `events` or `eventsSnapshot`
 * array. Reading both shapes here keeps the engine independent of which build
 * hosts it.
 *
 * @param {{ eventAt?: (seq: number) => object|undefined, events?: object[], eventsSnapshot?: object[] }} session
 * @param {number} seq event sequence number.
 * @returns {object|undefined} the event, or `undefined` when the log has no such seq.
 */
export function sessionEvents(session) {
  if (Array.isArray(session?.events)) return session.events
  if (Array.isArray(session?.eventsSnapshot)) return session.eventsSnapshot
  if (Array.isArray(session?.log)) return session.log
  return []
}

export function eventAt(session, seq) {
  if (typeof session?.eventAt === 'function') return session.eventAt(seq)
  const events = Array.isArray(session?.eventsSnapshot) ? session.eventsSnapshot : session?.events
  if (!Array.isArray(events)) return undefined
  return events[seq]?.seq === seq ? events[seq] : events.find((event) => event.seq === seq)
}

// Explicit query-only ordering. No inference from the query wording.
export function validateHistoryQueryOrder(args) {
  const order = args?.order
  if (order !== undefined && (order !== 'latest' ||
      typeof args?.query !== 'string' || args.query.trim() === '' ||
      args.seq !== undefined || args.receipt_seq !== undefined || args.receipt_query !== undefined)) {
    throw new Error('read_history: order latest requires a literal query only')
  }
  return order
}

// Session events are an append-only, seq-ordered log. Iterate backward for
// newest matching hits, without copying or sorting the full history.
export function* historyQueryEvents(events, order) {
  if (order === 'latest') {
    for (let i = events.length - 1; i >= 0; i -= 1) yield events[i]
  } else yield* events
}

// Explicit address bounds and structural tool-result scope. No query-word
// interpretation. Defaults retain the existing query contract.
export function validateHistoryQueryFilters(args) {
  const scope=args?.scope,beforeSeq=args?.beforeSeq,afterSeq=args?.afterSeq
  if(scope===undefined&&beforeSeq===undefined&&afterSeq===undefined)return {}
  if(typeof args?.query!=='string'||!args.query.trim()||args.seq!==undefined||args.receipt_seq!==undefined||args.receipt_query!==undefined)
    throw Error('read_history: query filters require a literal query only')
  if(scope!==undefined&&scope!=='tool')throw Error('read_history: invalid scope')
  for(const n of [beforeSeq,afterSeq])if(n!==undefined&&(!Number.isSafeInteger(n)||n<0))throw Error('read_history: invalid sequence bound')
  if(beforeSeq!==undefined&&afterSeq!==undefined&&beforeSeq<=afterSeq)throw Error('read_history: invalid sequence interval')
  return {scope,beforeSeq,afterSeq}
}
export function withinHistoryQueryBounds(seq,{beforeSeq,afterSeq}={}) {
  return (beforeSeq===undefined||seq<beforeSeq)&&(afterSeq===undefined||seq>afterSeq)
}
