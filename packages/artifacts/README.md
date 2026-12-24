# artifacts

The Artifact store: immutable text with a kind, addressed by what it is. The row
`artifacts` provides `ctx.artifacts` to the rows that inject it.

Built on DSH: the bytes go to the attachment store (`ctx.attachments`), which is
content-addressed already, and one record per Artifact goes to the storage domain
`system_artifacts` (`ctx.storageDomain`). Both live in the Host home.

## What is here

| File | What it is |
| --- | --- |
| `src/index.ts` | The row and the service: `putText({ kind, text, work?, attempt? })`, `get(id)`, `readText(id, { offset?, maxBytes? })`, `list()`, `remove(chosen)`, `removed(id)`. |
| `src/canonical.ts` | Canonical JSON and the SHA-256 content address an ID is made of. |

- **Identity.** An ID is the hash of the kind and the content. Storing equal content
  again adds an occurrence (which Work and Attempt produced it) to the same record
  instead of making a second Artifact. Puts of one ID look for the record and write it
  one after another, so two first puts at once keep both occurrences; a put of another
  ID does not wait for them to end.
- **Reading.** `readText` returns a part of the text and `next`, the offset of the
  following part, when there is more. A part never cuts a UTF-8 character,
  and holds at least one, even where that is longer than `maxBytes`.
- **Removal.** `remove` deletes the bytes for good and keeps the record; reading it is
  then an error that says when and by which rule. Bytes that another kept Artifact has
  stay, an Artifact produced again since it was chosen stays too, and the same text put
  again is back. A removal that failed or was stopped stays in `list()`, and the next call
  of `remove` ends it, whatever that call names. A text that cannot be deleted holds up no
  other, and the answer names it; from the first try on it cannot be read, also while its
  file is still there. DSH's store has no removal, so the two files
  it keeps of a text are deleted directly. The marks are in a storage domain of their
  own, `system_artifacts_removed`, which an earlier release does not read: there a
  removed text counts as missing, so that release cannot make a backup.
  [`research`](../research/README.md#what-cleaning-removes) says what is removed.
- An ID grants no permission: who may read is the client route's question.

The Work Controller stores a Work's Task, the prompt and log of each Attempt and
the output of the Check as Artifacts; a Coordinator reads them with `artifact.read`.

## Known limits

Read in the source, not measured:

- `readText` reads the whole text for each part, because the attachment store verifies the whole.
- Storing a text again looks through every occurrence of it and rewrites the record.

## Tests

`node --test packages/artifacts/tests/artifacts.test.ts` mounts the row in a real
Cordis tree (`tests/cordis.yml`) with DSH's storage and attachments in a temporary home.
