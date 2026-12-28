---
summary: How to write a Task that a Worker can meet, and which fields each Workflow takes
covers: [packages/work/src/task.ts]
related: ["[[docs/operations/work-and-clients]]", "[[docs/operations/submit-and-follow]]", "[[docs/decisions/ADR-0010-task-and-pull-request]]"]
---
# Write a Task

A Task is met when its Worker reports every acceptance criterion `met` with evidence, or `check` for one that the Check then answers with a pass. What the fields mean: [ADR-0010](../decisions/ADR-0010-task-and-pull-request.md#the-task).

**First:** [System can take the work](before-you-submit.md). A Task that comes from the operator's own words goes through the skill [`intent`](../../packages/mcp/skills/intent/SKILL.md): what to look up, what little to ask, and how to compare the Task with their words and the repository.

The Worker does not see your conversation. It has the Task, the Project's Memory and, for `development`, `investigate`, `engineering` and `review`, a checkout. Write down what you know that it needs.

```yaml
title: The export command writes CSV
goal: A user can open an export in a spreadsheet. Today the command writes only JSON.
context: The command is src/export.ts and its tests are tests/export.test.ts.
constraints:
  - JSON stays the default output.
  - The import command is out of scope.
acceptance:
  - id: csv-output
    requirement: "`app export --format csv` prints the records as CSV; a test runs the command."
  - id: unknown-format
    requirement: "`app export --format xml` prints the formats it accepts; a test runs the command."
```

## The whole Task

- **One whole Task.** Split work only for a reason, such as parts that are independent.
- **Scope.** `goal` says what must be true and why; `constraints` say what must stay as it is and what is out of scope.
- **What a Task says about the code is checked in the code first, and names the file and line.** State the behaviour wanted, not the mechanism. No Check shows that the Task is true.
- **It does not contradict what the Host tells every Worker**: where it works and what it runs before it reports ([runtime](../../packages/runtime/README.md)). Else the Worker follows one of the two.
- **It holds nothing that may not be published.** The Task is published with the pull request ([what that rules out](../decisions/ADR-0010-task-and-pull-request.md#the-pull-request)).
- **`branch`**, such as `feat/workflow-uses-workflow`, names the purpose. The Host adds a Work suffix ([branch rule](../../packages/work/README.md#branch-names)). A repair gives none: it inherits the original's branch.
- **Quote a text with ` #` in it, or write it as a block with `|`.** In YAML a space and `#` begin a comment: of `goal: The report of PR #252 is wrong` only "The report of PR" is the value. The command line [refuses such a value](../../packages/cli/README.md#use) and names the field. Over MCP `#` is a character like any other.

## Each criterion

- **The Worker can show it by itself, with what it is given.** A reader can open the evidence: a test, a file and line, a command and what it printed.
- **What only the Host or you can establish is no criterion:** the Check Verdict, a merge, a deployment, how long the whole Check takes, a run against the real git host or a real agent CLI. You prove a merge and a deployment afterwards; a review checks the others.
- **A criterion the Worker cannot show is `blocked` and fails the Work**, although the work may be done. Only what the Check itself runs is reported as [`check`](../../packages/work/README.md#the-task-and-criterion-report), and the Check answers: its own pass, or a test that fails without the change too or only because of the Worker's sandbox.
- **One thing each.** Of a criterion with two requirements the report does not say which half failed.
- **Behaviour names its entry point, the action and the observed result.** The entry point is what a user calls: a command, an MCP tool or a Host operation, not an internal function. Not "Publishing a failed Work again opens one pull request", but: "Run `system work publish --work <id>` (MCP: `work_publish`) on a Work whose publication failed; `system work show --work <id>` then reports one pull request number." The operator judges this rule after ten pull requests that follow it: six or more merged without a repair speak for it.
- **A document:** the criterion names the code or test that holds each new statement.
- **Four more cases each get a criterion that says what the reader sees**, and the Worker shows each by a run: the action fails or is cancelled halfway; the input is not of the form; there is more than the answer can hold, also as many small items; something else changes the same thing at the same time, arrives out of order, or was left by an earlier run. Leave out one that cannot happen, and say why in the Task.

## A line for the operator

When the operator will see or can do something new, or something they met is repaired, the last line of `goal` is `Changelog: <sentence>`: one plain sentence of at most 80 characters that says what they get. It names no file or package and no concept that [GLOSSARY.md](../../GLOSSARY.md) has to explain. Any other change has no such line: nobody writes `none`.

- Good: `Changelog: You can hide email addresses on the dashboard.`
- Bad: `Changelog: view.ts masks the login of each Account.`

The line reaches the pull request with the goal. [A command of `ui`](../../packages/ui/README.md#tell-what-each-release-brought) puts it under its release, and the dashboard [shows it](../../packages/ui/README.md#changelog). In a Task file, write such a `goal` as a block with `|`: a folded text joins the line to the sentence before it.

Where only a repair brings the line, add it to the text of the pull request by hand: a repair does not change that text.

## A repair

The Task names the review and what to do about it, in a few lines. The Worker is given the text of each `review` Work of the head the repair starts from and, when it does not go on in the session, the Tasks and reports of the earlier Works ([the record](../../packages/work/README.md#repairs-and-publication-safety)). What was found in another way (by you, by CI, in a comment) stands in the Task with how it was seen: the command, the input, what came back.

## The fields of each Workflow

| Workflow | Required fields | Optional fields | Submit with |
| --- | --- | --- | --- |
| `development` | `title`, `goal`, `acceptance` | `context`, `constraints`, `branch`, `repairs` | `repository`, maybe `ref` |
| `investigate` | `title`, `goal`, `decides`, `evidence` | `context`, `constraints` | `repository`, maybe `ref` |
| `research` | `title`, `goal`, `decides`, `evidence` | `context`, `constraints`, `round` | `project` required with `round`, otherwise optional |
| `attest` | `title`, `report` | `decides`, `context`, `constraints` | maybe `project` |
| `sort` | `title`, `goal`, `known`, `results` | `context`, `constraints` | maybe `project` |
| `brainstorm` | `title`, `goal` | `context`, `constraints` | maybe `project` |
| `engineering` | `title`, `case`, `since`, `until` | `context` | `repository`, maybe `ref` |
| `review` | `title`, `reviews` (a Work ID) | `context` | neither `repository` nor `ref` |
| `diff-review` | `title`, `reviews` (a Work ID) | none | neither `repository` nor `ref` |

- `decides`: what the answer would change. `evidence`: what counts as an answer and what does not.
- `sort` merges `results`, each under its Question and Work ID, into findings against `known`: one a line with ID and state, or that there are none. `goal` says how to sort and the exact form of the answer. It reads no repository.
- `round`: the number of a pull request ([follow a round](follow-a-round.md)). When the Work succeeds, the Host posts its result there, which may be public.
- `case`: the ID of `cases/<id>.yml`, or the path `<directories>/cases/<id>.yml` ([judge a running system](judge-a-running-system.md)).

Then [submit it](submit-and-follow.md). A Task that does not fit is refused, with every wrong path named at once.
