# @system/runtime-cli

The `runtime-cli` row: each configured agent CLI account becomes a System Worker
([ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) decisions 4-6,
[ADR-0005](../../docs/decisions/ADR-0005-subscription-tokens-for-workers.md)).

- **Injects:** `capabilities`, `artifacts`, `subprocess` (DSH), `credentials` (DSH). It reads no other Runtime's service or config.
  **Provides:** nothing; each Account is listed and registered through `capabilities` (`system workers`).
- **Accounts:** one config entry per account; an account whose CLI or
  credential is missing is skipped with its reason. Routing is by headroom (see
  Routing by headroom); `system work retry --worker <ref>` names one.
  An account may set `label` (free text for people, e.g. an email). A profile
  that still sets `priority` loads: the field is ignored and `system workers`
  says so. Name refs `<runtime>/<n>` (`claude-code/1`, `codex/1`,
  `antigravity/1`), with `label` the name for people. A retired ref is never
  reused and records keep it; existing refs such as `claude-code/default` stay
  valid. Renaming an Account: see the [runbook](../../docs/operations/accounts-and-workers.md).

```yaml
- id: runtime-cli
  config:
    attemptStallMinutes: 60             # stop an attempt whose output has not grown for this long (default 60); an account may set its own
    # attemptTimeoutMinutes: 480        # optional wall-clock backstop (none by default); an account may set its own
    maxConcurrentAttempts: 1            # row-wide default (1); an account may set its own
    attemptBudget: {inputTokens: 30000000, minutes: 45}  # row-wide default (none); an account may set its own
    quotaCeilingPercent: 80             # 1-100; a window at or above this share used is over (see Routing by headroom)
    accounts:
      - ref: claude-code/default        # <runtime>/<account>
        runtime: claude-code
        label: me@example.com           # free text for people
        claudeHome: claude/default      # holds .claude.json (provider account ID); under $DSH_HOME/system unless absolute; this is the default (claude/<name>)
        capabilities: [develop.implement, research]
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN  # system credentials set <name>
        models: {economy: haiku, standard: sonnet, frontier: opus}  # adds tier.* capabilities
        maxConcurrentAttempts: 2        # attempts of this account at once; default 1
        # sandbox: true                 # off by default: the Runtime's process runs in one bubblewrap layer (adapters/README.md)
      - ref: codex/default
        runtime: codex
        capabilities: [code.tests]
        codexHome: codex/default        # under $DSH_HOME/system unless absolute
      # A second account is another entry with its own ref and credential.
```

### Runtime adapters

Each CLI Runtime has one adapter in `src/adapters/` (`claude-code.ts`, `codex.ts`), found by Runtime name through `adapterFor` in
`src/adapters/index.ts`. It holds that Runtime's invocation and flags, credential staging (`preflight`), output parse, progress, attempt
summary, quota reader and account identity; `agent.ts`, `ask.ts` and `index.ts` ask it and never branch on a Runtime's name
(`tests/adapters.test.ts` fails if one does). Adding a CLI Runtime is writing one adapter and registering it. The `web` Runtime has no
adapter: the `runtime-web` row serves it and owns its Accounts.

### Abilities and grants

A Runtime's **abilities** are declared in code (`RUNTIME_ABILITIES` in `src/runtimes.ts`), not in the profile: Claude Code `repo.read`,
`repo.write`, `web.search`; Codex `repo.read`, `repo.write`; the web Runtime's (`web.search`, `web.browse`) are declared by runtime-web. An Account's capabilities are its Runtime's
abilities plus the Roles and Tiers its `capabilities:` and `models:` grant. `system workers` and `workers.list` show that one list
(`capabilities:`), the one a step is matched against.

The old names (`code-write`, `web-search`, `research.web`, `code.develop`) are gone: one is an unknown capability, and a step needing it is refused at
admission ("no enabled Worker provides ..."). A pinned spec that names one still replays, as replay does not route.

## Account identity

At registration the row reads the provider's own account ID, without a model
turn, from files of the account (never the real `~/.claude`): Claude Code from
`<claudeHome>/.claude.json` `oauthAccount.accountUuid`, else `emailAddress`;
Codex from `tokens.account_id` of `<codexHome>/auth.json`; a `web` account has
none. It is recorded as `providerAccount` and shown by `system workers` and
`workers.list` with `label`; only that field is read, never a
token. When two accounts of a Runtime resolve to the same ID, the later one in
profile order is not registered, with the reason `provider account <id> is
already registered as <first ref>; two refs on one account would count its
quota twice`. An ID that cannot be read leaves the account registered with
`providerAccount` unknown. The operator puts the `.claude.json` of a Claude
account in its `claudeHome`. Registering a Claude Code account creates a missing
`claudeHome` (mode 700), as the row owns it; if it cannot be created the account
stays registered and its quota reason names the directory. A `codexHome` is not
created: Codex needs a signed-in home.

## Quota

A registered Worker's `quota()` (`WorkerPort` in `@system/work/contract`; a listed Account that is not a Worker yet has the same through its listing) says how much of an account's 5-hour and weekly window is used and
when each resets, without a model turn. It spawns only when asked, never at
registration or in a status listing (`Capabilities.statuses()`).

- **Claude Code:** `claude -p --input-format stream-json --output-format stream-json
  --verbose --no-session-persistence --strict-mcp-config` with no prompt and no model,
  started with only `HOME` (the account's `claudeHome`), `TMPDIR`, the account's
  `CLAUDE_CODE_OAUTH_TOKEN`, `PATH`, `LANG`, `LC_ALL` and `TZ`. One stdin line, the
  control request `get_usage` (`skip_behaviors: true`); the `control_response` with that
  `request_id` is the answer. Then stdin is closed and the process group ended.
- **Codex:** `codex app-server` with the account's `CODEX_HOME`: `initialize` (with
  `capabilities: null`), `initialized`, `account/rateLimits/read`. Windows are named by
  length (300 minutes is `five_hour`, 10080 is `seven_day`), never by `primary`/`secondary`.
  The app server may refresh `auth.json` in that `CODEX_HOME`; attempts copy a fresh
  `CODEX_HOME`, so a refresh by the reader can race the copy-back's digest check
  (not changed here).
- **Output:** `{ observedAt, windows: { five_hour?, seven_day? } }`, each window
  `{ percentUsed (0-100), resetsAt? }`, or `{ unreadable: <reason> }`. An answer is readable
  or unreadable as a whole: one malformed entry (a share below 0 or above 100, a window that
  is not an object, a reset in the wrong unit or not a time) makes it unreadable. A reading
  told by attempts' events has `source: 'rate_limit_event'` (see Cache). Only
  `five_hour` and `seven_day` are read: Claude Code's other entries are ignored unvalidated,
  and a Codex window of another length is validated, then ignored. A `web` or unknown ref
  is unreadable.
- **Reset rule:** a reset is dropped (keeping `percentUsed`) only when it is already past
  while the share is 100%, or more than 400 days from the reading (System 1's `PLAUSIBLE_MS`).
  A future reset at 100% is kept.
- **Shape, not version (Item q-1):** an answer is accepted when it matches one JSON Schema
  (Draft 2020-12, Ajv) per reader: at least one 5-hour or weekly window with a used share and a
  reset (Claude `five_hour`/`seven_day` with `utilization` and `resets_at`; Codex `primary`/`secondary`
  with `usedPercent`, `windowDurationMins` 300 or 10080 and `resetsAt`). An answer that does not match
  is `unreadable` with the schema error. `--version` is still asked and kept as `cliVersion` beside a
  readable reading, as evidence; no version list gates a read (Codex 0.171.0 answers like 0.166.0, fixture
  `tests/codex-0.171.0-rate-limits.json`). Only a CLI that cannot be run stops the read.
  A provider `retry-after` in a read's error (`retryAfterMs` on the report) is honoured by the cache,
  as is the reset of a window that is used up: no read before either. Shapes first checked on 2026-11-10 from the installed binaries and
  `codex app-server generate-ts`, **not on a live account**: Claude's `get_usage` and
  `control_response` envelopes, its `{ utilization, resets_at }` windows, and the
  `rate_limit_event` fields `status`, `resetsAt`, `rateLimitType` and `utilization`; Codex's
  `RateLimitWindow`, `GetAccountRateLimitsResponse` and the nullable
  `InitializeParams.capabilities`. Not checked: that a live account answers, that 2.1.322
  starts with no user message (a release check for the operator), and the event's
  `unifiedWindows`, which the Claude reading also comes from (read from a stream-json sample).
- **Silence bound:** a reader waits for its CLI's next output, not for a total time: 2 minutes of silence for a read (and its `--version`), 5 for a probe (a model turn); each line restarts the clock. `quota.readIdleMs` in the row's config replaces both. A read that goes silent is `unreadable` (`the read timed out: no output for <n> ms`), which ranks last and never stops a step from being admitted. The CLI version is the first semantic version (with prerelease) of the `--version` line.
- **Cache:** each reading, readable or `unreadable`, is kept 10 minutes (`quota.ttlMs` in
  the row's config is a test hook); simultaneous asks share one read. The cache does not
  check for an aborted read, and the row passes no abort signal, so an aborted read is kept
  too. Claude Code's `rate_limit_event` lines in an attempt's output give the windows
  `unifiedWindows.five_hour` and `unifiedWindows.seven_day` (the top-level `rateLimitType`
  window only where `unifiedWindows` has no entry for it); `utilization` is a fraction,
  `resetsAt` Unix seconds; a share outside 0 to 1 is ignored, not clamped; `status: rejected`
  with no utilization is 100%. The last event of each window in an attempt is passed on.
  Each such reading is also saved in the Host's store (domain `system_agents`, table `quota`,
  keyed by ref) and read back after a Host restart; a saved window whose reset has passed is
  dropped, and no window left means no reading.
  A readable cached reading takes an event's window and sets `observedAt`, without extending
  the expiry. When `get_usage` answers no plan limits (a `setup-token` token without the
  profile scope, reason `no plan limits: …`) the Account's reading is the windows of its latest
  attempt's events, with `source: 'rate_limit_event'` and `observedAt` at when the attempt told
  them. It is kept past the 10-minute expiry and ages like any reading. An Account with no
  attempt yet stays unreadable, and an event never replaces any other unreadable reason (a
  network failure, a missing token). A readable `get_usage` answer wins. The
  event readings are in memory only, so after a Host restart an Account is unreadable until its
  next attempt.
  **Probe (ss-5):** a Claude Account whose reading is missing (unreadable) or an event reading
  older than 30 minutes is probed when read: `claude -p` with a one-word prompt at its
  `economy` model, in an empty temporary directory, with the Account's own token and HOME, only
  at a verified CLI version. Its first `rate_limit_event` that tells a window is recorded like
  an attempt's (merged, persisted, `source: 'rate_limit_event'`). A probe that fails or tells
  nothing leaves the Account unreadable and never fails a step; at most one probe per 30
  minutes per Account. Codex's own read is already its rate-limit read.
- **Source:** System 1, `/home/tan/workspaces/system-agents` commit `15e2bd5`:
  `packages/plugins/runtime-claude-agent-sdk/src/limits.ts` and
  `packages/plugins/runtime-codex-sdk/src/rate-limits.ts`; not its ledger, pools,
  reservations or per-model windows. Code: the shared part (report types, JSON Schema compiler, probe process, failure shape, cache) is [quota.ts](src/quota.ts); each vendor's reader is its own module in [src/quota/](src/quota/): [claude-code.ts](src/quota/claude-code.ts), [codex.ts](src/quota/codex.ts), [antigravity.ts](src/quota/antigravity.ts); the adapter of a Runtime picks its reader. The reading is
  returned here; routing records the readings it used (below).

`system workers` and the MCP tool `workers.list` show each account's last reading, read
through `quota(ref)` and its cache (never a model turn, never a token): under the account's
line, `quota: 5h 18% (resets 23:03), 7d 10%, read 2 min ago`, ending ` (from the last attempt)` for an
event reading (see Cache), or `quota: unreadable - <reason>`.
The reasons: `a web account has no quota reader`; `no plan limits: API key, third-party provider or no
profile scope` (`get_usage` has no plan limits; a Claude Account may still have an event reading, see Cache);
`its <what> answer does not match the checked schema: …` (the answer's shape is not the checked one); `its token is not configured`;
`its claudeHome <path> does not exist and could not be created` (the home is missing at
read time, so the CLI is never spawned; the row creates it at registration, see Account
identity); `not registered: <why>` or `still registering` for an account that is not up. A status listing never spawns; the Host's `workers` view
reads `Capabilities.accounts()`, which asks each account's `quota()`.

## Routing by headroom

Among the accounts that have every capability of a step and a free slot (the rule is
`rankByHeadroom` in [headroom.ts](../work/src/headroom.ts); the controller reads `quota()` of
each, once per choice):

0. If the step names `prefer` and any free, capable, unlimited account has that capability and
   is not over the ceiling, only those are ranked; otherwise all are. Rules 1-5 apply within the group.

1. The free account with the most headroom (100 minus its fuller window) takes the step; no
   account is preferred by name. An account at or over the ceiling in either window is not chosen.
2. A tie goes to the account with the fewest attempts that UTC day, then registration order.
3. An account whose quota is `unreadable`, and every `web` account, ranks after all readable
   accounts of the group `prefer` selects under the ceiling, but stays usable; ties among them follow rule 2.
4. All over the ceiling and none unreadable: the step does not start and spends no attempt. It
   shows `waiting: quota` with the earliest reset, and is tried again when a slot frees, at
   that reset, or every 5 minutes, whichever comes first.
5. An attempt that fails because its account is out of quota or credits (sc-14) is recorded as
   `limited`, not failed. The account's reading is read again at once (`quota(ref, { fresh })`
   drops the cache) and the account is passed over for every step until its reset, taken from the
   failure's structured `resetsAt` (Claude Code: the full window of its `rate_limit_event`s; Codex and Antigravity state none), else for
   5 hours, even when every reader fails; a readable fresh reading of the account is believed
   over this record (in memory; after a restart quota is read fresh). The step is
   routed again: another account under the ceiling takes it, or with none it waits as in rule 4.
   It spends no attempt or retry.

The ceiling is `quotaCeilingPercent` on the `runtime-cli` row (1 to 100, default 80; another value
refuses every account). The `dispatched` event records each candidate's reason
(`headroom 57% (5h 43%, 7d 31%)`, `over 80% (5h 91%)`,
`quota unreadable: ...`), so replay reads the record and never asks a provider. The 10-minute
cache means a reset is seen at the next reading after it. Claude readings from attempts'
events survive a Host restart (see Cache under [Quota](#quota)).

## Software Engineering policy and the attempt budget

`develop.implement` is a role: the plan and implement steps of the code Workflows ask for it (see the [Workflows README](../workflows/README.md)), so the Claude Code account above takes them. `repo.write` is an ability, not a role.

A `repo.write` attempt runs every command in the foreground (PROP-0007
decision 1): Claude Code gets `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` and
`Monitor` among its disallowed tools, and every Runtime's prompt says to run
each command in the foreground and wait for it (no fixed time cap). When the repository has `.system/checks.yaml` at the base commit, the prompt also tells it to run the checks whose `paths` match its changed files before it finishes. A wait on a background job
re-reads the whole context at each wake: 183M input tokens in one attempt.

`attemptBudget` (decision 2) stops an attempt through the same abort as a
cancel, and fails it with `over budget: input tokens (<n> of <limit>)` or
`over budget: <m> minutes`; its partial output is kept. Input tokens count
cache reads, from the progress read off the stream (`inputTokens`), checked
each time the stream grows. `attemptStallMinutes` (default 60) stops an attempt whose stream has not grown for that long and fails it
`attempt stalled: no output for <n> minutes`; an attempt that keeps working is never cut. `attemptTimeoutMinutes` is an optional wall-clock
backstop with no default, since a run's length depends on load and on the number of checks.

## Model tiers

Tiers are those of System 1: `economy`, `standard`, `frontier`. An account's
`models` maps each tier it offers to a model; each listed tier adds the
capability `tier.<name>`, so a Workflow step asks for one like any other
capability (`capabilities: [repo.write, tier.frontier]`) and preflight refuses
a tier no enabled account offers. A `web` account offers the three tiers when its Site map binds a Power control and it runs the generic Procedures (the `runtime-web` row reports them; see its [README](../runtime-web/README.md)). A step with no tier gets the `standard`
model, or the CLI's default when the account lists none. Each attempt records
the tier, the configured model, and the models the CLI reports it served.

```yaml
      - ref: claude-code/default
        runtime: claude-code
        models: {economy: haiku, standard: sonnet, frontier: opus}
```

Verified on 2026-11-06 with Claude Code 2.1.311: `haiku`, `sonnet` and `opus`
served `claude-haiku-5-5`, `claude-sonnet-5-5` and `claude-opus-5-5`. Codex's
tiers come from the models Codex 0.166.0 lists for this account, by their own
descriptions: `gpt-6-luna` (economy), `gpt-6.1-sol` (standard), `gpt-6-astra`
(frontier). Codex does not report which model served, so only the requested
model is recorded for it.

## One attempt

1. **Workspace** under `$DSH_HOME/system/attempts/<attempt>`: `home/` (the
   agent's throwaway `HOME`), `in/` (inputs that are bytes or JSON; a task's
   `context` under `in/context/`, a conversation as its manifest and parts,
   listed in the prompt as operator-supplied data, not instructions), `out/`
   (output files), `work/`. `work/` is a detached `git worktree` of the exact
   commit an input names (`base` first, then `previous`, then a `git-tree@1` input or a
   task's `base`; a git-tree input that is not the starting point is listed in the
   prompt as a commit of the same repository, to show or cherry-pick), or an empty
   directory. When both `base` and `previous` are given (a refused publish), the
   change of `previous` is cherry-picked, uncommitted, onto `base`; the prompt says
   it is already applied, or, if it conflicted (aborted, tree left at `base`), that
   it must be carried over.
2. **Environment:** every host variable is removed except `PATH`, `LANG`,
   `LC_ALL` and `TZ`; `PATH` starts with the Node the work tree's `engines.node` asks
   for (this process's own Node when it satisfies the range, else the newest one on
   `PATH` or under nvm, fnm, asdf, mise or Volta; the range may use `||`, `x`, `~`, `^`
   and prereleases), as a check's does (fl-3). The agent gets `HOME`, `TMPDIR` and its account's
   credential only: `CLAUDE_CODE_OAUTH_TOKEN`, or a fresh `CODEX_HOME` holding
   a copy of the account's `auth.json`.
3. **Run** through the DSH subprocess service, which owns the process range in
   a user-systemd scope:
   - `claude -p <prompt> --output-format stream-json --verbose [--model <tier's model>] --permission-mode acceptEdits
     --allowedTools Bash WebSearch WebFetch --disallowedTools "Bash(git push:*)" "Bash(gh:*)"`
   - `codex exec --json --ephemeral --ignore-user-config --skip-git-repo-check [-m <model>]
     -s workspace-write -C work --add-dir out <prompt>`
   While it runs, its stdout is read every 0.5 s; when it grew, the attempt
   reports its progress (the adapter's `progress()`: turns, the last tool, tokens so
   far) to the Host, which keeps it in memory only.
4. **Capture**, the same rule for every domain: for a step with `repo.write`
   in a git workspace the first output slot is the working tree, committed on
   the base with a private index as `git-tree@1` and pinned at
   `refs/system/artifacts/<commit>`; every other slot, and every slot of a step
   without `repo.write`, is the file `out/<slot>` as `file@1`. A change such a
   step makes to the checkout is not an output. A missing output fails the attempt.
   A change equal to its base (the tree is the base commit's own) is still
   captured, and the Worker reports its final message beside the outputs; the
   controller then fails the step with "no change: the working tree is the same
   as the base commit <short sha>" and that message, shortened, but only when a
   later verify or effect step takes that output as its subject. Read-only
   steps (the scouts of `maintain.yaml`) name a `checkout` nothing verifies or
   publishes, so an unchanged one stays a success, as does a step declared
   `mayBeEmpty` (a docs step). The exception is a step with
   `retry.rerunUnchanged` that a failing check reopened (sc-9): the check runs
   again on the same change instead.
5. **Record:** usage from the CLI's own output (unknown when absent), summed
   over every turn: a background command's completion notification starts a
   second turn, and Claude Code's `stream-json` prints a `result` for each,
   where its `json` format prints only the last. Claude Code's tokens come
   from each result's `modelUsage`, summed over its models, because that counts
   subagents while `usage` does not; `usage` is the fallback only when a result
   has no `modelUsage`, and `source` says which was used. Fields: the total
   `inputTokens` plus `cacheReadTokens` and `cacheWriteTokens` when the CLI
   splits them (Codex reports no cache writes, so it has no write field), so
   fresh input is the total minus both; and, for Claude Code only, `costUsd`,
   the CLI's client-side API-equivalent estimate (`costUSD` per model, or
   `total_cost_usd`), not what the subscription is billed, present only when
   every result reports one. The last result decides success and the message;
   lines that are not results are ignored. Then the account, CLI path and
   version (asked once, on first use, never at startup), the whole stdout
   (kept to the spawner's 64 MiB capture limit, with a marker line at the end
   when cut there) redacted as a `local-private` log Artifact, and the
   redacted prompt as a `local-private` Artifact (`prompt` beside `log`). The
   log is never handed to another Worker. Usage and the attempt summary
   (tool calls by name, files read and edited, the longest tool calls, the tool-seconds per second
   (parallel calls overlap, so not a share); `unknown` where a Runtime's log does not say; recorded as
   `summary` of the `observed` event and shown by `system work show`) are
   computed from the whole stdout.
6. **Clean up:** the worktree registration and the attempt directory are removed.

**Cancel:** the controller aborts the attempt; DSH sends SIGTERM to the range
and SIGKILL after 30 s. Whatever the attempt left is captured as unaccepted
partial output; `system work retry` hands it to the next attempt as `previous`.

**Exit ends the attempt (WW1c):** the attempt ends when the agent process exits,
never when its pipes close. Its output is then drained and its process range given
`CLOCKS.drainMs` (5 s) to empty; after that the pipes are closed and what is left is
terminated. On 2026-11-07 two Xvfb leaked by a Worker's own tests held a finished
attempt "running" for 33 min, because the Runtime waited for the whole range and its
output to end. [agent.test.ts](tests/agent.test.ts) tests it with a fake agent that
leaves a child holding stdout open.

**Codex auth** (ADR-0005 decision 4, decided by test on 2026-11-06): even
with `--ephemeral`, Codex 0.166.0 writes `memories_1.sqlite`, `state_5.sqlite`,
shell snapshots and logs into `CODEX_HOME`, so a shared directory would carry
state between attempts. Each attempt therefore gets a fresh `CODEX_HOME` with
only `auth.json`; a refreshed `auth.json` is copied back to the account
directory unless that file changed meanwhile. The Host's slots decide how many
attempts of an account run at once (`maxConcurrentAttempts`, default 1; always 1 for a web account, one Chrome profile); the
worker queues nothing itself. Raise the limit for a Codex account only if its
`auth.json` refresh can tolerate it: the copy-back keeps the first refresh and
drops a later one when the file changed meanwhile.

**Lost attempts:** each attempt's CLI is started by a shell that first writes its
process ID to `$DSH_HOME/system/attempts/<attempt>.pid` (`exec` keeps it) and
the worker removes the file when the CLI ends. After a Host is killed, the file
is what `gone(attemptId)` reads: no file, or a pid that no longer exists, means
the process is gone and the attempt's slot may be freed (`Host.settle`); a live
pid keeps it held.

## Verified on this host (2026-11-06)

Linux 5.4 (no Landlock), Claude Code 2.1.311 with a `setup-token` token,
Codex CLI 0.166.0 with a device-auth login: both run headless with a throwaway
`HOME`; Codex's `workspace-write` sandbox works; both report token usage. The quota shapes were checked on 2026-11-10 from the installed binary and `generate-ts`, not on a live account, and the event's `unifiedWindows` is not among them (see Quota).

## The `web` Runtime

The `web` Accounts are not this row's: the optional [`runtime-web` row](../runtime-web/README.md) owns them in its own
`config.accounts` and registers their Workers (ADR-0018 decision 3). A `runtime: web` entry under this row is refused
(`a web Account belongs to the runtime-web row`), and a profile that has one does not start
([how to move](../../docs/operations/accounts-and-workers.md#moving-the-accounts-to-runtime-cli-and-runtime-web)).

## Limits

No egress control (ADR-0004 decision 14). Unless the Account sets `sandbox`, the agent runs as the
operator and could read the operator's files, including the credential store; with it, the process runs inside the
bubblewrap layer of [sandbox.ts](../attempt/src/sandbox.ts) of `@system/attempt` ([ADR-0016](../../docs/decisions/ADR-0016-the-gate-is-enforced-by-reachability.md)).
No retries, and no time limit beyond the attempt's. `--allowedTools Bash` lets Claude Code
run any shell command except `git push` and `gh`.

## Reuse

The git capture technique follows System 1's worktree recorder; see
[`@system/git`](../git/src/index.ts).
