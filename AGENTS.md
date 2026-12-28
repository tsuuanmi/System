# Agent instructions

System is a durable work control plane built on DSH and Cordis. It is in its
[Development phase](docs/architecture/development-phase.md):
one Check gates a merge, and System carries new changes to itself as Works
([Plan](PLAN.md); [what stays by hand](.agents/skills/orchestration/SKILL.md#2-choose-who-does-it)).

## Read first

1. [README.md](README.md), then the [documentation router](docs/README.md). [GLOSSARY.md](GLOSSARY.md) is the vocabulary: use its terms in code, tests and documents.
2. Before you change source: the README of its package, whole. It says how the package works, what must stay true and which file and test hold what. Then `python3 scripts/docs.py trace <file>`, which names the page that describes the file, then the implementation and its tests. Distinguish verified implementation from design intent.
3. Before you change a document: [Write documents](docs/governance/documentation.md), the format of a README and of a page. `trace` names the pages related to one.
4. Coordinating the work, or taking it over from another session: the [coordinator notes](#coordinator-notes).

## Work in the workspace

- Reach a Host through its MCP tools. The command line offers the same operations: use it when the MCP server is not connected ([mcp](packages/mcp/README.md)).
- Commands, where tests live and what proves a claim: [.agents/project.md](.agents/project.md). A new machine: the [setup guide](docs/operations/setup.md). Which skill fits a task: [.agents/README.md](.agents/README.md).
- The standard processes each follow a skill in `.agents/skills`: [`development`](.agents/skills/development/SKILL.md) for a change from the first read to its pull request, [`test`](.agents/skills/test/SKILL.md) for each test, [`docs`](.agents/skills/docs/SKILL.md) for a document, [`research`](.agents/skills/research/SKILL.md) for a question answered from sources and for Schedules and their Questions, [`orchestration`](.agents/skills/orchestration/SKILL.md) for coordinating Works, [`release`](.agents/skills/release/SKILL.md) for releasing and updating the Host. Reaching another machine ([Add another machine](docs/operations/add-a-machine.md)) and signing in an Account ([Sign in an Account](docs/operations/sign-in-an-account.md)) follow a document. Read the skill or document before starting the process.
- **The Check** is `pnpm check`: the documentation check, the typecheck, then the tests ([the full set](docs/architecture/development-phase.md#the-full-set-of-checks), and [fewer for documents alone](docs/architecture/development-phase.md#tests-of-documents)). It is the one gate on a pull request to `dev`. In a Work the Host runs it on the exact result, and the Worker runs only what its change can affect; a session that pushes without a Work runs it before the push, or has a green CI run before the merge ([which checks to run](.agents/skills/development/SKILL.md#4-fast-checks-then-the-check)). CI divides it over jobs that run at once, one of which also runs `pnpm host check`; its required job, `check`, succeeds only when all of them did ([workflow](.github/workflows/check.yml)).
- A change of behaviour starts with a test seen red for the predicted reason. A test of the Host boots a real one in a temporary home, with `SYSTEM_HOME` set by the test.
- **Lean.** Write only the tests a change needs: each is the one test that goes red for some way the behaviour can break, right and enough. Extend an existing test before adding one. Delete, in the same change, a test that repeats another and any file or logic nothing uses. The method is [`lean.md`](.agents/skills/test/lean.md) of the `test` skill.
- **Your report.** A reviewer reads your change and tries a test only for a named doubt or for the rule that matters most, so the proof that a test can fail is yours. Give in the evidence of each criterion its rows of the finished [table of cases](.agents/skills/test/SKILL.md#2-list-the-cases-pick-a-slice-and-its-seam) and, for documents, [what the `docs` skill asks](.agents/skills/docs/SKILL.md#2-write); keep the summary to a few sentences. Say which tests you ran.
- **Scope.** A Task names what is out of scope. Leave that alone even where it looks wrong, and say what you noticed.
- DSH is used as a library of plugins on Cordis, not as an application. Facts about DSH, Cordis or a plugin's shape come from the installed version, as [DSH and Cordis](docs/architecture/dsh-and-cordis.md) says, not from memory.
- Sources are TypeScript that Node runs directly: erasable syntax only, relative imports with the `.ts` extension, no build output.
- A stack version is chosen once, in the catalog of `pnpm-workspace.yaml`; a `package.json` says `catalog:`. A new dependency with an install script gets an explicit `allowBuilds` answer, `false` unless the script is needed. The Host installs only the plugins its Profile (`packages/host/cordis.yml`) names: a row and its package are added together, and removed together.

## Coordinator notes

A session that coordinates (writes Tasks, submits Works, reads their results, merges and releases) reads the notes of
the Project System in `~/.system/projects/System/` first and writes them as the work moves.
[Keep a project's notes](docs/operations/coordinator-notes.md) says what each holds, when it is written and what none
may hold.

What a Coordinator makes for the operator to read, compare or use (a plan, a review, a research summary, a comparison, a release note, a view of the Works) is published first as a page the operator can open, made with whatever page tool the Coordinator has (in Claude Code, the Artifact tool, which makes a Claude Artifact), and the reply links it. A change to it is a new version of the same page, not a second page. Such a page is not a System Artifact ([glossary](GLOSSARY.md)), whatever its tool calls it: it records nothing for a Work, and the notes stay files. Without a page tool, answer in the reply.

Where an operator's answer is written, and how far it holds, is in [Record an operator's answer](docs/operations/work-and-clients.md#record-an-operators-answer).

A correction a Worker needed twice goes into this file, a skill or a document by a pull request
([Philosophy](docs/requirements/philosophy.md#add-on-evidence)).

## Reuse before building

Reuse, evaluate, integrate, build, replace, in that order ([Philosophy](docs/requirements/philosophy.md)).

For unfamiliar or complex features, research existing open-source projects on GitHub before implementing. Compare their approaches, architecture, licenses, and trade-offs. Choose the most suitable solution for the current project instead of reinventing the wheel.

What each package is built on is in the [package layout](docs/architecture/built-on.md). Code taken from another project keeps its source, revision and license ([ADR-0001](docs/decisions/ADR-0001-control-plane-boundaries.md)), and is proven with one end-to-end run through the real Host.

## Boundaries

- Development Work stays in this repository and in workspaces the operator approved as holding no sensitive data ([ADR-0009](docs/decisions/ADR-0009-development-phase.md)).
- Account tokens and login files are secrets: name them, and never print or copy them.
- Everything System stores is in the Host home, `~/.system` ([host](packages/host/docs/host-home.md)). The Host that carries Works runs from the install there, and only `system update` moves it ([setup guide](docs/operations/update.md)): never restart or update it to try a change. Anything you boot to try or test gets its own `SYSTEM_HOME`. Leave `~/.dsh` alone: it is DSH's default home, not System's.
- `dev` is the integration branch and every pull request targets it. A Work that changes the repository has one pull request to `dev`: one comment there names its reviews, and it is squash-merged by a Coordinator, by the [merge program](packages/merge/README.md) when it needs no question, or, on the operator's approval, by the [command of `ui`](packages/ui/docs/merge-command.md) ([ADR-0010](docs/decisions/ADR-0010-task-and-pull-request.md), [the steps](docs/operations/work-and-clients.md#from-a-work-to-dev)). `main` is the release branch: it moves by a merge of `dev` at a commit whose Check passed and that was [rehearsed](.agents/project.md#evidence-map), made by the operator or the coordinating session, and the Host follows it with `system update`.

Branches made by a person or session use `<type>/<description>` without a Work ID, with type `feat`, `fix`, `docs`, `research`, `chore` or `release` and a description of 1–50 lowercase letters or digits separated by single hyphens or dots; `dev` and `main` are the only other names ([the Host's rule](packages/work/docs/how-a-work-moves.md#branch-names)).
An existing branch is not renamed, because renaming the head of an open pull request closes it.
A worktree made by hand is beside the checkout, named `<repository>-<branch with each slash written as a hyphen>`, for example `System-feat-workflow-uses-workflow`; an Attempt's worktree stays where the Runtime puts it, named by its Attempt ID so a later Host can find and settle it; a scratch worktree for a session's review stays in that session's scratch directory.

## Documents

Documents, code, comments and commit messages describe System as it is. Keep one canonical home per fact. Update it with behavior changes, link related docs, and add a new source file to the `covers` of the page that describes it. Research and proposals do not establish requirements. Add a documentation area or ID prefix only with real content. Report what was verified and what was not.

Before opening or updating a PR, run the checks that [The Check](#work-in-the-workspace) asks of you, and `python3 scripts/docs.py impact origin/dev`: it names each page whose source you changed. Correct that page or [say in a commit why it is still true](docs/governance/documentation.md#check-a-change), or as a Worker [in your report](.agents/skills/docs/SKILL.md#3-check); CI refuses the pull request otherwise.
