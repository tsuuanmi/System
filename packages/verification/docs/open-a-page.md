---
summary: Why the heap limit for reading a page must not be lowered
covers: [packages/verification/src/citations.ts]
related: ["[[packages/verification/docs/citations]]"]
---
# Open a page

Part of [verification](../README.md).

## The request

**Do not lower the heap limit**: a thread that runs out of heap can end the whole Host. A heap flag on the command of the Host, such as `--max-old-space-size`, replaces the limit.
