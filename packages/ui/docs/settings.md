---
summary: What the row of the Host starts, and what its log leaves out
covers: [packages/ui/src/row.ts]
---
# The row

The [table of settings](../README.md#settings) is in the README. The row `ui` runs the page as a process beside the Host, with the [options](run-by-hand.md) that these settings turn on. The Host applies a change of the row without a restart.

How the page is kept running, how [its address](../../beside/docs/address-and-log.md#the-address) and [its secret path](../../beside/docs/address-and-log.md#the-path) come and go, and [what the log holds](../../beside/docs/address-and-log.md#the-log) is the same for each process beside the Host. The login that the log leaves out is that of `allow`. A request that failed is a line such as `ui: TypeError in /view.json`.
