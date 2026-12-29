# The replay set

Recorded `development` Tasks, run again as a [Replay](../../GLOSSARY.md), a Work that is never published, to rehearse a release or to compare Workers when their instructions or model change.

Each has its base commit, its difficulty, and whether its first Work needed a repair.

- [`keep-a-blocked-change`](keep-a-blocked-change.yml): `301131ed4a89654bea32b20953240eb0be0899d9`, hard, not known
- [`rehearse-a-release`](rehearse-a-release.yml): `301131ed4a89654bea32b20953240eb0be0899d9`, easy, yes
- [`write-a-task`](write-a-task.yml): `ed4a9ed190883a37e7c5f5873559334e406a9f33`, easy, not known
- [`stop-before-listening`](stop-before-listening.yml): `ba74d3b27950e60111236de2746b83512338c14c`, easy, no
- [`website-without-runtime`](website-without-runtime.yml): `8a926a56d39777d5b3a82702d67693e17de0fa1e`, easy, yes
- [`page-charset`](page-charset.yml): `44f5d3dc4ebf577e959efc526817ac0b1cfff345`, middling, yes
- [`stale-reading`](stale-reading.yml) (needs commit `d8d10b49cff8971e52d9b3b5e210451ced64c249`, which no branch holds): `c228f1b6917220c04e132969e55aac19cfb33c19`, middling, yes
- [`deep-pages`](deep-pages.yml): `c228f1b6917220c04e132969e55aac19cfb33c19`, middling, yes
- [`writers-without-change`](writers-without-change.yml): `cd13601e043cb14b0dd9f2ac3417468444f143cf`, hard, no
- [`near-match`](near-match.yml): `3e150dedea2d72b40fe1f74e08d38f98b5e4ae24`, hard, yes

A pull request adds an entry: its Task file and row, with a base commit of `dev`.

## Run an entry and read the result

From a checkout that the Host approved (a [`host scratch`](../../docs/operations/rehearse-a-release.md) refuses an entry):

```sh
system work submit --workflow development --repository <repository> --ref <base commit> --replay <label> --task - < .agents/replay/<entry>.yml
system work report [--since <time>] [--until <time>]   # compare the labels in `replays`
```

For a Host on another home, use `SYSTEM_HOME=<home> pnpm --silent system`. A new label runs an entry again; the same one finds the same Work.

## Try a review question

[`read-a-change`](read-a-change.yml) has a Worker look for faults in one merged change. Reviews missed these; of a control none is known.

| Change | Commit | The missed fault |
| --- | --- | --- |
| 420 | `9a3fda7bf87f7cae19abd263eb55cc43f147e2fc` | An approved draft whose merge fails stays ready, so the merge program can merge a later head nobody approved |
| 464 | `185f5e1645644a651247e089c353506e2eced18d` | An Attempt on another machine changes a Git LFS file: only the pointer comes back, and the Attempt succeeds |
| 566 | `f4131e8984cdf591ea6cc694b4c540de60692c30` | Of two dashboard pages on one Host home, the second still holds an approval taken back on the first |
| 577 | `5c2829b34bc27660f5992f98587ca40ad0b85ec9` | A quoted code block with an empty line counts as two passages; one cited alone gets a single fence line, and the next check misses it |
| 581 | `184c8f0bcfc5605629db8e21aad239c31d03474e` | Control |
| 582 | `2cc470758e98e936501537557bfee0af203f59ce` | Control |

```sh
sed 's/<change>/566/' .agents/replay/read-a-change.yml | system work submit --workflow investigate --repository <repository> --ref <commit> --replay <label> --task -
```

1. Before any result, write down how many faults the new words must find, how many more than the old, and how many false findings they may bring.
2. Submit each change under two labels, as it is and with the new words at the end of `goal`, all else the same. Repeat a run without a report under a new label.
3. **Found:** a finding names that behaviour with a trigger that leads to it. **False:** an `important` finding on a control that the code does not bear out or documents as intended; a true one ends its use as a control.
4. Take the new words only when they reach the bar again in a second round, under new labels.

## Measure the benefit

For [checkpoint 3 of the Plan](../../PLAN.md#checkpoints): System against one session of a coding agent without a Host.

1. Before any run, record ten entries of mixed difficulty, some repaired; one model, reasoning level, CLI version and Check command for both sides; one time and one token limit per Task, repairs and reviews included.
2. Run each Task three times on each side, afresh. Record every run, failed ones too: solved (the Check passes on the final commit and the Coordinator accepts it), time, tokens, cost, repairs, interruptions, the operator's acts and minutes.
3. Compare Task by Task, in pairs of the same repetition, not by totals. Say of every interrupted run whether it reached its result without a fresh start.

On System's side each run has one label of its own. No Account, and [no login behind two](../../packages/runtime/docs/settings.md#an-account-of-either-row), may offer both `develop.implement` and `investigate.report`: nothing else keeps the writer from the review. The Host refuses a `review` or a Task with `repairs` as a replay: review with an `investigate` Task on the result commit that holds the entry's goal and acceptance, the base commit and the Worker's report; repair with a new `development` Task from the last result commit.
