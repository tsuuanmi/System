---
summary: How to find why a Work failed, and how to go on from the change a failed Worker left
---
# After a failure

Once a Work has ended `failed`, not while it is `running`:

1. **Find the cause** in `system work show --work <id>`: `reason`, then the failed step's Attempt (its report and `log`), then the `stdout` and `stderr` of `check`.
2. **Change what caused it**, and read any [kept change](#read-a-kept-change).
3. **Submit again.** To retry the same request at the same commit, give a new `key`: without one it returns the same Work.

## When a change is kept

An Attempt of a change step that did not succeed can leave a kept commit: look for `change.commit` of the Attempt. It is never the Work's candidate.

<<<<<<< HEAD
The Work has failed when the Attempt reported `blocked`, a criterion `unmet` or `blocked`, or wrong criterion IDs, or when its capture was [not whole](../../packages/runtime/docs/what-a-capture-takes.md). It goes on from the change with a Worker when the Attempt was cut off by an unavailable Worker, once after [a stop of the Host](../../packages/work/docs/after-a-restart.md#the-step-that-was-stopped), and [once for the step](../../packages/work/docs/run-an-attempt.md#the-time-limit) after the time limit (`timedOut`).
=======
The Work has failed when the Attempt reported `blocked`, a criterion `unmet` or `blocked`, or wrong criterion IDs, or when its capture was not whole. It goes on from the change with a Worker when the Attempt was cut off by an unavailable Worker, once after [a stop of the Host](recovery-and-releases.md#after-a-host-stop), and once for the step after the time limit (`timedOut`).

## Rescue files that could not be captured

The reason says `its files stay in <root>/<attempt>/work`, which may be the only place that has the work. **Do it soon**: by default it is in the temporary directory, and once the end of the Attempt is recorded, no Host looks at it again. A cancel before the turn is over removes the files, also when it could not capture them.

1. Take the files out.
2. Delete `<root>/<attempt>`.
3. Run `git -C <repository> worktree remove --force --force <root>/<attempt>/work`, which takes out the locked registration.

**On another machine** the reason says `its files stay on the machine <name> in <path>`: do the steps there. From 7 days after the time limit of the Attempt they are removed when a Host next asks the machine to take an Attempt, and when that fails, at a later such question. After a cancel, look for files only where the reason names them.
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc

## Read a kept change

1. In `work_show`, read the Attempt's reason, its report, if any, and `change.commit`.
2. In the approved repository, run `git show <commit>`. A `Left-Out` line in its message names what the capture missed, the first three paths at most.
3. Write a Task that names the failed Work and what remains, and submit it from the kept commit:

   ```sh
   system work submit --repository <repository> --task <task.yml> --ref <commit>
   ```

Say in that Task that the files of a cut-off Worker may be half written or wrong, which the new Worker is not told, and to make again what was left out: the old version is gone.

**A failed repair, or a failed `development` Work that has a pull request:** submit a new repair instead, with `repairs: <original work id>` and no `ref`; a plain Task would open a second pull request. The repair starts from the pull request's head, without the kept change, so its Task asks for the whole change and may name the kept commit to read.
