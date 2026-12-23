import { bindAuthorizationRows } from './authorization-row.js'
import { parseAuthorizationJson } from './authorization-json.js'
/**
 * Single-pass handoff: one call writes both the relations and the state.
 *
 * Sixty segments meant sixty requests, sixty re-readings of context, and sixty
 * reasoning budgets for one handoff. The whole region fits the model window, so
 * the work is done once: read everything, write the relations a later turn may
 * need, and state which requests are done, open, and next.
 */
import { parseStateObject } from './reduce.js'
import { lifecycleRequestIds } from './lifecycle-contract.js'

export const SINGLE_PROMPT = [
  'The transcript above is one compacted coding-session region. Write the handoff that a different model reads before continuing, plus the relations a later turn may need.',
  'If a request asks only to compact context, this handoff fulfills it: put it in done with check 0, never in next or open. The engine publishes the checkpoint — never tell the reader to "call compact_context" or to verify the checkpoint or compactions log.',
  '{"relations":[{"key":"<subject>#<predicate>","text":"<one relation>","cites":[<m numbers>],"serves":[<u numbers>]}],' +
    '"done":[{"req":<u>,"fact":"<the exact value or outcome a later turn needs, quotes allowed>","check":<number or 0>}],' +
    '"open":[{"req":<u>,"fact":"<what is still missing>"}],' +
    '"next":[{"text":"<the next concrete action>","req":<u>}],' +    '"omitted":[{"req":<u>,"why":"<why no state>"}],' +
    '"intent":{"req":<u>,"goal":"...","constraint":"...","preference":"...","assumption":"...","pending":"..."},' +
    '"headline":"<one sentence>","headline_req":<u>,' +
    '"nextState":"none|unknown"}',
  'Rules:',
  // Durability is one test: would a later turn need this to continue the newest
  // request. Registration/mode facts fail it because the runtime re-states them.
  '- A relation is durable only if a later turn needs it to continue the newest request. Omit a value no current request depends on even when it is exact. An exception: a value the user asked you to remember stays, verbatim.',
  '- Prefer "<subject>: <state or decision> (<why>)" over "<path>: <name> = <value>"; use the value shape only when the value is the decision.',
  // One field per row. A second field is a second thing to decide, and models
  // fill it with boilerplate that is paid on every request.
  '- `fact` is the whole row: the quotable outcome (name=value pairs, the decision, the test result) verbatim — never paraphrase a path, identifier or number — plus where it came from when that matters (file, command, check). Do not write who asked or what was acknowledged; the row already carries its request number.',
  // A build anchor is not a cite: "(m888)" says where the line was read,
  // "[dc5a77a]" says which build it describes.
  '- When a relation states a number, score, count or test result and the transcript names the build or date, append it in square brackets: "[dc5a77a]", "[2026-11-15]", or both. This is not a cite: "(m888)" is where you read it. No anchor given, no bracket — never drop the relation for lack of one.',
  '- Write a ratio as passed/scored/total (e.g. 317/769/809) whenever those counts differ, so the denominator is never ambiguous.',
  '- key is "<subject>#<predicate>": subject a path or module name without spaces, predicate at most 24 characters. Reuse the same key for the same relation. cites are the [mN] labels above; serves lists the u numbers whose work appears here. Omit a relation you cannot cite, and cite the [mN tool] message when the fact came from tool output.',
  '- At most {relations} relations. One line each, at most 120 characters, no newline, no "|", no markdown.',
  '- done means the work finished AND a check that ran afterwards passed; a check that errored, aborted or reported failures leaves the request open. Two completions need no check: answered in place, and a request to compact that this handoff fulfills — both go in done with check 0.',
  // An open item is settled work that is not implemented yet. "The code is
  // unchanged" and "the user never decided" are different states, and a later
  // request moving on does not un-finish earlier work.
  '- open means the user settled the direction but the work is not done: name the remaining action and the decision behind it. Never call a settled request "only acknowledged", "not planned" or "not decided". Symmetrically, verified work stays in done even when later requests moved on — "superseded" describes scope, not completion — so never move it to omitted for that reason.',
  '- A request the user repeated is one request; report its latest state only. Never invent a request number that is not in the list.',
  // Every request is accounted for, either with a state or with a stated reason.
  // Silence is indistinguishable from an omission and cannot be audited.
  '- Every request appears in exactly one of done/open/next/omitted. "omitted" takes one short reason each (folded into another, asked for no work); do not use it for answered-in-place requests, which belong in done, and do not use it to hide work you did not read.',
  // next is the action, not the request. Restating the user's sentence there
  // makes the reader think the ask is the plan.
  '- "next" is the concrete action to take now, in imperative form, naming the file or command. Do not restate what the user asked and do not prefix it with a request number; to name the request it serves, end the line with "(承 uN)".',
  '- No action for the newest request: "next": [] with "nextState": "none". Cannot attribute an action: "next": [] with "nextState": "unknown".',
  // The intent block is a reading of the request, not a copy of it. The exact
  // wording is quoted separately by the engine, so a reader can always check.
  'Intent — newest request: all five fields. Each still-open request: goal and constraint only.',
  'goal: the outcome true when the work ends; one clause, at most 80 characters, the result not the method; do not restate the request.',
  'constraint: the hard limits the user stated — numbers and paths verbatim.',
  'preference: format or style that holds across rounds; state each once.',
  // An empty assumption is indistinguishable from "nothing was inferred", so a
  // guessed denominator gets carried forward as if it were given.
  'assumption: what you inferred and the user did not state (a denominator, a unit, a version, the file meant). Never leave it empty when you inferred something: a guessed denominator carried forward makes everything after it wrong. Mark "未验证"; name both values when two appear.',
  'pending: asked for but neither done nor open; "none" if nothing is left.',
  'headline: the first sentence a resuming model reads, at most 120 characters, saying how to read the state now — not a restatement of goal — plus headline_req (the u it comes from). An inferred clause ends with "?" (a fullwidth "？" is the user\'s own).',
  'The current value wins: a later request overrides an earlier one on the same point; a bare "继续" resolves to the latest real request, named in headline_req.',
  'Output only the JSON object. Do not call any tool and do not write a transcript.',
].join('\n')

// New contract only for explicit lifecycle-mode calls; historical replay keeps SINGLE_PROMPT.
export function lifecycleSinglePrompt(requestIds) {
  const ids = lifecycleRequestIds(requestIds)
  return SINGLE_PROMPT
    .replace('"nextState":"none|unknown"}', '"nextState":""}')
    .replace('- open means the user settled the direction but the work is not done: name the remaining action and the decision behind it. Never call a settled request "only acknowledged", "not planned" or "not decided".', '- open means the requested outcome is unfinished or unresolved: name what remains and the decision behind it. Open is not evidence of permission to start work.')
    .replace('- A request the user repeated is one request; report its latest state only. Never invent a request number that is not in the list.', '- Each listed human u number is a distinct event identity. If a repeated request refers to the same work, an earlier request may be omitted with a folded reason; never invent a request number.')
    .replace('- Every request appears in exactly one of done/open/next/omitted. "omitted" takes one short reason each (folded into another, asked for no work); do not use it for answered-in-place requests, which belong in done, and do not use it to hide work you did not read.', '- Every listed human request appears in exactly one lifecycle slot: done/open/omitted. Next is not a lifecycle slot. Omitted needs one short reason (folded, no work, or genuinely unavailable prior evidence); never omit an answered-in-place request or hide material actually visible.')
    .replace('- "next" is the concrete action to take now, in imperative form, naming the file or command. Do not restate what the user asked and do not prefix it with a request number; to name the request it serves, end the line with "(承 uN)".', '- Next is an independent concrete action to take now, only if current user authorization supports doing it. Pending work, a previous handoff, a proposed implementation, or an unverified assumption is not by itself authorization. Use req for the listed human request the action serves; text is the action only, max 160 characters. The engine renders its request identity.')
    .replace('- No action for the newest request: "next": [] with "nextState": "none". Cannot attribute an action: "next": [] with "nextState": "unknown".', '- No currently authorized action: next=[] and nextState="none". Cannot establish the currently authorized action: next=[] and nextState="unknown". If next is nonempty, omit nextState or use "". Never resume a prior Next without current authorization.')
    + `\nHuman request IDs (all, including carried; goal-only ordinals excluded): ${ids.map(id => `u${id}`).join(', ') || '(none)'}.`
}

export function authorizationSinglePrompt(requestIds) {
  const prompt = lifecycleSinglePrompt(requestIds)
  const marker = '"next":[{"text":"<the next concrete action>","req":<u>}]'
  if (!prompt.includes(marker)) throw new Error('wsc authorization schema missing')
  return prompt.replace(marker, '"next":[{"text":"<the next concrete action>","req":<u>,"authReq":<u>}]') +
    '\nThe req identifies the task served; authReq identifies the exact HUMAN request whose wording CURRENTLY authorizes the action. They may differ. Assess authorization semantically; never cite a goal, retained or future source. If no authority, output next=[] and nextState none/unknown. Prior canceled execution is not itself current authority.'
}

// R79 emits the identity/check prefix instead of facts that the existing
// renderer cannot keep. It changes no classification or working-set ordering.
export function doneArchiveSinglePrompt(prompt, maxRows) {
  if (!Number.isSafeInteger(maxRows) || maxRows < 1 || maxRows > 24) throw Error('invalid done archive cap')
  const schema = '"done":[{"req":<u>,"fact":"<the exact value or outcome a later turn needs, quotes allowed>","check":<number or 0>}]'
  if (!prompt.includes(schema)) throw Error('done archive schema missing')
  const rule = '- Every listed human request appears in exactly one lifecycle slot: done/open/omitted.'
  if (!prompt.includes(rule)) throw Error('done archive lifecycle rule missing')
  return prompt.replace(schema, '"doneArchived":[[<u integer>,<check number or 0>]],' + schema)
    .replace(rule, '- Every listed human request appears in exactly one lifecycle slot: doneArchived/done/open/omitted.')
    + `\nDone output budget: keep the same order of Done identities you would otherwise write. If more than ${maxRows} are Done, list the ordered prefix as doneArchived [req,check] pairs (no fact); write detailed done only for the last ${maxRows}. If at most ${maxRows} are Done, doneArchived=[] and write every Done fact normally. Judge every identity independently; archiving does not mean omitted or verified, and never supplies authorization. Do not archive the newest human request or any request/authorization serving a current Next; if needed, keep its detail. Use exactly one lifecycle slot per identity. Checks are current m numbers or 0, not prior guesses.`
}

export const SINGLE_RETRY_CORRECTION =
  'The previous reply was not a JSON object. Return only the JSON object; do not call any tool.'

// The model occasionally imitates the transcript it was given and answers with
// a tool-call transcript instead of the JSON handoff (observed on f36).
export const hasToolCallShape = (text) => /DSML|\[tool-call\b|<tool_call\b/i.test(String(text ?? ''))

const refNumber = (item) => {
  const bare = item.replace(/^"|"$/g, '').trim()
  const match = /^[mu]?(\d+)$/i.exec(bare)
  return match ? match[1] : null
}

// Repair only a bare user label in a request field on JSON parse failure.
// Leave text values, message IDs and range validation to their existing paths.
const quotedRefs = (text) => text
  .replace(/("(?:req|headline_req)"\s*:\s*)u([1-9][0-9]*)(?=\s*[,}])/g, (_, field, n) => field + n)
  .replace(/("(?:cites|serves)"\s*:\s*\[)([^\]]*)(\])/g, (whole, head, body, tail) => {
    const items = body.split(',').map((item) => item.trim()).filter(Boolean)
    if (items.length === 0) return whole
    const fixed = items.map((item) => refNumber(item) ?? (/^"[^"]*"$/.test(item) ? item : `"${item}"`))
    return head + fixed.join(',') + tail
  })

/**
 * Read one single-pass answer.
 *
 * Relations are returned raw: the caller verifies each cite against the same
 * numbered transcript before anything enters the ledger.
 *
 * @param {string} answer model text
 * @param {{ controlCount: number }} limits
 * @returns {{ relations: object[], state: ReturnType<typeof parseStateObject> } | null}
 */
export function readSingle(answer, limits) {
  const text = String(answer ?? '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  let parsed
  const slice = text.slice(start, end + 1)
  if (limits?.strictAuthorization === true) {
    try { parsed = parseAuthorizationJson(slice).parsed } catch { return null }
  } else {
    try { parsed = JSON.parse(slice) } catch {
      try { parsed = JSON.parse(quotedRefs(slice)) } catch { return null }
    }
  }
  if (parsed === null || typeof parsed !== 'object') return null
  const relations = Array.isArray(parsed.relations) ? parsed.relations : []
  const state = parseStateObject(parsed, limits)
  if (limits?.strictAuthorization === true) {
    if (limits.strictLifecycle !== true || typeof limits.authorizeNext !== 'function') throw new Error('wsc authorization audit required')
    const gate = limits.authorizeNext(parsed.next)
    state.next = bindAuthorizationRows(state.next, gate)
    state.authorizationContract = true
    state.authorizationFindings = gate.findings
  }
  return { relations, state, ...(limits?.omitUnusedWriterFields === true ? {unusedWriterFields:{topLevel:['intent','headline','headline_req'].filter(k=>Object.hasOwn(parsed,k)).length,relationServes:relations.filter(r=>r&&Object.hasOwn(r,'serves')).length}}:{}) }
}

// Consumer-negotiated strict single-pass contract. In quote-only mode the
// engine does not render the optional Head; per-relation serves is not
// consumed by verifyExtraction. No lifecycle or evidence field is removed.
// Keep the actual recency rule even without the unused headline output.
export function omitUnusedSingleFields(prompt) {
  const schemaIntent='"intent":{"req":<u>,"goal":"...","constraint":"...","preference":"...","assumption":"...","pending":"..."},'
  const schemaHeadline='"headline":"<one sentence>","headline_req":<u>,'
  const schemaServes=',"serves":[<u numbers>]'
  const servesRule=' serves lists the u numbers whose work appears here.'
  const begin='Intent — newest request: all five fields. Each still-open request: goal and constraint only.'
  const recency='The current value wins: a later request overrides an earlier one on the same point; a bare "继续" resolves to the latest real request, named in headline_req.'
  for(const x of [schemaIntent,schemaHeadline,schemaServes,servesRule,begin,recency]){
    if(prompt.split(x).length!==2)throw Error('wsc writer consumer contract mismatch')
  }
  const a=prompt.indexOf(begin),b=prompt.indexOf(recency,a)
  if(a<0||b<=a)throw Error('wsc writer consumer contract order')
  return (prompt.slice(0,a)+prompt.slice(b))
    .replace(schemaIntent,'').replace(schemaHeadline,'').replace(schemaServes,'').replace(servesRule,'')
    .replace(recency,'The current value wins: a later request overrides an earlier one on the same point; a bare "继续" resolves to the latest real request.')
}
