---
id: RES-0012
type: research
status: active
date: 2026-12-19
summary: A vendor playbook for an agent-run development lifecycle confirms System's artifact chain and shows its gaps on the review side.
related: [requirements/philosophy, ADR-0010, operations/work-and-clients]
---

# AI-Native SDLC Playbook Evaluation

**Recommendation:** Take the playbook's ordering of effort, not its file formats.
System already has the artifact chain, in the Task and the pull request. What it
lacks is on the review side: an independent review of every pull request, evidence
from a real run, a Worker that checks its own work before it reports, a replay of
recorded Tasks when a Worker's instructions change, and measures read from the
pull request record.

**Question.** Which of the playbook's practices does System already have, which
does it lack, and which does it leave alone?

**Source and limits.**
[*The AI-Native SDLC Playbook*](https://resources.anthropic.com/hubfs/The%20AI-native%20SDLC%20playbook.pdf),
a technical playbook that Anthropic published for Claude Code (author Louis
Claxton, 54 pages), read whole on 2026-12-19. It is a vendor's guide for organizations with separate product,
security and release roles. It reports practices, gives no measurements, and names
its own products throughout. Nothing in it was run for this review. System's side
of each row was read from the repository at the
[baseline](https://github.com/tsuuanmi/System/commit/a3c69472ec5ffcea80be1b1fa7a0f19a4a5410d6).

## Findings

| Practice | What the playbook says | System at the baseline | What System takes |
| --- | --- | --- | --- |
| The constraint moved | Building runs at agent speed. Planning, review and release stay at human speed, and reading every line by hand stops working. | A Work takes minutes. The Coordinator's review of it takes longer. | [Review sets the pace](../requirements/philosophy.md#review-sets-the-pace). |
| One committed artifact per stage | Intent, specification and plan are files. Each stage reads the one before, and the chain is the audit trail. | One structured Task holds the goal, the context, the constraints and the acceptance criteria. The pull request is the record ([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md)). | Nothing. A file per stage would bring back the handoffs one Task removed. |
| Instructions in the repository | A short file the agent reads at the start. A mistake made twice goes into it, and a change to it is reviewed like code. | `AGENTS.md` and skills in the repository, and a Memory in the Host home. | The rule of twice ([Add on evidence](../requirements/philosophy.md#add-on-evidence)). The Memory keeps only what is true of one machine. |
| Skills advise, hooks enforce | A policy that must always hold needs something deterministic behind the skill. | Skills advise. The Check, the documentation checks and the fit of a Task at admission enforce. | An instruction becomes a check only after it was written and broken again. |
| Parallel sessions | One worktree for each task. Add sessions only while review keeps up. | One worktree for each Work. One slot. | A second slot for normal Work waits for the independent review. |
| A feedback loop | The session runs the tests before it reports. A fresh context judges the result. An agent may not weaken the check on its own code. | The Host runs the Check on the exact candidate. The Worker is told to leave the full Check to the Host. | The Worker runs the Check command as a Preflight. A review names every test a change weakened. |
| Evals | Twenty to fifty real tasks with their accepted outcome, run when the instructions or the model change. Each incident adds one. | None. Every Work records its Task and its base commit. | A replay set from those records ([Plan](../../PLAN.md), step 14). |
| A review loop | Review passes with ranked findings. The author cannot approve. Findings feed the instructions. | The Coordinator reviews with signed comments. The Host never merges. | A `review` Workflow on another Account ([Plan](../../PLAN.md), step 13). |
| Gates | Approval belongs at the release gate, not inside the build. The agent acts up to that gate. | No approval inside a Work. A Coordinator merges into `dev`, and `main` moves at a commit whose Check passed. | Nothing new at the gate. A release is rehearsed first ([evidence map](../../.agents/project.md#evidence-map)). |
| The way back | Going back is the most rehearsed path. | `system update --to <commit>` goes back, and the host package tests it. | A rehearsal on a scratch home when the update path changed. |
| Closing the loop | Detection is deterministic. A breach invokes the agent, and what it finds comes back as a new intent. | No schedule and no report. | Statistics first, then a declared Schedule that submits a Task ([Plan](../../PLAN.md), steps 14 and 17). |

**Not taken.** Managed settings for a fleet of engineers, a responder in a chat
channel, and the split between product owner, technical lead and release manager
answer an organization System does not have: it has one Operator and the
Coordinators that act for them.

**What would change this.** A measured period in which the independent review
finds nothing the Check and the Worker's own Preflight had not found would say the
review costs more than it returns. A replay set that never tells two sets of
instructions apart would say the same of the replays.
