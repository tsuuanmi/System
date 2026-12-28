---
summary: What happens when a Work is cancelled, why its end can take time, and what stays
covers: [packages/work/src/ports.ts]
related: ["[[packages/work/docs/after-a-restart]]", "[[docs/operations/work-and-clients]]"]
---
# Cancel a Work

Part of [work](../README.md). Code: `cancel` and `launch` in `src/index.ts`, `movesOf` in `src/record.ts`. `work.cancel` ends one Work ([how to](../../../docs/operations/work-and-clients.md#cancel-a-work)).

1. The request is recorded. From then on the Work makes no move but its end, also after a restart.
2. Each Attempt of that Work alone is told to stop, as [when the Host stops](after-a-restart.md#a-stop-of-the-host): its change is kept where it can be, and its processes end.
3. Its end is recorded. An Attempt that failed and a Check that did not pass are `cancelled`. A success or a pass stands and begins nothing.
4. When no Attempt runs and no publication is under way, the Work is `cancelled`.

A Work that has ended is refused and stays as it is. A second request adds nothing. A Host that is stopping refuses.

## Why the end can wait

- **The Attempt may still run**, as on [another machine that is silent](../../runtime/README.md#where-an-attempt-runs). Its end is recorded only when the Worker's `settle` says that nothing is left. Until then it is `unconfirmed` and keeps its Slot and its Account, and `waiting` says `Attempt <ID> of a cancelled Work is not confirmed stopped`. When the Host stops first, the next one settles the Attempt as `lost`.
- **A publication had begun.** It is not cut off, because the git host may have done it already. Its outcome is recorded first. A try that waits for its next time is not made.

A Worker without `settle` is taken at its word. So are a Check and a [website turn on another machine](../../../docs/decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability): on a silent machine that run can outlast the Work.

## What stays

The candidate, the branch, the pull request and a kept change. `work.publish` refuses the Work. A review or repair that is a Work of its own goes on.

**After a killed Host, look yourself.** It can leave a branch it made, a commit it pushed, a pull request or a comment that the record does not name. No later Host looks for them once the Work is being cancelled: look for the [branch](how-a-work-moves.md#branch-names) in the repository and on the git host.
