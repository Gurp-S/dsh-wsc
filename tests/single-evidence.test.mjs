import assert from 'node:assert/strict'
import test from 'node:test'

import { singleEvidence } from '../lib/single-evidence.js'

const user = (text) => ({ role: 'user', content: text })
const assistant = (...blocks) => ({ role: 'assistant', content: blocks })
const call = (id, name, args) => ({ type: 'tool-call', id, name, arguments: JSON.stringify(args) })
const result = (id, text, isError = false) => ({
  role: 'user',
  content: [{ type: 'tool-result', toolCallId: id, content: text, isError }],
})

function region() {
  const first = user('Fix retry logic in src/report.js')
  const second = user('Add docs to README.md')
  const labelOf = (message) => (message === first ? 1 : message === second ? 2 : undefined)
  return {
    labelOf,
    messages: [
      first,
      assistant(call('c1', 'write', { file_path: 'src/report.js', content: 'x' })),
      result('c1', 'Updated file'),
      assistant(call('c2', 'pwsh', { command: 'npm test' })),
      result('c2', '22 passing'),
      second,
      assistant(call('c3', 'pwsh', { command: 'git status' })),
      result('c3', 'clean on branch main'),
    ],
  }
}

test('single-evidence: one row per request with edits and the last check', () => {
  const { messages, labelOf } = region()
  const block = singleEvidence(messages, { labelOf })
  assert.match(block, /^Before answering, use this prepared evidence table/)
  assert.match(block, /- u1: Fix retry logic in src\/report\.js/)
  assert.match(block, /edits: src\/report\.js/)
  assert.match(block, /last check: 22 pass \/ 0 fail/)
  assert.match(block, /- u2: Add docs to README\.md/)
  assert.match(block, /edits: none/)
  assert.match(block, /last check: no test run/)
  assert.match(block, /Requests to account for: u1, u2\.$/)
})

test('single-evidence: a failing suite is reported as pass/fail counts', () => {
  const request = user('Fix the failing test')
  const block = singleEvidence([
    request,
    assistant(call('c1', 'bash', { command: 'py -3.11 -m pytest -q' })),
    result('c1', '20 passed, 1 failed in 0.2s'),
  ], { labelOf: (message) => (message === request ? 1 : undefined) })
  assert.match(block, /last check: 20 pass \/ 1 fail/)
})

test('single-evidence: a non-test command is not a check', () => {
  const request = user('Inspect the repo')
  const block = singleEvidence([
    request,
    assistant(call('c1', 'pwsh', { command: 'ls src' })),
    result('c1', 'report.js'),
  ], { labelOf: (message) => (message === request ? 1 : undefined) })
  assert.match(block, /last check: no test run/)
})

test('single-evidence: no labelled request means no table', () => {
  const { messages } = region()
  assert.equal(singleEvidence(messages, { labelOf: () => undefined }), '')
})
