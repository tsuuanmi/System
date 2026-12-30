---
summary: What a stop, a restart and a cancel do to running Attempts, and which step runs again
covers: [packages/work/src/processes.ts, packages/work/src/macos.ts, packages/work/bin/macos-namespace.ts]
related: ["[[packages/runtime/README]]"]
---
# After a restart

A Work goes on from its record with the same ID.

## An Attempt of an earlier Host

It counts as running, against the Slots and the limit of its login. The Host asks the Worker with that `ref`, or the Check runner, each second to `settle` it. Once nothing of it is left it is `lost`, with the change that was kept. Until then, also when no such Worker is there, it stays `unconfirmed` and keeps its Slot: with one Slot the Host waits.

**There is no release by hand**, but for [an Attempt whose machine never comes back](../../runtime/docs/other-machines.md#set-up-a-machine). When `waiting` adds `its Account <ref> is not in the settings`, put the Account back.

## The mark of an Attempt

The mark `SYSTEM_ATTEMPT` by which the processes of an Attempt are found is no containment against a hostile process: one that hid it ends only with its [process namespace](../../runtime/docs/process-namespace.md).

## The step that was stopped

A `lost` or `cancelled` Attempt opens its step again **once**. A second one of the same step fails the Work, or in a [lane](workflows.md) may only drop the lane.

- A Worker step goes to another Worker, and starts from [the latest kept change](run-an-attempt.md#a-change-that-is-kept). The stopped one is asked again only in a review or repair inside a Work.
- A step of `citations` or `operations` goes to the same program, where `faults` [can refuse](../../verification/docs/operations.md#after-a-stop-of-the-host) to run again.

## Cancel a Work

`system work cancel --work <id>`, or `work_cancel`; one that comes after the end stops nothing. A repair or review that is a Work of its own goes on: cancel it by its own ID. To start the same Task again, give a new `key`: the old one finds the cancelled Work.

The candidate, the branch, the pull request (close it yourself) and a kept change stay, and `work.publish` refuses the Work.

**After a killed Host, look yourself.** It can leave a branch, a pushed commit, a pull request or a comment that the record does not name, and no later Host looks for them once the Work is being cancelled. Look for the [branch](how-a-work-moves.md#branch-names) in the repository and on the git host.
