import { canonicalJson } from './evidence.js'
import { byteLength } from './bytes.js'

// Only an already authorized explicit canonical page reaches this view.
// The existing exact page text, bounds/hash and adjacent-result context are
// unchanged. Replace only the repetitive ordinary preview with the complete
// original event identity and exact range. No additional tool schema.
export function compactHistoryPage({ ordinary, evidence, message, seq, adjacentSuffix = '' }) {
  try {
    const r = evidence?.result
    if (!r || r.source_id !== seq || !message || typeof message.role !== 'string' ||
        typeof message.id !== 'string' || typeof message.source?.kind !== 'string' ||
        !Number.isSafeInteger(r.offset) || !Number.isSafeInteger(r.length) ||
        !Number.isSafeInteger(r.total_bytes) || r.offset < 0 || r.length < 0 ||
        r.total_bytes < r.offset + r.length || typeof evidence.text !== 'string') return ordinary
    const identity = {seq, message_id: message.id, role: message.role, source: message.source,
      ...(message.toolCallId === undefined ? {} : {tool_call_id: message.toolCallId}),
      ...(message.isError === undefined ? {} : {is_error: message.isError}),
      offset: r.offset, length: r.length, total_bytes: r.total_bytes,
      next_offset: r.offset + r.length, eof: r.offset + r.length === r.total_bytes}
    const header = '[evidence page ' + canonicalJson(identity) + ']'
    const candidate = header + adjacentSuffix + evidence.text
    // Preserve exact old response for small or unusual records, including
    // metadata whose inherent size would erase the transport benefit.
    return byteLength(candidate) < byteLength(ordinary) ? candidate : ordinary
  } catch { return ordinary }
}
