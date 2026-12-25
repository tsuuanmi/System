---
level: 1
areas: [governance=governance, requirements=requirement, architecture=architecture, decisions=decision, research=research, operations=operations]
id-prefixes: [decision=ADR, research=RES]
source-roots: []
forbidden-names: [archive, archives, deprecated, history, legacy, old, temp, temporary]
ledger: governance/retired.md
reachability-depth: 3
covers: [scripts/docs.py]
related: [governance/documentation-architecture]
---

# Documentation Profile

System adopts the [documentation rules](documentation-architecture.md) with a Level 1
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
| An option awaiting a decision | In a decision record with the status `proposed`: problem, options, trade-offs and acceptance criteria. |

Register a new area and its ID prefix with its first real document. Use typed links
to refer to the owning document rather than copying its content. When retiring a
document, move surviving facts to their canonical home. One that had an ID gets a row
with its old full text in the [retirement ledger](retired.md).

## Check a change

Run from the repository root with Python 3.8 or later and Git. Set `BASE_REF` to
the pull request's base (for example, `BASE_REF=origin/dev`).

```sh
python3 scripts/docs.py check
python3 scripts/docs.py sync --check
python3 scripts/docs.py trace docs/requirements/purpose.md   # a document you changed
python3 scripts/docs.py impact "$BASE_REF"
```

`pnpm check` runs the first and the second too; `impact` it leaves to you and to CI, which runs it only on a pull request that touches documents or the checker.
The link check covers inline paths in `docs/`, `README.md` and `AGENTS.md`: review
heading anchors, and links in other Markdown files, separately.

## Decisions by functional area

A decision record covers one functional area, not one change: the boundaries of
the control plane, Work and evidence, the Host and its Coordinators, authority and
isolation, integration and release, Worker runtimes, the MCP
surface, the Development phase, the Task and its pull request. Building System teaches things that change
a decision. When that happens, amend the record of its area in place:

1. Change the text so that it states the current decision.
2. Set `date` to the day of the amendment.
3. Add one line to its `## Changes` list: the date, what changed and why. An edit
   that changes no decision gets no line.

Open a new record only for an area no record covers. Git keeps the earlier text,
so a record is never copied into a successor to change one paragraph.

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
