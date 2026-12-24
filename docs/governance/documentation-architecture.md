---
related: [governance/documentation]
---

# Documentation Architecture

The rules for documents in this repository: one authoritative home per fact, explicit
relations, generated indexes, and retirement on evidence. The
[profile](documentation.md) sets the areas and limits. MUST, SHOULD and MAY are
normative. A rule with an ID outside `DOC-AUTH` is one that
[`docs.py`](../../scripts/docs.py) checks.

## Authority

| Area / type | Owns | Authority |
|---|---|---|
| requirements / requirement | required behavior, verifiable outcomes | canonical / living |
| architecture / architecture | responsibility boundaries, invariants, data flow | canonical / living |
| operations / operations | readiness, runbooks and playbooks | canonical / living |
| governance / governance | document policy, ownership and retention | canonical / living |
| decisions / decision | accepted and rejected durable rationale | historical |
| research / research | experiments, comparisons, unadopted findings | exploratory |

Research and proposals are **never** silently treated as requirements or deployed
architecture. Source and tests are the final observable reality; where they conflict
with a normative document, reconcile both.

- **DOC-AUTH-001:** One fact MUST have one canonical home. Readers link to it instead of
  copying it; current and proposed behavior MUST be labeled.
- **DOC-AUTH-002:** A behavior change MUST update its governing documentation in the same
  change. An obsolete fact is corrected in place or retired.
- **DOC-AUTH-003:** Source-local documentation MUST stay with the owning source package.

## Metadata

Front matter is flat YAML between `---` lines: scalars, inline lists or lists of scalars;
dates are YYYY-MM-DD. The keys are `type`, `status`, `id`, `date`, `created`, `summary`,
`owners`, `reviewed`, `implementation`, `unverified`, `family`, `family-labels` and the
[relations](#relations-and-links). The profile adds `level`, `areas`, `id-prefixes`,
`source-roots`, `forbidden-names`, `ledger`, `reachability-depth`, `review-days` and `max-lines`.

| Type | Valid status |
|---|---|
| living types | draft, active, deprecated (active when absent) |
| decision | proposed, accepted, rejected, superseded, superseded-in-part, deprecated |
| proposal | draft, proposed, accepted, rejected, implementing, implemented, superseded, withdrawn |
| research | active, concluded, promoted |

- **DOC-ID-001:** Every document MUST have one type, from its front matter or its area, and
  only known keys.
- **DOC-ID-002:** The ID of a decision or research record MUST have its type's prefix, begin
  the file name and be unique.
- **DOC-ID-003:** The status MUST fit the type. A document with an ID declares it, and a
  proposal its creation date.

## Relations and links

Only the **downstream** document declares a relation; the checker computes the inverse. A
target is an ID (`ADR-0001`) or a path under `docs/` without `.md`.

| Field | Authored in | Points to |
|---|---|---|
| implements | architecture | requirement |
| decided-by | living document | governing decision |
| covers | any | source, test or configuration paths (globs) |
| verified-by | requirement | tests or validation documents |
| supersedes | newer proposal or decision | prior record |
| evidence | proposal or decision | research |
| related | any | another relation |

- **DOC-LNK-001:** A relative Markdown link MUST stay inside the repository and resolve to
  an existing path.
- **DOC-LNK-002:** A wikilink MUST resolve to one document.
- **DOC-LNK-005:** The target of a relation MUST resolve; a glob matches at least one file.
- **DOC-GRF-001:** Every document except routers and the ledger MUST declare at least one
  relation.
- **DOC-GRF-002:** Every document MUST be reachable from `docs/README.md` within the
  profile's `reachability-depth`.

## Structure and generated blocks

A README routes: it says what belongs in its folder and names the entry points.

- **DOC-STR-001:** Every directory under `docs/` MUST have a `README.md`.
- **DOC-STR-002:** So MUST every source directory under the profile's `source-roots`.
- **DOC-STR-003:** No `docs/src` mirror, and no `topic.md` beside `topic/`.
- **DOC-STR-004:** Names MUST avoid the profile's `forbidden-names`.
- **DOC-GEN-001:** A block between `<!-- docs:begin index:<type> -->` and
  `<!-- docs:end index:<type> -->` is written by `docs.py sync`, never by hand.
  `sync --check` fails when one is stale.

## Retirement and impact

Retire a document only after its current facts are in living documents and the links to it
lead to a successor or the [ledger](retired.md). The ledger row names the outcome, the
successor, the date and the last full text at its commit. A partly superseded record stays
until its surviving part has moved.

- **DOC-RET-002:** An ID in the ledger MUST NOT be that of a live document: a retired ID is
  never reused.
- **DOC-IMP-001:** A change to a path that a document `covers` MUST change that document
  too, or [waive it](../../.agents/skills/docs/SKILL.md#3-check) with a reason.

Level 1 is the `DOC-STR` and `DOC-ID` rules and `DOC-LNK-001`; level 2 adds links,
relations and generated blocks, level 3 retirement and impact.
