---
id: RES-0009
type: research
status: active
date: 2026-12-22
summary: Orca's workspace lifecycle, other machines, lost contact and Bots, and what System should adopt or leave.
related: [governance/documentation, ADR-0004]
---

# Orca Evaluation

**Recommendation:** Learn from Orca's workspace lifecycle and clear separation
of caller, execution host and provider sign-in. Start with reconnection and
cleanup tests. Do not port the IDE, its orchestration store or its bot relay.

[Orca](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/README.md#L18-L40) is the agent IDE maintained at
`stablyai/orca`. Its useful product distinction is that remote worktrees,
terminals, agent sessions and inbound Bots share a workspace the operator can
return to. This is a source review, not a runtime benchmark or a claim that any
of these features ships in System. What it says about the two kinds of remote
machine, a machine that does not answer and what Orca offers agents is read at
`e9901578`; the rest at `b9eb07e6`.

| Topic | Evidence in Orca | Decision for System |
| --- | --- | --- |
| Worktree placement | [Run modes](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/ways-to-run.mdx#L12-L21) distinguish local, direct SSH, a paired runtime server and per-workspace cloud compute. [SSH placement](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/ways-to-run.mdx#L34-L55) places Git and agents on the chosen host without moving the UI. The two remote kinds differ in who runs the work: over SSH [the desktop's Orca does](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/docs/site/content/docs/ways-to-run.mdx#L78), through a [managed server it installs at the first connection](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/docs/site/content/docs/ssh.mdx#L121-L123), and a [dropped connection does not kill the agents](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/docs/site/content/docs/ssh.mdx#L70); a [Remote Orca Server](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/docs/site/content/docs/remote-servers.mdx#L8) is a full Orca there that owns the sessions, [paired by an access link](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/docs/site/content/docs/ways-to-run.mdx#L64). Orca's agent skill (guidance; no code enforcing it was read) says a named machine that is unusable [stops the start and is never substituted](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/cli/skills/guides/orchestration/references/placement-and-remote.md#L99-L102), and a refused or unanswered start [is reported, not tried elsewhere](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/cli/skills/guides/orchestration/references/placement-and-remote.md#L153-L157). With no machine named, it lets the agent pick [the only usable paired server](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/cli/skills/guides/orchestration/references/placement-and-remote.md#L110-L111). | **Learn.** Make repository, base commit and execution host explicit before allocating a workspace. Start with approved machines and report why an environment is ineligible. Do not provision cloud compute or copy ignored files as a side effect. Do not move work off a chosen machine that is unusable. |
| Creation and teardown | [Creation](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/src/main/runtime/workspaces/creation/runtime-local-worktree-materialization.ts#L84-L105) attempts to roll back a partial multi-repo setup without deleting a pre-existing branch. [Removal](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/src/main/ipc/worktrees/removal/register-worktree-removal-handlers.ts#L58-L107) scopes coalescing by host and worktree, refuses conflicting options and preserves a replacement checkout reported by approved nested removal. | **Adapt at the Git/Attempt boundary.** Record workspace identity and ownership separately from path. Keep captured evidence on cancellation. Restart must not remove a foreign or reused checkout, run concurrent removals, or claim a cleanup that could not be confirmed. |
| Attempt supervision | [Orca Dispatches](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/cli/orchestration.mdx#L30-L40) carry completion authority for the current attempt. The [exit-proof helper](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/src/packages/process-host/src/retryable-process-exit-proof.ts#L1-L28) shares an in-flight proof and allows a later call to retry after an error or inconclusive result. | **Keep** Work and Attempt authoritative. **Evaluate** the small proof pattern only if existing process supervision cannot prevent double cleanup or mistaken exit. Missing contact is not proof of exit, and a stale Attempt cannot settle current Work. |
| Remote devices and accounts | [Server docs](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/remote-servers.mdx#L8-L47) keep sessions and provider sign-ins on the server; registering accounts on a headless server is a server-side action. [Mobile](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/mobile.mdx#L27-L40) reports workspace health and supports account selection and usage. [Pairing and revocation](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/mobile.mdx#L57-L83) distinguish creation of access from removal. | **Learn** host-local account ownership, distinct caller identity, explicit availability and server-side revocation. Start with read-only Work and authorized Machine/Account status over MCP. Do not copy terminal-wide mobile access or make connection, account selection or caller identity grant provider credentials, repository access or publish rights. |
| Lost contact with a paired server | Before the send, Orca [reserves the Task with the server and a request key](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/runtime/orchestration/db/remote-owned/remote-placements.ts#L41-L141), [then sends](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/runtime/orchestration/federation/remote-owned/remote-owned-start.ts#L146-L205). With no answer to a start, [the reservation stays unless the start is known not to have applied](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/runtime/orchestration/federation/remote-owned/remote-owned-start.ts#L273-L296), and the caller of a change is told to [retry only with the same request ID](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/runtime/orchestration/federation/remote-owned/remote-server-unreachable.ts#L18-L38). Orca itself [resends the stops and Run cancels it owes](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/runtime/orchestration/federation/remote-owned/remote-owed-actions.ts#L173-L191); an [unanswered stop keeps its key](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/runtime/orchestration/db/remote-owned/remote-dispatch-records.ts#L278-L281). A stop debt clears only on the [server's proof](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/runtime/orchestration/federation/remote-owned/remote-stop-proof-settlement.ts#L48-L61), yet an unanswered stop [settles the Task here, free to retry](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/runtime/orchestration/federation/remote-owned/remote-owned-stop.ts#L45-L59) while the worker may still run; so does an [unanswered abandon](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/runtime/orchestration/federation/remote-owned/remote-owned-stop.ts#L61-L81). | See [an Attempt on another machine](#an-attempt-on-another-machine). |
| What agents are offered | A [command line, with skills agents install](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/docs/site/content/docs/cli/overview.mdx#L15-L25). `orca mcp connect` [runs the host's other MCP servers](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/cli/specs/mcp.ts#L17-L18), and a stand-in [named `orca` offers no tools](https://github.com/stablyai/orca/blob/e990157809c079df79b188bd1c0d8c884fdd06e2/src/main/mcp-servers/agent-files/mcp-no-tools-server.ts#L11-L12). A search of `src` found no MCP server that offers Orca itself. | **Nothing to adopt.** |
| Bots and operator handoff | [Bots](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/README.md#L36-L40) take requests from tools such as Slack, GitHub and Linear. [Security docs](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/bots/security.mdx#L9-L20) distinguish agent execution on the owner's machine from connector traffic through Orca Cloud. [Result delivery](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/src/main/bots/bot-run-results.ts#L105-L148) avoids substituting another turn's result when the right one is unavailable. | **Adapt** the intake and evidence pattern, not the relay. Use a stated origin, one request receipt and a Work link; reopen the exact Artifact or Verdict. Treat messages as data, deduplicate delivery, and do not let being allowed to ask grant permission to approve or publish. |

## An Attempt on another machine

[ADR-0004](../decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability)
keeps a disconnected executor's result unknown until reconciled, with no
redispatch or released capacity before it has settled. Orca also treats silence
as unknown; leave its release of a Task before proof. Read in System at
`32dd0cba`, not run:

- The Host [settles an earlier Host's Attempt](https://github.com/tsuuanmi/System/blob/32dd0cbaced5eb69a7a11d62360d14675ae61d81/packages/work/src/processes.ts#L51-L105)
  by the marked processes in its own `/proc`. It would find none for an Attempt
  elsewhere and, by inference, confirm it stopped. A Worker on another machine
  needs its own [`settle`](https://github.com/tsuuanmi/System/blob/32dd0cbaced5eb69a7a11d62360d14675ae61d81/packages/work/src/ports.ts#L89-L90) that answers
  `true` only on that machine's proof; `false` or an exception already
  [leaves the Attempt unconfirmed](https://github.com/tsuuanmi/System/blob/32dd0cbaced5eb69a7a11d62360d14675ae61d81/packages/work/README.md#L325-L336).
- A Worker's [`run` that rejects is recorded `failed`](https://github.com/tsuuanmi/System/blob/32dd0cbaced5eb69a7a11d62360d14675ae61d81/packages/work/src/index.ts#L591-L601).
  Lost contact must not end that way: `run` has to stay pending, or the
  controller needs a way to keep the Attempt unconfirmed.
- From Orca: record the target machine before the send, and resend under one
  identity, so a lost answer cannot start the Attempt twice.

## Findings for System

What a longer source review left to do, read again in System at `6d01317d`. Each row was
read in the source, not measured or run. A row leaves the table when it is done or refuted.

| ID | Finding | Upstream | Smallest change | Done when |
| --- | --- | --- | --- | --- |
| RES-0009/F8 | The Host tests take the [first output of `host serve`](https://github.com/tsuuanmi/System/blob/6d01317dbe75d28a1e727da9d79d024715950e17/packages/host/tests/work.test.ts#L83) as readiness, whatever it says. | None compared. | Wait for the complete startup record. | An unrelated or partial line does not start the test. |
| RES-0009/F12 | A bounded follow-up that proposes a next question or stops has no measured benefit. It is checkpoint 4 of the [Plan](../../PLAN.md#checkpoints). | Orca's [Look around](https://github.com/stablyai/orca/blob/f8b70d12ba95a79daa6389f0e48c92f6b493cb06/docs/site/content/docs/bots/index.mdx#L133) reads and suggests, and cannot post or change files. | Compare one follow-up on a stored report with ordinary review at the same budget. | Accepted findings, repeated proposals and operator time are recorded for both. |

## First proof

1. In a disposable repository, start two isolated Attempts at one pinned base.
   Interrupt the first after setup, create a replacement checkout at the same
   path, and reconnect. Assert preserved evidence, no change to the original
   tree or replacement, no duplicate cleanup, and no stale completion recorded.
2. From a second authorized caller, reopen the same Work ID with no transcript.
   Show who can act and the exact evidence or what is missing. Attempt the
   same read or mutation after revocation and with the wrong repository scope;
   require denial at the Host. Report offline status as unknown, not revoked
   everywhere or currently healthy.
3. Only then consider a connector pilot: one authorized request, one duplicate,
   and one inaccessible output. Verify that no duplicate Work, unauthorized
   effect or unrelated result is produced. No production credentials are needed
   for these fixtures.

**License and trade-off.** The pinned [root license](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/LICENSE#L1-L13)
is MIT, with copyright attributed to Lovecast Inc. That does not establish the
license of every dependency or asset, or rights to the hosted relay. Before
a direct code port, check the exact files and dependencies, record the commit,
retain the copyright and permission notices, and show the port beats a smaller
native or standard alternative on the same fixtures. No code port is proposed.
