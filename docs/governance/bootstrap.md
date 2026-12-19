---
related: [governance/documentation-architecture, governance/documentation]
---

# Documentation Setup

Use the [Documentation Architecture](documentation-architecture.md) and this
repository's [Documentation Profile](documentation.md). The dependency-free checker
reads the profile and validates the local documents.

## Check a change

Run from the repository root with Python 3 and Git. For `<base-ref>` use the actual
PR base branch or commit, available in the local checkout.

```sh
python3 scripts/docs.py check
python3 scripts/docs.py sync --check
python3 scripts/docs.py trace governance/documentation-architecture
python3 scripts/docs.py impact <base-ref>
```

The checker exercises the Level 1 profile and some higher-level rules. It does not
certify Level 2 or 3, check every heading anchor, or replace project CI.

## Add the first area

Create its README and first document together. Register the area in the local
profile and link it from [the docs router](../README.md). Register an ID prefix
only when that area needs one. Use the standard's typed relationships to link
the new document to relevant decisions, references or evidence.
