---
summary: How to try a commit on a scratch Host before it is released
covers: [packages/host/src/scratch.ts]
related: ["[[packages/host/docs/scratch-host]]"]
---
# Rehearse a release

A commit is fit to release when a [scratch Host](../../packages/host/docs/scratch-host.md) booted from it carried one Work on each enabled Runtime that such a Host takes ([evidence map](../../.agents/project.md#evidence-map)). Name any other to the operator as not tested.

**First:**

- **The operator agreed** to the number of Works and to the Accounts, which pay the turns.
- **The installed Host is not using the Accounts**: Hosts do not count each other's Attempts. **Never copy a login**: the copy goes stale and can sign the original out.

## 1. Start a Host from the commit

In a worktree at `<commit>`, after `pnpm install --frozen-lockfile`:

```sh
pnpm --silent host scratch --accounts <ref> --works <n>
```

It takes Accounts of the installed settings and the agreed number of Works, and prints its `pid`, `home` and `attempts`. Ask it with `SYSTEM_HOME=<home> pnpm --silent system ...`. Start one for each Runtime, but give a Workflow that needs two Workers or Providers all their Accounts.

## 2. Submit the Works

**Give each Work a `--key` that no other Host of the machine was given.** Else two Hosts can make the same Work ID, and one ends the processes of the other's Attempts.

| Submit | It must show |
| --- | --- |
| First, a Task that does not fit its Workflow | It is refused, each path named |
| On each Runtime, a `development` Work whose Task can be met | `succeeded`, a passing Check, and `met` for each criterion |
| On one, a Task with a criterion that cannot be met | `failed`, naming that criterion |
| One prose Work, if such a Workflow is enabled | Each step runs on a Worker that offers it |
| For the websites, one `research` Work on what a web page answers, with an Account of each and one for `research.synthesis` | Each `report` step `succeeded`, and `citations` lists a passage as `found`. A website at `quota` is not tested, not failed |

With a Claude Code or Codex Account, `system worker list` of the scratch Host shows none as `blind` afterwards, and on Linux `systemctl --user list-units 'dsh-subprocess-<pid>-*'` shows a scope while its Work runs. Note the model of each Attempt and the versions of the programs in [`HANDOFF.md`](coordinator-notes.md) before step 3 removes the records.

## 3. Stop it

Press Ctrl-C, or send SIGTERM to its `pid`. It names what it cannot remove. After a SIGKILL, delete yourself the `system-scratch-*` directory that holds its `home`, and its `attempts`. A scope that the command of step 2 still shows runs on.

## 4. When the update path changed

Try the update and the way back on a scratch home, from the worktree of step 1. **Never with `system update`**: that launcher moves the installed Host whatever `SYSTEM_HOME` says. Both commits must be on `origin`:

```sh
(
  set -e
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  SYSTEM_HOME="$scratch" pnpm --silent host update --to <installed commit>
  "$scratch/bin/system" update --to <commit>
  "$scratch/bin/system" update --to <installed commit>
  [ "$(readlink "$scratch/current")" = "$(readlink ~/.system/current)" ]
  echo "updated and went back"
)
```

Only a last line `updated and went back` means that it did both. It tries neither your settings nor the restart of the unit.
