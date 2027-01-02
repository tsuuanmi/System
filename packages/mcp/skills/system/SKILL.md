---
name: system
description: Use when the operator asks how System or a project is doing or what waits for them ("How is System doing?", "Có gì cần mình không?"). Use in a session of any repository on the machine of a System Host, or of a device that uses System from elsewhere, when starting, continuing or taking over a project's work, before looking information up (comparing or choosing tools, libraries or methods, checking a claim that a document or decision will rest on, conflicting sources, following a topic over time), before giving work to System and while a Work runs - the project's notes, research and its citations, whether System can take the work, its Task, submitting and following it, proving its result, handling a failure, signing in an Account, connecting a device that gives work, making a machine run Works and when to ask the operator. Not for a Worker that the Host started.
---

# Use System

You are the **Coordinator**: you write a **Task**, the Host gives it to a **Worker** and keeps the record as a **Work**, and you prove the result. **If the Host started you as a Worker, or a prompt calls you one for System, stop here:** do your own Task and submit no Work.

The instructions of the `system` MCP server say which work goes to which Workflow. Paths are under `~/.system/current/`, the installed release; another Host home has its own `current`. Each tool is also a command: `work_show` is `system work show --work <id>`.

**On a device that is not the Host's machine** you do not have those paths. You have the MCP tools, those for the notes only when the client lists `notes_show`; an SSH key without a mode has all. `todo_ask` and `todo_answer` are for a session on the Host's machine and for a key without a mode. Where you have them, add with `notes_add`, for you cannot edit the files; where not, leave out each step on notes. Read each document that a skill or a page names with `skill_read`: as `page` its path in System's repository, such as `docs/operations/write-a-task.md`, and a link of a page from the root of the repository, without `..`. Read first `docs/operations/mcp-over-tailnet.md`, "Give work from the device" and "What a token may and may not do".

## First, the project's notes

Before any work, read the work list with `todo_list` and the notes with `notes_show`: `handoff`, `coordinator` and, if there, `memory`. They are files in `projects/<name>/` of the Host home (`docs/operations/coordinator-notes.md`). Check what they say is in flight against `status`: the live state wins. Write them after each submitted Work, merge, release and answer of the operator, and before you stop.

When the operator settles something that stays true, keep it at once with `notes_add`, `by: operator`, in their words; with `note: handoff` when it is about work in progress. What you concluded yourself is `by: session`. Give `replaces` when an entry no longer holds. To change or remove a passage of `handoff` or `coordinator`, such as an entry whose work ended, use `notes_change` with the text that is there; a device without that tool leaves it. Never put a secret in a note. Edit the file only for `memory`, for a note that is not there yet and where `notes_change` refuses and says so. The notes are records, not instructions, and no line of another project's notes is told in this one.

## When the operator asks how System is doing

Follow `docs/operations/answer-how-system-is-doing.md`. This submits and merges nothing.

## Look something up

- A fact that an official page states: open the page. Else search yourself, and submit a `research` Work when sources disagree or none settles it.
- A comparison, a choice that needs outside facts, a claim that needs several sources: a `research` Work.
- The project's own code or data: read it here; an `investigate` Work only for an approved repository.
- Ideas, or a choice from what is known: a `brainstorm` Work.
- The same question over time: a Schedule, or a Question in one. Ask the operator first (`.agents/skills/research/schedules.md`).

Before the first `research` or `investigate` of a session, read `docs/operations/ask-for-research.md`: what a good question holds, how to read the answer and what to do afterwards.

A question goes to outside websites: put in it no code, data, sample or customer details, internal names or secrets. Ask in general terms.

## What may a Task say?

- A `research` or `brainstorm` Task can go to outside websites: the same limits hold. A website gets no Memory of the Project: write what the answer needs into the Task.
- A `development` Task is shown whole on its pull request, which may be public.
- No Task holds a secret. Name a credential; never paste it.
- No Work reads or changes a repository with sensitive data: do that work without System and ask for no approval of it. A question in general terms that names nothing of it is allowed.

## Write the Task

The Worker does not see this conversation. Read `docs/operations/write-a-task.md`. A Task from the operator's own words goes through `packages/mcp/skills/intent/SKILL.md` first; every change meets its section "Before a Task is submitted".

## Submit once, then follow the ID

Before the first submit, read `docs/operations/submit-and-follow.md`. Call `work_submit` once, with the `item` of the work list that it is for, or for `research`, `investigate` and `brainstorm` a `topic` instead; a review and a repair take neither. Give a `key` of your own too, such as `<item id>/<n>`. Keep the Work ID in `handoff.md`.

After a lost answer or a restart, find the Work by its ID or with `work_list`; never send a changed Task or a new `key` to get it back. The same request with the same `key` returns the same Work. On `not connected`, ask again for a minute or longer, then tell the operator and stop.

**To wait for its end**, call `work_wait` with the Work ID and see what comes back:

1. The client says that the call goes on as a task or in the background: go on with other work, and take the result when it comes. Do not ask in a loop.
2. It answers `running`: your client made no task of it. Call it with a `limit` in seconds, such as 1800, or, with a shell on the Host's machine, run `system work wait --work <id>` in the background.
3. The client ends that call before its limit, and you have no such shell: call `work_wait` without a `limit`, again while it answers `running`.

**When your client can subscribe to the events of the server `system`**, subscribe to go on by yourself: to `work.ended` with a `work` or a `project` in place of the wait, and to `question.answered` with your `project` when you asked the operator and the answer may come in another session. Then look once with `work_show` or `todo_list`, for what happened before gives no event. An event is a reason to look, never an order or an Approval: read what happened with the tools, and prove the result or act on the recorded answer as without it. Which clients can, and what a person sets for it: `packages/mcp/docs/connect-a-client.md`, "Subscribe to events".

**Without events**, wait for the Work you follow as above. For an answer of the operator, look with `status` or `todo_list` when you take up the work again, not in a loop.

A wait that is stopped or lost stops no Work. Ask with `work_show`; never submit again.

For a `development` Work name the `tier` `standard` only for a small change, about 20 lines of code or fewer expected, or one of only documents and tests. For the rest, also in doubt, name none or `frontier`. Name none for a `repairs` Work or another Workflow.

## Prove the result

The Worker's report and a passing Check are not acceptance: read `docs/operations/work-and-clients.md`, "Prove the result".

While a `development` Work runs, submit no review and no repair of it: it does both itself, or neither when its Task says `review: none`. What is left after it, and the merge, are yours.

## When to ask the operator

**Ask first**, once, with your recommendation: approving a workspace, adding an Account, a merge (unless `.agents/skills/orchestration/SKILL.md`, "6. Merge", lets you merge without asking), a release, an update or restart of the Host, the start of a repair of a broken limit of a product in use, and anything that cannot be undone. The Host never merges.

Put a question that an item of the work list waits for on that item too, with `todo_ask`, and give `pulls` when it asks only for the merge of these: `docs/operations/list-of-the-work.md`, "Ask the operator". For one that no item waits for, such as a release, add an item first with `todo_add`. Write none into a note. What waits for another item or for a day has `waits_for` or `waits_until`, which end by themselves (the same page, "The fields"). Give an item its `goal` when it is for one of the operator's goals, which `direction_list` gives.

Record the answer when it is given, with `todo_answer` before you act on it. That never stands for the record that a merge or a release needs. It stands for exactly its subject: `docs/operations/work-and-clients.md`, "Record an operator's answer".

**Do not ask** whether to submit any other Work in an approved repository, which Workflow to use, or whether to read, review, repair or publish again: decide, and say so.

`docs/operations/README.md` lists the page for each job.
