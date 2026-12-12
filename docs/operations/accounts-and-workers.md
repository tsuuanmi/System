---
type: operations
status: active
reviewed: 2026-11-28
summary: The profile config, Accounts and their slots, and the Antigravity and web Workers.
covers: [packages/bundle/system-web-canary.service, packages/bundle/system-web-canary.timer]
---

# Accounts and Workers

Part of the [runbook](runbook.md).

## Changing the profile's config

An entry of the profile's own patch (`$DSH_HOME/profiles/system/cordis.patch.yml`,
or a `--patch` file) changes the bundle's `config` of that row instead of
replacing it; the merge rules are in the [patches README](../../patches/README.md).
So one account is changed, added or removed alone:

```yaml
- id: runtime-cli
  config:
    accounts:
      - ref: codex/1                # change: only what is named
        capabilities: [develop.implement, brainstorm.idea]
      - ref: codex/2                 # add
        runtime: codex
        capabilities: [brainstorm.idea]
      - ref: claude-code/1          # remove
        $patch: delete
```

Each Runtime owns its Accounts in its own row: `runtime-cli` holds the CLI Accounts (`claude-code`, `codex`,
`antigravity`), `runtime-web` the `web` ones ([The web account](#the-web-account)). A row patched by its old id
(`agents`, `web-worker`) matches nothing, so such a profile is refused at start: see
[Moving the Accounts to runtime-cli and runtime-web](#moving-the-accounts-to-runtime-cli-and-runtime-web).

A list of names (such as `capabilities`) is replaced whole. `$patch: replace`
in the `config` takes it whole, as the overlay used to. `system workers` shows
the accounts that result.

The `verifiers` row's `checkEnv` gives every `code.required-checks` check
variables of the machine, on top of its minimal environment (`PATH`, `LANG`, a
throwaway `HOME`, `CI=1`). A repository whose toolchain lives under the user's
home, such as DNA (Rust, `rust-toolchain.toml`), needs it:

```yaml
- id: verifiers
  config:
    checkEnv:
      RUSTUP_HOME: /home/alice/.rustup
      CARGO_HOME: /home/alice/.cache/system-cargo-home
      UV_CACHE_DIR: /home/alice/.cache/uv
    checkWritable: [CARGO_HOME, UV_CACHE_DIR]
```

`CARGO_HOME` here is the checks' own, not `~/.cargo`: cargo writes it (crates a
changed `Cargo.lock` names, cargo-deny's and cargo-audit's advisory databases),
and it holds no program. `cargo` and its subcommands still come from
`~/.cargo/bin` on `PATH`, read-only. A tool that writes `RUSTUP_HOME` (such as
`rustup toolchain install` of a toolchain that is already there) fails: the
repository's script installs a toolchain only when it is missing.

Do not set `CARGO_TARGET_DIR`: each check then builds in its own worktree's
`target/`. A target directory shared by checks that run at once on different
worktrees lets cargo reuse a binary another worktree built, so a verdict can
judge another Work's code (seen on 2026-12-08, Escaped defect of 31af1ec4).

In the checks' Sandbox the home is hidden, so each `checkEnv` value that is an absolute path that exists is bound
(read-only unless its name is in `checkWritable`; a link is bound by its real path and given to the check as that real path). Write the paths out as absolute paths (no `~`).
A named path, a credential included, is readable by every check, and checks have the network. A writable path
persists, is shared input to the verdicts of every Work and repository, and must hold no program the Host runs (not `RUSTUP_HOME`, nor a `CARGO_HOME` whose `bin/` holds `cargo`).

- Which paths are bound, left unbound or refused (before the checkout as an `error` verdict, or at each check with cause `load`) is in the [verifiers README](../../packages/verifiers/README.md#the-sandbox-item-sbx-6).
- The paths are resolved once, before the checks run, and every check binds that list. A directory a check creates later under a writable path is not bound by a later check.

A Worker's Attempt gets the same for its own repository through the `runtime-cli` row's `attemptData` (ADR-0030):
`{ <repository path>: { NAME: value } }`, the variables given and each existing absolute path bound read-only, never writable; see the [runtime-cli README](../../packages/runtime-cli/README.md#composition).
- A writable file is bound by its inode, so a tool that replaces it by rename fails there; bind its directory instead.

These validations run only with a Sandbox (the check that a `*_HOME` or `*_DIR` path exists runs without one).
A revert to the release before loads a row with `checkWritable` (schemastery keeps a key it does not know; checked on 2026-12-08), ignores it and binds no `checkEnv` path; passes made under a writable path are not reused there.

The names allowed, what a `check-run@1` records and `maxConcurrentChecks` (how many
`code.required-checks` runs go at once on the machine) are in the
[verifiers README](../../packages/verifiers/README.md); the others show as waiting for a check slot in `work show`
and `system status`.

## Attempts at once, and held slots

Account refs and labels, and the refusal of two accounts on one provider account, are in the
[agents README](../../packages/runtime-cli/README.md#account-identity).

**Renaming an Account.** Wait until no Work runs (nothing is stopped for it), then:

1. Edit the `ref` in `~/.system/profile.yml`.
2. Move the Account's directory under `~/.dsh/system` to the new name: `claude/<name>` (Claude Code's `claudeHome`),
   `codex/<name>` (Codex's `codexHome`), or `web/<site>/<name>` (the browser profile of a web Account). An Account that
   sets `claudeHome`, `codexHome` or `profileDir` itself keeps that path; move it only if you want it renamed.
3. Keep the credential names (`tokenRef`) as they are.
4. Restart the Host and check `system workers`: the new ref is `available`.

The old ref is retired: do not give it to another Account. Records keep it.

The bundled Accounts were `claude-code/default` and `codex/default` until the release after `fa5741a`; they are
`claude-code/1` and `codex/1`. A profile that names the old refs renames its rows as above, or the old refs become
Accounts of their own beside the bundled ones.

An Account whose quota read fails with an authentication error (Claude Code
"Please run /login", Codex "Not logged in") is `unavailable - signed out`: it takes no step, and a step
waits when no other Account is left, until a later read succeeds. A quota that is
merely unknown (no window, a web Account) does not make an Account unavailable.
A step that fails with such a text is an Outside failure with cause `signed-out`.
An Antigravity Account has no quota read (System runs `agy` only for an attempt), so
a sign-out is found by a failed attempt, which marks the Account until a later attempt succeeds.

An attempt that fails with the provider's lock (failure kind `locked`: Antigravity's "disabled in this
account for violation of Terms of Service") stores the lock under the Account's ref in the `system_agents`
domain, so a Host restart and an update keep it. The Account is then `unavailable - locked by its provider`,
nothing spawns its CLI to read its quota (`quota: unreadable - locked by its provider`), and routing selects
neither it nor another Account of the same Runtime (the first part of the ref: `antigravity/2` when
`antigravity/1` is locked), naming why (`unavailable: antigravity/1 of the same Runtime is locked`); an
Account of another Runtime is ranked as before, and a step waits when none is left. Not a later read, a
successful attempt, time or a restart clears the lock; only the operator does: appeal or fix the account with the
provider, then `system workers recheck <ref>`. It removes the stored lock, sends nothing to the provider and spawns
no CLI (an Account not locked is left as it is). When the provider still refuses, the next attempt fails `locked`
and the lock is stored again. A call through `system mcp` keeps the `accounts` gate.

The Host opens no new attempt under CPU pressure: while `/proc/pressure/cpu`
"some avg60" is above `admission.maxCpuPressure` (percent; default 30; a setting
of the `work` row's config in the profile) a ready Worker step waits as for a free
slot, and the `waiting` event records the reason `cpu pressure <n>%` (shown in the
Item's line of `system status`). Running attempts go on. Where the kernel has no such
file the limit is off, and `system doctor` says `cpu pressure: not available`.

`system workers` also prints a `quota:` line under each account; see the
[agents README](../../packages/runtime-cli/README.md#quota).

`system workers` ends with one line that says whether there is room for more
parallel Works; `--repo <path>` (repeatable) adds the Ready Items of that
project's `STATUS.md`. An Item a session has claimed is not Ready, and a
`STATUS.md` that cannot be read shows its error, not 0. It is information for
you: the Host never picks an Item.

```
room: 3 of 8 Accounts free (slot and Headroom under Ceiling); Ready Items: System 5
```

An Account whose quota cannot be read counts as free when it has a free slot,
and is listed after the count as `quota unknown: <refs>`.

`system work report --since <ISO>` prints the headline: Items merged per
operator act. An operator act is an Intent the operator settled (store it with
the MCP tool `intent_new` with `settledByOperator: true`, only when they said so in that
session; an Intent without the flag is not counted), an operator-confirmed
Artifact (the MCP tool `artifact_confirm` with the Artifact's ID and a note stores a
`confirmation@1`), a release (a merge of `dev` into `main` seen in the
repository, unless a caller made it: `releasesByCaller`, apart and not counted;
see the Charter) or a human touch (retry, cancel, decision). The report shows the
parts and the ratio. It also prints `unassistedRate`: the share of Items that
ended in the range whose Works had no assisting act (GLOSSARY: Unassisted Item),
and for each other Item its Works and acts: a caller's retry (`reopened`), a
caller's cancel, `forced` admission, a pinned `worker`, a Work of `integrate.yaml` (or a stored one of `land.yaml`)
and a merge no Work made (`hand-merge`: a first-parent merge of `dev` or an `m/*`
branch in the range whose commit no Work recorded, for the Item its commits name
with `<item>:` at the start of a subject). Approving a Gate path or a
release and System's own retries are not acts. Conversation with a caller session is not seen by System
and not counted.

Each Account (a `runtime-cli` account such as `claude-code/1`) runs one
attempt at a time; other steps and Works that need it wait in the Host, unless
another Account offers the same capabilities and has a free slot, which takes
the step. `system work report` shows the time a Work waited for a slot
(`waitedForSlotMs`) and its rate-limited attempts (`rateLimitedAttempts`). Its
`failures` classify each failure, verdict, hold, failed publish and touch as an
Outside failure with its cause, or a failure of the change, from the recorded
reason ([GLOSSARY](../../GLOSSARY.md); patterns in `packages/work/src/outside.ts`). The report counts
only Escaped defects that no later one supersedes and none withdraws: correct a recorded defect with
the MCP tool `defect_add` with `supersedes: <defect-id>`, or retract it with
`defect_withdraw` (`withdraws: <defect-id>`, `reason`).
To allow
more, set `maxConcurrentAttempts` (a whole number of at least 1, else the account
is skipped and `system workers` says why) in the profile's `runtime-cli` row, then
restart the Host:

```yaml
- id: runtime-cli
  config:
    maxConcurrentAttempts: 1      # every account; default 1
    accounts:
      - ref: claude-code/1
        maxConcurrentAttempts: 2  # this account only
```

A web Account can run several attempts at once: each is a tab of the Account's one Chrome. Set
`maxConcurrentAttempts` in the `runtime-web` row (every web Account) or in one Account's entry; the
`runtime-cli` row's value does not apply to it. Composing a prompt is one tab at a time, so the gain is the
wait for the answer ([runtime-web README](../../packages/runtime-web/README.md#concurrency-one-chrome-a-tab-per-attempt)).

Codex accounts share one `auth.json`; it is copied in, copied back and read for quota one at a time per
home, so with several attempts at once the last refresh is the one kept.

A Host that stops with attempts running holds their Account slots until the
process is gone ([host.md](../architecture/host.md)). If a
slot never clears, find the process with `pgrep -fa claude` or `pgrep -fa codex`.

## Antigravity Accounts

How to add an Antigravity CLI (`agy`) sign-in as Workers (flags and adapter details live in the
[adapters README](../../packages/runtime-cli/src/adapters/README.md)):

1. Install or update the CLI with `agy update` (1.5.18 or later; 1.4.6 lacked what System uses).
2. Create the Account's home `~/.dsh/system/antigravity/<name>` (mode 700) and sign in from a terminal:

   ```sh
   mkdir -m 700 -p ~/.dsh/system/antigravity/<name>
   cd ~/.dsh/system/antigravity/<name> && env -u DBUS_SESSION_BUS_ADDRESS HOME=$PWD agy
   ```

   Without the session bus, the login is stored as a mode 0600 file
   `.gemini/antigravity-cli/antigravity-oauth-token` in that home, never in the desktop keyring shared by
   all Accounts. A Google account that `agy` calls "not eligible" must be verified in a browser
   first; System never runs `agy` to check, only for an attempt.
3. One sign-in is two Accounts ([GLOSSARY](../../GLOSSARY.md)): one for the Gemini models and one
   for Claude and GPT (`quotaGroup` `gemini` and `3p`, optional and read by nothing), both sharing `"agyHome": "antigravity/<name>"`.
   Accounts of one resolved `agyHome` share one slot: one attempt
   runs per sign-in at a time (two refreshes of one token logged both sign-ins out). Each lists
   only the models of its group under `models` (`economy`, `standard`, `frontier`), checked with
   `HOME=~/.dsh/system/antigravity/<name> agy models`. Add the two account objects (JSON) to the
   `accounts` array of the `runtime-cli` row's `config` in `~/.system/profile.yml` (`- id: runtime-cli` followed by
   `  config: {...}`):

   ```json
   [
     {
       "ref": "antigravity/1",
       "runtime": "antigravity",
       "agyHome": "antigravity/1",
       "quotaGroup": "gemini",
       "capabilities": ["develop.implement"],
       "models": {
         "economy": "gemini-3.8-flash-medium",
         "standard": "gemini-4-hydrogen-medium",
         "frontier": "gemini-4-hydrogen-high"
       }
     },
     {
       "ref": "antigravity/2",
       "runtime": "antigravity",
       "agyHome": "antigravity/1",
       "quotaGroup": "3p",
       "capabilities": ["develop.implement"],
       "models": {
         "economy": "claude-sonnet-4-6",
         "standard": "claude-sonnet-4-6",
         "frontier": "claude-opus-4-6-thinking"
       }
     }
   ]
   ```

4. Restart the Host (`systemctl --user restart system`) and check `system workers`: both refs are
   `available`, the Antigravity ones with `quota: unreadable - no quota reader`.
5. System writes `<home>/.gemini/antigravity-cli/settings.json` before each attempt (allow `command(*)`,
   deny `command(git push)` and `command(gh)`) and, in each attempt's own home, the same rules plus
   `read_file` and `write_file` under that attempt's directory; do not edit them.

Two Accounts of one sign-in share its login; until agyconc-1 (STATUS) they must not run at once.
To sign in again: `HOME=<agyHome> env -u DBUS_SESSION_BUS_ADDRESS agy`, then the login flow; check `system workers`.

## The web account

A Worker that runs a step in the operator's signed-in web session on a Site
(PROP-0005, [retired](../governance/retired.md); options in the
[runtime-web README](../../packages/runtime-web/README.md)). It is
**not enabled by default**: in the profile's own patch
(`$DSH_HOME/profiles/system/cordis.patch.yml`), turn on the optional `runtime-web` row and list the
account in its own `config`, then restart the Host:

```yaml
- id: runtime-web
  disabled: false
  config:
    maxConcurrentAttempts: 1                  # attempts at once on each web Account; default 1
    sites: [web/sites/example.ui.yaml]        # optional: UI map files of more Sites, named <site>.ui.yaml
    accounts:
      - ref: web/chatgpt/1
        site: chatgpt
        capabilities: [research]
        maxConcurrentAttempts: 2              # this Account only
        models: { economy: '<menu name>', standard: '<menu name>', frontier: '<menu name>' }
```

`sites` lists UI map files for Sites beyond the shipped ones (a file with the id of a shipped Site replaces it); a path
is relative to `$DSH_HOME/system` unless absolute. `models` names the model to select for a step of each tier, by the
name the Site's menu shows; a tier without a name keeps the model the Site has selected.

Claude Code and the web Runtime declare `web.search`, so the `research` Workflow runs with `runtime-web` off on a Claude Code Account that offers `tier.standard`; a Host with neither refuses a `research` Work at admission, naming `web.search`. This is an authority change (2026-12-12): every Claude Code Account is now eligible for web research, sends queries to the provider and can fetch untrusted public pages; `sandbox: true` keeps the network (it is not an egress allowlist). Check it with `system workers --json`: `accounts[].capabilities` is the list admission and dispatch use. [The boundary, and why Codex and Antigravity are not changed](../../packages/runtime-cli/README.md#abilities-and-grants).

The `research-lanes` Workflow needs two Roles: `research.lane` on the web Accounts (at best of two Providers, so the lanes run on two) and `research.synthesis` on **every** Claude Code Account (a Role is not tied to one Account: the one that is available takes the merge step; synthesis also needs `tier.frontier`). With `runtime-web` off, give `research.lane` and the `standard` model to a Claude Code Account and the lanes run on it, on the same Provider when no other can take one. The bundle gives `research.synthesis` to the bundled Claude Code Account; give `research.lane` in the `capabilities` of each web Account, as `research` is above.

The `review` Workflow needs two Roles: `critique.finding` (four steps, each preferring another Provider than the others') and `critique.synthesis` on every Claude Code Account. The bundle gives `critique.finding` to every bundled Account and `critique.synthesis` to the bundled Claude Code Account. The share of each Provider among the four findings follows which Accounts hold `critique.finding` and their `maxConcurrentAttempts`.

The ref is `web/<site>/<name>` with `<site>` equal to the entry's `site`, which picks the shipped UI map and the Site's
defaults (an unknown site is refused with the list of Sites; the shipped ones are in [ui/README.md](../../packages/runtime-web/ui/README.md)).

With the row off there are no web Accounts: `system workers` lists none, and `system workers login`
or `recheck` of a web ref says it is not registered. The row reads no other row's config.

It needs `Xvfb` (`apt install xvfb`) and a recent Chrome (and for `--remote` a VNC
server, see below). The Chrome is chosen, and a pinned one downloaded the first
time it is needed, as the [runtime-web README](../../packages/runtime-web/README.md)
says. `system workers` shows the account as `available` once Xvfb is found and
the Chrome path exists; that says nothing about the sign-in. It is `unavailable`
with a reason that names what is missing.

**Sign in, once.** Three ways:
- `system workers login web/chatgpt/1 --cookies <file>`: a JSON export from
  a browser extension, or a Netscape `cookies.txt`, of chatgpt.com from your
  own signed-in browser. Delete the file yourself when done: it is as good as a
  password. Which cookies are kept: the [runtime-web README](../../packages/runtime-web/README.md).
- `system workers login web/chatgpt/1 --remote`: for a server with no
  display, and for a Cloudflare challenge. See below.
- With neither, on a machine with a display: a window opens on the **Host's**
  `DISPLAY` (a user service has none unless you run
  `systemctl --user import-environment DISPLAY` and restart it). Sign in by hand.

Each prints `signed in`, or `not signed in:` and why (exit 1), never a cookie
value. `--cookies` keeps only the cookies of the map's `site.cookieDomains` and gives a session cookie a 30-day life; the window waits up to the `login` clock (1800 s), `--remote` up to the `remote` clock. A sign-in takes the Account's whole browser: it is refused while attempts run, and the Account takes no attempt until it ends.

**Sign in over SSH (`--remote`).** On the server, as the user that runs the
Host, `system workers login web/chatgpt/1 --remote` prints three steps:
run the `ssh -L ...` line on your own machine (replace the host with the name
you reach the server by if it differs), open the URL in your browser, sign in
and clear any "verify you are human" check yourself (System never clicks it),
then press **Save**. The page and the command print `Signed in` or `Not signed
in: <why>` (exit 0 or 1). **Cancel**, Ctrl-C or 60 minutes (the `remote` clock) end the session
without saving.

`--remote` needs a VNC server on the Host's `PATH`: `x11vnc` (`apt install
x11vnc`) or TigerVNC's `x0vncserver` (`apt install tigervnc-scraping-server`).
Without root, unpack the packages into the home directory and put a wrapper script on the `PATH`.

**Account states.** `system workers` shows any state but `ready` as `unavailable`. The Worker offers no capability
meanwhile, so routing skips it.

| State | Entered by | Way out |
|---|---|---|
| `ready` | a success, a finished cooldown or a passed recheck | nothing |
| `cooling` | a site error, a suspected rate limit, or `driftFailures` (default 3) consecutive `ui_drift` failures | wait: it ends by itself after the first of `cooldownSeconds` (default `[120, 300, 900, 3600]`, the last repeats), or `recheck` |
| `needs-sign-in` | a sign-in wall | `login --remote`, then `system workers recheck <ref>` |
| `challenged` | a challenge (Cloudflare, CAPTCHA) | pass it by hand through `login --remote`, then `recheck` |

`recheck` ([recheck.ts](../../packages/runtime-web/src/recheck.ts)) loads the Site's home and runs the sign-in check
and the required mode; it sends nothing. It is the only way out of `needs-sign-in` and `challenged`. A success does not
clear a quarantine. Then retry the Work with `work retry`: no prompt is resent automatically.

The attempt's `screenshot` partial output shows the page:
`system work show <id>`, then `system artifact cat <id> > shot.png`.

**The profile** is `$DSH_HOME/system/web/<site>/<name>` (or `profileDir`), a
Chrome user-data directory of mode 0700 that holds the live session: treat it as
a password, keep it out of backups, sync and version control, and delete it to
sign the account out of System.

## The web canary

`packages/runtime-web/bin/web-canary` is the reliability gate of the `web` Workers, read from
System's own records: it stores a fixed Research question (a `task@1`, the same
Artifact ID every time; its answer cites an English Wikipedia page the citation
verifier can read, so it measures the Website Worker and not a third-party site)
and runs `packages/workflows/research.yaml` on it once on each registered `web` Account,
printing one line per Work: Account, Work ID, status, seconds.

```
packages/runtime-web/bin/web-canary                              # run it now
packages/runtime-web/bin/web-canary --task                       # the canary Task's Artifact ID
packages/runtime-web/bin/web-canary --report [--since <ISO>]     # read the records
```

`--report` classifies the finished Works on the canary Task and prints the gate
(`gate: holds` or `does not hold`, exit 3). Run it after a change to the web
Runtime has merged into `dev`; the timer ([bin/README.md](../../packages/runtime-web/bin/README.md)) runs it whatever
merged, and the `web` check (`.system/checks.yaml`) runs the Website Worker's
tests on a pull request that touches its paths.

Install the timer as a user unit from
`packages/bundle/system-web-canary.{service,timer}`, replacing `@REPO@`, `@PATH@`
and `@NODE@` (with `$(command -v node)`), under `~/.config/systemd/user`; it
needs the Host running and `system init` does not install it.

Read it with `systemctl --user list-timers system-web-canary` and
`journalctl --user -u system-web-canary`; start a run with
`systemctl --user start system-web-canary`, stop the series with
`systemctl --user disable --now system-web-canary.timer`. Changing the
question's text starts a new series (a new Task ID).

## Moving the Accounts to runtime-cli and runtime-web

[ADR-0018](../decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md) renamed the rows `agents` to
`runtime-cli` and `web-worker` to `runtime-web`, and moved the `web` Accounts from the first row's `accounts` to
the second row's. System never rewrites your profile, so `system host` and `system doctor` refuse one that
still patches `agents` or `web-worker`, or lists a `runtime: web` Account under `runtime-cli`, and print the rows
to write instead (no row of an old id would match: it would be skipped with a warning). To move:

1. Run `system doctor` and read the rows it prints.
2. In `~/.system/profile.yml` (and any other patch file the Host reads: the profile's `cordis.patch.yml`, a
   `--patch` file) replace the patches of `agents` and `web-worker` with them: `id: agents` becomes
   `id: runtime-cli` with the same `config` minus the `runtime: web` entries; those entries move, line for line, to
   `config.accounts` of `id: runtime-web`, with `disabled: false`.
3. Delete `webWorkerWaitSeconds` and `registerWaitSeconds`: there is no hand-over left to wait for.
4. Restart the Host and check `system workers`: every Account is listed as before.
