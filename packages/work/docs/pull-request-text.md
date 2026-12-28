---
summary: What the Host writes on a pull request - the body, the one comment on reviews and repairs - and what it takes out
covers: [packages/work/src/publish.ts]
related: ["[[packages/work/docs/publish]]", "[[packages/work/docs/review]]", "[[packages/gate/README]]"]
---
# The text on a pull request

Part of [work](../README.md). Code: `publicationBody`, `summaryBody` and `repositoryPaths` in `src/publish.ts`.

## The body

It begins with `System Host: Work <id>`. A section with nothing in it is left out.

| Section | Holds |
| --- | --- |
| What changes | The goal of the Task, then the Worker's summary, marked as its own statement and not a Verdict |
| Acceptance criteria | For each: its ID, the status the Worker reported last, and the requirement |
| Check | Its name, Verdict, commit and minutes |
| Details | Folded: the other fields of the Task, the Worker's evidence, and the record of the Work with its usage |

**The Task is posted as you wrote it, so it must be fit to publish.** A field stands in a fenced block, and a requirement in a code span, when it could reach past its place, as with an open fence or an HTML tag; a field also when it holds a heading of its own. The Worker's words are always fenced, so markup, mentions and issue numbers in them do nothing.

A body over 60,000 characters is cut at the end of a line, and a note at the top names the Work that holds the rest.

## Paths and the Memory

This holds for the words of a Worker, a review, the command of a Check and the title of a pull request. The other fields of the Task stay as written.

| In the text | Becomes |
| --- | --- |
| A path under the repository (not in a review) or under the directory of an Attempt | The path in the repository |
| A path beside such a directory, as `<repository>-feat`, and any under the home or the temporary directory | `[path outside repository]` |
| Another absolute path at the start of a line, or behind a space, a quote, a bracket, a mark of emphasis or most punctuation | `[path outside repository]` |
| A whole line of the Memory, of 20 characters or more | `[line of the Memory]`. A paraphrase is not caught |

What stays: `src/a.ts`, `~/x`, `packages/{work,host}/src`, `2>/dev/null`, `</details>`, an address with `//`, and a glob such as `**/*.ts`. One such as `**/tests/a.ts` stays only at the start of a code span; elsewhere, as in a fenced block, it is replaced. `tests/work.test.ts` holds the exact rule.

Only whole lines of the Memory are taken out, so the instructions of a step whose text is published tell the Worker to say nothing of it. In a [research comment](research.md#a-round) only the rules on the home, the temporary directory and the Memory hold.

## The rendering check

Before it posts, the Host asks the git host how the text renders. If that would notify a user or a team, and in the comment also if it would link an issue, a pull request or a discussion, the text is posted with its markup shown and not rendered, under a sentence that says why. When the request fails nothing is posted, though the branch may be pushed already: `work.publish` tries again.

## The comment on reviews and repairs

A pull request has one, of at most 2,500 characters, and up to 1,200 more once a [`diff-review`](diff-review.md) read it. The Host makes it anew from its records each time a review is published or a repair was pushed. It holds, in this order:

1. The fixed line `System Host: the reviews and repairs of this pull request`, by which the Host finds it.
2. The state of the newest head, with that head in full:

   | State | When |
   | --- | --- |
   | `Not reviewed` | No review that succeeded read this head. One of an earlier head does not count, also where only a merge of the base came after it: the [gate](../../gate/README.md) judges that |
   | `Not clean` | A review of this head names an important finding, in its short part or its last line |
   | `Not known` | None does, but the numbers of one are unknown, or the remote did not say which head is the newest |
   | `Clean` | The numbers of every review of this head are known, and none has an important finding. Weakened tests do not change this |

3. A line for each review that succeeded and each repair that was pushed: the Work, or inside one the Attempt, the head and the numbers. These are `numbers unknown` when the short part or the last line is missing or not in its form, or the two disagree. Without room the oldest are only counted.
4. The important findings on the newest head, each cut at 300 characters. What does not fit, and those of a review that holds a login value or cannot be cleaned, are counted, with the IDs of up to four reviews.
5. A line for each reading of a `diff-review`, that it does not count and whether a part was not shown to it, then its important findings where there is room.
6. The commands that open the whole texts.

**It can be out of date.** The Host does not notice a push by others: the state holds for the head it names, until the next review, repair or `work publish` of one. Of one inside a Work, `work publish` writes only what did not reach the pull request yet.

**What it takes out.** Paths and lines of the Memory as above, these also with other spaces between the words. A mention stands in a code span and notifies nobody. When the comment holds a login value it is written without any finding, and `publication.reason` says so though the try did not fail. If it still holds one, nothing is written.

**One, and the Host's own.** It changes only a comment that begins with the fixed line and that the login of `gh` wrote, one call at a time for a pull request, so two reviews that end together leave one comment that names both. One that somebody deleted is posted anew. Other comments are not touched. The outcome is `opened` when it was posted and `found` when it was there, for a repair always `found`.
