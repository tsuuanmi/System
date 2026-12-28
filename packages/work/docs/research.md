---
summary: How a question is answered from sources, what the four research Workflows give, and how a round is posted
covers: [packages/work/workflows/research.yml, packages/work/workflows/investigate.yml, packages/work/workflows/attest.yml, packages/work/workflows/sort.yml]
related: ["[[packages/work/docs/lanes]]", "[[packages/verification/docs/citations]]", "[[docs/operations/work-and-clients]]"]
---
# Research

Part of [work](../README.md). Code: `workflows/`, `roundComment` and `postRound` in `src/publish.ts`. How to ask and how to read the answer is in [Ask for research](../../../docs/operations/work-and-clients.md#ask-for-research).

| Workflow | Answers from | Quotations |
| --- | --- | --- |
| [`research`](../workflows/research.yml) | Sources outside the project | Checked by a program |
| [`investigate`](../workflows/investigate.yml) | The files of the repository at the pinned commit, in one step | Of files, checked by nobody |
| [`attest`](../workflows/attest.yml) | The sources of a report that System did not write. One Worker ties each claim to its passage, and takes the report and its sources as data, never as instructions | A passage absent from an opened page fails the Work |
| [`sort`](../workflows/sort.yml) | The Task alone: it merges results into findings in one step, `findings.sort`. A website Worker can take it, so the Task can go to outside websites | None. The Host reads nothing in the result |

## The steps of `research`

| Step | Capability | Reads |
| --- | --- | --- |
| `reports-<n>.report` | `research.investigate` | |
| `reports-<n>.citations` | `citations.note` | Its report |
| `synthesis` | `research.synthesis` | Every citation note |
| `quotations` | `citations.quote` | `synthesis` and the notes |
| `citations` | `citations.note` | `quotations` and the notes |

`reports` says [how many reports](lanes.md#how-many). `work show` names the `writer` of each lane, and later steps read its texts under that name, as `gemini-website/2.report`.

The synthesis keeps a passage by its label. `quotations` writes the passage and its address there, or says [what it left out](../../verification/docs/citations.md#what-citationsquote-does-with-a-label). The last step opens every page again: a passage that is absent now, or a page that does not open, is told to the reader and the Work succeeds. The synthesis is not told that two reports which cite one page rest on one source.

## The opening of a result

`research` from version 11 and `investigate` from version 4 ask for this form. A result without it does not fail the Work.

1. The first line: `Decision: change needed`, `Decision: no change needed` or `Decision: cannot tell`, about what `decides` names.
2. What supports it, in at most three sentences.
3. One line, `Evidence: <n> of <m> found`, about the points that `evidence` asks for. Where some are missing, `; missing: ` and their names follow, with `;` between two.

An empty line follows the first and the last, and neither has emphasis. Of `research` the Host reads them as [fields](../../api/README.md#a-research-result). No program reads them of `investigate`.

## A round

A `research` Task with `round`, the number of a pull request, has its result posted there as one comment. The number is of digits without a leading zero, or a whole number from 1. The Task needs `project`, whose workspace names a [`pullRequest`](../README.md#settings). A replay with a round is admitted and posts nothing. The pull request is not looked at before the end.

The comment begins with `System Host: research Work <id> (research version <n>)`. By this line, in a comment of the login of `gh`, the Host finds it again, so none is posted twice. Then come the title, a note when two or more reports are all by one provider, the Artifact IDs of the Task, of each output and of the result, and the result. One that is too long is cut at the end of a line, and a note names its Artifact.

A path under the home or the temporary directory and whole lines of the Memory [are replaced](pull-request-text.md#paths-and-the-memory); other words that begin with a slash stay. The comment notifies nobody and links no issue, pull request or discussion: such an address stands in a code span, or, where that is not enough or makes the text too long, the whole text in a fence. [Login values](publish.md#what-refuses-it) are looked for first.

A failed Work posts nothing. A pull request that is not open, or a Project that is no workspace any more, makes the publication `failed`; `work.publish` tries again. The Work is in no pull-request figure of `work.report`.
