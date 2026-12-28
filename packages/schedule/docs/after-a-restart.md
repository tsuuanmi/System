---
summary: What the state file of a Schedule holds, and what a restart, a fault of the file or its loss does
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/due-times]]", "[[packages/host/README]]"]
---
# After a restart

Part of [schedule](../README.md). Code: `src/index.ts`. All a Schedule knows is in `<Host home>/schedules/<name>.json`, written whole and renamed into place. Keep the file, also of a removed Schedule.

It holds the next time, the position, the last Work with its whole request, a request without a receipt, the trouble and the reasons, and the [record of due times](due-times.md). `State` in the source names each field.

## What the next start does

- A stored time that has passed fires once, however many were missed, and then the next time is asked for.
- A pending request is sent again under its key, for the same due time, and finds the Work it may have made.
- A Work that failed while the Host was down gets its one retry.
- A receipt that could not be written is kept in memory. If the Host ends first, the request on disk is sent again and finds the same Work.

## A refused state file

A file that does not parse, or that lacks a usable `next`, or in which a field has a wrong type or an entry lacks what it needs, is refused. `reason` names the path and the fault: kind, line and column, or the field. Such a Schedule fires nothing, holds back no other, and leaves the file as it is.

Other missing fields are read as no history, and unknown ones are kept, so the file can be read by an earlier or later release. Of a kept request only `project` is checked here; admission checks the rest.

## When the state file is lost

A Schedule without a file whose Works exist goes on under the first firing number that has no Work. It waits for its next time like a new one and begins with the first Question. While its last Work runs, due times are skipped as ever. The request of that Work is not known any more: it is not asked again when it fails, and counts for no `failing`.
