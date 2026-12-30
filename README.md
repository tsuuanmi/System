# System

Delegate a goal and its acceptance criteria. Come back to the result, the evidence behind it, and any decision still waiting for you.

**[Build less. Reuse more. Verify outcomes. Stay replaceable. Do not build the wheel.](docs/requirements/requirements.md)**

**Status: Development phase.** A Coordinator submits a Task through MCP or the command line. A Worker changes a worktree, the repository's one Check runs on the exact candidate, and the Host opens a draft pull request. Other [Workflows](packages/work/docs/workflows.md) carry text, such as research whose quotations are checked. System is not yet [stable](docs/requirements/requirements.md#a-stable-release): the sandbox is off by default, and [some controls](docs/architecture/development-phase.md) are not on.

**Install on a new Linux machine**, or as a trial on a Mac ([what it does](docs/operations/install.md#with-one-command)):
`curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash`

| Question | Document |
| --- | --- |
| What must a result and a release show? | [Requirements](docs/requirements/requirements.md) |
| Who may do what? | [Authority](docs/architecture/authority.md) |

[Documentation](docs/README.md) · [Packages](packages/README.md) · [Glossary](GLOSSARY.md) · [Contributor guide](AGENTS.md)
