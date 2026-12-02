---
level: 1
areas: [governance=governance, requirements=requirement, architecture=architecture, decisions=decision, research=research, proposals=proposal, operations=operations]
id-prefixes: [proposal=PROP, research=RES, decision=ADR]
source-roots: [packages]
forbidden-names: [archive, archives, deprecated, history, legacy, old, temp, temporary]
ledger: governance/retired.md
reachability-depth: 3
review-days: 365
max-lines: 500
reviewed: 2026-11-05
related: [governance/documentation-architecture]
---

# System documentation profile

System adopts its own [Portable Documentation Architecture Standard](documentation-architecture.md).
That is the product-agnostic specification for future repositories. **This
file is only the local System configuration**; do not copy its areas or product
assumptions into another project. For reuse, see [bootstrap](bootstrap.md).

## Active areas and authority

- [Governance](README.md) — documentation standard, tooling and lifecycle.
- [Requirements](../requirements/README.md) — accepted product purpose,
  philosophy and MVP behavior; no shipped implementation is implied.
- [Architecture](../architecture/README.md) — accepted control-plane/DSH
  direction and separate draft interface mechanics.
- [Decisions](../decisions/README.md) — durable architectural rationale.
- [Research](../research/README.md) — external evidence, risks and proposed
  experiments; non-normative.
- [Operations](../operations/README.md) — the runbook for starting, stopping
  and diagnosing the Host.

Other standard areas will be added when source, specific design, validation
or engineering knowledge actually exists.

`.system/` at the root of a repository is System's configuration of that
repository, in every repository System works on (as `.github/` is GitHub's):
`checks.yaml` (the required checks and the Gate paths) and, when its defaults do
not fit, `repository.yaml` (the branch names and the remote). Operator,
2026-12-02: it stays there.

Code formatting is Biome's, configured in `biome.json` at the root (formatter only);
the `format` check in `.system/checks.yaml` enforces it.

## Local identity and graph policy

Typed IDs: `PROP-NNNN` for proposals, `RES-NNNN` for research and
`ADR-NNNN` for decisions. Never reuse IDs. The local `source-roots` are
`packages`: every directory
under them that holds files git does not ignore needs an ownership README, and relevant documents declare
`covers` edges to the source they describe. Use wikilinks for typed
document references and normal Markdown links in routers and for source files.

## Available commands

From the root, using Python 3.8+ and no third-party packages:

| Command | Purpose |
|---|---|
| `python3 scripts/docs.py check` | Structure, identity, local paths and supported graph checks |
| `python3 scripts/docs.py sync` | Generate supported index blocks |
| `python3 scripts/docs.py sync --check` | Verify indexes have no drift |
| `python3 scripts/docs.py trace <path-or-ID>` | Trace declared document edges and inverses; for a source path, the docs whose `covers:` includes it; exit code 3 when no document knows the path or ID (other failures exit 1) |
| `python3 scripts/docs.py impact <base-ref>` | Check changed, covered paths and explicit PR waivers |
| `python3 scripts/bootstrap_docs.py --out <target> --name <name>` | Create a different project's governance skeleton without overwriting files |

CI runs check, sync --check and impact (PR only), plus a bootstrap smoke test.
System's `docs` check also runs impact against the change's base (`SYSTEM_CHECK_BASE`), so a stale
doc fails at the Work that made it stale. A waiver is a line like
`docs-unchanged: docs/architecture/control-plane.md — formatting-only change`, in the PR body, or as a
`Docs-Unchanged: <path> — <reason>` trailer of a commit in `<base>..HEAD` (`git interpret-trailers`).

**Conformance disclosure:** this is a **Level 1** bootstrap checker with
additional limited graph support; not every Level 2/3 check, complete impact
closure, or automated retirement is implemented.

## Change and retirement

One fact, one home. Update the authoritative document with its behavior.
Research and proposals never silently become requirements. Accepted knowledge
is promoted before obsolete documents are retired. For retirement, fold
surviving facts forward, rewrite links, append an [ledger](retired.md) entry
with last live commit/path, and never reuse the ID.
