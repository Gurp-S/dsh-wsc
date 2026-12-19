/**
 * Working set, second form.
 *
 * Measured on the fixture task, v1 was unstable: one run cost 153 K input
 * tokens, the next 440 K. The difference was not the amount of state carried
 * but two mechanical defects:
 *
 *   1. A stale entry dropped its body and kept only "body stale, edited at #n".
 *      The model then had no content to edit from and re-read the file, which
 *      is the very cost the section exists to remove. On the 440 K run, 109 of
 *      138 reads were repeats, and the degenerate sections shrank to 161 B.
 *   2. The section had no ceiling. Eight files at 1200 chars reached 5.3 KB,
 *      a fifth of the checkpoint, and squeezed `selected`.
 *
 * v2 keeps four facts per file and never withdraws the body:
 *
 *   path — read #12 · role: "…" · edited #18 (+12/−3): "…"
 *   <body>
 *
 * `role` is the model's own words at the moment it last touched the file —
 * read, write or edit — quoted verbatim, with its clock when that touch is
 * newer than the body. It is a statement about the past, so it cannot go
 * stale: it never claims the file still does that, only that the model then
 * thought so. The engine authors no guidance here — every line is a fact
 * about what happened.
 */

import { clamp, docClamp, escapeHeadings, isArtifactPath, isDocumentPath, lineCount, pathOf, safeParse, unwrapReadResult } from './workingset.js'
import { toolResultOf } from './projection.js'
import { indexToolReceipts } from './continuity-links.js'
import { runtimeObservations } from './verification.js'

const DEFAULT_CAP_CHARS = 700
const DEFAULT_MAX_FILES = 6
const DEFAULT_SECTION_CAP = 2500
const ROLE_CHARS = 120
const EDIT_EXCERPT = 160
const MAX_EDITS = 3
const SECTION_HEADING = '## Working set'

const ITEM_HEADER = /^(.+?) — (read|write|edit) #(\d+)(.*)$/
const ROLE = / · role(?: at #(\d+))?: ("(?:[^"\\]|\\.)*")/
const EDIT = / · edited #(\d+) \(\+(\d+)\/[\-−](\d+)\): ("(?:[^"\\]|\\.)*")/g

const parseJson = (text, fallback) => {
  try {
    return String(JSON.parse(text))
  } catch {
    return fallback
  }
}

/**
 * The model's own words at the moment it issued the read.
 *
 * Tool-call messages usually open with a line naming what the read is for
 * ("Checking how the planner resolves outputs"). Taking the first non-empty
 * line keeps the section thin and keeps the sentence attributable to the model.
 */
const roleOf = (message) => {
  const parts = (message.content ?? [])
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
  const line = parts
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text.length > 0)
  return line === undefined ? undefined : line.slice(0, ROLE_CHARS)
}

/**
 * Restore entries from the previous checkpoint's section.
 *
 * Reads both v2 headers and the v1 forms (`unchanged since`, `body stale`), so
 * a run that switches versions mid-session keeps every body it already had.
 *
 * @param {string} text prior checkpoint text.
 * @returns {Array<object>} entries in render order.
 */
function parseSection(text) {
  const at = text.indexOf(SECTION_HEADING)
  if (at === -1) return []
  const lines = text.slice(at).split('\n').slice(1)
  const entries = []
  let current
  for (const line of lines) {
    if (line.startsWith('## ')) break
    const header = ITEM_HEADER.exec(line)
    if (header !== null) {
      const [, path, kind, clock, rest] = header
      if (isArtifactPath(path)) {
        current = undefined
        continue
      }
      const entry = { path, snapshot: undefined, edits: [], role: undefined, clock: Number(clock), kind }
      const role = ROLE.exec(rest)
      if (role !== null) {
        entry.role = {
          text: parseJson(role[2], ''),
          clock: role[1] === undefined ? Number(clock) : Number(role[1]),
        }
      }
      EDIT.lastIndex = 0
      let edit = EDIT.exec(rest)
      while (edit !== null) {
        entry.edits.push({
          clock: Number(edit[1]),
          added: Number(edit[2]),
          removed: Number(edit[3]),
          newText: parseJson(edit[4], ''),
        })
        edit = EDIT.exec(rest)
      }
      if (entry.edits.length === 0) {
        // v1 stale form: the body was withheld, so there is nothing to restore.
        const edited = /edited at #(\d+)/.exec(rest)
        if (edited !== null) entry.edits.push({ clock: Number(edited[1]), added: 0, removed: 0, newText: '' })
      }
      // Address-only form: `· edit #N` keeps the edit addresses without a diff.
      for (const address of rest.matchAll(/· edit #(\d+)/g)) {
        const clock = Number(address[1])
        if (!entry.edits.some((edit) => edit.clock === clock)) {
          entry.edits.push({ clock, added: 0, removed: 0, newText: '' })
        }
      }
      entry.changed = kind === 'write' || entry.edits.length > 0
      if (rest.includes('unchanged since')) {
        entry.snapshot = { text: '', clock: Number(clock), kind, lines: 0 }
      } else if (!rest.includes('body stale')) {
        // v2 always renders the body, so the lines that follow belong to it.
        entry.snapshot = { text: '', clock: Number(clock), kind }
      }
      entries.push(entry)
      current = entry
      continue
    }
    if (current !== undefined && current.snapshot !== undefined) {
      current.snapshot.text += `${current.snapshot.text.length === 0 ? '' : '\n'}${line}`
    }
  }
  return entries
}

/**
 * @param {{ capChars?: number, maxFiles?: number, sectionCap?: number, seed?: string }} options
 * @returns {{ apply: (messages: ReadonlyArray<object>) => void, items: () => string[], size: () => number }}
 */
export function createWorkingSet(options = {}) {
  const capChars = options.capChars ?? DEFAULT_CAP_CHARS
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
  const sectionCap = options.sectionCap ?? DEFAULT_SECTION_CAP
  const bodyPolicy = options.bodies === 'edited' || options.bodies === 'current'
    ? options.bodies : 'all'
  // Experiment (default off): keep an edited file when the section cap forces
  // a drop, instead of always dropping the oldest touch.
  const protectEdited = options.protectEdited === true
  const pendingReads = new Map()
  const entries = new Map()
  let clock = 0

  const entryOf = (path, index) => {
    let entry = entries.get(path)
    if (entry === undefined) {
      entry = { path, snapshot: undefined, edits: [], role: undefined, lastTouch: index, changed: false }
      entries.set(path, entry)
    }
    entry.lastTouch = index
    return entry
  }

  if (typeof options.seed === 'string' && options.seed.length > 0) {
    for (const entry of parseSection(options.seed)) {
      entries.set(entry.path, { ...entry, lastTouch: entry.clock })
      clock = Math.max(clock, entry.clock + 1)
    }
  }

  const apply = (messages) => {
    for (const message of messages) {
      const index = clock
      clock += 1
      if (message.role === 'assistant') {
        for (const block of message.content ?? []) {
          if (block?.type !== 'tool-call') continue
          const args = safeParse(block.arguments)
          const path = pathOf(args)
          if (path === undefined || isArtifactPath(path)) continue
          if (block.name === 'read') {
            pendingReads.set(block.id, { path, index })
            const entry = entryOf(path, index)
            const role = roleOf(message)
            if (role !== undefined) entry.role = { text: role, clock: index }
          } else if (block.name === 'write') {
            const content = args.content ?? args.file_text ?? args.text
            const entry = entryOf(path, index)
            if (typeof content === 'string') {
              entry.snapshot = { text: content, clock: index, kind: 'write' }
              entry.edits = []
            }
            entry.changed = true
            const role = roleOf(message)
            if (role !== undefined) entry.role = { text: role, clock: index }
          } else if (block.name === 'edit') {
            const entry = entryOf(path, index)
            const newText = String(args.new_string ?? args.newText ?? '')
            const oldText = String(args.old_string ?? args.oldText ?? '')
            entry.edits.push({
              clock: index,
              added: newText.length === 0 ? 0 : lineCount(newText),
              removed: oldText.length === 0 ? 0 : lineCount(oldText),
              newText: newText.slice(0, EDIT_EXCERPT),
            })
            if (entry.edits.length > MAX_EDITS) entry.edits = entry.edits.slice(-MAX_EDITS)
            entry.changed = true
            const role = roleOf(message)
            if (role !== undefined) entry.role = { text: role, clock: index }
          }
        }
        continue
      }
      // A tool result is a user-role message carrying a `tool-result` block:
      // the call id and error flag live on that block and its body is a nested
      // `content` array. `textOf` reads message-level `text` blocks only, so
      // every read result came back empty and no snapshot was ever recorded.
      const result = toolResultOf(message)
      if (result === undefined) continue
      const read = pendingReads.get(result.callId)
      if (read === undefined) continue
      pendingReads.delete(result.callId)
      if (result.isError) continue
      const text = unwrapReadResult(result.text)
      if (text.trim().length === 0) continue
      const entry = entryOf(read.path, read.index)
      entry.snapshot = { text, clock: read.index, kind: 'read' }
      // A re-read at #index already contains every earlier edit.
      entry.edits = entry.edits.filter((edit) => edit.clock > read.index)
    }
  }

  const render = (entry) => {
    const { snapshot } = entry
    // Addresses only: the file is on disk and cheaper to re-read than to carry
    // here; old bodies, diffs and role text go stale the moment the file changes.
    const parts = [`${entry.path} — ${snapshot.kind} #${snapshot.clock}`]
    for (const edit of entry.edits) parts.push(` · edit #${edit.clock}`)
    return parts.join('')
  }

  const items = () => {
    let ordered = [...entries.values()]
      .filter((entry) => entry.snapshot !== undefined && !isArtifactPath(entry.path))
      .sort((left, right) => left.lastTouch - right.lastTouch)
      .slice(-maxFiles)
    let lines = ordered.map(render)
    // Drop whole entries from the oldest end rather than truncating a body: a
    // half body costs the same as a full one and teaches less. With
    // `protectEdited`, an unedited entry goes before an edited one.
    while (lines.length > 1 && lines.join('\n').length > sectionCap) {
      let drop = 0
      if (protectEdited) {
        const background = ordered.findIndex((entry) => entry.edits.length === 0)
        if (background !== -1) drop = background
      }
      ordered.splice(drop, 1)
      lines = ordered.map(render)
    }
    return lines
  }

  return { apply, items, size: () => entries.size }
}

/**
 * @param {ReadonlyArray<object>} messages replayed region messages, in order.
 * @param {{ capChars?: number, maxFiles?: number, sectionCap?: number, seed?: string }} options
 * @returns {string[]} one entry per file, oldest touch first.
 */
export function buildWorkingSet(messages, options = {}) {
  const tracker = createWorkingSet(options)
  tracker.apply(messages)
  return tracker.items()
}

/**
 * Build production v2 pointers from the selected event region, not from a
 * replay counter or a rendered seed. A pointer identifies the original host
 * receipt, not the current contents of the file or downstream verification.
 */
export function buildReceiptWorkingSet(rows, options = {}) {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
  const sectionCap = options.sectionCap ?? DEFAULT_SECTION_CAP
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1 ||
      !Number.isSafeInteger(sectionCap) || sectionCap < 1) return []

  const positiveSeq = (seq) => Number.isSafeInteger(seq) && seq > 0
  const counts = new Map()
  for (const { seq } of rows) counts.set(seq, (counts.get(seq) ?? 0) + 1)

  const observations = runtimeObservations(rows.map(({ message }) => message))
  const pairs = indexToolReceipts(rows, observations)
  if (pairs.size === 0) return []

  // A region-local id might be reused in an older, non-selected event. Check
  // the same original archive view used by read_history, never a pruned copy.
  let archivedPairs
  if (typeof options.history === 'function') {
    const targets = new Set(pairs.keys())
    const archive = options.history().filter(({ message }) => {
      if (message.role === 'assistant') return Array.isArray(message.content) &&
        message.content.some((block) => block?.type === 'tool-call' && targets.has(block.id))
      return targets.has(toolResultOf(message)?.callId)
    })
    archivedPairs = indexToolReceipts(archive, runtimeObservations(archive.map(({ message }) => message)))
  }

  const byFile = new Map()
  for (const { call, callEvent, receipt } of [...pairs.values()].sort((a, b) => a.receipt.seq - b.receipt.seq)) {
    if (!positiveSeq(callEvent.seq) || !positiveSeq(receipt.seq) ||
        counts.get(callEvent.seq) !== 1 || counts.get(receipt.seq) !== 1 ||
        !['read', 'write', 'edit'].includes(call.name)) continue
    if (archivedPairs !== undefined) {
      const original = archivedPairs.get(call.id)
      if (original?.callEvent.seq !== callEvent.seq || original.receipt.seq !== receipt.seq ||
          original.call.name !== call.name ||
          pathOf(original.call.args) !== pathOf(call.args)) continue
    }

    const message = receipt.message
    const block = Array.isArray(message.content)
      ? message.content.find((item) => item?.type === 'tool-result' && item.toolCallId === call.id)
      : undefined
    const flags = [message.isError, block?.isError]
    // Only use the host's explicit outcome. Text, a pending invocation, and a
    // different tool's passing check do not prove that this operation succeeded.
    if (flags.includes(true) || !flags.includes(false)) continue

    const path = pathOf(call.args)
    if (path === undefined || /[\r\n]/.test(path) || isArtifactPath(path)) continue
    let entry = byFile.get(path)
    if (entry === undefined) {
      entry = { path, snapshot: null, edits: [], lastTouch: 0 }
      byFile.set(path, entry)
    }
    const touch = { kind: call.name, seq: receipt.seq }
    entry.lastTouch = receipt.seq
    if (call.name === 'edit') {
      entry.edits.push(touch)
      if (entry.edits.length > MAX_EDITS) entry.edits.shift()
    } else {
      entry.snapshot = touch
      // A read or write cannot subsume an edit whose completion did not precede
      // that read/write invocation. Keep overlapping edits as separate receipts.
      entry.edits = entry.edits.filter((edit) => edit.seq >= callEvent.seq)
    }
  }

  const entries = [...byFile.values()]
    .sort((left, right) => left.lastTouch - right.lastTouch)
    .slice(-maxFiles)
  const render = ({ path, snapshot, edits }) => {
    const [first, ...rest] = snapshot === null ? edits : [snapshot, ...edits]
    return `${path} — ${first.kind} #${first.seq}${rest.map(({ kind, seq }) => ` · ${kind} #${seq}`).join('')}`
  }
  const selected = entries.map((entry) => ({ entry, line: render(entry) }))
  let chars = selected.reduce((sum, { line }) => sum + line.length + 1, -1)
  while (chars > sectionCap && selected.length > 0) {
    const disposable = options.protectEdited === true
      ? selected.findIndex(({ entry }) => entry.edits.length === 0) : -1
    const [dropped] = selected.splice(disposable < 0 ? 0 : disposable, 1)
    chars -= dropped.line.length + 1
  }
  return selected.map(({ line }) => line)
}
