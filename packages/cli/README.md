---
description: "The `system` entry and the thin client of the Host: every `system` command but `doctor`, `host` and `mcp`; read it to run or change a command."
kind: "package-reference"
---

# @system/cli

## Summary

`@system/cli` is the `system` entry and the thin client of the [Host](../host-protocol/README.md): every `system`
command but `init`, `update`, `doctor` and `host` enters the thin client (`lib/client.js`, which delegates `mcp` to
[`@system/mcp`](../mcp/README.md) and `bootstrap` to [`@system/bootstrap`](../bootstrap/README.md); the
[command table](#commands)). Its main (`lib/index.js`, `lib/client.js`) is
a library that does not boot DSH. It also holds the `bin` that starts it and the `system-app` Cordis row, a second
entry, `@system/cli/row`, which runs `doctor` and `host`. It does not run Work (the Host does, in
[`@system/host`](../host/README.md)), does not own the `system doctor` checks ([`@system/doctor`](../doctor/README.md))
and does not serve MCP ([`@system/mcp`](../mcp/README.md)). Governing decisions:
[ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md) and
[ADR-0024](../../docs/decisions/ADR-0024-no-system-app.md).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

An operator or a session runs `system <command>`. Outside callers do not name a path of the repository: they submit a
Workflow by name and run the install's own entry `~/.system/bin/system`. The operator ID is `SYSTEM_OPERATOR_ID`, or
the OS user name when unset. `@system/cli` is built with `corepack pnpm build` into `lib/`, which the profile loads.

### Composition

The `system-app` row is the `./row` entry of this package, mounted by
[`cordis.patch.yml`](../bundle/cordis.patch.yml); its main is the thin client. The row ([`src/row.ts`](src/row.ts)) does
the argv parsing for `doctor` and `system host`, the only commands of its program; the Host itself is the `hostProcess`
service of the [`@system/host`](../host/README.md) row, and the checks of `system doctor` are the `doctor` service of the
[`@system/doctor`](../doctor/README.md) row. It runs no Work itself. [`src/host-program.ts`](src/host-program.ts) is the
commander program of `doctor` and `host`; `system mcp` is [`@system/mcp`](../mcp/README.md).

### What `system` does

What `system` does ([ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) decision 2):

- `system init [--no-service]` creates or refreshes the `system` DSH profile (the [System bundle](../bundle/README.md)
  as its only bundle, an empty operator patch once) and runs `dsh plugin --profile system install`. On Linux, for the
  default home only, it also writes the Host's user unit and, for each Schedule file under `~/.system/schedules`, the
  Schedule units ([the runbook](../../docs/operations/scheduled-session.md#schedules)); it never enables or starts any
  and prints the command that enables the Host unit. `--no-service` or `SYSTEM_NO_SERVICE=1` skips the units; any other
  home is told to run `system host` in the foreground. The work is `initInstall` of
  [`@system/install`](../install/README.md).
- `system update [--wait <minutes>] [--to <release>]` and `system update --finish-pending` move the install (`~/.system`,
  or `SYSTEM_INSTALL`) to the newest commit of `main` that passed its required checks, switch back to a kept release, or
  finish the install check of a release that has one pending (`runUpdate`, `finishPendingCheck` of `@system/install`;
  [install and update](../../docs/operations/install-and-update.md#install-and-start)). `--wait` defaults to 75 minutes.
- `system init --help` and `system update --help` (and `-h`) print what the command does and its options, exit 0 and
  run nothing.
- `system --version` (and `-V`) prints the release on one line, the version of this package and, for a release of an install
  (`releases/<commit>`), its commit; exit 0, no Host.
- `system mcp` serves MCP on stdio through [`@system/mcp`](../mcp/README.md), which `client.ts` runs.
- `system host --supervise` (development, no systemd) stays as a small supervisor around `system host` and runs it
  again, through the install's launcher so a switched `current` is new code, after exit 75, the status of a Host that
  stopped to run new code; any other exit ends it with that status. `host` is found after DSH's own options too
  (`system --patch f host --supervise`).
- `system host` and `system doctor` (and any command led by a DSH flag, such as `--patch f host`) run
  `dsh --profile system <args>`; SIGTERM sent to the wrapper reaches DSH, and its exit status is the wrapper's. They
  need the profile `system init` made.
- Every other command runs in the thin client of the Host ([client.ts](src/client.ts)): it does not boot DSH and needs
  no profile, only a Host on `$DSH_HOME/system/host.sock` (and `operator/host.sock` for the Operator's Authority).

`DSH_HOME` defaults to `~/.dsh`. The wrapper uses the workspace's pinned DSH launcher and puts the workspace's pinned
`pnpm` on `PATH`, because `dsh plugin` runs pnpm. It needs Node `>=24.9.0`: under an older one it runs the same
command with the newest Node 24 of that version under `~/.nvm/versions/node/`, or fails naming `nvm install 24`.

### Commands

`system` is a built TypeScript entry of this package: `bin` of its `package.json` names `lib/bin.js` (`src/bin.ts`),
which `node` runs. Every command but `init`, `update`, `doctor` and `host` enters the thin client (`lib/client.js`),
which (except `bootstrap`, `checks preflight`, `schema` and `mcp`) connects to
`$DSH_HOME/system/host.sock` and calls the Host's operations (those of the Operator's Authority over
`operator/host.sock`, [ADR-0016](../../docs/decisions/ADR-0016-the-gate-is-enforced-by-reachability.md)). Without a
Host it prints `system: the System Host is not running for <home>: ...` and exits 1.

| Command | Result |
|---|---|
| `system doctor [--json] [--store]` | which rows are mounted, a write/read probe of the SQLite storage domain `system_doctor`, and whether a Host answers on the socket (reported, not a failure); exit 0 when every required row is mounted and the probe passes, 1 otherwise; `--store` instead walks every Work record and Artifact of the home, read-only (each record folds, each Artifact a Work names is stored, each blob reads in full and matches its digest), prints the counts and one line per problem, exits 1 on any, safe beside a running Host |
| `system host [--supervise]` | run as the Host of this home: serve the operation table on `$DSH_HOME/system/host.sock` until SIGTERM or SIGINT, then stop and exit 0, or until the code on disk changes, then finish the running attempts and exit 75 (`--supervise`, handled by `bin.ts`, runs it again after 75; see [Upgrading](../../docs/operations/releases.md#upgrading)); a second Host on the same home fails with the lock's message (see the [runbook](../../docs/operations/runbook.md)) |
| `system mcp` | a stdio MCP server for an agent client such as Claude Code: one tool per operation the Host marks `authority: 'caller'`, each forwarded to the Host, and a resource `system://work/<id>` per Work; the process replaces itself (`execve`) with the install's `current` release when the link moves. What a session sees, the result bounds and the recovery across `system update` are in the [`@system/mcp` README](../mcp/README.md) |
| `system bootstrap check [--repo path]` | read-only, no Host and no DSH boot (`bootstrapMain` of [@system/bootstrap](../bootstrap/README.md)): one line per item, `<item>: ok` or `<item>: fail: <reason>`, exit 1 if any fails; the items are listed in the [bootstrap README](../bootstrap/README.md#commands) |
| `system bootstrap plan [--repo path]` | read-only, no Host: prints the file plan, the `check` lines, a DRAFT `.system/checks.yaml` from the plain `run:` steps of `.github/workflows/*.yml` and the commands the human runs; writes no file and creates no branch or commit |
| `system checks preflight [--base <ref>]` | no Host, in the current directory: runs the checks marked `preflight: true` in `.system/checks.yaml` that their `paths` select (the checks step's own selection) for the files changed against the base (default: the integration branch; committed, staged, unstaged and untracked); one line per check, exit 1 if one fails, and says so when no check is Preflight. Not a Verdict ([ADR-0027](../../docs/decisions/ADR-0027-a-work-checks-its-merge-with-the-integration-tip.md) decision 4) |
| `system artifact put <file> [--media-type t] [--classification c]` | store the file as a `file@1` Artifact (`--media-type` default `application/octet-stream`, `--classification` `public`, `operator-shared` or `local-private`, the default) and print its ID |
| `system artifact show <id>` | the envelope and occurrences as JSON; exit 1 when missing |
| `system artifact cat <id> [--offset <bytes>] [--max-bytes <n>]` | the bytes, from `--offset` (default 0), at most `--max-bytes` (default to the end); read from the Host in parts, so an Artifact over one frame (an Attempt log can be 64 MiB) prints whole; exit 1 when unavailable |
| `system approve <workId...> [--reason r]` | approve what held Work awaits (an effect needing approval, an inconclusive verdict, `approval: operator`) and run it on; a human at a terminal must type the Work ID's first 8 characters; given several Works, it lists them and asks for one confirmation, typing `approve <n>` (`deny <n>`), then decides each in order (a Work that cannot be decided is reported on stderr and the exit status is the first non-zero) |
| `system deny <workId...> --reason r` | deny it; the Work fails. Same terminal confirmation |
| `system task new (--text t \| --file f) [--repo path [--ref r [--against c]]] [--context id...] [--item id] [--force]` | store a `task@1` input; with `--repo`, first the exact base commit as `git-tree@1` (`--ref` default: with `--item` the commit the Item's file was read at, otherwise `HEAD`); each `--context` is a stored Artifact (such as a conversation) the Worker reads as data, not instructions; `--against` records the commit `--ref` is a change from (the base's `parent`; `system update` uses it, so a release is checked by what changed since the running one); `--item` names the Item of the repository's `.system/items/` the task is for (`task@1` `item`), refused without `--repo` or when `dev` has no file for it, and when the Item is Blocked unless `--force`; stdout is the Task ID alone, the base commit's ID is a line `base <id>` on stderr |
| `system release prepare <commit> [--repo path] [--allow-pending]` | creates and pushes the branch `release/<7 hex of the commit>` at that commit of `dev` (refused when it is not on `dev`'s first-parent history, or when another `release/*` branch on the remote is not yet an ancestor of the release branch unless `--allow-pending` is given) and writes the release report to stdout as Markdown, from records (`prepareRelease` in [install/src/release.ts](../install/src/release.ts)); it never merges and never opens the pull request ([releases](../../docs/operations/releases.md), [ADR-0019](../../docs/decisions/ADR-0019-a-release-is-cut-at-a-commit.md) decisions 1 and 2) |
| `system release approve <commit>` | the Operator approves a commit of `dev` for release (`release.approve`, an operator operation on the operator socket only, human at a terminal: type the commit's 7 hex characters); stores a `release-approval@1` Artifact, its ID alone on stdout ([ADR-0019](../../docs/decisions/ADR-0019-a-release-is-cut-at-a-commit.md) decision 3) |
| `system items carry [id] [--repo path...] [--max-parallel n] [--schedule file [--check]]` | carry one Item of `.system/items/` (`id` given, with at most one `--repo`), or without an Item ID run one deterministic pass over the given repositories; `--schedule <file>` runs the pass of a Schedule file and takes no other selector, and `--check` (with `--schedule` only) starts nothing and says what would stop the pass. The rules, the report and the notifier are in the [scheduled session runbook](../../docs/operations/scheduled-session.md#the-deterministic-caller) and [`@system/schedule`](../schedule/README.md) |
| `system schema` | prints the operation table of this code as JSON, no Host needed: per operation its `name`, `summary`, `authority`, `access` (`read` or `write`), `destructive` (`work.cancel`, `credentials.set`) and `params` (JSON Schema). `system mcp` takes its tools' `title` and `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint` annotations from the same rows, so the printed table and the MCP tool list cannot differ (tested in [`tests/mcp-schema.test.ts`](tests/mcp-schema.test.ts)) |
| `system status [--repo path] [--state todo\|doing\|done] [--item id] [--json]` | the status of a project (default: the current directory's repository): one line per Item file of `.system/items/` on its `origin/dev` tip (else `dev`), `[x] <id> <title> - done` (a Work for it was merged into `dev` or ended Satisfied; with the last merged Work and its final Artifact, and `; outside failures: N` when its Works had N Outside failures), `doing` (the Work, its step, Account, since when, and its live progress or why it is held) or `todo: nobody`; Item files that could not be read follow as `note:`. Read-only; a `done` Item whose merge commit is not in the running release says `done, not yet released`. `--json` prints `{ items, notes, missing? }` (the Host's `status.items`): each Item as data (`id`, `state`, `blocked`, `claimedBy`, `workId`, `since`, `line`), which callers such as `system items carry` read instead of the lines |
| `system milestone merge <branch> [--repo path] [--worker ref] [--no-run] [--cancel-on-interrupt]` | submit the integration Work of milestone branch `m/<name>` (the bundled `merge` Workflow) and follow it: its Worker merges the branch into the tip of `dev`, and `dev` takes the result only when the checks pass; prints the Work ID; when the Work does not succeed, stderr lists the Items merged into the branch since it was cut |
| `system workers [--repo path...] [--json]` | (`--json`: the view `{ registered, accounts, room?, busy? }` as JSON, nothing else) `registered:` Workers, then each agent account with its CLI version or why it is unavailable, then `[label: <label>, provider account: <id or unknown>]` (a profile that still sets `priority` adds the note that it is ignored; no provider account for a `web` account); the line ends with its runtime in parentheses, which [`web-canary`](../runtime-web/bin/web-canary) reads; indented under it `capabilities:`, `models:`, one `quota:` line (its last quota reading, marked `(from the last attempt)` when an attempt's event told it, or why it is unreadable; see the [agents README](../runtime-cli/README.md#quota)), and `busy: <work> <item or -> (<repository or ->) step <step> since <time>` (with ` uncertain` when lost at start and still holding a slot) or `free`; the last line is `room: <free> of <n> Accounts free`, with the Ready Items of each `--repo` |
| `system workers login <ref> [--cookies <file> \| --remote]` | sign a `web` account in, by a cookie file (read here, sent to the Host), a viewer reached through an SSH tunnel (`--remote`: prints the `ssh -L` line and the URL, waits for Save, Ctrl-C cancels), or a window on the Host's display; then report the signed-in state, never a cookie. Operators only (`workers.login`, `workers.loginRemote`, `workers.loginWait`); the Host finds the Worker by ref in `Capabilities` and calls its `signIn`, so a Runtime without one answers "not supported by runtime <runtime>" |
| `system workers recheck <ref>` | check a `web` account that is quarantined or cooling down (sign-in, Chat mode, temporary chat; nothing is sent) and make it `ready` only when the check passes; exit 1 when it does not. Operators only (`workers.recheck`); the Worker's `recheck`, or "not supported by runtime <runtime>" |
| `system credentials set <NAME>` | read a value without echo (or from piped stdin) and store it in `$DSH_HOME/.credentials.yaml` through the DSH credential API; other entries are kept |
| `system credentials status <NAME...>` | `configured (<source>)` or `not configured` per name, never the value; exit 1 if any is missing |
| `system work submit (--workflow <file> \| --capability <name...>) [--input <id>] [--worker <ref>] [--force] [--no-run] [--cancel-on-interrupt]` | admit Work from a Workflow file (read here, sent as contents with every Workflow file it uses that sits beside it; the Host reads any other from `workflows/` at the input Task's base commit, else its own) or as a direct Task, print its ID, then follow it in the Host until terminal (`--no-run`: admit only); with `--worker` only that Worker may take its Worker steps (refused at admission when it is not registered or lacks a step's capabilities); a Work whose input Task names an Item that already has a running or held Work, or that is Blocked, is refused, naming that Work and its Account, unless `--force` |
| `system work cancel <workId> [--reason r] [--wait]` | stop Work: a running attempt gets SIGTERM, SIGKILL after 30 s, and the Host records the outcome (with `--wait`, follow it until then). Partial output is kept, unaccepted |
| `system work retry [workId] [--step id] [--worker ref] [--reason r] [--held --repo path] [--cancel-on-interrupt]` | run a step of failed, cancelled or held Work again as a new attempt (default: the first Worker step that did not succeed), optionally by one named Worker, starting from the last attempt's partial output; every later step is reset. A verify step (`--step integrate.checks`) is asked again on the same subject and pinned criteria, by a human only (typed confirmation as `approve`), and its earlier verdict stays recorded; with `--held --repo <path> --step <id>`, verifies again every held Work of that repository on that step after one confirmation |
| `system work run <workId> [--cancel-on-interrupt]` | advance admitted or interrupted Work in the Host, following it until terminal |
| `system work wait <workId...> [--any] [--timeout <minutes>] [--json]` | return when every named Work, or with `--any` the first, has ended, is held or awaits approval; prints one line per Work (`<id>  <status>  <reason>`, a held Work without a reason says `awaiting <step>`) or with `--json` one JSON object per Work (`{ id, status, outcome, exitCode, awaiting?, reason? }`), and exits with the code of the Work that decided it (with `--any` the first to end; otherwise the worst among the Works: failed, cancelled, held, succeeded): 0 succeeded, 1 failed, 3 held or awaiting the Operator, 5 cancelled; **4 on timeout** (the Works are printed as they are and stderr says it timed out); **6 when the Host stayed unreachable** (it did not answer before the `--timeout` given; never 0). Reads only, over the read-only connection when the Host is upgrading. Meant to be run as a background command by a session, since MCP notices do not wake an idle one; it reconnects and keeps waiting across a Host restart or a Host that answers slowly for as long as the outage lasts; its own `--timeout` is the only bound |
| `system work show <workId...> [--ndjson]` | the record (events and state) as JSON; of a held Work, above it on stderr the decision (`holdDecision` in [packages/cli/src/hold.ts](src/hold.ts): step, reason, commit or Artifact, the options and the command for each), which `system approve` and `deny` print before their confirmation. One Work ID, or with `--ndjson` any number, one compact record per line in the order given |
| `system work list [--since <iso>] [--json]` | One line per Work: ID, status, pinned spec and its Item when its Task names one; `--since` keeps the Works admitted at or after that time; `--json` prints one array of what `work.list` returns |
| `system work report <workId>` | a Work's measurements as JSON: duration, attempts, time waited for a slot, rate-limited attempts, operator touches (human cancels, retries, decisions), usage (fresh input, cache read, cache write, output), `reopenRounds` (its reopened steps), and each failure classed as an Outside failure (with its cause) or a failure of the change ([the runbook](../../docs/operations/accounts-and-workers.md#attempts-at-once-and-held-slots)) |
| `system work report --since <date> [--until <date>] [--escaped <n>]` | the range report over the Works admitted in the range (`until` excluded; a date with no zone is read as UTC, and stderr says which instant): the headline (`headline`: Items merged per operator act), `unassistedRate`, the five measures of effect (Verified Success Rate, Recurring Failure Rate with `recurringClasses`, Escaped Defect Rate, Cost per Verified Work, Time to Verified Resolution), `toolSecondsPerSecond` and `reopenRounds`, each with its counts; `--escaped` replaces the recorded Escaped defects (MCP `defect_add`) with a count, labelled `source: override (--escaped)`. The fields are in the `work.report` summary (`system schema`) and are computed from the records ([`measures.ts`](../work/src/measures.ts)) |
| `system work replay <workId>` | fold the events again and compare with the stored state; runs nothing; exit 1 on mismatch |
| `system work trace <workId> [--json]` | print what happened to a Work, in order, from stored Artifacts and events and with no model (`work.trace`, also an MCP tool): per Attempt its step, Account, model, start, duration, usage and parsed Attempt log (commands run, files read and written, final statement; or log ID and size only when it has no such events), each verdict with failed `check-run` output tails, each `reopened` event, each effect, and the terminal outcome; `--json` prints the same as data |
| `system --help` | help, exit 0 |

### Observable outcomes and failures

`work submit`, `run`, `retry`, `approve`, `deny`, `milestone merge` and `cancel --wait` return when the Work is
terminal, polling `work.events` every second. Ctrl-C **detaches**: it prints `detached; <work> goes on in the Host` and
exits 0; with `--cancel-on-interrupt` it cancels the Work and follows it to its end. A call that changes something
carries a fresh `commandId`, sent once more with the same one after a timeout (no sign of life from the Host for the
silence bound, 10 minutes; a long call on a live connection is not cut). `approve` and `deny` ask a human at a terminal
to type the exact prefix, then send `approval.decide` as a human. An error is one line, `system: <message>`;
`SYSTEM_DEBUG=1` adds the stack.

Work exit codes: `0` succeeded, `1` failed or refused, `3` held for the operator, `4` not terminal, `5` cancelled, `6` the Host is unreachable (`work wait` past its bound) or its systemd unit is stopped or failed under a follower (`submit`, `run`, `retry`, `approve`, `deny`, `milestone merge`: the Work was not lost, `systemctl --user start system` then `system work wait <id>`). While the unit is starting or restarting a follower waits; with no unit for this home (a Host run by hand) it fails at once with `1`.
Each call records its caller: `human` when stdin is a terminal, otherwise `agent`; `SYSTEM_CALLER=agent` lowers a
terminal to `agent`, nothing raises a pipe to `human`
([ADR-0011](../../docs/decisions/ADR-0011-human-caller-needs-a-terminal.md)). `system work wait` has its own codes
(see its row).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

[`no-dsh.test.ts`](tests/no-dsh.test.ts) shows that loading `lib/client.js` resolves no `@deepseek-ai/*` module. The
package imports the Host through `@system/host-protocol` and the contracts of the other packages, never a row's entry
(the row is this package's own). Only the profile (`@system/cli/row`), `@system/testing` and the bundle depend on this
package.

`buildProgram` takes `Extension`s (`system items`, `items-command.ts`), which `bin.ts` hands to `main`. `bin.ts` imports
`@system/install`, `@system/mcp` and `@system/bootstrap` (through `client.ts`) only for the command that needs them (a
dynamic `import()`); `items-command.ts`, and with it `@system/schedule`, is loaded for every command of the thin client.
The CLI sits above `@system/schedule` and `@system/mcp` (the packages below do not depend on it:
`tests/layering.test.ts`). `release prepare` is `prepareRelease` of `@system/install`.

### Source map

| File | Role |
|---|---|
| [`src/bin.ts`](src/bin.ts) | The entry, `"bin": { "system": "./lib/bin.js" }` (every place that finds the entry reads that field, none hardcodes a path; `node lib/bin.js` runs it, so no executable bit). It chooses a Node `>=24.9` (`nodeChoice` of [`@system/install`](../install/README.md)), then dispatches: `init`, `update` and `update --finish-pending` to `@system/install`, `host --supervise` to the supervisor, `doctor` and `host` to `dsh --profile system`, and every other command to `client.ts`. Before the Node choice it imports only `@system/install/service`, so it loads under an older Node |
| [`src/index.ts`](src/index.ts) | The library entry (`"main"`): re-exports `buildProgram` and its types from `cli.ts` |
| [`src/row.ts`](src/row.ts) | `@system/cli/row`: the `system-app` Cordis row |
| [`src/host-program.ts`](src/host-program.ts) | The commander program of `doctor` and `host` (it depends on `@system/doctor` and `@system/host` by contract only) |
| [`src/cli.ts`](src/cli.ts) | `buildProgram` over a `HostClient`: every command of the table but `doctor`, `host`, `mcp`, `bootstrap` and `items`; `formatTrace`, `exitCode` |
| [`src/hold.ts`](src/hold.ts) | `holdDecision`: pure summary of what a held Work awaits, its options and commands (printed by `work show`, `approve` and `deny`) |
| [`src/outlook.ts`](src/outlook.ts) | `hostAway` and `awayOf`: reads the Host's systemd user unit via `systemctl --user show` when the Host is away |
| [`src/preflight.ts`](src/preflight.ts) | `preflight`: runs `preflight: true` checks of `.system/checks.yaml` selected by files changed against a base |
| [`src/program.ts`](src/program.ts) | `newProgram`, the `system` program that `cli.ts` and `host-program.ts` share |
| [`src/client.ts`](src/client.ts) | `main`, the thin client's entry: `bootstrap` and `mcp` are handled here, the rest goes to `buildProgram` |
| [`src/io.ts`](src/io.ts) | Secrets and confirmation |
| [`src/items-command.ts`](src/items-command.ts) | `itemsCommand`, the commander wiring of `system items carry` over [`@system/schedule`](../schedule/README.md) |
| [`src/remote-url.ts`](src/remote-url.ts) | `remoteUrl`: the URL of the remote a repository names in its `.system/repository.yaml` (`origin` by default), which `bin.ts` hands to `@system/install` |

The `HostClient` (one call policy for the CLI, `system mcp` and `system items`), `openCurrent`, the caller and the error
lines are [`@system/host-protocol/client`](../host-protocol/README.md).

### Tests

[tests](tests) ([tests README](tests/README.md)); the commands through a real Host are the smoke tests of
[`@system/testing`](../testing/README.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Host protocol](../host-protocol/README.md) — the operation table, `HostClient` and the call policy.
- [`@system/host`](../host/README.md) — the Host this client talks to.
- [`@system/install`](../install/README.md) — `init`, `update`, `release prepare` and the Node choice.
- [`@system/mcp`](../mcp/README.md), [`@system/bootstrap`](../bootstrap/README.md),
  [`@system/schedule`](../schedule/README.md), [`@system/doctor`](../doctor/README.md) — the packages behind `system
  mcp`, `bootstrap`, `items carry` and `doctor`.
- [System bundle](../bundle/README.md) — the profile `system init` writes.
- [Install and update](../../docs/operations/install-and-update.md#install-and-start),
  [releases](../../docs/operations/releases.md), [runbook](../../docs/operations/runbook.md),
  [using System from an agent](../../docs/operations/using-system.md#using-system-from-an-agent),
  [scheduled session](../../docs/operations/scheduled-session.md#schedules) — operations.
- [ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md),
  [ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md),
  [ADR-0011](../../docs/decisions/ADR-0011-human-caller-needs-a-terminal.md),
  [ADR-0016](../../docs/decisions/ADR-0016-the-gate-is-enforced-by-reachability.md),
  [ADR-0019](../../docs/decisions/ADR-0019-a-release-is-cut-at-a-commit.md),
  [ADR-0020](../../docs/decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md) — decisions.

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [`@system/mcp`](../mcp/README.md) owns what a session sees.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **No unit started by `init`** — it never enables or starts the units it writes.
- **Schedule `kind: work`** — refused as not built yet ([`@system/schedule`](../schedule/README.md)).
- **Foreground Host outside the default home** — `init` writes no unit there; run `system host` in the foreground.
