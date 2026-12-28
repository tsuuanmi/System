---
summary: How many reviews a change needs before the gate answers merge, which of them count, and what one names
covers: [packages/gate/src/index.ts]
related: ["[[packages/gate/docs/conditions]]", "[[packages/gate/docs/listed-files]]", "[[packages/work/README]]"]
---
# Reviews

Part of [gate](../README.md). Code: `src/index.ts`. A review is a `review` Work, or the review step of a `development` Work that a commit of the pull request names. Its text ends with the fixed line that the [Workflow](../../work/README.md#review) asks for, bare or in one pair of backticks.

## How many

The size of a change is the lines added or deleted outside tests (`packages/*/tests/` and `*.test.ts`) and documents (`*.md`). Each row that fits holds.

| The change | Needs |
| --- | --- |
| Any, but for the last row | One review of the head |
| More than 200 lines | Workers of two Accounts have reviewed the pull request, each with the fixed line, at this head or [an earlier one](#an-earlier-review-of-a-large-change); one has read the head |
| Touches what [the list](listed-files.md) says leads to two reviews, or a review of any head of the pull request names the kind `check` | Workers of two Accounts have reviewed the head, whatever the size. The same two serve all of it |
| A test file has fewer tests or fewer calls of `assert` than before | One review has read the head, whatever the size, and names no weakened test |
| A new line of a test file [names a skip and begins with none](listed-files.md#skipped-and-isolated-tests) | The same, by version 8 or later of the Workflow `review`, which says what to count |
| Touches what the list says leads to one review, or changes a test file and has 0 lines outside tests and documents | One review has read the head, whatever the size |
| At most 20 lines, nothing that is asked, and nothing of the rows before but the first | None |

For a login a review counts only when its Account [wrote no part of the change](#who-wrote-the-change) and its Workflow is of version 8 or later, which says when to name `credentials`.

**Without a review** the `met:` line says what the Coordinator's own reading must cover. A review of the head still holds the merge as below. An earlier review that named anything, or whose line cannot be read, makes one of the head needed.

The `missing:` line says which review was not counted and why. The `met:` lines name every review that was counted, a `review` Work or the Attempt of a review step, and what to tell the operator after the merge. `system work show` gives the head a review read.

## Which head it read

A review of an earlier commit counts as one of the head when every later commit is a merge of `dev` whose tree is exactly what `git merge-tree` gives for its two parents. A merge that needed a conflict solved or was edited by hand, and any other commit, ends that.

### An earlier review of a large change

With more than 200 lines, a review of an earlier head counts as one of the two while at most 200 such lines came after it.

- Counted are the lines that the head has beside git's own merge of the earlier head and the `dev` it holds. So a conflict solved by hand counts, and a merge that git makes alone does not.
- A file that is binary on either side counts as more than 200.
- A review of a head that is not at hand, as one pushed over, does not count.
- An Account that may have written a part of the change is not counted for an earlier head.

### Who wrote the change

The trailer `Attempt:` of each commit names a Work, and the Account of every Attempt of that Work is a writer, but for a step right after a Check, which reads the change. An Attempt that left nothing cannot be told from one whose record names no change, which [is a writer](../../work/README.md#review), so its Account is one too.

## What a review names

| It names | Then |
| --- | --- |
| An important finding, at the head | `not-yet`. The higher of two numbers counts: that of the line, and that of the short part above it |
| A deleted, skipped, loosened or isolated test, at any head | `ask` |
| The kind `credentials`, `permissions`, `merge-rule`, `ci` or `dependency`, at any head | `ask` |
| The kind `check`, at any head | Two reviews of the head are needed. In the line of a `review` Work of a version before 6 it can mean CI, so there `ask` instead |
| Nothing that can be read: a review of the head without the fixed line | `ask` beside as many as are needed that end with it, else `not-yet` |

The line says which review, and whether it read an earlier head.

A fault older than the change is not in the number of important findings ([what the reviewer counts](../../work/README.md#review)). One that the line does count gives `not-yet` also when the Coordinator finds it older than the change, and the Coordinator decides there, by [step 6](../../../.agents/skills/orchestration/SKILL.md#6-merge).
