/**
 * Surface range selection, ported from `dsh-compaction-basic` `selectCompactableRange`.
 *
 * The range starts at the first non-system surface node, retains a priced
 * recent tail, and never splits an assistant tool-call/result pair.
 *
 * @param {object} session session owning the surface.
 * @param {{ nodes: ReadonlyArray<{ seq: number, tokens: number }> }} measurement token-meter measurement.
 * @param {number} retainTokens minimum recent-tail budget kept verbatim.
 * @param {(session: object, seq: number) => boolean} balancedBefore tool-pairing boundary check.
 * @returns {{ start: number, end: number, tokens: number } | null} inclusive range and its measured tokens.
 */
import { eventAt, sessionEvents } from './session.js'

export function selectCompactableRange(session, measurement, retainTokens, balancedBefore, alignTurns = false, minRangeTokens = 0) {
  const priced = measurement.nodes
  if (priced.length === 0) return null

  const surface = session.surface.nodes
  if (surface.length !== priced.length) {
    throw new Error('wsc: token-meter surface does not match the current session surface')
  }
  for (let index = 0; index < surface.length; index += 1) {
    if (surface[index] !== priced[index].seq) {
      throw new Error('wsc: token-meter surface does not match the current session surface')
    }
  }

  const head = eventAt(session, surface[0])
  const firstIdx = head !== undefined && head.type === 'system/message' ? 1 : 0

  let accumulated = 0
  let keepFromIdx = priced.length
  for (let index = priced.length - 1; index >= 0; index -= 1) {
    accumulated += priced[index].tokens
    keepFromIdx = index
    if (accumulated >= retainTokens) break
  }

  if (keepFromIdx <= firstIdx) return null

  while (keepFromIdx > firstIdx) {
    if (balancedBefore(session, surface[keepFromIdx])) break
    keepFromIdx -= 1
  }
  if (keepFromIdx <= firstIdx) return null

  // Exact turn envelopes only; no interpretation of task completion.
  let boundaryAlignment
  if (alignTurns) {
    const originalEnd = surface[keepFromIdx - 1]
    let originalRangeTokens = 0
    for (let i=firstIdx; i<keepFromIdx; i++) originalRangeTokens += priced[i].tokens
    const right = surface[keepFromIdx]
    const proof = inspectTurnBoundary(sessionEvents(session), originalEnd, right)
    let reason = proof.split===false ? 'already-separated' : proof.split===null ? 'unproved-envelope' : 'unclosed-turn'
    let extraRetainedTokens = 0
    if (proof.split===true && proof.first!==null && proof.closed) {
      let k=keepFromIdx, extra=0
      while (k>firstIdx && surface[k-1]>=proof.first) {k--;extra+=priced[k].tokens}
      if (k<=firstIdx || surface[k]!==proof.first) reason='first-message-unavailable'
      else if (extra>retainTokens) reason='extra-retain-budget'
      else if (!Number.isFinite(minRangeTokens)||minRangeTokens<0||originalRangeTokens-extra<minRangeTokens) reason='reclaim-floor'
      else if (!balancedBefore(session,surface[k])) reason='tool-pairing'
      else {keepFromIdx=k;extraRetainedTokens=extra;reason='aligned'}
    }
    boundaryAlignment={reason,originalEnd,originalNext:right,actualEnd:surface[keepFromIdx-1],actualNext:surface[keepFromIdx],originalSplit:proof.split,actualSplit:reason==='aligned'?false:proof.split,originalRangeTokens,extraRetainedTokens,retainBudget:retainTokens,reclaimFloor:minRangeTokens}
  }
  const tokens = priced.slice(firstIdx, keepFromIdx).reduce((total, node) => total + node.tokens, 0)
  return { start: surface[firstIdx], end: surface[keepFromIdx - 1], tokens, ...(boundaryAlignment?{boundaryAlignment:{...boundaryAlignment,actualRangeTokens:tokens}}:{}) }

}


// A single pass with constant auxiliary state. Original turn-start sequence
// is the identity, not a potentially reused numeric turn label.
const messageEvent = new Set(['user/message', 'assistant/message', 'tool/result', 'developer/message', 'system/message'])
export function inspectTurnBoundary(events, left, right) {
  const unknown={split:null,first:null,closed:false}
  let turn=null,start=-1,first=null,previous=-1,ownerLeft=null,matched=false,foundLeft=false
  for (const e of events) {
    if (!Number.isSafeInteger(e?.seq)||e.seq!==previous+1) return unknown
    previous=e.seq
    if (e.type==='turn/start') {
      if (turn!==null||(!Number.isSafeInteger(e.data?.turn)||e.data.turn<0)) return unknown
      turn=e.data.turn;start=e.seq;first=null
    }
    if (turn!==null&&first===null&&messageEvent.has(e.type)) first=e.seq
    if (e.seq===left) {ownerLeft=turn===null?null:start;foundLeft=true}
    if (e.seq===right) {
      if(!foundLeft)return unknown
      if(turn===null||ownerLeft===null||ownerLeft!==start)return {split:false,first:null,closed:false}
      if(first===null)return unknown
      matched=true
    }
    if(e.type==='turn/end'){
      if(turn===null||e.data?.turn!==turn)return unknown
      if(matched)return {split:true,first,closed:true}
      turn=null
    }
  }
  return matched?{split:true,first,closed:false}:unknown
}
