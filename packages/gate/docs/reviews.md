---
summary: Whether a change needs a review before the gate answers merge, which one counts, and what one names
covers: [packages/gate/src/index.ts]
related: ["[[packages/gate/docs/conditions]]", "[[packages/gate/docs/listed-files]]", "[[packages/work/README]]"]
---
# Reviews

Part of [gate](../README.md). A review is a `review` Work that succeeded, or the review step of a `development` Work that a commit of the pull request names. It counts when its text ends with the [fixed line](../../work/docs/review.md).

## Which change needs one

One review of the head is enough for every change. Lines are those added or deleted outside tests (`packages/*/tests/`, `*.test.ts`) and documents (`*.md`).

| The change | Needs |
| --- | --- |
| At most 20 lines, nothing asked, and none of the rows below | None |
| More lines, something asked or [listed for one review](listed-files.md#one-review), a review of any head that names the kind `check`, or a changed test file and 0 lines | One review of the head |
| A test file has fewer tests or calls of `assert` than before | One that names no weakened test |
| A new line of a test file [names a skip and begins with none](listed-files.md#skipped-and-isolated-tests) | The same, by version 8 or later of the Workflow `review` |

For a login it counts only when its Account [wrote no part of the change](#who-wrote-the-change) and its Workflow is of version 8 or later.

**Without a review** the Coordinator's own reading must cover what the `met:` line says. An earlier review that named anything, or has no readable line, makes one of the head needed.

## Which head it read

A review of an earlier commit counts as one of the head when every later commit is one of these:

- a merge of `dev` exactly as git makes it alone, without a conflict;
- an edit of nothing but documents (`*.md`) that gives no reason to ask or for a review, by [file or part](listed-files.md). A renamed file counts by both paths.

What it found important, or a missing last line, holds until a review that counts read a head with a later edit of documents. That review must have been asked for after the earlier one ended, so that it can be given the finding.

### Who wrote the change

A writer is the Account of every Attempt of a Work that the trailer `Attempt:` of a commit names, but not of a step right after a Check, which reads the change.

## What a review names

| It names | Then |
| --- | --- |
| An important finding, at the head | `not-yet`. The higher number counts, of the line or the short part above it |
| A deleted, skipped, loosened or isolated test, or the kind `credentials`, `permissions`, `merge-rule`, `ci` or `dependency`, at any head | `ask` |
| The kind `check`, at any head | One review of the head, which can be this one. From a `review` Work before version 6, `ask` instead |
| Nothing readable: a review of the head without the fixed line | `ask` when another that counts ends with it, else `not-yet` |

A counted fault older than the change gives `not-yet` too; the Coordinator decides by [step 6](../../../.agents/skills/orchestration/SKILL.md#6-merge).
