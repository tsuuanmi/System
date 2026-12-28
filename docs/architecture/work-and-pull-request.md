---
summary: Why the Task is the unit of work, what a Work pins, what its pull request records, and who reviews and merges
related: ["[[docs/architecture/system-architecture]]", "[[docs/operations/work-and-clients]]", "[[docs/requirements/pass]]", "[[docs/architecture/development-phase]]"]
---
# Work, evidence and the pull request

An Attempt or a conversation can end while the Work goes on. So a Work has its own identity and immutable evidence, and its change is read and merged on one pull request.

## The Task

- **A Task exists only as the pinned request of a Work, and never changes.** A changed intent is a new Task and a new Work. The Host stores no plan: what was not submitted is in the [Plan](../../PLAN.md) and in a Coordinator's notes.
- **One Task carries a whole step**, unless there is a [reason to split it](../requirements/philosophy.md#whole-tasks-first).
- **A Task is an object that fits the schema of its Workflow.** The Host refuses one that does not, and names the path of each fault. It checks the form, not what the text says.
- **A Task holds nothing that may not be published**: the pull request shows all of it. The Memory of a Project is never put in one.

The Task of the `development` Workflow:

| Field | Required | Holds |
| --- | --- | --- |
| `title` | yes | One line, which becomes the title of the pull request |
| `goal` | yes | What must be true afterwards, and why |
| `context` | no | What the Worker must know or read first |
| `constraints` | no | A list: what must stay, and what is out of scope |
| `acceptance` | yes | A list of criteria, each with a unique `id` and a `requirement` |
| `repairs` | no | The ID of the Work this Task repairs |
| `branch` | no | A purpose for the [branch name](../../packages/work/docs/how-a-work-moves.md#branch-names); omitted on a repair |

The tier, Workflow, repository, ref and Project are parameters of the submission. The Check belongs to the approved workspace, so that no Task or Worker chooses what judges it.

## The evidence

- A Worker reports every criterion as `met`, `unmet`, `blocked` or `check`, with evidence to open. A step is done only when each is `met` or `check`. The report is the Worker's statement, not a Verdict.
- `check` leaves a criterion to the Check: the change is complete as far as the Worker could see, and only what the Check runs is left. It is not for a test the Worker could have run. Nothing verifies that the Check runs a test the criterion names.
- An Artifact is immutable and names its kind and producer. Its ID is no permission to read or export. What is derived from it stays under the restrictions of its inputs.
- A Verdict holds for the exact subject, criteria and version. Failures are not retried until green.
- **A quotation that is found is not a claim that is proven**, and a finished Work is not an accepted one ([what a pass is](../requirements/pass.md)).

A Workflow is a file whose resolved form each Work pins ([format](../../packages/work/docs/workflows.md)).

## The pull request

- **A Work has one exactly when its candidate passed the Check** and its workspace names a destination. The Host pushes the branch and opens a draft; a Worker never pushes. A replay is never published.
- **A repair adds a commit to the same pull request.** It is a step of the Work, or a Task that names the Work.
- **One comment of the Host** names each review and repair, and says whether the newest head is clean. The Host acts on no comment and changes none but its own.
- **There is no milestone branch.** One Work is one pull request, merged by squash.
- **Research on a round** is posted to one pull request that a Coordinator opened, which is never merged for it.

## Review and merge

- **A review is made on a login that wrote none of the change**, reads the exact head, and is about that head alone, except for joins that the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) names. The reviewer, not the Coordinator, says whether a fault is older than the change.
- **What a session reviews itself is written on the pull request** as a comment review whose first line names its role and model. One without that line is the Operator's.
- **The Host never merges.** A Coordinator does, or the [merge program](../../packages/merge/README.md) for a pull request that is marked ready and that the [gate](../../packages/gate/README.md) answers `merge` for, or the [command of the dashboard](../../packages/ui/docs/merge-command.md) for exactly the head the Operator approved.
- **That command passes over one thing the gate misses**: that the required check tested the join with an older integration branch. The Operator accepts that two pull requests that are each green can break the branch together.
- **The git host protects the integration branch**, for administrators too: the required check must pass and every conversation must be resolved.
- **Three records stay apart**: the Check Verdict is evidence for the candidate, the required check is the gate on the merge, and the merge is the acceptance. None is a Verifier's Verdict.

## Who acts

The Coordinator writes Tasks, submits Works, reads results, reviews and merges. The one step the Operator can take without it is a merge, through the command above; the merge program takes that step for a pull request marked ready. A Worker is no Coordinator: it has none of System's MCP tools, and never gets the operation that submits a Work.
