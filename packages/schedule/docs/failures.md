---
summary: What each kind of `trouble` of a Schedule means, and what `unreported` counts
covers: [packages/schedule/src/index.ts]
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/after-a-restart]]", "[[packages/api/README]]", "[[docs/operations/execution-and-portability]]"]
---
# Failures

Part of [schedule](../README.md). What to do: [Read its status](../../../docs/operations/execution-and-portability.md#read-its-status), and for a state file that cannot be read, [After a restart](after-a-restart.md#a-refused-state-file).

## Trouble

| Kind | It means | It ends |
| --- | --- | --- |
| `overrun` | Two or more due times in a row were skipped while `work` ran | With the next admitted Firing |
| `missed` | A Firing was more than a minute late, for a time that passed before the Host served | With the next Firing admitted on time, not a retry |
| `failing` | A Question's Work failed, and its retry failed or was refused; a cancelled Work does not count. `count` is how many Questions in a row | When the Work of any Question succeeds |

## Due times without a Firing

The state file keeps a record of the due times that made no Firing on time, with the reason, and `work.report` gives it as gaps under `dueTimes`.

`unreported` counts due times with neither a gap nor a Work. The report says `unknown` with the reason, never 0, when it cannot tell, as for a period that begins before the record does.
