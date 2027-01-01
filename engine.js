import {isObjectMode,readObjectSnapshot,prepareObjectTurn,applyObjectReply} from './lib/work-object-snapshot.js'
import {proveLateCheckpointRows} from './lib/checkpoint-chronology.js'
import { prepareToolDictionary } from './lib/writer-tool-dictionary.js'
import {writerTextBlocks,admitStaticRulesFirst} from './lib/writer-prefix.js'
import {prepareWriterCombo} from './lib/writer-combo-proof.js'
import { selectControlPresentation } from './lib/control-presentation-gate.js'
import { renderHostExecution } from './lib/host-execution.js'
import { prepareActionAuthorization } from './lib/action-epoch-v2.js'
import {resolveNosigRegion} from './lib/nosig-region-scope.js'
import { LifecycleContractError } from './lib/lifecycle-contract.js'
import { collectNosigControlEntries, validateControlHistory } from './lib/control-identity.js'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import { join } from 'node:path'
import { resolveHome } from './lib/home.js'
import { loadDshPackage } from './lib/resolve.js'
import { adjust, decide, thresholdPlan, usedPercent } from './lib/timing.js'
import { selectCompactableRange } from './lib/range.js'
import { admitCompaction } from './lib/admission.js'
import { buildCheckpoint, buildSelectiveCheckpoint, buildVerificationState, mandatoryLowerBound } from './lib/checkpoint.js'
import { byteLength } from './lib/bytes.js'
import { createDenoiseState, resetDenoiseState, runtimeDenoise } from './lib/denoise.js'
import {
  SELECTION_INSTRUCTION,
  SELECTION_INSTRUCTION_RANGES,
  STATE_INSTRUCTION,
  numberedTranscript,
  parseSelection,
  parseSelectionRanges,
} from './lib/selection.js'
import { messageText as projectMessageText, toolResultOf, toolResultSearch } from './lib/projection.js'
import { compactHistoryPage } from './lib/history-page-view.js'
import { canonicalJson, digest, loadEvidenceAt, loadHistoryMatchIndex, read as readEvidence, recordEvidence, recordHistoryIndex, sessionStore } from './lib/evidence.js'
import { eventAt, sessionEvents, historyQueryEvents, validateHistoryQueryOrder, validateHistoryQueryFilters, withinHistoryQueryBounds } from './lib/session.js'
import { originalReceiptEvents, readReceiptHistoryFromSession } from './lib/receipt-history.js'
import {
  assertCheckpointState, carryCheckpointState, checkpointStateFromSummary, mechanicalCheckpointState,
  preservePriorOpenScope, renderCheckpointState,
} from './lib/checkpoint-state.js'
import { sha256Hex } from './lib/excerpts.js'
import { confirm as confirmInstall, loadOperationAt, loadOperationForStart, recordOperation } from './lib/publication.js'
import { ResourceIO } from './lib/resources.js'
import { UnderstandingStore } from './lib/understanding.js'
import { currentEntries } from './lib/state-view.js'
import { stateDelta } from './lib/state-delta.js'
import { prepareContinuity } from './lib/continuity.js'
import { NUDGE_AFTER, nudgeText } from './lib/closure-rule.js'
import { regionRows, regionValueRows, setWorkspaceRoot, termsOf } from './lib/values.js'
import { errorContextOf, errorPinOf } from './lib/error-pin.js'
import { planTextsOf, progressRows, renderProgress } from './lib/progress.js'
import { applyModelNext } from './lib/next-model.js'
import { buildReduceInput, parseReduce, REDUCE_PROMPT } from './lib/reduce.js'
import { SINGLE_RETRY_CORRECTION } from './lib/single.js'
import { denoiseLedger } from './lib/ledger-denoise.js'
import {
  asCheckpointState, engineState, goalObjective, notTrackedRows, pathSegmentsOf, receiptsFromRows,
  recentChanges, recentReceipts, significantTerms,
} from './lib/state.js'
import { hardLimitIndex, historyIndex, droppedIndexSourceCount } from './lib/evidence-index.js'
import { renderPassage, windowControl, previewLongControls } from './lib/passage.js'
import { scopeLedger } from './lib/ledger-scope.js'
import { capacityWindow } from './lib/window.js'
import { requirementBoard, requirementBoardText } from './lib/requirement-board.js'
import { buildHead } from './lib/user-history.js'
import { classifyCommands, renderCommandState } from './lib/command-state.js'
import { buildWorkingSet } from './lib/workingset.js'
import { buildReceiptWorkingSet } from './lib/workingset-v2.js'
import { checkpointBudget,assertCheckpointCeiling } from './lib/checkpoint-budget.js'
import {
  LedgerJournal, runExtraction, runExtractionOnce, runSinglePass, segmentMessages, numberedSegment,
} from './lib/nosig.js'
import { Cooldown } from './lib/cooldown.js'
import { writeStatus } from './lib/status.js'

const { BasicCompactionEngine } = await loadDshPackage('@deepseek-ai/dsh-compaction-basic')
const { toolPairingBalancedBefore, isCompactCheckpointSource } = await loadDshPackage('@deepseek-ai/dsh-compaction')
const {
  BlockAssembler, LlmError, createUserMessage,
  CONTEXT_WINDOW_EXCEEDED_CODE, INVALID_CREDENTIAL_CODE, QUOTA_EXCEEDED_CODE,
  isContextWindowExceededError, isQuotaExceededError,
} = await loadDshPackage('@deepseek-ai/dsh-llm')

const TOOL_NAME = 'compact_context'
const MAX_SELECTION_TOKENS = 4096
// After a failed automatic compaction, automatic retries wait this long. A
// manual compact_context request is never held back.
const DECLINE_COOLDOWN_MS = 60_000

// A retry only helps when the same request can succeed a moment later. These
// provider outcomes cannot: they need a different request or configuration.
const PERMANENT_FINISH_CODES = new Set([
  'AUTH', 'AUTHENTICATION', 'INVALID_REQUEST', 'CONTENT_FILTER', 'ABORTED',
  'UNSUPPORTED_CONTENT', 'CONTEXT_LENGTH', 'CONTEXT_LENGTH_EXCEEDED',
  CONTEXT_WINDOW_EXCEEDED_CODE, QUOTA_EXCEEDED_CODE, INVALID_CREDENTIAL_CODE,
  'ACCOUNT_QUOTA',
])
const RETRYABLE_FINISH_CODES = new Set([
  'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE',
])
const PERMANENT_FAILURE_TEXT =
  /abort|cancel|context (?:length|window)|maximum context|too many (?:tokens|messages)|invalid[ _]request|content[ _]filter|unsupported|authentication|model not found/i

/** Token price of the prepared checkpoint, for the one-line UI status. */
function summaryTokens(meter, summary) {
  try {
    const content = Array.isArray(summary) ? summary : [{ type: 'text', text: String(summary ?? '') }]
    const tokens = meter?.estimateMessage?.({ role: 'user', content })
    return Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : undefined
  } catch {
    return undefined
  }
}

/** Provider-code classification first; the llm-owned classifiers when the
 * provider only supplies wording; status heuristics last. */
function retryableFinish(code, detail) {
  const key = String(code ?? '').trim().toUpperCase()
  if (PERMANENT_FINISH_CODES.has(key)) return false
  if (RETRYABLE_FINISH_CODES.has(key)) return true
  const text = `${key} ${detail ?? ''}`
  if (isContextWindowExceededError(text) || isQuotaExceededError(text)) return false
  if (PERMANENT_FAILURE_TEXT.test(text)) return false
  return !/\b(?:400|401|403|404|413|422)\b/.test(text)
}
// Largest numbered region sent to one extraction request. The whole region is
// the reference behaviour; past this bound a request cannot be read in one
// pass, so the engine segments instead of silently truncating.
const NOSIG_SINGLE_MAX_BYTES = 180000
const selectedRange = new AsyncLocalStorage()

/**
 * Why the selective path fell back, kept on the ledger row.
 *
 * Headless runs swallow `logger.warn`, so a silent degradation used to be
 * invisible. The row is the only place a later reader can tell "the model chose
 * nothing" from "the request never finished" from "the JSON did not parse".
 */
const FALLBACK = {
  noProvider: 'no-provider',
  requestError: 'request-error',
  unfinished: 'unfinished',
  emptyOutput: 'empty-output',
  unusable: 'unusable-selection',
  rejected: 'checkpoint-rejected',
}


/** Custom message source: a labelled notice, not a user prompt. */
const NOTICE_SOURCE = { kind: 'wsc-compaction', form: 'notice', summary: 'Context pressure' }

/**
 * One value per fact, newest wins; a fact the ledger already states is not
 * repeated in the value block.
 */
const normalizeQuote = (text) => String(text ?? '')
  .toLowerCase()
  .replace(/^headless\s+/, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()

/**
 * A requirement the verbatim quote block already states is not restated in
 * the ledger; the quote is the more precise copy.
 */
const pruneQuotedRequirements = (entries, controls) => {
  const quoted = (controls ?? []).map(normalizeQuote).filter((text) => text.length >= 20)
  if (quoted.length === 0) return entries
  return entries.filter((entry) => {
    if (entry.kind !== 'requirement') return true
    const text = normalizeQuote(entry.text)
    return text.length < 20 || !quoted.some((quote) => quote.includes(text))
  })
}


/**
 * The latest error in the region, pinned with its file:line when the result
 * carries one. Extraction used to paraphrase errors without the line number.
 */
const safeSessionId = (value) => String(value ?? 'session').replace(/[^A-Za-z0-9._-]/g, '_')

/**
 * Requests whose exact wording can still change the next action.
 *
 * A request that is open may be fifteen rounds old and still needs its own
 * words: "对所有修改点都执行修改" loses its scope the moment it is paraphrased.
 * Recency is not a proxy for activity.
 *
 * @param {{ open?: string[], unknown?: string[] }} state
 * @returns {Set<number>}
 */
const openRequestIds = (state) => {
  const ids = new Set()
  for (const row of [...(state?.open ?? []), ...(state?.unknown ?? [])]) {
    const match = /^req#(\d+)/.exec(String(row))
    if (match !== null) ids.add(Number(match[1]))
  }
  return ids
}

/**
 * Ledger source rows: one per session event, with every tool call it carried.
 *
 * The seq is the durable address, so expiry compares seqs and never a wall
 * clock. A row with no tool call is an observation, not a candidate anchor.
 *
 * @param {{ events: object[], deriveEventMessage: (event: object) => object }} session
 * @returns {object[]}
 */
function ledgerSources(session) {
  const rows = []
  for (const event of sessionEvents(session)) {
    let message
    try {
      message = session.deriveEventMessage(event)
    } catch {
      continue
    }
    if (message === null || message === undefined) continue
    const calls = []
    for (const block of message.content ?? []) {
      if (block?.type !== 'tool-call') continue
      let args = block.arguments
      if (typeof args === 'string') {
        try {
          args = JSON.parse(args)
        } catch {
          args = {}
        }
      }
      const path = args?.path ?? args?.file_path ?? args?.target_file ?? args?.notebook_path
      const command = args?.command ?? args?.cmd
      calls.push({ name: block.name, path: typeof path === 'string' ? path : null,
        command: typeof command === 'string' ? command : null })
    }
    rows.push({
      id: `seq:${event.seq}`,
      seq: event.seq,
      observedAt: null,
      kind: calls.length > 0 ? 'call' : 'message',
      calls,
    })
  }
  return rows
}

// A successful write ends the search phase for the step it completes.
const WRITE_TOOL = /^(?:write|edit|multi_edit|apply_patch|str_replace|create)/i

const TOOL_DESCRIPTION_BASE =
  'Requests compaction of earlier conversation history. Execution happens at the next model-request boundary, ' +
  'so this call returns accepted/pending rather than a finished checkpoint. No arguments.'

/**
 * Compaction's effect on file state, stated as a capability fact.
 *
 * The checkpoint carries a bounded set of files, so a model that expects every
 * file to survive mis-plans. Stating the bound here — where the model reads
 * what the tool does — is a fact about the tool's effect, not advice about
 * when to call it. Only v2 keeps bodies, so v1 and `off` say nothing.
 *
 * @param {object|undefined} settings resolved wsc settings.
 * @returns {string} tool description.
 */
const describeTool = (settings) => {
  const workingset = settings?.workingset
  if (workingset === undefined || workingset === null) return TOOL_DESCRIPTION_BASE
  if ((workingset.version ?? 1) < 2) return TOOL_DESCRIPTION_BASE
  const parts = []
  if (Number.isInteger(workingset.maxFiles)) parts.push(`at most ${workingset.maxFiles} files`)
  if (Number.isInteger(workingset.capChars)) parts.push(`${workingset.capChars} characters each`)
  if (Number.isInteger(workingset.sectionCap)) parts.push(`${workingset.sectionCap} characters total`)
  const bounds = parts.length === 0 ? '' : ` (${parts.join(', ')})`
  return (
    `${TOOL_DESCRIPTION_BASE} The checkpoint carries the file state of the most recently touched files${bounds}; ` +
    'files outside that set are not carried, and reading them again returns their current content.'
  )
}

/**
 * Compaction backend whose ordinary trigger belongs to the model.
 *
 * Pressure at the warning line only publishes a factual notice; the hard line
 * compacts without asking. A successful `compact_context` call records one
 * pending request that the next `agent/pre-step` executes.
 */
// DSH 0.4 introduces host-owned recent-dialogue quotation even on an explicitly
// selected compactRegion. WSC already owns the checkpoint and its kept tail.
// Apply the no-quote default only when the loaded host advertises the tested
// optional quote budget contract. Do not send new keys to older strict schemas.
const hostQuoteKeys = ['quoteTokens', 'quoteRatio', 'quoteBeforeSummary', 'includeFailedToolCalls', 'retainTail']
const hasHostQuotePolicy = policy => policy != null && hostQuoteKeys.some(key =>
  Object.hasOwn(policy, key) && policy[key] !== undefined)
function wscNativeConfig(config) {
  const options = { ...config, auto: false }
  const schema = BasicCompactionEngine.Config?.dict
  const cap = schema?.quoteTokens
  if (cap?.type !== 'number' || cap.meta?.min !== 0 || Object.hasOwn(cap.meta, 'default') ||
      schema.quoteRatio?.type !== 'number' || schema.quoteBeforeSummary?.type !== 'boolean' ||
      schema.includeFailedToolCalls?.type !== 'boolean' || schema.retainTail?.type !== 'boolean') return options
  // One explicitly selected quote policy (including per-model policies) is an
  // opt-out of the WSC default. Never change an explicit cap, ratio or form.
  if (hasHostQuotePolicy(config) ||
      (Array.isArray(config?.modelPolicies) && config.modelPolicies.some(hasHostQuotePolicy))) return options
  return { ...options, quoteTokens: 0 }
}

export default class WscCompactionEngine extends BasicCompactionEngine {
  static inject = [...BasicCompactionEngine.inject, 'tools', 'wscConfig']

  constructor(ctx, config = {}) {
    super(ctx, wscNativeConfig(config))
    this.pending = new WeakSet()
    this.manual = new WeakSet()
    this.manualLegacyBlocked = new WeakSet()
    this.notified = new WeakSet()
    this.thresholdWarned = new WeakSet()
    this.cooldown = new Cooldown()
    this.toolAgents = new WeakSet()
    this.denoiseState = new Map()
    this.writerToolDictionaries = new WeakMap()
    // Retrieval calls since this session's last compaction or last write. It
    // prices the closure nudge: the note is appended only after the model has
    // searched enough that another search is more likely a loop than an answer.
    this.retrievals = new Map()
    this.#install()
  }

  /**
   * Per-session compaction telemetry, consumed by the ledger row.
   *
   * `selection` and `control` are recorded by the builder that ran; the ledger
   * handler merges them into the durable row and drops the entry, so one row
   * says both how much of the task survived and why the selective path did or
   * did not produce the checkpoint.
   */
  #telemetry = new Map()

  #debugged = false

  /**
   * The resolved payload policy is logged once per engine instance.
   *
   * A flag that never reaches the live path behaves exactly like a flag that
   * does nothing, and the difference is invisible from the results. One log
   * line naming the values the builder actually received turns that into a
   * fact the run record can be checked against.
   */
  #policyEchoed = false

  // Cordis calls a service with a traced receiver, which has no JS private
  // brand. Use the instance only to look up private helpers and per-instance
  // data. Helpers doing any service lookup still run with the caller's this.
  static #owner(receiver) {
    return #policyEchoed in receiver ? receiver : receiver[Symbol.for('cordis.original')]
  }

  #echoPolicy(settings) {
    const owner = WscCompactionEngine.#owner(this)
    if (owner.#policyEchoed) return
    owner.#policyEchoed = true
    const p = settings.payload
    this.ctx.logger.info(
      `wsc policy: fraction=${p.sourceFraction} maxChars=${p.maxChars} quote=${p.quoteMaxChars} priorDepth=${p.priorEchoDepth} outputs=${p.outputsItems} outputsWeight=${p.outputsWeight} priorItemCap=${p.priorItemCap} workingset=${settings.workingset === undefined ? 'off' : `on(v${settings.workingset.version ?? 1},files=${settings.workingset.maxFiles},cap=${settings.workingset.capChars})`}`,
    )
  }

  #recordTelemetry(agent, patch) {
    const id = agent?.session?.id
    if (typeof id !== 'string') return
    const current = this.#telemetry.get(id) ?? {}
    // Merge in place: callers keep mutating the objects they handed over.
    Object.assign(current, patch)
    this.#telemetry.set(id, current)
  }

  /**
   * The ledger's current entries and the delta since the last installed
   * presentation. Read-only: the write edge is the confirmed install handler,
   * and a missing journal simply presents no working state.
   */
  #ledgerState(session) {
    const home = resolveHome()
    try {
      const store = new UnderstandingStore({ file: join(home, 'wsc', 'understanding', `${session.id}.jsonl`) })
      const records = store.all()
      if (records.length === 0) return null
      const sources = ledgerSources(session)
      const entries = currentEntries(records, sources)
      let previousRefs = []
      try {
        const saved = JSON.parse(readFileSync(join(home, 'wsc', 'state', `${safeSessionId(session.id)}.json`), 'utf8'))
        if (Array.isArray(saved?.presentedRefs)) previousRefs = saved.presentedRefs
      } catch {
        previousRefs = []
      }
      return { entries, changes: stateDelta(previousRefs, records, sources), refs: entries.map(entry => entry.ref) }
    } catch (error) {
      this.ctx.logger.warn(`wsc ledger state skipped: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  #install() {
    const ctx = this.ctx
    ctx.logger.info(`wsc home: ${resolveHome()}${process.env.DSH_HOME ? '' : ' (DSH_HOME unset)'}`)

    // The engine lives in the preset's isolated compaction group, whose scope is
    // a child of the agent. A tool registered here would be invisible to the
    // model, so register it on each agent's own scoped context instead.
    ctx.on('agent/created', ({ agent }) => {
      try {
        this.#ensureTool(agent)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        ctx.logger.warn(`wsc compaction tool registration skipped: ${message}`)
      }
    })

    ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
      try {
        this.#ensureTool(agent)
        await this.#consider(agent, signal)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        ctx.logger.warn(`wsc compaction skipped: ${message}`)
        process.stderr.write(`wsc compaction skipped: ${message}\n`)
      }
      return next()
    })

    this.#installDenoise()
    this.#installLedger()
  }

  /**
   * Side ledger for cost analysis: one JSONL row per durable compaction, read
   * from the committed summary event. It never writes session events.
   */
  #installLedger() {
    this.ctx.on('session/event', (session, event) => {
      if (event.type !== 'compaction/summary') return
      resetDenoiseState(this.denoiseState.get(session.id))
      this.retrievals.delete(session.id)
      try {
        const home = resolveHome()
        const dir = join(home, 'wsc')
        mkdirSync(dir, { recursive: true })
        const data = event.data
        const summaryChars = Array.isArray(data.summary)
          ? data.summary.reduce((total, block) => total + (block.type === 'text' ? block.text.length : 0), 0)
          : 0

        // Shadow mode still compacts through the shipped backend; the candidate
        // is built here, never installed, so the two checkpoints can be compared.
        const settings = this.ctx.get('wscConfig')?.value
        const shadow = settings?.mode === 'shadow'
        let candidate = null
        if (shadow) {
          const messages = []
          for (const seq of data.shadowedSeqs ?? []) {
            const sourceEvent = eventAt(session, seq)
            if (sourceEvent === undefined) continue
            const message = session.deriveEventMessage(sourceEvent)
            if (message !== null && message !== undefined) messages.push(message)
          }
          const built = buildCheckpoint(
            { messages },
            {
              isCheckpointSource: (source) =>
                source !== undefined && source !== null && isCompactCheckpointSource(source),
              denoise: settings.denoise === true,
              controlItemCap: settings.controlItemCap,
              payload: settings.payload,
              workingset: settings.workingset,
              outputs: settings.outputs,
            },
          )
          candidate = {
            bytes: byteLength(built.text),
            sourceBytes: built.sourceBytes,
            verification: (built.text.match(/verified after that change/g) ?? []).length,
          }
        }

        // A summary is only accepted when it is bound to a package this engine
        // issued: same session, provider, model and summary digest. Anything
        // else is an unknown install and is reported rather than recorded.
        const packageDigest = sha256Hex(canonicalJson(Array.isArray(data.summary) ? data.summary : []))
        const objectMode = isObjectMode(settings?.researchWorkState)
        const st = objectMode && Number.isSafeInteger(event.seq) && event.seq > 0 ? eventAt(session,event.seq-1) : null
        const operation = objectMode
          ? (st?.type === 'compaction/start' && st.seq === event.seq-1 && st.data?.compactionId === data.compactionId
              ? loadOperationForStart(home, session.id, packageDigest, st.seq, data.compactionId) : undefined)
          : loadOperationAt(home, session.id, packageDigest)
        const inMemory = this.#telemetry.get(session.id)
        if (inMemory !== undefined) this.#telemetry.delete(session.id)
        // A replayed event or a restarted engine has no in-memory telemetry;
        // the ready record persisted it against this exact summary digest.
        const telemetry = inMemory ?? operation?.package?.wsc?.telemetry

        const record = {
          kind: shadow ? 'shadow' : 'compaction',
          at: new Date().toISOString(),
          sessionId: session.id,
          compactionId: data.compactionId,
          provider: data.provider,
          model: data.model,
          shadowedNodes: Array.isArray(data.shadowedSeqs) ? data.shadowedSeqs.length : 0,
          shadowedTokens: data.shadowedTokenCount,
          summaryChars,
          ...(candidate === null
            ? {}
            : {
                candidateBytes: candidate.bytes,
                candidateSourceBytes: candidate.sourceBytes,
                candidateVerification: candidate.verification,
              }),
          ...(telemetry === undefined
            ? {}
            : {
                control: telemetry.control ?? null,
                selection: telemetry.selection ?? null,
                payload: telemetry.payload ?? null,
                timing: telemetry.timing ?? null,
                ...(telemetry.timing?.boundaryAlignment ? {committedBoundaryEnd:data.shadowedSeqs?.at(-1)??null}:{}),
                nosig: telemetry.nosig ?? null,
                extraction: telemetry.nosig?.usage ?? null,
              }),
          usage: data.usage ?? null,
        }

        // Export the shadowed observations before anything is confirmed: the
        // bytes are fixed now, so a later read can prove it returns what was
        // hidden rather than whatever the log holds at that moment.
        // A failed export is reported and leaves no locators behind.
        let locators = {}
        // One pass over the shadowed region: derive, canonical form, digest,
        // byte count and projected text are computed once here and reused by
        // the evidence/history index writes below. writeOnce already proves
        // an existing file byte-equal (or fails), so re-reading every file to
        // re-hash it would only repeat work this loop just did.
        const shadowed = []
        try {
          const io = new ResourceIO()
          const sequences = data.shadowedSeqs ?? []
          if (sequences.length === 0) throw new Error('wsc: evidence_sources_missing')
          for (const seq of sequences) {
            const sourceEvent = eventAt(session, seq)
            if (sourceEvent === undefined) throw new Error('wsc: evidence_source_missing')
            const message = session.deriveEventMessage(sourceEvent)
            if (message === null || message === undefined) throw new Error('wsc: evidence_message_missing')
            const canonical = canonicalJson(message)
            const payload = Buffer.from(canonical)
            const sha256 = sha256Hex(canonical)
            const file = join(dir, 'evidence', session.id, `${seq}.json`)
            io.writeOnce(file, payload)
            locators[seq] = { file_path: file, sha256 }
            shadowed.push({ seq, digest: sha256, bytes: payload.length, text: projectMessageText(message) })
          }
        } catch (error) {
          locators = {}
          record.evidenceExport = 'failed'
          this.ctx.logger.warn(`wsc evidence export: ${error.message}`)
        }
        let installed = false
        if (operation === undefined) {
          this.ctx.logger.warn(`wsc install: unknown_install ${packageDigest}`)
        } else if (Object.keys(locators).length === 0) {
          recordOperation(home, session.id, {
            id: operation.id, package: operation.package, state: 'recovery_required', at: new Date().toISOString(),
            reason: 'evidence_unavailable',
          })
        } else {
          try {
            const state = operation.package?.stateDigest === undefined ? null : checkpointStateFromSummary(data.summary)
            const done = confirmInstall(operation, {
              operationId: operation.id,
              packageDigest,
              sessionId: session.id,
              provider: data.provider,
              model: data.model,
              installedThrough: operation.package?.throughSeq,
              ...(state ? { stateDigest: digest(state) } : {}),
              receiver: 'session-log',
              evidenceAccessible: true,
            })
            recordOperation(home, session.id, {
              id: done.id,
              state: done.state,
              at: new Date().toISOString(),
              package: done.package,
              receipt: done.receipt,
              ...(Object.keys(locators).length === 0 ? {} : { evidence: locators }),
            })
            installed = true
          } catch (error) {
            this.ctx.logger.warn(`wsc install: ${error.message}`)
          }
        }

        // The shadowed observations become evidence: each digest is fixed at the
        // moment of shadowing, so a later read can prove it returns the bytes
        // that were hidden rather than whatever the log holds now. Evidence is
        // only recorded for a confirmed install.
        if (installed) {
          try {
            recordEvidence(
              home,
              session.id,
              shadowed.map(({ seq, digest: sha256, bytes }) => ({ seq, digest: sha256, bytes })),
            )
            recordHistoryIndex(
              home,
              session.id,
              shadowed.map(({ seq, text }) => ({ seq, text })),
            )
          } catch (error) {
            // The checkpoint is already confirmed; an index write failure is a
            // diagnostic, not a reason to lose billing, state or judgments.
            record.evidenceIndex = 'failed'
            this.ctx.logger.warn(`wsc evidence index skipped: ${error.message}`)
          }
        }

        // Model-authored judgments become durable records, outside the
        // checkpoint text: each one keeps the refs it cited and the range it
        // was written for, and a later revision is a compare-and-swap.
        const judgments = operation?.package?.judgments
        if (installed && Array.isArray(judgments) && judgments.length > 0) {
          try {
            const store = new UnderstandingStore({
              file: join(dir, 'understanding', `${session.id}.jsonl`),
            })
            // A replayed install must not turn one judgment into two revisions.
            const seen = new Set(
              store.all().map((record) => `${record.text}\u0000${JSON.stringify(record.scope)}`),
            )
            // H2: the durable source pointer is the shadowed region itself; a
            // later write/edit to a cited path is newer than this seq.
            const durable = (data.shadowedSeqs ?? []).map((seq) => `seq:${seq}`)
            for (const judgment of judgments) {
              if (typeof judgment?.text !== 'string' || judgment.text.trim() === '') continue
              const scope = { session: session.id, shadowedSeqs: data.shadowedSeqs ?? [] }
              if (seen.has(`${judgment.text}\u0000${JSON.stringify(scope)}`)) continue
              store.write(
                {
                  text: judgment.text,
                  kind: 'judgment',
                  sources: durable.length > 0
                    ? durable
                    : (Array.isArray(judgment.sources) ? judgment.sources : []),
                  scope,
                },
                { producer: 'selection' },
              )
            }
          } catch (error) {
            this.ctx.logger.warn(`wsc understanding skipped: ${error.message}`)
          }
        }

        // H3 baseline: the refs this checkpoint presented become the delta
        // baseline for the next one, measured against what the model saw.
        // nosig has no selective ledger refs, but its mechanical state is a
        // handoff artifact too; persist it beside the selective baseline.
        const presentedRefs = telemetry?.ledger?.refs
        const stateSnapshot = telemetry?.stateSnapshot
        if (installed && (Array.isArray(presentedRefs) || stateSnapshot !== undefined)) {
          try {
            const file = join(dir, 'state', `${safeSessionId(session.id)}.json`)
            // A session can switch strategies; keep the selective baseline
            // when a nosig snapshot has no refs, and vice versa.
            let previous = {}
            try { previous = JSON.parse(readFileSync(file, 'utf8')) } catch { previous = {} }
            const next = {
              ...(Array.isArray(presentedRefs) ? { presentedRefs } : {}),
              ...(stateSnapshot === undefined
                ? {}
                : {
                    strategy: telemetry?.strategy ?? settings?.strategy ?? 'nosig',
                    throughSeq: Number.isInteger(telemetry?.throughSeq)
                      ? telemetry.throughSeq
                      : (data.shadowedRange?.end ?? null),
                    at: record.at,
                    state: stateSnapshot,
                  }),
            }
            mkdirSync(join(dir, 'state'), { recursive: true })
            writeFileSync(file, JSON.stringify({ ...previous, ...next }))
          } catch (error) {
            this.ctx.logger.warn(`wsc state baseline skipped: ${error.message}`)
          }
        }

        appendFileSync(join(dir, 'compactions.jsonl'), `${JSON.stringify(record)}\n`, 'utf8')
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.ctx.logger.warn(`wsc ledger skipped: ${message}`)
      }
    })
  }

  /**
   * Runtime denoise: rewrite one tool result before it enters request history,
   * keeping the original retrievable through the spill store. Fail-open: a
   * missing backend or a storage error keeps the raw result inline.
   */
  #installDenoise() {
    const ctx = this.ctx

    ctx.on('tools/post-execute', async (exec, result, next) => {
      const decision = await next()
      try {
        // A successful write is the closure signal: the next retrieval starts a
        // new count, so the nudge cannot nag across a finished step.
        if (decision.kind === 'accept' && WRITE_TOOL.test(exec.name ?? '')) {
          this.retrievals.delete(exec.agent?.session?.id)
        }
      } catch (error) {
        ctx.logger.warn(`wsc retrieval reset skipped: ${error.message}`)
      }
      try {
        if (decision.kind !== 'accept' || result.isError === true) return decision
        const settings = ctx.get('wscConfig')?.value
        if (settings?.denoise !== true) return decision
        const agent = exec.agent
        if (agent === undefined) return decision
        const sessionId = agent.session?.id
        if (typeof sessionId !== 'string') return decision

        const content = decision.content ?? result.content
        const textBlocks = content.filter((block) => block.type === 'text')
        if (textBlocks.length === 0) return decision
        const text = textBlocks.map((block) => block.text).join('\n')
        // Below this the rewrite costs more than it saves; above the ceiling the
        // result is spilling anyway, so a known log family can still compress it.
        if (text.length < 1200 || text.length > 200_000) return decision

        let state = this.denoiseState.get(sessionId)
        if (state === undefined) {
          state = createDenoiseState()
          this.denoiseState.set(sessionId, state)
        }

        const outcome = runtimeDenoise(text, {
          toolName: exec.name,
          callId: exec.callId,
          args: exec.arguments,
          state,
        })
        if (outcome === null) return decision

        const pointer = await this.#spillOriginal(exec, text, outcome.rules)
        if (pointer === undefined) return decision

        return {
          ...decision,
          content: [
            { type: 'text', text: outcome.text + pointer },
            ...content.filter((block) => block.type !== 'text'),
          ],
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        ctx.logger.warn(`wsc denoise skipped: ${message}`)
        return decision
      }
    })
  }

  async #spillOriginal(exec, text, rules) {
    const spillStore = this.ctx.get('spillStore')
    if (spillStore === undefined) return undefined
    const sessionId = exec.agent?.session?.header?.id
    if (sessionId === undefined) return undefined
    try {
      const ref = await spillStore.saveText({
        owner: { sessionId },
        source: { kind: 'tool', toolName: exec.name, callId: exec.callId, label: 'result' },
        suggestedName: `${exec.name}.txt`,
        content: text,
      })
      const bytes = Buffer.byteLength(text, 'utf8')
      return `\n\n[denoise: ${rules.join(', ')}; original ${bytes} bytes at ${ref.locator}. ${ref.retrievalHint}]`
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.ctx.logger.warn(`wsc denoise could not preserve the original: ${message}`)
      return undefined
    }
  }

  #ensureTool(agent) {
    if (this.toolAgents.has(agent)) return
    this.toolAgents.add(agent)
    agent.ctx.tools.register({
      name: TOOL_NAME,
      description: describeTool(this.ctx.get('wscConfig')?.value),
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { status: { type: 'string' } },
          required: ['status'],
        },
        render: (_args, value) => [
          {
            type: 'text',
            text: String((value && value.status) ?? 'compaction_request=accepted; execution=pending'),
          },
        ],
      },
      execute: async (_args, exec) => {
        if (exec.agent === undefined) throw new Error('compact_context requires an agent Session')
        this.pending.add(exec.agent.session)
        return { status: 'compaction_request=accepted; execution=pending' }
      },
    })

    if (this.ctx.get('wscConfig')?.value?.evidenceTool === false) return

    const receiptHistory = this.ctx.get('wscConfig')?.value?.continuityReceipts === true
    // Closure nudge: after enough searches in the same epoch, every retrieval
    // return ends with a conditional write-first reminder. It is guidance, not
    // content, so the exact bytes above stay untouched and the note is clearly
    // outside them.
    const closureNote = (sessionId) => {
      if (this.ctx.get('wscConfig')?.value?.closureNudge === false) return ''
      const count = (this.retrievals.get(sessionId) ?? 0) + 1
      this.retrievals.set(sessionId, count)
      return count >= NUDGE_AFTER ? `\n\n${nudgeText(count)}` : ''
    }
    const readEvidencePage = (session, seq, args, explicitPage = false) => {
      let result
      try {
        const index = loadEvidenceAt(resolveHome(), session.id, seq)
        // Canonical evidence read consumes only the payload/digest; do not
        // create a second, unused full-text projection of the same event.
        const { store, access } = sessionStore(session, index)
        result = readEvidence(store, access, seq, { offset: args?.offset, limit: args?.limit })
      } catch (error) {
        // Ordinary history lookups retain the preview fallback. A caller
        // explicitly asking for an exact byte range must receive an error.
        if (explicitPage) throw error
        return null
      }
      const body = String(result.content ?? '')
      const bounds = result.complete
        ? ''
        : `\n[bytes ${result.offset}-${result.offset + result.length} of ${result.total_bytes}]`
      const end = result.offset + result.length
      const adjusted = explicitPage && args.limit !== undefined && result.length < args.limit && end < result.total_bytes
        ? `\n[next_offset=${end} (UTF-8 boundary)]` : ''
      return {result, text: `\n${body}${bounds}${adjusted}` +
        `\n[read_sha256=${result.read_sha256}; object_sha256=${result.object_sha256}]`}
    }

    agent.ctx.tools.register({
      name: 'read_history',
      description:
        'Read earlier conversation events that were compacted away. Use seq to read one event by sequence number, ' +
        'or query to find literal text across the session history. Optional order=latest returns newest literal matches first; omit for existing order. Read-only. ' +
        'The session log is the authoritative record of past user instructions and tool outputs: when it conflicts ' +
        'with the current workspace, report the conflict instead of assuming the workspace is correct. ' +
        'When seq addresses a shadowed observation, the read also returns its canonical bytes and integrity hashes; ' +
        'offset and limit are bytes.' +
        (receiptHistory ? ' receipt_seq returns a paired original tool invocation and result; receipt_query is a literal match in that result.' : ''),
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          seq: { type: 'integer', description: 'Exact event sequence number to read.' },
          query: { type: 'string', description: 'Literal text to find in earlier events.' },
          order: { type: 'string', enum: ['latest'], description: 'Optional query ordering: newest matching event first. Omit for the existing order.' },
          scope: { type: 'string', enum: ['tool'], description: 'Optional literal query restricted to original tool-result bodies (including errors). Omit for the existing scope.' },
          beforeSeq: { type: 'integer', description: 'Optional exclusive upper event sequence bound for query paging.' },
          afterSeq: { type: 'integer', description: 'Optional exclusive lower event sequence bound for query paging.' },
          offset: { type: 'integer', description: 'Byte offset of the first byte to return for a shadowed observation.' },
          limit: { type: 'integer', description: 'Maximum number of bytes to return for a shadowed observation.' },
          ...(receiptHistory ? {
            receipt_seq: { type: 'integer', description: 'Original tool receipt sequence number.' },
            receipt_query: { type: 'string', description: 'Optional case-sensitive literal within the original receipt body.' },
          } : {}),
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { text: { type: 'string' }, matches: { type: 'integer' } },
          required: ['text', 'matches'],
        },
        render: (_args, value) => [{ type: 'text', text: String((value && value.text) ?? '') }],
      },
      execute: async (args, exec) => {
        if (exec.agent === undefined) throw new Error('read_history requires an agent Session')
        const session = exec.agent.session
        const explicitPage = args?.offset !== undefined || args?.limit !== undefined
        if (explicitPage) {
          if (!Number.isSafeInteger(args.seq) || args.seq < 0 ||
              (args.offset !== undefined && (!Number.isSafeInteger(args.offset) || args.offset < 0)) ||
              (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || args.limit < 1)) ||
              Object.keys(args).some(key => !['seq', 'offset', 'limit'].includes(key))) {
            throw new Error('read_history: byte page requires exact seq, nonnegative offset and positive limit (when supplied)')
          }
        }

        const note = () => closureNote(session.id)
        const order = validateHistoryQueryOrder(args)
        const queryFilters = validateHistoryQueryFilters(args)
        if (receiptHistory && args?.receipt_seq !== undefined) {
          if (args.seq !== undefined || args.query !== undefined) throw new Error('read_history: ambiguous event address')
          const receipt = await readReceiptHistoryFromSession(session, args.receipt_seq, { query: args.receipt_query })
          return { ...receipt, text: String(receipt?.text ?? '') + note() }
        }
        if (args?.receipt_query !== undefined) throw new Error('read_history: receipt_query requires receipt_seq')
        // A literal hit naming "the config I pasted" is usually a pointer, not
        // the payload: the payload is the tool result one or two events later.
        // Pull it forward so the model does not have to guess the seq algebra.
        const adjacentResult = (startSeq) => {
          for (let n = startSeq + 1; n <= startSeq + 2; n += 1) {
            const next = eventAt(session, n)
            if (next === undefined) continue
            const nextMessage = session.deriveEventMessage(next)
            if (!isToolResultMessage(nextMessage)) continue
            return { seq: n, text: clip(fullText(nextMessage), 400) }
          }
          return null
        }
        const seq = Number(args?.seq)
        if (Number.isInteger(seq)) {
          const event = eventAt(session, seq)
          if (event === undefined) throw new Error(`read_history: no event at seq ${seq}`)
          const message = session.deriveEventMessage(event)
          const text = message === null || message === undefined ? `[${event.type}]` : fullText(message)
          const adjacent = adjacentResult(seq)
          const suffix = adjacent === null ? '' : `\n↳ tool result #${adjacent.seq}: ${adjacent.text}`
          // A shadowed observation keeps canonical bytes that the event text
          // only summarizes; hand them over in the same call so the reader does
          // not have to guess which tool holds the exact bytes.
          const evidence = readEvidencePage(session, seq, args, explicitPage)
          const ordinary = clip(text, 6000) + suffix + (evidence?.text ?? '')
          const compact = explicitPage && args.offset !== undefined && args.limit !== undefined && evidence !== null &&
            this.ctx.get('wscConfig')?.value?.historyCompactPages === true
            ? compactHistoryPage({ordinary, evidence, message, seq, adjacentSuffix: suffix}) : ordinary
          return { text: compact + note(), matches: 1 }
        }

        const query = typeof args?.query === 'string' ? args.query.trim() : ''
        if (query.length === 0) throw new Error('read_history requires seq or query')

        const lower = query.toLowerCase()
        const matches = []
        let found = 0
        // The existing index has a different projection and cannot exclude tool-only hits.
        const historyIndex = queryFilters.scope === 'tool' ? null : loadHistoryMatchIndex(resolveHome(), session.id, lower)
        for (const event of historyQueryEvents(sessionEvents(session), order)) {
          if (!withinHistoryQueryBounds(event.seq, queryFilters)) continue
          if (queryFilters.scope === 'tool' && !['tool/result','user/message'].includes(event.type)) continue
          const indexed = historyIndex?.get(event.seq)
          if (indexed !== undefined && !indexed) continue
          const message = session.deriveEventMessage(event)
          if (message === null || message === undefined) continue
          const result = queryFilters.scope === 'tool' ? toolResultSearch(message) : null
          if (queryFilters.scope === 'tool' && result === null) continue
          const text = result === null ? projectMessageText(message) : result.text
          const at = text.toLowerCase().indexOf(lower)
          if (at === -1) continue
          const start = Math.max(0, at - 80)
          const adjacent = queryFilters.scope === 'tool' ? null : adjacentResult(event.seq)
          const label = result === null ? message.role : result.error ? 'tool-result (error)' : 'tool-result'
          matches.push(`#${event.seq} ${label}: ${clip(text.slice(start, at + query.length + 120), 260)}` +
            (adjacent === null ? '' : `\n  ↳ tool result #${adjacent.seq}: ${adjacent.text}`))
          found += 1
          if (found >= 8) break
        }

        return {
          text: (matches.length === 0 ? `No event contains ${JSON.stringify(query)}.` : matches.join('\n')) + note(),
          matches: found,
        }
      },
    })

  }

  /**
   * Produce the checkpoint. `selective` asks the model for verbatim quotes and
   * validates them; `deterministic` extracts by rule; `basic` delegates to the
   * shipped summarizer. A selective failure falls back to deterministic
   * extraction, so compaction never depends on one model answer.
   *
   * @param {{ messages: ReadonlyArray<object>, tools?: ReadonlyArray<object> }} input replayed region.
   * @param {object} agent owner of the session being compacted.
   * @param {AbortSignal | undefined} signal cancellation.
   * @returns {Promise<object>} summary blocks plus the producing identity.
   */
  async summarize(input, agent, signal) {
    const settings = this.ctx.get('wscConfig')?.value
    const manual = agent?.session !== undefined && this.manual.has(agent.session)
    if (settings === undefined) return super.summarize(input, agent, signal)
    // An explicit /compact request is served by WSC even when automatic
    // compaction is off; otherwise it silently publishes a native summary.
    if (settings.mode !== 'active' && !manual) return super.summarize(input, agent, signal)

    if (settings.strategy === 'nosig') {
      const known = selectedRange.getStore()
      if (known && known.agent !== agent) throw new Error('wsc nosig region scope: cross-agent range; compaction declined')
      const region = resolveNosigRegion(agent.session, input.messages, { known, manual })
      const invoke = () => WscCompactionEngine.#owner(this).#summarizeNosig.call(this, input, agent, signal, settings, region)
      const checkpoint = known ? await invoke() : await selectedRange.run(
        { agent, start: region.start, end: region.end }, invoke)
      assertCheckpointState(checkpoint)
      WscCompactionEngine.#owner(this).#recordReady.call(this, checkpoint, agent)
      return checkpoint
    }

    WscCompactionEngine.#owner(this).#echoPolicy.call(this, settings)
    const checkpoint = await WscCompactionEngine.#owner(this).#summarizeCheckpoint.call(this, input, agent, signal, settings)
    assertCheckpointState(checkpoint)
    WscCompactionEngine.#owner(this).#recordReady.call(this, checkpoint, agent)
    return checkpoint
  }

  /**
   * Record the package this engine is about to publish. The row is what makes a
   * later summary event verifiable: only a digest we issued can be confirmed.
   *
   * @param {object} checkpoint summary blocks plus the producing identity.
   * @param {object} agent owner of the session being compacted.
   */
  #recordReady(checkpoint, agent) {
    const home = resolveHome()
    const sessionId = agent?.session?.id
    const blocks = checkpoint?.summary
    if (typeof sessionId !== 'string') return
    if (!Array.isArray(blocks) || blocks.length === 0) return
    const events = sessionEvents(agent.session)
    const throughSeq = events.length === 0 ? 0 : events[events.length - 1].seq
    const packageDigest = sha256Hex(canonicalJson(blocks))
    const objectMode = [1,2].includes(checkpoint.wsc?.objectSnapshot?.version)
    const start = objectMode ? events.at(-1) : null
    if (objectMode && (start?.type !== 'compaction/start' || typeof start.data?.compactionId !== 'string' ||
        !start.data.compactionId)) throw new Error('work_object_native_start_required')
    try {
      recordOperation(home, sessionId, {
        id: packageDigest,
        state: 'ready',
        at: new Date().toISOString(),
        package: {
          sessionId,
          provider: checkpoint.provider,
          model: checkpoint.model,
          throughSeq,
          ...(objectMode ? {nativeCompactionId:start.data.compactionId} : {}),
          packageDigest,
          stateDigest: digest(checkpoint.state),
          judgments: Array.isArray(checkpoint.judgments) ? checkpoint.judgments : [],
          ...(checkpoint.wsc === undefined ? {} : { wsc: checkpoint.wsc }),
        },
      })
    } catch (error) {
      // The ready record is bookkeeping; a failed write must not undo a
      // checkpoint that is already prepared for publication.
      this.ctx.logger.warn(`wsc ready record skipped: ${error.message}`)
    }
  }

  /**
   * nosig checkpoint: the mechanical base (control, state, verification,
   * evidence) plus a model-extracted, cite-checked ledger.
   *
   * Extraction runs one numbered segment at a time, so each call sees a bounded
   * region rather than the whole compacted history. A failed or rejected
   * segment never blocks compaction: it is listed under Extraction gaps, and
   * the base checkpoint still publishes.
   */
  async #summarizeNosig(input, agent, signal, settings, region) {
    const isCheckpointSource = source =>
      source !== undefined && source !== null && isCompactCheckpointSource(source)
    const store = selectedRange.getStore()
    if (!store || store.start !== region.start || store.end !== region.end || region.rows.length === 0) throw new Error('wsc nosig region scope: verified span unavailable; compaction declined')
    const rows = region.rows
    const lifecycleMode = settings.nosigLifecycleActions === true
    const authorizationMode = settings.nosigAuthorizationSources === true
    if (isObjectMode(settings.researchWorkState) && (!lifecycleMode || !authorizationMode)) throw new LifecycleContractError('research work objects require lifecycle and authorization checks')
    if (authorizationMode && !lifecycleMode) throw new LifecycleContractError('authorization sources require lifecycle')

    const messages = input.messages.filter((message) => message.role !== 'system')
    const { sourceBytes, budget, policy } = checkpointBudget(messages, { payload: settings.payload })

    const header = agent.session.requestHeader()?.config
    const provider = header?.provider ?? agent.options?.provider
    const model = header?.model ?? agent.options?.model
    const home = resolveHome()
    const journal = new LedgerJournal(
      join(home, 'wsc', 'nosig', `${safeSessionId(agent.session.id)}.jsonl`),
    ).load()
    // Do not reuse ordinal-only checkpoint state with a pre-v2 journal. The
    // optional continuity block has no addresses and cannot recover lost IDs.
    const originalEvents = sessionEvents(agent.session)
    const hasPriorCheckpoint = messages.some((message) => isCheckpointSource(message.source)) ||
      originalEvents.some((event) => event?.type === 'compaction/summary' &&
        Number.isInteger(event.seq) && event.seq <= store.end)
    try {
      journal.beginControlIdentity(agent.session.id, { hasPriorCheckpoint })
    } catch (error) {
      // Native manual compaction may replace the precise thrown reason with
      // "could not produce a smaller summary". Preserve a narrow static
      // migration hint on that path only; never bypass the identity guard.
      if (this.manual.has(agent.session) && [
        'wsc control identity: legacy checkpoint/journal requires verified rebuild; compaction declined',
        'wsc control identity: unaddressed legacy control; compaction declined',
      ].includes(error?.message)) this.manualLegacyBlocked.add(agent.session)
      throw error
    }
    validateControlHistory(originalEvents, (event) => agent.session.deriveEventMessage(event),
      journal.controlRows, { hasPriorCheckpoint, throughSeq: store.end })
    if (journal.controlRows.some((entry) => Number.isInteger(entry.seq) && entry.seq > store.end)) {
      throw new Error('wsc control identity: journal contains future controls after selected range; compaction declined')
    }
    // Path classification belongs to the session's workspace. A one-shot runner
    // started from another directory used to classify every absolute path as
    // foreign and empty the index.
    setWorkspaceRoot(agent.session.cwd ?? process.cwd())
    // One request-id space for the whole checkpoint. The extractor labels a user
    // message with its control ordinal, so `covers` / `serves` / `next.user` and
    // the state projection's `req#N` all name the same request.
    //
    // The previous counter numbered every user-role message, including compact
    // checkpoints and injected runtime context, so the labels ran to 37 while
    // the state had 17 controls and no declaration could ever match.
    const controlEntriesNow = collectNosigControlEntries(rows, journal)
    let authorizationContext, authorizeNext
    if (authorizationMode) {
      const events = [...sessionEvents(agent.session)], nodes = [...agent.session.surface.nodes]
      const idx = nodes.indexOf(region.end), nextRetained = nodes[idx+1]
      const emptyTail = region.emptyManualTail === true && idx === nodes.length-1 && nextRetained === undefined
      if (!Number.isSafeInteger(region.watermark) || events.at(-1)?.seq !== region.watermark || idx < 0 ||
          (!emptyTail && (!Number.isSafeInteger(nextRetained) || nextRetained <= region.end)) || !proveLateCheckpointRows(agent.session,region.rows,region.end,region.watermark,(key,seq,id)=>isObjectMode(settings.researchWorkState)
            ?loadOperationForStart(home,agent.session.id,key,seq,id):loadOperationAt(home,agent.session.id,key),isObjectMode(settings.researchWorkState))) {
        throw new LifecycleContractError('authorization frozen ordered scope unsupported')
      }
      const boundary = { end: region.end, watermark: region.watermark, nextRetained: emptyTail ? null : nextRetained, ...(emptyTail ? {allowNoRetained:true} : {}) }
      const deriveEventMessage = e => agent.session.deriveEventMessage(e)
      const controlRows = controlEntriesNow.map(({seq,text}) => ({seq,text}))
      const proof = prepareActionAuthorization({events,deriveEventMessage,boundary,controlRows})
      const bySeq = new Map(events.map(e => [e.seq,e]))
      const rows = controlRows.map((row, index) => {
        const e = bySeq.get(row.seq), m = e && deriveEventMessage(e)
        if (m?.role !== 'user' || !['user','goal'].includes(m.source?.kind) || toolResultOf(m) !== undefined)
          throw new LifecycleContractError('authorization source unavailable')
        if (m.source.kind === 'user' && !proof.sources[index])
          throw new LifecycleContractError('authorization turn envelope unavailable')
        return 'u'+(index+1)+' @seq'+row.seq+' '+m.source.kind+(m.source.kind==='user'?' turn='+proof.sources[index].turn:'')+': '+JSON.stringify(row.text)
      })
      authorizationContext = {hostBlock:renderHostExecution(proof.facts.rows), controlBlock:rows.join('\n')}
      authorizeNext = proof.audit
    }

    // The durable control table includes goal rounds; only genuine user
    // events own human request lifecycle rows. Source kind, not text, decides
    // identity. Prior entries already passed the original-event guard above.
    const lifecycleHumanIds = () => {
      const currentBySeq = new Map(rows.map(row => [row.seq, row.message]))
      const humanRequestIds = []
      for (const [index, entry] of controlEntriesNow.entries()) {
        const event = currentBySeq.has(entry.seq) ? undefined : eventAt(agent.session, entry.seq)
        const message = currentBySeq.get(entry.seq) ?? (event === undefined ? undefined : agent.session.deriveEventMessage(event))
        if (message?.role !== 'user' || !['user', 'goal'].includes(message.source?.kind) || toolResultOf(message) !== undefined) {
          throw new LifecycleContractError('human request identity source unavailable')
        }
        if (message.source.kind === 'user') humanRequestIds.push(index + 1)
      }
      return humanRequestIds
    }
    // The exact input-message to original event address mapping was proved against the ordered surface.
    const controlIndexBySeq = new Map(controlEntriesNow.map((entry, index) => [entry.seq, index + 1]))
    const isUserControl = (message) => message?.role === 'user' &&
      message.source?.kind === 'user' && toolResultOf(message) === undefined &&
      projectMessageText(message).trim() !== ''
    const exactSeqOf = (message) => region.seqByInput.get(message)
    const seqOf = exactSeqOf
    const userNumbers = new Map()
    let latestControlNo = 0
    for (const message of messages) {
      if (!isUserControl(message)) continue
      const seq = exactSeqOf(message)
      const number = Number.isSafeInteger(seq) ? controlIndexBySeq.get(seq) : undefined
      const bound = number === undefined ? undefined : controlEntriesNow[number - 1]
      if (bound === undefined || bound.text !== projectMessageText(message).trim()) {
        throw new Error('wsc control identity: no trustworthy request address; compaction declined')
      }
      userNumbers.set(message, number)
      latestControlNo = Math.max(latestControlNo, number)
    }
    // Mechanical receipts are read by the reduce stage and again by the
    // passage assembly; compute the region scan once.
    let mechanicalReceipts = null
    const receiptsOnce = () => (mechanicalReceipts ??= receiptsFromRows(rows))
    const telemetry = { segments: 0, accepted: 0, rejected: 0, gaps: 0, mode: settings.nosigVerification }
    // `attempts` counts every request the extraction sent, including the ones
    // that never reached a stop finish (truncated, transport, non-JSON). Those
    // requests cost wall clock and money, so a cost audit that only reads
    // `calls` under-reports the pass. `failed` is the subset that produced no
    // answer at all; `calls` stays "answers we could parse".
    const extractionUsage = {
      calls: 0, attempts: 0, failed: 0,
      inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
    }
    const gaps = []
    const statusProgress = { done: 0, total: 0 }
    // Model-written next rows live on the extraction result, which is built
    // inside the provider branch but consumed by the state assembly below.
    let extraction = null
    // Entries already in the journal before this pass: older rounds render as
    // an index, only what this compaction writes gets full claim lines.
    const priorLedgerIds = new Set(journal.entries().map((entry) => entry.id))
    // The reduce stage's handoff, when enabled. Declared here because it is
    // produced inside the provider branch and consumed by the state assembly.
    let reduceResult = null
    if (journal.storage.readFailed) {
      if (settings.nosigMultiSourceRefs === true) throw new Error('wsc multi-source: prior journal unavailable; compaction declined')
      // The prior ledger could not be read; carry on with this region only and
      // say so, since the checkpoint no longer reflects earlier rounds.
      gaps.push(`journal: prior ledger unavailable (${journal.storage.error.slice(0, 120)}); `
        + 'checkpoint published from this region only')
    }
    if (typeof provider !== 'string' || typeof model !== 'string' || provider === '' || model === '') {
      if (lifecycleMode) throw new LifecycleContractError('provider/model unavailable')
      gaps.push('no provider/model for ledger extraction; base checkpoint published')
    } else {
      // The Python reference extracts the whole region in one request. The
      // request is bounded by the model window, so a region too large to read
      // in one pass still falls back to ordered segments.
      // One call is the default. The segmented pass is a fallback for a region
      // the window cannot hold, not the normal path: sixty calls for one handoff
      // was the cost problem, not a property of the task.
      const singleLimit = Number.isInteger(settings.nosigSinglePassMaxBytes)
        && settings.nosigSinglePassMaxBytes > 0
        ? settings.nosigSinglePassMaxBytes
        : NOSIG_SINGLE_MAX_BYTES
      const singleBytes = byteLength(numberedSegment(messages).text)
      const singlePass = settings.nosigSinglePass !== false && singleBytes <= singleLimit
      if (lifecycleMode && !singlePass) throw new LifecycleContractError('experimental lifecycle requires single-pass region')
      // Recorded on telemetry rather than printed: whether the pass ran in one
      // call or fell back is a cost fact worth keeping with the compaction.
      telemetry.single = {
        bytes: singleBytes,
        limit: singleLimit,
        enabled: settings.nosigSinglePass !== false,
        pass: singlePass,
      }
      const segments = singlePass ? [messages] : segmentMessages(messages, { maxBytes: settings.nosigSegmentBytes })
      statusProgress.total = singlePass ? 1 : segments.length
      const regionTokens = selectedRange.getStore()?.tokens
      // Backoff is spent inside the compaction pre-step, so it shares the
      // caller's cancellation and stays inside one bounded budget.
      const wait = (ms) => new Promise((resolve, reject) => {
        const abortError = () => Object.assign(new Error('wsc nosig request aborted'), { code: 'ABORTED' })
        if (signal?.aborted === true) {
          reject(abortError())
          return
        }
        let timer
        const onAbort = () => {
          clearTimeout(timer)
          reject(abortError())
        }
        timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        }, ms)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
      // One request path for both stages. The effort is what separates them: a
      // per-segment摘录 does not need to reason, and paying reasoning tokens
      // sixty times is the whole cost problem. The reduce stage keeps the
      // default effort because it is the only call that has to judge.
      const callLedger = async (blocks, budget, effort) => {
        if (signal?.aborted === true) throw new LlmError('wsc nosig request aborted', 'ABORTED')
        // Every request is counted before it starts: a truncated or failed
        // answer still spent a round trip, and hiding it made the pass look
        // 15% cheaper than it was.
        extractionUsage.attempts += 1
        const assembler = new BlockAssembler()
        const recordUsage = () => {
          for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens']) {
            const value = assembler.usage?.[key]
            if (Number.isFinite(value) && value > 0) extractionUsage[key] += value
          }
        }
        const effortValue = typeof effort === 'string' ? effort : settings.nosigReasoningEffort
        // The provider rejects an unknown effort before sending, which fails
        // every segment at once. An unrecognised value is dropped instead, so
        // the request falls back to the provider default. `off` follows the
        // model's effort map; a deployment can map it to the provider-level
        // `none` value to keep the JSON answer without reasoning tokens.
        const allowedEffort = ['off', 'low', 'high', 'max'].includes(effortValue) ? effortValue : ''
        try {
          for await (const chunk of this.ctx.llm.stream({
            provider,
            model,
            messages: [{ role: 'user', content: blocks }],
            maxTokens: budget?.maxTokens ?? settings.nosigMaxTokens,
            sessionId: agent.session.id,
            purpose: 'compaction',
            ...(allowedEffort ? { reasoningEffort: allowedEffort } : {}),
            ...(signal === undefined ? {} : { signal }),
          })) assembler.push(chunk)
        } catch (error) {
          // Cancellation is authoritative: the caller stopped the turn, so
          // the whole compression must fail rather than publish a partial one.
          if (signal?.aborted === true || error?.code === 'ABORTED') throw error
          extractionUsage.failed += 1
          recordUsage()
          const detail = error instanceof Error ? error.message : String(error ?? '')
          const failed = new Error(`wsc nosig request failed`
            + `${detail ? `: ${detail.slice(0, 160)}` : ''}`, { cause: error })
          failed.retryable = retryableFinish(error?.code, detail)
          throw failed
        }
        if (assembler.finish?.kind !== 'stop') {
          const finish = assembler.finish?.kind ?? 'unknown'
          const failure = assembler.finish?.failure
          const detail = failure?.message ?? assembler.finish?.error?.message ?? ''
          if (signal?.aborted === true || finish === 'aborted' || failure?.code === 'ABORTED') {
            throw new LlmError('wsc nosig request aborted', 'ABORTED', {
              cause: assembler.finish?.error,
            })
          }
          extractionUsage.failed += 1
          recordUsage()
          const failed = new Error(`wsc nosig extraction did not finish (${finish}`
            + `${detail ? `: ${String(detail).slice(0, 120)}` : ''})`)
          // Rate-limit/server/timeout outcomes are retryable; auth, request,
          // filter, context-length and abort outcomes are final.
          failed.retryable = retryableFinish(failure?.code, detail)
          throw failed
        }
        extractionUsage.calls += 1
        recordUsage()
        return assembler.blocks()
          .filter((block) => block.type === 'text')
          .map((block) => block.text)
          .join('')
      }
      if (isObjectMode(settings.researchWorkState)) {
        const prior = readObjectSnapshot(agent.session, rows,
          (key,seq,id) => loadOperationForStart(home, agent.session.id, key,seq,id), hasPriorCheckpoint, settings.researchWorkState)
        if (!['cite','literal'].includes(settings.nosigVerification)) throw new LifecycleContractError('research work objects require literal or cite verification')
        const turn = prepareObjectTurn({rows, prior, controls: controlEntriesNow, hostFacts: authorizationContext.hostBlock,
          getOriginal: n => { const e = eventAt(agent.session,n); return e && agent.session.deriveEventMessage(e) },
          softBytes: budget, limit: singleLimit,mode:settings.researchWorkState})
        try {
          const raw = await callLedger(turn.blocks, {maxTokens:settings.nosigSingleMaxTokens}, settings.nosigMapReasoningEffort)
          const result = applyObjectReply(turn, raw, authorizeNext, {hardBytes:policy.maxChars, sourceBytes, verification:settings.nosigVerification})
          assertCheckpointCeiling(result.text, policy)
          if (signal?.aborted) throw new LlmError('wsc compaction cancelled; history kept', 'ABORTED')
          Object.assign(telemetry,{segments:1,accepted:result.metrics.objects,usage:{...extractionUsage},objectState:result.metrics})
          WscCompactionEngine.#owner(this).#recordTelemetry(agent,{nosig:telemetry,stateSnapshot:result.state,strategy:settings.researchWorkState,throughSeq:region.end})
          writeStatus(agent.session.id,{phase:'prepared',fromTokens:regionTokens,
            toTokens:summaryTokens(this.ctx.tokenMeter,[{type:'text',text:result.text}]),segmentsDone:1,segmentsTotal:1,accepted:result.metrics.objects,gaps:0})
          return {summary:[{type:'text',text:result.text}],state:result.state,nextState:result.nextState,authorizationContract:true,
            provider,model,usage:{inputTokens:extractionUsage.inputTokens,outputTokens:extractionUsage.outputTokens,cacheReadTokens:extractionUsage.cacheReadTokens},
            wsc:{objectSnapshot:result.snapshot,telemetry:{nosig:telemetry}}}
        } finally {
          // Only usage is independently durable. No candidate object is written to
          // a separate current-state journal; the native confirmation binds it.
          journal.append({op:'usage',usage:{...extractionUsage},segments:1,researchWorkState:settings.researchWorkState})
        }
      }
      // One call is the normal path; the segmented pass is the fallback for a
      // region the window cannot hold, or for an answer that produced nothing.
      const dispatch = async (options) => {
        if (singlePass) {
          const humanRequestIds = lifecycleMode ? lifecycleHumanIds() : undefined
          const attempt = (correction) => runSinglePass(messages, journal, {
            ...options,
            correction,
            controlCount: controlEntriesNow.length,
            strictLifecycle: lifecycleMode,
            strictAuthorization: authorizationMode,
            authorizationContext,
            authorizeNext,
            requestIds: humanRequestIds,
            doneArchive: settings.nosigWriterDoneArchive === true && authorizationMode && humanRequestIds.length > settings.stateRows
              ? { sourceByReq: new Map(humanRequestIds.map(req => [req, controlEntriesNow[req - 1].seq])) } : undefined,
            omitUnusedWriterFields: settings.nosigWriterConsumerContract === true && authorizationMode && settings.passageHead === false,
            relationsCap: settings.nosigSingleRelations,
            singleMaxTokens: settings.nosigSingleMaxTokens,
            evidence: settings.nosigSingleEvidence !== false,
            stateRows: settings.stateRows,
          })
          const sawToolCall = (result) => result.gaps?.some((gap) => gap.includes('tool-call transcript')) === true
          let single = await attempt()
          if (lifecycleMode && !(single.usable > 0 && single.single)) {
            throw new LifecycleContractError('single response unusable; no legacy fallback')
          }
          let toolCallShape = sawToolCall(single)
          // runSinglePass retries transport failures in place but returns at
          // once when the answer is not a JSON object. At 512K-1M tokens that
          // shape failure is usually a one-off; one more single call is far
          // cheaper than the segmented fallback (which is also slower and, on
          // the measured runs, produced a checkpoint without request state).
          if (!(single.usable > 0 && single.single)
              && single.gaps.some((gap) => gap.includes('not a JSON object'))) {
            const retry = await attempt(SINGLE_RETRY_CORRECTION)
            toolCallShape = toolCallShape || sawToolCall(retry)
            if (retry.usable > 0 && retry.single) {
              telemetry.single = { ...(telemetry.single ?? {}), shapeRetried: true }
              single = retry
            } else {
              single = { ...retry, gaps: [...single.gaps, ...retry.gaps] }
            }
          }
          if (single.usable > 0 && single.single) {
            if(single.consumerContract)telemetry.single.consumerContract=single.consumerContract
            reduceResult = single.single
            return single
          }
          // A reply shaped like a tool call means the model tried to continue the
          // session instead of writing the handoff. Fail open like the native
          // compactor: the history stays, and no segmented calls are spent.
          if (toolCallShape) {
            telemetry.single = { ...(telemetry.single ?? {}), declined: true, toolCallShape: true, gaps: single.gaps.slice(0, 3) }
            return { ...single, usable: 0 }
          }
          // Keep the reason the single call failed: "fell back" alone hides
          // whether it was a truncation, a transport error, or a rejected shape.
          gaps.push(`single: fell back to segmented extraction (${single.gaps.join('; ') || 'no reason'})`)
          telemetry.single = { ...(telemetry.single ?? {}), fallback: true, gaps: single.gaps.slice(0, 3) }
          const fallback = segmentMessages(messages, { maxBytes: settings.nosigSegmentBytes })
          statusProgress.total = fallback.length
          return runExtraction(fallback, journal, options)
        }
        return runExtraction(segments, journal, options)
      }
      extraction = await dispatch({
        mode: settings.nosigVerification,
        preserveMultiSources: settings.nosigMultiSourceRefs === true,
        labelOf: (message) => userNumbers.get(message),
        seqOf,
        entries: settings.nosigEntryCap,
        revisions: settings.nosigRevisionCap,
        delta: settings.extractDelta === true,
        requireKey: settings.nosigKeyRequired === true,
        latestUser: latestControlNo,
        segmentDelayMs: settings.nosigSegmentDelayMs,
        wait,
        onProgress: ({ done, total, result: progressResult }) => {
          statusProgress.done = done
          statusProgress.total = total
          writeStatus(agent.session.id, {
            phase: 'running',
            fromTokens: regionTokens,
            segmentsDone: done,
            segmentsTotal: total,
            accepted: progressResult?.accepted ?? 0,
            gaps: progressResult?.gaps?.length ?? 0,
            retried: progressResult?.retried ?? 0,
            // Cumulative extraction usage so the client can show how much the
            // model has written so far, not only how many segments finished.
            inputTokens: extractionUsage.inputTokens,
            outputTokens: extractionUsage.outputTokens,
            calls: extractionUsage.calls,
            attempts: extractionUsage.attempts,
            failedCalls: extractionUsage.failed,
          })
        },
        callModel: async (numbered, prior, instruction, budget) => {
          let blocks = writerTextBlocks(numbered, prior, instruction, {
            strictAuthorization: authorizationMode, singlePass,
            stablePrefix: settings.nosigWriterStablePrefix === true,
          })
          if (settings.nosigWriterStaticRulesFirst === true && settings.nosigWriterToolDictionary !== true && settings.nosigWriterStablePrefix !== true && authorizationMode && singlePass) {
            let used = false
            try {
              const candidate = writerTextBlocks(numbered, prior, instruction, { strictAuthorization: true, singlePass: true, staticRulesFirst: true })
              const info = await this.ctx.llm.resolveModelInfo(provider, model, signal)
              used = admitStaticRulesFirst(blocks, candidate, {
                estimateTokens: content => this.ctx.tokenMeter?.estimateMessage?.({role:'user',content}),
                contextWindow: info?.context?.contextWindow,
                maxOutputTokens: budget?.maxTokens ?? settings.nosigMaxTokens,
                maxBytes: singleLimit,
              })
              if (used) blocks = candidate
            } catch { /* unknown route/window: original blocks */ }
            telemetry.writerStaticRulesFirst = { used }
          }
          const session = agent.session
          let proposal
          if (settings.nosigWriterComboProof === true && !settings.nosigWriterStablePrefix && !settings.nosigWriterStaticRulesFirst && !settings.nosigWriterToolDictionary && authorizationMode && singlePass) {
            const state = this.writerToolDictionaries.get(session)
            try {
              const info = await this.ctx.llm.resolveModelInfo(provider, model, signal)
              const previous = state?.mode === 'r90' && state?.provider === provider && state?.model === model && state?.end < region.end ? state.rows : undefined
              proposal = prepareWriterCombo({numbered,messages,hostBlock:authorizationContext.hostBlock,prior,instruction,base:blocks,previous,
                estimateTokens: content => this.ctx.tokenMeter?.estimateMessage?.({role:'user',content}),
                contextWindow:info?.context?.contextWindow,maxOutputTokens:budget?.maxTokens ?? settings.nosigMaxTokens,maxBytes:singleLimit,coldGate:settings.nosigWriterComboColdGate !== false})
              blocks = proposal.blocks
            } catch { proposal = {used:false,reason:'preflight-unavailable'} }
            telemetry.writerComboProof = {used:proposal.used,reason:proposal.reason,...proposal.telemetry}
          }
          if (settings.nosigWriterToolDictionary === true && authorizationMode && singlePass) {
            const state = this.writerToolDictionaries.get(session)
            try {
              const modelInfo = await this.ctx.llm.resolveModelInfo(provider, model, signal)
              const capacity = modelInfo?.context?.contextWindow
              const reserved = budget?.maxTokens ?? settings.nosigMaxTokens
              const previous = state?.provider === provider && state?.model === model && state?.end < region.end ? state.rows : undefined
              proposal = prepareToolDictionary({
                numbered, messages, hostBlock: authorizationContext.hostBlock, blocks, previous,
                maxBytes: singleLimit,
                estimateTokens: content => this.ctx.tokenMeter?.estimateMessage?.({role:'user',content}),
                maxInputTokens: Number.isSafeInteger(capacity) && Number.isSafeInteger(reserved) ? capacity-reserved : undefined,
              })
            } catch { proposal = {used:false,reason:'preflight-unavailable'} }
            telemetry.writerToolDictionary = proposal.used ? { used:true,...proposal.telemetry } : proposal
          }
          // Only retain bounded current-round bodies. Failed calls, route changes,
          // disabled mode, missing sources and restarts cannot carry stale text.
          this.writerToolDictionaries.delete(session)
          const answer = await callLedger(proposal?.used ? proposal.blocks : blocks,budget,settings.nosigMapReasoningEffort)
          if (proposal?.used) this.writerToolDictionaries.set(session,{provider,model,end:region.end,rows:proposal.rows,...(proposal.mode==='r90'?{mode:proposal.mode}:{})})
          return answer
        },
      }).catch((error) => {
        if (lifecycleMode) journal.append({ op: 'usage', usage: { ...extractionUsage }, segments: 0, declined: 'lifecycle-contract' })
        // Conversion happens here so the transaction records a native-shaped
        // ABORTED failure and the pre-step keeps the history.
        if (error?.code === 'ABORTED') {
          throw new LlmError('wsc compaction cancelled; history kept', 'ABORTED', { cause: error })
        }
        throw error
      })
      if (signal?.aborted === true) {
        throw new LlmError('wsc compaction cancelled; history kept', 'ABORTED')
      }
      // One writer, one judgement. The map stage cannot tell "the edit ran" from
      // "the request is finished"; that needs the whole region in one place. Its
      // output is deliberately small: reasoning tokens once, not sixty times.
      if (settings.nosigReduce === true && extraction !== null && reduceResult === null) {
        const reduceInput = buildReduceInput({
          controls: controlEntriesNow,
          entries: journal.entries(),
          receipts: receiptsOnce(),
          entryLimit: settings.nosigReduceEntries,
        })
        const startedAt = Date.now()
        try {
          const answer = await callLedger([
            { type: 'text', text: reduceInput },
            { type: 'text', text: REDUCE_PROMPT },
          ], { maxTokens: settings.nosigReduceMaxTokens })
          reduceResult = parseReduce(answer, {
            controlCount: controlEntriesNow.length,
            keys: new Set(journal.entries().map((entry) => entry.key).filter(Boolean)),
            maxRows: settings.stateRows,
          })
          if (reduceResult === null) gaps.push('reduce: answer was not a usable JSON object')
        } catch (error) {
          // A failed reduce is not a failed compaction: the projection still
          // holds a usable state, and dropping the whole checkpoint would be
          // worse than publishing the weaker handoff.
          if (error?.code === 'ABORTED') throw error
          gaps.push(`reduce: ${String(error?.message ?? error).slice(0, 120)}`)
          reduceResult = null
        }
        telemetry.reduce = {
          ms: Date.now() - startedAt,
          done: reduceResult?.done.length ?? 0,
          open: reduceResult?.open.length ?? 0,
          kept: reduceResult?.keep.length ?? 0,
          nextState: reduceResult?.nextState ?? '',
        }
      }
      telemetry.segments = extraction.segments
      telemetry.accepted = extraction.accepted
      telemetry.rejected = extraction.rejected
      telemetry.gaps = extraction.gaps.length
      telemetry.recovered = extraction.recovered ?? 0
      telemetry.converted = extraction.converted ?? 0
      // Which literal check failed, so a repeated rejection is a diagnosis,
      // not a count.
      telemetry.reasons = extraction.reasons ?? {}
      telemetry.attempted = extraction.attempted ?? 0
      telemetry.usable = extraction.usable ?? 0
      telemetry.retried = extraction.retried ?? 0
      telemetry.failed = extraction.failed ?? 0
      telemetry.usage = extractionUsage
      // Extraction is a separate model call per compaction; the session usage
      // does not include it. Persist it so a cost audit can sum both sides.
      journal.append({ op: 'usage', usage: { ...extractionUsage }, segments: extraction.segments })
      // No segment produced even a JSON object: the ledger would be empty and
      // the checkpoint would only advertise gaps. Throwing makes the dsh
      // pre-step skip this compaction and keep the history instead.
      if (extraction.attempted > 0 && extraction.usable === 0) {
        throw new Error(`wsc nosig extraction unavailable (${extraction.failed} segment(s) failed); compaction declined`)
      }
      gaps.push(...extraction.gaps)
      if (journal.storage.writeFailed) {
        // Extraction still produced this checkpoint; a later restart will not
        // see these entries, so the loss is disclosed rather than silent.
        gaps.push(`journal: ledger not persisted (${journal.storage.error.slice(0, 120)}); `
          + 'next compaction restarts from the last written round')
      }
    }

    // The passage is the checkpoint: control quotes, the engine work state,
    // the working set, the ranked ledger, mechanical checks, the value ledger
    // and the discovery index, in that order. The model never sees source bytes
    // it did not ask for.
    // Values accumulate across regions: a constant read in round 3 is still
    // addressable after the fifth compaction, as the reference's event-wide
    // ledger is. The journal assigns each value one key at first sight.
    journal.addValues(regionValueRows(rows))
    // Denoise is a render-time view: the journal keeps every entry, the
    // checkpoint shows one current version per subject. Folding before the
    // byte cap is what lets unique facts keep their slot.
    const elideUnusedProjection = settings.nosigLocalProjectionElision === true
    let postLedger
    let postLedgerBuilds = 0
    const postEntries = () => {
      if (elideUnusedProjection && postLedger !== undefined) return postLedger
      postLedgerBuilds++
      const entries = journal.entries()
      if (elideUnusedProjection) postLedger = entries
      return entries
    }
    const denoise = settings.ledgerDenoise === true ? denoiseLedger(postEntries()) : null
    let index = settings.evidenceIndexRows === 0
      ? []
      : historyIndex(rows, { limit: settings.evidenceIndexRows ?? 20 })
        .filter((row) => row.kind !== 'value')
    index = hardLimitIndex(index, 2)
    const dropped = droppedIndexSourceCount(index, rows, journal.values, denoise?.entries ?? null)
    const allControls = controlEntriesNow.map((entry) => entry.text)
    const ledgerEntries = denoise === null
      ? postEntries()
      : pruneQuotedRequirements(denoise.entries, allControls)
    const commandMode = settings.controlMode === 'command-state'
    // The projection sees every request; only the quoted presentation is
    // windowed. Otherwise the control cap would silently erase older
    // requirements from the work state too.
    const stateControls = allControls
    const scoped = true
      ? scopeLedger(ledgerEntries, {
        controls: allControls,
        scopeSeq: controlEntriesNow.at(-1)?.seq ?? 0,
      })
      : { active: ledgerEntries, archived: [] }
    const ledgerForPassage = scoped.active
    const mechanical = receiptsOnce()
    // The durable form cites session seqs; the region-position form feeds the
    // state projection, which matches within this region only.
    const receiptRows = settings.receiptSeq === true
      ? mechanical.map((row) => ({ ...row, edit: row.editSeq ?? row.edit, check: row.checkSeq ?? row.check }))
      : mechanical
    // Persist edit/check evidence so a command stated before this region can be
    // proven complete after its own region is gone.
    journal.addReceipts(receiptRows.map((row) => ({
      path: row.path, edit: row.edit, check: row.check, terms: termsOf(row.editText, 12),
    })))
    const receipts = recentReceipts(receiptRows)
    // A complete strict model state replaces the legacy heuristic projection.
    // Commands still consume that projection; failed/non-strict model paths
    // retain their original fallback. Neither receipts nor evidence recording
    // is skipped. This is local work elision, not semantic classification.
    const skipProjection = elideUnusedProjection && !commandMode
      && authorizationMode && reduceResult?.lifecycleContract === true && reduceResult.authorizationContract === true
    let projected, projectedState
    if (!skipProjection) {
      const touchedPaths = rows.flatMap((row) => (row.calls ?? []).flatMap((call) => {
        const out = []
        if (typeof call.path === 'string' && call.path.length > 0) out.push(call.path)
        if (typeof call.command === 'string') {
          for (const match of call.command.matchAll(/[A-Za-z0-9_./\-]+\.[A-Za-z0-9]{1,5}/g)) out.push(match[0])
        }
        return out
      }))
      const pathSegments = pathSegmentsOf(touchedPaths)
      projected = engineState(postEntries(), rows, mechanical, {
        controls: settings.stateFromControls === false ? [] : stateControls,
        pathSegments,
        stateRows: settings.stateRows,
        // Requests the extractor declared this region serves. The projection
        // judges them by the receipts that follow, so a request no longer needs
        // a file path in its text to enter the work state.
        served: extraction?.served ?? [],
        controlEntries: controlEntriesNow,
        isSynthetic: (message) => {
          const source = message?.source
          return source !== undefined && source !== null && isCompactCheckpointSource(source)
        },
      })
      // A region with no stated requirement still needs a state block a later
      // model can rely on; the receipts say what ran, not who asked for it.
      projectedState = ['done', 'open', 'next', 'unknown'].some((key) => projected[key].length > 0)
        ? projected
        : {
            done: [], open: [], next: [],
            unknown: mechanical.length > 0
              ? [...new Set(mechanical.slice(-2).map((row) =>
                `${row.path} was edited at #${row.edit}; no active requirement matched it`))].slice(0, 6)
              : ['No verified work state recorded in this region.'],
          }
    }
    // The reduce handoff replaces the projection when it produced one: it read
    // the whole region, while the projection only sees the receipts. Requests it
    // gave no state are named, so a silent gap is distinguishable from a
    // considered omission.
    const workState = reduceResult === null
      ? projectedState
      : {
          done: reduceResult.done, open: reduceResult.open,
          next: reduceResult.next,
          unknown: [
            ...notTrackedRows(reduceResult.omitted, settings.stateRows),
            ...reduceResult.unknown,
          ],
        }
    const commandBlock = commandMode
      ? renderCommandState(classifyCommands(controlEntriesNow, projected, {
        receipts: journal.receipts, checks: journal.checks,
      }), {
          originMaxChars: settings.originMaxChars,
          activeMaxChars: settings.activeCommandMaxChars,
          headChars: settings.commandHeadChars,
          sectionBytes: settings.commandSectionBytes,
          doneLines: settings.commandDoneLines,
        })
      : ''
    // A model-written next row is admitted only when it can be attributed to a
    // user message the extractor actually saw and at least one row serves the
    // newest user request; otherwise the deterministic promotion stands. When
    // the reduce stage wrote the handoff, its next already came from the whole
    // region and is not filtered by a per-segment gate.
    const nextState = reduceResult !== null
      ? workState
      : applyModelNext(workState, extraction?.next, latestControlNo, settings.modelNext)
    const storedState = asCheckpointState(nextState, { stateRows: settings.stateRows })
    // Three states, not two: a recorded action, an explicit "the newest request
    // asks for nothing", and "nothing attributable". Only the middle one is a
    // decision the model can make; the last one is the honest gap.
    const nextMark = storedState.next.length > 0
      ? ''
      : (reduceResult?.nextState || (extraction?.nextState === 'none' ? 'none' : 'unknown'))
    // Control quotes are mandatory, so they are admitted only after the state
    // block and a ledger floor have their bytes. A configured cap is itself
    // bounded by what the passage budget leaves over.
    const lifecycle = reduceResult?.lifecycleContract === true
    if (lifecycle && (storedState.next.length !== reduceResult.next.length ||
        storedState.next.some((row, index) => row !== reduceResult.next[index]))) {
      throw new Error('wsc lifecycle contract: validated action identity lost during state projection; compaction declined')
    }
    const authorization = reduceResult?.authorizationContract === true
    if (authorizationMode && !authorization) throw new LifecycleContractError('authorization source contract missing')
    const stateBlock = renderCheckpointState(storedState, nextMark, { lifecycle, authorization })
    const stateReserve = byteLength(stateBlock)
    const ledgerReserve = settings.ledgerFloor === false
      ? 0
      : Math.min(settings.ledgerCapBytes ?? 0, 4000)
    // The head is decided by retention, not by a byte cap: the newest requests
    // plus every still-open one stay verbatim, and the rest point at a log the
    // engine wrote from the real messages. A byte cap would cut an open request
    // simply because it was long, while keeping twelve finished ones that fit.
    const headMode = settings.passageHead !== false
    const controlBudget = headMode
      ? 0
      : ((settings.controlMaxBytes ?? 0) > 0
          ? Math.max(1, Math.min(settings.controlMaxBytes, budget - stateReserve - ledgerReserve))
          : 0)
    const openIds = openRequestIds({ open: storedState.open, unknown: [] })
    const displayedControls = commandMode || headMode
      ? allControls
      : previewLongControls(allControls, controlEntriesNow.map((entry) => entry.seq), {
        maxBytes: settings.controlPreviewMaxBytes ?? 0,
        chars: settings.controlPreviewChars ?? 300,
        protectedIds: openIds,
      })
    const windowed = windowControl(displayedControls, controlBudget, {
      itemMaxBytes: settings.controlItemMaxBytes ?? 0,
      protected: new Set([...openIds].map((id) => id - 1)),
    })
    const previewedControls = windowed.indices
      .reduce((count, index) => count + (displayedControls[index] === allControls[index] ? 0 : 1), 0)
    const control = windowed.texts
    const head = headMode
      ? buildHead({
          intent: reduceResult?.intent ?? extraction?.intent ?? null,
          texts: allControls,
          logFile: join(home, 'wsc', 'history', `${safeSessionId(agent.session.id)}.users.jsonl`),
          logDisplay: `wsc/history/${safeSessionId(agent.session.id)}.users.jsonl`,
          recent: settings.headVerbatimRecent,
          open: openRequestIds(storedState),
        })
      : null
    if (head?.degraded === true) {
      gaps.push('head: wording log unverifiable; every request quoted in full')
    }
    // Optional file-state block: the reference leaves bodies to the index, but
    // the production A/B measured 41% more reads after a body-less checkpoint.
    // It stays a separate arm until the matrix prices it.
    let workingSetBlock = ''
    if (settings.workingset !== undefined) {
      const configured = typeof settings.workingset === 'object' ? settings.workingset : {}
      let items
      if ((configured.version ?? 1) >= 2) {
        items = buildReceiptWorkingSet(rows, { ...configured,
          history: () => originalReceiptEvents(sessionEvents(agent.session),
            (event) => agent.session.deriveEventMessage(event)),
        })
      } else {
        const seed = messages
          .filter((message) => isCheckpointSource(message.source))
          .map((message) => projectMessageText(message))
          .filter((text) => text !== '')
          .join('\n\n')
        const options = { ...configured }
        items = buildWorkingSet(messages, seed === '' ? options : { ...options, seed })
      }
      if (items.length > 0) workingSetBlock = `## Working set\n${items.join('\n')}`
    }
    // Coverage counts only recorded edits: a request still inside the current,
    // uncompacted region has no receipt yet, and the block says so instead of
    // calling the work open.
    const board = settings.requirementBoard === true
      ? requirementBoardText(requirementBoard(
          control.map((text, index) => ({ text,
            seq: controlEntriesNow[windowed.indices[index]]?.seq ?? null,
            number: windowed.indices[index] + 1 })),
          journal.receipts))
      : ''
    const progressBlock = settings.progressBoard === true
      ? renderProgress(progressRows({
        planTexts: planTextsOf(rows),
        receipts: mechanical,
        state: workState,
      }))
      : ''
    const latestControlText = settings.passageLatest === false
      ? ''
      : ((commandMode || headMode ? allControls.at(-1) : control.at(-1)) ?? '')
    const currentLedgerIds = new Set(postEntries()
      .filter((entry) => !priorLedgerIds.has(entry.id)).map((entry) => entry.id))
    const passage = renderPassage({
      ledgerCurrentIds: currentLedgerIds,
      control: commandMode || headMode ? [] : control,
      commandState: commandBlock,
      board: commandMode ? '' : board,
      controlOmitted: commandMode || headMode ? 0 : windowed.omitted,
      // Derived intent, the verbatim wording that still governs, and a pointer
      // for the rest. Rendering quotes independently of this would give the file
      // two copies of the same request.
      headText: head?.text ?? '',
      latestNumber: latestControlNo,
      // Keep requirement numbers stable when quotes are cut, so a state line
      // like "req#30" still names the same request on display.
      controlNumbers: commandMode ? [] : windowed.indices.map((index) => index + 1),
      controlPreviews: previewedControls,
      latestControl: latestControlText,
      // Ranking signal for the budget: rows that share a term with the newest
      // request fill first, rows about unrelated files fall behind. Mechanical
      // overlap only — the engine never judges meaning.
      relevanceTerms: significantTerms(latestControlText),
      ledger: ledgerForPassage,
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
      recent: settings.passageRecent === false ? '' : recentChanges(receiptRows),
      receipts,
      index,
      indexCompact: true,
      indexLabelChars: settings.evidenceIndexLabelChars ?? 48,
      // The value pool rendered as `[V351] read_evidence #2378` — an address with
      // no value, 15 rows of it. It answered nothing the index does not already
      // name, so the section is empty and its bytes go to the ledger.
      values: [],
      budget,
      dropped,
    })
    const reasonText = Object.entries(telemetry.reasons ?? {})
      .sort((a, b) => b[1] - a[1])
      .map(([reason, count]) => `${reason}=${count}`)
      .join(', ')
    // Checkpoint body carries only the degradation that changes how the
    // checkpoint should be read. Per-segment rejections and the reason
    // histogram are diagnostics: they go to telemetry and the compaction
    // journal, where a developer can act on them, and stay out of the bytes a
    // resuming model pays for and cannot use.
    const degradedLines = gaps.filter((line) => /^(?:no provider\/model|journal:|region:)/.test(line))
    const gapText = degradedLines.length > 0
      ? `## Extraction gaps\n${degradedLines.map((line) => `- ${line}`).join('\n')}`
      : ''
    telemetry.diagnostics = {
      gaps: [...gaps],
      reasons: { ...(telemetry.reasons ?? {}) },
      ...(reasonText === '' ? {} : { reasonText }),
    }
    telemetry.control = {
      sourceBytes: allControls.reduce((sum, item) => sum + byteLength(item), 0),
      keptBytes: commandMode
        ? byteLength(commandBlock)
        : control.reduce((sum, item) => sum + byteLength(item), 0),
      omitted: commandMode ? 0 : windowed.omitted,
      cap: settings.controlMaxBytes ?? 0,
      mode: settings.controlMode,
      // Retention is not a byte cap: these are the counts that say whether a
      // request's own words survived, which the byte totals cannot answer.
      head: head === null
        ? null
        : {
            bytes: byteLength(head.text),
            kept: head.kept,
            omitted: head.omitted,
            verified: head.verified,
            degraded: head.degraded,
          },
    }
    const body = passage !== '' ? passage : 'State: no verified work recorded in this region.'
    const withGaps = gapText === '' ? body : `${body}\n\n${gapText}`
    // `renderPassage` spent the budget; appending after it could push the
    // checkpoint past the ceiling it was trimmed to.
    const ordinaryText = gapText === '' || byteLength(withGaps) <= budget ? withGaps : body
    // Experiment only; do not change head/command/preview/default semantics.
    let text = ordinaryText
    if ((settings.nosigExactControlPresentation === true || settings.nosigTemplateControlPresentation === true) && !commandMode && !headMode &&
        denoise !== null && windowed.omitted === 0 && previewedControls === 0 &&
        windowed.indices.length === controlEntriesNow.length &&
        windowed.indices.every((n,i)=>n===i)) {
      const entries = []
      for (let i=0;i<controlEntriesNow.length;i++) {
        const entry=controlEntriesNow[i]
        const event=Number.isSafeInteger(entry.seq)?eventAt(agent.session,entry.seq):undefined
        if(!event)break
        let source
        try{source=agent.session.deriveEventMessage(event)}catch{break}
        const kind=source?.source?.kind
        if(source?.role!=='user'||!['user','goal'].includes(kind)||toolResultOf(source)!==undefined)break
        const original=(kind==='goal'?goalObjective(projectMessageText(source)):projectMessageText(source)).trim()
        if(original!==entry.text||original!==control[i])break
        entries.push({number:i+1,seq:entry.seq,kind,text:original})
      }
      if(entries.length===controlEntriesNow.length){
        const presentation=selectControlPresentation({checkpoint:ordinaryText,entries,fullWindow:true,budget,templates:settings.nosigTemplateControlPresentation===true})
        text=presentation.text
        telemetry.control.presentation={used:presentation.used,savedBytes:presentation.savedBytes,reason:presentation.reason??null,...(presentation.format?{format:presentation.format,groups:presentation.groups,grouped:presentation.grouped}:{})}
      }
    }
    assertCheckpointCeiling(text,settings.payload)
    if (settings.nosigMultiSourceRefs === true && postEntries().some(row => Array.isArray(row.sourceSeqs))) {
      if (journal.storage.writeFailed || byteLength(text) > budget)
        throw new Error('wsc multi-source: durable source list or checkpoint budget unavailable; compaction declined')
    }
    if (storedState === null || text.length === 0) throw new Error('wsc: state_required')
    if (sourceBytes >= 8000 && byteLength(text) >= sourceBytes * 0.85) {
      // A tiny region can be nearly as large as its checkpoint without the
      // checkpoint being wrong; the ratio only means something above a floor.
      throw new Error('wsc: checkpoint_not_smaller')
    }
    if(elideUnusedProjection)telemetry.localProjectionElision={projectionElided:skipProjection,postLedgerBuilds}
    WscCompactionEngine.#owner(this).#recordTelemetry(agent, {
      nosig: telemetry,
      control: telemetry.control,
      stateSnapshot: storedState,
      strategy: 'nosig',
      throughSeq: rows.at(-1)?.seq ?? null,
    })
    this.ctx.logger.info(
      `wsc nosig checkpoint: ${byteLength(text)} bytes (budget ${budget}) from ${sourceBytes} shadowed bytes; ` +
        `${telemetry.segments} segments, ${telemetry.accepted} entries, ` +
        `${telemetry.rejected} rejected, ${telemetry.recovered} re-cited, ` +
        `${telemetry.converted} ref-converted, ` +
        `${telemetry.gaps} gaps, ${telemetry.retried ?? 0} retries (${telemetry.mode})`,
    )
    writeStatus(agent.session.id, {
      phase: 'prepared',
      fromTokens: selectedRange.getStore()?.tokens,
      toTokens: summaryTokens(this.ctx.tokenMeter, [{ type: 'text', text }]),
      segmentsDone: statusProgress.total > 0 ? statusProgress.total : statusProgress.done,
      segmentsTotal: statusProgress.total > 0 ? statusProgress.total : null,
      accepted: telemetry.accepted,
      gaps: telemetry.gaps,
      retried: telemetry.retried ?? 0,
    })
    return {
      summary: [{ type: 'text', text }],
      state: storedState,
      nextState: nextMark,
      ...(authorization ? {authorizationContract:true} : {}),
      provider: typeof provider === 'string' && provider !== '' ? provider : 'wsc',
      model: typeof model === 'string' && model !== '' ? model : 'nosig',
      // The native event carries one auxiliary-call usage; for nosig that is the
      // whole extraction pass, so cost audits read it natively. A pass whose
      // requests all failed still spent round trips, so it reports too.
      ...(extractionUsage.attempts === 0
        ? {}
        : {
            usage: {
              inputTokens: extractionUsage.inputTokens,
              outputTokens: extractionUsage.outputTokens,
              cacheReadTokens: extractionUsage.cacheReadTokens,
            },
          }),
      // The ready record below is digest-matched to this summary, so it can
      // carry the extraction stats past a process restart or a replayed event.
      wsc: { telemetry: { nosig: telemetry, control: telemetry.control } },
    }
  }

  async #summarizeCheckpoint(input, agent, signal, settings) {
    const isCheckpointSource = source =>
      source !== undefined && source !== null && isCompactCheckpointSource(source)
    const continuity = settings.selection !== 'basic' && settings.continuityReceipts
      ? prepareContinuity(input, agent.session, isCheckpointSource,
        { includeControlledReads: settings.stateSelectionContext === true })
      : undefined
    if (settings.selection === 'selective') {
      // A model-selected checkpoint costs a full transcript request. Below the
      // configured region size the deterministic extractor carries the same
      // control/errors/receipts for free; paying a model there is pure loss.
      if (settings.selectionMinTokens > 0) {
        const measured = selectedRange.getStore()
        const regionTokens = Number.isFinite(input.shadowedTokenCount) ? input.shadowedTokenCount
          : measured?.agent === agent ? measured.tokens : Math.ceil(JSON.stringify(input.messages ?? []).length / 4)
        if (regionTokens < settings.selectionMinTokens) {
          return WscCompactionEngine.#owner(this).#summarizeDeterministic.call(this, input, agent, settings, isCheckpointSource, continuity)
        }
      }
      const selected = await WscCompactionEngine.#owner(this).#summarizeSelective.call(this, input, agent, signal, settings, isCheckpointSource, continuity)
      if (selected !== null) return selected
      // A selective pass can legitimately return no usable quote (the model
      // returned nothing, or every quote was ambiguous). Throwing here turns
      // one failed selection into repeated compaction attempts, each paying a
      // model call. Fall back to the deterministic checkpoint instead.
      this.ctx.logger.warn('wsc selective checkpoint unavailable; falling back to deterministic')
    }
    if (settings.selection === 'basic') {
      const basic = await super.summarize(input, agent, signal)
      const state = mechanicalCheckpointState()
      return { ...basic, state, summary: [
        { type: 'text', text: renderCheckpointState(state) },
        { type: 'text', text: '## Evidence (supporting only)\nNative model account' },
        ...basic.summary,
      ] }
    }

    return WscCompactionEngine.#owner(this).#summarizeDeterministic.call(this, input, agent, settings, isCheckpointSource, continuity)
  }

  #summarizeDeterministic(input, agent, settings, isCheckpointSource, continuity, values = [], workState = null) {
    if (continuity && (sessionEvents(agent.session).at(-1)?.seq ?? 0) !== continuity.throughSeq) {
      throw new Error('wsc: continuity_source_advanced')
    }
    const { text, state, sourceBytes, budget, control } = buildCheckpoint(input, {
      isCheckpointSource,
      continuity,
      denoise: settings.denoise === true,
      controlItemCap: settings.controlItemCap,
      payload: settings.payload,
      workingset: settings.workingset,
      outputs: settings.outputs,
      values,
      ...(workState === null ? {} : { state: workState }),
      structuredState: true,
      stateRows: settings.stateRows,
      dedupeCarriedState: settings.dedupeCarriedState,
    })
    WscCompactionEngine.#owner(this).#recordTelemetry(agent, { control })
    if (!state || text.length === 0) throw new Error('wsc: state_required')
    assertCheckpointCeiling(text,settings.payload)
    if (byteLength(text) >= sourceBytes * 0.85) throw new Error('wsc: checkpoint_not_smaller')

    this.ctx.logger.info(
      `wsc checkpoint: ${byteLength(text)} bytes (budget ${budget}) from ${sourceBytes} shadowed bytes`,
    )
    return {
      summary: [{ type: 'text', text }],
      state,
      provider: 'wsc',
      model: 'deterministic',
    }
  }

  /**
   * One small request for the state narrative.
   *
   * The checkpoint is already assembled at this point, so the request costs one
   * short turn instead of the full region, and the answer is prose the model
   * judged from what the checkpoint actually carries.
   */
  async #stateNarrative(agent, signal, settings, checkpointText, gaps, provider, model) {
    const assembler = new BlockAssembler()
    try {
      for await (const chunk of this.ctx.llm.stream({
        provider,
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: checkpointText },
              {
                type: 'text',
                text:
                  Array.isArray(gaps) && gaps.length > 0
                    ? `Verified gaps (harness facts, not guesses):\n${gaps.join('\n')}`
                    : 'Verified gaps: none.',
              },
              { type: 'text', text: STATE_INSTRUCTION },
            ],
          },
        ],
        maxTokens: 1200,
        sessionId: agent.session.id,
        purpose: 'compaction',
        ...(signal === undefined ? {} : { signal }),
      })) assembler.push(chunk)
    } catch (error) {
      if (signal?.aborted === true) throw error
      this.ctx.logger.warn(`wsc state narrative failed: ${error instanceof Error ? error.message : String(error)}`)
      return ''
    }
    const text = assembler
      .blocks()
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim()
    return text.length <= settings.state.cap ? text : ''
  }

  async #summarizeSelective(input, agent, signal, settings, isCheckpointSource, continuity) {
    const selection = {
      attempted: true,
      parsed: false,
      quotes: 0,
      spans: 0,
      fragments: 0,
      droppedAmbiguous: 0,
      droppedFacts: 0,
      hasOutput: false,
      finish: null,
      outputTokens: null,
      maxTokens: settings.selectionMaxTokens ?? MAX_SELECTION_TOKENS,
      fallbackReason: null,
    }
    WscCompactionEngine.#owner(this).#recordTelemetry(agent, { selection })

    const header = agent.session.requestHeader()?.config
    const provider = header?.provider ?? agent.options?.provider
    const model = header?.model ?? agent.options?.model
    if (typeof provider !== 'string' || typeof model !== 'string' || provider === '' || model === '') {
      selection.fallbackReason = FALLBACK.noProvider
      return null
    }

    const scopedSelection = settings.stateSelectionContext === true && settings.continuityReceipts === true
    const previousState = scopedSelection ? carryCheckpointState(continuity?.state, settings.stateRows) : null
    // H1/H3: the ledger's current entries lead the checkpoint, and the delta
    // since the last installed presentation tells the model what moved.
    const ledger = WscCompactionEngine.#owner(this).#ledgerState.call(this, agent.session)
    if (ledger !== null) WscCompactionEngine.#owner(this).#recordTelemetry(agent, { ledger: { refs: ledger.refs, changes: ledger.changes } })

    // Mandatory content is priced before the model call: when control messages
    // and prior checkpoints already exceed the view budget, no safe checkpoint
    // exists and the request must not be sent.
    const bound = mandatoryLowerBound(input, { isCheckpointSource, payload: settings.payload, controlItemCap: settings.controlItemCap })
    if (continuity && byteLength(continuity.control) >= bound.budget) return null
    if (!continuity && bound.mandatoryBytes >= bound.budget) {
      throw new Error(
        `wsc: mandatory view budget exhausted (${bound.mandatoryBytes} >= ${bound.budget} bytes)`,
      )
    }

    const assembler = new BlockAssembler()
    // Line addressing exists because output tokens are what a compaction
    // mostly spends: asking for quotes costs ~3.4k output tokens to keep ~550
    // tokens of text, asking for line numbers costs a few hundred.
    const rangeMode = settings.selectionAddress === 'lines'
    const instruction = rangeMode ? SELECTION_INSTRUCTION_RANGES : SELECTION_INSTRUCTION
    // The model can only address a message by name when the request shows the
    // same numbering the engine resolves against, so the region is projected as
    // a numbered transcript. Quotes are still verified against the original
    // bytes; the labels exist only inside this request.
    const transcript = numberedTranscript(input.messages, {
      toolText: settings.payload.toolText >= 1,
      lineNumbers: rangeMode,
      ...(scopedSelection ? { omit: message => isCheckpointSource(message.source) } : {}),
    })
    if (scopedSelection && !transcript.addressable) return null
    const messages = transcript.addressable
      ? [
          {
            role: 'user',
            content: [
              ...(scopedSelection ? [
                { type: 'text', text: continuity.control },
                { type: 'text', text: continuity.runtime },
                { type: 'text', text: previousState
                  ? `Previous handoff state (current applicability unverified):\n${JSON.stringify(previousState)}` : '' },
              ].filter(block => block.text) : []),
              { type: 'text', text: transcript.text },
              { type: 'text', text: instruction },
            ],
          },
        ]
      : [
          ...input.messages,
          { role: 'user', content: [{ type: 'text', text: instruction }] },
        ]
    const options = {
      provider,
      model,
      messages,
      ...(scopedSelection || input.tools === undefined ? {} : { tools: [...input.tools] }),
      maxTokens: settings.selectionMaxTokens ?? MAX_SELECTION_TOKENS,
      sessionId: agent.session.id,
      purpose: 'compaction',
      ...(signal === undefined ? {} : { signal }),
    }

    try {
      for await (const chunk of this.ctx.llm.stream(options)) assembler.push(chunk)
    } catch (error) {
      if (signal?.aborted === true) throw error
      const message = error instanceof Error ? error.message : String(error)
      selection.fallbackReason = FALLBACK.requestError
      this.ctx.logger.warn(`wsc selection request failed: ${message}`)
      return null
    }

    const finish = assembler.finish
    selection.finish = finish?.kind ?? null
    selection.outputTokens = assembler.usage?.outputTokens ?? null
    if (finish?.kind !== 'stop') {
      if (signal?.aborted === true) throw new Error('wsc selection request aborted')
      selection.fallbackReason = FALLBACK.unfinished
      this.ctx.logger.warn('wsc selection request did not finish; using deterministic extraction')
      return null
    }

    const rawOutput = assembler.blocks()
    const text = rawOutput
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')
    selection.hasOutput = text.trim().length > 0
    const selectionResult = rangeMode ? parseSelectionRanges(text) : parseSelection(text)
    selection.address = rangeMode ? 'lines' : 'quotes'
    selection.ranges = selectionResult.ranges?.length ?? 0
    // The two parsers return different shapes: quotes mode carries quotes,
    // spans and fragments, line mode carries ranges. Read both through the same
    // optional accessors, or a range-mode result throws on a missing list and
    // the compaction never completes.
    selection.quotes = selectionResult.quotes?.length ?? 0
    selection.spans = selectionResult.spans?.length ?? 0
    selection.fragments = selectionResult.fragments?.length ?? 0
    if (
      selection.quotes === 0 &&
      selection.spans === 0 &&
      selection.fragments === 0 &&
      selection.ranges === 0
    ) {
      // Distinguishing "the model said nothing" from "it answered but the
      // object did not parse" is the whole point of the ledger field.
      selection.fallbackReason = selection.hasOutput ? FALLBACK.unusable : FALLBACK.emptyOutput
      this.ctx.logger.info('wsc selection returned no usable selection; using deterministic extraction')
      return null
    }

    const proposedState = scopedSelection
      ? preservePriorOpenScope(selectionResult.state, previousState, settings.stateRows)
      : selectionResult.state
    if (scopedSelection && proposedState === null) return null
    const buildOptions = {
      quotes: selectionResult.quotes ?? [],
      selectionAddress: rangeMode ? 'lines' : 'quotes',
      facts: selectionResult.facts,
      state: proposedState || '',
      ledger,
      // A checkpoint without state is not a handoff; it is an evidence dump.
      requireState: true,
      structuredState: true,
      stateRows: settings.stateRows,
      dedupeCarriedState: settings.dedupeCarriedState,
      continuity,
      ...(transcript.addressable
        ? {
            spans: selectionResult.spans ?? [],
            fragments: selectionResult.fragments ?? [],
            ranges: selectionResult.ranges ?? [],
          }
        : {}),
      toolText: settings.payload.toolText >= 1,
      // The narrative is derived from this checkpoint; it cannot replace
      // file evidence that was removed before the narrative was generated.
      isCheckpointSource,
      controlItemCap: settings.controlItemCap,
      payload: settings.payload,
      workingset: settings.workingset,
      outputs: settings.outputs,
    }
    let checkpoint = buildSelectiveCheckpoint(input, buildOptions)
    if (
      checkpoint === null ||
      checkpoint.text.length === 0 ||
      byteLength(checkpoint.text) >= checkpoint.sourceBytes * 0.85
    ) {
      // Name the exact condition: "the model offered nothing usable" and "the
      // checkpoint was not smaller than its region" need different fixes, and
      // the ledger used to collapse both into one reason.
      selection.fallbackReason = FALLBACK.rejected
      selection.rejectedBecause =
        checkpoint === null
          ? 'no-quote-bound'
          : checkpoint.text.length === 0
            ? 'empty-text'
            : 'not-smaller'
      selection.offered =
        (selectionResult.quotes?.length ?? 0) +
        (selectionResult.fragments?.length ?? 0) +
        (selectionResult.ranges?.length ?? 0)
      return null
    }

    selection.parsed = true

    // The state narrative is its own small request. Asking for it as an extra
    // field of the selection contract did not work: the model answers the task
    // it was given and drops appended fields (measured 0/3 runs emitted it).
    if (settings.state !== undefined && !selectionResult.state) {
      const gaps = buildVerificationState(input.messages)
      const narrative = await WscCompactionEngine.#owner(this).#stateNarrative.call(this, agent, signal, settings, checkpoint.text, gaps, provider, model)
      if (narrative.length > 0) {
        const withState = buildSelectiveCheckpoint(input, {
          ...buildOptions,
          state: narrative,
          stateCap: settings.state.cap,
        })
        if (
          withState !== null &&
          withState.text.length > 0 &&
          byteLength(withState.text) < withState.sourceBytes * 0.85
        ) {
          checkpoint = withState
          selection.stateChars = narrative.length
        }
      }
    }

    if (continuity && (sessionEvents(agent.session).at(-1)?.seq ?? 0) !== continuity.throughSeq) {
      throw new Error('wsc: continuity_source_advanced')
    }
    assertCheckpointCeiling(checkpoint.text,settings.payload)
    selection.droppedAmbiguous = checkpoint.droppedAmbiguous
    selection.droppedFacts = checkpoint.droppedFacts
    WscCompactionEngine.#owner(this).#recordTelemetry(agent, { control: checkpoint.control, payload: checkpoint.payload })

    this.ctx.logger.info(
      `wsc selective checkpoint: ${checkpoint.selectedCount} quotes ` +
        `(${checkpoint.droppedAmbiguous} ambiguous/missing dropped), ` +
        `${checkpoint.judgmentCount} judgments (${checkpoint.droppedFacts} unsourced dropped), ` +
        `${byteLength(checkpoint.text)} bytes from ${checkpoint.sourceBytes} shadowed bytes`,
    )
    return {
      summary: [{ type: 'text', text: checkpoint.text }],
      state: checkpoint.state,
      rawOutput,
      llmStreamCall: true,
      provider,
      model,
      maxTokens: settings.selectionMaxTokens ?? MAX_SELECTION_TOKENS,
      judgments: checkpoint.keptFacts ?? [],
      ...(assembler.usage === undefined ? {} : { usage: assembler.usage }),
    }
  }

  async resolveWscPressureSpec(agent, signal, settings = this.ctx.get('wscConfig')?.value) {
    if (settings === undefined || settings.mode === 'off') return null
    const session = agent.session
    const target = routedTarget(session)
    if (target === undefined) return

    const info = await this.ctx.llm.resolveModelInfo(target.provider, target.model, signal)
    const capacity = info?.context?.contextWindow
    if (!Number.isInteger(capacity) || capacity <= 0) return

    const reserved = session.requestHeader()?.config?.maxTokens ?? info.defaultMaxTokens ?? 0
    const usable = capacity - Math.max(0, Math.trunc(reserved))
    if (usable <= 0) return

    // Capacity basis is mutually exclusive: a share of the working window or a
    // fixed token cap. The working window is the model's usable window bounded
    // by `effectiveWindowTokens` (0 keeps the model window).
    const working = capacityWindow(usable, settings.effectiveWindowTokens)
    const budget =
      settings.capacityMode === 'tokens'
        ? Math.min(working, Math.max(1024, Math.trunc(settings.capacityTokens)))
        : Math.max(1, Math.floor((working * settings.capacityPercent) / 100))

    const plan = thresholdPlan({
      warnTokens: settings.warnTokens,
      forceMarginRatio: settings.forceMarginRatio,
      forceMarginTokens: settings.forceMarginTokens,
      warnRatio: settings.warnRatio,
      forceRatio: settings.forceRatio,
      budget,
      capacity,
    })
    return {capacity,usable,budget,plan,thresholdTokens:plan.forceTokens ?? Math.ceil(budget * plan.forcePercent / 100),retainTokens:Math.floor(budget * settings.retainRatio)}
  }

  async #consider(agent, signal) {
    const settings = this.ctx.get('wscConfig')?.value
    if (process.env.WSC_DEBUG === '1' && !this.#debugged) {
      this.#debugged = true
      process.stderr.write(`wsc settings: ${JSON.stringify(settings ?? null)}\n`)
    }
    if (settings === undefined || settings.mode === 'off') return

    const session = agent.session
    const spec = await this.resolveWscPressureSpec(agent, signal, settings)
    if (!spec) return
    const {capacity, usable, budget, plan} = spec
    let measurement = this.ctx.tokenMeter.measure(session)
    const warnPercent = plan.warnPercent
    const forcePercent = plan.forcePercent
    if (settings.warnTokens > 0 && plan.mode === 'ratio' && !this.thresholdWarned.has(session)) {
      // A 512K threshold on a 256K budget would silently fall back to the
      // ratios; say so once instead of letting the deployment look configured.
      this.thresholdWarned.add(session)
      this.ctx.logger.info(
        `wsc compaction: warnTokens ${settings.warnTokens} is not below the working budget ${budget}; `
        + `using warnRatio/forceRatio ${warnPercent}/${forcePercent}`,
      )
    }
    const requested = this.pending.has(session)
    if (!requested && this.cooldown.active(session)) {
      // A failed compaction just left the history intact; retrying now would
      // spend the same request against the same failure.
      this.ctx.logger.info(
        `wsc compaction skipped: decline cooldown `
        + `${Math.ceil(this.cooldown.remaining(session) / 1000)}s remaining`,
      )
      return
    }

    const decision = () => adjust(
      decide(measurement.totalTokens, budget, {
        modelRequested: requested,
        notified: this.notified.has(session),
        warnPercent,
        forcePercent,
        warnTokens: plan.warnTokens,
        forceTokens: plan.forceTokens,
      }),
      forcePercent,
      plan.forceTokens,
    )
    let timing = decision()
    if (settings.mode === 'active' && settings.pruneBeforeCheckpoint && timing.action === 'capacity') {
      const pruner = this.ctx.get('toolResultPruner')
      if (pruner !== undefined) {
        pruner.pruneSession(session)
        measurement = this.ctx.tokenMeter.measure(session)
        timing = decision()
      }
    }

    if (settings.mode === 'shadow') {
      this.ctx.logger.info(
        `wsc shadow: ${usedPercent(timing.tokens, timing.capacity)}% ` +
          `(${timing.tokens}/${timing.capacity}), action=${timing.action}, notify=${timing.notify}`,
      )
    }

    if (timing.action === 'keep') {
      if (settings.mode === 'shadow') return
      const belowWarn = plan.warnTokens !== null
        ? measurement.totalTokens < plan.warnTokens
        : measurement.totalTokens * 100 < budget * warnPercent
      if (belowWarn) {
        this.notified.delete(session)
        return
      }
      if (!timing.notify) return
      this.notified.add(session)
      this.#notice(agent, timing, plan)
      return
    }

    const retainTokens = Math.floor(budget * settings.retainRatio)

    // A request that cannot reclaim a meaningful share of the budget is a full
    // selection round trip for a few thousand tokens: the context regrows past
    // the trigger within a couple of steps and the run thrashes. The request is
    // consumed either way, so a skipped call does not stay pending.
    const admission = admitCompaction(timing, {
      budget,
      retainTokens,
      minReclaimRatio: settings.minReclaimRatio ?? 0,
    })
    if (!admission.admit) {
      this.pending.delete(session)
      this.ctx.logger.info(
        `wsc compaction skipped (${timing.action}): reclaim ~${admission.reclaimTokens} tokens ` +
          `is below the ${admission.floor}-token floor`,
      )
      return
    }

    const range = selectCompactableRange(session, measurement, retainTokens, toolPairingBalancedBefore, settings.strategy === 'nosig' && settings.nosigTurnBoundaryAlignment === true, admission.floor)
    if (range === null) return

    this.pending.delete(session)
    this.notified.delete(session)
    this.#recordTelemetry(agent, {
      timing: {
        action: timing.action,
        tokens: timing.tokens,
        capacity: timing.capacity,
        retainTokens,
        reclaimTokens: admission.reclaimTokens,
        rangeTokens: range.tokens,
        ...(range.boundaryAlignment?{boundaryAlignment:range.boundaryAlignment}:{}),
        reason: admission.reason,
      },
    })

    const compact = () => this.compactRegion(range.start, range.end, agent, signal)
    // The one-line chat status starts before the first model call: the pause is
    // what makes a healthy compaction look like a hung model.
    writeStatus(session.id, {
      phase: 'running',
      fromTokens: range.tokens,
      manual: requested,
      action: timing.action,
      segmentsDone: 0,
      segmentsTotal: null,
      accepted: 0,
      retried: 0,
      gaps: 0,
      inputTokens: 0,
      outputTokens: 0,
      calls: 0,
      toTokens: null,
      message: '',
      startedAt: new Date().toISOString(),
    })
    // The range is carried through the async compaction so the checkpoint can
    // address region rows by their durable seq (value keys, verification).
    let result
    try {
      result = await selectedRange.run(
        { agent, tokens: range.tokens, start: range.start, end: range.end },
        compact,
      )
    } catch (error) {
      // A cancelled compaction is the caller's decision, not a provider
      // failure, so it must not pause the next legitimate attempt.
      const message = error instanceof Error ? error.message : String(error)
      const cancelled = signal?.aborted === true || error?.code === 'ABORTED'
        || /abort|cancel/i.test(message)
      writeStatus(session.id, {
        phase: cancelled ? 'cancelled' : 'declined',
        message: message.slice(0, 160),
      })
      if (!cancelled) {
        this.cooldown.block(session, DECLINE_COOLDOWN_MS)
        this.ctx.logger.info(
          `wsc compaction declined; automatic retries paused ${DECLINE_COOLDOWN_MS / 1000}s`,
        )
      }
      throw error
    }
    this.cooldown.clear(session)
    writeStatus(session.id, {
      phase: 'done',
      message: '',
      fromTokens: Number.isFinite(result.shadowedTokenCount) ? result.shadowedTokenCount : range.tokens,
      toTokens: summaryTokens(this.ctx.tokenMeter, result.summary),
    })
    this.ctx.logger.info(
      `wsc compaction (${timing.action}): shadowed ${result.shadowedSeqs.length} surface nodes, ` +
        `~${result.shadowedTokenCount} tokens (reclaim ~${admission.reclaimTokens}, ${admission.reason})`,
    )
    return result
  }

  /**
   * Manual `/compact` arrives through the shipped `compactNow`, which selects a
   * range and calls `this.summarize`. Left inherited it bypassed the status
   * strip, and `summarize` fell back to the native summarizer whenever
   * `mode !== 'active'` — so an explicit request published a native checkpoint.
   * Override it to keep the explicit path inside WSC and report its status.
   */
  prepareWscAgent(agent) { this.#ensureTool(agent) }

  async compactWscPressure(agent, signal) {
    const settings = this.ctx.get('wscConfig')?.value
    if (settings?.mode !== 'active') throw new Error('wsc active configuration required')
    this.#ensureTool(agent)
    return (await this.#consider(agent, signal)) ?? null
  }

  async compactNow(agent, signal, sourceCommandId) {
    const session = agent?.session
    if (session === undefined) return super.compactNow(agent, signal, sourceCommandId)
    this.manual.add(session)
    this.manualLegacyBlocked.delete(session)
    let tokens = 0
    try {
      tokens = this.ctx.tokenMeter?.measure(session)?.totalTokens ?? 0
    } catch { tokens = 0 }
    writeStatus(session.id, {
      phase: 'running',
      fromTokens: tokens,
      manual: true,
      action: 'model',
      segmentsDone: 0,
      segmentsTotal: null,
      accepted: 0,
      retried: 0,
      gaps: 0,
      inputTokens: 0,
      outputTokens: 0,
      calls: 0,
      toTokens: null,
      message: '',
      startedAt: new Date().toISOString(),
    })
    try {
      const result = await super.compactNow(agent, signal, sourceCommandId)
      writeStatus(session.id, {
        phase: 'done',
        manual: true,
        action: 'model',
        message: result === null ? 'No compactable history yet.' : '',
        fromTokens: Number.isFinite(result?.shadowedTokenCount) ? result.shadowedTokenCount : tokens,
        toTokens: result === null ? null : summaryTokens(this.ctx.tokenMeter, result.summary),
      })
      return result
    } catch (error) {
      const legacyBlocked = signal?.aborted !== true && this.manualLegacyBlocked.has(session)
      const message = legacyBlocked
        ? 'Legacy session: use 1.2.7-bate or verified migration.'
        : error instanceof Error ? error.message : String(error)
      writeStatus(session.id, {
        phase: signal?.aborted === true ? 'cancelled' : 'declined',
        manual: true,
        action: 'model',
        message: message.slice(0, 160),
      })
      if (legacyBlocked) {
        const blocked = new Error(message, { cause: error })
        blocked.code = 'WSC_LEGACY_IDENTITY_REBUILD_REQUIRED'
        throw blocked
      }
      throw error
    } finally {
      this.manual.delete(session)
      this.manualLegacyBlocked.delete(session)
    }
  }

  #notice(agent, timing, plan) {
    const percent = usedPercent(timing.tokens, timing.capacity)
    const hard = Number.isFinite(plan.forceTokens)
      ? `${plan.forcePercent}% (${plan.forceTokens} tokens)`
      : `${plan.forcePercent}% of capacity`
    const text = `Context pressure ${percent}% (${timing.tokens} / ${timing.capacity} tokens). ` +
      `Soft compaction threshold reached: continue to a natural break and call compact_context there; ` +
      `forced at ${hard}.`
    agent.inject(
      createUserMessage({
        content: [{ type: 'text', text }],
        source: { ...NOTICE_SOURCE, summary: `Context pressure ${percent}%` },
      }),
    )
  }
}

/** History and evidence reads show tool output: it is the region's content. */
const fullText = (message) => projectMessageText(message, { toolText: true, toolCalls: true })
// Two production shapes: replayed Claude transcripts put results in a
// `tool-result` block on a user message, while the live dsh session derives a
// role:"tool" message whose content is ordinary text blocks.
const isToolResultMessage = (message) => {
  if (message === null || message === undefined) return false
  if (message.role === 'tool') return true
  return Array.isArray(message.content) && message.content.some((block) => block?.type === 'tool-result')
}

function clip(text, max) {
  const value = String(text ?? '')
  return value.length <= max ? value : `${value.slice(0, max)}…`
}


function routedTarget(session) {
  const config = session.requestHeader()?.config
  if (config === undefined || config.provider.length === 0 || config.model.length === 0) return undefined
  return { provider: config.provider, model: config.model }
}
