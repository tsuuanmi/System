---
summary: Says whether a pull request into dev meets the merge rule, and merges nothing
covers: [packages/gate/bin/gate.ts]
---
# gate

## How it works

Run it in a checkout whose `origin` is the repository on `github.com`:

```sh
node ~/.system/current/packages/gate/bin/gate.ts <pull request number>
```

It needs `git` 2.38 or later, a `gh` whose account may read the repository, and the serving Host that holds the `review` Works.

| Answer | Exit status | Means | Lines |
| --- | --- | --- | --- |
| `merge` | 0 | Nothing is missing or to be asked | `met:` |
| `not-yet` | 3 | Evidence is missing | `missing:`, then `ask:` for what would be asked afterwards |
| `ask` | 4 | The operator decides | `ask:` |
| none | 1 | A read failed, or the call is wrong | one on standard error |

## Contract

- It has no option that merges, and writes nothing to GitHub, to the refs or objects of the checkout, or to the Host.
- The answer holds for the head and the `dev` it read. A failed read gives none; only a log of `check` that cannot be read gives `not-yet`.
- It holds the conditions of a merge. [What it cannot tell](docs/what-it-cannot-tell.md) stays with the [Coordinator](../../.agents/skills/orchestration/SKILL.md#6-merge).
- A change of its code or documents, or those of [`merge`](../merge/README.md), is asked.

## Find what you need

| You want to | Read |
| --- | --- |
| Know which review counts, what the run of `check` covers, or what is asked | [What an answer needs](docs/conditions.md) |
| Know what to check yourself | [What it cannot tell](docs/what-it-cannot-tell.md) |

## Settings

`SYSTEM_HOME`: the home of the Host it asks, default `~/.system`.
