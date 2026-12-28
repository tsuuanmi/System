---
summary: How to ask a question of the web or of a repository, check a report from elsewhere, or sort results
covers: [packages/work/workflows/research.yml, packages/work/workflows/investigate.yml, packages/work/workflows/attest.yml, packages/work/workflows/sort.yml]
related: ["[[docs/operations/read-a-citation-check]]", "[[docs/operations/follow-a-round]]", "[[docs/operations/execution-and-portability]]", "[[packages/work/README]]"]
---
# Ask for research

| You want | Workflow | Accounts that offer |
| --- | --- | --- |
| An answer from pages on the web | `research` | `research.investigate` and `research.synthesis`, on Accounts whose Workers can open pages: today the website Workers |
| An answer from the files of an approved repository at a pinned commit | `investigate` | `investigate.report`, on an Account whose Worker reads a checkout: today Claude Code and Codex |
| A check of a report written elsewhere, such as a Deep Research export | `attest` | `research.investigate` |
| Research results sorted into findings, reading no repository | `sort` | [`findings.sort`](setup.md#let-an-account-sort-research-results), which can be a website Account |

When to ask at all: [skill `system`](../../packages/mcp/skills/system/SKILL.md#look-something-up). System grants an Account [no extra tools](../../packages/runtime/README.md).

**A question goes to outside websites.** Put in it no code, data, sample or customer details, internal names or secrets. What must stay on the machine is read on the machine, and the question is asked in general terms. A `sort` Task can go there too, and with `--project` the Project's Memory: put nothing private in either.

## Ask

1. Look for an earlier result: the notes, the project's documents, then `research_list` with a word of the question in `text`, which finds several words only where they stand together exactly so, then `research_show`. An `investigate` result is only in `work_list`, as is every result on a Host without these two.
2. Ask one question a Work. A check reads [a limited number](../../packages/verification/docs/citations.md#write-a-quotation) of quotations and addresses, so with several the later ones go unchecked. In a comparison, the points of `evidence` multiply by the things compared: narrow the candidates first.
3. Say what the answer decides, what counts as evidence, and "at most 15 quotations, those that carry the decision", or about that many ([fields](write-a-task.md#the-fields-of-each-workflow)):

   ```yaml
   title: Which of two retry methods suits a client of a rate-limited service
   goal: Compare fixed-delay retry with exponential backoff and jitter for many clients of one rate-limited service.
   decides: Which method our client design document names.
   evidence: >
     Official documentation or published measurements count; a forum post alone does not. At most 15
     quotations, those that carry the decision.
   ```

4. Submit, and go on with other work while it runs:

   ```sh
   system work submit --workflow research --project <name> --task question.yml
   system work submit --workflow investigate --repository <workspace> --ref <commit> --task question.yml
   system work submit --workflow attest --task report.yml     # the report as `report` in the Task
   system work submit --workflow sort --task sort.yml
   ```

   `research` refuses `repository` and `ref`. Its `--project` gives every step the Project's Memory ([which project](submit-and-follow.md#which-project)), and [a round](follow-a-round.md) needs it. Without `--ref`, `investigate` pins `HEAD`; a ref that names no commit is refused.
5. Submit a second Work only for a gap you can name.

## How many reports

By default `research` asks one from each provider whose regular Accounts offer `research.investigate`, and at least two. To change the sources, change that capability, not the Workflow. To choose the number, add `--reports <number>`, from 1, or set `reports` in a [Schedule](execution-and-portability.md#schedule-as-a-coordinator). One is enough when a wrong answer is cheap to notice and undo; ask for more when it is not, or when sources are likely to disagree. [Who writes each](../../packages/work/README.md#lanes) is the Host's choice.

- Without a number, a Host with only one able Account refuses the Work and names `reports: 1`.
- A Work goes on with one report when the others failed, and fails when none is left. Its `reason` says how many are missing, and names the provider when two or more are all by one.
- To keep one Account writing the synthesis and have another step in when it cannot, name `research.synthesis` under `standby` on the second website Account ([settings](../../packages/website/README.md#the-rows)).

## Read the answer

Open the last text Artifact: `result` in `work_show`, then `artifact_read`. For `research`, `system research list` and `system research show --work <id>` give it as [fields](../../packages/api/README.md#a-research-result).

- Its [opening](../../packages/work/README.md#the-opening-of-a-result) says whether what `decides` names has to change, and counts the points of `evidence` that were found. Name these one by one in the Task, so that they can be counted. `research` up to version 10 and `investigate` up to version 3 have an `Evidence:` line instead that says `found`, `partly found` or `not found`.
- It ends with `Findings`, which are proposals. No program judges what the Worker states.
- `research` holds only passages that [citation Workers](../../packages/verification/docs/citations.md) found on their pages, and says where it left out a statement without one. That the words are there does not show that the claim follows. [Read the check](read-a-citation-check.md), also of an `attest`.
- `investigate` cites files by path and lines with verbatim passages. No citation Verifier checks them.
- `sort` settles nothing that only the code can: the Worker is asked to mark such a finding as one to check, for `investigate`.

The [Workflow definitions](../../packages/work/README.md#investigate-and-research) name the steps.

## Afterwards

1. Record the Work ID, the question and the conclusion in the project's notes, or in its research documents when the conclusion lasts.
2. Mark a `research` result (an `investigate` one takes no mark) with `research_change` within two days, once it was used or set aside, in a session that has it. `research_list` with `handled: overdue` names those that wait longer.
   - In `note`, give the link of what came of it, a page or a pull request, and what a person corrected or added there that the stored result does not hold. A later mark, also one that `research_record` makes, replaces the note: give again what still holds.
   - A result whose conclusions went into a page is marked `repository` when the page is a change to a repository. Else enter what the page took from it in a Topic's [findings list](../../.agents/skills/research/schedules.md#keep-the-findings-list), where that list is kept (for a Work without a Topic, one you choose), then mark it `findings`.
3. **Never call `research_clean` with `delete`** unless the operator asked for it.
