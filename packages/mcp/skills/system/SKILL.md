---
name: system
description: Use on the machine of a System Host when the operator asks how System or a project is doing or what waits for them ("How is System doing?", "Có gì cần mình không?"). Use in a session of any repository on the machine of a System Host, when starting, continuing or taking over a project's work, before looking information up (comparing or choosing tools, libraries or methods, checking a claim that a document or decision will rest on, conflicting sources, following a topic over time), before giving work to System and while a Work runs - reading and writing the project's notes, deciding whether to ask System for research and how to use its citations, deciding whether System can take the work, writing its Task, submitting it once, following it by ID, proving its result, handling a failure and knowing when to ask the operator. Not for a Worker that the Host started.
---

# Use System

System's Host gives a **Task** to a **Worker** and keeps the record as a **Work**. You are the
**Coordinator**: you write the Task, submit it and prove the result.

**If the Host started you as a Worker, stop here:** do your own Task and submit no Work. A prompt that calls
you a Worker for System means this.

The instructions of the `system` MCP server say which kind of work goes to which Workflow and how to read a
Work. This skill is the rest. The documents it names are under `~/.system/current/`, the installed release; a
Host home other than `~/.system` has its own `current`. Each tool is also a command: `work_show` is
`system work show --work <id>`.

## First, the project's notes

A question about how System is doing has [its own order](#when-the-operator-asks-how-system-is-doing), which changes
nothing but a stale line of the notes. For work, before anything else, read `HANDOFF.md`, `TODO.yml`,
`coordinator.md` and, if there, `memory.md` in `projects/<name>/` of the Host home, with the name that "Which
directory" in the owner gives: for an approved repository the Project's, before any name in `AGENTS.md`. The home
(`packages/host/README.md`, "The Host home") is `SYSTEM_HOME` when set; else the one that the `root` of `system host
status` names, when `root` is `<home>/releases/<commit>`; else, when `root` is a checkout or no Host answers, the
`SYSTEM_HOME` that the configuration of the MCP server or of the Host's service sets, and `~/.system` where neither
sets one. Check what they say is in flight against `status`, one call that gives the running Works, the last ended
ones and the open pull requests.

While you work, write them as it moves: after each submitted Work, merge, release and answer of the operator, and
before you stop. A session can end without warning.

If, for work, `HANDOFF.md`, `TODO.yml` or `coordinator.md` is missing, or `AGENTS.md` does not already point sessions to
`projects/<name>/` in the Host home, follow "Begin in a project" in the owner: it writes what is missing and
keeps the rest. `memory.md` is optional, and its absence alone is no reason: write it only for an approved
Project with a fact for its Workers, never a heading alone.

Owner: `docs/operations/coordinator-notes.md`.

## When the operator asks how System is doing

As in "How is System doing?", "System đang thế nào?" or "Có gì cần mình không?". In this order:

1. Call `status` (`system status`). A Host without it: `host_status`, `work_list`, `worker_list` and the open
   pull requests.
2. Then, of the project's notes, read the first page of `HANDOFF.md`, its `## Asked of the operator` and the list
   of work (`TODO.yml`, else `TODO.md`), not the whole of a long file.
3. Open a single Work only when the answer needs it.

Answer in the operator's language and time zone, in at most about 120 words unless they ask for more: what waits
for them, whether the Host is well, what runs, what failed and why, what comes next. Name what you could not read,
such as why CI failed where `gh` is denied: `status` says only whether the checks passed.

A failure group whose `lastAt` is before `host.servingSince` last happened before the Host started: tell it as
that, not as a present fault, and not as repaired, which `status` cannot know.

The live state wins over a note; when the answer rests on a note, tell its age. Correct a line you have just shown
to be wrong when you own it or it is on the first page. Otherwise reading for an answer submits, changes and merges
nothing. Who writes and removes a line under `## Asked of the operator` is in
`docs/operations/coordinator-notes.md`, "The notes"; keep that heading, also when nothing is asked.

In `status`, `not-published` is a Work that succeeded without its pull request or comment being posted (`reason`
says why); `unknown` means System cannot tell, not that nothing is open or waits; and `signedOutSince` stays after a
new sign-in until an Attempt or quota probe succeeds. `omitted` above 0 means something was cut. Where the answer
needs the rest, it is in `work_list` and `work_show`, `worker_list` (Accounts), `host_status` (the Host and
Schedules), the git host (pull requests), `TODO.yml`, or, for `operator.asked`, the `HANDOFF.md` of a Project whose
text was cut or that is left out: each has its directory in `projects/` of the Host home.

`todo` is the board, from each `TODO.yml`: what is `waiting` or `in progress`, then `to do` or `unknown`, then the
last 5 `done`; `omittedNotDone` above 0 means the open list is not whole. **Never write a state:** it follows from an
item's Works and pull requests. Keep the list as the work moves; while answering, correct only a line shown to be
wrong. Give `waiting`, `doing` or `done` only for what the Host cannot see, and add what `todo.unlisted` names to the
`works` or `pulls` of an item, or to a new one. Change it with `todo_add` and `todo_change`, not by hand (an empty
value removes a field, `before` or `after` moves, `remove` deletes; `works` and `pulls` are given whole), then commit
`TODO.yml` where the Host home is in git.

Owners: `packages/api/README.md`, "The status" and "The operations of the work list";
`docs/operations/coordinator-notes.md`, "The notes" and "The list of the work".

## Look something up

| Situation | Action |
| --- | --- |
| A single fact that an official page states, also one that a document rests on | Open the page yourself, also for several such facts. |
| A single fact without such a page, or how something outside the project behaves | Search yourself first; a `research` Work when sources disagree or none settles it. |
| The project's own code or data | Read it here; an `investigate` Work only for an approved repository. |
| A comparison, a choice that needs facts from outside, or a claim that several sources must support | A `research` Work. |
| Ideas, or a choice between candidates from what is already known | A `brainstorm` Work. |
| A report written elsewhere, such as a chat app's research export | An `attest` Work; a long report can pass the check's limits. |
| The same question over time | A Schedule. It changes the Host's settings, so ask the operator first (`docs/operations/execution-and-portability.md`, "Schedule as a Coordinator"). |

A question goes to outside websites: put in it no code, data, sample or customer details, internal names or secrets.
What must stay on the machine is read on the machine, and the question is asked in general terms.

To ask with a `research` or `investigate` Work, in order:

1. Look for an earlier result: the notes, the project's documents, `research_list` with words of the question in
   `text`, then `research_show`. A Host without them: `work_list`.
2. Ask one question a Work: with several, the check does not reach the later ones once its limits are used up.
3. Say in the Task what the answer decides, what counts as evidence, and "at most 15 quotations, those that carry
   the decision", or about that many.
4. Go on with other work while it runs.
5. Submit a second Work only for a gap you can name.
6. Record the Work ID, the question and the conclusion in the project's notes, or in its research documents when the
   conclusion lasts.
7. Mark the result of a `research` Work (an `investigate` one takes no mark) with `research_change`, in a session
   that has it, once it was used or set aside, within two days;
   `research_list` with `handled: overdue` names those that wait longer. Never call `research_clean` with `delete`
   unless the operator asked for it.

A citation check reports each quotation as one of these:

| State | Meaning | What to do |
| --- | --- | --- |
| `found` | The words are on the page. | Judge that the passage supports the claim, then use it with its link. |
| `not opened`: `quotation limit`, `address limit` | The text had more than the check reads; the page was not tried. | Open the page yourself and look for the words, or mark the claim as unconfirmed. |
| `not opened`: any reason but these and those of the next two rows, such as `HTTP 403`, `browser check`, `timed out`, `not text` | The checker got no readable page; a browser or client often can. | The same. |
| `not opened`: `words not in the text of the PDF` | The PDF was read, and its text lacks a passage: the PDF shows it otherwise, as in a table, or does not hold it. | Open the PDF and look for the words before you use the claim. |
| `not opened`: `not public`, `credentials in address` | The address is not a public one, or holds a login. | Do not open it yourself either; mark the claim as unconfirmed. |
| `not found` | The page opened without these words. | Drop only what rests on this quotation, not the report. |
| without a source | No address to check. | The same. |

A `research` succeeds whatever its last check finds, so read the check's block at the end of its result. An `attest`
fails when a quotation is not found, and the output of its step `attest` keeps the text, without states: `reason`
gives the counts and names only the first quotation not found: when it counts more as `not found` or `not opened`,
every other quotation is unconfirmed until you open it. In a check's block, a quotation without a source is only
counted, and a `not opened` line gives the address: find the words in the report by it. The unopened quotations of a
`research` are in the blocks of its `reports-<n>.citations` steps, and can also be in the block of its final result.
A finding copied into a document takes its link and its state along.

Owner, with an example Task: `docs/operations/work-and-clients.md`, "Ask for research".

## 1. Can System take it?

- **The Host is on this machine.** The server reaches it through a local socket, so a session elsewhere, such
  as a cloud session, cannot call it. If the tools are missing, try `system host status`. If a call says
  `not connected`, tell the operator and stop; a Host that was just started can say so for a minute or longer, so
  ask again first.
- **The repository is approved, where the Workflow needs it.** `research`, `attest`, `sort` and `brainstorm` without a
  `project` need no approval. `development`, `investigate` and `engineering` run only in a repository the operator
  listed on the Host, a `review` reads only a Work of one, and `project`, which a Schedule always gives, names one. To
  register one, follow [`docs/operations/setup.md`, "Add a
  Project"](../../../../docs/operations/setup.md#add-a-project): you prepare the row and try it; the operator approves
  it and the restart. To take one off: ["Remove a Project"](../../../../docs/operations/setup.md#remove-a-project). In
  a sandbox or not (`status`, `host.sandbox`), an approved repository holds no sensitive data. If this one does, do
  not ask for its approval: do this repository's work without System.
- **The Check passes before the first Task.** For a repository's first `development` Task, first run the block
  of [`docs/operations/setup.md`, "Add a Project"](../../../../docs/operations/setup.md#add-a-project), step
  "Prove the Check", and repair what it reports: a red Check found on a Worker's result reads as the Worker's
  fault. It runs the repository's code with the operator's access.
- **The work is committed.** A Worker starts from a commit (`ref`, by default `HEAD` of the repository path
  you give), so it sees nothing uncommitted.

Owner: `docs/decisions/ADR-0009-development-phase.md`.

## 2. What may a Task say?

- A `research`, `attest`, `sort` or `brainstorm` Task can go to outside websites: keep out of it what
  [Look something up](#look-something-up) keeps out of a question. With `project`, its Memory goes along.
- A `development` Task is shown whole on its pull request, which may be public.
- No Task holds a secret. Name a credential; never paste it.

Owner: `docs/decisions/ADR-0010-task-and-pull-request.md`.

## 3. Write the Task

The Worker does not see this conversation. It has the Task, the Project's Memory and, for `development`,
`investigate`, `engineering` and `review`, a checkout. Write down what you know that it needs.

A Task that comes from the operator's own words goes through the skill `intent` first (`packages/mcp/skills/intent/SKILL.md`):
what to look up, what little to ask, and how to compare the Task with what they said.

| Workflow | Required fields | Optional fields | Submit with |
| --- | --- | --- | --- |
| `development` | `title`, `goal`, `acceptance` | `context`, `constraints`, `branch`, `repairs` | `repository`, maybe `ref` |
| `investigate` | `title`, `goal`, `decides`, `evidence` | `context`, `constraints` | `repository`, maybe `ref` |
| `research` | `title`, `goal`, `decides`, `evidence` | `context`, `constraints`, `round` | `project` required with `round`, otherwise optional |
| `attest` | `title`, `report` | `decides`, `context`, `constraints` | maybe `project` |
| `sort` | `title`, `goal`, `known`, `results` | `context`, `constraints` | maybe `project` |
| `brainstorm` | `title`, `goal` | `context`, `constraints` | maybe `project` |
| `engineering` | `title`, `case`, `since`, `until` | `context` | `repository`, maybe `ref` |
| `review` | `title`, `reviews` (a Work ID) | `context` | neither `repository` nor `ref` |

`decides` is what the answer would change; `evidence` is what counts as an answer and what does not.
`sort` merges `results` into findings against `known` (one a line with ID and state) and reads no repository;
`goal` says how to sort and the exact form of the answer.
`round` is a pull request number; it needs a `project` whose workspace has a pull request destination.
When the Work succeeds, the Host posts its result on that pull request, which may be public.
`engineering` fits the question whether a running system keeps the limits of a case, from `since` to `until`.
Its `case` is the ID of `cases/<id>.yml`, or the path of the file, `<directories>/cases/<id>.yml`.

- **One whole Task.** Split work only for a reason, such as parts that are independent.
- **Each criterion is one the Worker can show by itself:** a test, a file and line, a command and what it
  printed. A merge, a deployment or the Host's own Check is not one.
- **One thing in each criterion.** For behaviour, name the entry point, the action and what a reader sees.
- **Scope.** `goal` says what must be true and why; `constraints` say what must stay as it is and what is out
  of scope.

```yaml
title: The export command writes CSV
goal: A user can open an export in a spreadsheet. Today the command writes only JSON.
context: The command is src/export.ts and its tests are tests/export.test.ts.
constraints:
  - JSON stays the default output.
  - The import command is out of scope.
acceptance:
  - id: csv-output
    requirement: "`app export --format csv` prints the records as CSV; a test runs the command."
  - id: unknown-format
    requirement: "`app export --format xml` prints the formats it accepts; a test runs the command."
```

Owner: `docs/operations/work-and-clients.md`, "Write a Task" and "Ask for research".

## 4. Submit once, then follow the ID

Call `work_submit` with the `key` `<item id>/<n>`, the item of `TODO.yml` and the next number not yet used for it
(`status/1`), so that the item moves by itself, and keep the Work ID in `HANDOFF.md`. A repair or a review of a Work
of the item needs no such key; a Work without a `repository` needs the `project` too. A full Host is no reason to do the work by hand, a web
search included: a submitted Work waits for its turn. Follow the Work with `work_show`:
`running` covers waiting, and `waiting` says for what. After a lost reply, a closed session or a restart of
the Host, look the Work up by its ID, or with `work_list`; do not submit a changed Task or a new `key` to get
it back. The list of `work_list` comes in pages (`packages/api/README.md`, "Lists in pages"). A `work_submit`
answered too late says in its error how to get the ID. The Host itself reopens a step it interrupted, once
(`packages/work/README.md`).

Wait with `work_wait`, calling again if `running`, or with `system work wait --work <id>` for a longer command (`docs/operations/work-and-clients.md`, "Wait for a Work").

## 5. Prove the result

The Worker's report is its own statement, and a passing Check covers only what the Check runs. Neither is
acceptance.

1. **Read the diff** of `candidate` against each criterion, and open the evidence the report names. For a
   text, open the sources that carry the decision: the citation check of `research` and `attest` looks for the
   quoted words on the page and does not judge whether they support the claim; nothing checks the quotations
   of `investigate`.
2. **Read the review on the pull request.** A `development` Work that opens a pull request
   has its change reviewed before it ends, by an Account that did not write it, which breaks code to try its tests
   and posts one comment; the Work repairs important findings itself, at most twice. Do not ask for a review or a
   repair while it runs. **Ask for a `review` Work** for what that leaves: a second review of a large change, and
   a head that a `repairs` Work, a person or a join with the base made. Try a new test yourself only when no
   review did. Leave the whole Check to the Host and CI; in a workspace without CI, run the Check on the join
   with the base before the merge. A later push needs a new review, unless it is only a merge of the base that git
   made without a conflict and nobody edited. Once as many reviews, by as many Accounts, as the merge needs have
   read the change
   whole, the `context` of the next names the last head they all covered and the earlier findings: it reads what
   changed since, not the whole again. A fault that the reviewer lists as older than the change and not made
   worse by it is work of its own; when reviews differ on that, it is an important finding.
3. **Repair the original Work that owns the pull request**, once for the findings of all reviews of the head: a `development` Task with `repairs: <original work id>`
   and the same `repository`, without `ref` or `branch`, even when the last change was itself a repair. Say
   what is wrong and how you saw it. It adds a commit to the same pull request.
   Without a pull request, submit a new Task: use the existing branch as `ref`; if the Check failed, use
   `candidate.commit`; if only the Worker's Attempt kept a change, use its `change.commit`. If nothing was
   kept, start from the original Work's `base.commit`.

If publishing failed, `publication` says why; fix the cause and call `work_publish`, which retries it, a review's
and a research round's comment included. It never publishes a replay, or a `development` Work admitted without a
destination.

Owner: `docs/operations/work-and-clients.md`, "From a Work to dev" and "Ask for a review".

## 6. After a failure

Find the cause in the record before you submit again: `reason`, then the failed step's Attempt (its report and
`log`), then the `stdout` and `stderr` of `check`. Then change what caused it. Without an explicit `key`,
the same request returns the same Work only while its `ref` resolves to the same commit; a moved `HEAD` or
branch starts a new Work. To retry the same request at the same commit after fixing an outside cause
(such as an Account out of quota), give a new `key`: the item's next number. Read any kept change before continuing from it (section 5).

Owner: `docs/operations/work-and-clients.md`, "Read a failed Worker's change".

## 7. When to ask the operator

**Ask first**, once, with your recommendation: approving a workspace, adding an Account, a merge (unless
`.agents/skills/orchestration/SKILL.md`, "Merge", lets you merge without asking), a release or
an update or restart of the Host, and anything that cannot be undone. The Host never merges. Record the answer
when it is given. A recorded answer stands for exactly its subject, also for the next Coordinator; when the head
of a pull request moves or a release would take a commit the answer does not cover, ask again unless a standing
rule covers it. A pull request the operator refused is asked again before any merge, whatever a standing rule
allows.

Owner: `docs/operations/work-and-clients.md`, "Record an operator's answer".

**Do not ask** whether to submit a Work in an approved repository, which Workflow to use, or whether to read,
review, repair or publish again: no operation of System waits for an approval. Decide, and say in your reply
which Work you submitted and what you proved.
