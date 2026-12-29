---
name: development
description: Use in this repository when implementing, fixing, refactoring or building code, from the first read to the pull request to dev.
---

# Development

Outside a Work, give a new change to a `development` Work, but for the
[exceptions](../orchestration/SKILL.md#2-choose-who-does-it).

## 1. Start from the right checkout

In a Work, stay on the checkout you were given: do not fetch, branch or switch. A session outside a Work runs
`git fetch origin dev` and branches from `origin/dev`, with the [names](../../../AGENTS.md#boundaries) of a branch and a
worktree.

## 2. Read

Read the README of the package you change, the page that `python3 scripts/docs.py trace <file>` names, then the source and its
tests. Done when you can name every file the change touches and the test that will catch a mistake in each.

[Reuse before building](../../../AGENTS.md#reuse-before-building).

## 3. Red, then green

For a change of behaviour or a fix, follow [`test`](../test/SKILL.md) and [`lean.md`](../test/lean.md). A document-only or
configuration change goes to step 4.

## 4. Fast checks, then the Check

Run `pnpm format` first. Then `pnpm lint`, the affected tests, `pnpm typecheck`, then for documents the documentation checks ([commands](../../project.md#commands)), until
all are green on the final tree. [Set up](../../../docs/operations/setup.md) a checkout that does not run.

In a Work, do not run the whole Check: the Host runs it on the exact result. Report what you cannot make green as unmet or
blocked, with what failed. A test that is red without your change too, or only because of your sandbox, makes no criterion
unmet: name it, with what it printed and how you know. A criterion that names such a test, or asks that the Check passes, is
`check`. A session outside a Work runs `pnpm check` once on the final tree before the push, or has a green CI run before the
merge.

A change at a boundary with the outside (an agent CLI, the git host, the update path) also needs one real run on a Host booted
on its own `SYSTEM_HOME` ([evidence map](../../project.md#evidence-map)). Never try it on the installed Host.

## 5. Documents

Update the home of every fact the change moves ([`docs`](../docs/SKILL.md)).

## 6. Push and report

[`verify`](../verify/SKILL.md) each claim. In a Work, do not push or open a pull request. A session outside a Work pushes and
opens one pull request to `dev`, after the [template](../../../.github/pull_request_template.md), with the tests you ran and the
finished table of cases. A change the operator will notice also has the line `Changelog: <sentence>` ("A line for the operator"
in [Write a Task](../../../docs/operations/write-a-task.md)). Merging is
[no part of this](../../../docs/operations/work-and-clients.md#from-a-work-to-dev).
