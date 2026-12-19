# System

Delegate a goal and its acceptance criteria. Come back to the result, the evidence behind it, and any decision still waiting for you.

System is designed to keep long-running work independent of the chat, device, or worker that started it. That is the advantage it aims to earn: reliable, reviewable outcomes with fewer operator interventions, without locking work to one provider.

**[Build less. Reuse more. Verify outcomes. Stay replaceable. Do not build the wheel.](docs/requirements/philosophy.md)**

**Product status:** Development phase. A Linux Host carries a `development` Work
through a local Claude Code or configured Codex Worker, runs the repository Check
on the exact candidate, and lets the caller reopen the Work by ID. It also carries
a `brainstorm` Work whose output is text, without changing a repository.
See [Task and Work](docs/architecture/current-stack.md#task-workflow-and-work)
and the [controls deferred in this phase](docs/architecture/component-boundaries.md#profile-and-the-development-phase).

## Start here

| Question | Document |
| --- | --- |
| What should delegation feel like? | [Vision](docs/requirements/vision.md) |
| What must System deliver? | [Purpose](docs/requirements/purpose.md) |
| How does System decide what to build? | [Philosophy](docs/requirements/philosophy.md) |
| What does System run and reuse today? | [Current architecture](docs/architecture/current-stack.md) |
| How is the control plane organized? | [Architecture](docs/architecture/README.md) |
| What should we prove first? | [Plan](PLAN.md) |

[Documentation](docs/README.md) · [Package index](packages/README.md) · [Glossary](GLOSSARY.md) · [Contributor guide](AGENTS.md)
