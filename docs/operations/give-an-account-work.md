---
summary: Which steps an Account takes, and what each step needs
---
# Choose which steps an Account takes

An Account takes only the steps that its `capabilities` name ([the defaults](add-an-account.md#look)). While no Account offers a step, the Host refuses the Workflow that needs it.

| For | Capability | Give it to |
| --- | --- | --- |
| A change | `develop.implement` | Coding agents |
| [A review](#reviews) | `review.finding` | At least two Accounts, or one that never writes |
| [A brainstorm](../../packages/work/docs/workflows.md) | `brainstorm.idea`, `brainstorm.synthesis` | Coding agents, websites |
| [A question about a repository](ask-for-research.md) | `investigate.report` | Coding agents |
| [An engineering case](judge-a-running-system.md) | `engineering.report` | Coding agents |

Name all that it is to take, the default too, in its entry of `cordis.patch.yml`: `capabilities: [develop.implement, review.finding]`. The edit applies without a restart.

## Reviews

A [review](work-and-clients.md#ask-for-a-review) goes only to a login that is no writer of the change. For a workspace with `pullRequest`, a `development` Work is refused while no Account offers `review.finding`, and fails after its pull request was opened when only the writer does.
