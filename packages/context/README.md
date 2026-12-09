# @system/context

**Experimental, non-mounted L1 library.** Artifact-backed tool result views and complete-source paging. It does not modify Worker prompts or native Claude/Codex tools, own a new store, register a Cordis row, authorize a tool, or decide a Verifier's verdict.

## API

- `captureContext(store, raw, options)`: store the **full original UTF-8 bytes** as an existing `file@1` Artifact before producing a bounded view. A failed write returns no view. `classification` is mandatory; the caller must classify its source correctly and ensure the Worker has access to it. `workId` and `attemptId` are optional lineage metadata.
- `readContextPage(store, source, offset?, length?)`: re-read the original Artifact, check exact length + raw SHA-256, decode strict UTF-8, return a page with Unicode code-point offsets. Only authorized trusted callers may expose bytes from a classified Artifact; this library does not implement authentication.

The result has `source.artifactId`, `source.rawSha256`, `source.rawBytes`, `kind` (`full`, `compact`, `preview`) and `incomplete`. Compacted JSON is semantically complete; previews of large arrays show **whole** records only, with omitted count. Text previews never cut a line. A preview is a navigation hint, **not** a verifiable evidence source. The Verifier must independently read the original bytes / Artifact.

### Example (not wired into the Host)

```ts
const view = await captureContext(artifacts, toolOutput, {
  classification: 'local-private',
  producer: { type: 'system', ref: 'authorized-tool-bridge' },
  workId,
})
// Give the Worker view.text and view.source, not an unmarked truncated result.
// The bridge must enforce access before exposing pages from that source.
const firstPage = await readContextPage(artifacts, view.source, 0, 6000)
```

## Limits / security

- Character budget is 512–24,000 characters (default 6,000); a source above 100 million UTF-16 units is rejected. The library currently reads the entire source into memory for each page; it is a bounded prototype, **not** a streaming large-file reader.
- `@system/artifacts` owns durable storage, deduplication and classifications. There is no temp SQLite database, automatic eviction, second Artifact ID scheme or new DSH row.
- Callers must handle scope, disclosure, redaction, quotas and classification before saving/showing a result. Untrusted source text remains data, never System instructions.
- A future bridge to selected System-managed tools requires permission checks, real-Host integration tests, and an A/B comparison on verified outcomes. Native tool output inside subscription CLIs is **not** intercepted here.
- Full bytes and their hash remain authoritative. A preview can omit decisive facts; a Worker must be told that it is incomplete and allowed to re-open the original.

Tests: [`tests/context.test.ts`](tests/context.test.ts). Architecture: [context and proof coverage](../../docs/architecture/context-and-proof-coverage.md).
