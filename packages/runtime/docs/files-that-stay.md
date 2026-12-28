---
summary: Which files of an Attempt stay on the disk, why, and how a person takes them out and removes them
related: ["[[packages/runtime/docs/what-a-capture-takes]]", "[[packages/runtime/docs/after-a-restart]]", "[[packages/git/README]]"]
---
# Files that stay

Part of [runtime](../README.md). Files stay when a change could not be captured or a directory could not be removed.

## A change that could not be captured

The worktree may then be the only place that has the work. The reason of the failed Attempt says `could not capture the change, its files stay in <root>/<attempt>/work: <why>` ([causes](what-a-capture-takes.md#the-capture-fails)).

1. Take the files out.
2. Delete `<root>/<attempt>`.
3. Run `git -C <repository> worktree remove --force --force <root>/<attempt>/work`, which takes out the locked registration.

**Do it soon**: the default `root` is in the temporary directory, which many systems clear at a restart or by age. No Host that recorded the Attempt looks at them again, and the next Attempt starts without them.

They do not stay:

- after a cancel before the turn was over, after a text step, and after a turn [of which nothing is kept](run-an-attempt.md#the-result);
- when no Host recorded the Attempt. The next Host [settles it](after-a-restart.md): it tries the capture again, then removes the files.

After a cancel during the capture the Host [tries once more](../../work/docs/after-a-restart.md#cancel-a-work). When that succeeds the files go, though the reason still names them.

**On another machine** they stay there: `its files stay on the machine <name> in <path>`. They are removed at the first `hello` from 7 days after the limit of the Attempt. After a cancel the capture is tried once more there, and the files go also when it fails again.

## A directory that could not be removed

A command can leave a directory its owner may not write. Where `rm -rf` fails, the Host gives the owner access to each directory and runs it once more.

What still stays costs the result nothing. The Host writes `removing <path>, ... of Attempt <ID>: <error>` to its stderr, the journal of an installed Host; the Work does not show it. **No later Host removes it: delete it yourself.** Where the registration stayed too, run step 3 above afterwards. A Host stopped during a long removal, or a process that still writes, can leave files with no line about them.

**Without `/proc/self/fd`, as on macOS**, a link that takes the place of a directory during the removal is followed, and the modes of what it leads to can change.
