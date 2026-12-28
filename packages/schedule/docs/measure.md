---
summary: How the Schedules of a serving Host are measured against the seven limits of the case, and what each number leaves out
covers: [packages/schedule/bin/measure.ts, packages/schedule/cases/schedules.yml]
related: ["[[packages/schedule/docs/faults]]", "[[packages/schedule/docs/due-times]]", "[[packages/verification/docs/engineering]]"]
---
# The Schedule case

Part of [schedule](../README.md). Code: `cases/schedules.yml`, `bin/measure.ts`. A Task of [`engineering`](../../work/README.md#engineering) names the case as `packages/schedule/cases/schedules.yml`. Its commands install the dependencies first, so they run in a fresh checkout.

By hand, from the root of an installed checkout, on the Host's machine and as its user:

```sh
SYSTEM_HOME=<Host home> SYSTEM_SINCE=<ISO time> SYSTEM_UNTIL=<ISO time> node packages/schedule/bin/measure.ts
```

The last line of stdout is one JSON object: for each limit a `value` and its `source`, or `unknown` with the reason. It reads `work.report` and the sizes and times of the files in the home. It changes nothing and never opens the database.

| Limit | At most | What it is |
| --- | --- | --- |
| `unanswered` | 2 % | Ended Questions whose first Work failed and whose retry failed or never existed |
| `first-failure` | 5 % | Ended Questions whose first Work failed, also when the retry succeeded |
| `unreported` | 0 | Due times with neither a Work nor a [record](due-times.md). A recorded miss is not in it: read `gaps` for those |
| `duration-p95` | 30 minutes | Nearest-rank p95 from admission to end over all Schedule Works that ended; the `source` says how many still run |
| `growth` | 5 GB a day | Files made or changed in the window, [below](#growth) |
| `recovery` | 60 seconds | From a SIGKILL of the Host until it is ready: [the faults](faults.md) |
| `lost-or-twice` | 0 | Firings lost or carried out twice over the faults |

## Read the numbers

- The window chooses Works by their admission, so a later call can see a retry settle a Question. The [report](../../api/README.md#the-schedules-of-the-report) defines what is ended and pending.
- A pending Question is in neither percentage; the `source` counts them. A failed first Work without a retry, as after a refused one, a changed Project or a removed Schedule, stays pending until a later Firing of the Schedule has a Work, also outside the window. Then it counts as ended, failed first and unanswered.
- The `source` of a percentage counts the failures of each Schedule, and its failed Works by [class](../../api/README.md#the-classes-of-failures). `work.report` lists their IDs.
- Ordinary Works and replays enter only `growth`.

A value is `unknown` when nothing ended (the percentages, the duration), when nothing was due or one Schedule cannot tell (`unreported`), and for all but `growth` when no Host answers. Without a home and an ordered window all are.

## Growth

It counts, once for each inode, the whole size of every file made, linked or written since the window began, in units of 10^9 bytes. A file made after the window ended is skipped, and the `source` says how many and how large those are. Links are not followed.

| It errs | Because |
| --- | --- |
| Too much | The store, a log or any older file that changed counts whole; the `source` gives those bytes apart. A copy made in the window counts whole, a new release is growth, and what was deleted in the window is not subtracted |
| Too little | Files deleted after the window, older files in a directory moved into the home from elsewhere, directories and the rounding to disk blocks are not counted |

So measure soon after the window ends, on the home the Host served and not on a copy, whose files are all new. A value clearly within the limit then holds, when no directory was moved in. For one above it, compare the two parts in the `source` first. A window that ends in the future is measured up to now.

It is `unknown` when the home cannot be read or has no `state.sqlite`, when that store was made after the window ended, as in a copied or restored home, and when a file system of the home records no time of creation, such as a tmpfs on Linux 5.4.
