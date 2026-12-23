---
related: [governance/documentation-architecture, governance/documentation]
---

# Documentation Setup

Use the [Documentation Architecture](documentation-architecture.md) and this
repository's [Documentation Profile](documentation.md). The dependency-free checker
reads the profile and validates the local documents.

## Check a change

Run from the repository root with Python 3.8 or later and Git. Set `BASE_REF` to
the actual PR base branch or commit in your checkout (for example,
`BASE_REF=origin/dev` for a PR targeting `dev`).

```sh
python3 scripts/docs.py check
python3 scripts/docs.py sync --check
python3 scripts/docs.py trace governance/documentation-architecture
python3 scripts/docs.py impact "$BASE_REF"
```

`pnpm check` runs the first and the second too; `impact` it leaves to you and to CI.

The checker exercises the Level 1 profile and some higher-level rules. Its
relative-link check covers inline paths in `docs/`, `README.md` and `AGENTS.md`.
Review heading anchors and links in other Markdown files separately. A passing
run does not certify Level 2 or 3 or replace project CI.

## Add the first area

Create its README and first document together. Register the area in the local
profile and link it from [the docs router](../README.md). Register an ID prefix
only when that area needs one. Use the standard's typed relationships to link
the new document to relevant decisions, references or evidence.
