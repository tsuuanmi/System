---
summary: What the Host writes on a pull request, and what it takes out
covers: [packages/work/src/publish.ts]
related: ["[[packages/work/docs/publish]]"]
---
# The text on a pull request

Code: `publicationBody` and `summaryBody` in `src/publish.ts`.

## The body

It holds the Task, the Worker's report, the Verdict and the record of the Work. **The Task is posted as you wrote it, so it must be fit to publish.** The Worker's words are fenced, so mentions in them notify nobody. A body over 60,000 characters is cut.

## Paths and the Memory

This holds for the words of a Worker, a review, the command of a Check and the title of a pull request. The other fields of the Task stay as written.

- A path under the repository (not in a review) or the directory of an Attempt becomes the path in the repository.
- Another absolute path becomes `[path outside repository]`; `tests/work.test.ts` holds where one is seen. **Some stay as written**: one right after a letter, a digit or a mark such as `.`, `~`, `-`, `)`, `]`, `}`, `<` or `>`, so `file:///srv/x` and `2>/srv/x`, and a glob such as `**/dir/**`.
- A whole line of the Memory, of 20 characters or more, becomes `[line of the Memory]`. **A paraphrase is not caught**.

In a [research comment](research.md#a-round) only the rules on the home, the temporary directory and the Memory hold.

## The rendering check

Before it posts, the Host asks the git host how the text renders. If that would notify somebody, or in the comment link an issue, a pull request or a discussion, the markup is shown and not rendered. When the request fails nothing is posted, though the branch may be pushed already: `work.publish` tries again.

## The comment on reviews and repairs

A pull request has one, made anew when a review is published or a repair was pushed. It holds each review and repair, the important findings on the newest head, and its state, for which a [`diff-review`](review.md#read-a-diff-without-a-checkout) does not count. Each reading of one gets a line, and what it calls important is shown there unchecked. The states:

- `Not reviewed`: no review that succeeded read this head. One of an earlier head does not count, also where only a merge of the base came after it: the [gate](../../gate/README.md) judges that.
- `Not clean`: a review of this head names an important finding.
- `Not known`: none does, but the numbers of one are unknown, or the remote did not say which head is the newest.
- `Clean`: the numbers of every review of this head are known, and none has an important finding. Weakened tests do not change this.

**It can be out of date.** The Host does not notice a push by others: the state holds for the head it names.

When the comment holds a login value it is written without any finding, and `publication.reason` says so. If it still holds one, nothing is written.

The Host changes only a comment that begins with its fixed line and that its own login on the git host wrote.
