---
summary: Admits a Work, moves it step by step to a checked result, and publishes it
covers: [packages/work/src/report.ts, packages/work/src/pull-requests.ts, packages/work/src/ssh.ts, packages/work/src/elsewhere.ts, packages/work/src/accounts.ts, packages/work/src/fit.ts, packages/work/src/log.ts, packages/work/src/places.ts, packages/work/src/ports.ts, packages/work/src/processes.ts, packages/work/src/readings.ts, packages/work/src/record.ts, packages/work/src/shared.ts, packages/work/src/step-text.ts]
---
# work

## How it works

Admission pins the Task, the Memory, the Workflow, the commit and the Check in the first event of the record. The lane, one loop, starts each move of an unfinished Work that can start now: a step on the Account that routing picks, the Check on its commit, after a pass a branch and a draft pull request, any review there and at most two repairs. The next Host goes on from the events. A write to the ledger that fails is made again: free the disk before you stop the Host.

Only a [Schedule](../schedule/docs/a-firing.md) tries a failed Task again.

## Contract

- What a Work is about is fixed at admission, and one key makes one Work.
- Only the lane appends events. Nothing else about a Work is stored.
- A Verdict counts for the commit it ran on, and without a pass there is no branch.
- The Host moves no local branch, overwrites no commit of others and merges nothing.
- Whoever wrote the newest change never reviews it. An Account that wrote an older part reviews only when none that wrote nothing can, now or once it is idle. The bar is on the login, [which routing explains](docs/routing.md#who-may-review).
- No text or commit in which the Host finds a login value is published, and no message shows the value.
- `work.show` reads the pull request of its Work from the git host. The `state` it shows can be a minute old. A merged one is not read again, a failed read shows as `unknown` and is not held, and a publication by this Host is followed by a fresh read.
- The record of an Attempt has its `model` and the `cliVersion` of its CLI where the Worker told them. [A Worker of a CLI](../runtime/README.md#contract) tells the version it could learn; one that runs no CLI has none.
- [The report](../../docs/operations/answer-how-system-is-doing.md#read-the-work-report) counts, beside each sum, the Attempts of which it does not know the figure.
- An Attempt that may still run keeps its Slot and its Account.

## Find what you need

- [Submit a Work](docs/submit-a-work.md)
- [Routing](docs/routing.md): who takes a step, when a provider is paused
- [Workflows](docs/workflows.md): their files
- [Submit a repair](docs/repairs.md)
- [Ask for a review](docs/review.md)
- [Publish](docs/publish.md): what refuses it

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
| `workspaces` | none | The approved repositories and folders, [without sensitive data](../../docs/architecture/development-phase.md#what-is-on-and-off). Any other is refused |
| `path` | required | Of a workspace: absolute |
| `name` | last segment of `path` | Its Project: letters, digits, `.`, `_`, `-`, no dot first. No two alike |
| `pullRequest` | none | `remote` and `base`, both. Without it the branch stays local |
| `files` | none | A list of git pathspecs, such as `['*.md']`: `path` is then [a folder that is only read](../../docs/operations/add-a-project.md#add-a-folder-that-is-only-read), without `pullRequest`. None may lead out of it |
| `results` | none | An absolute path outside the Host home: [the folder that gets each answer](../../docs/operations/add-a-project.md#get-the-answers-as-files) of `investigate` as a new file |
| `check` | required, but not with `files` | `name` and `run`, the one Check |
| `timeoutSeconds` | 600 | Of each run of `check`: at most 2147463 |

### Going back

**Before an update back to a release that does not know `files`, take each entry with `files` out of `workspaces`**: such a release refuses the whole row, and its start stops. **The same holds for `results`: take the field out of each entry.** A Work admitted with it that ends under such a release leaves its file only once a release that knows the field starts again.
