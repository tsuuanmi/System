---
summary: What becomes of a running Work when its Host stops or is killed, and when to submit it again
related: ["[[docs/operations/recovery-and-releases]]", "[[docs/operations/after-a-failure]]", "[[packages/runtime/README]]", "[[packages/verification/docs/after-a-restart]]"]
---
# After a Host stop

Follow the same Work ID with `system work show --work <id>`. **While the Work is running, do not submit the Task again.** The next Host that serves goes on with it; `host check`, or a start that ends not ready, changes nothing of it.

## What the record says of the Attempt

- An Attempt or Check that fails once the Host was told to stop is `cancelled`, not failed, unless its Account was unavailable or it had reached its time limit with a change.
- After a killed Host, the next one confirms that the processes of the Attempt stopped before it records it `lost`. Until then the Attempt holds its resources. Of [a website turn on another machine](../decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability) it confirms only the processes on its own machine.

## What is kept

A change step keeps the files it had written as `change` ([read it](after-a-failure.md#read-a-kept-change)); its worktree and directory are removed. A text step keeps nothing. The capture has 3 seconds when the Host stops, and 30 after a killed Host, with 30 more for the removal ([why](../../packages/runtime/README.md#settlement-after-a-restart)). When nothing could be kept, the Attempt's reason says why, and the step goes on all the same.

## Who goes on

A lost or cancelled Attempt opens its step again **once**:

| Step | Goes to |
| --- | --- |
| A change or a text | Another Worker that offers it. A change starts from the latest one an earlier Attempt of the step kept, or else from the Work's base |
| A review or repair inside a `development` Work | Any Worker, the same one included |
| A [citation step](../../packages/verification/docs/citations.md) or a [program step of an Engineering Work](judge-a-running-system.md) | The same Worker |
| A Check | The same candidate, again |

The step fails instead when:

- it is the second such interruption of it;
- no other Worker offers a step of the first row;
- the case does not let `faults` run again;
- the Attempt had itself reached its time limit after an earlier one of the step [reached it with a change](../../packages/work/README.md#an-attempt-that-reached-the-time-limit).

A failed step ends the Work `failed`, unless it is of a pool that goes on without it. **Then** read its reason, and submit the Task again with another key.
