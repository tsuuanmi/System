---
summary: How to write a Task that a Worker can meet, and which fields each Workflow takes
covers: [packages/work/src/task.ts]
related: ["[[docs/operations/submit-and-follow]]", "[[docs/architecture/work-and-pull-request]]"]
---
# Write a Task

First see that [System can take the work](before-you-submit.md). A Task from the operator's own words goes through the skill [`intent`](../../packages/mcp/skills/intent/SKILL.md).

The Worker does not see your conversation. It has the Task, the Project's Memory and, where the Workflow reads a repository, a checkout. Write down what else it needs.

```yaml
title: The export command writes CSV
goal: A user can open an export in a spreadsheet.
context: The command is src/export.ts.
constraints: [JSON stays the default output., The import command is out of scope.]
acceptance:
  - id: csv-output
    requirement: "`app export --format csv` prints the records as CSV; a test runs the command."
```

## The whole Task

- `goal` says what must be true and why; `constraints` say what must stay and what is out of scope.
- **Check in the code what the Task says about the code**, and name the file and line.
- **Do not contradict what the [Host tells every Worker](../../packages/runtime/README.md)**: where it works and what it runs.
- **Nothing that may not be published:** the Task is published with the pull request ([what that rules out](../architecture/work-and-pull-request.md#the-task)).
- **`branch`** [names the purpose](../../packages/work/docs/how-a-work-moves.md#branch-names), such as `feat/csv-export`. A repair gives none.
- **Quote a YAML text that holds ` #`, or write it as a block with `|`**: the rest is a comment otherwise.

## Each criterion

- **The Worker can show it by itself**, with evidence a reader can open: a test, a file and line, a command and its output. One it cannot show is `blocked` and fails the Work. Only what the Check itself runs is reported as [`check`](../../packages/work/docs/run-an-attempt.md#the-report).
- **What only the Host or you can establish is no criterion:** the Check Verdict, a merge, a deployment, a run against the real git host or a real agent CLI.
- **One thing each.**
- **Behaviour names its entry point, the action and the observed result.** The entry point is a command, an MCP tool or a Host operation, not an internal function.
- **A document:** the criterion names the code or test that holds each new statement.
- **Four more cases each get a criterion with what the reader sees**, shown by a run: the action fails or is cancelled halfway; the input is malformed; there is more than the answer can hold; something else changes the same thing meanwhile, arrives out of order or was left by an earlier run. When one cannot happen, say why in the Task.

## A line for the operator

When the operator will see or can do something new, or a fault they met is repaired, the last line of `goal` is `Changelog: <sentence>`, such as `Changelog: You can hide email addresses on the dashboard.` It has at most 80 characters, and no file, package or concept that needs the [glossary](../../GLOSSARY.md). Any other change has no such line. In a Task file, write that `goal` as a block with `|`.

It reaches the [changelog](../../packages/ui/docs/changelog.md) by the text of the pull request, which a repair does not change: add there by hand a line that only the repair brings.

## A repair

The Task names the review and what to do about it. The Worker gets [the reviews and the record](../../packages/work/docs/repairs.md) of the earlier Works; what was found another way stands in the Task, with how it was seen.

## The fields of each Workflow

| Workflow | Required fields | Optional fields |
| --- | --- | --- |
| `development` | `title`, `goal`, `acceptance` | `context`, `constraints`, `branch`, `repairs` |
| `investigate` | `title`, `goal`, `decides`, `evidence` | `context`, `constraints` |
| `research` | `title`, `goal`, `decides`, `evidence` | `context`, `constraints`, `round` |
| `attest` | `title`, `report` | `decides`, `context`, `constraints` |
| `sort` | `title`, `goal`, `known`, `results` | `context`, `constraints` |
| `brainstorm` | `title`, `goal` | `context`, `constraints` |
| `engineering` | `title`, `case`, `since`, `until` | `context` |
| `review` | `title`, `reviews` (a Work ID) | `context` |
| `diff-review` | `title`, `reviews` (a Work ID) | none |

Submit `development`, `investigate` and `engineering` with `repository` and maybe `ref`, `review` and `diff-review` with neither, `research` with `project` and maybe `topic`, and the others maybe with `project`.

- `decides`: what the answer would change. `evidence`: what counts as an answer.
- `results`: each under its Question and Work ID. `known`: the findings to sort them against, one a line with ID and state, or that there are none. The `goal` of `sort` gives the exact form of the answer.
- `round`: the pull request where the Host [posts the result](ask-for-research.md#follow-a-round), which may be public.
- `case`: the ID of `cases/<id>.yml`, or [its path](judge-a-running-system.md).
