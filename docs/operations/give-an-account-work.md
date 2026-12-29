---
summary: Which steps an Account takes, and what each step needs
---
# Choose which steps an Account takes

An Account takes only the steps that its `capabilities` name. The default is `develop.implement` for a coding agent, and `brainstorm.idea` for a website, on Gemini also `brainstorm.synthesis`. While no Account offers a step, the Host refuses the Workflow that needs it.

| For | Capability | Give it to |
| --- | --- | --- |
| A change | `develop.implement` | Coding agents |
| [A review](#reviews) | `review.finding` | At least two Accounts, or one that never writes |
| [A brainstorm](#ask-for-a-brainstorm) | `brainstorm.idea`, `brainstorm.synthesis` | Coding agents, websites |
| [A question about a repository](ask-for-research.md) | `investigate.report` | Coding agents |
| [An engineering case](judge-a-running-system.md) | `engineering.report` | Coding agents |
| [Sorting research results](#sort-research-results) | `findings.sort` | Websites |

Name all that it is to take, the default too, in its entry of `cordis.patch.yml`: `capabilities: [develop.implement, review.finding]`. The edit applies without a restart.

## Reviews

A [review](work-and-clients.md#ask-for-a-review) goes only to a login that is no writer of the change. For a workspace with `pullRequest`, a `development` Work is refused while no Account offers `review.finding`, and fails after its pull request was opened when only the writer does.

## Ask for a brainstorm

Two Workers each write a proposal; a third recommends one course. The Task has `title` and `goal`, and no acceptance criteria. `--project` is optional and adds that Project's Memory:

```sh
system work submit --workflow brainstorm --project Website --task brainstorm.yml
system artifact read --artifact <result>    # the `result` that `work show` names
```

## Sort research results

`sort` merges [research results](ask-for-research.md) into findings. **Its input is text from outside, so give it to website Accounts and not to a coding agent.** The Task then goes to that website. A Muse Account must have [no connected apps](add-an-account.md#a-muse-account).
