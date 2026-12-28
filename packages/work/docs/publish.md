---
summary: How a result reaches the git host, what refuses it, and how to try again
covers: [packages/work/src/publish.ts]
related: ["[[packages/work/docs/pull-request-text]]", "[[packages/work/docs/development]]", "[[docs/decisions/ADR-0010-task-and-pull-request]]"]
---
# Publish

Part of [work](../README.md). Code: `publishCandidate` in `src/publish.ts`, `publish` in `src/index.ts`. A Work that succeeded is published once by the Host, where its workspace named a [`pullRequest`](../README.md#settings) at admission. Otherwise, and for a replay, the branch stays local and `work show` says so.

1. The Host lists the pull requests of the branch, in every state. Of the newest 1000 with that name only those from the destination repository count.
2. It looks for [login values](#what-refuses-it) in all that would leave the machine.
3. It pushes the candidate, without tags or force. A [repair](repairs.md#how-it-lands) has a condition on its push.
4. It asks the git host [how the text renders](pull-request-text.md#the-rendering-check).
5. It opens a draft with the title of the Task.

| Outcome | Means |
| --- | --- |
| `opened` | A pull request or comment was made |
| `found` | It was there: one open pull request to the recorded base, or a merged one with the commit in its head |
| `failed` | With the reason, and the commit and pull request when it got so far. The Work keeps its status |

A closed pull request, or one merged without the commit, is reported and not replaced. More than one match, or another base, stops the try. The Host merges nothing, deletes no remote branch, and edits or closes no pull request. It cannot prevent another actor from opening one for the same branch at the same moment.

## Try again

`work.publish`, or `system work publish --work <id>`, makes one more try with the same code. A Work that ended gets no timed retry, so a recorded failure needs this command. Calls for one Work at once share one try.

It is refused for a [cancelled](cancel-a-work.md) Work, for a replay, and until every row of the Host is mounted: a Worker still to come could not be asked for its login values. A try that a killed Host left without an outcome is made again by the next Host that serves; one that a stop cut off is recorded as failed. So `works.running` of `host.status` counts a Work that is being published, whatever its status.

## `git` and `gh`

Both run with the environment and the login of the operator, on the GitHub repository in the URL of the remote. A missing or signed-out `gh` fails the try, not the start of the Host. So does one that has not answered in 20 seconds: what it was asked may have been done. `work show` reads the state of the pull request when asked, and says `unknown` and why when it cannot. That state is not stored.

## What refuses it

Before anything is pushed, rendered or posted, the Host asks every Worker for its current login values (`secrets()`: [Claude Code](../../runtime/README.md#quota-readings), [Codex](../../runtime/README.md#the-codex-row), [website](../../website/README.md#boundaries-and-entry-points)) and looks for each in:

- every commit that the push would send: its added lines, the names of added and renamed files, its author, committer and message. Of a merge, only what no parent has;
- the title, each requirement, and the whole body before it is cut, also of a repair, whose body is posted nowhere;
- the whole text of a review, and the comment before every update.

A match refuses the whole publication, and nothing is masked. The reason names the place and the `ref` of the Worker, never the value. **Replace that credential**, then publish again. Only a value in a review leaves [the comment](pull-request-text.md#the-comment-on-reviews-and-repairs) to be written, without its findings.

An answer of git that cannot be read or lacks a commit refuses the publication too, and so does one over 32 MiB: the change is too large to look through. What the destination holds already is not looked at; when that is not wholly known, the Host reads more than it needs.

**What it cannot find:**

- a value shorter than 20 characters, or one that a Worker could not read;
- a value in another form than its own characters in UTF-8, where a line break counts as a space: UTF-16, Base64, percent-encoded, with JSON or HTML escapes (unless `secrets()` returns that form), in a compressed file such as `.zip`, `.docx` or PDF, split by other characters or over two files, encrypted or hashed;
- a secret that is no login of a Worker;
- what stands only in removed lines or in a submodule;
- what stands in stored logs and Artifacts.
