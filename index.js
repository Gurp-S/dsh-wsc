import { loadDshPackage } from './lib/resolve.js'
import { resolvePayloadPolicy } from './lib/payload.js'
import { STATUS_ROUTE, createStatusHandler } from './lib/status.js'

const { default: z } = await loadDshPackage('@deepseek-ai/schemastery')
const { Service } = await loadDshPackage('@deepseek-ai/cordis')

const clamp = (value, min, max, fallback) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback

/**
 * Mark a field live-editable where the running schemastery supports it.
 *
 * Desktop builds ship a schemastery with `Schema#volatile`; the CLI build ships
 * 3.18.1, which has no such method. Falling back to the plain default keeps the
 * schema loadable there — the policy is still read at construction, only live
 * re-editing from the Settings form is unavailable on those builds.
 */
const live = (schema, fallback) => {
  const field = schema.default(fallback)
  return typeof field.volatile === 'function' ? field.volatile() : field
}

/**
 * Live compaction policy. Every field is volatile so the Settings form can
 * rewrite it without a restart; the engine reads this service on each step.
 */
export const Config = z.object({
  mode: live(z.string(), 'active'),
  capacityMode: live(z.string(), 'ratio'),
  // Share of the usable window the region may grow to before a compaction is
  // due. 100 is the measured long-session default: on 40-round sessions it
  // compacted 16 times against 35 for the native summarizer, at about half the
  // cost. A smaller budget only spends more requests for the same result.
  capacityPercent: live(z.number().min(1).max(100), 100),
  // Working window cap in tokens. The pressure thresholds are shares of
  // min(model usable window, this cap); 0 keeps the model window unchanged.
  effectiveWindowTokens: live(z.number().step(1).min(0), 512000),
  capacityTokens: live(z.number().step(1).min(1024), 100000),
  warnRatio: live(z.number().min(0.5).max(0.95), 0.8),
  forceRatio: live(z.number().min(0.5).max(0.99), 0.85),
  // Absolute soft threshold in tokens. When positive and below the working
  // budget it replaces warnRatio; the hard line is this threshold plus
  // forceMarginRatio of the model window (or forceMarginTokens). This is how a
  // deployment whose window does not fit a ratio sets "warn at 512K, force 3%
  // of the window later" without the trigger drifting when the model changes.
  warnTokens: live(z.number().step(1).min(0), 0),
  forceMarginRatio: live(z.number().min(0).max(0.2), 0.03),
  forceMarginTokens: live(z.number().step(1).min(0), 0),
  retainRatio: live(z.number().min(0).max(0.5), 0),
  // Share of the budget a compaction must reclaim before it is worth a full
  // selection round trip. 0.15 skips compactions that would reclaim almost
  // nothing; it was the measured default on 40-round sessions.
  minReclaimRatio: live(z.number().min(0).max(1), 0.15),
  selection: live(z.string(), 'selective'),
  // nosig keeps the benchmark's extraction semantics (numbered segment, cited
  // ledger, engine-rendered state) while the trigger stays pressure-driven.
  strategy: live(z.string(), 'nosig'),
  nosigVerification: live(z.string(), 'literal'),
  // Reject extracted relations that carry no `<subject>#<predicate>` key.
  nosigKeyRequired: live(z.boolean(), false),
  nosigSegmentBytes: live(z.number().step(1).min(4096), 24000),
  // Gap between segment requests. Providers limit by request frequency, and a
  // 60-segment pass fired back to back loses most of its calls to 429s.
  nosigSegmentDelayMs: live(z.number().step(1).min(0), 0),
  nosigEntryCap: live(z.number().step(1).min(1).max(50), 5),
  nosigRevisionCap: live(z.number().step(1).min(1).max(20), 3),
  nosigLedgerBytes: live(z.number().step(1).min(400), 8000),
  // Quotes mode has no status projection, so the ranked ledger is the only
  // unbounded block. 8000 keeps the newest, highest-priority relations and
  // discloses the cut; it was the measured default on 40-round sessions.
  ledgerCapBytes: live(z.number().step(1).min(0), 8000),
  // Render the ledger as current state: fold older versions of the same
  // subject and repeated test results before the byte cap. Journal untouched.
  ledgerDenoise: live(z.boolean(), true),
  nosigMaxTokens: live(z.number().step(1).min(1024), 8192),
  // One call for the whole region. The segmented pass is a fallback, not the
  // normal path: 60 calls for one handoff was the cost problem.
  nosigSinglePass: live(z.boolean(), true),
  // The window holds roughly this many bytes of projected transcript; beyond it
  // the pass falls back to segments rather than sending a request that cannot
  // be answered in one output.
  nosigSinglePassMaxBytes: live(z.number().step(1).min(0), 2000000),
  nosigSingleRelations: live(z.number().step(1).min(10), 30),
  nosigSingleMaxTokens: live(z.number().step(1).min(1024), 65536),
  // Prepared per-request evidence rows (edits, last check) before the
  // single-pass prompt. The region A/B cut extraction output 24-50%, but the
  // Aider chain and long-40 gates showed no total-cost gain, so it is off.
  nosigSingleEvidence: live(z.boolean(), false),
  // Two-stage extraction. Map is per segment and cheap; reduce is one call that
  // writes the handoff. Off by default so existing profiles keep one stage.
  nosigReduce: live(z.boolean(), false),
  // Reasoning effort for the map stage. `low` is the measured default. `off`
  // follows the model's effort map: map it to the provider-level `none` value
  // in the model config to keep the JSON answer without reasoning tokens. The
  // dsh model schema does not accept `none`/`minimal` as effort keys.
  nosigMapReasoningEffort: live(z.string(), 'low'),
  nosigReduceMaxTokens: live(z.number().step(1).min(1024), 8192),
  nosigReduceEntries: live(z.number().step(1).min(20), 400),
  selectionMinTokens: live(z.number().step(1).min(0), 0),
  continuityReceipts: live(z.boolean(), false),
  dedupeCarriedState: live(z.boolean(), false),
  stateSelectionContext: live(z.boolean(), false),
  pruneBeforeCheckpoint: live(z.boolean(), false),
  // Byte cap per control item in the built-in checkpoint builders
  // (selection/deterministic). 0 removes that cap and leaves the decision to the
  // section budget. The nosig passage uses controlItemMaxBytes instead; the two
  // knobs are independent. The 800 default is the shipped behaviour.
  controlItemCap: live(z.number().step(1).min(0), 800),
  // Total byte cap on the nosig passage's quoted control list. 0 disables the
  // total cap; the per-request bound (controlItemMaxBytes) still applies. Shipped
  // at 0: user wording is the one block that must survive whole, and on a
  // 98-turn session every request together is still a few percent of the prompt
  // the checkpoint replaces.
  controlMaxBytes: live(z.number().step(1).min(0), 0),
  // Per-request byte bound for the nosig passage's earlier requests: an earlier
  // request larger than this is omitted whole rather than letting one pasted
  // block crowd out newer requests. The newest request is always kept verbatim;
  // 0 disables the per-item bound. This applies even when controlMaxBytes is 0.
  controlItemMaxBytes: live(z.number().step(1).min(0), 4000),
  // Deterministic preview for earlier requests above this byte size: a short
  // head/tail excerpt plus a read_history pointer instead of the full text.
  // 0 disables previews. Newest and open requests are never previewed.
  controlPreviewMaxBytes: live(z.number().step(1).min(0), 0),
  controlPreviewChars: live(z.number().step(1).min(80), 300),
  // Retention mode for user requests. Off (shipped): every request is quoted
  // verbatim in the user's own words. On: the newest requests plus every open
  // one stay verbatim, derived intent is rendered above them, and the rest
  // point at an append-only log. The derived intent paraphrased the very
  // wording the checkpoint must preserve, so it is opt-in now.
  passageHead: live(z.boolean(), false),
  // Shorten static passage labels ("User requirements", "Latest request",
  // "Evidence index", "Ledger"). Pure formatting; section body is unchanged.
  passageCompactLabels: live(z.boolean(), false),
  // Suppress the Latest request banner only when the exact text already appears
  // in the quoted requirement list. 0/off keeps the current salience banner.
  passageLatestDedupe: live(z.boolean(), false),
  // Compress the archived/superseded ledger notes to a shorter sentence while
  // keeping the counts and the journal pointer.
  passageCompactNotes: live(z.boolean(), false),
  // How many of the newest requests stay verbatim regardless of state. 3 covers
  // "the instruction, what it corrected, and the one before that".
  headVerbatimRecent: live(z.number().step(1).min(1), 3),
  // A ledger with entries must never render as an empty section: keep the
  // highest-ranked claim even when the byte cap admits none.
  ledgerFloor: live(z.boolean(), true),
  // 'quotes' keeps every user request verbatim (shipped). 'command-state' keeps
  // the first real command and reduces later ones to deterministic status lines.
  controlMode: live(z.string(), 'quotes'),
  originMaxChars: live(z.number().step(1).min(160), 1200),
  activeCommandMaxChars: live(z.number().step(1).min(120), 400),
  commandHeadChars: live(z.number().step(1).min(24), 96),
  commandSectionBytes: live(z.number().step(1).min(400), 1800),
  commandDoneLines: live(z.number().step(1).min(0).max(24), 3),
  // Mechanical progress board. Reads a PR table from a plan document in the
  // region; without one it renders nothing (done/open/next already appear in
  // the state block).
  progressBoard: live(z.boolean(), false),
  // Category prefixes inside the Open/Unknown rows: Acceptance / Blocker / Gap.
  openCategories: live(z.boolean(), false),
  // Approximate topic counts for entries dropped by the ledger byte cap.
  omittedTopics: live(z.boolean(), false),
  // Render suite pass/fail counts instead of the first output line.
  checkSummary: live(z.boolean(), false),
  // Markdown bodies keep an outline, tables and the last section instead of a
  // raw head/tail slice.
  docStructure: live(z.boolean(), false),
  // Treat pathless controls as requirements and bind them to the latest edit;
  // without it only path-bearing requests enter the work state.
  requirementTargets: live(z.boolean(), false),
  // Archive ledger facts/decisions outside the current request's scope instead
  // of spending checkpoint bytes on an earlier task.
  ledgerScope: live(z.boolean(), false),
  // Let the extraction call write up to three next actions, each attributed to
  // a user message; the deterministic promotion stands when the gate fails.
  modelNext: live(z.boolean(), false),
  // Project requirements over the accumulated controls, not only the current
  // region. Off reproduces the pre-2026-11-21 region-only projection.
  stateFromControls: live(z.boolean(), true),
  // Per-field row cap for done/open/next/unknown. The reference keeps six; a
  // long session whose requests outnumber the cap loses rows, and the
  // checkpoint is still far under its byte budget. 24 is the read-side maximum.
  stateRows: live(z.number().step(1).min(1).max(24), 6),
  // A compact newest-edit block and a latest-request banner. Both are small;
  // off reproduces the ranked-ledger-only checkpoint.
  passageRecent: live(z.boolean(), true),
  passageLatest: live(z.boolean(), true),
  // A one-sentence write-then-verify discipline at the end of every checkpoint
  // (lib/closure-rule.js). The tail placement measured no effect on E4 T3
  // (3/6 vs 3/6); it stays for the unmeasured mid-turn compaction path, off.
  closureRule: live(z.boolean(), false),
  // The measured form of the same discipline: after four retrievals in the
  // same epoch, every retrieval return ends with a conditional reminder to
  // write and verify instead of searching again. E4 T3: 6/6 vs 3/6 baseline,
  // and 11/12 vs 4/12 across both statement-suffix batches.
  closureNudge: live(z.boolean(), true),
  // Reasoning effort for the nosig extraction call. Empty inherits the
  // session's model effort. `none`/`minimal` are provider-native values, but
  // the dsh model schema does not expose them: configure `off` here and map
  // `off` to `none` in the model's reasoningEfforts instead.
  nosigReasoningEffort: live(z.string(), ''),
  // Output budget of one selection request. A reasoning model spends part of it
  // on reasoning, so this is not a JSON-size cap.
  selectionMaxTokens: live(z.number().step(1).min(1024), 4096),
  // Line addressing: the model names lines, the engine copies the bytes, so a
  // compaction spends a few hundred output tokens instead of a few thousand.
  selectionAddress: live(z.string(), 'quotes'),
  // Checkpoint payload policy (lib/payload.js). Every default below is the
  // shipped behaviour, so an unset profile is unchanged. The knobs exist to
  // test whether a bigger checkpoint stops the post-compaction re-read loop
  // measured in experiments/report/COST-ATTRIBUTION.md.
  payloadFraction: live(z.number().min(0.05).max(2), 0.35),
  payloadMaxChars: live(z.number().step(1).min(600), 24000),
  payloadQuoteMaxChars: live(z.number().step(1).min(1200), 1200),
  payloadSelectedItemCap: live(z.number().step(1).min(200), 1200),
  payloadFactMaxChars: live(z.number().step(1).min(320), 320),
  payloadJudgmentItemCap: live(z.number().step(1).min(80), 320),
  payloadVerificationItemCap: live(z.number().step(1).min(80), 220),
  payloadPriorItemCap: live(z.number().step(1).min(200), 1200),
  payloadPriorEchoDepth: live(z.number().step(1).min(0).max(8), 0),
  payloadOutputsItemCap: live(z.number().step(1).min(60), 240),
  // Project `tool-result` blocks into the selection transcript (0 = shipped).
  payloadToolText: live(z.number().step(1).min(0).max(1), 0),
  payloadOutputsItems: live(z.number().step(1).min(0).max(64), 6),
  payloadOutputsWeight: live(z.number().min(0.05).max(4), 0.2),
  // Carry the last known content of each read/written file through a compaction.
  // Off keeps the shipped behaviour: the checkpoint names files but not their
  // contents, so the model re-reads them after every compaction.
  payloadWorkingset: live(z.boolean(), false),
  payloadWorkingsetFiles: live(z.number().step(1).min(0).max(24), 6),
  payloadWorkingsetItemCap: live(z.number().step(1).min(200), 700),
  payloadWorkingsetVersion: live(z.number().step(1).min(1).max(2), 2),
  payloadWorkingsetSectionCap: live(z.number().step(1).min(400), 2500),
  // 'all' (shipped) keeps bodies for every selected file. 'edited' keeps bodies
  // only for files written/edited in the region; read-only snapshots keep their
  // path/read address without a truncated body. 'current' is stricter: a file
  // whose read snapshot is followed by an edit keeps only the edit delta until
  // it is written or re-read; a current snapshot keeps its body.
  payloadWorkingsetBodies: live(z.string(), 'all'),
  // Legacy alias of `payloadWorkingset`; either flag turns the working set on.
  passageWorkingset: live(z.boolean(), false),
  // Model-written state narrative: replaces the file-body working set with a
  // short prose description of where the work stands (settled / open / unsure).
  // The compressing model judges what is uncertain; the engine only carries it.
  payloadStateNarrative: live(z.boolean(), false),
  payloadStateCap: live(z.number().step(1).min(400).max(2000), 900),
  // Engine-side backfill of recent tool output into the selective checkpoint:
  // selection alone left most of the budget unused, so the model re-ran
  // commands to recover output the checkpoint could have carried.
  payloadBackfill: live(z.boolean(), false),
  payloadBackfillItems: live(z.number().step(1).min(0).max(24), 10),
  payloadBackfillItemCap: live(z.number().step(1).min(200), 900),
  denoise: live(z.boolean(), true),
  evidenceTool: live(z.boolean(), true),
  // How many discovery rows to publish. Zero lets the ledger and quotes own
  // the checkpoint; the fetch tools stay registered either way.
  evidenceIndexRows: live(z.number().step(1).min(0).max(20), 20),
  // Optional absolute row cap applied after historyIndex's one-per-kind floor.
  // 0 keeps the existing behaviour; values below the number of present kinds
  // drop kinds entirely.
  evidenceIndexHardRows: live(z.number().step(1).min(0).max(20), 0),
  // Compact index rendering: drop the terms field and shorten labels. This is
  // a formatting rule; row selection stays the same mechanical cap.
  evidenceIndexCompact: live(z.boolean(), false),
  evidenceIndexLabelChars: live(z.number().step(1).min(16).max(200), 48),
  // When true, a failure with neither a workspace file:line nor a recorded
  // command is not pinned as an unresolved error. This is a structural filter:
  // it never judges whether an addressed error is important.
  errorPinActionable: live(z.boolean(), false),
  // Extraction returns only relations the current ledger does not already
  // hold; unchanged restatements are the largest measured output waste.
  extractDelta: live(z.boolean(), false),
  // Receipts cite the session seq instead of a region position, so a later
  // model can fetch `#N` and a resumed checkpoint keeps a real address.
  receiptSeq: live(z.boolean(), true),
  // One compact line of evidence that earlier requests were addressed. It
  // needs the durable receipt seqs, so it stays off unless `receiptSeq` is on.
  requirementBoard: live(z.boolean(), false),
})

/**
 * Host-plane configuration owner. It lives at the profile level because the
 * Settings service projects profile entries only; the compaction engine runs
 * inside an agent preset and reads this service.
 */
export default class WscConfigService extends Service {
  static Config = Config

  constructor(ctx, config = {}) {
    super(ctx, 'wscConfig')
    // Volatile fields resolve to live cells ({ get }) under the desktop
    // schemastery; the CLI build hands plain values. Unwrap once so both
    // shapes reach the same constructor logic.
    const unwrap = (value) => {
      if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
        try { return value.get() } catch { return undefined }
      }
      return value
    }
    const options = {}
    for (const [key, value] of Object.entries(config)) options[key] = unwrap(value)
    if (process.env.WSC_DEBUG === '1') {
      process.stderr.write(`wscConfig resolved: ${JSON.stringify(options)}\n`)
    }

    const warnRatio = clamp(options.warnRatio, 0.5, 0.95, 0.8)
    const forceRatio = clamp(options.forceRatio, 0.5, 0.99, 0.85)
    const warnTokens =
      Number.isInteger(options.warnTokens) && options.warnTokens > 0 ? options.warnTokens : 0
    const forceMarginRatio = clamp(options.forceMarginRatio, 0, 0.2, 0.03)
    const forceMarginTokens =
      Number.isInteger(options.forceMarginTokens) && options.forceMarginTokens > 0
        ? options.forceMarginTokens
        : 0

    this.value = Object.freeze({
      mode: options.mode === 'shadow' || options.mode === 'off' ? options.mode : 'active',
      capacityMode: options.capacityMode === 'tokens' ? 'tokens' : 'ratio',
      capacityPercent: clamp(options.capacityPercent, 1, 100, 100),
      effectiveWindowTokens:
        Number.isInteger(options.effectiveWindowTokens) && options.effectiveWindowTokens >= 0
          ? options.effectiveWindowTokens
          : 512000,
      capacityTokens:
        Number.isInteger(options.capacityTokens) && options.capacityTokens >= 1024
          ? options.capacityTokens
          : 100000,
      warnRatio,
      forceRatio: Math.max(warnRatio, forceRatio),
      warnTokens,
      forceMarginRatio,
      forceMarginTokens,
      retainRatio: clamp(options.retainRatio, 0, 0.5, 0),
      minReclaimRatio: clamp(options.minReclaimRatio, 0, 1, 0.15),
      selection: options.selection === 'basic' || options.selection === 'deterministic' ? options.selection : 'selective',
      strategy: options.strategy === 'selection' ? 'selection' : 'nosig',
      nosigVerification: ['cite', 'quote'].includes(options.nosigVerification)
        ? options.nosigVerification : 'literal',
      // A relation without a declared key cannot be folded, and folding is the
      // only dedupe this design allows. Off by default so existing profiles
      // keep their permissive extraction.
      nosigKeyRequired: options.nosigKeyRequired === true,
      nosigSegmentBytes:
        Number.isInteger(options.nosigSegmentBytes) && options.nosigSegmentBytes >= 4096
          ? options.nosigSegmentBytes : 24000,
      nosigSegmentDelayMs:
        Number.isInteger(options.nosigSegmentDelayMs) && options.nosigSegmentDelayMs > 0
          ? options.nosigSegmentDelayMs : 0,
      nosigEntryCap:
        Number.isInteger(options.nosigEntryCap) && options.nosigEntryCap >= 1
          ? Math.min(50, options.nosigEntryCap) : 5,
      nosigRevisionCap:
        Number.isInteger(options.nosigRevisionCap) && options.nosigRevisionCap >= 1
          ? Math.min(20, options.nosigRevisionCap) : 3,
      nosigLedgerBytes:
        Number.isInteger(options.nosigLedgerBytes) && options.nosigLedgerBytes >= 400
          ? options.nosigLedgerBytes : 8000,
      ledgerCapBytes:
        Number.isInteger(options.ledgerCapBytes) && options.ledgerCapBytes >= 0
          ? options.ledgerCapBytes : 8000,
      ledgerDenoise: options.ledgerDenoise !== false,
      nosigMaxTokens:
        Number.isInteger(options.nosigMaxTokens) && options.nosigMaxTokens >= 1024
          ? options.nosigMaxTokens : 8192,
      nosigReduce: options.nosigReduce === true,
      nosigSinglePass: options.nosigSinglePass !== false,
      nosigSinglePassMaxBytes:
        Number.isInteger(options.nosigSinglePassMaxBytes) && options.nosigSinglePassMaxBytes >= 0
          ? options.nosigSinglePassMaxBytes : 2000000,
      nosigSingleRelations:
        Number.isInteger(options.nosigSingleRelations) && options.nosigSingleRelations >= 10
          ? options.nosigSingleRelations : 30,
      nosigSingleMaxTokens:
        Number.isInteger(options.nosigSingleMaxTokens) && options.nosigSingleMaxTokens >= 1024
          ? options.nosigSingleMaxTokens : 65536,
      nosigSingleEvidence: options.nosigSingleEvidence === true,
      // An unsupported effort throws before the request is sent and fails every
      // segment, so a typo must degrade to the default rather than to nothing.
      nosigMapReasoningEffort: ['off', 'low', 'high', 'max'].includes(options.nosigMapReasoningEffort)
        ? options.nosigMapReasoningEffort : 'low',
      nosigReduceMaxTokens:
        Number.isInteger(options.nosigReduceMaxTokens) && options.nosigReduceMaxTokens >= 1024
          ? options.nosigReduceMaxTokens : 8192,
      nosigReduceEntries:
        Number.isInteger(options.nosigReduceEntries) && options.nosigReduceEntries >= 20
          ? options.nosigReduceEntries : 400,
      selectionMinTokens: Number.isSafeInteger(options.selectionMinTokens) && options.selectionMinTokens >= 0
        ? options.selectionMinTokens : 0,
      continuityReceipts: options.continuityReceipts === true,
      dedupeCarriedState: options.dedupeCarriedState === true,
      stateSelectionContext: options.stateSelectionContext === true,
      pruneBeforeCheckpoint: options.pruneBeforeCheckpoint === true,
      // How the selection request addresses the region: 'quotes' copies the
      // text back (shipped), 'lines' names line ranges and the engine copies.
      selectionAddress: options.selectionAddress === 'lines' ? 'lines' : 'quotes',
      controlItemCap:
        Number.isInteger(options.controlItemCap) && options.controlItemCap >= 0
          ? options.controlItemCap
          : 800,
      controlMaxBytes:
        Number.isInteger(options.controlMaxBytes) && options.controlMaxBytes >= 0
          ? options.controlMaxBytes
          : 0,
      controlItemMaxBytes:
        Number.isInteger(options.controlItemMaxBytes) && options.controlItemMaxBytes >= 0
          ? options.controlItemMaxBytes
          : 4000,
      controlPreviewMaxBytes:
        Number.isInteger(options.controlPreviewMaxBytes) && options.controlPreviewMaxBytes >= 0
          ? options.controlPreviewMaxBytes
          : 0,
      controlPreviewChars:
        Number.isInteger(options.controlPreviewChars) && options.controlPreviewChars >= 80
          ? options.controlPreviewChars
          : 300,
      passageHead: options.passageHead === true,
      passageCompactLabels: options.passageCompactLabels === true,
      passageLatestDedupe: options.passageLatestDedupe === true,
      passageCompactNotes: options.passageCompactNotes === true,
      headVerbatimRecent:
        Number.isInteger(options.headVerbatimRecent) && options.headVerbatimRecent >= 1
          ? options.headVerbatimRecent
          : 3,
      ledgerFloor: options.ledgerFloor !== false,
      controlMode: options.controlMode === 'command-state' ? 'command-state' : 'quotes',
      originMaxChars:
        Number.isInteger(options.originMaxChars) && options.originMaxChars >= 160
          ? options.originMaxChars : 1200,
      activeCommandMaxChars:
        Number.isInteger(options.activeCommandMaxChars) && options.activeCommandMaxChars >= 120
          ? options.activeCommandMaxChars : 400,
      commandHeadChars:
        Number.isInteger(options.commandHeadChars) && options.commandHeadChars >= 24
          ? options.commandHeadChars : 96,
      commandSectionBytes:
        Number.isInteger(options.commandSectionBytes) && options.commandSectionBytes >= 400
          ? options.commandSectionBytes : 1800,
      commandDoneLines:
        Number.isInteger(options.commandDoneLines) && options.commandDoneLines >= 0
          ? Math.min(24, options.commandDoneLines) : 3,
      passageWorkingset: options.payloadWorkingset === true || options.passageWorkingset === true,
      stateFromControls: options.stateFromControls !== false,
      stateRows:
        Number.isInteger(options.stateRows) && options.stateRows >= 1
          ? Math.min(24, options.stateRows) : 6,
      passageRecent: options.passageRecent !== false,
      passageLatest: options.passageLatest !== false,
      closureRule: options.closureRule === true,
      closureNudge: options.closureNudge !== false,
      nosigReasoningEffort: typeof options.nosigReasoningEffort === 'string'
        ? options.nosigReasoningEffort.trim()
        : '',
      selectionMaxTokens:
        Number.isInteger(options.selectionMaxTokens) && options.selectionMaxTokens >= 1024
          ? options.selectionMaxTokens
          : 4096,
      payload: resolvePayloadPolicy(options),
      workingset:
        options.payloadWorkingset === true || options.passageWorkingset === true
          ? {
              maxFiles: Number.isInteger(options.payloadWorkingsetFiles)
                ? Math.max(0, options.payloadWorkingsetFiles)
                : 8,
              capChars: Number.isInteger(options.payloadWorkingsetItemCap)
                ? Math.max(200, options.payloadWorkingsetItemCap)
                : 1200,
              version: Number.isInteger(options.payloadWorkingsetVersion)
                ? options.payloadWorkingsetVersion
                : 1,
              sectionCap: Number.isInteger(options.payloadWorkingsetSectionCap)
                ? Math.max(400, options.payloadWorkingsetSectionCap)
                : 1500,
              bodies: options.payloadWorkingsetBodies === 'edited'
                || options.payloadWorkingsetBodies === 'current'
                ? options.payloadWorkingsetBodies : 'all',
            }
          : undefined,
      state:
        options.payloadStateNarrative === true
          ? {
              cap: Number.isInteger(options.payloadStateCap)
                ? Math.max(400, options.payloadStateCap)
                : 900,
            }
          : undefined,
      outputs:
        options.payloadBackfill === true
          ? {
              items: Number.isInteger(options.payloadBackfillItems)
                ? Math.max(0, options.payloadBackfillItems)
                : 10,
              cap: Number.isInteger(options.payloadBackfillItemCap)
                ? Math.max(200, options.payloadBackfillItemCap)
                : 900,
            }
          : undefined,
      denoise: options.denoise !== false,
      evidenceTool: options.evidenceTool !== false,
      evidenceIndexRows:
        Number.isInteger(options.evidenceIndexRows) && options.evidenceIndexRows >= 0
          ? Math.min(20, options.evidenceIndexRows) : 20,
      evidenceIndexHardRows:
        Number.isInteger(options.evidenceIndexHardRows) && options.evidenceIndexHardRows >= 0
          ? Math.min(20, options.evidenceIndexHardRows) : 0,
      evidenceIndexCompact: options.evidenceIndexCompact === true,
      evidenceIndexLabelChars:
        Number.isInteger(options.evidenceIndexLabelChars) && options.evidenceIndexLabelChars >= 16
          ? Math.min(200, options.evidenceIndexLabelChars) : 48,
      errorPinActionable: options.errorPinActionable === true,
      extractDelta: options.extractDelta === true,
      receiptSeq: options.receiptSeq !== false,
      // The board compares a request's seq with an edit's seq; without durable
      // seqs the comparison would mix positions with session numbers.
      requirementBoard: options.requirementBoard === true && options.receiptSeq !== false,
      progressBoard: options.progressBoard === true,
      openCategories: options.openCategories === true,
      omittedTopics: options.omittedTopics === true,
      checkSummary: options.checkSummary === true,
      docStructure: options.docStructure === true,
      requirementTargets: options.requirementTargets === true,
      ledgerScope: options.ledgerScope === true,
      modelNext: options.modelNext === true,
    })

    // The bundle ships its own Settings page; keep the schema-derived page off
    // so the two never render the same fields twice.
    ctx.inject(['settings'], (child) => {
      child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
    })

    // One-line status for the chat UI. A host without a web server (CLI) simply
    // renders no status line; the record on disk stays harmless.
    ctx.inject(['webServer'], (child) => {
      child.effect(() => {
        let server = null
        try { server = child.get('webServer') } catch { server = null }
        if (server === null || typeof server.register !== 'function') return () => {}
        const dispose = server.register({
          kind: 'exact',
          path: STATUS_ROUTE,
          handler: createStatusHandler(),
        })
        return () => { try { dispose() } catch { /* already disposed */ } }
      }, 'wsc: status route')
    })
  }
}
