import assert from 'node:assert/strict'
import test from 'node:test'

import { hasToolCallShape, readSingle, SINGLE_PROMPT } from '../lib/single.js'

test('single: relations and state are read from one answer', () => {
  const read = readSingle(JSON.stringify({
    relations: [
      { key: 'src/report.js#retries', text: 'src/report.js: retries = 3', cites: [2], serves: [1] },
    ],
    done: [{ req: 1, why: 'retries added and npm test passed', check: 5 }],
    open: [{ req: 2, why: 'test not rerun after the edit' }],
    next: [{ text: 'rerun npm test', req: 2 }],
  }), { controlCount: 2 })
  assert.equal(read.relations.length, 1)
  assert.equal(read.relations[0].key, 'src/report.js#retries')
  assert.equal(read.state.done.length, 1)
  assert.match(read.state.done[0], /check #5/)
  assert.equal(read.state.open.length, 1)
  assert.equal(read.state.next.length, 1)
})

test('single: an invented request number is dropped', () => {
  const read = readSingle(JSON.stringify({
    relations: [],
    done: [{ req: 9, why: 'invented' }],
    open: [{ req: 1, why: 'real' }],
  }), { controlCount: 2 })
  assert.equal(read.state.done.length, 0)
  assert.equal(read.state.open.length, 1)
})

test('single: prose around the object is tolerated, junk is not', () => {
  const wrapped = readSingle('here:\n{"relations":[],"done":[],"open":[],"next":[],"nextState":"none"}\nend',
    { controlCount: 2 })
  assert.equal(wrapped.state.nextState, 'none')
  assert.equal(readSingle('nothing', { controlCount: 2 }), null)
})

test('single: the prompt states the verification rule and the one-line caps', () => {
  assert.match(SINGLE_PROMPT, /done means the work finished AND a check that ran afterwards passed/)
  assert.match(SINGLE_PROMPT, /no newline, no "\|", no markdown/)
  assert.match(SINGLE_PROMPT, /\{relations\}/)
  assert.match(SINGLE_PROMPT, /Do not call any tool and do not write a transcript/)
})

test('single: a tool-call transcript is recognized as its own shape', () => {
  assert.equal(hasToolCallShape('[m539 assistant] [tool-call read {"file_path":"a.js"}]'), true)
  assert.equal(hasToolCallShape('foo </｜｜DSML｜｜ calls>'), true)
  assert.equal(hasToolCallShape('<tool_call>read</tool_call>'), true)
  assert.equal(hasToolCallShape('{"relations":[],"done":[]}'), false)
})

test('single: a request with no state is accounted for, not silent', () => {
  const read = readSingle(JSON.stringify({
    relations: [],
    done: [{ req: 1, why: 'finished', check: 5 }],
    open: [],
    next: [],
    omitted: [
      { req: 2, why: 'superseded by req#1' },
      { req: 1, why: 'already done, must not repeat' },
      { req: 99, why: 'invented' },
    ],
    nextState: 'none',
  }), { controlCount: 2 })
  assert.deepEqual(read.state.omitted, ['req#2 (superseded by req#1)'])
  assert.equal(read.state.done.length, 1)
})

test('single: numbers keep a build anchor when known and never get a refusal marker', () => {
  assert.match(SINGLE_PROMPT, /append it in square brackets/)
  assert.match(SINGLE_PROMPT, /never drop the relation for lack of one/)
  assert.match(SINGLE_PROMPT, /No anchor given, no bracket/)
  assert.match(SINGLE_PROMPT, /passed\/scored\/total/)
  assert.match(SINGLE_PROMPT, /"omitted"/)
  assert.match(SINGLE_PROMPT, /cite the \[mN tool\] message/)
})

test('single: the parser does not infer done from omitted wording', () => {
  const read = readSingle(JSON.stringify({
    relations: [],
    done: [],
    open: [],
    next: [],
    omitted: [
      { req: 1, why: 'answered in place: baseline was not full CSM' },
      { req: 2, why: 'superseded by req#1' },
    ],
  }), { controlCount: 2 })
  assert.equal(read.state.done.length, 0)
  assert.deepEqual(read.state.omitted, [
    'req#1 (answered in place: baseline was not full CSM)',
    'req#2 (superseded by req#1)',
  ])
})

test('single: the prompt owns compaction and answered completion', () => {
  assert.match(SINGLE_PROMPT, /a request asks only to compact context, this handoff fulfills it/)
  assert.match(SINGLE_PROMPT, /call compact_context/)
  assert.match(SINGLE_PROMPT, /answered in place/)
  assert.match(SINGLE_PROMPT, /a request to compact that this handoff fulfills/)
  assert.match(SINGLE_PROMPT, /do not use it for answered-in-place requests/)
})

test('single: repair bare user numbers together with bare message cites without changing text', () => {
  const literal = 'example: "req":u42, still text'
  const raw = '{"relations":[{"text":"fact","cites":[m1],"serves":[u1]}],"done":[{"req":u1,"fact":' +
    JSON.stringify(literal) + '}],"open":[{"req":u99,"fact":"bad"}],"headline":"state","headline_req":u1}'
  const result = readSingle(raw, { controlCount: 2 })
  assert.deepEqual(result.relations[0].cites, [1])
  assert.deepEqual(result.state.done, ['req#1; ' + literal])
  assert.deepEqual(result.state.open, [])
  assert.equal(result.state.intent.headlineReq, 1)
  assert.equal(readSingle('{"done":[{"req":m1}]}', { controlCount: 1 }), null)
})
