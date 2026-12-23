# System

Delegate a goal and its acceptance criteria. Come back to the result, the evidence behind it, and any decision still waiting for you.

System is designed to keep long-running work independent of the chat, device, or worker that started it. That is the advantage it aims to earn: reliable, reviewable outcomes with fewer operator interventions, without locking work to one provider.

**[Build less. Reuse more. Verify outcomes. Stay replaceable. Do not build the wheel.](docs/requirements/philosophy.md)**

**Product status:** Development phase. A Host run from a checkout carries one `development` Work end to end ([setup](docs/operations/setup.md)): a Coordinator submits a Task through MCP or the command line, one Claude Code Worker changes a worktree, the repository's single Check runs on the exact candidate, and the Coordinator reopens the Work by its ID. It also carries text Works including `brainstorm`, `investigate`, `research`, `attest`, `sort` and `engineering`; research quotations are checked by the first [Verifier](packages/verification/README.md#citation-workers). The controls a stable release needs and building System does not need yet (the full set of Checks, operator Approval, the sandbox) are turned off, not removed; each has the [event that turns it on](docs/architecture/component-boundaries.md#profile-and-the-development-phase).

**Install on a new Linux machine** ([what it does](docs/operations/setup.md#install-with-one-command)):
`curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash`

## Start here

| Question | Document |
| --- | --- |
| What should delegation feel like? | [Vision](docs/requirements/vision.md) |
| What must System deliver? | [Purpose](docs/requirements/purpose.md) |
| How does System decide what to build? | [Philosophy](docs/requirements/philosophy.md) |
| What does System own, and what does it reuse? | [Architecture](docs/architecture/README.md) |
| What should we prove first? | [Plan](PLAN.md) |

[Documentation](docs/README.md) · [Package index](packages/README.md) · [Glossary](GLOSSARY.md) · [Contributor guide](AGENTS.md)
