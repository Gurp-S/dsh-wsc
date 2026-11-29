import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { parseIntent } from '../lib/reduce.js'
import { renderPassage } from '../lib/passage.js'
import {
  buildHead, rangeText, rangesOf, verbatimSelection, writeUserLog,
} from '../lib/user-history.js'

const requests = [
  '加 CSV 导出',
  '改成 CSV 且保留表头',
  '再补一个合计行',
  '排序按金额降序',
  '对所有修改点都执行修改',
  '继续',
]

test('verbatim: the newest ones stay, and so does an old one still open', () => {
  // u5 is five rounds old and still open: its exact scope ("所有修改点") is what
  // a paraphrased version would lose, so recency cannot decide this alone.
  const selection = verbatimSelection(requests, { recent: 3, open: new Set([5]) })
  assert.deepEqual(selection.kept.map((row) => row.u), [4, 5, 6])
  assert.equal(selection.omitted, 3)
  assert.deepEqual(selection.ranges, [{ from: 1, to: 3 }])
})

test('verbatim: a short history is quoted whole', () => {
  const selection = verbatimSelection(requests.slice(0, 2), { recent: 3 })
  assert.equal(selection.kept.length, 2)
  assert.equal(selection.omitted, 0)
})

test('ranges: contiguous runs collapse', () => {
  assert.equal(rangeText(rangesOf([1, 2, 3, 5, 9, 10])), 'u1-u3, u5, u9-u10')
})

test('head: derived intent is bracketed and the headline names its own source', () => {
  const head = buildHead({
    intent: {
      req: 6, headlineReq: 5,
      headline: '只读汇总，不重跑不判分；769=已评分行数?',
      goal: '三档成绩成表',
      constraint: '对所有修改点都执行修改',
      preference: '',
      assumption: '769 = 已评分行数（未验证）',
      pending: 'none',
    },
    texts: requests,
    recent: 1,
  })
  assert.match(head.text, /^\[当前的用户意图（压缩后）\] - u6/)
  assert.match(head.text, /headline: 只读汇总，不重跑不判分/)
  // The headline derives from u5 while the entry describes u6, so the source is
  // named; a reader must not assume the newest request wrote this line.
  assert.match(head.text, /\(承 u5\)/)
  assert.match(head.text, /constraint: 对所有修改点都执行修改/)
  // An empty field is absent rather than rendered blank.
  assert.doesNotMatch(head.text, /preference:/)
  assert.match(head.text, /u6: "继续"/)
})

test('head: an unverifiable log quotes everything instead of pointing', () => {
  // An empty log path cannot be written, so no omitted request can be proven to
  // survive. The head must fall back to quoting, not to a dangling pointer.
  const head = buildHead({ texts: requests, recent: 1, logFile: '' })
  assert.equal(head.degraded, true)
  assert.equal(head.omitted, 0)
  assert.match(head.text, /could not be verified/)
  for (const text of requests) assert.ok(head.text.includes(text), `missing ${text}`)
})

test('head: a verified log replaces the old wording with one pointer line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wsc-head-'))
  try {
    const file = join(dir, 'users.jsonl')
    const head = buildHead({ texts: requests, recent: 2, logFile: file })
    assert.equal(head.degraded, false)
    assert.equal(head.verified, true)
    assert.match(head.text, /u1-u4 quoted verbatim at /)
    assert.match(head.text, /4 hashes verified, 2 quoted above/)
    assert.ok(head.text.includes('对所有修改点都执行修改'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('log: writing twice does not duplicate a request', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wsc-log-'))
  try {
    const file = join(dir, 'users.jsonl')
    writeUserLog(file, requests)
    writeUserLog(file, requests)
    const lines = readFileSync(file, 'utf8').trim().split('\n')
    assert.equal(lines.length, requests.length)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('intent: an invented headline source falls back to the entry request', () => {
  const intent = parseIntent({
    intent: { req: 3, goal: '导出 CSV' },
    headline: '导出 CSV',
    headline_req: 99,
  }, 3)
  assert.equal(intent.req, 3)
  assert.equal(intent.headlineReq, 3)
})

test('passage: a finished head is not rendered beside the quotes again', () => {
  const text = renderPassage({
    headText: '[当前的用户意图（压缩后）] - u2\nheadline: 导出 CSV',
    control: [],
    ledger: [],
    index: [],
    values: [],
    receipts: [],
    budget: 100000,
  })
  assert.match(text, /\[当前的用户意图（压缩后）\] - u2/)
  assert.doesNotMatch(text, /User requirements/)
})

test('passage: the newest request is restated above the derived head', () => {
  const text = renderPassage({
    headText: '[当前的用户意图（压缩后）] - u3\nheadline: 导出 CSV',
    latestControl: '导出 CSV 并且保留表头',
    latestNumber: 3,
    control: [], ledger: [], index: [], values: [], receipts: [], budget: 100000,
  })
  // The instruction comes first and the reading of it second, so the bracket is
  // visibly derived from something already on the page.
  assert.match(text, /^Latest request \(u3\): "导出 CSV 并且保留表头"/)
  assert.ok(text.indexOf('Latest request') < text.indexOf('[当前的用户意图'))
})

test('passage: a restated request that was cut says so', () => {
  const long = `添加 CSV 列。${'补充说明。'.repeat(60)}不要改任何文件。`
  const text = renderPassage({
    headText: '[当前的用户意图（压缩后）] - u5',
    latestControl: long,
    latestNumber: 5,
    control: [], ledger: [], index: [], values: [], receipts: [], budget: 100000,
  })
  // An unmarked cut reads as a complete instruction, and what a cut removes is
  // usually the trailing constraint. The reader must be told to look below.
  assert.match(text, /… \[truncated; full text at u5\]/)
  assert.ok(!text.includes('不要改任何文件。'), 'the tail is not in the restated line')
})

test('passage: a restated request that fits is quoted without a marker', () => {
  const text = renderPassage({
    headText: '[当前的用户意图（压缩后）] - u5',
    latestControl: '加一列含税金额',
    latestNumber: 5,
    control: [], ledger: [], index: [], values: [], receipts: [], budget: 100000,
  })
  assert.doesNotMatch(text, /truncated/)
  assert.match(text, /^Latest request \(u5\): "加一列含税金额"/)
})
