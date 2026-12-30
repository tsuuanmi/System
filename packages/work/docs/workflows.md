---
summary: The format of a Workflow file, which Workflows there are, and how a pool runs its lanes
covers: [packages/work/src/workflows.ts, packages/work/workflows/brainstorm.yml, packages/work/workflows/engineering.yml]
related: ["[[packages/work/docs/research]]"]
---
# Workflows

Code: `src/workflows.ts`. A Workflow is a file `workflows/<id>.yml`.

[`development`](development.md) is the default. [`review`](review.md), [the two of research](research.md) and [`engineering`](#engineering) have their own text; `brainstorm` gives two independent proposals, then a synthesis.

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
- `kind: worker`: one Attempt. `capability` is what the Worker must offer, `instructions` (up to 8,192 characters) say how the step is done, and `skills` names the [skills](run-an-attempt.md#what-the-worker-is-given) it gets.
- `produces`: `change`, the default, or `text`. A text step can have `repository: read`, a worktree at the pinned commit whose changes are thrown away, and `reads`, the earlier text steps whose texts it gets.
- `kind: check`: the Check.
- `kind: review`: last, after a Check. `repairs` is how often the writer may be sent back, `say` the line it is then told.
- `kind: pool`: its steps once for each lane. `min`, 1 by default, is the fewest reports it needs; `lanes` is the fewest of a Work that asks for no number.

Either every step gives a text and there is no Check, or the steps make a change and the only text is a review after a Check.

A Work pins the whole definition, so a changed or deleted file reaches only later admissions: a stored Work of a Workflow that is gone is read, and goes on. One is only read: a `research` whose steps name a `provider`, up to version 7, [ends](failures.md) where a step is left to do. The Host reads every file as it starts, and **one that is refused stops the start**.

## Lanes

A pool runs its steps once for each **lane**, `<pool>-<n>`, each of another Account. The Work pins its lanes:

- With `reports: <n>`, from `min` to 100: that many, also more than there are Accounts. Refused with fewer Accounts than `min`.
- Without: one for each provider with a regular Worker for the first step, and never fewer than `lanes`. Stand-bys count where those are too few. Refused with fewer Accounts than `lanes`.

### Who takes a lane

An Account whose Attempt for another lane runs, succeeded or failed on the question is not asked again.

1. Stand-bys take a lane only when no regular Account is left, idle or busy.
2. While fewer than two providers write or wrote a report, a lane prefers an unused provider and waits for its busy regular Account.
3. After that it takes an idle Account, of an unused provider first, in the [usual order](routing.md#the-order).

### When a lane drops out

When one of its steps fails, or no Account is left for it. The pool goes on while `min` reports can still come; otherwise the Work fails.

## `engineering`

A case is a file of the repository that says [how to judge a running system](../../../docs/operations/judge-a-running-system.md) ([its fields](../../verification/docs/engineering.md)). Programs `measure`, inject the `faults` and give the `verdict`, which the agent of `report` cannot change.
