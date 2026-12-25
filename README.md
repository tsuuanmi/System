# System

Delegate a goal and its acceptance criteria. Come back to the result, the evidence behind it, and any decision still waiting for you.

System is designed to keep long-running work independent of the chat, device, or worker that started it. That is the advantage it aims to earn: reliable, reviewable outcomes with fewer operator interventions, without locking work to one provider.

**[Build less. Reuse more. Verify outcomes. Stay replaceable. Do not build the wheel.](docs/requirements/philosophy.md)**

**Product status:** Development phase. A Coordinator submits a Task through MCP or the command line; a Claude Code or Codex Worker changes a worktree, the repository's one Check runs on the exact candidate, and the Host opens a draft pull request where the workspace names one ([setup](docs/operations/setup.md)). Other [Workflows](packages/work/README.md#workflows) carry text, such as research whose quotations a [Verifier](packages/verification/README.md#citation-workers) checks. Two controls a [stable release](docs/requirements/stability.md) needs and building System does not need yet are turned off, not removed: the sandbox of the Workers' commands and of the Check (the `sandbox` settings of their rows, not the DSH `sandbox` row), and the full set of Checks. Operator Approval is off too; a stable release does not need it. [When each is turned on](docs/architecture/component-boundaries.md#profile-and-the-development-phase).

**Install on a new Linux machine** ([what it does](docs/operations/setup.md#install-with-one-command)):
`curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash`

## Start here

| Question | Document |
| --- | --- |
| What should delegation feel like? | [Vision](docs/requirements/vision.md) |
| What must System deliver? | [Purpose](docs/requirements/purpose.md) |
| How does System decide what to build? | [Philosophy](docs/requirements/philosophy.md) |
| What does System own, and what does it reuse? | [Architecture](docs/architecture/README.md) |
| What is still open? | [Plan](PLAN.md) |

[Documentation](docs/README.md) · [Package index](packages/README.md) · [Glossary](GLOSSARY.md) · [Contributor guide](AGENTS.md)
