/**
 * Single-pass handoff: one call writes both the relations and the state.
 *
 * Sixty segments meant sixty requests, sixty re-readings of context, and sixty
 * reasoning budgets for one handoff. The whole region fits the model window, so
 * the work is done once: read everything, write the relations a later turn may
 * need, and state which requests are done, open, and next.
 */
import { parseStateObject } from './reduce.js'

export const SINGLE_PROMPT = [
  'The transcript above is one compacted coding-session region.',
  'You are writing the handoff a different model reads before continuing, plus the relations a later turn may need.',
  'This handoff is itself the compaction the user asked for. If a request asks only to compact context with this tool, this handoff fulfills it: put that request in done with check 0, not in open or next. The engine publishes the checkpoint; never put "call compact_context" or "verify the checkpoint or compactions log" in next or open.',
  'Return only a JSON object:',
  '{"relations":[{"key":"<subject>#<predicate>","text":"<one relation>","cites":[<m numbers>],"serves":[<u numbers>]}],' +
    '"done":[{"req":<u>,"why":"<what finished it>","check":<number or 0>}],' +
    '"open":[{"req":<u>,"why":"<what is missing>"}],' +
    '"next":[{"text":"<the next concrete action>","req":<u>}],' +    '"omitted":[{"req":<u>,"why":"<why no state>"}],' +
    '"intent":{"req":<u>,"goal":"...","constraint":"...","preference":"...","assumption":"...","pending":"..."},' +
    '"headline":"<one sentence>","headline_req":<u>,' +
    '"nextState":"none|unknown"}',
  'Rules:',
  '- A relation is durable only if a later turn needs it to continue the newest user request. A value no current request depends on is not durable; omit it even when it is exact.',
  '- Do not record that a tool or plugin is registered/enabled, nor the plugin run mode ("compact_context is registered", "mode=active"). A later turn reads the tool list and the mode from the runtime; stating them only risks a stale claim. Record a relation only when the newest request depends on it.',
  '- A value the user explicitly asks to record or remember is durable: keep the exact name=value pairs verbatim, even when no later action uses them yet.',
  '- Prefer the shape "<subject>: <state or decision> (<why>)" over "<path>: <name> = <value>". Use the value shape only when the value itself is the decision.',
  '- Copy exact values from the transcript; never paraphrase a path, identifier or number.',
  // The next reader cannot tell two builds of the same number apart. An anchor
  // is written in square brackets and is NOT a cite: "(m888)" says where the
  // line was read, "[dc5a77a]" says which build it describes.
  '- When a relation states a number, score, count or test result and the transcript names the build or date, append that anchor in square brackets inside the same line: "[dc5a77a]" or "[2026-11-15]", both if known. An anchor is not a cite: "(m888)" is where you read it, not which build it describes. If no build anchor is given, keep the relation without a bracket; the engine attaches the event address where it was read. Never drop a relation for lack of a build anchor and never write "anchor missing".',
  // Three counts that look interchangeable but are not: scored rows, total
  // questions, passing questions. Spell the denominator out.
  '- A pass rate is written "passed/scored/total" (e.g. 317/769/809). Never write "317/809" when 769 rows were scored: the reader would take the wrong denominator.',
  '- Every relation carries "key": "<subject>#<predicate>" — subject is a path or module name without spaces, predicate at most 24 characters. Reuse the same key for the same relation.',
  '- cites are the [m<number>] labels above; "serves" lists the u numbers whose work appears here. Omit a relation you cannot cite.',
  '- When a relation\'s fact comes from tool output, cite the tool-result message (the [mN tool] label), not only the assistant call or a user message.',
  '- At most {relations} relations. One line each, at most 120 characters, no newline, no "|", no markdown.',
  '- done means the work finished AND a check that ran afterwards passed. A check that errored, was aborted, or reported failures is NOT verification: that request is open.',
  '- Two kinds of completion need no check: a request answered in place (no code change needed) and a request to compact that this handoff fulfills. Put both in done with check 0.',
  // An open item is settled work that is not implemented yet. The reader must
  // not mistake "the code is unchanged" for "the user never decided".
  '- open means the user already settled the direction but the work is not done: name the remaining action and the decision, e.g. "apply streaming write to upload path (decided at req#4)". Never describe a settled request as "only acknowledged", "not planned" or "not decided"; leave that wording to a request the user actually left open.',
  '- A request repeated by the user is one request; report its latest state only.',
  // Every request is accounted for, either with a state or with a stated reason.
  // Silence is indistinguishable from an omission and cannot be audited.
  '- "omitted" accounts for every request you gave no state: one short reason each (folded into another request, asked for no work, or otherwise has no state). A request must appear in exactly one of done/open/next/omitted. Do not use omitted for answered-in-place requests; those belong in done.',
  // A later request moving on does not un-finish earlier work; the reader still
  // needs to know what was verified so they do not redo it.
  '- A request that finished and was verified stays in "done" even when later requests moved on. "Superseded" describes scope, not completion: never move verified work into omitted for that reason.',
  '- Do not use omitted to hide work you simply did not read.',
  // next is the action, not the request. Restating the user's sentence there
  // makes the reader think the ask is the plan.
  '- "next" is the concrete action to take now, in imperative form, naming the file or command. Do not restate what the user asked, and do not prefix it with a request number. If you want to name the request it serves, end the line with "(承 uN)".',
  '- If the newest request asks for no action, return "next": [] with "nextState": "none". If you cannot attribute an action, "next": [] with "nextState": "unknown".',
  // The intent block is a reading of the request, not a copy of it. The exact
  // wording is quoted separately by the engine, so a reader can always check.
  'Intent — one entry for the newest request with all five fields; for each still-open request only goal and constraint.',
  'goal: what the user wants true when the work ends; one clause, at most 80 characters, the outcome not the method. Never restate the quoted request.',
  'constraint: the hard limits the user stated, quoted as the smallest clause that carries them, numbers and paths verbatim. Violating one invalidates the work.',
  'preference: format or style that stays true across rounds; violating it is still valid work. State each once.',
  'assumption: an inference the user did not state — a denominator, a unit, a version, the file meant. Mark "未验证", name both values when two appear; a wrong denominator survives compaction when this is empty.',
  'pending: asked for but given neither done nor open; "none" if nothing is left. done / open / pending / omitted are exclusive.',
  'headline: the one sentence a resuming model reads first, at most 120 characters, plus headline_req (the u it derives from). goal says what done looks like, headline says how to read the state now — never two versions of one sentence. An inferred clause ends with "?" (a fullwidth "？" is the user\'s own).',
  'The current value wins: a later request overrides an earlier one on the same point; a bare "继续" resolves to the latest real request, named in headline_req.',
  '- Never invent a request number that is not in the list. Omit rather than guess.',
  'Output only the JSON object.',
].join('\n')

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
  try { parsed = JSON.parse(text.slice(start, end + 1)) } catch { return null }
  if (parsed === null || typeof parsed !== 'object') return null
  const relations = Array.isArray(parsed.relations) ? parsed.relations : []
  return { relations, state: parseStateObject(parsed, limits) }
}
