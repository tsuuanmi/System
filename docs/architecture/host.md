---
type: architecture
status: active
reviewed: 2026-11-07
decided-by: [ADR-0007, ADR-0012]
covers: [packages/host-protocol/src/*.ts, packages/work/src/host.ts, packages/work/src/host-lock.ts, packages/work/src/lane.ts, packages/work/src/controller.ts, packages/work/src/drive.ts, packages/work/src/step-dispatch.ts, packages/work/src/worker-attempt.ts, packages/work/src/verifier-attempt.ts, packages/work/src/effects-run.ts, packages/work/src/approval.ts, packages/work/src/slots.ts, packages/work/src/outside.ts, packages/work/src/failure.ts]
---

# The Host

**Status:** R2 implemented
([ADR-0007](../decisions/ADR-0007-one-long-lived-host.md) as amended, and
PROP-0004, [retired](../governance/retired.md)): the Host in `packages/work`, `packages/host-protocol` and
`packages/host`, the thin CLI in `packages/cli` (their READMEs say what each file holds). The old per-command mode,
where every `system` command
booted its own host and coordinated through files, is gone: the per-Work lock, its takeover mutex and the write fence
are removed with their tests (the defects behind them are in ADR-0007). The accepted Work and effect semantics stay in
[ADR-0002](../decisions/ADR-0002-work-primitive-configured-workflows.md),
[ADR-0003](../decisions/ADR-0003-artifact-ids-and-verification-contracts.md) and
[ADR-0004](../decisions/ADR-0004-mvp-0-operating-decisions.md).

## Why

**One owner.** One process owns every Work. That ends the class of defects
that came from several short-lived processes each loading their own copy of
the store. Five were found and fixed on 2026-11-06 (listed in
[ADR-0007](../decisions/ADR-0007-one-long-lived-host.md#context)).

**Parallel steps.** The same owner can then run independent steps and Works
at the same time.

## Shape

```text
 operator shell
   system <cmd>                   thin client: JSON-RPC 2.0, one message per line
        |                         (sends Workflow file contents, not paths)
   Unix socket  $DSH_HOME/system/host.sock   (operator operations: operator/host.sock, [ADR-0016](../decisions/ADR-0016-the-gate-is-enforced-by-reachability.md))
        |
 ┌──────────────── Host: one process per DSH_HOME, one DSH host ─────────────────┐
 │ operation table   every operation once, with its Authority (`operator`,       │
 │                   `caller`, or `worker`; agents never reach `operator` rows)  │
 │ commit lane       the only path that changes a Work: each change is one       │
 │                   event appended, with its command receipt, in one write     │
 │ scheduler         ready steps -> attempts, one slot per Account by default   │
 │ attempt runners   Runtimes, verifiers and effects run outside the lane;      │
 │                   what they return comes back through the lane as events     │
 │ recovery          on start: interrupted attempts, uncertain slots, reconcile │
 │ DSH composition   storage, Artifacts, agents, verifiers, effects (unchanged) │
 └────────────────────────────────────────────────────────────────────────────────┘
 lock: an abstract Unix socket "\0system-host:<hash of canonical DSH_HOME>"
 service: user-systemd system.service (default DSH_HOME); `system host` otherwise
```

`system mcp` is an agent client of the same socket: a stdio MCP server that
offers the operations the table marks `authority: 'caller'` and forwards each call, and also serves the five approval tools ([ADR-0036](../decisions/ADR-0036-an-approval-may-come-through-system-mcp.md), ADR-0038) and the Tasks adapter ([ADR-0037](../decisions/ADR-0037-a-submitted-work-is-an-mcp-task.md)); each tool declares the `outputSchema` of its row's `result` and returns `structuredContent` (Item itemf-7).

## Parts

### Ownership and the lock

The Host binds an abstract Unix socket named after its canonical `DSH_HOME`
before it opens storage. The kernel releases the binding when the process
dies. A second Host for the same home therefore fails at once, and no lock
file can be left behind.

`acquireHostLock` is in `host-lock.ts`; off Linux the Host refuses to start.

The old per-Work lock files (`control/*.lock`, `*.takeover`, `*.written`) are gone; the Host ignores any left over
and deletes none ([work README](../../packages/work/README.md)).

### The commit lane

Only `WorkController` writes the Work table. Every change goes through one
ordered path: the lane. A decision there reads the latest committed state,
never a copy taken before an `await`.

- **One write per change.** The change is one event, appended together with
  the receipt of the command that caused it, in a single atomic write of
  the Work record.
- **What stays outside.** Runtimes, verifiers and effects run outside the
  lane. Their results re-enter it as events. This holds for an effect a run
  finds unsettled at its start too (an approved merge commit, an intent a
  lost Host left): it is read and applied outside, so a merge that runs the
  checks on its merge commit for minutes holds no other Work's command
  (lanefx-1). A Worker step's quota readings, which may spawn a CLI, are taken
  before the dispatching section, which decides from them (lanefx-2), including
  for the step a failing verdict is about to reopen automatically.
- **A stuck section is named.** Each entry passes a name (the caller and the Work or attempt). `host.status` adds
  `lane: { section, since }` while a section runs (read-only, so it answers while the lane is held); the Host logs
  one warning line when a section has run longer than `laneQuietMs`, and one when it ends. Nothing is cut or failed.
- **In code:** `commitLane` (`lane.ts`); the sections and what they cover are in the
  [work README](../../packages/work/README.md).
- **Why a single lane is enough.** DSH's storage domain already serializes
  writes, so one lane matches what lies beneath it.

### Commands

The transport is JSON-RPC 2.0 with NDJSON framing. DSH's webserver is
TCP-only, and DSH's own JSON-RPC server uses stdio framing.

- **Handshake.** Each connection starts with a version handshake. A CLI and
  a Host of different versions refuse each other and name the fix: restart
  the Host. A Host that notices new code on disk restarts itself
  ([Upgrading](#upgrading-on-new-code-d)), and a hello from the code it is
  upgrading to is refused with `-32002` (`UPGRADING`), "retry in a moment",
  which the thin client retries for a few seconds. For a file Item (`.system/items/<id>.yaml`), `task.new` stores the file as an `item@1` Artifact (at the commit it was read at), adds it to `context` beside any Intent, and writes instructions naming the Item and giving its YAML; an Item without a file at the tip is refused (`STATUS.md` is never read); a stored Task of an earlier format stays valid and replays from its own record. i-13: for each Item it names directly in `after` that a succeeded Work on a Workflow with no effect step finished, it also adds that Work's result Artifacts to `context` and one line per Item to the instructions. `task.new` answers an Item that breaks the Anchor rule with `-32003` (`ANCHORS_REQUIRED`, its `problems` in the error's `data`) and an Item ID a merged Work already finished with `-32004` (`ITEM_FINISHED`, the `work` in `data`), so a Pass skips the Item without reading the text. A `system` command passes
  `onUpgrading` to the hello: each `UPGRADING` answer is progress (the Host
  lives and finishes its attempts), so it starts the retry clock again and the
  command says once on stderr that it waits for the upgrade. A Host that is not
  running keeps the bound, and a caller without `onUpgrading` (the update's
  probe, `system mcp`) gets the refusal when the bound passes.
- **Caller.** Every call records its caller: human at a terminal or agent.
- **Receipts.** `submit`, `run`, `retry`, `cancel` and `approve` carry a
  client `commandId`. A repeated `commandId` returns the stored result. The
  same `commandId` with different arguments is refused. A submitted Work's
  ID derives from its `commandId`.
- **Receipts in code (H2):** the receipt is the optional `receipts` field of the Work record, written
  with the event it caused ([work README](../../packages/work/README.md)). A repeat is answered from an index built
  at start, so it survives a restart; a refusal is remembered only while the Host runs; a `run` cut short has no
  receipt.
- **Implemented (H3), the socket and the operation table:** `packages/host-protocol`.
  Its README is the protocol (hello, 1 MiB frames, table rows, long calls) and the API reference, the latter generated
  from the
  table and checked by a test. `work.submit` takes the Workflow file's
  contents, never a path (`system mcp` and the CLI read a path, or a bundled
  Workflow's bare name, and send its contents; see
  [the cli README](../../packages/cli/README.md#commands)), and `work.run`, `work.retry` and `approval.decide`
  answer once the Work is being driven, so a refusal still reaches the caller
  and a long run does not hold the call. `work.retry` hands the step's latest change, or the partial output of a later failed attempt, or the change a held Work's
  step produced, to the new attempt as `previous`, and its `--reason` to the Worker's prompt
  ("Why this step runs again"); when the Work's last verdict on a verify step after it failed, it records that verdict as `failure` (and a conflict's moved tip as `base`), as an automatic reopen does; it refuses a verify step whatever the
  caller type; asking a check again is `work.verifyAgain`, an `operator` operation served only on the operator
  socket (`system work retry <work> --step <verify step>`, after the terminal confirmation
  of ADR-0011); approving a release commit is `release.approve`, the same way (`system release approve <commit>`,
  ADR-0019). A closed connection never cancels a Work.
- **Following a Work.** `work.events` takes `{ workId, after }` and returns the
  events after that `seq` with the current status. The CLI polls it every
  second. Ctrl-C detaches the client, and the Work goes on.
  - **Implemented (H4b-1):** the CLI is a thin client (`packages/cli`:
    the Host client over the socket is `client.ts` of `@system/host-protocol`
    (`@system/host-protocol/client`), derived from the
    operation table (one `call(method, params)`; `system mcp` uses its call policy too), `client.ts` its entry, run by
    the `system` entry for every command but `init`, `host` and `doctor`, without
    booting DSH). `buildProgram` is its commands; `doctor` and `host` are a program of their own (`buildHostProgram`),
    run in the DSH process.
  - It reads the Workflow file (a path, or the bare name of a bundled Workflow)
    and sends its contents. A call that changes
    something carries a fresh `commandId`, sent once more with the same one
    after a timeout ("not answering": no sign of life from the Host for `CLOCKS.callStallMs`,
    10 minutes by default; the client pings with `host.alive` while a call is pending,
    so a long call on a live connection is never cut); a write never goes over the
    read-only connection a Host upgrading to other code serves reads on.
  - Following, exit codes (0, 1, 3, 5, 6), Ctrl-C detaching (or
    `--cancel-on-interrupt`) and the "not running" line are in the
    [runbook](../operations/using-system.md#following-a-work-and-detaching).
  - `approve` and `deny` keep the terminal confirmation and send
    `approval.decide` after it, on a connection whose caller is human.
  - `doctor` still boots DSH and also reports whether a Host answers;
    its report, the storage probe and the store walk come from the `system-doctor` row (`@system/doctor`),
    the rows from the Loader. `host` runs the `hostProcess` service of the `system-host` row (`@system/host`);
    its `credentials.*` operations are served only while the `credentials` row is mounted.
- **Reads.** `work show` and every other read go through the Host.
- **Approval.** Approval stays human-only. `system approve` shows the exact
  subject at a terminal, and the Host checks that subject again before it
  records the decision. An MCP-channel `approval.decide`, `work.verifyAgain`, `release.approve` (ADR-0036), `workers.recheck` or `workers.loginRemote` (ADR-0038) is also a human's, sent on the operator socket by `system mcp`;
  the Host refuses it when the `work` row's `approval` policy has that kind's switch off or does not list the client, whatever `system mcp` listed.

### Attempts and slots

A ready step (pending, every `dependsOn` succeeded) becomes an attempt once its
Account has a free slot. The slot is reserved in the lane before `dispatched`
is appended, and released when `observed` or `attempt-lost` is.

Routing takes, among the capable Accounts **with a free slot**, the one with
the most quota headroom (among those of another Provider than the steps its
`preferOtherProvider` names ran on, when any can take it; ties by attempts that UTC day; rules in the
[agents README](../../packages/runtime-cli/README.md#routing-by-headroom)); a full
Account is passed over (its candidate reason is `capable; no free slot`). The
step waits when every capable Account is full, or over the quota ceiling
(`waiting: quota`, no attempt spent), or while CPU pressure is over
`admission.maxCpuPressure` (`waiting: cpu`; running attempts go on), and each candidate's reason records the
reading used. `dispatched` then
carries `waitedMs`, the time the step waited (for an Account slot or a check
slot), and `observed` carries `limited` when the attempt failed because its Account
is out of quota or credits (the attempt's `failure` field says `quota`, with `resetsAt` when the
Runtime reported one; the vendor wordings read only at the adapter boundary are listed in
[the adapters' README](../../packages/runtime-cli/src/adapters/README.md)). That is not a step failure:
the Account's quota reading is read again at once, the step goes back to
pending and is dispatched again by routing on another Account, without
spending an attempt or retry, or waits (`waiting: quota`) when none is left.
An Account whose quota read fails with an authentication error is `unavailable` with the
reason `signed out`: routing skips it until a later read succeeds, and a step whose failure field
says `signed-out` is an Outside failure with that cause.
A Worker attempt that fails with `signed-out` (the Account's sign-in is missing, expired or refused), `toolchain` (no usable Node or pnpm in the sandbox), `adapter`
(headless tool denial, non-JSON structured final result, or invalid model selection), or `site` (ADR-0031: the Site a
web Worker drives failed; readers accept it before any producer writes it) is tried again
on another capable Account; when no other Account is left, the Work fails with that reason.
A `process` failure (ADR-0031: a UI map out of step with its Site) or a `locked` failure (lockkind-1: the provider has locked or disabled the Account; readers accept it before any producer writes it) is tried again on an Account of another
Provider (the part of the ref before `/`): every Account of the failed one's Provider is excluded from the step, and
with none of another Provider left the Work fails and the report counts it under that cause.
A step reopened after a retryable failure (route-1) is routed first to an Account of a Runtime
that did not fail it, then to an Account that did not fail it, and only then to one that did; the
routing record's candidate reasons say which.
Old records carry `rateLimited` on a failed step, which stays failed.
`system work report` sums the waits and limits as `waitedForSlotMs` and
`rateLimitedAttempts`. Its `spend` splits the attempts of `usage.total` into `failed`, `redone`,
`unaccepted` and `accepted` (`packages/work/src/usage.ts`). The wait is measured in the Host's memory, so a Host
restart starts it again. The report also classes each failure as an Outside
failure or a failure of the change, from the recorded failure fields
([GLOSSARY](../../GLOSSARY.md); `packages/work/src/failure.ts` and `outside.ts`;
a record written before the fields is `unrecorded`). For each `research.citation-check` verdict, the
report (`citations`) and `system work trace` give the sources confirmed, not
confirmed and unreadable and the confirmed ratio against the criteria's
minimum, read from the stored `citation-check` Artifact.

Brainstorm's two proposals use different Accounts, so they run at the same
time. Steps after them in the same Work wait, as their `dependsOn` already
says.

**Implemented (H5, R2):** a Work's `drive`, the Account slots (`maxConcurrentAttempts`), waiting in admission
order, stopping and uncertain attempts (Accounts of one `agyHome` share one slot) are in the
[work README](../../packages/work/README.md#scheduling-and-slots) and
`controller.ts` and its modules, `slots.ts`. There are no priorities,
fairness tuning or queue on disk. An agent attempt is gone
when its pid file is absent or names no live process.

### Start, stop and recovery

On start, before taking any command, the Host recovers:

1. An attempt that was dispatched but never observed is marked interrupted.
2. If it may still be running, its Account slot stays held until
   `settle()` confirms its process gone.
3. Effects are reconciled as they are today, by reading the remote.

**A Worker attempt cut short is dispatched again by the Host once `settle()` confirms its process gone.** A Worker
attempt runs in its own worktree with no external effect, so running it again repeats no unknown side effect. The lost
attempt stays recorded and the new one is a new attempt. Every other interrupted Work waits for the operator, or an
agent session, to run it: one with a verifier run lost, an effect left `intended`, `absent` or `unknown`, or a lost
attempt whose process is not confirmed gone. At start the Host also carries on a Work that was only waiting (a slot, a
quota, a step pending: no lost attempt, no unresolved effect), and one whose held publish the operator approved but whose effect is
still `absent` (resumeok-1; an `unknown` or `intended` one that does not reconcile to absent is not). A held Work stays held. The third Outside failure in a
row on a step (`attempt-lost` or `limited`, counted from the Work's events, reset when an attempt of the step finishes)
holds the Work instead of dispatching again (cm-2); only a human's Approval or retry goes on.

**Implemented (sc-8):** after recovery `Host.start` runs again, without waiting, each Work whose lost attempts are all
Worker attempts confirmed gone by `slots.settle()` and whose effects are all `applied` or `failed` (the Work is not
terminal, so a held one stays held). A run of these (or of `resume`) that rejects is logged through the row's
`ctx.logger` with the Work ID and the error (hard-1), not dropped.

**Implemented (reverify-1):** also after recovery, `Host.start` verifies again, once, each Work held on an
`inconclusive` verdict whose verifier's `environment()` differs from the `environment` the verdict recorded
(see [workflow composition](workflow-composition.md)); the reopening's caller is `host`. A verifier without an `environment()` (the install and citation checks) is never asked again this way.

**Implemented (i-49):** recovery and `resume` leave a Work a newer release wrote alone ([work record](work-record.md)): it is not recovered, resumed, woken, cancelled or run, and stays `running` or `held` in the store; its Item is `doing` for the Item gate and `status`. After an update forward the Host reads it whole and recovers it as any interrupted Work.

On stop, the Host refuses new runs and exits. Whatever was cut short is the
next start's recovery. It stops accepting, lets admitted calls finish for a
short grace (2 s), then drops every connection, so a client that stays
connected never keeps it from stopping.

### Upgrading on new code (D)

After a merge the code on disk is newer than the code a Host runs, and every
new client is refused. The Host restarts itself, and never interrupts an
attempt to do it.

- **Noticing.** A timer (`CLOCKS.upgradePollMs`, 10 s) recomputes the code-version hash
  (built code, behaviour files including `pnpm-lock.yaml`, and UI maps, so a dependency-only release also restarts the
  Host) of the code it was started as: an install's
  `current` link (`SYSTEM_CODE`), so `system update` switching it is new code,
  or the checkout. Not `fs.watch`: a build deletes and rewrites
  `lib/`, which loses watches on Linux, and it needs a debounce anyway. A
  change counts when two looks in a row find the same new hash, so a build
  still writing its files does not restart the Host, and never while the
  build's `.building` marker exists (a pause between two packages' compiles
  could look stable). A hello from a client
  whose version differs from the Host's asks the disk at once, and the Host
  upgrades if the disk's hash is that client's, unless a build runs: the
  common idle case waits for no timer.
- **Upgrading.** The Host logs why, stops dispatching new attempts (worker,
  verifier and effect; accepting a Work is none) and lets the running ones
  finish. `work.submit` and `work.run` are still accepted, so clients see
  only a delay; the runs wait at the gate.
- **Leaving.** With no attempt running, the Host stops accepting, writes the
  IDs of the Works whose runs it held to `$DSH_HOME/system/upgrade.json`
  (mode 0600, replaced atomically through `dsh-atomic-write`),
  releases the lock and exits with status 75. A SIGTERM meanwhile wins: exit 0
  and no file. A process still alive `CLOCKS.exitGraceMs` (10 s) after any stop is
  made to exit with that status and logs what is still open
  (`process.getActiveResourcesInfo()`): once, a stopped Host held its
  supervisor for an hour (2026-11-08).
- **Restart.** The unit has `Restart=on-failure`, `RestartForceExitStatus=75`,
  `RestartSec=5` and at most 10 starts in 5 minutes; `system host --supervise`
  re-executes the Host after 75, and a failure after an upgrade three times
  more, after 2, 4 and 8 s. The new Host recovers as on any start, and then reads and deletes the
  file: it runs those Works, except any with an attempt it just marked lost,
  finished ones, and ones already driven. What was interrupted is not resumed
  here: recovery (above) runs a settled Worker attempt again, and anything else
  waits for an explicit run; a Work that was only held at the gate has nothing
  in flight to interrupt. The file is one use, not a queue.
- **Update hold (inst-2).** From its first step on a new commit, `system update`
  leaves `<install>/upgrade-hold.json` (the commit, its pid, since when) until it
  ends. A Host run from that install's `current` looks every 2 s and, while the
  file names another commit than its own and its writer lives, dispatches no new
  Worker attempt; verify and effect attempts still start, because the release
  check is a verify attempt of this Host, and holding it would hold the update
  itself. The full drain above begins only at the switch. The Host logs when the
  hold begins and how long it lasted.
- **Pending install check (upd-1).** `system update` keeps the Install record
  `<install>/pending-install-check.json` (inst-3); from its switch of `current`
  the record names an install check, until the release's afterInstall Verdict
  passes (or it switches back). A Host that starts on `current` finds a pending
  check for its own commit and runs
  `system update --finish-pending` of its release; the Host knows nothing more
  of the update. That command submits the install-check Work and, on a failure,
  switches `current` back, which the Host then upgrades to as to any new code.
  It does nothing while the `system update` that wrote the record still lives.
- **Clients.** The thin client retries the connection, and a hello refused as
  upgrading, for 3 s before it says "not running", and a client following a
  Work opens a closed connection again once. `system mcp` does the same for a
  call that finds its connection closed by a Host restart: it reconnects (with
  that retry) and sends the call once more, a write with the `commandId` it made
  before the first send, so the Host runs it once; a second failure is reported.
  A session keeps `system mcp` for days, so `system mcp` replaces itself
  ([ADR-0035](../decisions/ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md)):
  it looks at the install's `current` link on every request and every 30 s while idle, and when the link
  points to another release, no request but `subscriptions/listen`s is open and nothing is buffered in
  either direction, it calls `process.execve` into that release's `system mcp`, handing the open listens over in the
  environment (the new process tells each `notifications/tools/list_changed`; MCP 2026 has no handshake to replay).
  Client fixes of a new release reach the session with the same pid. A release with no `bin`, or a failed exec,
  leaves the running server serving, with one line on stderr. Nothing restarts a server that crashed.

`host.status` reports the number of Works and the size of their records, as a trend to read
([ADR-0015](../decisions/ADR-0015-changeability-is-measured-not-budgeted.md)), never a gate.

### Running it

`system init` installs the unit ([what `system` does](../../packages/cli/README.md#what-system-does)); the
[operations runbook](../operations/runbook.md) covers starting, stopping and diagnosis.

## Deferred, with the trigger that reopens each

Decided at the necessity review of 2026-11-06 (operator); non-goals stay out: remote access, several users,
sandboxing, a durable scheduler queue, live plugin reload and auto-resume of an uncertain attempt.

- Per-Work lanes: when a 20-Work run shows the one commit lane busy.
- A long poll for `work.events`: when a 20-Work run shows that polling every second costs.
- `system doctor --offline`: at the first wedged or unstartable Host that the existing tools cannot diagnose.
- Socket activation of the unit (a plain unit with `Restart=on-failure`, lingering and a ping timeout instead):
  when starting the Host by hand becomes a recurring cost.
- Compaction of Work records: when the memory report in `host.status` (Work count, record size) exceeds its budget.

## Crash and recovery invariants

**Atomicity is scoped.** A serialized update of *one stored Work key* protects that key's transition; it does not
atomically commit Artifact bytes, metadata or a GitHub effect. The **operation intent and remote-state reconciliation**
contract covers effects. How the Host recovers is in [Start, stop and recovery](#start-stop-and-recovery); the
guarantees and their tests are in the table below.

1. **Work admission:** no committed Work without valid pinned spec, inputs and capability preflight.
2. **Dispatch:** event and input IDs are persisted before Worker execution. A host crash leaves an interrupted
   attempt, not an imaginary success.
3. **Artifact result:** missing output metadata/bytes cannot be accepted; orphaned content may be inspected/collected
   after reconciliation.
4. **Restart:** completed steps and their Artifact IDs are reused. Unknown attempts get new attempt IDs; state is
   reconstructed from recorded events, not regenerated model output.
5. **GitHub effect:** write intent before the remote call. On timeout/crash, inspect the branch/PR using the operation
   identity; no blind repeated publish.
6. **Verifier:** bind the verdict to the exact subject/criteria; a replayed verdict does not retroactively attest a
   changed Artifact.
7. **Cancellation:** preserve observed partial outputs as unaccepted Artifacts; a cancel from a client never grants
   another process the right to run a step. A caller may also cancel a held Work (superseded by another); it is
   refused, naming the step, when an effect of the Work is applied or not known. Approve and deny stay human acts.
8. **Operator:** a Work status, actual effect outcome and reason remain explainable after recovery.

The implementation is a **trusted, single-operator prototype**. These invariants address correctness and durability,
**not** the deferred container/egress security program ([Brainstorm contract](brainstorm-composition.md)).

## Guarantees and the tests that hold them

Each guarantee has a test that would fail without it. The tests are written
before the code (Charter 12, fixture first).

| Guarantee | Test |
|---|---|
| One Host per home (ends the empty lock and stale-lock removal of 2026-11-06: no lock file exists to be empty, stale or moved) | Held for the lock (H2): `a second lock on the same home is refused, naming the home`, `a lock on another home is not refused`, `the home is canonical: a symlink to a held home is the same home`, `after release the home can be taken at once`, `a killed process releases the home by itself` (packages/work/tests/host-lock.test.ts). `system host` (H4a): `host-process.test.ts`, which also holds `the Host ignores the control files of the old mode and leaves them where they are; it makes no control directory` (H4b-2). |
| No change from a stale copy (ends the stale snapshot of 2026-11-06: one process loads the store, so no second copy exists) | Held for the Host's commands (H2): `no copy of the store outlives its Host: a second Host is refused while one runs a Work, and the next one starts from what the first wrote`, `a cancel and the report of a held attempt in the same turn: both are recorded, in order, and the record replays`, `run and cancel submitted together: the cancel is decided first, so nothing is dispatched`, `two runs of one Work together: one drives it, the other is refused, nothing interleaves`, `writes of different Works never overlap: every change goes through the one lane`, `seed 1` to `seed 20: run, cancel and run again at random moments lose and repeat no event`, `the lane runs one section at a time, in order, and a failure does not block the next`, `a closed Host writes nothing, even when its attempt reports late` (host.test.ts); the controller itself by H1 in packages/work/tests/seam.test.ts. |
| The five defects of 2026-11-06 stay fixed | The empty lock, stale-lock removal and the stale snapshot are the first two rows. The SQLite store-creation race and the profile config rewrite are in [packages/testing/smoke/README.md](../../packages/testing/smoke/README.md#regressions) (`concurrency.test.ts`, run through the Host). |
| A lost reply is safe | Held in process (H2): `submitting twice with one commandId gives one Work; its ID derives from the commandId`, `the same run twice dispatches once`, `the same commandId with different arguments is refused`, `a refusal is remembered: the same retry again gives the same error, a different one is refused`, `a receipt is stored in the Work record, in the update of the event that caused it, and survives a restart`, the two cancel receipts and `records written before receipts are still valid; a record with them is too` (host.test.ts). Over the socket (H3): `the same work.submit with the same commandId gives one Work, and another body is refused`, `the same work.run with the same commandId while it runs answers at once and drives it once` (packages/host-protocol/tests/operations.test.ts). |
| Agents cannot approve | Held (H3, authority-1): `an agent connection is refused every operator method, and only those`, which iterates the table so a new row is covered, and `approval.decide needs a human even when its row is opened to agents` (packages/host-protocol/tests/operations.test.ts); the controller refuses an agent's decision too (effects.test.ts). |
| Recovery is conservative for effects and unknown side effects; a settled Worker attempt is dispatched again | Held (H2, and the slot at H5, see the next row): `a lost Worker attempt confirmed gone at start is dispatched again without work run`, `a lost Worker attempt not confirmed gone is not dispatched again`, `replay is deterministic after automatic re-dispatch and another Host restart adds no event`, `a settled Worker attempt with an effect found absent at start is not dispatched again`, `a lost check (verifier) attempt confirmed gone at start is not dispatched again`, `a Work that finished is not marked, and a held Work stays held`, `an effect left intended is reconciled on start, and an applied one is not applied again`, `an effect found absent on start is published only by an explicit run`, `an effect whose outcome stays unknown holds the Work when it is run` (host.test.ts). The slot held until settled: `a Host killed with two attempts in flight: both are lost, their slots are held until settled, and nothing is dispatched by itself` and `a lost attempt whose Worker cannot confirm it gone keeps its slot` (packages/work/tests/slots.test.ts). |
| New code replaces the Host without interrupting an attempt | Held (D): `a draining Host starts no new attempt, lets the running one finish, and names the Works it held`, `resume continues what a draining Host held, and nothing that start found interrupted` (packages/work/tests/upgrade.test.ts); `on new code a supervised Host starts nothing new, finishes its attempt, exits 75, and the next Host serves the new version and runs what was queued` (which includes a client call during the swap), `a client built from the new code upgrades an idle Host at once, and is told to retry`, `a change seen once is not enough...`, `a stop while the Host drains exits 0 and leaves nothing to continue`, `a connection retries while the Host is away...` (packages/host-protocol/tests/upgrade.test.ts); `the supervisor runs the Host again after exit 75 and after nothing else` (packages/app/tests/service.test.ts). The update hold (inst-2): `a Host holding Worker attempts for an update runs a verify-only Work (the release check), starts no Worker step, and starts it once the hold is lifted` (packages/work/tests/upgrade.test.ts), `a hold whose update is gone, or one for the commit this Host already runs, holds nothing` (packages/install/tests/upgrade-hold.test.ts). |
| Version skew is caught | Held (H3a): `a Host of another version refuses the hello and names the fix` (packages/host-protocol/tests/transport.test.ts). |
| Slots hold (R2) | Held (H5), in packages/work/tests/slots.test.ts: `Brainstorm: idea-a (Claude) and idea-b (Codex) are in execute at once`, `a synthesis step waits for both proposals`, `two Works on one Account never run two attempts at once with a limit of 1`, `two Works on one Account run two attempts at once with a limit of 2`, `a waiting step goes in Work admission order when its slot frees`, `a step whose first capable Account is full goes to the next capable Account with a free slot, and the record says why`, `a step waits when every capable Account is full; the time it waited is recorded and summed by the report`, `a cancel while two attempts run records both, then one terminal event`, and `seed 1` to `seed 50: three concurrent Brainstorms with random delays replay exactly, losing and repeating no event` (also never above the limit). Through the process: `the two proposals overlap in time: both are dispatched before either is observed, and the synthesis waits for both` (packages/testing/smoke/brainstorm.test.ts). The agent side: `the account's slots are the Host's: the worker offers its limit and never queues attempts itself` and `a lost attempt is gone when its pid file is absent or names no process, and not while the process runs` (packages/runtime-cli/tests/agent.test.ts). |

A Task that names a Batch branch (`task.new` for an Item with `(branch: m/<name>)`, ckt-7) takes its base from
`origin/<branch>`, which `task.new` creates from `origin/dev` when missing; the controller then publishes the Work's
effects against that branch, not the configured base ([operations](../operations/using-system.md)). The integration Work
of a milestone (`milestone.merge`, ckt-8) is the other way round: its Task's base is `origin/dev`, its verify step
names the `merge_group` event, and its publish merges into the configured base.

A Task for an Item with no `ref` and no Batch branch (carrybase-1 to carrybase-4) starts from the commit its file was read at (`readStatus` with a fetch of its own, never a reused one, and not fetched a second time; the Task's `note` is that read's), not the checkout's `HEAD`; a Task without an Item and without `ref` starts from the fetched tip of the remote integration branch (taskbase-1; `HEAD` when the repository has no such ref). The CLI and the handler pass an absent `ref` as absent (carrybase-4), so `newTask` alone decides; `--ref HEAD` is the checkout's `HEAD`.

A verify step with `merge: true` checks the merge of the change with the tip of the Batch branch its Task names, else of
the integration branch ([ADR-0027](../decisions/ADR-0027-a-work-checks-its-merge-with-the-integration-tip.md) decision 1). The effect intent carries that checked
merge (`checkedMerge`, the first evidence of the last passing required verdict), and the publisher pushes it only while
the tip is still its parent (decision 2).

For an Item whose line ends `(released: <id>, ...)` (relmark-1), `ItemGate` checks whether each named Item's merge
commit is in the running release (`releaseHolds`, passed from `Host` before the commit lane) and refuses `task.new` and
`work.submit` without `force` while it is not (a named Item with no merged Work is not released unless it ended
Satisfied); `status` and `workers.list` (`ready`) use the same check.

itemid-1: `task.new` for an Item also refuses, without `force`, when a succeeded Work of that Item ID and repository
merged, naming that Work; a new Item cannot take the ID of a finished one.

itemf-6: `items.query` reads the Items the way `status` does and adds the Works of each Item and the totals (ended, accepted, success rate, cost,
duration, as `work.report` defines them). `status` and `items.query` flag a `todo` Item with an Anchor that no longer holds at the integration
tip as `stale`, and a Claim with no Work for `claimIdleDays` of `.system/repository.yaml` as idle; nothing is ended or deleted.
