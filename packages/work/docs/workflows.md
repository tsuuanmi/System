---
summary: The format of a Workflow file, and which Workflows there are
covers: [packages/work/src/workflows.ts, packages/work/workflows/brainstorm.yml, packages/work/workflows/operations.yml]
---
# Workflows

A Workflow is a file `workflows/<id>.yml`.

[`development`](../workflows/development.yml) is the default. [`review`](review.md), [the two of research](../../../docs/operations/ask-for-research.md) and [`operations`](#operations) have their own text; `brainstorm` gives two independent proposals, which can be by one provider, then a synthesis.

## The file

```yaml
id: example
version: 1
task:
  title: { kind: line, required: true }
steps:
  - id: answers
    kind: pool
    lanes: 2
    steps:
      - { id: answer, kind: worker, capability: example.answer, produces: text, instructions: Answer the question. }
  - { id: synthesis, kind: worker, capability: example.synthesis, produces: text, reads: [answers] }
```

- `id`, `version`: the name to submit, and a number to raise with each change of the file.
- `task`: fields of the `kind` `line`, `text`, `list` or `criteria`. `title` is a required `line`. At most one is `criteria`, and none in a Workflow of text steps.
- `kind: worker`: one Attempt. `capability` is what the Worker must offer, `instructions` (up to 8,192 characters) say how the step is done, and `skills` names the [skills](../src/shared.ts) it gets.
- `produces`: `change`, the default, or `text`. A text step can have `repository: read`, a worktree at the pinned commit whose changes are thrown away, and `reads`, the earlier text steps whose texts it gets.
- `kind: check`: the Check.
- `kind: review`: last, after a Check. `repairs` is how often the writer may be sent back, `say` the line it is then told. Its reader gives a [criterion verdict](review.md#the-criterion-verdicts) on each criterion, which is not the Verdict of the Check before it, starts no repair and decides no merge.
- `kind: pool`: its steps once for each lane. `min`, 1 by default, is the fewest reports it needs; `lanes` is the fewest of a Work that asks for no number.

Either every step gives a text and there is no Check, or the steps make a change and the only text is a review after a Check.

A Work pins the whole definition, so a changed or deleted file reaches only later admissions: a stored Work of a Workflow that is gone is read, and goes on. The Host reads every file as it starts, and **one that is refused stops the start**.

## `operations`

A case is a file of the repository that says [how to judge a running system](../../../docs/operations/judge-a-running-system.md) ([its fields](../../verification/docs/operations.md)). Programs `measure`, inject the `faults` and give the `verdict`, which the agent of `report` cannot change.
