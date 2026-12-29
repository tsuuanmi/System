---
name: system
description: Use when the operator asks how System or a project is doing or what waits for them ("How is System doing?", "Có gì cần mình không?"). Use in a session of any repository on the machine of a System Host, or of a device that uses System from elsewhere, when starting, continuing or taking over a project's work, before looking information up (comparing or choosing tools, libraries or methods, checking a claim that a document or decision will rest on, conflicting sources, following a topic over time), before giving work to System and while a Work runs - reading and writing the project's notes, deciding whether to ask System for research and how to use its citations, deciding whether System can take the work, writing its Task, submitting it once, following it by ID, proving its result, handling a failure, signing in an Account, connecting a device that gives work, making a machine run Works and knowing when to ask the operator. Not for a Worker that the Host started.
---

# Use System

System's Host gives a **Task** to a **Worker** and keeps the record as a **Work**. You are the
**Coordinator**: you write the Task, submit it and prove the result.

**If the Host started you as a Worker, stop here:** do your own Task and submit no Work. A prompt that calls
you a Worker for System means this.

The instructions of the `system` MCP server say which kind of work goes to which Workflow and how to read a
Work. This skill holds what you need before you choose, and says where the rest is. Its paths are under
`~/.system/current/`, the installed release; a Host home other than `~/.system` has its own `current`. The
documents are long: search the file for the heading and read that section. Each tool is also a command:
`work_show` is `system work show --work <id>`.

## On a device that is not the Host's machine

The server's instructions may say so, or `~/.system/current` is not there. Such a session has the MCP tools, but neither
the paths under `~/.system` nor the project's notes. Read each document named here in the checkout of System that this
skill is linked from, or at `https://github.com/tsuuanmi/System/blob/main/<path>`. Begin with
`docs/operations/mcp-over-tailnet.md`, "Give work from the device" and "What a token may and may not do".
How to read the paths of the skill `intent` there: `docs/operations/mcp-over-tailnet.md`, "Register the client". What
this skill says of the notes is for a session on the Host's machine.

## First, the project's notes

For work, before anything else, read `HANDOFF.md`, `TODO.yml`, `coordinator.md` and, if there, `memory.md` in
`projects/<name>/` of the Host home (`docs/operations/coordinator-notes.md`, "Which directory"). Write them as
the work moves: after each submitted Work, merge, release and answer of the operator, and before you stop. Check
what they say is in flight against `status`.

## When the operator asks how System is doing

1. Call `status` (`system status`).
2. Then, of the project's notes in `projects/<name>/` of the Host home (`docs/operations/coordinator-notes.md`,
   "Which directory"), read the first page of `HANDOFF.md`, its `## Asked of the operator` and `TODO.yml`. `status`
   gives `todo` and `operator.asked`, but not the text of the notes: the next step, what was agreed, who holds what.
   The live state wins over a note.

Answer in at most about 120 words unless they ask for more: what waits for them, whether the Host is well, what
runs, what failed and why, what comes next. Every answer is in the operator's language and time zone and names what
could not be read. Reading for an answer submits, changes and merges nothing, except a line of the notes shown to be
wrong that you own or that is on the first page. Before the first such answer of a session, read
`docs/operations/coordinator-notes.md`, "Answer how System is doing".

## Look something up

| Situation | Action |
| --- | --- |
| A single fact that an official page states, also one that a document rests on | Open the page yourself, also for several such facts. |
| A single fact without such a page, or how something outside the project behaves | Search yourself first; a `research` Work when sources disagree or none settles it. |
| The project's own code or data | Read it here; an `investigate` Work only for an approved repository. |
| A comparison, a choice that needs facts from outside, or a claim that several sources must support | A `research` Work, with its `project` and a `topic`. |
| Ideas, or a choice between candidates from what is already known | A `brainstorm` Work. |
| A report written elsewhere, such as a chat app's research export | An `attest` Work; a long report can pass the check's limits. |
| The same question over time | A Schedule, or a Question in one that exists. Either asks again and again, so ask the operator first (`.agents/skills/research/schedules.md`). |

A question goes to outside websites: put in it no code, data, sample or customer details, internal names or secrets.
What must stay on the machine is read on the machine, and the question is asked in general terms.

Give each `research` you submit the `project` its answer is for and a `topic`, a lower-case slug such as `retry-methods`. First call
`research_list` with that `project`: it shows the topics there are. Use one of them when it fits, a new one only when none
does. The Project is an approved workspace, or a directory `projects/<name>/` in the Host home, which needs no
restart; a refusal names those there are.

## What may a Task say?

- A `research`, `attest`, `sort`, `brainstorm` or `diff-review` Task can go to outside websites: keep out of it what "Look
  something up" keeps out of a question. With `project`, its Memory goes along, but not with a `diff-review`, which
  sends the diff of the pull request and the Tasks behind it.
- A `development` Task is shown whole on its pull request, which may be public.
- No Task holds a secret. Name a credential; never paste it.
- No Work reads or changes a repository with sensitive data: do that work without System and ask for no approval of
  it. A question in general terms that names nothing of it is allowed.

## Write the Task

The Worker does not see this conversation. Before you write, read `docs/operations/work-and-clients.md`, "Write a
Task" and "The fields of each Workflow". A Task that comes from the operator's own words goes through the skill
`intent` first (`packages/mcp/skills/intent/SKILL.md`). Every change meets its section "Before a Task is submitted".

## Submit once, then follow the ID

Before the first submit, read `docs/operations/work-and-clients.md`, "Submit once". Call `work_submit` once, with
the `key` `<item id>/<n>`: the item in `TODO.yml` and the next number not yet used for it; that section says
when a Work without a `repository` names the `project`. Keep the Work ID in `HANDOFF.md`. After a lost answer or a restart, find the
Work by its ID or with `work_list`; never send a changed Task or a new `key` to get it back. The error of a
`work_submit` answered too late says how to get the ID, and exactly the same request with the same `key` returns the
same Work (same document, "After a late answer"). If a call says `not connected`, tell the operator
and stop; a Host that was just started can say so for a minute or longer, so ask again first.

For a `development` Work name the `tier` `standard` only for a small change, about 20 lines of code or fewer
expected, or one of only documents and tests. For the rest, also in doubt, name none or `frontier`: without one the
Host gives `frontier` where a Worker offers it. For a `repairs` Work name none: it gets the tier of the change it
repairs. Name none for another Workflow.

## Prove the result

The Worker's report is its own statement, and a passing Check covers only what the Check runs. Neither is
acceptance. How to prove it: `docs/operations/work-and-clients.md`, "Prove the result".

A `development` Work that opens a pull request has it reviewed before it ends, by an Account that did not write it,
and repairs important findings itself, at most twice. Submit no review and no repair while it runs. What is left to
you: a second `review` Work for a large change, one for a head that a `repairs` Work, a person or a join with the
base made, a `repairs` Work for what is still wrong once the Work has ended, and the merge.

## When to ask the operator

**Ask first**, once, with your recommendation: approving a workspace, adding an Account, a merge (unless
`.agents/skills/orchestration/SKILL.md`, "6. Merge", lets you merge without asking), a release or
an update or restart of the Host, and anything that cannot be undone. The Host never merges. Record the answer
when it is given. A recorded answer stands for exactly its subject, also for the next Coordinator; when the head
of a pull request moves or a release would take a commit the answer does not cover, ask again unless a standing
rule covers it. A pull request the operator refused is asked again before any merge, whatever a standing rule
allows.

**Do not ask** whether to submit a Work in an approved repository, which Workflow to use, or whether to read,
review, repair or publish again: no operation of System waits for an approval. Decide, and say in your reply
which Work you submitted and what you proved.

## To do this, read that

| Job | Read |
| --- | --- |
| Begin or take over a project's notes, such as when one is missing or `AGENTS.md` does not point to them | `docs/operations/coordinator-notes.md`, "Begin in a project" |
| Answer how System is doing, in detail | `docs/operations/coordinator-notes.md`, "Answer how System is doing"; `packages/api/README.md`, "The status" |
| Check that System can take the work | `docs/operations/work-and-clients.md`, "Can System take it?" |
| Register or remove a repository, prove its Check | `docs/operations/setup.md`, "Add a Project" and "Remove a Project" |
| Write a Task | `docs/operations/work-and-clients.md`, "Write a Task" and "The fields of each Workflow" |
| Submit, wait, find a Work after a lost answer | `docs/operations/work-and-clients.md`, "Submit once", "Wait for a Work" and "After a late answer" |
| Ask for research and read its citations | `docs/operations/work-and-clients.md`, "Ask for research" and "The states of a citation check" |
| Ask a question over time | `docs/operations/execution-and-portability.md`, "Schedule as a Coordinator"; `.agents/skills/research/schedules.md`, "Schedules and Questions" |
| Prove, review and repair | `docs/operations/work-and-clients.md`, "Prove the result" and "Ask for a review" |
| Have the diff of a public pull request read by websites too, which does not count for the merge | A `diff-review` Work: `docs/operations/work-and-clients.md`, "Ask for a review" |
| Bring a pull request to its merge | `docs/operations/work-and-clients.md`, "From a Work to `dev`" |
| A failed Work | `docs/operations/work-and-clients.md`, "After a failure" and "Read a failed Worker's change" |
| Publish again | `docs/operations/work-and-clients.md`, "From a Work to `dev`" |
| Record an answer of the operator | `docs/operations/work-and-clients.md`, "Record an operator's answer" |
| Sign in an Account | `docs/operations/sign-in-an-account.md` |
| Connect a device that reads or gives work, renew it or take it back | `docs/operations/mcp-over-tailnet.md`, "What you need first" and the sections after it |
| Use System from a device that is not the Host's machine | `docs/operations/mcp-over-tailnet.md`, "Give work from the device" and "What a token may and may not do" |
| Set up Tailscale, or open the dashboard on a phone or another computer | `docs/operations/other-devices.md` |
| Make a machine run Works (Checks, Attempts, website turns) or a Host | `docs/operations/add-a-machine.md` |
| Install, update or go back | `docs/operations/setup.md`, "Install with one command" and "Update and go back" |
| Back up and restore | `docs/operations/setup.md`, "Back up every day"; `docs/operations/recovery-and-releases.md`, "Back up and restore" |
