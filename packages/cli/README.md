# @system/cli

The `system` entry and the thin client of the [Host](../host/README.md) ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md),
ADR-0024): every `system` command but `doctor`, `host`
and `mcp` (the [command table](#commands)). Its main (`lib/index.js`, `lib/client.js`) is a library that does not boot DSH:
`lib/client.js` has `main(args, home, runMcp)`, and the test [`no-dsh.test.ts`](tests/no-dsh.test.ts) shows loading it resolves no
`@deepseek-ai/*` module (`bootstrap` is imported only when `system bootstrap` runs). The package also has the `bin` that starts it and
the `system-app` row, as a second entry, `@system/cli/row`.

- `src/bin.ts`: the entry, `"bin": { "system": "./lib/bin.js" }` (npm's field; every place that finds the entry reads it, none hardcodes a path).
  `node lib/bin.js` is how it runs, so the built file needs no executable bit. It chooses a Node `>=24.9` (as `nodeChoice` of
  [`@system/install`](../install/README.md) decides), writes the profile and units (`init`), runs `update` and `host --supervise`, starts `dsh --profile system`
  for `doctor` and `host`, and hands every other command to `client.ts`. It imports only `@system/install/service` before the Node choice, so it loads under an older Node;
- `src/row.ts` (`@system/cli/row`): the `system-app` Cordis row, which `packages/bundle/cordis.patch.yml` mounts, and `src/host-program.ts`, the program of `doctor` and `host`
  (it depends on `@system/doctor` and `@system/host-process` by contract only);

- `src/cli.ts`: `buildProgram` over a `HostClient`, `formatTrace`, `exitCode`;
- `src/program.ts`: `newProgram`, the `system` program the app's `doctor` and `host` commands share (`@system/cli/program`);
- `src/remote.ts`: the `HostClient` over the Host's socket, derived from the operation table (one call policy for the CLI and `system mcp`);
- `src/client.ts`: `main` and `openCurrent`; `src/io.ts`: caller, secrets, confirmation and error lines;
- `release prepare` is `prepareRelease` of `@system/install`;
- `buildProgram` takes `Extension`s: commands of a package that depends on this one (`system items` is [`@system/schedule`](../schedule/README.md)'s), which `bin.ts` hands to `main`; `bin.ts` loads that and `@system/mcp-server` by path, since they depend on this package.

It imports the Host through `@system/host` and the contracts of the other packages, never a row's entry (the row is this package's own). Other
packages import `@system/cli/io`, `@system/cli/remote` and `@system/cli/client`. Tests: [tests](tests); the commands through a real Host are the smoke tests of [`@system/test`](../test/README.md).

## What `system` does

What `system` does ([ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) decision 2):

- `system init` writes `$DSH_HOME/profiles/system/package.json` with the
  [System bundle](../bundle/README.md) as its only bundle (linked from
  this checkout, or for a release of the install from its `current` link), creates an empty operator patch once, and runs
  `dsh plugin --profile system install`.
  On Linux, for the default home only, it also writes the Host's user unit
  `~/.config/systemd/user/system.service`, runs `systemctl --user daemon-reload`
  and `loginctl enable-linger`, and prints the command that enables it (it never
  enables or starts it). `--no-service` or `SYSTEM_NO_SERVICE=1` skips that; any
  other home is told to run `system host` in the foreground.
- `system init --help` and `system update --help` (and `-h`) print what the command does and its options, exit 0 and run nothing.
- For each Schedule file under `~/.system/schedules`, `system init` also writes the user units
  `system-schedule-<name>.service` and `.timer` (and `-check` ones when the file has `checkAt`), rewrites them when the file changed, removes those of a gone file
  and enables none ([the runbook](../../docs/operations/scheduled-session.md#schedules)).
- `system update [--wait <minutes>] [--to <release>]` moves the install (`~/.system`, or
  `SYSTEM_INSTALL`) to the newest commit of `main`, only after that commit
  passed its own required checks as a System Work on this machine (a change
  from the running release, so only the checks whose `paths` match the diff
  run; the first install runs all)
  (`--to <release>` switches `current` back to a release kept in `releases/`, through the switch steps only;
  and `system update --finish-pending`, run by a Host that starts on a release with a pending
  install check: the same check and switch back) ([update.mjs](../install/bin/update.mjs); the
  [install and update](../../docs/operations/install-and-update.md#install-and-start)).
- `system mcp` serves MCP on stdio through [mcp-front.mjs](../mcp-server/bin/mcp-front.mjs): the
  front owns the session's stdio and runs the MCP server of the release `current`
  points to as a child, starting it again when the link moves, so a session that
  began days earlier gets a new release's fixes.
- `system host --supervise` (development, no systemd) stays as a small
  supervisor around `system host` and runs it again (through the install's
  launcher `system`, so a switched `current` is new code) after exit 75, the status of
  a Host that stopped to run new code; any other exit ends it with that status.
  `host` is found after DSH's own options too (`system --patch f host --supervise`).
- `system host` and `system doctor` (and any command led by a DSH flag, such as
  `--patch f host`) run `dsh --profile system <args>`; SIGTERM sent to the
  wrapper reaches DSH, and its exit status is the wrapper's.
- Every other command runs in the thin client of the Host
  ([client.ts](src/client.ts)): it does not boot DSH and needs
  no profile, only a Host on `$DSH_HOME/system/host.sock` and `operator/host.sock`.
- [service.mjs](../install/bin/service.mjs) (typed by [service.d.mts](../install/bin/service.d.mts)) holds the
  decisions that need no DSH: the unit text (`Restart=on-failure` and
  `RestartForceExitStatus=75`), whether init installs it, the supervisor loop,
  the Node choice, and whether this code is a release of the install
  (`installRoot`). A release runs as the install's `current` link: the Host
  watches the code there (`SYSTEM_CODE`) and upgrades when the link moves.

`bin.ts` loads `service.mjs` and `update.mjs` (`system update`) of [@system/install](../install/README.md) through its exports (`@system/install/service`, `@system/install/update`); the MCP front, above, is [mcp-front.mjs](../mcp-server/bin/mcp-front.mjs).

`DSH_HOME` defaults to `~/.dsh`. The wrapper uses the workspace's pinned DSH
launcher and puts the workspace's pinned `pnpm` on `PATH`, because
`dsh plugin` runs pnpm. It needs Node `>=24.9.0`: under an older one it runs the
same command with the newest Node 24 of that version under
`~/.nvm/versions/node/`, or fails naming `nvm install 24`.

## Commands

`system` is a built TypeScript entry of this package: `bin` of its `package.json` names `lib/bin.js`
(`src/bin.ts`), which `node` runs. The `system-app` row (`doctor` and `host`: it reads the launcher's inner arguments through
`@deepseek-ai/dsh-cmdline`, runs one command once DSH has started (`ctx.appReady`), and exits through `ctx.appExit`) is
[`@system/cli/row`](src/row.ts). Every other command runs in the thin client (`lib/client.js` of `@system/cli`), which
does not boot DSH: it connects to
`$DSH_HOME/system/host.sock` and calls the Host's operations (those of the Operator's Authority over `operator/host.sock`, [ADR-0016](../../docs/decisions/ADR-0016-the-gate-is-enforced-by-reachability.md)). Without a Host it
prints `system: the System Host is not running for <home>: ...` and exits 1.

Outside callers do not name a path of the repository: they submit a Workflow by name and run the install's own entry `~/.system/bin/system`.

| Command | Result |
|---|---|
| `system doctor [--json]` | which rows are mounted, a write/read probe of the SQLite storage domain `system_doctor`, and whether a Host answers on the socket (reported, not a failure); exit 0 when every required row is mounted and the probe passes, 1 otherwise |
| `system host` | run as the Host of this home: serve the operation table on `$DSH_HOME/system/host.sock` until SIGTERM or SIGINT, then stop and exit 0, or until the code on disk changes, then finish the running attempts and exit 75 (`--supervise`, handled by `bin.ts` of `@system/cli`, runs it again after 75; see [Upgrading](../../docs/operations/releases.md#upgrading)); one line to stderr at start and stop; a second one on the same home fails with the lock's message (see the [runbook](../../docs/operations/runbook.md)) |
| `system mcp` | a stdio MCP server for an agent client such as Claude Code, run by a small front (`mcp-server/bin/mcp-front.mjs`) that owns the stdio and restarts the server from the install's `current` release when the link moves or the server exits, replaying `initialize` (see [Clients](../../docs/architecture/host.md)); the server: one tool per operation the Host marks `authority: 'caller'`, each forwarded to the Host (`work_submit`'s `workflow` may be the path of a Workflow `.yaml` file on this machine, `~` expanded, read as `--workflow` reads it with the Sub-workflows beside it, or its contents); the initialize result carries `instructions` (in [mcp-server/src/mcp.ts](../mcp-server/src/mcp.ts)) that tell a session how to use System (including the [context pack](../workflows/README.md) a develop Task's instructions are written as); a tool result over 32 KiB is cut with a marker line giving its full size and the call that returns the rest (`artifact.cat` takes `offset` and `maxBytes`, and through MCP reads 24,000 bytes unless `maxBytes` says otherwise; a `work.show` result drops its oldest events first, `omittedEvents`, and `work.events` returns them); the Host and the CLI keep everything; each Work is a resource `system://work/<id>` (read: `work.show`) that can be subscribed to, and the Host's [`work.changed`](../host/README.md#protocol) becomes `notifications/resources/updated` (see the [runbook](../../docs/operations/using-system.md#using-system-from-an-agent)); a session outlives `system update`, so when the Host refuses this process's code, it says hello again with the client of the code under `$SYSTEM_CODE` (the install's `current` link) and continues, without the session restarting (`openCurrent` in [cli/src/client.ts](src/client.ts), which imports the link's real path resolved on every call, because Node pins a symlinked import path to its first target for the life of the process, so a session would otherwise keep loading the release the link held first; a re-exec could not hand over the stdio transport, and the thin client speaks the same protocol). After it recovers on newer code, its tool list is rebuilt from that code's table and `notifications/tools/list_changed` is sent (the server declares `listChanged`); this happens at the first Host call after the update, when the Host refuses |
| `system bootstrap check [--repo path]` | read-only, no Host and no DSH boot (`bootstrapMain` in [@system/bootstrap](../bootstrap/src/bootstrap.ts), run by `lib/client.js`): one line per item, `<item>: ok` or `<item>: fail: <reason>`, exit 1 if any fails. Items: `origin` (a remote `origin` on github.com), `dev` (`origin/dev` or `dev`, read as `status` reads), `checks` (`.system/checks.yaml` on it passes the verifiers' schema), `guard` (some check has no `paths` or one beyond `*.md` and `docs/**`, else a code change would pass with no check run), `status` (STATUS.md passes the strict parser of `packages/work/bin/check-status.ts`), `docs` (when `tools/docs.py` exists, `python3 tools/docs.py check` in a temporary worktree of dev). It writes nothing to the repository's working tree |
| `system bootstrap plan [--repo path]` | read-only, no Host (`bootstrapPlan` in [@system/bootstrap](../bootstrap/src/bootstrap-plan.ts)): prints the file plan of `scripts/bootstrap_docs.py --plan` from the running release, the `bootstrap check` lines, a DRAFT `.system/checks.yaml` from the plain `run:` steps of `.github/workflows/*.yml` (validated against the checks schema; a plain step that only installs or sets up a tool, e.g. `cargo install`, `npm ci`, `rustup target add`, is listed as `setup, not a check: <workflow>/<job>/<step>: <command>`; every other step is listed as `not translated: <workflow>/<job>/<step>: <why>`) and the commands the human runs (create `dev` from `main`, commit the file on dev, push, `bootstrap check`). It writes no file and creates no branch or commit |
| `system artifact put <file> [--media-type t] [--classification c]` | store the file as a `file@1` Artifact (default `local-private`, producer the operator) and print its ID |
| `system artifact show <id>` | the envelope and occurrences as JSON; exit 1 when missing |
| `system artifact cat <id> [--offset <bytes>] [--max-bytes <n>]` | the bytes, from `--offset` (default 0), at most `--max-bytes` (default to the end); read from the Host in parts, so an Artifact over one frame (an Attempt log can be 64 MiB) prints whole; exit 1 when unavailable |
| `system approve <workId...> [--reason r]` | approve what held Work awaits (an effect needing approval, an inconclusive verdict, `approval: operator`) and run it on; a human at a terminal must type the Work ID's first 8 characters; given several Works, it lists them and asks for one confirmation, typing `approve <n>` (`deny <n>`), then decides each in order (a Work that cannot be decided is reported on stderr and the exit status is the first non-zero) |
| `system deny <workId...> --reason r` | deny it; the Work fails. Same terminal confirmation |
| `system task new (--text t \| --file f) [--repo path [--ref r [--against c]]] [--context id...] [--item id]` | store a `task@1` input; with `--repo`, first the exact base commit as `git-tree@1`; each `--context` is a stored Artifact (such as a conversation) the Worker reads as data, not instructions; `--against` records the commit `--ref` is a change from (the base's `parent`; `system update` uses it, so a release is checked by what changed since the running one); `--item` names the Item of the repository's `STATUS.md` the task is for (`task@1` `item`); refused without `--repo` or when `dev` has no line for it; stdout is the Task ID alone, the base commit's ID is a line `base <id>` on stderr |
| `system intent new --title t (--body md \| --body-file f) [--supersedes id] [--settled-by-operator]` | store an `intent@1` Artifact: what the operator settled with a caller session, stored before Items carry it out (`title`, Markdown `body` with Outcome, Why, Constraints and Out of scope, optional `supersedes` naming an earlier `intent@1`); stdout is the Intent's Artifact ID alone |
| `system confirm <artifact-id> --note t [--date d]` | store a `confirmation@1` Artifact (`artifact.confirm`, also an MCP tool): the operator confirmed that stored Artifact (a dataset, a set of labels); counts as an operator act in `work report`; the ID alone on stdout |
| `system release prepare <commit> [--repo path]` | creates and pushes the branch `release/<7 hex of the commit>` at that commit of `dev` (refused when it is not on `dev`'s first-parent history) and writes the release report to stdout as Markdown, from records (`prepareRelease` in [install/src/release.ts](../install/src/release.ts)): the Items and Works merged in `main..<commit>` with Account and cost, the Escaped defects of those Items (`defect.list`), the docs waivers of the range, the non-delegated paths, and "How to revert" with the commit `$SYSTEM_CODE` (default `~/.system/current`) runs; it never merges and never opens the pull request ([releases](../../docs/operations/releases.md), [ADR-0019](../../docs/decisions/ADR-0019-a-release-is-cut-at-a-commit.md) decisions 1 and 2) |
| `system release approve <commit>` | the Operator approves a commit of `dev` for release (`release.approve`, an operator operation on the operator socket only, human at a terminal: type the commit's 7 hex characters); stores a `release-approval@1` Artifact (commit, operator, time), its ID alone on stdout; `work report`'s `releaseViolations` then leaves out a caller's release of that commit ([ADR-0019](../../docs/decisions/ADR-0019-a-release-is-cut-at-a-commit.md) decision 3) |
| `system defect add <item-or-commit> --found-by <work-or-text> --reason t [--date d]` | store an `escaped-defect@1` Artifact (`defect.add`, also an MCP tool): the Item (its ID) or the merge commit (7 to 40 hex characters) that carried a defect, who or what found it, why, and when (default now); `work report --since` counts the recorded defects whose Item was merged in the range (`--escaped <n>` overrides them and the report says so); stdout is the Artifact ID alone |
| `system claim <item> [--repo path] [--force]` | claim an Item of the repository's `STATUS.md` before submitting a Work for it (`item.claim`, also an MCP tool): `status` shows it as `doing`, claimed by the caller's operator ID since when, until a Work for the Item is submitted, which takes the claim over; refused when the Item has no line, has a running or held Work, or another caller claimed it (`--force` takes it over) |
| `system items carry [id] [--repo path...] [--max-parallel n] [--schedule file]` | carry one Item of `STATUS.md` (`id` given), or without an Item ID run one deterministic pass over the given repositories in order (`carryItem` / `carryPass` in [schedule/src/items.ts](src/items.ts), [ADR-0020](../../docs/decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md)): claims Ready Items, stores the Task from the Item's line, picks the Workflow (`develop.yaml` or `<name>.yaml` from `(workflow: <name>)`), runs Works in parallel up to free Accounts (`workers.list` `room`) and `--max-parallel`, retries once on failure with the failed Work's verdict Artifact, picks up Items unblocked by merges, holds a per-repository lock under `$DSH_HOME/system` (gone when the process ends), re-enters Claims and running Works left by a killed pass without submitting twice, stores a Markdown report Artifact (Works, outcome, Account, tokens, cache-read share, cost, and skipped Items with reasons) and prints its ID, exits non-zero when the Host does not answer, a repository's status cannot be read, or a taken Item ended failed, and sends a one-line verdict (date, repositories, counts, report ID, cause on failure) by POST to `SYSTEM_SCHEDULE_NOTIFY_URL` or as `$1` to `SYSTEM_SCHEDULE_NOTIFY_COMMAND` whenever the pass took an Item or failed (never when nothing was Ready; a failing notifier is logged on stderr and does not change the exit code); `--schedule <file>` runs a pass for a Schedule file ([schedule/src/schedule.ts](src/schedule.ts): `kind: items`, `repositories`, `at`, `maxParallel`, `checkAt`; `kind: work` is refused as not built yet) and takes no other selector |
| `system schema` | prints the operation table of this code as JSON, no Host needed: per operation its `name`, `summary`, `authority`, `access` (`read` or `write`), `destructive` (a write that destroys or overwrites: `work.cancel`, `credentials.set`; `destructive: true` on its row) and `params` (JSON Schema). `system mcp` takes its tools' `readOnlyHint` and `destructiveHint` annotations from the same rows (`annotationsOf`), so the printed table and the MCP tool list cannot differ (tested in `tests/schema.test.ts`) |
| `system status [--repo path] [--state todo\|doing\|done] [--item id] [--json]` | the status of a project (default: the current directory's repository): one line per Item of `STATUS.md` on its `origin/dev` tip (else `dev`), `[x] <id> <title> - done` (a Work for it was merged into `dev`, or `[x]` in `STATUS.md`; with the last merged Work and its final Artifact (the merged change or the report; `work show` lists them all), and `; outside failures: N` when its Works had N Outside failures), `doing` (the Work, its step, Account, since when, and its live progress or why it is held) or `todo: nobody`; lines of `STATUS.md` that could not be read follow as `note:`. Read-only (`status`); a `done` Item whose merge commit is not in the running release says `done, not yet released`. `--json` prints `{ items, notes, missing? }` (the Host's `status.items`): each Item as data (`id`, `state`, `blocked`, `claimedBy`, `workId`, `since`, `line`), which callers such as `system items carry` read instead of the lines |
| `system workers [--json]` | (`--json`: the view `{ registered, accounts, room?, busy? }` as JSON, nothing else) registered Workers, and each agent account with its CLI version or why it is unavailable, then `[label: <label>, provider account: <id or unknown>]` (a profile that still sets `priority` adds the note that it is ignored) (no provider account for a `web` account); the line ends with its runtime in parentheses, which `tools/web-canary` reads; then one `quota:` line per account (its last quota reading, marked `(from the last attempt)` when an attempt's event told it, or why it is unreadable; see the [agents README](../runtime-cli/README.md#quota)), and `busy: <work> <item or -> (<repository or ->) step <step> since <time>` (with ` uncertain` when lost at start and still holding a slot) or `free` when idle |
| `system workers login <ref> [--cookies <file> \| --remote]` | sign a `web` account in, by a cookie file (read here, sent to the Host), a viewer reached through an SSH tunnel (`--remote`: prints the `ssh -L` line and the URL, waits for Save, Ctrl-C cancels), or a window on the Host's display; then report the signed-in state, never a cookie. Operators only (`workers.login`, `workers.loginRemote`, `workers.loginWait`); the Host finds the Worker by ref in `Capabilities` and calls its `signIn`, so a Runtime without one answers "not supported by runtime <runtime>" |
| `system workers recheck <ref>` | check a `web` account that is quarantined or cooling down (sign-in, Chat mode, temporary chat; nothing is sent) and make it `ready` only when the check passes; exit 1 when it does not. Operators only (`workers.recheck`); the Worker's `recheck`, or "not supported by runtime <runtime>" |
| `system credentials set <NAME>` | read a value without echo (or from piped stdin) and store it in `$DSH_HOME/.credentials.yaml` through the DSH credential API; other entries are kept |
| `system credentials status <NAME...>` | `configured (<source>)` or `not configured` per name, never the value; exit 1 if any is missing |
| `system work submit (--workflow <file> \| --capability <name...>) [--input <id>] [--worker <ref>] [--force] [--no-run] [--cancel-on-interrupt]` | admit Work from a Workflow file (read here, sent as contents with every Workflow file it uses that sits beside it; the Host reads any other from `workflows/` at the input Task's base commit, else its own) or as a direct Task, print its ID, then follow it in the Host until terminal; with `--worker` only that Worker may take its Worker steps (refused at admission when it is not registered or lacks a step's capabilities); a Work whose input Task names an Item that already has a running or held Work is refused, naming that Work and its Account, unless `--force` |
| `system work cancel <workId> [--reason r] [--wait]` | stop Work: a running attempt gets SIGTERM, SIGKILL after 30 s, and the Host records the outcome (with `--wait`, follow it until then). Partial output is kept, unaccepted |
| `system work retry <workId> [--step id] [--worker ref] [--reason r] [--cancel-on-interrupt]` | run a step of failed, cancelled or held Work again as a new attempt (default: the first Worker step that did not succeed), optionally by one named Worker, starting from the last attempt's partial output; every later step is reset. A verify step (`--step ship.checks`) is asked again on the same subject and pinned criteria, by a human only, and its earlier verdict stays recorded |
| `system work run <workId> [--cancel-on-interrupt]` | advance admitted or interrupted Work in the Host, following it until terminal |
| `system work wait <workId...> [--any] [--timeout <minutes>] [--json]` | return when every named Work, or with `--any` the first, has ended, is held or awaits approval; prints one line per Work (`<id>  <status>  <reason>`, a held Work without a reason says `awaiting <step>`) or with `--json` one JSON object per Work (`{ id, status, outcome, exitCode, awaiting?, reason? }`), and exits with the code of the Work that decided it (with `--any` the first to end; otherwise the worst among the Works: failed, cancelled, held, succeeded): 0 succeeded, 1 failed, 3 held or awaiting the Operator, 5 cancelled; **4 on timeout** (the Works are printed as they are and stderr says it timed out); **6 when the Host stayed unreachable** (it did not answer before the `--timeout` given; never 0). Reads only, over the read-only connection when the Host is upgrading, with the polling of `work run`. Meant to be run as a background command by a session, since MCP notices do not wake an idle one; it reconnects and keeps waiting across a Host restart or a Host that answers slowly for as long as the outage lasts; its own `--timeout` is the only bound |
| `system work show <workId>` | the record (events and state) as JSON; of a held Work, above it on stderr the decision (`holdDecision` in [packages/work/src/hold.ts](../work/src/hold.ts): step, reason, commit or Artifact, the options and the command for each), which `system approve` and `deny` print before their confirmation |
| `system work list [--since <iso>]` | One line per Work: ID, status, pinned spec and its Item when its Task names one; `--since` keeps the Works admitted at or after that time |
| `system work report <workId>` | a Work's measurements (including `reopenRounds`, its reopened steps) |
| `system work report --since <date> [--until <date>] [--escaped <n>]` | the headline measure (`headline`: Items merged per operator act, the sum of `parts`: Intents settled by the operator, confirmations, releases, human touches; `no acts` when there are none) and the five measures of effect over the Works admitted in the range (`until` excluded), each with its counts: Verified Success Rate, Recurring Failure Rate (classes by the failure classifier), Escaped Defect Rate (the recorded `system defect add` defects whose Item was merged in the range; `--escaped` is an override, labelled `source: override (--escaped)`), Cost per Verified Work (unknown costs reported as unknown), Time to Verified Resolution (median, p90), and the attempts' tool-seconds per second (`toolSecondsPerSecond`; not a share: parallel tool calls overlap, so it can pass 1), and `reopenRounds` (reopened steps per Work and in total, the median and p90 over succeeded Works, and `failedAfterCap`: the failed Works the Workflow's `retry` had reopened); computed from the records ([`measures.ts`](../work/src/measures.ts)) |
| `system work report <workId>` | duration, attempts, time waited for a slot, rate-limited attempts, operator touches (human cancels, retries, decisions), usage (fresh input, cache read, cache write, output), with unreported usage counted apart, and each failure classed as an Outside failure (with its cause) or a failure of the change ([the runbook](../../docs/operations/accounts-and-workers.md#attempts-at-once-and-held-slots)) |
| `system work replay <workId>` | fold the events again and compare with the stored state; runs nothing; exit 1 on mismatch |
| `system work trace <workId> [--json]` | print what happened to a Work, in order, from stored Artifacts and events and with no model (`work.trace`, also an MCP tool, bounded at 32 KiB through MCP): per Attempt its step, Account, model, start, duration, usage and parsed Attempt log (commands run, files read and written, final statement; or log ID and size only when it has no such events), each verdict with failed `check-run` output tails, each `reopened` event, each effect, and the terminal outcome; `--json` prints the same as data |
| `system --help` | help, exit 0 |

`work submit`, `run`, `retry`, `approve`, `deny` and `cancel --wait` return when the Work is terminal, polling `work.events` every second. Ctrl-C **detaches**: it prints `detached; <work> goes on in the Host` and exits 0; with `--cancel-on-interrupt` it cancels the Work and follows it to its end. A call that changes something carries a fresh `commandId`, sent once more with the same one after a timeout (no sign of life from the Host for the silence bound, 10 minutes; a long call on a live connection is not cut). `approve` and `deny` ask a human at a terminal to type the exact prefix, then send `approval.decide` as a human. An error is one line, `system: <message>`; `SYSTEM_DEBUG=1` adds the stack.

Work exit codes: `0` succeeded, `1` failed or refused, `3` held for the
operator, `4` not terminal, `5` cancelled. Each call records its caller: `human` when stdin is
a terminal, otherwise `agent`; `SYSTEM_CALLER=agent` lowers a terminal to `agent`, nothing raises a pipe to `human` ([ADR-0011](../../docs/decisions/ADR-0011-human-caller-needs-a-terminal.md)).

- The `system-app` row is [`@system/cli/row`](src/row.ts) (argv parsing for `doctor` and `system host`, the only commands of
  its program, `HostProcess`); the Host itself is the `hostProcess` service of the
  [`@system/host-process`](../host-process/README.md) row. It runs no Work itself.
- [`@system/cli`](README.md) `src/host-program.ts` is the commander program of `doctor` and `host`; the thin client's
  commands, `HostClient`, the entry (`bin.ts`, `client.ts`) and the caller, secrets and error lines are in the same package; `system mcp` is [`@system/mcp-server`](../mcp-server/README.md).
- `system doctor`'s checks are the [`@system/doctor`](../doctor/README.md) row's; the row reads its `doctor` service.

The operator ID is `SYSTEM_OPERATOR_ID`, or the OS user name when unset.

`@system/cli` is built with `corepack pnpm build` into `lib/`, which the profile loads.
