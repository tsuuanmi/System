---
summary: Which files of an Attempt stay on the disk, why, and how a person takes them out and removes them
related: ["[[packages/runtime/docs/what-a-capture-takes]]", "[[packages/runtime/docs/after-a-restart]]", "[[packages/git/README]]"]
---
# Files that stay

Part of [runtime](../README.md). Files stay in two cases: the change of a turn could not be captured, or a directory could not be removed. In both a person removes them.

## A change that could not be captured

When the turn of a change step is over and its capture gives no commit, the worktree may be the only place that has the work. The reason of the failed Attempt then says `could not capture the change, its files stay in <root>/<attempt>/work: <why>`. What the Worker reported is in the log, not in the result.

**A person removes them:**

1. Take the files out.
2. Delete `<root>/<attempt>`.
3. Run `git -C <repository> worktree remove --force --force <root>/<attempt>/work`, which takes out the locked registration.

A Host that recorded the Attempt never looks at them again. The system can be sooner than you: the default `root` is in the temporary directory, which many systems clear at a restart or by age. Nothing bounds how much such directories hold. The next Attempt of the step starts without these files.

### Why a capture fails

Beside [what the capture refuses](what-a-capture-takes.md#the-capture-fails) and its limit of 10 minutes, known causes are:

- a small new file followed by one over `core.bigFileThreshold`;
- an unmerged index entry for a tracked file that an ignore rule matches;
- a file git will not convert, such as one that does not fit its `working-tree-encoding`. `core.safecrlf` is none: the [Host's git](../../git/docs/call-git.md#hooks-and-signing) turns it off;
- a `HEAD` on a branch without a commit.

### When they do not stay

- After a cancel before the turn was over, of a text step, and of a turn [of which nothing is kept](run-an-attempt.md#the-result).
- When the Worker deleted the worktree or put a link in its place. The reason then names no path.
- When no Host recorded the Attempt, because it was killed, its stop limit came first, or it stopped after a cancel before the end was recorded. The next Host [settles it](after-a-restart.md): it tries the capture again, then removes the files.

### After a cancel during the capture

They stay too. The Host then [asks `settle`](../../work/docs/cancel-a-work.md), which tries the capture once more for at most 30 seconds. When it succeeds, the Attempt has the change and the files go, though its reason still names the directory.

After a stop of the Host during that capture they stay when it fails before the Host's stop limit, and the Attempt is recorded as cancelled.

### On another machine

They stay there: `its files stay on the machine <name> in <path>`. A `hello` there removes them 7 days after the limit of the Attempt. After a cancel the runner there has 30 seconds to end its capture. That is then tried once more, and the files go, also when it fails again: `nothing was kept: <why>`.

## A directory that could not be removed

A command can leave a directory its owner may not write, as a package cache does. `removeDirectory` runs `rm -rf`. Where that fails it gives the owner access to each directory and runs `rm -rf` once more. It changes the mode of no file, because one linked from a package store has a second name outside.

What still stays costs the result nothing. The Host writes one line to its stderr, the journal of an installed Host, and the Work does not show it:

- `runtime: removing <path>, the directory of Attempt <ID>: <error>`
- `claude-code: removing <path>, the temporary directory of Attempt <ID>: <error>`

**No later Host removes it: delete it yourself.** The error names the entry that was in the way.

- What a live process still writes after `rm` passed can stay in part.
- A Host stopped during a long removal exits after its 10 seconds with status 1. What is left can stay, with no line about it. When the Attempt was not recorded yet, the next Host settles it.
- The registration goes also when files stay. Where the directory of the Attempt stays and is a link, holds a link in the place of the worktree, or is not the Host's to open, the registration stays too: run step 3 above once you deleted the directory.

On Linux the walk holds each directory open, so a link that takes the place of one is not followed. **Without `/proc/self/fd`, as on macOS, it goes by names**: a link that takes the place of a directory right after the look is followed, and the modes of what it leads to can change.
