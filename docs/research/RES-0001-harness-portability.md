---
id: RES-0001
type: research
status: active
date: 2026-12-18
summary: What existing agent tools do better and which small patterns deserve a measured trial
related: [ADR-0008, architecture/modules]
---

# Harness portability and operator attention

**Recommendation:** Make an existing Work easy to reopen: identify what is waiting, who can act, and the exact Artifact and Verdict. Keep the caller's threads, not a second Work ledger. These are patterns from the predecessor and upstream source, not functionality in this repository.

| Upstream evidence | Keep | Learn or conditionally port | Do not take |
| --- | --- | --- | --- |
| [Orca process-host](https://github.com/stablyai/orca/blob/23c43daaad53cb495375d54b8d2f856b7acdc4bb/src/packages/process-host/README.md) and [experimental orchestration CLI](https://github.com/stablyai/orca/blob/23c43daaad53cb495375d54b8d2f856b7acdc4bb/docs/site/content/docs/cli/orchestration.mdx) | System Work and Attempt identity, verdicts and reconciled Effects | Explicit distinction between known exit and unknown stop, bounded output and stable dispatch identity; adapt tests first | An upstream runner or coordinator as a substitute for Work or operator approval |
| [T3 Code thread-history merge](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/packages/client-runtime/src/state/threadHistoryMerge.ts#L785-L835) and [PR watcher](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/apps/server/src/orchestration-v2/pullRequestWatch.ts#L54-L149) | The caller owns conversation; System owns execution state and full-SHA evidence | Sequence-keyed paging, freshness on reconnect and head-bound PR checks. Consider a pure diff-range selection helper only if a fixture proves it useful | Treating a thread checkpoint, provider completion or stale green PR as an acceptance verdict |
| [T3 Code quota observations](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/packages/provider-core/src/server/usageLimits.ts#L164-L205) and [peer links](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/apps/server/src/peer/PeerLinks.ts#L474-L499) | Separate provider, Account, execution identity and machine | Per-window freshness; old in-flight read must not overwrite a later observation. A transport route is not a device identity | Private quota endpoints, credentials forwarding, or a second provider registry |
| [Paseo](https://github.com/getpaseo/paseo/blob/4662396b57a3df52dce923ab120f537557ac4ea5/docs/agent-lifecycle.md) and [Paradev](https://github.com/ParadevAI/Paradev/blob/4a8e83661024125118955ad5e1083267358d7ce4/README.md) | Durable Work recovery separate from client reconnect | Distinguish terminal/session continuity from durable verified outcome; make worktree ownership and cleanup explicit | Calling a worktree a sandbox, or adding a relay merely to reproduce session UX |
| [Javis OS](https://github.com/blogminhquy/javis-os/tree/50e851a2) | Operator chooses whether to act on unattended failures | Group exception notices by observed cause; compare prompt changes on paired criteria | Account rotation, unattended publication from a green badge, or an unmeasured improvement engine |

The old Round 3 Orca review found nothing to port. The later T3 review proposed conditional experiments, not permission to integrate. A maintainer document describes intent; a pinned source path shows implementation, not cross-client success. Before copying any code, check the nearest license and transitive notices; the pinned [T3 root MIT license](https://github.com/pingdotgg/t3code/blob/c9b87b7616439cdaecd59f7b09f38e24559ede46/LICENSE) does not cover every embedded asset or hosted service. Prefer a clean adaptation into an existing seam.

## First operator trial

1. Read a small, authorized cohort. Pair each hold with its decision and report held-only misses and time to **decision**, not time to notice. Missing acknowledgement is unknown. Compare operator acts per verified Item and wrong-action rate.
2. Try a read-only exception summary against current surfaces. Include Work ID, hold subtype, evidence links and freshness. Require a fresh read before action. A delayed notice cannot approve anything.
3. Test a moved PR head, stale cached page, duplicate hold, lost response and unknown process exit with synthetic inputs. Never repeat a write just because a read failed. Keep external feedback quoted and advisory until the existing authority accepts an action.

Stop if this fails to improve operator time without worsening wrong actions. No provider, backend, scheduler, daemon, UI or package replacement is supported by the archived evidence.

## Source snapshots

- [four Orca review rounds](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0015-orca-study.md#L11-L31)
- [Paseo and Paradev comparison](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0017-paseo-paradev-study.md#L10-L24)
- [dated harness landscape](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0025-agent-orchestration-landscape-20261203.md#L10-L29)
- [maintenance screening method](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0030-active-orchestrator-maintenance-screen.md#L10-L33)
- [Javis evidence summary](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0047-javis-os-study.md#L10-L28)
- [parallel coding-agent mechanisms](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0053-parallel-coding-agent-mechanisms.md#L10-L27)
- [operator needs source audit](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0059-user-needs-and-external-tools.md#L10-L33)
- [operator attention and feedback evidence](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0066-agent-operator-attention-and-feedback.md#L10-L32)
- [T3 portability and license findings](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0067-t3-code-portability-map.md#L10-L24)
