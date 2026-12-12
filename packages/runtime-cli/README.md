---
description: "The runtime-cli row: configured Claude Code, Codex and Antigravity accounts as System Workers, with their quota, routing, budget and attempt rules; read by operators and by authors of a CLI Runtime adapter."
kind: "package-reference"
---

# @system/runtime-cli

## Summary

The `runtime-cli` Cordis row: each configured agent CLI account (Claude Code, Codex, Antigravity) becomes a System
Worker ([ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) decisions 4-6,
[ADR-0005](../../docs/decisions/ADR-0005-subscription-tokens-for-workers.md)). It injects `capabilities`, `artifacts`,
`subprocess` (DSH), `credentials` (DSH) and `storageDomain` (DSH), and provides nothing: each Account is listed and
registered through `capabilities` (`system workers`). It does not own the attempt lifecycle, the workspace, the Sandbox
policy, the spawner, redaction or Node discovery (that is [@system/attempt](../attempt/README.md)), the `web` Runtime
(the [`runtime-web` row](../runtime-web/README.md) owns its Accounts), or the routing rule itself (`rankByHeadroom` in
[headroom.ts](../work/src/headroom.ts) of `@system/work`).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The operator lists one config entry per account under the `runtime-cli` row of the composition
(`packages/bundle/cordis.patch.yml`). An account whose CLI or credential is missing is skipped with its reason.
Routing is by headroom (see Routing by headroom); `system work retry --worker <ref>` names one.

An account may set `label` (free text for people, e.g. an email). A profile that still sets `priority` loads: the field
is ignored and `system workers` says so. Refs are `<runtime>/<n>` (`claude-code/1`); a retired ref is never reused and
records keep it. Renaming an Account: see the [runbook](../../docs/operations/accounts-and-workers.md).

### Composition

Every config field, its unit and default are described on `Config` in [src/index.ts](src/index.ts). An Antigravity
account may set `agyHome`; `quotaGroup` (`gemini` or `3p`) is still accepted and nothing reads it. System runs `agy` only for an attempt, so the Account has no quota reader (`quota: unreadable - no quota reader for <ref>`). Example row:

```yaml
- id: runtime-cli
  config:
    attemptStallMinutes: 60
    # attemptTimeoutMinutes: 480
    maxConcurrentAttempts: 1
    attemptBudget: {inputTokens: 30000000, minutes: 45}
    quotaCeilingPercent: 80
    accounts:
      - ref: claude-code/1
        runtime: claude-code
        label: me@example.com
        claudeHome: claude/1
        capabilities: [develop.implement, research]
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN
        models: {economy: haiku, standard: sonnet, frontier: opus}
        maxConcurrentAttempts: 2
        # sandbox: true
      - ref: codex/1
        runtime: codex
        capabilities: [code.tests]
        codexHome: codex/1
    # attemptData:                      # the operator's data for one repository's Attempts (ADR-0030)
    #   /home/me/workspaces/DNA: {DNA_RESULTS: /home/me/workspaces/DNA/results}
```

`attemptData` maps a repository's absolute path to `{ NAME: value }`. An Attempt whose base is that repository gets the
variables, and each value that is an existing absolute path is bound **read-only** in its Sandbox (never writable; a
path that does not exist binds nothing and keeps its variable). An Attempt of another repository, or with no base, gets
nothing. Only the operator sets it, in the Host profile; names are UPPER_SNAKE_CASE, not `HOME`, `PATH` or `CI`.

### The `web` Runtime

The `web` Accounts are not this row's: the optional [`runtime-web` row](../runtime-web/README.md) owns them
(ADR-0018 decision 3). A profile that lists one under this row does not start
([how to move](../../docs/operations/accounts-and-workers.md#moving-the-accounts-to-runtime-cli-and-runtime-web)); the
row itself refuses it as `unknown runtime web`.

### Abilities and grants

A Runtime's **abilities** are declared in code (`RUNTIME_ABILITIES` in `src/runtimes.ts`), not in the profile: Claude
Code `repo.read`, `repo.write`, `web.search`; Codex and Antigravity `repo.read`, `repo.write`. An Account's capabilities
are its Runtime's abilities plus the Roles and Tiers its `capabilities:` and `models:` grant. `system workers` and
`workers.list` show that one list, the one a step is matched against. A pinned spec that names a capability that no
longer exists still replays, as replay does not route; a new step needing it is refused at admission.

#### `web.search` on Claude Code (ADR-0044 decision 9, first stop condition)

This is the one explanation of the boundary; the runbook and the Workflows README link here.

- **Why Claude Code.** Its invocation already allows `WebSearch` and `WebFetch` explicitly (`allowedTools` in
  `src/adapters/claude-code.ts`) and records both in the attempt's `scope.allowedTools`, next to `sandbox` (whether the
  layer was on). Declaring the Ability adds no tool permission, mount, credential or network switch. The web Runtime
  keeps `web.search` too; `runtime-web` stays optional and off by default.
- **Authority change (2026-12-12, supersedes the 2026-12-07 decision in [PLAN.md](../../PLAN.md)).** Every Claude Code
  Account is now eligible for a step needing `web.search`. Its queries go to the provider and it can fetch untrusted
  public pages. `system workers --json` shows the same capability list admission and dispatch match. To keep a Claude
  Code Account out of research, the operator removes its `tier.*` models or Roles in the profile; the Ability itself is
  not granted per Account.
- **Sandbox.** `sandbox: true` keeps the network ([`packages/attempt/src/sandbox.ts`](../attempt/src/sandbox.ts)): it is a
  filesystem boundary (hidden homes, credentials boundary, a read-only checkout for a step without `repo.write`, a writable
  output directory), not an egress allowlist.
- **Codex is unchanged.** Its invocation passes `--ignore-user-config` and no search option; the upstream CLI has a live
  search flag (`--search`, [OpenAI's source](https://github.com/openai/codex/blob/main/codex-rs/cli/src/main.rs)). Declaring
  the Ability there needs the installed version's `exec` invocation verified, search chosen explicitly under
  `--ignore-user-config`, the resulting tool scope recorded and the same report/sources contract shown; a vendor default is
  not that proof. Its shell is `workspace-write` outside System's Sandbox and `danger-full-access` inside it, and hosted
  search and shell network access are separate boundaries. Antigravity is unchanged too.
- **Routing stays generic.** A research step's candidates are every Account with `web.search`, CLI or web, of any
  Provider; readable CLI headroom ranks before unreadable web quota, and web is used when the CLI cannot take the step.
  `research-lanes` keeps `preferOtherProvider` (it compares Providers, not Runtimes or Accounts) and falls back to the same
  Provider, with the recorded reason, when no other can take a lane. `research.lane` may be granted to a CLI Account;
  `research.synthesis` and `tier.frontier` are still required for the merge.

### Model tiers

Tiers are `economy`, `standard`, `frontier`. An account's `models` maps each tier it offers to a model; each listed tier
adds the capability `tier.<name>`, so a Workflow step asks for one like any other capability
(`capabilities: [repo.write, tier.frontier]`) and preflight refuses a tier no enabled account offers. A step with no
tier gets the `standard` model, or the CLI's default when the account lists none. Each attempt records the tier, the
configured model, and the models the CLI reports it served (Codex reports none, so only the requested model is recorded).

### Account identity

At registration the row reads the provider's own account ID, without a model turn, from files of the account (never the
real `~/.claude`): Claude Code from `<claudeHome>/.claude.json` `oauthAccount.accountUuid`, else `emailAddress`; Codex
from `tokens.account_id` of `<codexHome>/auth.json`. It is recorded as `providerAccount` and shown by `system workers`
and `workers.list` with `label`; only that field is read, never a token. When two accounts of a Runtime resolve to the
same ID, the later one in profile order is not registered, with the reason `provider account <id> is already registered
as <first ref>; two refs on one account would count its quota twice`. An ID that cannot be read leaves the account
registered with `providerAccount` unknown. The operator puts the `.claude.json` of a Claude account in its
`claudeHome`. Registering a Claude Code account creates a missing `claudeHome` (mode 700); if it cannot be created the
account stays registered and its quota reason names the directory. A `codexHome` is not created: Codex needs a signed-in
home with `auth.json`.

### Quota

A registered Worker's `quota()` (`WorkerPort` in `@system/work/contract`; a listed Account that is not a Worker yet has
the same through its listing) says how much of an account's 5-hour and weekly window is used and when each resets,
without a model turn. It spawns only when asked, never at registration or in a status listing
(`Capabilities.statuses()`).

- **Claude Code:** `claude -p --input-format stream-json --output-format stream-json --verbose --no-session-persistence
  --strict-mcp-config` with no prompt and no model, started with only `HOME` (the account's `claudeHome`), `TMPDIR`,
  the account's `CLAUDE_CODE_OAUTH_TOKEN`, `PATH`, `LANG`, `LC_ALL` and `TZ`. One stdin line, the control request
  `get_usage`; the `control_response` with that `request_id` is the answer.
- **Codex:** `codex app-server` with the account's `CODEX_HOME`: `initialize`, `initialized`,
  `account/rateLimits/read`. Windows are named by length (300 minutes is `five_hour`, 10080 is `seven_day`), never by
  `primary`/`secondary`. The app server may refresh `auth.json` in that `CODEX_HOME` (see Known Limitations).
- **Output:** `{ observedAt, windows: { five_hour?, seven_day? } }`, each window `{ percentUsed (0-100), resetsAt? }`, or
  `{ unreadable: <reason> }`. An answer is readable or unreadable as a whole: one malformed entry makes it unreadable.
  Only `five_hour` and `seven_day` are read. A `web` or unknown ref is unreadable.
- **Reset rule:** a reset is dropped (keeping `percentUsed`) only when it is already past while the share is 100%, or
  more than 400 days from the reading (`PLAUSIBLE_MS` in [quota.ts](src/quota.ts)). A future reset at 100% is kept.
- **Shape, not version:** an answer is accepted when it matches one JSON Schema (Draft 2020-12, Ajv) per reader: at
  least one 5-hour or weekly window with a used share and a reset (Claude `five_hour`/`seven_day` with `utilization` and
  `resets_at`; Codex `primary`/`secondary` with `usedPercent`, `windowDurationMins` 300 or 10080 and `resetsAt`). An
  answer that does not match is `unreadable` with the schema error. `--version` is asked and kept as `cliVersion` beside
  a readable reading, as evidence; no version list gates a read. A provider `retry-after` in a read's error
  (`retryAfterMs`) is honoured by the cache, as is the reset of a window that is used up: no read before either.
- **Silence bound:** a reader waits for its CLI's next output, not for a total time: `CLOCKS.quotaReadIdleMs` (2
  minutes) for a read, `CLOCKS.quotaProbeIdleMs` (5) for a probe (a model turn); each line restarts the clock.
  `quota.readIdleMs` in the row's config replaces both. A read that goes silent is `unreadable` (`the read timed out: no
  output for <n> ms`), which ranks last and never stops a step from being admitted.
- **Cache:** each reading, readable or `unreadable`, is kept `CLOCKS.quotaTtlMs` (10 minutes; `quota.ttlMs` is a test
  hook); simultaneous asks share one read. Claude Code's `rate_limit_event` lines in an attempt's output give the
  windows `unifiedWindows.five_hour` and `unifiedWindows.seven_day`; `utilization` is a fraction, `resetsAt` Unix
  seconds; a share outside 0 to 1 is ignored, not clamped; `status: rejected` with no utilization is 100%. The last
  event of each window in an attempt is passed on. Each such reading is saved in the Host's store (domain
  `system_agents`, table `quota`, keyed by ref) and read back after a Host restart; a saved window whose reset has
  passed is dropped. When `get_usage` answers no plan limits (a `setup-token` token without the profile scope, reason
  `no plan limits: ...`) the Account's reading is the windows of its latest attempt's events, with `source:
  'rate_limit_event'`; it is kept past the 10-minute expiry and ages like any reading. An event never replaces any other
  unreadable reason (a network failure, a missing token), and a readable `get_usage` answer wins.
  **Probe:** a Claude Account whose reading is missing or an event reading older than `CLOCKS.quotaProbeStaleMs` (30
  minutes) is probed when read: `claude -p` with a one-word prompt at its `economy` model, in an empty temporary
  directory, with the Account's own token and HOME. Its first `rate_limit_event` that tells a window is recorded like an
  attempt's. A probe that fails or tells nothing leaves the Account unreadable and never fails a step; at most one probe
  per 30 minutes per Account. Codex's and Antigravity's own read is already their rate-limit read.
- **Code:** the shared part (report types, JSON Schema compiler, probe process, failure shape, cache) is
  [quota.ts](src/quota.ts); each vendor's reader is a module of [src/quota/](src/quota/README.md); the adapter of a
  Runtime picks its reader. The reading is returned here; routing records the readings it used.

`system workers` and the MCP tool `workers.list` show each account's last reading, read through `quota(ref)` and its
cache (never a model turn, never a token): under the account's line, `quota: 5h 18% (resets 23:03), 7d 10%, read 2 min
ago`, ending ` (from the last attempt)` for an event reading, or `quota: unreadable - <reason>`. The reasons: `a web
account has no quota reader`; `no plan limits: API key, third-party provider or no profile scope`;
`its <what> answer does not match the checked schema: ...`; `its token is not configured`; `its claudeHome <path> does
not exist and could not be created`; `signed out` (a read failed with an authentication error, until a later read
succeeds; or an Attempt failed `signed-out`, until the credential `tokenRef` names changes or a later read or Attempt succeeds. A `setup-token`
token's quota read says "no plan limits", so only the Attempt shows it. The Account keeps a sha256 digest of that credential in memory, never
the value; an Account with no `tokenRef` leaves only on a success); `not registered: <why>` or `still registering` for an account that is not up.

### Routing by headroom

Among the accounts that have every capability of a step and a free slot (the rule is `rankByHeadroom` in
[headroom.ts](../work/src/headroom.ts); the controller reads `quota()` of each, once per choice):

0. If the step names `preferOtherProvider` and any free, capable, unlimited account of a Provider other than those
   the named steps were last dispatched to can take it, only those accounts are ranked; otherwise all are, and the
   chosen account's reason ends `; no Account of another Provider than <names> could take the step`. An account's
   Provider is its Runtime's (`anthropic`, `openai`, `google`; a `web` account's is its Site's, the UI map's
   `site.provider`). Rules 1-5 apply within the group.
1. The free account with the most headroom (100 minus its fuller window) takes the step; no account is preferred by
   name. An account at or over the ceiling in either window is not chosen.
2. A tie goes to the account with the fewest attempts that UTC day, then registration order.
3. An account whose quota is `unreadable`, and every `web` account, ranks after all readable accounts of the group
   under the ceiling, but stays usable; ties among them follow rule 2.
4. All over the ceiling and none unreadable: the step does not start and spends no attempt. It shows `waiting: quota`
   with the earliest reset, and is tried again when a slot frees, at that reset, or every `CLOCKS.quotaRetryMs` (5
   minutes), whichever comes first.
5. An attempt that fails because its account is out of quota or credits is recorded as `limited`, not failed. The
   account's reading is read again at once (`quota(ref, { fresh })` drops the cache) and the account is passed over for
   every step until its reset, taken from the failure's structured `resetsAt` (Claude Code: the full window of its
   `rate_limit_event`s; Codex and Antigravity state none), else for `CLOCKS.accountLimitMs` (5 hours), even when every
   reader fails; a readable fresh reading of the account is believed over this record (in memory; after a restart quota
   is read fresh). The step is routed again: another account under the ceiling takes it, or with none it waits as in
   rule 4. It spends no attempt or retry.

The ceiling is `quotaCeilingPercent` on the `runtime-cli` row (1 to 100, default 80; another value refuses every
account). The `dispatched` event records each candidate's reason (`headroom 57% (5h 43%, 7d 31%)`, `over 80% (5h 91%)`,
`quota unreadable: ...`), so replay reads the record and never asks a provider.

### Software Engineering policy and the attempt budget

`develop.implement` is a role: the plan and implement steps of the code Workflows ask for it (see the
[Workflows README](../workflows/README.md)), so the Claude Code account above takes them. `repo.write` is an ability,
not a role.

A `repo.write` attempt runs every command in the foreground (PROP-0007 decision 1): Claude Code gets
`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` and `Monitor` among its disallowed tools, and every Runtime's prompt says to
run each command in the foreground and wait for it (no fixed time cap). When the repository has `.system/checks.yaml`
at the base commit, the prompt also tells it to run the checks that apply before it finishes.

`attemptBudget` (decision 2) stops an attempt through the same abort as a cancel, and fails it with
`over budget: input tokens (<n> of <limit>)` or `over budget: <m> minutes`; its partial output is kept. Input tokens
count cache reads, from the progress read off the stream (`inputTokens`), checked each time the stream grows.
`attemptStallMinutes` (default 60) stops an attempt whose stream has not grown for that long and fails it
`attempt stalled: no output for <n> minutes`; an attempt that keeps working is never cut. `attemptTimeoutMinutes` is an
optional wall-clock backstop with no default, since a run's length depends on load and on the number of checks.

### Cancel, exit and lost attempts

**Cancel:** the controller aborts the attempt; DSH sends SIGTERM to the range and SIGKILL after `CLOCKS.attemptGraceMs`
(30 s). Whatever the attempt left is captured as unaccepted partial output; `system work retry` hands it to the next
attempt as `previous`.

**Exit ends the attempt:** the attempt ends when the agent process exits, never when its pipes close. Its output is then
drained and its process range given `CLOCKS.drainMs` (5 s) to empty; after that the pipes are closed and what is left is
terminated. [agent.test.ts](tests/agent.test.ts) tests it with a fake agent that leaves a child holding stdout open.

**Lost attempts:** each attempt's CLI is started by a shell that first writes its process ID to
`$DSH_HOME/system/attempts/<attempt>.pid` (`exec` keeps it) and the worker removes the file when the CLI ends. After a
Host is killed, the file is what `gone(attemptId)` reads: no file, or a pid that no longer exists, means the process is
gone and the attempt's slot may be freed (`Host.settle`); a live pid keeps it held.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

Each CLI Runtime has one adapter in `src/adapters/`, found by Runtime name through `adapterFor` in
`src/adapters/index.ts`. It holds that Runtime's invocation and flags, credential staging (`preflight`), output parse,
progress, attempt summary, quota reader and account identity; `agent.ts` and `index.ts` ask it and never branch on a
Runtime's name (`tests/adapters.test.ts` fails if one does). Adding a CLI Runtime is writing one adapter and registering
it.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The Cordis row: exports only `apply`, `name`, `inject`, `Config`; accounts, DSH subprocess and credentials |
| [`src/agent.ts`](src/agent.ts) | One account as a `WorkerPort`, behind a `Spawner` seam |
| [`src/prompt.ts`](src/prompt.ts) | The Worker prompt text (`prompt()`) |
| [`src/reopen.ts`](src/reopen.ts) | The layout of a reopened step's inputs (`reopen`): the failure files and the carry-over of a previous change, which `runAttempt` calls |
| [`src/runtimes.ts`](src/runtimes.ts) | `RUNTIME_ABILITIES`, the `Invocation` and `Parsed` types, the attempt's base environment |
| [`src/adapters/`](src/adapters/README.md) | One adapter per CLI Runtime and the registry; `final-result.ts` is the shared final-result schema |
| [`src/quota.ts`](src/quota.ts), [`src/quota/`](src/quota/README.md) | Shared quota part and one reader per vendor |
| [`src/identity.ts`](src/identity.ts) | Provider account ID readers (Claude Code, Codex) |
| [`src/exclusive-home.ts`](src/exclusive-home.ts) | Runs one job at a time per sign-in home (`exclusiveHome`) |
| [`src/vendor-text.ts`](src/vendor-text.ts) | The one place a vendor's message text is read into failure fields |
| [`src/contract.ts`](src/contract.ts) | What other packages import (`@system/runtime-cli/contract`, ADR-0017): the `QuotaReport` type |

The directory READMEs are [src/README.md](src/README.md), [src/adapters/README.md](src/adapters/README.md) and
[src/quota/README.md](src/quota/README.md).

### One attempt

1. **Workspace** under `$DSH_HOME/system/attempts/<attempt>`: `home/` (the agent's throwaway `HOME`), `in/` (inputs that
   are bytes or JSON; a task's `context` under `in/context/`, listed in the prompt as operator-supplied data, not
   instructions), `out/` (output files), `work/`. `work/` is a detached `git worktree` of the exact commit an input
   names (`base` first, then `previous`, then a `git-tree@1` input or a task's `base`), or an empty directory. When both
   `base` and `previous` are given (a refused publish), the change of `previous` is cherry-picked, uncommitted, onto
   `base`; the prompt says it is already applied, or, if it conflicted (aborted, tree left at `base`), that it must be
   carried over.
2. **Environment:** every host variable is removed except `PATH`, `LANG`, `LC_ALL` and `TZ`; `PATH` starts with the Node
   the work tree's `engines.node` asks for (as a check's does). The agent gets `HOME`, `TMPDIR`, a `GIT_SSH_COMMAND`
   that refuses to push, and its account's credential only: `CLAUDE_CODE_OAUTH_TOKEN`, or a fresh `CODEX_HOME` holding a
   copy of the account's `auth.json`.
3. **Run** through the DSH subprocess service, which owns the process range in a user-systemd scope; the argv is each
   adapter's `invocation()` (see Model Experience). While it runs, its stdout is read every `CLOCKS.attemptProgressMs`
   (0.5 s); when it grew, the attempt reports its progress (the adapter's `progress()`) to the Host, which keeps it in
   memory only.
4. **Capture**, the same rule for every domain: for a step with `repo.write` in a git workspace the first output slot is
   the working tree, committed on the base with a private index as `git-tree@1` and pinned at
   `refs/system/artifacts/<commit>`; every other slot, and every slot of a step without `repo.write`, is the file
   `out/<slot>` as `file@1`. A change such a step makes to the checkout is not an output. A missing output fails the
   attempt. A change equal to its base is still captured, and the Worker reports its final message beside the outputs;
   the controller then fails the step with "no change: the working tree is the same as the base commit <short sha>"
   only when a later verify or effect step takes that output as its subject. Read-only steps and a step declared
   `mayBeEmpty` keep an unchanged output as a success; a step with `retry.rerunUnchanged` that a failing check reopened
   runs the check again on the same change.
5. **Record:** usage from the CLI's own output (unknown when absent), summed over every turn (Claude Code's
   `stream-json` prints a `result` for each turn). Claude Code's tokens come from each result's `modelUsage`, summed over
   its models, because that counts subagents while `usage` does not; `usage` is the fallback, and `source` says which
   was used. Fields: the total `inputTokens` plus `cacheReadTokens` and `cacheWriteTokens` when the CLI splits them, so
   fresh input is the total minus both; and, for Claude Code only, `costUsd`, the CLI's client-side API-equivalent
   estimate, present only when every result reports one. The last result decides success and the message. Then the
   account, CLI path and version (asked once, on first use), the whole stdout (kept to the spawner's 64 MiB capture
   limit) redacted as a `local-private` log Artifact, and the redacted prompt as a `local-private` Artifact. The log is
   never handed to another Worker. The attempt summary (tool calls by name, files read and edited, the longest tool
   calls; `unknown` where a Runtime's log does not say) is recorded as `summary` of the `observed` event and shown by
   `system work show`.
6. **Clean up:** the worktree registration and the attempt directory are removed.

### Codex auth

ADR-0005 decision 4: even with `--ephemeral`, Codex writes sqlite state, shell snapshots and logs into `CODEX_HOME`, so
a shared directory would carry state between attempts. Each attempt therefore gets a fresh `CODEX_HOME` with only
`auth.json`; a refreshed `auth.json` is copied back to the account directory unless that file changed meanwhile. It is read once
through `readSafe` under the attempt directory; an absent, linked, hard-linked or non-regular file, or a replaced
`codex-home`, leaves the account's login unchanged. The
Host's slots decide how many attempts of an account run at once (`maxConcurrentAttempts`, default 1); the worker queues
nothing itself.

### Tests

[tests/README.md](tests/README.md) describes the fake agent ([fake-agent.mjs](tests/fake-agent.mjs)) and each test
file; the attempt lifecycle both Runtimes share is specified in [@system/attempt](../attempt/tests/README.md). The
booted profile is covered by [packages/testing/smoke/agents.test.ts](../testing/smoke/README.md), and the real CLIs by
the credential-gated `packages/testing/smoke/real-agents.test.ts`. The synthetic quota fixtures and CLIs live in
[test support](../testing/support/README.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) — MVP-0 operating decisions 4-6 (Workers),
  decision 14 (no egress control).
- [ADR-0005](../../docs/decisions/ADR-0005-subscription-tokens-for-workers.md) — subscription tokens for Workers.
- [ADR-0016](../../docs/decisions/ADR-0016-the-gate-is-enforced-by-reachability.md) — the Sandbox layer behind the
  `sandbox` option.
- [Accounts and Workers runbook](../../docs/operations/accounts-and-workers.md) — renaming and moving Accounts.
- [@system/attempt](../attempt/README.md) — the attempt lifecycle, workspace, Sandbox policy and spawner.
- [runtime-web](../runtime-web/README.md) — the `web` Runtime and its Accounts.
- [work](../work/README.md) — `rankByHeadroom` and the controller that routes.
- [workflows](../workflows/README.md) — the Workflows whose steps ask for the roles and tiers.

-----

<a id="model-experience"></a>
## Model Experience

### Direct consumer

This row starts Claude Code, Codex and Antigravity for each attempt and passes them the Worker prompt, written by
`prompt()` in [`src/prompt.ts`](src/prompt.ts), and the flags of each adapter's `invocation()`.

- **The prompt**, in this order: "You are a Worker for System, a work control plane. Complete this one step, then
  stop."; the step ID; the Task's instructions (`(no written instructions; use the inputs)` when there are none); the
  step's own instructions and, when the step runs again, why; the listed inputs (read-only) with their paths; the
  context files (read-only, labelled operator-supplied data, not instructions, each with its Artifact ID and kind, to
  be cited exactly and never guessed); the working directory, and for a `repo.write` step the commit it checks out and
  that its working-tree changes are captured as the named output (it may commit but not push or open pull requests);
  the output files to write in `out/` and the optional ones; the line "Do not read or change anything outside these
  directories unless the instructions require it."; for a `repo.write` step the foreground rule and, when
  `.system/checks.yaml` exists at the base, the line telling it to run focused tests, build and typecheck before it
  finishes and to leave the full suite to the checks step.
- **Flags:**
  - `claude -p <prompt> --output-format stream-json --verbose [--model <m>] --permission-mode acceptEdits --add-dir <in>
    --add-dir <out> --json-schema <final-result schema> --allowedTools Bash WebSearch WebFetch --disallowedTools
    "Bash(git push:*)" "Bash(git stash:*)" "Bash(gh:*)" [Monitor]`
  - `codex exec --json --ephemeral --ignore-user-config --skip-git-repo-check [-m <m>] -s workspace-write -C <work>
    --add-dir <out> --output-schema <root>/final-result.schema.json -o <root>/final-result.json <prompt>`
  - `agy -p <prompt> --output-format stream-json [--model <m>] --mode accept-edits [--sandbox] --add-dir <in> --add-dir
    <out> --json-schema <final-result schema>` (`--sandbox` unless the Account sets `sandbox`; details in
    [src/adapters/README.md](src/adapters/README.md))
- **Environment:** only `HOME`, `TMPDIR`, `PATH`, `LANG`, `LC_ALL`, `TZ`, the account's credential and a
  `GIT_SSH_COMMAND` that refuses to push.
- **A final result:** each Runtime is given the `{status: done|blocked, reason}` schema; `blocked` fails the attempt
  with the Worker's own reason.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **No egress control** — ADR-0004 decision 14. Unless the Account sets `sandbox`, the agent runs as the operator and
  could read the operator's files, including the credential store; with it, the process runs inside the bubblewrap
  layer of [sandbox.ts](../attempt/src/sandbox.ts) of `@system/attempt`
  ([ADR-0016](../../docs/decisions/ADR-0016-the-gate-is-enforced-by-reachability.md)).
- **`--allowedTools Bash`** lets Claude Code run any shell command except `git push`, `git stash` and `gh`.
- **Quota shapes not checked on a live account** — the `get_usage` and `rate_limit_event` shapes were taken from the
  installed binaries and a generated schema, not a live answer: that a live account answers, that the CLI starts with no
  user message, and the event's `unifiedWindows` are unconfirmed.
- **Codex auth refresh** — the quota reader's `app-server` may refresh `auth.json` while an attempt copies a fresh
  `CODEX_HOME`, so the copy-back's digest check can race it. Raise a Codex account's `maxConcurrentAttempts` only if its
  `auth.json` refresh tolerates it: the copy-back keeps the first refresh and drops a later one.
- **Quota event readings are in memory only** (except the Claude ones saved in `system_agents`): after a Host restart
  an Account with no saved window is unreadable until its next attempt.
