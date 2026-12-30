---
summary: What a write to the ledger that fails does, and why to free the disk before a stop
covers: [packages/work/src/record.ts]
related: ["[[packages/work/docs/routing]]"]
---
# A write that fails

A write to the ledger that fails ends no Work and loses no outcome: it is made again each second until it succeeds. An outcome that does not fit the ledger is not written again: an Attempt then ends `failed`, and `work.publish` fails without a record of the try. A result text that cannot be stored is kept in memory meanwhile. **Free the disk before you stop the Host:** the stop waits for that text only as long as its limit allows.
