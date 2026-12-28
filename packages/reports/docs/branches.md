---
summary: Which branch and pull request a new result goes to, and what happens after one is merged, closed or deleted
covers: [packages/reports/src/github.ts]
related: ["[[packages/reports/docs/files-it-writes]]", "[[packages/reports/README]]"]
---
# Branches and pull requests

Part of [reports](../README.md). Code: `carry` in `src/index.ts`, and the calls of GitHub in `src/github.ts`. A Topic's branches are a series: `research/<topic>`, then `research/<topic>.2`, `.3` and so on. Each has one pull request.

| State | A new result |
| --- | --- |
| A pull request of the series is open | One more commit on its branch, on top of what a person pushed. With several open, the newest one |
| All were merged or closed | Their branches are finished: the command never moves them, whether they are kept, pushed to or deleted. The next branch starts at the present tip of `base` with one commit, and a pull request is opened. It also brings the results that `base` lacks, such as those of a pull request closed without a merge |
| The next branch exists and had no pull request | It is a run that stopped half way, or a person's work: the commit goes on top, and a pull request is opened |

**After you change `base`**, delete a branch of the last kind first: it is continued whatever base it was started from. While a pull request that targets another base is open, nothing is written for its Topic.

With no pull request open, one is opened only for a result that neither `base` nor any closed pull request of the series holds. With one open, a run writes what its branch does not hold. So an older pull request that is reopened after a later one was merged gets a commit with results that `base` already has. A person's text on a finished branch stays there and is not carried to the next.

## Closed during a run

The command asks a pull request's state just before it moves the branch. One found closed leaves the branch as it was, and the next run opens another. GitHub cannot make the two one step: a pull request closed or merged in that moment still gets the commit, and one reopened during a run can leave two of the series open.
