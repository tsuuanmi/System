---
summary: The format of a Workflow file, which Workflows there are, and what a file is refused for
covers: [packages/work/src/workflows.ts, packages/work/workflows/brainstorm.yml, packages/work/workflows/engineering.yml]
related: ["[[packages/work/docs/submit-a-work]]", "[[packages/work/docs/lanes]]", "[[packages/verification/docs/engineering]]"]
---
# Workflows

Part of [work](../README.md). Code: `src/workflows.ts`, `workflows/`. A Workflow is a file `workflows/<id>.yml`: the fields of its Task and its steps.

| Workflow | Gives | Read |
| --- | --- | --- |
| `development`, the default | A checked change, and its review and repairs | [development](development.md) |
| `review` | A review of a pull request | [review](review.md) |
| `diff-review` | Readings of its diff, without a checkout | [diff-review](diff-review.md) |
| `research`, `investigate`, `attest`, `sort` | An answer from sources | [Research](research.md) |
| `brainstorm` | Two proposals, `idea-a` and `idea-b`, that run at once and do not see each other, of [different providers](routing.md#different-providers) where two offer `brainstorm.idea`; then a `synthesis` that reads both | [`brainstorm.yml`](../workflows/brainstorm.yml) |
| `engineering` | Whether a running system keeps the limits of a case | [Below](#engineering) |

## The file

```yaml
id: example
version: 1
task:
  title: { kind: line, required: true }
  goal: { kind: text, required: true }
steps:
  - id: answers
    kind: pool
    lanes: 2
    steps:
      - { id: answer, kind: worker, capability: example.answer, produces: text, instructions: Answer the question. }
  - { id: synthesis, kind: worker, capability: example.synthesis, produces: text, reads: [answers] }
```

| Field | Meaning |
| --- | --- |
| `id`, `version` | The name to submit, and a number to raise with each change of the file |
| `task` | The fields in the order of the prompt: `kind` is `line`, `text`, `list` or `criteria`. `title` is a required `line`. At most one `criteria`, and none in a Workflow of text steps |
| `kind: worker` | One Attempt. `capability` is what the Worker must offer. `instructions`, up to 8 KiB, say how the step is done, whatever the Task |
| `skills` | Skills of System whose text [the Worker is given](run-an-attempt.md#what-the-worker-is-given) |
| `produces` | `change`, the default, or `text` |
| `repository: read` | On a text step: a worktree at the pinned commit. What is changed there is thrown away. Without it the directory is empty |
| `reads` | On a text step: earlier text steps, whose whole texts it gets in this order. The name of a pool stands for the last step of every lane left |
| `kind: check` | The Check, on the candidate of the step before |
| `kind: review` | Last, after a Check: the step of `review.yml`. `repairs` is how often the writer may be sent back, `say` the one line it is then told |
| `kind: pool` | Its Worker steps once for each [lane](lanes.md), as `<pool>-<n>.<step>`. `min`, 1 by default, is the fewest reports it needs. `lanes` is the fewest of a Work that asks for no number |

## How the steps run

Where every step gives a text, a step starts once those that it `reads` have succeeded. In any other Workflow each step waits for the one before. A failed step ends the Work once its running steps have ended, but for [these cases](routing.md#when-an-account-is-unavailable).

A Workflow is of one of two kinds: all steps give a text, and then it has no Check; or they make a change, and the only text is a review after a Check. Any other mix is refused.

## Change one

A Work pins the whole definition, so a changed file reaches only later admissions. The Host reads every file as it starts, and one that is refused stops the start. The refusal names the file and the reason: an unknown field or kind, a duplicate key or step ID, a file name other than `<id>.yml`, `reads` of a step that is missing, later, the step itself or named twice, or a skill that the release lacks.

## `engineering`

It says whether a running system keeps the limits of a **case**, a file of the repository at the pinned commit: [how to judge a system](../../../docs/operations/work-and-clients.md#judge-a-running-system), and [what a case is](../../verification/docs/engineering.md). Programs `measure`, inject the `faults` and give the `verdict`; `faults` waits for `measure` so as not to disturb it. The agent of `report` explains the numbers before the verdict. The result is the table of the verdict, which the report cannot change, followed by the report.
