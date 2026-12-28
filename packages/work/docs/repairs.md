---
summary: Which Account repairs a pull request, what it is given, and when a repair cannot start or land
covers: [packages/work/workflows/development.yml]
related: ["[[packages/work/docs/development]]", "[[packages/work/docs/routing]]", "[[packages/work/docs/publish]]", "[[packages/runtime/README]]"]
---
# Repairs

Part of [work](../README.md). Code: `writerFor`, `inOrder` and `recordOf` in `src/index.ts`, `repairOutdated` in `src/publish.ts`. A repair changes an open pull request. It is a `development` Work with `repairs: <Work ID>`, or a step [inside a Work](development.md). What follows holds for both where nothing else is said.

## Submit one

`repairs` names the original Work, with an open pull request. The Host pins the head of its branch, with the commits of others in it, as the base. Refused are:

- `ref` or `branch` beside it, and a replay;
- an unknown Work, one of another repository, one admitted without a destination, or one that still runs: wait for its end;
- another repair: name its original Work;
- a Task, review, Memory or prompt that the record below needs and that is missing from the store.

No review follows by itself: [ask for one](../../../docs/operations/work-and-clients.md#ask-for-a-review).

## Who takes it

The login that changed the pull request last, by a commit that is in the head. Its session can go on, and more Accounts stay free to review. The repair waits for it, also when others are idle:

| That login is | The repair |
| --- | --- |
| Full | Waits for a place, without a bound |
| `resting` | Waits when it is back within 60 minutes of the latest of: the step became ready, its last Attempt of the step started, or one ended at its time limit with a change |
| Out of quota, signed out, paused, gone, spent, resting for longer, or not known | Is [routed](routing.md) like any step |

When git fails as the Host reads which change is in the head, nobody gets the repair and git is asked again each second. After 60 minutes, which a restart counts anew, it is routed like any step.

A repair that waits holds no Slot. It is looked at before every other Work, so it gets a freed place of that login, and the Slot for it, first. A restart keeps the wait.

**A place is kept.** The login that changed a pull request last keeps its last place, while a `review` of it has not ended, and in a Work that reviews its change until its last repair succeeded. A cancel ends that. Only a repair of a pull request which that login changed last, this one or another, takes the place; every other step sees the login as busy. It is one place, however many reviews there are. A login with a limit of 1 keeps none, so no two logins wait for each other. When another login's repair was published on the pull request meanwhile, the review keeps a place at that login instead.

## The look before it starts

Just before each Attempt the Host asks the git host for the state of the pull request and the remote for its branch, with 10 seconds for both. When the pull request is not open, or the branch is not at the commit that the repair starts from, the Work fails and nothing runs: submit a new repair if it is still open. No answer does not stop the repair; a later move is found by the push.

## What the Worker is given

**The session.** At the same tier the request names the Attempt that wrote the change (`continues`). A Worker that [still holds that session](../../runtime/docs/go-on-in-a-session.md) goes on in it and is shown only the reviews, and inside a Work the line `say`. Another tier is another model, which would read the whole session anew, so it starts from the Task and the record.

**The record.** For a repair Work it is one Artifact, pinned at admission; inside a Work it is made when the step starts.

| Part | Holds |
| --- | --- |
| `works` | For the original Work and each pushed repair: the Task, the reports, the Verdict |
| `reviews` | Each review that succeeded on the head the repair starts from, also when the comment could not be written |

- In reports and reviews the paths and the lines of the Memory are [replaced](pull-request-text.md#paths-and-the-memory). The Task stands as written.
- Each part holds about 128 KiB. The newest text takes its room first and leaves up to 16 KiB to each older one. A line says what was cut.
- A text with a [login value](publish.md#what-refuses-it) is left out, and a line names its Work, never the value.

No comment is read from the git host: what a person wrote on the pull request reaches the Worker only in the Task.

## How it lands

The commit is pushed to the branch of the pull request, on the condition that it is still at the commit the repair started from (`--force-with-lease`). So no commit is overwritten.

- A branch that moved, forward or back, or was deleted refuses the push: a new repair is needed. A deleted branch is not made again.
- When the commit is in the branch already, as after a stop before the record, the try goes on.
- When a rule of the remote refuses the push, the reason is git's own text.
- After the push the pull request is read again. Closed, or merged without the commit, makes the try `failed`.

Then [the comment](pull-request-text.md#the-comment-on-reviews-and-repairs) names the repair; its Task and report stay in the Host. A push that is recorded is never made again, also when somebody took the commit off the branch: another `work.publish` only updates the comment.
