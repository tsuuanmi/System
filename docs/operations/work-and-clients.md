---
summary: Where each step of a Work is described, and the merge rule - prove, review, publish, merge, record an answer
related: ["[[docs/architecture/work-and-pull-request]]", "[[docs/operations/recovery-and-releases]]", "[[docs/architecture/development-phase]]"]
---
# Use System through a client

System owns the durable Work, whatever client organizes the conversation: a new session needs only the repository and the Work ID.

| Step | Page |
| --- | --- |
| Can System take it? | [Before you submit](before-you-submit.md) |
| Write the Task | [Write a Task](write-a-task.md) |
| Submit once, wait, or find it after a late answer | [Submit and follow a Work](submit-and-follow.md) |
| Ask for research, and read its quotations | [Ask for research](ask-for-research.md), [Read a citation check](read-a-citation-check.md), [Follow a round](ask-for-research.md#follow-a-round) |
| Judge a running system | [Judge a running system](judge-a-running-system.md) |
| Act by the record, hand over or take over | [Reopen a Work](submit-and-follow.md#reopen-a-work) |
| Cancel, or go on after a failure | [Cancel a Work](cancel-a-work.md), [After a failure](after-a-failure.md) |

The [gate](../../packages/gate/README.md) reads the merge rule from the four sections below by their headings. Two more pages hold their details: the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge), and [what the Host publishes](../../packages/work/docs/publish.md).

## Record an operator's answer

A Coordinator writes an answer down when it is given, with date, time and zone and the operator's own words.

| Answer to | Recorded in | It names |
| --- | --- | --- |
| A merge, also of a batch | A signed comment on each pull request: its first line names the role and model, such as `**Coordinator (model name)**` | The head commit of that pull request |
| A merge [approved on the dashboard](../../packages/ui/docs/approve-a-merge.md) | A comment that the [command](../../packages/ui/docs/merge-command.md) writes before it sends the merge, and without which it sends none. It starts `**Dashboard (approve command)**`, and holds the time of the press and no login, name or words of the operator | That head commit. It records an approval, not a merge |
| A release | A line in `HANDOFF.md`, beside the comment on each pull request | The commit to be released; for a [batch asked about before its merges](../../.agents/skills/release/SKILL.md#1-ask-once), each pull request with its head, and the release commit once they are merged |
| A standing rule | `coordinator.md` | What the rule covers |
| Anything else asked once | A line in `HANDOFF.md` | What was asked about |

The files are the [project's notes](coordinator-notes.md). A pull request may be public: quote in the comment only what answers the question and may be published. Rely only on a comment from the account the Coordinator, or the command, posts with.

**A recorded answer holds for exactly its subject**, also for the next Coordinator: that pull request at that head, that release commit or batch, or what a standing rule says until the operator changes it. A yes is no yes to the next pull request, a later commit or a step it did not name, and a no holds the same way.

- When the head has moved, read the new head and ask again, unless a standing rule covers it.
- A pull request the operator refused is asked again before any merge, whatever a standing rule allows, also after its head moved.
- A release of a commit the answer does not cover is asked again.
- An answer that is not recorded as above is asked again.

## Prove the result

The Worker's report is its own statement, and a passing Check covers only what the Check runs. Neither is acceptance.

1. **Read the diff** of `candidate` against each criterion, and open the evidence the report names. The writer shows that a new test can fail, in the rows of the table of cases. For a text, open the sources that carry the decision: the citation check looks for the quoted words and does not judge whether they support the claim; nothing checks the quotations of `investigate`.
2. **Read the review**, whose [whole text](#ask-for-a-review) says more than the comment. A `development` Work has its change reviewed and repaired [by itself](#from-a-work-to-dev): ask for neither while it runs. Ask for a [`review`](#ask-for-a-review) Work for what that leaves: a second review of a large change, and a head that a repair Work, a person or a join with the base made, as far as the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) asks.
3. **Leave the whole Check to the Host and CI.** In a workspace without CI, run it on the join with the base before the merge.
4. **Repair the Work that owns the pull request**, once for the findings of all reviews of the head: a `development` Task with `repairs: <original work id>` and the same `repository`, without `ref` or `branch`. Say what is wrong and how you saw it. Without a pull request, submit a new Task whose `ref` is the existing branch; if the Check failed, `candidate.commit`; if only the Attempt kept a change, its `change.commit`; if nothing was kept, the original `base.commit`.

Once as many reviews, by as many Accounts, as the merge needs have read the change whole, the `context` of the next names the last head they all covered and the earlier findings: it reads what changed since. A fault that the reviewer lists as older than the change and not made worse by it is work of its own; when reviews differ on that, it is an important finding.

## From a Work to `dev`

For a workspace with a [pull request destination](add-a-project.md#2-add-the-row), the Host pushes the candidate that passed its Check and opens a draft pull request to the configured base. Its text is made from the Task, the report and the Check ([the form](../../packages/work/docs/pull-request-text.md#the-body)): the Worker's words are its own statement, inert on the git host. Quoted lines of the Memory and outside paths are replaced; a paraphrase of the Memory is not caught.

A `development` Work goes on. The Host gives the pull request to a reviewer whose Account wrote none of it, and gives an important finding back to the writer, at most twice. The Work succeeds when the Check passed and a review of that exact commit names no important finding. Else it ends `failed`, keeps its branch and pull request, and says how many findings are open ([the steps](../../packages/work/docs/development.md)). What stays with the Coordinator: the Task, a second review of a large change, a Work that ended `failed`, and the merge.

1. **Reopen** with `system work show --work <id>`. Read the result and the `publication` attempts apart: a failed publishing changes no result.
2. **If publishing failed**, fix the cause and run `system work publish --work <id>`. While the Work goes on, the Host [tries again by itself](../../packages/work/docs/publish.md), and the command starts no try but still exits 0; after its end no timer does. A change published so gets no review by itself. The Host never replaces a closed or merged pull request.
3. **Review on the pull request** with a comment review whose first line names your role and model. Post proof of the tests: what ran for real, and each test deleted, skipped, loosened or isolated.
4. **Repair** what is left, once the Work has ended. Omit `ref`: the Host pins the remote head, human commits included. The repair [waits for the Account that wrote the change](../../packages/work/docs/repairs.md) and pushes to the same branch, never by force. Before you ask for a review of the new head, wait until `publication.attempts` has an entry that did not fail.
5. **Merge** when the check named `check` has passed, no conversation is open, and the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) allows it or the operator said yes. Mark the pull request ready and squash-merge it, or, when the [gate](../../packages/gate/README.md#how-it-works) answers `merge`, leave that to the [merge program](../../packages/merge/README.md). A yes does not lift the hold of a noted correction. The Host never merges, deletes a remote branch, or edits or closes a pull request.

The operator can also approve on the [dashboard](../../packages/ui/docs/approve-a-merge.md), without a Coordinator. A press holds for that head alone: push nothing to the branch that need not be there, and do not ask for the press again. Read the run of `check` on `dev` after such a merge too. A Coordinator does not run the command.

A workspace without a destination keeps a local branch and says why. There the Coordinator may push it and open the draft by hand, with a body of the same form. A Work that failed before its first Check passed has no pull request.

### Clear a conflict with `dev`

The Coordinator that follows the Work owns it.

1. In a scratch worktree at the newest remote head of the pull request, merge the newest `dev`. Never rebase or force-push.
2. Resolve text that both sides only added or moved, or that one side renamed and the other uses. For a choice about behaviour, a repair Work whose Task names both changes comes first; then make the merge and take the repaired text.
3. Run the typecheck and the [affected tests](../../.agents/project.md#commands) of every file that either side changed since the common ancestor in a package that both changed. `git grep` each name that either side added, renamed or removed, and correct in this merge a document that says otherwise, a test that repeats another and a test that holds the old text.
4. Push. The new head needs everything the merge rule asks. The `context` of its review names each side's added rule, so that the reviewer reads whether a test still holds it.

## Ask for a review

A `review` Work changes no repository. A Worker whose login is [no writer of the change](../../packages/work/docs/review.md) reads a recorded pull request at its head against the Task, and the Host brings the one comment there up to date.

1. **Let an Account take it**: give `review.finding` to at least two Accounts, or to one that never writes ([setup](give-an-account-work.md#reviews)). When no Account offers it, the submission is refused.
2. **Submit** a Task of `title`, `reviews: <work id>` and optionally `context`, with `system work submit --workflow review --task review.yml`, without repository or ref. The Host pins the head. The same Task on the same head returns the first review: give a second one a `--key` of its own.
3. **Read it**: `system work show --work <id>` names the reviewer and the `result`; `system artifact read --artifact <result>` opens the text. While `more` is true, read on with `--offset <next>`. The comment's state is that of the head it names.

A review informs whoever merges. It is no Verdict, merges nothing and blocks nothing. It reads, runs something only for a named doubt or the rule that matters most, and never runs the whole Check. Whether it counts after a later push is in the merge rule. Where [step 5 of the skill](../../.agents/skills/orchestration/SKILL.md#5-prove-the-result) allows it, `context` names the last reviewed head and the earlier findings. That review reads what changed since and whether each finding is closed, and the whole when more than half is new. It leaves out only what a merge of the base brought in without a conflict: a line edited in the merge is read.

**Further readers without a checkout.** `diff-review` sends the Task and the diff to Accounts that cannot read a repository, those with `review.diff`. It does not count for the merge and replaces no review. Submit `title` and `reviews: <work id>` alone with `--workflow diff-review`. The text goes to outside websites, so only the pull request of a public repository is read, and one that holds a secret is refused ([what exactly](../../packages/work/docs/review.md#read-a-diff-without-a-checkout)). Such readers see only the diff and report faults that are none: check a finding in the code, and put those that hold into the Task of a repair.
