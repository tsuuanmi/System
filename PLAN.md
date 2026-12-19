# Plan

These are proposed checkpoints, not shipped features or release commitments. Keep a
record of what worked, what failed, and which gaps actually require System.

`dev` is the integration branch and every pull request targets it; `main` is the
release branch. A step below is carried by Tasks. Each Work that changes the
repository has its own pull request to `dev`, squash-merged when its acceptance
criteria are met and the check passed, so `dev` stays releasable after every merge
([ADR-0010](docs/decisions/ADR-0010-task-and-pull-request.md)).

## First steps

| Step | Exit evidence |
| --- | --- |
| 1. PR #1: the design documents, with the decisions in [ADR-0001](docs/decisions/ADR-0001-control-plane-boundaries.md) and [ADR-0009](docs/decisions/ADR-0009-development-phase.md) | The documentation check passes and the pull request is merged into `dev`. |
| 2. PR #2, on top of PR #1: the agent files (`AGENTS.md`, `CLAUDE.md`, `.agents/`), the [setup guide](docs/operations/setup.md) and the workspace skeleton (manifests, pins, and patches re-evaluated against the current DSH) | An empty Host is installed and booted by following the guide. |
| 3. PR #3, on top of PR #2: the thinnest end-to-end slice; each package it touches gets its README with its code | Claude Code calls through MCP and the Host admits one `development` Work. One Claude Code Worker makes a small change with a test in a worktree. The single Check runs on the exact candidate; a failure blocks integration. The caller reopens the Work by ID. |
| 4. Accounts, capabilities and routing, with Claude Code first | A Worker runs on an Account that is not the operator's main login. A step goes to a Worker that has its capability and quota left, and an Attempt that meets a quota limit continues on another Account without the Work being submitted again. |
| 5. Workflows as files | Each Workflow is a YAML file checked against one schema, and it carries what it says of each step. |
| 6. The Host as a service, installed in its home and released from `main` | The Host runs in the background from an install in the Host home, so a checkout can be on any branch without changing what the Host runs. An update switches only to a release that boots with the operator's settings, waits for unfinished Works, and goes back by itself when the Host does not come up. The Host that carries this repository's Works runs a release of `main`. |
| 7. A second Runtime: Codex | A Codex Account carries one Work end to end, and a step is routed to it by its quota headroom. |
| 8. Projects and Memory | A Project is an approved workspace with a name. Its Memory reaches every Worker with the Task: the prompt of an Attempt shows the Memory as it was when the Work was admitted. |
| 9. Workflows that change no repository: `brainstorm` | A Workflow whose steps write texts runs without a repository, and a step reads the texts of the steps before it. |
| 10. The structured Task | A Task is an object that fits what its Workflow declares ([ADR-0010](docs/decisions/ADR-0010-task-and-pull-request.md)). The Host refuses one that does not fit and names what is missing. A Worker reports each acceptance criterion by its ID with its evidence, and its step is done only when every criterion is met. |
| 11. Two independent Works at once, as a trial | With `slots: 2` on the `work` row, two Works that share neither a repository nor a login run at the same time and a third waits for a slot. Works on one repository or one login still take their turn, and so do Checks. After a restart nothing is dispatched twice, and what an Attempt held is free only when that Attempt is confirmed stopped. The default stays one slot until a trial on two repositories and two Accounts has been measured. |
| 12. System carries its own Tasks | A Work that changed this repository gets its pull request from the Host: the candidate that passed its Check is pushed, and a draft pull request to `dev` is opened from the Task and the evidence. A repair Task adds its commit to the pull request of the Work it repairs. `dev` takes only a pull request whose check passed and whose conversations are resolved. A Worker gets System's MCP tools with the first operation it needs, and never the one that submits a Work. The Work's result is recorded before the pull request is tried: a push or a pull request that fails leaves the Work as it ended, with the reason none was opened. What the Host says of a pull request it reads from the git host, and trying again is one command. A Worker runs the Check command itself before it reports, as a Preflight; the Host still runs the Check on the exact candidate. |
| 13. An independent review of every pull request | A `review` Workflow changes no repository: a Worker on another Account than the one that wrote the change reads the pull request against its Task and posts one signed comment. The comment says of each acceptance criterion whether its evidence holds, what the reviewer ran for real, and which tests the change deleted, skipped, loosened or isolated. Findings are ranked as important or minor; they inform the Coordinator, and neither merge nor block. A Host carries normal Work on a second slot only after this step. |
| 14. Statistics from Works and pull requests | Over a period: the [accepted outcomes](GLOSSARY.md) and their cost, the share of acceptance criteria met by the first Work, the pull requests merged without a repair, the repair Tasks per pull request, the time from a submitted Task to its merge, and the reasons Works failed, grouped. They are computed from the Work records and GitHub; nothing new is stored. [Operator acts](GLOSSARY.md) are counted by the Coordinator at each release until a record holds them. The same records give a replay set: recorded Tasks run again on their base commits, to rehearse a release, to compare when a Worker's instructions or model change, and as the matched tasks of checkpoint 3. A defect that escaped a review adds its Task to the set. |
| 15. `research`, built from sub-workflows | A `research` Work answers a question with a report Artifact and its sources. A Workflow can be used as a step of another, so a part such as `investigate` is written once and can also run alone. The report's citations are checked before it counts: each source it cites is opened and holds what the report says of it. Whether that check is the first [Verifier](GLOSSARY.md) is decided with this step. |
| 16. One set of skills for every Worker | Each Worker, whatever its Account or adapter, starts with the same skills and working rules. |
| 17. Scheduling | A timer submits a Task file through the command line, as any Coordinator does; the Host gets no scheduler. It passes the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added) before it is enabled. |
| 18. Qualify the remaining Worker adapters: Antigravity and browser | Configure each adapter with approved test access and demonstrate one end-to-end run before enabling it for normal Work. Optional adapters also pass the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added). |
| 19. Later pull requests: the `engineering` Workflow | It passes the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added) before it is enabled. |

Until the slice works, build System through direct coding-agent sessions. Do not depend on System to carry its own work before the end-to-end path is proven.

## Checkpoints

| Checkpoint | Exit evidence |
| --- | --- |
| 1. Complete one delegated run | A caller submits a small repository task through MCP. Closing and reopening the caller retrieves the same Work ID, wait state, Artifact and the result of the single Check on the exact change, without submitting it twice. The passing Check gates integration on that candidate only. If recorded as a Verdict, it covers only the exact Check subject and criteria. Show the broader Work outcome as unverified unless a Verifier separately evaluates it. Step 3 reaches this checkpoint. |
| 2. Recover and replace | Interrupt an Attempt and restart the Host. Recover the same Work with its recorded state; resume using an authorized substitute where allowed. Before enabling external effects, demonstrate that an external change whose outcome is unknown is not repeated. |
| 3. Measure the benefit | Compare System with the best existing whole-task path on equivalent tasks and criteria. Report accepted outcomes, operator time and interventions, recovery, latency and total cost. Proceed only when the benefit is observable. |
| 4. Qualify bounded follow-up | On approved, read-only evidence, propose a next question or explicitly stop. Compare with ordinary review at the same budget; record accepted findings, redundant proposals and operator time. This does not authorize starting another Work. |

The steps above run in the Development phase. The events that enable
`verifiers`, the full set of Checks and `sandbox` are in
[Component Boundaries](docs/architecture/component-boundaries.md#profile-and-the-development-phase); `verifiers` is
enabled before checkpoint 3.

## Candidate follow-ups

These are proposals from the [T3 Code](docs/research/RES-0008-t3-code.md),
[Orca](docs/research/RES-0009-orca.md) and
[Claude](docs/research/RES-0011-claude.md) comparisons, not released features or
new admission rules. Reuse the existing caller contract and fixture suite.

| Priority | Small change or decision | Exit evidence |
| --- | --- | --- |
| 1. Read and retry | Separate diagnostics from execution; harden Work receipt lookup before resolving a mutable Git ref. | Health checks do not mutate Work. A retry with the same key and request reads the original Work and base without dispatch; a different request is refused. |
| 2. Recover and release | Reconcile an interrupted Attempt before reusing its execution slot. Qualify controlled update and rollback separately. | Two restarts keep the same Work and evidence without repeating uncertain execution. A disposable release trial verifies the serving PID and root after switch and rollback. |
| 3. Reopen from a caller | Extend the current Work read, not the thread model. Try a Claude local Project thread before considering a remote connector or a separate Host transport. | A fresh caller reads the same current evidence or explicit missing data. Test non-advancing Artifact pages, exact checked subject, authority and environment support independently. |

## Measures

The two measures and the baseline to beat are in the
[Purpose](docs/requirements/purpose.md#success-measures). Collect timing, costs and operator actions from the first run. Compare verified
outcomes only after `verifiers` is enabled.

Use the [Purpose](docs/requirements/purpose.md) to judge priorities and
[Stable release qualification](docs/requirements/stability.md) before making broader claims.
