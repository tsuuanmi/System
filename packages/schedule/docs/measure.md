---
summary: How the Schedules of a Host are measured against the limits of the case, and what the faults command does
covers: [packages/schedule/bin/measure.ts, packages/schedule/bin/faults.ts, packages/schedule/cases/schedules.yml]
---
# The Schedule case

A Task of [`operations`](../../work/docs/workflows.md#operations) names the case `packages/schedule/cases/schedules.yml`. By hand, from an installed checkout, as the Host's user:

```sh
SYSTEM_HOME=<Host home> SYSTEM_SINCE=<ISO time> SYSTEM_UNTIL=<ISO time> node packages/schedule/bin/measure.ts
node packages/schedule/bin/faults.ts    # without SYSTEM_HOME: it boots scratch Hosts
```

[The case](../cases/schedules.yml) gives each limit with its ID, statement, unit and bound.

[`work.report`](../../work/src/report.ts) defines what is ended.

## Growth

It counts the whole size of every file whose status changed since the window began, but for those made after it ended, and a file with several names once. **Measure soon after the window ends, on the home the Host served and not on a copy**, whose files are all new.

## The faults

The command boots real Hosts on scratch homes under `TMPDIR`, with a stand-in for a Provider's CLI: no real Account, no network. It needs Linux, for `/proc`, and refuses when `SYSTEM_HOME` is set. It can run beside a serving Host.

After a SIGKILL one of its directories may stay.

- `recovery` leaves out the wait of a service manager and the size of a serving home.
- `lost-or-twice` does not see a due time that was refused, or passed while no Host ran.
