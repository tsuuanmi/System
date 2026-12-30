---
summary: What the state file of a Schedule holds, and what a restart, a fault of the file or its loss does
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/failures]]", "[[packages/host/README]]"]
---
# After a restart

Part of [schedule](../README.md). All a Schedule knows is in `<Host home>/schedules/<name>.json`, whose fields `State` in `src/index.ts` names. **Keep the file, also of a removed Schedule.**

## What the next start does

- A stored time that has passed fires once, however many were missed.
- A pending request is sent again under its key and finds the Work it may have made. One whose Task holds `round` is dropped instead: the log says so once, and the next Firing has the next number.
- A Work that failed while the Host was down gets its one retry.

## A refused state file

A file that does not parse, lacks a usable `next` or holds a field of a wrong type is refused. `reason` names the path and the fault. That Schedule fires nothing, and the file stays as it is, until a person repairs it and the row starts again.

Other missing fields are read as no history, and unknown ones are kept, so an earlier or later release can read the file.

## When the state file is lost

The Schedule goes on under the first firing number that has no Work. It waits for its next time and begins with the first Question. The last Work, when it fails, is not asked again and counts for no `failing`.
