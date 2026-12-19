---
id: RES-0009
type: research
status: active
date: 2026-12-19
summary: Orca's workspace lifecycle, remote access and Bots, and what System should adopt or leave at the caller boundary.
related: [RES-0008, RES-0011, architecture/system-architecture, governance/documentation]
---

# Orca Evaluation

**Recommendation:** Learn from Orca's workspace lifecycle and clear separation
of caller, execution host and provider sign-in. Start with reconnection and
cleanup tests. Do not port the IDE, its orchestration store or its bot relay.

[Orca](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/README.md#L18-L40) is the agent IDE maintained at
`stablyai/orca`. Its useful product distinction is that remote worktrees,
terminals, agent sessions and inbound Bots share a workspace the operator can
return to. This is a source review at `b9eb07e6`, not a runtime benchmark or
a claim that any of these features ships in System.

| Topic | Evidence in Orca | Decision for System |
| --- | --- | --- |
| Worktree placement | [Run modes](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/ways-to-run.mdx#L12-L21) distinguish local, direct SSH, a paired runtime server and per-workspace cloud compute. [SSH placement](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/ways-to-run.mdx#L34-L55) places Git and agents on the chosen host without moving the UI. | **Learn.** Make repository, base commit and execution host explicit before allocating a workspace. Start with approved machines and report why an environment is ineligible. Do not provision cloud compute or copy ignored files as a side effect. |
| Creation and teardown | [Creation](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/src/main/runtime/workspaces/creation/runtime-local-worktree-materialization.ts#L84-L105) attempts to roll back a partial multi-repo setup without deleting a pre-existing branch. [Removal](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/src/main/ipc/worktrees/removal/register-worktree-removal-handlers.ts#L58-L107) scopes coalescing by host and worktree, refuses conflicting options and preserves a replacement checkout reported by approved nested removal. | **Adapt at the Git/Attempt boundary.** Record workspace identity and ownership separately from path. Keep captured evidence on cancellation. Restart must not remove a foreign or reused checkout, run concurrent removals, or claim a cleanup that could not be confirmed. |
| Attempt supervision | [Orca Dispatches](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/cli/orchestration.mdx#L30-L40) carry completion authority for the current attempt. The [exit-proof helper](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/src/packages/process-host/src/retryable-process-exit-proof.ts#L1-L28) shares an in-flight proof and allows a later call to retry after an error or inconclusive result. | **Keep** Work and Attempt authoritative. **Evaluate** the small proof pattern only if existing process supervision cannot prevent double cleanup or mistaken exit. Missing contact is not proof of exit, and a stale Attempt cannot settle current Work. |
| Remote devices and accounts | [Server docs](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/remote-servers.mdx#L8-L47) keep sessions and provider sign-ins on the server; registering accounts on a headless server is a server-side action. [Mobile](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/mobile.mdx#L27-L40) reports workspace health and supports account selection and usage. [Pairing and revocation](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/mobile.mdx#L57-L83) distinguish creation of access from removal. | **Learn** host-local account ownership, distinct caller identity, explicit availability and server-side revocation. Start with read-only Work and authorized Machine/Account status over MCP. Do not copy terminal-wide mobile access or make connection, account selection or caller identity grant provider credentials, repository access or publish rights. |
| Bots and operator handoff | [Bots](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/README.md#L36-L40) take requests from tools such as Slack, GitHub and Linear. [Security docs](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/docs/site/content/docs/bots/security.mdx#L9-L20) distinguish agent execution on the owner's machine from connector traffic through Orca Cloud. [Result delivery](https://github.com/stablyai/orca/blob/b9eb07e65d682253a746777320767ff1ff1717fc/src/main/bots/bot-run-results.ts#L105-L148) avoids substituting another turn's result when the right one is unavailable. | **Adapt** the intake and evidence pattern, not the relay. Use a stated origin, one request receipt and a Work link; reopen the exact Artifact or Verdict. Treat messages as data, deduplicate delivery, and do not let being allowed to ask grant permission to approve or publish. |

## First fit in System

Keep System's [locked detached worktrees](https://github.com/tsuuanmi/System/blob/5cd01684036e34c843f1dd33768b4745d9e2fbe3/packages/git/src/index.ts#L139-L154)
and Work/Attempt ownership. The later
[Orca server documentation](https://github.com/stablyai/orca/blob/62e1a6decd2058b2f21d3f2e28a1b61b4dc859f5/docs/site/content/docs/remote-servers.mdx#L19-L31)
still separates caller UI from server-side execution, files and provider sign-in.
Learn that separation; do not port the relay, IDE or terminal-wide device access.

The [Runtime finalizer](https://github.com/tsuuanmi/System/blob/5cd01684036e34c843f1dd33768b4745d9e2fbe3/packages/runtime/src/index.ts#L127-L171)
is a candidate for a focused ownership test: Git cleanup avoids deleting an
unverified checkout path directly, but Runtime also removes its scratch parent.
Verify that failed acquisition or cancellation preserves a checkout not acquired
by the Attempt, and that a replacement at the same path survives cleanup. A lost
Attempt does not prove process exit or cleanup. Reuse the existing Git and Runtime
boundaries; consider the upstream exit-proof helper only if a fixture shows the
current process supervisor cannot settle duplicate observations.

## Follow-up trial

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
