---
summary: How to find why a Work failed, and how to go on from the change a failed Worker left
related: ["[[docs/operations/reopen-a-work]]", "[[docs/operations/submit-and-follow]]", "[[packages/runtime/README]]", "[[packages/work/README]]"]
---
# After a failure

**First:** the Work has ended `failed`. While it is `running` the Host may still go on by itself.

1. **Find the cause** in `system work show --work <id>`: `reason`, then the failed step's Attempt (its report and `log`), then the `stdout` and `stderr` of `check`.
2. **Change what caused it.**
3. **Read any [kept change](#read-a-kept-change)** before you [continue from it](work-and-clients.md#prove-the-result).
4. **Submit again.** To retry the same request at the same commit after fixing an outside cause, such as an Account out of quota, give a new `key`: the item's next number. Without a `key`, the same request returns the same Work while its `ref` resolves to the same commit; a moved `HEAD` or branch starts a new Work.

## When a change is kept

An Attempt of a change step that did not succeed can leave a kept commit. Which ones keep nothing is in the [Runtime's README](../../packages/runtime/README.md#the-attempt).

| The Attempt | The Work |
| --- | --- |
| Ended `blocked`, or with a criterion `unmet` or `blocked` | Has failed |
| Had a wrong, missing or repeated criterion ID in its report | Has failed |
| Its capture was [not whole](../../packages/runtime/README.md#what-a-capture-takes) | Has failed |
| Was cut off by an unavailable Worker | Another Worker goes on from the change (`startedFrom` in `work show`), so it can still succeed |
| Was cut off by [a stop of the Host](after-a-host-stop.md) | The same, once; in a review or repair step inside a `development` Work any Worker |
| Reached the time limit (`timedOut`) | Any able Worker goes on, the same one included, [once for the step](../../packages/work/README.md#an-attempt-that-reached-the-time-limit). The next Attempt of the step that reaches the limit ends the Work, and its reason says so |

The kept commit is never the Work's candidate: no Check, branch or pull request follows from it.

## Read a kept change

1. In `system work show --work <id>`, read the Attempt: its reason, its report (absent when it was cut off or its criterion IDs were wrong) and `change.commit`.
2. In the approved repository, run `git show <commit>`. It is one commit on that Work's `base`; for a repair, on the pull request head it pinned; for a repair step inside a `development` Work, on that Work's candidate. When the capture was not whole, the `Left-Out` line of its message names what is missing, the first three paths at most.
3. Write a Task that names the failed Work and what remains, and submit it from the kept commit:

   ```sh
   system work submit --repository <repository> --task <task.yml> --ref <commit>
   ```

This is a separate Work, whose Worker starts with those files; it does not resume the failed one. Say in its Task:

- that the files of a cut-off Worker may be half written or wrong: the new Worker is not told so;
- to make again what was left out, where it is needed, readable and without a `.git` of its own. The Worker's version of it is gone.

**A failed repair, or a failed `development` Work that has a pull request:** submit a new repair instead, with `repairs: <original work id>` and no `ref`. A plain Task from the kept commit would open a second pull request. The repair starts from the pull request's head, without the kept change, so its Task asks for the whole change and may name the kept commit to read.
