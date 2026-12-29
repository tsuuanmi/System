---
summary: Which Account repairs a pull request, what it is given, and when a repair cannot start or land
covers: [packages/work/workflows/development.yml]
related: ["[[packages/work/docs/development]]"]
---
# Repairs

Code: `writerFor` and `recordOf` in `src/index.ts`, `repairOutdated` in `src/publish.ts`. A repair is a `development` Work with `repairs: <Work ID>`, or a step [inside a Work](development.md).

## Submit one

`repairs` names the original Work, with an open pull request. The Host pins the head of its branch, with the commits of others in it, as the base. Refused are `ref` or `branch` beside it, a replay, an unknown Work or one of another repository, a Work that still runs or has no destination, and another repair: name its original Work.

No review follows by itself: [ask for one](../../../docs/operations/work-and-clients.md#ask-for-a-review).

## Who takes it

The login that changed the pull request last: its session can go on. The repair waits for it, also when others are idle:

- **Full**: for a place, without a bound.
- **`resting`**: when it is back within 60 minutes of the latest of: the step became ready, its last Attempt of the step started, or one ended at its time limit with a change.
- **Anything else**, such as out of quota or signed out: the repair is [routed](routing.md) like any step.

**A place is kept.** The login that changed a pull request last keeps its last place for a repair, while a `review` of it has not ended, or until the last repair of a Work that reviews its change succeeded. Every other step sees the login as busy. A login with a limit of 1 keeps none.

## The look before it starts

Just before each Attempt the Host looks at the pull request and its branch. When it is not open, or the branch is not at the commit that the repair starts from, the Work fails and nothing runs: submit a new repair if it is still open. An answer that does not come does not stop the repair.

## What the Worker is given

At the same tier a Worker that [still holds the session](../../runtime/docs/go-on-in-a-session.md) of the change goes on in it and is shown only the reviews. Any other gets the Task, and a record: the Task, the reports and the Verdict of the original Work and of each pushed repair, and each review that succeeded on the head it starts from.

- Each part holds about 128 KiB, the newest text first.
- In reports and reviews the paths and the lines of the Memory are [replaced](pull-request-text.md#paths-and-the-memory).
- A text with a [login value](publish.md#what-refuses-it) is left out, and a line names its Work.

No comment is read from the git host: what a person wrote on the pull request reaches the Worker only in the Task.

## How it lands

The commit is pushed to the branch of the pull request, on the condition that it is still at the commit the repair started from (`--force-with-lease`).

- A branch that moved or was deleted refuses the push: a new repair is needed. A deleted branch is not made again.
- A pull request that is closed, or merged without the commit, makes the try `failed`.
- A push that is recorded is never made again.
