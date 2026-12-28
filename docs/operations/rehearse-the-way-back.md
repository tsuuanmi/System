---
summary: How to see that the release before can read what a candidate writes, before the candidate is released
covers: [packages/host/tests/fixtures/previous-release/make.ts]
related: ["[[docs/operations/open-a-copy-of-the-store]]", "[[docs/operations/remake-the-previous-store]]", "[[docs/operations/setup]]"]
---
# Rehearse the way back

Have the candidate write a store and the release before it open that store, before the candidate is named as the release. Neither touches the installed Host.

**First:** two worktrees with their dependencies installed. One is at the candidate, one at the release before: the commit that `root` in the installed `system host status` ends in.

1. From the worktree at the candidate:

   ```sh
   store=$(mktemp -d) &&
   node packages/host/tests/fixtures/previous-release/make.ts <full candidate commit> "$store" &&
   echo "$store"
   ```

   It takes a few minutes. The store has ended Works, among them ones reviewed and repaired inside themselves, one unfinished, and one whose Host was killed under an Attempt that had written a file.
2. In `<store>`, the directory it printed, write `cordis.patch.yml` as in step 2 of [a copy of the store](open-a-copy-of-the-store.md). Beside it put a `gh` that fails: `work show` would ask GitHub for the store's invented pull requests, with your login.

   ```sh
   mkdir <store>/bin && printf '#!/bin/sh\nexit 1\n' > <store>/bin/gh && chmod +x <store>/bin/gh
   ```

3. From the worktree at the release before, run `PATH="<store>/bin:$PATH" SYSTEM_HOME=<store> pnpm host serve`, and from there in another shell:

   ```sh
   SYSTEM_HOME=<store> pnpm --silent system host status            # `ready`, with every Work of the store counted
   SYSTEM_HOME=<store> pnpm --silent system work list
   SYSTEM_HOME=<store> pnpm --silent system work show --work <id>  # for each
   ```

4. Stop that Host by its process ID and remove `<store>`.

**It passes** when that Host serves and shows each Work; a pull request shows as `unknown`.

**It fails** when `host serve` exits 1 with `does not match its schema`: the path and the keys under it name what the older release cannot read. Once the new release has written such a record, only a [backup](setup.md#go-back-with-a-backup) leads back. Tell the operator before the update.

## What it does not show

- A kind of record that `make.ts` does not make, among them those that `newerThanTheStore` in `packages/host/tests/store.test.ts` names ([what closes the way back](setup.md#what-closes-the-way-back)).
- Every record of research, evolution, quota readings and removed Artifacts, of which the store has none.
- Settings.
- Works that go on under the older release, since no Worker runs.
- The update after going back.
