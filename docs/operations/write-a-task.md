---
summary: How to write a Task that a Worker can meet, and which fields each Workflow takes
covers: [packages/work/src/task.ts]
---
# Write a Task

The repository is [approved](add-a-project.md) and holds nothing sensitive, and the work is committed: a Worker starts from `ref`, by default `HEAD`, and sees nothing uncommitted. A Task from the operator's own words goes through the skill [`intent`](../../packages/mcp/skills/intent/SKILL.md).

The Worker has only the Task, the Project's Memory and, where the Workflow reads a repository, a checkout. [Some Workers get no Memory](add-a-project.md#give-it-its-memory): a `research` or `brainstorm` Task says itself what the answer needs.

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
- **Nothing that may not be published:** the pull request shows the whole Task. The Memory of a Project is never put in one.
- **What the Worker needs from the Host home stands in the Task**, such as an earlier result. With the sandbox on, its commands [cannot read there](turn-on-the-sandbox.md#what-each-can-reach), with few exceptions; with it off, it is still told to read nothing outside its checkout.
- **Ask for changed files, not for commits.** They become [one commit on the base, with System's message](../../packages/runtime/README.md#contract): no merge, and no commit trailer of the Worker. A commit it must read is already in the repository, [on another machine](../../packages/runtime/docs/other-machines.md#what-is-sent-and-stays-there) in the history of the base.
- **`branch`** names the purpose, such as `feat/csv-export`. A repair gives none.
- **Quote a YAML text that holds ` #`, or write it as a block with `|`**: the rest is a comment otherwise.

## Each criterion

- **The Worker can show it by itself**, with evidence a reader can open: a test, a file and line, a command and its output. One it cannot show is `blocked` and fails the Work. Only what the Check itself runs is reported as `check`.
- **What only the Host or you can establish is no criterion:** the Check Verdict, a merge, a deployment, a run against the real git host or a real agent CLI.
- **Behaviour names its entry point, the action and the observed result.** The entry point is a command, an MCP tool or a Host operation, not an internal function.
- **A document:** the criterion names the code or test that holds each new statement.
- **Four more cases each get a criterion with what the reader sees**, shown by a run: the action fails or is cancelled halfway; the input is malformed; there is more than the answer can hold; something else changes the same thing meanwhile, arrives out of order or was left by an earlier run. When one cannot happen, say why in the Task.

## How many reviews

`review` says how many reviews the change gets. You decide, by one question: could a fault here stop Works from running right, or harm logins, permissions or stored data? If not, as in most changes of the dashboard, reports and research, `none`: the Check is enough. If so, `one`, and `two` where such a fault would be serious or hard to undo. In doubt, or without the field, it is `one`. At `none` nobody reads the change, so a loosened test, or code of logins, permissions or the Check that the gate does not list, is asked of nobody: a change that may do that is not `none`. Nor is one of the findings loop. After a change that nobody read brought an important fault, [the label `late-fault`](../../packages/gate/docs/conditions.md#the-label-late-fault) makes the gate ask one review of a `none` that meets it.

## A repair

The Worker gets the reviews and the record of the earlier Works; what was found another way stands in the Task, with how it was seen.

## The fields of each Workflow

| Workflow | Required fields | Optional fields |
| --- | --- | --- |
| `development` | `title`, `goal`, `acceptance` | `context`, `constraints`, `branch`, `repairs`, `review` |
| `investigate` | `title`, `goal`, `decides`, `evidence` | `context`, `constraints` |
| `research` | `title`, `goal`, `decides`, `evidence` | `context`, `constraints` |
| `brainstorm` | `title`, `goal` | `context`, `constraints` |
| `operations` | `title`, `case`, `since`, `until` | `context` |
| `review` | `title`, `reviews` (a Work ID) | `context` |

Submit `development` with `repository` and maybe `ref`, `investigate` and `operations` with `repository` or `project` and maybe `ref`, `review` with neither, `research` with `project`, and `brainstorm` maybe with `project`. Beside the Task, each but a review and a repair also names [the item or the topic it is for](submit-and-follow.md#what-it-is-for).

- `decides`: what the answer would change. `evidence`: what counts as an answer.
