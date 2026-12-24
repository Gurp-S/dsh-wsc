import test from 'node:test'
import assert from 'node:assert/strict'

import {
  capLedger, indexText, ledgerSentences, nextText, previewLongControls, receiptsText,
  renderPassage, stateText, valuesText, windowControl,
} from '../lib/passage.js'
import { hardLimitIndex, historyIndex } from '../lib/evidence-index.js'
import { NUDGE_AFTER, nudgeText } from '../lib/closure-rule.js'

const entry = (kind, text, seq = 1, status = 'active') => ({ id: `t${seq}`, rev: 1, kind, text, seq, status })
const call = (id, name, args) => ({
  role: 'assistant',
  content: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }],
})
const result = (id, text) => ({
  role: 'user',
  content: [{ type: 'tool-result', toolCallId: id, content: [{ type: 'text', text }] }],
})
const rowsOf = (messages) => messages.map((message, index) => ({ seq: index + 1, message }))

test('passage: ledger sentences rank constraints over facts and drop periods', () => {
  const text = ledgerSentences([
    entry('fact', 'src/store.js: TAX_RATE = 0.07', 3),
    entry('constraint', 'Do not rename formatCents.', 1),
    entry('decision', 'decision: use cents', 2),
    entry('fact', 'src/store.js: TAX_RATE = 0.07', 4),
    entry('decision', 'stale', 5, 'superseded'),
  ])
  assert.equal(text, 'Constraint: Do not rename formatCents. Decision: decision: use cents. Context: src/store.js: TAX_RATE = 0.07.')
})

test('passage: state keeps done/open/next and skips next when a banner carries it', () => {
  const state = { done: ['A'], open: ['B'], next: ['run npm test'], unknown: ['C'] }
  assert.equal(stateText(state), 'State: done: A. open: B. next: run npm test. unknown: C.')
  assert.equal(stateText(state, [], ['next']), 'State: done: A. open: B. unknown: C.')
  assert.equal(nextText(state), 'Next action (recorded): run npm test.')
  assert.equal(nextText({ next: ['run tests (assistant-originated)'] }),
    'Next action (recorded by assistant): run tests.')
})

test('passage: a receipt already stated by the state is not repeated', () => {
  const receipts = [{
    path: 'src/report.js', edit: 4, check: 6, command: 'npm test', result: 'ok', stale: false,
  }]
  assert.equal(receiptsText(receipts, ['src/report.js matches (edit #4, check #6 npm test: ok)']), '')
  assert.match(receiptsText(receipts), /^Checks: check #6 \(npm test → ok\) covers src\/report\.js \(edit #4\)\.$/)
  assert.match(receiptsText([{ path: 'a.js', edit: 2, check: null }]),
    /^Checks: a\.js was edited at #2 and no later check covers it\.$/)
})

test('passage: values render newest first and name archived keys', () => {
  const values = [
    { key: 'V1', label: 'a.txt: one', terms: ['a.txt'], text: 'one', seq: 11 },
    { key: 'V2', label: 'a.txt: two', terms: ['a.txt'], text: 'two', seq: 12 },
  ]
  assert.equal(valuesText(values), 'Observed values (fetch by key): [V2] a.txt: two (read_history #12); [V1] a.txt: one (read_history #11).')
  assert.equal(valuesText(values, [], 1),
    'Observed values (fetch by key): [V2] a.txt: two (read_history #12). 1 older values archived: fetch V1.')
  assert.equal(valuesText(values, [], 0), 'Observed values archived: fetch V2, V1.')
})

test('passage: index lines carry a seq and disclose sources without a slot', () => {
  const index = [{
    key: 'E1', label: 'edit src/report.js', kind: 'edit', terms: ['src/report.js', 'cents'],
    text: '', seq: 7, tool: 'read_history',
  }]
  assert.equal(indexText(index), 'Evidence index (fetch by key): [E1] edit src/report.js | terms: cents (read_history #7).')
  assert.match(indexText(index, [], 3), / 3 further sources are archived without an index slot\.$/)
})

test('passage: compact index drops terms and bounds long labels', () => {
  const index = [{
    key: 'E1', label: `edit ${'x'.repeat(80)}`, kind: 'edit', terms: ['cents'],
    text: '', seq: 7, tool: 'read_history',
  }]
  const full = indexText(index)
  const compact = indexText(index, [], 0, { compact: true })
  assert.ok(compact.length < full.length)
  assert.doesNotMatch(compact, /terms:/)
  assert.match(compact, /\[E1\] edit x+… \(read_history #7\)/)
  const shorter = indexText(index, [], 0, { compact: true, labelChars: 20 })
  assert.ok(shorter.length < compact.length)
  assert.match(shorter, /\[E1\] edit x+… \(read_history #7\)/)
  assert.match(indexText(index, [], 0, { compact: true, compactLabels: true }), /^Evidence index \(by key\):/)
})

test('index: observations fetch the result seq and calls fetch the call seq', () => {
  const rows = rowsOf([
    call('r1', 'read', { file_path: 'src/a.js' }),
    result('r1', 'export const a = 1'),
    call('e1', 'edit', { file_path: 'src/a.js', old_string: 'a = 1', new_string: 'a = 2' }),
    result('e1', 'ok'),
  ])
  const index = historyIndex(rows, { limit: 20 })
  const read = index.find((row) => row.kind === 'read')
  const edit = index.find((row) => row.kind === 'edit')
  assert.equal(read.seq, 2, 'the read points at the result event, not the call')
  assert.equal(read.tool, 'read_history')
  assert.equal(edit.seq, 3, 'the edit keeps the call that holds old/new')
  assert.equal(edit.tool, 'read_history')
})

test('passage: a value-bearing fact outlives plain prose under the cap', () => {
  const ledger = [
    entry('fact', `src/store.js: TAX_RATE = 0.07 ${'x'.repeat(20)}`, 1),
    entry('fact', `src/report.js: a long contextual sentence ${'y'.repeat(20)}`, 2),
  ]
  const capped = capLedger(ledger, 200, { valueFirst: true })
  assert.equal(capped.entries.length, 1)
  assert.match(capped.entries[0].text, /TAX_RATE = 0.07/)
})

test('passage: trimming drops the index before the ledger, and keeps one entry', () => {
  const ledger = [entry('fact', 'x'.repeat(200), 1), entry('constraint', 'keep this', 2)]
  const index = [{ key: 'E1', label: `edit ${'y'.repeat(300)}`, kind: 'edit', terms: [], text: '', seq: 3 }]
  const text = renderPassage({ control: ['do it'], ledger, index, budget: 400 })
  assert.ok(!text.includes('Evidence index (fetch by key)'), 'index gave up its slot first')
  // ...and says so: a section the budget emptied must not vanish silently.
  assert.match(text, /Evidence index omitted: 1 sources archived by the budget/)
  assert.ok(text.includes('Constraint: keep this.'))
  const tiny = renderPassage({ control: [], ledger, budget: 10 })
  assert.equal(tiny, 'Ledger (current): Constraint: keep this. 1 more removed to fit the checkpoint budget.')
})

test('passage: the ledger keeps one entry even when the cap admits none', () => {
  const ledger = [entry('constraint', `keep this ${'z'.repeat(80)}`, 1), entry('fact', 'tail fact', 2)]
  const floored = capLedger(ledger, 10, { valueFirst: true })
  assert.equal(floored.entries.length, 1)
  // Ordering is recency plus a declared key, not a kind table: the newest
  // unkeyed entry keeps the floor slot.
  assert.match(floored.entries[0].text, /tail fact/)
  assert.equal(floored.omitted, 1)
  const unfloored = capLedger(ledger, 10, { valueFirst: true, floor: false })
  assert.equal(unfloored.entries.length, 0)
})

test('closure nudge: fires after four retrievals and stays one conditional line', () => {
  assert.equal(NUDGE_AFTER, 4)
  const text = nudgeText(4)
  assert.match(text, /已完成 4 次检索/)
  assert.match(text, /若上面的结果已包含回答所需依据/)
  assert.ok(!text.includes('\n'), 'one line: a multi-line note would read as evidence')
  assert.ok(!nudgeText(5).includes('4 次'), 'the count names the actual number of searches')
})

test('passage: an empty ledger is stated, not silently dropped from the structure', () => {
  const text = renderPassage({ control: ['do it'], ledger: [], budget: 4096 })
  assert.match(text, /Ledger \(current\): \(none extracted in this region\)\./)
})

test('passage: budget removal is disclosed separately from the byte cap', () => {
  const ledger = [
    entry('constraint', `first claim ${'a'.repeat(120)}`, 1),
    entry('fact', `second claim ${'b'.repeat(120)}`, 2),
    entry('fact', `third claim ${'c'.repeat(120)}`, 3),
  ]
  const text = renderPassage({
    control: [`control ${'d'.repeat(600)}`], ledger, ledgerMaxBytes: 500, budget: 700,
  })
  assert.match(text, /lower-priority ledger entries omitted by the byte cap/)
  assert.match(text, /more removed to fit the checkpoint budget/)
})

test('passage: cut quotes keep their original request numbers', () => {
  const text = renderPassage({
    control: ['b'.repeat(20), 'c'.repeat(20)], controlOffset: 1, numbered: true, ledger: [], budget: 4096,
  })
  assert.match(text, /2\. "b+/)
  assert.match(text, /3\. "c+/)
})

test('passage: an oversized earlier request is dropped whole, the newest stays', () => {
  const texts = ['a'.repeat(100), 'b'.repeat(5000), 'c'.repeat(50)]
  const windowed = windowControl(texts, 6000, { itemMaxBytes: 4000 })
  assert.deepEqual(windowed.texts, [texts[0], texts[2]])
  assert.deepEqual(windowed.indices, [0, 2])
  assert.equal(windowed.omitted, 1)
  // The per-item bound is independent of the total cap: with no total cap the
  // oversized earlier request is still dropped, while the newest is never cut.
  const uncapped = windowControl(texts, 0, { itemMaxBytes: 4000 })
  assert.deepEqual(uncapped.texts, [texts[0], texts[2]])
  assert.deepEqual(uncapped.indices, [0, 2])
  assert.equal(uncapped.omitted, 1)
  const newest = 'x'.repeat(5000)
  assert.deepEqual(windowControl([newest], 0, { itemMaxBytes: 4000 }).texts, [newest])
  const text = renderPassage({
    control: windowed.texts, controlNumbers: windowed.indices.map((index) => index + 1),
    numbered: true, ledger: [], budget: 4096,
  })
  assert.match(text, /1\. "a+/)
  assert.match(text, /3\. "c+/)
  assert.doesNotMatch(text, /2\. "b+/)
})

test('passage: a protected open request is kept by the per-item bound', () => {
  const texts = ['a'.repeat(100), 'b'.repeat(5000), 'c'.repeat(50)]
  const kept = windowControl(texts, 0, { itemMaxBytes: 4000, protected: new Set([1]) })
  assert.deepEqual(kept.texts, texts)
  assert.equal(kept.omitted, 0)
})

test('passage: an oversized old request lives as a preview with a read_history pointer', () => {
  const old = `${'A'.repeat(600)}TAIL`
  const out = previewLongControls([old, 'newest'], [111, 222], { maxBytes: 200, chars: 120 })
  assert.ok(out[0].length < old.length)
  assert.match(out[0], /full text read_history #111/)
  assert.ok(out[0].startsWith('A'))
  assert.ok(out[0].endsWith('TAIL'))
  assert.equal(out[1], 'newest')
  const protectedOut = previewLongControls([old, 'newest'], [111, 222], {
    maxBytes: 200, chars: 120, protectedIds: new Set([1]),
  })
  assert.equal(protectedOut[0], old)
})

test('passage: preview use is disclosed beside the requirement list', () => {
  const text = renderPassage({
    control: ['preview text'], numbered: true, controlPreviews: 1, budget: 4096,
  })
  assert.match(text, /1 oversized older requests are shown as previews with read_history pointers/)
})

test('passage: old control messages are omitted whole and the cut is disclosed', () => {
  const texts = ['a'.repeat(100), 'b'.repeat(100), 'c'.repeat(100)]
  assert.deepEqual(windowControl(texts, 0), { texts, indices: [0, 1, 2], omitted: 0 })
  const windowed = windowControl(texts, 220)
  assert.deepEqual(windowed.texts, [texts[1], texts[2]])
  assert.deepEqual(windowed.indices, [1, 2])
  assert.equal(windowed.omitted, 1)
  const text = renderPassage({ control: windowed.texts, controlOmitted: 1, budget: 4096 })
  assert.match(text, /^User requirements \(quoted verbatim from the session log; authoritative over the workspace\): "b+" "c+"/)
  assert.match(text, /1 earlier requests omitted; later instructions and the ledger carry their state\./)
})

test('passage: state and the working set precede the ranked ledger', () => {
  const text = renderPassage({
    control: ['add a flag'],
    ledger: [entry('decision', 'keep the flag.', 1)],
    stateBlock: '## Current state (model account; unverified)\n- Done: x',
    workingSet: '## Working set\n- src/report.js — edit #3: "y"',
    receipts: [{ path: 'src/report.js', edit: 3, check: 4, command: 'npm test', result: 'ok' }],
    budget: 4096,
  })
  const lines = text.split('\n\n').map((part) => part.split('\n')[0])
  assert.deepEqual(lines, [
    'User requirements (quoted verbatim from the session log; authoritative over the workspace): "add a flag".',
    '## Current state (model account; unverified)',
    '## Working set',
    'Ledger (current): Decision: keep the flag.',
    'Checks: check #4 (npm test → ok) covers src/report.js (edit #3).',
  ])
  assert.ok(text.indexOf('## Current state') < text.indexOf('## Working set'))
  assert.ok(text.indexOf('## Working set') < text.indexOf('Ledger (current)'))
})

test('passage: control quotes are deduplicated and always first', () => {
  const text = renderPassage({ control: ['add a flag', 'add a flag', 'run tests'], ledger: [], budget: 4096 })
  assert.equal(text, 'User requirements (quoted verbatim from the session log; authoritative over the workspace): "add a flag" "run tests".'
    + '\n\nLedger (current): (none extracted in this region).')
})

test('passage: numbered controls keep one entry per seq even when wording repeats', () => {
  const text = renderPassage({
    control: ['run npm test', 'run npm test', 'run npm test'],
    controlNumbers: [9, 14, 15],
    numbered: true,
    ledger: [],
    budget: 4096,
  })
  assert.match(text, /9\. "run npm test"/)
  assert.match(text, /14\. "run npm test"/)
  assert.match(text, /15\. "run npm test"/)
})

test('evidence index: one slot per kind survives before quotas fill', () => {
  const row = (position, blocks) => ({ seq: position, message: { role: 'assistant', content: blocks } })
  const rows = [
    row(1, [{ type: 'text', text: 'next: run npm test.' }]),
    row(2, [{ type: 'tool-call', id: 'c1', name: 'read', arguments: { path: 'src/report.js' } }]),
    row(3, [{ type: 'tool-call', id: 'c2', name: 'edit', arguments: { path: 'src/report.js', old_string: 'a', new_string: 'b' } }]),
    { seq: 4, message: { role: 'user', content: [{ type: 'tool-result', toolCallId: 'c2', content: [{ type: 'text', text: 'ok' }] }] } },
    row(5, [{ type: 'tool-call', id: 'c3', name: 'pwsh', arguments: { command: 'npm test' } }]),
    { seq: 6, message: { role: 'user', content: [{ type: 'tool-result', toolCallId: 'c3', content: [{ type: 'text', text: 'tests pass' }] }] } },
  ]
  const index = historyIndex(rows, { limit: 3 })
  // One slot per kind present survives even below the quota limit, exactly as
  // the reference fills its first pass. The edit's result is covered by its
  // call row, so it adds no generic output slot.
  assert.deepEqual(index.map((row) => row.kind).sort(), ['cmd', 'edit', 'note', 'read', 'test'])
  assert.ok(index.every((row) => /^E\d+$/.test(row.key)))
  assert.ok(index.every((row) => Number.isInteger(row.seq)))
  assert.equal(hardLimitIndex(index, 4).length, 4)
  assert.equal(hardLimitIndex(index, 0), index)
})

test('passage: the latest request is restated once when the quote list is long', () => {
  const controls = ['one', 'two', 'three', 'four', 'five']
  const text = renderPassage({ control: controls, latestControl: 'five', ledger: [], budget: 4096 })
  assert.ok(text.startsWith('Latest request: "five"'))
  assert.equal(text.split('"five"').length - 1, 2)
  const short = renderPassage({ control: ['one'], latestControl: 'one', ledger: [], budget: 4096 })
  assert.ok(!short.includes('Latest request'))
})

test('passage: compactLabels shortens static labels without changing the body', () => {
  const text = renderPassage({
    control: ['one', 'two', 'three', 'four', 'five'],
    latestControl: 'five',
    latestNumber: 5,
    numbered: true,
    compactLabels: true,
    ledger: [entry('fact', 'keep this', 1)],
    index: [{ key: 'E1', label: 'edit src/report.js', kind: 'edit', terms: [], text: '', seq: 2 }],
    budget: 4096,
  })
  assert.match(text, /^Latest \(u5\):/)
  assert.match(text, /User requirements \(verbatim; session log; authoritative over workspace\):/)
  assert.match(text, /Current ledger: Context: keep this/)
  assert.match(text, /Evidence index \(by key\): \[E1\]/)
})

test('passage: latestDedupe hides a Latest banner only when the text is already quoted', () => {
  const text = renderPassage({
    control: ['one', 'two', 'three', 'four', 'five'],
    latestControl: 'five',
    latestNumber: 5,
    latestDedupe: true,
    numbered: true,
    budget: 4096,
  })
  assert.doesNotMatch(text, /Latest(?: request)? \(u5\):/)
  assert.match(text, /5\. "five"/)
})

test('passage: compactNotes shortens archive notes while keeping counts and journal', () => {
  const text = renderPassage({
    ledger: [entry('fact', 'keep this', 1)],
    archived: 84,
    superseded: 11,
    compactNotes: true,
    budget: 4096,
  })
  assert.match(text, /84 older ledger entries archived outside current scope; older versions folded; sources in journal\./)
})

test('passage: recent changes follow the state block and precede checks', () => {
  const stateBlock = '## Current state (model account; unverified)\n## Next step\n## Open / Unknown\n- Unknown: x'
  const text = renderPassage({
    control: ['add a flag'],
    stateBlock,
    recent: '- src/format.js (edit #3, check #4): formatCents(cents)',
    receipts: [{ path: 'src/format.js', edit: 3, check: 4, command: 'npm test', result: 'ok' }],
    ledger: [],
    budget: 4096,
  })
  assert.ok(text.includes('## Recent changes\n- src/format.js (edit #3, check #4): formatCents(cents)'))
  assert.ok(text.indexOf('## Current state') < text.indexOf('## Recent changes'))
  assert.ok(text.indexOf('## Recent changes') < text.indexOf('Checks:'))
})

test('passage: omitted ledger entries keep a count, not a second total', () => {
  const ledger = [
    entry('constraint', 'keep this.', 1),
    entry('fact', 'config.json: timeoutMs = 180000', 2),
    entry('verification', 'markdown-split test: 6 pass / 0 fail', 3),
    entry('fact', 'src/report.js was edited at #12', 4),
    entry('fact', 'a plain observation', 5),
  ]
  const text = renderPassage({ ledger, ledgerMaxBytes: 1, budget: 4096 })
  assert.match(text, /4 lower-priority ledger entries omitted by the byte cap/)
  assert.doesNotMatch(text, /approx/)
})


test('checks: files sharing one check are grouped into one sentence', () => {
  const text = receiptsText([
    { path: 'a.js', edit: 10, check: 11, command: 'node --test', result: 'ok' },
    { path: 'b.js', edit: 12, check: 11, command: 'node --test', result: 'ok' },
    { path: 'c.js', edit: 13, check: null },
  ])
  assert.match(text, /check #11 \(node --test → ok\) covers a\.js \(edit #10\), b\.js \(edit #12\)\./)
  assert.match(text, /c\.js was edited at #13 and no later check covers it\./)
})

test('passage: only values a ledger row states are rendered, and as key pointers', () => {
  const ledger = [entry('fact', 'MAX_LINES = 24 caps the rows a bundle keeps', 1)]
  const values = [
    { key: 'V1', label: 'src/a.js: MAX_LINES = 24', text: 'MAX_LINES = 24', terms: [], seq: 7 },
    { key: 'V2', label: 'src/b.js: TIMEOUT = 900', text: 'TIMEOUT = 900', terms: [], seq: 9 },
  ]
  const text = renderPassage({ control: [], ledger, values, budget: 4096 })
  assert.match(text, /\[V1\] read_history #7/)
  assert.ok(!text.includes('[V2]'), 'an unreferenced value is not addressable')
  assert.match(text, /1 values not referenced by any relation archived/)
})

test('passage: preserve independent and same-population model-authored ratios verbatim', () => {
  for (const bullets of [true, false]) {
    const rows = [
      { id: 'a', key: 'alpha#passed', kind: 'fact', text: 'Alpha suite: 317/809 passed', sourceSeq: 1, order: 1 },
      { id: 'b', key: 'beta#scored', kind: 'fact', text: 'Beta suite: 769/809 direct questions scored', sourceSeq: 2, order: 2 },
      { id: 'c', key: 'beta#passed', kind: 'fact', text: 'Beta suite: 288/769/809 explicitly recorded', sourceSeq: 3, order: 3 },
      { id: 'd', key: 'gamma#passed', kind: 'fact', text: 'Gamma suite: 12/40 answered', sourceSeq: 4, order: 4 },
    ]
    const output = renderPassage({ ledger: rows, budget: 4096, bullets })
    for (const row of rows) assert.ok(output.includes(row.text))
    assert.doesNotMatch(output, /317\/769\/809/)
  }
})

test('passage: cap ranking computes a stable score once per active object', () => {
  const rows = [
    { id: 'a', key: 'a', kind: 'fact', text: 'value 2.5', order: 1 },
    { id: 'b', key: 'b', kind: 'fact', text: 'value 2.6', order: 2 },
    { id: 'c', key: '', kind: 'decision', text: 'ordinary', order: 3 },
    { id: 'd', status: 'superseded', key: 'd', text: 'old', order: 4 },
  ]
  let calls = 0
  const out = capLedger(rows, 150, { valueFirst: true, floor: false, scoreOf: () => { calls++; return 0 } })
  assert.equal(calls, 3)
  assert.deepEqual(out.entries.map(x => x.id), ['a', 'b'])
  calls = 0
  assert.equal(capLedger(rows, 0, { scoreOf: () => { calls++; return 0 } }).entries.length, 3)
  assert.equal(calls, 0)
})

test('passage: neither explicit three-part ratio nor same-suite counts are rewritten', () => {
  const rows = [
    { key: 'alpha#passed', text: 'Alpha suite 317/809 passed', kind: 'fact', sourceSeq: 1 },
    { key: 'alpha#scored', text: 'Alpha suite 769/809 direct questions scored', kind: 'fact', sourceSeq: 2 },
    { key: 'alpha#explicit', text: 'Alpha suite 317/769/809 explicitly recorded', kind: 'fact', sourceSeq: 3 },
  ]
  for (const bullets of [true, false]) {
    const text = renderPassage({ ledger: rows, budget: 4096, bullets })
    for (const row of rows) assert.ok(text.includes(row.text))
    assert.doesNotMatch(text, /317\/769\/769\/809/)
  }
})

test('passage: a fact entry points at the shadowed bytes that carry it', () => {
  const text = renderPassage({
    control: ['check the config'],
    ledger: [{ id: 'a', kind: 'fact', text: 'PORT=8443, MAX_RETRIES=5', status: 'active', sourceSeq: 2378, order: 1 }],
    budget: 4096,
  })
  assert.match(text, /PORT=8443, MAX_RETRIES=5 \(read_history #2378\)\./)
})

test('passage: source pointers are capped to the newest eight entries', () => {
  const ledger = Array.from({ length: 10 }, (_, index) => ({
    id: `e${index}`, kind: 'fact', text: `val${index} = ${index}`, status: 'active',
    sourceSeq: 100 + index, order: index,
  }))
  const text = renderPassage({ control: [], ledger, budget: 4096 })
  assert.equal((text.match(/read_history #/g) ?? []).length, 8)
  assert.doesNotMatch(text, /val0 = 0 \(read_evidence/)
  assert.doesNotMatch(text, /val1 = 1 \(read_evidence/)
  assert.match(text, /val9 = 9 \(read_history #109\)/)
})

test('passage: a stale anchor-missing marker never reaches the reader', () => {
  const text = renderPassage({
    control: [],
    ledger: [{ id: 'a', kind: 'fact', text: 'PORT=8443, MAX_RETRIES=5 [anchor missing]', status: 'active', order: 1 }],
    budget: 4096,
  })
  assert.doesNotMatch(text, /anchor missing/i)
  assert.match(text, /MAX_RETRIES=5\./)
})

test('budget retains longest fitting evidence prefix without mutating input', () => {
  const index = Object.freeze(Array.from({ length: 19 }, (_, seq) =>
    ({ key: 'E' + seq, label: '证据'.repeat(seq + 1), seq, text: 'ok' })))
  for (let i = 1; i < index.length; i++) {
    const expected = renderPassage({ index: index.slice(0, i), budget: 99999 })
    assert.equal(renderPassage({ index, budget: Buffer.byteLength(expected) }), expected)
  }
  assert.match(renderPassage({ index, budget: 1 }), /Evidence index omitted/)
})
