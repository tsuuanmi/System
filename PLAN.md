# Plan

The open steps and checkpoints: proposals, not shipped features or commitments. System carries new changes to itself as Works; the [`orchestration`](.agents/skills/orchestration/SKILL.md#2-choose-who-does-it) skill says what stays by hand.

## Open steps

Steps keep their numbers. One that is not listed is finished.

| Step | Exit evidence |
| --- | --- |
| 12. System's MCP tools for a Worker | A Worker gets System's MCP tools with the first operation it needs, and never the one that submits a Work ([who acts](docs/architecture/work-and-pull-request.md#who-acts)) |
| 14. A record of Operator acts | [Operator acts](GLOSSARY.md) are counted by the Coordinator at each release until a record holds them |
| 16. One set of skills for every Worker | Each Worker, whatever its Account or adapter, starts with the same skills and working rules |
| 18. Qualify the remaining Workers | Each candidate adapter shows one end-to-end run with approved access before it takes normal Work, and meets the [conditions for a deferred part](packages/README.md#before-a-deferred-part-is-added). Website Workers by [what was seen of them](docs/research/RES-0018-free-research-websites.md) |
| 19. The [`engineering`](packages/work/docs/workflows.md#engineering) Workflow | Built. A Work on the first real case, the Schedules of a Host, gives every limit a result from the running Host and from injected faults |
| 20. The first release candidate | Its [scope record](docs/research/RES-0019-release-candidate-2027-01-03.md) has every open field filled when the window starts, and its results afterwards. The operator accepts or refuses a result that names the exact commit |

## Checkpoints

| Checkpoint | Exit evidence |
| --- | --- |
| 1. Complete one delegated run | Reached |
| 2. Recover and replace | Reached: after a kill or a stop, a restarted Host carried on the same Work with another Account and opened one pull request, also when it was killed between opening it and reading the answer |
| 3. Measure the benefit | The [comparison protocol](.agents/replay/README.md#measure-the-benefit) shows an observable benefit |
| 4. Qualify bounded follow-up | On approved, read-only evidence, propose a next question or stop. Compared with ordinary review at the same budget. It does not authorize starting another Work |

Judge priorities by the [Purpose](docs/requirements/purpose.md#success-measures), and meet [Stable release qualification](docs/requirements/stability.md) before broader claims.
