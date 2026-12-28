---
summary: Says whether a pull request into dev meets the merge rule, and merges nothing
covers: [packages/gate/bin/gate.ts]
related: ["[[packages/merge/README]]", "[[packages/ui/README]]", "[[packages/evolution/README]]", "[[docs/decisions/ADR-0010-task-and-pull-request]]"]
---
# gate

One command that says whether a pull request into `dev` meets the merge rule, so whether a [Coordinator](../../GLOSSARY.md) may merge it without asking the operator. It prints the answer and **merges nothing**. It is a client of the running Host, through the operations of [`api`](../api/README.md).

## How it works

Run it in a checkout of the repository, whose `origin` is it on `github.com`:

```sh
node ~/.system/current/packages/gate/bin/gate.ts <pull request number>
```

It needs a serving Host in `SYSTEM_HOME` (default `~/.system`), the Host that holds the `review` Works; `git` 2.38 or later; and `gh` on the `PATH`, signed in to an account that may read the repository.

1. It reads the pull request, its checks and its review threads from GitHub.
2. It fetches the head and `dev` into a temporary directory and reads the change.
3. It reads the reviews and the repairs of the pull request from the Host.
4. It holds them to [the conditions](docs/conditions.md), with [the reviews the change needs](docs/reviews.md) and [the listed files](docs/listed-files.md).
5. It prints the answer, then the pull request and the head it read, then one line for each reason.

| Answer | Exit status | Means | Reasons |
| --- | --- | --- | --- |
| `merge` | 0 | Everything the command reads is there, and it touches nothing that is asked | `met:` what was found |
| `not-yet` | 3 | Evidence is missing | `missing:` each thing, then `ask:` what the operator would be asked afterwards |
| `ask` | 4 | The operator decides | `ask:` why |
| none | 1 | Something could not be read, or the call is wrong; one line on standard error says what | none |

## Contract

- It has no option that merges, and writes nothing to GitHub, to the refs or objects of the checkout, or to the Host.
- A failed read of GitHub, git or the Host gives no answer. Only a log of `check` that cannot be read gives `not-yet`.
- The answer is about the head and the `dev` it read, and not about what changes afterwards.
- It reads a part of the rule in [step 6 of the `orchestration` skill](../../.agents/skills/orchestration/SKILL.md#6-merge). [What it cannot tell](docs/what-it-cannot-tell.md) stays with the Coordinator.
- A change of `src/`, `bin/`, `docs/`, `package.json` or the README, here or in [`merge`](../merge/README.md), is a change of the merge rule: the operator is asked.

## Find what you need

| You want to | Read |
| --- | --- |
| Know why the answer is `not-yet` or `ask` | [What an answer needs](docs/conditions.md) |
| Know which `dev` the run of `check` tested | [The commit of `dev`](docs/conditions.md#the-commit-of-dev-that-check-tested) |
| Know how many reviews a change needs, and which count | [Reviews](docs/reviews.md) |
| Know what a listed file or a skipped test leads to, or place a new file | [Listed files](docs/listed-files.md) |
| Know what to look at yourself before a merge | [What it cannot tell](docs/what-it-cannot-tell.md) |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `bin/gate.ts` | The command | `tests/gate.test.ts` |
| `src/index.ts` | What is read, the reviews that count and the answer | `tests/gate.test.ts` |
| `src/rule.ts` | What the change itself gives: the lists, its size, its tests and dependencies | `tests/gate.test.ts`, `tests/workflow.test.ts` |
| `src/changes.ts` | What git says two commits differ in | `tests/gate.test.ts` |

Test it: `node --test packages/gate/tests/*.test.ts`. It uses real git repositories, a stand-in Host and a stand-in `gh` that refuses a write. `tests/workflow.test.ts` holds [`check.yml`](../../.github/workflows/check.yml) to what the gate takes from it: `check` stands for every job, and none can fail or be left out and still count. No test calls GitHub or runs the workflow there.

## Connected

Who merges is not the gate, but one of these:

- a Coordinator;
- [`merge`](../merge/README.md), a ready pull request that this command answers `merge` for;
- the [command of `ui`](../ui/README.md#merge-what-the-operator-approved), one the operator approved. It runs this command first, merges only on `merge` or `ask`, or where a `not-yet` misses nothing but [a join tested with the newest `dev`](../ui/README.md#what-a-merge-needs), and asks more than this answer.

The row [`evolution`](../evolution/README.md) of the Host uses the same reader of a change (`@system/gate/changes`), rule (`@system/gate/rule`) and reader of a review (`@system/api/evidence`). Why the rule is as it is: [ADR-0010](../../docs/decisions/ADR-0010-task-and-pull-request.md).
