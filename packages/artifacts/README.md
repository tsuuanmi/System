---
summary: Stores immutable text by its content, with who produced it, reads it in parts and removes its bytes for good
covers: [packages/artifacts/src/index.ts, packages/artifacts/src/canonical.ts]
related: ["[[packages/work/README]]", "[[packages/research/README]]", "[[docs/architecture/work-and-pull-request]]"]
---
# artifacts

The Artifact store: immutable text with a kind, addressed by what it is. The row `artifacts` provides `ctx.artifacts` to the rows that inject it.

## How it works

1. `putText` gives the bytes to DSH's attachment store. The ID is the SHA-256 hash of the kind and the content.
2. One record for each ID goes to the storage domain `system_artifacts`. Equal content put again adds an occurrence: which Work and Attempt produced it.
3. `readText` gives a part of the text, and `next`, the offset of the following part, when there is more.
4. `remove` deletes the bytes and keeps the record, with a mark in the domain `system_artifacts_removed`.

## Contract

- A part never cuts a UTF-8 character, and holds at least one.
- **A removal is for good.** Reading the Artifact is then an error that says when and by which rule. The same text put again is back.
- Bytes that another kept Artifact has stay. So does an Artifact that was produced again since it was chosen.
- A removal that failed or was stopped stays in `list()`, and the next `remove` ends it, whatever that call names. From the first try on the text cannot be read.
- `readText` reads the whole text for each part, and storing a text again reads every occurrence of it and writes the record anew: both cost more as they grow.
- An ID grants no permission: the client route decides who may read.
- **A release that does not know the marks counts a removed text as missing, and cannot make a backup.**

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | The row and the service. DSH's store has no removal, so `remove` deletes its files directly | `tests/artifacts.test.ts` |
| `src/canonical.ts` | Canonical JSON and the hash of an ID | The same |

## Connected

[work](../work/README.md) stores Tasks, prompts, logs and Check outputs here; a Coordinator reads them with `artifact.read`. [research](../research/docs/cleaning.md) says what is removed. Why evidence is pinned: [why](../../docs/architecture/work-and-pull-request.md#the-evidence).
