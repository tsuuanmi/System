---
summary: What of a Task is posted as written, and which paths and Memory lines a publication does not catch
covers: [packages/work/src/publish.ts]
related: ["[[packages/work/docs/publish]]"]
---
# The text on a pull request

## The body

It holds the Task, the Worker's report, the Verdict and the record of the Work. **The Task is posted as you wrote it, so it must be fit to publish.** The Worker's words are fenced, so mentions in them notify nobody. A body over 60,000 characters is cut.

## Paths and the Memory

The path rule holds for the words of a Worker and of a review, the command of the Check and the title of the pull request; the Memory rule for those words only. The other fields of the Task stay as written.

- An absolute path outside the repository becomes `[path outside repository]`. **Some stay as written**: one right after a letter, a digit or a mark such as `.`, `~`, `-`, `)`, `]`, `}`, `<` or `>`, so `file:///srv/x` and `2>/srv/x`, and a glob such as `**/dir/**`.
- A whole line of the Memory, of 20 characters or more, becomes `[line of the Memory]`. **A paraphrase is not caught**.

A [research comment](research.md) replaces only paths under the home or the temporary directory, and lines of the Memory.

## The comment on reviews and repairs

**The one comment can be out of date.** The Host does not notice a push by others: its state holds for the head it names.
