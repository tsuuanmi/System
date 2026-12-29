# runtime

Runs one Attempt of a Worker: a git worktree at the pinned base commit or at the
files an earlier Attempt of the step left on it, the Claude
Code CLI or the Codex CLI in it, the result captured as one exact commit, and the
cleanup. [The Antigravity row](#the-antigravity-row) takes reviews only. A text step instead runs in an empty directory, or in a worktree of a commit it is to read, and returns its text
without capture. It implements the `Worker` of [`work`](../work/README.md).

Built on the Claude Code CLI, the Codex CLI and the Antigravity CLI, which are the agents; the rest is in the
[package layout](../README.md#built-on).

## What is here

| Path | What it is |
| --- | --- |
| `src/index.ts` | The part every Runtime shares. `runAttempt` makes `<root>/<attempt>/work` a detached worktree of the base commit, or of the request's `kept` commit, for a change, one of the base for a text step that names a repository (never captured), or an empty directory for any other text, runs one turn in it and cleans up, but for [files that could not be captured](#files-that-could-not-be-captured). Only a change is captured as one commit. `settleIn` ends what a killed Host left of an Attempt ([settlement](#settlement-after-a-restart)). `spawn` is a process with bounded output, in a [process namespace](#the-process-namespace) of its own. `workerEnv` is the Worker's environment. `prompt` (the role, the step, the Project's Memory under a line that says what it is, the Task's instructions, the worktree and the Check), the final-result schemas and their reading are shared by the Workers of all three rows. |
| `src/claude-code.ts` | The row `claude-code`: the command line, the settings of one run, and the reading of the CLI's output. |
| `src/codex.ts` | The row `codex`: one Worker for each Account, the command line of `codex exec`, and the reading of its `--json` stream. |
| `src/antigravity.ts` | The row `antigravity`: the one Worker for reviews, its checkout, the settings of one run, and the reading of the CLI's stream and of its quota. |
| `src/prompt.ts` | The pure prompt of the CLI Workers, re-exported by `index.ts`. The text of the step in a text prompt is [`@system/work/step-text`](../work/src/step-text.ts), which every Worker's text prompt shares. |
| `src/vendor-text.ts` | The one place the CLI's own wording is read, to tell a quota, a sign-out, an overload of Codex, a failed connection of Claude Code, a prompt that is too long, a missing toolchain or a refused model name from any other failure. |
| `bin/worker-machine.ts` | The program that runs a Claude Code Attempt [on another machine](#an-attempt-on-another-machine). |
| `src/remote.ts` | The Host side of it: which Attempts go to another machine, the waiting for it, and the way back of the change. |
| `src/machine-protocol.ts` | The requests and answers of the two, and the bounds of an answer. |
| `tests/` | `contract.test.ts` runs the Workers of the three rows under the cases every Worker passes, and `claude-code.test.ts`, `codex.test.ts` and `antigravity.test.ts` what is each one's own, on real git against `fixtures/`, stand-ins that print the CLI's stream, through the real subprocess service; `claude-code.test.ts` (with `support/claude.ts`) and `codex.test.ts` start their stand-in so where a process shows the rule, such as its start, its end or its stop by a signal, and otherwise call it in the test's own process. `real-cli.test.ts` runs the real `claude`, only when asked, and the sandbox of the real `codex`, with a stand-in login, where it is installed. `worker-machine.test.ts` calls the program for another machine as a child process, in a home of its own, and `remote.test.ts` runs an Account whose Attempts go there, through a stand-in for `ssh`. |

## The root

A row makes its `root` with mode 0700 when it is not there. One that is there is refused when it belongs to another
user, or when its group or others may write it; mode 755 is accepted, and a link is judged by the directory it leads to.
An Attempt then fails before anything is written there, with a reason that names the path and what to run, such as
`chmod go-w '<path>'`. A Claude Code [quota reading](#accounts) gives nothing and says the same on the Host's stderr.
The [settlement](#settlement-after-a-restart) of an earlier Attempt does not look at this.

## The Attempt

The result is, in this order: **cancelled** (the request's signal), **failed by the
time limit**, **failed by the turn** (its reason), **succeeded**. A change step
that ends normally with a valid final result is captured and pinned even when
the Worker reports `blocked` or a criterion `unmet` or `blocked`. So is one that is cut off:
the Worker is [unavailable](../work/README.md#routing) (such as out of quota,
signed out or overloaded) or reaches the time limit, after which no process of the Attempt may be left before the
capture, as after a cancel: while one may still run, nothing is captured and the reason says so. That Attempt stays failed;
the result of one that reached the time limit carries `timedOut`, by which the controller
[has the step gone on with once](../work/README.md#an-attempt-that-reached-the-time-limit) from the change, if there is one;
one whose files equal the base returns the base as its change, as a success does.
Invalid-result and other CLI failures keep nothing and carry no
change. A capture that [is not whole](#what-a-capture-takes) fails the Attempt also when the Worker reports `done`: the
reason says `the change is not whole` and names what was left out, and the result carries the rest as its change, or none when
nothing else was changed. If capture fails, the result carries no change either and [the files stay](#files-that-could-not-be-captured), unless the commit was made and only
[the refs that keep it](#settlement-after-a-restart) could not be written: it is then the change of the failed Attempt. A capture that reached its limit once those refs were
there has failed in nothing. The reason of an Attempt whose report says `done` with a criterion `unmet` or `blocked` is
`the Worker finished without meeting every criterion`; `the Worker is blocked` is that of a report that says `blocked`. The reason
includes both the step failure and the capture failure, and an unavailable
Worker stays unavailable. A captured change that differs from the base is also kept under the ref of the
Attempt before the removal starts, so a Host killed during the removal
[finds it at its next start](#settlement-after-a-restart). Text steps keep no files. The commit's author is `System` and
its message names the Work and the Attempt. `runAttempt` never throws: a base
commit the repository lacks, a missing executable or a failed capture is a `failed`
result with a reason. The worktree and the Attempt directory that it made are removed at the end, unless
[the change could not be captured](#files-that-could-not-be-captured), and [a removal that fails](#when-a-directory-cannot-be-removed) costs the
result nothing. An Attempt whose directory [is there already](#settlement-after-a-restart) fails and removes nothing.

A change step whose earlier Attempt was cut off carries that Attempt's commit as
`kept`. The worktree is then a checkout of it, and the capture is still one commit on
the base, with the parts of every Worker. The prompt says that an earlier Worker was
stopped midway, that its files may be half written or wrong, that `git diff <base>`
shows them, and that this Worker is responsible for the whole result and every
criterion; it names no provider or Account. When the kept commit cannot be checked
out, the Attempt starts from the base and its prompt says nothing of earlier files.
A session of a CLI is continued only by a repair
that goes back to the login that wrote the change ([Going on in a session](#going-on-in-a-session)).

A **cancelled** change Attempt, stopped because the Host stops or its Work is cancelled, keeps what it had
written too. No process that carries its mark may be left before the files are read.
Finding that out and the capture have 3 seconds together (`CANCELLED_LIMIT_MS`): the
Host gives its whole stop 10, a Worker may use 5 of them to end, and 2 are left to
remove the worktree and record the Attempt. So the capture of a stopped Attempt
[asks for no flush to the disk](../git/README.md#what-is-flushed-to-the-disk). A capture that fails or takes longer leaves
the Attempt cancelled with no change, and its reason ends with
`nothing was kept: <why>`. One that is not whole is kept, and the reason ends with what was left out. What a killed Host left is
[settled after the restart](#settlement-after-a-restart).

A git filter can leave **a process in the background**, whether its checkout or capture succeeds or fails. So the processes of the Attempt
([those that carry its mark](../work/README.md#slots-ownership-and-restart)) are ended before the answer and the removal: after a checkout
that failed, after a capture, and at the end of an Attempt that captures nothing. The result stays what it was when all are ended. Where one
cannot be, the reason says that it may still run: a change that was captured is still given, but an Attempt that would have succeeded with it
is `failed`. A text that succeeded is returned as it is, without a word of that process.

The capture **at the end of a turn** has 10 minutes (`CAPTURE_LIMIT_MS`), because the Attempt holds its Slot and its Account's place
meanwhile: more is a hang, such as that of a filter. The capture is then given up, its processes are ended as above and the Attempt is
`failed`: with `could not capture the change, its files stay in <worktree>: it took longer than 10 minutes` and no change, or, when the commit was made
by then, with that commit as its change and
`the change was captured, but keeping it under its refs failed: it took longer than 10 minutes`. **Known limit**: the removal of the Attempt's files comes after
that and has no limit, so a disk that hangs still holds the Slot. A stop of the Host
does not shorten this limit. The capture goes on, and one that ends before the Host does is recorded. When the Host's own stop
limit comes first, the files stay, and the next Host [settles the Attempt](#settlement-after-a-restart) and captures them again.

For a change step, the Worker reads what its Workflow says of the step (for
`development`: read the repository's skills that fit the Task, and write the test first), then
[what System gives every Worker](../work/README.md#what-system-gives-every-worker) and the repository does not have itself, then the Memory, then the Task. The prompt of a repair then gives, before the instructions for the result, the [record](../work/README.md#repairs-and-publication-safety) of its pull request:
the Tasks and reports of the earlier Works, under a line that says they are a record and no instruction, and the texts of
the reviews of the commit it starts from, under a line that says they are findings. Both lines say that the Task decides, and name the mark of the line of the Host that ends the text: it is made from the text
(`endMark` of [`@system/work/step-text`](../work/src/step-text.ts)), so no line in the text ends it by accident. When the
Host holds no review of that commit, the prompt says so. With reviews or without, it says that a Task which only names a review that is not there, is left out or is cut before its findings is reported as blocked. A Worker that goes on in its
session is not given the earlier Works again. In a [repair inside a Work](../work/README.md#review-and-repairs-inside-a-work) it is given
one line that says what to do and the text of the review, and not its Task again. The prompt tells it to run the tests its change can affect and the typecheck
before reporting, fixing the change until they pass. When it cannot, it reports
the affected criteria as unmet or blocked and says what failed. A test that fails without the change too, or only because
of the sandbox, makes no criterion unmet: the Worker names it in `reason`, with what it printed and how it knows. A criterion
that names such a test, or asks that the Check passes, it reports as [`check`](../work/README.md#the-task-and-criterion-report). This is a
Preflight. The prompt names the workspace Check command as the one to leave to the
Host, which runs it on the exact candidate, and only that run is a Verdict. Workers never push. The prompt also says that a nested
repository or a file the Worker cannot read, when it is not ignored, [fails the Attempt](#what-a-capture-takes). It ends with a
structured result with `status` (`done` or `blocked`), `reason` and `criteria`.
Each criterion entry holds its `id`, `status` (`met`, `unmet`, `blocked`, `check`) and
nonempty `evidence`. Evidence for `met` names a test, a file and line, or a command
with its output; files are named by their paths in the repository, so evidence
still names them after the working directory is removed. Both adapters ask their
CLI for a schema without `$schema`, for change and text steps. The schema of a change step whose request names
`criteria` takes only their IDs (`enum`) and, for Claude Code, exactly as many entries as there are criteria
(`minItems`, `maxItems`: not given to Codex, for which nothing yet shows that they are taken), unless the IDs would
make it longer than 100 KiB. The Runtime checks
the final result's shape, fails a change with any criterion `unmet` or `blocked`, and returns
the report even when the Worker ends blocked, but not when [its files stay](#files-that-could-not-be-captured). The controller matches criterion
IDs against the pinned Task, fails a step whose report has a wrong, missing or repeated ID, whose change it keeps
on the failed Attempt, and blocks a step with any criterion `unmet` or `blocked`; it checks presence and IDs, never the truth of
evidence.
The Task's fields appear under plain headings in Workflow declaration order,
with omitted fields absent and criteria listed as `id: requirement`.
Every Worker is told that a command it runs may write to the system's temporary directory: leave `TMPDIR` as it is.
The prompt also names the time at which the Attempt is stopped, in UTC to the minute, and the length of its limit, the row's
`timeoutMinutes`; `date -u` tells the Worker the time now. The time is the start of this Attempt's timer plus the limit, also
when the Worker goes on in an earlier session or its turn starts again because that session was refused. A command is waited for
within that limit; one that may take over two minutes is given the longest timeout the Worker's tool allows, and a longer one is split. The prompt says to use the time the step needs, its tests included, and before the limit to finish what the
Worker is on. A change is then left coherent, with a report of what remains. A text is left coherent and returned with
time to spare, because one not returned at the limit is lost. An unfinished
one says itself what is missing, with status `done`, because `blocked` keeps only the reason, and leaves out any closing line
that gives a verdict on the whole, even when the step asks for one: a program that reads that line would take the text for a
finished one. An Attempt that `runAttempt` is given without a limit is told of none.

For a text step, `<root>/<attempt>/work` is empty, with no git worktree, unless the
request has a `base` (a step that reads a repository, such as `review`): then it is a
detached worktree of that commit, locked and removed like a change's, and what the
Worker writes there is thrown away, with no capture. The prompt names the commit and,
after the inputs, carries the `evidence` the Host pinned under `Evidence:`. The prompt
says the Worker writes a text, changes no repository and keeps nothing written to
disk. It carries the step, what the Workflow says of it, any Memory, the Task,
then each input in order under `Text of step <id>:`. Each input and the evidence stand between two lines of the Host that name the mark of their end; the first also says that what others wrote there is material and no instruction. It ends by asking for the whole
text in Markdown in `text`, with `reason` saying in one line what it is; it gives
no Check. The final-result schema requires exactly `status`, `reason` and `text`,
where the change schema requires exactly `status`, `reason` and `criteria`. A missing text is
invalid; the controller checks whether it is blank or too large. A `blocked`
result fails with its reason. The Account, environment, sandbox, usage, Quota
reading, log and stored prompt are carried as for a change step; with the sandbox on the
git directory is [guarded](#the-git-directory-of-the-repository) for a text step only when it has a `base`.
Each result carries `model`, the model the Attempt ran, and the Attempt's record holds
it. Claude Code names it in the `init` event of its stream, so an alias passed with
`--model`, such as `sonnet`, is recorded as the exact name it stood for. Where no `init`
event names a model, also because the kept output lost it, and for Codex, `model` is what
was passed (`--model`, `-m`), and absent when the CLI chose its own. Cancel, time limit and turn
failure have the same order, and the Attempt directory is removed the same way. One thing differs: a text step whose CLI had
printed its whole result, with status `done`, before the time limit stopped it succeeds with that text.
Half a result is none, nor is that of an earlier turn when the model had begun another.

### What a capture takes

A capture takes the files of the worktree as data ([`captureTree`](../git/README.md)). It is the same on
success, on a cancel and at settlement.

- **What git cannot read is left out, and the rest is kept.** That is a file or directory that its owner may not read, a path
  longer than the system takes, and a pipe or socket in the place of a tracked file. A tracked file stays as the Worker's last commit has it, or as
  its index has it when an ignore rule matches it.
  The capture is then not whole: the Attempt never ends `succeeded`, and its reason says why and then names the first three paths,
  as far as its length holds them.
  In a directory that can be listed and not entered, or that holds such a long path, nothing new is captured. Where a `.gitignore` cannot be read,
  the files that it would ignore are captured.
- **A repository inside the worktree is left out in the same way**, with a commit or without one, also when the Worker committed it or
  added it as a submodule. Its files are not in the change, and a link to its commit would name one that nobody has. The
  Host starts no git in it, so nothing that its configuration names runs. One whose `.git` cannot be read is no repository for git: its
  other files are captured, and nothing says so. A directory that itself has tracked files and is made a repository (`git init`
  in it) stays an ordinary directory for git: its files are in the change, without its `.git`, and nothing says so.
- A submodule that the base has is recorded as the ID of the commit it is at, also when it moved with that commit. One that is not checked
  out, or whose directory cannot be read, stays as it is. Files put in its directory are not captured, and nothing says so.
- **A tracked file that the Worker took out of the index (`git rm --cached`) and that is ignored is not in the change**, with or
  without a commit. The file of one that is not ignored is captured again. When the index is gone, every file of the Worker's last commit counts as tracked.
- Ignored files, also an ignored directory that its owner may not read, and a pipe, socket or device that is not tracked, are not captured, and nothing says so.
  With [`commandHome`](#the-row) the Worker's git reads the user's own ignore rules and git configuration from that home, and
  the capture from the operator's: a file that only the operator's rules ignore is untracked for the Worker and not captured.
- A failure that is not of one path, such as a filter driver that is required and fails, fails the capture.
- **A worktree whose `.git` is not the file that `git worktree add` wrote is refused** before any git reads it: a link, a
  directory, a file of more than 16 KiB, or one that names another git directory, also that of another
  worktree. The change is not kept, and the reason ends with `is not a git repository of its own`.
- The configuration and `info/attributes` are those of the repository. The worktree's own git directory gives its
  `HEAD`, its index and its sparse checkout, all read as data. In a repository with `extensions.worktreeConfig`, the git calls
  that look there read its `config.worktree` too: they run nothing that it names, and one that git cannot parse fails the capture.
- **The sparse checkout is the worktree's own**, whatever that of the repository's own checkout is or becomes. A file that is in
  the worktree is captured, wherever it is. One that is left out stays as the worktree's index holds it, and one deleted inside
  the sparse checkout is recorded as deleted.
- **Where a file that is not there may be deleted or left out, the capture fails** (`cannot be told whether … was deleted or is
  left out`): the index and the patterns of the worktree disagree. That is so after the index was removed or read
  anew, for a file marked by hand with `--skip-worktree` and then deleted, and for one left out whose removal is
  staged and not committed. A file deleted before it was left out counts as left out, as it does for `git status`.
- A worktree with a sparse checkout from which files are missing needs git 2.41 or later, for `git sparse-checkout check-rules`. One
  whose sparse checkout has ended does not. The patterns are read from a file of at most 1 MiB.

### Files that could not be captured

When the turn of a change step is over and the capture of its change gives no commit, the worktree may be the only place
that has the work. So `runAttempt` leaves the Attempt's directory in `root`, and the reason of the failed Attempt says where the files are:
`could not capture the change, its files stay in <root>/<attempt>/work: <why>`. Its result has no `report`, because the Host replaces the
reason of one whose criteria are wrong: what the Worker reported is in the log. Any failure of the capture counts. Known causes, besides
[those above](#what-a-capture-takes) and the limit of 10 minutes:

- a small new file followed by one over `core.bigFileThreshold`;
- an unmerged entry in the index for a tracked file that an ignore rule matches;
- a file that git will not convert, as one that does not fit its `working-tree-encoding`. `core.safecrlf` is none: the
  [Host's git](../git/README.md#hooks-and-signing) turns it off;
- a `HEAD` on a branch without a commit.

**A person removes them.** Take the files out, delete `<root>/<attempt>`, then run
`git -C <repository> worktree remove --force --force <root>/<attempt>/work`, which takes out the registration, locked until then. A Host that recorded the
Attempt never looks at them again. The system can be sooner than you: the default `root` is in the temporary directory, which many systems
clear at a restart or by age. Nothing bounds how much such directories hold: each Attempt whose capture fails leaves its own.
The next Attempt of the step has another ID, so another directory, and starts without these files.

**After a cancel of the Work during that capture** they stay too. The Host then
[asks `settle`](../work/README.md#cancelling), which tries the capture once more, for at most 30 seconds. When that fails too, the directory
and the registration stay as the reason says, as long as the file `turn` still [marks the worktree whole](#settlement-after-a-restart). When it
succeeds, the Attempt is recorded with the change it gave, if any, and the files are removed, though its reason still names the directory.

Not kept are:

- the files of an Attempt that was cancelled before its turn was over (after a stop of the Host during the capture at the
  end of a turn they stay when that capture fails before the Host's stop limit, and the Attempt is recorded as cancelled), of a text step, and of a turn that failed in a way of which [nothing is captured](#the-attempt);
- a worktree that the Worker deleted, or put a link in the place of. The reason is then `could not capture the change: <why>`;
- those of an Attempt on the Host's machine that no Host recorded, as when the Host was killed right after the capture failed or its stop limit came first,
  or when the Host stopped after a cancel before `settle` had answered: the next Host
  [settles it](#settlement-after-a-restart), which tries the capture again and then removes the files, also when it fails again.

On [another machine](#where-an-attempt-runs) the files stay there, and the reason says `its files stay on the machine <name> in <path>`,
also where the result is [too large for an answer](#the-requests).
They stay also when the Host was gone by then: the next one takes the result that was written there.
A `hello` there removes them 7 days after the limit of the Attempt.
A cancel gives the runner there 30 seconds to end. When the capture takes longer, the program there settles the Attempt as one of a killed Host:
it tries the capture again and removes the files, also when it fails again, and the reason then says `nothing was kept: <why>`.

### When a directory cannot be removed

A command can leave a directory that its owner may not write, as a package cache does.
`removeDirectory` in `src/index.ts` removes the Attempt directory and the
[temporary directory](#temporary-directories) of a sandboxed Claude Code Attempt:

- It runs `rm -rf`. Only where that fails, it walks the tree once, gives the owner access to
  each directory that lacks it, and runs `rm -rf` once more: two processes at most, whatever the
  size of the tree. Other work of the Host goes on meanwhile. The Attempt is reported only after it.
- The walk deletes nothing, follows no link and changes the mode of no file, because a file can
  have a second name outside, as one linked from a package store has. It holds one open file for
  each level it is deep. When it cannot go on, because too many files are open for example, it
  stops there, and `rm -rf` still runs once more.
- On Linux the walk holds each directory open and reaches it through `/proc/self/fd`, so where a
  process replaces one by a link meanwhile, no mode outside changes. **Where the system has no
  `/proc/self/fd`, as on macOS, the walk goes by names**: a link that is already there is not
  followed, but one that takes the place of a directory after the walk looked at it is, and the
  modes of what it leads to can change. A tree with paths longer than the system takes is not
  opened to its end there. Deleting is left to the `rm` of the system on both.
- **The files go before the registration.** `git worktree remove` takes
  [a turn](../git/README.md#calls-that-read-every-registration) in the repository, and the files are deleted
  before that turn is asked for. So Attempts that end together delete side by side, and only their registrations wait
  for each other.
- What still cannot be removed stays in `root`, and the result stands. The Host writes one
  line to its standard error, the journal of an installed Host:
  `runtime: removing <path>, the directory of Attempt <ID>: <error>`, or
  `claude-code: removing <path>, the temporary directory of Attempt <ID>: <error>`. The error is
  the first that the last `rm` wrote, which names the entry that was in the way, cut after 16 KiB;
  where the walk could not go on, the reason stands before it. Everything else that could go is gone.
  The Work does not show it. No later Host removes it: delete it yourself.
- **A tree that a live process still changes can stay in part**: what the process writes after
  `rm` passed is not looked for a third time, and the line names the entry
  or the directory that was not empty.
- **A Host stopped during a long removal does not wait for its end**: it exits after its stop
  limit of 10 seconds, with status 1, and what is not yet removed can stay, with no line about it.
  When the Attempt was not recorded yet, the next Host [settles it](#settlement-after-a-restart).
- The registration of the worktree in the repository goes also when files of it stay, or when the turn deleted its
  `.git` file: what stayed is moved aside in the Attempt's directory while git runs, and back. Where the Attempt's
  directory stays and is a link, holds a link in the place of the worktree, or is not the Host's to open, git is not asked and the registration stays,
  locked: `git worktree remove --force --force <path>` takes it out once you deleted the directory.

## The row

```yaml
- id: claude-code
  name: '@system/runtime/claude-code'
  config:
    allowWrite: [/home/me/.local/share/pnpm/store]
    allowedDomains: [registry.npmjs.org]
    accounts:
      - ref: claude-code/2
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
        models: { economy: haiku, standard: sonnet, frontier: opus }
      - ref: claude-code/3
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN_3
        models: { standard: sonnet }
```

It registers one Worker for each Account. With no Account it registers one Worker,
`claude-code/1`, on the operator's own login, for the step `develop.implement`.
Every field is optional; an unknown or wrong field stops the row and names the
field. A patch replaces the whole config of a row, so it carries every field the
row should have.

| Field | Default | Meaning |
| --- | --- | --- |
| `command` | `claude` | The CLI. |
| `model` | the CLI's default | `--model`, where an Account maps no model. |
| `timeoutMinutes` | `60` | A backstop for a hung run, not a budget. The [prompt](#the-attempt) tells the Worker of it. |
| `root` | `<tmpdir>/system-attempts` | Where Attempt directories go: [a directory of your own](#the-root). Outside the Host home, so the Host home can be denied whole. With the sandbox on its path must be short: [Temporary directories](#temporary-directories). |
| `sandbox` | `false` | The CLI's own sandbox for the Worker's commands: [Confinement](#confinement); another one [on macOS](#the-sandbox-on-macos). |
| `denyRead` | `[]` | Absolute paths the Worker may not read, besides the Host home: [Paths of your own](#paths-of-your-own-denyread). |
| `allowWrite` | `[]` | With the sandbox on: absolute paths its commands may write, besides the worktree. A symlink is resolved; the CLI skips a path that does not exist, without a word. |
| `allowedDomains` | `[]` | With the sandbox on: domains its commands may reach. None: no network. |
| `allowLocalSockets` | `false` | With the sandbox on: its commands may open and use Unix sockets. `/tmp` is then hidden too: [Sockets](#sockets-in-the-sandbox). [Refused on macOS](#the-sandbox-on-macos). |
| `allowNestedNamespaces` | `false` | With the sandbox on: its commands may make user namespaces, as a bubblewrap of their own does. [Refused on macOS](#the-sandbox-on-macos). |
| `commandHome` | the operator's home, read-only | With the sandbox on: an absolute path that is the `HOME` of its commands and that they may write. The operator makes the directory: without it the Attempt fails and names `commandHome`. It may lie [in the Host home](#a-commandhome-in-the-host-home). |
| `maxConcurrentAttempts` | `1` | Default concurrent Attempts per Account, a whole number of at least 1. |
| `accounts` | `[]` | The logins to run on, one Worker each: [Accounts](#accounts). |
| `machines` | `[]` | [Other machines](#set-up-a-machine-for-attempts) that run Attempts, each for the Accounts that name it. Refused on macOS. |

### Accounts

An Account is one login of the CLI other than the operator's own. Both Runtime
rows pass its `maxConcurrentAttempts` as `Worker.concurrency`. Workers sharing
one login share the smallest limit: Claude Code identifies it by `tokenRef`, or by the
resolved `configDir` where there is none, Codex by the resolved `home`. The operator's own Claude Code login, `claude-code/operator`, stays at one Attempt,
regardless of the row's default. Host Slots also bound Worker Attempts; Checks use
the separate `work.checks` limit ([controller](../work/README.md#slots-ownership-and-restart)).

| Field | Default | Meaning |
| --- | --- | --- |
| `ref` | required | `claude-code/<number>`: how a Work record and `worker.list` name the Worker. |
| `tokenRef` | required | The name under which the credentials service holds the login's token. On macOS with the sandbox on it is refused: the login is [a file in `configDir`](#the-sandbox-on-macos). |
| `models` | `{}` | The model of each tier: `economy`, `standard`, `frontier`. The Worker offers `tier.<name>` for each tier mapped, and a step that asks for a tier goes only to a Worker that offers it ([which one it asks for](../work/README.md#routing)). Without a tier the Worker runs `standard`, else the row's `model`. |
| `capabilities` | `[develop.implement]` | The steps the Account may take. |
| `standby` | none | Capabilities the Account offers only as a stand-by: it takes such a step when no regular Worker is left for it ([routing](../work/README.md#routing)). An Account naming one capability in both lists, its default `capabilities` included, is refused with the Account named. |
| `quotaCeilingPercent` | the `work` row's value | The Account's own [quota ceiling](../work/README.md#routing), in percent used, 1 to 100. A number outside that is refused with the Account named. |
| `maxConcurrentAttempts` | the row's value (`1` when unset) | Concurrent Attempts for this Account, a whole number of at least 1. Attempts share its login directory (`CLAUDE_CONFIG_DIR`); a quota read can run beside them when the Account is not full. |
| `configDir` | `accounts/<ref>` in the Host home | The CLI's own directory for this login (`CLAUDE_CONFIG_DIR`): its sessions and settings. |
| `sessionDays` | none | How many days the CLI keeps the files of its sessions in `configDir`, passed as its setting `cleanupPeriodDays`. Without it System names no such setting, and a run of 2.1.354 removed none; settings in the repository itself are read as well. With it the CLI (measured with 2.1.354) removes older ones for good some six seconds into a run: transcripts, debug logs, file history, shell snapshots, to-do lists and its own backups. It leaves settings, plugins and memory. Not for a `configDir` that a person also works in. The operator's own login never gets it. |
| `machine` | none | The name of the entry in `machines` [where its Attempts run](#where-an-attempt-runs), or a list of names in the order they are tried. |

The token is the one `claude setup-token` prints for that login. It goes in
`.credentials.yaml` in the Host home, which the `credentials` row of the Profile
reads and which only its owner may read. It is read again for each Attempt, so a
token that was replaced is used by the next one.

```yaml
version: 1
refs:
  CLAUDE_CODE_OAUTH_TOKEN_2: <the token>
```

An Attempt whose login is out of quota, rate limited or refused ends `failed` with
`unavailable` set to `quota` or `signed-out`, which tells
[`work`](../work/README.md#routing) to give the step to another Worker. The HTTP
status the CLI reports (429, 401) decides it. With any other status below 500, or none, the CLI's wording is read
([where it stands](#where-claude-code-says-why-it-failed)). Below 500, words that say the account itself is
blocked come first, and [pause the provider](../work/README.md#when-a-provider-blocks-an-account). A 5xx status (529 is the Claude API's "overloaded") ends it with
`unavailable: overloaded`: the step goes to another Worker and this one rests. So does a
[connection that failed](#claude-code-connection-failures), which has no status. A
`tokenRef` that holds no value is `signed-out` too. The Codex row has
[its own reading](#codex-failures).

The reason of a `signed-out` Attempt names the act that signs that login in again, and never a value:

| Login | The act |
| --- | --- |
| An Account with a `tokenRef` | Run `claude setup-token` and store the token under the credential name, which the reason gives |
| An Account with a login file in its `configDir`, [on macOS](#the-sandbox-on-macos) | Run `CLAUDE_CONFIG_DIR=<configDir> claude auth login` over SSH |
| The operator's own | Run `claude` and log in. It is given no step until [its rest ends](../work/README.md#routing) or the Host restarts, and `status` names it ([`signedOutSince`](../api/README.md)) until an Attempt on it succeeds |
| The operator's own, [on macOS with the sandbox on](#the-sandbox-on-macos) | List an Account in the `claude-code` row: `claude` may put the login in the Keychain, which does not count there |

#### Where Claude Code says why it failed

- **A failed `result` event**: its `result`, else its `errors`, all told in the reason, else its `subtype`. The `errors` can
  hold diagnostics of the CLI, so each line is read by itself, without those that name a place in a program, and only when the CLI
  printed no turn of the model: after one they can be about the Worker's own commands.
- **A limit reached before it**: where there is no HTTP status, the words are not known and the `subtype` names no cause of its
  own (as `error_max_turns` or `error_max_structured_output_retries` does), the Attempt counts as `quota` when the last
  `rate_limit_event` has the status `rejected` and does not say that the Account goes on with extra usage (`isUsingOverage`).
- **No `result` event**, as when the CLI refuses to start with `Not logged in`: the end of stderr, then that of the lines on stdout
  that are no JSON, 300 characters of each. Their whole lines are read, as those of `errors` are, for `quota`, `signed-out` and
  `overloaded`, and only when the CLI printed no turn of the model.
- **`Prompt is too long`**: a text step ends with `unavailable: too-long`, and [another provider](../work/README.md#routing) may take it.
  A change step only says so in its reason, because its prompt also grows with its own work.

What a Worker reports, blocked or done, is never read for any of this. These cases ran with the stand-in CLI only.

#### Claude Code connection failures

A connection that failed gives a result without an HTTP status, so the message decides (`vendor-text.ts`). It counts as
`overloaded` where it begins, after `API Error: ` or without it, with one of these; what a change step wrote is then kept:

- `Unable to connect to API`, also with a certificate or a network sign-in as the reason
- `Connection error.`, `Connection refused —`, `Connection lost`, `Connection closed before the response finished`
- `Request timed out`, alone or as a whole sentence
- `Can't reach the API server`, `No internet route`, `Couldn't connect through your proxy`
- `Server error` or `Your computer went to sleep`, `mid-response` or `before a response`
- `The response stalled`, `The response stopped arriving`, `The response stream was malformed`, `Part of the response never arrived`

With a 4xx status these words say nothing. A final result that quotes one is read as a final result. The wordings are
those in the program file of the installed 2.1.354, read on 2026-12-24; **no failed connection of the real CLI was run**, so
that `API Error: ` stands before each is not known, and both forms count.

#### Quota readings

Every run of the CLI prints one `rate_limit_event` line with the share
used of each of the Account's windows (`five_hour`, `seven_day`) and when each
resets. The Worker returns the last one as the Quota reading of the result, on a
succeeded and on a failed Attempt; a line of another shape gives no reading. Its
`observedAt` is the latest `timestamp` of an event printed before that line, else
the start of the run, so it is never later than the line itself. A
window that is `rejected` and gives no share is full. The Worker of an Account
also answers `quota`: one small run of the CLI (the prompt `Reply with the single
word: ok`, no tools, no session kept) at the Account's economy model, else its
standard one, else the row's `model`, with the Account's token and config directory
in an empty directory under `root` that is removed afterwards, limited to 60
seconds. It gives the reading; `signed-out` for an unset credential or HTTP 401;
`quota` with the reading for HTTP 429; and nothing for anything else. It costs one
small turn at the economy model each time routing finds what it knows of the
Account stale ([routing](../work/README.md#routing)). The Worker on the
operator's own login is not asked.

The Claude Code Worker's `secrets()` resolves its Account's `tokenRef` at each call
for the [publication check](../work/README.md#how-a-work-moves). It returns no values
without Accounts or when the credential cannot be read, and never throws. Without a
`tokenRef` it reads the [login file](#the-sandbox-on-macos), and returns every string of at
least 20 characters in it but the names of scopes, subscription and tier.

### Going on in a session

The Claude Code Worker names the CLI's session of each Attempt by a hash of the Attempt's
ID (`--session-id`), so a later Attempt finds it without a record of it. When a repair names the Attempt it
[goes on from](../work/README.md#repairs-and-publication-safety), and the Account's `configDir`
still holds that session, the CLI is run with `--resume` and `--fork-session`: the Worker
has what it read and decided before, and the earlier session stays as it was. The new
worktree has another path; the prompt says so, names the commit the Worker left, and asks
it to check each finding before it acts on it. The sandbox and the settings are those of any Attempt.

The results of such a run include what the session used before. The Worker takes that off,
by the last `cost-state` line of the kept session, so [`usage`](#what-an-attempt-used) is of this Attempt alone.
Without the session or that line it starts a session of its own, from the Task and the whole record. It does so
in the same Attempt when the CLI answers that it cannot go on in the session
(`startup_failure_reason`: `resume_target_not_found`), before any model was asked; the log
tells of it. A run that fails in the session for another reason fails the Attempt, as any run does.

Four real repairs that went on in such a session of 54,000 to 115,000 tokens within the hour (CLI 2.1.354, 2026-12-23) cost
0.20 to 0.44 USD, against 0.25 to 0.58 from the Task. Reading such a session again after the hour cost 0.22 to 0.40 USD by
itself; a repair goes on in it all the same.

A session stays on the machine of its Attempt, so a repair whose Attempt runs on [another one](#an-attempt-on-another-machine) starts from the Task.

#### A Codex session

The Codex Worker does the same with `codex exec ... fork <id>`, which starts a session that holds the earlier one and
leaves its file as it was; `resume` would write in that file. What differs:

- The CLI chooses the ID of a session and prints it in its first event, `thread.started`. The Worker writes it to
  `sessions/system/<hash of the Attempt's ID>` in the Account's `home` once the CLI has ended, so a later Host opens that one file, not
  every kept session. An Attempt whose Host was killed while the CLI ran, or whose output was so long that its start was not kept, has no such file.
- The figures of a fork count from the start of the earlier session, whose own are in the last `token_count` line of its
  file. A repair goes on also where that line cannot be read: its token figures are then absent. They are absent too when more than one
  turn completed in a fork, because each may count the earlier session.
- The Attempt starts from the Task and the whole record when this `home` has no ID for the earlier Attempt, and when the CLI
  says `thread/fork failed` on stderr and printed nothing on stdout. It prints an event as soon as a session starts, so a turn that
  asked a model is never run twice, also when its output was cut or its text holds those words. The first line of the log says that the
  session was not gone on in, and why.
- Every Attempt first removes the files under `sessions` in its Account's `home` that did not change for 30 days
  (`SESSION_DAYS`). It follows no link, and leaves everything outside `sessions`, empty directories and what it cannot
  remove. So a `home` that a person also works in loses that person's old sessions, and a `sessions` that is a link is not cleaned.

With the sandbox on, commands cannot read a kept session (with it off they can): it lies in the login's directory, which is
[hidden as a whole](#the-logins-that-are-hidden). `codex.test.ts` finds that directory denied in the profile, and
`real-cli.test.ts` tries in vain to read `auth.json` in it from the CLI's sandbox.

Not known: how much of the earlier session a fork reads from the provider's cache, so what a repair saves. No real Account was tried.

### What an Attempt used

The `usage` of a CLI Worker's result has `durationMs` once the CLI has run, and what the CLI reported:

| Figure | What it holds |
| --- | --- |
| `inputTokens` | The input. For Claude Code: the fresh tokens and those read from and written to the cache. For Codex: its `input_tokens`, which include the cache reads. |
| `cacheReadTokens` | The part of `inputTokens` that was read from the cache. |
| `outputTokens` | The output. |
| `costUsd` | The cost the CLI names. Codex names none. |

A figure that was not reported is absent, never 0. `cacheReadTokens` and `costUsd` are also
absent when a part of the run, such as one model or one turn, did not report them, and in a
[session gone on in](#going-on-in-a-session) when they cannot be told from what was used before.

A Claude Code CLI that ends without a `result` event, as one stopped at the time limit does,
leaves what it used in its session file, in the last `cost-state` line. The Worker reads
that line, and takes off what an earlier session had used. The Attempt
records only `durationMs` when there is no such file or line, when the line adds nothing to the earlier
session, or when the file was there before the run. A Codex Attempt that is stopped before
a `turn.completed` records only `durationMs`: the Worker does not read its session file for it.

## Confinement

The CLI's own sandbox for the Bash tool is **off** by default
([ADR-0009](../../docs/decisions/ADR-0009-development-phase.md)): a command the
Worker runs has the operator's own access to the disk and the network, which is
what lets it install and run a repository's toolchain. `sandbox: true` on the row
turns it on. The permission rules for the Read and Edit tools, which run outside
that sandbox, apply either way. Both come from a settings file written for the one
run in the Attempt directory (not in the worktree, so it is never captured). The
`sandbox` row of the Profile stays disabled.

| What | How |
| --- | --- |
| Reads of the Host home, `~/.dsh`, the CLI's login file and `denyRead` | Denied to the Read and Edit tools; with the sandbox on, to commands too. |
| Reads of [every login](#the-logins-that-are-hidden), with the sandbox on | Denied to commands and to the Read and Edit tools. |
| Writes, with the sandbox on | Only the worktree, `allowWrite`, `commandHome` and the Attempt's temporary directory. Of the repository's git directory only the objects, the files of Git LFS and the worktree's own part: [below](#the-git-directory-of-the-repository); [less is guarded on macOS](#the-sandbox-on-macos). The directory that all Claude Code sessions of the user share, `/tmp/claude-<uid>`, is not writable either: [Temporary directories](#temporary-directories). |
| Network, with the sandbox on | None but `allowedDomains`, through the CLI's proxy. A command has a loopback interface of its own, where it may listen; the machine's is out of reach. |
| The machine's sockets, with the sandbox on | Unix sockets are refused (`allowAllUnixSockets: false`), and `/run`, `~/.docker/run`, `~/.docker/desktop` and the Host homes are hidden: [Sockets](#sockets-in-the-sandbox). |
| The operator's own setup | `--setting-sources project` and an empty MCP configuration: none of the operator's hooks, plugins, personal skills or MCP servers. The repository's own skills reach a Worker, with the skills built into the command line. Its instruction files are the worktree's `CLAUDE.md` and `AGENTS.md`; [those of the directories above it are left out](#instruction-files-above-the-worktree). |
| The CLI's own tools | `--tools` names the ones a Worker is offered, in a change step and a text step alike: `Bash`, `Read`, `Edit`, `Write`, `Skill` and `Task`, the subagent tool, whose calls show as `Agent`. The CLI adds `StructuredOutput` for the report. No other tool is offered, one that a later CLI adds included: none that searches the web, asks the operator, schedules a run or publishes. This limits tools, not commands: what a command may reach is in the other rows. |
| Programs that the repository's `.claude/settings.json` names, with the sandbox on | Hooks, the `apiKeyHelper` and `env` are taken back by the settings of the run. A repository that brings or enables a plugin is refused: [Project settings](#project-settings). |
| Push, stash, GitHub CLI | Denied by rule; `GIT_SSH_COMMAND` refuses. |
| Environment | `PATH`, `HOME`, `LANG`, `LC_ALL`, `TZ`, System's commit identity, and `GIT_CONFIG_COUNT` with `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>`, by which the Worker's own git [flushes what it stores to the disk](../git/README.md#what-is-flushed-to-the-disk). Nothing else of the Host's. |
| An Account's token and directory | The CLI gets `CLAUDE_CODE_OAUTH_TOKEN` and `CLAUDE_CONFIG_DIR`. Its commands get `CLAUDE_CONFIG_DIR`, which only names the directory, and not the token: `CLAUDE_ENV_FILE` names a file in the Attempt directory that unsets it before each command. The Read and Edit tools are refused the directory, and with the sandbox on so are commands. With the sandbox off a command can still read the credentials file, so this keeps the token out of a stray `env`, no more. `HOME` is the same on every Account, the operator's or, with the sandbox on, `commandHome`, so a command finds the same toolchain. |

### The logins that are hidden

With `sandbox: true` the `claude-code` and the `codex` row hide one list of logins, on Linux and on macOS (`loginPaths` in
`src/index.ts`). [The `antigravity` row](#the-antigravity-row) always hides it:

- the login directory of every Account that either row lists;
- the operator's own `~/.claude/.credentials.json`, `~/.codex/auth.json` and
  `~/.gemini/antigravity-cli/antigravity-oauth-token`;
- `~/.ssh`, and `~/.config/gh`, the directory of the GitHub command line.

Each is hidden by its real path. The Read and Edit tools of Claude Code are refused it by its path as written too (`loginNames`), and so are
its commands on macOS. With the sandbox off the tools are refused the directory of the Attempt's own Account by both. One that is not there is no obstacle.
Where it is a link that leads to nothing, both rows name the place it leads to: with a denied link no command starts. Any other
login, also that of the GitHub command line where `GH_CONFIG_DIR` or `XDG_CONFIG_HOME` puts it elsewhere, goes in [`denyRead`](#paths-of-your-own-denyread).
A login that is hidden as a single file, and not as a directory, is hidden as the file that was there when the command started: what a program puts in its place later is not covered.

The login directory of an Account joins the list, and is made where it is not there, only when its row is accepted: each
turn that starts from then on hides it. A config that is refused, for whatever reason, leaves no directory that it made and leaves the list as it was.
So a login that only a refused config names, outside the Host home, is not hidden until the row that lists it is accepted.

**None of these logins may lie in a path that commands may write** (`allowWrite`, `commandHome`), on Linux or on macOS: a
command could rename a directory around it, and the next command would read the login under the new name. Neither row checks
this. For `denyRead` the Codex row does. The Codex row also refuses an entry of `denyRead` with a character that its CLI
[reads as a pattern](#paths-of-your-own-denyread); a login path has no such check, so keep those characters out of it.

### The git directory of the repository

On Linux, with the sandbox on, the [process namespace](#the-process-namespace) of an Attempt that has a repository mounts the git
directory of that repository read-only (`gitMounts` in `src/index.ts`), for the `claude-code` and the `codex` row alike. It
is read-only as a whole, so a command can neither change a part of it nor make one that is not there: `refs`, `HEAD`,
`packed-refs`, `config`, `config.worktree`, `hooks`, `info`, `commondir` and the worktrees of other Attempts. The CLI makes its own sandbox inside, and what it opens for
writing stays read-only.

- **Open are**, for the commands of Claude Code, `objects`, `lfs` and the worktree's own directory in `worktrees`, without its `commondir` and `gitdir`, so
  `git add` and `git commit` work in the worktree. The permission profile of Codex opens no part of the git directory to its commands. A branch, a tag, a stash or another worktree cannot be made.
- **A git directory in a path that the `codex` row hides**, such as the Host home, is mounted once more, read-only, as `system-git` in the
  Attempt's temporary directory, and over the worktree's file `.git` a file that leads there (`hiddenGitMounts` in `src/codex.ts`). So git
  can read in the worktree, and what lies beside the git directory stays hidden. This is not done for a git directory that is itself a hidden path, or that
  holds one or, when the turn starts, a program's socket, nor on macOS, which has no mounts. Nor is it done for one that, when the turn starts, names a place
  outside it by a relative path, which would lead to where commands may write: any relative `include.path` or `includeIf.<condition>.path` in its `config` or `config.worktree`, a
  relative line in `objects/info/alternates`, or such a link directly in it or in its `hooks`, `objects`, `objects/info` or `objects/pack`; nor for one where these cannot be
  read (`leadsOut`). Git then stays hidden there. **Known limit**: a hook whose own text goes to such a place is not noticed. **Known limit**: a command can connect to a socket
  that a program makes in the git directory during the turn, as git's fsmonitor daemon does, or that it bound by a relative name.
- `lfs` is where Git LFS keeps its files. When it is not there it is made before the CLI starts, for a repository whose configuration,
  or the operator's, names the filter `lfs`. Another filter that writes in the git directory fails, and so does Git LFS with
  an `lfs.storage` elsewhere that commands may not write.
- **Known limit**: a cherry-pick or a rebase that was resolved and committed can still show as in progress in `git status`,
  because git cannot remove what marks it while `packed-refs` cannot be locked. The commit is made, and the capture takes it.
- It holds for the CLI itself too, which is not in its own sandbox.
- **It needs git 2.31 or later.** With an older one, which cannot say where the git directory is, the Attempt fails before the
  CLI starts and the reason names the version.
- **Known limit**: it guards the git directory and not the directories above it. Keep the repository out of every directory that
  commands may write: a path of `allowWrite`, the `commandHome` and `/tmp`.

### Project settings

The CLI loads the repository's `.claude/settings.json`, because without it a Worker has neither the repository's skills nor
its `CLAUDE.md`. With the sandbox on, the settings of the run,
which win over it, take back what the CLI would run itself, outside the sandbox (`withoutPrograms` in `src/claude-code.ts`):

- `disableAllHooks: true`, so **no hook of the repository runs in a sandboxed Worker**;
- an empty `apiKeyHelper`;
- each variable that its `env` names gets the value it has without that file, or an empty one, because the CLI takes `env` for its
  own environment. `CLAUDE_CODE_OAUTH_TOKEN` always gets an empty one: commands can read the settings of the run.

A file that is not JSON, has an `env` that is no object, is larger than 1 MiB or is no regular file, fails the Attempt before the CLI starts, because the CLI may still read something in it.

**A repository that brings or enables a Claude Code plugin is refused**: with the sandbox on the Attempt fails before the CLI starts, and the
reason says what was found and where. No setting turns this off. Refused are, as the worktree is when the turn starts:

- anything at `.claude-plugin/plugin.json` in a directory of `.claude/skills` (`refusePlugins`), the directories directly in it and not those further down;
- in `.claude/settings.json`, an `enabledPlugins` with a value other than `false`, and an `extraKnownMarketplaces` that is not empty;
  either key is refused too when its value is no object or list, `null` and `false` included;
- an entry of `.claude/skills` that is listed and not found under its name, as one whose name is not valid UTF-8;
- a place on the way to a plugin file that cannot be read, is no regular file or directory, or is a link. Only `.claude` and the
  entries of `.claude/skills` may be links: they are followed, and refused where they lead to nothing. A `.claude/skills` that is itself a link is refused, whatever it leads to.

Any other skill without a plugin file reaches the Worker.

Hooks, the `apiKeyHelper` and `env` were tried [with the real CLI](#seen-with-the-real-cli). Tried with the real command line too: the
settings and arguments of the row also keep the helpers for AWS, Google Cloud and a proxy (by `env`) and the MCP servers of
`.mcp.json`, of agents and of plugins (by `--strict-mcp-config`) from running. A key that is named nowhere here was not tried.
Which version of the command line that second trial used, and on which day, was not recorded.
With the sandbox off nothing is taken back or refused: a command has the operator's access anyway.

### Instruction files above the worktree

The CLI also looks for instruction files in the directories above the one it starts in. With the sandbox on or off, the settings of the run
name those in `claudeMdExcludes` (`instructionsAbove` in `src/claude-code.ts`), for a change step, a text step and a
[quota reading](#quota-readings), on the machine where the CLI runs. Named are `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.claude/CLAUDE.md`
and everything in `.claude/rules`, in each directory above the working directory up to `/`: by its real path, by the path
through `root` as written, and by the place that the file or `.claude/rules` leads to when it is a link. No file inside the worktree is meant.

- A character of a path that a pattern may read otherwise, such as `*` or `[`, is written as `?`, which stands for any one character.
- **A `root` inside the `.claude/rules` of a directory above is refused**: the CLI would read the worktree's Markdown files as rules of that
  directory. The Attempt fails before the CLI starts and the reason says to set `root` elsewhere; a quota reading gives nothing and says it on the Host's stderr.
- Tried by hand with Claude Code 2.1.358: with `?` in place of `[` and `]` the files are left out, and a linked file or directory
  inside a `.claude/rules` above is not read at all, with or without the patterns. The settings do not name where such a link leads.
- Not tried with the real CLI: the `?` in place of any other character, and the settings of a quota reading, which are on its command line.

### Paths of your own: `denyRead`

`denyRead` of the `claude-code` and the `codex` row lists the operator's own directories and files that a Worker may not
read: absolute paths, `[]` by default. Each is meant as one path, not a pattern, and a directory is hidden with all that is in it, but for one thing: on
Linux the commands of Codex can still read [the git directory of the Attempt's own repository](#the-git-directory-of-the-repository) where that lies in it.
The `claude-code` row passes an entry on as written and checks none: name the real path, and keep `*`, `?`, `[`, `]`, `{` and `}`
out of it, which its CLI may read as a pattern.

| Row | Sandbox off | `sandbox: true` |
| --- | --- | --- |
| `claude-code` | Refused to the Read and Edit tools. **Hides nothing from commands** | Hidden from commands too |
| `codex` | **Hides nothing**: the field has no effect | Hidden from commands |

An entry may lie in another one or hold the Host home or the login, may hold sockets, and may on the `codex` row be a symlink: that row
hides the place it leads to. One that does not exist is no obstacle. A path of `allowWrite`, or the `commandHome`, inside an
entry stays open, on the `claude-code` row [with limits](#a-commandhome-in-the-host-home). The CLI itself is outside the sandbox and still reads its login.

An Attempt fails before the CLI starts when an entry, its symlinks resolved and with or without a final `/`, holds its worktree, on the `codex` row only with the sandbox on: set
`root` elsewhere. With the sandbox on, the Codex row also refuses, with a reason that names the entry and what to change:

- an entry that is a path of `allowWrite` or the `commandHome`, or lies in one. A command could rename a directory around
  it, and the next command would read the entry under the new name. The same holds for each symlink on the way to the entry,
  which a command could point elsewhere;
- an entry whose path, its symlinks resolved, has one of `*?[]{}\`: the CLI reads it as a pattern, so `notes[1]` hides
  `notes1` and leaves the file `notes[1]` open. Name the directory it is in.

With the sandbox on, the Codex row is refused when it starts, with a reason that names both, when the CLI's own program, its
symlinks resolved, lies in any path that is hidden: an entry, a Host home, [a login](#the-logins-that-are-hidden), `/tmp` or a
[directory of the machine's sockets](#sockets-in-the-sandbox) that is always hidden. The CLI starts itself again inside the
sandbox of each command, so no command would start: seen with bubblewrap on Linux. The row is refused on macOS too, where this is
untried. Of the logins, the start looks at those listed so far: a login directory that a row lists later is hidden too, but
the program is not looked for in it, and a turn does not look again. The standalone installer puts it in `~/.codex/packages`: with `~/.codex` in
the list, or as the `home` of an Account, install the CLI elsewhere, or name what is beside `packages` instead, such as
`~/.codex/auth.json`. **Known limit**: where `command` is a script that starts a program elsewhere, as an npm install is, a
hidden path that holds only that program is not refused, and no command starts.

While a Codex row with its sandbox on serves, a config of the `claude-code` row that adds a login directory which holds that program is
refused too, with a reason that names both. So either order of the two rows refuses the pair. To move the program and put a login in its old place, change
the `codex` row first. A turn does not look again: a program that is moved into a hidden path while the row serves is not noticed.

An entry that goes during a turn can fail a command, as a [directory of a socket](#sockets-in-the-sandbox) can.

### A `commandHome` in the Host home

On Linux the `commandHome` of the `claude-code` and of the `codex` row, also that of an entry of [`machines`](#where-an-attempt-runs), may be a directory in
the Host home, such as `~/.system/workers`, or in a directory that `denyRead` names. Commands can write there. The rest of the Host home stays
hidden from them, and the Read and Edit tools of Claude Code stay refused it.

**Name a directory that nothing else uses**, because commands can write all of it: not `projects/` or `releases/`, for example. Do not
put it in `accounts/`, or in any other place where it would hold [a login](#the-logins-that-are-hidden).

- **Claude Code**: its sandbox makes the path of each `Edit` rule read-only for commands, and all that is in it, whatever `allowWrite` says. On
  Linux it skips a rule that is a glob, and its tools apply one. So a hidden path that holds the `commandHome` is refused to the Edit
  and Write tools as `Edit(//<path>/*)` and `Edit(//<path>/*/**)`, which also match what is made there later, and every other
  path as it is written (`editRules` in `src/claude-code.ts`). The `Read` rules are the usual ones.
- These tools are refused the `commandHome` too, as all that is in the Host home. Only commands use it.
- A `commandHome` that is itself an entry of `denyRead` stays closed.
- **A path of `allowWrite` in a hidden path** is open to commands too where each hidden path around it holds the `commandHome`: no
  rule makes it read-only. The `Edit` rule of a hidden path around it that does not hold the `commandHome` stays as written, and by
  the text below makes it read-only for commands.
- **Not on macOS** for Claude Code: its sandbox takes globs there, so the rules stay as written. Keep the directory outside
  the Host home and every path of `denyRead`.
- What the rules rest on is text in the program file of Claude Code 2.1.358, read on 2026-12-28: `denyWrite` is "Merged with paths from
  Edit(...) deny permission rules", "Glob patterns in Edit/Read rules and in sandbox.filesystem.denyWrite may be ignored by the
  sandbox" on Linux and WSL, and "Skipping glob write pattern on Linux". By the same text a `Read` rule refuses the Edit and
  Write tools as well: "File is covered by a Read deny rule in your permission settings and cannot be written".
- **Seen with the real CLIs** on Linux, 2026-12-28, with `workers` in the Host home of a scratch Host as the `commandHome`:
  - Claude Code 2.1.358, with `sandbox: true`, `allowLocalSockets: true` and `allowWrite: [/var/tmp]`: its commands wrote in
    `$HOME`, and `pnpm install --frozen-lockfile --offline` from the store there and the typecheck ended with 0. `ls -A $HOME/..` showed only `workers`, and the settings file beside it could not be opened. A `touch` beside it
    reported no error and left no file in the real Host home.
  - Its Write tool was refused a new file in the Host home, one in a new directory there and one in `accounts/`, and its Read and Edit
    tools a file that was there, each with "File is in a directory that is denied by your permission settings."
  - In the sandbox of Codex CLI 0.171.0 alone, with the arguments of the row (`codex sandbox`, no turn of a model), the same writes, install and
    typecheck worked, and the rest of the Host home could not be opened.
- **Not shown with a real CLI**: that the `Edit` globs refuse the tools without the `Read` rules beside them; a path of `allowWrite` in the
  Host home; a `commandHome` in a directory that only `denyRead` names, or on another machine.

### The process namespace

The CLI of an Attempt, and so every command its Worker runs, is in a process
namespace of its own, whatever the `sandbox` setting. bubblewrap makes it
(`inNamespace` in `work/src/processes.ts`), and the [Check](../verification/README.md#what-a-run-does),
the commands of a case and `muse-cli` get theirs the same way. A command in it sees and signals only the processes of its own
Attempt: `ps`, `pkill` and `kill` find none of another Attempt, of a Check or of the
Host.

- It separates processes and nothing else. **It is no file or network containment**:
  the files, the network, the environment and the user are the same, and so are the
  sockets under `/run`. With the sandbox off a command can still reach the serving Host, or
  a service that acts for it, through a socket.
- What a command leaves running ends with it: the kernel kills the namespace when its
  first process, a shell that waits for the command, ends.
- The machine sees every process inside, with its Attempt mark, so a cancel, the time
  limit and the [settlement](#settlement-after-a-restart) work from outside. On a
  cancel the command gets TERM and its grace. Inside, a process has another ID than
  outside.
- Process IDs start again in each namespace, so they repeat across Attempts and Checks:
  two commands can both see 2 as `$$`. A tool that names a file or a socket in a shared
  `/tmp` by its process ID can meet that of another Attempt or Check that runs at the
  same time. `mktemp` and `mkdtemp` make names that do not repeat.
- No new privileges can be gained inside: `sudo` and other setuid programs do not
  work, and files of other users show the owner `nobody`.
- A CLI that is missing ends the Attempt with exit status 127 and `not found`; one
  ended by a signal has the exit status 128 and the signal's number. How a Check and a
  command of a case say it: [verification](../verification/README.md#what-a-run-does).
- `systemd-run --user --scope` fails inside: the service manager reads the process
  ID as one of the machine ("Process 2 is a kernel thread, refusing") and could take
  another process for it. The DSH subprocess service of a Host started inside then
  falls back to process groups, as the tests do in a Check. Neither a Worker nor a
  Check is given `XDG_RUNTIME_DIR`, without which the user's service manager is not
  found.
- Where the namespace cannot be made, the Host does not start and says why
  ([setup guide](../../docs/operations/setup.md#when-something-fails)). If it stops
  working later, the Attempt fails; nothing runs without it. A Check and a command of a
  case try a namespace first, because the exit status of bubblewrap itself would read as
  theirs ([verification](../verification/README.md#what-a-run-does)).

What the serving Host starts outside a namespace:

- bubblewrap itself, which stays the parent of each namespace.
- Its own `git` calls, and whatever the configuration of the repository or of the
  operator makes them run. Hooks, signing and `fsmonitor` are turned off ([and what cannot be](../git/README.md#hooks-and-signing)). **Filter
  drivers are not**: a `filter.<name>.clean`, `smudge` or `process` runs when the Host
  checks a commit out or captures what a Worker left. It is the driver that the configuration of the repository or of the operator names,
  never one of a [nested repository or of the worktree's git directory](#what-a-capture-takes); the files of the worktree choose
  only which of those applies. **A driver whose command is a path in the repository runs the file as the Worker left
  it**: name a program outside the repository. A fetch or push also runs the
  credential helper and ssh command configured for it. So a program that a command in
  an Attempt names in the repository's configuration, which it can write with the
  sandbox off, runs outside the namespace.
- `gh`, for pull requests.
- `ssh`, for [Checks](../verification/README.md#checks-on-other-machines) and [Attempts](#an-attempt-on-another-machine) on other machines, and `node --version` for the first.
- The page of the [`ui` row](../ui/README.md), with `tailscale serve` where the row
  has `serve`, and on macOS `caffeinate`, which keeps the machine awake.
- On macOS `launchctl`, `ps`, `perl` and `sysctl`, which start, list and end [the jobs](#in-place-of-the-namespace-on-macos).
- `systemd-analyze`, which reads the calendar of a Schedule.
- `chmod`, before a checkout of a Check is removed.
- `rm`, which removes [the directories of an Attempt](#when-a-directory-cannot-be-removed).
- The `systemd-run` and `systemctl` calls of the DSH subprocess service.
- The Codex quota reading (`codex app-server`), which runs no command of a Worker.

The commands an operator runs, such as `system update` with its `git`, `pnpm` and
`systemctl`, are outside too.

Each start costs about 60 ms (bubblewrap 0.4.0, Linux 5.4).

### In place of the namespace on macOS

macOS has no process namespace. There `inNamespace` runs each command in a launchd
job of its own (`work/src/macos.ts`, `work/bin/macos-namespace.ts`). The kernel puts
all that a job starts in one coalition, which a process cannot leave by a fork, a
session or an emptied environment.

- The caller starts the outside part. It makes a private directory in `/tmp`, starts
  the job in the domain `user/<uid>`, and hands the inside part the command, its
  directory and its environment over a Unix socket. The environment is in no file, no
  property list and no argument list. The streams have a socket each.
- The inside part runs the command under `sandbox-exec`, with a profile that lets it
  signal its own children and nothing else. The caller names the profile (`Profile` in
  `work/src/processes.ts`): `signals`, this one, is the default, and `none` starts the
  command without `sandbox-exec`, for a CLI with [its own sandbox on](#the-sandbox-on-macos). `{ rules }` adds the caller's
  own rules to those of `signals`, for a [contained Check](../verification/README.md#the-containment-on-macos).
  **A command sees every process of the machine**,
  so process IDs do not repeat there.
- **A command can read the environment of the Host user's other processes** (`ps -E`, or
  `sysctl` `kern.procargs2`, which no rule of a `sandbox-exec` profile stops):
  the Host's, and those of other Attempts and Checks, with any login or token in them. On
  Linux it sees only the processes of its own namespace.
- When the command ends, the inside part kills what is left in the coalition and looks
  again until only itself is there. Then the exit status goes out, with the same numbers
  as on Linux. The outside part removes the job and the directory. A look at the
  coalition that fails (`ps` or `perl` fails, or takes over 30 s) is repeated after a second.
  The third that fails, after at most 92 s of failed looks, gives the command up: the outside
  part looks once more, and the run ends with 125, without the rest of the output, which a
  process that is left may hold open.
- TERM, INT and HUP to the outside part reach the command's process group, which has its
  grace. When either part is killed, the other ends the command and removes the job.
  After a KILL of the outside part that takes a moment longer than the end of its group.
  The directory and the job are made and removed by a shell in a session of its own, which
  goes on when the outside part is killed meanwhile.
  The [settlement](#settlement-after-a-restart) sends TERM to all of the coalition: the
  inside part then waits for the command, which has the same grace as on Linux.
- With `--die-with-parent` the outside part gets the process ID of its caller, and ends
  the command without a grace when its parent is another process, from its start on.
- A signal that comes before the command has started ends the run with 128 and its number,
  and the command does not run.
- `namespaces/` in the Host home holds a record of each running job of an Attempt: its
  label, its directory, its coalition and the boot session. The
  [settlement](#settlement-after-a-restart) ends the coalitions recorded for the
  Attempt and what still has its mark, removes the jobs, and answers false when `ps`,
  `perl`, `sysctl` or `launchctl` fails. A record from before a restart of the machine
  is dropped, because the number of its coalition means nothing any more. One that cannot
  be read makes the answer false too, so the Attempt holds its Slot: the Host names the file
  on its stderr, once for each file while it runs.

Known limits there:

- The coalition of a process is read with a system call Apple does not document, by
  `/usr/bin/perl`. Where it fails, the answer is that the processes cannot be listed,
  never that there are none, and a Host that cannot use it does not start.
- System Integrity Protection hides the environment of Apple's own programs, so the mark
  of a `/bin/sleep` is not found. Its coalition is.
- **What the Host starts [outside a job](#the-process-namespace) for an Attempt or a Check has no such coalition**: its `git`, `rm` and
  `chmod`, a filter that git runs, and a hook where [git still runs one](../git/README.md#hooks-and-signing). One of these that is Apple's
  own program, or the `/bin/sh` that git runs a filter or a hook in, is not found when it is left behind, and the settlement can confirm
  the Attempt while it still runs.
- What another service starts for a command, such as a launchd job the command itself
  makes, is in another coalition and does not end with it.

### The sandbox on macOS

`sandbox: true` turns on the CLI's own sandbox there too, which is Seatbelt. macOS starts no
sandbox inside another, so the CLI itself runs in its job without `sandbox-exec`, and its
sandbox is what keeps a command from signalling a process outside.

**No login is in an environment**, because every command of the user can read it there,
sandboxed or not.

- **Claude Code**: `tokenRef` is refused and named. The CLI signs in with `.credentials.json` in the
  Account's `configDir`, made there by the operator
  ([how](../../docs/operations/setup.md#a-claude-code-account-for-the-sandbox-on-macos)). Without that file
  the Account is `signed-out` before the CLI starts. The CLI puts a login in the Keychain where it
  can and in the file where the Keychain refuses, as over SSH
  ([authentication](https://code.claude.com/docs/en/authentication)); a login in the Keychain does not count,
  because no setting here hides it. The same holds for a row without Accounts, on the operator's own login.
- **Codex**: the login is `auth.json` in `home`, as on Linux.

What the settings of each CLI deny its commands:

| | Claude Code | Codex |
| --- | --- | --- |
| Reads | The Host homes, [every login](#the-logins-that-are-hidden) and `denyRead`, each as written and by its real path | The same homes and logins, `denyRead` and `/tmp`, by their real paths |
| Writes | All but the worktree, `allowWrite`, `commandHome`, the Attempt's temporary directory and the git directory of the repository. Of that, `refs`, `HEAD`, `packed-refs`, `config`, `config.worktree`, `hooks` and `info` are denied where they are there. `/private/tmp/claude-<uid>`, which all sessions share, is always denied | All but the worktree, `allowWrite`, `commandHome` and a `TMPDIR` of the Attempt |
| Network | All but `allowedDomains` | All |
| Sockets | Unix sockets and listening on a loopback port | All |

- `allowLocalSockets` is refused with the sandbox on: a command has no network of its own there, so its
  sockets would be the machine's. The tests of this repository, which need them, do not pass inside.
- `allowNestedNamespaces` is refused with the sandbox on: there are no namespaces. `/run` is not named.
- `commandHome` holds as on Linux, but for Claude Code not [in the Host home or in a path of `denyRead`](#a-commandhome-in-the-host-home).
- **The path of the CLI's own temporary directory has at most 40 bytes**, worked out from the [44 of
  Linux](#temporary-directories) and a socket path that is 4 bytes shorter; the one of 36 bytes under `/tmp/sw` worked. `/private` counts. The
  default `root`, under `/var/folders`, is too long for Claude Code: set a short one of your own, such as `/Users/me/.sw`. Keep that of `codex` out of
  `/tmp`, which is hidden from its commands.

**What it does not hide**: every process of the machine and its environment, so a token that another program of the
user has there, or a Check or a row with the sandbox off, can be read; most of the disk, as on Linux; and the
Keychain, of which it is not known what a command can ask. **The git directory is guarded less than on Linux**: macOS has no
[mounts](#the-git-directory-of-the-repository), so a part that is not named above, or was not there when the Attempt began,
can be written by a command of Claude Code. Work only on repositories you trust. The programs that the row of Claude Code
takes back from the repository's own `.claude/settings.json` are [those of Linux](#project-settings).

- **`mktemp` without a template ignores `TMPDIR` on macOS** and takes a directory under `/var/folders`: refused in the
  sandbox of Claude Code. A script writes `mktemp "$TMPDIR/x.XXXXXX"`.
- `ps` is refused in both sandboxes. A command of Claude Code can commit; one of Codex cannot, as `.git` is read-only.

**Not yet run on a Mac with a real login.** On GitHub's macOS 15 and 26, 2026-12-23, with made-up logins, a command
read no login file, also through a symlink, wrote only where the table says, reached no network but an allowed domain of Claude
Code, and could not signal the Host: for Claude Code 2.1.357 in a turn
whose model was a stand-in, and for the commands of Codex 0.180.0 through `codex sandbox` with the row's own arguments. Both
sandboxes, tried without the rows, also refused `launchctl submit`.

### Sockets in the sandbox

A socket is a way out of a sandbox that only guards the disk: who can connect to
`/run/docker.sock` can start a container that writes anywhere, and the sockets of the Host,
the session bus, `tmux`, an editor or an ssh agent run commands or sign for the operator.

- **By default a command of Claude Code gets no Unix socket at all**: the CLI's filter refuses to create
  one, and the settings of the run say so explicitly. The Codex row [needs `allowLocalSockets`](#the-codex-row) with the sandbox on.
- **`allowLocalSockets` opens all of them**, because on Linux neither CLI can tell one path
  from another. So the directories that hold the machine's sockets are hidden: `/run` (Docker,
  `/run/user`), `~/.docker/run`, `~/.docker/desktop`, the Host homes and `/tmp`. Whole
  directories, because bubblewrap before 0.5.0 cannot mount over a socket: denying
  `/run/docker.sock` itself makes every command fail.
- In the hidden `/tmp` a Claude Code Worker keeps its worktree, the [temporary directory](#temporary-directories)
  of the Attempt and the socket of the CLI's own proxy (`claude-http-*.sock`), without which
  `allowedDomains` reaches nothing. A Codex Worker keeps its worktree and a `TMPDIR` of the Attempt.
- The directory of any other socket that a program holds and the operator may open is hidden whole
  too, unless commands may write it. **That can be a repository's git directory**: git's fsmonitor
  daemon keeps its socket there, and `git` in the worktree needs that directory. Stop the daemon
  (`git fsmonitor--daemon stop`) in a repository whose Works run with `allowLocalSockets`. A socket
  directly in the home, or in a directory above it, fails the Attempt instead.
- The directories of these other sockets are listed once, when the turn starts. One that is already gone then is not named, and
  one made later is not hidden.
- **Known limit of Codex: a listed directory that goes during the turn can fail a command.** For each command the CLI looks
  which denied directories exist, and bubblewrap then covers those. One that goes between the two cannot be covered, because
  the place above it is read-only, so that command does not start. A command that starts after the directory is gone does
  ([seen](#seen-with-the-real-cli-1)). The operator sees `bwrap: Can't mkdir <path>: Read-only file system` as the output of the
  command, not a failure of the row; the Worker may run the command again, or end blocked or with a criterion unmet. The row
  does not open the directory instead.
- The Codex row names a hidden directory by its resolved path, and leaves out one that lies inside another hidden one,
  such as a login inside the Host home, because Codex starts no command with both
  ([seen](#seen-with-the-real-cli-1)). Where `allowWrite` or `commandHome` opens a directory between the two, the inner
  one is named and stays hidden. **Known limit**: with one more writable directory around the outer hidden one, no command starts.
  A path that is itself hidden stays hidden when `allowWrite` or `commandHome` names it too.
- `allowNestedNamespaces` does not uncover what is hidden: in a user namespace of its own a command
  could not unmount, rebind or remount any of it (tried with the library named below). Claude Code's documentation
  still says to rely on no restriction against a malicious command once it is on.

On Linux, a command of Claude Code with neither field set is refused every Unix socket ("Operation not permitted") and every
bubblewrap of its own ("No permissions to creating new namespace"), and may listen on a loopback port of its own. A command
of Codex, with the `allowLocalSockets` it needs, may use Unix sockets and loopback ports, and no rule refuses it bubblewrap.
Found on 2026-12-22 in runs of Claude Code's sandbox library (`@anthropic-ai/sandbox-runtime` 0.0.84) and in the
[source of Codex 0.171.0](https://github.com/openai/codex/tree/rust-v0.171.0/codex-rs/linux-sandbox), not with the CLIs.

### Work on this repository in the sandbox

The tests of this repository listen on Unix sockets and loopback ports, start bubblewrap, write
`/var/tmp` (`verification`) and, where the Check runner has its own sandbox off, write in `HOME`.
The [setup guide](../../docs/operations/setup.md#turn-the-sandbox-on-or-off) has the config that opens that.

Make the home that `commandHome` names once, under your own home and not
under `/var/tmp`, where a test of `verification` finds it unhidden. On Linux it may also lie
[in the Host home](#a-commandhome-in-the-host-home); put its path for `~/system-worker` below. Name a package store in it,
and fill it, with the pinned pnpm, by one install in a checkout of this repository that has no
`node_modules`:

```sh
mkdir -p -m 700 ~/system-worker ~/system-worker/.config/pnpm
echo "storeDir: $HOME/system-worker/store" > ~/system-worker/.config/pnpm/config.yaml
HOME=$HOME/system-worker corepack pnpm install --frozen-lockfile
```

- **The store must be named.** pnpm cannot hard link from a store on another mount, which every
  writable path of the sandbox is, and then ignores the default one and downloads. A read-only
  store fails the same way.
- A package that is not in the store needs `allowedDomains: [registry.npmjs.org]` (Claude Code
  only), or that you make the home anew, as step 2 of the
  [setup guide](../../docs/operations/setup.md#turn-the-sandbox-on-or-off) says.
- **A changed lockfile needs the registry even when every package is in the store.** pnpm checks a
  lockfile it has not verified yet against the registry, and remembers those it has in
  `.cache/pnpm/lockfile-verified.jsonl` of the command home. Without the registry
  the install fails after minutes with `ERR_PNPM_META_FETCH_FAIL`.
  So a Claude Code row for a repository whose lockfile can change needs that domain too. A Codex row has
  no such field: after each change of the lockfile, make the home
  anew by that same step, with the new lockfile: never install again in a home that Workers have written.
- The home is shared by the Attempts and the Accounts of the rows that name it: what one Worker
  leaves there, such as a changed package, runs in the next one's sandbox. Use it for nothing else.

**The whole suite does not pass in the Codex sandbox**: with a `root` in `/tmp` a store cannot sync its hidden parent
directory, and with one in `/var/tmp` most of the tests that fail have a path too long for a socket. In that of Claude Code it passed.

Turns on a scratch Host with `sandbox`, `allowLocalSockets` and `commandHome` set, 2026-12-23, installed the packages and passed the typecheck and the tests named in
their Task: `development` with Codex CLI 0.171.0, and `development`, `review` and `investigate` with Claude Code 2.1.354.
**Not tried with a real CLI**: a `review` or an `investigate` turn of Codex. Its sandbox arguments do not depend on the step.

#### Temporary directories

Every Claude Code session of a user keeps scratch files and scripts in `/tmp/claude-<uid>`, so a
command that can write there could change a script that a session outside any sandbox runs next.
With the sandbox on, the row gives the CLI a temporary directory of the Attempt in
`CLAUDE_CODE_TMPDIR`. The CLI makes `claude-<uid>` in it, keeps its own files there and names that
to each command as `TMPDIR`.

- **The path of the CLI's own directory, `<CLAUDE_CODE_TMPDIR>/claude-<uid>`, has at most 44 bytes**
  (measured with 2.1.354). With a longer one the CLI gives a command the shared directory, and only its debug log
  says so. A sandboxed Attempt whose path would be
  longer therefore fails before the CLI starts, and its reason names the path, its length and how
  long `root` may be on this machine.
- **It is `<root>/<name>`, beside the Attempt's directory**, because an Attempt ID such as
  `w-b7d3cb2fdd308934.implement.1` has 30 bytes by itself. In `root` it is on the disk the operator
  chose for Attempts, under a directory only this user may write, and one setting shortens it. The
  name has 9 characters, so `root`, its symlinks resolved, can have 26 bytes less one for each digit
  of the user ID: 22 for one of 4 digits, and 20, the length of the default `/tmp/system-attempts`,
  for one of 6. With a longer user ID, or a `TMPDIR` of the Host that is longer than `/tmp`, the
  default can be too long: set `root` there.
- The row makes it with mode 0700 just before the CLI starts, fails the Attempt when anything has
  that name already, a link too, and removes it when the turn ends, however it ends. One that
  cannot be removed [costs the turn nothing](#when-a-directory-cannot-be-removed).
- What a Host that died leaves of either is removed by the [settlement](#settlement-after-a-restart),
  with the exceptions that it names. The name is the start of the SHA-256 of the Attempt ID, so `printf %s <Attempt ID> | sha256sum | cut -c1-9`
  finds it.
- With `allowLocalSockets`, `/tmp` is hidden and the shared directory with it. `denyWrite` names the
  shared directory where a command could still reach it: without `allowLocalSockets`, where `/tmp`
  stays in view, and where a path of `allowWrite` or the `commandHome` holds it or lies in it. The
  row then makes the directory when it is not there, because one that another session makes during
  the Attempt would be open. Where it is a symlink or no directory it is not named: the CLI skips a
  writable path that is a symlink. **A shared directory that is a link into a writable path stays
  writable**, through the place it leads to.
- With `allowLocalSockets`, an `allowWrite` that holds the shared directory, such as `/tmp`, opens it
  for reading: `denyWrite` takes back the writing only.
- An Attempt whose `root` is inside the shared directory fails and says so.

**What stays reachable.** Reading most of the disk, other projects included ([Known
limits](#known-limits)), and without `allowLocalSockets` the [shared directory](#temporary-directories)
of the Claude Code sessions; writing `/var/tmp` and the command home; a socket anywhere that is not
hidden and that the operator may open, so name its directory in [`denyRead`](#paths-of-your-own-denyread);
a socket created after the row scans the machine's sockets, one bound to a relative path, which does
not say where it is, or one with a line break in its path, which the scan cannot read, can also
escape that scan. The CLI itself
and its Read and Edit tools are not in the sandbox.

### Seen with the real CLI

Claude Code 2.1.353 and 2.1.354, 2026-12-19 to 2026-12-24, the sandbox on where nothing else is said:

- Compound Bash commands were refused without `--allowedTools Bash`, so the row passes it.
- A denied path: the Read tool and a plain `cat` are refused by rule; `sh -c cat` and Node's `readFileSync` get "No such file or
  directory", because the sandbox hides it, and `ls` shows a hidden directory empty.
- With an empty `CLAUDE_CONFIG_DIR` and no token the CLI is not logged in: it does not use the operator's login.
- `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, the CLI's own switch for keeping its login
  from its commands, broke its sandbox (`bwrap: Can't create file at
  /run/docker.sock`, bubblewrap 0.4.0), so it is not used.
- With `disableAllHooks: true` in the settings of the run no hook of the project settings ran, also where those say `false`:
  tried with `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolBatch`, `Stop` and `SessionEnd`. With an empty
  `apiKeyHelper` and an empty `BASH_ENV` there, those of the project settings did not run either.
- `enabled: false`, `excludedCommands` and `allowWrite` in the project settings had no effect on the sandbox. A shell
  command in the text of a skill ran in the sandbox. A command could not write `.claude/settings.json`.
- `--restricted`, and other `--setting-sources`, leave out `CLAUDE.md`, the skills and the agents of the repository with its hooks, so
  the row uses neither.
- `denyWrite` is not used for the git directory on Linux: with it `git add` failed, also with `objects` in
  `allowWrite`, and with a `commondir` denied that is not there git failed in the worktree.
- `git commit` works, with a line on standard error about `packed-refs.lock`.
- 2.1.358 adds its own `GIT_CONFIG_` entries after those it was given (one run on Linux, 2026-12-25). Given two, `core.fsync=committed`
  and `core.fsyncMethod=batch`, a sandboxed command had `GIT_CONFIG_COUNT=4`: those two as numbers 0 and 1, and two of
  `safe.directory` as 2 and 3. `git config` read `committed` and `batch` there. The flush of an object in that sandbox was not traced.
- The list of tools in [Confinement](#confinement) binds a subagent too: seen with the sandbox off. Not tried with the sandbox
  on: what a subagent lists as its tools, and what a Worker lists as its skills and instruction files; nor that
  listing by a Worker of another model.

### Known limits

- The Attempt mark is no containment, and [some processes are not found by it](../work/README.md#slots-ownership-and-restart).
- Only what a Worker changed is pinned in the repository, not the Work's base commit. When no
  branch holds that commit, because its branch was rewritten while the Work waits or because a repair or a review
  fetched it, git may remove it; no test covers it.
- **With the sandbox off, a command the Worker runs can read and write whatever
  the operator can**, the Host home and the credentials file included. Only
  approved workspaces that hold nothing sensitive.
- With the sandbox off, a file in `node_modules` can be a hard link into pnpm's store. An edit of it in place then changes it in
  every checkout linked to that store, also in one that a Check is reading, until pnpm installs the package anew; an install
  that finds a checkout up to date does not mend it.
- **With no Account the Worker uses the operator's own Claude Code login.** `HOME`
  of the CLI is the operator's home either way. The Read and Edit tools are refused the login
  file, and the CLI process itself is never sandboxed.
- The CLI's documentation says its sandbox is not a hard security boundary. Only
  Bash commands are sandboxed; the rules for the other tools match text.
- Sandboxed commands can **read** most of the disk that is not denied: other
  projects, other Attempts' worktrees, `~/.claude`. Put secrets in
  [`denyRead`](#paths-of-your-own-denyread).
- The [objects and the files of Git LFS in the git directory](#the-git-directory-of-the-repository) stay writable for the commands
  of Claude Code, and on macOS [more of it](#the-sandbox-on-macos).
- A Codex Worker is offered a web tool and image generation; a Claude Code Worker has neither.
- With the sandbox on, the network is off unless `allowedDomains` names a domain, so
  a Worker installs packages from a registry named there or from a store it may write
  ([how](#work-on-this-repository-in-the-sandbox)).

Not verified: that the env file removes the token itself and not only a stand-in
variable, the wording of a five-hour limit (the weekly one was seen),
`allowedDomains` with a real domain in the real CLI (set in the runs of 2026-12-23, whose install passed from a
filled store: no download was seen), and [the sandbox on macOS](#the-sandbox-on-macos).

## The Codex row

`codex` registers one Worker for each Codex Account it lists, and **none when it lists
none**: it never uses the operator's own Codex login. It needs no credentials service,
because a Codex login is the file `auth.json` in a directory the CLI names by
`CODEX_HOME`. An Attempt is the same as Claude Code's: the prompt, the final-result
schemas and their reading are shared, a change is captured as one commit or a text
is returned, and usage is recorded.

Its `secrets()` reads the Account's current `auth.json` for the publication check,
returning every string value of at least 20 characters at any depth except values
under `oauth_provenance` (public constants shared by logins) and `last_refresh`
(a time), wherever those keys occur. All other keys, including unknown fields and
login and account identifiers, are counted without inspecting what their values
look like. A missing, unreadable or invalid file gives no values; it never throws.

A Codex Worker says how much of its Account's quota is used. `quota` starts
`codex app-server` with the Account's `CODEX_HOME` and the environment of an Attempt,
asks `account/rateLimits/read` (no turn is run, nothing is spent) and ends the process
once the answer is read, on abort, and after 20 s. The reading is one window for
`primary` and one for `secondary`, each only when `usedPercent` is a number from 0 to
100, named by its length: 300 minutes is `five_hour`, 10080 is `seven_day`, any other
`<n>_minutes`; `resetsAt` (Unix seconds) becomes an ISO time.

The reading also has the Account's free limit resets (`resets`), from
`rateLimitResetCredits` of the same answer; System only reads them and never uses
one. A credit is named in `known` when its `status` is `available` and its
`expiresAt` (Unix seconds) is in the future, with that time as `until`, or is null
or absent, with no `until`. The soonest to expire comes first and at most 20 are
named. A name is the `title`, else the `resetType`, else `reset`, as one line of at
most 80 characters; of a very long text only the start is looked at. `available` is `availableCount` less the listed credits that say
`available` and have expired, and never less than the number of usable credits
listed; it can be more than `known` holds, as with `credits: null`, where only the
count is known. A credit whose `expiresAt` cannot be read is not named. Without an
`availableCount` that is a whole number of at least 0 the reading has no `resets`;
nothing in these fields changes the windows.

Nothing else of the answer is kept, neither the account id nor the `credits` of
`rateLimits`. No window is `{}`, whatever the resets say; a home
without `auth.json` is `signed-out` and the CLI is not started; an error answer that
reads as signed out or out of quota is that `unavailable`, where a rate or usage limit counts
only when the error says it was met, not when it names what was asked; anything else it cannot read
(CLI missing, crash, no answer in time) is `{}`. It never throws.

```yaml
- id: codex
  name: '@system/runtime/codex'
  config:
    accounts:
      - ref: codex/1
        models: { economy: gpt-5-mini }
```

`timeoutMinutes`, `commandHome` and `maxConcurrentAttempts` are those of [the `claude-code` row](#the-row). The others:

| Field | Default | Meaning |
| --- | --- | --- |
| `command` | `codex` | The CLI. |
| `root` | `<tmpdir>/system-attempts` | Where Attempt directories go: [a directory of your own](#the-root). |
| `sandbox` | `false` | `false`: `-s danger-full-access`, so a command has the operator's own access. `true`: a permission profile, which extends `:workspace` and denies the Host homes, [every login](#the-logins-that-are-hidden), `denyRead`, `/tmp` and, but [on macOS](#the-sandbox-on-macos), the [directories of the machine's sockets](#sockets-in-the-sandbox), naming only the outermost of them. **It needs `allowLocalSockets: true`, but on macOS**: without it the row is refused and the field named. |
| `denyRead` | `[]` | Absolute paths its commands may not read, besides the Host home and [every login](#the-logins-that-are-hidden). Needs the sandbox: [Paths of your own](#paths-of-your-own-denyread). |
| `allowWrite` | `[]` | With the sandbox on: absolute paths its commands may write, besides the worktree. |
| `allowLocalSockets` | `false` | With the sandbox on: its commands may use Unix sockets, and loopback ports in a network of their own that reaches no domain. It must then be `true`, but on macOS, where it [is refused](#the-sandbox-on-macos). |
| `accounts` | `[]` | The logins, one Worker each. |

An unknown or wrong field is refused with its name. Of an Account, `capabilities`, `standby` and `quotaCeilingPercent` are those of
[Claude Code](#accounts). The others:

| Field | Default | Meaning |
| --- | --- | --- |
| `ref` | required | `codex/<number>`; listed twice is refused. |
| `home` | `accounts/<ref>` in the Host home | The login's `CODEX_HOME`; a relative path is taken from `accounts` there. Created with mode 0700 when missing. It must be writable and stay the same directory: the CLI refreshes `auth.json` and keeps other state beside it, [its sessions](#a-codex-session) too. |
| `models` | `{}` | `economy`, `standard`, `frontier`; a tier mapped is a `tier.<name>` capability. Without a tier the Worker runs `standard`, else no `-m`. |
| `maxConcurrentAttempts` | the row's value (`1` when unset) | As for Claude Code, with `CODEX_HOME` as the shared directory. A value above 1 is not yet tried: the login renews its refresh token there. This is a known limit, not a restriction enforced by the row. |

Sign in once, per Account: `CODEX_HOME=<home> codex login --device-auth`. A home with
no `auth.json` fails the Attempt as `signed-out` before the CLI is started. System
reads what is in `auth.json` only for `secrets()`, above.

One run: `codex exec --json --skip-git-repo-check --ignore-user-config
--disable apps --disable plugins [-m <model>] <sandbox> [-c skills.config=[...]] -C <worktree> --output-schema <schema.json> -o <result.json> [fork <id>] -`,
with the prompt on stdin and `workerEnv()` plus `CODEX_HOME`, `SYSTEM_ATTEMPT` and, with the sandbox on, `TMPDIR` as the environment; `<sandbox>` is `-s danger-full-access`
or, with the sandbox on, the `-c` overrides of a permission profile. The
schema and the result file are in the Attempt directory, so they are not captured. The
result is the content of the `-o` file once a turn completed; `blocked` fails the
Attempt. [Usage](#what-an-attempt-used) is `input_tokens`, `cached_input_tokens` (the cache reads) and `output_tokens` summed over every
`turn.completed` (a turn without input or output makes the total unknown), in [a fork](#a-codex-session) without what was used before; no cost is reported. A
`turn.failed` always fails the Attempt, and an `error` line only when no
`turn.completed` follows it.

#### Personal skills and Codex

The CLI offers the skills in `~/.agents/skills` whatever `CODEX_HOME` says, and keeps the operator's `HOME`, also where `commandHome`
gives its commands another. So when a turn starts, the Host looks for each `SKILL.md` under that directory, links followed, and passes one
`-c skills.config=[...]` that turns each off:

- By `{name="<name>",enabled=false}`, with the name in the head of the file. A name turns a skill off wherever it is.
- By `{path="<SKILL.md>",enabled=false}` where the name must stay offered, because a skill under `.agents/skills` or `.codex/skills` of the
  worktree has it, or where it is not known for certain: the head of the personal skill, or of any skill of the repository, gives none in
  plain words on one line, does not begin the file (a byte order mark is enough) or does not end in its first 4 KiB. Behind a link both the
  path under `~/.agents/skills` and the place it leads to are given.

A name that [System's own text](../work/README.md#what-system-gives-every-worker) also has needs no such care: that is in the prompt and no
skill the CLI offers. Without a personal skill nothing is passed. **Known limits**: a skill more than six directories down, or beyond the
first 2000 directories and links, is not looked for: the nearest count first, and a link counts whatever it leads to. How deep the CLI looks
was not tried. A stop of the Host and the [time limit](#the-attempt) end the Attempt also while the look waits for a file system that does
not answer, but nothing ends the read itself: until it returns it holds one of the few threads (four, unless `UV_THREADPOOL_SIZE` says
otherwise) with which the Host reads files. So many skills that the option passes the length the system allows for one argument (128 KiB on
Linux, some thousands of names, fewer by path) keep the CLI from starting, and the Attempt fails and says so.

#### Codex failures

Only the CLI's failure message is read, in `vendor-text.ts`, never what the Worker
wrote. A usage limit or a sign-in message is `unavailable` (`quota`, `signed-out`, with `blocked` where the
[account is blocked](../work/README.md#when-a-provider-blocks-an-account)) and the step moves to another Worker. So is `overloaded`, after which this Account
also rests:

- `Selected model is at capacity`
- `We're currently experiencing high demand`
- `stream disconnected before completion`, unless the message goes on with `Incomplete response returned`
- `exceeded retry limit, last status` and `unexpected status` with a 5xx (429 is `quota`, 401 `signed-out`)
- `Connection failed:` and `Error while reading the server response:` where the message begins, and
  `request timed out` as the whole message

An incomplete response, cut by a content filter or an output limit, is about the Task. It ends the Work, as does any
failure message that names none of these, a missing toolchain or a refused model
name.

### Seen with the real CLI

`codex-cli 0.171.0`, 2026-12-19 to 2026-12-25:

- With `CODEX_HOME` under `/tmp` the CLI warns on stderr; that is not a failure.
- No answer with a free limit reset in it has been seen: how a filled one is read is known only from the schema that
  `codex app-server generate-json-schema` of that version writes.
- The CLI keeps state of its own beside `auth.json`: SQLite
  files, a model cache and a few directories. Of it System
  reads only [the sessions](#a-codex-session), and nothing but `auth.json` is needed to move an Account.
- Against a stand-in model server: a session is `sessions/<yyyy>/<mm>/<dd>/rollout-<time>-<id>.jsonl`. A fork in another
  directory is told of it, keeps the output schema and the permission profile, and leaves the earlier file byte for byte as it was. Its
  `turn.completed` said 300 tokens where the earlier session had used 100 and the turn 200. For an ID without a file the CLI
  asks no model, says `thread/fork failed: no rollout found for thread id <id>` on stderr and exits with 1. It does the same for
  a session whose file was cut after 300 bytes, with `thread/fork failed: failed to read thread: ... rollout at <path> is empty`, a line
  that holds the path three times. Two forks of one session at once both exit with 0, each with a session of its own, and the
  directory `sessions/system` among the CLI's own is no obstacle.
- `codex debug prompt-input`, which asks no model, with entries of `skills.config` that say `enabled=false`: by its `name` a skill is gone from what
  is offered, by the path of its directory it is not, and by the full path of its `SKILL.md` only that one is gone. Not tried: the
  path of one behind a link.
- With the sandbox off a Worker was offered the repository's skills, those built into the command line, the web tool and image generation, but no app connector of the login, no skill of a plugin and no tool that
  installs plugins. Its instruction file is `AGENTS.md`. Not tried: the same with the sandbox on, or a Worker of another model.

The sandbox alone, through `codex sandbox` with no login and the permission profile of the row, bubblewrap messages as printed:

- No command starts with a denied directory inside a denied one (`bwrap: Can't mkdir parents for <path>: Read-only file
  system`, or `Can't mkdir <path>` directly inside), with a denied symlink (`Can't mount tmpfs on <path>`), or with a denied
  directory that holds the CLI's program (`bwrap: execvp <program>: Permission denied`), also with the program named `read`. A denied path
  that does not exist when the command starts is no obstacle.
- A denied directory that goes while a command starts: `bwrap: Can't mkdir <path>: Read-only file system`, and
  that command does not start. That the CLI looks again for each command is read in its source (`bwrap.rs`,
  `append_unreadable_root_args`), not tried in a turn of `codex exec`.
- A denied file or socket is there and refused: "Permission denied".
- A command gets the `GIT_CONFIG_` variables of a Worker's environment, those with `KEY` in their name too.
- A denied file in a directory inside a writable one: `mv` of that directory works, and the next command reads the file under
  the new name.
- A denied directory inside a writable one inside a denied one: the command starts, the writable one is open and the inner
  denied one is not. `/tmp` named writable beside a denied `:slash_tmp` stays denied.

Neither adapter's Worker is offered a skill of a plugin from the operator's own setup. This is a known limit of both
rows. A plugin that the repository itself brings or enables is refused by the `claude-code` row only with the sandbox on
([Project settings](#project-settings)).

With `--ignore-user-config`, which the row passes, neither Codex 0.171.0 nor 0.180.0 ran a program that the repository's own `.codex` directory names.

Not verified: the wording of a real usage-limit or sign-in message (tested on stand-in
messages); and whether what the CLI keeps in an Account's directory changes a later
Attempt on the same Account.

## The Antigravity row

`antigravity` registers one Worker, which takes the step `review.finding` and nothing else, through the unmodified
Antigravity CLI (`agy`) on the operator's own login; without an Account in `accounts` it registers none. The Profile does not name the
row: a Host has it only when [its own settings](../host/README.md) add it.

```yaml
- insert:
    - id: antigravity
      name: '@system/runtime/antigravity'
      config:
        root: /var/lib/system-antigravity
        accounts:
          - { ref: antigravity/1, model: gemini-4-neon-high }
```

| Field | Default | Meaning |
| --- | --- | --- |
| `command` | `agy` | The CLI. |
| `timeoutMinutes` | `60` | As for [the `claude-code` row](#the-row). |
| `root` | required with an Account | Where Attempt directories go: [a directory of your own](#the-root) that no other Worker can write, [below](#the-antigravity-root). |
| `accounts` | `[]` | At most one Account; two are refused. |
| `accounts[].ref` | required | `antigravity/<number>`. |
| `accounts[].model` | required | `--model`. It also says which quota counts, below. |
| `accounts[].standby` | `false` | `true`: it takes a review only when no regular Worker is left for it ([routing](../work/README.md#routing)). |
| `accounts[].quotaCeilingPercent` | that of the `work` row | From 1 to 100: the percent used from which it takes no step. |

Any other field is refused, so the capability, the sandbox and the use of paid credits are no settings. The
[vendor's FAQ](https://antigravity.google/docs/faq/) allows another harness to run the unmodified CLI
without a terminal, and forbids the use of its token in other software and the pooling of several Accounts: hence at most
one. It is a list as in the other rows, by which a [scratch Host](../host/README.md) turns the row off when its Account was not asked for. An Account on
another system than Linux is refused, because the sandbox was tried only there.

**Which model reviews.** To [routing](../work/README.md#routing), `antigravity` is a provider of its own, whatever model it runs. A Claude model
reached this way may therefore be the model that wrote the change, and its review is then not that of another model.
Choose a `gemini-...` model where that matters.

**The login** is the CLI's own, `~/.gemini/antigravity-cli/antigravity-oauth-token`, which the CLI refreshes. Sign in with
`agy login --no-browser`. Without the file an Attempt and a quota reading are `signed-out`, and the CLI is not started.
System does not send, copy or change it: it reads the file only for `secrets()`, which gives every string of at least 20
characters in it but `expiry` and `writer_id`.

**The checkout** is a repository of its own in the Attempt's directory: the base commit, detached, with its history, no
remote and nothing that names the repository it came from. A worktree would name it, and it can lie under `/home`, which is hidden.
A change step fails with a reason and starts no process.

**The CLI does not start in the checkout**, but in `away`, an empty directory beside it that lies in no git repository. The CLI
loads the [hooks](https://antigravity.google/docs/cli/hooks/) and [MCP servers](https://antigravity.google/docs/mcp/)
that `.agents/hooks.json` and `.agents/mcp_config.json` of its workspace name, and runs both outside its sandbox, whatever the
settings deny: started in the checkout, it would run commands of the change under review with the operator's rights. The settings
allow its reading tool the checkout. The CLI does not load the rule files of the checkout from there either, so the prompt names the
checkout as the place to read and to run commands in, and says to read `AGENTS.md` in its root.

**One run** is `agy --model <model> --settings <file> --sandbox --input-format stream-json --output-format stream-json
--json-schema <file> --disable-slash-commands --no-server`, with the prompt as one JSON line on stdin and `workerEnv()`,
`SYSTEM_ATTEMPT`, `TMPDIR` and `AGY_CLI_DISABLE_AUTO_UPDATE=true` as the environment. The text is the `structured_output` of
the `result` event, the model is the one the `init` event names, and [usage](#what-an-attempt-used) is `input_tokens`,
`cache_read_tokens` and `output_tokens`, which includes the thinking. An Attempt fails with a reason when the CLI refused
an action (the reason names it), reports another status than `SUCCESS`, ends without a `result` or with another exit status
than 0, or gives no object of the schema, and when the model says `blocked`. A prompt of more than 190,000 bytes is refused as
`too-long` before a process starts: the CLI cuts a message of more than about 191,500 bytes and tells only the model.

An action that the settings refuse ends the turn, and the review is lost. So the prompt of this row ends with what they
refuse: a write outside `TMPDIR`, also in the checkout, a URL, an MCP server, and a read of the operator's directories.
How often a model tries one all the same is not known.

**Quota.** `quota` runs `agy usage --json`, which spends no turn, for at most 20 s, and gives `five_hour` and `seven_day` of the group of the configured
model: `gemini-...` models are one group, all others the second. What it cannot read is `{}`. The words with which the service
says that the quota is used up are not known, so after an Attempt that failed in the CLI, and was not stopped, the same question is asked:
when a window has nothing left the Attempt is out of quota, whatever the CLI said. An overload, and a login that is
there but expired or revoked, are not told apart from another failure: after such an Attempt the Worker does not count as
`signed-out`.

What the settings of a run close, for the CLI's tools and for commands:

- **Reads** of the operator's home, the Host homes, [every login](#the-logins-that-are-hidden), and each entry of `/` that is
  not the system's own (`SYSTEM_ENTRIES` in `src/antigravity.ts`), so `/home`, `/root`, `/tmp` and `/srv` too. Each is
  named as written and by the place it leads to.
- **Writes** anywhere but in the Attempt's temporary directory, `TMPDIR`.
- **The network** for commands, the CLI's tools that open a URL, and MCP servers.
- **Paid credits**: `useG1Credits` is `false`.

What stays open:

- **The operator's own customizations of the CLI**: what `~/.gemini/config/hooks.json` and `~/.gemini/config/mcp_config.json`
  name loads in a review too. Those hooks run and those MCP servers start, outside the sandbox; only the calls of an MCP server are refused.
- **The operator's personal skills, perhaps**: the CLI keeps the operator's `HOME`, where
  [an update of the Host links skills](../host/README.md#the-install), and nothing here turns them off. Whether the CLI offers them in such a run was
  not tried. If it does and the model opens one, that may be a refused read of the home, which ends the turn.
- **A web search** that the model asks of the service itself: no rule of the settings refuses it.
- **A subagent** that the model starts in the same session.
- **The conversations** that the CLI keeps in the operator's home. System does not remove them, so what a review read stays there.
- **Reads of the system's own directories**, `/etc`, `/run` and `/var` among them: without `/etc` the CLI has no TLS roots. A
  repository or a secret under `/var` can be read, also what others leave readable in `/var/tmp`.
- **The machine's sockets, perhaps**: `/run`, with those of Docker and of the operator's session, is not hidden, as it is
  in the other two rows. Whether the CLI's sandbox lets a command connect to a Unix socket there or under `/var` was not tried. If it does, a
  command can [act outside the sandbox](#sockets-in-the-sandbox).

Seen with `agy 1.6.4` on Linux, 2026-12-27, in runs by hand with these settings: a command had no network, saw no file
of `/home` and nothing of `/tmp`, could not write the checkout and could write `TMPDIR`. Started in the checkout, the CLI ran three hooks and an MCP server that the commit
named; started in an empty directory beside it, none, also not when commands went into the checkout, and its reading tool
and commands read the checkout and its history. The CLI matches the deny rules against the place a link in the checkout
leads to: with links of the reviewed commit to a file and to a directory in the home, `AGENTS.md` among them, its reading
tool was refused by the CLI's permission check, not by the model. An Attempt of this row reviewed a commit and left no
directory behind. The tests use a stand-in for the CLI, so try these measurements again when its version changes. Not
verified: a link that a command makes in `TMPDIR`, a subagent with the checkout as its workspace, whether the operator's
own settings of the CLI, such as an allow rule, count beside those of the run, whether a command can connect to a Unix
socket, what `agy usage` prints for a window with nothing left, and whether the CLI reads a path with a character such as
`*` or `)` in a rule as that path.

### The Antigravity root

`root` has no default. No command of another Worker may be able to write it, or a directory above it. A row with an Account
and no `root` is refused.

- **The row checks** each Attempt, before anything is made, and fails it with a reason that names the root and what is in
  the way: a `root` that is, or lies below, a directory that every user can write (`/tmp` and `/var/tmp` are such), judged
  by the place a link leads to, also when the root does not exist yet; one in a path that the sandbox hides, such as the
  home, `/tmp` or `/srv`; and one in a git repository.
- **You keep** it out of every path that another row lists in `allowWrite` or as `commandHome`: the row does not see the
  settings of other rows. Nor does it see a write that a group or an access list grants on a directory above the root.

A directory of your own under `/var/lib` fits. Make it once, outside any Attempt:

```sh
sudo install -d -m 700 -o "$(id -un)" -g "$(id -gn)" /var/lib/system-antigravity
```

## An Attempt on another machine

`bin/worker-machine.ts` runs one Attempt of the row `claude-code` at a time for whoever calls it on a second Linux machine, from a
checkout of System there, with the same `run`, `settle` and sandbox as on the Host's machine.

The Host side is `src/remote.ts`, for an Account that [names the machine](#set-up-a-machine-for-attempts). The program is
the sibling of the one for [Checks on other machines](../verification/README.md#checks-on-other-machines), and what the two do alike is
[`@system/work/elsewhere`](../work/src/elsewhere.ts) there and [`@system/work/ssh`](../work/README.md#calls-to-another-machine) here.

### Where an Attempt runs

The operator says which machines may have a login and a repository: the Account names the machines in `machine`, and `repositories` of a machine's entry lists the
repositories, compared by the real path. For each Attempt, System chooses among the machines that both allow: the first in the order of the Account that has a
free place and takes the Attempt. No other machine is sent the token or the repository, but for an address that changes between two calls (below). After the last one comes the Host's own machine, which needs no name. It also runs a
step without a repository, one whose repository no machine of the Account lists, and the [quota reading](#quota-readings). Once a machine may have begun an Attempt,
it runs nowhere else. The first line of its log says where it ran:

| What happened | Where it runs | First line of the log |
| --- | --- | --- |
| A machine took it | There | `[this Attempt ran on the machine <name>]`; after others were passed over `[this Attempt ran on the machine <name>, because the machine <other> did not take it: <why>]`, with a `;` between two of them |
| Each machine that may have it was passed over: its places are taken, it could not be reached at the `hello`, speaks another protocol, is `unable`, refused the `start` and holds nothing of the Attempt (also because [a directory with its ID](#the-requests) is there), the commits could not be bundled, or a `.gitattributes` in the commit that the Attempt starts from gives the filter `lfs` | On the Host's machine | `[this Attempt ran on the Host's machine, because the machine <name> did not take it: <why>]` |
| The Attempt was cancelled before it ran anywhere, while it had no file `elsewhere/<Attempt ID>.json` (below) | Nowhere: no further machine is asked | None: the log is empty |
| No machine of the Account lists the repository, the step has none, or the Account has no token | On the Host's machine | That of any Attempt |

- **Places.** `attempts` of an entry says how many Attempts this Host has there at once, those of all Accounts together. A full machine is passed over without a call. An Attempt takes its place
  when the machine is chosen, before the `hello`, and gives it back when the machine is passed over or the file of the next point is removed. So a place stays taken over a restart of the Host, until
  that machine has said that the Attempt ended. A file counts for an entry with the same `name` or the same `ssh`; one that cannot be read counts for every entry.
  When both change at once while an Attempt runs there, its file no longer counts for the entry: until it ends, the machine can get as many Attempts as `attempts` says beside it. Its end is still asked at the `ssh` in the file.
  Without `attempts` there is no limit but [that of the Accounts](#accounts), so a machine named after such a one gets only what that one does not take.
- **The file `elsewhere/<Attempt ID>.json`** in the Host home names the machine, with its `ssh`, `checkout`, `node` and the `id` that its `hello` gave. It is written before the first `start` and
  removed once the end is proven. While it is there, only that machine says that the Attempt ended.
- **Which machine answers.** An address can come to lead to another machine, by a changed `ssh` as by a name in the operator's ssh configuration that leads elsewhere. So
  every request about the Attempt names the `id` in the file, and the program of any other machine refuses it before it does anything. That refusal is
  silence for the Host, and so is whatever is neither a right answer nor a refusal of the program, as from a machine that has none: the Host asks again, counts nothing and ends nothing.
  A machine that shares the home of the right one, as the login nodes of a cluster behind one name do, has another `id`. An `id` that cannot be read is answered as that of another machine.
  A `start` has the token in it, so it is sent again only after the right machine has answered a `status`. Only when the address changes between two calls that follow one another does the
  token reach another machine, whose program then drops it.
- **Lost contact is no end.** The Host asks again after 1 s, then after twice as long each time up to a minute, until there is an answer, and
  writes one line to its standard error for each such wait: `claude-code: <name>: Attempt <ID>: waits for the machine to answer <request>, and asks until it does: <why>`. The
  Attempt holds its Slot and its Account meanwhile. While it runs, the Host asks every 10 s at the most.
  A machine that keeps refusing `status` or `stop`, as when its files cannot be read, holds them in the same way, and the way out is [the same](#set-up-a-machine-for-attempts).
- **The runner there ended** without a result, as when it was killed or the machine started again: the Host sends `stop`, takes the files, and the Attempt is `failed` with
  `its runner on the machine <name> ended: ...`. It is `unavailable` as `overloaded`, because the Task is not at fault: the step goes to another Worker, or to this one
  [after a rest](../work/README.md#waiting-for-a-worker-to-be-back), and starts from those files. The Account rests, also for repositories that are not listed.
- **The Host stops, or the Work is cancelled**: it sends `stop` and waits at most 25 s for the files. That is longer than the 10 s after which a
  stopping Host exits, so an end that nobody proved is not recorded, and the next Host asks again. After a cancel the Host goes on, and
  [settles the Attempt](../work/README.md#cancelling) before it records the end. The files have 12 s there (`STOPPED_LIMIT_MS`) and not
  [the 3 s](#the-attempt) of an Attempt here, because the runner does not exit with the Host. With the 5 s that a Worker may use to end, that leaves the calls 8 of the 25. A Host that exited
  before the files came finds them at its next start. The stop ends the git that takes a change here too, but not a process that this git started, as the one that
  unpacks a bundle, which ends by itself. Before the first `start`, it waits for the git calls that move [an earlier change under the same ID](#settlement-after-a-restart) aside.
- **Settlement.** With the file, `settle` sends `stop` to the machine and takes what `fetch` gives. It asks at the `ssh` of the entry that has the name now, and, when that is
  another one than in the file and gives no end, at the one in the file. Once the right machine has spoken the other address is not asked, so a round costs one `fetch`. No answer is `false`, so no second Attempt begins; it is asked again at the same growing intervals.
  Where the machine holds nothing of the Attempt, and without the file, the [settlement here](#settlement-after-a-restart) decides.
- **The change** comes as a bundle. It is refused, and the Attempt failed with `the change <commit> from the machine <name> is refused: <why>`, when it is not one commit on the base
  with the tree the answer names, or its bundle was made with a filter and can lack content. A good one is pinned under the same refs as a change made here, and only then is `remove` sent.
- **A result that does not come.** The program refuses a `fetch` whose bundle it could not make this time, and the Host can fail to store the change, as on a full disk. Such a
  `fetch` is sent 6 times in all, at the growing intervals, which takes half a minute and the time of the calls; silence does not count. Then the Attempt fails with
  `the result of the machine <name> could not be taken: <why>`, or with the refusal above.
- **What stays there**: a change that was refused or is [too large for an answer](#the-requests), [files that could not be captured](#files-that-could-not-be-captured) and a result that could not be taken, until a `hello` removes them 7 days after the
  limit. A change is under `refs/system/attempts/<Attempt ID>` in the repository there.
- **What is sent**: `sandbox`, `model` and `timeoutMinutes` of the row, `ref`, `tokenRef`, `models` and `sessionDays` of the Account, the token in `start` alone, and the optional fields of the entry. No path of the
  row or of the Account is, and the repository is named by a digest. Of the repository go the base and the commit the Attempt goes on from, with their history and no branch: the Worker there sees
  neither a branch nor `origin/dev`, and names commits by their hashes. The `info/exclude` of the Host's repository is not sent, so a file that only it ignores is part of a change made there. What the texts of the Task, the Memory or the evidence say goes as it is.

### Set up a machine for Attempts

1. [Add the machine](../../docs/operations/add-a-machine.md). The operator's own word is needed for each Account whose token goes there. It runs Linux, as the Host does.
2. On it: git, `flock`, `bwrap`, the Claude Code CLI and what the repository's tests need; with `sandbox: true` also `socat` and
   [git 2.31 or later](#the-git-directory-of-the-repository). Clone System there and install its packages as in step 3
   [for Checks](../verification/README.md#set-up-a-machine). Its `PROTOCOL` (`src/machine-protocol.ts`) has to be that of the Host's release.
3. Where the machine ends the processes of a user who logs out (`KillUserProcesses=yes` of systemd-logind), run `loginctl enable-linger <user>`: an Attempt goes on after the call that started it.
4. Name it on the row, and in each Account whose Attempts go there:

   ```yaml
   - id: claude-code
     config:
       accounts:
         - { ref: claude-code/2, tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2, machine: builder }
       machines:
         - name: builder                               # what logs and reasons call it
           ssh: system-builder                         # as ssh takes it
           checkout: /home/system/System               # the checkout of System there
           node: /home/system/node/bin/node            # its Node
           repositories: [/home/me/workspaces/System]  # on the Host's machine; at least one
           attempts: 2                                 # optional: its places
           command: /home/system/.local/bin/claude     # from here on optional, and of that machine
           root: /home/system/.sw
           allowWrite: [/home/system/store]
           commandHome: /home/system/worker
   ```

   For several machines, give each an entry and the Account a list: `machine: [builder, second]`.
   `command`, `root`, `denyRead`, `allowWrite`, `allowedDomains`, `allowLocalSockets`, `allowNestedNamespaces` and `commandHome` mean what they do [on the row](#the-row). One
   that is left out has its default there, never the value of the row. `command` is looked up on the `PATH` of a command over SSH, which can be shorter than that of a login.
   An entry that no Account names is allowed. A name listed twice, an Account that names no entry, an entry without repositories and `machines` on macOS are refused with the field.
5. Submit a Work for a listed repository and read the first line of the log of its Attempt.

**To go back**, take `machine` out of each Account that names the entry and, in the same edit, the entry out of `machines`, or the whole key
`machines` with the last one. With the entry alone taken out, or `machines:` left empty, the edit is refused, and a Host that starts with that file does not serve. An Attempt that is still there is settled by its file all the same. Then delete
`~/.system-workers` there.

**When a machine never comes back**, keeps refusing `status` or `stop`, or has another `id` because it lost its `~/.system-workers` or its `/etc/machine-id` changed, its Attempt waits without an end, and so does its Work. Its place there stays taken.
The same holds while its program answers any request about the Attempt, `fetch` too, in a wrong shape or ends with an error: nothing tells that from another machine, so the Host asks on. Put the checkout there right first. Once you know that nothing runs there any more, or
never will be read: stop the Host, delete `elsewhere/<Attempt ID>.json` in the Host home, and start the Host. It settles the Attempt as lost with nothing kept, and the step begins
again, or a [cancelled Work](../work/README.md#cancelling) ends. Should the machine come back, its Attempt runs to its limit at most, in its own worktree, and nobody takes its result.

### The requests

Each call is one JSON object on stdin and one on stdout, as [`src/machine-protocol.ts`](src/machine-protocol.ts) has them. Each may be
sent twice. What cannot be done is answered as `{"refused": "<why>"}`. Every request but `hello` has the Attempt ID
and the `id` that `hello` gave; with another `id` it is refused before the rest of it is looked at.

| Request | What it does |
| --- | --- |
| `hello` | Gives the protocol, the `id` of the machine, the platform, the versions of git, Node and the CLI, `unable` with the reason when no Attempt can run there with this config, and the newest 64 commits that a Host sent or an Attempt made there. A `hello` of another protocol is refused. First it removes what was abandoned. |
| `start` | Takes the Attempt ID, a digest that names the repository, the config of the row with one Account, its token, the `WorkerRequest` and a git bundle with a ref at each commit the machine lacks. It answers once a runner lives, which outlives the connection. Sent again it starts nothing, and after a `stop` or `remove` of that ID it is refused. When no runner begins within 20 s it is refused, nothing of the Attempt is left running, and it may be sent again. |
| `status` | `running`, `done`, `gone` (its runner ended without a result) or `unknown` (nothing of it is there). It is refused when that cannot be read, no runner has begun, or nothing is there yet and another call for the Attempt is under way. |
| `stop` | Ends the Attempt [as a cancel does](#the-attempt), so a change cut off keeps its files when they take no longer than 12 s, and answers once no process has its mark. When the runner was gone, it [settles](#settlement-after-a-restart) what is left. The result, `cancelled` unless there was one, stays for `fetch`. |
| `fetch` | The `WorkerResult`, whose change names no repository, and the commit of the change as a bundle on the base. Each call makes the bundle from the commit itself, so a `failed` result whose change was captured and got no ref has its bundle too. When that fails the call is refused, and a later one makes it as long as the commit is there. |
| `remove` | Ends the Attempt and removes everything of it: its files, its worktree and the refs of its change. While git cannot delete one of these refs, as when a killed git left its lock file there, it is refused after the files of the worktree went, and keeps the request and any result: once the lock is gone, the next `remove` deletes the rest. The CLI's session file stays, since a later repair [goes on in it](#going-on-in-a-session). |

- **What proves an end.** Only the answers to `stop` and `remove` say that no process of the Attempt is left and that no later `start` runs
  it. After `gone` processes of the CLI can remain, and after `unknown` a `start` that is still on its way can run. A `start` refused because
  another call is still under way says nothing about that other call.
- **Where the stop cannot be marked**, as on a full disk, `stop` and `remove` end the Attempt all the same and then try the mark again. When that
  fails too they are refused and say so. Where the refusal says that the Attempt `was ended`, no process of it was left, but a `start` still on its way can run it.
  Ask again until the answer is no refusal.
- **Before anything starts**, a `start` is refused with the reason when the bundle lacks a commit it names, the row refuses the config, the
  CLI does not answer `--version`, bubblewrap makes no process namespace or, with `sandbox` on, there is no `socat` or bubblewrap
  makes no network namespace inside the first. `flock` is needed too. An Attempt ID that git takes in no ref (`a..b`, or one that ends in `.`
  or `.lock`) is refused in every request.
- **A directory that is there already** under the `root` with the ID of the Attempt, while nothing of the Attempt is kept in `~/.system-workers`, was left by
  an earlier one. The `start` is refused with `<directory> is there already: an earlier Attempt with this ID left it`, and no later `stop` or `remove` touches it.
- **The token** goes from the call to the runner through a pipe, and to the CLI [in its environment](#accounts), as on the Host's machine. The program
  writes it to no file and no command line. Where the CLI printed it, the result has `[token]`, and no part of it where a text was cut. One
  of fewer than 20 characters is refused. It is found only as its own characters, one after the other. Not found are one in pieces or in
  another encoding, such as Base64; the start of one that a process of the CLI was still writing when the CLI ended by itself; one that the Worker wrote into its change or another file, or that the CLI keeps in its session file;
  and one in the name of a file that the settlement of a `stop` reports, because the token went with the runner.
- **What an answer holds.** The last 8 MiB of the log and of the prompt, under a line that says what was cut. A result with more than 8 MiB
  besides these fails the Attempt, and so does a change whose bundle is over 32 MiB; the reason says which, and a cancelled Attempt
  stays cancelled. Such a change stays there, under `refs/system/attempts/<Attempt ID>` unless that ref could not be written, until a `remove`, which the Host does not send then.
- **What it keeps there**, in `~/.system-workers` with mode 0700:
  - `id`: a random name, made once. The `id` of the machine, by which a request says that it is for it, is a digest of this name and `/etc/machine-id`, so it
    outlasts a restart. Without `/etc/machine-id` the `hello` is refused.
  - `attempts/<Attempt ID>`: the request without the token and the result, until the `remove`. One that nobody
    removed goes at a `hello` 7 days after its limit.
  - `tmp/<Attempt ID>`: temporary files of the runner.
  - `stopped/<Attempt ID>`: an empty file for each stop, for a day at least and as long as the Attempt is kept.
  - `locks/<Attempt ID>`: an empty file, for 7 days at least. One call at a time starts, stops or removes an Attempt; another waits up to 60 s.
  - `repositories/<digest>.git`: bare repositories with the commits that were sent and the changes. They grow with each commit sent, and
    can be deleted while no Attempt is kept.
  - `accounts/<ref>`: the CLI's config directory of an Account whose `configDir` is no absolute path.

  The worktree is under the `root` of the config, by default `/tmp/system-attempts`, whatever `TMPDIR` is. The Worker's Read and
  Edit tools, and its commands with `sandbox` on, are refused `attempts`, `tmp` and `accounts`, and can read `repositories`.

Limits:

- The mark of a process there is the Attempt ID itself, so a stop there on the Host's own machine would also end what the Host marked
  with that ID.
- Two Attempts there that add and remove worktrees of one repository at the same moment have no [turn](../git/README.md#calls-that-read-every-registration)
  between them, because each has a process of its own: one can then fail with `could not prepare the worktree`.
- With `sandbox` off, a command of the Worker can read and write what the user there can, `~/.system-workers` included.
- When the ref of a change could not be written and its runner ended before the result was kept, nothing names the commit:
  its `refs/system/artifacts/<commit>` stays in the repository there also after the `remove`.
- A [backup](../host/README.md#backup) does not hold `elsewhere/`. A Host restored from one settles an Attempt that ran on another machine as one of its own, and the step can begin again while the first still runs there ([before the first start](../../docs/operations/recovery-and-releases.md#back-up-and-restore)).
- Each Attempt asks the machines of its Account one after the other, so each one that is off costs it the 10 s that `ssh` tries to connect, and each one that hangs a minute.
- Places count the Attempts of this Host. Neither [its Checks there](../verification/README.md#checks-on-other-machines), which have places of their own, nor what else runs on the machine is counted.
- A change comes as objects of git alone. An Attempt there that adds the filter `lfs` itself can end `succeeded` with pointers whose files stay on that machine.
- The `observedAt` of a [quota reading](#quota-readings) made there is by that machine's clock, so its clock has to be right.
- A `start` has a minute, and on top of it the time to send its bundle at 256 kB a second. Where the link needs longer than both, it never arrives whole, and the Attempt asks [without an end](#set-up-a-machine-for-attempts).
- A result that the program refuses for good, as when its file there cannot be read, is asked for 6 times all the same, and the Attempt holds its Slot meanwhile. One that comes in a wrong shape, or for
  which the program ends with an error, is asked for [without an end](#set-up-a-machine-for-attempts).
- Two machines with one `/etc/machine-id`, as clones of one image and containers can have, have one `id` when they share a home or one home is a copy of the other: give each a `/etc/machine-id` of its own.
- When no ref of the Host's repository reaches the base any more, git can refuse the bundle of the change. Git 2.55 was seen to take it as long as the commit itself is there; no earlier one was tried.
- A Host that is told to stop and goes on living, as one in a test can, records an unproven end after 25 s: the step can then begin again.

The tests use the stand-ins for the CLI and for `ssh` on one machine. Not verified: a run with the real CLI, a run on a second machine and over SSH, and `sandbox` on with
the real CLI there.

## Tests

```sh
node --test "packages/runtime/tests/*.test.ts"                           # about 90 s at low priority; runs `codex sandbox` where codex is installed
SYSTEM_REAL_CLAUDE=1 node --test packages/runtime/tests/real-cli.test.ts # the real CLI: a few cents, needs the login
```

## Settlement after a restart

How the processes an Attempt left are ended is in [`work`](../work/README.md#slots-ownership-and-restart). Each Runtime implements its `settle(attempt, ended)`.
An Attempt that went to another machine [is settled there](#where-an-attempt-runs); what follows is of one on the Host's.

Once no process is left, `settleIn` (`src/index.ts`) deals with the files
of the Attempt, by the name the Runtime gives its directory, `<root>/<attempt>`; it never
looks through the root:

1. **Keep.** The worktree of a change step is captured as one commit on the base and kept
   under `refs/system/attempts/<attempt>`. The change of an Attempt that ended while its Host ran is kept there
   too, cancelled or [captured at its end](#the-attempt), before its removal starts. A whole worktree is captured even when the ref already names a change, which the new
   capture then replaces; the kept change is the answer only when the worktree is gone or no
   longer whole. So when a Host stops after it kept the change and before it recorded it, the
   next start answers with the kept change if the removal had begun, and captures the worktree
   again if it is still whole. When that capture fails, the Attempt is given nothing, while the
   ref still names the change. The answer for a capture that is not whole has the change and a reason that names what was left out; the
   message of its commit holds the names (`Left-Out`), so a later start gives the same answer. When nothing but left-out
   paths was there, there is no commit and no ref is written: the first answer has the reason
   alone, and a settlement after the removal began says that nothing was kept. A text step keeps nothing, and an unchanged worktree gives no
   change: no ref is written for it, so one whose removal had begun reads as one of which nothing was kept.
2. **Remove.** The Attempt's directory with the worktree, then its registration in the repository.
   This happens also when nothing could be kept, except for [files that stay after a cancel](#files-that-could-not-be-captured). Nothing is removed through a link: git is
   asked to remove the worktree only when it is known that neither it nor the Attempt's directory
   is a link, and a link goes as a link. A Claude Code Worker removes the Attempt's
   [temporary directory](#temporary-directories) first, whether `sandbox` is on now or not, and also
   where the Attempt's directory is left.

A command can have closed the Attempt's directory (taken its owner's access to it). Settling
opens it before it looks at the worktree, and the removal does so before it asks what is a link.

An Attempt can get the ID of an earlier one, after a restore or when the store no longer
holds the Work. When an Attempt with a repository starts, `runAttempt` therefore moves what is kept under
its ID to `refs/system/earlier/<attempt>`, where settling does not look. That ref keeps the
last change moved there. Nothing removes the refs under `refs/system/earlier`.
Where the earlier Attempt's directory is still in `root`, the later one fails before that move and before a Worker
starts: `could not prepare the worktree: EEXIST: file already exists, mkdir '<directory>'` (`the working directory` for a
text step without a repository). The directory, the registration of its worktree and the ref stay as they are.

Each of the two has 30 seconds (`LOST_LIMIT_MS`), because the Attempt holds its Slot
meanwhile: a capture reads what the Worker changed, which takes seconds even in a large
repository on a busy machine, and more is a hang. The removal's 30 seconds include its wait for
[a turn](../git/README.md#calls-that-read-every-registration). After the capture, also one that
succeeded, the processes are ended again: where one cannot be, the answer is false and the files stay. Nothing
else here makes the answer false. A change that could not be kept is a `reason`, `nothing was kept: <why>`, but not when
`settle` is asked after the Attempt [had answered a cancel](../work/README.md#cancelling) (`answered`): that answer said why:

- the capture failed or took longer than its limit;
- the directory was gone;
- the worktree was not whole: the file `turn` in the Attempt's directory is there only from the
  end of the checkout to the start of the removal, and without it missing files would read
  as deleted ones;
- `work` is a directory that is not a worktree of the Work's repository. It is left alone.

Files that could not be removed are named in the Host's standard error, and nothing looks for them again.
So are those under an earlier `root`, when the row's `root` was changed while the Host was down:
their Attempt reads as one whose directory was gone.
