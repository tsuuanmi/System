---
summary: Which raw text cleaning removes and after how long, what holds it back, and how a long removal goes on
covers: [packages/research/src/clean.ts]
related: ["[[packages/artifacts/README]]", "[[packages/research/docs/findings]]", "[[packages/host/README]]"]
---
# Cleaning

Part of [research](../README.md).

| Raw text | Kept for | Counted from |
| --- | --- | --- |
| Log and prompt of a website turn that succeeded | `websiteLogs` | The end of the Work |
| Log of any other Attempt | `logs` | The end of the Work |
| The report of a website that investigated for a `research` Work, not a synthesis | `reports` | The mark that the result was handled |

Everything else is kept. A result that was never marked keeps its reports, and so does a replay until it is marked by its Work ID. Session files that a Worker's CLI writes in its Account directory are not touched.

These hold a text back: a Work that runs or is being published, one whose pull request is open or cannot be read, and another Work that shares the text and still needs it.

## Remove it

`research.cleanable` only says what would go. `research.clean` says the same until it is given `delete: true`, and refuses that until the operator sets `delete: true` in the [settings](../README.md#settings).

**It cannot be undone**, also not by going back to an earlier release. Until the backups that hold the text are removed too, it can be copied from one. The record of the text stays and says when it went and by which rule.

- One call begins no further part after 15 seconds: call again while the answer has `left`.
- `failed` counts texts that it could not delete.
- A removal that broke off is ended by the next one, also when its text is no longer chosen.
