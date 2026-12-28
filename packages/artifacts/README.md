---
summary: Stores immutable text by its content, with who produced it, reads it in parts and removes its bytes for good
covers: [packages/artifacts/src/index.ts, packages/artifacts/src/canonical.ts]
related: ["[[packages/work/README]]", "[[packages/research/README]]", "[[docs/decisions/ADR-0002-pin-work-and-evidence]]"]
---
# artifacts

The Artifact store: immutable text with a kind, addressed by what it is. The row `artifacts` provides `ctx.artifacts` to the rows that inject it.

## How it works

1. `putText` gives the bytes to DSH's attachment store (`ctx.attachments`), which is content-addressed already.
2. The ID is the SHA-256 hash of the kind and the content.
3. One record for each ID goes to the storage domain `system_artifacts`. Equal content put again adds an occurrence to it: which Work and Attempt produced it.
4. `readText` gives a part of the text, and `next`, the offset of the following part, when there is more.
5. `remove` deletes the bytes and keeps the record, with a mark in the domain `system_artifacts_removed`.

Bytes and records live in the [Host home](../host/README.md#the-host-home).

## Contract

- One kind and content is one Artifact. Puts of one ID go one after another, so first puts at once keep every occurrence. A put of another ID does not wait for them.
- A part never cuts a UTF-8 character. It holds at least one, even where that is longer than `maxBytes`.
- A removal is for good. Reading the Artifact is then an error that says when and by which rule. The same text put again is back.
- Bytes that another kept Artifact has stay. So does an Artifact that was produced again since it was chosen.
- A removal that failed or was stopped stays in `list()`, and the next `remove` ends it, whatever that call names. From the first try on the text cannot be read, also while its file is still there. A text that cannot be deleted holds up no other, and the answer names it.
- An ID grants no permission: who may read is the client route's question.

**Limits**, read in the source and not measured. `readText` reads the whole text for each part, because the attachment store verifies the whole. Storing a text again looks through every occurrence of it and rewrites the record.

**An earlier release does not read the marks.** There a removed text counts as missing, so that release cannot make a backup.

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | The row and the service. DSH's store has no removal, so `remove` deletes the two files it keeps of a text directly | `tests/artifacts.test.ts` |
| `src/canonical.ts` | Canonical JSON and the hash an ID is made of | `tests/artifacts.test.ts` |

Test it: `node --test packages/artifacts/tests/artifacts.test.ts`. It mounts the row with DSH's storage and attachments in a temporary home.

## Connected

[work](../work/README.md) stores the Task, the prompt and log of each Attempt and the output of the Check here; a Coordinator reads them with `artifact.read`. [research](../research/README.md#what-cleaning-removes) says what is removed. Why evidence is pinned: [ADR-0002](../../docs/decisions/ADR-0002-pin-work-and-evidence.md).
