---
summary: What each part of `work.report` counts, why Works failed, how its lists are cut, and what it cannot know
covers: [packages/work/src/report.ts]
related: ["[[packages/api/docs/report-schedules]]", "[[packages/api/docs/weeks]]", "[[packages/work/README]]"]
---
# The report

Part of [api](../README.md). Code: `packages/work/src/report.ts`. `work.report` is computed when asked, from the Work records, the git host and the kept [quota readings](../../work/README.md#quota-readings). It is not stored.

- **Period.** A Work is in it by its admission: at or after `since`, before `until`.
- **Group.** A pull request, the Work that opened it and each repair that names that Work, whenever admitted and also when it failed. A group is in the period by the Work that opened it. So a repair whose first Work is before the period is in `works` and in no group.

| Part | What it gives |
| --- | --- |
| `works` | How many, by Workflow and by status |
| `workflows`, `projects` | [What each Workflow and Project took](#workflows-and-projects) |
| `pullRequests` | [The groups by the state of their pull request](#pull-requests) |
| `acceptedOutcomes` | The groups whose pull request is merged, with the tokens, cost and Worker time of all their Worker Attempts, failed ones and repairs included |
| `criteria` | Of the first Works, those that start from a commit and are no repair: how many criteria the last report of a Worker gave (`declared`) and called `met`. A Work without a report is in `worksWithoutReport` only |
| `timeToMerge` | For merged groups, from the first Work's admission to the merge |
| `failures` | The failed Works by [class](#classes-of-failures), with their IDs; those of class `other` by reason too |
| `workers` | The Attempts of each Worker by how they ended, how often it was `unavailable`, and the median duration. It shows which Accounts carry the work and which fail, not the quality of a text |
| `schedules`, `scheduleDuration`, `dueTimes` | [The Schedules of the report](report-schedules.md) |
| `replays` | For each label, the Works submitted with `--replay <label>` ([the set](../../../.agents/replay/README.md)). A replay is in none of the other figures |
| `weeks` | [What each Account lost of each week](weeks.md) |

`criteria` is the Workers' own statement, not a Verdict. It moves only with the Works that failed on a criterion, which open no pull request, and with the criteria left to the Check, which are declared and not met.

## Cost and times

A figure a Runtime did not report is not guessed. `attemptsWithoutUsage` says how many Attempts reported no tokens, and `attemptsWithoutCost` how many reported some figure and no `costUsd`. One that reported only its duration is in both. **A `costUsd` of 0 beside an `attemptsWithoutCost` above 0 is a cost not reported, not a free run.**

Website Accounts report no tokens: between them and others only Attempts and time compare.

Times have `count`, `medianMs` and `longestMs`, and those of Schedules and Projects also `p95Ms`. An empty sample has only `count: 0`.

## Pull requests

- `mergedRepairedInside` counts the merged ones that were repaired, every time [inside their `development` Work](../../work/README.md#review-and-repairs-inside-a-work). `repairWorks` counts such a repair like a repair Work.
- The git host is asked for the recorded ones by number, however old: at most 100 of one repository in a call, five calls at once, 10 seconds for a call and 20 for all.
- `unknown` has those it does not name, those of a call that fails (`gh` missing or signed out, for example) and those without an answer in time, each with the reason. The rest of the report is given all the same.

## Classes of failures

The class is read from the record, not from the words of a reason. One exception: for a repair inside a Work that no Worker was asked for, the start of the Host's reason tells `no-worker` from `other`.

| Class | Meaning |
| --- | --- |
| `criterion-not-met`, `check-failed`, `check-no-verdict` | As named |
| `attempt-lost` | The last Attempt of the failed step was `lost`, also where the first `lost` one ended the Work |
| `no-worker` | A Worker step is still pending: no Worker had quota, was signed in, was capable, took so long a text or was another than the writer; or the Work's own branch was already there, or the Host could not carry out the move. The class does not tell them apart |
| `branch-not-made` | Every step succeeded, or a Check with a review after it, and no branch or no candidate was made |
| `other` | With its reason. Also a Work that [reviews its change](../../work/README.md#review-and-repairs-inside-a-work) and could not put a result on its pull request, or whose pull request was closed or moved before a repair |

## Workflows and Projects

Both sum the Worker Attempts, failed ones and repairs included. Checks and the steps the Host does itself (the providers `citations` and `engineering`) use no Account's quota and are left out.

- `workflows` has one entry for each Workflow, all its versions together.
- `projects` has one entry for each Project, and one with `project: null` for the Works that name none. `direct` has the Works submitted directly, `scheduled` those of Schedules, and `providers` the sums of both by provider, the part of a Worker's ref before `/`.
- `waiting` counts the running Works with no Attempt running now, of a Worker or of the Check. A Work whose publication is pending after its end is neither `running` nor `waiting`.
- `toFirstDispatch` is the time from admission to the first dispatch of a step.

## Long lists

`failures` and `pullRequests.unknown` are each whole up to 64 KiB of JSON. A longer one is cut to what fits, with each reason at most 300 characters. The `reason` of the last entry shown says how many pull requests, or failed Works, are left out. It is no field of its own, because a client may refuse a field it does not know.

In a long `failures`, Works of one class whose reasons differ only in what [`status`](status.md#works-that-ended) takes out are one entry. It names its first 20 Works, and its `reason` says how many more it has. The classes without a reason come first, then the entries with the most Works.

Every count is over all, those left out too. To see them, ask for shorter periods. No other list of Works is cut.

## What it cannot know

- A Work without a pull request (prose, or a workspace without a destination) is in no group: the report does not say whether its result was used. For a `research` result the [mark](../../research/README.md#what-is-here) in `research.list` tells.
- A `review` Work and a research Work that posted to a round are in no group; their cost is in `workflows`.
- What the operator did is in no record.
