---
summary: What a stop, a restart and a cancel do to running Attempts, and which step runs again
covers: [packages/work/src/processes.ts, packages/work/src/macos.ts, packages/work/bin/macos-namespace.ts]
related: ["[[packages/runtime/README]]"]
---
# After a restart

Code: `settle` and `cancel` in `src/index.ts`, `settleAttempt` in `src/processes.ts`. A Work goes on from its record with the same ID.

## A stop of the Host

1. No new move starts. Every active Attempt is told to stop, and the Runtime keeps its change [when its limit allows](../../runtime/docs/run-an-attempt.md).
2. The Host waits until all outcomes are recorded, or until its stop limit ends that.
3. A success, a pass, an `unavailable` and a time limit with a change are recorded as they are. An Attempt that fails, and a Check that does not pass, are `cancelled`, whatever made them fail.

## An Attempt of an earlier Host

It counts as running, against the Slots and the limit of its login. The Host asks the Worker with that `ref`, or the Check runner, each second to `settle` it. Once nothing of it is left it is `lost`, with the change that was kept. Until then, also when no such Worker is there, it stays `unconfirmed` and keeps its Slot: with one Slot the Host waits.

**There is no release by hand**, but for [an Attempt whose machine never comes back](../../runtime/docs/other-machines.md#set-up-a-machine). When `waiting` adds `its Account <ref> is not in the settings`, put the Account back.

## How its processes are found

Every process of an Attempt inherits `SYSTEM_ATTEMPT=<Attempt ID>`. `settleAttempt` ends each process with this mark, and confirms only when a fresh look finds none. A process that hid the mark ends with its [process namespace](../../runtime/docs/process-namespace.md). The mark is no containment against a hostile process.

On macOS a [launchd job](../../runtime/docs/confinement-on-macos.md#a-job-in-place-of-the-namespace) stands for the namespace (`src/macos.ts`).

## The step that was stopped

A `lost` or `cancelled` Attempt opens its step again **once**. A second one of the same step fails the Work, or in a [lane](workflows.md#when-a-lane-drops-out) may only drop the lane. A `research` whose steps are bound to a provider [ends instead](workflows.md#the-file).

- A Worker step goes to another Worker, and starts from [the latest kept change](run-an-attempt.md#a-change-that-is-kept). The stopped one is asked again only in a review or repair inside a Work.
- A step of `citations` or `engineering` goes to the same program, where `faults` [can refuse](../../verification/docs/engineering.md#after-a-stop-of-the-host) to run again.

## Cancel a Work

`work.cancel` ends one Work ([how to](../../../docs/operations/cancel-a-work.md)).

From then on the Work makes no move but its end, also after a restart. Its Attempts are told to stop, as in a stop of the Host. When none runs and no publication is under way, the Work is `cancelled`.

**The end can wait.** An Attempt that may still run, as on [a silent machine](../../runtime/docs/other-machines.md#where-an-attempt-runs), stays `unconfirmed` until it is settled. A publication that had begun is not cut off. A Check or a website turn on a silent machine can outlast the Work.

The candidate, the branch, the pull request and a kept change stay, and `work.publish` refuses the Work.

**After a killed Host, look yourself.** It can leave a branch, a pushed commit, a pull request or a comment that the record does not name, and no later Host looks for them once the Work is being cancelled. Look for the [branch](how-a-work-moves.md#branch-names) in the repository and on the git host.
