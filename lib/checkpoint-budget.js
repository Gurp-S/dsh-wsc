/** One byte-based budget calculation for preflight and both builders. */
import { jsonBytes, byteLength } from './bytes.js'
import { resolvePayloadPolicy } from './payload.js'

export function checkpointBudget(messages, options = {}) {
  const policy = resolvePayloadPolicy(options.payload)
  const sourceBytes = messages.reduce((sum, message) => sum + jsonBytes(message.content), 0)
  const ceiling = options.maxChars ?? policy.maxChars
  return { policy, sourceBytes,
    budget: Math.min(ceiling, Math.max(600, Math.floor(sourceBytes * policy.sourceFraction))) }
}

/** The configured absolute UTF-8 WSC payload ceiling is independent of
 * the relative planning share and host-native summary framing. Never truncate
 * a finished work-state handoff to manufacture compliance. */
export function assertCheckpointCeiling(text, policy) {
  if(byteLength(text)>policy.maxChars)
    throw new Error('wsc: checkpoint absolute byte ceiling exceeded; compaction declined')
}
