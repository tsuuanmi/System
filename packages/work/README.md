---
summary: Admits a Work, moves it step by step to a checked result, and publishes it
covers: [packages/work/src/report.ts, packages/work/src/pull-requests.ts]
related: ["[[packages/gate/README]]"]
---
# work

The Work Controller and its ledger. Workers and the Check runner are other rows, which register here.

## How it works

1. **Admission** pins the Task, the Memory, the Workflow, the commit and the Check in the first event of the record.
2. **The lane**, one loop, starts each move of an unfinished Work that can start now.
3. **A Worker step** goes to the Account that routing picks, and gives one commit or a text.
4. **The Check** runs on that commit.
5. **After a pass** the Host makes a branch, and a draft pull request where the workspace names a destination.
6. **A review** follows there, and at most two repairs.
7. **The end** is recorded. The next Host goes on from the events.

There are no approvals or holds. Only a [Schedule](../schedule/docs/a-firing.md) tries a failed Task again.

## Contract

- What a Work is about is fixed at admission, and one key makes one Work.
- Only the lane appends events. Nothing else about a Work is stored.
- A Verdict counts for the commit it ran on, and without a pass there is no branch.
- The Host moves no local branch, overwrites no commit of others and merges nothing.
- A review never goes to a login that wrote a part of the change.
- No text or commit in which the Host finds a login value is published, and no message shows the value.
- An Attempt that may still run keeps its Slot and its Account.

## Find what you need

- [Submit a Work](docs/submit-a-work.md)
- [How a Work moves](docs/how-a-work-moves.md), its branch, and what it waits for
- [Run an Attempt](docs/run-an-attempt.md), and add a Worker
- [Routing](docs/routing.md): who takes a step, and how long it waits
- [Accounts](docs/accounts.md): why one rests or is paused
- [Workflows](docs/workflows.md): their files and lanes
- [A change and its review](docs/development.md)
- [Repairs](docs/repairs.md) of a pull request
- [Review](docs/review.md) of a pull request, or of its diff alone
- [Research](docs/research.md)
- [Publish](docs/publish.md): what is pushed, and what refuses it
- [The text on a pull request](docs/pull-request-text.md)
- [Failures](docs/failures.md)
- [After a restart](docs/after-a-restart.md), a stop or a cancel
- [Calls to another machine](docs/other-machines.md)

## Settings

Row `work`, in `cordis.patch.yml` of the Host home. An edit waits for the next restart, and a mistake [stops the start](../host/docs/settings.md#what-applies-when).

```yaml
- id: work
  config:
    workspaces:
      - path: /home/me/workspaces/example
        pullRequest: { remote: origin, base: main }
        check: { name: check, run: make check }
```

| Field | Default | Meaning |
| --- | --- | --- |
| `slots` | 1 | Attempts of Workers at once |
| `checks` | 1 | Checks at once on this machine |
| `quotaCeilingPercent` | 80 | Percent used, 1 to 100, from which an Account takes no step |
| `workspaces` | none | The approved repositories, [without sensitive data](../../docs/architecture/development-phase.md#what-is-on-and-off). Any other is refused |
| `path` | required | Of a workspace: absolute |
| `name` | last segment of `path` | Its Project: letters, digits, `.`, `_`, `-`, no dot first. No two alike |
| `pullRequest` | none | `remote` and `base`, both. Without it the branch stays local |
| `check` | required | `name` and `run`, the one Check |
| `timeoutSeconds` | 600 | Of `check`: at most 2147463 |

## Code

A test in `tests/` has the name of its file, or is given here.

- `src/index.ts`: admission, the lane, routing, reviews, repairs. `tests/work.test.ts`, and `repair`, `review`, `rounds`, `cancel` beside it
- `src/record.ts`: the events, and what follows from them
- `src/ports.ts`, `src/fit.ts`: what a Worker and the Check runner may return
- `src/task.ts`, `src/workflows.ts`, `src/shared.ts`, `src/step-text.ts`, `src/log.ts`, `src/places.ts`, `src/projects.ts`: `tests/work.test.ts`
- `src/names.ts`: what the ref of a Worker says, and the former name of a Workflow. `tests/work.test.ts`
- `src/headroom.ts`, `src/readings.ts`, `src/accounts.ts`: Accounts
- `src/publish.ts`, `src/diff-text.ts`: every published text. `tests/publishing.test.ts`, `tests/diff-review.test.ts`
- `src/report.ts`, `src/pull-requests.ts`: [`work.report`](../../docs/operations/answer-how-system-is-doing.md#read-the-work-report)
- `src/processes.ts`, `src/macos.ts`: namespaces, the end of processes
- `src/ssh.ts`, `src/elsewhere.ts`: other machines

Test one: `node --test packages/work/tests/record.test.ts`.

## Connected

Called by [api](../api/README.md). Workers come from [runtime](../runtime/README.md) and [website](../website/README.md), programs and the Check from [verification](../verification/README.md). Decisions: [control plane](../../docs/architecture/system-architecture.md#built-on-others), [Task and pull request](../../docs/architecture/work-and-pull-request.md).
