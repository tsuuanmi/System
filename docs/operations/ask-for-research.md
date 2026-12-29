---
summary: How to ask a question of the web or of a repository, check a report, sort results, and collect them on a pull request
covers: [packages/work/workflows/research.yml, packages/work/workflows/investigate.yml, packages/work/workflows/attest.yml, packages/work/workflows/sort.yml]
related: ["[[docs/operations/read-a-citation-check]]", "[[packages/reports/README]]"]
---
# Ask for research

- `research` answers from pages on the web. It needs Accounts with `research.investigate` and `research.synthesis` whose Workers can open pages.
- `investigate` answers from the files of an approved repository at a pinned commit. It needs `investigate.report`, on an Account whose Worker reads a checkout.
- `attest` checks a report written elsewhere, with `research.investigate`.
- `sort` turns research results into findings, with [`findings.sort`](give-an-account-work.md#sort-research-results).

**A question goes to outside websites**, and so can a `sort` Task and, with `--project`, the Project's Memory. Put in them no code, data, sample or customer details, internal names or secrets: read on the machine what must stay there, and ask in general terms.

## Ask

1. Look for an earlier result: the notes, the project's documents, then `research_list` with a word of the question in `text`. An `investigate` result is only in `work_list`.
2. For `research`, call `project_list`: use the Project and the topic that fit, and [add one](../../packages/api/docs/projects-and-topics.md#add-one) with `project_add` or `topic_add` only when none does. Where a Memory may not go to outside websites, take a Project for research without one.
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
   system work submit --workflow attest --task report.yml     # the report as `report` in the Task
   system work submit --workflow sort --task sort.yml
   ```

   `research` refuses `repository` and `ref`. Without `--ref`, `investigate` pins `HEAD`.

## How many reports

By default `research` asks one from each provider whose regular Accounts offer `research.investigate`, and at least two. `--reports <number>`, from 1, or `reports` in a [Schedule](execution-and-portability.md#declare-it), sets the number. One is enough when a wrong answer is cheap to undo.

A Host with only one able Account refuses the Work without `--reports 1`. A Work goes on with one report when the others failed.

## Read the answer

Open `result` of `work_show` with `artifact_read`, or a `research` result with `research_show`. Its [opening](../../packages/work/docs/research.md#the-opening-of-a-result) answers what `decides` names. Its `Findings` are proposals that no program judges.

- `research` holds only passages that were found on their pages. That does not show that the claim follows: [read the check](read-a-citation-check.md), also of an `attest`.
- `investigate` cites files with passages that nothing checks: open them.

## Afterwards

- Record the Work ID, the question and the conclusion in the project's notes or documents.
- Mark a `research` result with `research_change` within two days: `repository` when its conclusions went into a repository, `findings` when they went into a Topic's [findings list](../../.agents/skills/research/schedules.md#keep-the-findings-list). `note` links what came of it; a later mark replaces the note.
- **Never call `research_clean` with `delete`** unless the operator asked for it.

## Follow a round

A Round is one pull request that collects the research on one Topic. The workspace needs a `pullRequest` destination.

1. Open any pull request to the workspace's base.
2. Give its number as `round`, with `project`, in the [Schedule](execution-and-portability.md#declare-it) or the Task.
3. Read the comment the Host posts when a Work succeeds. `system artifact read --artifact <id>` opens what it names.

**The comment is public where the pull request is.** No comment came: if the pull request was closed, reopen it and run `system work publish --work <id>`.

## Results in a repository of your own

To read many Topics as files in a private repository that is no workspace, list it in [`reports.yml`](../../packages/reports/README.md) in the Host home, name the Questions `<topic>--<question>.yml` and run the [`reports` command](../../packages/reports/docs/run-it.md) from a timer. Merge its pull requests yourself, and edit them only outside the markers.
