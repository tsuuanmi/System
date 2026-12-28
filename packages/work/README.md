---
summary: Admits a Work, moves it step by step to a checked result, publishes it, and answers what it is doing
covers: [packages/work/src/report.ts, packages/work/src/pull-requests.ts]
related: ["[[packages/verification/README]]", "[[packages/runtime/README]]", "[[packages/api/README]]", "[[packages/gate/README]]"]
---
# work

The Work Controller and its ledger. The row `work` admits a Work, moves it through the steps of its Workflow and says what it is doing. Workers and the Check runner are other rows, which register here and carry out one Attempt when asked.

## How it works

1. **Admission** pins the Task, the Memory, the Workflow, the exact commit and the Check in the first event of the record.
2. **The lane**, one loop, looks at every unfinished Work and starts each move that can start now.
3. **A Worker step** goes to the Account that routing picks. A change is one commit on the pinned base; a text is an Artifact.
4. **The Check** runs on that commit.
5. **After a pass** the Host makes a branch, and opens a draft pull request where the workspace names a destination.
6. **A review** follows there, by an Account that wrote none of the change, and at most two repairs.
7. **The end** is recorded. The status and the next move of a Work are read off its events, so the next Host goes on from there.

There are no approvals or holds, and no second try of a failed Task but a [Schedule's](../schedule/README.md#time-and-state). Outside the Host it only pushes, opens draft pull requests and writes comments.

## Contract

- What a Work is about is fixed at admission, and one key makes one Work.
- Only the lane appends events. Nothing else about a Work is stored.
- A Verdict counts for the commit it ran on, and without a pass there is no branch.
- The Host moves no local branch, overwrites no commit of others and merges nothing.
- A review never goes to a login that wrote a part of the change.
- No text or commit in which the Host finds a login value is published, and no message shows the value.
- An Attempt that may still run keeps its Slot and its Account.

## Find what you need

| You want to | Read |
| --- | --- |
| Submit, also from another machine; the key, the tier, the Memory | [Submit a Work](docs/submit-a-work.md) |
| Follow a Work, or name its branch | [How a Work moves](docs/how-a-work-moves.md) |
| Know what a Worker gets and returns, or add one | [Run an Attempt](docs/run-an-attempt.md) |
| Know who takes a step, and how long it waits | [Routing](docs/routing.md) |
| Know why an Account rests or is paused | [Accounts](docs/accounts.md) |
| Write or change a Workflow | [Workflows](docs/workflows.md) |
| Follow a change through its review | [`development`](docs/development.md) |
| Repair a pull request | [Repairs](docs/repairs.md) |
| Have a pull request reviewed | [`review`](docs/review.md) |
| Have only its diff read | [`diff-review`](docs/diff-review.md) |
| Ask for research | [Research](docs/research.md) |
| Know how many reports a pool has | [Lanes](docs/lanes.md) |
| See what is pushed, and what refuses it | [Publish](docs/publish.md) |
| Change what the Host writes there | [The text on a pull request](docs/pull-request-text.md) |
| Stop a Work | [Cancel a Work](docs/cancel-a-work.md) |
| Understand a failure | [Failures](docs/failures.md) |
| Know what a stop or a restart does | [After a restart](docs/after-a-restart.md) |
| Call a program on another machine | [Calls to another machine](docs/other-machines.md) |

## Settings

Row `work`, in `cordis.patch.yml` of the Host home. An edit waits for the next restart. A mistake stops the start and names the field; the Host [says so when the file is saved](../host/README.md#edits-while-the-host-serves).

```yaml
- id: work
  config:
    slots: 1
    workspaces:
      - path: /home/me/workspaces/System
        pullRequest: { remote: origin, base: dev }
        check: { name: check, run: corepack pnpm install --frozen-lockfile && node --run check }
```

| Field | Default | Meaning |
| --- | --- | --- |
| `slots` | 1 | Attempts of Workers at once |
| `checks` | 1 | Checks at once on this machine |
| `quotaCeilingPercent` | 80 | Percent used, 1 to 100, from which an Account takes no step |
| `workspaces` | none | The approved repositories; any other is refused. Only those [without sensitive data](../../docs/decisions/ADR-0009-development-phase.md) |
| `path` | required | Of a workspace: absolute |
| `name` | last segment of `path` | Its Project: letters, digits, `.`, `_`, `-`, no dot first. No two alike |
| `pullRequest` | none | `remote` and `base`, both. Without it the branch stays local |
| `check` | required | `name` and `run`, the one Check |
| `timeoutSeconds` | 600 | Of `check`: its limit, at most 2147463 |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/index.ts` | The row: admission, the lane, routing, reviews and repairs | `tests/work.test.ts`, `tests/repair.test.ts`, `tests/review.test.ts`, `tests/rounds.test.ts`, `tests/cancel.test.ts` |
| `src/record.ts` | The events, `fold` and `nextMoves`, both pure | `tests/record.test.ts` |
| `src/ports.ts`, `src/fit.ts` | What a Worker and the Check runner implement and may return | `tests/fit.test.ts` |
| `src/task.ts`, `src/workflows.ts`, `workflows/` | The Task, and the Workflows | `tests/work.test.ts` |
| `src/shared.ts`, `src/step-text.ts`, `src/log.ts` | Texts of a prompt; the stored part of a log | `tests/work.test.ts` |
| `src/headroom.ts`, `src/readings.ts`, `src/accounts.ts`, `src/places.ts` | The order of Workers, readings, `account.list`, places for Checks | `tests/headroom.test.ts`, `tests/readings.test.ts`, `tests/accounts.test.ts` |
| `src/publish.ts` | `git push`, `gh`, and every published text | `tests/publishing.test.ts` |
| `src/diff-text.ts` | The text of a `diff-review` | `tests/diff-review.test.ts` |
| `src/report.ts`, `src/pull-requests.ts` | `work.report`: [how to read it](../../docs/operations/work-and-clients.md#read-the-report) | `tests/report.test.ts`, `tests/pull-requests.test.ts` |
| `src/processes.ts`, `src/macos.ts`, `bin/macos-namespace.ts` | The process namespace, and the end of processes | `tests/processes.test.ts`, `tests/macos.test.ts` |
| `src/ssh.ts`, `src/elsewhere.ts` | Calls to another machine | `tests/ssh.test.ts` |

Test one file: `node --test packages/work/tests/record.test.ts`. `gh` is the stand-in `tests/fixtures/gh.mjs`. The whole path is in [`packages/host/tests/work.test.ts`](../host/tests/work.test.ts).

## Connected

Called by [api](../api/README.md). Workers come from [runtime](../runtime/README.md), [website](../website/README.md) and [verification](../verification/README.md), which also runs the Check. It is [built on](../README.md#built-on) DSH storage. Decisions: [control plane](../../docs/decisions/ADR-0001-control-plane-boundaries.md), [Task and pull request](../../docs/decisions/ADR-0010-task-and-pull-request.md).
