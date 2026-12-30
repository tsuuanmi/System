---
summary: Where the state file of a Schedule is, and what a refused one does
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/failures]]", "[[packages/host/README]]"]
---
# After a restart

Part of [schedule](../README.md).

All a Schedule knows is in `<Host home>/schedules/<name>.json`, whose fields `State` in `src/index.ts` names. **Keep the file, also of a removed Schedule.**

## A refused state file

A file that does not parse, lacks a usable `next` or holds a field of a wrong type is refused. `reason` names the path and the fault. That Schedule fires nothing, and the file stays as it is, until a person repairs it and the row starts again.
