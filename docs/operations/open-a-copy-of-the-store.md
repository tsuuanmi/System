---
summary: How to see that a release reads the Host's own records, on a copy where nothing can run
related: ["[[docs/operations/rehearse-a-release]]", "[[docs/operations/rehearse-the-way-back]]", "[[docs/operations/remake-the-previous-store]]"]
---
# Open a copy of the store

The boot trial of `system update` uses an empty store, so it does not show that the new release reads the records the Host already has. The Check shows part of it, with [a small store the previous release wrote](remake-the-previous-store.md). So open a copy of the Host's own records before a release.

**A Host continues the unfinished Works of its store**: with Workers on the copy the same Work would run twice. It also publishes as soon as it serves, without any Worker, a succeeded Work that has something to publish and no recorded try.

**First:** a worktree at the commit, with its dependencies installed, and an installed Host at rest. Until the copy is made:

- `system host status` shows `works.running` 0, which counts publication tries in flight;
- nothing is submitted, by you, by a [run of a finding](setup.md#carry-findings-through-as-runs) or by a Schedule: each entry under `schedules` there shows no `reason` and a `nextAt` that is still ahead when the copy is done.

1. Copy the store while the Host serves, with SQLite's own backup (Node 24), into an empty directory that only you can read. The last line it prints is the directory, `<copy-home>` below:

   ```sh
   copy=$(mktemp -d) &&
   node -e 'const { DatabaseSync, backup } = require("node:sqlite"); const [from, to] = process.argv.slice(1); const store = new DatabaseSync(from, { readOnly: true }); backup(store, to).then(() => store.close())' ~/.system/state.sqlite "$copy/state.sqlite" &&
   echo "$copy"
   ```

2. Write `cordis.patch.yml` in `<copy-home>` with `disabled: true` for the row of every Runtime, every website, `checks` and `verifiers`. Copy neither the operator's settings nor the credentials.
3. From the worktree, run `SYSTEM_HOME=<copy-home> pnpm host serve`. Then, from the same worktree in another shell (the installed `system` would ask the installed Host):

   ```sh
   SYSTEM_HOME=<copy-home> pnpm --silent system host status            # `ready`, with the Works of the installed Host counted
   SYSTEM_HOME=<copy-home> pnpm --silent system work list
   SYSTEM_HOME=<copy-home> pnpm --silent system work show --work <id>
   ```

4. Stop that Host by its process ID and remove `<copy-home>`.

It worked when that Host is `ready` and shows the Works. When `host serve` exits with `does not match its schema`, the commit cannot read a record of the Host: do not release it.

This does not read the attachments. It does not show that the release before can read what the new one writes: [rehearse the way back](rehearse-the-way-back.md) does.
