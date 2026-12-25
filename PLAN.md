# Plan

The open steps and checkpoints: proposals, not shipped features or release commitments.
Keep a record of what worked, what failed, and which gaps actually require System.

System carries new changes to itself as Works. The [`orchestration`](.agents/skills/orchestration/SKILL.md#2-choose-who-does-it) skill says what stays by hand.

## Open steps

Steps keep their numbers. A number up to 20 that is not listed is finished; of 12 and 14 only what is listed is open.

| Step | Exit evidence |
| --- | --- |
| 12. System's MCP tools for a Worker | A Worker gets System's MCP tools with the first operation it needs, and never the one that submits a Work ([ADR-0010](docs/decisions/ADR-0010-task-and-pull-request.md#who-acts)). |
| 14. A record of Operator acts | [Operator acts](GLOSSARY.md) are counted by the Coordinator at each release until a record holds them. |
| 16. One set of skills for every Worker | Each Worker, whatever its Account or adapter, starts with the same skills and working rules. |
| 18. Qualify the remaining Workers: Antigravity and website Workers | Qualify website Workers by [what was seen of them](docs/research/RES-0013-website-workers.md), the [ChatGPT condition](docs/research/RES-0013-website-workers.md#chatgpt) included, under [ADR-0006](docs/decisions/ADR-0006-replaceable-worker-runtimes.md). Antigravity remains a candidate. Configure each adapter with approved test access and demonstrate one end-to-end run before enabling it for normal Work. Optional adapters also pass the conditions in [Packages](packages/README.md#before-a-deferred-part-is-added). |
| 19. The [`engineering`](packages/work/README.md#engineering) Workflow | Built, and enabled on no Host until an operator gives an Account its [capability](docs/operations/setup.md#let-an-account-explain-an-engineering-result). A Work on the first real case, the Schedules of a Host, gives every limit a result from the running Host and from injected faults. |
| 20. The release candidate of 1 January 2027 | Its [scope record](docs/research/RES-0019-release-candidate-2027-01-03.md) has every field marked "not recorded" filled when the window starts; the results it marks "to come" may still be open then. Afterwards they are there, and the operator accepts or refuses a result that names the exact commit. Its 7 days for the [stable level](docs/requirements/stability.md#two-levels) begin with the window. |

## Checkpoints

| Checkpoint | Exit evidence |
| --- | --- |
| 1. Complete one delegated run | Reached. |
| 2. Recover and replace | Reached on 2026-12-20 by runs on a real Host: after a kill or an orderly stop under a running Attempt, the restarted Host continued the same Work with another Account and opened one pull request. Killed after the git host created a pull request but before reading the answer, it found that one and opened no second. The statement came with [pull request 44](https://github.com/tsuuanmi/System/pull/44), commit `cc27a9b1`; the Works of those runs and the pull requests they opened are not recorded. |
| 3. Measure the benefit | Follow the [comparison protocol](.agents/replay/README.md#measure-the-benefit). Proceed only when the benefit is observable. |
| 4. Qualify bounded follow-up | On approved, read-only evidence, propose a next question or explicitly stop. Compare with ordinary review at the same budget; record accepted findings, redundant proposals and operator time. This does not authorize starting another Work. |

The events that enable the sandbox and the full set of Checks are in
[Component Boundaries](docs/architecture/component-boundaries.md#profile-and-the-development-phase).

Judge priorities by the [Purpose](docs/requirements/purpose.md) and its
[measures](docs/requirements/purpose.md#success-measures), and meet
[Stable release qualification](docs/requirements/stability.md) before making broader claims.
