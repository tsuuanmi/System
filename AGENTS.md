# Agent instructions

System is a durable work control plane built on DSH and Cordis. It is in its
[Development phase](docs/architecture/component-boundaries.md#profile-and-the-development-phase):
one Check gates a merge, and direct sessions build System until it can carry its
own Work ([Plan](PLAN.md)).

## Read first

1. [README.md](README.md), then the [documentation router](docs/README.md). [GLOSSARY.md](GLOSSARY.md) is the vocabulary: use its terms in code, tests and documents.
2. The [local profile](docs/governance/documentation.md) and the governing document of what you change; `python3 scripts/docs.py trace <path-or-ID>` finds the connected docs.
3. For source: the package's README, the implementation and its tests. Distinguish verified implementation from design intent.
4. Taking the work over from another session: in the Host home, `~/.system/projects/System/`, the project's `HANDOFF.md` (the work in progress), `coordinator.md` (facts that stay true for whoever coordinates) and `memory.md` (the Memory: what the Host gives every Worker with its Task, so keep it to what a Worker needs). Rewrite the handoff before you stop.

## Work in the workspace

- Reach a Host through its MCP tools. The command line offers the same operations: use it when the MCP server is not connected ([mcp](packages/mcp/README.md)).
- Commands, where tests live and what proves a claim: [.agents/project.md](.agents/project.md). A new machine: the [setup guide](docs/operations/setup.md). Which skill fits a task: [.agents/README.md](.agents/README.md).
- **The Check** is `pnpm check`: typecheck, then every test. It is the one gate on a pull request to `dev`, so run it before every push.
- A change of behaviour starts with a test seen red for the predicted reason. A test of the Host boots a real one in a temporary home, with `SYSTEM_HOME` set by the test.
- **Lean.** Write only the tests a change needs: each is the one test that goes red for some way the behaviour can break, right and enough. Extend an existing test before adding one. Delete, in the same change, a test that repeats another and any file or logic nothing uses. The method is the [`lean` skill](.agents/skills/lean/SKILL.md).
- DSH is used as a library of plugins on Cordis, not as an application. Facts about DSH, Cordis or a plugin's shape come from the installed version through the `dsh-doc` skill, not from memory.
- Sources are TypeScript that Node runs directly: erasable syntax only, relative imports with the `.ts` extension, no build output.
- A stack version is chosen once, in the catalog of `pnpm-workspace.yaml`; a `package.json` says `catalog:`. A new dependency with an install script gets an explicit `allowBuilds` answer, `false` unless the script is needed. The Host installs only the plugins its Profile (`packages/host/cordis.yml`) names: a row and its package are added together, and removed together.

## Reuse before building

Reuse, evaluate, integrate, build, replace, in that order ([Philosophy](docs/requirements/philosophy.md)).

For unfamiliar or complex features, research existing open-source projects on GitHub before implementing. Compare their approaches, architecture, licenses, and trade-offs. Choose the most suitable solution for the current project instead of reinventing the wheel.

What each package is built on is in the [package layout](packages/README.md#built-on). Code taken from another project keeps its source, revision and license ([ADR-0001](docs/decisions/ADR-0001-control-plane-boundaries.md)), and is proven with one end-to-end run through the real Host.

## Boundaries

- Development Work stays in this repository and in workspaces the operator approved as holding no sensitive data ([ADR-0009](docs/decisions/ADR-0009-development-phase.md)).
- Everything System stores is in the Host home, `~/.system` ([host](packages/host/README.md#the-host-home)). The Host that carries Works runs from the install there, and only `system update` moves it ([setup guide](docs/operations/setup.md#update-and-go-back)): never restart or update it to try a change. Anything you boot to try or test gets its own `SYSTEM_HOME`. Leave `~/.dsh` alone: it is DSH's default home, not System's.
- `dev` is the integration branch and every pull request targets it. A step of the [Plan](PLAN.md) is one branch `m/<name>` with one draft pull request, squash-merged into `dev` when its exit evidence is met ([ADR-0005](docs/decisions/ADR-0005-verified-integration-and-release.md#milestones-in-the-development-phase)). `main` is the release branch: it moves by a merge of `dev` at a commit whose Check passed, made by the operator or the coordinating session, and the Host follows it with `system update`.

## Documents

Keep one canonical home per fact. Update it with behavior changes, link related docs, and never hand-edit generated blocks. Research and proposals do not establish requirements. Add a documentation area or ID prefix only with real content. Report what was verified and what was not.

Before opening or updating a PR, run the Check and the documentation checks in the [bootstrap guide](docs/governance/bootstrap.md#check-a-change).
