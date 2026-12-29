---
summary: Carries one finding through its check and its change to a reviewed draft pull request, as one run
related: ["[[packages/gate/README]]", "[[packages/work/README]]", "[[docs/architecture/system-architecture]]"]
---
# evolution

Carries one finding through the existing Workflows as one run: `investigate` checks it and writes the Task, `development` makes the change and opens the draft pull request. It chooses no finding, and merges and closes nothing: whoever starts a run does.

## How it works

1. A client starts a run with a finding and the Task of its check.
2. **Check.** An `investigate` Work says `go`, names the files and writes the Task of the change, or ends the run.
3. The named files are judged by [every limit](docs/a-run.md#the-limits).
4. **Change.** A `development` Work makes the change, with its own review and at most two repairs.
5. The last review and the whole change are judged by every limit.
6. The run is `ready` and waits for the operator, or `stopped` with the reason.

## Contract

- The row acts only within the grant of [the findings loop](../../docs/architecture/findings-loop.md).
- While `on` is `false`, no run starts or goes on.
- At most three runs are open.
- Each step is an ordinary Work whose key follows from the run, so a stop at any point submits none twice.
- What a check wrote is made fit to publish before it enters a Task.
- A change that touches a [recorded decision](../../docs/architecture/findings-loop.md#never-under-the-grant) or this package, or that the merge rule asks the operator about, never becomes `ready`.
- `ready` is not leave to merge.

## Find what you need

| You want to | Read |
| --- | --- |
| Turn the row on or off | [Carry findings through as runs](../../docs/operations/give-an-account-work.md#carry-findings-through) |
| Start a run, or see why it stopped or waits | [A run](docs/a-run.md) |

## Settings

Row `evolution`.

| Field | Default | Meaning |
| --- | --- | --- |
| `on` | `false` | `true` lets runs start and go on. An edit applies when the Host starts again |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/run.ts` | The limits, the Tasks of the steps, and `next`: what to do next for a run | `tests/run.test.ts` |
| `src/index.ts` | The row: the store, starting, listing, and the turns of the open runs | `tests/row.test.ts`, `tests/evolution.test.ts` |
| `src/judge.ts` | The question to the merge rule | `tests/run.test.ts` |

Test it: `node --test packages/evolution/tests/*.test.ts`.

## Connected

The [Host](../host/README.md) answers `evolution.start` and `evolution.list` with it. It submits through [work](../work/README.md) and judges with the [merge rule](../gate/README.md).
