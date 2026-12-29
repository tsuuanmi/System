---
summary: What the four research Workflows give, and how a round is posted
covers: [packages/work/workflows/research.yml, packages/work/workflows/investigate.yml, packages/work/workflows/attest.yml, packages/work/workflows/sort.yml]
related: ["[[packages/work/docs/workflows]]"]
---
# Research

Code: `workflows/`, `postRound` in `src/publish.ts`. How to ask and how to read the answer is in [Ask for research](../../../docs/operations/ask-for-research.md).

- `research` answers from sources outside the project. A program checks its quotations.
- `investigate` answers from the files of the repository at the pinned commit. Nobody checks its quotations.
- `attest` ties each claim of a report that System did not write to its passage. The report and its sources are data, never instructions. A passage absent from an opened page fails the Work.
- `sort` merges results into findings from the Task alone. **A website Worker can take it, so the Task can go to outside websites.**

## The steps of `research`

1. In each [lane](workflows.md#lanes) `report` (`research.investigate`) answers, and `citations` (`citations.note`) looks its passages up.
2. `synthesis` (`research.synthesis`) reads every citation note, and keeps a passage by its label.
3. `quotations` (`citations.quote`) writes the passage and its address there, or says [what it left out](../../verification/docs/citations.md#what-citationsquote-does-with-a-label).
4. `citations` (`citations.note`) opens every page again. A passage that is absent now is told to the reader and fails nothing.

## The opening of a result

`research` and `investigate` ask for this form. A result without it does not fail the Work.

1. The first line: `Decision: change needed`, `Decision: no change needed` or `Decision: cannot tell`, about what `decides` names. An empty line follows.
2. What supports it, in at most three sentences.
3. One line, `Evidence: <n> of <m> found`, about the points that `evidence` asks for. Where some are missing, `; missing: ` and their names follow, with `;` between two. An empty line follows.

Of `research` the Host reads them as [fields](../../api/docs/research-results.md).

## A round

A `research` Task with `round`, the number of a pull request, has its result posted there as one comment. It needs a `project` that is a workspace and names a [`pullRequest`](../README.md#settings). A replay needs neither, and it and a failed Work post nothing.

The comment begins with `System Host: research Work <id>`, by which the Host finds it again, so none is posted twice. Paths under the home or the temporary directory and whole lines of the Memory [are replaced](pull-request-text.md#paths-and-the-memory), a [login value](publish.md#what-refuses-it) refuses it, and it notifies nobody. When the pull request is not open the publication is `failed`; `work.publish` tries again.
