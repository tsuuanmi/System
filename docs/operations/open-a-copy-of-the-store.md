---
summary: How to see that a release reads the Host's own records, and that the release before reads what it writes
related: ["[[docs/operations/what-closes-the-way-back]]"]
---
# Open a copy of the store

The boot trial of `system update` uses an empty store. So open a copy of the Host's own records with a release first.

**A Host continues the unfinished Works of its store, and publishes a succeeded one that has no recorded try, even without a Worker.** On a copy that would happen twice: until the copy is made, keep the installed Host at rest: `works.running` is 0 in `system host status`, each Schedule there shows no `reason` and a `nextAt` after the copy, and neither you nor a [run of a finding](give-an-account-work.md#carry-findings-through) submits.

1. Copy the store, with Node 24, into a directory that only you can read. The last line is that directory, `<copy-home>` below:

   ```sh
   copy=$(mktemp -d) &&
   node -e 'const { DatabaseSync, backup } = require("node:sqlite"); const [from, to] = process.argv.slice(1); const store = new DatabaseSync(from, { readOnly: true }); backup(store, to).then(() => store.close())' ~/.system/state.sqlite "$copy/state.sqlite" &&
   echo "$copy"
   ```

2. Write `cordis.patch.yml` in it with `disabled: true` for the row of every Runtime, every website, `checks` and `verifiers`. Copy neither the operator's settings nor the credentials.
3. In a worktree at the commit, with its dependencies installed, run `SYSTEM_HOME=<copy-home> pnpm host serve`. In another shell there (the installed `system` would ask the installed Host):

   ```sh
   SYSTEM_HOME=<copy-home> pnpm --silent system host status    # `ready`, with every Work counted
   SYSTEM_HOME=<copy-home> pnpm --silent system work show --work <id>
   ```

4. Stop that Host by its process ID and remove `<copy-home>`.

When `host serve` exits with `does not match its schema`, the commit cannot read a record of the Host: do not release it. The attachments are not read.

## Rehearse the way back

See that the installed release opens a store that the candidate wrote.

1. In a worktree at the candidate; it takes a few minutes and prints `<store>`:

   ```sh
   store=$(mktemp -d) &&
   node packages/host/tests/fixtures/previous-release/make.ts <full candidate commit> "$store" &&
   echo "$store"
   ```

2. In `<store>`, write `cordis.patch.yml` as in step 2 above. Beside it put a `gh` that fails, or `work show` asks GitHub for invented pull requests with your login:

   ```sh
   mkdir <store>/bin && printf '#!/bin/sh\nexit 1\n' > <store>/bin/gh && chmod +x <store>/bin/gh
   ```

3. In a worktree at the installed release, run `PATH="<store>/bin:$PATH" SYSTEM_HOME=<store> pnpm host serve`. Ask it as above, with `work show` for each Work, then stop it and remove `<store>`.

**It passes** when that Host shows each Work, a pull request as `unknown`. When it exits with `does not match its schema`, only a [backup](go-back-with-a-backup.md) leads back once the new release wrote such a record: tell the operator before the update.

It tries neither settings nor every kind of record: read [what closes the way back](what-closes-the-way-back.md).
