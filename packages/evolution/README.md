---
summary: Carries one finding through its check and its change to a reviewed draft pull request, as one run
related: ["[[packages/gate/README]]", "[[packages/work/README]]", "[[docs/decisions/ADR-0003-host-and-caller]]"]
---
# evolution

Carries one finding through the existing Workflows as one run: `investigate` checks it and writes the Task, `development` makes the change, opens the draft pull request and has it reviewed and repaired. It chooses no finding, merges nothing and closes no pull request: whoever starts a run does.

## How it works

1. A client starts a run with a finding and the Task of its check.
2. **Check.** An `investigate` Work says `go`, names the files and writes the Task of the change, or ends the run.
3. The named files are judged by [every limit](docs/limits.md). The run waits while another open pull request changes one of them.
4. **Change.** A `development` Work makes the change, with its own review and at most two repairs.
5. **Judgement.** The last review and the whole change are judged by every limit.
6. The run is `ready` and waits for the operator, or `stopped` with the reason.

Each open run is looked at once a second. The [steps and states](docs/a-run.md) say more.

## Contract

- The row acts only within the grant of [the findings loop](../../docs/decisions/ADR-0003-host-and-caller.md#the-findings-loop).
- While `on` is `false`, no run starts or goes on.
- At most three runs are open.
- Each step is an ordinary Work whose key follows from the run, so a stop at any point submits none twice.
- What a check wrote is made fit to publish before it enters a Task.
- A change that touches a decision record or this package, or that the merge rule asks the operator about, never becomes `ready`.
- `ready` is not leave to merge.

## Find what you need

| You want to | Read |
| --- | --- |
| Turn the row on or off | [Carry findings through as runs](../../docs/operations/setup.md#carry-findings-through-as-runs) |
| Start a run, or read its state | [A run](docs/a-run.md) |
| See why a run stopped or waits | [The limits of a run](docs/limits.md) |

## Settings

Row `evolution`.

| Field | Default | Meaning |
| --- | --- | --- |
| `on` | `false` | `true` lets runs start and go on. While it is off, `evolution.list` still answers. An edit applies when the Host starts again |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/run.ts` | The limits, the Tasks of the steps, and `next`: what to do next for a run, from its Works | `tests/run.test.ts` |
| `src/index.ts` | The row: the store, starting, listing, and the turns of the open runs | `tests/row.test.ts`, `tests/evolution.test.ts` |
| `src/judge.ts` | The question to the merge rule, in a thread of its own | `tests/run.test.ts` |

Test it: `node --test packages/evolution/tests/*.test.ts`. `tests/row.test.ts` runs the row on a stand-in store and Work service, `tests/evolution.test.ts` a booted Host with stand-ins for `claude` and `gh`.

## Connected

The [Host](../host/README.md) answers `evolution.start` and `evolution.list` with it. It submits through [work](../work/README.md) and judges with the [merge rule](../gate/README.md). The decision behind it: [ADR-0003](../../docs/decisions/ADR-0003-host-and-caller.md#the-findings-loop).
