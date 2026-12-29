---
type: operations
status: draft
summary: Submit and reopen Work by ID, find its evidence, and recover without retrying blindly.
decided-by: [ADR-0009, ADR-0010]
related: [governance/documentation]
---

# Use System through a client

Claude Projects or another MCP client may organize conversations and handoffs.
System owns the durable Work. A new thread should need the repository and Work
ID, not a transcript or the previous operator's credentials.

## Can System take it?

- **The Host is on this machine.** The server reaches it through a local socket, so a session elsewhere, such
  as a cloud session, cannot call it, except one with [a token for its device](mcp-over-tailnet.md) or, for a Host's
  machine without Tailscale, [an SSH key for it](setup.md#submit-from-another-device). If the tools are missing, try `system host status`. If a call says
  `not connected`, tell the operator and stop; a Host that was just started can say so for a minute or longer, so
  ask again first.
- **The repository is approved, where the Workflow needs it.** `research`, `attest`, `sort` and `brainstorm` without a
  `project` need no approval. `development`, `investigate` and `engineering` run only in a repository the operator
  listed on the Host, and a `review` reads only a Work of one. `project`, which a Schedule always gives, names one or a
  [Project that has only its directory](../../packages/work/README.md#projects-and-memory) in the Host home. To
  register a repository, follow [Add a Project](setup.md#add-a-project): you prepare the row and try it; the operator approves
  it and the restart. To take one off: [Remove a Project](setup.md#remove-a-project). In
  a sandbox or not (`status`, `host.sandbox`), an approved repository holds no sensitive data
  ([ADR-0009](../decisions/ADR-0009-development-phase.md)). If this one does,
  [no Work reads or changes it](../../packages/mcp/skills/system/SKILL.md#what-may-a-task-say): work without System.
- **The Check passes before the first Task.** For a repository's first `development` Task, first run the block
  of [Add a Project](setup.md#add-a-project), step
  "Prove the Check", and repair what it reports: a red Check found on a Worker's result reads as the Worker's
  fault. It runs the repository's code with the operator's access.
- **The work is committed.** A Worker starts from a commit (`ref`, by default `HEAD` of the repository path
  you give), so it sees nothing uncommitted.

## Write a Task

A Task is met when its Worker reports every acceptance criterion `met` with
evidence, or `check` for one that the Check then answers with a pass. The fields of a Task are in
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
the Task with what they said and with the repository.

- **A line for the operator.** When the operator will see or can do something new, or something they met is
  repaired, the last line of `goal` is `Changelog: <sentence>`: one plain sentence of at most 80 characters that says what
  they get, with no name of a file or package and no concept that [GLOSSARY.md](../../GLOSSARY.md) has to explain. Every other
  change, one that brings the operator nothing new, has no such line: nobody writes `none`.
  Good: `Changelog: You can hide email addresses on the dashboard.` Bad:
  `Changelog: view.ts masks the login of each Account.` The line reaches the pull request with the goal, and
  [a command of `ui`](../../packages/ui/README.md#tell-what-each-release-brought) puts it under its release, and the
  dashboard [shows it](../../packages/ui/README.md#changelog).
  In a Task file, write a `goal` that holds the line as a block with `|`: a folded text joins the line to the sentence
  before it. Where only a repair brings the line, add it to the text of the pull request by hand: the Host makes that
  text from the first Task, and a repair does not change it.
- **One whole Task.** Split work only for a reason, such as parts that are independent.
- **Scope.** `goal` says what must be true and why; `constraints` say what must stay as it is and what is out
  of scope.
- **What a Task says about the code is checked in the code first, and names the file and line.** It states the
  behaviour wanted, not the mechanism: a Check confirms that the code matches the Task, never that the Task is true.
- **Every criterion is one the Worker can show by itself, with what it is
  given.** Its evidence is something a reader can open: a test, a file and line,
  a command and what it printed. What only the Host or the Coordinator can
  establish is not a criterion: the Check Verdict (the Host runs the Check on the
  exact candidate, and only that run is a Verdict), a merge, a deployment, how
  long the whole Check takes, a run against the real git host or a real agent CLI. The Coordinator proves a
  merge and a deployment after the merge; a review checks the others. A Worker that cannot show a criterion
  reports it `blocked`, and the Work
  fails although the work may be done. Only for what the Check itself runs (the pass of the Check, or a test that
  fails without the change too, or only because of the Worker's sandbox) it reports
  [`check`](../../packages/work/README.md#the-task-and-criterion-report): the Work goes on, and the Check
  answers the criterion, not the Worker.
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
| `research` | `title`, `goal`, `decides`, `evidence` | `context`, `constraints`, `round` | `project` required with `round` or `topic`, otherwise optional; maybe `topic` |
| `attest` | `title`, `report` | `decides`, `context`, `constraints` | maybe `project` |
| `sort` | `title`, `goal`, `known`, `results` | `context`, `constraints` | maybe `project` |
| `brainstorm` | `title`, `goal` | `context`, `constraints` | maybe `project` |
| `engineering` | `title`, `case`, `since`, `until` | `context` | `repository`, maybe `ref` |
| `review` | `title`, `reviews` (a Work ID) | `context` | neither `repository` nor `ref` |

`decides` is what the answer would change; `evidence` is what counts as an answer and what does not.
`sort` merges `results` (each under its Question and Work ID) into findings against `known` (one a line with ID and state, or that there are none) and reads no repository;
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
2. Choose the [Workflow](#the-fields-of-each-workflow), then submit. The Work pins the Task and the Workflow, the
   commit where it reads or changes a repository, and the Check where it changes one. A check you run yourself
   is feedback, not the recorded Verdict.
3. Keep the Work ID and admission receipt. If the call drops before the response,
   resolve the original request or look up the existing Work before resubmitting.

Call `work_submit` with the `key` `<item id>/<n>`, the item of
[`TODO.yml`](coordinator-notes.md#the-list-of-the-work) and the next number not yet used for it
(`status/1`), so that the item moves by itself, and keep the Work ID in `HANDOFF.md`. A repair or a review of a Work
of the item needs no such key, except from [another machine](mcp-over-tailnet.md#give-work-from-the-device), whose every
Work needs one. Any other Work without a `repository`, a research Work too, names as `project` the Project its
answer is for, also when a session of another project submits it: the Work is listed under it, and no operation
sets it later. A new `research` is refused without one: [which to give](#ask-for-research). For another Workflow, leave
`project` out only when the Host does not serve that Project or its Memory may not go to outside websites.
A key moves only an item of the Work's own Project: for a Work of your item that names another Project, or
none, give no key of that item and add the Work ID to its [`works`](coordinator-notes.md#the-list-of-the-work).
A full Host is no reason to do the work by hand, a web search included: a submitted Work waits for its turn. Follow
the Work with `work_show`:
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
  repository and no pull request (`research`, `attest`, `brainstorm`, `sort`), or when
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
6 for `cancelled`, or 5 when the limit passes with `running`. An unknown Work stays exit 1 and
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

Waiting ends at the Work's terminal status. A `development` Work that
[goes on through its review](#from-a-work-to-dev) publishes its change before that, and a
publication that fails for good ends it as `failed`. Any other Work is published after its end: the
wait does not cover that, and it can fail separately. Open `work_show` (command:
`system work show --work <id>`) for the whole record, result, Check and publication.

## Cancel a Work

Run `system work cancel --work <id>` (MCP: `work_cancel`) to end a Work that is no longer wanted: its Task was wrong,
or something else did it meanwhile. The answer gives its `status`:

- **`cancelled`**: the Work has ended. A Work of which nothing runs ends so at once.
- **`running`**: an Attempt or a Check has still to stop, or a publication that had begun goes on to its end;
  `waiting` says which. No other step, branch or publication of the Work begins. [Wait for it](#wait-for-a-work): it ends `cancelled`, also
  when the Worker still succeeded or the Check still passed. A Claude Code Attempt on another machine that is silent keeps the Work running
  until that machine answers; one that [never comes back](../../packages/runtime/README.md#set-up-a-machine-for-attempts) needs the operator.

**To start the same Task again, give a new `key`**: the item's next number. The old `key`, or the same request at the
same commit without one, finds the cancelled Work and starts nothing.

What the Work made stays: its branch, its pull request and the [change of a stopped Attempt](#read-a-failed-workers-change),
where one was kept. A pull request that is not wanted either is closed by you, on the git host. When the Host was killed while a cancelled Work
published for the first time, its pull request can be open though the record names none. A repair of that Work then gets no record
of it, and no `review` Work can read it: close that pull request by hand and send the Task again. A repair or a review
that is a Work of its own goes on: cancel it by its own ID. What a Work publishes after its end is not stopped by a
cancel: a Work that has ended is refused, and so is an ID the Host does not hold. Asking twice is safe: the
second call changes nothing. So send it again after a late answer: a cancel waits its turn behind the Host's other
moves, one that asks an Account its quota among them. `status` and `work.report` count a cancelled Work apart from the failed ones, and a
Schedule does not ask its Question again.

A session on [another machine](mcp-over-tailnet.md#what-a-token-may-and-may-not-do) has no `work_cancel`: ask the operator, or a session on the Host's machine.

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

A `research` belongs to a Project. Call `project_list` (`system project list`) first, and use a Project and a topic that
fit the question; add one with `project_add` or `topic_add` only when none does. A Project with a repository is not added
this way: the operator [registers it](setup.md#add-a-project). Choose a Project whose Memory may go to outside websites.

To ask with a `research` or `investigate` Work, in order:

1. Look for an earlier result: the notes, the project's documents, `research_list` with a word of the question in
   `text`, which finds several words only where they stand together exactly so, then `research_show`. An `investigate`
   result is only in `work_list`, as is every result on a Host without these two.
2. Ask one question a Work: with several, the check does not reach the later ones once its limits are used up.
3. Say in the Task what the answer decides, what counts as evidence, and "at most 15 quotations, those that carry
   the decision", or about that many.
4. Go on with other work while it runs.
5. Submit a second Work only for a gap you can name.
6. Record the Work ID, the question and the conclusion in the project's notes, or in its research documents when the
   conclusion lasts.
7. Mark the result of a `research` Work (an `investigate` one takes no mark) with `research_change`, in a session
   that has it, once it was used or set aside, within two days;
   `research_list` with `handled: overdue` names those that wait longer. In `note`, give the link of what came of it,
   a page or a pull request, so that another session finds it with `research_list` or `research_show`, and what a person
   corrected or added there that the stored result does not hold. A later mark, also one that `research_record` makes,
   replaces the note: give again what still holds. A result whose conclusions went into a page is marked `repository`
   when the page is a change to a repository; else enter what the page took from it in a Topic's
   [findings list](../../.agents/skills/research/schedules.md#keep-the-findings-list), where that list is kept (for a
   Work without a Topic, one you choose), then mark it `findings`. Never call `research_clean` with `delete` unless the
   operator asked for it.

Keep a question small enough for the check to open all it quotes: it reads a
limited number of quotations and addresses of each text
([limits](../../packages/verification/README.md#citation-workers)), and with many
questions in one Task the later ones can go unchecked. One question and a cap on
the quotations keep a report within them. In a comparison, the points of `evidence`
multiply by the things compared, so narrow the candidates first:

```yaml
title: Which of two retry methods suits a client of a rate-limited service
goal: Compare fixed-delay retry with exponential backoff and jitter for many clients of one rate-limited service.
decides: Which method our client design document names.
evidence: >
  Official documentation or published measurements count; a forum post alone does not. At most 15
  quotations, those that carry the decision.
```

For `research`, give the capabilities `research.investigate` and `research.synthesis` to Accounts whose Workers can open
pages: today the website Workers. Submit with `system work submit --workflow research --task question.yml`. The Host refuses
`repository` and `ref`. Give `--project <name>`, [an approved workspace or a directory in the Host home](../../packages/work/README.md#projects-and-memory),
such as one that `project add` made: every step then gets its Memory, and [a round](#follow-research-on-a-round) needs a workspace.
Give `--topic <slug>` too, so that `system research list --project <name> --topic <slug>` finds the result.

- **How many reports.** By default one from each provider whose regular Accounts offer `research.investigate`, and at least
  two: to add a source or take one away, change that capability, not the Workflow. To choose the number, add
  `--reports <number>`, from 1, or set `reports` in a [Schedule](execution-and-portability.md#schedule-as-a-coordinator).
  One is enough when a wrong answer is cheap to notice and undo; ask for more when it is not, or when sources are likely to disagree.
  [Who writes each](../../packages/work/README.md#lanes) is the Host's choice.
- **Too few.** Without a number, a Host with only one able Account refuses the Work and names `reports: 1`. A Work goes on with
  one report when the others failed, and fails when none is left. Its `reason` says how many are missing, and names the provider
  when two or more are all by one.
- **The synthesis.** To keep one Account writing it and have another step in when it cannot, name `research.synthesis`
  under `standby` on the second website Account ([settings](../../packages/website/README.md#the-rows)).
- System grants no extra tools to an Account ([Runtime tools](../../packages/runtime/README.md)).

For `investigate`, give `investigate.report` to Accounts whose Worker reads a
checkout: today Claude Code and Codex. Submit with
`system work submit --workflow investigate --repository <workspace> --ref <commit> --task question.yml`.
The repository must be an approved workspace; omit `--ref` to pin `HEAD`. The Host
refuses a ref that names no commit, as for development. The result cites files by path and lines with verbatim passages,
which no citation Verifier checks.

Read either kind's last text Artifact through `work.show`'s `result` and `artifact.read`. Its
[opening](../../packages/work/README.md#the-opening-of-a-result) says whether what `decides` names has to change and counts
the points of `evidence` that were found: name them one by one there, so that they can be counted. It ends with `Findings`,
which are proposals. A Worker states all of this; no program judges it. For `research`, `system research list` and
`system research show --work <id>` give these as [fields](../../packages/api/README.md#a-research-result).
`research` up to version 10 and `investigate` up to version 3 ask for no such first line, and for an `Evidence:` line that
says `found`, `partly found` or `not found`.

The result of `research` holds only passages that [citation Workers](../../packages/verification/README.md#citation-workers)
found on their pages, and says where it left out a statement without one. Citation matching does not judge entailment or
establish acceptance. The [Workflow definitions](../../packages/work/README.md#investigate-and-research) name the steps of
both kinds.

To check a report written elsewhere, such as a Deep Research export from a chat app, submit
`system work submit --workflow attest --task report.yml`, with the report as `report` in the Task. It needs an Account with
`research.investigate`. See [what it does](../../packages/work/README.md#investigate-and-research) and how to
[read its states](#the-states-of-a-citation-check).

To sort research results into findings without reading a repository, submit
`system work submit --workflow sort --task sort.yml`. It needs an Account that offers
[`findings.sort`](setup.md#let-an-account-sort-research-results), which can be a website Account: the Task, and with
`--project` the Project's Memory, can go to outside websites, so put nothing private or sensitive in it. It settles nothing
that only the code can: the Worker is asked to mark such a finding as one to check, for `investigate`.

### The states of a citation check

A citation check reports each quotation as one of these:

| State | Meaning | What to do |
| --- | --- | --- |
| `found` | The words are on the page. | Judge that the passage supports the claim, then use it with its link. |
| `not opened`: `quotation limit`, `address limit` | The text had more than the check reads; the page was not tried. | Open the page yourself and look for the words, or mark the claim as unconfirmed. |
| `not opened`: any reason but these and those of the next three rows, such as `HTTP 403`, `browser check`, `timed out`, `not text` | The checker got no readable page; a browser or client often can. | The same. |
| `not opened`: `words not in the text of the PDF` | The PDF was read, and its text lacks a passage: the PDF shows it otherwise, as in a table, or does not hold it. | Open the PDF and look for the words before you use the claim. |
| `not opened`: `HTTP 202`, `no page text`, `needs JavaScript`, `leads on to another page`, `still loading`, `redirected to the home page …`, `search limit`, and `page too complex` for a JSON page | The page was read, but that cannot prove the words absent. | Open the page and look for the words before you use the claim. |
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

Research on one Topic, asked by a Schedule one Question a Work, is followed on one pull request: a Round. A Topic that serves a
decision is closed when the decision is taken; one that watches something System depends on stays open.

1. Open the round as any pull request to the workspace's base, for example one that holds the topic and its Questions.
2. Give its number as `round` in the Topic's [Schedule settings](execution-and-portability.md#schedule-as-a-coordinator),
   with `project` naming a workspace that has a `pullRequest` destination: the Host refuses a round without either. Put the Questions in
   `<Host home>/projects/<project>/schedules/<name>/`; the Host writes the Round into each Task. For a hand submission, put
   `round` in the submitted Task.
3. Read the comment the Host posts when a Work succeeds: the result, with the Artifact IDs of the Task and of each step's
   output, which `system artifact read --artifact <id>` opens on the Host that ran the Work. A result too long for a comment
   is cut after a note that names its Artifact. [What the comment holds](../../packages/work/README.md#investigate-and-research).
4. If the pull request was closed, reopen it and run `system work publish --work <id>`. `work show` gives the comment's address.

The Host opens no pull request, commits nothing and never merges it: read it for its findings.

## Judge a running system

`engineering` answers whether a running system keeps the limits written for it, also when faults are injected.

1. **Write the case and merge it** before the window it will judge, as `cases/<id>.yml`
   or `<directories>/cases/<id>.yml`, such as beside the package whose commands it runs
   ([format](../../packages/verification/README.md#engineering-workers)). Review its two commands as code that runs
   as the operator: `measure` may only read the serving Host, and `faults` works on a scratch Host it starts itself.
   Write `faultsRepeatable: true` when `faults` may run again after a stop of the Host cut it off at any point.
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

A program step that a stop of the Host cut off runs again once, but `faults` only where the case says `faultsRepeatable: true`:
otherwise the Work fails with a reason that says so. Look at what `faults` left, then submit the Task again with another `--key`.

## Reopen and decide

| What the record says | What to do |
|---|---|
| Running or waiting | Distinguish an active Attempt from waiting for resources. Detaching or reconnecting does not cancel a Work; [`work cancel`](#cancel-a-work) does. After a Host stop, follow this same Work ID: a lost or cancelled Attempt reopens its step once, after settlement for a killed Host, with another Worker (any, for a review or repair step inside a `development` Work), the same one for a [citation step](../../packages/verification/README.md#citation-workers) or a [program step](#judge-a-running-system), or the Check on the same candidate. Do not submit the Task again while the Work is running. Where no other Worker offers any other step, the Work [ends failed](recovery-and-releases.md#recover-safely), unless a pool goes on without the step, and is then submitted again. |
| Terminal | Read the exact Artifact and any applicable Verdict. In the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase), a Check Verdict covers only the candidate it exercised. Without a Verifier Verdict, show the wider result as unverified and record any manual acceptance separately. A successful run alone is not a merge. |
| Cannot reach the same Host | Say **not connected**. Do not infer state from a previous chat or start a new Work to recover the old one. |

Handoff: give the next Coordinator the repository, Work ID, last observed event
sequence and current Artifact/Verdict references when known. An earlier pass
does not establish the Verdict on another commit or Check. A Coordinator taking over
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
| A merge [approved on the dashboard](../../packages/ui/README.md#approve-a-merge-on-the-page) | A comment that the [command](../../packages/ui/README.md#merge-what-the-operator-approved) writes before it sends the merge. It starts `**Dashboard (approve command)**`, says that the operator "approved on the dashboard" the merge of that head with the time of the press in UTC, not that it was merged, and holds no login, name or words of the operator | The head commit of that pull request |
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

An Attempt of a change step that did not succeed can leave a kept commit: one that ended `blocked` or with a criterion `unmet`
or `blocked`, whose report had a wrong, missing or repeated criterion ID, whose capture was [not whole](../../packages/runtime/README.md#what-a-capture-takes), or that was cut off by an
unavailable Worker, the time limit or a stop of the Host. Which ones keep nothing is in the
[Runtime's README](../../packages/runtime/README.md#the-attempt). The kept commit is never the Work's
candidate: no Check, branch or pull request follows from it. After an unavailable Worker or a stop of the Host another Worker
(after a stop, in a review or repair step inside a `development` Work, any) goes on from it (`startedFrom` in `work show`), so the Work can still succeed. After the time limit (`timedOut` on the Attempt)
any able Worker does, the same one included, [once for the step](../../packages/work/README.md#an-attempt-that-reached-the-time-limit);
the next Attempt of the step that reaches the limit ends the Work, and its reason says so. Use the steps below when the Work has failed.

1. Run `system work show --work <work id>`. Read the Attempt,
   its reason, report (absent when it was cut off or its criterion IDs were wrong) and optional `change.commit`. A capture failure is included
   in the reason alongside the step failure.
2. In the approved repository, run `git show <commit>` to read that exact change.
   When the capture was not whole, the `Left-Out` line of its message names what is missing, the first three paths at most.
   The commit is one commit on that Work's `base`, which for a repair is the
   pull request head it pinned; for a repair step inside a `development` Work, it is on that Work's candidate. The files of a cut-off Worker may be half written or wrong; the Worker of a new Work is
   not told so, so say it in its Task.
3. Write a Task that names the failed Work and what remains to be done, then run
   `system work submit --repository <repository> --task <task.yml> --ref <commit>`.
   The new Work pins the kept commit as its base, and its Worker starts with
   those files. What was left out is not among them, or is an earlier version: the Worker's version
   went with the Attempt's directory. The Task then says to make it again where it is needed, readable and without a `.git` of
   its own. This submits a separate Work; it does not resume the failed one.
   For a failed repair, or a failed `development` Work that has a pull request, submit a new repair instead, with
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
2. **Read the review.** A `development` Work that opens a pull request [has its change reviewed before it ends](#from-a-work-to-dev),
   by an Account that did not write it; the Work repairs important findings itself, at most twice.
   Ask for no review and no repair while it runs. **Ask for a [`review`](#ask-for-a-review) Work** for what that leaves, unless
   [step 6 of the skill](../../.agents/skills/orchestration/SKILL.md#6-merge) asks for none: a second review of a large change, and a
   head that a `repairs` Work, a person or a join with the base made. Each is named in the pull request's one comment on its reviews. Read its [whole text](#ask-for-a-review), of which the comment shows only the important findings. That a new test
   can fail is shown by its writer, in the rows of the table of cases that stand in the evidence of each criterion. Leave the whole Check to the Host and CI; in a workspace without CI, run the Check on the join
   with the base before the merge. Whether a later push needs a new review is in that step too. Once as many reviews, by as many Accounts, as the merge needs have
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
Host records the branch, then pushes the candidate that
passed its Check and opens a draft pull request to the configured base
([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md)). Its title and body are made from the Task, the
Worker's report and the Check ([the exact form](../../packages/work/README.md#repairs-and-publication-safety)).
The summary, and the status and evidence of each criterion, are the Worker's own statement and not a Verdict.
Task fields are posted as written, but for paths in the title of a pull request. Worker statements cannot act on GitHub, and their
[paths outside the repository](../../packages/work/README.md#paths-in-published-text) are redacted; a line of the Memory
that one quotes verbatim is replaced, a paraphrase is not caught.

A `development` Work does not end there. The Host gives its pull request to a reviewer whose Account wrote none of it, names the
review in the [one comment](../../packages/work/README.md#the-comment-on-reviews-and-repairs) there, and gives an important finding back to the writer, whose repair is checked, pushed and reviewed again, at most
twice. A writer who holds every finding wrong changes nothing: the Work then ends `failed`, its report has the answer, and you decide. The Work succeeds when the Check passed and a review of that exact commit names no important finding; else it ends
`failed`, keeps its candidate, branch and pull request, and its reason says how many important findings are open and links the comment. The texts of its reviews are the outputs of its review steps in `work show`.
A pull request that is closed or merged when the Host publishes a review ends the Work before a repair starts, and a clean end says so when the pull request has another head by then
([the steps](../../packages/work/README.md#review-and-repairs-inside-a-work)). Some Account other than the writer's must offer
`review.finding` ([setup](setup.md#ask-for-a-brainstorm)): when no Account offers it the submission is refused, and when only
an Account that wrote a part does, the Work ends `failed` after its pull request was opened.
What stays with the Coordinator: the Task, a second review of a large change, a Work that ended `failed`, and the merge, by hand or through the [merge program](../../packages/merge/README.md).

1. Reopen with `system work show --work <id>`. Read the Work's result and the
   `publication` attempts separately. Its number and URL are recorded; its
   open, draft, closed or merged state is read from GitHub for this response.
   An unreachable GitHub gives unknown with the reason, leaving the Work readable.
2. If publishing failed, fix the reported cause and run
   `system work publish --work <id>` (MCP: `work_publish`). While a `development` Work still goes on, the Host
   tries again by itself, three times in all, and not again for a closed pull request, a moved branch, a login value or a change larger than it looks through; once the Work has ended, no timer retries it.
   Until then the command starts no try and still exits 0: wait for the time that `waiting` names. After the end it
   tries: a review that the Work had is posted, but a change gets no review by itself: [submit one](#ask-for-a-review).
   The Host finds an existing pull request before creating anything and never
   replaces a closed or merged one. Multiple matches or another base stop the try.
   It retries the comment for a review, a repair or a research round too, and never publishes a
   replay, or a `development` Work admitted without a destination.
3. Review on the pull request with a comment review. The first line of a comment
   an agent writes names its role and model, such as `**Coordinator (model name)**`.
   Post proof of the tests: what ran for real, and each test deleted, skipped,
   loosened or isolated.
4. To fix what the Work did not repair by itself (a second review, CI, a Work that ended `failed` with findings open), submit a new development Task with `repairs: <work id>`
   naming the Work that owns the pull request, once that Work has ended: while it runs, the repair is refused. Omit `ref`: the Host fetches and pins
   its remote head, including human commits. A passed repair pushes to that branch
   and gets its line in the [one comment](../../packages/work/README.md#the-comment-on-reviews-and-repairs) on the pull request's reviews and repairs; its Task and report are read with `system work show --work <id>`. `work wait` does not cover that push: before you
   submit a review of the new head, wait until `publication.attempts` there has an entry whose `outcome` is not `failed`; after a `failed` one, publish by hand (step 2). The repair
   [waits for the Account that wrote the change](../../packages/work/README.md#repairs-and-publication-safety), also while others are idle,
   and `waiting` names that Account; at the same tier it goes on in that session when the Worker still holds it.
   Another Worker takes it when that Account is out of quota, signed out, paused with its provider, gone from the settings, resting for longer than
   a step waits, or does not offer the tier, and also when that Account may not be asked again for this step: its Attempt was
   stopped with the Host, or the service was overloaded a second time. That Worker gets the earlier Tasks, the reports and the reviews. If the branch moved or the
   pull request was closed or merged while the repair waited, the Work [ends as `failed` before a Worker starts](../../packages/work/README.md#repairs-and-publication-safety),
   and `reason` says which. If the branch moves later, the push is refused. Submit a new repair while the pull request is open. Nothing is forced.
5. When the check named `check` has passed and no conversation is open, and either
   the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) allows the
   merge or the operator said yes to it, the Coordinator marks the pull request
   ready and squash-merges it, or, when the gate answers `merge` for it ([how to ask it](../../packages/gate/README.md#run-it)), leaves that to the
   [merge program](../../packages/merge/README.md). A yes does not lift the hold of a noted correction;
   the merge rule says when that hold ends. The Host never merges, deletes a remote branch,
   or edits or closes a pull request.

   The operator's approval can also be carried out without a Coordinator, by the
   [button of the dashboard](../../packages/ui/README.md#approve-a-merge-on-the-page),
   which calls the
   [command of `ui`](../../packages/ui/README.md#merge-what-the-operator-approved). One press
   [holds until the merge](../../packages/ui/README.md#what-the-dialog-does), for that head alone: while it waits, push
   nothing to the branch that need not be there, and do not ask for the press again. It waits for no run of `check` on
   `dev`, so read that run after such a merge too. A Coordinator does not run the command: it merges as above.

A workspace without a destination keeps a local branch and says why no pull
request was opened. There the Coordinator may push the branch and open the draft
by hand, with a body of the same form. A failed Check publishes nothing, and a Work
that failed before its first Check passed has no pull request. Of the Workflows that change no repository, a
[review](#ask-for-a-review) is named in the one comment on its pull request and a research with a
[`round`](#follow-research-on-a-round) posts a comment; the others publish nothing.

### Clear a conflict with `dev`

The Coordinator that follows the Work owns a conflict of its pull request with `dev`.

1. Fetch, and in a scratch worktree at the newest remote head of the pull request,
   merge the newest `dev`; never rebase or force-push its branch.
2. Resolve there text both sides only added or moved, or one side renamed and the other uses.
   For a choice about behaviour, a repair Work whose Task names both changes comes first;
   then make the merge of step 1 and take the repaired text for those lines.
3. Run the typecheck and the [affected tests](../../.agents/project.md#commands) of every file that either side changed since the
   common ancestor in a package that both sides changed, named as arguments where the file is still there. `git grep` each name that
   either side added, renamed or removed, and correct in this merge a document that says otherwise, a
   test that repeats another, and a test that holds the old source text.
4. Push. The new head needs everything that
   [step 6 of the skill](../../.agents/skills/orchestration/SKILL.md#6-merge) asks. The
   `context` of its review names each side's added rule, for the reviewer to read whether a
   test still holds each of them.

## Ask for a review

`review` is a Workflow that changes no repository. A Worker whose login is
[no writer of the change](../../packages/work/README.md#review) reads a pull request the Host recorded, at its head, against
the Task, and the Host brings the one comment on the pull request's reviews and repairs up to date. A `development` Work
[has this review by itself](#from-a-work-to-dev). A Coordinator submits it for what that leaves, as far as
[step 6 of the skill](../../.agents/skills/orchestration/SKILL.md#6-merge) asks for one: a second review of a large
change, and the new head after a `repairs` Work, a human commit or a join with `dev`.

1. **Let an Account take it.** Give the capability `review.finding` to at least two
   Accounts, or to one that never writes ([setup](setup.md#ask-for-a-brainstorm)).
2. **Submit.** Write `review.yml` with `title`, `reviews: <work id>` and optionally
   `context` (what to look at; after a repair, where
   [step 5 of the skill](../../.agents/skills/orchestration/SKILL.md#5-prove-the-result)
   allows it, the last reviewed head and the earlier findings), then
   `system work submit --workflow review --task review.yml`. Give no repository or
   ref. The Host refuses a Work that is unknown, has no recorded pull request or
   whose pull request is not open, and pins the head it reads.
   The same Task on the same head returns the first review: give a second one a `--key` of its own.
3. **Read it.** `system work show --work <id>` gives the pull request, the comment's
   URL, the Worker and model that wrote the review, and its `result`:
   `system artifact read --artifact <result>` opens the text, a long one in parts: while `more` is
   true, read on with `--offset <next>`. The
   [comment](../../packages/work/README.md#the-comment-on-reviews-and-repairs) says whether the
   newest head is clean, has one line for each review and repair, and shows the important findings on that head,
   as far as 2,500 characters hold them. Its state is that of the head it names: a push by somebody else changes it only when the
   Host writes the comment again. If writing it failed, fix the
   cause and run `system work publish --work <id>`; the comment stays one.

**Further readers without a checkout.** `diff-review` gives the Task and the diff of an open pull request, as one text, to Accounts that cannot read
a repository, such as ChatGPT and Muse. It does not count: neither the [gate](../../packages/gate/README.md) nor the state of the
head in the comment changes for it, and it replaces no review. Give the capability `review.diff` to the Accounts that may read so, in their `capabilities` in `cordis.patch.yml`
([the setting](setup.md#ask-for-a-brainstorm)); without one the submission is refused. Then submit a Task of `title` and `reviews: <work id>` alone:
`system work submit --workflow diff-review --task diff.yml`. Each provider gives one reading, and one that fails does not stop the others.
The text goes to outside websites, so only the pull request of a public repository is read, and a change that holds a login value or the form of a secret is refused with
the path of the file ([what exactly](../../packages/work/README.md#diff-review)).
The comment gets a line for each reading and shows what it calls important. Such readers see only the diff and also report faults that are none:
check a finding in the code before you act on it, and put the ones that hold into the Task of a repair, which is not given them by itself.

A review informs whoever merges: whether each criterion's evidence holds, whether the change
[keeps the written architecture](../../packages/work/README.md#review), ranked findings and, apart from them, the faults it
judges older than the change and not made worse by it. What else it reports is in its
[instructions](../../packages/work/workflows/review.yml). It reads, and runs something only for a named doubt or the rule that matters most, and says what and why. It never runs the whole Check, whose recorded Verdict is in its Evidence. It is no Verdict, merges nothing and blocks
nothing; the Coordinator still decides. It is about the head it read: whether it still counts after a later push, and whether that push
needs a review, is in the same step 6. A review whose `context` names the last reviewed head reads what changed since
then, the code that this touches and whether each earlier finding is closed. It leaves out
only what a merge of the base brought in without a conflict, and it reads the whole
change when more than half of it is new since then. Without that head it reads the whole. With
only the writer's Account offering the capability, the Work fails and says so.

## Run a recorded Task again

`system work submit --replay <label> ...` runs a Task again as a replay: the same Task on the same commit is a Work of its own under each label, and the same label finds that Work again. The Host carries it like any Work (the Worker, the Check, the [recorded branch](../../packages/work/README.md#branch-names) in the repository, using the Task's `branch` with its Work suffix or `system/<work id>` without it) and publishes nothing, whatever the workspace names; `work show` gives `replay` with the label. A `review` and a repair cannot be replays. The [replay set](../../.agents/replay/README.md) holds recorded Tasks with their base commits.

## Read the report

`system work report [--since <time>] [--until <time>]` (the MCP tool `work_report`) gives one JSON object for the
Works admitted in a period; without bounds, for every Work the Host holds. A bound is
[a date, or a time with its zone](../../packages/api/README.md#names).

| Question | Part |
| --- | --- |
| How did the Works end, and why did they fail? | `works`, `failures`, `criteria` |
| What does one Workflow take beside another? | `workflows` |
| What became of the pull requests, and what did the merged ones cost? | `pullRequests`, `acceptedOutcomes`, `timeToMerge` |
| Which Accounts carry the work, and which lose quota unused at the reset of a week? | `workers`, `weeks` |
| Did the Schedules answer, and on time? | `schedules`, `scheduleDuration`, `dueTimes` |
| Does one Project take the Slots and Accounts of another? | `projects` |
| How do two labels of [replays](#run-a-recorded-task-again) compare? | `replays` |

What each part counts, and what the report cannot know, is in [The report](../../packages/api/README.md#the-report).
Operator acts are not in it: a Coordinator counts them at each release.
