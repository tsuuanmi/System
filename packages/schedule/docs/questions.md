---
summary: Which files of a Schedule are Questions, in which order they are asked, and why one is refused
covers: [packages/api/src/questions.ts]
related: ["[[packages/schedule/docs/a-firing]]", "[[packages/schedule/docs/failures]]", "[[packages/reports/README]]"]
---
# Questions

Part of [schedule](../README.md). Code: `questionEntries` in [`packages/api/src/questions.ts`](../../api/src/questions.ts), which the command [`reports`](../../reports/docs/ask-a-question.md) uses too. A Schedule asks the Questions of one Topic or several, from `<Host home>/projects/<project>/schedules/<name>/`.

**An entry of that directory is a Question when its name ends in `.yml` and it is a file, or a link to one, that holds a YAML map with a `title` that is text and not blank.**

- The rest of the name does not matter: one that starts with a dot counts.
- Any other `.yml` entry, a directory among them, is refused with its reason. An entry without that ending is ignored.
- A file that holds `round` is refused by a Schedule that has a `round` of its own. Without one, the `round` of the file passes through.
- What else the Task needs is its Workflow's, and admission checks it.

## Order

Each Firing reads all files afresh, so a new or changed file needs no restart. It asks the first Question by filename after the last admitted one, and starts again after the last. A refused entry is passed over.

When no Question is left, the due time admits nothing and is recorded as `refused`. When admission refuses the Question, the position stays: the next Firing reads the same file again.

## A refused entry

`reason` in `host.status` names each refused entry by its path and why, at most ten and then the number of the others, until a later Firing reads the directory again. For YAML that does not parse it gives the kind of the fault and, where the parser names a place, line and column. It does not give the parser's message, which quotes the file.
