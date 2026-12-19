# Plan

These are proposed checkpoints, not shipped features or release commitments. Keep a
record of what worked, what failed, and which gaps actually require System.

`dev` is the integration branch and every pull request targets it; `main` is the
release branch. Each step below is a milestone: one branch `m/<name>` and one draft
pull request, squash-merged into `dev` when its exit evidence is met
([ADR-0005](docs/decisions/ADR-0005-verified-integration-and-release.md#milestones-in-the-development-phase)).

## First steps

| Step | Exit evidence |
| --- | --- |
| 1. PR #1: the design documents, with the decisions in [ADR-0001](docs/decisions/ADR-0001-control-plane-boundaries.md) and [ADR-0009](docs/decisions/ADR-0009-development-phase.md) | The documentation check passes and the pull request is merged into `dev`. |
| 2. PR #2, on top of PR #1: the agent files (`AGENTS.md`, `CLAUDE.md`, `.agents/`), the [setup guide](docs/operations/setup.md) and the workspace skeleton (manifests, pins, and patches re-evaluated against the current DSH) | An empty Host is installed and booted by following the guide. |
| 3. PR #3, on top of PR #2: the thinnest end-to-end slice; each package it touches gets its README with its code | Claude Code calls through MCP and the Host admits one `development` Work. One Claude Code Worker makes a small change with a test in a worktree. The single Check runs on the exact candidate; a failure blocks integration. The caller reopens the Work by ID. |
| 4. Accounts, capabilities and routing, with Claude Code first | A Worker runs on an Account that is not the operator's main login. A step goes to a Worker that has its capability and quota left, and an Attempt that meets a quota limit continues on another Account without the Work being submitted again. |
| 5. Workflows as files: `development` and `research`, built from sub-workflows | Each Workflow is a YAML file checked against one schema, and it carries what it says of each step. A Workflow can be used as a step of another, so a part such as `investigate` is written once and can also run alone. A `research` Work answers a question with a report Artifact and its sources, without a change to a repository. |
| 6. One set of skills for every Worker | Each Worker, whatever its Account or adapter, starts with the same skills and working rules. |
| 7. Qualify the other Worker adapters: Codex, Antigravity and browser | Configure each adapter with approved test access and demonstrate one end-to-end run before enabling it for normal Work. Optional adapters also pass the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added). |
| 8. System carries its own Items | This repository's Items are carried by Works on the Host instead of direct sessions. |
| 9. Later pull requests: the `engineering` Workflow and scheduling | Each passes the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added) before it is enabled. |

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

## Measures

The two measures and the baseline to beat are in the
[Purpose](docs/requirements/purpose.md#success-measures). Collect timing, costs and operator actions from the first run. Compare verified
outcomes only after `verifiers` is enabled.

Use the [Purpose](docs/requirements/purpose.md) to judge priorities and
[Stable release qualification](docs/requirements/stability.md) before making broader claims.
