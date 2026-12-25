---
type: operations
status: active
summary: Install the toolchain and the workspace, run the Check, boot a Host from a checkout, carry one Work through it, then install the Host in its home, keep it serving and update it.
related: [operations/execution-and-portability, architecture/component-boundaries, RES-0010, governance/documentation]
---

# Set up a development workspace

Do this once per machine to build System from a checkout. The result is a Host
that carries a `development` Work: a Coordinator submits a Task, a Claude Code Worker
changes a worktree, and the repository's Check runs on the exact result. The
first sections run the Host from the checkout, which is how a change is tried.
[Install the Host](#install-the-host) then gives the Host that carries Works its
own copy of the code, which only an [update](#update-and-go-back) moves.

## Prerequisites

| Need | Version | Note |
| --- | --- | --- |
| Linux | | The only platform exercised so far. |
| Node.js | 24.22.3 or a later 24 release | The floor DSH declares. `.nvmrc` names the line. |
| Corepack | the one shipped with Node | Provides the pnpm version named in `package.json`. |
| bubblewrap | 0.4.0 or later, with unprivileged user namespaces | Every Attempt and Check runs in a [process namespace](../../packages/runtime/README.md#the-process-namespace) it makes, so a Host does not start without it; the sandbox uses it too. `bwrap --dev-bind / / --unshare-pid --proc /proc true` must exit 0. |
| Claude Code | a signed-in `claude` on `PATH` | Only to run a Work; the Check uses a stand-in. |
| Codex | `codex` on `PATH` | Only for a [Codex Account](#a-codex-account). |
| muse-cli | 0.3.35 or later | Only for a [Muse Account](#a-muse-account). |
| `pdftotext` | of Poppler, in Ubuntu's package `poppler-utils`; tried with 0.86.1 | Optional: without it, the [citation check](../../packages/verification/README.md#citation-workers) opens no PDF. |
| Git | 2.31 or later | With an older one the first `system update` works, and a second one to the release `current` names refuses that good release: it says the directory "is not what the commit holds". One to another release already there installs it anew. |
| Python | 3.8 or later | For the [documentation checks](../governance/documentation.md#check-a-change), two of which the Check runs. |

## Steps

Run from the repository root.

```sh
nvm install && nvm use            # or select Node 24 your own way
corepack enable                   # puts the pinned pnpm on PATH
pnpm install --frozen-lockfile    # about 70 packages; no dependency install script runs
pnpm check                        # the Check: documentation check, typecheck, then every test
pnpm host check                   # boot the Host's Profile and print its readiness
```

## Expected result

`pnpm check` ends with `fail 0` after some minutes
([measured](recovery-and-releases.md#move-the-host-to-another-machine): 130 s on 8 threads,
210 s on 4); its Host tests each start a real Host in a temporary home. `pnpm host check` exits 0 and prints:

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
[host package](../../packages/host/README.md#rows) lists. The `verifiers` row is enabled; the `sandbox` row is disabled by the
[Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase).

## Run a Work

1. **Approve a workspace.** Follow [Add a Project](#add-a-project) for the
   workspace row and its fields. For this first Host from a checkout, write the
   settings before serving; the trial, restart and proof below are for adding a
   Project to a Host that already carries Works.

2. **Serve.** `pnpm host serve` runs until it gets SIGTERM or SIGINT. One Host
   runs per home; a second one exits 3. For a Host that outlives the shell, see
   [Install the Host](#install-the-host).

3. **Call it**, from the command line or from a [Coordinator](#connect-a-coordinator) session. Write `task.yml`:

   ```yaml
   title: Add the parser
   goal: Add the parser with a test.
   context: Read the package README first.
   constraints:
     - Keep the public entry point.
   acceptance:
     - id: parser-works
       requirement: The parser handles the documented input and its test passes.
   ```

   `title`, `goal` and `acceptance` are required by development; `context` and
   `constraints` are optional. Admission refuses all wrong fields at once, naming
   paths and declared fields. Every object parameter reads a YAML map from its
   file, or from standard input with `-`. MCP takes the same object directly.

   ```sh
   pnpm --silent system work submit --repository /home/me/workspaces/System --task task.yml
   pnpm --silent system work show --work <work id>
   claude mcp add system -- node /home/me/workspaces/System/packages/mcp/bin/mcp.ts
   ```

   A change Worker reports each acceptance criterion as `met`, `unmet` or
   `blocked`, with nonempty evidence. `work show` includes that report with the
   Attempt, including blocked ones. Missing, unknown or repeated IDs or empty
   evidence fail the Attempt; any criterion not met blocks the step before a
   candidate or Check. The Host matches IDs and presence, not evidence truth.
   `artifact read` returns the Task's canonical JSON text.

   Both routes offer the same operations and neither asks for a confirmation.
   Submit once and keep the Work ID; `work show` reopens the Work from any
   session. A Work that passes its Check leaves its [recorded branch](../../packages/work/README.md#branch-names)
   in the repository at the candidate: the Task's `branch` with its Work suffix,
   or `system/<work id>` without that field. With a destination the Host then pushes it and
   opens a draft pull request. `work show` reports publishing attempts and live
   state; `system work publish --work <id>` retries a failed try. The Host never
   merges, and `acceptance` stays `unverified`. See [review and repairs](work-and-clients.md#from-a-work-to-dev).

## Add a Project

Follow this section from top to bottom on an installed Host that already carries
Works. Use the Host's user and Node 24. For a custom Host home, set `SYSTEM_HOME`
to that home before starting.

1. **Before approving.** Approving a workspace lets Workers run commands in its
   worktrees, and the Host run its Check. With the sandbox off, the default, those
   have the operator's disk, home and network access.
   [With it on](#turn-the-sandbox-on-or-off) they have less, and a Worker's command
   can still read most of the disk. The Host opens draft pull requests to the destination its row names.
   Approve only a workspace holding nothing sensitive
   ([ADR-0009](../decisions/ADR-0009-development-phase.md)). The Task and the
   Project's Memory reach every Worker of the Work, including a website Worker:
   keep secrets out of both.

   With the sandbox on, a Claude Code Worker's commands reach only the hosts of
   `allowedDomains`, and a Codex Worker's none
   ([the sandbox](#turn-the-sandbox-on-or-off)). For a repository of another
   language, fill its package store or cache under `commandHome` before the first
   Task, or, for Claude Code, have the operator add its registry to
   `allowedDomains`.

2. **The row.** Edit `cordis.patch.yml` in the Host home. Add the workspace to the
   existing `workspaces` list under the `work` row's `config`; keep every approved
   workspace and the other settings there. A patch's `config` replaces the whole
   row config, rather than merging it. For example, the whole `work` entry with
   an existing workspace and the new `Website` workspace is:

   ```yaml
   - id: work
     config:
       workspaces:
         - path: /home/me/workspaces/System
           pullRequest: { remote: origin, base: dev }
           check:
             name: check
             run: corepack pnpm install --frozen-lockfile && node --run check
             timeoutSeconds: 600
         - path: /home/me/workspaces/Website
           name: Website
           pullRequest: { remote: origin, base: main }
           check:
             name: check
             run: corepack pnpm install --frozen-lockfile && node --run check
             timeoutSeconds: 600
   ```

   The first workspace of a new Host uses the same entry with one workspace.

   | Field | Required | Meaning |
   | --- | --- | --- |
   | `path` | Yes | Absolute path to the repository the operator approves. |
   | `name` | No | Project name; defaults to the last segment of `path`. Use letters, digits, `.`, `_` and `-`, without a leading dot. Names must be unique on the Host; duplicate names refuse boot. It also names the Project's directory under `projects/` in the Host home. |
   | `pullRequest` | No | Explicit destination for draft pull requests. Without it, a passed Work keeps a local branch and reports why no pull request was opened. |
   | `pullRequest.remote` | Yes, with `pullRequest` | Named git remote with a GitHub URL. Nothing is inferred. |
   | `pullRequest.base` | Yes, with `pullRequest` | Destination branch for the pull request. Nothing is inferred. |
   | `check` | Yes | The repository's one Check. |
   | `check.name` | Yes | Nonempty name recorded with the Check Verdict. |
   | `check.run` | Yes | Nonempty shell command run on the exact candidate. Choose the repository's own Check; the example is System's. |
   | `check.timeoutSeconds` | No | Positive whole number of seconds before the Check times out, at most 2147463 (some 24 days); default 600. The `work` row refuses a longer one and names the field. |

   Publishing needs the Host's environment to let `git` fetch and push branches,
   and a signed-in `gh` on its `PATH` to list, view and create draft pull requests
   and post comments in the destination repository. The Host passes the repository
   explicitly to `gh`. Missing or signed-out `gh` fails publishing, without
   preventing startup. The [`work` package](../../packages/work/README.md#config)
   owns the schema.

The `work` row, which holds the workspaces, needs the trial and restart below. So
does every edit that [does not apply live](../../packages/host/README.md#edits-while-the-host-serves).
The config of the `schedule` row and of the Worker rows (`claude-code`, `codex` and
the website rows, with their Accounts) applies within a few seconds and interrupts
no running Work.
`system host status` names the rows that wait for a restart in
`settings.pendingRestart`; after a restart that list is empty. Invalid YAML changes
nothing, a refused row goes on as it was, and `settings.reason` says why until the
file is fixed; for invalid YAML it gives the kind, line and column of the error.
See [Schedule as a Coordinator](execution-and-portability.md#schedule-as-a-coordinator)
and [Add an Account](#add-an-account).

3. **Try the settings before the restart.** Run the installed release's launcher
   directly: the installed `system` launcher fixes its Host home, so overriding
   its environment is not a boot trial. These commands copy only the edited
   settings into a private temporary home; the
   [update's boot trial](../../packages/host/README.md#the-install) also copies
   credentials. This trial needs no credentials, because a row is read without
   asking a Worker anything. The commands neither open the real store nor start
   a serving Host:

   ```sh
   project_host=${SYSTEM_HOME:-"$HOME/.system"}
   project_trial=$(mktemp -d)
   chmod 700 "$project_trial"
   cp "$project_host/cordis.patch.yml" "$project_trial/cordis.patch.yml"
   SYSTEM_HOME="$project_trial" node "$project_host/current/packages/host/bin/host.ts" check
   ```

   Success is exit 0 and JSON with `"ready": true`. A refused workspace row gives
   exit 1, `"ready": false`, and `"state": "not mounted"` for `work` and rows
   depending on it; stderr identifies the invalid setting. An unreadable or
   malformed patch can stop boot before any readiness JSON is printed. Fix the
   settings and repeat the trial until it succeeds.
   After either result, remove the trial home:

   ```sh
   rm -rf "$project_trial"
   ```

4. **Restart when nothing runs.** Ask the serving Host:

   ```sh
   system host status
   ```

   Wait for `works.running` to be 0, including any publication try still in flight,
   then restart the `system-host` user unit with the command in the
   [unit table](#install-the-host). Stop submitting Works while doing this. A
   restart interrupts a running Attempt, so do not use it to try the settings.
   Ask for status again: it must report `ready: true` from the installed release.
   For a minute or longer after its start a Host can answer `not connected`: ask again.

5. **Prove the Check.** Before the first Task, run the repository's Check on the
   commit it would start from: a red Check, a missing tool or secret or a wrong
   destination then shows before a Worker is paid for. The block needs Linux, for
   coreutils' `timeout`. Save it without the list's indentation and run the file
   with `sh` as the Host's user: pasted into an interactive shell, history
   expansion can drop a line that holds `!word`. Set its settings to the
   workspace's row (`repo` is `path`; `check.run`, as it is, goes before
   `END_OF_CHECK`; `check.name`; `check.timeoutSeconds` or 600;
   `pullRequest.remote` and `.base`, or both empty; `ref`, that commit), and add
   each variable of the `env` of the `checks` row to the `env -i` line as
   `NAME='value'`, each `'` in a value written `'\''`:

   ```sh
   (
     repo=/home/me/workspaces/Website
     run=$(cat <<'END_OF_CHECK'
   corepack pnpm install --frozen-lockfile && node --run check
   END_OF_CHECK
     )
     name='check'
     limit=600
     remote=origin
     base=main
     ref=HEAD

     [ -n "$run" ] || { echo "the Check has no command" >&2; exit 125; }
     host_path=$(sed -n 's/^Environment="PATH=\(.*\)"$/\1/p' "$HOME/.config/systemd/user/system-host.service" 2>/dev/null)
     [ -n "$host_path" ] || echo "no PATH in the Host's unit: this shell's is used, so a tool the Host lacks goes unnoticed" >&2
     scratch=$(mktemp -d) || exit 125
     group=
     clean() {
       trap '' HUP INT TERM
       [ -z "$group" ] || kill -s KILL -- "-$group" 2>/dev/null || kill -s KILL "$group" 2>/dev/null
       chmod -R u+rwx "$scratch" 2>/dev/null
       git -C "$repo" worktree remove --force "$scratch/work" 2>/dev/null
       rm -rf "$scratch"
     }
     trap clean EXIT
     trap 'exit 130' HUP INT TERM
     GIT_NO_REPLACE_OBJECTS=1 GIT_LFS_SKIP_SMUDGE=1 git -C "$repo" -c core.hooksPath=/dev/null worktree add --detach --quiet "$scratch/work" "$ref" || exit 125

     status=0
     cd "$scratch/work" || exit 125
     # `timeout` leads a process group: what the Check leaves in it is killed.
     timeout -s INT -k 10 "$limit" env -i PATH="${host_path:-$PATH}" HOME="$HOME" ${LANG:+"LANG=$LANG"} CI=1 SYSTEM_CHECK_NAME="$name" GIT_NO_REPLACE_OBJECTS=1 \
       /bin/sh -c "$run" </dev/null & group=$!
     wait "$group" || status=$?
     kill -s KILL -- "-$group" 2>/dev/null
     group=
     case $status in
       0) echo "the Check passed" >&2 ;;
       124|137) echo "the Check was ended with status $status: the limit of $limit s, or a kill from outside" >&2 ;;
       *) echo "the Check failed with status $status" >&2 ;;
     esac

     destination=0
     wrong() { echo "destination: $1" >&2; destination=1; }
     if [ -n "$remote" ]; then
       url=$(git -C "$repo" config --get "remote.$remote.url")
       if [ -z "$url" ]; then
         wrong "the repository has no remote $remote"
       elif ! printf '%s\n' "$url" | grep -Eq '^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)[^/[:space:]]+/[^/[:space:]]+/?$'; then
         wrong "the remote $remote is not a github.com URL that the Host accepts"
       else
         # In the foreground, where ssh can ask for a passphrase.
         timeout --foreground -s KILL 60 env GIT_TERMINAL_PROMPT=0 git -C "$repo" ls-remote --exit-code "$remote" "refs/heads/$base" >/dev/null
         case $? in
           0) ;;
           2) wrong "the remote $remote has no branch $base" ;;
           *) wrong "the remote $remote could not be read" ;;
         esac
       fi
     fi
     [ "$status" -ne 0 ] || status=$destination
     exit "$status"
   )
   ```

   It ends with the Check's status, or 1 when only the destination is wrong. It
   runs the repository's code with your access: use it only on a repository you
   would [approve](#add-a-project). The `env` of the `checks` row reaches the
   Check of **every** repository, so put no secret there that one of them should
   not see. **This is not the Host's Check:**

   - It has no [process namespace](../../packages/runtime/README.md#the-process-namespace):
     what leaves the command's group, by `setsid` or its own `timeout`, lives on.
   - It has no [sandbox](#turn-the-sandbox-on-or-off) and keeps your `HOME`; the
     Host's sandboxed Check gets an empty one.
   - It looks up the remote with this shell's login, not the Host's.
   - It runs here, even where the Host's runs on
     [another machine](../../packages/verification/README.md#checks-on-other-machines).

6. **The Memory.** [Give the Project its Memory](#give-a-project-its-memory) before
   submitting its first Work.

7. **See that it works.** With Accounts offering the brainstorm capabilities as
   in [Ask for a brainstorm](#ask-for-a-brainstorm), ask one small question. Here
   `Website` is the row's Project name; substitute yours:

   ```sh
   printf '%s\n' 'title: Check the Project' 'goal: Suggest one sentence for a welcome page.' |
     system work submit --workflow brainstorm --project Website --task -
   ```

   `refused: the Project Nowhere is not a workspace of this Host` means the
   supplied Project name is not an approved workspace name on this Host.
   `refused: no Worker with brainstorm.idea is ready on this Host` means the
   Project name is known, but no Worker is ready to take the brainstorm idea
   step; check the Accounts' capabilities and readiness.

   Keep the returned Work ID. Reopen it with the command below, replacing the
   example ID with that ID:

   ```sh
   system work show --work <work id>
   ```

   `project` must match the row's name. `memory` names the pinned Memory Artifact
   when the file is nonempty. Read the Work's status, reason, step Attempts and
   `result` Artifact as in [Ask for a brainstorm](#ask-for-a-brainstorm); the
   [Memory section](#give-a-project-its-memory) explains how to read what each
   Worker received. Admission with the expected `project` proves the name is
   known; a succeeded result also proves the Workers answered. This text Work
   does not exercise the repository Check or publishing. To prove those, carry a
   small [development Work](#run-a-work) on the approved workspace and read its
   Check Verdict and publication in `work show`.

8. **Two Projects on one Host.** They share the Host's Slots, the limit of Checks
   at once (`checks` on the `work` row, and the places on
   [other machines](../../packages/verification/README.md#checks-on-other-machines)), and Accounts. These are Host-wide pools,
   not allocations per Project. Each Project has its own workspace, Check,
   Memory and optional pull request destination.

9. **Questions on a schedule.** Continue with
   [Schedule as a Coordinator](execution-and-portability.md#schedule-as-a-coordinator).

## Remove a Project

This takes a workspace off the Host and deletes nothing. It changes the Host's
settings and restarts the Host, so the operator approves it. In this order:

1. **Its Schedules.** In `cordis.patch.yml`, remove from the `schedule` row each
   entry whose `project` is this one; write `schedules: []` when none is left.
   This applies without a restart. An entry of
   [`reports.yml`](../../packages/reports/README.md#settings) that names the
   Project can still ask new Questions: remove it once its answers are carried.
   Once the Host has restarted without the row, a Schedule left behind is refused
   at each due time, with the reason in `system host status`, and so are such
   Questions.
2. **Its running Works.** Wait until `system status` shows none of them among
   `running`, with `running.omitted` at 0. Removing the row does not stop a Work:
   it goes on with the Check and the destination it was admitted with. While the
   Project is still listed, ask for the reviews and repairs you want, and post
   each research round's comment that failed
   (`system work publish --work <id>`).
3. **The row.** Delete its entry from `workspaces` of the `work` row and keep the
   others, since a patch's `config` replaces the whole row config. After the last
   one, write `workspaces: []`: an empty `workspaces:` is refused.
4. **The trial.** [Try the settings](#add-a-project), as in step 3 of "Add a
   Project".
5. **The restart.** Restart as in step 4 there. Until then the Host still has the
   workspace.

Refused afterwards:

- unless another entry of `workspaces` has the same path, a Work in the
  repository: `development`, repairs included, `investigate` and `engineering`;
- unless another entry takes its name, a Work with `project` set to it, a review
  of one of its Works and posting the comment of one of its research rounds.

What stays:

- the Works and their Artifacts, which `work show` and `research list` still
  give, and `work publish` still retries a `development` Work's pull request or a
  review's comment;
- `projects/<name>/` in the Host home, with the notes, the Memory and the
  Questions. `status` still shows what its notes ask of the operator and its
  `TODO.yml`, where an item with a pull request can show `unknown`. A workspace
  added again under the same name uses the directory again.

## Turn the sandbox on or off

The sandbox confines the commands of the Claude Code Workers, those of the Codex
Workers, and the Checks. It is off by default. One line of `cordis.patch.yml` in the
Host home turns it on or off for all three: the `checks` row names its value with a
YAML anchor, `&sandbox`, and the two rows below it repeat it with `*sandbox`. An alias
is read only below its anchor, so keep the `checks` row above them.

1. **Prepare.** Make the directory `commandHome` names, with a package store in it, as
   the [runtime package](../../packages/runtime/README.md#work-on-this-repository-in-the-sandbox)
   says. Without the directory every Attempt fails and names `commandHome`; a boot does
   not look for it. [On macOS](#the-sandbox-on-macos) the rows are others.

   Make the `root` of both rows too, a directory of your own:

   ```sh
   mkdir -m 700 ~/.sw
   printf %s "$(realpath ~/.sw)" | wc -c    # its length in bytes
   ```

   Claude Code [needs a short one](../../packages/runtime/README.md#temporary-directories): at most
   26 bytes less one for each digit of your user ID (`id -u`), so 22 for an ID of four digits. When
   your home is too long for that, make one elsewhere:
   `sudo install -d -m 700 -o "$USER" /srv/sw`.

2. **The rows.** These settings carry this repository's own Works and Check, although
   [the whole suite does not pass in the Codex sandbox](../../packages/runtime/README.md#work-on-this-repository-in-the-sandbox). A patch's
   `config` replaces the whole row config, so keep the `accounts` and the other fields
   your rows have:

   ```yaml
   - id: checks
     config:
       sandbox: &sandbox true
       readable: [/home/me/.local/share/git-core]
   - id: claude-code
     config:
       sandbox: *sandbox
       root: /home/me/.sw
       allowLocalSockets: true
       allowNestedNamespaces: true
       allowWrite: [/var/tmp]
       allowedDomains: [registry.npmjs.org]
       commandHome: /home/me/system-worker
   - id: codex
     config:
       sandbox: *sandbox
       root: /home/me/.sw
       allowLocalSockets: true
       allowWrite: [/var/tmp, /tmp/pnpm-store-operation-locks-<uid>]
       commandHome: /home/me/system-worker
   ```

   Put your user ID (`id -u`) for `<uid>`: pnpm keeps its lock in that directory, and makes it
   with mode 700. When it is not there, as after `/tmp` was emptied, run an install outside the
   sandbox, in a checkout: `env -u XDG_RUNTIME_DIR corepack pnpm install --frozen-lockfile`.
   `readable` is for a `git` installed in the home; leave it out for one in `/usr`.
   Keep the `root` of `codex` out of `/tmp`, which is hidden from its commands: a store under
   a root there cannot sync its parent directory. Keep both out of the paths of `allowWrite`, which
   a command of any Attempt can write. A command can read the directories of other Attempts under
   a root in your home, as it can most of the disk. These rows with this `root` have not been run
   with the real CLIs.
   The fields are in the tables of the
   [`claude-code`](../../packages/runtime/README.md#the-row),
   [`codex`](../../packages/runtime/README.md#the-codex-row) and
   [`checks`](../../packages/verification/README.md#checks-config) rows.

3. **Apply.** [Try the settings](#add-a-project) as in step 3 of "Add a Project". The
   serving Host gives an edit of the line to `claude-code` and `codex` within a few
   seconds, for the Attempts that start after it. `checks` goes on as it was until the
   [restart](#add-a-project) of step 4 there, and `settings.pendingRestart` names it.
   Any value but `true` or `false` is refused by each row with a reason.

4. **Look.** `host.sandbox` of `system status` says `on` or `off` for each of the three
   rows as it runs now, not as the file has it.

To turn it off again, write `sandbox: &sandbox false` in the `checks` row and restart as
above. The other fields can stay: of those shown only `root` has an effect with the
sandbox off.

With the sandbox on:

| | A Worker's command | The Check |
| --- | --- | --- |
| Writes | The worktree, its temporary directory, `allowWrite`, `commandHome` and, for Claude Code, the objects and the files of Git LFS in the repository's git directory, wherever it is; else not your home or `/etc` | Its checkout, its own empty home and temporary directories, and `writable` |
| Reads | Not the Host home, the Account's login or [`denyRead`](../../packages/runtime/README.md#paths-of-your-own-denyread), nor, with `allowLocalSockets`, `/tmp`. **Codex without `allowLocalSockets` is denied no read (and refuses a `denyRead`): the Host home and the logins stay readable**, so the example sets it for this too. **Most of the disk stays readable** | Not your home, the Host home or any directory in `/` but the system's, except what [is opened again](../../packages/verification/README.md#what-the-containment-enforces) |
| Network | Claude Code: only `allowedDomains`. Codex: none, so a package that is not in the store cannot be installed | Open, unless `network` is `false` |
| Sockets of the machine, such as Docker's | Hidden; from Codex only with `allowLocalSockets`, and without it a connection is refused | Hidden, unless `readable` or `writable` opens one |

What stays reachable is in the known limits of the
[Workers](../../packages/runtime/README.md#known-limits) and of the
[Check](../../packages/verification/README.md#what-the-containment-enforces).

### The sandbox on macOS

The fields of the rows differ there. The `checks` row takes `sandbox: true` too, for a Check that itself makes
no sandbox and no launchd job: this repository's own does, so leave the row without it here. What the
containment of a Check refuses there, and what was tried on a Mac, is in
[its README](../../packages/verification/README.md#the-containment-on-macos).

```yaml
- id: claude-code
  config:
    sandbox: true
    root: /Users/me/.sw
    allowedDomains: [registry.npmjs.org]
    commandHome: /Users/me/system-worker
    accounts:
      - ref: claude-code/2
        models: { standard: sonnet }
- id: codex
  config:
    sandbox: true
    commandHome: /Users/me/system-worker
```

`allowLocalSockets`, `allowNestedNamespaces` and an Account's `tokenRef` are refused there
and named. Every Claude Code Account needs [a login of its own kind](#a-claude-code-account-for-the-sandbox-on-macos)
first; a Codex Account stays as it is. A Claude Code row without Accounts is `signed-out` there unless your own login is in
`~/.claude/.credentials.json`.

- **Hidden from a Worker's command**: the Host home, the login directory of every Account
  of both rows, your own `~/.claude/.credentials.json` and `~/.codex/auth.json`, and `denyRead`, and from Codex `/tmp` too.
- **Not hidden**: every process of the machine and its environment, most of the disk, and
  perhaps the Keychain. A Check or a row with the sandbox off runs without this
  confinement, and a token in the environment of such a CLI can be read. So turn it on in
  both rows, and keep tokens out of the environment of your other programs.
- **Not yet run on a Mac with a real login**: [what was tried](../../packages/runtime/README.md#the-sandbox-on-macos).

## Add an Account

A Worker runs on the operator's own Claude Code login until the Profile lists
Accounts. Each Account is another login, and a step moves on to the next one when
an Account is out of quota. When every Account is over its ceiling or resting, the Work waits
for the first one that is [back within the hour](../../packages/work/README.md#waiting-for-a-worker-to-be-back);
`system work show --work <id>` says which and until when.

A number belongs to one login of one person. A renewed login keeps its Account
number and credential name. A new Account takes the next number never used, and a
number is never given to another person. An Account the operator wants to rest is
taken out of `cordis.patch.yml`, with its number kept.

1. **Get the token.** The operator runs `claude setup-token` in a terminal of their
   own, signed in to that login. A Coordinator never runs it: its output is
   recorded. The token lasts one year, is printed in the terminal and saved nowhere
   ([authentication](https://code.claude.com/docs/en/authentication), read
   2026-12-23).

2. **Store it**, [sent from the operator's computer](#send-a-login-to-the-hosts-machine),
   in `.credentials.yaml` in the Host home, readable by you alone (`chmod 600`), under a
   name you choose:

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

4. **Look.** The running Host applies the edit within a few seconds, without a
   restart and without interrupting an Attempt; a change or a removal of an Account
   applies the same way. When it does not show, `system host status` says why in
   `settings.reason`. Removing the last Account of the `claude-code` row puts its
   Worker back on your own login. `pnpm --silent system worker list` names each
   Worker, what it offers, its state (`headroom`, `blind` before it has been
   asked, `over` the quota ceiling until a time, `resting` or `signed-out`) and the share
   used of each quota window. `work submit --tier economy` asks for a tier; without one a Worker runs
   its `standard` model.

To keep a part of an Account for your own use, give it its own `quotaCeilingPercent`:
with 50, System gives it no new step once a reading shows half of any window used, while the
others go on to the ceiling of the `work` row. What you use shows at the next reading, and an Attempt
that already runs goes on, so the share used can pass the ceiling.

The [`runtime`](../../packages/runtime/README.md#accounts) package owns the fields,
and [`work`](../../packages/work/README.md#routing) how a step finds its Worker.

### A Claude Code Account for the sandbox on macOS

With `sandbox: true` on macOS, a token in the environment of the CLI could be read by any
command, so an Account has no `tokenRef`. In place of steps 1 to 3 above:

1. **Sign in** into the Account's directory in the Host home. The operator runs the
   commands over SSH (`ssh -t <host>`, from the Mac itself `ssh -t localhost`), because in a session
   of the desktop the CLI puts the login in the Keychain
   ([authentication](https://code.claude.com/docs/en/authentication)):

   ```sh
   mkdir -p -m 700 ~/.system ~/.system/accounts/claude-code/2
   CLAUDE_CONFIG_DIR=~/.system/accounts/claude-code/2 claude auth login
   ls -l ~/.system/accounts/claude-code/2/.credentials.json
   ```

   The last line must show the file with mode `-rw-------`. Without it the login went to
   the Keychain, and the Account shows `signed-out`.

2. **List the Account** with its `ref` and `models`, without `tokenRef`.

### A Codex Account

A Codex login is a directory, not a token: the CLI signs in into the directory
`CODEX_HOME` names and keeps refreshing the `auth.json` there. The row `codex`
registers one Worker for each Account it lists and none without one; it never
uses your own `~/.codex`.

1. **Sign in** into the Account's directory in the Host home. Device code login
   must first be enabled in the ChatGPT security settings, or by the workspace
   administrator ([Codex authentication](https://learn.chatgpt.com/docs/auth),
   read 2026-12-23). The operator runs the commands on the Host's machine, for
   example through `ssh -t <host>`:

   ```sh
   mkdir -p -m 700 ~/.system ~/.system/accounts/codex/1
   CODEX_HOME=~/.system/accounts/codex/1 codex login --device-auth
   ```

2. **List the Account** in `cordis.patch.yml`, with the model of each tier it
   offers:

   ```yaml
   - id: codex
     config:
       accounts:
         - ref: codex/1
           models: { economy: <model>, standard: <model>, frontier: <model> }
   ```

3. **Look**, as above. `worker list` shows a Codex
   Worker's reading, a `five_hour` and a `seven_day` window with the share used
   and when it resets, and a step goes to the Account that runs the fewest Attempts, then to one whose week resets within 48 hours, then to the one with the most headroom
   ([routing](../../packages/work/README.md#routing)).
   A signed-out Account shows `signed-out` instead.

Use each login in one place. The refresh token changes when the CLI renews it,
so a copy of `auth.json` left in another directory stops working once the Host
has used the Account. A Coordinator that shares the login
[links the file](#connect-a-coordinator) instead. The [`runtime`](../../packages/runtime/README.md#the-codex-row)
package owns the fields and what was seen with the real CLI.

### A Muse Account

A Muse Account is a muse.ai login, and its Worker runs the
[muse-cli](https://github.com/nikships/muse-cli) command (MIT) for each turn. The
row `muse-website` registers one Worker for each Account it lists and none without
one ([the row](../../packages/website/README.md#muse)).

1. **Install muse-cli** for the user the Host runs as. The installer adds uv, the
   command (in `~/.local/bin`), an agent skill and Bun for its full-screen app;
   `MUSE_CLI_NO_LAUNCH=1` keeps it from opening that app:

   ```sh
   curl -fsSL https://raw.githubusercontent.com/nikships/muse-cli/main/install.sh | MUSE_CLI_NO_LAUNCH=1 bash
   muse-cli --version
   ```

   `uv tool install muse-cli` installs the command alone.

   The Account's `command` must be a readable Python script, not a shell wrapper or a
   compiled program: `head -n 1 ~/.local/bin/muse-cli` shows a first line that names a
   Python interpreter ([which lines are taken, and why](../../packages/website/README.md#the-text-is-not-on-a-command-line)).

2. **Store the login.** Signed in at https://muse.ai/ in
   [a private window of its own](../../packages/website/README.md#website-credential),
   copy the `Cookie` header of a request to `muse.ai` from the browser's developer
   tools (it holds `hatch_sess`).
   [Send it](#send-a-login-to-the-hosts-machine),
   [see that no other Account holds it](../../packages/website/README.md#two-accounts-with-one-login)
   and only then store it under a name you
   choose, such as `MUSE_WEBSITE_COOKIES_1`.

3. **List the Account** in `cordis.patch.yml`. Name the command by its full path:
   a Host started by systemd does not have `~/.local/bin` on its `PATH`.

   ```yaml
   - id: muse-website
     config:
       accounts:
         - ref: muse-website/1
           cookiesRef: MUSE_WEBSITE_COOKIES_1
           command: /home/<you>/.local/bin/muse-cli
           capabilities: [brainstorm.idea]
   ```

4. **Look**, as above.

Muse is a personal agent: whatever apps the Account has connected (mail,
calendars, payments) it can act on, and a Task's text reaches it. Use an Account
with no connected apps.

### Renew a login

Store the new token or cookie under the same credential name, or sign in again into
the same directory. An Account that carries no mark uses it from its next Attempt.
One marked `signed-out` takes steps again at the next step routed, without an edit and
without a restart; only the mark of Claude Code on your own login stays until its rest ends or the Host restarts. Any other mark stays for as long as the
[host README](../../packages/host/README.md#edits-while-the-host-serves) says. Meanwhile a step goes to another capable Account or
waits while one is busy or
[back within the hour](../../packages/work/README.md#waiting-for-a-worker-to-be-back); with none left the step fails, and a failed step ends its
Work unless a pool can go on without it.

To clear such a mark sooner, remove the Account from its row in `cordis.patch.yml` and
add it back, as two edits: save the removal, see that `system worker list` no
longer names the Account, then save it again. Editing another Account keeps the
mark. While the `claude-code` row lists no Account, its steps can go to your own
login.

### Send a login to the Host's machine

A Claude Code token and a website login are copied in a browser or a terminal of
the operator's own computer and reach `.credentials.yaml` without being shown,
typed on a command line or pasted into a chat.

1. **Send it.** The operator copies the value, then runs this in a terminal of that
   computer. For Muse Account 2:

   ```sh
   N=2; ssh <host> "rm -f ~/muse$N-login.txt"
   pbpaste | ssh <host> "umask 077; cat > ~/muse$N-login.txt; grep -c hatch_sess ~/muse$N-login.txt"
   ```

   The clipboard goes through the pipe. The first line removes an old file, because
   `umask` does not change the mode of a file that is there. The last command
   prints only a count: `1` says that a value of the right kind arrived. The file
   is in the home directory and not in the Host home, which can be a git
   repository.

   | Kind | Instead of `grep -c hatch_sess` |
   | --- | --- |
   | Gemini | `grep -c __Secure-1PSID` |
   | ChatGPT | `grep -c cf_clearance` |
   | Claude Code, DeepSeek, Kimi | `wc -c <`, which counts the length: a bare token has no name |

   On 2026-12-23 four Muse logins and one Gemini login were sent from a Mac with the
   second line; the first line, and the counts for other kinds, were not run. On
   Linux, `wl-paste` or `xclip -selection clipboard -o` stands for `pbpaste` (not
   tried).

2. **Store it.** On the Host's machine, with the file and the credential name. It
   takes off a leading `Cookie:` and the line ends, changes that one entry, keeps
   the others and the comments, replaces `.credentials.yaml` by a file of mode 600
   and prints no value. Nothing else may write `.credentials.yaml` while it runs: it
   reads the whole file and replaces it, so one of two writes would be lost. It uses
   the `yaml` package of the [installed release](#install-the-host); set `SYSTEM_HOME`
   for another Host home. A client whose permissions deny `.credentials.yaml`, such as
   the [Codex profile](#connect-a-coordinator), leaves this step to the operator. Copy
   it without the list's indentation, or the shell waits for its `EOF`.

   ```sh
   node - ~/muse2-login.txt MUSE_WEBSITE_COOKIES_2 <<'EOF'
   const fs = require('node:fs'), path = require('node:path')
   const [file, name] = process.argv.slice(2)
   const home = process.env.SYSTEM_HOME || path.join(require('node:os').homedir(), '.system')
   const { parseDocument } = require(require.resolve('yaml', { paths: [path.join(home, 'current/packages/host')] }))
   const value = fs.readFileSync(file, 'utf8').replace(/[\r\n]+/g, '').trim().replace(/^cookie:\s*/i, '')
   if (!name || !value) throw new Error('give a login file that is not empty and a credential name')
   const target = path.join(home, '.credentials.yaml')
   const doc = parseDocument(fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : 'version: 1\nrefs: {}\n')
   // A parse error quotes the line it is on, which can hold a login: it is not printed.
   if (doc.errors.length) { console.error(target + ' is not valid YAML; nothing was changed'); process.exit(1) }
   const replaced = doc.hasIn(['refs', name])
   if (doc.get('refs')?.items?.length === 0) doc.get('refs').flow = false
   doc.setIn(['refs', name], value)
   const beside = target + '.' + process.pid
   fs.writeFileSync(beside, doc.toString({ lineWidth: 0 }), { mode: 0o600, flag: 'wx' })
   fs.chmodSync(beside, 0o600)
   fs.renameSync(beside, target)
   console.log((replaced ? 'replaced ' : 'added ') + name)
   EOF
   ```

3. **Delete the file**, `rm ~/muse2-login.txt`, once the Account is seen to work:
   `system account list` says that it is signed in, `muse-cli` accepts it, or an
   Attempt of it succeeds.

## Give a Project its Memory

A Project's Memory is one file in the Host home, under the name chosen in
[Add a Project](#add-a-project) (`System` in this example):

```sh
mkdir -p -m 700 ~/.system ~/.system/projects/System
$EDITOR ~/.system/projects/System/memory.md
```

| Topic | Behaviour |
| --- | --- |
| Who reads it | The Host, when a Work is admitted. Every Worker of that Work gets the text in its prompt, before the Task. A change to the file reaches the Works admitted afterwards. |
| What belongs in it, who writes it | [Keep a project's notes](coordinator-notes.md#the-notes), with the other files of that directory. |
| Size | 16 KiB reach a Worker. A longer file is cut at a line, and the Worker is told that it was cut. |
| Seeing what a Worker was told | `system work show --work <id>` names the `memory` Artifact and each Attempt's `prompt`; `system artifact read --artifact <id>` prints either. |

The [`work`](../../packages/work/README.md#projects-and-memory) package owns the
details.

## Ask for a brainstorm

`brainstorm` is a Workflow that changes no repository. Two Workers each write one
proposal that answers the Task, without seeing the other's; a third reads both and
recommends one course.

1. **Let Accounts take its steps.** An Account takes only the steps its
   `capabilities` name. Without that field a Claude Code or Codex Account takes
   `develop.implement` alone, and a website Account `brainstorm.idea`, on Gemini
   also `brainstorm.synthesis`.
   In `cordis.patch.yml`, add the two capabilities of `brainstorm` to the Accounts
   that may write for it:

   ```yaml
   - id: claude-code
     config:
       accounts:
         - ref: claude-code/2
           tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
           models: { economy: haiku, standard: sonnet, frontier: opus }
           capabilities: [develop.implement, brainstorm.idea, brainstorm.synthesis]
   ```

   A Codex Account takes the same field. The edit applies without a restart;
   `worker list` shows what each Worker offers. For a [review](work-and-clients.md#ask-for-a-review), give
   the capability `review.finding` to at least two Accounts, or to one that never
   writes: every Account of a Host may write, and a review goes only to a login that
   is no writer of the change it reads.

   The two idea steps go to Accounts of different providers (the part of a `ref` before
   the slash) when two providers offer `brainstorm.idea`. To put both on one provider,
   give `brainstorm.idea` to that provider's Accounts only.

2. **Submit**, with no repository. Write `brainstorm.yml`:

   ```yaml
   title: Choose the first feature
   goal: Which feature should we build first, and why?
   constraints:
     - Choose one course and explain its cost.
   ```

   Brainstorm requires `title` and `goal`, allows `context` and `constraints`, and
   declares no acceptance criteria. Its steps return texts and report no criteria.

   ```sh
   pnpm --silent system work submit --workflow brainstorm --project System --task brainstorm.yml
   ```

   `--project` is optional. It names an approved workspace, and every step then
   gets that [Project's Memory](#give-a-project-its-memory); the workspace's
   repository is not read.

3. **Read the result.** `work show` names `result`, the Artifact that holds the
   synthesis, and the `output` of each Attempt:

   ```sh
   pnpm --silent system artifact read --artifact <result>
   ```

| Topic | Behaviour |
| --- | --- |
| Where a step runs | In an empty directory of its own, removed afterwards. Nothing a Worker writes there is kept: its text comes back in its final result. |
| Who writes which step | Each step goes to the Worker whose Account runs the fewest Attempts, then by [routing](../../packages/work/README.md#routing)'s order (a week about to reset, then the most headroom), among those that offer its capability. When two providers offer `brainstorm.idea`, the two proposals come from different providers (the part of an Account `ref` before the slash). To put both on one provider, give `brainstorm.idea` to the Account rows of that provider only. |
| A step that fails | A missing, blank or over-256-KiB text fails the step and the Work. An Account out of quota hands the step to another. |
| What such a Work lacks | A base, a candidate, a Check Verdict and a branch: its `integration` is `none`, and its `acceptance` stays `unverified`. |

The [`work`](../../packages/work/README.md#workflows) package owns the Workflow,
and [`runtime`](../../packages/runtime/README.md#the-attempt) what an Attempt of a
text step is.

## Let an Account explain an engineering result

The program steps of the `engineering` Workflow need no setting. Its `report` step goes only to an Account that offers
`engineering.report`, and until one does the Host refuses the Workflow. Add the capability in `cordis.patch.yml` to a
Claude Code or Codex Account, whose Worker reads a checkout:

```yaml
- id: claude-code
  config:
    accounts:
      - ref: claude-code/2
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
        capabilities: [develop.implement, engineering.report]
```

The edit applies without a restart; `worker list` shows the capability. Then [submit a Work](work-and-clients.md#judge-a-running-system).

## Let an Account sort research results

The `sort` Workflow merges research results given in its Task into findings and says which are new. Its step reads no
repository, so any Account whose Worker writes a text can take it, and no Account offers `findings.sort` by default:
until one does the Host refuses the Workflow. The input is text from outside, so give it to website Accounts and not to a
coding agent. Add it in `cordis.patch.yml`, keeping what an Account already offers, here a Muse
Account, which must be one [with no connected apps](#a-muse-account):

```yaml
- id: muse-website
  config:
    accounts:
      - ref: muse-website/1
        cookiesRef: MUSE_WEBSITE_COOKIES_1
        command: /home/<you>/.local/bin/muse-cli
        capabilities: [brainstorm.idea, findings.sort]
```

The edit applies without a restart; `worker list` shows the capability. A `sort` Task given to a website Account goes to
that website. Then [submit a Work](work-and-clients.md#ask-for-research).

## Carry findings through as runs

The `evolution` row carries a finding that you or a Coordinator start through its check,
change, review and repairs, up to a draft pull request that waits for you
([what a run does and what stops it](../../packages/evolution/README.md)). It is off until
you turn it on:

1. **The Project** needs a `pullRequest` destination, and the Host Accounts that offer
   `investigate.report`, `develop.implement` with a model for the tier `frontier`, and
   `review.finding`. A `go` on a finding with `proposedBy` must come from another provider
   than the one that proposed it, so that needs an Account of one.
2. **Turn it on** in `cordis.patch.yml` and restart the Host: this row
   [does not apply live](../../packages/host/README.md#edits-while-the-host-serves).

   ```yaml
   - id: evolution
     config:
       on: true
   ```

3. **See it.** `system evolution list` says `"on": true`, then each run with its state,
   its reason and its Works.

To turn it off, set `on: false` and restart. No open run goes on, a Work that already runs
ends as any other, and the runs continue when the row is on again. The Host closes no pull
request: close the one of a stopped run yourself.

A release without the row opens the same store: it reads the Works of the runs, leaves the
runs themselves as they are, and prints `patch: entry "evolution" not found` when the row is
still in the settings. The runs continue when a release with the row serves again.

## On a machine that others use

First, as the user the Host is for:

```sh
chmod go-w ~
umask 077    # in your shell profile too
mkdir -p -m 700 ~/.system
```

- **Roots and caches.** Give each [`root`](#turn-the-sandbox-on-or-off), the `commandHome` and a
  [cache of the Check](../../packages/verification/README.md#what-a-repositorys-check-needs-from-the-operator) a directory of your own with mode 700.
- **Command lines.** Every account can read them, so put no secret in the command of a Check.
- **The dashboard.** Serve it [over its socket](../../packages/ui/README.md#over-a-socket).
- **Exit 3 without a Host of your own.** Another account may hold the
  [lock](../../packages/host/README.md#locks). `ss -xlp | grep @system-host:` shows it, and names the
  process only when it is yours.

## Install with one command

```sh
curl -fsSL https://raw.githubusercontent.com/tsuuanmi/System/main/install.sh | bash
```

[`install.sh`](../../install.sh) carries out [Install the Host](#install-the-host)
on a new machine, without a checkout: it installs the released code in the Host
home, links `~/.local/bin/system`, writes and starts the unit `system-host`, and
prints what is left for you. `bash -s -- --to <commit>` in place of `bash`
installs that commit instead of the head of `main`; where an install is there,
the script says that `--to` is ignored and names `system update --to`.

| Topic | Behaviour |
| --- | --- |
| Which machines | Linux on x86_64 or aarch64 (macOS is not supported yet), with glibc, systemd 236 or later with `systemd-analyze`, `curl`, and `tar` with xz. Run it as an ordinary user in a login session. |
| Node | Its own, checked against a SHA-256 sum in the script, in `node/` of the Host home. The machine's Node is not used. A complete install (`current` and `bin/system`) runs on the Node its launcher names, and none is downloaded. |
| sudo | Only to install a missing git or bubblewrap, where Ubuntu's AppArmor restricts user namespaces to allow them to `/usr/bin/bwrap` alone, and, where `loginctl` refuses it, to enable linger. With `apt-get`, it reads the package lists first. Before the AppArmor commands it says that with that profile any program of the machine can make user namespaces through `/usr/bin/bwrap`, which the restriction otherwise prevents; when the first `bwrap` on `PATH` is another one, it says so and stops without asking. When bubblewrap still fails after those commands ran, it says that `/etc/apparmor.d/system-bwrap` was written and how to remove it: unload it with `sudo apparmor_parser -R`, then delete the file. It prints the commands and runs them after your `y`; without a terminal it prints them and stops, except for linger: there, and on any other answer, the install goes on. |
| Linger | Without it, systemd stops the Host when you log out. When `loginctl` grants it, the script says so in one line. While it is off, the script says so with `sudo loginctl enable-linger <user>` before the list of what is left; a run that finds the unit file there does not ask. |
| What it does not do | It signs in no Account and restores no store. It refuses a home that holds a `state.sqlite` and no install. |
| Running it again | It never updates or moves an install, replaces a unit file or restarts a serving Host; [update](#update-and-go-back) does the first. A run cut short before it wrote the unit file is finished by the next, except in the cases below. |
| A unit `system-host` is there | The unit file, or one that systemd knows from another directory. If its text does not name `current/` in this Host home, the script says whose Host it runs, changes nothing and exits 1. Otherwise it writes, enables, starts and reloads nothing: when the Host does not answer and the unit is active, it waits, one minute at most; when the unit is not active, it prints `systemctl --user enable --now system-host` and exits 1. So a run cut after the unit file and before the unit was enabled is not finished: the next one names that command. Do not run it when the Host was moved to another machine: two Hosts would run on copies of one store. |
| A Host has served, and no unit | With `current` and `state.sqlite` in the home, a unit that is gone was removed, perhaps because the Host was moved. The script changes nothing, prints the commands that write and start the unit and the same warning, and exits 1. |
| `current` without `bin/system` | Without a `state.sqlite`, it runs `host update --to` the commit `current` names, which writes the launcher, and goes on. With one, it prints that command, to paste into a shell, and exits 1. That update needs git 2.31 or later: with an older one the script says so and exits 1, before it runs the update or prints its command. |
| A clone cut short | With neither `current` nor `state.sqlite`, a `source/` in which `origin/main` names no commit is renamed to `source.set-aside-<UTC time>` beside it (with a number after it when that name is taken), and the script says so and clones again. Nothing in it is deleted. |
| `~/.local/bin/system` is something else | It is left as it is, and the script names the command to use. |

How far it has been run: its tests use stand-ins for systemd, sudo, curl and
bubblewrap, and answer its sudo question on a pseudo-terminal. Runs were made
over SSH on a clean x86_64 virtual machine with a minimal Ubuntu 24.04 cloud
image, as an ordinary user with sudo. In one, the package install, the AppArmor
profile for `/usr/bin/bwrap` with the restriction left on, the Node download and
its checksum, the release, the unit, a second run that changed nothing and a
reboot worked. `loginctl` refused linger with "Access denied", and the Host
stopped at logout; after `sudo loginctl enable-linger` and a reboot, the unit
started before any login. The Host took about 40 seconds from the start of its
unit until it answered. The script at commit `c6e2659` was run there with the
linger question answered `y`, followed by a logout after which the Host went on,
a second run and a run on a stopped Host. Commit `cd04e75` was also run there:
an install, a logout, a second run that recognised its own unit, a stopped Host
and a removed unit. The wait for an active unit has not been run there, nor has
what the script does with another Host's unit, a missing launcher, an old git, a
`source/` with no `origin/main`, `--to` on an install, another `bwrap` or a
bubblewrap that still fails with the AppArmor profile. aarch64, other
distributions and a run with real Accounts have not been tried.

## Install the Host

A Host that carries Works runs from an **install** in the Host home, not from a
checkout. `releases/<commit>` holds one release of the code, `current` names the
release a start runs, and only an update moves it, so a checkout can be on any
branch without changing what the Host runs. Linux with systemd only. To bring an
existing Host's store to this machine, follow
[Move the Host to another machine](recovery-and-releases.md#move-the-host-to-another-machine).

1. **Make the install.** Run the first update from a checkout whose `origin` is
   the repository to follow. It clones `origin` into the Host home, installs the
   release of `origin/main` there and writes the launcher, `bin/system`.
2. **Put the launcher on `PATH`.** `system` is then the installed command line
   from any directory, and `system mcp` the installed MCP server. The block links it
   in `~/.local/bin`; where `command -v system` then finds nothing, add that
   directory to the `PATH` of your shell's profile.
3. **Write the unit** in a shell whose `PATH` finds `claude`, `git` and Node 24:
   the unit keeps that `PATH`, and a Worker's commands and the Check run with it.
   Reload systemd, enable and start the unit, and let it run without a login.
4. **Look.** The Host can take a minute or longer until it answers; before that a call says
   `not connected`. The block asks for a minute; when it ends without an answer, ask
   again with `system host status`. `root` in its status is the release it runs from.
5. **[Connect a Coordinator](#connect-a-coordinator)**, so that a session of any
   repository can use the Host.

The block stops at the first command that fails:

```sh
(
  set -e
  system=${SYSTEM_HOME:-~/.system}/bin/system
  unit=~/.config/systemd/user/system-host.service
  pnpm --silent host update
  mkdir -p ~/.local/bin ~/.config/systemd/user
  chmod go-w ~/.config/systemd/user
  ln -sf "$system" ~/.local/bin/system
  "$system" unit > "$unit.new"
  mv "$unit.new" "$unit"
  chmod go-w "$unit"
  systemctl --user daemon-reload
  systemctl --user enable --now system-host    # `restart` when a unit of that name already runs
  loginctl enable-linger "$USER"    # when refused, the Host runs already: run this line with `sudo`, then step 4
  timeout 60 sh -c 'until "$0" host status; do sleep 2; done' "$system"
)
journalctl --user -u system-host
```

What to know about the unit:

| Topic | Behaviour |
| --- | --- |
| Which code runs | The release `current` names when the unit starts. `system unit` and `host unit` boot nothing and write only to stdout. |
| A unit for a checkout | `pnpm --silent host unit`, run from a checkout, prints a unit that serves that checkout at whatever commit it is on. That is for trying a change on a scratch home, not for the Host that carries Works. |
| Moving or changing | Write the unit again after changing Node or `PATH`, then run `daemon-reload` and restart. |
| Stop | A stop or restart sends SIGTERM to the Host alone (`KillMode=mixed`), which cancels its Attempts, keeps their changes and records them. systemd kills what is left of the service when the Host has ended or after 30 s. |
| A unit without `KillMode=mixed` | No update writes the unit file, and neither does another run of `install.sh`, so an installed unit gets the line only when it is written again. After `system update`, in a shell as in step 3 and with no Work running: `system unit > ~/.config/systemd/user/system-host.service`, `chmod go-w ~/.config/systemd/user ~/.config/systemd/user/system-host.service`, `systemctl --user daemon-reload`, `systemctl --user restart system-host`. |
| Host home | A home other than `~/.system` is kept in the launcher and in the unit when `SYSTEM_HOME` is set for the first update. |
| Restart | `systemctl --user restart system-host` cancels the running Attempts. After the start each such step opens once more for another Worker, or the Check runs again on the same candidate; the Work fails only when no other Worker can take it or at a second such stop ([recovery](recovery-and-releases.md#recover-safely)). Restart when `system host status` shows no Work running (a Work whose publication try is in flight counts as running); an update waits for that by itself. |
| After a failure | systemd starts the Host again after a crash, 5 times in 5 minutes at most. It does not after a usage error (exit 2) or when a Host already serves the home (exit 3). |
| Remove | `systemctl --user disable --now system-host`, then delete the unit file. The install is `source`, `releases`, `current` and `bin` in the Host home. |

### Connect a Coordinator

A Coordinator is a session of a client on the Host's machine. It needs the MCP
server, the skills `system` and `intent` ([what they hold](../../packages/mcp/README.md#what-is-here))
and a setting that makes the client ask before it runs a command. Do this for each
client you use. The skills are reached through `current`, so they follow each update
and each way back. In each project, [begin its notes](coordinator-notes.md#begin-in-a-project).
With a Host home other than `~/.system`, put the real one in place of `~/.system`
below: in the skill links, the Codex profile, the `auth.json` link and the skill's
path in `~/.codex/AGENTS.md`.

**Claude Code.** Register the server and link the skills:

```sh
claude mcp add --scope user system -- ~/.local/bin/system mcp
mkdir -p ~/.claude/skills
ln -sfn ~/.system/current/packages/mcp/skills/system ~/.claude/skills/system
ln -sfn ~/.system/current/packages/mcp/skills/intent ~/.claude/skills/intent
```

To be asked, start in Manual mode, with this in `~/.claude/settings.json`
([permission modes](https://code.claude.com/docs/en/permission-modes)):

```json
{ "permissions": { "defaultMode": "default" } }
```

**Antigravity CLI.** [Sign in](#sign-in-to-the-antigravity-cli), then register the
server, which writes `~/.gemini/config/mcp_config.json`, and link the skills into its
[personal skills](https://antigravity.google/docs/skills/):

```sh
agy mcp add system ~/.local/bin/system mcp
mkdir -p ~/.gemini/config/skills
ln -sfn ~/.system/current/packages/mcp/skills/system ~/.gemini/config/skills/system
ln -sfn ~/.system/current/packages/mcp/skills/intent ~/.gemini/config/skills/intent
```

With Antigravity CLI 1.6.1, a session has loaded a repository's `AGENTS.md` and
`.agents/skills`, called the server and read its instructions. With 1.6.x, a
session in print mode has loaded the skill `system` from the personal skills folder
and followed it.

Without settings the CLI can start in the mode `auto`, which can run commands
outside its sandbox without asking. With these in
`~/.gemini/antigravity-cli/settings.json` a command asks first, and each allow rule
lets one reading tool run without asking
([settings](https://antigravity.google/docs/cli/settings/)):

```json
{
  "agentMode": "",
  "toolPermission": "request-review",
  "enableTerminalSandbox": true,
  "permissions": { "allow": ["mcp(system/work_show)", "mcp(system/work_list)"] }
}
```

In a session of Antigravity CLI 1.6.x on 2026-12-22 with these settings, the
command `date` and the server's `work_submit` both asked before they ran. In print
mode, where nobody can answer, both were refused.

**Codex CLI.** What follows was verified as a Coordinator with Codex CLI 0.171.0
and 0.179.0 on 2026-12-22, except where it says otherwise. Register the server:

```sh
codex mcp add system -- ~/.local/bin/system mcp
```

Then, in `~/.codex/config.toml`, select a
[permission profile](https://learn.chatgpt.com/docs/permissions) that extends
`:read-only`, lets the notes be written and denies the login files, because
`:read-only` alone forbids every write and still lets a command read them. A change
to the repository, `AGENTS.md` included, goes through a Work or another client.
Also disable apps and plugins, and have the server's tools
that are not marked read-only ask first
([MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)). A login can bring
connected apps, such as a GitHub app, that act outside the sandbox. The first line
goes above every table, without a `sandbox_mode` beside it
([keys](https://learn.chatgpt.com/docs/config-file/config-reference)):

```toml
default_permissions = "coordinator"

[permissions.coordinator]
extends = ":read-only"

[permissions.coordinator.filesystem]
"~/.system/projects" = "write"
"~/.system/.credentials.yaml" = "deny"
"~/.system/accounts" = "deny"
"~/.ssh" = "deny"
"~/.claude" = "deny"
"~/.gemini" = "deny"
"~/.config/gh" = "deny"

[features]
apps = false
plugins = false
```

In the `[mcp_servers.system]` table that `codex mcp add` wrote, add the line
`default_tools_approval_mode = "writes"`.

The `write` line covers the notes of every Project: also each `memory.md`, which
reaches Workers, and the Task files of
[Schedules](execution-and-portability.md#schedule-as-a-coordinator). For a session
that keeps one Project's notes, name `~/.system/projects/<name>` instead.

The session of 2026-12-22 verified this profile with its six denies, without the
`write` line. That line was tried only with `codex sandbox` of 0.171.0 on
2026-12-23, on a profile that extends `:read-only`: a command wrote a file under
`projects` while the working repository stayed read-only. Only the listed paths are
denied: any other login file on the machine needs a line of its own.

The skills are for a Coordinator. A Claude Code Worker is offered no personal skill,
but a Codex Worker is offered those in `~/.agents/skills`
([runtime](../../packages/runtime/README.md#known-limits)), so do not link them
there. Instead, name `system` in `~/.codex/AGENTS.md`, which Codex reads from its own
home ([AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)):
tell the Coordinator to read
`~/.system/current/packages/mcp/skills/system/SKILL.md` before it gives work to
System; that skill leads to `intent`. The Host's Codex Workers have [another `CODEX_HOME`](#a-codex-account).

A dedicated login for the Coordinator keeps it apart from the Workers. Its
`~/.codex/auth.json` is a regular file that a command can read unless the
filesystem table also has `"~/.codex/auth.json" = "deny"`. That line was tried only
with `codex sandbox` of 0.171.0 on 2026-12-23, on a dummy file; an interactive
session, and whether Codex stays logged in with this line, were not tried. To reuse
the login of a [Codex Account](#a-codex-account) instead, link its `auth.json`,
never copy it, where `~/.codex` holds none:

```sh
ln -s ~/.system/accounts/codex/1/auth.json ~/.codex/auth.json
```

The Coordinator and the Workers of that Account then share its quota, and logging
out in one signs out the other. With the link, Codex stays logged in while its
commands cannot read the target, which the deny on `~/.system/accounts` covers.
Deny a linked `auth.json` by its target, never `~/.codex` or the link, so it must
not have the line above: a deny on `~/.codex` stops Codex from starting its
sandbox, and one on the link makes the sandbox fail.

Limits seen:

- In non-interactive `codex exec`, a tool that needs approval, such as
  `work_submit`, is refused.
- The read-only sandbox blocks `gh`, so the session cannot inspect or merge a
  GitHub pull request.

To be asked before a command, mark the project untrusted in `~/.codex/config.toml`
and set no `approval_policy`, which would override it. Commands then ask unless an
execution-policy rule allows them, and the project's own `.codex/` configuration is
not loaded ([approvals](https://learn.chatgpt.com/docs/agent-approvals-security)).
The setting is one entry for each directory, so add one for each directory you
coordinate in. A session asking before a command has not been tried.

```toml
[projects."/path/to/project"]
trust_level = "untrusted"
```

### Sign in to the Antigravity CLI

The Antigravity CLI is a Coordinator's client, which can also read pull requests.
It is no Worker of System: it has no row and no Account number. By its
[install page](https://antigravity.google/docs/install/?tab=cli), read
2026-12-23:

| Command | What it does |
| --- | --- |
| `agy login` | Signs in through a browser. |
| `agy login --no-browser` | For SSH or a machine without a browser: prints an address to open on another computer, then takes the authorization code. |
| `agy login --status` | Exits 0 when signed in, 1 otherwise. |
| `agy logout` | Signs out. |

The operator signs in. `agy login --help` of 1.6.3 lists `--no-browser` and
`--status`; no sign-in was run for this text. No documented way to keep two Google
logins at once was found. The login is kept in the operating system's keyring; for
a machine without one, the
[troubleshooting page](https://antigravity.google/docs/cli/troubleshooting/)
speaks of a D-Bus session and a keyring daemon. On a Host's machine without a
desktop, version 1.6.3 has a login file,
`~/.gemini/antigravity-cli/antigravity-oauth-token`: a secret like the others.

### Read from another device

A session on another machine of yours can read this Host over SSH, with a key
that sshd ties to one command,
[`system mcp --read-only`](../../packages/mcp/README.md#read-only-mode). It can
neither start nor publish anything. It needs the Host's machine to accept SSH
from that device and an [install](#install-the-host) whose release has the
read-only mode. No port is opened for System.

A key whose command is `system mcp` without `--read-only` can submit Works,
which run commands as you while no sandbox is on. What a read-only session reads,
such as Tasks, Worker logs and Check output, goes to the provider of its client.

1. **Make a key on the other device**, for this use alone:

   ```sh
   ssh-keygen -t ed25519 -f ~/.ssh/system_read -C system-read
   ```

2. **Check the installed release** on the Host's machine, before any key is live:

   ```sh
   ~/.system/bin/system mcp --help </dev/null; echo "exit $?"
   ```

   A release with the read-only mode prints a line `usage: system mcp` that names
   `--read-only`, and `exit 2`. One without it prints only `exit 0`: it ignores its arguments and would
   serve every tool to the key. [Update](#update-and-go-back) before you go on.

3. **Allow it on the Host's machine**: add one line to `~/.ssh/authorized_keys`,
   with the public key of `system_read.pub`, the absolute path of the launcher
   (`bin/system` in the Host home) and a date after which sshd refuses the key:

   ```text
   restrict,expiry-time="20270401",command="/home/me/.system/bin/system mcp --read-only" ssh-ed25519 AAAA... system-read
   ```

   `restrict` turns off forwarding and a terminal, and `command` replaces
   whatever the client asks to run. The limit holds for this key only: a device
   that also holds another way into your account is not limited by it. The
   command runs through your login shell, which must print nothing on such a
   start, or the protocol breaks.

4. **Connect once by hand** from the other device, to accept the Host's key,
   since the clients below cannot answer a question of `ssh`:

   ```sh
   ssh -T -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host </dev/null
   ```

   A key with a passphrase has to be in the device's `ssh-agent`.

5. **Register the server on the other device**, in the client you use there:

   ```sh
   # Claude Code
   claude mcp add --scope user system -- ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host
   # Codex CLI
   codex mcp add system -- ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host
   # Antigravity CLI
   agy mcp add system ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_read me@host
   ```

6. **Look.** The client lists no tool `work_submit`, `work_publish` or
   `account_list`. If it does, [revoke the key](#revoke-a-key), then look at its
   command and repeat step 2.

Before you [go back](#update-and-go-back) to a release without the read-only
mode, revoke the key: such a release serves every tool to it.

#### Revoke a key

1. **Remove its line** from `authorized_keys`. That refuses new connections, as
   the expiry date does. A connection that is already open goes on, and its client
   can start new sessions over it.

2. **End the open connections.** List every SSH connection into your account on
   the Host's machine, with or without a session:

   ```sh
   pgrep -u "$USER" -ax 'sshd(-session)?'
   ```

   The list does not say which key opened a connection. Searching for the server
   instead (`pgrep -af 'mcp\.ts --(read-only|submit)'`) finds only sessions: an empty answer
   does not prove that no connection is open.

   To be sure, end them all. **This also ends your own SSH connections to this
   machine**, from every device and with every key, the one you type in included,
   and what runs in them unless it is in `tmux` or alike. An `sshd` you run
   yourself ends too:

   ```sh
   pkill -u "$USER" -x 'sshd(-session)?'
   ```

   To keep a connection you know to be yours, use `kill <PID>` on each of the
   others instead; `pstree -sp $$` shows the PID of the one you type in.

3. **Look again** with the `pgrep` of step 2, from the machine itself or a new
   connection: it lists only what you kept or opened since.

Tried by hand on 2026-12-23 with OpenSSH 8.2 and `sshd -i`, which serves one
connection without a port:

- With such a line, the seven read-only tools were served over `ssh -T`, and
  another command asked for with the key (`id`) was not run.
- Forwarding a port, and the Host's Unix socket with `-L`, was refused.
- A key past its `expiry-time` was refused.
- After the line was removed, a new connection was refused, but a new session over
  a connection held open without one (`ssh -M -N`) was still served.
- The `pgrep` of step 2 listed such a connection without a session, and `kill` on
  the PIDs it listed ended it. That `sshd` ran as the user; one that the system
  runs as root, and the `pkill` line, have not been tried.

Not tried: the three registrations over SSH from another machine.

### Submit from another device

A second kind of key lets a session on another device also submit Works and keep
the work list, under a name you give that machine:
[`system mcp --submit <machine>`](../../packages/mcp/README.md#submit-mode).
Publishing, merging, releasing and settings stay on the Host's machine. The name is
in the command of the key, so the device cannot choose it, and the Host answers it
only while [its settings](../../packages/host/README.md#other-machines) list it. The
name is shown to every client of the Host and is written to no pull request.

Give a device such a key of its own, beside a [read-only one](#read-from-another-device)
or in place of it. The steps there hold here, with these differences:

1. **Hide private files from the Workers first.** Whoever holds the key writes the
   Tasks, and reads the results and logs: what a Worker or a Check can read, the device
   can read. Before the key is live, for the Workers of both CLIs:

   - [Turn the sandbox on](#turn-the-sandbox-on-or-off), for the Checks too. With it
     off, a command reads and writes whatever you can.
   - **Claude Code:** name each private file and directory in
     [`denyRead`](../../packages/runtime/README.md#the-row) of the `claude-code` row.
     Most of the disk stays readable without that.
   - **Codex:** name the same paths in
     [`denyRead`](../../packages/runtime/README.md#paths-of-your-own-denyread) of the
     `codex` row. It hides them from commands only with `sandbox: true` and
     `allowLocalSockets: true`, and with the sandbox on it refuses some entries: read
     there which. If you cannot set the row so, disable it (`disabled: true`, at the
     next restart) for as long as the key is live.

2. **Make a key** for this use alone: `~/.ssh/system_submit`.

3. **Check the release and the Host.** The `usage` line of `system mcp --help` must name
   `--submit <machine>`, and `rows` of `system host status` must have `machines` as
   `mounted`: a Host that still runs an earlier release does not know the name of a
   machine and would hold it to nothing.

4. **Name the machine** in `cordis.patch.yml` of the Host home. Choose a name of
   lower-case letters, digits and single hyphens, at most 40 characters:

   ```yaml
   - id: machines
     config:
       names: [laptop]
       works: 3        # the most unfinished Works of one machine; the default
   ```

   The next call finds it; nothing restarts.

5. **Allow the key for one month.** Print the date with `date -d '+1 month' +%Y%m%d`
   (on macOS `date -v+1m +%Y%m%d`) and put it in the line of `~/.ssh/authorized_keys`:

   ```text
   restrict,expiry-time="<date>",command="/home/me/.system/bin/system mcp --submit laptop" ssh-ed25519 AAAA... system-submit
   ```

   The date refuses new connections only, so each month decide again: a new date, or
   [take the key back](#take-back-a-key-that-submits).

6. **Connect once by hand**, then register the server under a name of its own:

   ```sh
   # Claude Code
   claude mcp add --scope user system-submit -- ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_submit me@host
   # Codex CLI
   codex mcp add system-submit -- ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_submit me@host
   # Antigravity CLI
   agy mcp add system-submit ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -i ~/.ssh/system_submit me@host
   ```

   Have each client ask before a tool that writes, as in
   [Connect a Coordinator](#connect-a-coordinator).

7. **Try it.** The client lists `work_submit`, `todo_add` and `todo_change`, and neither
   `work_publish` nor `account_list`. Ask it for `status`, then to submit a small Work for
   an item of the list. `system work show --work <id>` on the Host's machine has the name
   as `submittedFrom`.

#### Take back a key that submits

1. **Remove the name** from `names` and save. The Host refuses the next call of that
   machine, over open connections too. Its Works go on. Settings that cannot be read
   refuse every machine; `settings.reason` of `system host status` says why.
2. **See it refused:** a call from the device answers that the settings do not list the
   machine.
3. [**Revoke the key**](#revoke-a-key) as well, so that the name can be used again later
   without letting the old key in.

Tried with a real Host in a temporary home and the real `system mcp --submit`, without
SSH, on 2026-12-23. Not tried: such a key over SSH, and the three registrations.

## Open the dashboard

The Host runs the [dashboard](../../packages/ui/README.md) itself, and with one setting gives it an
HTTPS address inside your tailnet, with [Tailscale Serve](https://tailscale.com/kb/1312/serve).

**First, on a shared machine.** The page needs Linux there
([what can still reach it](../../packages/ui/README.md#the-guard-of-a-port)). Where `tailscaled`
runs as your own user without root, see to these before you add the setting:

- The folder of its socket is yours alone: `chmod 700 <folder>`. The socket itself is open to
  everyone, and through it any account of the machine reaches your tailnet as this machine. A
  folder that was deleted comes back with mode 0755, so look again after that.
- It offers no SOCKS5 or HTTP proxy: through one, other users act on your tailnet as this machine.
- In userspace networking, a device of your tailnet reaches each port of this machine's 127.0.0.1
  directly, with a login of its choosing, the page's port among them. With `serve`, the page there
  answers only under [a path](../../packages/ui/README.md#the-path-of-the-row) that the device has to
  have learnt. Your tailnet's access rules narrow which devices can connect.

**Turn it on.** First, on the Host's machine, run `tailscale serve status`, with the `--socket`
you use if any, and turn off each entry that points at the page, such as one to
`http://127.0.0.1:8787` that you made with `--bg`: `tailscale serve --https=<its port> off`.
Once nothing of yours listens on that port, another user of the machine can, and is then handed
your requests with your login.

Then add to `~/.system/cordis.patch.yml`, in place of a `[]` that stands there:

```yaml
- id: ui
  config:
    allow: you@example.com
    serve:
      https: 8443
```

Where `tailscale` is not on the Host's `PATH`, or its `tailscaled` has a socket of its own, name
the program and its options, each as one text:

```yaml
      command: [/home/me/.local/bin/tailscale, --socket=/home/me/run/tailscaled.sock]
```

A serving Host applies it without a restart. Where `tailscaled` runs as your own user, this needs
no administrator and opens no port of the machine to its network. Never use `tailscale funnel`.

The page's port then answers only what came through this address: the row names
[a random path](../../packages/ui/README.md#the-path-of-the-row) in the target of `tailscale serve`,
and a request without it gets 403, also one from this machine with your login. Your browser's address
has no path in it. Who can still learn the path, such as whoever can list this machine's processes,
is said there.

**Approve merges there.** The page can also
[merge a pull request](../../packages/ui/README.md#approve-a-merge-on-the-page) you approve, with no
SSH key. It needs `serve`, as above, so that the address goes when the page goes; turn off each
proxy of your own at its address, wherever it points, and each one to the page's port, from whatever
address. It needs Linux, and `git` and `gh` on the Host's `PATH`, with
`gh` signed in under the Host's `HOME` to an account that may merge and comment. Add `approve` to
the same `config`, with a checkout of the repository by its full path:

```yaml
    approve:
      repository: owner/name
      checkout: /home/me/name
```

If a proxy of your own ever served the page at this address, on the same port, first give
`serve.https` a port that no proxy of yours ever served. Or, in each browser that opened it, close every
tab and installed app of that address and then clear its data and cached files: a script that somebody left there while nothing of yours listened
[could merge](../../packages/ui/README.md#what-can-still-reach-it).

Read [who else can then press it](../../packages/ui/README.md#what-can-still-reach-it) first: every
process of your user that reaches the port and learns the path, among them a Check that keeps the
machine's network, and, with `tailscaled` in userspace networking, a device of your tailnet that has
learnt it. An update or a restart of
the Host, or a change of the row, [cuts a merge off](../../packages/ui/README.md#the-row-of-the-host):
look at the pull request on GitHub afterwards.

**See that it is on.** The Host's log says `ui: the page runs at …`, then
`ui: the address is served on port 8443 …` with what `tailscale serve` printed, which holds the
address. Open it from a device signed in with that login. The second line is also written for a
command that still runs and serves nothing yet, such as one that waits for something: when the
address does not open, read what the command printed, at the end of that line. `ui: … is not served` or
`… does not run` gives the reason; a port of the address that something else serves, also one an
earlier `--bg` left, is such a reason: `tailscale serve --https=8443 off`, with the `--socket` you
use if any, frees it.

To put labels and emails on Accounts, edit `~/.system/ui/names.json`
([format](../../packages/ui/README.md#names-of-accounts)).

To change, pause and delete [Schedules on the page](../../packages/ui/README.md#change-the-schedules-on-the-page),
add `schedules: true` beside `allow` and `serve`: it needs `serve`, as `approve` does, so that the address
goes when the page goes ([why](../../packages/ui/README.md#what-can-still-reach-it)); a proxy of your
own that serves or served this address asks for the same steps as for `approve`. Whoever the page answers can then edit them. A paused or
deleted entry is kept in `~/.system/ui/schedules-aside.yml`; a backup does not copy it.
The same setting lets them [ask a research question](../../packages/ui/README.md#ask-and-rest-questions-on-the-page),
in a Schedule or with a new one, and rest and wake Questions. What they ask goes to outside websites.

**Turn it off.** With a proxy of your own (below), turn its address off first. Remove the row's lines from `cordis.patch.yml`; a serving Host then ends the page,
and the address with it. When they were the only ones, delete the file or leave `[]` in it: an
empty file is refused, so the page and its address stay, and the next start of the Host fails.
The address is gone when `pgrep -u "$(id -u)" -f 'serve --https=8443'` prints nothing, `tailscale serve status`
lists nothing for the port and the address no longer opens.

**With a proxy of your own.** The row then merges nothing and edits no Schedule: it refuses `approve` and `schedules` without `serve`.
Without `serve`, give the row `port` and `allow` and run the proxy yourself, such as
`tailscale serve --bg --https=8443 http://127.0.0.1:8787`. It must send a `Host` of `localhost`,
`127.0.0.1` or a name ending in `.ts.net`. Such a config stays when the page is gone: run
`tailscale serve --https=8443 off`, with the `--socket` you use if any, before you turn the page
off, stop the Host or change the port. While nothing listens on the port, also during a restart or
an update of the Host, another user of the machine can, and is then handed your requests with your
login and shows their page at your address.

## Update and go back

An update leaves `bin/system` with the launcher text of the release `current` names, forward or back.

A release whose `ui` row has no setting `approve` or `schedules` refuses a config that names it, and
a Host does not boot with a row that is refused: remove such lines from `cordis.patch.yml` before you
go back to one.

A release from before the `ui` row runs no page. For its entry, which can stay, it prints
`patch: entry "ui" not found`. Before going back to one while you use
[a proxy of your own](#open-the-dashboard) for the page, turn the address off
(`tailscale serve --https=8443 off`, with the `--socket` you use if any): nothing of yours listens on its port afterwards. Before going back to a release without the read-only or the submit mode, [revoke the key](#revoke-a-key) of a Coordinator on another device that uses it.

```sh
# Once no Work runs, to the head of origin/main; a backup that fails starts no update:
system backup --to ~/.system-backups/before-update && system update
# Instead, to <commit>, one that is not on main yet:
#   system backup --to ~/.system-backups/before-update && system update --to <commit>
# With --to <branch> it is the head of that branch on origin.
# Back to <commit>, an earlier release, without a backup:
#   system update --to <commit>
```

Submit nothing between the backup and the update, and see that no Schedule is due:
that backup is the only way back when the new release writes a record that the
older one [cannot read](#what-closes-the-way-back), and it holds nothing that came after it.
In a directory of its own it is not among the backups that a [daily one](#back-up-every-day)
prunes. Make none when you go back to an earlier release: enough of them would remove it.

An update never changes the release that is serving until the new one has shown
it boots:

1. It fetches `origin`, adds `releases/<commit>` and installs its dependencies
   from the lockfile. A directory already there is used only when it is a
   worktree at that commit with its tracked files unchanged; otherwise it is
   replaced, unless `current` names it: then the update exits 1 before it
   installs anything, and a Host may be running from that directory.
2. It boots the new release once, on a copy of your `cordis.patch.yml` and
   `.credentials.yaml` in a temporary home. A release that does not boot with
   your settings stops the update here; `current` is untouched, and the reason
   names the rows that did not mount.
3. It asks systemd which process the unit `system-host` runs. Only when that is
   the Host of this home does it restart anything: it waits until the Host has
   no unfinished Work, points `current` at the new release and restarts the unit.
   A Work that waits for a Worker to be
   [back within the hour](../../packages/work/README.md#waiting-for-a-worker-to-be-back)
   is unfinished too, so the update waits for it as well, for up to an hour before
   its step starts or fails.
4. The Host must answer `ready` from the new release. When the unit stops, or
   answers from another release, or a minute passes, `current` goes back to the
   release the Host ran before, the unit is restarted again, and the update
   exits 1.

It prints `{ "release", "previous", "restarted" }` and keeps two releases: the
one `current` names and the one before it, which is what `--to` goes back to
without a new install. An update switches code only. It never reads or rewrites
the store, so going back to a release that cannot read what a newer one wrote is
not made safe by it ([Recovery and releases](recovery-and-releases.md)).

| Case | What the update does |
| --- | --- |
| No Host serves the home | Switches `current` and restarts nothing. |
| The Host of the home is not the unit `system-host` (started by hand, or from a checkout) | Switches `current`, restarts nothing and says so: whoever started that Host restarts it. |
| A Work is unfinished | Waits, without a limit; there is no force. Interrupting the update is safe, and running it again finishes it. |
| systemd cannot be asked which process the unit runs (a shell without `XDG_RUNTIME_DIR`, such as one started by `cron` or `sudo -u`) | Exits 1 before it switches, with what `systemctl` said. Run the update from a login session of the user. |
| A Host listens on the home and does not answer | Asks again; after three unanswered asks in a row it exits 1 before it switches. Run the update again once the Host answers or is stopped. |
| Another update is running | Exits 3. |

The [host package](../../packages/host/README.md#the-host-home) owns the layout
of the install and the exit statuses.

**Machines that run Checks.** An update does not move the checkout of System on a
machine under `machines` of the [`checks` row](../../packages/verification/README.md#checks-on-other-machines).
After each update, and after going back, move each to the release the Host now runs;
until then its Checks go on with the old code, or on the Host's machine when the two
no longer understand each other. `<node directory>` holds that machine's `node` and `corepack`:

```sh
ssh <ssh> 'cd <checkout> && git fetch --quiet origin && git checkout --quiet --detach <commit> && PATH=<node directory>:$PATH corepack pnpm install --frozen-lockfile'
```

### What closes the way back

A release whose `packages/work/src/record.ts` names `storedRecordSchema` reads a
Work record that holds a field it does not know, and writes the field back with
the record. From such a release on, a field that a newer release added to a Work
record does not close the way back to it; a release without that name refuses the
record. A field added later must be safe to ignore; what an older release may not
ignore is a new event type. The way back stays closed by an event type or a value
of a known field that the older release does not know, by a record that lacks a
field it requires, and by an Artifact record with a field it does not know. What
follows says what else closes it.

A store with a
`research` Work of version 8 or later, finished or unfinished, cannot be opened by an older
release: its pinned lanes require a release that can read them. Add a
setting that only the newer release understands after the update, and remove it
before going back to the older release. System's rows (`work`, `claude-code`,
`codex`, the website rows, `checks`, `machines`, `research`, `schedule` and `evolution`) reject unknown config keys: a row that rejects its config does not mount,
nor does a row that needs it. With such a key left in place, the older release
fails the boot trial and the update exits before switching; if the key were added
before an update that failed after switching, the automatic rollback would put
`current` back on a release that cannot mount those rows.

Two settings close it without an unknown key:

- **`disabled: true` on the `schedule` row**, for a release without commit `bad4929`: it
  passes the boot trial and then stops at its start. Before going back, take that
  line out and write `config: { schedules: [] }` in the row, with the list kept in a
  comment: that also fires nothing.
- **`sandbox: true` together with `machines` on the `checks` row**, for a release
  without commit `e2edf62`: it refuses the row, so the boot trial fails. Take out one of the two.

A store in which a Work ended or continued after a `too-long`
[refusal](../../packages/work/README.md#routing), or in which a `lost` Attempt
has a [kept `change` or a reason why nothing was kept](../../packages/work/README.md#slots-ownership-and-restart),
cannot be opened by a release from before those values, also when every Work in it has ended. The `work` row does
not mount, nor does a row that needs it, so the Host does not serve. `host serve`
exits 1 and prints
`work (@system/work): DomainError: domain 'system_work': stored record '<work>' in table 'work' does not match its schema`,
with the path `unavailable`, `change` or `reason` of an event. The boot trial does not catch it, because
it uses an empty store.

The same holds for a store with a Work that [another machine submitted](#submit-from-another-device),
ended or not, and a release whose `record.ts` names neither `submittedFrom` nor
`storedRecordSchema`: the path of the event is then `submittedFrom`. A release that names
only `storedRecordSchema` reads the field and keeps it. Taking the name out of the settings
does not change the record. A store without such a Work is not refused for this, and a
`machines` row left in the settings of a release without that mode only prints
`patch: entry "machines" not found`. The refusal and that line were tried on 2026-12-23
with a release that names neither.

- When the update restarts the unit `system-host`, the older release does not
  answer `ready`, so the update goes back to the release the Host ran before and
  exits 1. Stay on that release or a newer one, or [go back with a backup](#go-back-with-a-backup);
  `journalctl --user -u system-host` has the message.
- When the update restarts nothing, it switches `current`, and the failure shows
  at the next start of the Host. Run `system update --to <commit>` with the commit
  it left, which the update printed as `previous`, and start the Host again.

Nothing converts the store for the older release: go back no further than a
release that reads what the store holds, or go back with a backup.

After `research.clean` removed texts, a release without that operation still runs, but it
cannot make a backup: it takes a removed text for a missing one
([artifacts](../../packages/artifacts/README.md)). Every backup made before stays good, the
one before the update too, and a restore of one made before the cleaning brings the texts
back. While that release serves, and for the backup before the next update, make it from
a checkout of the newer release: `pnpm --silent host backup --to <directory>`.

### Go back with a backup

Only when the older release, `<commit>` below, does not come up because it cannot read the
store, whether you went back to it or a failed update did so by itself. The Host's log says so
(`journalctl --user -u system-host`); a release that reads the store needs no restore.
This gives up every Work and setting that came after a backup that the older release made
or reads. Submit nothing until the last step is done. The steps of a restore are those of
[Back up and restore](recovery-and-releases.md#back-up-and-restore):

1. Stop the Host and the backup timer, as in step 1 of a restore.
2. Run `system update --to <commit>`: with no Host serving, it only switches `current`.
3. Move the store aside and copy the backup, with the block in step 2 of a restore. For the
   backup made before an update, `<time>` there is `before-update/<time>`. The logins stay in
   the home, so there is nothing to sign in to.
4. The settings are now those of the backup, with the Schedules it held, but for a `reports.yml`
   that the backup does not hold ([the note under that block](recovery-and-releases.md#back-up-and-restore)).
   Set the Schedules aside in `cordis.patch.yml` before the start, as in
   [step 3 of a move](recovery-and-releases.md#move-the-host-to-another-machine): one whose
   time has passed would fire at the start.
5. Read step 4 of a restore, on what happened outside after the backup, then start and look
   as in its step 5.
6. In this order: move the [machines that run Checks](#update-and-go-back) to this release,
   connect the `system` MCP server again in each open session (`/mcp` in Claude Code), put
   the Schedules back, and submit again.

## Back up every day

`system backup` copies what the Host knows into a new directory of
`~/.system-backups` and keeps the newest 7; the Host goes on serving.
[What the copy holds](../../packages/host/README.md#backup) and
[how to restore one](recovery-and-releases.md#back-up-and-restore) have their own
places. A copy on the same disk does not survive the loss of that disk: add
`--to <directory>` on another one, a directory of yours in which nobody else may write
([what is refused](../../packages/host/README.md#backup)). It holds no login.

A systemd user timer runs it every day. Write
`~/.config/systemd/user/system-backup.service`, with your `--to` and `--keep`
on the `ExecStart` line when you want others than the defaults:

```ini
[Unit]
Description=Back up the System Host home

[Service]
Type=oneshot
ExecStart=%h/.system/bin/system backup
```

and `~/.config/systemd/user/system-backup.timer`:

```ini
[Unit]
Description=Back up the System Host home every day

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
```

`Persistent=true` makes up a day the machine was off. Enable the timer, run one
backup now and read its line of JSON:

```sh
systemctl --user daemon-reload
systemctl --user enable --now system-backup.timer
systemctl --user start system-backup.service
journalctl --user -u system-backup -n 20
systemctl --user list-timers system-backup.timer
```

`loginctl enable-linger`, as for the [Host's unit](#install-the-host), lets it
run without a login. A failed backup leaves the unit `failed`
(`systemctl --user status system-backup`) and every older copy in place.

## Where a Host keeps its state

In the Host home: `SYSTEM_HOME`, or `~/.system`. A Host creates `state.sqlite`,
its attachments, `host.sock` and a directory for each Account there, and leaves
anything else in it alone. Set
`SYSTEM_HOME` to a scratch directory to try something without touching that home;
the tests always do; a release is rehearsed that way
([steps](recovery-and-releases.md#rehearse-a-release-on-a-machine)). The launcher never uses `~/.dsh` or a `DSH_HOME` from the
environment, so a DSH installation on the same machine is left alone. The
[host package](../../packages/host/README.md#the-host-home) owns the details.

## Keep the Host home under version control

Keep settings and Project files, including Questions, in a private local Git
repository. Run in the Host home (`~/.system` by default; use your configured
Host home instead when different):

```sh
(
set -e
cd ~/.system
git init
cat > .gitignore <<'EOF'
/.credentials.yaml
/accounts/
/attachments/
/releases/
/source/
/current
/bin/
/node/
/host.sock
/state.sqlite*
/schedules/
__pycache__/
EOF
for f in .gitignore cordis.patch.yml reports.yml projects; do
  if [ -e "$f" ]; then git add "$f"; fi
done
git config user.name >/dev/null || git config user.name "$(id -un)"
git config user.email >/dev/null || git config user.email "$(id -un)@localhost"
git diff --cached
git commit -m "Track Host settings and Project files"
)
```

Keep `cordis.patch.yml`, `reports.yml` when there is one, and `projects/`, including the Questions under each
Project. When the dashboard keeps paused or deleted Schedules, stage `ui/schedules-aside.yml`
too. The ignored top-level `schedules/` holds runtime state. A value from
`.credentials.yaml` must never appear in a tracked file: keep credential
references in settings and inspect the staged diff before committing.

After every settings or Question change, stage the changed files, inspect
`git diff --cached` and commit. Use `git log` to inspect changes and
`git revert <commit>` to undo one instead of keeping hand copies of settings.
Never push this repository to a public remote; any remote must be private.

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
| The Host does not start, a Check is not run or a step of a case fails, with "no process namespace can be made"; with `sandbox: true`, a Check is rejected with "containment" | `bwrap` is missing or unprivileged user namespaces are off. On Ubuntu 24.04: `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`. |
| `not connected` from the command line or an MCP tool | No Host is serving this home, or one is still starting, which can take a minute or longer. Run `systemctl --user is-active system-host`: when it prints `active` or `activating`, start nothing and ask again; `journalctl --user -u system-host` says why when no answer comes. Otherwise start the service, or `pnpm host serve` where no unit runs the Host; do not submit a new Work to recover an old one. |
| `system update` exits 1 with "does not boot" | The new release fails its boot trial with your settings; the message ends with why. `current` is untouched and the Host kept serving. Fix `cordis.patch.yml`, or update to another commit. |
| `system update` exits 1 after a restart | The Host did not come up on the new release and was put back on the one before; when the release was installed already, `current` stays on it. `journalctl --user -u system-host` has the reason. |
| `system update` exits 1 with "the launcher bin/system could not be written" | The update did switch: `current` names the new release. Fix what the message names under `bin/` in the Host home and run the update again to write the launcher. |
| `system update` exits 1 with "could not be asked" | `systemctl --user` cannot reach systemd from this shell, so the update cannot tell whether the unit runs the Host. Nothing was switched. Run it from a login session of the user, or set `XDG_RUNTIME_DIR=/run/user/$(id -u)`. |
| `system`: "No such file or directory" under `current` | No install yet, or `current` was removed. Run the first update from a checkout: `pnpm --silent host update`. |

An older Node only warns outside the install: a Host was seen to boot on
Node 22, which DSH does not support. Check `node --version` before trusting a run.
