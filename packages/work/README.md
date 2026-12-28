# work

The Work Controller and its ledger. The row `work` provides `ctx.work`: it admits a
Work, pins what the Work is about, moves it through the steps of its Workflow one
move at a time, and answers what a Work is doing. Workers and the Check runner are
other rows; they register here and carry out one Attempt when asked.

Built on the DSH storage domains `system_work` (one record per Work) and `system_quota`
(one record per [quota reading](#quota-readings)) with zod as
the schema of a record, on [`artifacts`](../artifacts/README.md) for everything a
Work reads or produces, and on [`git`](../git/README.md) for exact commits.

## What is here

| File | What it is |
| --- | --- |
| `src/index.ts` | The row: admission, the controller, and the registry of Workers and the Check runner. |
| `src/record.ts` | The Work record: its events, `fold` (events to the view a client sees) and `nextMove` (events to what happens next). Both are pure. |
| `src/headroom.ts` | The order of the Workers and the state of each, from their readings, ceilings and rests ([Routing](#routing)). Pure. |
| `src/ports.ts` | What a row implements to contribute a Worker (`Worker`) or the Check runner (`Checker`). |
| `src/fit.ts` | Whether what a Worker or the Check runner returned [fits the ledger](#what-a-port-returns-is-checked). |
| `src/task.ts` | Shared Task validation and presentation, and criterion report matching. The dashboard checks a Task with it and `src/workflows.ts`, exported as `@system/work/task` and `@system/work/workflows`. |
| `src/workflows.ts`, `workflows/` | The reader of the [Workflows](#workflows), and the Workflows distributed with the Host, one YAML file each. |
| `src/shared.ts` | `sharedText`: the [common instructions and the skills](#what-system-gives-every-worker) of the release that an Attempt is given as text. |
| `src/publish.ts` | The git host through `gh`: open pull requests and the states of given ones, for [`status`](../api/README.md#the-status) too, draft publishing, the one comment on the reviews and repairs of a pull request and that of a research round, and the body made from Task and evidence. |
| `src/report.ts`, `src/pull-requests.ts` | `ctx.work.report`: the statistics of a period, a pure function of the Works and the states of their pull requests, which the second file reads from the git host. `groupFailures`, which groups failures by reason, is shared with `status` of the Host through `@system/work/report`. [How to read it](../../docs/operations/work-and-clients.md#read-the-report). |
| `src/readings.ts` | The [quota readings](#quota-readings) the Host keeps, and `weeksOf`: the `weeks` of the report, a pure function of them. |
| `src/accounts.ts` | `account.list`: which login each website Account holds, and its warnings. |
| `src/needs.ts` | What the controller and the rows with other machines share of the [needs of a Work](#needs-of-a-work), exported as `@system/work/needs`. |
| `src/places.ts` | The places for Checks on the Host's own machine, taken in the order of asking. |
| `src/processes.ts` | The [process namespace](../runtime/README.md#the-process-namespace) of a command, its trial, and process settlement, shared by the Workers, the Check runner and the Host through `@system/work/processes`. |
| `src/macos.ts`, `bin/macos-namespace.ts` | The same [on macOS](../runtime/README.md#in-place-of-the-namespace-on-macos): the job of a command and its records, and the two parts that run it. The caller chooses the job's `sandbox-exec` profile, adds rules to it for a [contained Check](../verification/README.md#the-containment-on-macos), or takes none for a CLI [with a sandbox of its own](../runtime/README.md#the-sandbox-on-macos), where the limits are said, and that it was not yet run on a Mac with a real login. |
| `src/ssh.ts` | The [calls to a program on another machine](#calls-to-another-machine) over `ssh`, exported as `@system/work/ssh`. |
| `src/elsewhere.ts` | What the programs that carry a Check ([`verification`](../verification/README.md#checks-on-other-machines)) or an Attempt ([`runtime`](../runtime/README.md#an-attempt-on-another-machine)) on another machine do alike: the files of an Attempt there, the runner that runs once, the order in which a stop is marked and carried out, the removal of what was abandoned, and one request answered. Exported as `@system/work/elsewhere`. |
| `src/log.ts` | `boundedLog`: the part of a long log that is [stored](#repairs-and-publication-safety), exported as `@system/work/log`. A [website turn on another machine](../website/README.md#turns-on-another-machine) brings back that part. It imports nothing. |
| `src/diff-text.ts` | The text of a [`diff-review`](#diff-review): what of a diff fits, which files are named instead, and the search for the form of a secret. |
| `src/step-text.ts` | `textStepContent`: the lines of a `WorkerRequest` that every text prompt shares, and `endMark`, the mark that ends a text of others in a prompt, exported as `@system/work/step-text`. At run time it imports `node:crypto` alone. |

## Config

The repositories a Host may work in, and each one's Check, are the row's config.
The operator sets them in `cordis.patch.yml` in the Host home:

```yaml
- id: work
  config:
    slots: 1                # positive whole number; default 1
    checks: 1               # Checks at once on this machine; positive whole number; default 1
    offers: [big-disk]      # words for what this machine offers a Work with needs; default none
    quotaCeilingPercent: 80 # percent used at which an Account takes no step (Routing); 1 to 100; default 80
    workspaces:
      - path: /home/me/workspaces/System
        pullRequest: { remote: origin, base: dev }
        check:
          name: check
          run: corepack pnpm install --frozen-lockfile && node --run check
          timeoutSeconds: 600   # the default; at most 2147463
        name: System        # optional: the Project's name
```

A workspace is a **Project**. Its `name` is letters, digits, `.`, `_` and `-`, not
starting with a dot; without one it is the last segment of `path`. Two workspaces
with one name are refused, with both paths in the message. A config that does not fit fails the
start of the row, naming the field; the Host [says so when the file is saved](../host/README.md#edits-while-the-host-serves).

A repository that is not listed is refused, and the refusal names this file, the row and the
restart that an edit waits for. Development Work stays in workspaces
approved as holding no sensitive data
([ADR-0009](../../docs/decisions/ADR-0009-development-phase.md)).

## Projects and Memory

The Host home holds `projects/<name>/memory.md` for a Project: facts about it that
stay true and are not in its repository. The home is the directory `DSH_HOME` names;
with it unset there is no Memory. At admission the Host stores the file's text as an
Artifact of kind `memory` and pins its ID in the `admitted` event, so a Work keeps what it
pinned when the file changes later. A missing or empty file is no Memory; a file that
cannot be read refuses the admission, with its path in the message.

At most 16 KiB of UTF-8 is kept. A longer file is cut at the last line that fits, or inside the next line when that is longer than half of the limit,
and one line is added that says how many bytes were left out. Every Attempt's
`WorkerRequest` carries the text as `memory`, which the prompt has after what the Workflow
says of the step and before the Task. `work.show` has `memory`, the Artifact ID, absent when
the Work has none. Workers only read a Memory; the Host never writes one, and no operation
changes it.

A Work with a repository is about that workspace's Project. A prose Work without a
repository may name an approved workspace with `project`: its Memory is pinned and given to
every step, and its repository is neither read nor changed. An unknown name, or `project`
together with `repository`, is refused. Without `project` such a Work has no Memory. A [`diff-review`](#diff-review) has the Project of the Work it reads
and never a Memory.
`work.show` gives the Project's name as `project` when one is pinned.

## Works from another machine

A Work that a session on [another machine](../host/README.md#other-machines) asks for is
admitted like any other, and `submit` holds it to three more rules, given by the Host as
its `sender`:

- Its `key` is `<item>/<n>`, and the [work list](../../docs/operations/coordinator-notes.md#the-list-of-the-work)
  of its Project has that item. A Work without a Project is refused.
- The machine has fewer unfinished Works than its limit; the refusal names them. This is
  decided in the turn that records the Work, so two requests cannot both take the last place.
- A request sent again returns its Work before either rule is asked.

The admission event records the machine as `submittedFrom`, and `work.show` gives it. No
pull request, comment, commit, branch or prompt has it. The event of any other Work has no
such field, because a release that does not know it [refuses the
record](../../docs/operations/setup.md#update-and-go-back).

## The Task and criterion report

`work.submit` takes a Task object that matches the `task` declaration of the pinned
Workflow ([the fields of each](../../docs/operations/work-and-clients.md#the-fields-of-each-workflow)).
The tier, needs, Workflow, repository, ref and Project are submission parameters, and Memory
stays separate.

Admission names every wrong path and its reason in one refusal, followed by the
declared fields. Text must be nonempty; a line has no newline, a list is nonempty and holds texts,
and criteria hold only unique lower-case slug `id`s and nonempty `requirement`s.
The Task Artifact is canonical JSON of the object, read through `artifact.read` as
JSON text. Changing key order changes neither the request nor its default key.
The Worker sees plain field headings in declaration order; omitted fields have no
heading and criteria are listed as `id: requirement`. `WorkerRequest` also carries the
object itself as `task`, for a Worker that is a program, and for a change step the IDs of
the criteria as `criteria`, for the [schema of the final result](../runtime/README.md#the-attempt).

A change Attempt keeps the Worker's `report`: `status`, `reason` and `criteria`,
each with `id`, `status` (`met`, `unmet`, `blocked`, `check`) and nonempty `evidence`.
The Runtime validates the shape. Only the controller
matches the report to the pinned Task: unknown, missing or repeated IDs fail the Attempt as an
invalid final result, without its report; the change stays on that Attempt, and no candidate or Check follows from it. The step fails with it, unless the Host
was stopping (the Attempt is then `cancelled`), the Worker was `unavailable` or the Attempt [reached the time limit](#an-attempt-that-reached-the-time-limit):
the step then opens again by the rule of that end, and goes on from the kept change. A criterion that is `unmet` or `blocked` blocks the step, even with
`status: done`; no candidate or Check follows. If the Worker itself ends blocked,
the Attempt keeps its reason followed by the IDs of those criteria. `work.show` returns
the report on the Attempt, including a blocked one. When git fails as the Host looks at the commit that a successful Worker returned, the
Attempt fails with `the change of the Worker could not be checked` and what git said, and keeps its report, log, usage and that commit. System checks presence and IDs, never the
truth of evidence. Text steps report no criteria.

`check` says that the change is complete for the criterion as far as the Worker could see, and that what is
left is only what the Check runs: the criterion asks that the Check passes, or names a test that fails without the
change too, or only because of the Worker's sandbox. Such a test that no criterion names is only told in `reason`. The Check answers it, not the Worker: the step
goes on to the Check, and only a pass lets the Work go on. The evidence names what the Worker ran in its place, or how
the test fails on the base commit. `work.show` gives the status as `check`, beside the Verdict in the Work's
`check`; the body of the pull request and the evidence of a review or a repair write it as answered by the
Check, with its Verdict. The record stores it as `blocked` with `answeredBy: check`, because a release that does not
know the status refuses a record that holds it, and passes over a field it does not know: that release reads
the criterion as `blocked`.

A failed, `cancelled` or `lost` Attempt can leave the files it had written as one captured commit,
`change` on that Attempt. It is never the Work's candidate: no Check, branch or pull request follows
it. The Runtime says [which ends keep a change](../runtime/README.md#the-attempt), and the guide
[how to read and reuse one](../../docs/operations/work-and-clients.md#read-a-failed-workers-change).
A `failed` Attempt whose files equal the base shows no commit: its event in the record names the Work's
base as its change, and an event without a change does not say whether anything was changed.

The next Worker of an open step starts from the files of the step's latest
earlier Attempt that kept a change, whatever its provider, and from the Work's
base when none did. The kept commit goes to the Runtime as `kept` beside the
unchanged `base`, and the result is one commit on that base, whoever wrote which
part. Every one of these Attempts counts its login as a writer of the change, so none
of them [reviews it](#review), except one whose recorded change is the base itself.
`work.show` names the commit as `startedFrom` on the
Attempt that was given it, read off the earlier Attempts and not stored. When that
commit can no longer be checked out, the
[Runtime](../runtime/README.md#the-attempt) starts from the base instead: the record
does not say so, and the Attempt's stored prompt then says nothing of an earlier Worker.
A continuing Attempt that is cut off before it changes anything keeps the earlier files as a commit
of its own, and one that undid them all keeps none, so the Attempt after it starts from the earlier commit again.

Each Attempt in `work.show`, also one of a Check, has `startedAt`, when it was dispatched, and `endedAt`, when its end was
recorded. One that runs has no `endedAt`. That of a `lost` Attempt is when a later start of the Host found it lost, not
when it stopped. Both are read off the events of the record.

A row of `work.list` names the Work's Workflow and, when it has one, its Project, and the title of its
Task, read from the Task Artifact; for a record without a Task declaration, which stays readable
and need not run, that is the first line of its text. Of a long `reason` it holds [the start](../api/README.md#lists-in-pages), and `work.show` the whole. The row of a `review` Work also names the pull
request it was admitted to read, from the record alone.

`ctx.work.wait` returns only ID, status and optional reason, listening for the
controller's terminal append rather than polling the store. Its listeners
and timer are removed on completion, expiry, disconnect or stop; publication after that
is outside the wait; a Work that [goes on through its review](#review-and-repairs-inside-a-work) publishes before it. See [waiting through a client](../../docs/operations/work-and-clients.md#wait-for-a-work).

## How a Work moves

1. **Admission of a repository change.** The repository must be an approved workspace, and a Worker that
   can take each step and the Check runner must be registered. The ref is resolved to an exact commit,
   and that commit, the Task, the Workflow's steps and the Check are pinned in the
   first event. The Work ID is derived from the idempotency key, so the same request finds its Work.
   The key is the client's `key`, or one made of the repository (else the Project, when there is one), the
   Task, the Workflow, the pinned commit when there is one, and the tier, the `replay` label, the `needs` and
   `reports` when given. One key for two different requests is refused.
   A **replay** of the same Task on the same commit is a Work of its own under each label. It pins no
   destination, whatever the workspace names: nothing is pushed, no pull request is opened, no comment is
   posted, and `publish` says the Work is a replay. A `review` and a repair are refused as replays. The label
   is stored in the first event and shown by `work.show` as `replay`.
2. **Worker step.** A Worker is chosen ([Routing](#routing)) and gets the pinned base. The tests it runs
   before it reports are its [Preflight](../runtime/README.md#the-attempt), not the Host's Verdict. Its change is accepted only as
   exactly one commit on the base, or on the candidate for a [repair inside a Work](#review-and-repairs-inside-a-work), present in the repository. An unchanged worktree is a failed step.
3. **Check step.** The Check runs on that exact commit and the result must name it.
   A failure or a time-out is a `fail` Verdict, except [while the Host stops](#slots-ownership-and-restart).
4. **Integration.** Only after a `pass` on that exact commit: the branch
   is created at the candidate using the [branch rule](#branch-names). A branch is never moved, and
   branch creation is local. A failed Check leaves `integration: blocked` and no branch.
5. **Publishing.** When the Work has ended succeeded, with its branch recorded,
   a workspace's optional `pullRequest: { remote, base }` authorizes pushing the
   candidate and opening a draft with the Task's title. Both fields are required
   together and pinned at admission. With no setting, `work show` says no destination
   is named, and the branch stays local. Publishing uses no Slot, holds no repository,
   and runs outside the lane; only the lane stores its outcome. Failed publishing
   never changes how the Work ended. A Work that [goes on through its review](#review-and-repairs-inside-a-work)
   publishes while it runs, by the rules of that section.

`work.publish` (`system work publish --work <id>`) uses the same code as the one
Host try, and refuses a Work that was [cancelled](#cancelling). No timed retry runs for a Work that has ended. No publication starts before every row is mounted
(`rowsMounted()`), because a Worker still to register could not be asked for its login values: until then
`work.publish` is refused. An interrupted try without an outcome is made again
by the next Host that [serves](#routing); a recorded failure needs the command. A restart that stops a try in
flight leaves such a failure, so `works.running` of `host.status` counts a Work
whose publication try is in flight, whatever its status. One Work's concurrent
calls share one try. Before pushing or creating, the Host lists all states of the head
recorded at integration (the original Work's branch for a repair). Of the newest 1000 pull requests with that branch name,
only those whose branch is in the repository it publishes to count, here and when a repair is admitted. It reuses one
open pull request to the recorded base,
reports closed or merged ones without replacing them, and stops on multiple matches
or another base. A first publication whose pull request was merged with the Work's commit in its
head is recorded as `found`, also when an earlier try failed after its push. This cannot prevent another actor opening a pull request for the
same branch concurrently. It never forces, merges, deletes a remote branch, or
edits or closes a pull request.

Each try records opened, found or its failure reason, any commit pushed, and the
pull request number and URL. `work show` reads current state from GitHub; on failure
it says unknown and why. No live state is stored. `git` and `gh` use the Host's
environment and operator login, with an explicit GitHub repository derived from
the named remote's URL. Missing or signed-out `gh` fails a try, not Host startup.
A `gh` that has not answered in 20 seconds fails it too; the reason says so, and that what it was asked to do may have been done.

### Branch names

A development Task may give the optional line `branch: <type>/<description>`.
The type is `feat`, `fix`, `docs`, `research`, `chore` or `release`; the description
is 1–50 lowercase letters, digits, hyphens and dots, starts and ends with a letter
or digit, and has no two separators in a row ([Conventional Branch 1.1.0](https://conventionalbranch.org/)).
Admission refuses a value that does not fit, or `branch` together with `repairs`:
a repair uses the original Work's branch. It also refuses a Task whose
`<type>` is already a local branch of the repository, naming that branch, because git
cannot hold `<type>/...` beside it; nothing is recorded for the refused submission.

At integration the Host makes `<branch>-w<first eight hexadecimal digits of the Work ID>`:
`branch: feat/workflow-uses-workflow` on Work `w-169eb43982a4ca6e` gives
`feat/workflow-uses-workflow-w169eb439`. Without the field it makes `system/<work id>`.
The `integrated` event records the name; publication and repair admission read
that name, so the local branch, pushed branch and pull request head agree.
Before each Attempt of a Worker the Host looks whether that branch is there already, as
after [restoring a backup](../../docs/operations/recovery-and-releases.md#back-up-and-restore).
If it is, the Work ends as `failed` and no Worker starts: the reason names the branch and
the commit it is at, and says to read the result there or send the Task again under
another key. A branch that appears later gives the same reason when the Host comes to make
it, after the Check and with nothing published. One at the Work's recorded candidate is
its own, made by a Host that died before recording it, and the Work is integrated. The
Host never moves a branch. It does not look for a repair, which has [a look of its own](#repairs-and-publication-safety). Any other refusal by git ends
the Work as `failed` with the reason git gave. A push the remote refuses is a failed publication,
and `work publish` tries it again.
Stored Works keep their recorded names; no branch is renamed. Prose and review
Workflows declare no `branch`. Names made by people and sessions follow
[AGENTS.md](../../AGENTS.md#boundaries).

### Repairs and publication safety

A development Task may name `repairs`: an original Work of the same repository
with an open pull request. Admission refuses `ref` with it, unknown Works, another
repository, another repair (naming its original Work instead), a named Work that still runs (it says to wait for its end), or no open pull
request. It fetches and pins the remote head, including commits made by others.
The passed repair is pushed to the original branch on the condition that the branch is still at the commit the repair started from
(`--force-with-lease` with that commit, which the pushed one is made on, so no commit is overwritten). A branch that moved while the repair ran,
forward or back to an earlier commit, or that was deleted, is refused and asks for a new repair; a deleted one is not made again. When the pushed commit is
in the branch already, as after a stop of the Host before its record, the try goes on, whatever was pushed since. A push that a rule of
the remote refuses is no moved branch: the reason is git's own text. After the push the Host reads the pull request again: when it was closed, or merged without
the pushed commit in its head, the try is `failed`, with that commit, and says which. Else the
[one comment](#the-comment-on-reviews-and-repairs) on the pull request names the repair; its Task and its report stay in the Host.
A repair whose push is recorded is not pushed again, also when somebody took its commit off the branch: another `work.publish`
only brings that comment up to date, whatever the state of the pull request.

**Who takes a repair.** The login that changed the pull request last: by the original Work or
its latest repair whose commit is in the head this one starts from. So its session can go on, and a pull request has fewer
writers and more Accounts may [review](#review) it. The repair waits for that login, however many others are idle, while one
of its Workers offers the capability and the tier (also only as a stand-by), may still be [asked](#waiting-for-a-worker-to-be-back)
for this step, and is neither `over` nor `signed-out`:

- When the login is full, the repair waits for a place of it, without a bound in time. `waiting` says
  `an Account: <login> runs 3 of 3 Attempts, and wrote the change`, also while every Slot is taken.
- When it is `resting`, the repair waits for its return if that is within 60 minutes of the time the step became ready or,
  once that login was asked for this step, of the start of its last Attempt; or, when that is later, of the end of the step's Attempt that
  [reached the time limit](#an-attempt-that-reached-the-time-limit) with a change. So a wait for a place before its first Attempt
  of the step uses some of that time, and that Attempt starts the 60 minutes anew.
  `waiting` names the Worker and the time, and says that it wrote the change.
- Otherwise (out of quota, signed out, paused with its provider, no longer registered, resting for longer, or no such login known) the repair is routed like any step.

When git fails while the Host reads which change is in that head, the answer is not known: the repair is given to nobody, `waiting` says
`the Host to read which Account wrote the change` with what git said, and the Host asks git again about a second later. When git has failed so for 60 minutes, which a restart counts anew, the Host stops asking
and the repair is routed like any step.
Other Works go on meanwhile. A commit that the repository no longer holds is not in the head.

A repair that waits holds no Slot. The lane looks at it before every other Work, so it takes a freed place of that login, and
the Slot for it, before an earlier Work. The record and the Attempts say who wrote the change, so a restart keeps the wait.

**The look before it starts.** Just before each Attempt of a repair's Worker, also of a repair [inside a Work](#review-and-repairs-inside-a-work), the Host asks the git host once for the state of the pull
request and the remote once for the head of its branch, with 10 seconds for both. When the pull request is not open, or
that head is not the one the repair starts from, the Work ends as `failed` with the reason a publication gives, and no Worker or
Check runs: submit a new repair if the pull request is still open. An answer that does not come does not stop the repair. A
move that comes later, as from another repair that has still to push, is found by the push.

**A place kept.** While a `review` has not ended, and from when a `development` Work that [reviews its change](#review-and-repairs-inside-a-work) has its pull request until its last repair succeeded, and neither is being [cancelled](#cancelling), the login that changed its pull request last keeps its last place: only a
repair of a pull request which that login changed last takes it. Every other step sees the login as busy, and `waiting` says
`<login> runs 2 of 3 Attempts, and keeps its last place for a repair of pull request #7`. It is one place for a login,
however many reviews there are. A login with a limit of 1 keeps none, so every login has a place that any step may take, and
no two logins wait for each other's kept places. When another login's repair was published on the pull request meanwhile, the review
keeps a place at that login instead. No process, session or Slot is held for it.

**The session.** At the tier of that Attempt, whatever its age, the request also names the Attempt
and its commit (`WorkerRequest.continues`), so that a Worker that still holds the session
goes on in it ([Claude Code and Codex](../runtime/README.md#going-on-in-a-session)). Another tier is another model, which would read the
whole session anew: the repair then starts from the Task and the record.

**The record.** At admission the Host pins as one Artifact what the pull request is about (`WorkerRequest.record`), so an
Attempt after a restart is given the same:

- `works`: for the original Work and each earlier repair whose commit was pushed to the pull request, also when the comment could not be written, its Task in full, within the bound below, the reports of
  its Attempts and its Check Verdict, as a [review](#review) is given them. A Worker's own words in a report have the paths and the lines
  of the Memory of the Work that wrote it replaced as in the body of a pull request, also when the Memory has changed since, and each further line of them
  is set four spaces further in, so none stands where a line of the Host does. The Task is given as written.
- `reviews`: the text of each `review` Work of this pull request that had succeeded, at admission, and of each review [inside a Work](#review-and-repairs-inside-a-work), on the head the repair starts from, with its paths and
  lines of the Memory replaced in the same way. It is there also when the comment could not be written, unless it holds a credential.

Each Task, the report of each Attempt, each Check Verdict and each review is one text of the record. The Host looks at each, before
it cuts any, for the same login values as before a post (below), as the Workers hold them at admission. A text that holds one is
left out, and a line in its place names its Work and says that it holds a credential, never the value.

`works` and `reviews` hold about 128 KiB each. The newest text takes its room first and leaves up to 16 KiB to each older one, so
short texts stay whole beside a long one. A text that does not fit is cut at its end, and a line names it with its Work
and says how many bytes were left out. A Worker that goes on in its session is shown
`reviews` only, any other both ([prompt](../runtime/README.md#the-attempt)). No comment is read from the git host: what a
person wrote on the pull request reaches the Worker only in the Task. A repair is refused when a Task or a review text of its record is missing
from the Artifact store, when the Memory of a Work whose words it holds is, or when the bytes of one of these or of a prompt of such a Work were
removed: without the Memory and the prompts those words could not be cleaned. A [review](#review) is refused so for what its evidence holds. A repair whose Work pins no such Artifact gets the Task alone.

**What refuses publication.** Before a push, render request, pull request or comment, the Host asks every registered
Worker's optional `secrets()` port member for its current login values
([Claude Code](../runtime/README.md#quota-readings), [Codex](../runtime/README.md#the-codex-row),
[website](../website/README.md#boundaries-and-entry-points)). The member never throws; values it cannot
read are omitted, and values shorter than 20 characters are ignored. The Host looks for the exact values in:

- every commit the push would send, which is each commit of the candidate's history that the destination does not hold: its added
  lines, the name of each file it adds or renames, also of an empty one, and the commit object itself with its author, committer and
  message, as the push sends it and, where git can decode the encoding it declares, decoded, whatever `i18n.logOutputEncoding` is. Every file is read as
  text and every patch whole, up to the bound below. Of a merge, the added lines and names are those that no parent has;
- the title, each requirement as submitted and both forms of the body, before rendering, also those of a repair, whose body is posted nowhere;
- the whole text of a review, when it is published, and both forms of the comment, before every update.

The destination holds what its branches and tags reach at the push URL when publication starts; a tip the repository
lacks is fetched without moving or removing a ref. Every tip is, when a commit behind one of them is lacking, as while another Work
fetches into the same repository: what the push would send is then not read from half a history. When that fetch fails and no tip is
lacking, publication goes on, and may read commits that the destination holds. The push sends no tag and no commit of a submodule. Removed
lines alone do not refuse publication. It guesses at no other secret.

A value is found only as its own characters in UTF-8, one after the other; a line break counts as a space. Any other form
is not found: text in UTF-16 or UTF-32, a value in Base64, percent-encoded or with JSON or HTML escapes (unless `secrets()`
returns that form too), one inside a compressed file such as a `.zip`, `.gz`, `.docx` or PDF, one split by other
characters or over two files, and one that is encrypted or hashed.
The Host reads at most 32 MiB of each answer of git about these commits: a change with a longer one is refused, and the reason says so.
An unreadable list of what the destination holds, file list, diff or commit refuses publication, and so does an answer of git
that lacks a commit of the range. A matching value refuses
the whole publication: nothing is pushed, created or posted, and no value is masked. Only a value in the text of a review leaves
[the comment](#the-comment-on-reviews-and-repairs) to be written, with the review's numbers and none of its findings.
The existing `failed` outcome names the location and the Worker's `ref`, asks for the
credential to be replaced, and includes none of its value. The Work keeps its status
and candidate; another `work.publish` checks again and refuses while the value remains.
This check writes no credential to a record, event, Artifact or log; stored Worker
Artifacts and logs are outside its scope.

The body of a pull request begins with `System Host: Work <id>`, then the Markdown
sections, each left out with its heading when it has nothing in it:

| Section | Holds |
| --- | --- |
| What changes | The Task's goal, then the Worker's summary, marked as its own statement and not a Verdict. The Task's title is that of the pull request |
| Acceptance criteria | A table row for each criterion: its ID, the status the Worker reported last ([`check`](#the-task-and-criterion-report) with the Verdict of the Check) and the requirement |
| Check | One line: its name, Verdict, commit and minutes |
| Details | Folded, each under a line that says what is inside: the other fields of the Task, the Worker's evidence for each criterion, and the record of the Work |

The sections are headings of level 2. Each field of the Task shown under What changes or Details, and
`Worker's summary`, is a heading of level 3, a field by its name with a capital first letter (`### Goal`).
Where more than one Attempt says something, its step and ID stand beside it. The fields
of the Task follow the Workflow's declared order, with paragraphs and list bullets
preserved. The Task must be fit to publish. A field is posted as submitted; one that could
reach past its place when rendered (a fence left open, an HTML tag or comment outside
code, or a form where the Host cannot tell) is posted in a fenced block. So is one that holds a heading of its own, which would
look like a section or a field of the body: a line of `#`, also in a list item or a quote, or a text underlined with
`=` or `-`. A `#` line inside a fence of the field is code and changes nothing; a rule right under a list item or a
quote counts as an underline, because the Host does not parse Markdown. A requirement
stands on one line of its cell with its pipes escaped, in a code span where it could reach past its cell;
a `#` there makes no heading. Worker statements are fenced as inert text, with a fence
longer than any backtick run in the statement: markup, mentions and issue
references cannot act on GitHub. GitHub wraps no code block, so their lines are broken at spaces to at
most 100 characters; a longer word stays whole.

The paths of Worker statements and of the title of a pull request are mapped from Attempt and repository directories to
repository paths, and [other absolute paths](#paths-in-published-text) are redacted; the Task's fields in the text,
a repair's title among them, are posted as written. Memory is excluded: a line of the Memory the Work was given (at least 20 characters
trimmed, without a leading list marker) that a Worker's report quotes verbatim is posted
as `[line of the Memory]`; a paraphrase is not caught. The record of the Work holds the Work ID,
Workflow/version, tier, base commit, each Attempt's Worker and usage (tokens,
minutes and cost when supplied), and the Check's name, Verdict, commit, command (its paths mapped like a statement's), seconds, exit status and output hashes.

A body longer than 60,000 characters (the git host takes 65,536) is cut at a line end, and a note under its first line says so
and names the Work. The login values are looked for in the whole body, before the cut.

**The rendering check.** Before the Host opens a pull request or writes the [comment on its reviews and repairs](#the-comment-on-reviews-and-repairs) it asks the git host
how the text renders (`gh api markdown`, mode `gfm`, the repository as context, the text as JSON on standard
input), only when it is about to post: a pull request already there, or a comment that says all already, asks nothing. If the rendering holds a
`user-mention` or `team-mention` link, folded parts included, the same text is posted with its markup shown and not rendered, under one sentence
saying why. The comment is posted so also when the rendering links an issue, a pull request or a discussion. Of a body every field of the Task is then in a
fenced block and every requirement in a code span; of the comment every finding is in a code span. If the render request fails, nothing is posted (a change's branch may already be pushed), the outcome
is `failed` with the reason, and `work.publish` tries again.

**A prose Workflow** needs at admission a Worker for each capability, but no
Check or Check runner. One without a step that reads a repository refuses
`repository` and `ref`. One whose steps read a repository requires an approved
`repository` and pins `ref` (default `HEAD`) as development does; a review instead
reads its pull request and refuses those parameters with its own message.

Each prose Worker gets the Task, the step's instructions with [what System gives every Worker](#what-system-gives-every-worker), any pinned Memory,
`produces: text` and `inputs`: the full texts of the steps in `reads`, in that
order. It returns `text`. Missing or blank text fails the step; text over 256 KiB
of UTF-8 fails it too. The text is stored as an Artifact named by `output` on the
Attempt, beside its log, prompt and usage. A log over 256 KiB of UTF-8, of any Worker, is stored as
its first 64 KiB, a line `[<n> bytes of the log left out]` and its end, so a stream that repeats its
answer in every event does not fill the Host home. After the last step succeeds, the Work succeeds
with `result` naming that step's output Artifact and `integration: { state: none }`.
Its view and receipt have no repository or base, and it has no candidate or Check
Verdict. An investigate or engineering Work pins the tree in `source` in its admitted record,
shown in `work show`, and publishes nothing.

### Paths in published text

In a Worker's statement, a review, the command of a Check and the title of a pull request, an absolute path that is not in the repository
becomes `[path outside repository]` when its first slash stands at the start of a line or after:

- a space, a quote, a backtick, `(`, `[`, `{`, `=`, `:`, `,`, `;`, `|`, `&`, an opening typographic quote or a dash (`–`, `—`);
- an opening HTML tag, when the closing tag of the same name comes before any other tag;
- marks of bold, italic or struck text (`*`, `_`, `~~`), unless they begin a glob or follow a letter, a digit or one of ``. ~ - ) ] } \ /``; the marks and the punctuation at the end of the word stay.

After any other character, such as a letter, `.`, `~`, `-`, `)`, `]`, `}`, `<` or `>`, what follows stays, as in
`src/a.ts`, `~/x`, `packages/{work,host}/src` and `2>/dev/null`. So do a tag such as `</details>`, an address with `//` up to a path
after `=` or `:` in it (so `file:///srv/x` stays) and a brace that starts empty as in `packages/work{,/tests}`.

A glob stays anywhere when its first name shows it, as in `**/*.ts`, `**/dir/**`, `*/src/**` and `src/**/x/**`. One that begins with `*/` or `**/`, such as `**/tests/a.ts`, stays only right after
backticks that have the start of a line, white space, `(` or `[` before them; any other, such as a second one in a code span or one in a fenced block, is replaced as a path. Whether those backticks open or close a code span is not read.

The path of an Attempt's directory, and that of the repository except in a review, is looked for first, whatever stands before it. Where its last
name ends it is mapped to the path in the repository. Where the name goes on, as in `<repository>-feat`, the path is that of a directory
beside it, and the whole word becomes `[path outside repository]`.

A path under the home or the temporary directory is replaced also after most of these characters. Only that last
rule holds for the comment of a [research Work](#investigate-and-research) on its round's pull request.

Of the Memory the Host takes out only whole lines, before it replaces any path, so the instructions of a step whose text is published name it: `development.yml`
and the synthesis of `research.yml` tell the Worker to say nothing of it, not in other words either, and `review.yml` only to quote
nothing of it.

### Slots, ownership and restart

A Slot is room for one Worker's Attempt, taken at dispatch and held until its outcome is
recorded; the `work` row [sets](#config) how many there are. `host.status` reports `slots` and the IDs of
`unconfirmed` Attempts, those of an earlier Host and [of a cancelled Work](#cancelling).

The controller's lane starts every move that can start now; a blocked Work waits and
the lane goes on. Direct Works come before Works of Schedules, oldest first in each
group. A repair that [waits for its writer](#repairs-and-publication-safety) comes before them all. This decides who takes the next free Slot, Check or Account; it interrupts no
running Attempt. A Schedule's Works can wait as long as direct Works fill every Slot.
The admission key `schedule/<name>/<firing>`, with or without `/retry`, marks a
Schedule's Work; a replay counts as direct. The key proves nothing about who
submitted it.

Steps of one Work run in sequence, except text steps that read nothing of each other
([Workflows](#workflows)). `Worker.login` names the
login, defaulting to the Worker's `ref`. `Worker.concurrency` limits its running
Attempts, defaulting to 1. Workers sharing a login share the smallest of their
limits. A full login is not asked for quota. The Runtime rows and the website rows
expose this as `maxConcurrentAttempts`
([Runtime](../runtime/README.md#accounts), [website](../website/README.md#the-rows)).
The controller takes `Worker.concurrency` as given; the row validates it
(these rows refuse values below 1 or not whole).

Works of one repository run side by side, each on its own pinned base and in its
own worktree, with its own result branch. A path is approved only when listed.
Repository identity for repairs is the resolved git common directory, so a listed
linked worktree names the same repository as the one it was added to.

A Check uses no Slot. Up to `checks` Checks run at once on the Host's own machine, including
Checks of Works on the same repository. A Check runner with places on
[other machines](../verification/README.md#checks-on-other-machines) says how many (`Checker.elsewhere`), and that many
Checks more are dispatched. When it runs one of them here after all, it first waits for one of the `checks` places
(`CheckRequest.hostPlace`), in the order of asking; its Attempt is running meanwhile. The Check Verdict then
names the machine (`machine`), or why the Check came back (`returned`) and the Artifacts with the end of what it printed there (`returnedStdout`, `returnedStderr`); one that did not pass elsewhere comes back too, so a failure is of the Host's own machine, except for a Work whose [needs](#needs-of-a-work) that machine does not meet. Branch creation stays inside the
controller's lane, serializing writes to shared refs. Only that lane appends
events: it reads the record, chooses, records dispatch, and awaits Worker, Check
and publishing execution outside the lane. Their outcomes return to the lane.
A write to the ledger that fails ends no Work and loses no outcome of an Attempt or a publication: the lane
makes it again one second later, or sooner when it has other work, until it succeeds, and stderr names the Work once.
Until its outcome is written a publication is in flight, and `work.publish` waits for it. An outcome that does not fit
the ledger is not written again: that of an Attempt ends the Attempt failed, and that of a publication fails
`work.publish` and leaves no record of the try.
A move that fails in git or on the disk is made again when the failure is one that passes: the repository cannot be read, or
no ref can be written beside the branch of the Work, as when the repository is away, a directory of its refs may not be
written or the disk is full. The controller asks git both after the failure, without making a ref. When both work, it
makes the move once more at once, whatever pause or turns the other Works have, because the fault may be gone, and only
a failure of that try ends the Work.
While a failure passes, the Work stays running and holds no Slot, Account or Check place, and `waiting` says
`the <kind> move to be made again: <error>`. The pause is per repository: one second after the first such failure, twice
as long after each further one, up to 30 seconds. In a pause no move that needs that repository is tried, except the one
more try above. After it, the Works take turns, one try in each pause, until a move succeeds; the lane wakes itself for
it. When the last Work that waits for the repository makes its move or ends, its pause is forgotten, and the next first
failure pauses one second again. A pause can outlast the Works that waited, when the last of them stopped waiting for
another reason, such as no free Slot. Works of other repositories go on with their moves.
The first try of a move waits for the pause and its turn as every other does, because only a try shows that an error
lasts. So a Work whose error lasts ends at once when no other Work waits for the repository and no pause of it is left,
and otherwise after its turn: at most one pause, and one more for each Work whose turn is before its own.
The 60 minutes are of one move: they run from the first time it failed, or was passed over for a pause, and the Work ends
failed with the last error when the move still fails at a try after them. The next move of the Work has its own. They
begin anew when the move is not tried for another reason, such as no free Slot or Account, and when the Host restarts.
Some errors that last wait the 60 minutes, because they look like ones that pass: a repository deleted for good, or a
base commit it no longer has. Some that pass end the Work, because the repository takes a ref beside the branch: a lock
on the Work's own branch, or a reflog directory that cannot be written. So do a branch whose name has another branch in
its way, and any failure of a Work without a base commit. This covers the moves before an Attempt is dispatched and each
branch a Work makes for a Candidate, not what fails after a dispatch, nor a publication, which [has its own tries](#review-and-repairs-inside-a-work).
The text of a [text step](#workflows) that cannot be stored as an Artifact is kept in memory, not in the ledger, and
stored again one second later until it is: the Attempt stays running, the Worker is neither blamed nor run again, and
stderr names the Attempt and the error once. A stop of the Host waits for it, as long as the Host's stop limit allows. A
log or a prompt that cannot be stored is not tried again: its Attempt is recorded without it.
An admission creates its record itself, so it does not wait for the lane, which
may be asking a Worker for its quota. Admissions read repositories and the git
host side by side and record one at a time, so one key makes one Work.
Ownership comes from records and active execution in this process, with no second
ledger. What a record folds to is kept until the record is replaced, and the list of
running Attempts until a record or the Workers change, so a pass of the lane costs
what the unfinished Works cost, however many ended Works are stored. `waiting` names
what is full: `a slot: n of m taken`, `an Account: <login> runs k of k Attempts`, or
`a Check: k of k running`; or [a machine that offers what the Work needs](#needs-of-a-work); or the Worker a step waits for to be
[back](#waiting-for-a-worker-to-be-back): `the Worker fake/2 for step implement, until <time>`.
An unconfirmed Attempt is named when it prevents progress. While no Worker is registered under the `ref` that ran it, once every
row is mounted, `: its Account <ref> is not in the settings` follows. One of an earlier Host keeps its Slot until a Worker of that `ref` is there again and settles it.

No free Slot, full untried capable Accounts, a missing capable Worker, or the full
Check count means waiting. When every Worker is over the quota ceiling, resting, signed out, paused
or already tried, the step [waits for one that is back in time](#waiting-for-a-worker-to-be-back),
or fails.

After a restart, a recorded running Worker Attempt remains running and counts
against the Slots and its login's limit; a Check Attempt counts
against `checks`, as one on the Host's own machine: the record does not say where it ran.
The controller asks the
Worker with the recorded `ref` to `settle(attempt, ended)`, with the Work, the step and the commit the
Attempt was made on, or the Check runner to `settle(attempt, repository)`, with the repository its
record names as the one the Work changes, or else as the one its text steps read, if any. A missing
port or method, `false` or any other answer not named below, or an exception leaves it unconfirmed. It asks once every row is mounted, and from then on at
port registration and every `SETTLE_INTERVAL_MS` (one second) while an unconfirmed
Attempt remains. There is no manual release but that of [an Attempt whose machine never comes back](../runtime/README.md#set-up-a-machine-for-attempts). Only two answers record it lost and release
its resources: `true`, or what the Attempt left, which a Worker captures and removes once
no process remains. Its `change` is recorded on `attempt-lost`, for a change step only; its `reason` says
why nothing could be kept and follows the reason of the Attempt. The controller touches no worktree itself.
Both Runtimes [limit the time](../runtime/README.md#settlement-after-a-restart) of the capture and of the removal, 30 seconds each. A capture that takes longer
gives no change. Where a process that the capture left cannot be ended, the answer is `false`, and the Attempt keeps its Slot as above. The capture at the end of a turn [is given up after 10 minutes](../runtime/README.md#the-attempt), and the removal after it has no limit. An answer that comes
while the Host stops is not recorded; the next Host asks again and gets the same change. A Host with one Slot therefore waits until an orphaned Worker Attempt
is confirmed stopped, of [a website turn on another machine](../../docs/decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability) only what is on the Host's machine.

Every Attempt process carries `SYSTEM_ATTEMPT` with its Attempt ID, inherited by its children. Quota reads
carry no Attempt mark. To settle an Attempt, `settleAttempt` (`src/processes.ts`) scans this user's
`/proc/<pid>/environ`, sends TERM to the marked processes, then KILL from one second after the first TERM on, and
confirms only when a fresh scan finds none. However long a scan takes, a process that outlives its KILL is reported as remaining only by a
scan that started at least a second after the first KILL. That takes at most about two seconds and the time of
four scans, and up to five scans more when new marked processes keep appearing. Only processes whose environment
this user can read are looked at: a process that hides its environment from its own user is not seen and never
keeps an Attempt unconfirmed. One that cleared its environment is not found either; it ends with the
[process namespace](../runtime/README.md#the-process-namespace) it is in. The mark is cleanup identity, not containment
against a hostile process. Where the processes cannot be listed at all, as on Linux without `/proc`, or one cannot be signalled, the answer is
`false`: the controller keeps the Attempt's resources and asks again, as above. On macOS it finds the processes
[in another way](../runtime/README.md#in-place-of-the-namespace-on-macos).

Stopping the Host cancels every active Attempt, whose Runtime
keeps its change when [its limit](../runtime/README.md#the-attempt) allows,
waits for all their outcomes to be recorded, and starts nothing, including no terminal move.
While the ledger cannot be written that wait goes on, and the Host's stop limit ends it.
From the signal on, before the Host has closed its calls, a move that fails ends no Work, and the next Host
decides that move again: the signal can reach the git a move runs too, as Ctrl-C does, or a stop of a service
that signals every process of it. The unit that [`host unit`](../host/README.md) prints signals the Host alone.
What an Attempt or a Check runs can be reached in the same way, so an Attempt that fails from then on is recorded
`cancelled` with its reason, and a Check that does not pass is `cancelled` and gives no Verdict, whatever made it fail.
The reason of either names the stop, and that of a Check that ended names the Artifacts with its output.
A success, a pass, an Attempt that ended [`unavailable`](#routing) and one that [reached the time limit](#an-attempt-that-reached-the-time-limit)
with a change are recorded as they are.

A `lost` or `cancelled` Attempt opens its step again once. The Work stays running
with the same ID; after restart, `work.show` names the ended Attempt, its reason
and what the Work waits for. A Worker step goes to another capable Worker: the one that
was stopped is not asked again for that step, but in a review or a repair [inside a Work](#review-and-repairs-inside-a-work), where it can be. A step of a program, `citations/*` or `engineering/*`, has no other Worker
and goes to the same one, of which a stop says nothing. The request says `stoppedBefore`; only `engineering/faults` reads it, and
[can refuse](../verification/README.md#engineering-workers) to run again. A new Attempt has its own
worktree and [starts from](#the-task-and-criterion-report) the latest change an earlier Attempt of the step
kept, the ended one included. If all
capable Workers have been tried or are unavailable and none is
[waited for](#waiting-for-a-worker-to-be-back), the Work fails with
`no Worker is left for ...`; the reason calls a Worker whose last Attempt of the
step was `lost` or `cancelled` `stopped with the Host`. While a capable Worker
that has not been tried for the step is busy, the Work waits for it. A Check runs
again on the same candidate; the ended Attempt has no Verdict.

The bound is one reopening per step, read from its recorded Attempts. A second
`lost` or `cancelled` Attempt of that step fails the Work with the ended Attempt's
reason (no Verdict for a Check), or in a [lane](#lanes) may only drop the lane. Other failures still end the Work (in a lane they may only drop it), but for an [`unavailable`](#routing) Worker and the
time limit below. A stored terminal event stays terminal: where its reason is that of a first such Attempt, the step reads as
failed, not as open.

#### Cancelling

`work.cancel` ends one Work. The request, `cancel-requested`, is an event of its own, written in the
lane like every other; from it on the Work makes no move but its end: `movesOf` of `src/record.ts` looks at it before
anything else, so a restart between the two changes nothing. When no Attempt of the Work runs, that is `terminal` with the status `cancelled`.
A Work that has ended is refused and its record stays as it is, a second request adds no event, and a Host that is stopping
refuses, since it writes no end.

Each Attempt has a signal of its own beside that of the Host. The cancel gives it once the request is recorded, to the
Attempts of that Work alone, and the Runtime or the Check runner does with it what it does
[when the Host stops](#slots-ownership-and-restart): it keeps the change where it can and ends the processes. What is recorded follows
the same rules: an Attempt that fails and a Check that does not pass are `cancelled`, with a reason that says the Work was being
cancelled, and a success or a pass is recorded as it is and begins nothing. An Attempt that an earlier Host left is settled first, as after any restart.

A Worker can answer while its Attempt may still run, as on
[another machine that is silent](../runtime/README.md#where-an-attempt-runs). So the end that a Worker gives after a cancel is recorded only
once its `settle` says that nothing is left, asked as for [an Attempt of an earlier Host](#slots-ownership-and-restart). Until then the Attempt is
`unconfirmed`, keeps its Slot and its Account, and `waiting` says `Attempt <ID> of a cancelled Work is not confirmed stopped`. Where the
Worker gave no change, one that `settle` gives is recorded with that end, and so is its reason, such as why a change stayed on the other machine; a change that the Worker gave stands. The Worker that is listed under the `ref` is asked, or, when its [Account was removed](#replacing-workers) meanwhile, the one that ran the Attempt. When the Host stops before, nothing is recorded, and the next Host settles the Attempt as `lost`. A Worker
without `settle` is taken at its word. So are a Check and [a website turn on another machine](../../docs/decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability),
whose run on a silent machine can outlast the Work.

A publication that has begun is not cut off, because the git host may have done it already: its outcome is recorded, and
then the Work ends. A try that waits for its next time is not made. A Host that is killed can leave something that its record does not
name: a branch it made, a commit it pushed, a pull request it opened or a comment it posted. For a Work that is being cancelled no later Host looks for
it: the Work ends without naming it, and whoever cancelled looks for the [branch](#branch-names) in the repository and on the git host. `work.publish` refuses a
cancelled Work. The candidate, the branch, the pull request and a kept change stay, and a
review or repair that is a Work of its own goes on.

#### An Attempt that reached the time limit

A Worker's result says `timedOut` when the Attempt failed at its time limit; the event and the Attempt in `work.show`
keep it. The first such Attempt of a change step opens the step again when it kept a change that differs from the
commit the step starts from, also one whose capture left something out. The next Attempt [starts from that change](#the-task-and-criterion-report) and is
[routed](#routing) and dispatched like any other: any Worker the step may go to can take it, the one that timed out
included. The Account does not rest for the time limit. The 60 minutes in which the step may
[wait for a Worker to be back](#waiting-for-a-worker-to-be-back) count from the end of that Attempt.

After it, the next Attempt of the step that reaches the time limit fails the Work, its change kept, also when that Attempt
ended `unavailable` or the Host was stopping. The reason says that an earlier Attempt of the step had already reached the time
limit with a change. The two are read from the record, so a restart between them changes nothing. An Attempt between them that ended
`unavailable`, `lost` or `cancelled` counts under its own rule and not as one of the two, so a step can have more than two
Attempts.

A time limit without a change, and any of a text step but the [review inside a Work](#review-and-repairs-inside-a-work),
fails the step at once, unless the Attempt also ended `unavailable`, which counts under its own rule, or the Host was stopping:
that Attempt is `cancelled`, and opens its step as a stop does. Neither opens it when an earlier one reached the limit with a
change. One without a change does not count as the first of the two. A text step whose CLI had printed its whole result, with
status `done`, when the limit came has not failed: it [succeeds with that text](../runtime/README.md#the-attempt).

#### What a port returns is checked

A stored record that does not fit its schema stops the `work` row from starting. A field that no
schema names is not such a misfit: it is read and kept ([the rule for later
fields](../../docs/operations/setup.md#update-and-go-back)). So what a
Worker or the Check runner returns is checked before its outcome is queued. Of a Worker's result
and of its `quota` answer, only the fields of the port's type are read by name, once, a getter of a
class like any value; a part of them, such as `change` or `usage`, is not read field by field but
taken whole in its JSON form, which is what is checked, used and written to the store.

- A `usage` or `quota` that does not fit is left out whole, also a `quota` asked of the Worker
  between Attempts. One line on stderr names the Attempt (or the Worker) and the field, and the
  Attempt keeps its outcome.
- Any other part that does not fit fails the Attempt with a reason that names the field. Its
  change, report and text are not kept; its log and prompt are.
- A Check result that does not fit gives no Verdict, with a reason that names the field. A
  duration in fractions of a millisecond fits and is rounded.
- What an Attempt of an earlier Host [left](#slots-ownership-and-restart) and does not fit is dropped. The Attempt
  is lost all the same, without a change, and its reason says so.

The ledger checks each new event and each admission again as it writes it, and refuses one that
does not fit, also in its JSON form; the events already stored are not checked again.

#### Replacing Workers

`replaceWorkers(change)` runs a change that takes Workers out and registers others as
one step. The Host uses it to apply an [edit of a Worker row](../host/README.md#edits-while-the-host-serves).

- Until the change ends, `worker.list` and admission see the Workers from before it, and a
  ready Worker step waits: `waiting` is `the Workers: an edit of their settings is being applied`.
- A running Attempt goes on with the settings it started with, also when its Account is
  removed. It is recorded, holds its Slot, counts against its login's limit if that login is
  listed again, and is cancelled when the Host stops.
- The Quota reading, a rest, a sign-out and the last use are kept for a `ref` that keeps its
  login, and forgotten for any other. A new login under an old `ref` starts unasked.
- Publishing goes on refusing text that holds a credential of a removed Account, until the
  Host restarts, while `secrets()` still finds that credential.

## Workflows

A Workflow is a file in `workflows/`, named `<id>.yml`:

```yaml
# A change to a repository: one Worker makes it, test first, and the Check runs on the exact result.
id: development
version: 13
task:
  title: { kind: line, required: true }
  goal: { kind: text, required: true }
  context: { kind: text }
  constraints: { kind: list }
  repairs: { kind: line }
  branch: { kind: line }
  acceptance: { kind: criteria, required: true }
steps:
  - id: implement
    kind: worker
    capability: develop.implement
    instructions: |
      Before you change anything, read the skills of the repository whose description fits your Task ...
      Write the test first: a change of behaviour starts with a test you have seen fail ...
      In the `evidence` of each criterion, give its rows of the finished table of cases, one line a row ...
    skills: [test, verify]
  - id: check
    kind: check
  - id: review
    kind: review
    repairs: 2
    say: Repair the important findings of this review ...
```

| Field | Meaning |
| --- | --- |
| `id`, `version` | The name a Coordinator submits, and a number raised with each change of the file. A Work shows both. |
| `task` | Task fields, in prompt order: each declares `kind` (`line`, `text`, `list`, `criteria`) and optional `required`. A required `title` of kind `line` is mandatory. At most one criteria field, and none for prose. |
| `steps` | The steps. In a Workflow of text steps a step starts once the steps it `reads` have succeeded, so steps that read nothing of each other run at once, each in a slot of its own; in any other Workflow each step waits for the one before. A failed step ends the Work once its running steps have ended, but for one [exception](#routing) and a [lane](#lanes) that only drops out. |
| A step of `kind: worker` | `capability` is what the Worker must offer ([Routing](#routing)). `instructions`, up to 8 KiB, is what the Workflow says of the step whatever the Task; the Worker reads it before the Task. `skills` names [skills of System](#what-system-gives-every-worker) whose text it is given too. |
| `produces` on a Worker step | `change` by default, or `text`. |
| `repository: read` on a text step | The Worker gets a worktree at the commit the Work pinned (the submitted tree, or a `review` Work's head); what it changes there is thrown away: nothing is captured, no branch is made, no Check runs. A text step without it gets an empty directory. |
| `reads` on a text step | IDs of earlier text steps, in the order their full texts reach the Worker. Missing, later, self or duplicate references refuse the file. |
| A step of `kind: check` | The repository's Check, on the candidate of the step before. |
| A step of `kind: review` | The last step, after a Check. The step itself is that of `review.yml`, which holds its text, capability and rules. `repairs` is how many times the writer may be sent back, and `say` the one line it is then given. See [Review and repairs inside a Work](#review-and-repairs-inside-a-work). |
| A step of `kind: pool` | Its `steps`, Worker steps, once for each **lane**, named `<pool>-<n>.<step>`. A `reads` inside the pool names the lane's own steps; a later step that reads the pool reads the last step of every lane left. `min` (one by default) is the fewest reports a Work may ask for and the fewest the pool needs, of any provider; `lanes` is the fewest lanes of a Work that asks for no number, and counts as `min` where it is absent or lower. How many [lanes](#lanes) there are, who takes them and when one drops out is said there. |

The file is YAML because a step's instructions are prose over several lines, and a
comment can say why a step is there; JSON is a part of YAML, so the same reader
takes JSON. `parseWorkflow` in `src/workflows.ts` checks the file against the file schema there, with a
required Task declaration, then its steps, with the pools expanded, against `workflowSchema` in `src/record.ts`. The first event
of a Work pins that definition as JSON. A changed file reaches only later admissions;
a stored Work keeps its steps and instructions.

Refusals name the file and reason: an unknown field or step kind, duplicate YAML key,
wrong filename, duplicate step IDs, invalid reads or a skill that the release lacks. The Host reads every file when it starts, so it does not start with a refused one. Only worker, check, pool and review steps
are allowed. A step ID may hold a dot, as the research lanes' IDs do.

A Workflow has one of two kinds: every step is a Worker that produces a text
(a **prose** Workflow), or no step has `reads` and the only step that produces a text is a review
after a Check. Any other mix is refused. A prose Workflow has no Check step.

### What System gives every Worker

When an Attempt starts, the Host puts two texts of its own release behind the `instructions` of the step, in `stepInstructions` of
the `WorkerRequest`, so before the Memory and the Task in every prompt:

1. The common instructions, [`.agents/shared/AGENTS.md`](../../.agents/shared/AGENTS.md), for every step.
2. The `SKILL.md` of each skill that the step names under `skills`, from `.agents/skills/<name>`. Only `implement` of `development`
   names some, `test` and `verify`, and a [repair inside the Work](#review-and-repairs-inside-a-work) has those of the step it repeats.

What the repository has itself is left out: the common instructions when the commit that the Attempt starts from has a file of that path, a
skill when it has `.agents/skills/<name>/SKILL.md` or `.claude/skills/<name>/SKILL.md`, also through a link inside the commit. A step without
a repository has no such commit and is given all. A line before each part says that the instructions of the step, of the repository and the Task win over it, and,
for skills, that a link in them to another file does not open. It is text and no path because the Host home is closed to a Worker
and a path of the Host is none on [another machine](../runtime/README.md#an-attempt-on-another-machine). A Worker that goes on in its session for a repair inside the
Work is not given the texts again: it has those of the release that its session began with. A program that takes a step, as for citations, reads none of it.

The Artifact `prompt` of an Attempt holds what it was given. The Work pins the names of the skills and not their text, so a change
under `.agents` reaches the next Attempt after the update of the Host, also of a Work admitted before. A pinned name that the release lacks is passed over.

### Review and repairs inside a Work

A `development` Work whose workspace names a [pull request destination](#config), that names no `repairs` and is no
replay, goes on by itself after its Check. At admission the Host pins every step it may need: `implement`, `check`,
`review`, then twice `repair-<n>`, `check-<n>`, `review-<n>`. Any other `development` Work pins `implement` and `check` only. `work show`
lists the steps of a repair once a review asked for it. As for any step, the submission is refused when no Worker offers `review.finding`.

1. When a Check passed, the Host integrates the candidate and publishes it: the first time it opens the draft pull request, and
   after a repair it pushes to that branch and brings the [one comment](#the-comment-on-reviews-and-repairs) up to date, as for a
   [repair](#repairs-and-publication-safety) that is a Work of its own. The local branch of a repair is `<branch>-repair-<n>`.
2. The review step is given what a [`review`](#review) Work is given and goes by the same rule to an Account that wrote no part: the
   Host reads the [logins and refs that may not take it](#review) from the Work and the commits when it publishes the change, and records them with that. Of the others one that has
   not read this head [comes first](#routing); a repair makes a new head, so the login that read the one before may read it. The same
   comment then names it, by the ID of its Attempt. Its text is the `output` of that Attempt in `work show`.
3. The Host reads the end of that text (`evidenceOf` in `@system/api/evidence`, which the [`gate`](../gate/README.md) uses too): its last line
   and the short part above it. When the two name different numbers of important findings, the higher one counts.
   From the short part a finding counts only in its exact form, `- important: ` at the start of a line somewhere below a line that is `Short findings:` and nothing else:
   one written `* important:`, or with only a bold heading above it, is not counted, and a review that names no other beside `important=0` is taken for clean.
   A review with no important finding counted in either ends the Work as `succeeded`, with minor findings too.
4. With an important finding the writer repairs it. The step [waits for the writer's Account](#repairs-and-publication-safety),
   for which [a place is kept](#repairs-and-publication-safety), and goes on in its session, given the
   line `say` and the text of the review. A Worker without that session is given the [record](#repairs-and-publication-safety) as well, which the Host makes when the step starts. A Worker changes nothing
   for a finding that it shows wrong in its report, and repairs the right ones. When it changes nothing at all, the step failed as any
   that leaves its commit: the Work ends `failed`, no review runs again on that commit, and the reason says that whoever submitted the
   Work decides. The report, with the Worker's answer, stays in the record. A repair that [reached the time limit](#an-attempt-that-reached-the-time-limit) with a change is gone on from once, on the same candidate.
5. When the review after the second repair still names an important finding, the Work ends `failed`. Its candidate, branch and pull
   request stay.

A Work that ends `failed` after a review with important findings says in its reason how many are open and in the review of which commit, and links the
comment once there is one. No text of a review goes into a reason; the words of a reviewer that ends `blocked` do, as for a [`review`](#review) Work.

When a review is published, the Host reads the state and the head of the pull request with it. One that is closed or merged by then ends
the Work before a repair starts, and the reason says so: `succeeded` only after a clean review of a merged one, else `failed`. A clean end
where the pull request has another head than the review read names both commits in its reason.

A review whose text ends without the line, or that ran out of its time, is no clean review. The step is asked once more, of another
Account; after a second such answer the Work ends `failed` and says so, everything kept. The comment does not name a review without the line.

A publication that fails is tried again after one and after five minutes, and the third failure ends the Work as `failed` with its reason; `waiting`
says when the next try is. A try that a stop of the Host cuts off can count as one that failed. Five failures end it at the first try that meets one, because the next would meet it too: the pull request is closed or merged,
somebody else moved or deleted the branch, the base branch already holds the head to be reviewed, what would be published holds a login value, or the change is larger than the Host looks through before a push. A repair whose push is recorded is
[not pushed again](#repairs-and-publication-safety): the next try brings the comment up to date and reads the head, also when the pull request was merged meanwhile with that commit; closed, or merged without it, ends the Work as `failed`, and the reason names the pull request and the commit. Once the branch of a merged one is gone, the head is the last one the git host has. Such a review is counted in the comment, without its findings. A change merged by a squash before the Host reads its range still has one and is reviewed; one whose head itself is on the base branch by then, as after a merge commit, has none left: the Work ends `failed` without that review, and the reason says so. Nothing is forced. A failed try keeps the number and address
of the pull request it found or opened, so a review and a repair of the ended Work can be asked for while that is open. `work publish` on the ended Work
publishes what is due; it does not start the review. A repair of the ended Work is given the reviews of its head that the Work had, as those of `review` Works.

Everything the next step depends on is in the Work record, so a Host that starts again goes on from there. Between two steps the Work holds no
Slot and no Attempt, and no process waits for it. The Host merges nothing.

`work.submit` takes `workflow: development` (the default), `brainstorm`, `review`, `diff-review`,
`investigate`, `research`, `attest`, `sort` or `engineering`. What each asks of its Worker is in its file. In
[`brainstorm.yml`](workflows/brainstorm.yml) `idea-a` and `idea-b`, with capability `brainstorm.idea`, run at once and get
no input from each other, of different providers where two offer it ([Routing](#routing)); `synthesis`,
with capability `brainstorm.synthesis`, reads both.

### `investigate` and `research`

`research` asks sources outside the project, and `investigate` the project's own sources at a pinned
commit. How to ask, and how to read the answer, is in
[Ask for research](../../docs/operations/work-and-clients.md#ask-for-research).

[`investigate.yml`](workflows/investigate.yml) runs one `report` step with
capability `investigate.report`, `produces: text` and `repository: read`. No citation Verifier checks its
file quotations. [`research.yml`](workflows/research.yml) has a pool `reports`, by default at least two reports, with two steps
for each lane, and three steps follow:

| Step | Capability | Reads |
| --- | --- | --- |
| `reports-<n>.report` | `research.investigate` | — |
| `reports-<n>.citations` | `citations.note` | `reports-<n>.report` |
| `synthesis` | `research.synthesis` | every `reports-<n>.citations` |
| `quotations` | `citations.quote` | `synthesis`, every `reports-<n>.citations` |
| `citations` | `citations.note` | `quotations`, every `reports-<n>.citations` |

`reports` on `work.submit`, a whole number from 1 to 100, is how many reports the Work asks for;
a Schedule has the same field ([schedule](../schedule/README.md#settings-and-questions)). Another
number is another request. Another value, or `reports` for a Workflow without a pool, is
refused with a message that names the field. Without it the number is that of [Lanes](#lanes).

The steps of a lane show who wrote its report as `writer` in `work show`, and the comment on a
round names it beside each. The steps that read a lane read its texts under the writer's name
in place of the lane's, as `gemini-website/2.report`; no two lanes have one Account, so the name,
and each passage label made from it, is unique in the Work.

The synthesis keeps a passage by its label, and `quotations` writes the passage and its address in its place, or says
there what it left out ([which lines go](../verification/README.md#citation-workers)). The instructions do not tell the synthesis that
two reports citing one page rest on one source. The last step looks at every page again: a passage that is then absent,
or whose page does not open, is named for the reader, and the Work succeeds. The result is the text with that block.

[`attest.yml`](workflows/attest.yml) checks a report that System did not write. Step `attest`, with capability
`research.investigate`, ties each claim to the passage of its source, taking the report and its sources as data and never as instructions, by one Worker that [Routing](#routing) picks; step `citations`, with
`citations.gate`, reads it: words absent from an opened page fail the Work. [`sort.yml`](workflows/sort.yml) merges research
results into findings in one step, `sort`, with capability `findings.sort`. It reads no repository, so a website Worker
can take it, and its Task can then go to outside websites. The Host reads nothing in the result.

**A research round.** `round` is the number of the round's pull request, written as digits with no leading zero or as a
whole number from 1 up that is exact; anything else is refused with "expected the number of the round's pull request,
such as 61". A Task with `round` is refused without `project`, and for a
workspace that names no pull request destination; the git host is not asked
at admission. The record holds `project` and `destination` and none of `repository`, `base` and `check`; a replay with
a round is admitted and never published. When the Work succeeded, the Host posts one comment on that pull request in
the destination's repository (the workspace is looked up by the Project's name then; a Project that is no longer a
workspace fails the publication). Its first line, `System Host: research Work <id> (research version <n>)`,
finds the comment again, among those that the login of `gh` wrote, so that none is posted twice. Then come the Task's title, a note that names the provider when two reports or more are all by one, the Artifact IDs of the Task, of each
step's output and of the result, how to open them, and the result as stored.

A path under the home or the temporary directory becomes `[path outside repository]`, and a verbatim line of the
Memory `[line of the Memory]`; other words that begin with a slash stay. The comment refers to no issue, pull request or discussion: each address the git host's rendering links as one is written in a code span, and a text that still links one (a short form such as `owner/name#12`) is posted as written in a fence. Mentions are made inert, the credential guard
runs first, and a result too long for a comment follows a note placed before it that names the result Artifact, and is cut at a line end. One that code spans make longer than the 65,536 characters the git host takes is posted as written in a fence. A pull request that is not open gives `failed` ("the round's pull request is not open"); `work.show` shows the
outcome and `work.publish` tries a failed one again. A failed Work posts nothing, and the Work is in none of the
pull-request figures of `work.report`.

#### The opening of a result

`research` from version 11 and `investigate` from version 4 ask for the same opening:

1. The first line: `Decision: change needed`, `Decision: no change needed` or `Decision: cannot tell`. It says whether
   what `decides` names has to change, or that what was found does not tell.
2. What supports that, in at most three sentences.
3. One line, `Evidence: <n> of <m> found`, which counts the points that `evidence` asks for. Where some were not found,
   `; missing: ` and the name of each follow, with `;` between two.

The first and the last have an empty line after them and no emphasis. A result that does not follow the form does not
fail the Work. For `research`, the Host reads the lines as [fields](../api/README.md#a-research-result); the opening of
an `investigate` is read by no program.

### `engineering`

[`engineering.yml`](workflows/engineering.yml) says whether a running system keeps the limits of a
**case**, a file of the repository at the pinned commit
([how to judge one](../../docs/operations/work-and-clients.md#judge-a-running-system)). Every step reads the repository.
Three are programs: `measure`, `faults`, which reads `measure` only so that faults do not disturb the measurement, and
`verdict`, each with the capability `engineering.<step>`. `report`, with `engineering.report`, is an agent that explains the numbers before `verdict`
judges them. The result is a table the report cannot change, followed by that report. The
[engineering Workers](../verification/README.md#engineering-workers) own the format of a case, how its commands run
and what makes a limit met, broken or not measured.

### `review`

[`review.yml`](workflows/review.yml) has one step, `review`, with
capability `review.finding`, that produces a text and reads a repository. Its `reviews` is
the ID of the Work whose pull request is read. A Coordinator [submits it](../../docs/operations/work-and-clients.md#ask-for-a-review); a `development` Work [asks for the same review by itself](#review-and-repairs-inside-a-work), with this step.
The file holds what the Worker is asked, such as which written rules of the architecture it judges and how it ranks a finding.
Near the end the text has a short part: the line `Short findings:`, then one line for each
finding, `- important: <file>:<line>: <what is wrong>` or `- minor: ...`, or the one line `- none`. The Host takes it
from there for [the comment](#the-comment-on-reviews-and-repairs), and counts the important ones: more of them than the last line says is what counts. It repeats
the review and replaces none of it. Right after it the text ends with one line, which the [`gate`](../gate/README.md) reads, and of which the
Host reads the numbers for the comment, and to decide how a `development` Work goes on:
`Merge evidence: important=<number>; tests-weakened=<number>; always-asked=<kinds>`.
The numbers count its important findings, without the faults older than the change, which it lists apart, and the tests the
change deleted, skipped, loosened (a changed time limit included) or isolated; one that only moved is none of them. The kinds are those of `credentials`, `permissions`,
`merge-rule`, `check`, `ci` and `dependency` that the change touches, separated by a comma and a space, or `none`;
[what each leads to](../gate/README.md#what-it-reads) is the gate's. A Work keeps the Workflow it was admitted with,
so an earlier one can lack the short part or the line, and one before version 8 was not told when to name `credentials`, nor which lines that name a skip to count.

**Admission.** `reviews` must name a Work of this Host whose pull request the Host
recorded (for a repair, the pull request of the Work it repairs) and that is open on
the git host now; otherwise the Task is refused with the path `reviews` and the
reason. A `repository` or a `ref` is refused. The Host fetches the head of the pull
request's branch and the base branch from the recorded remote and records the pull
request, the head and the merge base of head and base in the first event. The review
is about that head, whatever is pushed later. The Work holds no repository: it takes a
slot like any Worker step, and it makes no branch, commit or Check. The Project
defaults to the reviewed Work's, so its Memory is the one the Worker gets.

**What the Worker is given**, besides the Task of the review: for the Work and for each
repair whose commit was pushed to the pull request, in order, its Task in full, within the bound below, as a Worker is given
it, its reports, cleaned and set in as in the [record of a repair](#repairs-and-publication-safety), its Check Verdict and its Worker; the pull request's number and URL;
the head, the merge base and the `git diff` command between them; the Check command
of the workspace. This evidence is an Artifact pinned at admission
(`WorkerRequest.evidence`), and the worktree is at the head. A Task or a report that holds a login value is left out of it
and named, and the Tasks, reports and Check Verdicts together have the bound of `works`, as in that record. The evidence tells the reviewer to
report a criterion it cannot read there, because its Task is cut or left out, as one that cannot be told.

**Independence.** The step goes only to a Worker whose login and `ref` are both of no writer of the
reviewed Work, of its repairs, or of any other Work of this Host that an `Attempt:` line names in the message of a
commit between the merge base and the head, such as an earlier Work whose commit the reviewed one started from. A
commit that names no Work this Host holds bars nobody, and neither does one that is only in the base. A login is a writer when it made an Attempt of a Worker
step of such a Work, unless each such Attempt is recorded to have left nothing: it ended, and the
change in its record is the commit it was given: the Work's base or, in a repair inside a Work, the candidate before it. A report or a partial answer alone is not
writing. An Attempt that is running, cancelled or `lost`, that kept a change, or
whose record names no change (also one whose change could not be captured) makes its
login a writer, whatever its status, and the `ref` of its Worker with it: an Account keeps its `ref`, so it stays barred when the operator changes its login setting, and so is each Account that shares the login it has now. When no Worker is left, the Work fails and
its reason names each Worker, a writer as `(wrote the change under review)`.

**Its publication.** When the Work ended `succeeded`, the Host brings the comment below up to date. The whole text stays the
`result` Artifact of the Work. A failed try leaves the Work as it ended with `publication.reason`, and `work.publish`
tries again. A review that holds a [login value](#repairs-and-publication-safety), or whose text can no longer be read, ends `failed` with
that reason, and the comment names it all the same, so that it says `Clean` of no head without counting this review. A failed review is published nowhere. `work show` gives the pull request (`publication.number`, `url`), the
comment (`publication.comment`) and `reviews` (the reviewed Work, the head, the merge base). The Host never merges,
approves or requests changes, and a review is no Verdict.

### `diff-review`

[`diff-review.yml`](workflows/diff-review.yml) has the change of a pull request read by Workers that have no checkout, such as
those of a website. It is no review: the [`gate`](../gate/README.md) counts only Works of the Workflow `review` and the review
steps of a `development` Work, and the state of the head in the comment is made without it. Its findings inform whoever merges. The Host starts
none by itself; a Coordinator [submits it](../../docs/operations/work-and-clients.md#ask-for-a-review) with `title` and `reviews`, the ID
of the Work whose pull request is read.

It has one pool, `readings`, of the step `read` with the capability `review.diff`, which no Account offers by default. Without `reports` it
has one [lane](#lanes) for each provider of a regular Account that offers it, and it goes on with one reading when the others fail; the reason of the Work then names
the lanes that are missing. It has no `result`: each reading is the `output` of its Attempt.

**Admission** is that of a [`review`](#review), with the same head, merge base and Accounts that may not read. It is refused as well:

- when the git host does not say that the repository of the pull request is public, or does not answer;
- when a [login value](#repairs-and-publication-safety) of 20 characters or more, or something of the form of a token, a private key or a password
  assignment, stands in the title, in a Task it is given, in the name of a changed file or in the diff, also of a file that would not be shown. The reason names the
  file or the Work, and never the value. The forms are in `src/diff-text.ts`. An assignment is told by its shape: a name that holds a word such as password, secret, token or API key,
  then `=` or `:`, then a value of 8 characters or more. A URL that holds a user and a password is found too, but not a value written inside a call. A value that is the default behind `??` or `||` is found, and one that begins on the line below its name when it stands in quotes or in a YAML block. In doubt it is refused, so a made-up value in a test is too. A value without quotes is found when it has a letter and
  a digit and does not read as a call, or stands on a line `NAME=value`, also behind `export`, `ENV`, `ARG` or the `-` of a list; one in backticks behind a colon when it has a digit.
  Login values, private keys and every form that stands on several lines are looked for in each changed file as a whole, as it was and as it is, since the lines
  around a change can show a part of one. So a key far from the change refuses the reading too.
  A login value of several lines is also found where its lines are indented, in quotes or behind the mark of a comment;
- when no part of the diff fits as text, the names of the changed files alone do not fit, or the diff, or the changed files read whole, are larger than 8 MiB;
- when the title holds an absolute path.

Whether the repository is public is asked once, when the Work is admitted. What a release without this Workflow does with such
a Work is in [what closes the way back](../../docs/operations/setup.md#what-closes-the-way-back).

**What a reader is given** is its instructions, the Task of the reading and one text: the Tasks of the Work and of each repair whose commit is
on the pull request, then the diff from the merge base to the head. No Memory, report, Check Verdict or Worker is in it. In the Tasks, lines of the Memory and absolute
paths are replaced as in [published text](#paths-in-published-text); in the diff only paths under the repository, the Host home, the home and
the temporary directory of the machine are, so that the code stays readable. The text is an Artifact, `reviews.diff` in `work show`, and every
lane gets the same. What git writes behind the second `@@` of a hunk, the start of a line from above, is left out: it is cut, so a value in it could not be found.

With it a prompt stays within the 64,511 bytes that the [Muse row](../website/README.md) can send. The Tasks take a third at most, and say where they are cut. Then come
the files outside tests and documents, all with the widest context with which they fit together: the whole function, else 60, 25, 10 or 3 lines. When they do not fit with 3, the smallest are shown first. The tests and then the
documents follow with 3 lines, as far as there is room. One sentence names each changed file whose diff is not shown, a binary one too, and the first line of the text says whether there is one.

### The comment on reviews and repairs

A pull request carries one comment of the Host on its reviews and repairs, with at most 2,500 characters, and up to 1,200 more once a [`diff-review`](#diff-review) read it. The Host makes it
anew from its records each time a review or a `diff-review` is published or a repair was pushed, never from its earlier text, and nothing but
the Host's own search for it reads it: a repair, the gate and a later review take the whole texts from the records. It holds, in this order:

1. The fixed line `System Host: the reviews and repairs of this pull request`, by which the Host finds it.
2. The state of the newest head, with that head in full:

   | State | When |
   | --- | --- |
   | `Not reviewed` | No review that succeeded read this head. A review of an earlier head does not count, also where only a merge of the base came after it; the [gate](../gate/README.md) judges that |
   | `Not clean` | The short part or the last line of a review of this head names an important finding |
   | `Not known` | None does, but the numbers of one of them are unknown; or the remote did not say which head is the newest |
   | `Clean` | The numbers of every review of this head are known, and none has an important finding. The tests a review counts as weakened stand in its line and do not change the state |

3. One line for each review that succeeded and each repair that was pushed, in the order they were admitted: the kind, the Work ID, or
   for one [inside a Work](#review-and-repairs-inside-a-work) the Attempt ID,
   the head it read or the commit it pushed (12 characters), and for a review the numbers of important and minor findings and of
   weakened tests. These are `numbers unknown` when the short part or the last line is missing or not in its form, when the two name
   different numbers of important findings, or when the text can no longer be read. The newest Works keep their line; the first line counts the others.
4. The important findings that the reviews of the newest head name in their short part, one line each, cut at 300 characters.
   What does not fit, a line of more than 1,000 characters, and the findings of a review that holds a login value or
   cannot be cleaned are counted, with the Work IDs of up to four reviews that hold them.
5. Once a [`diff-review`](#diff-review) succeeded, one line for each of its readings: the provider, the Attempt, the head, that it read only the diff and does not
   count, the numbers of its findings, and whether a part of the change was not shown to it. The newest take 700 characters, and a line counts the
   others. Then the important findings of those that read the newest head, in what 1 to 4 and 6 leave of the 2,500 characters. Nothing in 1 to 4 changes for them.
6. How the whole texts are read: `system work show --work <id>`, then `system artifact read --artifact <id>`; an Attempt ID has the Work's before its first dot.

The newest head is what the branch has on the remote at that moment, asked with 10 seconds, or the last head the git host has once the branch is gone.
The Host does not notice a push by others: the state holds for the head it names, until the next review or repair, or a `work publish` of one, writes it again. Of one inside a Work, `work publish` writes only what did not reach the pull request yet.

**What may stand in it.** The paths of a finding are mapped as in a pull request body (a path under the
Attempt's working directory becomes the path in the repository, and
[any other absolute path](#paths-in-published-text) becomes `[path outside repository]`, as does a path under the home or the
temporary directory wherever it stands); a line of the Memory becomes `[line of the Memory]`, also when it is quoted with other
spaces or a tab between its words, a paraphrase is not caught. `ctx.work.redaction` gives this mapping of a Work to another row,
where such a line counts only as it stands verbatim. Each mention
of a user is put in a code span, so it notifies nobody, and a finding that could reach past its line, as with an HTML tag, stands in one whole.
That rewriting is exact only for the usual case, so the
[rendering check](#repairs-and-publication-safety) follows before writing. The [login values](#repairs-and-publication-safety) are looked for before every update: in the
text of each review of the newest head that names an important finding, as written and with its spaces drawn together, in each such finding as it is shown, before it is cut, and in the finished comment.
Where the finished comment holds one, it is written without any finding, each counted as left out, and `publication.reason` says so though the try did not fail.
Where it still holds one, in the words of the Host, nothing is written.

**One, and the Host's own.** The Host reads the comments of the pull request first. It changes only one that begins with
the fixed line and that the login of `gh` wrote (`viewerDidAuthor`); one of another login is left alone. It writes for one pull request
at a time, so two reviews that end together, a lost answer of the git host and a stop before the record leave one comment that names every Work.
A comment that says all already is neither rendered nor written again. One that somebody deleted is posted anew, also when it went between the read and the edit.
`outcome` is `opened` when the comment was posted and `found` when it was there; for a repair it is `found`, for its pull request, whenever the try did not fail.
Other comments of the Host, such as one that begins with `Reviewer:` or `System Host: Work <id>`, are not touched.

## Routing

A Worker step asks for its capability, and for `tier.<name>` as well when the Work
has a `tier`, except a review [inside a `development` Work](#review-and-repairs-inside-a-work).

A `development` Work submitted without a tier gets `frontier`. With `repairs` it gets what the last change on the pull
request was recorded with, which can be no tier, or what the Work it names has when git cannot say which change is the last.
When no registered Worker offers that tier for the step, the Work has none; one that names such a tier is refused.
The admission event holds the tier that the Work got, and the key and the request only what was asked. Any other Work
submitted without a tier has none, and a step without one runs the Account's `standard` model.

A repair goes to [the login that wrote the change](#repairs-and-publication-safety) while that one can take it,
and the last place of a login can be [kept for one](#repairs-and-publication-safety). Any other step goes to one of the
registered Workers that offer all it asks for, are idle and may take it. For a review, in a `review` Work or [inside a `development` Work](#review-and-repairs-inside-a-work), a login that runs or gave another review of the same
pull request at the same head, of either kind, comes after the others of its kind, regular or stand-by. An Attempt that ended without a result does not count.
Then the first of these that tells them apart decides:

1. One never asked for this step comes before one already asked.
2. The login that runs the fewest Worker Attempts at that moment; a Check is not counted, and Workers that share a login count together.
3. A Worker with headroom comes before a `blind` one.
4. A Worker whose weekly window (`seven_day` in the last Quota reading) resets within the next 48 hours, the soonest reset
   first: what is left of a week is lost when it resets, and choosing by what is left alone would prefer a week that has just begun.
   A reading with no such window, or whose window has no reset time or one that has passed, gives no preference.
5. The most **headroom**: the Account's ceiling minus the share used of the fullest window in the reading, so the worse window decides.
6. The one used least recently.
7. The one registered first.

The step does not wait for a better Worker that is busy, except as the rules on stand-bys and on providers below say.

A Worker may offer a capability only as a **stand-by** (`standby` on the Worker port, beside
`capabilities`; the Accounts of the [Runtime rows](../runtime/README.md#accounts), `claude-code` and `codex`, and of the
[website rows](../website/README.md#the-rows) have the setting). A stand-by Worker takes a step only when every regular Worker for it is `over`, `signed-out`,
`resting` or `paused` with its provider, is not asked again for this step, or is busy and already had an Attempt of it. A regular
Worker never asked for the step that is merely busy is waited for. One already asked that may be asked
[once more](#waiting-for-a-worker-to-be-back) comes before a stand-by only while it is idle. A regular Worker the step may not go to (its Account, or one that shares its login,
wrote the change under review, or its provider answered another step with the same
capability, as below) is not waited for. When only stand-by Workers offer a capability they
are used, and admission accepts the Work. What a pool does with them is under [Lanes](#lanes).

Each Worker is in one state:

- `headroom`: a reading under the ceiling.
- `over`: a window at or over the ceiling (exactly at it is over), until the latest of those
  windows resets or a later reading is under the ceiling; or a rest after an Account ran out of quota.
- `resting`: a [rest](#how-long-an-account-rests) after an overloaded answer.
- `signed-out`: a rest after its login was refused.
- `paused`: its provider [blocked another Account](#when-a-provider-blocks-an-account).
- `blind`: no reading. A window whose reset has passed no longer counts, and a reading with no window left is no reading.

A Worker that is `over`, `signed-out`, `resting` or `paused` is never chosen. The ceiling
is `quotaCeilingPercent` on the [`work` row](#config). An Account of the
[Runtime rows](../runtime/README.md#accounts) `claude-code` and `codex` can name its own (`quotaCeilingPercent` on the
Worker port), lower or higher, which then takes the place of the row's in everything said here of a ceiling.

Routing keeps what it last learned of each Worker: from every Attempt's result
and from asking the Worker (`quota` on the Worker port). Before a step is routed,
each capable Worker that can be asked and whose knowledge is stale is asked, all at
once. Knowledge is fresh for 10 minutes; that of an `over` Worker for 30 minutes, or
until its window resets or its rest ends if that is sooner, because a provider can give quota back
before the reset it announced; a Worker of which nothing is known is stale.

The reading that routes is the newest by `observedAt`, whichever Attempt or answer brought it last; one that names no
time is as old as the start of its Attempt or question, and one that names a later time than now is of now. An older
one is kept in the [history](#quota-readings) and changes nothing else. A failure sets this order aside where
[How long an Account rests](#how-long-an-account-rests) says so: a return that a `quota` failure names is kept against a
reading taken before the failure, and the reading of a refused login is dropped, as is a full one that names no return at a
`quota` failure. Where that leaves no reading known, an older one than the dropped does not take its place, unless a `quota`
failure brings it and it names a return, or another login has ended the rest since.

The age of what is known counts from the latest of three times: when that reading was taken, when the Worker last
answered a question, also with an old reading or none (an `overloaded` answer rests it instead), and its last `quota`
failure. So a Worker whose Attempts bring no reading is asked again however busy it is, as long as its login has room
for the step, and one whose answers name an old time is not asked at every step. An Attempt that brings neither a
reading nor a `quota` or `signed-out` failure leaves what is known, and its age, as it is.

A `resting` or `signed-out` Worker is not asked before its rest ends, and none of a paused provider is asked. A Worker that cannot say gives no reading and stays
`blind`. A blind Account that was asked and gave neither a reading nor a refusal has [`noReadingSince`](../api/README.md#no-reading-since) in `status`.

A Worker can end an Attempt as `unavailable`: its Account is out of quota
(`quota`), its login is refused (`signed-out`), the step's text is longer than it can
send (`too-long`, as the [Muse row](../website/README.md#muse) and [Claude Code](../runtime/README.md#where-claude-code-says-why-it-failed) report), or the service behind it is
overloaded or down (`overloaded`: a server fault, a timeout, a failed connection, or a website or client
command that gave no answer, as its row reports them; the Claude Code Worker reports a 5xx of the Claude API). That says nothing about the Task.
Each but the third makes the Account [rest](#how-long-an-account-rests). Too long
changes nothing about the Worker: it takes the next step whose text fits. The step is open again and goes to the next Worker that has not tried it, and outside a pool to one
that ended `quota` or `overloaded` [once more](#waiting-for-a-worker-to-be-back) when it is back;
after `too-long`, to no Worker of the same provider, because every Account of a provider has the same limit.
The Work is not submitted again, and each Attempt stays in the record with its
Worker. Any other failure of a Worker ends the Work, with three exceptions: in a [lane](#lanes) it only drops the lane while enough reports can still come, the first Attempt of a change step that
[reached the time limit](#an-attempt-that-reached-the-time-limit) with a change is gone on from, and the first time a
`citations.quote` step that reads a text fails, the step it reads first (the synthesis of `research`) is asked once
more, of any able Worker, the one that wrote it included, and the step then runs on the new text. A
second failure of the step ends the Work with that reason; no third text is asked for. A step
of a [pool](#lanes) that is given up for want of a Worker is not opened again: it stays failed. A Work
that has already ended stays as it ended.

When registered Workers are exhausted, none is busy and none is waited for, the Work fails and
its reason names each Worker and why, for example
`step implement failed: no Worker is left for develop.implement: fake/1 (out of quota), fake/2 (over the 80% ceiling until 2026-12-21T05:00:00.000Z), fake/3 (signed out)`;
an Attempt that ended overloaded is `(overloaded)`, and a Worker still resting is `(resting until <time>)`.
Each Worker of a paused provider is `(paused: the provider blocked fake/1, until that Account holds another login, works or is out of the settings)`.
An Attempt that ended `too-long` is the Worker's own reason in the parentheses, for example
`muse-website/1 (the text is too long for Muse: 70102 bytes as muse-cli sends it (68626 bytes of UTF-8), at most 64511; nothing was sent)`,
and another Worker of that provider is `muse-website/2 (the text is too long for muse-website, as muse-website/1 said)`.
With no capable Worker registered the step waits for one.
Rows mount one after another when the Host starts. The lane starts no move before `rowsMounted()`, which `serve` and
`scratch` call once every row is mounted: until then no Worker is asked for its quota or for a step, no Check runs, no
branch is made, no Work ends, no Attempt of an earlier Host is settled and nothing is published. So a boot that
[does not serve](../host/README.md#use), `host check` or a start with a row that did not mount, adds no event to the
record of a Work, and the next Host that serves goes on from there.

Steps of one Work that ask for the same capability are answered by Workers of
different providers, except in a Work that reviews its change. A Worker's **provider** is the part of its ref before the slash:
`gemini-website/2` is of `gemini-website`. When a Worker step is routed, the providers
of the Workers that answer or answered another Worker step of the Work with
the same capability (its latest Attempt runs or succeeded) are taken, read from
the Work's own Attempts each time, so a restart or a step routed again after
`unavailable` follows the same rule. A Worker of a taken provider is passed over as
long as a Worker of a provider that is not taken is registered with everything the
step asks for; when every such provider is taken, nobody is passed over. There is no
fallback: whether such a Worker is registered decides, not whether it is free. While
one is busy, or [back within the hour](#waiting-for-a-worker-to-be-back), the step waits for it and `waiting` names it; when none is left the Work
fails and its reason lists the passed-over Workers as the provider of the step that
took it, for example `step idea-b failed: no Worker is left for brainstorm.idea: gemini-website/1 (the provider that answered idea-a), chatgpt-website/1 (out of quota)`.
The first step of a pool's lane follows [its own rule](#lanes) instead.
A step whose capability no other step of the Work asks for goes to any provider. The
operator puts both steps on one provider by offering the capability on that provider's
Account rows only.
Admission asks only whether a Worker with the capabilities, regular or stand-by, is registered. What is
learned is kept in memory, and a Host that restarts asks idle Workers afresh; only the row of failures, a rest after an
overloaded answer and a [block](#when-a-provider-blocks-an-account) are read back, from the Attempts in the records, by the Worker's `ref`. A signed-out Worker is tried
once after a restart, because its login may be new.
The records do not say whether a failure after `quota` had a named end, so after a restart it rests nobody, and an overloaded
answer of an Attempt that ran beside it rests the Account.
`worker.list` shows the capabilities, those offered only as a stand-by under `standby`, the state, the newest reading, the ceiling in force (`quotaCeilingPercent`) of a Worker that has a reading or can be asked for one and, when `over`, `resting` or `signed-out`, `until` if the end is known.
`account.list` says which login each website Account holds; routing does not use it.

### Needs of a Work

`needs` of `work.submit` are one to eight words, such as `gpu`, for what a Work needs of a machine. The operator gives the words to machines as
`offers`: on an entry of `machines` of the rows [`claude-code`](../runtime/README.md#where-an-attempt-runs) and
[`checks`](../verification/README.md#when-it-comes-back), and on the [`work` row](#config) for the Host's own machine. A word means what the operator
means by it: nothing looks whether a machine has it. Who submits names no machine, and a refusal and `waiting` name none.

Each Attempt of a Worker, a review [inside the Work](#review-and-repairs-inside-a-work) included, and the Check run on a machine that offers all the words.
On the Host's own machine that is the Check runner and any Worker but a website Account [with a `machine`](../website/README.md#turns-on-another-machine), which takes no Work with needs. On another one it is a port that has `place`: today an Account of
`claude-code` that names such a machine, for a repository listed there, and the machines of the `checks` row. A step without a repository runs only on the Host's own.

- **Refused at admission:** needs that no machine of a Worker for a step meets, or that no machine for the Check meets. The refusal begins with `needs:` and says which of the two,
  or, for a pool of which some Accounts have such a machine but too few, how many are asked for and how many have one.
  Whether that machine is there is not asked. Other machines run Attempts and Checks on Linux only, so `macos` in their `offers` is refused as a mistake of the settings.
- **Waiting:** while each machine that meets the needs is full or away, the step waits, without a limit of time and without a Slot. `waiting` says for what, as in
  `an Account: <login> runs 0 of 2 Attempts, and waits for a machine that offers gpu: every place there is taken`, or `a Check on a machine that offers gpu: it could not be reached`.
  The lane looks again every two seconds. An Attempt that was dispatched and found no such machine free was started nowhere: the view does not have it, and its number is not given again.
- **A Check whose machine went silent** after the start is made once more, as an Attempt of its own; after the second one the Work fails without a Verdict.
- **The record** has the needs, and `work.show` gives them, so each later Attempt of the Work has them too. A repair has those of the Work it repairs, and what it names itself besides. A record without them has none.

Needs say where a Work runs and keep nothing private: the Host stores the Task, the logs and the result of every Work, wherever it ran. Give System no private text on the ground that a machine is trusted.

### How long an Account rests

One rule holds for every provider and for `overloaded`, `quota` and `signed-out` alike. A failure that names no end rests
the Account 10 minutes, and each further failure in a row twice as long as the one before: 20, 40, 80 and at most 160
minutes. The reasons count together. A success starts the rule again at 10 minutes.

- **A named end is kept.** A `quota` failure is `over` until the reset its reading gives, when a window at the ceiling has
  a reset in the future; when its own reading names none, or the known one that does is newer, the known one counts. It is one failure of the row. A window whose reset has
  passed, or that gives none, names no end.
- **Attempts that ran at once fail once.** An Attempt that began before the last failure was seen adds nothing to the
  row. It starts a rest of the same length when the last one has ended, and otherwise leaves its end as it is.
- **What says nothing of the Account changes nothing.** An Attempt that ended `too-long`, was cancelled or failed for the
  Task's own reason neither lengthens nor ends a rest.
- **A reading ends a rest after `quota`.** A Worker that can be asked is asked during that rest too, as any `over` one,
  and a reading then says its state. So does the reading an Attempt brings, when it was taken after the failure. An answer that
  it is still out of quota is a further failure. A reading older than the last failure changes nothing of its rest.
  While what is known names a return, a full window with a reset in the future, such a reading is also left out of what is
  known, whether the Attempt that brings it ended well, `too-long` or `overloaded`; after `signed-out` it is kept, unless it is older
  than the reading that was dropped.
- **Another login ends a rest after `signed-out`**, and so does an Attempt that ended well after it. Before each pass of the lane the login values of such a Worker
  (`secrets` on the Worker port) are compared with those the refused Attempt began with, by a digest kept in memory only.
  Values that cannot be read are no other login; when those the Attempt began with could not be read, any that can be are another.
  A login that changes again without a success since is tried after 10 minutes: a command can change its login each time it is
  refused. A Worker that shows no values, Claude Code on the operator's own login, ends its rest only by its end or a success. The reading of the refused login is dropped, so the Account is `blind` until it is read again: one that can be asked is asked
  before it gets a step.

Neither a reading nor another login ends the row: only a success does. Of Attempts that ran at once, a named end shortens only
an unnamed rest after `quota`: an Account that rests after an overloaded answer or a refused login goes on resting.

### When a provider blocks an Account

When a provider's own words say that the account or its organization is disabled, deactivated, suspended or banned, the
Worker says `blocked` beside `unavailable: signed-out`, and no other Account of that provider gets a step: the same use can
get the next one blocked too. The two CLI rows count such words only at the start of a line, or after the CLI's own words for
an error and their JSON, as in `API Error: 403`: after other words on that line, such as the name of another service, they do
not count. Nor do they with a tag of a page, `mcp` or a line that ends in a colon anywhere in the message that is read. Of
the lines around them nothing else is looked at: they do count on the line below the name of another service, and at the
start of a line of a page's text without a tag. A failure whose words do not count is read as without the block. A step goes
to another provider, or fails as when no Worker is left. An Attempt that already runs on another Account is not stopped. An
HTTP status, a redirect or a sign-in page alone is no block, and neither is an answer to a question for the quota. The rows
`claude-code`, `codex` and `chatgpt-website` read such words; a block of an Account whose Attempts run on another machine
counts as signed out.

Time does not end the pause. It ends when the blocked Account

- **holds another login** than the one it held as the block was said, or, when none could be read then, than the one the
  blocked Attempt began with. For a block read back from the records it is the one held when the lane first looks after the
  start of the Host, and when none can be read then, any that can be later is another. So a CLI that renews its login while
  the blocked Attempt runs does not end the pause, a login stored in that time counts as the blocked one, and a login that a
  command renews by itself later, also during a try after a restart, ends it. An Attempt that still runs after that pauses
  the provider again when it says a block, and the login held at that moment is then the blocked one. So does one whose
  Account ended signed out and got another login meanwhile. Only an Attempt that began before the ended block was said does
  not: its block is the one that another login, or a success, has ended. An Account that shows no values never counts as
  holding another login, and a login that changes again without a success since is [looked at after 10
  minutes](#how-long-an-account-rests);
- **works**: after a restart the blocked Account is tried once, and a success ends the pause. A try that ends `unavailable`
  for any reason but `too-long` leaves it `signed-out` until the next restart or another login; one that fails for the Task's own reason, or is
  cancelled, says nothing, and the next step may try it again. A success of an Attempt that began
  before the block does not;
- **is out of the settings**.

A Host that restarts reads the block back from the records, also one that another login had ended, unless the Account has worked since:
an Attempt has succeeded that began after every block of the Account said before that Attempt ended, and no block was said after it, but by an
Attempt that began before the last block which that success ended was said. A late block of the old login, which
changed nothing when it came, is in the records too. So when it came while the Attempt that worked was running, the pause is back after a restart, unless a later Attempt has worked too.
An earlier release passes over the field and reads a sign-out.

### Quota readings

The Host keeps every reading routing learns, from the result of an Attempt and from asking an Account, in the storage
domain `system_quota`: the Account's ref, `observedAt`, the windows with their reset times, the free limit resets
(`resets`) when the reading has them, and the Attempt that gave it
when one did. It keeps also one that changes nothing of what routing knows. A
reading is stored once, by ref and `observedAt`, and kept for 90 days from `observedAt`. Older ones are dropped at the
first reading kept after the Host starts, and after that at the first one kept a day or more after the last drop, so
one can stay past the 90 days until then. A field of a stored reading that the running release does not know is ignored and
does not stop the domain from opening; a reading without `resets` says nothing of them. No Attempt waits for this, and a
reading that cannot be kept, or a domain that cannot be opened, is
said on the Host's stderr and fails nothing. The Work record holds no reading, so a release without the domain opens
the same home and leaves the domain alone. Routing does not read the kept readings.
[The report](../api/README.md#the-weeks-of-the-report) says what they tell of each week.

### Waiting for a Worker to be back

When no Worker a step may go to can take it now, regular or stand-by, and one of them is known to be back within
60 minutes of the time the step became ready, or of the end of its Attempt that reached the time limit with a change, the Work stays `running` and waits for the first one back.
The time the step [queued](#time-in-a-queue) since then is not counted in the 60 minutes. An `over`
Worker is back when its windows have reset or, when no reset is known, when its rest has ended; a `resting` one when its
rest has ended, and one that is both when both have. A [repair](#repairs-and-publication-safety) waits so for the `resting` login that
wrote the change also when others can take it now, and counts the 60 minutes by a rule of its own. The Work holds no Slot and no Account meanwhile, and `waiting` names the Worker, the step and the
time, also while every Slot is taken. A timer
wakes the controller then. A Worker that can take the step sooner, a stand-by included, gets it at the controller's next pass.

A step that a busy Account holds up, the step of a [lane](#lanes) included, waits for that Account without this bound, and `waiting` names the Account.

While a step waits for a busy Account or a return, or has no Worker left while another step of its Work runs, the timer wakes the
controller at the first of these times, so whichever Worker is free first takes the step:

- the known return of an idle Worker the step may go to, and the return that `waiting` names, also of a busy one;
- the time an idle one that is `over` or `resting` is to be asked its quota again, by the ages under [Routing](#routing):
  an `over` one at the latest 30 minutes after it was last asked, though its window resets later. With room in the answer it gets the step.

A step that no answer could help asks nobody: while every Slot is taken, or while a repair waits for the busy login that wrote the change.
A time that has passed sets no timer.

A step is ready from the time everything it needs was there. Its own Attempts that ended `unavailable` or were stopped do not
move that time, nor does a restart: the record says it. So the time those Attempts ran counts, a rest after the wait
starts no new hour, and no step but a repair's waits for a return past that hour and the time it queued. Only an Attempt that
[reached the time limit](#an-attempt-that-reached-the-time-limit) with a change, and so opened the step again, moves the time, to its own end:
one such Attempt can last the whole hour. When the first return is later, or nobody can say
when it is (a window without a reset time, a refused login, which only a person renews), the Work fails at once.

A Worker whose Attempt of the step ended `quota` or `overloaded` is asked once more when it is back; after a second
such Attempt it is not asked again for the step. One that ended `signed-out` or `too-long`, or was stopped, is not asked again; [a program](#slots-ownership-and-restart) that was stopped is.

A restart keeps the wait, but for one that lasts past the hour because of the [time in a queue](#time-in-a-queue), in whatever order the Workers register, and what the record says: the time the step became ready, the end of an Attempt that reached the time limit with a change, the Attempts that count against a second try, and
what [Routing](#routing) reads back from them. The Claude
Code Worker of a listed Account and the Codex Worker can be asked their quota (`quota` on the Worker port); the Claude Code
Worker on the operator's own login and the website Workers cannot. After the start:

- A Worker of either kind that rests after an overloaded Attempt rests until the same time.
- A Worker that can be asked is asked before the step is routed, and its answer counts, not what was known before.
  Over the ceiling with the same reset, it is waited for to the same time; under the ceiling, it gets the step at once.
  `quota` with no window at the ceiling [rests](#how-long-an-account-rests) it. With no answer it is
  `blind` and gets the step like a Worker that cannot be asked.
- A Worker that cannot be asked and was `over`, or rested after an Attempt out of quota, is `blind`, and gets the step at once. If its
  Account is still out of quota, the Attempt ends `quota` and counts like any other. When the step already had a
  `quota` or `overloaded` Attempt of that Worker, this was its second try: the Worker is not asked again, and the Work
  can fail before the time it waited for.

A step of a pool never asks a Worker again whose Attempt of it was unavailable. When no busy Account holds it up and no other step of the Work runs, it does not wait for a return: its [lane](#lanes) drops out, and the pool goes on with the other reports.

#### Time in a queue

A step queues while `waiting` names a busy Account or a full Slot. The 60 minutes in which it may wait for a return leave
that time out. So for a step that only queued since it was ready they count from the end of the queue: after two hours in it, the step
still waits for an Account that is back 5 minutes later, and the Work fails at once when the first return is more than 60 minutes later.

Time in which `waiting` names a return is no queue, also while that Account is busy or every Slot is taken, and neither is the
time the step's own Attempts run: a step that waited 50 minutes for a return and then queued has 10 minutes left after the queue.
For how long a repair waits for the login that wrote the change, the queue is not left out: that has
[its own rule](#repairs-and-publication-safety).

The Host keeps this time in memory only. A restart forgets the queue before it: the 60 minutes count again from the time the step
became ready, or from the end of its Attempt that reached the time limit with a change, and leave out only what the step queues after
the restart. So a step that waits for a return after a long queue can fail its Work at a restart.

### Lanes

By default a pool has a lane for each provider with a regular Worker for its first step at admission, and for each able provider,
stand-by ones included, when those are fewer than the pool's `lanes`, which counts as `min` where it is absent or lower; by default it never has fewer than `lanes`. A submission can
[ask for more or fewer](#investigate-and-research). With fewer different Accounts on the Host that offer the capability
than `lanes`, or than `min` where it asks for a number, it is refused, naming the Accounts there are. More lanes than able Accounts is no failure: the Work
goes on with the reports it can get. The Work pins its lanes, and who took
each is read from its Attempts, so a restart goes on with the same ones.

The first step of a [pool](#workflows)'s lane goes to an Account no other lane of the pool has: one whose Attempt for
another lane runs, succeeded or failed on the question is not asked again, and one that was unavailable or stopped may be.
Among the rest, regular Accounts come before stand-bys, even when a stand-by is of an unused provider.

While fewer than two providers have running or succeeded report Attempts, a lane prefers an unused provider
and waits for its busy regular Account rather than taking an idle Account of a used provider. Those Attempts have
a time limit. Once at least two providers have running or succeeded report Attempts, a lane goes first to an idle
Account of an unused provider, then to an idle Account of a used provider, without waiting for the unused one.
Within these preferences, Accounts follow the routing order above.

Only an Account that can work counts: a provider whose Accounts are all `over`, `signed-out`, `resting`, `paused` or already tried
by the lane is not waited for. A lane whose Worker ends `unavailable` goes on to the next Account by the same rule,
in the same Work.

A stand-by Worker takes a lane only when no regular Worker is left for it, idle or busy, of any provider.

A lane drops out when one of its steps fails, or when no Account is left for it and no other step of the Work runs. Its reason
then names each Worker, and one that another lane asked as
`muse-website/1 (asked by reports-3.report)`. The pool goes on while `min` reports can still come, and the Work's reason says how
many are missing. Otherwise the Work fails once no other step runs, saying how many reports were needed and
how many there were. When two reports or more are left, all by one provider, the Work's reason says so and names it.

## Calls to another machine

`@system/work/ssh` (`src/ssh.ts`) calls a program of System on a machine that the operator names on a row. Each request is
one `ssh` call with one JSON object on stdin and one on stdout. The caller gives the program, its protocol number, the
schema of each answer, the longest answer and the time of each call, so each caller has a protocol of its own;
[Checks on other machines](../verification/README.md#checks-on-other-machines),
[Attempts of Claude Code](../runtime/README.md#an-attempt-on-another-machine) and
[website turns](../website/README.md#turns-on-another-machine) are the three.

- **The entry of a machine.** `sshMachineSchema` has `name`, `ssh`, `checkout` and `node`, and a row extends it with its own fields.
- **The ssh options.** `BatchMode=yes`, `StrictHostKeyChecking=yes`, `ConnectTimeout=10`, `ServerAliveInterval=5` with
  `ServerAliveCountMax=3`, one attempt to connect, no change to the known host keys, no forwarding of agent, Kerberos ticket (`GSSAPIDelegateCredentials=no`), X11 or ports, no shared connection, no local
  command. The operator's `~/.ssh/config` gives the rest, such as the port and the key.
- **What `ssh` is given.** Only `PATH`, `HOME`, `SSH_AUTH_SOCK` and, for a Check and a website turn, the Attempt's mark, so a `SendEnv` finds nothing to send.
- **How a call fails.** `Silence`: nothing is known of what the program did, because the connection failed, was lost or gave no
  answer in time. `Refused`: the program answered that it will not or cannot, with its words in `refused`. Any other error: an answer
  that cannot be used, such as one of another protocol, or an `ssh` that did not start. No message holds output of `ssh`, which names addresses; that goes to stderr, unless the caller asks for a `quiet` call.
- **The commit.** `bundle` makes a git bundle without what the other side says it has, and writes nothing to the repository.
  One over 256 MiB, or over the size that the caller gives, is a `TooLarge`. One that takes longer than the caller's limit of time
  is an error. That limit and an abort end git and what it started, and its temporary directory goes.

## Not here yet

Approvals and holds (off in the Development phase), a second try of a failed Task beyond a
[Schedule's one retry](../schedule/README.md#time-and-state), Entailment Verifiers and Effects beyond draft pull
request publishing, the comment on the reviews and repairs of a pull request and that of a research round.

## Tests

**A new Worker joins the contract cases** in the `tests/contract.test.ts` of its package: give `workerContract`
([`tests/support/worker-contract.ts`](tests/support/worker-contract.ts)) its row ID, the kinds of step it takes and a
factory that builds it on a stand-in of its command or website, for each way of answering the cases ask for. A Worker
that starts processes also names a script that runs its Attempt in a Host of its own. A new package adds such a file,
calls `coversProfile`, and is added to the packages every call lists; until then a Worker row of the Profile that no
file covers fails them.

The comment above `Worker` in [`src/ports.ts`](src/ports.ts) lists the rules the cases hold, for which Workers, and what they do not cover.

`node --test "packages/work/tests/*.test.ts"`: the controller with stand-in ports
on real storage and real git, the record's moves alone, and the report over records written by hand. The whole path with the
real Worker adapter and the real Check runner is
[`packages/host/tests/work.test.ts`](../host/tests/work.test.ts). `ssh.test.ts` has what every caller of
[another machine](#calls-to-another-machine) relies on, and the tests of each caller the rest.

The one GitHub CLI stand-in is [`tests/fixtures/gh.mjs`](tests/fixtures/gh.mjs), used by in-process Work
and real Host publishing tests with a temporary bare remote; its state is in `tests/fixtures/ghstate.ts`. It checks explicit repository
selection and refuses a body of more than 65,536 characters, duplicate open pull requests, missing branches and signed-out
logins as the supplied GitHub CLI contract does. Tests never reach GitHub.
