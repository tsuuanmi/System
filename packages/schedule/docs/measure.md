---
summary: How the Schedules of a Host are measured against the limits of the case, and what the faults command does
covers: [packages/schedule/bin/measure.ts, packages/schedule/bin/faults.ts, packages/schedule/cases/schedules.yml]
related: ["[[packages/schedule/docs/failures]]", "[[packages/schedule/docs/after-a-restart]]", "[[packages/verification/docs/engineering]]"]
---
# The Schedule case

Part of [schedule](../README.md). A Task of [`engineering`](../../work/docs/workflows.md#engineering) names the case `packages/schedule/cases/schedules.yml`. By hand, from an installed checkout, as the Host's user:

```sh
SYSTEM_HOME=<Host home> SYSTEM_SINCE=<ISO time> SYSTEM_UNTIL=<ISO time> node packages/schedule/bin/measure.ts
node packages/schedule/bin/faults.ts    # without SYSTEM_HOME: it boots scratch Hosts
```

The last line of stdout is one JSON object: for each limit a `value` and its `source`, or `unknown` with the reason. The first command changes nothing in the home.

| Limit | At most | What it is |
| --- | --- | --- |
| `unanswered` | 2 % | Ended Questions whose first Work failed and whose retry failed or never existed |
| `first-failure` | 5 % | Ended Questions whose first Work failed |
| `unreported` | 0 | Due times with neither a Work nor a [record](failures.md#due-times-without-a-firing) |
| `duration-p95` | 30 minutes | p95 from admission to end over all Schedule Works that ended |
| `growth` | 5 GB a day | Files made or changed in the window |
| `recovery` | 60 seconds | The longest time from a kill of the Host until it is ready |
| `lost-or-twice` | 0 | Firings lost or carried out twice after the faults |

The [report](../../api/docs/report.md#schedules) defines what is ended.

## Growth

It counts the whole size of every file whose status changed since the window began, so one made, linked, written or given other rights, but for those made after it ended, and a file with several names once. **Measure soon after the window ends, on the home the Host served and not on a copy**, whose files are all new.

## The faults

The command boots real Hosts on scratch homes under `TMPDIR`, with a stand-in for a Provider's CLI: no real Account, no network. It needs Linux, for `/proc`, and refuses when `SYSTEM_HOME` is set. It can run beside a serving Host.

It kills a Host three times while a Worker hangs, lets every run of the CLI fail, and lets every Account run out of quota. When stopped it ends its Hosts and Workers and deletes its directories; only after SIGKILL may a directory stay.

- `recovery` leaves out the wait of a service manager and the size of a serving home.
- `lost-or-twice` does not see a due time that was refused, or passed while no Host ran.
