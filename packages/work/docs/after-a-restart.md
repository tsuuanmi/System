---
summary: What a stop of the Host does to running Attempts, how the next Host settles them, and which step runs again
covers: [packages/work/src/processes.ts, packages/work/src/macos.ts, packages/work/bin/macos-namespace.ts]
related: ["[[packages/runtime/README]]", "[[packages/verification/docs/after-a-restart]]", "[[packages/work/docs/run-an-attempt]]"]
---
# After a restart

Part of [work](../README.md). Code: `settle` and `stop` in `src/index.ts`, `settleAttempt` in `src/processes.ts`, on macOS `src/macos.ts`. A Work goes on from its record with the same ID.

Nothing moves until every row is mounted and the Host serves. So `host check`, or a start with a row that failed, adds no event to a Work.

## A stop of the Host

1. No new move starts. Every active Attempt is told to stop, and the Runtime keeps its change [when its limit allows](../../runtime/docs/run-an-attempt.md).
2. The Host waits until all outcomes are recorded, or until its stop limit ends that.
3. A success, a pass, an `unavailable` and a time limit with a change are recorded as they are. An Attempt that fails, and a Check that does not pass, are `cancelled`, without a Verdict. The reason names the stop, and the Artifacts with the output of a Check.

This holds whatever made them fail, because a Ctrl-C or a service manager can signal git, a Worker or a Check as well. A move that fails in a stop ends no Work: the next Host decides it again. The unit that [`host unit`](../../host/README.md) prints signals the Host alone.

## An Attempt of an earlier Host

It counts as running, against the Slots and the limit of its login. A Check counts as one on this machine, because the record does not say where it ran. The Host asks the Worker with that `ref`, or the Check runner, to `settle` it, each second.

| Answer | Then |
| --- | --- |
| `true`, or what the Attempt left | It is `lost`, with the change that was kept or the reason why none was |
| `false`, an error, no such Worker | It stays `unconfirmed` and keeps its Slot. With one Slot the Host waits |

**There is no release by hand**, but for [an Attempt whose machine never comes back](../../runtime/docs/other-machines.md#set-up-a-machine). When `waiting` adds `its Account <ref> is not in the settings`, put the Account back: a Worker of that `ref` settles it.

The Runtimes give the capture and the removal of a worktree [30 seconds each](../../runtime/docs/after-a-restart.md); a longer capture gives no change. Of a [website turn on another machine](../../../docs/decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability) only what is on this machine is confirmed.

## How its processes are found

Every process of an Attempt inherits `SYSTEM_ATTEMPT=<Attempt ID>`. `settleAttempt` looks for this mark in `/proc/<pid>/environ`, sends TERM, from a second later KILL, and confirms only when a fresh look finds none. That takes about two seconds, and more while new marked processes appear.

- Only processes of this user whose environment can be read are seen. One that hides or cleared it ends with its [process namespace](../../runtime/docs/process-namespace.md).
- The mark is for cleaning up, not a containment against a hostile process.
- Where processes cannot be listed, as without `/proc`, or one cannot be signalled, the answer is `false`.

On macOS a [launchd job](../../runtime/docs/confinement-on-macos.md#a-job-in-place-of-the-namespace) stands for the namespace, and records in the Host home lead to its processes. The caller chooses its `sandbox-exec` profile, adds rules for a [contained Check](../../verification/docs/containment-on-macos.md), or takes none for a CLI [with a sandbox of its own](../../runtime/docs/confinement-on-macos.md#what-sandbox-true-closes). That was not yet run on a Mac with a real login.

## The step that was stopped

A `lost` or `cancelled` Attempt opens its step again **once**. A second one of the same step fails the Work, or in a [lane](lanes.md#when-a-lane-drops-out) may only drop the lane.

- A Worker step goes to another Worker, and starts from [the latest kept change](run-an-attempt.md#a-change-that-is-kept). The stopped one is asked again only in a review or repair inside a Work. While an untried Worker is busy the step waits for it.
- A step of `citations` or `engineering` goes to the same program. `engineering/faults` [can refuse](../../verification/docs/engineering.md#after-a-stop-of-the-host) to run again.
- A Check runs again on the same candidate.

## What is forgotten

[Readings](accounts.md#after-a-restart) of quota; the [time in a queue](routing.md#wait-for-an-account); the [pause of a repository](failures.md#a-move-that-fails) and the 60 minutes of a move; and [credentials of removed Accounts](run-an-attempt.md#edit-the-accounts-while-the-host-runs), which are then not looked for any more.
