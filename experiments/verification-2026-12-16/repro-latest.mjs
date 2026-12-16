// 单步复现 bugfix 的 latest 计算：模拟 replay.mjs 的 controlEntriesFromRows + userNumberMap
import { readFileSync } from 'node:fs'
import { zstdDecompressSync } from 'node:zlib'

const SESSION = 'C:/Users/Administrator/s_bugfix.zstd'
const JOURNAL = 'C:/Users/Administrator/.dsh/wsc/nosig/session-9b899ee2-b8e5-44ab-8790-57bd42c438ed.jsonl'

function eventMessage(event) {
  if (event.type === 'user/message') return event.data
  if (event.type === 'assistant/message') return event.data.message
  if (event.type === 'tool/result') return event.data.message
  if (event.type === 'developer/message') return event.data.message
  if (event.type === 'system/message') return event.data.message
  return undefined
}
const messageText = (message) => (message?.content ?? [])
  .filter((block) => block?.type === 'text').map((block) => block.text).join('\n').trim()
const toolResultOf = (message) => (message?.content ?? []).find((block) => block?.type === 'tool-result')

const lines = zstdDecompressSync(readFileSync(SESSION)).toString('utf8').split('\n').filter(Boolean)
const events = lines.map((l) => JSON.parse(l))
const summary = events.filter((e) => e.type === 'compaction/summary' && Array.isArray(e.data?.shadowedSeqs)).at(-1)
const region = summary.data.shadowedRange
const bySeq = new Map(events.map((e) => [e.seq, e]))
const rows = []
for (const seq of summary.data.shadowedSeqs) {
  const event = bySeq.get(seq)
  const message = event && eventMessage(event)
  if (message) rows.push({ seq, message })
}

// journal: 模拟 snapshotJournal（取 region.start 之后第一条 control/receipt/value 之前）
const journalOps = readFileSync(JOURNAL, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
const boundary = journalOps.findIndex((op) =>
  (op.op === 'control' && Number(op.seq) >= region.start) ||
  (op.op === 'receipt' && Number(op.receipt?.edit) >= region.start) ||
  (op.op === 'value' && Number(op.value?.seq) >= region.start))
const snap = journalOps.slice(0, boundary === -1 ? journalOps.length : boundary)
const journalControls = snap.filter((op) => op.op === 'control')
  .map((op) => ({ text: String(op.control?.text ?? op.text ?? '').trim(), seq: op.seq ?? null }))

console.log('=== journal snapshot controls:', journalControls.length, '===')

// controlEntriesFromRows
const entries = []
const byText = new Map()
const push = (text, seq) => {
  const value = String(text ?? '').trim()
  if (value === '') return
  const address = Number.isInteger(seq) ? seq : null
  if (byText.has(value)) {
    const entry = byText.get(value)
    if (entry.seq === null && address !== null) entry.seq = address
    return
  }
  const entry = { text: value, seq: address }
  byText.set(value, entry)
  entries.push(entry)
}
for (const c of journalControls) push(c.text, c.seq)
console.log('after journal controls:', entries.length)
rows.forEach((row, i) => {
  const m = row.message
  if (m?.role !== 'user') return
  if (m.source?.kind !== 'user') return
  if (toolResultOf(m) !== undefined) return
  const before = entries.length
  push(messageText(m), row.seq)
  if (entries.length > before) console.log(`  + new control #${entries.length} seq=${row.seq}: ${messageText(m).slice(0, 55)}`)
})
console.log('=== total controls:', entries.length, '===')

// userNumberMap
const numberMap = new Map(entries.map((e, i) => [e.text, i + 1]))
console.log('\n=== messages matched to numbers (iteration order = latest update) ===')
let latest = 0
const userMessages = rows.map((r) => r.message).filter((m) => m?.role !== 'system')
for (const message of userMessages) {
  if (message.role !== 'user' || message.source?.kind === 'goal') continue
  if (toolResultOf(message) !== undefined) continue
  const n = numberMap.get(messageText(message))
  if (n === undefined) continue
  latest = n
  console.log(`  -> u${n}  ${messageText(message).slice(0, 60)}`)
}
console.log('\n=== latest =', latest, '===')
console.log('=== control #9 text:', JSON.stringify(entries[8]?.text?.slice(0, 70)))
console.log('=== last control text:', JSON.stringify(entries.at(-1)?.text?.slice(0, 70)))
// 找出重复文本（同一文本出现多次 => byText 去重导致后出现的请求拿不到自己的编号）
const counts = {}
for (const e of entries) counts[e.text] = (counts[e.text] ?? 0) + 1
const dup = Object.entries(counts).filter(([, c]) => c > 1)
console.log('=== duplicate control texts in entries:', dup.length, '===')
const rawMsg = {}
for (const r of rows) {
  const m = r.message
  if (m?.role === 'user' && m.source?.kind === 'user' && toolResultOf(m) === undefined) {
    const t = messageText(m); rawMsg[t] = (rawMsg[t] ?? 0) + 1
  }
}
const dupMsg = Object.entries(rawMsg).filter(([, c]) => c > 1)
console.log('=== duplicate request texts among region messages:', dupMsg.length, '===')
for (const [t, c] of dupMsg) console.log(`  x${c}: ${t.slice(0, 60)}`)
