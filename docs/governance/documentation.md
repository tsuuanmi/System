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

# Documentation Profile

System adopts the [portable standard](documentation-architecture.md) with a Level 1
target. The active areas and ADR/RES ID prefixes are listed above. Source roots
stay empty during the Development phase: a package keeps one README at its root,
which the checker does not require in each of its directories. `covers` binds
changes to the checker to this profile.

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

## Names and diagrams

Use stable, descriptive kebab-case paths and short noun-phrase titles, such as
`vision.md`, `purpose.md`, and `system-architecture.md`. Keep IDs in the file name
and metadata for ADRs and research; keep H1 titles free of the ID so indexes do not
repeat it. Rename links and typed relations together.

Use [Mermaid in Markdown](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/creating-diagrams)
for versioned diagrams. Use [system context](https://c4model.com/diagrams/system-context)
and [container-style](https://c4model.com/diagrams/container) views at separate levels,
and a sequence diagram for interactions over time. A diagram is a view of the
design, not a claim about its deployment.
