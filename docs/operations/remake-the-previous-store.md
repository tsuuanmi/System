---
summary: When and how to remake the store of the previous release that tests open, and what those tests do not show
covers: [packages/host/tests/fixtures/previous-release/make.ts, packages/host/tests/store.test.ts]
related: ["[[docs/operations/open-a-copy-of-the-store]]", "[[docs/operations/rehearse-the-way-back]]", "[[packages/host/README]]"]
---
# Remake the store of the previous release

`packages/host/tests/fixtures/previous-release` holds a store that a release wrote. [Tests of the host package](../../packages/host/README.md#what-is-here) open it and hold it to every kind of record.

**When:** after each `system update` that stays, in the next pull request to `dev`, so that the test opens the records of the release the next one replaces.

**Never to turn a test green.** When the reading test is red on a change, the change cannot read the installed release's records. The one other cause is a change of only the plan format that the stand-in `packages/runtime/tests/fixtures/fake-claude.mjs` reads, which the unfinished Work carries in its Task: then let the stand-in read the stored format as well.

## The whole store

On Linux, from the repository root:

1. Take the full commit that `root` in `system host status` ends in.
2. Run, with that commit:

   ```sh
   node packages/host/tests/fixtures/previous-release/make.ts <commit>
   ```

   It takes a few minutes and touches no installed Host ([what it runs and writes](../../packages/host/tests/fixtures/previous-release/make.ts)). The release writes every record itself; none is built by hand. The script ends with an error when the repair inside a Work did not run.
3. Run both tests: `node --test packages/host/tests/store.test.ts packages/host/tests/work.test.ts`. The first is also red without a Work reviewed clean inside itself and one repaired there.
4. Commit all it wrote.

## A new kind of record

A change that adds an event type, an optional field of one, or an outcome of `published` makes something the installed release cannot write.

1. In the same change, add the name that `store.test.ts` reports to its `newerThanTheStore`.
2. When a release that writes it is installed, see that `make.ts` has the Work that makes that release write it, remake the store and take the name out. The test is red until both agree.

A kind that no run of the release can make in reasonable time is written into the copy by `make.ts`, checked by that release's own `recordSchema`, and named here.

## What the tests do not show

- Every value of a field: of the reasons a Worker is unavailable only the spent quota and a blocked Account are stored, and no research round or Check that timed out is.
- The fields that the installed release does not write: `newerThanTheStore` names each.
- A Schedule's state.
- A store of real size, or one that several releases wrote: before a release, [open a copy of the store](open-a-copy-of-the-store.md).
- That the previous release can read what this one writes: before a release, [rehearse the way back](rehearse-the-way-back.md).
