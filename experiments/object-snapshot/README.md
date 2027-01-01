# Work-object snapshot (research only)

Opt-in on a **fresh conversation**: enable `researchWorkState: object-snapshot-v1` with the standard active nosig lifecycle/authorization configuration on DSH 0.4.0-rc.2. The package version and default production route are unchanged. It is not a migration of old handoffs.

One model response chooses a complete set of live work objects. It gives each changed object a full description with original event sequence numbers, explicitly keeps or drops every older object, and declares the current authorized action separately. Two objects with the same text still have different identities. The native checkpoint expands each kept object in full. Old actions are not inherited. In particular there is no recency/lexical test or past-index choice that can remove an accepted object's text. For render fields that cannot contain line breaks, the view uses a reversible JSON string rather than dropping the characters.

There is only one **authoritative** version: the object table recorded alongside a confirmed native checkpoint. Its native frame, summary, session, provider/model, selected event range, operation receipt and state digest must agree before reuse. The next Writer sees prior objects plus selected new events, not a regenerated narrative and a second output ledger. A still-referenced prior user request also retains its wording for authorization. Old requests that are no longer part of the working state cannot authorize new actions by ordinal alone. Unchanged bodies need not be emitted again by the Writer, but are still delivered to each Reader. The immutable source archive remains available for exceptional manual inspection.

## Tests and interpretation

```sh
npm ci --ignore-scripts
npm test
node --test tests/work-object-snapshot.test.mjs
```

The controls include different objects sharing the same value, a lexical counterexample with two distinct valid facts, exact significant whitespace, a reopened target with an older verification, whole-scope cancellation, incomplete source and refused budget. A ten-round fixed Writer checks the directly delivered text and reopens the object table only with a matching publication receipt. These are **mechanism** tests, not evidence of real model task quality, measured provider tokens or cost.

The preregistered product comparison uses the unmodified 1.2.8 code path against this opt-in path, independent task workspaces, equal model configuration and no history tool. Evaluate the actual produced artifact and the first tool action. Count failures and every request on both arms. Report checkpoint bytes, estimated input/output and per-success reference cost; separate actual cache usage, cold repricing and unknown use. Do not certify savings from synthetic responses, or a single successful pair.

## Limits

A Writer can still keep an obsolete object, choose the wrong target, omit a necessary fact or cite a real but semantically inadequate source. The host proves identity, certain literal bindings, tool result status and host-recorded cancellation; it does not infer arbitrary natural-language authorization. All live objects must fit the hard checkpoint budget. If a valid complete set cannot fit, publication is refused rather than silently truncating it. The study intentionally does not add another summarization call to mask a failure. The next-action lane retains the published native action-row contract; a long action can still be rejected. Real model Writer effort, task success, actual input costs, and effects of large numbers of stable objects await measurement.


Run `node experiments/object-snapshot/projection-control.mjs` for a fixed two-suite counterexample. With the *same accepted facts*, production 1.2.8 scoped one of two out. For older ledger entries, neither exact sentence survived its rendered index (even when both entries were forcibly kept active). Both exact sentences were delivered on all ten candidate rounds: the ending view was 518 bytes versus the 262-byte past-index view. On this unchanging object set, ten visible JSON responses took 962 bytes with explicit reuse versus 2,474 bytes if the **candidate** rewrote both objects every time. This does not compare actual production Writer output, task success or bills. It shows the tradeoff: direct delivery can spend more Reader bytes while reuse saves repeated Writer output.

## R322: independent exact fields

The opt-in `researchWorkState: object-fields-v2` retains the v1 transactional snapshot, sources, authorization and explicit keep/set/drop protocol. Each body is either concise prose (relationship, constraint, task) or one `[label, exactSourceValue]` pair. Labels are model-authored. The program verifies the exact value in one cited original message, and serializes the pair as a JSON label/value object. Significant spaces are escaped rather than normalized, and the reader does not need history lookup to use the value. The writer can explicitly keep each unchanged independent field even while a different field changes. There is no separate duplicate facts table, no extra model request and no model-generated renderer. Opt-in for a fresh conversation only; v1 mode and production defaults are unchanged. The R322 experiment compares old R320 v1 versus v2 inside the same RC2 host on museum and a new multi-stage release handover. Offline tests prove transport/identity and exact strings, not model quality.

## R323: explicit rest confirmation for incremental Writer

Opt-in `researchWorkState: object-fields-delta-v3` retains the exact v2 state representation, source/receipt binding and authorization. An empty prior snapshot uses the identical v2 Writer contract. Once a confirmed nonempty prior is present, the Writer explicitly returns `"keep":"rest"` and enumerates only new/changed and dropped ids. The rest confirmation certifies every unmodified object is still valid after reviewing the new facts and changed scope; it is required, never defaulted. The host expands the rest to exactly the earlier confirmed objects. `next` is still new on every reply and uses the previous authorization gate. This reduces repeated decisions written out as lists, not semantic judgment. No new model call or reader mechanism. R323 compares R322 v2 and the delta protocol on paired four-round tasks with first-writer wire equality and separate first/continued costs. Model savings are not implied by shorter replies alone.
