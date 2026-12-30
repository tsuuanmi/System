---
<<<<<<< HEAD
summary: What the two research Workflows give, step by step
=======
summary: How the result of a research round is posted on a pull request
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
covers: [packages/work/workflows/research.yml, packages/work/workflows/investigate.yml]
---
# Research

<<<<<<< HEAD
Code: `workflows/`. How to ask and how to read the answer is in [Ask for research](../../../docs/operations/ask-for-research.md).

- `research` answers from sources outside the project. A program checks its quotations.
- `investigate` answers from the files of the repository at the pinned commit. Nobody checks its quotations.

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
=======
A `research` Task with `round` has its result posted on that pull request.

The comment begins with `System Host: research Work <id>`, by which the Host finds it again, so none is posted twice. Paths under the home or the temporary directory and whole lines of the Memory are replaced, a [login value](publish.md#what-refuses-it) refuses it, and it notifies nobody. When the pull request is not open the publication is `failed`; `work.publish` tries again.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
