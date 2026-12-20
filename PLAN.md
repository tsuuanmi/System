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
| 3. PR #3, on top of PR #2: the thinnest end-to-end slice; each package it touches gets its README with its code | Claude Code calls through MCP and the Host admits one `development` Work. One Claude Code Worker makes a small change with a test in a worktree. The single Check runs on the exact candidate; a failure blocks integration. The Coordinator reopens the Work by ID. |
| 4. Accounts, capabilities and routing, with Claude Code first | A Worker runs on an Account that is not the operator's main login. A step goes to a Worker that has its capability and quota left, and an Attempt that meets a quota limit continues on another Account without the Work being submitted again. |
| 5. Workflows as files | Each Workflow is a YAML file checked against one schema, and it carries what it says of each step. |
| 6. The Host as a service, installed in its home and released from `main` | The Host runs in the background from an install in the Host home, so a checkout can be on any branch without changing what the Host runs. An update switches only to a release that boots with the operator's settings, waits for unfinished Works, and goes back by itself when the Host does not come up. The Host that carries this repository's Works runs a release of `main`. |
| 7. A second Runtime: Codex | A Codex Account carries one Work end to end, and a step is routed to it by its quota headroom. |
| 8. Projects and Memory | A Project is an approved workspace with a name. Its Memory reaches every Worker with the Task: the prompt of an Attempt shows the Memory as it was when the Work was admitted. |
| 9. Workflows that change no repository: `brainstorm` | A Workflow whose steps write texts runs without a repository, and a step reads the texts of the steps before it. |
| 10. The structured Task | A Task is an object that fits what its Workflow declares ([ADR-0010](docs/decisions/ADR-0010-task-and-pull-request.md)). The Host refuses one that does not fit and names what is missing. A Worker reports each acceptance criterion by its ID with its evidence, and its step is done only when every criterion is met. |
| 11. Many Works at once | The `work` row sets `slots` and `checks` to positive whole numbers, each defaulting to 1. Each Account sets `maxConcurrentAttempts`, inheriting its row's default of 1; Workers sharing a login share the smallest limit. Works of one repository run side by side in separate worktrees on their pinned bases, with separate branches; shared ref writes stay in the controller's lane. Checks take no Slot. After a restart, unconfirmed Attempts still count against their login, Slots or Check limit until confirmed stopped, and nothing is dispatched twice. |
| 12. System carries its own Tasks | A Work that changed this repository gets its pull request from the Host: the candidate that passed its Check is pushed, and a draft pull request to `dev` is opened from the Task and the evidence. A repair Task adds its commit to the pull request of the Work it repairs. `dev` takes only a pull request whose check passed and whose conversations are resolved. A Worker gets System's MCP tools with the first operation it needs, and never the one that submits a Work. The Work's result is recorded before the pull request is tried: a push or a pull request that fails leaves the Work as it ended, with the reason none was opened. A workspace explicitly names its remote and base; without them the branch stays local. What the Host says of a pull request it reads from GitHub through `gh`, and `work.publish` tries again without opening a second pull request. A Worker runs the Check command itself before it reports, as a Preflight; the Host still runs the Check on the exact candidate. |
| 13. An independent review of every pull request | A `review` Workflow changes no repository: a Worker on another Account than the one that wrote the change reads, in a worktree at the head the Host pinned, the pull request of a recorded Work against its Task, and the Host posts one signed comment. A Coordinator submits it. The comment says of each acceptance criterion whether its evidence holds, what the reviewer ran for real, and which tests the change deleted, skipped, loosened or isolated. Findings are ranked as important or minor; they inform the Coordinator, and neither merge nor block. A Host carries normal Work on a second slot only after this step. |
| 14. Statistics from Works and pull requests | Over a period: the [accepted outcomes](GLOSSARY.md) and their cost, the share of acceptance criteria met by the first Work, the pull requests merged without a repair, the repair Tasks per pull request, the time from a submitted Task to its merge, and the reasons Works failed, grouped. `system work report` gives them, computed from the Work records and GitHub; nothing new is stored. [Operator acts](GLOSSARY.md) are counted by the Coordinator at each release until a record holds them. A replay is a recorded Task run again on its base commit (`--replay <label>`): a Work that is never published and is counted apart, by label, in the report's `replays`. [The set](.agents/replay/README.md) holds the recorded Tasks, to rehearse a release, to compare when a Worker's instructions or model change, and as the matched tasks of checkpoint 3. A defect that escaped a review adds its Task to the set. |
| 15. Two kinds of research | Built: `research` version 5 holds two web-report lanes with citation notes, a synthesis and a citation gate: six steps declared directly. `investigate` version 3 reads repository files at a pinned commit in one report step, with capability `investigate.report`. The first [Verifier](GLOSSARY.md), the program in [`verification`](packages/verification/README.md#citation-workers), checks Markdown quotations followed by `Source:`. Each lane passes its report with a citation result block to synthesis; a final gate fails the Work for words absent from an opened page. The block binds the Verdict to the exact text's SHA-256 and criteria version. Sources that cannot be opened, missing sources and limits leave no Verdict unless a quotation is demonstrably absent. This checks that words occur on the page; entailment and the truth of the report's claim are not judged. |
| 16. One set of skills for every Worker | Each Worker, whatever its Account or adapter, starts with the same skills and working rules. |
| 17. Scheduling | Follows checkpoint 2, so recovery with a substitute is demonstrated before unattended submissions. A timer runs the [`schedule`](packages/schedule/README.md) client, which submits the next Task of a declared list as any Coordinator does; the Host gets no scheduler. Built, and enabled on no Host until an operator declares a schedule. It passes the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added) before it is enabled. |
| 18. Qualify the remaining Workers: Antigravity and website Workers | Follow the website qualification [Plan](docs/research/RES-0013-website-workers.md#plan), including its [ChatGPT steps](docs/research/RES-0013-website-workers.md#chatgpt), under [ADR-0006](docs/decisions/ADR-0006-replaceable-worker-runtimes.md). Antigravity remains a candidate. Configure each adapter with approved test access and demonstrate one end-to-end run before enabling it for normal Work. Optional adapters also pass the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added). |
| 19. Later pull requests: the `engineering` Workflow | It passes the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added) before it is enabled. |

Until the slice works, build System through direct coding-agent sessions. Do not depend on System to carry its own work before the end-to-end path is proven.

## Checkpoints

| Checkpoint | Exit evidence |
| --- | --- |
| 1. Complete one delegated run | A Coordinator submits a small repository task through an MCP client. Closing and reopening the client retrieves the same Work ID, wait state, Artifact and the result of the single Check on the exact change, without submitting it twice. The passing Check gates integration on that candidate only. If recorded as a Verdict, it covers only the exact Check subject and criteria. Show the broader Work outcome as unverified unless a Verifier separately evaluates it. Step 3 reaches this checkpoint. |
| 2. Recover and replace | Reached before step 17 (Scheduling). Interrupt an Attempt and restart the Host. Recover the same Work with its recorded state; resume using an authorized substitute where allowed. Before enabling external effects, demonstrate that an external change whose outcome is unknown is not repeated. The runs on a real Host on 2026-12-20 reach this checkpoint: after a kill or an orderly stop under a running Attempt, each restarted Host continued the same Work with another Account and opened one pull request, following the [recovery procedure](docs/operations/recovery-and-releases.md#recover-safely). Killed just after the git host created a pull request but before reading the answer, the Host found that pull request after restart and opened no second one. |
| 3. Measure the benefit | Compare System with the best existing whole-task path on equivalent tasks and criteria. Report accepted outcomes, operator time and interventions, recovery, latency and total cost. Proceed only when the benefit is observable. |
| 4. Qualify bounded follow-up | On approved, read-only evidence, propose a next question or explicitly stop. Compare with ordinary review at the same budget; record accepted findings, redundant proposals and operator time. This does not authorize starting another Work. |

The steps above run in the Development phase. The events that enable
`verifiers`, the full set of Checks and `sandbox` are in
[Component Boundaries](docs/architecture/component-boundaries.md#profile-and-the-development-phase); `verifiers` is
enabled for citation checks before checkpoint 3.

## Measures

The two measures and the baseline to beat are in the
[Purpose](docs/requirements/purpose.md#success-measures). Collect timing, costs and operator actions from the first run. Compare verified
outcomes only within the enabled Verifier's criteria; citation matching does not qualify broader outcomes.

Use the [Purpose](docs/requirements/purpose.md) to judge priorities and
[Stable release qualification](docs/requirements/stability.md) before making broader claims.
