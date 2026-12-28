---
summary: Which raw text cleaning removes and after how long, what holds it back, and how a long removal goes on
covers: [packages/research/src/clean.ts]
related: ["[[packages/artifacts/README]]", "[[packages/research/docs/results]]", "[[packages/host/README]]"]
---
# Cleaning

Part of [research](../README.md). Code: `src/clean.ts` chooses, `src/index.ts` removes.

| Raw text | Kept for | Counted from |
| --- | --- | --- |
| Log and prompt of a website turn that succeeded | `websiteLogs` | The end of the Work |
| Log of any other Attempt | `logs` | The end of the Work |
| The report of a website that investigated for a `research` Work, not a synthesis | `reports` | The mark that the result was handled |

Everything else is kept. A result that was never marked keeps its reports. So does a replay, which no list names, unless it is marked by its Work ID with `research.change`. The session files that a Worker's own CLI writes in its Account directory are not touched.

## What holds a text back

- A Work that runs or is being published.
- A Work whose pull request is open or cannot be read, a repair included. `waiting` counts these.
- Another Work that shares the text and does not let it go yet.

The choice is made again after the git host has answered, so what was marked, started or produced meanwhile counts.

## Remove it

`research.cleanable` only says what would go. `research.clean` says the same until it is given `delete: true`, and refuses that until the operator sets `delete: true` in the [settings](../README.md#settings).

- A removal goes in parts of 200, and other writes take their turn between two of them. After 15 seconds no further part begins: call again while the answer has `left`.
- A text that cannot be deleted holds up no other. `failed` counts it.
- A removal that broke off is ended by the next one, also when its text is no longer chosen. What is ended so is not in the counts or the `limit` of that call, and `left` can still count it.

**It cannot be undone**, also not by going back to an earlier release. Until the backups that hold the text are removed too, it can be copied from one. The record of the text stays, and reading it says when it went and by which rule ([artifacts](../../artifacts/README.md)).
