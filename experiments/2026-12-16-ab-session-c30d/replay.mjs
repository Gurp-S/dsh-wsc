/**
 * Replay the WSC compaction of session-c30d224c from its pre-compaction input.
 *
 * The session log is the authority: the last compaction/summary event names
 * the exact shadowedSeqs and shadowedRange that were sent to the extractor.
 * Messages are reconstructed from those events in surface order. The nosig
 * journal is snapshotted just before the compaction so the replay starts from
 * the same prior ledger.
 *
 * Usage:
 *   node experiments/2026-12-16-ab-session-c30d/replay.mjs --validate-only
 *   node experiments/2026-12-16-ab-session-c30d/replay.mjs --call
 *   node experiments/2026-12-16-ab-session-c30d/replay.mjs --answer <file>
 *
 * The API key is read from the local key file and never printed or written.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'

import { byteLength } from '../../lib/bytes.js'
import { checkpointBudget } from '../../lib/checkpoint-budget.js'
import { assertCheckpointState, renderCheckpointState } from '../../lib/checkpoint-state.js'
import {
  asCheckpointState, goalObjective, notTrackedRows, recentChanges, recentReceipts, receiptsFromRows,
  significantTerms,
} from '../../lib/state.js'
import { LedgerJournal, numberedSegment, runSinglePass } from '../../lib/nosig.js'
import { SINGLE_RETRY_CORRECTION } from '../../lib/single.js'
import { messageText as projectMessageText, toolResultOf } from '../../lib/projection.js'
import { regionValueRows, setWorkspaceRoot, termsOf } from '../../lib/values.js'
import { cleanEntryText, denoiseLedger } from '../../lib/ledger-denoise.js'
import { scopeLedger } from '../../lib/ledger-scope.js'
import { hardLimitIndex, historyIndex, indexSourceCount } from '../../lib/evidence-index.js'
import {
  indexText, renderPassage, previewLongControls, windowControl,
} from '../../lib/passage.js'
import { errorContextOf, errorPinOf } from '../../lib/error-pin.js'
import { planTextsOf, progressRows, renderProgress } from '../../lib/progress.js'
import { buildWorkingSet as buildWorkingSetV1 } from '../../lib/workingset.js'
import { buildWorkingSet as buildWorkingSetV2 } from '../../lib/workingset-v2.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const SESSION_ID = 'session-c30d224c-d564-4565-a6fc-3326b027100a'
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh')
const DEFAULTS = {
  session: join(DSH_HOME, 'sessions', '--C-gitlab-agent-bot--', SESSION_ID, 'session.v4.jsonl.zstd'),
  journal: join(DSH_HOME, 'wsc', 'nosig', `${SESSION_ID}.jsonl`),
  operations: join(DSH_HOME, 'wsc', 'operations', `${SESSION_ID}.jsonl`),
  profile: join(DSH_HOME, 'profiles', 'desktop', 'cordis.patch.yml'),
  keyFile: join(homedir(), 'Desktop', 'new_api_key.txt'),
  baseUrl: 'http://192.168.128.161:3000/v1/chat/completions',
  model: 'deepseek-flash',
  outDir: HERE,
}
const API_RETRY_DELAYS = [3000, 8000, 15000, 30000, 60000]

function camel(name) {
  return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
}

function parseArgs(argv) {
  const out = { ...DEFAULTS, call: false, validateOnly: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--validate-only') out.validateOnly = true
    else if (arg === '--call') out.call = true
    else if (arg === '--set') {
      const spec = argv[i + 1]
      if (spec === undefined) throw new Error('missing key=value for --set')
      i += 1
      const at = spec.indexOf('=')
      if (at <= 0) throw new Error(`--set expects key=value, got: ${spec}`)
      if (out.overrides === undefined) out.overrides = {}
      out.overrides[spec.slice(0, at)] = parseScalar(spec.slice(at + 1))
    }
    else if (arg.startsWith('--')) {
      const key = camel(arg.slice(2))
      const value = argv[i + 1]
      if (value === undefined) throw new Error(`missing value for ${arg}`)
      out[key] = value
      i += 1
    } else throw new Error(`unknown argument: ${arg}`)
  }
  return out
}

function loadEvents(file) {
  const raw = zstdDecompressSync(readFileSync(file)).toString('utf8')
  const lines = raw.split(/\r?\n/).filter((line) => line.trim() !== '')
  const header = JSON.parse(lines[0])
  const events = lines.slice(1).map((line) => JSON.parse(line))
  return { header, events, rawBytes: raw.length }
}

function eventMessage(event) {
  if (event.type === 'user/message') return event.data
  if (event.type === 'assistant/message') return event.data.message
  if (event.type === 'tool/result') return event.data.message
  if (event.type === 'developer/message') return event.data.message
  if (event.type === 'system/message') return event.data.message
  return undefined
}

function loadLastCompaction(events) {
  const summaries = events.filter((event) => event.type === 'compaction/summary' &&
    Array.isArray(event.data?.shadowedSeqs))
  if (summaries.length === 0) throw new Error('no compaction/summary with shadowedSeqs')
  return summaries[summaries.length - 1]
}

function reconstructInput(events, summary) {
  const bySeq = new Map(events.map((event) => [event.seq, event]))
  const rows = []
  const skipped = []
  for (const seq of summary.data.shadowedSeqs) {
    const event = bySeq.get(seq)
    if (event === undefined) {
      skipped.push({ seq, reason: 'missing event' })
      continue
    }
    const message = eventMessage(event)
    if (message === undefined) {
      skipped.push({ seq, reason: `unmapped event type ${event.type}` })
      continue
    }
    rows.push({ seq, message, eventType: event.type })
  }
  return { rows, skipped }
}

function snapshotJournal(ops, regionStart) {
  // `controlEntries` runs before extraction, so the first journal write of the
  // compaction is the first region control, value or receipt. Everything before
  // it is the prior journal state.
  const boundary = ops.findIndex((op) =>
    (op.op === 'control' && Number(op.seq) >= regionStart) ||
    (op.op === 'receipt' && Number(op.receipt?.edit) >= regionStart) ||
    (op.op === 'value' && Number(op.value?.seq) >= regionStart))
  const end = boundary === -1 ? ops.length : boundary
  return { ops: ops.slice(0, end), end }
}

function expectedSingleBytes(operationsFile) {
  const lines = readFileSync(operationsFile, 'utf8').split(/\r?\n/).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const row = JSON.parse(lines[i])
      const bytes = row?.package?.wsc?.telemetry?.nosig?.single?.bytes
      if (Number.isInteger(bytes)) return { bytes, throughSeq: row.package.throughSeq }
    } catch { /* try the next row */ }
  }
  return null
}

function controlEntriesFromRows(rows, journal) {
  const entries = []
  const byText = new Map()
  const bySeq = new Map()
  const push = (text, seq) => {
    const value = String(text ?? '').trim()
    if (value === '') return
    const address = Number.isInteger(seq) ? seq : null
    if (address !== null) {
      if (bySeq.has(address)) return
      const historical = byText.get(value)
      if (historical !== undefined && historical.seq === null) {
        historical.seq = address
        bySeq.set(address, historical)
        return
      }
      const entry = { text: value, seq: address }
      bySeq.set(address, entry)
      entries.push(entry)
      return
    }
    if (byText.has(value)) return
    const entry = { text: value, seq: null }
    byText.set(value, entry)
    entries.push(entry)
  }
  for (const text of journal?.controls ?? []) push(text, journal?.controlSeqs?.get(text))
  for (const row of rows) {
    const message = row.message
    if (message?.role !== 'user') continue
    const source = message.source?.kind
    if (source === 'goal') {
      const objective = goalObjective(projectMessageText(message))
      if (objective !== '') push(objective, row.seq)
      continue
    }
    if (source !== 'user') continue
    if (toolResultOf(message) !== undefined) continue
    push(projectMessageText(message), row.seq)
  }
  for (const entry of entries) journal?.addControl(entry.text, entry.seq)
  return entries
}

function userNumberMap(messages, controls, seqOf) {
  const byText = new Map()
  const bySeq = new Map()
  controls.forEach((entry, index) => {
    if (!byText.has(entry.text)) byText.set(entry.text, index + 1)
    if (Number.isInteger(entry.seq)) bySeq.set(entry.seq, index + 1)
  })
  const numbers = new Map()
  let latest = 0
  for (const message of messages) {
    if (message.role !== 'user' || message.source?.kind === 'goal') continue
    if (toolResultOf(message) !== undefined) continue
    const seq = typeof seqOf === 'function' ? seqOf(message) : undefined
    const number = Number.isInteger(seq) && bySeq.has(seq)
      ? bySeq.get(seq)
      : byText.get(projectMessageText(message).trim())
    if (number === undefined) continue
    numbers.set(message, number)
    latest = number
  }
  return { numbers, latest }
}

function parseScalar(raw) {
  const value = raw.trim()
  if (value === 'true') return true
  if (value === 'false') return false
  if (value === 'null' || value === '~') return null
  if (/^-?(?:\d+|\d*\.\d+)$/.test(value)) return Number(value)
  if ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))) return value.slice(1, -1)
  return value
}

function readProfileWscOptions(profile) {
  const lines = readFileSync(profile, 'utf8').split(/\r?\n/)
  const options = {}
  let inWsc = false
  let inConfig = false
  for (const line of lines) {
    if (/^\s*-\s+id:\s*wsc-config\s*$/.test(line)) {
      inWsc = true
      inConfig = false
      continue
    }
    if (!inWsc) continue
    if (/^\s*-\s+/.test(line)) break
    if (/^\s+config:\s*$/.test(line)) {
      inConfig = true
      continue
    }
    if (!inConfig) continue
    if (/^\s{0,2}\S/.test(line) && !/^\s*#/.test(line)) break
    const match = /^ {4}([A-Za-z0-9_]+):\s*(.*?)\s*$/.exec(line)
    if (match !== null) options[match[1]] = parseScalar(match[2])
  }
  return options
}

async function loadSettingsResolver() {
  const source = readFileSync(join(ROOT, 'index.js'), 'utf8')
  const start = source.indexOf('    const warnRatio = clamp(')
  const end = source.indexOf('\n    // The bundle ships')
  if (start < 0 || end < 0) throw new Error('cannot locate settings resolution in index.js')
  const body = source.slice(start, end).replace('this.value = Object.freeze({', 'return Object.freeze({')
  const payloadUrl = pathToFileURL(join(ROOT, 'lib', 'payload.js')).href
  const code = [
    `import { resolvePayloadPolicy } from ${JSON.stringify(payloadUrl)}`,
    'const clamp = (value, min, max, fallback) => typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback',
    'export function resolveWscSettings(options) {',
    body,
    '}',
  ].join('\n')
  const url = `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  const mod = await import(url)
  return mod.resolveWscSettings
}

const sleep = (ms) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms))

const normalizeQuote = (text) => String(text ?? '')
  .toLowerCase()
  .replace(/^headless\s+/, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()

// These two helpers are engine-local in engine.js. They are copied here so the
// offline assembly produces the same ledger/value views as the plugin.
const pruneQuotedRequirements = (entries, controls) => {
  const quoted = (controls ?? []).map(normalizeQuote).filter((text) => text.length >= 20)
  if (quoted.length === 0) return entries
  return entries.filter((entry) => {
    if (entry.kind !== 'requirement') return true
    const text = normalizeQuote(entry.text)
    return text.length < 20 || !quoted.some((quote) => quote.includes(text))
  })
}

const dedupeValues = (values, ledger) => {
  const ledgerText = (ledger ?? [])
    .map((entry) => cleanEntryText(entry.text).toLowerCase().replace(/\\/g, '/'))
  const seen = new Set()
  const kept = []
  const rows = [...(values ?? [])]
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]
    const text = cleanEntryText(row.text ?? row.label).toLowerCase().replace(/\\/g, '/')
    if (text === '' || seen.has(text)) continue
    if (text.length >= 8 && ledgerText.some((line) => line.includes(text))) continue
    seen.add(text)
    kept.push(row)
  }
  return kept.reverse()
}

const isCheckpointSource = (source) => source?.kind === 'compact-checkpoint'

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const outDir = resolve(args.outDir)
  mkdirSync(outDir, { recursive: true })

  const { header, events, rawBytes } = loadEvents(resolve(args.session))
  const summary = loadLastCompaction(events)
  const region = summary.data.shadowedRange
  const { rows, skipped } = reconstructInput(events, summary)
  const messages = rows.map((row) => row.message).filter((message) => message?.role !== 'system')

  const journalLines = readFileSync(resolve(args.journal), 'utf8').split(/\r?\n/).filter(Boolean)
  const journalOps = journalLines.map((line) => JSON.parse(line))
  const snapshot = snapshotJournal(journalOps, region.start)
  const runDir = mkdtempSync(join(tmpdir(), 'wsc-ab-'))
  const journalFile = join(runDir, 'journal.jsonl')
  writeFileSync(journalFile, `${snapshot.ops.map((op) => JSON.stringify(op)).join('\n')}\n`)
  const journal = new LedgerJournal(journalFile).load()
  const preJournal = {
    lines: snapshot.ops.length,
    controls: journal.controls.length,
    entries: journal.entries().length,
    receipts: journal.receipts.length,
    values: journal.values.length,
    order: journal.order,
  }

  const controls = controlEntriesFromRows(rows, journal)
  const seqByMessage = new Map(messages.map((message, index) => [message, rows[index].seq]))
  const seqByText = new Map()
  for (const row of rows) {
    const text = projectMessageText(row.message).trim()
    if (!seqByText.has(text)) seqByText.set(text, row.seq)
  }
  const seqOf = (message) => seqByMessage.get(message) ?? seqByText.get(projectMessageText(message).trim())
  const { numbers, latest } = userNumberMap(messages, controls, seqOf)
  const transcript = byteLength(numberedSegment(messages).text)
  const expected = expectedSingleBytes(resolve(args.operations))
  const report = {
    session: header.id,
    sessionFile: resolve(args.session),
    sessionRawBytes: rawBytes,
    events: events.length,
    compaction: {
      summarySeq: summary.seq,
      compactionId: summary.data.compactionId,
      shadowedRange: region,
      shadowedSeqs: summary.data.shadowedSeqs.length,
    },
    rows: rows.length,
    skipped,
    messageRoles: rows.reduce((counts, row) => {
      counts[row.message.role] = (counts[row.message.role] ?? 0) + 1
      return counts
    }, {}),
    journal: { pre: preJournal, boundary: snapshot.end, journalFile },
    controls: { count: controls.length, latest, seqs: controls.map((entry) => entry.seq) },
    userNumbers: { labelled: numbers.size, latest },
    transcript: {
      bytes: transcript,
      expectedBytes: expected?.bytes ?? null,
      matches: expected === null ? null : transcript === expected.bytes,
      labelledBytes: byteLength(numberedSegment(messages, { labelOf: (m) => numbers.get(m) }).text),
    },
    phases: {
      first: { seq: rows[0]?.seq, type: rows[0]?.eventType },
      last: { seq: rows.at(-1)?.seq, type: rows.at(-1)?.eventType },
    },
  }
  writeFileSync(join(outDir, 'input-validation.json'), `${JSON.stringify(report, null, 2)}\n`)
  console.log('input validation:')
  console.log(JSON.stringify({
    rows: report.rows,
    controls: report.controls.count,
    latest: report.controls.latest,
    transcriptBytes: report.transcript.bytes,
    expectedBytes: report.transcript.expectedBytes,
    matches: report.transcript.matches,
    journalPre: report.journal.pre,
  }, null, 2))
  if (report.transcript.matches === false) throw new Error('reconstructed transcript does not match telemetry')
  if (args.validateOnly) return

  if (rows.length !== messages.length) throw new Error('system messages present; seq mapping needs adjustment')
  // The original checkpoint normalized paths against the profile directory
  // (the desktop host's process cwd); match that so the A/B isolates the code
  // changes instead of comparing two path roots.
  const workspaceRoot = args.workspaceRoot ? resolve(args.workspaceRoot) : dirname(resolve(args.profile))
  setWorkspaceRoot(workspaceRoot)

  const readOptions = {
    ...readProfileWscOptions(resolve(args.profile)),
    ...(args.overrides ?? {}),
  }
  const resolveSettings = await loadSettingsResolver()
  const settings = resolveSettings(readOptions)
  writeFileSync(join(outDir, 'settings-used.json'), `${JSON.stringify({
    profile: resolve(args.profile),
    overrides: args.overrides ?? {},
    profileWscOptions: readOptions,
    settings,
  }, null, 2)}\n`)

  const apiAttempts = []
  let lastModelContent = null
  let lastModelReasoning = null
  const apiCall = async (blocks, budget, attemptLabel) => {
    const key = readFileSync(resolve(args.keyFile), 'utf8').trim()
    const body = {
      model: args.model,
      messages: [{ role: 'user', content: blocks.map((text) => ({ type: 'text', text })) }],
      max_tokens: budget?.maxTokens ?? settings.nosigSingleMaxTokens,
      stream: false,
    }
    for (let attempt = 0; attempt <= API_RETRY_DELAYS.length; attempt += 1) {
      const started = Date.now()
      let response
      try {
        response = await fetch(args.baseUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15 * 60 * 1000),
        })
      } catch (error) {
        apiAttempts.push({ label: attemptLabel, attempt, error: String(error?.message ?? error), ms: Date.now() - started })
        if (attempt === API_RETRY_DELAYS.length) throw error
        await sleep(API_RETRY_DELAYS[attempt])
        continue
      }
      const text = await response.text()
      const record = {
        label: attemptLabel,
        attempt,
        status: response.status,
        ms: Date.now() - started,
        responseBytes: byteLength(text),
      }
      if (!response.ok) {
        record.error = text.slice(0, 400)
        apiAttempts.push(record)
        if ((response.status === 429 || response.status >= 500) && attempt < API_RETRY_DELAYS.length) {
          const retryAfter = Number(response.headers.get('retry-after'))
          const wait = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(120000, retryAfter * 1000) : API_RETRY_DELAYS[attempt]
          await sleep(wait)
          continue
        }
        throw new Error(`API ${response.status}: ${text.slice(0, 300)}`)
      }
      let json
      try { json = JSON.parse(text) } catch {
        record.error = 'response is not JSON'
        apiAttempts.push(record)
        throw new Error('API response is not JSON')
      }
      const choice = json.choices?.[0]
      const content = choice?.message?.content
      record.finish = choice?.finish_reason
      record.usage = json.usage
      record.contentChars = typeof content === 'string' ? content.length : 0
      apiAttempts.push(record)
      if (typeof content !== 'string' || content.trim() === '') {
        throw new Error(`API returned empty content (finish=${record.finish ?? '?'})`)
      }
      const reasoning = choice?.message?.reasoning_content ?? choice?.message?.reasoning
      if (typeof reasoning === 'string' && reasoning.length > 0) {
        record.reasoningChars = reasoning.length
        lastModelReasoning = reasoning
      }
      lastModelContent = content
      // Per-attempt copies: a rejected attempt (not a JSON object) is overwritten
      // by the retry, and the failure cannot be diagnosed without its raw text.
      const attemptNo = apiAttempts.length
      writeFileSync(join(outDir, `model-answer-attempt-${attemptNo}.txt`), content)
      if (typeof reasoning === 'string' && reasoning.length > 0) {
        writeFileSync(join(outDir, `model-reasoning-attempt-${attemptNo}.txt`), reasoning)
      }
      return content
    }
    throw new Error('API retries exhausted')
  }

  let cachedAnswer = null
  let answerSource
  if (typeof args.answer === 'string') {
    cachedAnswer = readFileSync(resolve(args.answer), 'utf8')
    answerSource = resolve(args.answer)
  } else if (args.call) {
    answerSource = 'api'
  } else {
    throw new Error('pass --call or --answer <file> (or --validate-only)')
  }

  const extractionOptions = {
    mode: settings.nosigVerification,
    labelOf: (message) => numbers.get(message),
    seqOf,
    entries: settings.nosigEntryCap,
    revisions: settings.nosigRevisionCap,
    delta: settings.extractDelta === true,
    requireKey: settings.nosigKeyRequired === true,
    latestUser: latest,
    segmentDelayMs: settings.nosigSegmentDelayMs,
    wait: sleep,
    onProgress: () => {},
    controlCount: controls.length,
    relationsCap: settings.nosigSingleRelations,
    singleMaxTokens: settings.nosigSingleMaxTokens,
    evidence: settings.nosigSingleEvidence !== false,
    stateRows: settings.stateRows,
  }
  extractionOptions.callModel = cachedAnswer !== null
    ? async () => cachedAnswer
    : (numbered, prior, instruction, budget) =>
        apiCall([numbered.text, prior, instruction], budget, 'single')

  const priorLedgerIds = new Set(journal.entries().map((entry) => entry.id))
  let result = await runSinglePass(messages, journal, extractionOptions)
  if (cachedAnswer === null && !(result.usable > 0 && result.single)
      && result.gaps.some((gap) => gap.includes('not a JSON object'))) {
    const retry = await runSinglePass(messages, journal, { ...extractionOptions, correction: SINGLE_RETRY_CORRECTION })
    result = { ...retry, gaps: [...result.gaps, ...retry.gaps], shapeRetried: true }
  }
  writeFileSync(join(outDir, 'extraction-result.json'), `${JSON.stringify({
    answerSource,
    usable: result.usable ?? null,
    segments: result.segments ?? null,
    accepted: result.accepted ?? null,
    rejected: result.rejected ?? null,
    gaps: result.gaps ?? [],
    reasons: result.reasons ?? {},
    returnedRelationCount: result.relations?.length ?? null,
    apiAttempts,
  }, null, 2)}\n`)
  const rawAnswer = cachedAnswer ?? lastModelContent
  if (rawAnswer !== null) writeFileSync(join(outDir, 'model-answer.txt'), rawAnswer)
  if (lastModelReasoning !== null) writeFileSync(join(outDir, 'model-reasoning.txt'), lastModelReasoning)
  if (!(result.usable > 0 && result.single)) {
    throw new Error(`extraction failed: ${(result.gaps ?? []).join('; ') || 'no usable answer'}`)
  }
  const reduceResult = result.single

  const mechanical = receiptsFromRows(rows)
  const receiptRows = settings.receiptSeq === true
    ? mechanical.map((row) => ({ ...row, edit: row.editSeq ?? row.edit, check: row.checkSeq ?? row.check }))
    : mechanical
  journal.addValues(regionValueRows(rows))
  const denoise = settings.ledgerDenoise === true ? denoiseLedger(journal.entries()) : null
  const values = denoise === null ? journal.values : dedupeValues(journal.values, denoise.entries)
  let index = settings.evidenceIndexRows === 0
    ? []
    : historyIndex(rows, { limit: settings.evidenceIndexRows ?? 20 })
      .filter((row) => row.kind !== 'value')
  index = hardLimitIndex(index, 2)
  const allControls = controls.map((entry) => entry.text)
  const ledgerEntries = denoise === null
    ? journal.entries()
    : pruneQuotedRequirements(denoise.entries, allControls)
  if (settings.controlMode === 'command-state') throw new Error('replay harness does not implement command-state')
  const commandMode = false
  const scoped = true
    ? scopeLedger(ledgerEntries, { controls: allControls, scopeSeq: controls.at(-1)?.seq ?? 0 })
    : { active: ledgerEntries, archived: [] }
  const ledgerForPassage = scoped.active
  journal.addReceipts(receiptRows.map((row) => ({
    path: row.path, edit: row.edit, check: row.check, terms: termsOf(row.editText, 12),
  })))
  const receipts = recentReceipts(receiptRows)

  const workState = {
    done: reduceResult.done,
    open: reduceResult.open,
    next: reduceResult.next,
    unknown: [
      ...notTrackedRows(reduceResult.omitted, settings.stateRows),
      ...reduceResult.unknown,
    ],
  }
  const storedState = asCheckpointState(workState, { stateRows: settings.stateRows })
  const nextMark = storedState.next.length > 0
    ? ''
    : (reduceResult.nextState || 'unknown')
  const stateBlock = renderCheckpointState(storedState, nextMark)
  const stateReserve = byteLength(stateBlock)
  const ledgerReserve = settings.ledgerFloor === false
    ? 0
    : Math.min(settings.ledgerCapBytes ?? 0, 4000)
  const { sourceBytes, budget } = checkpointBudget(messages, { payload: settings.payload })
  if (settings.passageHead !== false) throw new Error('replay harness does not implement passageHead')
  const headMode = false
  const controlBudget = headMode
    ? 0
    : ((settings.controlMaxBytes ?? 0) > 0
        ? Math.max(1, Math.min(settings.controlMaxBytes, budget - stateReserve - ledgerReserve))
        : 0)
  const openIds = new Set(storedState.open
    .map((row) => /^req#(\d+)/.exec(String(row))?.[1])
    .filter((value) => value !== undefined)
    .map(Number))
  const displayedControls = previewLongControls(allControls, controls.map((entry) => entry.seq), {
    maxBytes: settings.controlPreviewMaxBytes ?? 0,
    chars: settings.controlPreviewChars ?? 300,
    protectedIds: openIds,
  })
  const windowed = windowControl(displayedControls, controlBudget, {
    itemMaxBytes: settings.controlItemMaxBytes ?? 0,
    protected: new Set([...openIds].map((id) => id - 1)),
  })
  const previewedControls = windowed.indices
    .reduce((count, indexValue) =>
      count + (displayedControls[indexValue] === allControls[indexValue] ? 0 : 1), 0)
  const control = windowed.texts
  const latestControlText = settings.passageLatest === false
    ? ''
    : (control.at(-1) ?? '')
  const shownSeqs = new Set([...index.map((row) => row.seq), ...values.map((row) => row.seq)])
  const dropped = Math.max(0, indexSourceCount(rows) - shownSeqs.size)

  let workingSetBlock = ''
  if (settings.workingset !== undefined) {
    const configured = typeof settings.workingset === 'object' ? settings.workingset : {}
    const seed = messages
      .filter((message) => isCheckpointSource(message.source))
      .map((message) => projectMessageText(message))
      .filter((text) => text !== '')
      .join('\n\n')
    const build = (configured.version ?? 1) >= 2 ? buildWorkingSetV2 : buildWorkingSetV1
    const options = { ...configured }
    const items = build(messages, seed === '' ? options : { ...options, seed })
    if (items.length > 0) workingSetBlock = `## Working set\n${items.join('\n')}`
  }
  const progressBlock = settings.progressBoard === true
    ? renderProgress(progressRows({
      planTexts: planTextsOf(rows),
      receipts: mechanical,
      state: workState,
    }))
    : ''
  if (settings.requirementBoard === true) throw new Error('replay harness does not implement requirementBoard')
  const board = ''
  const passage = renderPassage({
    rules: settings.closureRule === true ? (await import('../../lib/closure-rule.js')).CLOSURE_RULE : '',
    control,
    commandState: '',
    board,
    controlOmitted: windowed.omitted,
    headText: '',
    latestNumber: latest,
    controlNumbers: windowed.indices.map((indexValue) => indexValue + 1),
    controlPreviews: previewedControls,
    latestControl: latestControlText,
    relevanceTerms: significantTerms(latestControlText),
    ledger: ledgerForPassage,
    ledgerCurrentIds: new Set(ledgerForPassage
      .filter((entry) => !priorLedgerIds.has(entry.id)).map((entry) => entry.id)),
    ledgerMaxBytes: commandMode ? settings.nosigLedgerBytes : (settings.ledgerCapBytes ?? 0),
    ledgerFloor: settings.ledgerFloor !== false,
    archived: scoped.archived.length,
    stateBlock,
    progress: progressBlock,
    workingSet: workingSetBlock,
    numbered: denoise !== null,
    compactLabels: true,
    latestDedupe: true,
    compactNotes: true,
    bullets: denoise !== null,
    superseded: denoise?.superseded ?? 0,
    errorPin: denoise === null ? ''
      : errorPinOf(rows, { requireActionable: true }),
    omittedTopics: false,
    checkSummary: true,
    recent: settings.passageRecent === false ? '' : recentChanges(mechanical),
    receipts,
    index,
    indexCompact: true,
    indexLabelChars: settings.evidenceIndexLabelChars ?? 48,
    values: [],
    budget,
    dropped,
  })
  const gaps = result.gaps ?? []
  const degradedLines = gaps.filter((line) => /^(?:no provider\/model|journal:|region:)/.test(line))
  const gapText = degradedLines.length > 0
    ? `## Extraction gaps\n${degradedLines.map((line) => `- ${line}`).join('\n')}`
    : ''
  const body = passage !== '' ? passage : 'State: no verified work recorded in this region.'
  const withGaps = gapText === '' ? body : `${body}\n\n${gapText}`
  const text = gapText === '' || byteLength(withGaps) <= budget ? withGaps : body
  const summaryBlocks = [{ type: 'text', text }]
  assertCheckpointState({ summary: summaryBlocks, state: storedState, nextState: nextMark })

  const wrapper = [
    'This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.',
    '',
    '<compacted-summary>',
    text,
    '</compacted-summary>',
    '',
  ].join('\n')
  writeFileSync(join(outDir, 'new-checkpoint.md'), wrapper)
  writeFileSync(join(outDir, 'new-checkpoint-body.txt'), `${text}\n`)
  writeFileSync(join(outDir, 'new-state.json'), `${JSON.stringify(storedState, null, 2)}\n`)
  const finalReport = {
    session: header.id,
    compactionId: summary.data.compactionId,
    rows: rows.length,
    messages: messages.length,
    controls: controls.length,
    provider: 'new-api',
    model: args.model,
    answerSource,
    extraction: {
      usable: result.usable ?? null,
      segments: result.segments ?? null,
      accepted: result.accepted ?? null,
      rejected: result.rejected ?? null,
      gaps,
      reasons: result.reasons ?? {},
    },
    journal: {
      before: preJournal,
      after: {
        controls: journal.controls.length,
        entries: journal.entries().length,
        receipts: journal.receipts.length,
        values: journal.values.length,
        order: journal.order,
      },
      newEntries: journal.entries().length - preJournal.entries,
    },
    state: {
      nextMark,
      done: storedState.done.length,
      open: storedState.open.length,
      next: storedState.next.length,
      unknown: storedState.unknown.length,
      nextText: storedState.next,
      openText: storedState.open,
      unknownText: storedState.unknown,
    },
    checkpoint: {
      bytes: byteLength(text),
      wrapperBytes: byteLength(wrapper),
      sourceBytes,
      budget,
      sectionBytes: {
        state: stateReserve,
        progress: byteLength(progressBlock),
        workingSet: byteLength(workingSetBlock),
      index: byteLength(indexText(index, [], dropped, {
        compact: true,
        labelChars: settings.evidenceIndexLabelChars ?? 48,
      })),
      },
      control: {
        sourceBytes: allControls.reduce((sum, item) => sum + byteLength(item), 0),
        keptBytes: control.reduce((sum, item) => sum + byteLength(item), 0),
        omitted: windowed.omitted,
      },
      ledger: { active: ledgerForPassage.length, archived: scoped.archived.length, superseded: denoise?.superseded ?? 0 },
      workingSet: { enabled: settings.workingset !== undefined, bytes: byteLength(workingSetBlock) },
      progress: { bytes: byteLength(progressBlock) },
      droppedSources: dropped,
    },
    apiAttempts,
  }
  writeFileSync(join(outDir, 'telemetry.json'), `${JSON.stringify(finalReport, null, 2)}\n`)
  console.log('extraction and checkpoint generated:')
  console.log(JSON.stringify({
    checkpointBytes: byteLength(text),
    state: finalReport.state,
    extraction: finalReport.extraction,
    apiAttempts,
  }, null, 2))
}

main().catch((error) => {
  console.error(error?.stack ?? String(error))
  process.exitCode = 1
})
