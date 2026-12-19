# Plan

These are proposed checkpoints, not shipped features or release commitments. Keep a
record of what worked, what failed, and which gaps actually require System.

`dev` is the integration branch and every pull request targets it; `main` is the
release branch.

## First steps

| Step | Exit evidence |
| --- | --- |
| 1. PR #1: the design documents, with the decisions in [ADR-0001](docs/decisions/ADR-0001-control-plane-boundaries.md) and [ADR-0009](docs/decisions/ADR-0009-development-phase.md) | The documentation check passes and the pull request is merged into `dev`. |
| 2. PR #2, on top of PR #1: `AGENTS.md`, the environment setup guide and the workspace skeleton (manifests, pins, and patches re-evaluated against the current DSH) | An empty Host is installed and booted by following the guide. |
| 3. PR #3, on top of PR #2: the thinnest end-to-end slice; each package it touches gets its README with its code | Claude Code calls through MCP, the Host creates one Work, a Claude Code Worker changes the repository in a worktree, the one Check runs, and the result is reopened by Work ID. First task: a small change with a test in this repository. |
| 4. Port the v1 Accounts to the new Profile: Claude Code first, then Codex, Antigravity and the browser Accounts | Each port is proven by one end-to-end run. |
| 5. System carries its own Items | This repository's Items are carried by Works on the Host instead of direct sessions. |
| 6. Later pull requests: Codex, the `research` and `engineering` Workflows, schedules and browser Workers | Each passes the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added) before it is enabled. |

Until the slice works, direct coding-agent sessions build System. System v1 is
switched off and is a source for ports only.

## Checkpoints

| Checkpoint | Exit evidence |
| --- | --- |
| 1. Complete one delegated run | A caller submits a small repository task through MCP. Closing and reopening the caller retrieves the same Work ID, wait state, Artifact and the result of the single Check on the exact change, without submitting it twice. A Verdict exists only for what was checked. Step 3 reaches it. |
| 2. Recover and replace | Interrupt an Attempt and restart the Host. Recover the same Work with its recorded state; resume using an authorized substitute where allowed. Demonstrate that an external change whose outcome is unknown is not repeated. |
| 3. Measure the benefit | Compare System with the best existing whole-task path on equivalent tasks and criteria. Report accepted outcomes, operator time and interventions, recovery, latency and total cost. Proceed only when the benefit is observable. |
| 4. Qualify bounded follow-up | On approved, read-only evidence, propose a next question or explicitly stop. Compare with ordinary review at the same budget; record accepted findings, redundant proposals and operator time. This does not authorize starting another Work. |

The steps above run in the Development phase. The events that enable
`verifiers`, the full set of Checks and `sandbox` are in
[Component Boundaries](docs/architecture/component-boundaries.md#profile-and-the-development-phase); `verifiers` is
enabled before checkpoint 3.

## Measures

The two measures and the baseline to beat are in the
[Purpose](docs/requirements/purpose.md#success-measures). The comparison starts when
`verifiers` is enabled, because before that there is no Verdict to count.

Use the [Purpose](docs/requirements/purpose.md) to judge priorities and
[Stable release qualification](docs/requirements/stability.md) before making broader claims.
