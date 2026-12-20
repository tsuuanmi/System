---
id: RES-0008
type: research
status: active
created: 2026-12-19
summary: Evaluate T3 Code thread continuity, exact-context review and client freshness without adding another System control plane
related: [RES-0009, RES-0011, architecture/system-architecture, governance/documentation]
---

# T3 Code Evaluation

**Recommendation:** Borrow T3 Code's discipline about reconnect, settlement and
reviewing the right version. Keep System's Work ledger and caller contract.
A fresh caller should see the same Work, the evidence that actually exists and
the next decision, without replaying a conversation or starting another run.

## Evidence and scope

Source review at [T3 Code `b7d2c80`](https://github.com/pingdotgg/t3code/commit/b7d2c80ab99f4cb91e8048b9cc98712115ab135f) and comparison with
[System `6a9a348`](https://github.com/tsuuanmi/System/commit/6a9a34830ea477285d01f0703c8d96d0ee9368e2). No live provider, paired device, relay or
timing benchmark was exercised. The inventory covers features relevant to a
durable Work control plane, including what to deliberately leave at the caller.
A source mechanism is not proof of an operational guarantee.

**Task follow-up ([System #14](https://github.com/tsuuanmi/System/pull/14)).**
Both Workflows use the same Task-to-Work admission contract. The new
[`brainstorm` Host test](https://github.com/tsuuanmi/System/blob/7221a04698212960e66492054e9e53df3aac8875/packages/host/tests/work.test.ts#L237-L254)
exercises a result Artifact without a repository. Keep Task intent separate
from T3's chat and session IDs. In T1/T4, test a prose receipt as a control:
reopen the same Work ID and retrieve its result without inventing a Git base,
a Check Verdict or a second submission. Test mutable-ref recovery separately
on `development`.

## Strengths and implications

| Strength | Evidence at the pin | System decision |
| --- | --- | --- |
| Durable conversation distinct from provider execution | [Architecture](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/internals/01_architecture.md#L30-L66) separates thread projection, provider turn completion and checkpoint settlement. | **Keep** caller-owned conversations and System-owned Work. **Adapt** the distinction between Attempt finished, Check settled, integrated and accepted; expose missing evidence explicitly. |
| Ordered durable effects | [EventSink](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/EventSink.ts#L365-L413) commits before publication; [EffectOutbox](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/EffectOutbox.ts#L150-L172) distinguishes replay-safe effects from work bound to a process. | **Adapt** receipt and reconciliation rules. **Defer** an outbox or external effects until a specific effect requires them; a local branch is not authorization to publish. |
| Freshness, recovery and bounded reads | [Connection runtime](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/internals/09_connection-runtime.md#L43-L88) separates transport health, freshness, cached data and live subscription; reconnect does not replay mutations. [Wire projection](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/WireProjection.ts#L290-L355) bounds selected display fields by UTF-8 bytes. | **Adapt** explicit current/stale/unknown and read budgets. Preserve raw Artifact bytes; a truncation helper for display is not a paging algorithm. No additional timeline or WebSocket on this evidence. |
| Portable handoffs and honest provider adapters | [Portable handoff](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/user/portable-handoffs.md#L3-L20) bounds context and reports omissions. [Provider boundaries](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/internals/03_providers.md#L7-L25) scope mutable state to provider instances and keep app IDs separate; [capabilities](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/internals/03_providers.md#L42-L49) reflect native support. | **Keep** typed System Work/Attempt IDs and pinned Task/Memory. **Adapt** capability honesty and the omission marker. Do not carry transcripts, credentials or native session IDs to a replacement Worker. No new provider registry or ACP integration just for parity. |
| Safe checkpoint and workspace review | [Checkpoint capture](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/CheckpointCaptureService.ts#L77-L110) recognizes durable outcomes; [restore safety](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/CheckpointRestoreSafety.ts#L202-L229) checks overlapping paths. | **Keep** detached Git worktrees and exact System capture. On [System dev after #24](https://github.com/tsuuanmi/System/blob/8113199245dcad580416b6d97780689cbd6245f3/docs/operations/work-and-clients.md#L40-L57), a valid blocked report can leave a pinned change on the failed Attempt. It is neither a candidate nor a Check; the caller can choose the commit as the base of a new Work. **Avoid** restoring a shared or live workspace or silently resuming a failed Work. |
| Exact-head review | [Diff feedback](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/user/diffs.md#L5-L27) anchors review comments; [PR watcher](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/pullRequestWatch.ts#L68-L93) separates moved head and unavailable checks; [review guide](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/pullRequest/PullRequestReviewGuideService.ts#L495-L531) checks the head again before review. | **Adapt** a head-bound, advisory review record. Unknown or stale observations are not green; a forge rollup is not the configured System Check, a Verdict or an approval. Leave the diff viewer and merge controls to callers. |
| Remote identity separate from route and permission | [Remote architecture](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/internals/05_remote.md#L7-L18) separates environment identity from connection route, and [MCP access](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/mcp/McpToolAccess.ts#L125-L178) checks authority at dispatch. | **Adapt** this boundary for any future remote route. A device, execution Machine and provider Account are different. Do not port the auth stack, relay or agent credential injection. |
| Opt-in alerts and outside callers | [Outside MCP callers and Bot events](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/user/outside-agents.md#L28-L43) connect existing clients; [mobile push](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/user/mobile-notifications.md#L3-L15) requires opt-in and T3 Connect. | **Defer** push infrastructure. If missing a decision is measured, send a held-only pointer from an authorized caller. The notice is neither a ledger nor permission, and the caller re-reads the Work before acting. |
| Testing and measurable client costs | [Test guidance](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/internals/15_testing.md#L5-L32) favors focused cases and persisted milestones over sleeps; [payload budgets](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/internals/16_performance-regressions.md#L24-L63) distinguish summary and heavy detail. | **Adapt** a small deterministic fault suite in existing tests. Keep status lightweight, fetch evidence separately and measure actual payload/time before adding cursors or caching. Do not copy product-specific thresholds. |

**License and cost.** [MIT at the pin](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/LICENSE), T3 Tools Inc. This does not
cover [branding](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/TRADEMARK.md) or confer use of hosted services. If copying
any helper later, verify the exact file and dependencies and retain required
notices. Switching to T3's store, client cache, provider runtime and relay would
add lifecycles and a second authority surface. This plan ports no code.

## How T3 Code handles a delegated Task

T3's delegated Task is a child execution request, not the parent Thread or a
provider turn. The [MCP input](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/packages/contracts/src/orchestratorMcp.ts#L194-L225)
puts the prompt beside the target, role, isolation, wait mode and optional
request ID. The [tool](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/mcp/toolkits/orchestrator/tools.ts#L94-L134)
starts a child with that prompt, not the parent's chat history. Shared checkout
is the default; the worktree option starts from the parent commit and excludes
uncommitted edits. A timed-out wait does not cancel execution. This is distinct
from [provider-native subagents](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/docs/user/subagents.md#L5-L20).

The [receipt and status contract](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/packages/contracts/src/orchestratorMcp.ts#L272-L311)
separates Task, child Thread and child Run IDs from live child work, pending
question/approval and final summary. A finished provider turn can still leave
child work pending. Reading final status can acknowledge delivery in T3; do
not copy that side effect into System's ordinary Work reads. A summary or
delivery acknowledgment is not a verified result.

**Coordinator handoff ([ADR-0010](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/docs/decisions/ADR-0010-task-and-pull-request.md#L38-L80)).**
Keep a self-contained brief, but do not copy T3's child prompt as the System
schema. At [System #17](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/work/src/index.ts#L451-L457)
the Host now validates an object against its Workflow's Task declaration and
[pins the canonical Task and resolved Workflow](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/work/src/index.ts#L515-L520).
Tier, repo/ref and Project stay in the submission envelope. Start with one
whole Task; it needs no child Thread. The
[criterion report matcher](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/work/src/task.ts#L62-L80)
checks structure, IDs and evidence presence, not whether the evidence proves
the requirement. On [dev `8704b2f`](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/docs/operations/work-and-clients.md#L90-L108),
the Host leaves a local result branch and the Coordinator opens the PR.
[#32](https://github.com/tsuuanmi/System/pull/32) (same code as closed #23) and [#27](https://github.com/tsuuanmi/System/pull/27)
carry unmerged publication/repair and review implementations. [#22 reports a
live publish/repair trial](https://github.com/tsuuanmi/System/commit/fbfb20c1f9e63beca994f1fad9490479f379656f);
the scratch Host for [#26 posted two head-attributed advisory comments](https://github.com/tsuuanmi/System/pull/26#issuecomment-7875461344).
Neither trial is forge approval or release qualification.

The receipt names Work; it is not a Worker claim or a Verdict. In T1/T4, retry
the exact admitted request after a lost reply; an ordinary read of an
unresolved Work must not acknowledge delivery, submit again or invent a Verdict.
Where a real descendant exists, a terminal provider turn alone cannot mark
the parent done.

**Separate reading from delivery.** In T3, a completion acknowledgment can
remove the last result from a queued parent wake and cancel that wake, or
rewrite the batch if other results remain
([queued wake reconciliation](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/Orchestrator.ts#L4454-L4526)).
Keep System's
[Work read](https://github.com/tsuuanmi/System/blob/7221a04698212960e66492054e9e53df3aac8875/packages/api/src/index.ts#L179-L184)
observational. Extend the
[existing reopen fixture](https://github.com/tsuuanmi/System/blob/7221a04698212960e66492054e9e53df3aac8875/packages/host/tests/work.test.ts#L98-L126)
to read a terminal Work and its Artifact twice from different callers. Work
events, Attempts, acceptance and evidence references must not change. This
guards the boundary without building parent wakes or delivery state.

**Budget the whole synthesis prompt.** T3 budgets transferred context while
reserving space for the new request and omission notice
([budget logic](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/packages/provider-core/src/server/handoffBudget.ts#L265-L305)).
System [bounds each text output](https://github.com/tsuuanmi/System/blob/7221a04698212960e66492054e9e53df3aac8875/packages/work/src/index.ts#L232-L262),
then [combines the Task, Memory and declared inputs](https://github.com/tsuuanmi/System/blob/7221a04698212960e66492054e9e53df3aac8875/packages/runtime/src/index.ts#L32-L52).
In `work`/`runtime`, use two UTF-8 Artifacts that fit separately but exceed
an explicit test budget together. Refuse before the provider call, naming the
inputs and limit; do not silently omit a proposal or cut the Task. Under the
limit, deliver both exact inputs in order. This is a candidate test, not an
observed provider failure or a reason to import T3's context transfer.

**Admission is not proof of launch.** T3 associates an
[observed provider-turn event with the live Attempt](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/RunExecutionService.ts#L2211-L2248)
rather than reviving a stopped run. System currently
[records dispatch before calling the Worker](https://github.com/tsuuanmi/System/blob/7221a04698212960e66492054e9e53df3aac8875/packages/work/src/index.ts#L232-L257).
Extend T1 with a dropped-reply fixture before local spawn: recover the same
Work and Attempt without another launch; report only recorded dispatch until
start is observed. A local start alone does not prove provider delivery, a
result, or safe retry. This is a projection and test first, not a new ledger.

**Repair and publish by exact subject.** T3's
[review guide rechecks requested head](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/pullRequest/PullRequestReviewGuideService.ts#L495-L531)
before using cached feedback. In the
[ADR-0010 design](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/docs/decisions/ADR-0010-task-and-pull-request.md#L82-L120),
a repair adds a commit to the same PR; old feedback remains visible but is not
review of the repaired head. Expand T4 with head A reviewed, head B green after
a repair, and B not yet reviewed. Compare the full reviewed head at the merge
boundary and verify the target base separately; a head match alone does not
prove the tested merge. The Coordinator, not the Host, accepts the result.

**Publication is a separate effect.** T3
[looks for an open PR by head and base before creation](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/git/GitManager.ts#L3223-L3239)
and [can return created without a number after readback fails](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/git/GitManager.ts#L3281-L3327).
Neither proves safe retry after a lost create reply. For ADR-0010, simulate one
forge-side draft creation followed by a lost reply and an inconclusive first
read after restart. Keep outcome unknown, do not create again, and bind the
original Work only when readback confirms the exact repo, head, base and
candidate. Apply the same rule to [draft #27's review-comment readback](https://github.com/tsuuanmi/System/blob/5566beb0005ab01156f80ab8bb723cb482856701/packages/work/src/publish.ts#L135-L151):
an omitted comments list is unknown, not empty. The lost-reply fixture should
not publish again while that observation is incomplete.
A repair racing a different head does not overwrite it or open
another PR. Build the draft from explicitly publishable Work fields, not by
stripping strings from a raw execution prompt. In the same fixture, preserve
a harmless quotation in the approved Task while keeping synthetic markers
from Memory, prompts and logs out. T3 [tests preserving a quotation while
removing execution text from a display replay](https://github.com/pingdotgg/t3code/blob/d0b5a7aaf8356c7b12f9baf461ea44c3687ad2d2/packages/provider-core/src/server/orchestrationInstructions.test.ts#L162-L179);
a display transform, context budget or secret scanner is not publication authority.

**Timer and recovery controls.** T3
[checks accepted command receipts on scheduler recovery](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/scheduledTasks/ScheduledTaskService.ts#L1881-L1927).
If a timer is needed, pair T6 with O7: a duplicate slot and a lost admission
reply must not create another Work; an unavailable receipt is not proof it
never ran. Do not port the scheduler. Add a before-ref control to T3: after
the exact Check result is durable but before the branch write, restart and
create the local ref once without rerunning Worker or Check. Keep result
durability distinct from process survival, as T3 does for a
[pending capture effect](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/ProviderRuntimeRecoveryService.ts#L267-L287).

## Running independent Works in parallel

**Baseline.** The execution path remains serial at [System `a3c6947`](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/work/src/index.ts#L354-L399): a Host can admit several Works but executes one
at a time: the [pump picks the oldest unfinished Work](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/packages/work/src/index.ts#L338-L384)
and waits for its Worker, Check or integration before selecting again.
[Admission is separately serialized for receipt deduplication](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/packages/work/src/index.ts#L526-L534).
The [barrier test](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/packages/work/tests/work.test.ts#L348-L371)
shows three Works counted as running with only one Worker entered. More
Accounts or concurrent quota reads do not change that. Within one Work the
[reducer selects one step in order](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/packages/work/src/record.ts#L244-L274);
the two brainstorm proposals are blind to one another, not simultaneous.

**What to learn from T3.** T3
[checks active runs per Thread](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/ProjectionStore.ts#L8974-L8987)
and [preserves order within queue lanes](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/QueuedRunOrder.ts#L30-L71).
Its [effect worker uses bounded in-flight permits](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/src/orchestration-v2/EffectWorker.ts#L1134-L1225),
separate from what a waiting caller sees. A soft wait expiring does not
prove the underlying operation has stopped. This shows how unrelated lanes can
make progress without allowing two moves through the same owner. A Thread
is not an Account or repository lock, and delegated-launch bounds are not
proof of provider-wide response concurrency. One upstream [fixture starts Codex and Claude at the same checkout path](https://github.com/pingdotgg/t3code/blob/b7d2c80ab99f4cb91e8048b9cc98712115ab135f/apps/server/stories/ProviderTurnStart.story.ts#L212-L246): do not infer a workspace write lock from Account admission. Do not import the thread store,
outbox, scheduler or startup limits wholesale.

| Stage | Change in existing packages | Proof before expanding |
| --- | --- | --- |
| **0 · `work`: choose the oldest eligible Work, still one slot** | Distinguish a blocked Work from a slot already occupied; a missing capability, a busy Account and an unknown start/exit are different states. Bound quota observation and keep explicit retry/stop rules, not idle polling. | An older Work without an eligible Worker does not block independent ready Work; when eligible again, it wins over newer eligible work. No duplicate admission and no stale wait reason. |
| **1 · `work`, `runtime`, `git`: opt-in two active Workers** | Keep default one; claim one Attempt per Work and one active Attempt per proven Account/login identity, with a conservative Host cap of two. Serialize re-read/claim/dispatch and exact Attempt settlement in the existing controller; await execution outside that mutation lane. Start with distinct approved repositories and disposable worktrees; keep Check and branch writes serial. A linked checkout is not a new repository: use canonical Git common-dir identity, not just the [checkout root](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/packages/git/src/index.ts#L117-L129). | With barriers, hold A1 in repo A. A2 on a linked checkout of A waits; B on another repo starts before A1 finishes; independent C waits at cap. Release B, C can start; A2 still waits until A1's Check and local integration settle. Control: distinct repos with one Account or two aliases never overlap. Measure actual Worker start/end, peak concurrency and queue wait versus cap one. |
| **2 · `host`, `verification`: qualify crash recovery, then expand only if measured** | For the production gate of Stage 1, stop admitting during drain, retain queued Work, track every in-flight claim, and reconcile unknown exits before releasing a slot. Keep exact Check subject and serialized branch writes. Parallel Checks require independently scoped writable caches, toolchain and other shared resources; do not enable another Check slot by default. | Use fake Workers and Checks to prove lost-reply, cancellation, idle wake and two restarts produce no duplicate dispatch or wrong-subject result. Let a stale callback arrive after replacement; it cannot settle a newer Attempt. No release, push, provider or real Account needed for the fixture. |

Do not implement same-Work step parallelism or same-target branch concurrency
in this slice. The [Development profile](https://github.com/tsuuanmi/System/blob/04b9838b7a29d82cdab0c1661575c275dbe65799/docs/architecture/component-boundaries.md#L74-L85)
requires the full Checks before concurrent Workers can submit candidates to the
same integration branch, and branch updates remain serialized. Worktree
separation alone is not a containment or acceptance guarantee. See the
[Orca dispatch controls](RES-0009-orca.md#parallel-dispatch-and-resource-ownership)
for the narrower claims to enforce at launch and exit.

**Receipt test for schema changes.** Extend T1: after admission under schema A,
reload a stricter schema B and lose the reply to the original submission.
The existing Work keeps A and an exact explicit-key retry should return its
old receipt; a new key must be validated against B. At this pin,
[validation runs before lookup](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/work/src/index.ts#L451-L499),
so the test is proposed, not covered by pinning alone. Add a drain variant:
a durably admitted Task that lost its reply before dispatch is queued, not
a lost Attempt. Conversely, a [saved Task Artifact can precede the admission
event](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/work/src/index.ts#L515-L522).
Reuse the same fixture: interrupt there and verify no Work or Attempt exists.
An authorized exact retry on unchanged inputs admits once; losing the reply
after admission returns the existing receipt. T3 [leaves interrupted scheduled launches for receipt
reconciliation on startup](https://github.com/pingdotgg/t3code/blob/4b5a45b6c8f5c2da303adad5d19e315d2f19f611/apps/server/src/scheduledTasks/ScheduledTaskService.ts#L1704-L1717);
reuse the distinction, not its scheduler.

**Show review omissions, even on the right head.** T3
[reads the changed-file manifest separately from the patch](https://github.com/pingdotgg/t3code/blob/b213ec524afa394a5c95325ecd3e3eb07e6e53f4/apps/server/src/pullRequest/PullRequestReviewGuideService.ts#L366-L395)
and [lists files the model did not summarize](https://github.com/pingdotgg/t3code/blob/b213ec524afa394a5c95325ecd3e3eb07e6e53f4/apps/server/src/pullRequest/pullRequestReviewGuideNormalize.ts#L127-L188).
Extend T4 in a read-only Coordinator fixture: the exact diff contains a
modified file, a deletion and a binary; a summary names only the first and an
invented path. Reject the invented link and list both omissions as
“not summarized,” not “unreviewed.” Coverage is unknown if the manifest is
missing or not known complete. T3's [staged submodule regression](https://github.com/pingdotgg/t3code/blob/e1fb84274ca983cd3eeefce822d928f12085af5a/apps/server/src/vcs/GitVcsDriverCore.test.ts#L9383-L9403)
is a commit-context test, not proof of PR review coverage. T3 [distinguishes path, diff side and line](https://github.com/pingdotgg/t3code/blob/039fc2cd3a33308ae9b4aef161d0ee85bf8c0e49/apps/mobile-nitro/src/features/pull-requests/pullRequestDiffComments.ts#L50-L138):
deleted lines link to the comparison's pinned merge base and added lines to the
pinned head. T3 [tests a target tip that has moved past the merge base](https://github.com/pingdotgg/t3code/blob/108dedb4647f799153be3f24018633f7fcec9658/packages/source-control-github/src/server/GitHubPullRequestApi.test.ts#L2839-L2864).
In the same T4 fixture, move `dev` without moving the head: the deleted line
still resolves at the proven merge base, not the new tip or the Work's
admission base. An old Check remains evidence only for its original subject,
not for a new integration. If the merge base or hunk is unknown, show a
file-level finding rather than guessing a line. T3's [activity fixture
distinguishes moves from removals](https://github.com/pingdotgg/t3code/blob/42ad6a3c7f8a3c633ff82880d57d2243f19649c5/packages/shared/src/toolActivity.test.ts#L94-L118),
but provider labels are not Git evidence. In T4, if the pinned diff shows a test
moved unchanged and the candidate runner's complete test list omits its new
path, report “moved, not run,” not “deleted” or “still covered.” If the run
list is incomplete, say execution is unknown. Keep review on GitHub.

**Measure status reads, not just response size.** T3
[counts database work with 14,000 extra historical runs](https://github.com/pingdotgg/t3code/blob/b213ec524afa394a5c95325ecd3e3eb07e6e53f4/apps/server/src/orchestration-v2/ProjectionStore.test.ts#L1873-L1926),
while [fallback continuation still receives necessary old context](https://github.com/pingdotgg/t3code/blob/b213ec524afa394a5c95325ecd3e3eb07e6e53f4/apps/server/stories/ProviderTurnStart.story.ts#L277-L320).
System [folds stored Work before filtering to active records](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/work/src/index.ts#L128-L138).
In `work`, keep one running Work and compare 8 vs 1,024 unrelated terminal
records. Count records folded by repeated status reads; the active selection,
waiting reason, Artifact bytes and exact Check subject must not change.
When the preceding Work actually finishes, however, the next Work's [live
wait reason](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/work/src/index.ts#L427-L439)
can change without a new event on that Work. Its ledger sequence is not a
version for the whole view. If this cost matters, maintain a small derived live set in the current
controller; permit a rebuild on startup and leave full history reads
explicit. No new store or context export.

**Separate the requested model from the observed model.** T3
[returns a model reported by the provider only for the matching Attempt](https://github.com/pingdotgg/t3code/blob/b5b9a38d6a9fbbc04cdb7313ba2cee4e079ac2d5/apps/server/src/mcp/OrchestratorMcpService.ts#L1253-L1276).
System's [Attempt view](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/api/src/index.ts#L51-L67)
does not make a selected CLI model proof of what ran. Extend T5 with a fake
request for A whose provider reports B. Two clients reopening that Work see
the same A/B attribution; a replacement Attempt without a provider observation
stays unknown. Do not infer the root model from aggregate usage, copy a prior
Attempt's observation or change routing to expose this distinction.

[System #31](https://github.com/tsuuanmi/System/commit/482a1ea12dfd080cecc88381a5e67f305a78f79e)
similarly separates configured CLI arguments from [what test Workers were
offered](https://github.com/tsuuanmi/System/blob/482a1ea12dfd080cecc88381a5e67f305a78f79e/packages/runtime/README.md#L348-L362).
The scratch rehearsal observed repository skills on both adapters, not identical
tool inventories or enforcement under sandboxing. Keep Work authorization
separate from tool discovery and hand off pinned evidence, not provider sessions.

**Distinguish unavailable runtime from missing metadata.** T3
[bounds an optional default-model lookup separately from its catalog](https://github.com/pingdotgg/t3code/blob/b5b9a38d6a9fbbc04cdb7313ba2cee4e079ac2d5/packages/provider-opencode/src/server/openCode2Catalog.ts#L18-L38).
For `runtime`/`work`, test an absent fake executable beside a present
runtime whose optional quota read times out. The first is unavailable with
an actionable reason; the second remains quota-unknown and can run if
otherwise eligible. T3 [derives session capabilities from its Initialize result
and session setup](https://github.com/pingdotgg/t3code/blob/290357719a7cc4c71c41de7bd84706f89471e794/packages/provider-acp/src/server/adapter.ts#L1152-L1189).
Extend the same offline `runtime` fixture: the [Codex quota probe](https://github.com/tsuuanmi/System/blob/301131ed4a89654bea32b20953240eb0be0899d9/packages/runtime/src/codex.ts#L178-L205)
currently checks the matching reply for an error, not for a success result.
A reply with neither result nor error must not trigger the quota request; a
valid result with unfamiliar extra fields still proceeds. An unsupported
quota method leaves quota unknown, not the Worker unavailable. Keep the
existing Worker view; no ACP adapter, auto-install or model fallback.
T3 [tests that a timed-out poll does not respawn before actual child exit](https://github.com/pingdotgg/t3code/blob/ecaa63e98880c962b0fdcc29430ab27ead61020b/apps/server/src/processRunner.test.ts#L259-L297).
System's [refresh waits for the whole batch](https://github.com/tsuuanmi/System/blob/301131ed4a89654bea32b20953240eb0be0899d9/packages/work/src/index.ts#L181-L204);
the Codex probe still awaits child settlement after timeout. In T5 hold
fake probe A's exit: the caller returns quota unknown, repeated reads start
no second A, and independent eligible B progresses. Release A, then allow
one new probe. This is not an Attempt slot or a reason to replace DSH.

T3 [tests cost and cache-savings coverage separately](https://github.com/pingdotgg/t3code/blob/7dd93b9dfc1db25877a1934db4177694272c1508/packages/shared/src/usageMerge.test.ts#L85-L114).
System's [Claude usage reducer drops cost when token fields are incomplete](https://github.com/tsuuanmi/System/blob/ed4a9ed190883a37e7c5f5873559334e406a9f33/packages/runtime/src/claude-code.ts#L145-L167).
Extend the fake result fixture: keep fully reported CLI cost, including zero,
without inventing token counts. If any turn lacks cost, leave the total
unknown. This is reported usage, not an invoice or a routing signal.
The [unmerged #28 report](https://github.com/tsuuanmi/System/blob/9f1be77566ed421b8076075fe80936ce3303d6f9/packages/work/src/report.ts#L49-L74)
totals opening and repair Attempts for merged PRs. Its USD subtotal treats
missing USD like reported zero when other usage is present. Keep cost coverage
separate from token and duration coverage. For [cost per accepted outcome](../requirements/purpose.md#success-measures),
compare the same Task and pinned base in fresh scratch repositories per path.
Count every Attempt, including independent review and unaccepted runs; track
acceptance, operator actions and unknown costs separately. Keep this comparison
outside the merged-PR report. [Draft #29's replay set](https://github.com/tsuuanmi/System/blob/ea030ab16334df2a814f15ca6a38478ea982ab7f/.agents/replay/README.md#L3-L31)
supplies recorded inputs and a non-publishing runner for the System arm.
Matching labels do not prove the Tasks, bases or Check policies match, and
review and repair are outside replay mode. Pair the exact inputs, record
review and operator effort separately, and do not equate a passing replay
Check with acceptance. T3's [adapter replay fixture](https://github.com/pingdotgg/t3code/blob/34ab662ce5b146d6fec01651eaf438e37f423f21/apps/server/replays/Codex.replay.test.ts#L38-L51)
tests recorded provider transcripts, not matched whole-task outcomes.

**Measure verification cost separately from page size.** T3's
[preview renewal fixture](https://github.com/pingdotgg/t3code/blob/3334902019239a5b98e87d7b7879de8e6ea2d690/apps/web/src/components/files/AudioPreview.browser.test.tsx#L38-L52)
separates a new transport URL from unchanged revision identity. Do not port
preview URLs; System's [Artifact reader](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/artifacts/src/index.ts#L124-L148)
returns the same ID and can reread the whole attachment to verify each page.
Extend T2 with an instrumented 256 KiB fixture: compare one full read with
four 64 KiB pages, count underlying bytes read, and check identical assembled
bytes and Artifact ID. An altered byte at the tail must still fail
verification when requesting the first page. Measure before optimizing;
small output is not proof of cheap reads, and integrity must not be relaxed.
Measure metadata separately: T3's [terminal link optimization](https://github.com/pingdotgg/t3code/blob/fa4db47cf0a6f21a69fd3d13a08a6ad7efef9d4d/packages/terminal-ghostty/src/links.ts#L479-L513)
does not change Artifact reads, but motivates distinguishing item count from
byte count. For the shared empty Artifact, compare 8 and 1,024 synthetic producers
and count [occurrence entries scanned and rewritten](https://github.com/tsuuanmi/System/blob/d76a13da4806ffc8f6e93db39afe7338ba29dcf6/packages/artifacts/src/index.ts#L105-L119).
Repeat one producer without adding a duplicate; retain the same Artifact ID
and Work-local Check subjects. Change storage only if measured cost warrants it.

**Keep read-only inspection separate from boot rehearsal.** T3
[returns from doctor dry-run before repair or restart](https://github.com/pingdotgg/t3code/blob/3334902019239a5b98e87d7b7879de8e6ea2d690/apps/server/src/cli/doctor.ts#L129-L165).
System [boots its configured home for both check and serve](https://github.com/tsuuanmi/System/blob/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6/packages/host/bin/host.ts#L67-L98);
boot can record lost Attempts, and the check exits before opening the listener.
Keep that command a scratch-home rehearsal, not live inspection or proof of
RPC readiness. Use live status without auto-boot. If an offline inspection
path is needed, test repeated reads of an interrupted Work with no ledger
or Artifact change and zero fake Worker starts; actual boot is the control.
T3's [conflict diagnostic corroborates the owning machine](https://github.com/pingdotgg/t3code/blob/db9d1e7942061b3f13986d665dc18bec6eecdb73/apps/server/src/serverOwnerMachine.ts#L58-L87);
System's [abstract-socket lock](https://github.com/tsuuanmi/System/blob/301131ed4a89654bea32b20953240eb0be0899d9/packages/host/src/lock.ts#L12-L24)
is local to a Linux network namespace. For T6 keep the writable System home
private to its Host; shared homes across machines or namespaces are unqualified.
No local listener is not proof that a shared home has no owner. Do not port SSH.

The [machine rehearsal guide](https://github.com/tsuuanmi/System/blob/ed4a9ed190883a37e7c5f5873559334e406a9f33/docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine)
uses a dedicated Home and a fresh scratch repository per run. Repeating a
request can name the same branch even from another Home; [an identical ref
target is accepted, a conflicting one is not moved](https://github.com/tsuuanmi/System/blob/ed4a9ed190883a37e7c5f5873559334e406a9f33/packages/git/src/index.ts#L183-L191).
Keep any reused login exclusive through cleanup. This rehearsal differs
from the offline state-compatibility check, which can learn from T3's [packaged-app smoke opening an older build's seeded data](https://github.com/pingdotgg/t3code/blob/290357719a7cc4c71c41de7bd84706f89471e794/scripts/smoke-desktop-app.ts#L13-L38):
pin two installed builds. The previous build writes a synthetic terminal Work;
the candidate opens a disposable copy and reads the same Work ID, Artifact
bytes and exact Check subject through CLI/MCP. T3 [checks its database
backup but excludes attachments](https://github.com/pingdotgg/t3code/blob/ab0396c65e37b460f5abe6fde94157cf8386e85e/docs/internals/07_server-updates.md#L19-L34).
Keep System's [whole-state recovery boundary](../operations/recovery-and-releases.md#recover-safely):
in the same fixture, pair the latest Work and Check records with older Artifact
storage. Boot and metadata readback may succeed, but a missing referenced
Artifact makes the restore incomplete. Do not port online copying.
To prove rollback readback
after new writes, let the candidate write a second record on a separate copy,
then reopen both with the previous build without restoring a pre-upgrade
snapshot. This does not prove the previous build can safely write upgraded
state. A successful boot or code fallback proves neither readback direction.
Record the writer/reader SHA and platform; no live Accounts or new CI workflow.
Separately, T3's [launcher retirement test leaves another home untouched](https://github.com/pingdotgg/t3code/blob/c82855a933a17680e2ca1113e8a83710cc0048fc/apps/server/src/cloud/bootService.test.ts#L1179-L1234).
In System's updater fixture, a fake manager can report Home A's serving PID
while its loaded restart target names Home B. The [preflight currently tests
the running Host before restart](https://github.com/tsuuanmi/System/blob/301131ed4a89654bea32b20953240eb0be0899d9/packages/host/src/release.ts#L229-L255).
Require the loaded target to match before switching or restarting; unknown
or mismatched targets stop with a reason. No Windows fallback or process scan.
T3's [doctor reports completed maintenance before restarting](https://github.com/pingdotgg/t3code/blob/0d2622efb04d8b2d99113557932d4c02452ca098/apps/server/src/cli/doctor.ts#L171-L195).
Adapt that separation for System's [post-restart readiness probe](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/host/src/release.ts#L151-L168):
in the existing rollback test, distinguish a ready answer from the wrong
release from no ready answer. Report the initial reason separately from
rollback's result, without changing the gate or adding a logging service.

**Order follows the System Plan.** [Steps 11–13](https://github.com/tsuuanmi/System/blob/e24454127c7ac0a5089c8020256b9fd740e83f53/PLAN.md#L26-L28)
separate the bounded two-slot trial from normal second-slot operation. First
prove the offline execution/recovery slice; then qualify exact-candidate
publication and Worker Preflight; then prove independent review by another
Account before normal use of the second slot. In the same repaired-head T4
fixture, A authors the original change and B authors a retained repair.
A reviewing the final head is not independent of the full diff; a
noncontributing C is the control. Unknown provenance or a shared login makes
independence unproven, not a new merge gate. T4's source manifest and
head-bound feedback help that review, but cannot claim tests were rerun or
make an acceptance decision. Advisory output is separate from the forge
posting effect; use authorized Coordinator/forge access. The Host Check, the
required forge check, unresolved conversations, and Coordinator acceptance
remain distinct. This study does not authorize posting, merging, or adopting
T3's terminal navigation or review UI.

**Keep an admitted base available.** [System records the resolved base](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/work/src/index.ts#L481-L522),
but a recorded SHA is not a Git retention ref. T3's [checkpoint refs](https://github.com/pingdotgg/t3code/blob/48de72d4eafdd1119e81b55b75e485fc7db96d3f/apps/server/src/vcs/GitVcsDriver.ts#L2489-L2525)
illustrate retention, not admission. Extend the T1 ref-move fixture to check
the original base before the first Attempt and after restart. Reuse System's
[local pin mechanism](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/git/src/index.ts#L124-L145)
if base retention is required. If the exact object is unavailable, report that
base as unavailable; never substitute the branch's new tip. No backup service.

## Action plan for System

The [existing Host fixtures](https://github.com/tsuuanmi/System/blob/6a9a34830ea477285d01f0703c8d96d0ee9368e2/packages/host/tests/work.test.ts#L85-L124)
already reopen Work by ID and read exact evidence. The
[Host-loss fixture](https://github.com/tsuuanmi/System/blob/6a9a34830ea477285d01f0703c8d96d0ee9368e2/packages/host/tests/work.test.ts#L194-L220)
records a lost Attempt, not a resumed one. Extend those paths instead of
building another store. T1–T3 qualify durable Work, T4 qualifies caller
evidence, and T5–T6 wait for measured Account or remote needs. An Artifact ID
identifies bytes, not a verdict:
pair two synthetic Checks with different subjects, opposing outcomes and
the same zero-byte stdout Artifact. Reopen both Works: a confirmed empty log
is not unavailable evidence, and changes neither subject nor outcome. T3
[similarly distinguishes a recorded empty diff from a missing checkpoint](https://github.com/pingdotgg/t3code/blob/c82855a933a17680e2ca1113e8a83710cc0048fc/apps/web/src/components/DiffPanel.browser.test.tsx#L903-L932). Order below proposes tests within
the [PLAN](../../PLAN.md), not another roadmap or gate.

| Priority / owner | Smallest change or discriminating test | Exit evidence |
| --- | --- | --- |
| **T1 · first Core proof · `work`, `api`** | [Admission](https://github.com/tsuuanmi/System/blob/301131ed4a89654bea32b20953240eb0be0899d9/packages/work/src/index.ts#L451-L503) validates current schema and resolves mutable ref before receipt lookup. Define exact retry by explicit key and original selector; reconnect performs a read. Like [T3 keeping draft selection across tabs](https://github.com/pingdotgg/t3code/blob/4c252e47c32828925b7d5dc4c01af983c4a60075/apps/mobile/src/features/threads/new-task-flow-state.test.ts#L63-L85), preserve what the caller selected, including absence. | Lose the reply, move/delete the ref or change schema, then retry exactly: same Work/base, once. Refuse a different selector or same key with `standard` injected into an originally omitted tier; omission permits an eligible Worker default, explicit tier requires its capability. No new draft store. |
| **T2 · now · `artifacts`, `api`** | The [reader clips the end, not the requested start](https://github.com/tsuuanmi/System/blob/8704b2f21ba2174fdb68b0166a5a0f97da23fcf0/packages/artifacts/src/index.ts#L124-L148). Distinguish a valid start with too small a budget from an invalid start inside a UTF-8 character. | Page through emoji and Vietnamese text without changed bytes or stuck cursors. For `xế`, offset 1 with room for three bytes returns `ế`; offset 2 or too small a budget at 1 gets a clear error. |
| **T3 · next · `work`, `git`** | Exercise the gap between [local ref creation and the recorded integration event](https://github.com/tsuuanmi/System/blob/6a9a34830ea477285d01f0703c8d96d0ee9368e2/packages/work/src/index.ts#L317-L325). Reuse the existing create-once Git rule. | Interrupt there and reopen twice. A matching ref settles once without dispatch; a conflicting ref is not moved and is not reported integrated. |
| **T4 · next · `api`, caller, `artifacts`** | Prototype the smallest Work read with exact subject, wait reason/owner if known, state age and evidence refs. Add advisory head/path/range feedback only if needed. | Paired reviews cover pending or failed Check, head advance, and a verified zero-byte log versus an unavailable Artifact. After switching Works, the prior view's late read cannot open evidence in the current one. Measure time to correct next action and bytes against today's read. |
| **T5 · next · `runtime`, `work`** | Extend Account fallback tests: edit live Memory after admission and switch to another eligible fake Worker. Distinguish unknown quota from provider-reported usage and do not silently select a default model for an explicit unsupported tier. | Same Work, original Task and pinned Memory, different Attempt and no credential/session transfer. An unsupported tier never dispatches; a new Work reads the updated approved Memory. |
| **T6 · later · `host`, `api`, caller** | Use [O6/O7](RES-0009-orca.md#action-plan-for-system) for Host scope and notices. Reconcile an approved effect as applied, absent or unknown separately from delivery. | Lose the acknowledgment and reopen twice: no duplicate write; an unresolved result stays unknown. |

Use disposable Git repositories, synthetic credentials if a fixture needs
them, and no provider network calls. Review approval, remote delivery and
effect cases are future fixtures, not current Development properties. Stop
before adding UI, relay, thread storage, a provider registry or package if the
existing seams meet the criteria.
