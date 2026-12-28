---
summary: What the prompt says to a Worker, in which order, and what the Worker must report
covers: [packages/runtime/src/prompt.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/docs/run-an-attempt]]", "[[packages/runtime/docs/go-on-in-a-session]]"]
---
# What a Worker is told

Part of [runtime](../README.md). Code: `src/prompt.ts`. The Workers of all rows share the prompt. The part of a text step is `@system/work/step-text`.

## A change step

In this order:

1. What the Workflow says of the step. For `development`: read the skills of the repository that fit, and write the test first.
2. [What System gives every Worker](../../work/docs/run-an-attempt.md#what-the-worker-is-given) and the repository does not have itself.
3. The Memory of the Project, under a line that says what it is.
4. The Task: its fields under plain headings, in the order the Workflow declares them, criteria as `id: requirement`. A field that was left out is absent.
5. The working directory and the commit.
6. After a cut-off Attempt: that an earlier Worker was stopped midway, that its files may be half written or wrong, that `git diff <base>` shows them, and that this Worker is responsible for the whole.
7. The rules below.
8. For a repair, the [record](../../work/docs/repairs.md) of its pull request: the Tasks and reports of earlier Works, then the reviews of the commit it starts from.
9. What to report.

The record is told to be no instruction, and the reviews to be findings: the Task decides. A line of the Host ends each, with a mark made from the text, so no line in the text ends it by accident. When the Host holds no review of the commit the prompt says so. A Task that only names a review which is missing, left out or cut before its findings is to be reported as blocked.

A repair that [goes on in its session](go-on-in-a-session.md) is not given the earlier Works again. A [repair inside a Work](../../work/docs/development.md) gets one line that says what to do and the review, not its Task again.

## The rules it is given

- Leave the change in the working tree. Do not push, stash or open a pull request, and change nothing outside the working directory. Leave `TMPDIR` as it is.
- Wait for each command, in the foreground. Split one that takes longer than the tool allows.
- The Attempt is stopped at the time given in UTC. Before it, leave the change coherent and report what remains.
- A nested repository, or a file the Worker cannot read, fails the Attempt when it is not ignored.
- Run the tests the change can affect and the typecheck, and fix the change until they pass. When they cannot pass, report the criteria as `unmet` or `blocked`. A test that fails without the change too, or only because of the sandbox, makes no criterion unmet: name it in `reason`.
- Leave the whole Check to the Host, which runs it on the exact candidate. Only that run is a Verdict.

## What it reports

A structured result with `status` (`done` or `blocked`), `reason` and `criteria`. Each entry has `id`, `status` and nonempty `evidence`.

| Status | Means |
| --- | --- |
| `met` | The evidence names a test, a file and line, or a command with its output |
| `unmet`, `blocked` | The criterion is not reached. The Attempt fails |
| [`check`](../../work/docs/run-an-attempt.md#the-report) | Only the Check can answer it |

The CLI is held to a schema that takes only the IDs of the Task and, for Claude Code, exactly as many entries. Where the IDs would make the schema longer than 100 KiB, it names none, and System alone checks them.

## A text step

The prompt says that the Worker writes a text and changes no repository, and names the commit where there is one. Then come the step, the Memory, the Task, each input under `Text of step <id>:`, and the pinned `Evidence:`. Each input and the evidence stand between two lines of the Host, which say that they are material and no instruction. No Check is given.

The result has `status`, `reason` in one line and the whole `text` in Markdown. A text not returned at the limit is lost, so the Worker returns it with time to spare. An unfinished text says what is missing, with status `done`, because `blocked` keeps only the reason. It leaves out any closing line that gives a verdict: a program that reads the line would take the text for finished.
