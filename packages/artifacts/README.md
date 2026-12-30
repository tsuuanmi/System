---
summary: Stores immutable text by its content, with who produced it, reads it in parts and removes its bytes for good
covers: [packages/artifacts/src/index.ts, packages/artifacts/src/canonical.ts]
---
# artifacts

## How it works

`putText` gives the bytes to DSH's attachment store; the ID is the SHA-256 hash of the kind and the content. One record for each ID is in the storage domain `system_artifacts`: equal content put again adds which Work and Attempt produced it. `remove` deletes the bytes and keeps the record, with a mark in `system_artifacts_removed`.

## Contract

- A part never cuts a UTF-8 character, and holds at least one.
- **A removal is for good.** Reading the Artifact is then an error that says when and by which rule. The same text put again is back.
- Bytes that another kept Artifact has stay. So does an Artifact that was produced again since it was chosen.
- A removal that failed or was stopped stays in `list()`, and the next `remove` ends it, whatever that call names. From the first try on the text cannot be read.
- An ID grants no permission: the client route decides who may read.
- **A release that does not know the marks counts a removed text as missing, and cannot make a backup.**
