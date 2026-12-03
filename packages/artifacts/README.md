---
description: "The artifacts row: immutable, typed, content-addressed Artifacts over DSH storage and attachments; for callers of ctx.artifacts and maintainers of the store."
kind: "package-reference"
---

# @system/artifacts

## Summary

The `artifacts` Cordis row. It provides `ctx.artifacts`: immutable, typed, content-addressed Artifacts, stored in a DSH
storage domain with their bytes in the DSH attachment store. It adds no database of its own, runs no Worker and
does not decide who may read an Artifact (MVP-0 has one operator). Governing documents:
[ADR-0003](../../docs/decisions/ADR-0003-artifact-ids-and-verification-contracts.md) and the
[architecture](../../docs/architecture/artifact-verification.md).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Other packages import the `./contract` subpath ([`src/contract.ts`](src/contract.ts), ADR-0017) for the ID helpers,
schemas, types and `Context.artifacts`. The row is mounted by the [System bundle](../bundle/README.md).

### Composition

- **Injects:** `storageDomain` and `attachments`. It opens the DSH storage domain `system_artifacts` (version 1,
  SQLite) with one table, `artifacts`; it adds no database of its own.
- **Record:** one key per Artifact ID, holding the envelope and every occurrence. A new Artifact is one `put`; equal
  content produced again is one atomic `update` that appends an occurrence.
- **Bytes:** a blob Artifact's bytes go to the DSH attachment store, addressed by their own sha256 and verified on
  read. Inline content is limited to 256 KiB of canonical JSON (`MAX_INLINE_BYTES`).
- **Kinds:** a kind is registered with its schema version and either a zod content schema or `blob: true`. Only
  `file@1` (bytes) is built in; later milestones register theirs. An unknown kind or version is refused.

### Operations

| Call | Result |
|---|---|
| `put(input)` | validate inline content, store, return the envelope (the stored one on deduplication) |
| `putBytes(input)` | save the bytes, then the record |
| `get(id)` | `{ state: 'stored', envelope, occurrences }` or `{ state: 'missing' }`; a copy |
| `readBytes(id)` | the exact bytes, or `ArtifactError('unavailable')` when the record outlived them |
| `content(id, kind)` / `requireContent(id, kind)` | the inline content parsed with the kind's schema; `undefined` (or one error) when missing or of another kind |
| `ids()` / `idsByKind(kind)` / `idsByPrefix(kind, prefix)` | stored IDs, found by reading every record |
| `verify(id)` | read-only integrity check for `system doctor --store`: the ID is the hash of the content, a blob's bytes are readable and as long as recorded |

### Invariants (tested)

- The ID is `artifact-id/v1` ([`artifactId`](src/envelope.ts); the rule is in the
  [architecture](../../docs/architecture/artifact-verification.md)). Producer, time, classification and byte count are
  not part of it.
- Every input and superseded ID must be stored; a derived Artifact is at least as strict as its strictest input.
  Deduplication never relabels stored content: a stricter request is refused.
- Write order: bytes, then record. A crash between them leaves only an unreferenced, content-addressed blob that a
  retry reuses. A record whose bytes are later deleted reads as `unavailable`.
- Writes of one ID are serialized in process, because a DSH write is durable before it is visible in memory.

### Failures

Refusals are `ArtifactError` with a `code`: `unknown-kind`, `invalid-content`, `unknown-input`, `too-large`,
`stricter-on-dedup`, `invalid-id`, `unavailable`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The store is plain code behind two seams (`RecordTable`, `BlobStore`); the Cordis row only adapts the DSH storage
domain and the attachment store to them, so the invariants are testable with in-memory fakes.

### Source map

| File | Role |
|---|---|
| [`src/canonical.ts`](src/canonical.ts) | canonical JSON, `sha256`, `hashDomain` (ported from System 1, see Reuse) |
| [`src/envelope.ts`](src/envelope.ts) | zod schemas and types of the envelope and record, the ID rule |
| [`src/artifacts.ts`](src/artifacts.ts) | the store, behind `RecordTable` and `BlobStore` seams |
| [`src/contract.ts`](src/contract.ts) | the `./contract` subpath other packages import from (ADR-0017): the ID helpers, schemas, types and `Context.artifacts` |
| [`src/issues.ts`](src/issues.ts) | `describeIssues`: a zod error as one line, `path.to.field: message` |
| [`src/index.ts`](src/index.ts) | the Cordis row: DSH storage domain and attachment adapters |

[`src/README.md`](src/README.md) lists the same files.

### Tests

[Unit tests](tests/README.md) with in-memory fakes of the DSH table and attachment store; the fake table, like DSH,
applies a write in memory only after it is durable, so a missing per-ID write lock is caught. The booted store over
real DSH storage is covered by the [smoke test](../testing/smoke/README.md).

### Reuse

[`src/canonical.ts`](src/canonical.ts) is ported from System 1 (`tsuuanmi/system` `f199a27`,
`packages/libs/src/canonical.ts`) with the owner's permission; several [tests](tests/README.md) adapt System 1's
artifact conformance suite.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Where the Artifact contract is decided and how it is verified:

- [ADR-0003](../../docs/decisions/ADR-0003-artifact-ids-and-verification-contracts.md) — Artifact IDs and verification
  contracts.
- [Artifact verification architecture](../../docs/architecture/artifact-verification.md) — the implemented rule
  `artifact-id/v1` and how verdicts bind to an Artifact.

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [@system/mcp](../mcp/README.md) owns what a session sees.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Read authorization** — not in M1: there is no read authorization per caller (MVP-0 has one operator).
- **Garbage collection** — not in M1: orphan blobs are never collected (the attachment store never deletes).
- **Listing and search** — not in M1: Artifacts are fetched by ID only.
