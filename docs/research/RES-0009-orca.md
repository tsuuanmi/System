---
id: RES-0009
type: research
status: active
date: 2026-12-19
summary: Orca's workspace lifecycle, remote access and Bots, and what System should adopt or leave at the caller boundary.
related: [RES-0008, RES-0011, architecture/system-architecture, governance/documentation]
---

# Orca Evaluation

## Coverage Map

| Feature area | Status | Read commit | Source |
| --- | --- | --- | --- |
| Execution placement and CLI/server modes | Read | `9953e0f7a456e1f5aceced2e9bc592644e2eee9f` | [Source](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/ways-to-run.mdx#L12-L21) |
| Git workspace ownership and cleanup | Read | `9953e0f7a456e1f5aceced2e9bc592644e2eee9f` | [Source](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/workspaces/creation/runtime-local-worktree-materialization.ts#L86-L107) |
| Process lifecycle and Attempt settlement | Read | `9953e0f7a456e1f5aceced2e9bc592644e2eee9f` | [Source](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/packages/process-host/src/posix-group-termination.ts#L33-L85) |
| Remote environment continuity and recovery | Read | `a8524df407b447df792e868b342acfde508f8dce` | [SSH reattach](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/docs/site/content/docs/ssh.mdx#L68-L80) |
| Adapter action readiness | Read | `a8524df407b447df792e868b342acfde508f8dce` | [Action support](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/mobile/src/session/native-chat/agent-session/mobile-structured-agent-session-host-support.ts#L136-L172) |
| Device pairing and mobile lifecycle | Read | `9953e0f7a456e1f5aceced2e9bc592644e2eee9f` | [Source](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/mobile.mdx#L24-L83) |
| Accounts, routing and quota observations | Read | `9953e0f7a456e1f5aceced2e9bc592644e2eee9f` | [Source](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/rate-limits/service/service-result-policy.ts#L46-L79) |
| Bots, reflection and evidence delivery | Read | `9953e0f7a456e1f5aceced2e9bc592644e2eee9f` | [Source](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/bots/index.mdx#L123-L133) |
| Research evidence inspection (generic source tools) | Read | `6c014cc98c493c36b2833df6ac975c09a680e93c` | [Source](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/src/main/link-preview/link-preview-page-metadata.ts#L63-L95) |
| Review and human handoff | Read | `9953e0f7a456e1f5aceced2e9bc592644e2eee9f` | [Source](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/review/annotate-ai-diff.mdx#L15-L26) |
| Scheduled preflight and notifications | Read | `a8524df407b447df792e868b342acfde508f8dce` | [Source](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/src/main/automations/dispatch/automation-launch-runner.ts#L79-L116) |
| Skills, plugins and discovery | Read | `a8524df407b447df792e868b342acfde508f8dce` | [Source](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/docs/site/content/docs/cli/skills.mdx#L33-L51) |
| Test runners, build and development diagnostics | Read | `a8524df407b447df792e868b342acfde508f8dce` | [Source](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/config/scripts/ci/unit-selection/check-test-file-runners.mjs#L215-L244) |
| Desktop renderer, chat and terminal UI | Unread | — | [Inventory anchor](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/README.md#L50-L63) |
| Native adapters and cross-platform compatibility | Read | `6c014cc98c493c36b2833df6ac975c09a680e93c` | [Source](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/docs/site/content/docs/agents/native-chat.mdx#L8-L24) |
| Profiles, persistence and transfer | Read | `b6f4a3ee64454d1e13ce50b8e6ebc66552daa76d` | [Source](https://github.com/stablyai/orca/blob/b6f4a3ee64454d1e13ce50b8e6ebc66552daa76d/src/main/persistence/existing-profile-default-cohorts.test.ts#L797-L820) |
| Disposable compute and boot recipes | Unread | — | [Inventory anchor](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/docs/site/content/docs/ways-to-run.mdx#L12-L21) |
| Editing, browser and workspace utilities | Unread | — | [Inventory anchor](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/README.md#L30-L63) |
| Installer, updates and release packaging | Read | `6c014cc98c493c36b2833df6ac975c09a680e93c` | [Source](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/src/main/updater/lifecycle/updater-install-execution.ts#L264-L306) |

## Strengths

| Strength | Area | What the tool does | Source |
| --- | --- | --- | --- |
| Explicit execution placement | Execution placement and CLI/server modes | Run modes distinguish local, SSH, paired servers and disposable compute. Host dispatch chooses a host kind rather than silently running locally. | [Run modes](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/ways-to-run.mdx#L12-L21); [Host dispatch](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/providers/execution-host-provider-dispatch.ts#L41-L98) |
| Ownership-aware creation and cleanup | Git workspace ownership and cleanup | Creation rollback protects a pre-existing branch; removal coalesces compatible removals and can preserve a replacement checkout. | [Creation rollback](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/workspaces/creation/runtime-local-worktree-materialization.ts#L86-L107); [removal](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/ipc/worktrees/removal/register-worktree-removal-handlers.ts#L58-L107) |
| Proof of process exit | Process lifecycle and Attempt settlement | Group supervision distinguishes leader exit from group exit; exit proof shares in-flight observations and repeats inconclusive ones. | [Group supervision](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/packages/process-host/src/posix-group-termination.ts#L33-L85); [exit proof](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/packages/process-host/src/retryable-process-exit-proof.ts#L1-L28) |
| Settlement of a delegated Attempt | Process lifecycle and Attempt settlement | Dispatch settlement reads back the exact dispatch and result. Orchestration separates result, dormant session and process exit. | [Dispatch settlement](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/cli/orchestration/workers/orchestration-worker-settlement.ts#L4-L47); [Orchestration](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/cli/orchestration.mdx#L211-L217) |
| Remote continuity and host-owned Accounts | Remote environment continuity and recovery | SSH reconnect leaves execution on the remote. Server docs separate UI from the machine storing worktrees, running processes and signing into providers. | [SSH reconnect](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/ssh.mdx#L70-L80); [Server docs](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/remote-servers.mdx#L17-L47) |
| Device visibility and pairing lifecycle | Device pairing and mobile lifecycle | Mobile surfaces workspace/host status and account usage; pairing supports removal; runtime identity is checked independently of a route. | [Mobile](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/mobile.mdx#L24-L47); [pairing](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/mobile.mdx#L57-L83); [runtime identity](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/runtime/hosts/identity/runtime-environment-identity-verification.ts#L28-L68) |
| Explicit Account and quota observations | Accounts, routing and quota observations | Account selection keeps Accounts scoped to the selected runtime. Usage handling tracks provenance and expiry. | [Account selection](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/claude-accounts/selection/claude-account-selection.ts#L216-L260); [Usage handling](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/rate-limits/service/service-result-policy.ts#L46-L79) |
| Bots, read-only reflection and exact delivery | Bots, reflection and evidence delivery | Look Around reads and suggests without writing; Bot access modes distinguish read-only from broader access. Result delivery looks for the originating run and keeps evidence on a delivery failure. | [Look Around](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/bots/index.mdx#L123-L133); [Bot access modes](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/bots/security.mdx#L34-L57); [Result delivery](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/src/main/bots/bot-run-results.ts#L105-L205) |
| Review and human handoff | Review and human handoff | Diff annotations group line-level feedback. Workspace checkpoints make a blocker or next step easy to pick up. | [Diff annotations](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/review/annotate-ai-diff.mdx#L15-L26); [Workspace checkpoints](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/cli/worktree-checkpoints.mdx#L27-L46) |
| Scheduled preflight and notifications | Scheduled preflight and notifications | Automation precheck separates target selection, run and skipped preflight. Host push setting distinguishes push delivery from local/live status. | [Automation precheck](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/cli/automations.mdx#L26-L46); [Host push setting](https://github.com/stablyai/orca/blob/9953e0f7a456e1f5aceced2e9bc592644e2eee9f/docs/site/content/docs/notifications.mdx#L46-L61) |
| Current-target preflight | Scheduled preflight and notifications | Rechecks the current run and target after an asynchronous preflight; a stale approval does not launch. | [Source](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/src/main/automations/dispatch/automation-dispatch-request.ts#L201-L225) |
| Skills are separate from runtime activation | Skills, plugins and discovery | Can list installed manifests without treating the corresponding runtime as enabled. | [Source](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/src/main/plugins/discovery/plugin-client-list.ts#L70-L113) |
| Runner membership is explicit | Test runners, build and development diagnostics | Checks test membership and distinguishes manual-only files from uncollected tests. | [Source](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/config/scripts/ci/unit-selection/check-test-file-runners.mjs#L262-L288) |
| Scopes performance probes | Test runners, build and development diagnostics | Runs focused operation-count and retention tests without retrying them. | [Source](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/config/vitest.performance.config.ts#L5-L20) |
| Profile rewrite respects omission | Profiles, persistence and transfer | Keeps the setting absent for existing profiles and seeds it only for a new profile. | [Source](https://github.com/stablyai/orca/blob/b6f4a3ee64454d1e13ce50b8e6ebc66552daa76d/src/main/persistence/existing-profile-default-cohorts.test.ts#L797-L820) |

| Reports action availability independently of connection | Adapter action readiness | Separates an unreachable Host, old or unsupported Host, and an advertised operation. | [Action support](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/mobile/src/session/native-chat/agent-session/mobile-structured-agent-session-host-support.ts#L136-L172) |
| Scoped flaky-test guidance | Test runners, build and development diagnostics | Prefers bounded conditions and fake clocks over arbitrary waits; requires reasons for skips. | [Test quality checks](https://github.com/stablyai/orca/blob/a8524df407b447df792e868b342acfde508f8dce/config/scripts/static-analysis/ratchets/test-quality/check-flaky-test-pattern-ratchet.mjs#L123-L144) |

| Evidence inspection is separate from reflection | Research evidence inspection (generic source tools) | Shows link metadata and lets a reader inspect PDF text; read-only suggestions are a separate surface, not source verification. | [Source](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/src/main/link-preview/link-preview-page-metadata.ts#L63-L95); [PDF](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/docs/site/content/docs/editing/viewers.mdx#L22-L24); [Suggestions](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/docs/site/content/docs/bots/index.mdx#L129-L137) |
| Compatibility is scoped to an execution mode | Native adapters and cross-platform compatibility | Documents when a provider has structured chat and when it is terminal-backed; executable discovery is not a reply. | [Source](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/docs/site/content/docs/agents/native-chat.mdx#L8-L24); [Launch probe](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/docs/site/content/docs/agents/antigravity.mdx#L44-L50) |
| Install commitment is separate from cleanup | Installer, updates and release packaging | Records the committed handoff before fallible cleanup and tests that a rejected handoff never commits. | [Source](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/src/main/updater/lifecycle/updater-install-execution.ts#L264-L306); [Test](https://github.com/stablyai/orca/blob/6c014cc98c493c36b2833df6ac975c09a680e93c/src/main/updater/mac-install/updater-mac-deferred-restart.test.ts#L216-L250) |

## Findings for System

| ID | Type | Finding | System source | Evidence | Plan step | Status |
| --- | --- | --- | --- | --- | --- | --- |
| RES-0009/F1 | Boundary | System already runs change Attempts in a detached worktree and captures a pinned change before cleanup. | [dev](https://github.com/tsuuanmi/System/blob/c959608d0ee8749509fda10adc2c0441d3d16e76/packages/runtime/src/index.ts#L162-L201) | Source review | [11](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L26-L26) | Already in System |
| RES-0009/F2 | Boundary | System now holds unconfirmed Attempt claims across restart; two slots are opt-in and the Check remains serial. | [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/packages/work/README.md#L142-L183); [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/packages/work/tests/work.test.ts#L610-L668) | Source review | [Step 11](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L26-L26) | Already in System |
| RES-0009/F3 | Boundary | Account quota observations age out; routing does not need a new provider registry. | [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/packages/work/src/index.ts#L164-L205) | Source review | [18](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L33-L33) | Already in System |
| RES-0009/F4 | Boundary | A Coordinator can reopen Work and exact evidence after detach without transferring authorization or treating a thread as the Work record. | [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/docs/operations/work-and-clients.md#L56-L68) | Source review | [15](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L30-L30) | Already in System |
| RES-0009/F5 | Pattern | The external timer’s preflight must not let an earlier positive result bind a disabled or replaced target. | [Step 16](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L31-L33) | Source review | [17](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L32-L32) | Open |
| RES-0009/F6 | Boundary | The four checked-in skills are available across the tested adapter setups without installing a plugin for a Worker. | [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/.agents/README.md#L11-L20) | Source review | [16](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L31-L31) | Already in System |
| RES-0009/F7 | Boundary | A runtime that is installed is not thereby enabled, ready, qualified or authorized for a particular Work. | [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/docs/architecture/component-boundaries.md#L50-L67) | Source review | [18](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L33-L33) | Already in System |
| RES-0009/F8 | Pattern | The Host integration fixture can use the complete readiness record instead of treating arbitrary stdout as readiness. | [dev](https://github.com/tsuuanmi/System/blob/c959608d0ee8749509fda10adc2c0441d3d16e76/packages/host/tests/work.test.ts#L55-L68) | Source review | [18](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L33-L33) | Open |
| RES-0009/F9 | Boundary | System’s direct test runner already matches the current test set, so adopting a multi-runner discovery framework would add an unused layer. | [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/package.json#L9-L14) | Source review | [13](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L28-L28) | Dropped |
| RES-0009/F10 | Pattern | The existing idle/readback proof should distinguish an exact held decision from a generic wait before enabling notification. | [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/docs/operations/work-and-clients.md#L56-L68) | Source review | [17](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L32-L32) | Open |
| RES-0009/F11 | Boundary | A successful Work and a failed publication are separate outcomes in the planned Host flow. | [Step 11](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L26-L29) | Source review | [12](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L27-L27) | Open |
| RES-0009/F12 | Boundary | A research Coordinator can request a bounded evidence review without adding a Bot, a second ledger or automated Memory adoption. | [Step 14](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L29-L32) | Source review | [15](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L30-L30) | Open |

| RES-0009/F13 | Bug | The updater can select a new release before launcher creation fails, while the command reports an error without reporting which release is selected. | [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/packages/host/src/release.ts#L249-L265); [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/packages/host/bin/host.ts#L52-L65) | Source review | [Step 6](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L21-L21) | Open |
| RES-0009/F14 | Pattern | An adapter qualification must identify the tested operation and execution mode rather than infer qualification from runtime discovery. | [Step 17](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L32-L34); [dev](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/docs/operations/setup.md#L17-L27) | Source review | [Step 18](https://github.com/tsuuanmi/System/blob/16cc5246889989eaf3aa471a5fe4378fc29cc405/PLAN.md#L33-L33) | Open |


`RES-0009/F13` scratch evidence at `16cc5246889989eaf3aa471a5fe4378fc29cc405`: `node --test --test-name-pattern='a launcher write failure' packages/host/tests/update.test.ts` exited 1 with `listen EPERM: operation not permitted` at the first scratch update, before the target assertion. This is source review, not a red regression result.

```ts
// RES-0009/F13 — append to the existing updater fixture in a disposable checkout
test('a launcher write failure never hides the selected release', async (t) => {
  const s = site(t)
  const first = await update(s).done
  assert.equal(first.status, 0, first.stderr)

  const next = commit(s.origin)
  const bin = join(s.home, 'bin')
  rmSync(bin, { recursive: true })
  writeFileSync(bin, 'launcher directory unavailable')

  const result = await update(s).done
  const selected = current(s.home)
  assert.ok(
    selected === `releases/${s.first}` ||
      (selected === `releases/${next}` &&
        result.stderr.includes(`release ${next} selected; launcher repair pending`)),
    `selected ${selected}, but update reported: ${result.stderr}`,
  )
  assert.ok(existsSync(join(s.home, 'releases', s.first)), 'retain the prior release')
})
```

## Plan

| Priority | Finding | Smallest change | Completion evidence |
| --- | --- | --- | --- |
| 1 | RES-0009/F12 | Add one approved, read-only research reflection control on synthetic evidence. | An irrelevant excerpt from a readable source yields stop or reread; no Work or Memory write. |
| 2 | RES-0009/F5 | Extend one read-only timer preflight with a delayed positive result after the target changes. | No Work is created for stale bindings or reassigned labels; a timely current target remains eligible. |
| 3 | RES-0009/F14 | Reuse the adapter qualification rehearsal with a frozen operation and execution mode. | Discovery alone stays unqualified; record exact Work and Artifact or Check readback on the approved mode. |
| 4 | RES-0009/F13 | Extend the updater fixture to fail only after release selection but before launcher creation. | Keep the old release selected or report the exact new selection and pending launcher repair. |
| 5 | RES-0009/F8 | Tighten the existing startup helper to await its complete scratch startup record. | An unrelated or partial line is ignored; the expected record and existing MCP assertions pass. |
| 6 | RES-0009/F10 | Reuse the held-transition notification fixture if there is a measured need. | A stale notification or generic wait is not a current held decision. |
| 7 | RES-0009/F11 | Use one synthetic lost-publication-readback case when the candidate is available. | Reconcile the exact attempted effect without duplicating it or relabelling the Work. |
