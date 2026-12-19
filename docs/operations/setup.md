---
type: operations
status: active
summary: Install the toolchain and the workspace, run the Check, boot a Host from a checkout, carry one Work through it and keep the Host running as a service.
related: [operations/execution-and-portability, architecture/component-boundaries, RES-0010, governance/bootstrap]
---

# Set up a development workspace

Do this once per machine to build System from a checkout. The result is a Host
that carries a `development` Work: a caller submits a Task, a Claude Code Worker
changes a worktree, and the repository's Check runs on the exact result. It is a
run from the checkout, not an install: install, upgrade and rollback come with a
distributable release.

## Prerequisites

| Need | Version | Note |
| --- | --- | --- |
| Linux | | The only platform exercised so far. |
| Node.js | 24.22.3 or a later 24 release | The floor DSH declares. `.nvmrc` names the line. |
| Corepack | the one shipped with Node | Provides the pnpm version named in `package.json`. |
| bubblewrap | 0.4.0 or later, with unprivileged user namespaces | Only for the sandbox, which is off in the Development phase, and for the tests of it that `pnpm check` runs. `bwrap --ro-bind / / true` must exit 0. |
| Claude Code | a signed-in `claude` on `PATH` | Only to run a Work; the Check uses a stand-in. |
| Git, Python 3.8 or later | | Python is for the [documentation checks](../governance/bootstrap.md#check-a-change). |

## Steps

Run from the repository root.

```sh
nvm install && nvm use            # or select Node 24 your own way
corepack enable                   # puts the pinned pnpm on PATH
pnpm install --frozen-lockfile    # about 70 packages; no dependency install script runs
pnpm check                        # the Check: typecheck, then every test
pnpm host check                   # boot the Host's Profile and print its readiness
```

## Expected result

`pnpm check` ends with `fail 0` in under a minute; its Host tests each start a
real Host in a temporary home. `pnpm host check` exits 0 and prints:

```json
{
  "ready": true,
  "rows": [
    { "id": "storage", "name": "@deepseek-ai/dsh-storage", "state": "mounted" },
    { "id": "sandbox", "name": "@deepseek-ai/dsh-sandbox-local", "state": "disabled" },
    { "id": "work", "name": "@system/work", "state": "mounted" }
  ]
}
```

with one entry for each row the
[host package](../../packages/host/README.md#rows) lists. The `sandbox` and
`verifiers` rows are disabled by the
[Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase).

## Run a Work

1. **Approve a workspace.** A Host works only in the repositories its operator
   lists, each with its one Check. Write `cordis.patch.yml` in the Host home:

   ```yaml
   - id: work
     config:
       workspaces:
         - path: /home/me/workspaces/System
           check:
             name: check
             run: corepack pnpm install --frozen-lockfile && node --run check
   ```

   List only workspaces that hold no sensitive data
   ([ADR-0009](../decisions/ADR-0009-development-phase.md)). The
   [`work`](../../packages/work/README.md#config),
   [`verification`](../../packages/verification/README.md) and
   [`runtime`](../../packages/runtime/README.md#the-row) packages own the fields.

2. **Serve.** `pnpm host serve` runs until it gets SIGTERM or SIGINT. One Host
   runs per home; a second one exits 3. For a Host that outlives the shell, see
   [Run the Host as a service](#run-the-host-as-a-service).

3. **Call it**, from the command line or from a Claude Code session:

   ```sh
   pnpm --silent system work submit --repository /home/me/workspaces/System --task 'Add ... with a test'
   pnpm --silent system work show --work <work id>
   claude mcp add system -- node /home/me/workspaces/System/packages/mcp/bin/mcp.ts
   ```

   Both routes offer the same operations and neither asks for a confirmation.
   Submit once and keep the Work ID; `work show` reopens the Work from any
   session. A Work that passes its Check leaves the branch `system/<work id>` in
   the repository, at the candidate; nothing is pushed or merged, and its
   `acceptance` stays `unverified`.

## Add an Account

A Worker runs on the operator's own Claude Code login until the Profile lists
Accounts. Each Account is another login, and a step moves on to the next one when
an Account is out of quota.

1. **Get the token.** Signed in to that login, `claude setup-token` prints a
   long-lived token.

2. **Store it** in `.credentials.yaml` in the Host home, readable by you alone
   (`chmod 600`), under a name you choose:

   ```yaml
   version: 1
   refs:
     CLAUDE_CODE_OAUTH_TOKEN_2: <the token>
   ```

3. **List the Account** in `cordis.patch.yml`, with the model of each tier it
   offers:

   ```yaml
   - id: claude-code
     config:
       accounts:
         - ref: claude-code/2
           tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
           models: { economy: haiku, standard: sonnet, frontier: opus }
   ```

4. **Restart the Host and look.** `pnpm --silent system worker list` names each
   Worker, what it offers, its state (`headroom`, `blind` before it has been
   asked, `over` the quota ceiling until a time, or `signed-out`) and the share
   used of each quota window. `work submit --tier economy` asks for a tier; without one a Worker runs
   its `standard` model.

The [`runtime`](../../packages/runtime/README.md#accounts) package owns the fields,
and [`work`](../../packages/work/README.md#routing) how a step finds its Worker.

## Run the Host as a service

A systemd user unit keeps a Host serving without a shell. Linux with systemd only.

1. **Write the unit.** Run it from the checkout the service is to run, in a shell
   whose `PATH` finds `claude`, `git` and Node 24: the unit keeps that `PATH`, and
   a Worker's commands and the Check run with it.
2. **Start it.** Reload systemd, then enable and start the unit.
3. **Keep it running without a login.** Lingering lets the user's services run
   when no session is open.
4. **Look.** The unit's status, the Host's own status and the log.

```sh
mkdir -p ~/.config/systemd/user
pnpm --silent host unit > ~/.config/systemd/user/system-host.service
systemctl --user daemon-reload
systemctl --user enable --now system-host
loginctl enable-linger "$USER"
systemctl --user status system-host
pnpm --silent system host status
journalctl --user -u system-host
```

`host unit` boots nothing and writes only to stdout. What to know about the unit:

| Topic | Behaviour |
| --- | --- |
| Which code runs | The checkout the unit was written from, at whatever commit it is on when the unit starts. |
| Moving or changing | Write the unit again after moving the checkout or changing Node or `PATH`, then run `daemon-reload` and restart. |
| Host home | A home other than `~/.system` is kept in the unit when `SYSTEM_HOME` is set while writing it. |
| Restart | `systemctl --user restart system-host` stops the running Attempt and its Work ends `failed`. Restart when `system host status` shows no Work running. |
| After a failure | systemd starts the Host again after a crash, 5 times in 5 minutes at most. It does not after a usage error (exit 2) or when a Host already serves the home (exit 3). |
| Remove | `systemctl --user disable --now system-host`, then delete the unit file. |

## Where a Host keeps its state

In the Host home: `SYSTEM_HOME`, or `~/.system`. A Host creates `state.sqlite`,
its attachments, `host.sock` and a directory for each Account there, and leaves
anything else in it alone. Set
`SYSTEM_HOME` to a scratch directory to try something without touching that home;
the tests always do. The launcher never uses `~/.dsh` or a `DSH_HOME` from the
environment, so a DSH installation on the same machine is left alone. The
[host package](../../packages/host/README.md#the-host-home) owns the details.

## Agent tools

[`.agents/README.md`](../../.agents/README.md) lists the skills a coding agent
uses in this repository and the one plugin to install.

## When something fails

| Symptom | Cause and fix |
| --- | --- |
| `ERR_PNPM_UNSUPPORTED_ENGINE` on install | The shell's Node is older than the floor. Select Node 24 and run the install again. |
| `ERR_PNPM_IGNORED_BUILDS` after adding a dependency | The new dependency has an install script. Decide it in `allowBuilds` in `pnpm-workspace.yaml`; the default answer is `false`. |
| `pnpm host check` exits 1 | A row is `not mounted`. The boot names it and its reason on stderr; the report names it on stdout. |
| `pnpm host` exits 3 | A Host is already running on this home. Ask it with `pnpm system host status`. |
| A Host test fails with status `null` | The Host did not exit within the test's bound. Run `SYSTEM_HOME=$(mktemp -d) pnpm host check` to see why. |
| The boot stops on `cordis.patch.yml` | Your settings in the Host home cannot be applied. The message names the file; fix or remove it. |
| After a run with `sandbox: true`, a new login shell has lost its `PATH` (an older `tmux`, no `claude`) | The CLI's sandbox leaves an empty file in the home for each path it protects and that did not exist, among them `~/.bash_profile`, and bash then skips `~/.profile`. Seen with bubblewrap 0.4.0. Delete the empty `~/.bash_profile`; the other empty files (`~/.zshrc`, `~/.npmrc`, `~/.netrc` and the like) do no harm and can go too. |
| With `sandbox: true`, a Check is rejected with "containment" | `bwrap` is missing or unprivileged user namespaces are off. On Ubuntu 24.04: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`. |
| `not connected` from the command line or an MCP tool | No Host is serving this home. Start the service or `pnpm host serve`; do not submit a new Work to recover an old one. |

An older Node only warns outside the install: a Host was seen to boot on
Node 22, which DSH does not support. Check `node --version` before trusting a run.
