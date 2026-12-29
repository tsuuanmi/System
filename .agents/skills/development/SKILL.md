---
name: development
description: Use in this repository when implementing, fixing, refactoring or building code, from the first read to the pull request to dev. Orders the steps and names the skill or document that owns each one.
---

# Development

Outside a Work, give a new change to a `development` Work ([who does it](../orchestration/SKILL.md#2-choose-who-does-it)).
This skill is for whoever carries the change: a Worker, or a session under one of those exceptions.

The loop for one change, from a Task to a pull request to `dev`. Each step names
where its rule lives: read that home, do not work from memory of it.
[AGENTS.md](../../../AGENTS.md) wins where this skill disagrees.

## 1. Start from the right checkout

In a Work, stay on the checkout you were given: do not fetch, branch or switch.
A session outside a Work runs `git fetch origin dev`, then branches from
`origin/dev`: a local checkout lags it.
Name the branch and the worktree as [AGENTS.md](../../../AGENTS.md#boundaries) says.

## 2. Read

Read the governing document of what you change and its neighbours.
`python3 scripts/docs.py trace <path-or-ID>` lists them for a document under `docs/`
other than an index `README.md`; for a package, search `docs/` and the READMEs for the
fact's own words ([Find the home](../docs/SKILL.md#1-find-the-home)). Then the parts of the
package's README that [AGENTS.md](../../../AGENTS.md#read-first) names, its source and its
tests. Done when you can name every file the change touches and the test
that will catch a mistake in each.

Before building something, look for what to reuse
([Reuse before building](../../../AGENTS.md#reuse-before-building)); an outside
project is researched with the [`research`](../research/SKILL.md) skill. A fact
about DSH or Cordis comes from the installed version
([DSH and Cordis](../../../docs/architecture/dsh-and-cordis.md)).

## 3. Red, then green

For a change of behaviour or a fix, [`test`](../test/SKILL.md) lists the cases in a
table, writes each test and sees it red for the predicted reason, and
[`lean.md`](../test/lean.md) decides which tests the change needs. Then the smallest
change that turns a test green, in the style of the code around it. A document-only or configuration change goes to step 4.

## 4. Fast checks, then the Check

There is no build step: Node runs the sources, and `pnpm typecheck` is the compile
check. A checkout that does not install or run is set up by the
[setup guide](../../../docs/operations/setup.md).

Run `pnpm format` first. Then, fastest first, each green before the next: `pnpm lint`,
the affected tests, `pnpm typecheck`, then for documents the documentation checks
([commands](../../project.md#commands)). Repeat steps 3 and 4 until the Task's
acceptance holds and all of them are green on the final tree.

In a Work, do not run the whole Check: the Host runs it on the exact result. What you
cannot make green, report as unmet or blocked and say what failed. A test that is red
without your change too, or only because of your sandbox, makes no criterion unmet: name
it in the report, with what it printed and how you know. A criterion that names such a
test, or asks that the Check passes, is `check`, as the prompt says. A session outside a
Work has no Host Check: it runs `pnpm check` once on the final tree before the push, or
has a green CI run before the merge.

A change at a boundary with the outside (an agent CLI, the git host, the update
path) also needs one real run on a Host booted on its own `SYSTEM_HOME`
([evidence map](../../project.md#evidence-map)). Never update or restart the
installed Host to try it.

## 5. Documents

Update the canonical home of every fact the change moves, in the same change, with
the [`docs`](../docs/SKILL.md) skill.

## 6. Push and report

Run [`verify`](../verify/SKILL.md) on each claim you are about to make. In a Work,
report and do not push or open a pull request. A session outside a Work pushes and
opens one pull request to `dev`. Its body has the headings of the
[template](../../../.github/pull_request_template.md): What changes, Why, How it was
checked, and To look at. How it was checked gives the tests you ran and the
finished table of cases, which in a Work stands in the evidence of the criteria
([Your report](../../../AGENTS.md#work-in-the-workspace)). A change the operator will notice
also has the line `Changelog: <sentence>`, anywhere in the body: when, how and an example are under
"A line for the operator" in [Write a Task](../../../docs/operations/work-and-clients.md#write-a-task). Merging is no
part of this loop ([From a Work to `dev`](../../../docs/operations/work-and-clients.md#from-a-work-to-dev)).
