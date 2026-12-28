---
summary: What the command writes for a Topic, why it refuses a file, and which branch a result goes to
covers: [packages/reports/src/page.ts, packages/reports/src/github.ts]
related: ["[[packages/reports/docs/ask-a-question]]"]
---
# The files it writes

Part of [reports](../README.md). For each Topic, only inside `<directory>/<topic>/`:

| File | The command's part |
| --- | --- |
| `<reports>/<YYYY-MM-DD>.md` | One part for each Question, with that day's newest result |
| `<page>` | One part for each Question, with its newest result |

The day is the one the Work was admitted on, in the time zone of the machine that runs the command. The part of a Question whose file is gone or at rest stays. A result that cannot be read is left out until it can be.

## The markers

The command owns what is between these two lines and nothing else:

```text
<!-- system:results 3f9a0c12be47 -->
<!-- /system:results 3f9a0c12be47 -->
```

A file without them gets them at its end. **To choose the place on a page, write the two lines there yourself**, with any one word of letters and digits in both. The line `system:written` inside them tells the next run what the repository holds.

## A refused file

A file whose markers are not exactly one whole part is refused by name, and nothing is written for its Topic until a person mends it: a marker is missing, doubled or indented, an example of the markers stands on lines of its own, or a file without markers ends inside an unclosed fence.

## Branches and pull requests

A Topic's branches are a series: `research/<topic>`, then `research/<topic>.2`, `.3` and so on. Each has one pull request.

| State | A new result |
| --- | --- |
| A pull request of the series is open | One more commit on its branch, on top of what a person pushed |
| All were merged or closed | The command never moves their branches again. The next branch starts at the tip of `base`, with all results that `base` lacks, also those of a pull request closed without a merge |
| The next branch exists and had no pull request | The commit goes on top, and a pull request is opened |

- **After you change `base`**, delete a branch of the last kind first: it is continued whatever base it was started from. While a pull request that targets another base is open, nothing is written for its Topic.
- A person's text on a finished branch is not carried to the next.
- A pull request closed or merged in the moment of a write still gets the commit.
