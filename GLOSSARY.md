# System

System is a durable control plane for delegated work. One operator hands
work to AI agents, and System keeps a record of what was asked, what came
back, and what was checked.

## Language

### Workers

**Runtime**:
An agent program that System runs to do a step, such as Claude Code or
Codex, or the `web` Runtime, which drives a signed-in Site in a browser.
_Avoid_: agent, engine, tool

**Account**:
One quota of a signed-in identity of a Runtime, with its credential and the
capabilities the profile gives it. Two Accounts never share one quota; when a
Provider gives one sign-in several quotas (Antigravity: one for Gemini models,
one for Claude and GPT models), each quota is its own Account, limited to the
models that quota covers.
_Avoid_: login, user, key

**Headroom**:
The share of an Account's quota left in its fuller window (5-hour or
weekly); work goes to the Account with the most Headroom, and no Account
of a Runtime is preferred by name.
_Avoid_: capacity, remaining

**Ceiling**:
The share of a quota window above which an Account takes no new step.
_Avoid_: limit, threshold

**Outside failure**:
A failure, hold or operator touch of a Work caused by its surroundings (a base that fails the same check too, the same way on the change, its re-run, the base and its re-run: the cause `base-broken`; any other case of it, or a broken check environment or Sandbox: the cause `load`; an Account's quota, a locked Account, a Host restart, a conflict with other work, a slow Host, a Worker that cannot start on one Account, a web Site that did not show the sent prompt or did not finish its answer), not by its change. A failure whose cause System cannot place is none of the three kinds (an Outside failure, a Process failure, a failure of the change): its cause is unknown. A failure is placed from its fields (`failure@1`: a kind, the check and test, a reset time), which its producer writes; no reader parses the English `reason`, and a record written before the fields classes `unrecorded`, counted apart from `unknown` and never recurring. A failure written after the fields without them is a defect of its producer, not `unrecorded` by right (operator, 2026-12-08).
_Avoid_: infra error, flake (a flake is one kind)

**Base-broken**:
An Outside failure in which the check fails on the Task's base the same way it fails on the change: the fault was there before the change. It is read from facts (the same exit code, signal and output signature in all four runs, none timed out), never from the text of the output.
_Avoid_: load (that is a measured pressure of the machine), pre-existing failure, red base

**Unstable**:
An Outside failure in which runs of one check on one tree disagree, with no measured pressure of the machine to explain it.
_Avoid_: flaky (a flaky test is one named test; Unstable is the verdict on a check run), load, intermittent

**Process failure**:
A failure caused by System itself - its Workflow, a Verifier, a Runtime adapter that does the wrong thing (a web UI map out of step with its Site among them), its install, or the caller's Task - not by the change and not by its surroundings. A Worker that cannot start on one Account is an Outside failure instead (operator, 2026-12-08). Examples: a Task that asks for `[verified]` tags the citation check rejects; a Verifier reading `?.[1]` inside code as a source id; a Runtime keeping a code block's "JSON" label in an output; "no change" after a correct change because `rerunUnchanged` was off; a retry from an already-finished base; an install repository that fetched only main.
_Avoid_: system error, internal error

**Worker**:
An Account registered with System to run steps. A Worker is never a model.
_Avoid_: agent, model, bot

**Provider**:
The company that holds an Account's sign-in and quota, such as Anthropic,
OpenAI or Google. The models a Runtime serves may come from other companies;
who made a model is a property of the model, not of the Account.
_Avoid_: vendor, Worker, model maker

**Tier**:
A capability that selects how capable a model a Worker uses for a step:
economy, standard or frontier.
_Avoid_: model size, level

**Ability**:
A capability that says what an Account's Runtime can do, such as write to a
repository checkout or search the web (`web.search`, Claude Code's and the web Runtime's); declared by the Runtime, not granted
per Account.
_Avoid_: permission, feature

**Role**:
A capability naming a step's part in a Workflow, given to one or more Accounts so
that the step runs on one of them, such as a Brainstorm proposal or
the development of a code change (`develop.implement`).
_Avoid_: persona, agent type

### Running and directing work

**Authority**:
Who may call an operation: the Operator (approve, deny, verify again,
release), at a terminal or through a client that asks the person at every
call (ADR-0036), a caller session (submit, claim, store an Intent, wait for a sign-in, ask whether a credential is set), or a
Worker (no Host operation: it only writes its outputs). Declared once for
each operation. The Operator may delegate release to a caller session.
_Avoid_: permission, role (a Role is a Workflow capability), scope

**Sandbox**:
The boundary around a process that runs untrusted code (a Worker's Attempt,
a check): it sees only what is opened to it, so the Operator's secrets and
Authority stay outside, and it writes only its own directories.
_Avoid_: layer, jail, bubblewrap layer

**Operator**:
The one person a System install works for: they own its profile and
repositories, write Items, approve, deny and release. They may run System on
more than one machine.
_Avoid_: user, admin, team

**Software Development** and **Scientific Research**:
The two primary use cases of the product (Charter, P2). The Workflows and
tests that serve them keep their own names: Software Engineering (`develop`)
and Research (`research`). A Work counts for one of the
two by what is accepted: a statement about the world (a number, a
conclusion, a synthesis of sources) is Scientific Research, the behaviour
of software is Software Development. So an analysis carried by `develop`
is Scientific Research, and a change that adds the check re-running it is
Software Development.
_Avoid_: domain as a controller branch, coding and non-coding

**Intent**:
What the operator wants, settled with a caller session and stored as an Artifact before any Item carries it out. It says the outcome and why, and is not itself checkable; the Items made from it name it, so every result can be traced back to what was wanted. A changed Intent is a new Intent.
_Avoid_: idea, prompt, request

**Item**:
A planned piece of a project's work, with a stable ID in the project's
status list (`.system/items/<id>.yaml`, or a `STATUS.md` line during
migration). An Item can get several Tasks over time (a request rewritten
after a failure); Works carry them out, and the change that finishes it
marks it done (a Work that merged, or ended Satisfied, or succeeded on a Workflow
with no effect step, which merges nothing). The Item's file is the brief: it names its files, its
tests and what shows it is done, and is the Task's instructions.
_Avoid_: task, ticket, issue, todo

**Anchor**:
A place in the repository that an Item's line points to for a claim it makes
about the code: a file and a verbatim excerpt of it. The claim stands only
while that file, at the Task's base, still holds the excerpt.
_Avoid_: citation, evidence, reference

**Claim**:
A session's notice that it drives an Item before any Work for it exists; a
Work for the Item takes it over. It never expires: it ends when taken
over, by that Work or by another session that claims the Item anyway, or when
released (`item.release`, by its holder or with `force`).
_Avoid_: lock, lease, assignment

**Carry-over**:
When a Worker step reopens on a newer base (a refused publish, or a failing check on the merge with the base's tip), its earlier change is applied onto that base for the Worker to finish, never dropped.
_Avoid_: rebase (a rebase is how it is applied), re-apply

**Idle**:
An Item that is claimed or in progress while no Work for it runs or waits;
shown by `status`, never ended by System. A Claim with no Work for
`claimIdleDays` (`.system/repository.yaml`) is flagged idle.
_Avoid_: abandoned, expired

**Stale**:
A `todo` Item with an Anchor that no longer holds at the tip of the
integration branch: the code its claim rests on has changed. Shown by `status`
and `items.query`, never ended or deleted by System; the Item is rewritten
or dropped by its author.
_Avoid_: idle (that is about Work, not about the code), outdated

**Write set**:
The `files` and `tests` an Item declares it will write; an entry that ends
in `/` is a directory and covers everything under it. Two Write sets overlap
when one names a path the other names or covers.
_Avoid_: scope, footprint, touched files

**Independent**:
Two Items whose Write sets do not overlap and of which neither comes after
the other; they can be carried out at the same time. Items that are not
Independent may still run at once: a conflict reopens the later change on
the new tip.
_Avoid_: parallel-safe, unrelated, isolated

**Ready**:
An Item not yet done whose every Item it comes after is done; the Items a
session may pick next.
_Avoid_: available, unblocked, eligible

**Blocked**:
An Item not yet done that comes after an Item still not done. Read from the
status list, never recorded. `after:` names a real dependency, never a priority;
priority is the order of the status list.
_Avoid_: waiting, held (a held Work awaits an Approval)

**Task**:
An immutable record of what to do: instructions, optionally the repository
commit to start from, and Artifacts to read as context. A Task does not run;
the Task of an Item carries its file (an `item@1` Artifact in `context` and
its YAML in `instructions`, or the `STATUS.md` line during migration);
several Works can take the same Task.
_Avoid_: job, ticket, Work (for the request)

**Obligation**:
One outcome a Task states that can be shown true or false, such as one
part of its "Done when". System maps no Obligation to a check: only a
Verifier's criteria decide a Verdict.
_Avoid_: criterion (criteria are a Verifier's), requirement, acceptance test

**Work**:
One durable carrying-out of a Task through a pinned Workflow, with its
attempts, verdicts and record; cancel, retry and approve act on a Work.
Not ChatGPT's own "Work" mode, called the Site's Codex mode here (operator, 2026-12-09).
_Avoid_: run, job, Task (for the execution)

**Workflow**:
A named, versioned spec of the steps that carry out a Task and how a failed
step reopens an earlier one; a Work pins one when it is admitted. See
[workflow composition](docs/architecture/workflow-composition.md) and
[ADR-0002](docs/decisions/ADR-0002-work-primitive-configured-workflows.md).
_Avoid_: pipeline, recipe, template

**Step**:
One unit of a Workflow, run as one or more attempts: a Worker step, a
verify step or an effect step, each naming the capabilities it needs.
_Avoid_: stage, phase; task (a Task is the request)

**Attempt**:
One execution of a step by one Account, recorded in the Work's history. A
failed or lost step runs again as a new Attempt; the earlier ones stay in the
record. See [work-record](docs/architecture/work-record.md).
_Avoid_: run, try, retry (a retry acts on a Work)

**Attempt log**:
What the Runtime printed during one Attempt, stored as an Artifact with secrets
removed: the record of what the Worker did, read when an Attempt has to be
understood afterwards.
_Avoid_: session (a caller session), transcript, Conversation (brought in by the operator)

**Artifact**:
An immutable, typed, content-addressed record, such as a Task's context file, an
Intent or a step's output; its ID is derived from its kind and content, so equal
content is one Artifact. See [the artifacts package](packages/artifacts/README.md) and
[ADR-0003](docs/decisions/ADR-0003-artifact-ids-and-verification-contracts.md).
_Avoid_: file, blob, output (an output is one use of an Artifact)

**Check**:
A step of a Workflow that runs Verifiers on a Worker step's output and
records a Verdict for each; a Work goes on only on a pass.
_Avoid_: test (a test is one thing a Check may run), gate

**Preflight**:
The cheap checks a Worker runs inside its Attempt before it hands over its
change, so a Check fails less often. A Preflight is never a Verdict and is not
evidence. See [ADR-0027](docs/decisions/ADR-0027-a-work-checks-its-merge-with-the-integration-tip.md).
_Avoid_: self-check, pre-verify, local check

**Effect**:
An external change a Workflow makes to the world, such as merging a commit,
done by an effect step only after every required Verdict on the exact subject
is pass; recorded as intended, then as observed, and never retried blindly.
_Avoid_: side effect, action, deploy

**Hold**:
A Work stopped at a step until a human decides: it awaits an Approval, or an
inconclusive Verdict the operator must resolve (an accept step may instead
fail an inconclusive Verdict, `inconclusive: fail`). A hold is not a failure.
_Avoid_: pause, block (a Blocked Item awaits other Items), wait (a Quota wait needs no human)

**Sub-workflow**:
A Workflow used as one step of another Workflow; its steps are joined into
the using Workflow's spec when the Work is admitted. The using step may pass
scalar parameters (`with:`) that the Sub-workflow reads as `$with.<name>`.
_Avoid_: child Work, nested run, subroutine

**Land**:
To take a change that already exists through the checks and the publish,
with no Worker step, as its own Work.
_Avoid_: salvage, rescue, manual merge

**Approval**:
A human's yes or no on what a held Work or a release awaits; the only one of
these that lets a Work go on. It is given at a terminal or through a caller's
confirmation prompt, and the way it came is recorded.
_Avoid_: decision, sign-off

**Gate path**:
A path whose change is held for the Operator's Approval of that commit after
its checks pass, instead of merging. A change cannot lift a Gate path for
itself.
_Avoid_: protected path, code owner; gate alone (it also names the Aim and a
threshold a measure must pass)

**Quota wait**:
A running Work whose next step waits for an Account's quota to reset;
recorded with the time it expects to go on. Not a hold: no human is needed.
_Avoid_: waiting, paused, blocked

**Stall**:
A running attempt that has reported nothing for longer than the Host allows;
a notice to look, never a verdict, and the attempt goes on.
_Avoid_: timeout, hang, failure

**Host**:
The one long-lived System process on a machine that owns every Work; the
CLI and agents act on Work only by asking it.
_Avoid_: daemon, server, backend

**Machine**:
A computer the Host can run a step on: its own, or another it reaches over SSH.
_Avoid_: remote host, node, runner, server

**Release**:
Merging one commit of `dev` into `main` and installing it, after the operator
read its release report or approved that commit. System prepares a Release but
never decides one.
_Avoid_: deploy, ship; checkpoint (a milestone's internal gate)

**Install**:
Putting a Release on one machine in recorded steps (build, profile trial,
release check, switch, install check); run again for the same commit, it goes
on from the first step not yet done.
_Avoid_: deploy, upgrade, update (the command's name only)

**Batch**:
The Items under one Intent that are run and then released once. The operator
accepts a Batch in one act and notes the product's own measure before and after
it.
_Avoid_: lot, sprint; merge group (changes a merge queue checks together)

**Batch branch**:
The branch a Batch's Works merge into instead of `dev`, cut from `dev`; one
integrating Work merges it into `dev` once its checks pass, and names the
Batch's Items when they fail. Its name starts with `m/`.
_Avoid_: milestone branch, feature branch

**Scheduled session**:
A caller session started on a schedule, with no operator present, that picks
Ready Items and carries them through Works within fixed limits; it never
approves or writes Items, and it releases only a commit the Operator approved.
_Avoid_: night run, night session, bot, autopilot

**Schedule**:
What the Operator writes down on one machine for a Scheduled session: when it
starts and which repositories' Ready Items it carries. Carrying one Work from a fixed
Workflow and Task is specified, not built
([ADR-0020](docs/decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md)).
_Avoid_: job (a Task is the request), cron, routine

**Pass**:
One run of a Scheduled session, from its start until nothing is Ready and none of
its Works is running. A later Pass takes what an earlier one left.
_Avoid_: night, session (a Scheduled session is the series), round (a reopening of a step)

### Checking work

**Verifier**:
A check System runs on one exact Artifact against pinned criteria. It is
not a Worker and never changes what it checks.
_Avoid_: reviewer, judge, validator

**Verdict**:
What a Verifier concludes about one Artifact: pass; fail, when the Artifact
itself is wrong (such as malformed); or inconclusive, when the check could
not confirm it against the world (a page that changed or refused the fetch,
or a check that the base fails too, after one re-run on the change and the base, so the change cannot be to blame; or a check that fails twice on the same change after `implement` changed nothing).
Only a check of the Artifact's own form may fail it. A fail or inconclusive Verdict carries its failure as fields (the failed check and its first failing test), stored in the Verdict Artifact and its `verified` event.
_Avoid_: score, review, result

**Answered**:
A research report that answers every part of its question, as its Worker
declares. A report answered in part or not at all is not accepted, however
good its sources.
_Avoid_: complete, done (a Work is done; a report is answered)

**Triage** (specified, not built; [ADR-0013](docs/decisions/ADR-0013-models-decide-what-to-try.md)):
Writes a diagnosis of a failed step, as an Artifact, for the step that is
reopened and for the operator; never accepts, verifies again or changes what
the controller does.
_Avoid_: judge, brain, agent

**Model check** (specified, not built; [ADR-0014](docs/decisions/ADR-0014-checks-in-tiers-by-event.md)):
A Verifier backed by a model whose Verdict can only be fail or inconclusive,
never pass; runs in shadow until its precision is measured.
_Avoid_: AI review, judge

**Satisfied**:
A Work's outcome when its Item already holds at the Task's base, shown by a
test that a Verifier ran there; nothing is merged and the Item counts as done.
_Avoid_: no-op, skipped, already done

**Unassisted Item**:
An Item whose Works reached their end with no act of a caller or the Operator
other than approving a Gate path or a release: no retry, cancel, force,
pinned Worker, Land or push by hand. System's own reopens do not count.
_Avoid_: autonomous, hands-off, clean run

**Escaped defect**:
A defect in a change that passed its checks and was accepted, found later by
review or use.
_Avoid_: false positive, regression

**Recurring failure**:
A failure that an earlier Work already had: the same check failing on the
same first test, or the same Outside cause. Two failures of one step are not
the same failure for that alone. A hold that only waits for the Operator's
Approval (a Gate path change) is no failure; `work report` counts it apart
(`approvalHolds`).
_Avoid_: repeat, regression

**Flaky check**:
A check that both fails and passes on the same tree. Two kinds of evidence
show it: the Verifier's one re-run passes after a fail, or another Work
passes the same check on the same tree. It is recorded as the `flaky` field
of the passing verdict, never as words in a reason.
_Avoid_: intermittent, unstable test, flake

**Guardrail**:
An enforced check (a test, a type, a lint rule, an API or a verifier) added
because a defect escaped or a failure recurred, shown to block that defect.
_Avoid_: rule, guideline, reminder

### Outside material

**Conversation**:
An exchange the operator had elsewhere, such as in a web chat product, that
the operator brings into System. System vouches for the bytes, never for
where they came from or whether they are true.
_Avoid_: chat log, transcript, Website Worker output

**Website Worker**:
A Worker that System drives on a website where the operator is signed in.
_Avoid_: browser agent, conversation import

**Site**:
A web product a Website Worker uses, such as chatgpt.com; each Site belongs to
a Provider.
_Avoid_: provider (for the product), website type

**UI map**:
The configuration of one Site, one file: its elements, its page states, and how
each Procedure is done on its interface. A new Site is a new UI map, not new code.
_Avoid_: selectors file, driver

**Procedure**:
An operation every Site has, such as opening a chat, sending, waiting for the
answer or reading it; the UI map says how it is done on a given Site.
_Avoid_: action, step (a step is part of a Workflow)

**Browser session**:
The one Chrome of a web Account, on a display nobody sees; each attempt that
runs on the Account is a tab of it, and it ends with its last tab.
_Avoid_: browser pool, headless browser

**Chrome profile**:
The browser's own directory of one web Account, holding one signed-in
identity on one Site. Each web Account has its own; two never share one.
_Avoid_: profile (alone, which is the operator's configuration of System), browser data
