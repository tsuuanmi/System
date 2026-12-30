# Agent instructions

System is a durable work control plane. It is in its [Development phase](docs/architecture/development-phase.md): one Check gates a merge, and System carries new changes to itself as Works ([what stays by hand](.agents/skills/orchestration/SKILL.md#2-choose-who-does-it)).

## Read first

1. [README.md](README.md), then the [documentation router](docs/README.md). [GLOSSARY.md](GLOSSARY.md) is the vocabulary of code, tests and documents.
2. Before you change source: the README of its package, whole. Then `python3 scripts/docs.py trace <file>`, which names the page that describes the file, then the code and its tests. Tell what is implemented from what is intended.
3. Before you change a document: [Write documents](docs/governance/documentation.md).
4. Coordinating the work, or taking it over: the [coordinator notes](#coordinator-notes).

## Work in the workspace

- Reach a Host through its MCP tools, or the command line, which offers the same operations ([mcp](packages/mcp/README.md)).
- Commands, where tests live and what proves a claim: [.agents/project.md](.agents/project.md). A new machine: [Install the Host](docs/operations/install.md).
- Each standard process follows a skill in `.agents/skills`, read before you start: [`development`](.agents/skills/development/SKILL.md) for a change, [`test`](.agents/skills/test/SKILL.md) for each test, [`docs`](.agents/skills/docs/SKILL.md) for a document, [`research`](.agents/skills/research/SKILL.md) for a question answered from sources and for Schedules, [`orchestration`](.agents/skills/orchestration/SKILL.md) for coordinating Works, [`frontend-design`](.agents/skills/frontend-design/SKILL.md) for what a person sees of the dashboard, [`release`](.agents/skills/release/SKILL.md) for releasing and updating the Host. Two follow a document: [another machine](docs/operations/add-a-machine.md) and [signing in an Account](docs/operations/add-an-account.md).
- **The Check** is `pnpm check`: the documentation check, the lint, the typecheck, then the tests ([the full set](docs/architecture/development-phase.md#the-full-set-of-checks), and [fewer for documents alone](docs/architecture/development-phase.md#tests-of-documents)). It is the one gate on a pull request to `dev`. In a Work the Host runs it on the exact result, and the Worker runs only what its change can affect. A session that pushes without a Work runs it before the push, or has a green CI run before the merge ([which checks to run](.agents/skills/development/SKILL.md#2-fast-checks-then-the-check)). CI divides it over jobs; its required job, `check`, succeeds only when all of them did ([workflow](.github/workflows/check.yml)).
- **Test first.** A change of behaviour starts with a test seen red for the predicted reason. A test of the Host boots a real one in a temporary home, with `SYSTEM_HOME` set by the test.
- **Lean.** Write only the tests a change needs: each is the one test that goes red for some way the behaviour can break. Extend a test before adding one. Delete in the same change a test that repeats another, and any file or logic nothing uses ([method](.agents/skills/test/SKILL.md#delete-the-surplus)).
- **Your report.** The proof that a test can fail is yours: give in the evidence of each criterion its rows of the finished [table of cases](.agents/skills/test/SKILL.md#2-list-the-cases-pick-a-slice-and-its-seam) and, for documents, [what the `docs` skill asks](.agents/skills/docs/SKILL.md#2-write). Keep the summary to a few sentences. Say which tests you ran.
- **Scope.** Leave alone what a Task names as out of scope, even where it looks wrong, and say what you noticed.
- Facts about the framework come from the installed version, never from memory ([how](docs/architecture/dsh-and-cordis.md)).
- Sources are TypeScript that Node runs directly: erasable syntax only, relative imports with the `.ts` extension, no build output.
- A stack version is chosen once, in the catalog of `pnpm-workspace.yaml`; a `package.json` says `catalog:`. A new dependency with an install script gets an explicit `allowBuilds` answer, `false` unless the script is needed. A row of the Profile (`packages/host/cordis.yml`) and its package are added together, and removed together.

## Coordinator notes

A session that coordinates reads the notes of the Project in `~/.system/projects/<name>/` first, and writes them as the work moves ([Keep a project's notes](docs/operations/coordinator-notes.md)). Where an operator's answer is written, and how far it holds: [Record an operator's answer](docs/operations/work-and-clients.md#record-an-operators-answer).

What a Coordinator makes for the operator to read, compare or use is published as a page the operator can open, with whatever page tool it has, and the reply links it. A change is a new version of the same page. Such a page records nothing for a Work, and the notes stay files. Without a page tool, answer in the reply.

A correction a Worker needed twice goes into this file, a skill or a document by a pull request ([Philosophy](docs/requirements/philosophy.md#add-on-evidence)).

## Reuse before building

Reuse, evaluate, integrate, build, replace, in that order ([Philosophy](docs/requirements/philosophy.md#reuse-order)). For an unfamiliar or complex feature, research existing open-source projects first, and compare approach, architecture, license and trade-offs. Code taken from another project keeps its source, revision and license ([built on](packages/README.md)), and is proven with one end-to-end run through the real Host.

## Boundaries

- Development Work stays in this repository and in workspaces the operator approved as holding no sensitive data ([why](docs/architecture/development-phase.md#what-is-on-and-off)).
- Account tokens and login files are secrets: name them, and never print or copy them.
<<<<<<< HEAD
- Everything System stores is in the Host home, `~/.system` ([its files](packages/host/docs/host-home.md)). The Host that carries Works runs from the install there, and only `system update` moves it ([setup guide](docs/operations/update.md)): never restart or update it to try a change. Anything you boot to try or test gets its own `SYSTEM_HOME`. Leave `~/.dsh` alone: it is not System's.
- `dev` is the integration branch and every pull request targets it. A Work that changes the repository has one pull request to `dev`: one comment there names its reviews, and it is squash-merged by a Coordinator or, a draft too, by the [merge program](packages/merge/README.md) when it needs no question; the label `hold`, put on first, [keeps one back](packages/merge/docs/drafts-and-hold.md#the-label-hold) ([why](docs/architecture/work-and-pull-request.md#review-and-merge), [the steps](docs/operations/work-and-clients.md#from-a-work-to-dev)). `main` is the release branch: it moves by a merge of `dev` at a commit whose Check passed and that was [rehearsed](.agents/project.md#evidence-map), made by the operator or the coordinating session, and the Host follows it with `system update`.
- A branch made by a person or session is `<type>/<description>` without a Work ID: type `feat`, `fix`, `docs`, `research`, `chore` or `release`, and 1 to 50 lowercase letters or digits separated by single hyphens or dots ([the Host's rule](packages/work/docs/how-a-work-moves.md#branch-names)). `dev` and `main` are the only other names. Do not rename the head of an open pull request: that closes it.
=======
- Everything System stores is in the Host home, `~/.system` ([its files](packages/host/docs/host-home.md)). The Host that carries Works runs from the install there, and only `system update` moves it ([how](docs/operations/update.md)): never restart or update it to try a change. Anything you boot to try or test gets its own `SYSTEM_HOME`. Leave `~/.dsh` alone: it is not System's.
- `dev` is the integration branch and every pull request targets it. A Work that changes the repository has one pull request to `dev`: one comment there names its reviews, and it is squash-merged by a Coordinator, by the [merge program](packages/merge/README.md) when it needs no question, or, on the operator's approval, by the [command of `ui`](packages/ui/docs/merge-command.md) ([why](docs/architecture/work-and-pull-request.md#review-and-merge), [the steps](docs/operations/work-and-clients.md#from-a-work-to-dev)). `main` is the release branch: it moves by a merge of `dev` at a commit whose Check passed and that was [rehearsed](.agents/project.md#evidence-map), made by the operator or the coordinating session, and the Host follows it with `system update`.
- A branch made by a person or session is `<type>/<description>` without a Work ID: type `feat`, `fix`, `docs`, `research`, `chore` or `release`, and 1 to 50 lowercase letters or digits separated by single hyphens or dots ([the Host's rule](packages/work/src/task.ts)). `dev` and `main` are the only other names. Do not rename the head of an open pull request: that closes it.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
- A worktree made by hand is beside the checkout, named `<repository>-<branch with each slash written as a hyphen>`. An Attempt's worktree stays where the Runtime put it. A scratch worktree for a review stays in that session's scratch directory.

## Documents

Documents, code, comments and commit messages describe System as it is, for any provider, client and machine. Keep one home per fact, update it with the behaviour, and add a new source file to the `covers` of the page that describes it. Research and proposals do not establish requirements. Report what was verified and what was not.

Before opening or updating a pull request, run the checks that [The Check](#work-in-the-workspace) asks of you, and `python3 scripts/docs.py impact origin/dev`: it names each page whose source you changed. Correct that page or [say in a commit why it is still true](.agents/skills/docs/SKILL.md#3-check), or as a Worker [in your report](.agents/skills/docs/SKILL.md#3-check); CI refuses the pull request otherwise.
