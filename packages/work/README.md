---
description: "What the work row provides (durable Work, the Workflow compiler, the Work Controller and the Host core), its observable contract and its source map, for callers and maintainers."
kind: "package-reference"
---

# @system/work

## Summary

The `work` Cordis row: durable Work, the Workflow file compiler and the generic Work Controller. It injects
`storageDomain` and `artifacts`, and provides `ctx.capabilities` (the Worker and verifier registry) and `ctx.work`
(a `WorkService`: new Tasks and the Host core over the row's tables). It keeps no domain-specific branch: step order, Worker capabilities and verifier
selection come from the Workflow file. It does not run Workers (the Runtime packages register them), does not judge
a change (the [verifiers](../verifiers/README.md) do) and does not store Artifacts
([artifacts](../artifacts/README.md)); git calls go through [@system/git](../git/README.md). Governing documents:
[ADR-0002](../../docs/decisions/ADR-0002-work-primitive-configured-workflows.md),
[ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) decision 9,
[architecture](../../docs/architecture/workflow-composition.md) and
[record](../../docs/architecture/work-record.md).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Other packages import `@system/work` (an explicit export list in [src/index.ts](src/index.ts)),
`@system/work/contract` and `@system/work/workflow-files`; the Host and the CLI reach Works through
the `Host` class and `WorkService`.

### Composition

The row in [`packages/bundle/cordis.patch.yml`](../bundle/cordis.patch.yml):

```yaml
    # Durable Work, the capability registry and the Work Controller (ADR-0002, ADR-0004).
    - id: work
      name: '@system/work'
```

Its `Config` ([src/index.ts](src/index.ts)) has two fields:

| Field | Meaning |
|---|---|
| `stallMinutes` | Minutes a running attempt may be quiet before the Host reports it stalled (default 10). |
| `admission.maxCpuPressure` | The Host opens no new attempt while `/proc/pressure/cpu` "some avg60" is above this percent (default 30; off without that file). |
| `approval.heldWork` | Whether `system mcp` may decide held Works (`approval.decide`, ADR-0036; default on). The Host refuses an MCP-channel decision when it is off. `approval.verifyAgain` and `approval.releaseApprove` (default on) are the switches of the other two kinds; `approval.accounts` (default on, also for a profile without it) is the one switch of `workers.recheck` and `workers.loginRemote` (ADR-0038). |
| `approval.clients` | Names of the MCP clients (`clientInfo`) that see the approval tools (default `['claude-code']`). |

### Storage and specs

- **Storage:** DSH storage domain `system_work` (version 1, SQLite), table `work`, one key per Work. A record holds
  the append-only events and the state they fold to; every change is one atomic `update(workId, fn)`. Table `claims`:
  one key per claimed Item (a session's claim before a Work: who, since when; a Work for the Item deletes it).
- **Specs:** an admitted Workflow is pinned as an Artifact of kind `workflow-spec@1`; the Work records its ID and
  never reads the file again. A spec of the previous release may hold the deleted step field `prefer` on a Worker step;
  reading it drops the field (specprefer-1, removed one release later), while a Workflow file with `prefer` is still refused.

### Cancel and retry

`system work submit --worker <ref>` pins the Work to one Worker: `admit` refuses a Worker that is not registered or
lacks a Worker step's capabilities, and records it in the `admitted` event, so replay and `work show` say it. Every
Worker step is then routed only there; `retry --worker` names another for the step it takes over.

The Host owns every Work, so a Work's lock and its cancel request live in memory (in the controller). A cancel of a
running Work is a request its run polls every 250 ms: the run aborts its attempt, records `observed` (`cancelled`,
with partial output) and `terminal` (`cancelled`, with the caller). With no run, the cancel is recorded directly.
`system work retry` appends `reopened` (caller, reason, optional Worker, the partial output as `previous`) and runs the
step again as a new attempt: the Work keeps one history. On a verify step (`--step integrate.checks`) the verifier is asked
again on the same subject and pinned criteria; `reopened` clears the step's verdict in the state, and the earlier
`verified` event stays. Only a human caller does this: an agent could keep asking until a run passes.

A Worker step's `retry` in the Workflow reopens it automatically, at most `max` times (1 to 3), after:

- a failing verdict;
- a failure its Worker marked `retryable` (or after which its Account left routing, ro-12);
- a later effect step whose outcome was observed as a conflict with the base or a failing check on the merge (sc-7:
  it restarts on the base's new tip, with `base`, `previous` and `failure` as input; an unknown outcome is never
  retried).

With `rerunUnchanged` a step that a failing check reopened and that changes nothing runs the check again once on the
same change (a pass is noted flaky, a second fail holds the Work as `inconclusive`; the verifier's own one re-run of an
inconclusive verdict, sc-13, is separate). See
[the vocabulary](../../docs/architecture/workflow-composition.md#the-implemented-vocabulary-systemworkflowv1).
`retry` and `decide` hold the Work's lock from their check to the end of the run.

### Effects and decisions

An effect step runs only after every required verdict on its exact subject is `pass`; no decision overrides that
(ADR-0004 decision 12). Verifiers are pinned at admission with their version; another version at run time gives an
`error` verdict. `system work retry --step <effect step>` redoes only the effect. The controller records
`effect-intended` (a stable `op:<sha256>` for the Work, step and subject) before calling the provider and
`effect-observed` after. On restart, or after `apply` throws, it calls the provider's read-only `reconcile`:

- `applied` is recorded;
- `absent` is applied again (or, after a throw, fails the Work);
- `unknown` holds the Work until a later run reads a definite outcome and resumes.

A cancel records what reconciliation finds and applies nothing. `decide(workId, {decision, caller})` refuses agent
callers; an approval reruns the Work, a denial fails it.

`holdDecision` ([src/hold.ts](src/hold.ts)) states what a held Work awaits, the options and the command for each
(printed by `work show` and `approve`).

### Crash boundaries

| Crash after | Left behind | On `system work run` |
|---|---|---|
| spec Artifact stored, before the Work record | an unreferenced spec Artifact | nothing: no Work exists |
| `dispatched` persisted, during the attempt | a running step; maybe orphan output Artifacts | `attempt-lost`, then a new attempt with the same inputs (a Host on start runs a settled Worker attempt again by itself) |
| `observed` persisted | a completed step | not re-run |

A Worker attempt is not an external effect; external effects are never re-run blindly.

<a id="input-kinds"></a>
### Input kinds

[src/kinds.ts](src/kinds.ts): `task@1` (`instructions`, optional `base`, optional `context`: Artifacts the Worker
reads as data, also listed as the task's inputs, optional `item`: the Item of the repository's `STATUS.md`; i-13: the Task of an Item also carries, in `context` and by one line each in its instructions, the results of the Items it names directly in `after` that a succeeded Work on a Workflow with no effect step finished) and
`git-tree@1` (`repository`, `commit`, `tree`, `parent`), registered by this row.

[src/operator-records.ts](src/operator-records.ts): the operator's records: `intent@1` (`title`, Markdown `body`, optional `supersedes`: a stored `intent@1`), what the operator settled with a
caller session, stored before Items carry it out; `escaped-defect@1` and its withdrawal (`escaped-defect-withdrawal@1`); `confirmation@1`;
`release-approval@1`.

The `admitted` event's optional `goal` and the `orchestrator` caller type are read-only: records stored before the Goal
feature was removed (ADR-0009, superseded) still open and replay, and new events never carry either.

[src/git.ts](src/git.ts) snapshots and pins commits and checks a branch against its origin: it fetches the branch, and
when the fetch fails and a copy exists it takes the last fetched ref and says so in `note`. The git call, worktrees
and capture are [@system/git](../git/README.md).

### Clocks

[`src/clocks.ts`](src/clocks.ts) (`CLOCKS`, `CLOCK_TABLE`, through the contract) holds the named default of every
timing value of the built packages, in milliseconds, with its class (a poll, a stall window or a wide backstop) and
why. A package reads its default from there; an operator who needs another value sets the owning row's `Config`
(`stallMinutes`, `attemptStallMinutes`, `quota.readIdleMs`, `namedTestTimeoutSeconds`, `apiBackstopMs`...), which
falls back to the table. No wait has a total-time limit: a wait goes on while there is progress and a stall is "no
progress for N". Durations that are a domain rule (held longer than 12 hours is a finding, the 7 days of failed
Works) stay where their rule is. `scripts/tests/clocks.test.ts` finds a module that declares a timing constant of
its own and a `setTimeout`, `setInterval` or `sleep` whose delay is a number written in place (the web driver, a
web row's `timeouts` and a verifier's criteria are left out).

### Observable outcomes and failures

- **Failure schema** (`failure@1`, [src/failure.ts](src/failure.ts)): `{ kind, check?, test?, cause?, resetsAt? }`
  with `kind` one of `check`, `timeout`, `quota`, `signed-out`, `adapter`, `toolchain`, `restart`, `conflict`,
  `load`, `attach`, `no-change`. It rides on the `observed`, `verified`, `effect-observed` and `terminal` events and
  in the Verdict Artifact (`verdict@1`, an additive optional field).
- **Outside failure causes** ([src/outside.ts](src/outside.ts)): `quota`, `restart`, `conflict`, `load`,
  `slow-host`, `attach`, `signed-out`, `toolchain`, `adapter`; an event with no `failure` is `unrecorded`. `flaky` and `process` are placed by `summarize`, not by this module.
- **Refusals:** `WorkError` ([src/errors.ts](src/errors.ts)) for admission, run, cancel, retry and decide; the Item
  gate's refusals (Ready, Blocked, busy, claimed) come from [src/gate.ts](src/gate.ts); `profileMigration` refuses a
  profile that still patches the rows `agents` or `web-worker` (`system doctor` calls it).
- **Hold reasons:** a Work held for a decision, an `inconclusive` verdict, an unknown effect outcome or three Outside
  failures in a row on one step (cm-2); `work show` prints what it awaits (`holdDecision`). The run limit is `OUTSIDE_HOLD` = 3 in
  [src/outside.ts](src/outside.ts).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

Work is the primitive and the controller is generic: `nextMove` ([src/next-move.ts](src/next-move.ts)) is a pure
decision over a record and its pinned spec, and the controller carries it out. The record is an append-only event
list; `fold` makes its state, so replay reads events only. A single `Host` process owns a home and serializes
every Work-changing decision through a commit lane.

<a id="pieces"></a>
### Source map

| File | Role |
|---|---|
| [`src/workflow.ts`](src/workflow.ts) | Parse (`yaml`, duplicate keys refused), zod schema, Sub-workflows joined (`uses`, from the files `resolve` is given), preflight, resolve, and the direct Task's implicit spec. Pure. |
| [`src/record.ts`](src/record.ts) | Event and state schemas and the pure `fold`. |
| [`src/registry.ts`](src/registry.ts) | `Capabilities`: register Workers and verifiers, route by capability, then (for a step's `preferOtherProvider`) by preference, then by quota headroom, with a reason for every candidate. The ranking is [`src/headroom.ts`](src/headroom.ts) (pure); the rule is in the [agents README](../runtime-cli/README.md#routing-by-headroom). |
| [`src/controller.ts`](src/controller.ts) | `WorkController`: admit, replay, the record's `append` and `finish`, and one-line methods that call the concern modules below with itself as their `Core` ([`controller-types.ts`](src/controller-types.ts), with the controller's public types). No domain-specific branch. |
| [`src/drive.ts`](src/drive.ts) | A Work's lock, the advance loop, drain and hold of Workers, cancel and retry. |
| [`src/step-dispatch.ts`](src/step-dispatch.ts) | One turn: the next move, and each ready step sent to its Worker, verify or effect path. |
| [`src/worker-attempt.ts`](src/worker-attempt.ts), [`src/verifier-attempt.ts`](src/verifier-attempt.ts), [`src/effects-run.ts`](src/effects-run.ts) | The dispatch, execute and observe of each kind of attempt (effects with recovery on a Host start). |
| [`src/approval.ts`](src/approval.ts) | A human's decision on held Work. |
| [`src/next-move.ts`](src/next-move.ts) | The controller's next move as a pure decision over a record and its pinned spec. |
| [`src/hold.ts`](src/hold.ts) | `holdDecision`: a pure statement of what a held Work awaits, the options and the command for each (printed by `work show` and `approve`). |
| [`src/facts.ts`](src/facts.ts) | `factsOf(record)`: what readers ask of a folded Work record, answered once and read-only (the fold is untouched): its Item, `admittedAt`, `lastEventAt`, whether it merged into `dev` and the `mergeCommit`, whether it ended Satisfied, whether it succeeded on a spec with no effect step (`finishedItem`: the admitted event's `effectless`, which finishes its Item though nothing merged), its last Worker Account (and every Account), the Artifact of its last failing verdict and its usage totals (`costKnown` says whether every attempt reported a cost). A module that needs one of these calls it instead of searching the events itself. |
| [`src/status.ts`](src/status.ts) | A project's status: `parseStatus` (in [`src/status-parse.ts`](src/status-parse.ts), import-free; `strict` throws on any problem; `(after: id, id)` and `(released: id, id)` make an Item Blocked) `itemLines` (done, doing, todo from the Work records, a `done` line naming its Works' Outside failures when there are any) and `itemNote` (what a Worker is told of an Item). |
| [`src/items-migrate.ts`](src/items-migrate.ts) | `migrateStatus`: a STATUS.md read into `item@1` file texts (open lines, and the done lines they name), for `system items migrate`. |
| [`src/project-status.ts`](src/project-status.ts) | `projectStatus`: the one STATUS.md reader of the Host (Items, notes and Ready count from one shared `statusContext`; release holds built once by [`src/release-map.ts`](src/release-map.ts), asked only for `released:` dependencies of the repository); see [the runbook](../../docs/operations/using-system.md#the-status-of-a-project). |
| [`src/failure.ts`](src/failure.ts) | The failure schema (`failure@1`, `failureSchema`). Producers write it: the checks Verifier into its Verdict, a Runtime adapter into the attempt, the controller for a lost attempt, a hold or a conflict at publish. Standards considered: RFC 9457 problem details, JUnit and TAP, HTTP status semantics; none carries a quota reset or an account state. |
| [`src/outside.ts`](src/outside.ts) | `outsideCause`: the one place where a recorded failure's fields are classed as an Outside failure ([GLOSSARY](../../GLOSSARY.md)) with its cause (a check's own timeout in a verdict is a change failure unless the base fails it too). It never reads a reason: an event with no `failure` (every record written before the schema, whose `cause` and `rateLimited` marks are no longer read) is `unrecorded` (`unknown` is a failure with fields that are neither Outside nor of the change), and replays and loads as before. |
| [`src/failures.ts`](src/failures.ts) | The one home of failure classification: `classify` (`{kind, cause, class}` per failure), `isChangeFailure`, `flaky` (one meaning, read from the `flaky` field of a verdict: the Verifier's re-run passed, or another Work passed the same tree) and `failureClass`, the Recurring-failure class from the same fields. |
| [`src/later-pass.ts`](src/later-pass.ts) | cls-5: a failure of a check on change C is not a failure of the change when C's tree passed the same check later, in the same Work or in a later Work; report-only. |
| [`src/slots.ts`](src/slots.ts) | `Slots`: the Accounts' slots. |
| [`src/admission.ts`](src/admission.ts) | `AccountAdmission`: the quota waits and their timers (and the default length of a limit), limited Accounts and today's attempt counts; the controller asks it which Account may take a step. |
| [`src/pressure.ts`](src/pressure.ts) | The CPU pressure reader (`/proc/pressure/cpu`, "some avg60") `AccountAdmission` checks first: above `admission.maxCpuPressure` no Account is asked and the step waits. |
| [`src/live.ts`](src/live.ts) | `LiveAttempts`: each running Worker attempt's start, last activity and the `progress` its Worker reported (in memory only, never an event), and the stall notice after `stallMinutes` (the row's config, default 10): a `WorkChange` of type `stalled`, once until it reports again. |
| [`src/gate.ts`](src/gate.ts) | The Item gate: `readStatus` (`STATUS.md` on `dev`, git behind one function a test replaces), and the one answer to "may this Item get a Task, a Claim or a Work?" (Ready, Blocked, busy, claimed; the Claim table; every refusal message). `Host.submit` reads before the commit lane and decides inside it. |
| [`src/gates.ts`](src/gates.ts) | Gate paths: a change touching one is held for the Operator's Approval after its checks pass; the list is the `gates:` of `.system/checks.yaml` read from the base commit. |
| [`src/host.ts`](src/host.ts) | `Host` ([the Host](../../docs/architecture/host.md), H2, in process): takes the Host lock, owns the controller, runs every Work-changing operation through the commit lane, answers repeated `commandId`s from receipts, and recovers on start. `Host.start`, `submit`, `claim`, `run`, `retry`, `cancel`, `decide`, `resume`, `close`, the read-only `view` (`get`, `list`, `replay`, `live`, `claims`...) and `slots` (`uncertain`, `settle`). |
| [`src/host-lock.ts`](src/host-lock.ts) | `acquireHostLock`: an abstract Unix socket named after the canonical `DSH_HOME` (Linux only). |
| [`src/lane.ts`](src/lane.ts) | `commitLane`: sections run one at a time, in order. |
| [`src/summary.ts`](src/summary.ts) | `summarize`: duration, attempts, operator touches, time waited for a slot (`waitedForSlotMs`, from `dispatched.waitedMs`), rate-limited attempts (`rateLimitedAttempts`, from `observed.limited` and the old `observed.rateLimited`) and usage from a Work's events (`system work report`): total, cache read, cache write and fresh input tokens, with attempts that did not split their cache use counted in `unsplitAttempts`, never as zero, and `cacheReadShare` (cache read over input tokens, over the attempts that split; `unknown` when none did); `costUsdEstimate` totals the CLI's API-equivalent cost estimate (not what the subscription is billed) over the attempts that report it, from records' `costUsd`, old ones included. It also lists each failed attempt, failed or inconclusive verdict, hold, failed publish and operator touch as `failures` (its `event`, kind and `outside` cause, or none for a failure of the change), with `outsideFailures`, `changeFailures`, `unknownFailures` and `unrecordedFailures` counted. |
| [`src/usage.ts`](src/usage.ts) | The usage outcome of an attempt (`known`, `partial`, `unavailable`, with `origin`); unknown usage is never counted as zero. |
| [`src/measures.ts`](src/measures.ts) | `rangeReport`: the five measures of effect over the Works admitted in a range (`system work report --since`), from their records alone; a measure with nothing to divide by is `unknown`, never zero. |
| [`src/hand-merges.ts`](src/hand-merges.ts), [`src/late-checks.ts`](src/late-checks.ts), [`src/core-lines.ts`](src/core-lines.ts) | Report inputs: merges no Work made, checks a Work's checks step skips, and the active core's line count (a trend, never a gate). |
| [`src/trace.ts`](src/trace.ts) | Reconstructs what happened to a Work from its stored events and Artifacts, with no model. |
| [`src/verification.ts`](src/verification.ts) | Judges a subject under pinned criteria once, binding a verdict to the exact Artifact ID, criteria and verifier version; the one definition of when a verdict is flaky. |
| [`src/changed-tests.ts`](src/changed-tests.ts) | The existing tests a change modified or deleted, computed from git, for disclosure only. |
| [`src/conversation.ts`](src/conversation.ts) | `conversation@1`: a conversation held elsewhere as `file@1` parts under a manifest of what the operator asserts and a fixed notice. |
| [`src/repository.ts`](src/repository.ts), [`src/refs.ts`](src/refs.ts), [`src/branch-names.ts`](src/branch-names.ts) | One repository's branch names from its optional `.system/repository.yaml` (`integrationBranch`, `releaseBranch`, `batchPrefix`, `remote`), resolved once per request, with no imports in `branch-names.ts`. |
| [`src/checks-file.ts`](src/checks-file.ts) | The `.system/checks.yaml` format: keys, schema, parser and the criteria names `code.required-checks` pins from it. |
| [`src/releases.ts`](src/releases.ts) | A release is a merge of `dev` into `main`, seen in the repository, not recorded by System. |
| [`src/home.ts`](src/home.ts) | `$DSH_HOME` (else `~/.dsh`) and `$SYSTEM_INSTALL` (else `~/.system`). |
| [`src/index.ts`](src/index.ts) | The Cordis row, its `Config` schema (every field's unit and what it bounds) and `WorkService` (new task, and `startHost`: the `Host` over the row's own table, specs and capabilities). Its exports are an explicit list of what other packages import from `@system/work`; anything else they need goes through the contract. |
| [`src/contract.ts`](src/contract.ts) | `@system/work/contract` (ADR-0017 decision 1): the kinds, tiers, ids, errors and port types other packages import, and `work`/`capabilities` in `Context`. It holds the shared rules other packages apply: `countedFailedWorks`/`failedForTheChange` (the two-failed-Works rule, one copy, used by `readyCount` and the Scheduled session's Pass) and `isSetup`/`withSetup` (which check is a setup check). |
| [`src/workflow-files.ts`](src/workflow-files.ts) | `@system/work/workflow-files`: `readWorkflowFile` (a Workflow file, or the bare name of a bundled one from `@system/workflows`, with the Sub-workflow files it uses, as a caller sends them) and `usedFiles`. |
| [`src/profile-migration.ts`](src/profile-migration.ts) | rt-4 (ADR-0018): `profileMigration` reads a profile's patches and, when one still patches the rows `agents` or `web-worker` or lists a `runtime: web` Account under `runtime-cli`, returns the refusal with the exact rows to write instead (never rewritten); `system host` and `system doctor` call it. The how-to is in the [runbook](../../docs/operations/accounts-and-workers.md#moving-the-accounts-to-runtime-cli-and-runtime-web). |
| [`src/item.ts`](src/item.ts) | `item@1` (`itemSchema`, ADR-0033): the schema of an Item file, and `itemJsonSchema`. Nothing reads Item files yet (itemf-2). `newItemSchema` is the parameter of `item.new`: `item@1` with `id` optional (ADR-0041). `item.new` and `item.update` return `warnings` (i-2): one string for each other not-done Item whose `files` share a path with the written Item (`./` normalised) and that is neither before nor after it through `after`; advice only, the file is written as without it. |
| [`bin/item-schema.ts`](bin/item-schema.ts) | Writes `.system/item.schema.json` from `itemSchema` (`--check` compares); `tests/item.test.ts` keeps it equal. |
| [`bin/check-status.ts`](bin/check-status.ts) | The `statusmd` check of `.system/checks.yaml`, validating STATUS.md with `status-parse.ts` (see [bin/README.md](bin/README.md)). |

### Under the Host

A `Host` is the one process that owns a home, so no file lock or write fence is needed. Each
decision of the controller (taking a Work's lock, dispatch, observe, cancel, decision, admission) is a section of the
Host's commit lane; an attempt's execute phase runs outside it, and its observe re-enters it. So does an effect a run
finds unsettled at its start (an approved merge commit, an intent a lost Host left): its remote read and its apply,
which can run the checks on a merge commit for minutes, run outside the lane, count as attempts for a drain, and only
their observations enter it. A cancel only reads the remote of such an effect, never applies it. The Works of a Host are
run one `drive` per Work, and Works and the steps of one Work overlap in their execute phases (below).

A command with a `commandId` leaves a receipt in the optional `receipts` of its Work record, in the update of the
event it caused; a submitted Work's ID derives from the `commandId` (UUIDv5-style). On start the Host marks every
unreported attempt `attempt-lost` and reconciles effects without applying. It runs again by itself only a Work whose
lost attempts are all Worker attempts confirmed gone by `settle()`, with no effect left unresolved (see
[the Host](../../docs/architecture/host.md#start-stop-and-recovery)); any other waits for an explicit `run` or
`retry`. Unlike `WorkController.run` on its own, which dispatches a lost attempt again at once.

### Scheduling and slots

A `drive` dispatches every ready step (pending, every `dependsOn` succeeded) whose Account routing chooses has a free
slot (a capable Account that is full, or over its quota ceiling, is passed over for the next one; see the
[agents README](../runtime-cli/README.md#routing-by-headroom)), in Workflow file order, then waits for an attempt to
report or a slot to be freed. An Account is a Worker's `ref`; a `WorkerPort` offers `maxConcurrentAttempts` (absent means 1; set per Account in the `runtime-cli` or `runtime-web` row) and an optional `gone(attemptId)`. It also carries the Account's view for
`system workers`: `status()`, `quota()` and `version()`
([ADR-0018](../../docs/decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md) decision 1), read by
`Capabilities.accounts()`, and optionally `signIn(step)` and `recheck()`
([ADR-0018](../../docs/decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md) decision 2), called by ref
through `Capabilities.operateOn`; a Worker without one is "not supported by runtime X". A slot is reserved in the lane
before `dispatched` is appended and released after `observed` is. Verifier and effect steps take none. Steps that
find no slot wait in memory; a freed slot wakes the waiting Works in Work admission order. A step whose every free
capable Account is over the quota ceiling waits as `waiting: quota` (no attempt spent) and is tried again when a slot
frees, at the earliest reset or every 5 minutes, whichever comes first. A cancel, a failed step, a `fail` or `error`
verdict that a step depends on (after any `retry`) or an unknown effect stops new dispatches, and the Work's terminal
event follows once the attempts in flight are recorded.

At Host start each lost Worker attempt keeps its Account's slot (`uncertain()`) until `settle()` finds its Worker's
`gone(attemptId)` true; a Worker without `gone` is never confirmed. The `run` of its Work waits for the slot.
`WorkController.run` on its own, without a Host, applies the same slots.

### Reuse

The cycle check, transitive dependency map and "a step uses only what it depends on" rule follow System 1's workflow
preflight (`tsuuanmi/system` `f199a27`, `packages/plugins/workflow/src/spec.ts`); nothing else of that engine is
used.

### Tests

[tests/README.md](tests/README.md) lists the test files. The controller tests run over the shared in-memory Work table with the [test support](../testing/support/README.md) stand-ins. The booted profile is covered by [packages/testing/smoke/work.test.ts](../testing/smoke/README.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0002](../../docs/decisions/ADR-0002-work-primitive-configured-workflows.md) — Work as the primitive, Workflows as configuration.
- [ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) — MVP-0 operating decisions (decision 9: storage; decision 12: effects).
- [ADR-0018](../../docs/decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md) — Runtimes plug into the Worker registry.
- [Workflow composition](../../docs/architecture/workflow-composition.md) — the implemented vocabulary and preflight rules.
- [Work record](../../docs/architecture/work-record.md) — the record and its events.
- [The Host](../../docs/architecture/host.md) — start, stop and recovery.
- [Using System](../../docs/operations/using-system.md) — the status of a project and use from an agent.
- [Accounts and workers](../../docs/operations/accounts-and-workers.md) — moving the Accounts to runtime-cli and runtime-web.
- [runtime-cli](../runtime-cli/README.md#routing-by-headroom) — the routing rule; [workflows](../workflows/README.md) — the Workflow files.
- [GLOSSARY](../../GLOSSARY.md) — the vocabulary, including Outside failure.

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [@system/mcp](../mcp/README.md) owns what a session sees, and [runtime-cli](../runtime-cli/README.md) and [runtime-web](../runtime-web/README.md) build the Worker's text from the Task, `itemNote` and the Workflow's step instructions.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Linux-only Host lock** — `acquireHostLock` uses an abstract Unix socket; there is no other platform.
- **Cancel is polled** — a running Work's cancel request is read every 250 ms, not delivered at once.
- **Unknown effect outcomes hold** — an effect whose outcome `reconcile` cannot read is held, never retried blindly.
- **No automatic retry without the Workflow** — a step retries only through its Workflow `retry`; `system work retry`
  is a human act.
- **Lost Worker attempts** — a Worker without `gone(attemptId)` is never confirmed gone, so its Work waits for an
  explicit `run` or `retry`.
- **Deferred MVP-1 items** — the sandbox, egress denial and a plugin unload with Work in flight are deferred
  (see [PLAN.md](../../PLAN.md)).
