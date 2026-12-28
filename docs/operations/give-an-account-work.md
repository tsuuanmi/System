---
summary: Which steps an Account takes, and how to let it write brainstorms, reviews, engineering reports and findings
related: ["[[docs/operations/add-an-account]]", "[[docs/operations/work-and-clients]]", "[[packages/work/README]]"]
---
# Choose which steps an Account takes

An Account takes only the steps that its `capabilities` name. Without that field a Claude Code or Codex Account takes `develop.implement` alone, and a website Account `brainstorm.idea`, on Gemini also `brainstorm.synthesis`. While no Account offers a step, the Host refuses the Workflow that needs it.

| For | Capability | Give it to |
| --- | --- | --- |
| A change | `develop.implement` | Claude Code, Codex |
| [A review](#reviews) | `review.finding` | At least two Accounts, or one that never writes |
| [A brainstorm](#ask-for-a-brainstorm) | `brainstorm.idea`, `brainstorm.synthesis` | Claude Code, Codex, a website |
| [A question about a repository](work-and-clients.md#ask-for-research) | `investigate.report` | Claude Code, Codex |
| [An engineering case](work-and-clients.md#judge-a-running-system) | `engineering.report` | Claude Code, Codex: the Worker reads a checkout. The program steps need no setting |
| [Sorting research results](#sort-research-results) | `findings.sort` | Website Accounts |

Name all that it is to take, those it took by default too, in `cordis.patch.yml`:

```yaml
- id: claude-code
  config:
    accounts:
      - ref: claude-code/2
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
        models: { economy: haiku, standard: sonnet, frontier: opus }
        capabilities: [develop.implement, brainstorm.idea, brainstorm.synthesis]
```

The edit applies without a restart, and `system worker list` shows what each Worker offers.

## Reviews

Every Account of a Host may write, and a review goes only to a login that is no writer of the change it reads. So give `review.finding` to two Accounts, or to one that never writes. For a workspace with [`pullRequest`](add-a-project.md#2-add-the-row):

- While no Account offers it, a `development` Work is refused.
- When only the Account that wrote the change offers it, the Work fails after its pull request was opened.

[Ask for a review](work-and-clients.md#ask-for-a-review) says how one runs.

## Ask for a brainstorm

`brainstorm` changes no repository. Two Workers each write one proposal that answers the Task, without seeing the other's. A third reads both and recommends one course.

1. **Write** `brainstorm.yml`. It takes `title` and `goal`, may have `context` and `constraints`, and has no acceptance criteria:

   ```yaml
   title: Choose the first feature
   goal: Which feature should we build first, and why?
   constraints:
     - Choose one course and explain its cost.
   ```

2. **Submit it.** `--project` is optional: it names an approved workspace, and every step then gets that [Project's Memory](add-a-project.md#give-it-its-memory). Its repository is not read.

   ```sh
   pnpm --silent system work submit --workflow brainstorm --project System --task brainstorm.yml
   ```

3. **Read it.** `work show` names `result`, the Artifact with the recommendation, and the `output` of each Attempt:

   ```sh
   pnpm --silent system artifact read --artifact <result>
   ```

A text that is missing, blank or over 256 KiB fails the step and the Work.

The two proposals come from different providers (the part of a `ref` before the slash) when two offer `brainstorm.idea`. To put both on one provider, give the capability to that provider's Accounts only ([routing](../../packages/work/README.md#routing)). More: [the Workflows](../../packages/work/README.md#workflows), and [an Attempt of a text step](../../packages/runtime/README.md#the-attempt).

## Sort research results

The Workflow `sort` merges the research results given in its Task into findings and says which are new. It reads no repository, and no Account offers `findings.sort` by default. **The input is text from outside, so give it to website Accounts and not to a coding agent.** The Task then goes to that website. A Muse Account must be one [with no connected apps](add-a-muse-account.md). Then [submit a Work](work-and-clients.md#ask-for-research).
