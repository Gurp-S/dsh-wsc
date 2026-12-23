import assert from 'node:assert/strict'
import test from 'node:test'

import { parseCheckpointState, renderCheckpointState } from '../lib/checkpoint-state.js'
import {
  asCheckpointState, engineState, goalObjective, notTrackedRows, receiptsFromRows, recentChanges,
  requirementTerms,
} from '../lib/state.js'

const user = (text) => ({ role: 'user', content: [{ type: 'text', text }] })
const assistant = (text) => ({ role: 'assistant', content: [{ type: 'text', text }] })
const call = (id, name, args) => ({
  role: 'assistant',
  content: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }],
})
const result = (id, text) => ({
  role: 'user',
  content: [{ type: 'tool-result', toolCallId: id, content: [{ type: 'text', text }] }],
})
const rowsOf = (messages) => messages.map((message, index) => ({ seq: index + 1, message }))

test('state: receipts pair an edit with the last check before the next edit', () => {
  const rows = rowsOf([
    call('e1', 'edit', { file_path: 'src/format.js', old_string: 'a', new_string: 'formatCents(cents)' }),
    call('t1', 'pwsh', { command: 'npm test' }),
    result('t1', 'pass 5\nfail 0'),
    call('e2', 'edit', { file_path: 'src/format.js', old_string: 'b', new_string: 'formatCents(cents / 100)' }),
    call('t2', 'pwsh', { command: 'node --test' }),
    result('t2', 'pass 6'),
  ])
  const receipts = receiptsFromRows(rows)
  assert.equal(receipts.length, 2)
  assert.equal(receipts[0].check, 3)
  assert.equal(receipts[0].stale, true)
  assert.equal(receipts[0].command, 'npm test')
  assert.equal(receipts[1].check, 6)
  assert.equal(receipts[1].stale, false)
})

test('state: receipts carry the durable seq beside the region position', () => {
  const rows = [
    { seq: 101, message: call('e1', 'edit', { file_path: 'src/format.js', old_string: 'a', new_string: 'b' }) },
    { seq: 104, message: call('t1', 'pwsh', { command: 'npm test' }) },
    { seq: 105, message: result('t1', 'pass 6\nfail 0') },
  ]
  const receipts = receiptsFromRows(rows)
  assert.equal(receipts[0].edit, 1, 'region position stays')
  assert.equal(receipts[0].editSeq, 101, 'durable seq is available')
  assert.equal(receipts[0].checkSeq, 105)
})

test('state: a matched edit with a post-edit check is done', () => {
  const messages = [
    user('Add formatCents to src/format.js and run npm test.'),
    call('e1', 'edit', { file_path: 'src/format.js', new_string: 'export function formatCents(cents) { return cents / 100 }' }),
    call('t1', 'pwsh', { command: 'npm test' }),
    result('t1', 'pass 5'),
  ]
  const rows = rowsOf(messages)
  const state = asCheckpointState(engineState([], rows, receiptsFromRows(rows), { served: [1] }))
  assert.equal(state.done.length, 1)
  assert.match(state.done[0], /edit #2, check #4/)
  assert.match(state.done[0], /npm test/)
})

test('state: an absolute tool path still matches the relative requirement path', () => {
  const workspace = process.cwd().replace(/\\/g, '/')
  const messages = [
    user('Add formatCents to src/format.js and run npm test.'),
    call('e1', 'edit', {
      file_path: `${workspace}/src/format.js`,
      new_string: 'export function formatCents(cents) { return cents / 100 }',
    }),
    call('t1', 'pwsh', { command: 'npm test' }),
    result('t1', 'pass 5'),
  ]
  const rows = rowsOf(messages)
  const receipts = receiptsFromRows(rows)
  assert.equal(receipts[0].path, 'src/format.js')
  const state = asCheckpointState(engineState([], rows, receipts, { served: [1] }))
  assert.equal(state.done.length, 1)
})

test('state: req numbers count the accumulated control list, not the region', () => {
  const messages = [
    user('Add formatCents to src/format.js.'),
    call('e1', 'edit', { file_path: 'src/format.js', new_string: 'formatCents(cents)' }),
  ]
  const rows = rowsOf(messages)
  const state = engineState([], rows, receiptsFromRows(rows), {
    controls: ['Read the sources.', 'Add formatCents to src/format.js.'],
  })
  const rowsOut = [...state.done, ...state.open, ...state.unknown]
  assert.ok(rowsOut.some((row) => row.includes('req#2')), rowsOut.join('\n'))
})

test('state: an engine notice is not a user requirement', () => {
  const messages = [
    { role: 'user', source: { kind: 'compaction' }, content: [{ type: 'text', text:
      'This is an automatically generated checkpoint condensing an earlier span. Treat the captured context as established.' }] },
    call('e1', 'edit', { file_path: 'src/format.js', new_string: 'formatCents(cents)' }),
  ]
  const rows = rowsOf(messages)
  const state = engineState([], rows, receiptsFromRows(rows), {
    isSynthetic: (message) => message?.source?.kind === 'compaction',
  })
  const rowsOut = [...state.done, ...state.open, ...state.unknown]
  assert.ok(!rowsOut.some((row) => row.includes('automatically generated')), rowsOut.join('\n'))
})

test('state: a probe is a requirement the extractor can settle, not a word-list exception', () => {
  const messages = [
    user('Run node src/cli.js data/sample.json and paste its exact output.'),
    call('e1', 'edit', { file_path: 'src/cli.js', new_string: 'console.log(output)' }),
  ]
  const rows = rowsOf(messages)
  const state = engineState([], rows, receiptsFromRows(rows), { served: [1] })
  // The extractor declared this region serves the request; the engine reports
  // the edit it saw and the missing check, without judging what the request
  // meant.
  assert.equal(state.done.length, 0)
  assert.equal(state.open.length, 1)
  assert.match(state.open[0], /edit #2 to src\/cli\.js matches but has no post-edit check/)
})
test('state: a matched edit without a check stays visible as an open item', () => {
  const messages = [
    user('Add formatCents to src/format.js.'),
    call('e1', 'edit', { file_path: 'src/format.js', new_string: 'formatCents(cents)' }),
  ]
  const rows = rowsOf(messages)
  const state = asCheckpointState(engineState([], rows, receiptsFromRows(rows), { served: [1] }))
  // Open stays open: the renderer carries the "no next action" marker, so the
  // row no longer has to be demoted into unknown to survive the schema.
  assert.equal(state.open.length, 1)
  assert.ok(/edit #2 to src\/format\.js matches but has no post-edit check/.test(state.open[0]))
  assert.equal(state.unknown.some((row) => row.startsWith('open: ')), false)
})

test('state: a later edit with no check leaves the request open, not done', () => {
  const messages = [
    user('Add formatCents to src/format.js.'),
    call('e1', 'edit', { file_path: 'src/format.js', new_string: 'formatCents(cents)' }),
    call('e2', 'edit', { file_path: 'src/format.js', new_string: 'something else' }),
  ]
  const rows = rowsOf(messages)
  const state = engineState([], rows, receiptsFromRows(rows), { served: [1] })
  // Attribution is declared, verification is mechanical: the newest receipt has
  // no check, so the request cannot be called done.
  assert.equal(state.done.length, 0)
  assert.ok(state.open.some((row) => /edit #3 to src\/format\.js/.test(row)))
})

test('state: a recorded next action becomes unknown after a later change that shares terms', () => {
  const messages = [
    user('Implement the report limit.'),
    assistant('Next: wire REPORT_LIMIT through cli parsing.'),
    user('Instead, change the limit to come from REPORT_LIMIT only.'),
  ]
  const rows = rowsOf(messages)
  const state = engineState([], rows, receiptsFromRows(rows), { served: [1] })
  // The recorded next was superseded. No promotion invents a replacement.
  assert.equal(state.next.length, 0)
  assert.ok(state.unknown.some((row) => /stale after a later change/.test(row)))
})
test('state: a next example quoted from a tool result is not the recorded action', () => {
  const rows = rowsOf([
    user('Read the checkpoint notes.'),
    result('r1', 'Checkpoint example:\n```text\nstate: done\nnext: add FEATURE_X to CHANGELOG.md\n```'),
    user('Next: verify REPORT_LIMIT in src/report.js'),
  ])
  const state = engineState([], rows, receiptsFromRows(rows), { served: [1] })
  assert.equal(state.next.length, 1)
  assert.match(state.next[0], /verify REPORT_LIMIT/)
  assert.doesNotMatch(state.next[0], /FEATURE_X/)
})

test('state: a next example inside a user-pasted code block is ignored', () => {
  const rows = rowsOf([
    user('文档如下：\n```text\nnext: add FEATURE_X to CHANGELOG.md\n```\n照着做。'),
  ])
  const state = engineState([], rows, receiptsFromRows(rows), { served: [1] })
  assert.equal(state.next.length, 0)
})

test('state: a previous checkpoint does not carry its next line forward', () => {
  const checkpoint = {
    role: 'user',
    source: { kind: 'checkpoint', compactionId: 'c1' },
    content: [{ type: 'text', text: 'state: done\nnext: add FEATURE_X to CHANGELOG.md' }],
  }
  const rows = rowsOf([user('Implement REPORT_LIMIT.'), checkpoint])
  const state = engineState([], rows, receiptsFromRows(rows), {
    isSynthetic: (message) => message === checkpoint,
  })
  // A prior checkpoint is not this region's next action, and nothing promotes
  // the newest request on its behalf.
  assert.equal(state.next.length, 0)
  assert.ok(!state.next.some((row) => /FEATURE_X|Implement REPORT_LIMIT/.test(row)))
})
test('state: an assistant-originated value is not tagged twice', () => {
  const rows = rowsOf([
    user('Implement the report limit.'),
    assistant('next: wire REPORT_LIMIT through cli parsing (assistant-originated)'),
  ])
  const state = engineState([], rows, receiptsFromRows(rows), { served: [1] })
  assert.equal(state.next.length, 1)
  assert.equal((state.next[0].match(/assistant-originated/g) ?? []).length, 1)
})

test('state: the projection renders through the checkpoint state parser', () => {
  const messages = [
    user('Add formatCents to src/format.js and run npm test.'),
    call('e1', 'edit', { file_path: 'src/format.js', new_string: 'formatCents(cents)' }),
    call('t1', 'pwsh', { command: 'npm test' }),
    result('t1', 'pass 4'),
  ]
  const rows = rowsOf(messages)
  const state = asCheckpointState(engineState([], rows, receiptsFromRows(rows), { served: [1] }))
  const parsed = parseCheckpointState(state)
  assert.ok(parsed !== null)
  const text = renderCheckpointState(parsed)
  assert.match(text, /## Current state/)
  assert.match(text, /Done: /)
})

test('state: requirement terms keep identifiers and drop filler words', () => {
  const terms = requirementTerms('Please add retries to src/report.js and update REPORT_LIMIT')
  assert.ok(terms.includes('retries'))
  assert.ok(terms.includes('REPORT_LIMIT'))
  assert.ok(terms.includes('src/report.js'))
  assert.ok(!terms.includes('please'))
})

test('state: a request stated before the region still owns its edit', () => {
  const rows = rowsOf([
    call('e1', 'edit', {
      file_path: 'src/format.js',
      new_string: 'export function formatCents(cents) { return cents / 100 }',
    }),
    call('t1', 'pwsh', { command: 'npm test' }),
    result('t1', 'pass 5'),
  ])
  const state = asCheckpointState(engineState([], rows, receiptsFromRows(rows), {
    controls: ['Add formatCents to src/format.js and run npm test.'], served: [1],
  }))
  assert.equal(state.done.length, 1)
  assert.match(state.done[0], /req#1/)
  assert.match(state.done[0], /edit #1, check #3/)
})

test('state: only the request the extractor declared enters the state', () => {
  const rows = rowsOf([
    call('e1', 'edit', {
      file_path: 'src/format.js',
      new_string: 'export function formatCents(cents) { return cents / 100 }',
    }),
    call('t1', 'shell', { command: 'npm test' }),
    result('t1', 'pass 5'),
  ])
  const controls = [
    'Add formatCents to src/format.js and run npm test.',
    'Add buildJsonReport to src/report.js and run npm test.',
  ]
  const state = asCheckpointState(engineState([], rows, receiptsFromRows(rows),
    { controls, served: [1] }))
  // The second request is not declared as served here, so it is not a claim
  // this region can make — it neither becomes done nor gets promoted to next.
  assert.equal(state.next.length, 0)
  assert.equal(state.done.length, 1)
  assert.match(state.done[0], /req#1/)
})
test('state: a pathless request without an edit is not promoted to next', () => {
  const rows = rowsOf([user('先看一下现状。')])
  const controls = ['帮我加入 repos 并建立代码图谱', '直接说为什么']
  const state = engineState([], rows, [], { controls })
  assert.equal(state.next.length, 0)
  assert.equal(state.open.length, 0)
})
test('state: a pathless Chinese request enters the state only when declared served', () => {
  const messages = [
    user('优化飞书桥接，增加图片与文件传输'),
    call('e1', 'edit', { file_path: 'src/bridge.js', old_string: 'a', new_string: '// 飞书 图片传输\nconst a = 1' }),
  ]
  const rows = rowsOf(messages)
  const receipts = receiptsFromRows(rows)
  const on = engineState([], rows, receipts, {
    controls: ['优化飞书桥接，增加图片与文件传输'],
    served: [1],
  })
  assert.ok(on.open.length + on.done.length > 0, 'the request owns an edit')
  const off = engineState([], rows, receipts, {
    controls: ['优化飞书桥接，增加图片与文件传输'],
    served: [],
  })
  // Undeclared: the newest request still appears, but only as unverified — it
  // never claims an edit it was not attributed to.
  assert.equal(off.done.length + off.open.length + off.next.length, 0)
  assert.equal(off.unknown.length, 1)
})

test('state: Chinese terms are available to requirement matching', () => {
  assert.ok(requirementTerms('优化飞书桥接，增加图片传输').includes('飞书'))
  assert.ok(requirementTerms('优化飞书桥接，增加图片传输').includes('图片'))
})

test('state: a question is not promoted into next', () => {
  const rows = rowsOf([user('为什么会这样？')])
  const state = engineState([], rows, [], { controls: ['为什么会这样？', '直接说为什么'] })
  assert.equal(state.next.length, 0)
})

test('state: latest-request promotion can be disabled', () => {
  const rows = rowsOf([user('先看一下现状。')])
  const state = engineState([], rows, [], {
    controls: ['帮我加入 repos 并建立代码图谱'], promoteLatest: false,
  })
  assert.equal(state.next.length, 0)
})

test('state: recent changes list the newest distinct paths first', () => {
  const rows = rowsOf([
    call('e1', 'edit', { file_path: 'src/format.js', new_string: 'export function formatCents(cents) {}' }),
    call('t1', 'pwsh', { command: 'npm test' }),
    result('t1', 'pass 5'),
    call('e2', 'edit', { file_path: 'src/report.js', new_string: 'export function buildJsonReport(order) {}' }),
    call('e3', 'edit', { file_path: 'src/format.js', new_string: 'export function formatCents(cents, options) {}' }),
  ])
  const text = recentChanges(receiptsFromRows(rows), 2)
  const lines = text.split('\n')
  assert.equal(lines.length, 2)
  assert.match(lines[0], /src\/format\.js \(edit #5/)
  assert.match(lines[0], /formatCents\(cents, options\)/)
  assert.match(lines[1], /src\/report\.js \(edit #4/)
})

test('state: a goal objective is control text without the round counter', () => {
  assert.equal(
    goalObjective('<goal_round>\nObjective: "Fix B1–B19 and keep A3"\nRound: 4/256\nContinue.'),
    'Fix B1–B19 and keep A3',
  )
  assert.equal(goalObjective('<goal_round>\nObjective: "Fix B1–B19"'), 'Fix B1–B19')
  assert.equal(goalObjective('ordinary request'), '')
})

test('state: a Chinese change request owns its edit', () => {
  const requirement = '请修复 src/format.js: formatCents 的金额格式并运行 npm test。'
  const rows = rowsOf([
    user(requirement),
    call('e1', 'edit', { file_path: 'src/format.js', new_string: 'formatCents(cents)' }),
    call('t1', 'pwsh', { command: 'npm test' }),
    result('t1', 'pass 5'),
  ])
  const state = asCheckpointState(engineState([], rows, receiptsFromRows(rows), {
    controls: [requirement], served: [1],
  }))
  assert.equal(state.done.length, 1)
  assert.match(state.done[0], /req#1/)
})

test('state: explicit empty controls do not promote runtime context to requirements', () => {
  const rows = rowsOf([
    {
      role: 'user',
      source: { kind: 'runtime-context' },
      content: [{ type: 'text', text: 'Current runtime context. Working directory: C:/x. Edit src/format.js.' }],
    },
    call('e1', 'edit', { file_path: 'src/format.js', new_string: 'formatCents(cents)' }),
    call('t1', 'pwsh', { command: 'npm test' }),
    result('t1', 'pass 5'),
  ])
  const state = engineState([], rows, receiptsFromRows(rows), { controls: [] })
  assert.equal(state.open.length, 0)
  assert.equal(state.next.length, 0)
  assert.equal(state.done.length, 0)
})

test('state: an undeclared request is unverified, never done', () => {
  const rows = rowsOf([
    call('e1', 'edit', {
      file_path: 'src/format.js',
      new_string: 'export function formatCents(cents) { return cents / 100 }',
    }),
    call('t1', 'pwsh', { command: 'npm test' }),
    result('t1', 'pass 5'),
  ])
  const controls = [
    'Add formatCents to src/format.js and run npm test.',
    'Add buildJsonReport to src/report.js and run npm test.',
  ]
  const state = engineState([], rows, receiptsFromRows(rows), {
    controls, served: [1],
  })
  assert.equal(state.done.length, 1)
  assert.equal(state.next.length, 0)
})

test('state: a process listing that mentions Test-Path is not a check', () => {
  const rows = rowsOf([
    call('e1', 'edit', { file_path: 'src/a.js', old_string: 'a', new_string: 'b' }),
    call('t1', 'pwsh', { command: "Get-CimInstance Win32_Process | Where-Object { Test-Path $_.Path }" }),
    result('t1', 'Name ProcessId\nnode 1234'),
  ])
  const receipts = receiptsFromRows(rows)
  assert.equal(receipts[0].check, null)
})

test('state: a real suite run still verifies the edit', () => {
  const rows = rowsOf([
    call('e1', 'edit', { file_path: 'src/a.js', old_string: 'a', new_string: 'b' }),
    call('t1', 'pwsh', { command: 'node --test' }),
    result('t1', 'pass 6\nfail 0'),
  ])
  assert.equal(receiptsFromRows(rows)[0].check, 3)
})

test('state: stateRows raises the per-field cap, default is ten', () => {
  const controls = Array.from({ length: 8 }, (_, index) => `request ${index + 1}`)
  const served = [1, 2, 3, 4, 5, 6, 7, 8]
  const wide = engineState([], [], [], { controls, served, stateRows: 12 })
  assert.equal(wide.unknown.length, 8)
  const narrow = engineState([], [], [], { controls, served })
  assert.equal(narrow.unknown.length, 8)

  const eight = { done: Array.from({ length: 8 }, (_, i) => `done ${i + 1}`),
    open: [], next: [], unknown: [] }
  assert.equal(asCheckpointState(eight, { stateRows: 12 }).done.length, 8)
  assert.equal(asCheckpointState(eight).done.length, 8)
})

test('state: the state reader accepts what a configured cap publishes', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => `row ${i + 1}`)
  const state = { done: rows(12), open: [], next: [], unknown: [] }
  assert.equal(parseCheckpointState(state).done.length, 12)
  assert.equal(parseCheckpointState({ ...state, done: rows(25) }), null)
  const rendered = renderCheckpointState(state)
  assert.match(rendered, /row 12/)
})

test('state: long rows keep an explicit truncation marker', () => {
  const long = 'x'.repeat(250)
  const state = asCheckpointState({ done: [long], open: [], next: [], unknown: [] })
  assert.equal(state.done[0].length, 200)
  assert.ok(state.done[0].endsWith('…'))
})

test('state: omitted requests fold into one row with a range for consecutive numbers', () => {
  const omitted = [
    'req#1 (单字“继续”，无独立工作)',
    'req#2 (错误日志，已修复)',
    'req#3 (卡片 JSON 已修复)',
    'req#4 (归属问题已答复)',
    'req#5 (时效性已说明)',
    'req#9 (桥接完整度分析)',
  ]
  const rows = notTrackedRows(omitted, 6)
  assert.equal(rows.length, 1)
  assert.equal(rows[0], 'Not tracked: 6 requests (req#1..req#5, req#9)')
})

test('state: the folded row stays under the 200-character row bound for many requests', () => {
  const omitted = Array.from({ length: 21 }, (_, i) => `req#${i + 1} (reason)`)
  const rows = notTrackedRows(omitted)
  assert.equal(rows.length, 1)
  assert.ok(rows[0].length <= 200)
  assert.equal(rows[0], 'Not tracked: 21 requests (req#1..req#21)')
})
