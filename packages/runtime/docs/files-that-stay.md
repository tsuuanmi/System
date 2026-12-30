---
summary: Which files of an Attempt stay on the disk, why, and how a person takes them out and removes them
related: ["[[packages/runtime/docs/what-a-capture-takes]]", "[[packages/runtime/docs/after-a-restart]]", "[[packages/git/README]]"]
---
# Files that stay

Part of [runtime](../README.md). Files stay when a change could not be captured or a directory could not be removed.

## A change that could not be captured

The worktree may then be the only place that has the work. The reason of the failed Attempt says `could not capture the change, its files stay in <root>/<attempt>/work: <why>`.

1. Take the files out.
2. Delete `<root>/<attempt>`.
3. Run `git -C <repository> worktree remove --force --force <root>/<attempt>/work`, which takes out the locked registration.

**Do it soon**: the default `root` is in the temporary directory, which many systems clear at a restart or by age. No Host that recorded the Attempt looks at them again, and the next Attempt starts without them.

**A cancel before the turn is over, and a turn of which [nothing is kept](run-an-attempt.md#what-is-kept), remove the files.** So does the next Host for an Attempt that none recorded, also when it cannot capture them. It leaves a directory whose `work` is not known to be a worktree of the repository, and names it on its stderr.

**On another machine** they stay there: `its files stay on the machine <name> in <path>`. They are removed at the first `hello` from 7 days after the limit of the Attempt. After a cancel the capture is tried once more there, and the files go also when it fails again.

## A directory that could not be removed

A directory that cannot be removed costs the result nothing. The Host writes `removing <path>, ... of Attempt <ID>: <error>` to its stderr, the journal of an installed Host; the Work does not show it. **No later Host removes it: delete it yourself.** Where the registration stayed too, run step 3 above afterwards. A Host stopped during a long removal, or a process that still writes, can leave files with no line about them.

**Without `/proc/self/fd`, as on macOS**, a link that takes the place of a directory during the removal is followed, and the modes of what it leads to can change.
