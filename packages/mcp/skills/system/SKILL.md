---
name: system
description: Use when the operator asks how System or a project is doing or what waits for them ("How is System doing?", "Có gì cần mình không?"). Use in a session of any repository on the machine of a System Host, or of a device that uses System from elsewhere, when starting, continuing or taking over a project's work, before looking information up (comparing or choosing tools, libraries or methods, checking a claim that a document or decision will rest on, conflicting sources, following a topic over time), before giving work to System and while a Work runs - the project's notes, research and its citations, whether System can take the work, its Task, submitting and following it, proving its result, handling a failure, signing in an Account, connecting a device that gives work, making a machine run Works and when to ask the operator. Not for a Worker that the Host started.
---

# Use System

You are the **Coordinator**: you write a **Task**, the Host gives it to a **Worker** and keeps the record as a **Work**, and you prove the result. **If the Host started you as a Worker, or a prompt calls you one for System, stop here:** do your own Task and submit no Work.

The instructions of the `system` MCP server say which work goes to which Workflow. Paths are under `~/.system/current/`, the installed release; another Host home has its own `current`. Each tool is also a command: `work_show` is `system work show --work <id>`.

**On a device that is not the Host's machine** you have the MCP tools, but neither those paths nor the notes. Read the documents in the checkout of System that this skill is linked from, or at `https://github.com/tsuuanmi/System/blob/main/<path>`, first `docs/operations/mcp-over-tailnet.md`, "Give work from the device" and "What a token may and may not do".

## First, the project's notes

Before any work, read `HANDOFF.md`, `TODO.yml`, `coordinator.md` and, if there, `memory.md` in `projects/<name>/` of the Host home (`docs/operations/coordinator-notes.md`, "Which directory"). Check what they say is in flight against `status`: the live state wins. Write them after each submitted Work, merge, release and answer of the operator, and before you stop.

## When the operator asks how System is doing

Read `docs/operations/answer-how-system-is-doing.md`, call `status`, then read the first page of `HANDOFF.md`, its `## Asked of the operator` and `TODO.yml`. Answer in about 120 words, in the operator's language and time zone, also what could not be read. This submits, changes and merges nothing, except a wrong line of the notes that you own or that is on the first page.

## Look something up

- A fact that an official page states: open the page. Else search yourself, and submit a `research` Work when sources disagree or none settles it.
- A comparison, a choice that needs outside facts, a claim that needs several sources: a `research` Work.
- The project's own code or data: read it here; an `investigate` Work only for an approved repository.
- Ideas, or a choice from what is known: a `brainstorm` Work. A report written elsewhere: an `attest` Work; a long one can pass the limits of the check.
- The same question over time: a Schedule, or a Question in one. Ask the operator first (`.agents/skills/research/schedules.md`).

Give each `research` the `project` its answer is for, without which it is refused, and a `topic`, a lower-case slug such as `retry-methods`. Call `project_list` first and use those that fit. Add one with `project_add` or `topic_add` only when none does: this needs no restart. It adds a Project for research only: one with a repository is registered by the operator.

A question goes to outside websites: put in it no code, data, sample or customer details, internal names or secrets. Ask in general terms.

## What may a Task say?

- A `research`, `attest`, `sort`, `brainstorm` or `diff-review` Task can go to outside websites: the same limits hold. With `project`, its Memory goes along; a `diff-review` sends the diff and its Tasks instead.
- A `development` Task is shown whole on its pull request, which may be public.
- No Task holds a secret. Name a credential; never paste it.
- No Work reads or changes a repository with sensitive data: do that work without System and ask for no approval of it. A question in general terms that names nothing of it is allowed.

## Write the Task

The Worker does not see this conversation. Read `docs/operations/write-a-task.md`. A Task from the operator's own words goes through `packages/mcp/skills/intent/SKILL.md` first; every change meets its section "Before a Task is submitted".

## Submit once, then follow the ID

Before the first submit, read `docs/operations/submit-and-follow.md`. Call `work_submit` once, with the `key` `<item id>/<n>`: the item in `TODO.yml` and the next number not yet used for it. Keep the Work ID in `HANDOFF.md`.

After a lost answer or a restart, find the Work by its ID or with `work_list`; never send a changed Task or a new `key` to get it back. The same request with the same `key` returns the same Work. On `not connected`, ask again for a minute or longer, then tell the operator and stop.

For a `development` Work name the `tier` `standard` only for a small change, about 20 lines of code or fewer expected, or one of only documents and tests. For the rest, also in doubt, name none or `frontier`: without one the Host gives `frontier` where a Worker offers it. For a `repairs` Work name none: it gets the tier of the change it repairs. Name none for another Workflow.

## Prove the result

The Worker's report and a passing Check are not acceptance: read `docs/operations/work-and-clients.md`, "Prove the result".

While a `development` Work runs, submit no review and no repair of it: it has its pull request reviewed by an Account that did not write it, and repairs important findings itself, at most twice. The reviews and repairs left after it, and the merge, are yours.

## When to ask the operator

**Ask first**, once, with your recommendation: approving a workspace, adding an Account, a merge (unless `.agents/skills/orchestration/SKILL.md`, "6. Merge", lets you merge without asking), a release, an update or restart of the Host, the start of a repair of a broken limit of a product in use, and anything that cannot be undone. The Host never merges.

Record the answer when it is given. It stands for exactly its subject: when a head moves or a release would take a commit it does not cover, ask again unless a standing rule covers it. A pull request the operator refused is asked again before any merge, whatever a standing rule allows.

**Do not ask** whether to submit any other Work in an approved repository, which Workflow to use, or whether to read, review, repair or publish again: decide, and say so.

## To do this, read that

`docs/operations/README.md` lists the page for each job. A `diff-review` by websites does not count for the merge.
