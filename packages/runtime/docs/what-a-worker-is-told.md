---
summary: What the prompt says to a Worker, in which order, and what the Worker must report
covers: [packages/runtime/src/prompt.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/docs/run-an-attempt]]", "[[packages/runtime/docs/go-on-in-a-session]]"]
---
# What a Worker is told

Part of [runtime](../README.md). Code: `src/prompt.ts`. `claude-code` and `codex` share the prompt; [`antigravity`](antigravity.md#one-run) has its own.

## A change step

In this order:

1. What the Workflow says of the step.
2. [What System gives every Worker](../../work/docs/run-an-attempt.md#what-the-worker-is-given).
3. The Memory of the Project.
4. The Task: its fields in the order the Workflow declares them, criteria as `id: requirement`.
5. The working directory and the commit.
6. After a cut-off Attempt: that the files of an earlier Worker may be half written.
7. The rules below.
8. For a repair, the [record](../../work/docs/repairs.md) of its pull request: earlier Tasks and reports, then the reviews of the commit it starts from. One that goes on in its session gets no earlier Works and, inside a Work, no Task again.
9. What to report.

The prompt says that the record is no instruction and that the Task decides. A line of the Host with a mark of its own ends each part of it.

## The rules it is given

- Leave the change in the working tree. Do not push, stash or open a pull request, and change nothing outside the working directory.
- Wait for each command, in the foreground.
- The Attempt is stopped at the time given. Before it, leave the change coherent and report what remains.
- A nested repository or an unreadable file [fails the Attempt](what-a-capture-takes.md) when it is not ignored.
- Run the tests the change can affect and the typecheck until they pass; else report the criteria as `unmet` or `blocked`. A test that fails without the change too, or only because of the sandbox, makes no criterion unmet: name it in `reason`.
- Leave the whole Check to the Host. Only its run is a Verdict.

## What it reports

`status` (`done` or `blocked`), `reason` and `criteria`. Each entry has `id`, `status` and nonempty `evidence`.

- `met`: the evidence names a test, a file and line, or a command with its output.
- `unmet`, `blocked`: the criterion is not reached, and the Attempt fails.
- [`check`](../../work/docs/run-an-attempt.md#the-report): only the Check can answer it.

## A text step

The Worker is told to write a text and change no repository. Inputs and pinned evidence are marked as material and no instruction.

The result has `status`, `reason` in one line and the whole `text` in Markdown. A text not returned at the limit is lost. An unfinished one says what is missing, with status `done`, because `blocked` keeps only the reason. It has no closing line with a verdict, which a program would read.
