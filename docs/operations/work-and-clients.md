---
type: operations
status: draft
summary: Submit and reopen Work by ID, find its evidence, and handle holds without retrying blindly.
decided-by: [ADR-0009, ADR-0010]
related: [governance/documentation]
---

# Use System through a caller

Claude Projects or another MCP client may organize conversations and handoffs.
System owns the durable Work. A new thread should need the repository and Work
ID, not a transcript or the previous operator's credentials.

## Write a Task

A Task is met when its Worker reports every acceptance criterion `met` with
evidence. The fields of a Task are in
[ADR-0010](../decisions/ADR-0010-task-and-pull-request.md#the-task); these
rules make one that can be met.

- **Every criterion is one the Worker can show by itself, with what it is
  given.** Its evidence is something a reader can open: a test, a file and line,
  a command and what it printed. What only the Host or the Coordinator can
  establish is not a criterion: the Check Verdict (the Host runs the Check on the
  exact candidate, and only that run is a Verdict), how long the whole Check
  takes, a run against the real git host or a real agent CLI. A review checks
  those. A Worker that cannot show a criterion reports it `blocked`, and the Work
  fails although the work may be done.
- **A Task does not contradict what the Host tells every Worker.** The prompt
  says where the Worker works and what it runs before it reports
  ([runtime](../../packages/runtime/README.md)). Where a Task says otherwise, the
  Worker follows one of the two and reports the other.
- **A criterion asks for one thing.** A criterion that holds two requirements is
  reported `met` or not as a whole, and the report does not say which half
  failed.
- **A Task holds nothing that may not be published.** The Task is published with
  the pull request; what that rules out is in
  [ADR-0010](../decisions/ADR-0010-task-and-pull-request.md#the-pull-request).
- **A repair Task says what the review found and how it was seen:** the command,
  the input, what came back. The Worker can then see it again before changing
  anything.

## Submit once

1. Identify the repository, intent, scope and observable success criteria,
   written as [a Task](#write-a-task) a Worker can meet. Name what may be
   changed or published before execution. Use read-only verification
   when checking an existing candidate; it is separate from approval and merge.
2. Review the approved repository policy and supported Workflow, then submit.
   The Work pins the subject, effective policy and criteria. A local preflight
   is feedback, not the recorded Verdict.
3. Keep the Work ID and admission receipt. If the call drops before the response,
   resolve the original request or look up the existing Work before resubmitting.

## Reopen and decide

| What the record says | What to do |
|---|---|
| Running or waiting | Distinguish an active Attempt from waiting for resources. Detaching or reconnecting does not cancel Work. |
| Held | Identify the missing evidence or authorized decision, who can supply it and what exact subject it concerns. A hold is not a pass. |
| Terminal | Read the exact Artifact and any applicable Verdict. In the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase), a Check Verdict covers only the candidate it exercised. Without a Verifier Verdict, show the wider result as unverified and record any manual acceptance separately. A successful run alone is not a merge. |
| Cannot reach the same Host | Say **not connected**. Do not infer state from a previous chat or start a new Work to recover the old one. |

Handoff: give the next caller the repository, Work ID, last observed event
sequence and current Artifact/Verdict references when known. An earlier pass
does not establish the verdict on another subject or policy. A refreshed caller
must inspect current state. A handoff does not transfer authorization.

## Read a failed Worker's change

A change step that ends with a valid final result but reports `blocked` or a
criterion not met can leave a pinned commit on its failed Attempt. The Work
stays failed and has no candidate, Check Attempt, branch or pull request.
Interrupted Attempts (cancelled or timed out), unavailable logins (out of quota
or signed out), CLI failures and invalid results keep nothing. A blocked Attempt
that changed nothing has no commit.

1. Run `system work show --work <work id>`. Read the failed step's Attempt,
   its reason, report and optional `change.commit`. A capture failure is included
   in the reason alongside the step failure.
2. In the approved repository, run `git show <commit>` to read that exact change.
   The commit is one commit on the first Work's base.
3. Write a Task that names the failed Work and what remains to be done, then run
   `system work submit --repository <repository> --task <task.yml> --ref <commit>`.
   The new Work pins the kept commit as its base, and its Worker starts with
   those files. This submits a separate Work; it does not resume the failed one.

## From a Work to `dev`

A Work that changed a repository has one pull request, which is its record
([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md)). The Host does not open
it yet, so the Coordinator does, in the shape the Host will use:

1. The Work ended `succeeded` and its Check Verdict is a pass. Its candidate is the
   local branch `system/<work id>`. A Work that failed, or one that changes no
   repository, gets no pull request.
2. Push that branch and open a draft pull request to `dev`. The title is the Task's.
   The body holds the Task, what the Worker reported, the Check Verdict, the Work ID
   and the cost. Leave out the Memory and anything that may not be published.
3. Review on the pull request with a comment review. The first line of a comment an
   agent writes names its role and its model, such as `**Coordinator (model name)**`.
   Post your own proof of the tests there too: what you ran for real, and every
   test the change deleted, skipped, loosened or isolated.
4. To fix what a review found, submit a repair: a Task that names the Work, with
   the pull request's branch as its ref. Push its candidate to the same branch.
5. When the check named `check` has passed and no conversation is open, mark the
   pull request ready, merge it by squash and delete the branch.

## Client compatibility

Prefer standard MCP SDK operations. Discover Tools and Resources at connection
time. Optional Tasks, subscriptions and elicitation must be measured per client
version and session kind; a declared capability does not prove a usable prompt.
When Task or Resource support is absent, prefer supported read Tools backed by
the same Work record. Neither tool discovery nor a client label grants authority
to approve, change credentials or publish. Record unavailable and untested
surfaces explicitly rather than reporting them as equivalent.
