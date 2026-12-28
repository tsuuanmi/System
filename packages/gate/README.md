---
summary: Says whether a pull request into dev meets the merge rule, and merges nothing
covers: [packages/gate/bin/gate.ts]
related: ["[[packages/merge/README]]", "[[packages/ui/README]]", "[[packages/evolution/README]]", "[[docs/architecture/work-and-pull-request]]"]
---
# gate

One command that says whether a pull request into `dev` meets the merge rule, so whether a Coordinator may merge it without asking the operator. It **merges nothing**.

## How it works

Run it in a checkout whose `origin` is the repository on `github.com`:

```sh
node ~/.system/current/packages/gate/bin/gate.ts <pull request number>
```

It needs `git` 2.38 or later, a `gh` whose account may read the repository, and the serving Host that holds the `review` Works.

1. It reads the pull request, its checks and its review threads from GitHub, the change from git, and the reviews and repairs from the Host.
2. It holds them to [the conditions](docs/conditions.md).
3. It prints the answer, the head it read and one line for each reason.

| Answer | Exit status | Means | Lines |
| --- | --- | --- | --- |
| `merge` | 0 | Nothing is missing or to be asked | `met:` |
| `not-yet` | 3 | Evidence is missing | `missing:`, then `ask:` for what would be asked afterwards |
| `ask` | 4 | The operator decides | `ask:` |
| none | 1 | A read failed, or the call is wrong | one on standard error |

## Contract

- It has no option that merges, and writes nothing to GitHub, to the refs or objects of the checkout, or to the Host.
- The answer holds for the head and the `dev` it read. A failed read gives none; only a log of `check` that cannot be read gives `not-yet`.
- It reads a part of the [rule](../../.agents/skills/orchestration/SKILL.md#6-merge). [The rest](docs/what-it-cannot-tell.md) stays with the Coordinator.
- A change of its rule, code or documents, or those of [`merge`](../merge/README.md), is [asked](docs/listed-files.md#asked).

## Find what you need

| You want to | Read |
| --- | --- |
| Know why it says `not-yet` or `ask` | [What an answer needs](docs/conditions.md) |
| Know which reviews a change needs | [Reviews](docs/reviews.md) |
| Know what a file or a skipped test leads to | [Listed files](docs/listed-files.md) |
| Know what to check yourself | [What it cannot tell](docs/what-it-cannot-tell.md) |

## Settings

`SYSTEM_HOME`: the home of the Host it asks, default `~/.system`.

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `bin/gate.ts` | The command | `tests/gate.test.ts` |
| `src/index.ts` | What is read, and the answer | `tests/gate.test.ts` |
| `src/rule.ts` | What the change itself gives, with the lists; that `check` stands for every CI job | `tests/gate.test.ts`, `tests/workflow.test.ts` |
| `src/changes.ts` | What git says two commits differ in | `tests/gate.test.ts` |

Test it: `node --test packages/gate/tests/*.test.ts`.

## Connected

[`merge`](../merge/README.md) and the [command of `ui`](../ui/docs/merge-command.md) run it before they merge. [`evolution`](../evolution/README.md) uses its rule. Why: [Work and pull request](../../docs/architecture/work-and-pull-request.md).
