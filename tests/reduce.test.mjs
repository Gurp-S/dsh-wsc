import assert from 'node:assert/strict'
import test from 'node:test'

import { buildReduceInput, parseReduce, REDUCE_PROMPT } from '../lib/reduce.js'

const controls = [
  { text: 'Add retries to src/report.js', seq: 10 },
  { text: 'Run npm test and report', seq: 88 },
]
const entries = [
  { key: 'src/report.js#retries', text: 'src/report.js: retries = 3', status: 'active' },
  { key: 'src/report.js#timeout', text: 'src/report.js: timeout = 900', status: 'active' },
]
const receipts = [
  { edit: 3, editSeq: 40, path: 'src/report.js', check: 5, checkSeq: 42, command: 'npm test', summary: { kind: 'summary', pass: 5, fail: 0 }, result: 'pass 5' },
]

test('reduce: the input lists requests, relations and receipts', () => {
  const text = buildReduceInput({ controls, entries, receipts })
  assert.match(text, /u1: Add retries to src\/report\.js/)
  assert.match(text, /u2: Run npm test and report/)
  assert.match(text, /src\/report\.js#retries \| src\/report\.js: retries = 3/)
  assert.match(text, /edit #3 src\/report\.js; check #5 npm test -> 5 pass \/ 0 fail/)
})

test('reduce: a relation the ledger superseded is marked', () => {
  const text = buildReduceInput({
    controls,
    entries: [{ key: 'a#b', text: 'old', status: 'archived' }],
    receipts: [],
  })
  assert.match(text, /a#b \[superseded\]/)
})

test('reduce: the answer is bounded to real requests and real keys', () => {
  const parsed = parseReduce(JSON.stringify({
    done: [{ req: 1, fact: 'retries added and npm test passed', check: 5 }, { req: 99, fact: 'invented' }],
    open: [{ req: 2, fact: 'test not rerun after the edit' }],
    next: [{ text: 'rerun npm test', req: 2 }],
    keep: ['src/report.js#retries', 'not-a-key'],
  }), { controlCount: 2, keys: new Set(['src/report.js#retries']) })
  assert.deepEqual(parsed.done, ['req#1; retries added and npm test passed (check #5)'])
  assert.deepEqual(parsed.open, ['req#2; test not rerun after the edit'])
  assert.deepEqual(parsed.next, ['rerun npm test'])
  assert.deepEqual(parsed.keep, ['src/report.js#retries'])
  assert.equal(parsed.nextState, '')
})

test('reduce: an explicit no-action verdict survives an empty next', () => {
  const parsed = parseReduce(JSON.stringify({ done: [], open: [], next: [], nextState: 'none' }),
    { controlCount: 2, keys: new Set() })
  assert.equal(parsed.nextState, 'none')
  assert.equal(parsed.next.length, 0)
})

test('reduce: a repeated request is reported once', () => {
  const parsed = parseReduce(JSON.stringify({
    done: [{ req: 1, fact: 'a', check: 5 }],
    open: [{ req: 1, fact: 'b' }],
  }), { controlCount: 2, keys: new Set() })
  assert.equal(parsed.done.length, 1)
  assert.equal(parsed.open.length, 0, 'the same request cannot be both done and open')
})

test('reduce: prose around the object is tolerated, non-JSON is not', () => {
  const wrapped = parseReduce('here you go:\n{"done":[],"open":[],"next":[],"nextState":"unknown"}\nthanks',
    { controlCount: 2, keys: new Set() })
  assert.equal(wrapped.nextState, 'unknown')
  assert.equal(parseReduce('no json here', { controlCount: 2, keys: new Set() }), null)
})

test('reduce: a failed check is named as the reason it is not done', () => {
  // The prompt must say a failed or aborted check is not verification; that is
  // the distinction the projection kept losing.
  assert.match(REDUCE_PROMPT, /done means the work finished AND a check that ran afterwards passed/)
})

test('reduce: maxRows raises the per-field cap, default stays six', () => {
  const done = Array.from({ length: 8 }, (_, i) => ({ req: i + 1, fact: `finished ${i + 1}` }))
  const answer = JSON.stringify({ done, open: [], next: [], keep: [] })
  const wide = parseReduce(answer, { controlCount: 8, keys: new Set(), maxRows: 12 })
  assert.equal(wide.done.length, 8)
  const narrow = parseReduce(answer, { controlCount: 8, keys: new Set() })
  assert.equal(narrow.done.length, 6)
  assert.deepEqual(narrow.done.map((row) => /^req#(\d+)/.exec(row)?.[1]), ['3', '4', '5', '6', '7', '8'])
  assert.match(narrow.unknown[0], /State row cap: omitted 2 earlier done: req#1, req#2/)
})

test('reduce: the prompt owns compaction and answered completion', () => {
  assert.match(REDUCE_PROMPT, /a request to compact that this handoff fulfills/)
  assert.match(REDUCE_PROMPT, /call compact_context/)
  assert.match(REDUCE_PROMPT, /answered in place/)
  assert.match(REDUCE_PROMPT, /both go in/)
})

test('reduce: omitted wording is not reclassified as done', () => {
  const parsed = parseReduce(JSON.stringify({
    done: [],
    open: [],
    next: [],
    omitted: [{ req: 1, why: 'answered in place' }],
    nextState: 'none',
    keep: [],
  }), { controlCount: 1, keys: new Set() })
  assert.equal(parsed.done.length, 0)
  assert.deepEqual(parsed.omitted, ['req#1 (answered in place)'])
})

test('state accepts exact user labels and rejects non-user and out-of-range references', () => {
  const invalid = ['u0', 'u03', 'm3', '3', 'u3?', 'u5', ' u3', 'u3.0', 'u3\n', true, null]
  const state = parseReduce(JSON.stringify({
    done: [{ req: 'u1', fact: 'fixed' }, { req: 1, fact: 'duplicate' },
      ...invalid.map(req => ({ req, fact: 'invalid' }))],
    open: [{ req: 'u2', fact: 'remaining' }],
    omitted: [{ req: 'u3', why: 'folded' }],
    intent: { req: 'u2', goal: 'finish' }, headline: 'updated', headline_req: 'u1',
  }), { controlCount: 4 })
  assert.deepEqual(state.done, ['req#1; fixed'])
  assert.deepEqual(state.open, ['req#2; remaining'])
  assert.deepEqual(state.omitted, ['req#3 (folded)'])
  assert.equal(state.intent.req, 2)
  assert.equal(state.intent.headlineReq, 1)
})
