# gate

One command that says whether a pull request into `dev` meets the merge rule, so whether a
[Coordinator](../../GLOSSARY.md) may merge it without asking the operator. It prints the
answer and **merges nothing**: it has no option that does, and it writes nothing to GitHub,
to the refs or objects of the checkout, or to the Host. It is a client of the running Host,
through the operations of [`api`](../api/README.md).

Who merges is not the gate: a Coordinator does, [`merge`](../merge/README.md) does for a ready
pull request that this command answers `merge` for, and the
[command of `ui`](../ui/README.md#merge-what-the-operator-approved) does for a pull
request the operator approved. The command of `ui` runs this one first, merges only on
`merge` or `ask`, or where a `not-yet` misses nothing but
[a join tested with the newest `dev`](../ui/README.md#what-a-merge-needs), and asks more than this answer.

The row [`evolution`](../evolution/README.md) of the Host uses the same reader of a change
(`@system/gate/changes`), rule (`@system/gate/rule`) and reader of a review's last line and short part
(`@system/api/evidence`).

The rule a Coordinator follows is
[in the `orchestration` skill](../../.agents/skills/orchestration/SKILL.md#6-merge). The
command reads the part of it named here, and [what it cannot tell](#what-it-cannot-tell)
stays with the Coordinator.

## Run it

From a checkout of the repository, whose `origin` is it on `github.com`:

```sh
node ~/.system/current/packages/gate/bin/gate.ts <pull request number>
```

It needs a serving Host in `SYSTEM_HOME` (default `~/.system`), the Host that holds the
`review` Works, `git` 2.38 or later, and `gh` on the `PATH`, signed in to an account that
may read the repository.

The first line of standard output is the answer. The second names the pull request and the
head that was read. Each further line is one reason.

| Answer | Exit status | Means | Reasons |
| --- | --- | --- | --- |
| `merge` | 0 | Everything the command reads is there, and it touches nothing that is asked | `met:` what was found |
| `not-yet` | 3 | Evidence is missing | `missing:` each thing, then `ask:` what the operator would be asked afterwards |
| `ask` | 4 | The operator decides | `ask:` why |
| none | 1 | Something could not be read; one line on standard error says what | none |

## What it reads

**From GitHub**, with `gh api`: the pull request, the tip of `dev`, the check runs and
commit statuses of the head, its review threads and, when the head does not hold the
newest `dev`, the [log of the job `check`](https://docs.github.com/en/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run). **From git**: it fetches the head and
`dev` from `origin` into a temporary directory and reads the change from the merge base.
**From the Host**: the `review` Works of the pull request that succeeded or still run, each
with the head it reads, its Worker and its text, and the same of each review that a `development` Work named by a commit
of the pull request [had by itself](../work/README.md#review-and-repairs-inside-a-work), also of one that failed for want of its fixed line. A running one whose record has no address of a pull request yet, as when
the answer to its opening was lost, is taken for one of this pull request. A comment on the pull request is not read.

A row of [`work.list`](../api/README.md#lists-in-pages) names the pull request a `review` Work
was admitted to read. The command opens, with `work.show`, the `review` Works whose row names this
pull request, and those whose row names none, as an older Host gives them. It also opens the Works that
the commits name, as far as this Host holds them. It opens eight Works at a time.

`not-yet` is answered when any of these lacks:

- The pull request is open.
- The check `check` ran on the head and succeeded, and so did every other check that ran
  there and every commit status. A check other than `check` that was skipped did not run.
  Of several runs of one name on the head only the newest counts, the one with the highest
  ID, whichever way it or an older one ended.
- The run of `check` covers the [join with `dev`](#the-commit-of-dev-that-check-tested):
  the head holds the newest `dev`, or `dev` has since the tested commit changed no package
  (`packages/<name>/`) that the pull request changes too, nor what all packages share: the
  root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `biome.json`, `.nvmrc`,
  `scripts/` and `.github/`. The reason line names the tested commit, and each package and
  file that made the run out of date.
- The head merges into the newest `dev` without a conflict, in any file. The command makes
  git's own merge of the two with `git merge-tree --write-tree`, in the temporary directory
  of the fetch. It is a conflict when git ends with status 1 and prints a tree. Any other end
  but success is said as a failure with exit status 1 and not taken for a conflict, and the line
  names git 2.38 only where git does not know the option.
- No review thread is open.
- No `review` Work of the pull request is still running, whatever head it reads, since what a review
  of an earlier head names is heard too, and no `development` Work that a commit of the pull request names still
  goes on [through its own review and repairs](../work/README.md#review-and-repairs-inside-a-work).
- No repair Work of the pull request is still running or, having succeeded, has still to push its
  commit: the line names it. One whose tries to push all failed holds it for as long as the head is the commit
  the repair started from: the line says that the push failed and that `system work publish --work <id>`
  tries it again, which no timer does. A refusal that lasts, as by a rule of the remote or for a login value,
  so holds it until the head moves, for example by a new repair; a Coordinator can still merge by hand. One that
  failed or was cancelled, that ended without a commit, whose commit a try pushed, or whose push failed and whose
  base is no longer the head does not hold it. Of the `development` Works the command opens the
  running ones, and the succeeded ones admitted since the first Work that the reviews and the
  commits of the pull request name.
- A `review` Work, or the review step of a `development` Work that a commit of the pull request names, read the head and its text ends with the fixed line that the
  [Workflow](../work/README.md#review) asks for, bare or in one pair of backticks, naming
  no important finding. No review of
  the head names one, in that line or in the short part above it: the higher of the two numbers counts. A fault older than the change is not in that number
  ([what the reviewer counts](../work/README.md#review)); one that the line does count gives
  `not-yet` also when the Coordinator finds it older than the change, and the Coordinator
  decides there, by step 6.
- The number of reviews fits the change. Its size is the lines added or deleted outside tests
  (`packages/*/tests/` and `*.test.ts`) and documents (`*.md`):
  - With more than 200 lines, Workers of two Accounts have reviewed the pull request, each with
    the fixed line, at this head or an earlier one. A review of an earlier head counts while at
    most 200 such lines came after it: those that the head has beside git's own merge of the
    earlier head and the `dev` it holds, so a conflict solved by hand counts and a merge that git
    makes alone does not. A file that is binary on either side counts as more than 200. A review
    of a head that is not at hand, as one pushed over, does not count. An Account that may
    have written a part of the change is not counted for an earlier head: the trailer `Attempt:`
    of each commit names a Work, and the Account of every Attempt of that Work is a writer. The
    `work.show` it asks does not tell an Attempt that left nothing from one whose record names no
    change, which [is a writer](../work/README.md#review). The `missing:` line says why an
    earlier review is not counted, also when it is the only one.
  - When the change touches what [the list](#listed-files-and-parts) says leads to two reviews, or
    a review of any head of the pull request names the kind `check`, Workers of two
    Accounts have reviewed the head, whatever the size. The same two serve all of it. For a
    login a review counts only when its Account wrote no part of the change, as above, and its
    Workflow is of version 8 or later, which says when to name `credentials`; the `missing:` line
    says which was not counted. The `met:` line says what to tell the operator after the merge.
  - When a test file has fewer tests or fewer calls of `assert` than before, or a new line
    [names a skip and begins with none](#skipped-and-isolated-tests), one review has read the head, whatever
    the size, and names no weakened test. For such a line only a review of version 8 or later of its
    Workflow counts, which says what to count; a lower count takes one of any version. The `met:` line names the files for the operator.
  - When the change touches what [the list](#listed-files-and-parts) says leads to one review, or
    changes a test file and has 0 lines outside tests and documents, one
    review has read the head, whatever the size. The `missing:` and the `met:` line name the files.
  - With at most 20 lines, and nothing that is asked or that needs a review by the three points
    before, no review is needed. The `met:` line says so, and what the Coordinator's own reading must cover. A review of
    the head still holds the merge as above. An
    earlier review that named anything, or whose line cannot be read, makes one of the head needed.

A review of an earlier commit counts as one of the head when every later commit is a merge
of `dev` whose tree is exactly what `git merge-tree` gives for its two parents. A merge
that needed a conflict solved or was edited by hand, and any other commit, ends that. The
`met:` line names every review that was counted, a `review` Work or the Attempt of a review step, and `system work show` gives the head it read.

### The commit of `dev` that `check` tested

A run of a pull request tests GitHub's
[merge of the head into the base](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request)
as it was then. `actions/checkout` writes it to the log of the job as the line
`<time>Z HEAD is now at <commit> Merge <head> into <base>`, and the command takes `<base>`
from that line of the newest run of `check`. It reads only the checkout's part of the log,
which begins with the first `##[group]Run actions/checkout@<version>` and ends before the next
`##[group]Run `, where the next step begins; other groups between them are the checkout's own.
The checkout runs before any code of the repository, so no test or script can write the line
there. So the command reads the commit the run had, not one guessed from a time, also when a
finished run was run again. The jobs that `check` stands for tested the same merge: GitHub gives
all jobs of a run one commit, and each checks out that one.

The commit cannot be told, and the answer is `not-yet` with that reason, when the log cannot be
read (GitHub removes old logs), has no such part, has no such line in it, names another head, or
names a base that is not a commit of `dev`. A head that holds the
newest `dev` needs no log.

A real log holds terminal escape sequences, and `gh` 2.102.0, with which this was seen,
refuses to print it without `--allow-escape-sequences`, also into a pipe. The command passes
that flag for the log alone. With a `gh` that does not know the flag the log cannot be read,
and the reason holds the message of `gh`.

`ask` is answered when the evidence is there and any of these holds:

- The pull request goes into another branch than `dev`.
- A file or a part of a file [listed below](#listed-files-and-parts) as asked changed. A
  listed file that was moved elsewhere is one that was removed.
- `pnpm-workspace.yaml` adds or raises a catalog entry or changes anything else, such as an
  `allowBuilds` answer. `pnpm-lock.yaml` holds a package or a content it did not, or moves a
  package's dependency to another version, or another of its keys changed, such as
  `overrides`, `patchedDependencies` or `settings`. A workspace package that takes a version
  already in the lock file asks for nothing. A package's `scripts` changed.
- A `*.test.ts` file was removed, or another file under `packages/*/tests/` that held a test, or
  a new line of a test file [begins with a call that skips or isolates](#skipped-and-isolated-tests).
- A review of any head of the pull request names a deleted, skipped, loosened or isolated test, or the kind
  `credentials`, `permissions`, `merge-rule`, `ci` or `dependency`: the line says which review, and whether it read an
  earlier head. Or a review of the head does not end with the fixed line beside
  as many as are needed that do. In the line of a `review` Work of a version before 6
  `check` can mean CI, so there it is asked.
- A file is binary, or one of the files above cannot be read.

### Skipped and isolated tests

Of a file under `packages/*/tests/` or named `*.test.ts` the lines are read that the file did not have:

- One that begins, after its spaces, with a call of a test function that skips or isolates is asked about:
  `skip`, `only` or `todo` of `test`, `it`, `describe`, `suite`, `t` or `context`, as in `test.skip(`.
- Every other one that names a skip needs a review of the head: `.skip`, `['skip']`, `{ skip }`, `skip: ...`,
  the same with `only` and `todo`, and the declaration of a name that a `skip:` of the file holds. The
  command does not tell code from a string there, nor a test from another value.
  [`review.yml`](../work/workflows/review.yml) says which of them the reviewer counts.

### Listed files and parts

The lists are `FILES` and `PARTS` in [`rule.ts`](src/rule.ts). A part is a section of a
document, named by its heading and with the sections under it, a declaration of a source,
named by what it declares, or a key of a `package.json`. Its text before and after the
change is compared, so a change elsewhere in the file gives no reason. A part that only one
side has, because it was removed, renamed or added, counts. The comment above a declaration is
not compared, and code behind or between comments counts with the declaration before it.

| Holds | Leads to | Whole files | Parts |
| --- | --- | --- | --- |
| CI, or what `pnpm check` runs | Asked | `.github/`, `scripts/` but the two of the next row, the root `package.json`, `tsconfig.json`, `biome.json`, `.nvmrc` | `.agents/project.md`: Commands |
| A script that neither CI nor `pnpm check` runs, but a test that runs it as the thing it tests | Two reviews | `scripts/analysis-check.py`, `scripts/reopen-remote-control.sh` | |
| The code that runs or contains the Check | Two reviews | `packages/git/src/`, `packages/verification/package.json` and its `src/checks.ts`, `src/contain.ts`, `src/protocol.ts`, `src/remote.ts`, `src/scratch.ts` and `bin/check-machine.ts`, `packages/work/src/processes.ts`, `elsewhere.ts`, `ssh.ts`, `macos.ts` and `workflows.ts`, `packages/work/bin/macos-namespace.ts`, `packages/work/workflows/development.yml` | `packages/git/package.json` and `packages/work/package.json`: `exports`. `packages/work/src/index.ts`: `runCheck`, `integrate`, `advance`, and `runWorker`, `baseOf`, `evidenceFor`, `readingTask` and `publishStep`, which give a reviewer the evidence and the commit it reads. `packages/work/src/record.ts`: `checkSchema`, `dropped`, `nextMoves`, `movesOf`, `toPublish`, `nextMove` |
| Logins or credentials | Two reviews | In `packages/runtime/`, `src/antigravity.ts`, `src/claude-code.ts`, `src/codex.ts` and `src/index.ts`, with `src/remote.ts`, `src/machine-protocol.ts` and `bin/worker-machine.ts`, which take the token of an Account to another machine; `packages/website/bin/website-machine.ts`; in `packages/website/src/`, `remote.ts`, `row.ts`, `secrets.ts`, `transport.ts`, which gives the requests of the providers but `muse` their connection, and each provider's `http.ts` and `index.ts`; `packages/work/src/accounts.ts` and `publish.ts`, which keeps a login value out of what is published; in `packages/host/src/`, `backup.ts`, `home.ts`, which closes the Host home to other users, `release.ts`, `scratch.ts` and `settings.ts`; and in `packages/mcp/`, `src/row.ts`, `src/http.ts`, `bin/http.ts`, `src/gateway.ts` and `bin/gateway.ts`, which judge the token of a device | `packages/host/bin/host.ts`, which has the Host home closed: `closedHome`, `home`. `packages/runtime/package.json`, `packages/website/package.json` and `packages/mcp/package.json`: `exports`. `packages/website/src/providers/gemini/protocol.ts`: `ORIGIN`, `endpoints`. `packages/work/src/index.ts`, which makes the guard of `publish.ts` of the Workers, passes it on and cleans the texts it gives: `workers`, `staged`, `retired`, `loginGuard`, `complete`, `registered`, `service`, `redaction`, `reviewAsWritten`, `reviewText`, `partsOn`, `recordOf`, `fitFindings`, `entriesOf`, `comment`, `ownRecord`, `postReview`, `postChange`, `publishStep`, `publish` |
| Permissions | Two reviews | `.claude/`, `packages/host/cordis.yml`; `install.sh`, which holds the commands an administrator runs with root rights; `packages/host/src/unit.ts`, which writes the property list that they install on a Mac, with the user the Host runs as; `packages/runtime/src/antigravity.ts`, `claude-code.ts`, `codex.ts`, `index.ts` and `remote.ts`, `packages/runtime/bin/worker-machine.ts` and `packages/host/src/scratch.ts`, which hold the settings of a sandbox beside a login; and, for what another device may ask, `packages/host/src/machines.ts`, `settings.ts`, `todo-edit.ts` and `projects.ts`, which keep its writes in the notes of a Project, `packages/work/src/projects.ts`, which says what directory is one, `packages/api/src/socket.ts`, and in `packages/mcp/`, `src/row.ts`, `src/http.ts`, `bin/http.ts`, `bin/mcp.ts`, and `src/gateway.ts` and `bin/gateway.ts`, which decide on which address the program that answers `model_ask` listens | `docs/decisions/ADR-0009-development-phase.md`: Decision. `packages/api/src/index.ts`: `readOnlyOperations`, `machineOperations`, `perform`, which holds the parameters of a request to the contract, and `projectName` and `project`, which there keep the Project a device names inside `projects/`. `packages/host/bin/host.ts`: `machines`, `served`. `packages/host/src/todo.ts`: `readList`. `packages/work/src/index.ts`: `admit`, which refuses a repository that is no approved workspace, and holds a Work from another machine to an item of the work list and to the machine's number of open Works. `packages/host/src/status.ts`: `line`, `askedOf`, `waiting`, and `packages/work/src/report.ts`: `withoutEmails`, which take emails and the names of logins out of texts of `status`. `packages/mcp/src/index.ts`: `MODES`, `createServer`. `packages/api/package.json`, `packages/host/package.json`, `packages/mcp/package.json` and `packages/runtime/package.json`: `exports` |
| The merge rule, what keeps a reviewer independent and who may press the merge button of the dashboard | Asked | `CLAUDE.md`; `src/`, `bin/`, `package.json` and `README.md` of this package and of [`merge`](../merge/README.md); `packages/reports/src/github.ts`, `packages/api/src/evidence.ts`, which reads the last line of a review and the short part above it, `packages/work/workflows/review.yml`, and the [command of `ui`](../ui/README.md#merge-what-the-operator-approved), `packages/ui/src/approve.ts` and `bin/approve.ts`, with `src/approve-button.ts`, `src/peer.ts` and `bin/guard.ts` | `.agents/project.md`: Rules. `.agents/skills/orchestration/SKILL.md`: steps 5 and 6. `.agents/skills/release/SKILL.md`: steps 1 to 4. `AGENTS.md`: Work in the workspace, Boundaries. `docs/decisions/ADR-0010-task-and-pull-request.md`: Review and merge, Who acts. `docs/operations/work-and-clients.md`: Record an operator's answer, Prove the result, From a Work to `dev`, Ask for a review. `packages/mcp/skills/system/SKILL.md`: Prove the result, When to ask the operator. `packages/work/src/index.ts`: `capable`, `candidates`, `barredFor`, `login`, `loginOf`, `writersOf`, `writes`, `gaveNone`, `writersIn`, `chainOf`, `reportsOn`, `admitReview`, `changesOf`, `ownChange`, `changeBefore`, `writerFor`, `landed`, `withoutLogins`, and `publishStep` and `admit`, which record the logins barred from a review. `packages/work/src/record.ts`, which declares those logins and reads them back from the store: `admitted`, `laterEvent`, `recordSchema`, `known`, `storedRecordSchema`, `fold`. `packages/ui/src/server.ts`: `HERE`, `TAILNET`, `allowed`, `same`, `createUi`, `guard`. `packages/ui/src/row.ts`: `APPROVE`, `approveConfig`, `rowConfig`. `packages/ui/src/beside.ts`: `GUARD`. `packages/ui/package.json`: `exports`, which chooses the code that `merge` merges with |
| How packages are installed | Asked | `.npmrc` and `.pnpmfile.cjs`, `.mjs` or `.js`, in any directory | |
| What judges Research or Engineering, or a skill | One review. What a row above lists too leads to that as well | `packages/verification/src/`, `packages/work/workflows/`, `packages/schedule/bin/`, which the case of this repository runs, every case, a file `cases/<id>.yml` at the root or below any directory, `.agents/skills/`, `packages/mcp/skills/` | |

`scripts/tests.ts` is no such script: a test file that also holds the table of layers imports it, so its
code runs beside another rule of the Check. `tests/workflow.test.ts` goes red when a workflow, a
`package.json`, another script or a source names a script of that row.

A new file in `src/` or `bin/` of `packages/runtime/` must be placed: in the row of logins, that of permissions or
both, or here with the reason why it is in neither. `tests/gate.test.ts` is red until it is.

- `packages/runtime/src/prompt.ts`: it asks a Worker and holds it to nothing.
- `packages/runtime/src/vendor-text.ts`: it tells from a CLI's message what failed, and holds no login and no setting of a sandbox.

Near a login or a permission and not listed either: in `packages/api/src/index.ts`, `operations`, which nearly every change of the contract
touches, though an operation marked `read: true` there is one that another device may ask, but for
`account.list`; and in `packages/work/src/index.ts`, `loginDigest`, which only compares,
`attemptPublication`, which runs what it is given and records how it ended, and `configSchema`, because
the operator's settings name the approved workspaces. The reviewer's line covers all of these, and for a change of
at most 20 lines without a review the Coordinator's own reading.

## What it cannot tell

- Whether the operator gave a standing yes, or refused this pull request. Without a
  recorded yes every merge is asked, whatever the answer here.
- Whether an `investigate` Work counts as a review of a pull request that no Work owns. It
  reads only `review` Works and the reviews inside `development` Works, so there it answers `not-yet` also when step 6 is met, unless the
  change is small enough to need no review.
- Whether `HANDOFF.md` notes a correction of the operator. It reads no notes, so it can
  answer `merge` for a head that step 6 holds.
- Whether the run of `check` on `dev` is red or still runs, which by step 6 holds a merge. It reads
  the checks of the head alone.
- Whether a release or a step on the installed Host goes with the merge. Those are always
  asked.
- How many pull requests of the trial of step 6 there were, or whether it ended: it answers
  `merge` for a small change without a review also after the 20th.
- Whether an earlier review read the whole change or only a repair. It counts both for a large
  change.
- Who wrote a commit without the trailer `Attempt:`, such as one made by hand.
- That a pull request is one of the
  [findings loop](../../docs/decisions/ADR-0003-host-and-caller.md#the-findings-loop), which
  step 6 can ask about whatever it touches.
- Logins, permissions, the merge rule, CI or the Check in a file or part that the table does not
  name, such as a rule written into a new section: it relies on the reviewer's line for those, and
  for a change of at most 20 lines without a review on the Coordinator's own reading.
- What a case runs outside `packages/schedule/bin/`. It relies on the same two for that.
- A test that was loosened with as many tests and assertions as before, a changed time limit, a removed row of a
  table that makes tests, a test that returns early, or one isolated so that it hides the
  machine. It relies on the reviewer's line, or that reading, for those too.
- Of a [skip](#skipped-and-isolated-tests): a condition that changes on a later line than the one that
  declares it, by a later assignment, in another file or behind a second name; a guard declared by
  destructuring, as an `async function` or as a second name of one `const`, or that only a `todo:` or an
  `only:` names; an option behind an inline comment; a default value, as in `skip = true`; and options
  that a test takes from elsewhere. The reviewer's line or that reading covers these too.
- Whether a review is right. It takes the numbers of the fixed line and the important findings of the short part above it, and reads no other text.
  That the reviewer is another Account than the writer is the Host's rule.
- The login behind a Worker, a known limit. It counts Accounts by the name of the Worker's
  row, so two rows signed in to one login count as two Accounts.
- Whether an important finding is disputed, which goes to the operator. A new review of the same
  head does not close it here, only a new head does. On the operator's answer the Coordinator
  merges by hand, as step 6 says.
- A check that GitHub does not list yet, and who reported a check or status. It takes the
  success of `check` as the Check of the join it tested.
- Whether a change of `dev` to another package breaks the pull request: step 6 lets the run
  cover it, and the run of `check` on `dev` after the merge shows it.
- Whether the CI run of a group, by step 6, covers the join: it reads one pull request at a
  time and only that one's own run.
- A comment outside a review thread, and whether the pull request is a draft.
- Anything that changes after it answers: it is about the head and the `dev` it read.

## Tests

`tests/gate.test.ts` asks the rules that only read the change of `asks()` directly. The files
and parts of the table are read from the repository, so a part that is renamed there fails the
test until the list follows, and so does a file of the runtime that is neither listed nor left out
with a reason. For each answer, each kind of missing evidence and a change read
from git, it calls the function of the command in a checkout of a bare git repository,
with a stand-in Host on a real socket and a stand-in `gh` that refuses a write and gives the
job logs. It runs the real entry as a child process for each exit status, and for what a fetch over ssh is
given. No test calls GitHub.

`tests/workflow.test.ts` holds [`check.yml`](../../.github/workflows/check.yml) to what the gate
takes from it: `check` succeeds only when every other job of the workflow did and begins with
the same checkout as they, no job or step can fail or be left out and still count, the jobs run every part of `pnpm check`, and each test file is in
one shard. It also holds the list of the scripts that two reviews settle to what names them. It runs the command of the shards over small files of its own and the last step of
`check` with each result; no test runs the workflow on GitHub.
