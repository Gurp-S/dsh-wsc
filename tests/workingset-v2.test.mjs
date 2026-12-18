import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWorkingSet, createWorkingSet } from '../lib/workingset-v2.js'

const call = (id, name, args) => ({ type: 'tool-call', id, name, arguments: JSON.stringify(args) })
const asst = (text, ...calls) => ({ role: 'assistant', content: [{ type: 'text', text }, ...calls] })
const result = (callId, body) => ({
  role: 'user',
  toolCallId: callId,
  content: [{ type: 'text', text: `<path>x</path>\n<content>\n${body}\n</content>` }],
})

const readThenEdit = (body = 'line one\nline two') => [
  asst('Checking the planner resolver.', call('c1', 'read', { path: 'src/planner.js' })),
  result('c1', body),
  asst('Rewriting the resolver.', call('c2', 'edit', { path: 'src/planner.js', old_string: 'line one', new_string: 'line 1' })),
]

test('an edited file is an address line: read, then the edit address', () => {
  const text = buildWorkingSet(readThenEdit()).join('\n')
  assert.equal(text, 'src/planner.js — read #0 · edit #2')
})

test('bodies and diffs are never carried', () => {
  const text = buildWorkingSet(readThenEdit()).join('\n')
  assert.doesNotMatch(text, /line two|line 1|edited #|body omitted|role/)
})

test('a read-only file carries its read address only', () => {
  const text = buildWorkingSet([
    ...readThenEdit(),
    asst('Reading config.', call('c9', 'read', { path: 'config.yml' })),
    result('c9', 'provider: test'),
  ]).join('\n')
  assert.doesNotMatch(text, /provider: test/)
  assert.match(text, /config\.yml — read #3/)
})

test('a written file carries its write address only', () => {
  const text = buildWorkingSet([
    asst('Writing the file.', call('w1', 'write', { path: 'src/new.js', content: 'export const x = 1' })),
  ]).join('\n')
  assert.equal(text, 'src/new.js — write #0')
  assert.doesNotMatch(text, /export const x/)
})

test('the role line is not carried, even after a later edit', () => {
  const text = buildWorkingSet([
    ...readThenEdit(),
    asst('Caching the resolver result.', call('c3', 'edit', { path: 'src/planner.js', old_string: 'line 1', new_string: 'line 1 cached' })),
  ]).join('\n')
  assert.equal(text, 'src/planner.js — read #0 · edit #2 · edit #3')
  assert.doesNotMatch(text, /role|Caching/)
})

test('a section re-parsed from a checkpoint keeps the file and its addresses', () => {
  const first = buildWorkingSet(readThenEdit()).join('\n')
  const again = buildWorkingSet([], { seed: `## Working set\n\n${first}\n` }).join('\n')
  assert.match(again, /src\/planner\.js — read #0/)
  assert.match(again, /edit #2/)
})

test('a re-read clears edits it already contains', () => {
  const tracker = createWorkingSet()
  tracker.apply(readThenEdit())
  tracker.apply([
    asst('Re-reading.', call('c3', 'read', { path: 'src/planner.js' })),
    result('c3', 'line 1\nline two'),
  ])
  assert.doesNotMatch(tracker.items().join('\n'), /edit #/)
})

test('the section never exceeds its ceiling and drops whole files', () => {
  const messages = []
  for (let i = 0; i < 6; i += 1) {
    messages.push(asst(`Reading file ${i}.`, call(`r${i}`, 'read', { path: `f${i}.js` })))
    messages.push(result(`r${i}`, 'x'.repeat(700)))
  }
  const items = buildWorkingSet(messages, { sectionCap: 1600 })
  assert.ok(items.join('\n').length <= 1600)
  assert.ok(items.length >= 1)
  assert.doesNotMatch(items.join('\n'), /…/)
})

test('a dsh spill read is never carried as a project file', () => {
  const spill = 'C:\\Users\\x\\AppData\\Local\\Temp\\dsh-spill-4KLVaC\\session-1\\f9a6-pwsh.txt'
  const text = buildWorkingSet([
    asst('Inspecting the spilled output.', call('c1', 'read', { file_path: spill })),
    result('c1', '1: father_id?: string | undefined;'),
    asst('Reading the planner.', call('c2', 'read', { path: 'src/planner.js' })),
    result('c2', 'line one'),
  ]).join('\n')
  assert.doesNotMatch(text, /dsh-spill|father_id/)
  assert.match(text, /src\/planner\.js/)
})

test('a spill entry in a carried section is dropped', () => {
  const spill = 'C:\\Users\\x\\AppData\\Local\\Temp\\dsh-spill-4KLVaC\\session-1\\f9a6-pwsh.txt'
  const seed = `## Working set\n${spill} — read #1\n1: father_id?: string | undefined;`
  assert.deepEqual(buildWorkingSet([], { seed }), [])
})

test('a file under the OS temp directory is not carried', () => {
  const temp = 'C:\\Users\\x\\AppData\\Local\\Temp\\notes.txt'
  const text = buildWorkingSet([
    asst('Reading a scratch note.', call('c1', 'read', { path: temp })),
    result('c1', 'scratch'),
    asst('Reading the planner.', call('c2', 'read', { path: 'src/planner.js' })),
    result('c2', 'line one'),
  ]).join('\n')
  assert.doesNotMatch(text, /notes\.txt|scratch/)
  assert.match(text, /src\/planner\.js/)
})
