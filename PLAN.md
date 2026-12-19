# Plan

These are proposed checkpoints, not shipped features or release commitments. Start with one bounded Development task and existing tools. Keep a record of what worked, what failed, and which gaps actually require System.

| Checkpoint | Exit evidence |
| --- | --- |
| 1. Complete one delegated run | A caller submits a small repository task through MCP. Closing and reopening the caller retrieves the same Work ID, wait state, Artifact and exact-subject Verdict without submitting it twice. |
| 2. Recover and replace | Interrupt an Attempt and restart the Host. Recover the same Work with its recorded state; resume using an authorized substitute where allowed. Demonstrate that an external change whose outcome is unknown is not repeated. |
| 3. Measure the benefit | Compare System with the best existing whole-task path on equivalent tasks and criteria. Report accepted outcomes, operator time and interventions, recovery, latency and total cost. Proceed only when the benefit is observable. |
| 4. Qualify bounded follow-up | On approved, read-only evidence, propose a next question or explicitly stop. Compare with ordinary review at the same budget; record accepted findings, redundant proposals and operator time. This does not authorize starting another Work. |

Use the [Purpose](docs/requirements/purpose.md) to judge priorities and
[Stable release qualification](docs/requirements/stability.md) before making broader claims.
