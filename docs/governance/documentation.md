---
level: 1
areas: [governance=governance, requirements=requirement, architecture=architecture, decisions=decision, research=research, operations=operations]
id-prefixes: [decision=ADR, research=RES]
source-roots: []
forbidden-names: [archive, archives, deprecated, history, legacy, old, temp, temporary]
ledger: governance/retired.md
reachability-depth: 3
review-days: 365
max-lines: 500
covers: [scripts/docs.py]
related: [governance/documentation-architecture]
---

# System documentation profile

System adopts the [portable standard](documentation-architecture.md) with a Level 1
target. The active areas and ADR/RES ID prefixes are listed above. Source roots
stay empty until this repository has implementation. See the [v1 documentation
map](v1-migration.md) for historical IDs and pinned originals.

| If you are writing… | Put it here |
| --- | --- |
| An entry point or navigation | In the nearest README: scope and links, not repeated facts. |
| Instructions for a task | In a how-to: prerequisites, steps, expected result and recovery. |
| A lasting architectural choice | In an ADR: context, alternatives, decision and consequences. |
| An investigation | In research: question, sources or method, findings and limits. |
| An option awaiting a decision | In a proposal: problem, options, trade-offs and acceptance criteria. |

Register a new area and its ID prefix with its first real document. Use typed links
to refer to the owning document rather than copying its content. When retiring a
document, move surviving facts to their canonical home and record the old full text
in the [retirement ledger](retired.md).
