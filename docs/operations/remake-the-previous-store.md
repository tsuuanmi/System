---
summary: When and how to remake the store of the previous release that tests open
covers: [packages/host/tests/fixtures/previous-release/make.ts, packages/host/tests/store.test.ts]
---
# Remake the store of the previous release

[Tests of the host package](../../packages/host/README.md#code) open the store in `packages/host/tests/fixtures/previous-release`, which the installed release wrote. Remake it after each `system update` that stays, in the next pull request to `dev`.

**Never to turn a test green.** A red reading test means that the change cannot read the installed release's records. The one exception is a new plan format of the stand-in `packages/runtime/tests/fixtures/fake-claude.mjs`: let it read the stored one as well.

On Linux, from the repository root:

1. Run this with the full commit that `root` in `system host status` ends in. It takes a few minutes:

   ```sh
   node packages/host/tests/fixtures/previous-release/make.ts <commit>
   ```

2. Run `node --test packages/host/tests/store.test.ts packages/host/tests/work.test.ts`.
3. Commit all it wrote. Of the Worker prompts it wrote the text of one, and no `attachments/v1/file-objects/`, for no test reads more. The store still lists the other prompts without their texts: it proves reading, and is no whole backup.

## A new kind of record

A change can add an event type, an optional field of one or an outcome of `published`, which the installed release cannot write. In the same change, add the name that `store.test.ts` reports to its `newerThanTheStore`. When a release that writes it is installed, see that `make.ts` has the Work that makes it, remake the store and take the name out.
