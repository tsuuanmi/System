---
summary: Where each step of a Work is described, and the merge rule - prove, review, publish, merge, record an answer
related: ["[[docs/operations/recovery-and-releases]]", "[[docs/decisions/ADR-0009-development-phase]]", "[[docs/decisions/ADR-0010-task-and-pull-request]]"]
---
# Use System through a client

System owns the durable Work, whatever client organizes the conversations: a new thread needs only the repository and the Work ID. This is the intended operating contract: not every step has been tried.

Each heading below names the page for its task. Four sections stand here whole, because the [gate](../../packages/gate/README.md) reads the merge rule from them by their headings: [Record an operator's answer](#record-an-operators-answer), [Prove the result](#prove-the-result), [From a Work to `dev`](#from-a-work-to-dev) and [Ask for a review](#ask-for-a-review).

## Can System take it?

The Host, the approval, the Check and the commit that must be there: [Before you submit](before-you-submit.md).

## Write a Task

Rules for a Task that a Worker can meet, with an example: [Write a Task](write-a-task.md).

### The fields of each Workflow

Which are required, which optional: [the table](write-a-task.md#the-fields-of-each-workflow).

## Submit once

Submit once, with a `key`, and keep the Work ID: [Submit and follow a Work](submit-and-follow.md).

### After a late answer

Do not send a request again before you read [which step gives the Work ID](submit-and-follow.md#after-a-late-answer).

## Wait for a Work

`system work wait` and `work_wait`, with their limits and exit codes: [Wait for the end](submit-and-follow.md#wait-for-the-end).

## Cancel a Work

What ends, and what stays: [Cancel a Work](cancel-a-work.md).

## Ask for research

`research`, `investigate`, `attest` and `sort`: [Ask for research](ask-for-research.md).

### The states of a citation check

What to do with each quotation: [Read a citation check](read-a-citation-check.md).

### Follow research on a round

Results as comments on one pull request, or as files in [a repository of your own](follow-a-round.md#results-in-a-repository-of-your-own): [Follow research on a round](follow-a-round.md).

## Judge a running system

Whether it keeps the limits of a case: [Judge a running system](judge-a-running-system.md).

## Reopen and decide

What to do by what the record says, handing over and taking over: [Reopen a Work](reopen-a-work.md).

## Record an operator's answer

A Coordinator writes an operator's answer down when it is given, with the time (date,
time and zone) and the operator's words as they were said. A merge approved on the
dashboard is recorded by the command instead, without the operator's words.

| Answer to | Recorded in | It names |
| --- | --- | --- |
| A merge, also of a batch approved at once | A signed comment on each pull request the answer covers: its first line names the role and model, such as `**Coordinator (model name)**` | The head commit of that pull request |
| A merge [approved on the dashboard](../../packages/ui/README.md#approve-a-merge-on-the-page) | A comment that the [command](../../packages/ui/README.md#merge-what-the-operator-approved) writes before it sends the merge. It starts `**Dashboard (approve command)**`, says that the operator "approved on the dashboard" the merge of that head with the time of the press in UTC, not that it was merged, and holds no login, name or words of the operator | The head commit of that pull request |
| A release | A line in `HANDOFF.md` | The commit to be released; for a [batch asked about before its merges](../../.agents/skills/release/SKILL.md#1-ask-once), each pull request with its head commit, and the release commit once they are merged. This line does not replace the comment on each pull request |
| A standing rule, such as how merges are approved | `coordinator.md` | What the rule covers |
| Anything else asked once, such as approving a workspace or adding an Account | A line in `HANDOFF.md` | What was asked about |

The files are a [project's notes](coordinator-notes.md), and each project has
its own. A pull request may be public: quote in the comment only
what answers the question and may be published. Rely only on a comment posted from
the account the Coordinator posts with; the command posts with the account of `gh` on
the Host's machine. The command writes its comment first and sends no merge without it, so
no merge of the command is without its record. A comment of the command on a pull request
that was not merged by it records an approval, not a merge: it holds for the head it names
alone, and [what it means](../../packages/ui/README.md#merge-what-the-operator-approved) is
with the command.

A recorded answer holds for the next Coordinator for exactly its subject and no
wider: a merge answer for that pull request at that head, a release answer for that
commit or that batch, a standing rule for what it says until the operator changes
it. A yes is not a yes to the next pull request, a later commit or a step it did
not name, and a no holds the same way. When the head has moved, from a repair or any other push, the
merge answer no longer covers the pull request: read the new head, then ask again
and record the new answer, unless a standing rule covers it. A pull request the
operator refused is asked again before any merge, whatever a standing rule
allows, also after its head has moved. A release of a commit
the answer does not cover is asked again in the same way. An answer that is not
recorded as above is asked again.

## Read a failed Worker's change

How to read a kept commit and go on from it: [Read a kept change](after-a-failure.md#read-a-kept-change).

## Prove the result

The Worker's report is its own statement, and a passing Check covers only what the Check runs. Neither is
acceptance.

1. **Read the diff** of `candidate` against each criterion, and open the evidence the report names. For a
   text, open the sources that carry the decision: the citation check of `research` and `attest` looks for the
   quoted words on the page and does not judge whether they support the claim; nothing checks the quotations
   of `investigate`.
2. **Read the review.** A `development` Work that opens a pull request [has its change reviewed before it ends](#from-a-work-to-dev),
   by an Account that did not write it; the Work repairs important findings itself, at most twice.
   Ask for no review and no repair while it runs. **Ask for a [`review`](#ask-for-a-review) Work** for what that leaves, unless
   [step 6 of the skill](../../.agents/skills/orchestration/SKILL.md#6-merge) asks for none: a second review of a large change, and a
   head that a `repairs` Work, a person or a join with the base made. Each is named in the pull request's one comment on its reviews. Read its [whole text](#ask-for-a-review), of which the comment shows only the important findings. That a new test
   can fail is shown by its writer, in the rows of the table of cases that stand in the evidence of each criterion. Leave the whole Check to the Host and CI; in a workspace without CI, run the Check on the join
   with the base before the merge. Whether a later push needs a new review is in that step too. Once as many reviews, by as many Accounts, as the merge needs have
   read the change
   whole, the `context` of the next names the last head they all covered and the earlier findings: it reads what
   changed since, not the whole again. A fault that the reviewer lists as older than the change and not made
   worse by it is work of its own; when reviews differ on that, it is an important finding.
3. **Repair the original Work that owns the pull request**, once for the findings of all reviews of the head: a
   `development` Task with `repairs: <original work id>`
   and the same `repository`, without `ref` or `branch`, even when the last change was itself a repair. Say
   what is wrong and how you saw it. It adds a commit to the same pull request.
   Without a pull request, submit a new Task: use the existing branch as `ref`; if the Check failed, use
   `candidate.commit`; if only the Worker's Attempt kept a change, use its `change.commit`. If nothing was
   kept, start from the original Work's `base.commit`.

## After a failure

Find the cause in the record before you submit again: [After a failure](after-a-failure.md).

## From a Work to `dev`

For a workspace with a [pull request destination](setup.md#add-a-project), the
Host records the branch, then pushes the candidate that
passed its Check and opens a draft pull request to the configured base
([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md)). Its title and body are made from the Task, the
Worker's report and the Check ([the exact form](../../packages/work/README.md#repairs-and-publication-safety)).
The summary, and the status and evidence of each criterion, are the Worker's own statement and not a Verdict.
Task fields are posted as written, but for paths in the title of a pull request. Worker statements cannot act on GitHub, and their
[paths outside the repository](../../packages/work/README.md#paths-in-published-text) are redacted; a line of the Memory
that one quotes verbatim is replaced, a paraphrase is not caught.

A `development` Work does not end there. The Host gives its pull request to a reviewer whose Account wrote none of it, names the
review in the [one comment](../../packages/work/README.md#the-comment-on-reviews-and-repairs) there, and gives an important finding back to the writer, whose repair is checked, pushed and reviewed again, at most
twice. A writer who holds every finding wrong changes nothing: the Work then ends `failed`, its report has the answer, and you decide. The Work succeeds when the Check passed and a review of that exact commit names no important finding; else it ends
`failed`, keeps its candidate, branch and pull request, and its reason says how many important findings are open and links the comment. The texts of its reviews are the outputs of its review steps in `work show`.
A pull request that is closed or merged when the Host publishes a review ends the Work before a repair starts, and a clean end says so when the pull request has another head by then
([the steps](../../packages/work/README.md#review-and-repairs-inside-a-work)). Some Account other than the writer's must offer
`review.finding` ([setup](setup.md#ask-for-a-brainstorm)): when no Account offers it the submission is refused, and when only
an Account that wrote a part does, the Work ends `failed` after its pull request was opened.
What stays with the Coordinator: the Task, a second review of a large change, a Work that ended `failed`, and the merge, by hand or through the [merge program](../../packages/merge/README.md).

1. Reopen with `system work show --work <id>`. Read the Work's result and the
   `publication` attempts separately. Its number and URL are recorded; its
   open, draft, closed or merged state is read from GitHub for this response.
   An unreachable GitHub gives unknown with the reason, leaving the Work readable.
2. If publishing failed, fix the reported cause and run
   `system work publish --work <id>` (MCP: `work_publish`). While a `development` Work still goes on, the Host
   tries again by itself, three times in all, and not again for a closed pull request, a moved branch, a login value or a change larger than it looks through; once the Work has ended, no timer retries it.
   Until then the command starts no try and still exits 0: wait for the time that `waiting` names. After the end it
   tries: a review that the Work had is posted, but a change gets no review by itself: [submit one](#ask-for-a-review).
   The Host finds an existing pull request before creating anything and never
   replaces a closed or merged one. Multiple matches or another base stop the try.
   It retries the comment for a review, a repair or a research round too, and never publishes a
   replay, or a `development` Work admitted without a destination.
3. Review on the pull request with a comment review. The first line of a comment
   an agent writes names its role and model, such as `**Coordinator (model name)**`.
   Post proof of the tests: what ran for real, and each test deleted, skipped,
   loosened or isolated.
4. To fix what the Work did not repair by itself (a second review, CI, a Work that ended `failed` with findings open), submit a new development Task with `repairs: <work id>`
   naming the Work that owns the pull request, once that Work has ended: while it runs, the repair is refused. Omit `ref`: the Host fetches and pins
   its remote head, including human commits. A passed repair pushes to that branch
   and gets its line in the [one comment](../../packages/work/README.md#the-comment-on-reviews-and-repairs) on the pull request's reviews and repairs; its Task and report are read with `system work show --work <id>`. `work wait` does not cover that push: before you
   submit a review of the new head, wait until `publication.attempts` there has an entry whose `outcome` is not `failed`; after a `failed` one, publish by hand (step 2). The repair
   [waits for the Account that wrote the change](../../packages/work/README.md#repairs-and-publication-safety), also while others are idle,
   and `waiting` names that Account; at the same tier it goes on in that session when the Worker still holds it.
   Another Worker takes it when that Account is out of quota, signed out, paused with its provider, gone from the settings, resting for longer than
   a step waits, or does not offer the tier, and also when that Account may not be asked again for this step: its Attempt was
   stopped with the Host, or the service was overloaded a second time. That Worker gets the earlier Tasks, the reports and the reviews. If the branch moved or the
   pull request was closed or merged while the repair waited, the Work [ends as `failed` before a Worker starts](../../packages/work/README.md#repairs-and-publication-safety),
   and `reason` says which. If the branch moves later, the push is refused. Submit a new repair while the pull request is open. Nothing is forced.
5. When the check named `check` has passed and no conversation is open, and either
   the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) allows the
   merge or the operator said yes to it, the Coordinator marks the pull request
   ready and squash-merges it, or, when the gate answers `merge` for it ([how to ask it](../../packages/gate/README.md#run-it)), leaves that to the
   [merge program](../../packages/merge/README.md). A yes does not lift the hold of a noted correction;
   the merge rule says when that hold ends. The Host never merges, deletes a remote branch,
   or edits or closes a pull request.

   The operator's approval can also be carried out without a Coordinator, by the
   [button of the dashboard](../../packages/ui/README.md#approve-a-merge-on-the-page),
   which calls the
   [command of `ui`](../../packages/ui/README.md#merge-what-the-operator-approved). One press
   [holds until the merge](../../packages/ui/README.md#what-the-dialog-does), for that head alone: while it waits, push
   nothing to the branch that need not be there, and do not ask for the press again. It waits for no run of `check` on
   `dev`, so read that run after such a merge too. A Coordinator does not run the command: it merges as above.

A workspace without a destination keeps a local branch and says why no pull
request was opened. There the Coordinator may push the branch and open the draft
by hand, with a body of the same form. A failed Check publishes nothing, and a Work
that failed before its first Check passed has no pull request. Of the Workflows that change no repository, a
[review](#ask-for-a-review) is named in the one comment on its pull request and a research with a
[`round`](#follow-research-on-a-round) posts a comment; the others publish nothing.

### Clear a conflict with `dev`

The Coordinator that follows the Work owns a conflict of its pull request with `dev`.

1. Fetch, and in a scratch worktree at the newest remote head of the pull request,
   merge the newest `dev`; never rebase or force-push its branch.
2. Resolve there text both sides only added or moved, or one side renamed and the other uses.
   For a choice about behaviour, a repair Work whose Task names both changes comes first;
   then make the merge of step 1 and take the repaired text for those lines.
3. Run the typecheck and the [affected tests](../../.agents/project.md#commands) of every file that either side changed since the
   common ancestor in a package that both sides changed, named as arguments where the file is still there. `git grep` each name that
   either side added, renamed or removed, and correct in this merge a document that says otherwise, a
   test that repeats another, and a test that holds the old source text.
4. Push. The new head needs everything that
   [step 6 of the skill](../../.agents/skills/orchestration/SKILL.md#6-merge) asks. The
   `context` of its review names each side's added rule, for the reviewer to read whether a
   test still holds each of them.

## Ask for a review

`review` is a Workflow that changes no repository. A Worker whose login is
[no writer of the change](../../packages/work/README.md#review) reads a pull request the Host recorded, at its head, against
the Task, and the Host brings the one comment on the pull request's reviews and repairs up to date. A `development` Work
[has this review by itself](#from-a-work-to-dev). A Coordinator submits it for what that leaves, as far as
[step 6 of the skill](../../.agents/skills/orchestration/SKILL.md#6-merge) asks for one: a second review of a large
change, and the new head after a `repairs` Work, a human commit or a join with `dev`.

1. **Let an Account take it.** Give the capability `review.finding` to at least two
   Accounts, or to one that never writes ([setup](setup.md#ask-for-a-brainstorm)).
2. **Submit.** Write `review.yml` with `title`, `reviews: <work id>` and optionally
   `context` (what to look at; after a repair, where
   [step 5 of the skill](../../.agents/skills/orchestration/SKILL.md#5-prove-the-result)
   allows it, the last reviewed head and the earlier findings), then
   `system work submit --workflow review --task review.yml`. Give no repository or
   ref. The Host refuses a Work that is unknown, has no recorded pull request or
   whose pull request is not open, and pins the head it reads.
   The same Task on the same head returns the first review: give a second one a `--key` of its own.
3. **Read it.** `system work show --work <id>` gives the pull request, the comment's
   URL, the Worker and model that wrote the review, and its `result`:
   `system artifact read --artifact <result>` opens the text, a long one in parts: while `more` is
   true, read on with `--offset <next>`. The
   [comment](../../packages/work/README.md#the-comment-on-reviews-and-repairs) says whether the
   newest head is clean, has one line for each review and repair, and shows the important findings on that head,
   as far as 2,500 characters hold them. Its state is that of the head it names: a push by somebody else changes it only when the
   Host writes the comment again. If writing it failed, fix the
   cause and run `system work publish --work <id>`; the comment stays one.

**Further readers without a checkout.** `diff-review` gives the Task and the diff of an open pull request, as one text, to Accounts that cannot read
a repository, such as ChatGPT and Muse. It does not count: neither the [gate](../../packages/gate/README.md) nor the state of the
head in the comment changes for it, and it replaces no review. Give the capability `review.diff` to the Accounts that may read so, in their `capabilities` in `cordis.patch.yml`
([the setting](setup.md#ask-for-a-brainstorm)); without one the submission is refused. Then submit a Task of `title` and `reviews: <work id>` alone:
`system work submit --workflow diff-review --task diff.yml`. Each provider gives one reading, and one that fails does not stop the others.
The text goes to outside websites, so only the pull request of a public repository is read, and a change that holds a login value or the form of a secret is refused with
the path of the file ([what exactly](../../packages/work/README.md#diff-review)).
The comment gets a line for each reading and shows what it calls important. Such readers see only the diff and also report faults that are none:
check a finding in the code before you act on it, and put the ones that hold into the Task of a repair, which is not given them by itself.

A review informs whoever merges: whether each criterion's evidence holds, whether the change
[keeps the written architecture](../../packages/work/README.md#review), ranked findings and, apart from them, the faults it
judges older than the change and not made worse by it. What else it reports is in its
[instructions](../../packages/work/workflows/review.yml). It reads, and runs something only for a named doubt or the rule that matters most, and says what and why. It never runs the whole Check, whose recorded Verdict is in its Evidence. It is no Verdict, merges nothing and blocks
nothing; the Coordinator still decides. It is about the head it read: whether it still counts after a later push, and whether that push
needs a review, is in the same step 6. A review whose `context` names the last reviewed head reads what changed since
then, the code that this touches and whether each earlier finding is closed. It leaves out
only what a merge of the base brought in without a conflict, and it reads the whole
change when more than half of it is new since then. Without that head it reads the whole. With
only the writer's Account offering the capability, the Work fails and says so.

## Run a recorded Task again

As a replay, which publishes nothing: [Run a recorded Task again](submit-and-follow.md#run-a-recorded-task-again).

## Read the report

What the Works of a period did and cost: [Read the work report](read-the-work-report.md).
