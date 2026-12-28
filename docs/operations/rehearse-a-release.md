---
summary: How to try a commit on a scratch Host before it is released, with one Work on each Runtime
covers: [packages/host/src/scratch.ts]
related: ["[[docs/operations/recovery-and-releases]]", "[[docs/operations/open-a-copy-of-the-store]]", "[[docs/operations/rehearse-the-way-back]]", "[[packages/host/README]]"]
---
# Rehearse a release

A commit is fit to release when a Host booted from it, on its own home, carried one Work on each enabled Runtime that a scratch Host takes ([evidence map](../../.agents/project.md#evidence-map)). A scratch Host [refuses the Accounts of the `antigravity` row](../../packages/host/README.md#a-scratch-host): where that row is enabled, name its Runtime in the release question as not tested.

The installed Host is not touched.

## Before

- **The operator agreed** to the number of Works, and the release question names the Accounts: the turns are spent from them.
- **An Account that is free.** The logins and tokens are used where they are, never copied: a Codex login renews its refresh token inside its directory ([Runtime](../../packages/runtime/README.md)), so a copy goes stale and can sign the original out. Hosts do not count each other's Attempts on a login (`maxConcurrentAttempts`, default 1). Rehearse while the installed Host has no Work running, or name only Accounts it is not running a Work on at that moment (`system work show` names the Workers of its running Works).
- **The versions** of what the rehearsal uses, among Claude Code, Codex, `muse-cli`, Node, git, bubblewrap and systemd, noted in the project's [`HANDOFF.md`](coordinator-notes.md).

## 1. Start a Host from the commit

Make a worktree of the repository at `<commit>`, install its dependencies from the lockfile (`pnpm install --frozen-lockfile`), and start in it:

```sh
pnpm --silent host scratch --accounts <ref> --works <n>
```

- `--accounts` names Accounts that the installed `cordis.patch.yml` lists. The login of a Host without listed Accounts cannot be used here.
- `--works` holds the trial to the agreed number of Works.
- It prints its `pid` and the directories it made: `home`, `repository` and `attempts`. Ask it with `SYSTEM_HOME=<home> pnpm --silent system ...`.
- **One Runtime at a time:** start one scratch Host for each, so that each Work runs on the Runtime you mean. A Workflow that needs two Workers or two Providers gets all of their Accounts at once.

What it takes from the installed settings is in the [host package](../../packages/host/README.md#a-scratch-host).

## 2. Submit the Works

**Give each Work a `--key` that no other Host of the machine was given.** The same key, or without one the same Task that names no repository, makes the same Work ID on both. A Host that ends what is left of an Attempt ends the processes of your user that carry that Attempt's ID, also the other Host's.

| Submit | It must show |
| --- | --- |
| First, a Task that does not fit its Workflow | It is refused, each path named. It uses up none of `--works`, but after the last of them every Task is refused for the limit alone |
| On each Runtime, a `development` Work whose Task can be met | `succeeded`, a passing Check, and `met` for each criterion |
| On one Runtime, a Task with a criterion that cannot be met | `failed`, naming that criterion |
| One prose Work, if a prose Workflow is enabled | Each step runs on a Worker that offers it |
| For the websites, one `research` Work that asks what a web page answers, on a Host with one Account of each website that offers `research.investigate`, and one for `research.synthesis` | Each website's `report` step `succeeded`, and the `citations` step after it lists a passage as `found`. Note the date for each website |

A Kimi Account over its five-hour limit ends `quota`: note it as not tested, not as failed. The same for any website that wrote no report because no Account of it offers the step.

On each Host with a Claude Code or Codex Account, look also at:

- **the scopes**, on Linux, while its `development` Work runs: `systemctl --user list-units 'dsh-subprocess-<pid>-*'` shows at least one. None means that its processes are held by the weaker process groups;
- **the quota**, after the Work: `SYSTEM_HOME=<home> pnpm --silent system worker list` shows none of these Accounts as `blind`: that one's quota could not be read;
- **the model** of each Worker: `model` of its Attempt in `system work show`, absent when Codex chose its own ([why](../requirements/stability.md#release-gates)). Note it before step 3 removes the records.

A [replay](../../.agents/replay/README.md#run-an-entry-and-read-the-result) of an entry of the set cannot run here: `host scratch` approves only the repository it made. Without the websites, four Works whose Tasks take a Worker seconds take about three minutes.

## 3. Stop it

Stop the scratch Host with Ctrl-C, by closing its terminal, or with SIGTERM to its `pid`. It removes its home, its repository and the directory of its Attempts, and names on stderr what it cannot remove.

- After a SIGKILL, delete yourself the directory that holds the `home` it printed, `system-scratch-*`, and the one it printed as `attempts`, `sysa-*`.
- Look for process scopes the run left behind: `systemctl --user list-units --all 'dsh-subprocess-*'`.

## 4. When the update path changed

Try the update and the way back on a scratch home too, from the worktree of step 1. **Never with `system` or `system update`**: that launcher fixes its own home, so it would move the installed Host whatever `SYSTEM_HOME` says. The scratch home has a launcher of its own. Both commits must be on `origin`:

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

Only a run whose last line is `updated and went back` did both; it stops at the first step that fails. To try your settings too, copy `cordis.patch.yml` into `$scratch` in a line after the `trap`. No Host serves that home, so the restart of the unit is not tried ([what an update does](setup.md#update-and-go-back)).
