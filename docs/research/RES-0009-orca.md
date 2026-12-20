---
id: RES-0009
type: research
status: active
date: 2026-12-19
summary: Orca's workspace lifecycle, remote access and Bots, and what System should adopt or leave at the caller boundary.
related: [RES-0008, RES-0011, architecture/system-architecture, governance/documentation]
---

# Orca Evaluation

**Recommendation:** Learn from Orca's workspace lifecycle and separation of
caller, execution host and provider sign-in. First prove which Attempt owns a
checkout, whether its processes have stopped, and which evidence survives.
Use existing callers for handoff and reflection; do not port the IDE, relay,
or orchestration store.

## Evidence and scope

Initial comparison: [Orca `9953e0f`](https://github.com/stablyai/orca/commit/9953e0f7a456e1f5aceced2e9bc592644e2eee9f) and
[System `6a9a348`](https://github.com/tsuuanmi/System/commit/6a9a34830ea477285d01f0703c8d96d0ee9368e2).
Follow-ups cite their own revisions. Sources describe mechanisms, not live
qualification. No Orca server, terminal, provider, Bot or device was exercised.

**Task follow-up ([System #14](https://github.com/tsuuanmi/System/pull/14)).**
Keep reflection tied to a caller's explicit Task. `brainstorm` already gives a
prose-only Workflow with proposal and synthesis Artifacts; it is not a Bot
scheduler, a repository-reflection permission or independent-provider proof.
Keep O4 read-only: if a caller later chooses to submit a Task, the new Work
has its own receipt and cannot claim a Verdict from an earlier Work.
[PR #15](https://github.com/tsuuanmi/System/pull/15) illustrates maintenance
by explicit Task, not a reason to make the Host choose work on a timer (O7).

## Strengths and implications

| Strength | Evidence at the pin | System decision |
| --- | --- | --- |
| Explicit execution placement | [Run modes](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/ways-to-run.mdx#L12-L21) distinguish local, SSH, paired servers and disposable compute. [Host dispatch](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/providers/execution-host-provider-dispatch.ts#L41-L98) chooses a host kind rather than silently running locally. | **Adapt** explicit Machine, repository and base identity, with an observable unavailable state. **Defer** provisioning, boot recipes and copying local/ignored files. |
| Ownership-aware creation and cleanup | [Creation rollback](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/workspaces/creation/runtime-local-worktree-materialization.ts#L86-L107) protects a pre-existing branch; [removal](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/ipc/worktrees/removal/register-worktree-removal-handlers.ts#L58-L107) coalesces compatible removals and can preserve a replacement checkout. | **Keep** System's pinned detached worktrees. **Adapt** ownership and compare-before-cleanup, not a multi-repo workspace manager. Never treat a path alone or a completed deletion request as proof. |
| Proof of process exit | [Group supervision](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/packages/process-host/src/posix-group-termination.ts#L33-L85) distinguishes leader exit from group exit; [exit proof](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/packages/process-host/src/retryable-process-exit-proof.ts#L1-L28) shares in-flight observations and repeats inconclusive ones. | **Adapt** a stopped/unknown distinction on the existing DSH subprocess seam. Consider a small helper only if an offline fixture proves that seam insufficient; never retry the execution or cleanup merely because observation failed. |
| Settlement of a delegated Attempt | [Dispatch settlement](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/cli/orchestration/workers/orchestration-worker-settlement.ts#L4-L47) reads back the exact dispatch and result. [Orchestration](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/cli/orchestration.mdx#L211-L217) separates result, dormant session and process exit. | **Keep** Work and Attempt authoritative. Reject late completion from a superseded Attempt; do not equate result delivery with execution or cleanup. No second coordinator or ledger. |
| Remote continuity and host-owned Accounts | [SSH reconnect](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/ssh.mdx#L70-L80) leaves execution on the remote. [Server docs](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/remote-servers.mdx#L17-L47) separate UI from the machine storing worktrees, running processes and signing into providers. | **Adapt** caller reconnect and explicit host-local sign-in. Distinguish client disconnect, Host loss and Account state; none is permission to move credentials or start on another machine. |
| Device visibility and pairing lifecycle | [Mobile](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/mobile.mdx#L24-L47) surfaces workspace/host status and account usage; [pairing](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/mobile.mdx#L57-L83) supports removal; [runtime identity](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/hosts/identity/runtime-environment-identity-verification.ts#L28-L68) is checked independently of a route. | **Adapt** a scoped status path and revocation proof before any remote write. **Avoid** unrestricted terminal, files, browser or Account management via a new mobile app. Offline and revoked are different observations. |
| Explicit Account and quota observations | [Account selection](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/claude-accounts/selection/claude-account-selection.ts#L216-L260) keeps Accounts scoped to the selected runtime. [Usage handling](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/rate-limits/service/service-result-policy.ts#L46-L79) tracks provenance and expiry. | **Adapt** one canonical login profile per independent Account and an explicit observation time/source. A backoff, failed probe or stale reading is not fresh provider usage; never fall back to a different login implicitly. |
| Bots, read-only reflection and exact delivery | [Look Around](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/bots/index.mdx#L123-L133) reads and suggests without writing; [Bot access modes](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/bots/security.mdx#L34-L57) distinguish read-only from broader access. [Result delivery](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/bots/bot-run-results.ts#L105-L205) looks for the originating run and keeps evidence on a delivery failure. | **Adapt** a one-off read-only review and a bounded pointer to exact Work evidence. Do not copy broad default modes, turn requester into approver, or mistake result IDs for end-to-end delivery deduplication. No relay. |
| Review and human handoff | [Diff annotations](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/review/annotate-ai-diff.mdx#L15-L26) group line-level feedback. [Workspace checkpoints](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/cli/worktree-checkpoints.mdx#L27-L46) make a blocker or next step easy to pick up. | **Adapt** concise handoff and optional advisory evidence bound to base, candidate and path. Keep conversation and review UI outside System. Never reapply stale feedback automatically or treat a checkpoint note as a Verdict. |
| Scheduled preflight and notifications | [Automation precheck](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/cli/automations.mdx#L26-L46) separates target selection, run and skipped preflight. [Host push setting](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/notifications.mdx#L46-L61) distinguishes push delivery from local/live status. | **Defer** an automation scheduler. When authorized, use an existing timer as a caller with explicit target, refusal reason, budget and stop condition. If needed, send redacted held-only notices with a Work link; a notification never grants authority. |

**License and cost.** The [root license](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/LICENSE#L1-L13) is MIT,
Lovecast Inc. Before any small source port, verify the exact files and
dependency notices and retain required attribution. An IDE, terminal relay,
environment provisioner and connectors cover a broader problem and increase
the access and lifecycle surface. None is required by the first experiments;
this plan ports no code.

## How Orca handles a Task and Dispatch

An Orca **Run** groups Tasks and their inbox; a coordinator, not the Run,
chooses where and when to launch. [Task creation](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/cli/orchestration/tasks/task-handlers.ts#L30-L68)
takes a spec and optional parent/dependencies and returns a Task ID and state.
The [store](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/orchestration/db/tasks/task-store.ts#L15-L90)
rejects parents and dependencies outside the Run and starts a task pending if a
dependency is not completed. [Successful settlement](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/orchestration/db/dispatch-context/attempt-task-settlement.ts#L16-L48)
promotes eligible dependents. Orca's Task is therefore closer to a planned
dependency node than System's pinned Task input. It is not a direct schema
analogue.

Worker launch produces a separate **Dispatch**. [Settlement](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/orchestration/db/dispatch-context/worker-report-settlement.ts#L79-L152)
checks the Task/Dispatch association and handles repeats, inactive Dispatches
and conflicts; a bare Task ID cannot prove execution. The [supervised loop](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/cli/orchestration.mdx#L68-L96)
shows that a worker can finish successfully while reporting failing tests;
an explicit retry starts another Dispatch for the same Task. A passive
[note](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/cli/orchestration/tasks/task-handlers.ts#L121-L145)
is not a status transition.

**Coordinator handoff ([ADR-0010](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/docs/decisions/ADR-0010-task-and-pull-request.md#L38-L80)).**
Use the [Coordinator Task guide](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/docs/operations/work-and-clients.md#write-a-task),
not an Item/Claim store. Orca's `deps` refers
to other Tasks and gates readiness. System's `acceptance[].id` names a
criterion inside its pinned Task, not an execution edge; Workflow dependencies
are between steps of the same Work. Changed intent creates a new Task/Work;
`repairs` names the previous Work, not a reused result. See the
[T3 comparison](RES-0008-t3-code.md#how-t3-code-handles-a-delegated-task)
for shipped Task behavior and the publication candidate.

Keep O2's late/duplicate result tests keyed to Work + step + Attempt. Orca's
`succeeded` means the worker finished its report, even if it found failures.
System should also test a structurally valid `met` entry pointing to openable
but irrelevant or stale evidence, with a green Check on the exact current
candidate. Keep the Worker report and Check pass visible; neither establishes
Coordinator acceptance. As a positive control, review evidence on the current
head that actually addresses the criterion. This is a review boundary, not a
new semantic checker, Run inbox or Task graph.

**Keep review pinned through a repair.** Orca
[does not attach outdated inline comments to current code](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/shared/github/comments/pr-inline-comment-placement.ts#L9-L21)
and can [pass an expected head to the ordinary forge merge](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/github/client/merge/merge-pr.ts#L94-L102).
Use the forge's head condition in the Coordinator test: a concurrent push after
re-review must fail the expected-head merge without erasing the old discussion.
This does not prove the base stayed fixed and does not add a Host comment reader.
Orca [can keep a cached review head after transient fetch failures](https://github.com/stablyai/orca/blob/48bb8d010ae7846270b5acb27ce05af0c254f694/src/main/github/pull-requests/start-points/pr-start-point.ts#L157-L178).
In the [same review fixture](RES-0008-t3-code.md), if the current head is
unavailable, display still-authorized prior evidence only as historical and
leave current review unknown. If access is denied or unconfirmed, do not
fall back to the cache. Neither result authorizes integration. Do not port
the error-string classifier or a cache service.

**Preserve an unresolved question across caller handoff.** Orca's
[mailbox hand-back](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/orchestration/db/messages/helper-mailbox-hand-back.ts#L11-L19)
includes unanswered questions even when already read, and
[keeps their IDs while changing delivery ownership](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/orchestration/db/messages/helper-mailbox-hand-back.ts#L39-L68).
Try this first in the caller: hand off the exact unresolved Work, Attempt,
question and responsible party, not the transcript or unread count. In a
disposable handoff test caller A reads, caller B reopens the same unresolved
question, and an obsolete answer or a progress note grants no approval and
starts no Work. Do not port the mailbox or infer an Approval from an answer.

**Readiness is not data provenance.** Orca's dependency settlement promotes
ready Tasks; that path does not prove the caller received immutable input.
System already [resolves declared `reads` to Artifact IDs](https://github.com/tsuuanmi/System/blob/7221a04698212960e66492054e9e53df3aac8875/packages/work/src/record.ts#L258-L271).
Before relying on authored Workflows, extend the
[Workflow parser fixture](https://github.com/tsuuanmi/System/blob/7221a04698212960e66492054e9e53df3aac8875/packages/work/tests/record.test.ts#L108-L120)
to reject duplicate step IDs before dispatch: the
[current schema](https://github.com/tsuuanmi/System/blob/7221a04698212960e66492054e9e53df3aac8875/packages/work/src/record.ts#L29-L43)
checks unique `reads`, not step IDs. A unique-ID control must still resolve
inputs in declared order. Bundled brainstorm already uses unique IDs; no
failure was observed in it. Keep System's lineage; do not port the Run graph.

**Two narrow lifecycle controls.** Orca
[reports stdout and stderr truncation separately from exit status](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/packages/process-host/src/run-process.ts#L114-L127).
System's [Check capture](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/packages/verification/src/checks.ts#L204-L225)
keeps capped text. In `verification`/`work`, compare fitting output with
overflowing stderr for two zero-exit Checks: keep the cap and expose incomplete
evidence separately from the Verdict. No process-runner port.

For O3, add the late-result control: after replacing a Worker at the same
ref, a quota observation returned by the retired Attempt may belong to that
Attempt but must not freshen the replacement's state. This tests the
[Attempt quota assignment](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/packages/work/src/index.ts#L268-L270)
using stand-ins. Separately, the [runtime README records a real Claude Code
weekly-limit response](https://github.com/tsuuanmi/System/blob/301131ed4a89654bea32b20953240eb0be0899d9/packages/runtime/README.md#L195-L202):
that Attempt ended unavailable and the Worker was skipped until the reported
reset. It does not establish alias handling or late-observation safety.

## Parallel dispatch and resource ownership

Orca [documents parallel starts with distinct Tasks and worktrees](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/cli/skills/guides/orchestration/references/parallel-start.md#L1-L26).
Its suggested start batch size is caller guidance, not an active-Worker cap. The [ready list is ordered by creation](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/orchestration/db/tasks/task-store.ts#L138-L162);
[the start claim runs inside a write transaction](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/orchestration/db/tasks/task-start-claim.ts#L14-L30)
and refuses a second start while remote placement is reserved. This protects
one Task's dispatch; the caller still chooses what to start. Neither a
ready-list filter, nesting depth nor a [per-terminal memory limit](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/remote-servers.mdx#L236-L250)
establishes a global or Account concurrency cap, automatic fairness or quota
independence. No live concurrent provider turns were measured.

**System application.** Copy the reservation rule, not the Run or worker
fleet manager. Before launching, bind each claim to the exact Work, step and
Attempt plus the eligible Account and target resource. Two scanners must not
choose the same next step. A busy slot is not missing capability or spent
quota; rank only eligible, idle identities, avoid an unbounded quota probe
stalling other owners, and let an unrelated ready Work make progress. An
unknown termination holds the affected claim until reconciled, but must not
pretend another independent resource is occupied. Keep publish and merge
outside this experiment. The
[T3 study's staged trial](RES-0008-t3-code.md#running-independent-works-in-parallel)
owns the cap/two-repo barrier fixture; extend O1/O2 with wrong-owner cleanup
and late completion rather than maintaining a second concurrency plan.

**Recovery must be scoped, not global.** Extend O2 with Work A on Account X
whose exit stays unconfirmed across two restarts, queued B on independent
Account Y, and C needing X. B may proceed under the pilot from its original
Work ID and pinned Task. C stays waiting even after B frees its slot; only
confirmed exit of A releases X, and late output cannot settle a newer Attempt.
The [current restart fixture](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/host/tests/work.test.ts#L207-L229)
does not prove this positive/negative pairing. It is a test target, not a
claim of current concurrent recovery.

Extend O2 with a fake Worker that returns cancellation and an unmet partial
report together. Orca's [SessionEnd regression test](https://github.com/stablyai/orca/blob/ae6ef9490239aacb5a0f212910f69537a7bb0d3b/src/shared/agent-hook-listener/providers/copilot/copilot-events.test.ts#L55-L70)
preserves interruption in its UI lifecycle, not a Check Verdict. System #24 keeps a commit for a valid blocked change, not for cancellation.
The [current report validation can still replace cancellation with failure](https://github.com/tsuuanmi/System/blob/8113199245dcad580416b6d97780689cbd6245f3/packages/work/src/index.ts#L269-L278).
After reopening, assert that the cancelled Attempt retains its reason, records
no change and starts no Check; any valid partial report stays advisory. A
normally completed unmet change still fails. This is source-inferred.

**Do not mistake a status timeout for quiescence.** Orca
[treats an unverifiable terminal count as a blocker](https://github.com/stablyai/orca/blob/7bdb4c9cd6a7d04bd64c5d421a24a43a3079dbc2/src/shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime.ts#L201-L210)
and [retains release generations still in use](https://github.com/stablyai/orca/blob/7bdb4c9cd6a7d04bd64c5d421a24a43a3079dbc2/src/main/orcad/updates/orcad-remote-updater-staging.ts#L117-L166).
In System, [an unanswered status can look absent](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/host/src/release.ts#L60-L67),
which can [end the wait before switching the installed release pointer](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/host/src/release.ts#L223-L264).
Extend the existing `host` updater fixture: same live Host reports 1 Work,
times out, then reports 1 and finally 0. No switch, prune or success before
zero is confirmed; confirmed absence is a separate positive control. This is
source-inferred, not an observed failed update. Reuse the current updater.

Orca's [compiler parity checks keep diagnostics for failed jobs](https://github.com/stablyai/orca/blob/d8e18b489961a8b84e99ed5946c591ed0d8b5a7e/.github/workflows/windows-typecheck-parity.yml#L27-L61).
Adapt the diagnostic principle, not the workflow: System's [trial runner](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/host/src/release.ts#L115-L127)
[discards stdout](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/host/src/release.ts#L73-L83), where [`host check` writes readiness](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/host/bin/host.ts#L83-L88).
Extend the existing failed-trial fixture: exit 1 with a single readiness row
on stdout and no stderr. Report only that check's ID and state, without
configuration or raw output; the installed pointer and running Host stay put.
[T3 Code's study](RES-0008-t3-code.md#running-independent-works-in-parallel) covers failure after the switch.

Orca can [share a PR's mobile bundle before verification finishes](https://github.com/stablyai/orca/blob/d28a1ee98cb3af991ff7c18c4c9e11c5f433b1b4/.github/workflows/pr.yml#L841-L869);
availability is not a passing Check. Keep System's existing installer, not
bundle packaging. Before [reusing a prepared release checkout](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/host/src/release.ts#L206-L218),
confirm its revision and tracked contents match the requested commit. In the
existing updater fixture, an unverifiable checkout must leave the current
release and running Host unchanged; an exact checkout is the reuse control.

Orca's [launcher fixture waits for the actual composer](https://github.com/stablyai/orca/blob/99f6ab3903f56d77e539903c88e07dc39c64c51e/src/renderer/src/components/agent/AgentLaunchPicker.fixture.tsx#L149-L161).
Apply the same principle to System's [Host test helper](https://github.com/tsuuanmi/System/blob/d76a13da4806ffc8f6e93db39afe7338ba29dcf6/packages/host/tests/work.test.ts#L56-L67):
wait for the complete startup record with the expected scratch socket and child
PID, not the first output chunk. Keep the existing timeout and MCP assertions;
an unrelated or partial line must not advance the fixture. No new suite.

**Reject a stale workspace choice.** Orca
[applies an async repo switch only if its original prompt is still current](https://github.com/stablyai/orca/blob/7bdb4c9cd6a7d04bd64c5d421a24a43a3079dbc2/mobile/src/new-workspace/source-selection/presentation/SmartWorkspaceSourceDrawer.tsx#L171-L199).
In a caller-only test two approved repos both have issue #7. Hold the lookup
for B, switch to A and complete B's older lookup. It must not initiate Work
or change selection; the next explicit submit targets A. Host allowlisting
cannot recover a caller's changed intent when both targets are authorized.
Do not add a workspace discovery service or import the mobile UI.

**Attribute usage to its Host as well as its Work.** Orca selects the
[Host that computes usage](https://github.com/stablyai/orca/blob/dfbb75586cee2d3cbadcb5a830094ca2d86c156a/src/renderer/src/store/slices/usage/usage-host.ts#L8-L24)
and [ignores responses from replaced views](https://github.com/stablyai/orca/blob/dfbb75586cee2d3cbadcb5a830094ca2d86c156a/src/renderer/src/store/slices/usage/usage-provider-slice.ts#L25-L55).
System [derives Work ID from the key](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/work/src/index.ts#L487-L498),
so a caller comparing independent Hosts must use Host + Work + Attempt
identity and its current observation generation. In a fake A→B→A read with
equal IDs, let A's old USD result arrive after the switch. B's token-only
result stays “USD unknown,” not zero or a carry-over. An intentional aggregate
labels a known subtotal as incomplete and groups by Host-scoped project
identity, never by label. Orca [now picks its top project by key](https://github.com/stablyai/orca/blob/94591abbae741fa5e8590423289e200898dd51e8/src/main/usage/rollups/highest-usage-key.ts#L18-L24);
in the same fixture, two identically named projects with 6 tokens each must
not outrank a third project with 9. Use existing views, not a new rollup,
pricing engine or telemetry service.

**Do not inherit authorization across projects.** Orca's replacement-Host
flow [checks ownership, registration and folder presence per project](https://github.com/stablyai/orca/blob/dfbb75586cee2d3cbadcb5a830094ca2d86c156a/src/main/persistence/moving-wsl-projects/cutover-recovery/wsl-move-new-host-release.ts#L153-L179).
If O6 is piloted, use three fake projects: keep the existing owner for A,
hold B with only a copied folder, and admit one fresh Work for C only with
explicit approval and matching repo/base. A stale read cannot change the
other projects. This is a placement test, not permission to move a running
Work or port the WSL migration engine.

**Do not mistake a closed connection for an unmade request.** Orca
[distinguishes completed from unfinished requests on close](https://github.com/stablyai/orca/blob/90511c1cb5db5221161a096db443b094fd71eb88/src/main/mcp-servers/shared-process/shared-mcp-session.test.ts#L55-L76).
System's [socket adapter](https://github.com/tsuuanmi/System/blob/e24454127c7ac0a5089c8020256b9fd740e83f53/packages/api/src/socket.ts#L135-L159)
distinguishes timeout, but reports a close before the reply as disconnected.
Extend T1 through `api`/`mcp`: refusal before connection is unavailable;
a fake Host that reads and admits a request, then closes without replying,
leaves the outcome unknown to the caller. Keep the original key and reconcile
through the same authority. Orca [keeps the original uncertainty if its replay
cannot be sent](https://github.com/stablyai/orca/blob/45d40dc55e8ae4dc8aeea70992bcb63ac1174f30/mobile/src/new-workspace/creation/replay-on-ambiguous-delivery.test.ts#L8-L23).
In the same fixture, a reconciliation read refused before send leaves the
original submit unknown. It does not prove non-admission or allow a new key.
Earlier completed calls stay complete. No replay helper or transport change.

O1/O2 supply offline evidence for [PLAN step 11](../../PLAN.md#first-steps).
The Plan and [ADR-0010](../decisions/ADR-0010-task-and-pull-request.md) govern
second-slot use and forge authority.

**Keep incident notes local and scoped.** Orca
[redacts crash details before saving and records source and build](https://github.com/stablyai/orca/blob/aeb5a5d0354849923fba2e91aa747835af47334b/mobile/src/diagnostics/crash/mobile-crash-store.ts#L100-L135).
For an operator reporting a caller disconnect, keep only component, observed
build, time and known Work/Attempt ID; no raw paths, tokens or prompts. The
note distinguishes a client failure from unknown Host or Work state. A fake
incident should create no Work, Verdict or outbound report. Reuse the
[existing recovery guide](../operations/recovery-and-releases.md), not
automatic crash capture or a telemetry pipeline.

## Action plan for System

The [PLAN](../../PLAN.md) orders work. O1/O2 cover workspace ownership and
exit; reuse [T1/T4](RES-0008-t3-code.md#action-plan-for-system) for receipt
recovery and review freshness.

| Priority / owner | Smallest change or discriminating test | Exit evidence |
| --- | --- | --- |
| **O1 · offline ownership proof · `runtime`, `git`** | Keep one fixture for cancellation during acquisition, duplicate cleanup and a Git cleanup call that never replies. Orca [keeps a valid acquisition result for cleanup after cancellation](https://github.com/stablyai/orca/blob/96ed773be92a3674a5d776c27684d7ca8b4f255a/src/shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipe-runner.ts#L108-L145). Its [metadata cleanup skips an unobservable workspace](https://github.com/stablyai/orca/blob/10844c6816acb2e46b86b14546ac9898e137917d/src/main/persistence/tracking-repos/stale-worktree-meta-gc.ts#L91-L110). Exercise System's [existing finalizer](https://github.com/tsuuanmi/System/blob/ed4a9ed190883a37e7c5f5873559334e406a9f33/packages/runtime/src/index.ts#L196-L201), not a new collector. | Bounded cleanup reports unresolved on timeout and preserves produced candidate/evidence. Unobservable or mismatched identity remains unresolved: preserve checkout and evidence. Clean a late confirmed acquisition once after exit, without promoting a candidate. Unknown cleanup is neither success nor permission to reuse the resource. No VM or recipe port. |
| **O2 · offline exit proof · `runtime`, `work`, `host`** | Keep DSH subprocess; test whether the [group-drain path](https://github.com/tsuuanmi/System/blob/6a9a34830ea477285d01f0703c8d96d0ee9368e2/packages/runtime/src/index.ts#L217-L237) can confirm exit when a leader finishes before its child. Separately interrupt the Host before settlement and reopen twice. | No slot/worktree reuse until the old execution is settled; stale completion cannot advance the Work or start a second Check. Same Work and surviving evidence after restart. |
| **O3 · next · `runtime`, `work`, `api`** | Validate canonical login identity and expose a reading's source, observed time and policy cooldown separately. Test the [existing quota refresh](https://github.com/tsuuanmi/System/blob/6a9a34830ea477285d01f0703c8d96d0ee9368e2/packages/work/src/index.ts#L139-L202) with a fake Clock/provider and stale samples. | Two aliases of one login do not inflate capacity. A failed probe does not freshen an old reading; unknown quota stays unknown, and an unavailable requested Account cannot silently become another login. |
| **O4 · next · caller, `api`, `artifacts`** | With a trusted local or isolated caller and approved synthetic metadata, try one bounded reflection: evidence, disconfirming next check or stop; no automatic submission. | Unavailable or stale evidence produces an explicit stop or re-read. Compare useful proposals and review time against an ordinary read. If suggesting a Memory edit, cite an existing supporting Artifact and leave it an unadopted caller note: Orca's [warm-resume fixture](https://github.com/stablyai/orca/blob/1de53a2e71231763457ed932cc17164e2d5bede7/src/main/bots/bot-memory-provenance-turn.test.ts#L28-L35) keeps old speakers out of new attribution, not proof of approval. Start no Work and write no Memory or repo. |
| **O5 · next if needed · caller connector, `api` reads** | Before any Bot pilot, model origin, exact Work/Attempt, Artifact ref and delivery outcome separately. In the same failed-send and duplicate-origin fixture, reopen the same Work from an authorized replacement thread. Orca's [queued-run handoff test](https://github.com/stablyai/orca/blob/a66b78adb2786be159026b8ec638e8f903cc4517/src/main/bots/bot-run-own-new-chat.test.ts#L135-L195) distinguishes the observed Chat from the original launch. | One origin receipt; a retired watcher or newer Work neither substitutes evidence nor changes the recipient. No resubmit or auto-publish. Unconfirmed handoff after restart means re-read the same Work, not send again. |
| **O6 · later · `host`, `runtime`, `api`** | Only if a measured need justifies another Machine, qualify one approved target. Test two Hosts with the same path. After reviewing an operation on A, disconnect A, select B and try the old approval. Orca [binds setup review to its original target](https://github.com/stablyai/orca/blob/bdd83a3edc1942d7898b8240ee9c03414be6be16/mobile/src/new-workspace/creation/runtime/use-new-workspace-setup-trust.ts#L49-L98). | No automatic fallback, no mutation on B from A's approval, and a revoked caller cannot read or dispatch. Existing receipts stay scoped to A. For a future remote caller, [Orca's reconnect fixture](https://github.com/stablyai/orca/blob/ea1590014d1c9ca542cc700a7be3688b27b77d6d/mobile/src/new-workspace/creation/runtime/use-new-workspace-execution-target.test.tsx#L91-L123) shows why even a reply for the same Host must match the current client request. Old replies cannot reverse the new status. As with Orca's [separate WSL catalog observations](https://github.com/stablyai/orca/blob/41619c24d0885505b429b04e6320fd21bc5e2cae/src/main/host-repo-catalog-snapshot/host-repo-catalog-snapshot-recorder.ts#L26-L76), fresh health cannot refresh an old list. No current answer means unknown; a confirmed current empty list means no repos. Require isolation and outage tests, not a new catalog or fleet manager. |
| **O7 · later · caller** | If interventions are repeatedly missed, try a redacted notice for an explicit operator decision, keyed by Work and its transition. Do not import Orca's [grouping of waiting, blocked and needs-input](https://github.com/stablyai/orca/blob/a897b7b6541ec3511bd7cd82026a711f486ceb84/src/shared/notifications/mobile-push-alert.ts#L27-L63). | Only the exact held decision alerts; queued Work and a completed Check alone do not. In a fake inbox, resolve A then open B for the same Work. A late dismissal of A leaves B actionable, as in Orca's [versioned dismissal](https://github.com/stablyai/orca/blob/ea5cd6b682fd17ee345a2563f950bb41430449a4/mobile/src/notifications/dismissal/push-tray-dismissal.ts#L53-L81). Opening B re-reads the exact Work without creating a Work, approval or second delivery. Preflight stays read-only. |

Use disposable workspaces, stand-in processes and no real provider or connector.
Do not infer remote authorization from the current local caller contract or an
MCP read-only hint.
