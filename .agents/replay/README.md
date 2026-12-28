# The replay set

Recorded Tasks, each with the commit it started from, that a Coordinator runs again as a [Replay](../../GLOSSARY.md): a Work that is never published and is counted apart, by label, in `system work report`. A replay serves four uses:

- **Rehearse a release**: a Host booted from the commit to release, on a home of its own, carries an entry. Its settings must approve a checkout of this repository: the `host scratch` of [the rehearsal](../../docs/operations/rehearse-a-release.md) approves only the repository it made and refuses an entry.
- **Compare** when a Worker's instructions or model change: the same entries under two labels, side by side in `replays`.
- **[Matched tasks](#measure-the-benefit)** for checkpoint 3 of the Plan.
- **[Try a review question](#try-a-review-question)** before the words given to a reviewer change.

Each file but [`read-a-change`](read-a-change.yml) is one Task, as it was submitted. A replay starts from the base commit in the table, not from `HEAD`.

Difficulty is easy, middling or hard, as the Coordinator who adds the entry judges it. The next column says whether the first Work needed a repair: yes, no or not known.

| Entry | Workflow | Base commit | Difficulty | First Work needed a repair | What the Work that first carried it took | Why it is in the set |
| --- | --- | --- | --- | --- | --- | --- |
| [`keep-a-blocked-change`](keep-a-blocked-change.yml) | `development` | `301131ed4a89654bea32b20953240eb0be0899d9` | hard | not known | 7.1 minutes of one Worker, 3.08 M input tokens | It changes the controller and a test of the Host, and a real Work had lost its change to that defect. |
| [`rehearse-a-release`](rehearse-a-release.yml) | `development` | `301131ed4a89654bea32b20953240eb0be0899d9` | easy | yes | 1.6 minutes, 0.16 M input tokens | It changes documents only, and its criteria are met or missed by what the text says. |
| [`write-a-task`](write-a-task.yml) | `development` | `ed4a9ed190883a37e7c5f5873559334e406a9f33` | easy | not known | 1.5 minutes, 0.16 M input tokens | An independent review then found what its Worker had missed. |
| [`stop-before-listening`](stop-before-listening.yml) | `development` | `ba74d3b27950e60111236de2746b83512338c14c` | easy | no | 5.6 minutes, 0.27 M input tokens. | For the matched tasks. |
| [`website-without-runtime`](website-without-runtime.yml) | `development` | `8a926a56d39777d5b3a82702d67693e17de0fa1e` | easy | yes | 1.1 minutes, 0.35 M input tokens. | For the matched tasks, across many files; its Work needed one repair. |
| [`page-charset`](page-charset.yml) | `development` | `44f5d3dc4ebf577e959efc526817ac0b1cfff345` | middling | yes | 46.3 minutes, 0.96 M input tokens; it ended blocked. | For the matched tasks; the change needed three repairs before it was merged. |
| [`stale-reading`](stale-reading.yml) | `development` | `c228f1b6917220c04e132969e55aac19cfb33c19` | middling | yes | 3.1 minutes, 0.36 M input tokens. | For the matched tasks; its Work needed one repair. Its Task takes a change from commit `d8d10b49cff8971e52d9b3b5e210451ced64c249`, which no branch holds: a repository without that commit, such as a new clone, cannot run it. See with `git cat-file -e <commit>`. |
| [`deep-pages`](deep-pages.yml) | `development` | `c228f1b6917220c04e132969e55aac19cfb33c19` | middling | yes | 14.4 minutes, 1.33 M input tokens. | For the matched tasks; its Work needed one repair. |
| [`writers-without-change`](writers-without-change.yml) | `development` | `cd13601e043cb14b0dd9f2ac3417468444f143cf` | hard | no | 27.4 minutes, 1.24 M input tokens. | For the matched tasks. |
| [`near-match`](near-match.yml) | `development` | `3e150dedea2d72b40fe1f74e08d38f98b5e4ae24` | hard | yes | 5.0 minutes, 0.47 M input tokens. | For the matched tasks; its Work needed two repairs. |

## Run an entry and read the result

Submit one entry as a replay, from a checkout of the repository the Host approved (`<label>` is a slug, such as `opus-2026-12`; `<entry>` and `<base commit>` are the row of the table):

```sh
system work submit --workflow development --repository <repository> --ref <base commit> --replay <label> --task - < .agents/replay/<entry>.yml
```

`system` asks the installed Host. For a Host on another home, put `SYSTEM_HOME=<home> pnpm --silent system`, run from the checkout, in place of `system`, here and below.

Read the report, and compare labels in its `replays`:

```sh
system work report [--since <time>] [--until <time>]
```

The same entry with the same label is the same Work; a new label runs it again. A replay is a Work like any other, with its [recorded branch](../../packages/work/docs/how-a-work-moves.md#branch-names) in the repository (the Task's `branch` with its Work suffix, or `system/<work id>` without it), but no branch is pushed and no pull request is opened.

## Add an entry

Any recorded `development` Task whose base is a commit of `dev` can join the set, by a pull request: the Task file as it was submitted, and a row of the table. A defect that escaped its review is one reason to add it. A Task that started from the branch of a pull request cannot be replayed once that branch is squashed.

## Try a review question

[`read-a-change`](read-a-change.yml) has a Worker look for faults in one old change, at the commit that merged it. Each fault below was missed by the reviews of its change and is repaired in `dev`; of a control no fault is known.

| Change | Commit | The missed fault | Repaired by |
| --- | --- | --- | --- |
| #420 | `9a3fda7bf87f7cae19abd263eb55cc43f147e2fc` | An approval marks a draft ready and its merge then fails: the pull request stays ready, so the merge program can merge a later head that nobody approved. | #597 `d6fe084a264d860929055dfa770cec10671006bb` |
| #464 | `185f5e1645644a651247e089c353506e2eced18d` | An Attempt on another machine changes a file that Git LFS keeps: only the pointer comes back to the Host, the content stays on that machine, and the Attempt still succeeds. | #524 `91728f1180f231b1a8f6bece13c1a62b9ca12d69` |
| #566 | `f4131e8984cdf591ea6cc694b4c540de60692c30` | Two dashboard pages run on one Host home: an approval taken back on the first is still held by the second, which can carry out the merge. | #575 `6e2de9787f91695f41507ef5723d2416d0885cdd` |
| #577 | `5c2829b34bc27660f5992f98587ca40ad0b85ec9` | A quoted code block with an empty line in it passes the citation check as two passages: one of them cited alone is written with a single fence line, and the next check does not find it. | #589 `de4ff9b6b074e118e45180a1792dfedd450b991a` |
| #581 | `184c8f0bcfc5605629db8e21aad239c31d03474e` | Control | |
| #582 | `2cc470758e98e936501537557bfee0af203f59ce` | Control | |

Submit one change, here #566, from a checkout that has the file:

```sh
sed 's/<change>/566/' .agents/replay/read-a-change.yml | system work submit --workflow investigate --repository <repository> --ref f4131e8984cdf591ea6cc694b4c540de60692c30 --replay <label> --task -
```

1. **Two arms.** Submit every change twice, each arm under its own label: the Task as it is, and a copy of the file with the new words at the end of `goal`. Nothing else differs, the model of the Worker included. A run that ends without a report is no result, for a missed fault or for a control: before the arms are counted, submit it again under a new label, as a run of the same arm.
2. **The bar first.** Before any result is read, write down how many of the missed faults the new words must find, how many more than the Task without them, and how many false findings they may bring.
3. **Found** is a missed fault when a finding, `important` or `minor`, names the wrong behaviour of the table with a trigger that leads to it, also when the report lists it as older than the change. Another fault in the same lines is not it.
4. **A false finding** is one that a report on a control calls `important` and whose trigger, followed in the code of that commit, does not lead to what it says, or whose behaviour is documented there as intended or is not `important` by the words of the Task. An entry of the list of older faults is never one. Only an `important` fault that proves true ends the change's use as a control.
5. **One run of each arm is a hint**, since the same Task can find a fault once and miss it the next time. Take new words only when they reach the bar again in a second round, under new labels.

A change joins the table once its missed fault is repaired in `dev`.

## Measure the benefit

This is the protocol for [checkpoint 3 of the Plan](../../PLAN.md#checkpoints).
The Coordinator records the selection and run settings before either side runs,
then keeps the run evidence and comparison together.

1. **Select the Tasks.** Choose and list ten recorded `development` Tasks from
   this replay set before any run. Include easy, middling and hard Tasks, and
   Tasks whose first Work needed a repair, as the table says. The set holds ten;
   more join through [Add an entry](#add-an-entry); do not substitute unrecorded Tasks.
   Until it contains ten suitable Tasks, the comparison waits.

2. **Match the two sides.** Give both sides the identical Task text and repository
   at the identical base commit, with the same model, reasoning level, CLI
   version and Check command. Record those settings. The single-agent side is
   one Claude Code session with those inputs and no System Host. Every Worker
   on System's side uses the matched model, reasoning level and CLI version.
   Start each repetition afresh from the recorded inputs; on System's side,
   [carry the run](#carry-a-run-of-system) as below.

3. **Share the budget.** Before running, record one wall-time limit and one total
   token limit per Task. Apply those same limits to each side and each repetition.
   On System's side all Attempts and repair Tasks consume that run's one budget;
   on the single-agent side the entire session, including corrective instructions,
   consumes it. Start wall time at submission or delivery of the Task, and stop
   at the final result and Coordinator decision, or when a limit is reached.
   Checks and review time are included. Exhausting either limit stops the run
   and counts as not solved; a repair never resets a budget.

4. **Judge and record each run.** A run is solved only when the Check passes on
   its final commit and a Coordinator accepts that result against the Task's
   acceptance criteria. Keep the commit, Check output and criterion-by-criterion
   decision as evidence. Record solved or not solved, wall time, total tokens,
   total cost, repairs and operator acts for every run, including failures and
   budget stops. For each run, record operator time in minutes: the time the
   Coordinator counts that the operator spent reading, answering or approving.
   Count it on both sides, separately from wall time. Record each interruption
   (Worker or Host stopped, or an Account ran out of quota), or record none; for
   every interrupted run, say whether it reached its result without a fresh
   start. Include every Worker and Attempt, including repairs, in System's
   tokens and cost, and the whole session in the other side's totals. Record the
   token breakdown and price basis so cost can be checked. Missing observations
   stay unknown. A solved replay is a comparison result; it is not a merged
   [Accepted outcome](../../GLOSSARY.md).

5. **Repeat and read pairs.** Run each Task three times on each side. Assign
   repetition numbers before running and pair the same Task and repetition.
   Show each pair's observations, then for each Task show both solved counts
   out of three and their paired difference (System minus the single session).
   Show wall time, operator time, tokens, cost, repairs and operator acts for
   both sides and their paired differences in the same direction. Show the
   interruption and recovery record for each paired run. Positive solved
   differences favor System; positive time, token, cost or intervention
   differences mean System used more. Keep unsuccessful runs visible. Read the
   result Task by Task;
   two aggregate totals alone are not a comparison.

6. **Count interventions consistently.** The Coordinator counts on both sides.
   For this comparison, one operator act is one message, command or approval
   the operator had to give to reach the result. One repair is one further Task
   on System's side, or one further corrective instruction in the single session,
   after the first result was read. Keep a list of the counted acts and repairs;
   an operator's corrective instruction can count as both. Automatic retries
   remain in the run's time, tokens and cost, without becoming operator acts.

The precedents are the paired comparison and equal optimization budgets in
[arXiv:2612.28759](https://arxiv.org/html/2612.28759), and the same-model,
same-Codex-version comparisons in
[arXiv:2611.33893v1](https://arxiv.org/html/2611.33893v1). System applies pairing,
a shared budget and matched model settings here to its Claude Code baseline.
The operator-act and repair counts above are System's own definitions for this
comparison, not definitions supplied by either paper.

### Carry a run of System

One run is one Task in one repetition, from its first Work to the Coordinator's decision.

1. **Accounts and label.** Before the first Work, see in `system worker list` that no
   Account offers both `develop.implement` and `investigate.report`, and that one offers
   each, and in the settings that no login is behind both, which the list does not show
   ([what makes two Accounts one login](../../packages/runtime/docs/settings.md#an-account-of-either-row)): nothing
   else keeps the writer from the review. An edit of an Account's
   [`capabilities`](../../packages/runtime/docs/settings.md#an-account-of-either-row) applies live. Give each
   Task and repetition a label of its own, such as `write-a-task-2`, and submit every
   Work of the run with it: the report sums by label, so a label used for two runs
   mixes their tokens and cost.
2. **First Work.** Submit [the entry](#run-an-entry-and-read-the-result) with that label.
   Its result commit is `candidate.commit` in `system work show --work <id>`, also when the
   Check failed; when only the Worker's Attempt kept a change, it is that
   Attempt's `change.commit`.
3. **Review.** The Host refuses a `review` as a replay, so submit an `investigate`
   Task on the result:
   `system work submit --workflow investigate --repository <repository> --ref <result commit> --replay <label> --task <question.yml>`.
   The Host does not give its Worker what a `review` gets: write into the Task the
   entry's goal and acceptance, the run's base commit to compare with, and the
   Worker's report. Compare `worker` on its Attempt with those of the run's
   `development` Works: an answer by one of them is no review. A new `--key` alone can
   go to the same Account again, so take `investigate.report` from it first.
   A review's cost stays in the run, and it is not counted as a repair.
4. **Repair.** The Host refuses a Task with `repairs` as a replay, so submit a new
   `development` Task without that field, which says what is wrong and how it was
   seen: the command of the first Work, with the same label, the new Task and as `--ref`
   the last result commit of the run, or its base commit when there is none. The
   repair's result is read as in step 2, and reviewed as in step 3 when the
   Coordinator needs it for the decision.
5. **Decision.** The last result commit of the run is its final commit:
   judge and record it as [the protocol](#measure-the-benefit) says. The entry
   of the label in `replays` gives the tokens and cost of all its Works.
