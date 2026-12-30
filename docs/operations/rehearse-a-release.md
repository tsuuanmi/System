---
<<<<<<< HEAD
summary: How to try a commit before it is released, see that the way back works, and remake the store that tests open
covers: [packages/host/src/scratch.ts, packages/host/tests/fixtures/previous-release/make.ts, packages/host/tests/store.test.ts]
related: ["[[packages/host/docs/scratch-host]]", "[[docs/operations/what-closes-the-way-back]]", "[[docs/operations/update]]"]
=======
summary: How to try a commit on a scratch Host before it is released
covers: [packages/host/src/scratch.ts]
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
---
# Rehearse a release

## On a scratch Host

**The operator agreed** to the number of Works and the Accounts, which pay the turns. **The installed Host is not using these Accounts**: Hosts do not count each other's Attempts. **Never copy a login**: the copy goes stale and can sign the original out.

1. In a worktree at `<commit>`, after `pnpm install --frozen-lockfile`, run `pnpm --silent host scratch --accounts <ref> --works <n>` for each Runtime it takes ([scratch Host](../../packages/host/docs/scratch-host.md)). A Workflow that needs two Workers or Providers gets all their Accounts. Name any other Runtime to the operator as not tested.
2. Submit with `SYSTEM_HOME=<home> pnpm --silent system ...`. **Give each Work a `--key` that no other Host of the machine was given**: else two can make the same Work ID, and one ends the processes of the other's Attempts.

   | Submit | It must show |
   | --- | --- |
   | First, a Task that does not fit its Workflow | Refused, each path named |
   | On each Runtime, a `development` Work that can be met | `succeeded`, a passing Check, each criterion `met` |
   | On one, a criterion that cannot be met | `failed`, naming it |
   | One prose Work, if enabled | Each step on a Worker that offers it |
   | For websites, one `research` Work, with an Account of each and one for `research.synthesis` | Each `report` `succeeded`, a passage `found`. A website at `quota` is not tested |

3. See that `system worker list` there shows no Claude Code or Codex Account as `blind` and, on Linux while a Work runs, that `systemctl --user list-units 'dsh-subprocess-<pid>-*'` shows a scope. Note the models and program versions in [`HANDOFF.md`](coordinator-notes.md).
4. Send SIGTERM to its `pid`. After a SIGKILL, delete its `system-scratch-*` directory and its `attempts` yourself. A scope still shown runs on.

**When the update path changed**, run this in the worktree. **Never use the installed `system update`**: it moves the installed Host whatever `SYSTEM_HOME` says. Both commits must be on `origin`. Only a last line `updated and went back` is a pass; your settings and the unit's restart are not tried.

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

## Open a copy of the store

The boot trial of an update uses an empty store. **A Host continues the unfinished Works of its store and publishes succeeded ones**, on a copy a second time. So copy only while `works.running` is 0, no Schedule has a `reason` or is due, and you submit nothing.

1. With Node 24; it prints `<copy-home>`, which only you can read:

   ```sh
   copy=$(mktemp -d) &&
   node -e 'const { DatabaseSync, backup } = require("node:sqlite"); const [from, to] = process.argv.slice(1); const store = new DatabaseSync(from, { readOnly: true }); backup(store, to).then(() => store.close())' ~/.system/state.sqlite "$copy/state.sqlite" &&
   echo "$copy"
   ```

2. Write its `cordis.patch.yml` with `disabled: true` for every Runtime, every website, `checks` and `verifiers`. Copy no settings and no credentials.
3. In the worktree run `SYSTEM_HOME=<copy-home> pnpm host serve`. In another shell, with the same variable, `pnpm --silent system host status` must be `ready` with every Work counted.
4. Stop it by its process ID and remove `<copy-home>`.

When it exits with `does not match its schema`, do not release the commit. Attachments are not read.

## Rehearse the way back

1. In the worktree, for some minutes: `store=$(mktemp -d) && node packages/host/tests/fixtures/previous-release/make.ts <full commit> "$store" && echo "$store"`.
2. Write its `cordis.patch.yml` as above, and a `gh` that fails, or GitHub is asked for invented pull requests with your login: `mkdir <store>/bin && printf '#!/bin/sh\nexit 1\n' > <store>/bin/gh && chmod +x <store>/bin/gh`.
3. In a worktree at the installed release, serve it with `PATH="<store>/bin:$PATH" SYSTEM_HOME=<store> pnpm host serve`. It passes when `work show` shows each Work, a pull request as `unknown`. Stop it and remove `<store>`.

When it exits with `does not match its schema`, only [a backup](update.md#go-back-with-a-backup) leads back: tell the operator before the update. It tries neither settings nor every kind of record: read [what closes the way back](what-closes-the-way-back.md).

## Remake the store of the previous release

After each update that stays, in the next pull request to `dev`, on Linux: run `make.ts` as above with the installed commit and no directory, then `node --test packages/host/tests/store.test.ts packages/host/tests/work.test.ts`, and commit all it wrote. **Never to turn a test green**: a red one means that the change cannot read the installed release's records. Only for a new plan format of `fake-claude.mjs`, let that read the stored one as well.

A change that adds a kind of record adds the name that `store.test.ts` reports to `newerThanTheStore`. Once a release that writes it is installed, `make.ts` makes one and the name goes.
