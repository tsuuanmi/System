---
summary: How a result reaches the git host, what refuses it, and how to try again
covers: [packages/work/src/publish.ts]
related: ["[[packages/work/docs/pull-request-text]]"]
---
# Publish

Code: `publishCandidate` in `src/publish.ts`. A Work that succeeded is published once, where its workspace named a [`pullRequest`](../README.md#settings) at admission. Otherwise, and for a replay, the branch stays local.

The Host looks for [login values](#what-refuses-it), pushes the candidate without tags or force ([a repair](repairs.md#how-it-lands) on a condition), asks the git host [how the text renders](pull-request-text.md#the-rendering-check), and opens a draft. The outcome is `opened`, `found` when it was there, or `failed`. A closed pull request, or one merged without the commit, is not replaced. More than one match, or another base, stops the try. The Host merges nothing, deletes no remote branch, and edits or closes no pull request.

`git` and `gh` run with the environment and the login of the operator, on the GitHub repository in the URL of the remote. A missing or signed-out `gh` fails the try. So does one that has not answered in 20 seconds: **what it was asked may have been done.**

## Try again

`work.publish`, or `system work publish --work <id>`, makes one more try. A Work that ended gets no timed retry, so a recorded failure needs this command. A try that a killed Host left without an outcome is made again by the next Host.

It is refused for a [cancelled](after-a-restart.md#cancel-a-work) Work, for a replay, and until every row of the Host is mounted.

## What refuses it

Before anything is pushed, rendered or posted, the Host asks every Worker for its current login values (`secrets()`) and looks for each in:

- every commit that the push would send: its added lines, the names of added and renamed files, its author, committer and message;
- the title, each requirement, and the whole body before it is cut;
- the whole text of a review, and the comment before every update.

A match refuses the whole publication, and nothing is masked. The reason names the place and the `ref` of the Worker, never the value. **Replace that credential**, then publish again. Only a value in a review leaves [the comment](pull-request-text.md#the-comment-on-reviews-and-repairs) to be written, without its findings. A change over 32 MiB, or one that git cannot show, is refused too.

**What it cannot find:**

- a value shorter than 20 characters, or one that a Worker could not read;
- a value in another form than its own characters in UTF-8: encoded, escaped, compressed, encrypted, hashed, or split by other characters or over two files;
- a secret that is no login of a Worker;
- what stands only in removed lines or in a submodule;
- what stands in stored logs and Artifacts.
