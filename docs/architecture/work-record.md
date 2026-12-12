---
type: architecture
status: active
reviewed: 2026-11-27
decided-by: [ADR-0002]
covers: [packages/work/src/record.ts]
---

# The Work record: events and derived facts

How a Work's events are recorded and folded; the vocabulary that produces them
is in [workflow composition](workflow-composition.md), the code in the
[work package](../../packages/work/README.md).

**Implemented recovery:** each Work is one storage key holding its events
(`admitted`, `dispatched`, `observed`, `verified`, `waiting`, `attempt-lost`, `terminal`)
and the state they fold to; every change is one atomic update (`admitted` records
`forced` when the caller gave `force`). No key says the pinned spec has no effect step: a succeeded Work with no intended effect and no skipped step finishes its Item (i-12, `factsOf`), read from the events, as a key the previous release does not know would stop it reading the store after a revert. A step whose
last attempt was dispatched but never observed is recorded `attempt-lost` and
dispatched again as a new attempt with the same recorded inputs (a Worker
attempt by the Host on start, once its process is confirmed gone; otherwise on
`system work run`, see [Start, stop and recovery](host.md#start-stop-and-recovery));
completed steps are never re-run. A step that waits for an Account's quota to reset is recorded `waiting`
(once per wait, with the reset time when known) until its next dispatch; it is not a failure.
A step held back by CPU pressure is recorded the same way: `cause: cpu`, `reason: cpu pressure <n>%`.
`system work replay` folds the events again and
compares the result with the stored state.

**Derived facts (state).** `fold` computes, once, what readers used to re-scan
the events for: the verifiers pinned at admission (`state.verifiers`), a step's
latest reopening (`reopening`, with a caller's reason), the Outside failures in a row on a step
(`outside`), the changed tests of each change (`changedTests`) and the merge
commit an Approval covers (`effects[].approvedMerge`). A record stored without
them folds to the same facts when it is opened; no event gained a required field.

**Why a failure happened (failure@1).** The producer that writes a failure's reason
also writes its fields, an optional `failure` (`kind`, `check`, `test`, `cause`, `resetsAt`;
[failure.ts](../../packages/work/src/failure.ts)) on the `observed`, `verified`, `effect-observed`
and `terminal` events (and in `verdict@1`, an additive optional field, so no version moved); the
controller's own failures carry `noChange` on `observed` and `hold` (`approval`, `inconclusive`)
on `terminal`. A `terminal` that an accept step decided (`succeeded` or `failed`) names it in an optional `accept`, and the fold sets that step's state to the outcome (accstate-1); a held, cancelled or earlier-ended Work leaves the accept step `pending`, as does a record stored without the field. `outside.ts` and `failureClass` (measures.ts) read the fields and never a reason's words, so
a rewording changes no class and no hold. A record written before the fields (including the
retired `cause` and `rateLimited` marks, which still load) has no `failure` and classes `unrecorded` (counted apart, never recurring; `unknown` is a failure with fields System could not place);
nothing is read back from its text. A failed attempt whose `failure.kind` is `toolchain` or
`adapter` keeps the step `pending` in `fold` so the controller tries another Account.
A succeeded attempt clears the step's `partial` in `fold`, so a retry's `previous` is the latest change, never an older failed attempt's partial.

A flaky check is one more field, not words: a pass that followed a failed run of the same change carries
`flaky` (`firstRun`, or the `checks` of the Verifier's own re-run) on `verified` and in `verdict@1`; `flaky()`
(failures.ts) reads it. A record before the field has only `rerunOf`, which is read as `flaky.firstRun`
(removed in the release after this one); a Verifier's own re-run in such a record counts as
not flaky, as it was never read from its reason.

A `verified` event of a `fail` on a conflict with the base's tip (`merge: true`, ADR-0027) carries `base`, the git-tree Artifact of the tip; the automatic reopening of the Worker step copies it, as a refused publish's `detail.base` is, so the new attempt starts from the tip.

A `verified` event carries `environment`, the verifier's check environment when it judged (reverify-1); a record stored before has none, which counts as another environment. A verifier with no check environment (the install and citation checks) records none: a key the previous release does not know would stop it reading the record after a revert. A `reopened` event's caller may be `host` (the Host verifying again after the environment changed). A caller may carry a `channel` (ADR-0036 decision 4): `terminal`, or `mcp` with the client's name and version; the CLI's human caller says `terminal`, and a caller stored without one counts as `terminal`. A `release-approval@1` record holds the same optional `channel`.

**Attempt tool scope (scope-1).** An `observed` event's `worker` record may
carry an optional `scope` describing the tool bounds the attempt ran with
(permission mode, allowed and disallowed tools, sandbox mode, and the sha256
of any staged settings bytes; never tokens or environment values). Records
stored without `scope` parse and fold unchanged.

**Structured final result (finish-1).** An `observed` event may carry an
optional `finalResult` (`{ status: 'done' | 'blocked', reason }`) reported by
Codex and Antigravity attempts. When `status` is `blocked`, the attempt fails
with the Worker's own `reason` rather than "no change" or a missing output.
Records stored without `finalResult` parse and fold unchanged.

**Usage outcome (usage-1).** An `observed` event's `usage` record may carry an
optional `outcome` (`known`, `partial` or `unavailable`), a `reason` and an
`origin` (`stream`, `transcript` or `none`) saying where the counts were read.
`known` has tokens and cost; `partial` has tokens without a cost or a cache
split; `unavailable` has nothing. `work report` counts the outcomes per Runtime
(`costCoverage`) instead of reading unknown cost as zero, and `work report --since`
adds `usage` (`usageTotals`): token totals, cache-read share, cost and outcomes in
total and by Runtime, Account and local day of admission. Records stored
without them parse, and `usageOutcome` derives the outcome from what they hold.

**Attempt log and prompt (alog-1).** An `observed` event stores the whole
redacted Attempt log as `log` (truncated only at the spawner's 64 MiB capture
limit, with a marker in its last line) and may carry an optional `prompt`
Artifact ID holding the redacted prompt given to the Worker. Earlier records
stored without `prompt` parse and fold unchanged.

## A record a newer release wrote (i-39)

The `work`, `claims` and `item_ids` tables of `system_work` read through `readStored` (`@system/artifacts/contract`): the strict schema parses the stored document, and while the only issues are unknown keys, those keys are dropped from a copy and it parses again. Any other issue (an unknown event `type`, an enum value, a wrong type, a missing field) makes the row an `UnreadableRecord`; the Host still starts. Writers stay strict. A Work read with a dropped key is frozen; a frozen and an unreadable Work are both hidden from `keys()` (so absent from `work list`, drive's wake order and Host recovery: it is not resumed, recovered or driven): `get` of either (`work show`, `work run`, `work cancel`), and `put` or `update`, throw `NewerReleaseError` before anything is written, so its stored bytes are never rewritten and no event is appended (an append would erase the dropped keys). `newer()` keeps each such Work with the Item its raw `admitted` event names (i-49), so the Item gate treats that Item as busy (a second Work is refused, naming the Work and "needs a newer release"), `highestItemNumber` still counts its `i-<n>`, and `status` shows the Item as `doing` with the Work in `workId` and `line`, plus one `note:` line; no key or `state` value of `status.items` is new, so a reader of the previous release reads it unchanged. After an update forward the Host reads the Work whole and drive resumes it like any interrupted Work. `system doctor --store` names each such Work by ID as a problem and lists the IDs in the `unreadable` array of its `--json` report.

This reader protects only a revert from the release after the one that ships it: a revert from the release that ships it to the one before still meets the strict reader. The rule that no new key or event type enters a stored record therefore stays until then.
