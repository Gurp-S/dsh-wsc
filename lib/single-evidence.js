/**
 * Prepared evidence table for the single-pass handoff.
 *
 * The single-pass extractor was spending most of its output re-deriving what
 * each request changed and whether a check ran afterwards. These rows carry
 * that mechanical part: request text, files edited, last test verdict. The
 * model then judges done/open/next instead of reconstructing evidence.
 *
 * A/B (2 regions x 3 rounds): output tokens fell 24-50% with this table in
 * front of SINGLE_PROMPT, at +133 prompt tokens. No schema or rule changed.
 */
import { isToolResult, messageText, toolResultOf } from './projection.js'
import { checkSummary, checkSummaryText } from './check-summary.js'
import { looksLikeError, relativePath } from './values.js'
import { TEST_COMMAND } from './state.js'

const EDIT_TOOLS = new Set(['edit', 'write'])
const SHELL_TOOLS = new Set(['pwsh', 'bash', 'shell'])
const MAX_ROWS = 12
const MAX_EDITS = 4
const REQUEST_CHARS = 90

const clean = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

function parseArgs(value) {
  if (value !== null && typeof value === 'object') return value
  try { return JSON.parse(value) } catch { return {} }
}

function verdictOf(text, isError) {
  const summary = checkSummary(text)
  if (summary.kind === 'summary') return checkSummaryText(summary)
  const line = clean(String(text ?? '').split('\n').find((item) => item.trim() !== '') ?? '')
  if (line === '') return isError === true ? 'error, no output' : 'no output'
  return `${isError === true || looksLikeError(text, isError === true) ? 'error: ' : ''}${line.slice(0, 80)}`
}

/**
 * Evidence rows for every labelled request in the region.
 *
 * @param {ReadonlyArray<object>} messages region messages, in order.
 * @param {{ labelOf?: (message: object) => number | undefined, maxRows?: number }} [options]
 * @returns {string} the table block, or '' when the region labels no request.
 */
export function singleEvidence(messages, options = {}) {
  const labelOf = typeof options.labelOf === 'function' ? options.labelOf : () => undefined
  const maxRows = Number.isInteger(options.maxRows) && options.maxRows > 0 ? options.maxRows : MAX_ROWS
  const rows = []
  const byUser = new Map()
  const calls = new Map()
  let current = null
  for (const message of messages ?? []) {
    const label = labelOf(message)
    if (!isToolResult(message) && Number.isInteger(label)) {
      current = byUser.get(label)
      if (current === undefined) {
        current = { u: label, request: clean(messageText(message)).slice(0, REQUEST_CHARS), edits: [], checks: [] }
        byUser.set(label, current)
        rows.push(current)
      }
    }
    for (const block of Array.isArray(message?.content) ? message.content : []) {
      if (block?.type !== 'tool-call' || typeof block.id !== 'string') continue
      const args = parseArgs(block.arguments)
      if (EDIT_TOOLS.has(block.name)) {
        const path = relativePath(args.file_path ?? args.path ?? '')
        if (current !== null && path !== '' && !current.edits.includes(path)) current.edits.push(path)
      } else if (SHELL_TOOLS.has(block.name)) {
        const command = String(args.command ?? args.cmd ?? '')
        if (TEST_COMMAND.test(command)) calls.set(block.id, current)
      }
    }
    const result = toolResultOf(message)
    if (result !== undefined) {
      const owner = calls.get(result.callId)
      if (owner) owner.checks.push(verdictOf(result.text, result.isError === true))
    }
  }
  if (rows.length === 0) return ''
  const shown = rows.slice(-maxRows)
  const lines = ['Before answering, use this prepared evidence table (no need to re-derive it):']
  for (const row of shown) {
    lines.push(`- u${row.u}: ${row.request === '' ? '(no text)' : row.request}`)
    lines.push(`  edits: ${row.edits.length === 0 ? 'none' : row.edits.slice(-MAX_EDITS).join(', ')}`)
    lines.push(`  last check: ${row.checks.length === 0 ? 'no test run' : row.checks.at(-1)}`)
  }
  lines.push(`Requests to account for: ${rows.map((row) => `u${row.u}`).join(', ')}.`)
  return lines.join('\n')
}
