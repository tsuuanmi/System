---
summary: How many reviews a change needs before the gate answers merge, and which of them count
covers: [packages/gate/src/index.ts]
related: ["[[packages/gate/docs/conditions]]", "[[packages/gate/docs/listed-files]]", "[[packages/work/README]]"]
---
# Reviews

Part of [gate](../README.md). A review is a `review` Work that succeeded, or the review step of a `development` Work that a commit of the pull request names. It counts when its text ends with the [fixed line](../../work/workflows/review.yml).

## How many

Lines are those added or deleted outside tests (`packages/*/tests/`, `*.test.ts`) and documents (`*.md`). Each row that fits holds, and one review can serve several.

| The change | Needs |
| --- | --- |
| Any, but for the last row | One review of the head |
| More than 200 lines | Reviews by two Accounts, one of the head, the other of it or of [an earlier one](#an-earlier-review-of-a-large-change) |
| Touches what is [listed for two reviews](../src/rule.ts), or a review of any head names the kind `check` | Reviews of the head by two Accounts |
| A test file has fewer tests or calls of `assert` than before | One review of the head that names no weakened test |
| A new line of a test file [names a skip and begins with none](listed-files.md#skipped-and-isolated-tests) | The same, by version 8 or later of the Workflow `review` |
| Touches what is [listed for one review](../src/rule.ts), or changes a test file and has 0 lines | One review of the head |
| At most 20 lines, nothing asked, and none of the rows between | None |

For a login a review counts only when its Account wrote no part of the change and its Workflow is of version 8 or later.

**Without a review** the Coordinator's own reading must cover what the `met:` line says. An earlier review that named anything, or has no readable line, makes one of the head needed.

## Which head it read

A review of an earlier commit counts as one of the head when every later commit is a merge of `dev` exactly as git makes it alone, without a conflict.

### An earlier review of a large change

It counts as one of the two while at most 200 such lines came after it. A merge of `dev` that git makes alone adds none, a binary file more than 200. It does not count when its head was pushed over, or its Account may have written a part of the change.
