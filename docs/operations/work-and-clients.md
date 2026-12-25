---
type: operations
status: draft
summary: Submit and reopen Work by ID, find its evidence, and handle holds without retrying blindly.
decided-by: [ADR-0009, ADR-0010]
related: [governance/documentation]
---

# Use System through a client

Claude Projects or another MCP client may organize conversations and handoffs.
System owns the durable Work. A new thread should need the repository and Work
ID, not a transcript or the previous operator's credentials.

## Can System take it?

- **The Host is on this machine.** The server reaches it through a local socket, so a session elsewhere, such
  as a cloud session, cannot call it. If the tools are missing, try `system host status`. If a call says
  `not connected`, tell the operator and stop; a Host that was just started can say so for a minute or longer, so
  ask again first.
- **The repository is approved, where the Workflow needs it.** `research`, `attest`, `sort` and `brainstorm` without a
  `project` need no approval. `development`, `investigate` and `engineering` run only in a repository the operator
  listed on the Host, a `review` reads only a Work of one, and `project`, which a Schedule always gives, names one. To
  register one, follow [Add a Project](setup.md#add-a-project): you prepare the row and try it; the operator approves
  it and the restart. To take one off: [Remove a Project](setup.md#remove-a-project). In
  a sandbox or not (`status`, `host.sandbox`), an approved repository holds no sensitive data
  ([ADR-0009](../decisions/ADR-0009-development-phase.md)). If this one does, do
  not ask for its approval: do this repository's work without System.
- **The Check passes before the first Task.** For a repository's first `development` Task, first run the block
  of [Add a Project](setup.md#add-a-project), step
  "Prove the Check", and repair what it reports: a red Check found on a Worker's result reads as the Worker's
  fault. It runs the repository's code with the operator's access.
- **The work is committed.** A Worker starts from a commit (`ref`, by default `HEAD` of the repository path
  you give), so it sees nothing uncommitted.

## Write a Task

A Task is met when its Worker reports every acceptance criterion `met` with
evidence. The fields of a Task are in
[ADR-0010](../decisions/ADR-0010-task-and-pull-request.md#the-task); these
rules make one that can be met. A development Task may also give `branch`, for
example `branch: feat/workflow-uses-workflow`, to name its purpose in branch and
pull request lists; the Host adds a Work suffix according to its
[branch rule](../../packages/work/README.md#branch-names). Omit it on a repair,
which inherits the original Work's branch.

The Worker does not see the Coordinator's conversation. It has the Task, the Project's Memory and, for
`development`, `investigate`, `engineering` and `review`, a checkout. Write down what you know that it needs. A Task
that comes from the operator's own words goes through the skill
[`intent`](../../packages/mcp/skills/intent/SKILL.md) first: what to look up, what little to ask, and how to compare
the Task with what they said.

- **One whole Task.** Split work only for a reason, such as parts that are independent.
- **Scope.** `goal` says what must be true and why; `constraints` say what must stay as it is and what is out
  of scope.
- **Every criterion is one the Worker can show by itself, with what it is
  given.** Its evidence is something a reader can open: a test, a file and line,
  a command and what it printed. What only the Host or the Coordinator can
  establish is not a criterion: the Check Verdict (the Host runs the Check on the
  exact candidate, and only that run is a Verdict), a merge, a deployment, how
  long the whole Check takes, a run against the real git host or a real agent CLI. The Coordinator proves a
  merge and a deployment after the merge; a review checks the others. A Worker that cannot show a criterion
  reports it `blocked`, and the Work
  fails although the work may be done.
- **A criterion about behaviour names its entry point, the action and the
  observed result.** The entry point is what a user calls: a command, an MCP tool
  or a Host operation, not an internal function. The criterion says what is done
  there and what a reader sees. A criterion about a document names the code or
  test that holds each new statement. Without the rule, "Publishing a failed Work
  again opens one pull request" leaves the Worker to choose the entry point; with
  it: "Run `system work publish --work <id>` (MCP: `work_publish`) on a Work whose
  publication failed; `system work show --work <id>` then reports one pull request
  number." The operator decided to judge this rule after ten pull requests whose
  Tasks follow it: six or more merged without a repair is a sign that it helps.
- **Four more cases each get a criterion that says what the reader sees:** the action fails or is
  cancelled halfway; the input is not of the form; there is more than the answer can hold, also as many
  small items; something else changes the same thing at the same time, arrives out of order, or was left
  by an earlier run. The Worker shows each by a run. Leave out a case that cannot happen, and say why in the Task.
- **A Task does not contradict what the Host tells every Worker.** The prompt
  says where the Worker works and what it runs before it reports
  ([runtime](../../packages/runtime/README.md)). Where a Task says otherwise, the
  Worker follows one of the two and reports the other.
- **A criterion asks for one thing.** A criterion that holds two requirements is
  reported `met` or not as a whole, and the report does not say which half
  failed.
- **In a Task file, quote a text with ` #` in it, or write it as a block with `|`.**
  In YAML a space and `#` begin a comment, so of `goal: The report of PR #252 is wrong`
  only "The report of PR" is the value. The command line
  [refuses such a value](../../packages/cli/README.md#use) and names the field.
  MCP takes the Task as an object, where `#` is a character like any other.
- **A Task holds nothing that may not be published.** The Task is published with
  the pull request; what that rules out is in
  [ADR-0010](../decisions/ADR-0010-task-and-pull-request.md#the-pull-request).
- **A repair Task names the review and what to do about it**, in a few lines. The Worker is given
  the text of each `review` Work of the head the repair starts from, and, when it
  does not go on in the session, the Tasks and reports of the earlier Works
  ([the record](../../packages/work/README.md#repairs-and-publication-safety)). What was found in
  another way (by you, by CI, in a comment on the pull request) stands in the Task with how it was seen: the command,
  the input, what came back.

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

### The fields of each Workflow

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

## Submit once

1. Identify the repository, intent, scope and observable success criteria,
   written as [a Task](#write-a-task) a Worker can meet. Name what may be
   changed or published before execution. Use read-only verification
   when checking an existing candidate; it is separate from approval and merge.
2. Review the approved repository policy and supported Workflow, then submit.
   The Work pins the subject, effective policy and criteria. A local preflight
   is feedback, not the recorded Verdict.
3. Keep the Work ID and admission receipt. If the call drops before the response,
   resolve the original request or look up the existing Work before resubmitting.

Call `work_submit` with the `key` `<item id>/<n>`, the item of
[`TODO.yml`](coordinator-notes.md#the-list-of-the-work) and the next number not yet used for it
(`status/1`), so that the item moves by itself, and keep the Work ID in `HANDOFF.md`. A repair or a review of a Work
of the item needs no such key; a Work without a `repository` needs the `project` too. A full Host is no reason to do
the work by hand, a web search included: a submitted Work waits for its turn. Follow the Work with `work_show`:
`running` covers waiting, and `waiting` says for what. After a lost reply, a closed session or a restart of
the Host, look the Work up by its ID, or with `work_list`; do not submit a changed Task or a new `key` to get
it back. The list of `work_list` comes [in pages](../../packages/api/README.md#lists-in-pages). A `work_submit`
answered too late says in its error how to get the ID. The Host itself reopens a step it interrupted, once
([work](../../packages/work/README.md)).

### After a late answer

A client waits 30 seconds for the Host. A `work.submit` answered later than that
fails with `not_answering`, and the Host may still admit the Work. The error
names no Work ID and says which of two steps gives it:

- **Send exactly the same request again** when it has a `key`, when it names no
  repository and no pull request (`research`, `attest`, `brainstorm`), or when
  its `ref` is a full commit ID. The answer is that Work's ID, and it stays one
  Work. If the request sent again is refused or late too, find the Work as
  below. A keyed review or repair is one that can be refused: it is checked
  against its pull request before the key is looked up, so a pull request merged
  or closed since refuses it.
- **Otherwise do not send it again.** Without a `key` the Host derives one from
  the commit it reads, so a `HEAD`, a branch, a reviewed pull request or a
  repaired branch that has moved since would start a second Work. Find the Work
  as below.

To find the Work, use `work.list`, which gives the newest first,
[in pages](../../packages/api/README.md#lists-in-pages): among those admitted since
the time the error gives, or earlier if the request was also sent before that, it
has the title sent (a row holds
[at most its first 200 characters](../../packages/api/README.md#lists-in-pages)), and its Task, named by `work.show` and read with
`artifact.read`, is the one sent. A busy Host can take a while to admit it, so if
none is there yet, look again; if it stays absent, ask the operator.

A `key` of your own on every submission makes the first step the right one.

## Wait for a Work

Run `system work wait --work <id> [--limit <seconds>]` to wait until a Work
ends. The limit is positive seconds, may exceed 30 seconds, is at most
31536000 (one year) and defaults to 3600 (one hour). The command repeats Host
calls until that limit, prints only the final JSON object (`id`, `status`, and
`reason` when present) on stdout, and exits 0 for `succeeded`, 4 for `failed`,
or 5 when the limit passes with `running`. An unknown Work stays exit 1 and
usage stays 2. A shell or client may run the command in the background and handle
its completion.

A call the Host answers too late (`not_answering`) is sent again until the limit.
Each call has what is left of the limit and 2 seconds more, at most 30 seconds, so a
Host that does not answer ends the wait about 2 seconds after its limit at the latest.
If no call was answered by then, the command exits 1 with `not_answering`;
otherwise it gives the last answer. No Host, or a Host that stops while the
command waits, ends it with exit 3. The Work goes on when the Host is back: run
the same command again then.

Through MCP, call `work_wait` with `{ "work": "<id>" }`. One call waits at most
20 seconds and returns the same small object; if its status is `running`, call
it again. The optional `limit` can shorten that call. A Work that already ended
answers at once through either route. Both are read-only and safe to repeat;
a disconnected client leaves no wait behind, and a Host stop does not await it.

Waiting ends at the Work's terminal status. It does not wait for publication,
which happens afterwards and can fail separately. Open `work_show` (command:
`system work show --work <id>`) for the whole record, result, Check and publication.

## Ask for research

Research has two kinds. Use `research` to ask sources outside the project: pages
opened on the web. Use `investigate` to ask the project's own sources: files in a
repository at a pinned commit. Both take a Task with required `title` (one line),
`goal` (the question as text), `decides` (text: what the answer would change) and
`evidence` (text: what counts as an answer, and what does not), with optional
`context` (text) and `constraints` (a list). When to ask at all is in the
[skill `system`](../../packages/mcp/skills/system/SKILL.md#look-something-up).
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

Keep a question small enough for the check to open all it quotes: it reads a
limited number of quotations and addresses of each text
([limits](../../packages/verification/README.md#citation-workers)), and with many
questions in one Task the later ones can go unchecked. One question and a cap on
the quotations keep a report within them:

```yaml
title: Which of two retry methods suits a client of a rate-limited service
goal: Compare fixed-delay retry with exponential backoff and jitter for many clients of one rate-limited service.
decides: Which method our client design document names.
evidence: >
  Official documentation or published measurements count; a forum post alone does not. At most 15
  quotations, those that carry the decision.
```

For `research`, give Accounts the capabilities `research.investigate` and
`research.synthesis` whose Workers can open pages: today the website Workers.
By default every provider with a regular Account that offers `research.investigate` is asked for one report, and at least two reports are asked for; providers with only [stand-by](../../packages/work/README.md#routing) Accounts are counted only when the regular ones are of fewer than two providers:
to add a source or take one away, change that capability, not the Workflow. To choose how many reports a research asks
for, add `--reports <number>`, from 2, or set `reports` in a [Schedule](execution-and-portability.md#schedule-as-a-coordinator).
Each report comes from another Account, of a provider not used yet as long as one can work, then of one already used; an
Account that is out of quota, signed out or overloaded is replaced by the next ([how lanes are filled](../../packages/work/README.md#lanes)).
A busy Account of an unused provider is waited for only while fewer than two providers have a report running or done.
Asking for more than there are able Accounts does not fail the Work: its `reason` says how many are missing.
At least two reports by different Accounts are needed: with fewer Accounts the Host refuses the Work, and with fewer
reports the Work fails and says how many there were. Different providers are preferred, not required: when all reports
are by one provider, the Work's `reason` and its comment on a [round](#follow-research-on-a-round) say so and name it.
To keep one Account writing the synthesis and have another step in when it cannot, name `research.synthesis`
under `standby` on the second website Account ([settings](../../packages/website/README.md#the-rows)).
System grants no extra tools to an Account ([Runtime tools](../../packages/runtime/README.md)).
Submit with `system work submit --workflow research --task question.yml`.
The Host refuses `repository` and `ref`. Optionally give `--project <name>`, an
approved workspace's Project, to give every step its Memory
([a round](#follow-research-on-a-round) needs it). Only a research Task may name `round`.

For `investigate`, give `investigate.report` to Accounts whose Worker reads a
checkout: today Claude Code and Codex. Submit with
`system work submit --workflow investigate --repository <workspace> --ref <commit> --task question.yml`.
The repository must be an approved workspace; omit `--ref` to pin `HEAD`. The Host
refuses a ref that names no commit, as for development. It pins the Project's Memory
and gives the Worker a worktree at that commit. `work show` shows the pinned tree in
`source`. The Work returns text, with no integration, Check or publication. It cites
opened files by repository path and lines with verbatim passages, says what it did
not find and changes nothing that lasts. No citation Verifier checks these passages.

Read either kind's last text Artifact through `work.show`'s `result` and `artifact.read`.
Both are asked to say in the first line whether what `decides` names has to change: `Decision: change needed`,
`Decision: no change needed` or `Decision: cannot tell`. Then come the support for it and a line such as
`Evidence: 2 of 3 found; missing: the cost`, which counts the points that `evidence` asks for. They close with
`Findings`: proposals resting on supporting passages, or that no change is suggested. A Worker states all of
this; no program judges it. Name the points one by one in `evidence`, so that they can be counted.
For `research`, `system research list` and `system research show --work <id>` give the first line as `outcome` and the
count as `points`, and leave out one that they cannot read ([fields](../../packages/api/README.md#a-research-result)).
`research` up to version 10 and `investigate` up to version 3 ask for no such first line, and for an `Evidence:` line that says
`found`, `partly found` or `not found`; for `research` the two commands show that as `evidence`, and `show` adds `missing`.
For research, the synthesis reads every report, named by the Account that wrote it, with its citation block and
keeps the found passages of the claims it keeps by label; a deterministic `quotations` step writes each
passage and its address in its place. The deterministic
[citation Workers](../../packages/verification/README.md#citation-workers) fetch public
pages separately and append a Verdict block bound to the report text. The result holds only
passages found when the reports were checked, and says where it left out a statement without one. The last
step opens the pages again: its block names each passage that is no longer there and each page that did not
open, and the Work succeeds. Open such a page yourself when the decision rests on it.
Citation matching does not judge entailment or establish acceptance.
The pages a report quoted and the check did not open are listed in that report's own
block, the output of its `reports-<n>.citations` step; a Work that the gate failed
keeps the text it checked as an earlier step's output, without the gate's block.
The [Workflow definitions](../../packages/work/README.md#investigate-and-research)
name the steps of both kinds.

To check a report written elsewhere, such as a Deep Research export from a chat app,
submit `attest` with the report as `report`:
`system work submit --workflow attest --task report.yml`, where the Task has `title` and
`report`, and optionally `decides`, `context` and `constraints`. It uses the same
`research.investigate` Accounts as `research`, one of them for the Work. Its result lists
each claim with the passage of its source, says which claims did not hold, and carries the
citation block; words absent from an opened page fail the Work.

To sort research results into findings without reading a repository, submit `sort`:
`system work submit --workflow sort --task sort.yml`. The Task has `title`, `goal` (how to sort and the exact form of
the answer), `known` (the findings already listed, one a line with ID and state, or that there are none), `results` (each
under its Question and Work ID), and optionally `context` and `constraints`. It goes to an Account that offers
[`findings.sort`](setup.md#let-an-account-sort-research-results), which can be a website Account: the Task, and with
`--project` the Project's Memory, can go to outside websites, so put nothing private or sensitive in it. The result is
the sorted text. It settles nothing that only the code can: the Worker is asked to mark such a finding as one to check, for `investigate`.

### The states of a citation check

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

### Read results in a repository of your own

To read the results of many Topics as files, on one pull request a Topic in a private repository that is no
workspace of the Host, list the repository in `reports.yml` in the Host home, name the Questions
`<topic>--<question>.yml` and run the [`reports` command](../../packages/reports/README.md) from a timer.
Read the pull request, edit it outside the markers if you like, and merge or close it yourself.

### Follow research on a round

Research on one Topic, asked by a Schedule one Question a Work, is followed on one pull request: a Round. A Topic that serves a decision is closed when the decision is taken; one that watches something System depends on stays open. A
Coordinator opens the round as any pull request to the workspace's base (for example one that holds the topic and its
Questions) and gives its number as `round` in the Topic's [Schedule settings](execution-and-portability.md#schedule-as-a-coordinator), with `project` naming a workspace that has a
`pullRequest` destination. Its Questions go in `<Host home>/projects/<project>/schedules/<name>/`; the Host writes the Round into each Task. For a hand submission, put `round` in the submitted Task. The Host refuses a round without either, and a `round` that is not the number of a pull request, written as digits or as a number. When a Work succeeds, the Host posts its stored result as one comment on that pull request: the first
line names the Work and the research version, the list gives the Artifact IDs of the Task, each step's output with who wrote it (a citation note also says whose report it is for) and the
result, which `system artifact read --artifact <id>` opens on the Host that ran the Work. The comment refers to no issue, pull request or discussion of any project, so it adds nothing to their pages: an address is shown as code, and a short form such as `owner/name#12` makes the Host post the result as written in a fence. A result too long for a comment is cut at a line end after a note that names its Artifact. `work show` gives the
comment's address; if the pull request was closed, reopen it and run `system work publish --work <id>`. The Host
opens no pull request, commits nothing and never merges it: read it for its findings. Its Works are counted under
`research` in the report and in no pull-request figure.

## Judge a running system

`engineering` answers whether a running system keeps the limits written for it, also when faults are injected.

1. **Write the case and merge it** before the window it will judge, as `cases/<id>.yml`
   or `<directories>/cases/<id>.yml`, such as beside the package whose commands it runs
   ([format](../../packages/verification/README.md#engineering-workers)). Review its two commands as code that runs
   as the operator: `measure` may only read the serving Host, and `faults` works on a scratch Host it starts itself.
2. **Submit** with `system work submit --workflow engineering --repository <workspace> --ref <commit> --task judge.yml`,
   naming the commit the system runs:

   ```yaml
   title: Does the system keep its limits
   # For cases/small.yml; a case elsewhere by its path, such as packages/x/cases/small.yml.
   case: small
   since: 2026-01-01T00:00:00Z
   until: 2026-01-08T00:00:00Z
   ```

   One Account needs [`engineering.report`](setup.md#let-an-account-explain-an-engineering-result).
3. **Read the table** at the start of `result`, not the report's words, for what holds. A Work that succeeded can say that
   the case does not hold. For a limit `not measured`, the table gives the reason; the outputs of `measure` and `faults`
   hold the end of what each command printed. The report's proposals are for you to turn into Tasks.

A Work whose Host stops during a program step fails, because no second Worker offers that step: submit it again with
another `--key`. The same holds for a [citation step](../../packages/verification/README.md#citation-workers), unless it is
of a pool that goes on without it.

## Reopen and decide

| What the record says | What to do |
|---|---|
| Running or waiting | Distinguish an active Attempt from waiting for resources. Detaching or reconnecting does not cancel Work. After a Host stop, follow this same Work ID: a lost or cancelled Attempt reopens its step once, after settlement for a killed Host, with another Worker or the Check on the same candidate. Do not submit the Task again while the Work is running. Where no other Worker offers the step, as for a [citation step](../../packages/verification/README.md#citation-workers) or a [program step](#judge-a-running-system) of an Engineering Work, the Work [ends failed](recovery-and-releases.md#recover-safely), unless a pool goes on without the step, and is then submitted again. |
| Held | Identify the missing evidence or authorized decision, who can supply it and what exact subject it concerns. A hold is not a pass. |
| Terminal | Read the exact Artifact and any applicable Verdict. In the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase), a Check Verdict covers only the candidate it exercised. Without a Verifier Verdict, show the wider result as unverified and record any manual acceptance separately. A successful run alone is not a merge. |
| Cannot reach the same Host | Say **not connected**. Do not infer state from a previous chat or start a new Work to recover the old one. |

Handoff: give the next Coordinator the repository, Work ID, last observed event
sequence and current Artifact/Verdict references when known. An earlier pass
does not establish the verdict on another subject or policy. A Coordinator taking over
must inspect current state. A handoff does not by itself transfer authorization:
only a [recorded answer](#record-an-operators-answer) holds for the next
Coordinator, for its subject alone.

A takeover is complete when the Coordinator can name each Work in flight, each pull request and what it waits for.
At a handover, tell the operator what changed for them and what needs their decision, each decision once, with your
recommendation.

## Record an operator's answer

A Coordinator writes an operator's answer down when it is given, with the time (date,
time and zone) and the operator's words as they were said. A merge approved on the
dashboard is recorded by the command instead, without the operator's words.

| Answer to | Recorded in | It names |
| --- | --- | --- |
| A merge, also of a batch approved at once | A signed comment on each pull request the answer covers: its first line names the role and model, such as `**Coordinator (model name)**` | The head commit of that pull request |
| A merge [approved on the dashboard](../../packages/ui/README.md#approve-a-merge-on-the-page) | A comment that the [command](../../packages/ui/README.md#merge-what-the-operator-approved) writes before it sends the merge. It starts `**Dashboard (approve command)**`, says that the operator "approved on the dashboard" the merge of that head with the time in UTC, not that it was merged, and holds no login, name or words of the operator | The head commit of that pull request |
| A release | A line in `HANDOFF.md` | The commit to be released; for a [batch asked about before its merges](../../.agents/skills/release/SKILL.md#1-ask-once), each pull request with its head commit, and the release commit once they are merged. This line does not replace the comment on each pull request |
| A standing rule, such as how merges are approved | `coordinator.md` | What the rule covers |
| Anything else asked once, such as approving a workspace or adding an Account | A line in `HANDOFF.md` | What was asked about |

The files are a [project's notes](coordinator-notes.md), and each project has
its own. A pull request may be public: quote in the comment only
what answers the question and may be published. Rely only on a comment posted from
the account the Coordinator posts with; the command posts with the account of `gh` on
the Host's machine. The command writes its comment first and sends no merge without it, so
no merge of the command is without its record. A comment of the command on a pull request
that was not merged by it records an approval, not a merge: it holds for the head it names
alone, and [what it means](../../packages/ui/README.md#merge-what-the-operator-approved) is
with the command.

A recorded answer holds for the next Coordinator for exactly its subject and no
wider: a merge answer for that pull request at that head, a release answer for that
commit or that batch, a standing rule for what it says until the operator changes
it. A yes is not a yes to the next pull request, a later commit or a step it did
not name, and a no holds the same way. When the head has moved, from a repair or any other push, the
merge answer no longer covers the pull request: read the new head, then ask again
and record the new answer, unless a standing rule covers it. A pull request the
operator refused is asked again before any merge, whatever a standing rule
allows, also after its head has moved. A release of a commit
the answer does not cover is asked again in the same way. An answer that is not
recorded as above is asked again.

## Read a failed Worker's change

An Attempt of a change step that did not succeed can leave a kept commit when:

- it ends with a valid final result but reports `blocked` or a criterion not met;
- it reports `done` and its capture is not whole: something could not be added or is a repository of its
  own ([what a capture takes](../../packages/runtime/README.md#what-a-capture-takes)). The kept commit has the rest;
- it is cut off because the Worker is unavailable (such as out of quota, signed
  out or overloaded);
- it is cut off by the time limit;
- it is `cancelled` or `lost`: the Host stopped or was killed. Its reason says so when
  nothing could be kept.

Invalid results and other CLI failures keep nothing. An Attempt whose files equal the base has
no commit, also when something was left out. The kept commit is never the Work's candidate: no Check, branch or pull
request follows from it. After an unavailable Worker or a stop of the Host the step goes to another
Worker, which starts from the kept files and finishes the work, so the Work can
still succeed with one commit on its base. `startedFrom` on that Attempt in
`work show` names the kept commit it was given. If that commit is gone from the
repository, the Attempt starts from the Work's base. A cut-off Worker's files may
be half written, and the next Worker is told so. Use the steps below when the
Work has failed.

1. Run `system work show --work <work id>`. Read the Attempt,
   its reason, report (absent when it was cut off) and optional `change.commit`. A capture failure is included
   in the reason alongside the step failure.
2. In the approved repository, run `git show <commit>` to read that exact change.
   When the capture was not whole, the `Left-Out` line of its message names what is missing, the first three paths at most.
   The commit is one commit on that Work's `base`, which for a repair is the
   pull request head it pinned.
3. Write a Task that names the failed Work and what remains to be done, then run
   `system work submit --repository <repository> --task <task.yml> --ref <commit>`.
   The new Work pins the kept commit as its base, and its Worker starts with
   those files. What was left out is not among them, or is an earlier version: the Worker's version
   went with the Attempt's directory. The Task then says to make it again where it is needed, readable and without a `.git` of
   its own. This submits a separate Work; it does not resume the failed one.
   For a failed repair, submit a new repair instead, with
   `repairs: <original work id>` and no `ref`: a plain Task from the kept commit
   would open a second pull request. The new repair starts from the pull
   request's head, without the kept change, so its Task asks for the whole
   change and may name the kept commit to read.

## Prove the result

The Worker's report is its own statement, and a passing Check covers only what the Check runs. Neither is
acceptance.

1. **Read the diff** of `candidate` against each criterion, and open the evidence the report names. For a
   text, open the sources that carry the decision: the citation check of `research` and `attest` looks for the
   quoted words on the page and does not judge whether they support the claim; nothing checks the quotations
   of `investigate`.
2. **Ask for a [`review`](#ask-for-a-review) Work** when the Work has an open pull request. An Account that did not
   write the change reads it, breaks code to try its tests, and is named in the pull request's one comment on its reviews. Read its [whole text](#ask-for-a-review), of which the comment shows only the important findings. Try a new test yourself only when no
   review did. Leave the whole Check to the Host and CI; in a workspace without CI, run the Check on the join
   with the base before the merge. A later push needs a new review, unless it is only a merge of the base that git
   made without a conflict and nobody edited. Once as many reviews, by as many Accounts, as the merge needs have
   read the change
   whole, the `context` of the next names the last head they all covered and the earlier findings: it reads what
   changed since, not the whole again. A fault that the reviewer lists as older than the change and not made
   worse by it is work of its own; when reviews differ on that, it is an important finding.
3. **Repair the original Work that owns the pull request**, once for the findings of all reviews of the head: a
   `development` Task with `repairs: <original work id>`
   and the same `repository`, without `ref` or `branch`, even when the last change was itself a repair. Say
   what is wrong and how you saw it. It adds a commit to the same pull request.
   Without a pull request, submit a new Task: use the existing branch as `ref`; if the Check failed, use
   `candidate.commit`; if only the Worker's Attempt kept a change, use its `change.commit`. If nothing was
   kept, start from the original Work's `base.commit`.

## After a failure

Find the cause in the record before you submit again: `reason`, then the failed step's Attempt (its report and
`log`), then the `stdout` and `stderr` of `check`. Then change what caused it. Without an explicit `key`,
the same request returns the same Work only while its `ref` resolves to the same commit; a moved `HEAD` or
branch starts a new Work. To retry the same request at the same commit after fixing an outside cause
(such as an Account out of quota), give a new `key`: the item's next number. Read any
[kept change](#read-a-failed-workers-change) before [continuing from it](#prove-the-result).

## From a Work to `dev`

For a workspace with a [pull request destination](setup.md#add-a-project), the
Host records the finished Work and its branch, then pushes the candidate that
passed its Check and opens a draft pull request to the configured base
([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md)). It uses the Task's
title. The Markdown body starts with `System Host: Work <id>`, then says under
What changes the Task's goal and the Worker's summary, which is its own statement
and not a Verdict; under Acceptance criteria each criterion with the status the Worker
reported; and under Check the Verdict, commit and minutes. Details holds the rest,
folded: the other fields of the Task, the Worker's evidence for each criterion, and the
record of the Work with the Check's command and output hashes, the Workflow, tier,
base commit, and each Attempt's Worker and usage. A part with nothing in it is left out.
Each Task field outside the
table, and the Worker's summary, stands under a smaller heading of its own.

Worker statements are inert fenced text: mentions, issue references and markup
cannot act on GitHub. A Task field that could reach past its place, or that holds a
heading of its own, is fenced too.
Only Worker statements have paths mapped to repository
paths or redacted for [other absolute paths](../../packages/work/README.md#paths-in-published-text); a path under the home or the temporary
directory is redacted wherever it stands, and so is one in the title. Memory is excluded:
a line of it that a Worker's statement quotes verbatim (at least 20 characters) is posted
as `[line of the Memory]`; a paraphrase is not caught. The exact form is in the
[package's README](../../packages/work/README.md).

1. Reopen with `system work show --work <id>`. Read the Work's result and the
   `publication` attempts separately. Its number and URL are recorded; its
   open, draft, closed or merged state is read from GitHub for this response.
   An unreachable GitHub gives unknown with the reason, leaving the Work readable.
2. If publishing failed, fix the reported cause and run
   `system work publish --work <id>` (MCP: `work_publish`). No timer retries it.
   The Host finds an existing pull request before creating anything and never
   replaces a closed or merged one. Multiple matches or another base stop the try.
   It retries the comment for a review, a repair or a research round too, and never publishes a
   replay, or a `development` Work admitted without a destination.
3. Review on the pull request with a comment review. The first line of a comment
   an agent writes names its role and model, such as `**Coordinator (model name)**`.
   Post proof of the tests: what ran for real, and each test deleted, skipped,
   loosened or isolated.
4. To fix what review found, submit a new development Task with `repairs: <work id>`
   naming the Work that owns the pull request. Omit `ref`: the Host fetches and pins
   its remote head, including human commits. A passed repair pushes to that branch
   and gets its line in the [one comment](../../packages/work/README.md#the-comment-on-reviews-and-repairs) on the pull request's reviews and repairs; its Task and report are read with `system work show --work <id>`. It
   [waits for the Account that wrote the change](../../packages/work/README.md#repairs-and-publication-safety), also while others are idle,
   and `waiting` names that Account; at the same tier it goes on in that session when the Worker still holds it.
   Another Worker takes it when that Account is out of quota, signed out, gone from the settings, resting for longer than
   a step waits, or does not offer the tier, and also when that Account may not be asked again for this step: its Attempt was
   stopped with the Host, or the service was overloaded a second time. That Worker gets the earlier Tasks, the reports and the reviews. If the branch moved or the
   pull request was closed or merged while the repair waited, the Work [ends as `failed` before a Worker starts](../../packages/work/README.md#repairs-and-publication-safety),
   and `reason` says which. If the branch moves later, the plain push is refused. Submit a new repair while the pull request is open. Nothing is forced.
5. When the check named `check` has passed and no conversation is open, and either
   the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) allows the
   merge or the operator said yes to it, the Coordinator marks the pull request
   ready and squash-merges it. A yes does not lift the hold of a noted correction;
   the merge rule says when that hold ends. The Host never merges, deletes a remote branch,
   or edits or closes a pull request.

   The operator's approval can also be carried out without a Coordinator, by the
   [button of the dashboard](../../packages/ui/README.md#approve-a-merge-on-the-page),
   which calls the
   [command of `ui`](../../packages/ui/README.md#merge-what-the-operator-approved). A
   Coordinator does not run it: it merges as above.

A workspace without a destination keeps a local branch and says why no pull
request was opened. There the Coordinator may push the branch and open the draft
by hand, with the same body described above. Failed Works and failed Checks
publish nothing. Of the Workflows that change no repository, a
[review](#ask-for-a-review) is named in the one comment on its pull request and a research with a
[`round`](#follow-research-on-a-round) posts a comment; the others publish nothing.

### Clear a conflict with `dev`

The Coordinator that follows the Work owns a conflict of its pull request with `dev`.

1. Fetch, and in a scratch worktree at the newest remote head of the pull request,
   merge the newest `dev`; never rebase or force-push its branch.
2. Resolve there text both sides only added or moved, or one side renamed and the other uses.
   For a choice about behaviour, a repair Work whose Task names both changes comes first;
   then make the merge of step 1 and take the repaired text for those lines.
3. Run the typecheck and the tests of each package that both sides changed. `git grep` each name that
   either side added, renamed or removed, and correct in this merge a document that says otherwise, a
   test that repeats another, and a test that holds the old source text.
4. Push. The new head needs everything that
   [step 6 of the skill](../../.agents/skills/orchestration/SKILL.md#6-merge) asks. The
   `context` of its review names each side's added rule, for the reviewer to break.

## Ask for a review

`review` is a Workflow that changes no repository. A Worker whose login is
[no writer of the change](../../packages/work/README.md#review) reads a pull request the Host recorded, at its head, against
the Task, and the Host brings the one comment on the pull request's reviews and repairs up to date. A Coordinator submits it after
a pull request is opened, and again after a repair or a human commit; the Host
starts none.

1. **Let an Account take it.** Give the capability `review.finding` to an Account
   other than the one that writes ([setup](setup.md#ask-for-a-brainstorm)).
2. **Submit.** Write `review.yml` with `title`, `reviews: <work id>` and optionally
   `context` (what to look at; after a repair, where
   [step 5 of the skill](../../.agents/skills/orchestration/SKILL.md#5-prove-the-result)
   allows it, the last reviewed head and the earlier findings), then
   `system work submit --workflow review --task review.yml`. Give no repository or
   ref. The Host refuses a Work that is unknown, has no recorded pull request or
   whose pull request is not open, and pins the head it reads.
3. **Read it.** `system work show --work <id>` gives the pull request, the comment's
   URL, the Worker and model that wrote the review, and its `result`:
   `system artifact read --artifact <result>` opens the whole text. The
   [comment](../../packages/work/README.md#the-comment-on-reviews-and-repairs) says whether the
   newest head is clean, has one line for each review and repair, and shows the important findings on that head,
   as far as 2,500 characters hold them. Its state is that of the head it names: a push by somebody else changes it only when the
   Host writes the comment again. If writing it failed, fix the
   cause and run `system work publish --work <id>`; the comment stays one.

A review informs whoever merges: it says whether each criterion's evidence holds,
whether the change [keeps the written architecture](../../packages/work/README.md#review),
what was run for real, what was broken and what went red, which tests were deleted,
skipped, loosened or isolated, ranked findings and, apart from them, the faults it judges
older than the change and not made worse by it. It never runs the whole Check, whose
recorded Verdict is in its Evidence. It is no Verdict, merges nothing and blocks
nothing; the Coordinator still decides. It is about the head it read: a later push needs a new review, unless
[step 6 of the skill](../../.agents/skills/orchestration/SKILL.md#6-merge) counts the
earlier one. A review whose `context` names the last reviewed head reads what changed since
then, the code that this touches and whether each earlier finding is closed. It leaves out
only what a merge of the base brought in without a conflict, and it reads the whole
change when more than half of it is new since then. Without that head it reads the whole. With
only the writer's Account offering the capability, the Work fails and says so.

## Run a recorded Task again

`system work submit --replay <label> ...` runs a Task again as a replay: the same Task on the same commit is a Work of its own under each label, and the same label finds that Work again. The Host carries it like any Work (the Worker, the Check, the [recorded branch](../../packages/work/README.md#branch-names) in the repository, using the Task's `branch` with its Work suffix or `system/<work id>` without it) and publishes nothing, whatever the workspace names; `work show` gives `replay` with the label. A `review` and a repair cannot be replays. The [replay set](../../.agents/replay/README.md) holds recorded Tasks with their base commits.

## Read the report

`system work report [--since <time>] [--until <time>]` (the MCP tool `work_report`) gives one JSON object for
a period. A Work is in the period by its admission time: at or after `since`, before `until`; without bounds,
every Work the Host holds. A bound is a date alone (`2026-12-01`, the start of that day in UTC) or a date and a time
that ends with `Z` or an offset (`2026-12-01T08:30:00+07:00`); a time without its zone is refused. It is computed when asked from the Work records and from the git host, which is
asked for the pull requests the period recorded by their numbers, however old they are, at most 100 of one repository in
one call. A pull request the git host does not name, and every one of a call that fails (`gh` missing or signed out, the
git host out of reach, no answer in 10 seconds), is under `pullRequests.unknown` with the reason, and the rest of the report is given; [a long list is cut](../../packages/api/README.md#the-unknown-pull-requests-of-the-report). The report
itself is not stored; `weeks` is computed from the [quota readings](../../packages/work/README.md#quota-readings) the
Host keeps.

A pull request and the Works on it are one group: the Work that opened it and each repair that names that Work. A repair is counted when it names the Work that opened the pull request, whether or
not its own commit reached the pull request: a repair that failed is still a repair Task of that pull request, in
`repairWorks`, in `mergedWithoutRepair` and in the cost.

- `works`: how many, by Workflow and by status.
- `workflows`: one entry for each Workflow with Works in the period, by its ID, to read what `research` takes beside
  `development`. `workflow` is the ID, all its versions together, and `works` how many Works. `attempts`, `durationMs`,
  `inputTokens`, `outputTokens`, `costUsd`, `attemptsWithoutUsage` and `attemptsWithoutCost` sum the Worker Attempts of
  those Works, failed ones and repairs included, with the meaning they have in `acceptedOutcomes`. Replays, Checks and
  the steps the Host does itself are left out, as in `projects`. Website Accounts report no tokens, so between a
  Workflow that they carry and one that they do not, only Attempts and Worker time compare: token figures of 0 are
  figures not reported.
- `pullRequests`: recorded, and open, merged and closed now; `mergedWithoutRepair`; `repairWorks` and
  `repairsPerPullRequest`; `unknown`.
- `acceptedOutcomes`: the groups whose pull request is merged, and the input tokens, output tokens, cost and
  Worker time of every Worker Attempt of those groups, failed ones and repairs included. A figure a Runtime did
  not report is not guessed: `attemptsWithoutUsage` says how many Attempts reported nothing, and
  `attemptsWithoutCost` how many reported usage and no `costUsd`. The cost is the sum of what was reported, so a
  `costUsd` of 0 beside an `attemptsWithoutCost` above 0 is a cost not reported, not a free run. The same fields are
  in the `cost` of each entry of `replays`.
- `criteria`: counted over the first Works of the period, the Works that start from a commit of a repository and
  are no repair. For each, the criteria of the report of its last Worker Attempt that gave one: `declared` is how
  many, `met` how many say `met`. A first Work without any report is in `worksWithoutReport`, and its criteria are
  in neither figure. It is the Workers' own statement, not a Verdict, and it moves only with the Works that failed
  on a criterion: the Host fails a Work whose report says a criterion is not met, and that Work opens no pull
  request.
- `timeToMerge`: for merged groups, from the first Work's admission to the merge time the git host gives
  (`count`, `medianMs`, `longestMs`).
- `failures`: the failed Works by class, with their IDs: `criterion-not-met`, `check-failed`,
  `check-no-verdict`, `attempt-lost`, `no-worker` (out of quota, signed out, a text too long, none capable, the writer of the
  change under review, the Work's own branch already there, or the Host could not carry out the move to a Worker:
  the Worker step is still pending and the class does not tell them apart), `branch-not-made` (also a Work whose steps all succeeded and that
  produced no candidate), and `other` with its reason. The class is read from the record's
  steps, Attempts and Verdict, not from the words of a reason.
- `workers`: each Worker, by its ref, that made a Worker Attempt in a Work of the period: `attempts`, `byStatus`
  (how they ended: `succeeded`, `failed`, `cancelled`, `lost` or still `running`), `unavailable` (how many of
  them ended out of quota, signed out or as another kind the Worker reported) and `medianDurationMs` over the
  Attempts that reported a duration. It shows which Accounts carry the work and which fail, for example a
  provider to keep or take out of a research pool; it says nothing of the quality of a text.

- `schedules`: one entry per Schedule name found in admission keys `schedule/<name>/<firing>`
  or `schedule/<name>/<firing>/retry`. Ordinary keys and replays are excluded. `questionsEnded`
  counts first Works admitted in the period that succeeded, or failed and have a terminal retry
  (even if the retry was admitted outside the period). A failed first Work without a retry also
  ends when a first Work of a later Firing of the same Schedule exists, inside or outside
  the period. Among ended Questions, `firstFailures` counts failed first Works and `unanswered`
  counts those whose retry failed or whose Question ended without a retry. Otherwise a failed
  first Work with no recorded retry or a running retry stays in `pendingQuestions`, as does
  a running first Work. `failedPendingQuestions` counts the failed first Works among those
  pending Questions, including refused retries, changed Projects and removed Schedules
  until a later Firing proves the Question ended.
  `retries` counts retry Works admitted in the period; `running` counts running Works separately.
  `failures` counts the Schedule's failed Works admitted in the period, retries included, by the
  classes of `failures` above. `otherSteps` counts those of the class `other` by the ID of the failed
  step that ended the Work, the one its reason names, or `(no failed step)`: the first in Workflow
  order, leaving out the lanes a pool went on without.
  `duration` gives `count`, `medianMs`, `p95Ms` and `longestMs` for terminal Works admitted in
  the period, first Works and retries separately, from admission to the recorded terminal event.
  Later publication does not extend that duration. Empty samples have only `count: 0`.
  The median averages the middle pair for even samples; p95 uses nearest rank, the sorted
  value at position `ceil(0.95 * count)` starting at one.
- `scheduleDuration`: the same duration statistics pooled over all Schedule Works in the period,
  rather than a percentile of per-Schedule percentiles. The [Schedule case](../../packages/schedule/README.md#the-schedule-case)
  uses this part of the report for its measurements.
- `dueTimes`: one entry for each Schedule the Host has or had, from its state file and the
  [calendar](../../packages/schedule/README.md#time-and-state), which is systemd's on Linux only: `due`, the due times in the period up to now; `unreported`, those with neither a Work nor a record,
  with the first twenty in `unreportedAt`; and `gaps`, the due times that were missed or skipped (the newest 100;
  `gapsOmitted` counts the rest), each with
  its `kind`, `since`, `until`, a `message` and, for an overrun, its `count` and `work`. `unknown` stands in place of the counts
  when they cannot be told and says why, for example for a period that starts before the record.
  State files that cannot be listed give one entry named `(removed Schedules)` that is unknown.
  The record goes back at least 31 days, or as far as the last 1,000 gaps reach: older gaps are dropped only when a new one is recorded ([what is recorded](../../packages/schedule/README.md#the-record-of-due-times)).

- `projects`: one entry for each Project with Works in the period, by name, to see whether one takes the Slots
  and Accounts of another. `project` is its name, and `null` for the Works that name none. Replays are excluded.
  `direct` and `scheduled` hold the Works submitted directly and the Works of Schedules (the admission keys of
  `schedules`, retries included), each with: `works`, how many; `running`, how many have not ended; `waiting`, how
  many of those have no Attempt running now, of a Worker or of the Check, whether none was dispatched yet or the
  next step waits (a Work whose publication is pending has ended, so it is in neither `running` nor `waiting`); and
  `toFirstDispatch`, the time from admission to the first dispatch of a step, over the Works that have one (`count`, `medianMs`, `p95Ms`, `longestMs`, computed as for `duration` above). A Work with no
  dispatch yet is in no median.
  `providers` sums the Project's Worker Attempts, direct and Schedule Works together, by provider (the part of the
  Worker's ref before `/`): `attempts`, `durationMs`, `inputTokens`, `outputTokens`, `costUsd`,
  `attemptsWithoutUsage` and `attemptsWithoutCost`, with the meaning they have in `acceptedOutcomes`; a running
  Attempt has reported nothing yet. Checks, and the steps the Host does itself (the providers `citations` and
  `engineering`), use no Account's quota and are left out. Website Accounts report no quota or tokens, so for them
  only Attempts and time can be compared: their token figures of 0 are figures not reported.
- `replays`: one entry for each label of the period, for the Works submitted with `--replay <label>` ([the set](../../.agents/replay/README.md)): `works` and `byStatus`, the IDs of the `failed` ones, `criteria` as above, `checksPassed`, and `cost` as `acceptedOutcomes` gives it over every Worker Attempt of those Works. A replay is never published and is in none of the other figures; two labels side by side are the comparison.
- `weeks`: what each Account lost of each week at its reset, to see whether quota is left unused. There is one entry
  for each Account and each week (the window `seven_day`) that ended in the period and up to now: `account` (the
  Worker's ref), `resetsAt` (the last reset time announced for the week), and `percentUsed` and `observedAt` of the
  last reading before the reset. `lost` is 100 less `percentUsed`, in points. In its place `unknown` says that the
  last reading is more than 6 hours older than the reset. Reset times within an hour of each other name one week. A later
  reset time after a reading of 0 percent, read before the old one had passed, is the same week that has not started (a
  provider that starts a week at its first use moves the reset time until then): the old time gives no entry and no
  loss. Any other new reset time read before the old one has passed means the week was reset early: the week ends then,
  `resetEarlyBy` is the time that reading counts from, and no loss is counted. A reading can be dated earlier than it
  was taken ([Quota](../../packages/runtime/README.md#accounts)). One dated before the week it names could begin, 7 days before
  that week's reset, therefore counts from an hour after that beginning, or from the end of its Attempt, or two minutes
  after its date for one an asked Account gave, where that is sooner. So a reset less than an hour early can be told as
  one on time. Of readings of one week that count from the same time, the one with the most used
  is the last. An Account of which no week is known has one entry, whatever the period, with `account` and `unknown`: its provider gives no quota reading, none of it is kept, none names the reset of
  a week, or the kept readings cannot be read.
  It cannot tell what one Attempt cost, because several run at once and the operator uses the same Accounts; what was
  used after the last reading; a week in which no reading was taken, which is not listed; or a week whose readings are
  older than the [90 days they are kept](../../packages/work/README.md#quota-readings).


A `review` Work and a research Work that posted to a round are counted in `works` and in no group, and their cost is not a group's: it is in `workflows`. What the report cannot know:
a Work without a pull request (a prose Work, or a workspace without a destination) is counted as a Work and
in no accepted-outcome group, because the report does not say whether its result was used. For a `research` result that
was marked as handled the Host knows what became of it: the mark is in `research.list`
([marks](../../packages/research/README.md#what-is-here)). Operator acts are not in it,
because no record holds them yet: a Coordinator counts them at each release. A group is in the period by the Work that opened its pull
request and holds every repair that names that Work, whenever it was admitted; `works` counts each Work by its own
admission, so a repair in the period whose first Work is before it is in `works` and in no group.

## Client compatibility

Prefer standard MCP SDK operations. Discover Tools and Resources at connection
time. Optional Tasks, subscriptions and elicitation must be measured per client
version and session kind; a declared capability does not prove a usable prompt.
When Task or Resource support is absent, prefer supported read Tools backed by
the same Work record. Neither tool discovery nor a client label grants authority
to approve, change credentials or publish. Record unavailable and untested
surfaces explicitly rather than reporting them as equivalent.
