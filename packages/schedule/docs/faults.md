---
summary: What the faults command does to its scratch Hosts, what it leaves behind, and what its two numbers cannot see
covers: [packages/schedule/bin/faults.ts]
related: ["[[packages/schedule/docs/measure]]", "[[packages/schedule/docs/after-a-restart]]"]
---
# The faults

Part of [schedule](../README.md). Code: `bin/faults.ts`. It measures `recovery` and `lost-or-twice` of [the case](measure.md):

```sh
node packages/schedule/bin/faults.ts
```

It boots real Hosts on scratch homes under `TMPDIR`, with a stand-in for the `claude` CLI: no real Account, no network. It needs Linux, for `/proc`, and refuses with exit status 2 elsewhere or when `SYSTEM_HOME` is set. It says so when `TMPDIR` is too long for the Host's socket.

Each home has one Schedule with a random name that fires every two seconds. So runs side by side, or beside a serving Host, stop none of each other's processes.

| Fault | What happens |
| --- | --- |
| The Host is killed | Three times, while a Worker hangs on a Work: SIGKILL, and a new start at once. The first kill also finds the admission pending, the last comes after a step of the Work succeeded |
| The provider keeps failing | Every run of the CLI exits with an error |
| Every Account is out of quota | Both Accounts of the Host report a full window that resets after 20 seconds, then answer again |

stderr says what each fault showed.

**What it leaves.** On SIGINT, SIGTERM, SIGHUP and SIGQUIT it ends its Hosts and Workers and deletes its directories. After SIGKILL a guard process beside each Host does so within 10 seconds; only then may a directory stay under `TMPDIR`.

## `recovery`

The longest time from the signal until `host.status` answers ready, the boot included. It does not include the wait of a service manager before it restarts a Host, nor the size of a serving home: a scratch home holds a few Works.

A Host that ends by itself is started again. When none is ready after 120 seconds, the value is the time waited, and the `source` says so. When something fails after a restart was measured, the value is a lower bound, and the `source` says why.

## `lost-or-twice`

The sum of four counts:

- Firings with no Work.
- Firings whose Work had not ended 120 seconds after the restart.
- Firings carried out twice: the Work was admitted again, a step succeeded twice, the time before the kill included, a Worker of the killed Host still ran beside its replacement or the retry, or the next Firing asked the same Question. A retry of a Work that did not fail and a Work of no Firing count here too.
- Firings struck by a kill with no succeeded Work in the end, the retry included. The stand-in answers again after each kill, so the kill lost the Question.

A Firing that no kill struck and whose Work failed is not lost: the `source` gives their number. An outage of quota can make such Firings, because a step waits for a Worker only when it is outside a pool and the Worker is [back within the hour](../../work/README.md#waiting-for-a-worker-to-be-back).

It does not see, and its `source` says so: a due time whose admission was refused, which leaves no Work; one passed over while no Host ran; a run of a step that the Host did not record; a Question asked again later than by the next Firing; a Worker of the killed Host that ended between two looks, or was still there after the next Firing was answered.

A limit is `unknown`, with the reason, when a fault did not take place, as when no Work was running or the first admission was not pending. `recovery` is so only when no restart was measured. When a kill was not measured, the other two faults are not tried, because `lost-or-twice` covers all three. A count above 0 is still given then, as a lower bound.
