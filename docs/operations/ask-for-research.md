---
summary: How to ask a question of the web or of a repository, and read the answer
covers: [packages/work/workflows/research.yml, packages/work/workflows/investigate.yml]
<<<<<<< HEAD
related: ["[[packages/verification/docs/citations]]", "[[packages/reports/README]]"]
=======
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
---
# Ask for research

- `research` answers from pages on the web. It needs Accounts with `research.investigate`, whose Workers can open pages, and with `research.synthesis`.
- `investigate` answers from the files of an approved repository at a pinned commit. It needs `investigate.report`, on an Account whose Worker reads a checkout.

**A `research` question goes to outside websites**, and with it the Project's Memory. Put in them no code, data, sample or customer details, internal names or secrets: read on the machine what must stay there, and ask in general terms.

## Ask

1. Look for an earlier result: the notes, the project's documents, then `research_list` with a word of the question in `text`. An `investigate` result is only in `work_list`.
2. For `research`, call `project_list`: use the Project and the topic that fit, and add one with `project_add` or `topic_add` only when none does. Where a Memory may not go to outside websites, take a Project for research without one.
3. Ask one question a Work: a check reads [a limited number](../../packages/verification/docs/citations.md#write-a-quotation) of quotations.
4. Write [the fields](write-a-task.md#the-fields-of-each-workflow), with the points of `evidence` named one by one:

   ```yaml
   title: Which retry method suits a client of a rate-limited service
   goal: Compare fixed-delay retry with exponential backoff and jitter.
   decides: Which method our client design document names.
   evidence: >
     Official documentation counts; a forum post alone does not. At most 15 quotations.
   ```

5. Submit:

   ```sh
   system work submit --workflow research --project <name> --topic <topic> --task question.yml
   system work submit --workflow investigate --repository <workspace> --ref <commit> --task question.yml
   ```

   `research` refuses `repository` and `ref`. Without `--ref`, `investigate` pins `HEAD`.

## How many reports

By default `research` asks one from each provider whose regular Accounts offer `research.investigate`, and at least two. `--reports <number>`, from 1, or `reports` in a [Schedule](execution-and-portability.md#declare-it), sets the number. One is enough when a wrong answer is cheap to undo.

A Host with only one able Account refuses the Work without `--reports 1`. A Work goes on with one report when the others failed.

## Read the answer

Open `result` of `work_show` with `artifact_read`, or a `research` result with `research_show`. Its opening answers what `decides` names. Its `Findings` are proposals that no program judges.

- `research` holds only passages that were found on their pages. That does not show that the claim follows. The Work succeeds whatever its last check finds: read the block at its end, by the table below.
- `investigate` cites files with passages that nothing checks: open them.

| State | Do |
| --- | --- |
| `found` | Judge that the passage supports the claim, then use it with its link |
| `not opened`: `not public`, `credentials in address` | Do not open the address yourself either; mark the claim as unconfirmed |
| `not opened`: any other reason | The check could not prove the words absent. Open the page and look for them, or mark the claim as unconfirmed |
| `not found`, or without a source | Drop only what rests on this quotation, not the report |

## Afterwards

- Record the Work ID, the question and the conclusion in the project's notes or documents.
- Mark a `research` result with `research_change` within two days: `repository` when its conclusions went into a repository, `findings` when they went into a Topic's [findings list](../../.agents/skills/research/schedules.md#keep-the-findings-list). `note` links what came of it; a later mark replaces the note.
- **Never call `research_clean` with `delete`** unless the operator asked for it.

<<<<<<< HEAD
## Results in a repository of your own

To read many Topics as files in a private repository that is no workspace, list it in [`reports.yml`](../../packages/reports/README.md) in the Host home, name the Questions `<topic>--<question>.yml` and run the [`reports` command](../../packages/reports/docs/run-it.md) from a timer. Merge its pull requests yourself, and edit them only outside the markers.
=======
## Follow a round

A Round is one pull request that collects the research on one Topic. The workspace needs a `pullRequest` destination.

1. Open any pull request to the workspace's base.
2. Give its number as `round`, with `project`, in the [Schedule](execution-and-portability.md#declare-it) or the Task.
3. Read the comment the Host posts when a Work succeeds. `system artifact read --artifact <id>` opens what it names.

**The comment is public where the pull request is.** No comment came: if the pull request was closed, reopen it and run `system work publish --work <id>`.

To collect many Topics as files in a private repository: the [`reports` command](../../packages/reports/README.md).
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
