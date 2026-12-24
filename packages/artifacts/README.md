# artifacts

The Artifact store: immutable text with a kind, addressed by what it is. The row
`artifacts` provides `ctx.artifacts` to the rows that inject it.

Built on DSH: the bytes go to the attachment store (`ctx.attachments`), which is
content-addressed already, and one record per Artifact goes to the storage domain
`system_artifacts` (`ctx.storageDomain`). Both live in the Host home.

## What is here

| File | What it is |
| --- | --- |
| `src/index.ts` | The row and the service: `putText({ kind, text, work?, attempt? })`, `get(id)`, `readText(id, { offset?, maxBytes? })`. |
| `src/canonical.ts` | Canonical JSON and the SHA-256 content address an ID is made of. |

- **Identity.** An ID is the hash of the kind and the content. Storing equal content
  again adds an occurrence (which Work and Attempt produced it) to the same record
  instead of making a second Artifact.
- **Reading.** `readText` returns a part of the text and `next`, the offset of the
  following part, when there is more. A part never cuts a UTF-8 character,
  and holds at least one, even where that is longer than `maxBytes`.
- An ID grants no permission: who may read is the client route's question.

The Work Controller stores a Work's Task, the prompt and log of each Attempt and
the output of the Check as Artifacts; a Coordinator reads them with `artifact.read`.

## Tests

`node --test packages/artifacts/tests/artifacts.test.ts` mounts the row in a real
Cordis tree (`tests/cordis.yml`) with DSH's storage and attachments in a temporary home.
