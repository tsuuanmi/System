---
id: ADR-0033
type: decision
status: superseded-in-part
date: 2026-12-09
summary: "An Item is one YAML file per Item in its repository, validated by the zod schema item@1, with a generated JSON Schema; its state is computed from Works; Claims can be released; MCP is the main way to write Items and to query status, with typed output and subscribable Item resources; STATUS.md is migrated once and read for one more release."
related: [ADR-0019, ADR-0029]
---

# Items are schema files

Status: superseded in part. Decisions not listed here still stand.

| Decision | Replaced or amended by |
|---|---|
| subscribable Item resources | replaced by [ADR-0035](ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md): Item resources are readable, not subscribable |

Settled by the operator on 2026-12-09 (Intent `5bd55ddadb12`).

## Context

An Item is a single Markdown line in `STATUS.md`. Regular expressions parse it in `packages/work/src/status-parse.ts`
and `packages/work/src/anchors.ts`: the ID, the markers `(after:)`, `(released:)`, `(intent:)`, `(workflow:)` and
`(branch:)`, and the Anchors of [ADR-0029](ADR-0029-an-item-line-rests-on-checked-anchors.md) written as
`` `path`: "excerpt" `` inside free text. The files, the tests and "done when" exist only as prose, so only an
advisory lint warns when they are missing. A line that no longer holds stays in the file until someone notices it.
A report cannot ask how many Items of an Intent are done, because an Item has no fields to query.

STATUS.md is the only Item store that System reads, in this repository and in DNA (10 Items).

## Decision

1. **One file per Item.** An Item is `.system/items/<id>.yaml` in its repository. The file's location names the
   repository, so there is no `repo` field.
2. **The schema is zod, `item@1`.** Zod is how every Artifact kind of System is defined. A JSON Schema 2020-12 file
   `.system/item.schema.json` is generated from it for editors and other tools, and a test keeps the two equal.
   The fields are:
   - `id`, `title`, `goal`;
   - `anchors[]` of `{path, excerpt}`;
   - `files[]` of `{path, why, new}`;
   - `tests[]` of `{path, name, redFirst}`, and `entry` or `entryNone`;
   - `doneWhen[]`, each optionally pointing at a test;
   - `after[]`, `released[]`, `intent`, `workflow`, `branch`;
   - `tier`, never a model name, and optional `runtimes[]`;
   - `invariants[]`, `outOfScope[]`.
3. **State is computed, never stored.** todo, doing and done come from Works, as they do today. A done Item's file
   stays in the repository. `status` and reports also flag a `stale` Item, one whose Anchors no longer hold at the
   integration tip, and an idle Claim, one with no Work for N days, N read from config.
4. **Claims are System data and can be released** (`item.release`).
5. **MCP is the main way in.**
   - `item_new` and `item_update` check the schema and the Anchors when they write. A hand edit is checked by a
     repository check.
   - Every operation returns a versioned zod output schema; its MCP tool declares `outputSchema` and returns
     `structuredContent`.
   - `items.query` filters by repository, Intent, state and date.
   - The resources `system://items/<repo>` and `system://item/<repo>/<id>` notify their subscribers from
     `work.changed`.
6. **The Task of an Item carries the file.** It holds an `item@1` Artifact and the commit the file was read at. The
   Anchor rule of ADR-0029 reads `anchors[]` instead of the line. `plan` proposes Item files.
7. **Migration.** `system items migrate` converts a STATUS.md once. The release after it still reads STATUS.md
   (N-1), and the release after that removes the reader. Until the migration is done, the Items of this change are
   written in STATUS.md.

## Considered

- **Item records in the Artifact store only:** these lose git history and review in pull requests, and the Anchor
  rule could no longer be checked at the commit that wrote the Item.
- **GitHub Issues:** these need the network and GitHub credentials, and they have no schema that System controls.
- **A hand-written JSON Schema:** this makes two sources for one fact.
- **A `model` field:** a model name ties an Item to one Runtime. Accounts already map a tier to their own model.

## Consequences

- Two Works that each add an Item no longer edit the same file.
- A malformed Item fails when it is written, not when a Worker reads it.
- MCP standardization to the 2026-07-28 specification (research in pull request #1027) is a later Intent. It starts
  once the `research` Workflow works again.
