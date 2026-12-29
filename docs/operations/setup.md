---
type: operations
status: active
summary: Install the toolchain and the workspace, run the Check, boot a Host from a checkout, carry one Work through it, then install the Host in its home, keep it serving and update it.
related: [operations/mcp-over-tailnet, operations/execution-and-portability, architecture/component-boundaries, RES-0010, governance/documentation]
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
| Linux | | The supported platform. [What has run on a Mac](add-a-machine.md#what-has-been-tried). |
| Node.js | 24.22.3 or a later 24 release | The floor DSH declares. `.nvmrc` names the line. |
| Corepack | the one shipped with Node | Provides the pnpm version named in `package.json`. |
| bubblewrap | 0.4.0 or later, with unprivileged user namespaces | Every Attempt and Check runs in a [process namespace](../../packages/runtime/README.md#the-process-namespace) it makes, so a Host does not start without it; the sandbox uses it too. `bwrap --dev-bind / / --unshare-pid --proc /proc true` must exit 0. |
| Claude Code | a signed-in `claude` on `PATH` | Only to run a Work; the Check uses a stand-in. |
| GitHub CLI | a signed-in `gh` on `PATH` | Only for a workspace with [`pullRequest`](#add-a-project). |
| Codex | `codex` on `PATH` | Only for a [Codex Account](#a-codex-account). |
| muse-cli | 0.3.35 or later | Only for a [Muse Account](#a-muse-account). |
| `pdftotext` | of Poppler, in Ubuntu's package `poppler-utils`; tried with 0.86.1 | Optional: without it, the [citation check](../../packages/verification/README.md#citation-workers) opens no PDF. |
| Git | 2.31 or later; 2.38 or later for the [merge gate](../../packages/gate/README.md); 2.41 or later to run the Check of this repository, on any machine | [The tests of `packages/git`](../../packages/git/README.md#tests) need 2.41; the Host runs with 2.31, except over [a sparse checkout with files missing](../../packages/runtime/README.md#what-a-capture-takes). The gate needs `git merge-tree --write-tree`, which git has since 2.38. Another machine that runs Checks needs [the major and minor version of the Host's git](../../packages/verification/README.md#set-up-a-machine) too, so raise both together. With one older than 2.31 the first `system update` works, and a second one to the release `current` names refuses that good release: it says the directory "is not what the commit holds". One to another release already there installs it anew. |
| Python | 3.8 or later | For the [documentation checks](../governance/documentation.md#check-a-change), two of which the Check runs. |

## Steps

Run from the repository root.

```sh
nvm install && nvm use            # or select Node 24 your own way
corepack enable                   # puts the pinned pnpm on PATH
pnpm install --frozen-lockfile    # no dependency install script runs
pnpm check                        # the Check: documentation check, lint, typecheck, then the tests
SYSTEM_HOME=$(mktemp -d) pnpm host check    # boot the Host's Profile on a home of its own and print its readiness
```

## Expected result

`pnpm check` exits 0 after some minutes
([measured](recovery-and-releases.md#move-the-host-to-another-machine): 130 s on 8 threads,
210 s on 4), with `fail 0` in the summary of the tests and a last line that begins with
`tests: every test:`; its Host tests each start a real Host in a temporary home. `pnpm host check` exits 0 and prints:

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

1. **Approve a workspace.** Make the Host home where it is not there yet, `mkdir -p -m 700 ~/.system`,
   and in it `cordis.patch.yml`. The whole file for one workspace is:

   ```yaml
   - id: work
     config:
       workspaces:
         - path: /home/me/workspaces/System
           check:
             name: check
             run: corepack pnpm install --frozen-lockfile && node --run check
             timeoutSeconds: 600
   ```

   [Add a Project](#add-a-project) says what you approve and what each field means.
   Try the file with `pnpm host check`, then run the Check once by hand (step 5 there).
   Leave `pullRequest` out for the first Work. With it, a `development` Work is refused unless an Account offers
   `review.finding`, which this file gives to none, and fails after its pull request was opened when only the Account
   that wrote the change does ([how to give it, and to how many](#ask-for-a-brainstorm)).

2. **Serve.** `pnpm host serve` runs until it gets SIGTERM or SIGINT. It serves once it prints a line that
   begins `{"listening":`; go on in a second terminal. One Host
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
   `constraints` are optional. Every object parameter reads a YAML map from its
   file, or from standard input with `-`. MCP takes the same object directly.

   ```sh
   pnpm --silent system work submit --repository /home/me/workspaces/System --task task.yml
   pnpm --silent system work show --work <work id>
   claude mcp add system -- node /home/me/workspaces/System/packages/mcp/bin/mcp.ts
   ```

   A change Worker [reports each acceptance criterion](../../packages/work/README.md#the-task-and-criterion-report)
   as `met`, `unmet`, `blocked` or `check` (left to the Check), with evidence, and `work show` includes the report.
   Any criterion `unmet` or `blocked` blocks the step before a candidate or Check.

   Both routes offer the same operations and neither asks for a confirmation.
   Submit once and keep the Work ID; `work show` reopens the Work from any
   session. The same request on the same commit returns the same Work, a failed one
   too: to repeat it after repairing the cause, give a new `--key`. A Work that
   passes its Check leaves its [recorded branch](../../packages/work/README.md#branch-names)
   in the repository at the candidate: the Task's `branch` with its Work suffix,
   or `system/<work id>` without that field. With a destination the Host then pushes it and
   opens a draft pull request. `work show` reports publishing attempts and live
   state; `system work publish --work <id>` retries a failed try. The Host never
   merges, and `acceptance` stays `unverified`. See [review and repairs](work-and-clients.md#from-a-work-to-dev).

## Add a Project

Follow this section from top to bottom on an installed Host that already carries
Works. Use the Host's user and Node 24: a machine set up by `install.sh` may have
[no `node` on `PATH`](#install-with-one-command). For a custom Host home, set `SYSTEM_HOME`
to that home before starting.

1. **Before approving.** Approving a workspace lets Workers run commands in its
   worktrees, and the Host run its Check. With the sandbox off, the default, those
   have the operator's disk, home and network access.
   [With it on](#turn-the-sandbox-on-or-off) they have less, and a Worker's command
   can still read most of the disk. The Host opens draft pull requests to the destination its row names.
   Approve only a workspace holding nothing sensitive
   ([ADR-0009](../decisions/ADR-0009-development-phase.md)). The Task and the
   Project's Memory reach every Worker of the Work, including a website Worker
   (but for a `diff-review`, which is given no Memory): keep secrets out of both.

   With the sandbox on, a Claude Code Worker's commands reach only the hosts of
   `allowedDomains`, and a Codex Worker's none. For a repository of another
   language, fill its package store or cache under `commandHome` before the first
   Task, or, for Claude Code, have the operator add its registry to
   `allowedDomains`.

2. **The row.** Edit `cordis.patch.yml` in the Host home. Add the workspace to the
   existing `workspaces` list under the `work` row's `config`, and keep all else
   there: a patch's `config` replaces the whole row config. With an existing
   workspace and the new `Website`, the whole `work` entry is:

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

   | Field | Required | Meaning |
   | --- | --- | --- |
   | `path` | Yes | Absolute path to the repository the operator approves. |
   | `name` | No | Project name; defaults to the last segment of `path`. Use letters, digits, `.`, `_` and `-`, without a leading dot. Names must be unique on the Host; duplicate names refuse boot. It also names the Project's directory under `projects/` in the Host home. |
   | `pullRequest` | No | Explicit destination for draft pull requests. Without it, a passed Work keeps a local branch, and `review` and `repairs` are refused: read the branch's difference and merge it yourself, or give the branch as `ref` to the next Task ([Prove the result](work-and-clients.md#prove-the-result)). |
   | `pullRequest.remote` | Yes, with `pullRequest` | Named git remote with a GitHub URL. Nothing is inferred. |
   | `pullRequest.base` | Yes, with `pullRequest` | Destination branch for the pull request. Nothing is inferred. |
   | `check` | Yes | The repository's one Check. |
   | `check.name` | Yes | Nonempty name recorded with the Check Verdict. |
   | `check.run` | Yes | Nonempty shell command run on the exact candidate, chosen as below. |
   | `check.timeoutSeconds` | No | Positive whole number of seconds before the Check times out, at most 2147463 (some 24 days); default 600. |

   For `check.run`, take the repository's own Check; the example is System's. With no
   tests, take the smallest command that fails when the project is broken: a syntax
   check, a build, one run of the program. One that always passes, such as `true`,
   proves nothing. A Check gets a fresh checkout, without an ignored folder such as
   `.venv`, so the command builds it:
   `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python -m pytest`.
   For an analysis: [Run an analysis again as a Check](check-an-analysis.md).

   Publishing needs the Host's environment to let `git` fetch and push branches,
   and a signed-in `gh` on its `PATH` to list, view and create draft pull requests
   and post comments in the destination repository. Missing or signed-out `gh` fails
   publishing, not startup. The [`work` package](../../packages/work/README.md#config)
   owns the schema.

   The `work` row needs the trial and restart below, as does
   every edit that [does not apply live](../../packages/host/README.md#edits-while-the-host-serves);
   `system host status` names the rows that wait in `settings.pendingRestart`, and
   `settings.reason` says, before any restart, why it refuses an edit of a row that applies
   live or of the `work` row, and names a patch whose `id` is no row.

3. **Try the settings before the restart.** Run the installed release's launcher
   directly: the installed `system` launcher fixes its Host home. These commands
   copy only the edited settings into a private temporary home, need no
   credentials, and neither open the real store nor start a serving Host:

   ```sh
   project_host=${SYSTEM_HOME:-"$HOME/.system"}
   project_trial=$(mktemp -d)
   chmod 700 "$project_trial"
   cp "$project_host/cordis.patch.yml" "$project_trial/cordis.patch.yml"
   SYSTEM_HOME="$project_trial" node "$project_host/current/packages/host/bin/host.ts" check
   ```

   Success is exit 0 and JSON with `"ready": true`. A patch whose `id` is no row, such as a
   misspelt one, gives that too and does nothing: only `settings.reason` names it. A refused workspace row gives
   exit 1, `"ready": false`, and `"state": "not mounted"` for `work` and rows
   depending on it; stderr identifies the invalid setting. A malformed patch can
   stop boot before any JSON is printed. Fix the settings and repeat the trial
   until it succeeds. After either result, remove the trial home:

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
     git -C "$scratch/work" status --porcelain >&2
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

   Lines such as `?? __pycache__/` before the result name what the Check left behind. A
   Worker who runs the same tests can leave these files in its change: ignore them in
   the repository before the first Task. The block ends with the Check's status, or 1
   when only the destination is wrong. It runs the repository's code with your access:
   use it only on a repository you would [approve](#add-a-project). The `env` of the `checks` row reaches the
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

   `refused: no Worker with brainstorm.idea is ready on this Host` means that the
   Project is known: check the Accounts' capabilities and readiness.

   Reopen the Work with `system work show --work <work id>`. `memory` names the
   pinned Memory Artifact when the file is nonempty. Read the Work's status, reason, step Attempts and
   `result` Artifact as in [Ask for a brainstorm](#ask-for-a-brainstorm); the
   [Memory section](#give-a-project-its-memory) explains how to read what each
   Worker received. This text Work does not exercise the repository Check or
   publishing: to prove those, carry a small [development Work](#run-a-work) and
   read its Check Verdict and publication in `work show`. A question about the
   repository (`investigate`) needs an Account with `investigate.report`
   ([how to ask](work-and-clients.md#ask-for-research)).

8. **Two Projects on one Host.** They share the Host's Slots, the limit of Checks
   at once (`checks` on the `work` row, and the places on
   [other machines](../../packages/verification/README.md#checks-on-other-machines)), and Accounts.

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
- unless another entry takes its name, a review of one of its Works, a new
  research round for it and posting the comment of one of its rounds.

What stays:

- the Works and their Artifacts, which `work show` and `research list` still
  give, and `work publish` still retries a `development` Work's pull request or the
  comment for a review;
- `projects/<name>/` in the Host home, with the notes, the Memory and the
  Questions. `status` still shows what its notes ask of the operator and its
  `TODO.yml`, where an item with a pull request can show `unknown`. As long as the
  directory is there, a Work without a repository, such as research, still takes
  the Project's name as `project`. A workspace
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

   After `pnpm-lock.yaml` changed, a Worker's `pnpm install --offline` can fail with
   `ERR_PNPM_NO_OFFLINE_META` until pnpm has
   [checked the new lockfile once online](../../packages/runtime/README.md#work-on-this-repository-in-the-sandbox).
   Every sandboxed Worker can write `commandHome`, and an install with it as `HOME` runs what it holds with your
   rights, so while no Attempt runs move it aside, make it anew with its store named (the first two commands there;
   fill again whatever else you had put in it), and run
   `env -u XDG_CACHE_HOME -u XDG_CONFIG_HOME HOME=/home/me/system-worker corepack pnpm install --frozen-lockfile`
   once outside the sandbox, in a checkout of the new commit that has no `node_modules`, with your `commandHome` for `HOME`.
   No Attempt runs once `works.running` of `system host status` is 0. To keep it so, submit nothing, then stop the Host before you
   move the directory (`systemctl --user stop system-host`) and start it after the install (`systemctl --user start system-host`).

3. **Apply.** [Try the settings](#add-a-project) as in step 3 of "Add a Project". The
   serving Host gives an edit of the line to `claude-code` and `codex` within a few
   seconds, for the Attempts that start after it. `checks` goes on as it was until the
   [restart](#add-a-project) of step 4 there, and `settings.pendingRestart` names it.
   Any value but `true` or `false` is refused: `settings.reason` says so for `claude-code`
   and `codex`, and only the trial or the next start, which fails, for `checks`.

4. **Look.** `host.sandbox` of `system status` says `on` or `off` for each of the three
   rows as it runs now, not as the file has it.

To turn it off again, write `sandbox: &sandbox false` in the `checks` row and restart as
above. The other fields can stay: of those shown only `root` has an effect with the
sandbox off.

With the sandbox on:

| | A Worker's command | The Check |
| --- | --- | --- |
| Writes | The worktree, its temporary directory, `allowWrite`, `commandHome` and, for Claude Code, the objects and the files of Git LFS in the repository's git directory, wherever it is; else not your home or `/etc` | Its checkout, its own empty home and temporary directories, and `writable` |
| Reads | Not the Host home, [the logins](../../packages/runtime/README.md#the-logins-that-are-hidden) or [`denyRead`](../../packages/runtime/README.md#paths-of-your-own-denyread), nor, with `allowLocalSockets`, `/tmp`, but for Codex on Linux [the git directory of the Attempt's own repository](../../packages/runtime/README.md#the-git-directory-of-the-repository). **Most of the disk stays readable** | Not your home, the Host home or any directory in `/` but the system's, except what [is opened again](../../packages/verification/README.md#what-the-containment-enforces) |
| Network | Claude Code: only `allowedDomains`. Codex: none, so a package that is not in the store cannot be installed | Open, unless `network` is `false` |
| Sockets of the machine, such as Docker's | Hidden | Hidden, unless `readable` or `writable` opens one |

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

- **Hidden from a Worker's command**: the Host home, [the logins](../../packages/runtime/README.md#the-logins-that-are-hidden)
  and `denyRead`, and from Codex `/tmp` too.
- **Not hidden**: every process of the machine and its environment, most of the disk, and
  perhaps the Keychain. A Check or a row with the sandbox off runs without this
  confinement, and a token in the environment of such a CLI can be read. So turn it on in
  both rows, and keep tokens out of the environment of your other programs.
- **Not yet run on a Mac with a real login**: [what was tried](../../packages/runtime/README.md#the-sandbox-on-macos).

## Add an Account

Claude Code Workers run on the operator's own login until the `claude-code` row lists
an Account; from then on that login is no longer used. From a checkout, write
`pnpm --silent system` for `system` in this section. Each Account is another login, and a step moves on to the next one when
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

   A further Account is one more entry under the same `accounts:`. A second `- id: claude-code`
   replaces the `config` of the first, and with it the Accounts listed there.

4. **Look.** The running Host applies the edit within a few seconds, without a
   restart and without interrupting an Attempt; a change or a removal of an Account
   applies the same way. An Attempt that ran on an Account when its Host was killed is settled only while the settings
   list that Account: without it the Work stays `running` and keeps its Slot, and `unconfirmed` in `system host status`
   names the Attempt. Put the Account back, and the Host settles the Attempt and frees the Slot. The same holds for one on
   your own login once the `claude-code` row lists Accounts, unless one of them is `claude-code/1`: take them out until it is settled.
   When an edit does not show, `system host status` says why in `settings.reason`. Removing the last Account of the
   `claude-code` row puts its Worker back on your own login. `pnpm --silent system worker list` names each
   Worker, what it offers, its state (`headroom`, `blind` before it has been
   asked (whether its login works shows only then, at the latest at its first step), `over` the quota ceiling until a time, `resting`, `signed-out`, or `paused`
   because its provider [blocked another Account](../../packages/work/README.md#when-a-provider-blocks-an-account)) and the share
   used of each quota window. `work submit --tier economy` asks for a tier; without one a
   `development` Work gets `frontier` where an Account offers it, and any other Work runs the `standard` model
   ([the rule](../../packages/work/README.md#routing)).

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
   home=${SYSTEM_HOME:-~/.system}
   mkdir -p -m 700 "$home" "$home/accounts/claude-code/2"
   CLAUDE_CONFIG_DIR="$home/accounts/claude-code/2" claude auth login
   ls -l "$home/accounts/claude-code/2/.credentials.json"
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
   home=${SYSTEM_HOME:-~/.system}
   mkdir -p -m 700 "$home" "$home/accounts/codex/1"
   CODEX_HOME="$home/accounts/codex/1" codex login --device-auth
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
   and when it resets; [routing](../../packages/work/README.md#routing) says which Account a step goes to.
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
   a Host started by systemd may not have `~/.local/bin` on its `PATH`.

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
the same directory: an Account without a mark, or marked `signed-out`, uses it from the next step
routed to it. The exception for Claude Code on your own login, how long another mark stays and how to
clear it sooner are in the [host README](../../packages/host/README.md#edits-while-the-host-serves).

### Send a login to the Host's machine

A Claude Code token and a website login are copied in a browser or a terminal of
the operator's own computer and reach `.credentials.yaml` without being shown,
typed on a command line or pasted into a chat.

1. **Send it.** The operator copies the value, then runs this in a terminal of that
   computer. For Muse Account 2:

   ```sh
   N=2; ssh <host> "mkdir -p -m 700 ~/.system/accounts; rm -f ~/.system/accounts/muse$N-login.txt"
   pbpaste | ssh <host> "umask 077; cat > ~/.system/accounts/muse$N-login.txt; grep -c hatch_sess ~/.system/accounts/muse$N-login.txt"
   ```

   The clipboard goes through the pipe. The first line removes an old file, because
   `umask` does not change the mode of a file that is there. The last command
   prints only a count: `1` says that a value of the right kind arrived. The file
   is in `accounts/` of the Host home (for another Host home, put its path for `~/.system` in
   each command): the sandbox, where it is on, hides that from Workers and Checks, and the
   [`.gitignore` of the Host home](#keep-the-host-home-under-version-control) keeps it out of
   commits. Where yours lacks the line `/accounts/`, add it first.

   | Kind | Instead of `grep -c hatch_sess` |
   | --- | --- |
   | Gemini | `grep -c __Secure-1PSID` |
   | ChatGPT | `grep -c cf_clearance` |
   | Claude Code, DeepSeek, Kimi | `wc -c <`, which counts the length: a bare token has no name |

   On Linux, `wl-paste` or `xclip -selection clipboard -o` stands for `pbpaste`. Not tried: that, the
   first line, and the counts for ChatGPT, Claude Code, DeepSeek and Kimi.

2. **Store it.** On the Host's machine, with the file and the credential name. It
   takes off a leading `Cookie:` and the line ends, changes that one entry, keeps
   the others and the comments, replaces `.credentials.yaml` by a file of mode 600
   and prints no value. Nothing else may write `.credentials.yaml` while it runs: it
   reads the whole file and replaces it, so one of two writes would be lost. It uses
   the `yaml` package of the [installed release](#install-the-host) and
   [a Node 24 on `PATH`](#install-with-one-command); set `SYSTEM_HOME`
   for another Host home. A client whose permissions deny `.credentials.yaml`, such as
   the [Codex profile](#connect-a-coordinator), leaves this step to the operator. Copy
   it without the list's indentation, or the shell waits for its `EOF`.

   ```sh
   node - ~/.system/accounts/muse2-login.txt MUSE_WEBSITE_COOKIES_2 <<'EOF'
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

3. **Delete the file**, `rm ~/.system/accounts/muse2-login.txt`, as soon as step 2 has printed
   `added` or `replaced`, or when you decide not to store the login. Do not wait for an Attempt:
   a login that is refused later is sent again.

## Give a Project its Memory

A Project's Memory is one file in the Host home, under the name chosen in
[Add a Project](#add-a-project) (`System` in this example):

```sh
home=${SYSTEM_HOME:-~/.system}
mkdir -p -m 700 "$home" "$home/projects/System"
$EDITOR "$home/projects/System/memory.md"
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
   give `brainstorm.idea` to that provider's Accounts only
   ([routing](../../packages/work/README.md#routing)).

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

   `--project` is optional. It names an approved workspace or a
   [directory under `projects/`](../../packages/work/README.md#projects-and-memory),
   and every step then gets that [Project's Memory](#give-a-project-its-memory); a
   workspace's repository is not read.

3. **Read the result.** `work show` names `result`, the Artifact that holds the
   synthesis, and the `output` of each Attempt:

   ```sh
   pnpm --silent system artifact read --artifact <result>
   ```

A missing, blank or over-256-KiB text fails the step and the Work.

The [`work`](../../packages/work/README.md#workflows) package owns the Workflow,
and [`runtime`](../../packages/runtime/README.md#the-attempt) what an Attempt of a
text step is.

## Let an Account explain an engineering result

The program steps of the `engineering` Workflow need no setting. Its `report` step goes only to an Account that offers
`engineering.report`, and until one does the Host refuses the Workflow. [Add the capability](#ask-for-a-brainstorm), as in
step 1 there, to a Claude Code or Codex Account, whose Worker reads a checkout. Then
[submit a Work](work-and-clients.md#judge-a-running-system).

## Let an Account sort research results

The `sort` Workflow merges research results given in its Task into findings and says which are new. Its step reads no
repository, so any Account whose Worker writes a text can take it, and no Account offers `findings.sort` by default:
until one does the Host refuses the Workflow. The input is text from outside, so give it to website Accounts and not to a
coding agent. [Add the capability](#ask-for-a-brainstorm), as in step 1 there, beside what the Account already offers; a
Muse Account must be one [with no connected apps](#a-muse-account). A `sort` Task given to a website Account goes to
that website. Then [submit a Work](work-and-clients.md#ask-for-research).

## Carry findings through as runs

The `evolution` row carries a finding that you or a Coordinator start through its check
and its change, which has its own review and repairs, up to a draft pull request that waits for you
([what a run does and what stops it](../../packages/evolution/README.md)). It is off until
you turn it on:

1. **The Project** is System: [the grant](../decisions/ADR-0003-host-and-caller.md#the-findings-loop)
   covers no other. It needs a `pullRequest` destination, and the Host Accounts that offer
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

While the row is on, an open run submits its next Work by itself, at any moment. Before a backup
or a copy that has to hold every Work, see that `system evolution list --limit 100` shows no run as
`running` or `waiting`, or turn the row off until you submit again.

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
mkdir -p -m 700 "${SYSTEM_HOME:-$HOME/.system}"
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
home, links `~/.local/bin/system`, writes and starts the unit `system-host` (on macOS
the [launchd job](#the-host-on-macos) of that name), and prints what is left for you. `bash -s -- --to <commit>` in place of `bash`
installs that commit instead of the head of `main`; where an install is there,
the script says that `--to` is ignored and names `system update --to`.

| Topic | Behaviour |
| --- | --- |
| Which machines | Linux on x86_64 or aarch64, with glibc, systemd 236 or later with `systemd-analyze`, `curl`, and `tar` with xz. Run it as an ordinary user in a login session. As a trial, not supported: a Mac with macOS 13.5 or later on arm64 or x86_64, with Apple's Command Line Tools (`xcode-select --install`, at its desktop), as an ordinary user, also over SSH. |
| Node | Its own, checked against a SHA-256 sum in the script, in `node/` of the Host home. The machine's Node is not used, and may be missing or older: before a command of this guide that calls `node`, put the Host's own first, `export PATH=~/.system/node/v<version>/bin:$PATH`. The script prints that line where it is needed. |
| sudo | Only to install a missing git or bubblewrap, to [allow bubblewrap its namespaces](#allow-bubblewrap-its-namespaces-on-ubuntu-2404), and to enable linger where `loginctl` refuses it. It prints the commands and runs them after your `y`. On any other answer, and without a terminal, it stops, except for linger, without which it goes on. On macOS only to [put the property list in its place and load it](#the-host-on-macos). |
| Linger | Linux only. Without it, systemd stops the Host when you log out. While it is off, the script says so with the command that enables it. |
| Running it again | It never updates or moves an install, replaces a unit file or property list or restarts a serving Host; [update](#update-and-go-back) does the first. A run cut short is finished by the next, or the script says what it found and exits 1. Before you start a stopped Host with a command it prints, be sure that the Host was not moved to another machine: two Hosts would run on copies of one store. |

It ran on a clean x86_64 virtual machine with Ubuntu 24.04, a reboot included, after which, with linger
on, the unit started before any login. Not tried: aarch64, other distributions, real Accounts, and most of
what the script does when it finds something unexpected (its tests use stand-ins). For macOS, see
[what has been tried there](add-a-machine.md#what-has-been-tried).

## Install the Host

A Host that carries Works runs from an **install** in the Host home, not from a
checkout. `releases/<commit>` holds one release of the code, `current` names the
release a start runs, and only an update moves it, so a checkout can be on any
branch without changing what the Host runs. The steps and the table are for Linux with
systemd; a Mac has [its own](#the-host-on-macos). To bring an
existing Host's store to this machine, follow
[Move the Host to another machine](recovery-and-releases.md#move-the-host-to-another-machine).

First stop a `pnpm host serve` that still runs from [Run a Work](#run-a-work), with Ctrl-C in its terminal
once its Works have ended. One Host runs per home: beside it the unit exits 3, and systemd does not start it again.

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
   again with `system host status`. A Host that crashed at its first start is not back
   within that minute ([After a failure](#install-the-host), in the table below).
   `root` in the status is the release the Host runs from.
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
| A unit for a checkout | `pnpm --silent host unit`, run from a checkout, prints a unit that serves that checkout at whatever commit it is on. That is for trying a change on [a scratch home](recovery-and-releases.md#rehearse-a-release-on-a-machine), not for the Host that carries Works. |
| Moving or changing | [Write the unit again](#write-the-unit-again) after changing `PATH` or Node. The launcher `bin/system` names its Node too, and the unit takes it from there: a new Node goes into the launcher first. |
| Stop | A stop or restart sends SIGTERM to the Host alone (`KillMode=mixed`), which cancels its Attempts, keeps their changes and records them. systemd kills what is left of the service when the Host has ended or after 30 s. |
| A unit without `KillMode=mixed` or `StartLimitIntervalSec=0` | An older release wrote it; without the second line systemd gives up on a Host that keeps failing. No update writes the unit file, and neither does another run of `install.sh`, so an installed unit gets the lines only when, after `system update`, it is [written again](#write-the-unit-again). |
| Host home | A home other than `~/.system` is kept in the launcher and in the unit when `SYSTEM_HOME` is set for the first update. |
| Restart | `systemctl --user restart system-host` cancels the running Attempts. After the start each such step opens once more for another Worker (a step of a program for the same one, a review or repair step inside a `development` Work for any), or the Check runs again on the same candidate; the Work fails only when no Worker can take it, when a case does not let its faults run again or at a second such stop ([recovery](recovery-and-releases.md#recover-safely)). Restart when `system host status` shows no Work running (a Work whose publication try is in flight counts as running); an update waits for that by itself. |
| After a failure | systemd starts the Host again a minute after each crash, however many there were ([pace and cost](../../packages/host/README.md#use)). Between two starts `systemctl --user is-active system-host` prints `activating`, not `failed`; `journalctl --user -u system-host` has the reason of each crash. Once the cause is mended, `systemctl --user restart system-host` starts it without the wait, and `systemctl --user stop system-host` ends the tries. systemd does not start it again after a usage error (exit 2) or when a Host already serves the home (exit 3). |
| Remove | `systemctl --user disable --now system-host`, then delete the unit file ([on macOS](#the-host-on-macos)). The install is `source`, `releases`, `current` and `bin` in the Host home, and `node` where `install.sh` made it. The [links to the skills](#connect-a-coordinator) then open nothing: delete them too. |

#### Write the unit again

After changing Node, first have the launcher name the new one: it names the Node that ran the
last update. This runs one with the new Node to the release that is there already, which
restarts no Host that is ready on that release:

```sh
node=<full path of the new node>
home=${SYSTEM_HOME:-~/.system}
PATH="${node%/*}:$PATH" SYSTEM_HOME="$home" "$node" "$home/current/packages/host/bin/host.ts" update --to "$(basename "$(readlink "$home/current")")"
```

Then, with no Work running and in a shell as in step 3 above, write the unit and restart the Host. A unit that is not
whole, as on a full disk, does not replace the one that works:

```sh
(
  set -e
  unit=~/.config/systemd/user/system-host.service
  "${SYSTEM_HOME:-$HOME/.system}/bin/system" unit > "$unit.new"
  tail -n 1 "$unit.new" | grep -qx WantedBy=default.target || { echo "the unit was not written whole; $unit is as it was" >&2; exit 1; }
  mv "$unit.new" "$unit"
  chmod go-w ~/.config/systemd/user "$unit"
  systemctl --user daemon-reload
  systemctl --user restart system-host
)
```

#### The Host on macOS

A Host on macOS is a trial, not supported: [what has been tried](add-a-machine.md#what-has-been-tried).
There launchd keeps it, by the job `system-host`, which
[the host package](../../packages/host/README.md#under-launchd-on-macos) describes with the steps to install it by hand.

[`install.sh`](#install-with-one-command) writes the property list to `system-host.plist` in the Host home and asks to
run the `sudo` commands that load it. They copy it to `/var/root`, which is closed to other accounts, take away the
copy's access list entries, which could let another account write it, show that copy and, after a `y`, move it to
`/Library/LaunchDaemons`, unless a list is there by then, and load it. They refuse a list whose `UserName` is missing,
is root or is neither name nor number of an account, since launchd would run it as root or not at all. Without a
terminal, after any answer but `y`, or when `sudo` fails, as for an account that may not use it, the script stops and
names them in one line, which loads nothing when a list was there; when only the load failed, it names the load alone.
An administrator then runs them from any account and directory and [judges what they
show](#what-to-look-for-in-a-property-list). Run `install.sh` again afterwards: it waits for the Host and prints what is
left.

The interactive zsh of macOS takes the `#` that begins a line of a pasted block for a command and prints
`command not found: #`; the lines after it run, and `setopt interactive_comments` first avoids it (seen on macOS 27).

| To | Do |
| --- | --- |
| Update, or go back | `system update`, as [on Linux](#update-and-go-back). It needs no root. While the Host serves, the job must be loaded. |
| See why it does not answer | `launchctl print system/system-host` fails when the job is not loaded. The Host's output is in `logs/` of the Host home. |
| Stop | `sudo launchctl bootout system/system-host`. The next start of the Mac loads the job again while its property list is there. |
| Start | `sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist` |
| Change the property list, as after a change of `PATH` | [Write it again](#write-the-property-list-again). A new Node goes into the launcher first, [as on Linux](#write-the-unit-again). |
| Remove | Stop, then `sudo rm /Library/LaunchDaemons/system-host.plist`. The [daily backup](#on-macos) is a job of its own, removed there. The install in the Host home is the same as on Linux. |

##### What to look for in a property list

The Host home belongs to the account the Host runs as, so that account, and what its Workers run, can change a list
there at any time. Judge the copy that the commands show before their question, not the file. The question names the
account that the commands read as `UserName`: go by that name, as a key with line breaks can show a `UserName` line of
its own. Type `y` only when:

- The name in the question is that of the account the Host runs as. The commands refuse root, a missing name and one
  that is no string, but not another person's account, nor the number of an account written as a string, with which
  launchd did not run the job (macOS 15 and 26).
- `ProgramArguments` starts programs of that Host: for `system-host` a Node and `current/packages/host/bin/host.ts` in the
  Host home, for `system-backup` `bin/system` there with `backup`.
- `StandardOutPath` and `StandardErrorPath` are in `logs/` of the Host home.
- `EnvironmentVariables`, which the list of `system-host` has, holds `PATH` and `SYSTEM_HOME`, the Host home.
- There is no other key than those that the [Host's list](../../packages/host/README.md#under-launchd-on-macos) or the
  [backup's](#on-macos) has, such as a `GroupName`.

Control characters show as signs such as `^[`, so that they cannot rewrite the screen, and a letter that is not ASCII may show as
a sequence such as `M-CM-)`. Answer `n` to a list with a `^[` or with a key or a value that goes over several lines, and scroll
back to the `{` that begins a long one. Run these commands for one Host at a time: a second run makes the same copy in `/var/root` anew.

The programs themselves stay files of that account, which it can change later; they run with its rights, not with root's.

##### Write the property list again

Two blocks, because a dedicated account, as [Add another machine](add-a-machine.md#2-make-the-account) makes one, has no `sudo`.
First, as the user the Host is for and in a shell whose `PATH` finds `claude`, `git` and Node 24, write the list of the
install and check it. This changes nothing for the Host, and prints the full path of the list:

```sh
(
  set -e
  home=${SYSTEM_HOME:-$HOME/.system}
  list=$home/system-host.plist
  "$home/bin/system" unit > "$list"
  tail -n 1 "$list" | grep -qx '</plist>' || { echo 'the property list was not written whole; nothing was changed' >&2; exit 1; }
  echo "$list"
)
```

Then, with no Work running, an administrator runs the second block from any account and directory, with that path in its
line `list=`, between the quotes. A user who may use `sudo` runs both. The block copies the list to where only root can change
it, takes away the copy's access list entries, shows that copy and asks: [what to look for](#what-to-look-for-in-a-property-list). After a `y` it stops the Host, puts the
copy in the place of the list that is there and loads it. Any other answer, a list that is not whole, as on a full disk, and
one that names no ordinary account stop nothing and replace nothing. The Host has 30 seconds to
end, so the block waits up to a minute for that:

```sh
(
  set -e
  list='<the path that the first block printed>'
  copy=/var/root/system-host.plist
  sudo install -o root -g wheel -m 0644 "$list" "$copy"
  sudo /bin/chmod -N "$copy"
  sudo tail -n 1 "$copy" | grep -qx '</plist>' || { echo 'the property list is not whole or cannot be read; nothing was changed' >&2; exit 1; }
  (set -o pipefail; sudo plutil -p "$copy" | cat -v)
  user=$(sudo plutil -extract UserName raw -expect string "$copy") || user=
  [ "0$(id -u -- "$user" 2>/dev/null)" -gt 0 ] || { echo 'its UserName names no ordinary account; nothing was changed' >&2; exit 1; }
  printf 'Load exactly this list, which runs as %s? Type y: ' "$user"
  answer=
  read -r answer || :
  [ "$answer" = y ] || [ "$answer" = Y ] || { echo 'the answer was not y; nothing was changed' >&2; exit 1; }
  if launchctl print system/system-host >/dev/null 2>&1; then sudo launchctl bootout system/system-host || true; fi
  tries=0
  while launchctl print system/system-host >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -le 60 ] || { echo 'the job is still loaded; the property list was not replaced' >&2; exit 1; }
    sleep 1
  done
  sudo mv "$copy" /Library/LaunchDaemons/system-host.plist
  sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist
  sudo rm "$list"
)
```

When only the last `launchctl bootstrap` fails, the new list is in its place and the Host stays stopped. Mend what it
named, then start the Host: `sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist`.

[What was tried on a Mac, and what was not](add-a-machine.md#what-has-been-tried).

### Connect a Coordinator

A Coordinator is a session of a client on the Host's machine. It needs the MCP
server, the skills `system` and `intent` ([what they hold](../../packages/mcp/README.md#what-is-here))
and a setting that makes the client ask before it runs a command. Do this for each
client you use. In each project, [begin its notes](coordinator-notes.md#begin-in-a-project).
With a Host home other than `~/.system`, put the real one in place of `~/.system`
below: in the Codex profile, the `auth.json` link and the skill's path in `~/.codex/AGENTS.md`.

**The skills** need no step of yours: with the Host home `~/.system`, the install and each
update, also one to an earlier release, link them where the clients look:

| Link | For |
| --- | --- |
| `~/.agents/skills/<name>` | Codex and Antigravity |
| `~/.claude/skills/<name>` | Claude Code, when `~/.claude` is there |
| `~/.gemini/config/skills/<name>` | Antigravity, when `~/.gemini/config` is there |
| `~/.agents/AGENTS.md` | The [common instructions](../../.agents/shared/AGENTS.md) that Workers get too |

The names are `system`, `intent` and each other skill of `packages/mcp/skills`, and `test` and `verify`, which
[Workers of other repositories get](../../packages/work/README.md#what-system-gives-every-worker). The links lead
through `current`, so what they open follows each update and each way back. A client that you install later
gets its links with the next update: `system update --to "$(basename "$(readlink ~/.system/current)")"`
makes them without a move to another release. The same command makes them after an update from a release that
made none, because an update runs the code of the release before it.

So your sessions are offered `test` and `verify` in every repository. Where a repository has a skill of its own with one
of these names, as this one has, the client decides which of the two a session follows, and that can be the linked one
([Claude Code's order](https://code.claude.com/docs/en/skills)): not tried. A Worker gets the repository's own.

What stands at such a path already, as a skill of your own with one of these names, stays as it is, and the update
names it. To have the link instead, move it away and update again. An update removes a link only when it leads into
`~/.system/current` and opens nothing there ([host](../../packages/host/README.md#the-install)). For another Host
home nothing is linked: make the links yourself, as `mkdir -p ~/.agents/skills && ln -s <Host home>/current/packages/mcp/skills/system ~/.agents/skills/system`.

**Claude Code.** Register the server:

```sh
claude mcp add --scope user system -- ~/.local/bin/system mcp
```

To be asked, start in Manual mode, with this in `~/.claude/settings.json`
([permission modes](https://code.claude.com/docs/en/permission-modes)):

```json
{ "permissions": { "defaultMode": "default" } }
```

**Antigravity CLI.** [Sign in](#sign-in-to-the-antigravity-cli), then register the
server, which writes `~/.gemini/config/mcp_config.json`. The links are among its
[personal skills](https://antigravity.google/docs/skills/):

```sh
agy mcp add system ~/.local/bin/system mcp
```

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

In print mode, where nobody can answer, a command or tool that asks is refused.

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

Only the listed paths are denied: any other login file on the machine needs a line of its own.
Not tried in a session: the `write` line.

Codex finds the skills by the links in `~/.agents/skills`. They reach your own Codex sessions but no Codex Worker: the Host
[turns off each skill in that directory](../../packages/runtime/README.md#personal-skills-and-codex). A Claude Code
Worker is offered no personal skill either. An Antigravity Worker
[may be offered them](../../packages/runtime/README.md#the-antigravity-row): not tried.
Without the links, name `system` in `~/.codex/AGENTS.md`, which Codex reads from its own
home ([AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)) and no update writes:
tell the Coordinator to read
`~/.system/current/packages/mcp/skills/system/SKILL.md` before it gives work to
System; that skill leads to `intent`. The Host's Codex Workers have [another `CODEX_HOME`](#a-codex-account).

A dedicated login for the Coordinator keeps it apart from the Workers. Its
`~/.codex/auth.json` is a regular file that a command can read unless the
filesystem table also has `"~/.codex/auth.json" = "deny"`. Not tried: that line in an
interactive session, and whether Codex stays logged in with it. To reuse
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

### Reach the tools over HTTPS

A session on another device reads this Host and submits to it at an HTTPS address inside your tailnet, with a token of
its own: [Use System's MCP tools from a device of your tailnet](mcp-over-tailnet.md). The next two
sections are the way with an SSH key, and say when that is still needed.

### Read from another device

**Choose the [token](mcp-over-tailnet.md).** The SSH key of this section is for a Host's machine without Tailscale, and
for a [dashboard that runs on the device itself](../../packages/ui/README.md).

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

6. **Look.** The client lists no tool `work_submit`, `work_cancel`,
   `work_publish` or `account_list`. If it does, [revoke the key](#revoke-a-key), then look at its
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

Not tried: the three registrations over SSH from another machine, an `sshd` that the system
runs as root, and the `pkill` line.

### Submit from another device

**Choose the [token](mcp-over-tailnet.md)**, whose guide sends you here for step 1 only. The SSH key of this
section is for a Host's machine without Tailscale.

A second kind of key lets a session on another device also submit Works, keep
the work list and add Projects for research and topics, under a name you give that machine:
[`system mcp --submit <machine>`](../../packages/mcp/README.md#submit-mode).
The device cannot publish a Work again, cancel one, merge, release or change settings. With no question,
though, a Work it submits publishes as any other does, a pull request with its Task in it or a
comment on one, and the repository may be public. The name is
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
     `codex` row. It hides them from commands only with `sandbox: true`, and then it
     refuses some entries: read there which. If you cannot set the row so, disable it
     (`disabled: true`, at the next restart) for as long as the key is live.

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

7. **Try it.** The client lists `work_submit`, `todo_add`, `todo_change`, `project_add` and `topic_add`, and neither
   `work_publish` nor `account_list`. Ask it for `status`, then to submit a small Work for
   an item of the list. `system work show --work <id>` on the Host's machine has the name
   as `submittedFrom`.

#### Take back a key that submits

1. **Remove the name** from `names`, and a `submit` entry of that name from the
   [`mcp` row](mcp-over-tailnet.md#take-a-device-back), and save. With the name in neither, the Host refuses the next
   call of that machine, over open connections too. Its Works go on. Settings that cannot be read
   refuse every machine; `settings.reason` of `system host status` says why.

   To keep the entry, because the device goes on with its token, remove the name from `names` only. The entry still lets
   the key in, so nothing is refused yet: leave out step 2, and in step 3 also end the open connections.
2. **See it refused:** a call from the device answers that the settings do not list the
   machine.
3. [**Revoke the key**](#revoke-a-key) as well, so that the name can be used again later
   without letting the old key in.

[What has been tried](other-devices.md#what-has-been-tried) of such a key. Not tried: the three registrations.

## Open the dashboard

The Host runs the [dashboard](../../packages/ui/README.md) itself, and with one setting gives it an
HTTPS address inside your tailnet, with [Tailscale Serve](https://tailscale.com/kb/1312/serve).
What each setting means is in [the row of the Host](../../packages/ui/README.md#the-row-of-the-host).

**First, on Linux:** `tailscaled` has to run as the user of the Host, else the page
[closes each connection](../../packages/ui/README.md#the-guard-of-a-port) and the address shows nothing. Where it
runs as root, run the page by hand [over a socket](../../packages/ui/README.md#over-a-socket) instead.

**On a shared machine** use the page on Linux only, and see to these before you add the setting:

- The folder of the socket of `tailscaled` is yours alone: `chmod 700 <folder>`. The socket itself is open to
  everyone, and through it any account of the machine reaches your tailnet as this machine. A
  folder that was deleted comes back with mode 0755, so look again after that.
- `tailscaled` offers no SOCKS5 or HTTP proxy, and your tailnet's access rules let only your devices connect.
  [Who can still reach the page](../../packages/ui/README.md#what-can-still-reach-it) says why.

**Turn it on.** First, on the Host's machine, run `tailscale serve status`, with the `--socket`
you use if any, and turn off each entry that points at the page, such as one to
`http://127.0.0.1:8787` that you made with `--bg`: `tailscale serve --https=<its port> off`.

Then add to `~/.system/cordis.patch.yml`, in place of a `[]` that stands there:

```yaml
- id: ui
  config:
    allow: you@example.com
    serve:
      https: 8443
```

Where `tailscale` is not on the Host's `PATH`, or its `tailscaled` has a socket of its own, name
the program and its options, each as one text, under `serve`:

```yaml
      command: [/home/me/.local/bin/tailscale, --socket=/home/me/run/tailscaled.sock]
```

A serving Host applies it without a restart. It needs no administrator and opens no port of the machine to its
network. Never use `tailscale funnel`.

**See that it is on.** The Host's log says `ui: the page runs at …`, then
`ui: the address is served on port 8443 …` with what `tailscale serve` printed, which holds the
address. Open it from a device signed in with that login. When it does not open, read the end of that line: a command
that waits for something and serves nothing yet is logged so too. `ui: … is not served` or
`… does not run` gives the reason. A port of the address that something else serves, also one an
earlier `--bg` left, is such a reason: `tailscale serve --https=8443 off`, with the `--socket` you use
if any, frees it.

**Turn on more.** Each of these stands beside `allow` in the same `config`:

```yaml
    changelog: owner/name
    schedules: true
    approve:
      repository: owner/name
      checkout: /home/me/name
```

| Setting | What the page then does | What it needs |
| --- | --- | --- |
| `changelog` | Shows [what comes next and what each release brought](../../packages/ui/README.md#changelog) | `gh` on the Host's `PATH`, signed in under the Host's `HOME` to an account that may read the repository |
| `schedules` | [Changes, pauses and deletes Schedules](../../packages/ui/README.md#change-the-schedules-on-the-page), and [asks and rests their Questions](../../packages/ui/README.md#ask-and-rest-questions-on-the-page), whose text goes to outside websites | `serve` |
| `approve` | [Merges a pull request](../../packages/ui/README.md#approve-a-merge-on-the-page) you approve, with no SSH key | Linux, `serve`, a checkout of the repository by its full path, and `git` and `gh` as above, to an account that may merge and comment |

Before `schedules` or `approve`, read [who else can then press](../../packages/ui/README.md#what-can-still-reach-it), and turn
off each proxy of your own at the address or to the page's port. If one ever served the page at this address, on the same port,
give `serve.https` a port that no proxy of yours ever served.

To put labels and emails on Accounts, edit `~/.system/ui/names.json`
([format](../../packages/ui/README.md#names-of-accounts)).

**Move it.** To another port of the address, change `serve.https` and save: the running Host ends the old address and serves the
new one, as the log says. Open the new address on each device, and add it to the home screen again. Labels stay, being in the
Host home. A change of the row, and a restart or an update of the Host,
[cuts a merge off](../../packages/ui/README.md#what-the-dialog-does): look at the pull request on GitHub afterwards.

**Take it away.** Remove the row's lines from `cordis.patch.yml`; a serving Host then ends the page,
and the address with it. When they were the only ones, delete the file or leave `[]` in it: an
empty file is refused, so the page and its address stay, and the next start of the Host fails.
The address is gone when `pgrep -u "$(id -u)" -f 'serve --https=8443'` prints nothing, `tailscale serve status --json`
lists nothing for the port and the address no longer opens. `ui/` in the Host home stays, with the labels and the
Schedules that were paused or deleted on the page.

**With a proxy of your own.** Without `serve`, give the row `port` and `allow` and run the proxy yourself, such as
`tailscale serve --bg --https=8443 http://127.0.0.1:8787`. The row then takes neither `approve` nor `schedules`. The proxy must
send a `Host` of `localhost`, `127.0.0.1` or a name ending in `.ts.net`. Its config stays when the page is gone: run
`tailscale serve --https=8443 off`, with the `--socket` you use if any, before you turn the page off, stop the Host or change
the port. While nothing listens on
the port, also during a restart or an update of the Host, another user of the machine can, and is then handed your requests
with your login and shows their page at your address.

## Update and go back

A release whose `ui` row has no setting `approve`, `schedules` or `changelog` refuses a config that names it, and
a Host does not boot with a row that is refused: remove such lines from `cordis.patch.yml` before you
go back to one.

A release from before the `ui` row runs no page. For its entry, which can stay, it prints
`patch: entry "ui" not found`. Before going back to one while you use
[a proxy of your own](#open-the-dashboard) for the page, turn the address off
(`tailscale serve --https=8443 off`, with the `--socket` you use if any): nothing of yours listens on its port afterwards. Before going back to a release without the read-only or the submit mode, [revoke the key](#revoke-a-key) of a Coordinator on another device that uses it.

When the Host home is not `~/.system`, set `SYSTEM_HOME` to it in this shell first, here and before the
[block of a restore](recovery-and-releases.md#back-up-and-restore): `system` knows its home, the other lines do not.

```sh
# The directory of the backup is beside the Host home, where a restore looks:
home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd)
# Once no Work runs, to the head of origin/main; a backup that fails starts no update:
system backup --to "$home-backups/before-update" && system update
# Instead, to <commit>, one that is not on main yet:
#   system backup --to "$home-backups/before-update" && system update --to <commit>
# With --to <branch> it is the head of that branch on origin.
# Back to <commit>, an earlier release, without a backup:
#   system update --to <commit>
```

Where the unit `system-host` runs the Host, the update worked when `system host status` is `ready` and its `root`
ends in the `release` that the update printed.

Submit nothing between the backup and the update, and see that no Schedule is due and that
[no run of a finding](#carry-findings-through-as-runs) submits a Work by itself:
that backup is the only way back when the new release writes a record that the
older one [cannot read](#what-closes-the-way-back), and it holds nothing that came after it.
In a directory of its own it is not among the backups that a [daily one](#back-up-every-day)
prunes. Make none when you go back to an earlier release: enough of them would remove it.

Before an update to a release whose `development` Workflow is version 11 or later, give an Account
the capability `review.finding` ([how, and to how many](#ask-for-a-brainstorm)). While no Account offers it, that
release refuses each `development` submission for a workspace with a pull request destination, except a Task with `repairs` and a replay.
Before such an update from a release whose `development` Workflow is older, also settle the open
[runs of findings](#carry-findings-through-as-runs): with the row on, merge or close the pull request of each that has one and see that the run ended.
A run whose pull request is still open then is `stopped` by the new release, because its change has no review of its own.

The update boots the new release once on a copy of your settings and waits, without a limit and with
no way to force it, until the Host has no unfinished Work; one that waits for a Worker to be
[back within the hour](../../packages/work/README.md#waiting-for-a-worker-to-be-back) is unfinished too.
Then it switches and, when the unit `system-host` runs the Host, restarts it, and goes back by itself
when the Host does not come up on the new release within five minutes. It keeps the release before, for `--to`, and removes
the older ones; it removes none when no ready Host answered from a release before the switch, or when the release before is
not known ([Removal](../../packages/host/README.md#the-install)). It switches code, keeps the [links to the skills](#connect-a-coordinator) in step with it, and never
reads or rewrites the store or the unit file ([when to write that again](#install-the-host)), so it does not make it safe to go back to a release that cannot read what
a newer one wrote. Interrupting it while it waits for the Works is safe: running it again finishes it.
One interrupted after the switch, as while it waits for the new Host, does not go back, and neither does the next run:
`current` stays on the new release. When that Host does not come up, or listens and does not answer, go back by hand.
Stop it first: an update changes nothing while a Host listens and does not answer, and only switches when none listens.

```sh
systemctl --user stop system-host
system update --to <commit>
systemctl --user start system-host
```

With the Host stopped, the update says `no Host answers` and prints `"restarted":false`: both are expected. After the
start, look at `system host status` as above.

`<commit>` is the release before, still under `~/.system/releases`: the one
[noted before the update](../../.agents/skills/release/SKILL.md#4-move-main-update-the-host), or the `release` in the `backup.json`
of the newest backup made just before the update that names another release than `current` does. Without either, and with more than
two releases there, nothing names it for certain: the store does not hold it, and `ls -lt ~/.system/releases` shows
about when each was installed, not which one served; the newest can be ones whose update failed. Try the newest that `current` does not name, then the next.

The [host package](../../packages/host/README.md#the-install) has each step, the layout of the install
and the exit statuses; what to do when an update fails is [below](#when-something-fails).

**Machines that run Checks or Attempts.** An update does not move the checkout of System on a
machine under `machines` of the [`checks` row](../../packages/verification/README.md#checks-on-other-machines) or of the
[`claude-code` row](../../packages/runtime/README.md#set-up-a-machine-for-attempts).
After each update, and after going back, move each to the release the Host now runs;
until then its Checks and Attempts go on with the old code. When the two no longer understand each other,
the Host tries the next machine that may have them, and after the last one its own. Move the `machine` of a
[website Account](../../packages/website/README.md#turns-on-another-machine) too; its turns then fail, and do not run
on the Host. Move it while no Attempt runs there, and leave its `~/.system-workers` as it is. `<node directory>` holds that machine's `node` and `corepack`:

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

A store with a `development` Work of version 11 or later that was admitted for a workspace
with a pull request destination, finished or unfinished, cannot be opened by an older release: its pinned
review and repair steps require a release that can read them.

A store with a
`research` Work of version 8 or later, finished or unfinished, cannot be opened by an older
release: its pinned lanes require a release that can read them. Add a
setting that only the newer release understands after the update, and remove it
before going back to the older release. System's rows (`work`, `claude-code`,
`codex`, the website rows, `checks`, `machines`, `research`, `schedule`, `evolution`, `ui` and `mcp`) reject unknown config keys: a row that rejects its config does not mount,
nor does a row that needs it. With such a key left in place, the older release
fails the boot trial and the update exits before switching; if the key were added
before an update that failed after switching, the automatic rollback would put
`current` back on a release that cannot mount those rows.
A release without the `mcp` row starts with [its entry](mcp-over-tailnet.md#add-a-device) still in the settings, but serves
no device. Until you take the entry out, `settings.reason` of `system host status` names it; without commit `3ce7d27`
only the Host's log does. Take `works` out of each entry before going back to a release whose `packages/mcp/src/row.ts`
does not name it: that release refuses the row. It also refuses a device that submits until `names` of the `machines` row
lists it.

**A cancelled Work** closes it for a release whose `packages/work/src/record.ts` does not name `cancel-requested`:
once a client has [cancelled a Work](work-and-clients.md#cancel-a-work), also one that has not ended yet, that release cannot read its
record, and its `work` row does not start.

**An Attempt that is on another machine** closes it for a release whose `claude-code` row knows no `machines`: that
release does not ask the machine, and begins the step again while the first still runs. A release without commit `1724c641`
does ask it, but when it settles an Attempt there whose change could not be captured, it has the
[files that stayed](../../packages/runtime/README.md#files-that-could-not-be-captured) removed. Go back to either once
`elsewhere/` in the Host home is empty.

**An [`antigravity` row](../../packages/runtime/README.md#the-antigravity-row)** closes it for a release without `packages/runtime/src/antigravity.ts`, whose
boot trial names the row as `not mounted`: add the row after the update, and take it out before going back.

A release without commit `033cd21b` does not remove a `system-trial-*` or `system-muse-*` directory that a killed update or a
killed Host left in the Host home. It can hold a copy of a login: after going back, remove it by hand once no update and no turn of Muse uses it.

Let [`diff-review`](../../packages/work/README.md#diff-review) Works end before going back to a release without that Workflow:
it runs an unfinished one without the diff. One that succeeded it can take for a review, in what a repair is given and when it
writes the comment of the pull request again, the state of the head included; its gate does not count it.

A release without commit `60ef75d` refuses an [engineering case](../../packages/verification/README.md#engineering-workers)
that has `faultsRepeatable`, so nothing is measured: before going back, take the field out of the case and submit at a commit without it.

**An item with `found` or `until`** in a [`TODO.yml`](coordinator-notes.md#the-list-of-the-work) does not keep an older release from
starting, but one whose `todoFields` in `packages/api/src/index.ts` does not name the field refuses the whole list: `status` and
`todo.list` give it as `unknown`, and `todo.add`, `todo.change` and a Work from another machine for that Project are refused.
Before going back to one, stop the program that writes `found` and take the lines of both fields out: `waiting` then holds until
somebody removes it, and an item with `until` alone no longer waits.

Four settings close it without an unknown key:

- **`disabled: true` on the `schedule` row**, for a release without commit `bad4929`: it
  passes the boot trial and then stops at its start. Before going back, take that
  line out and write `config: { schedules: [] }` in the row, with the list kept in a
  comment: that also fires nothing.
- **`sandbox: true` together with `machines` on the `checks` row**, for a release
  without commit `e2edf62`: it refuses the row, so the boot trial fails. Take out one of the two.
- **A list in `accounts[].machine` of the `claude-code` row**, for a release whose `workerMachineSchema` in
  `packages/runtime/src/remote.ts` does not name `attempts`: it refuses the row, so the boot trial fails. Write one
  name in place of the list, or take `machine` out. Take `attempts` out of each entry of `machines` too: that release
  does not know the key.
- **`reports: 1` on a Schedule**, for a release whose `packages/work/workflows/research.yml` has a
  `version` below 13: it refuses the `schedule` row, so the boot trial fails. Take `reports` out;
  a release with version 8 to 12 also takes 2 or more, and one below 8 knows no `reports` and refuses any number.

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

A release without commit `7f81e62` opens the store and carries repairs, but gives the Worker of
a repair no review text and no record of the earlier Works, and does not say so. While it serves,
write each finding whole into the repair Task; naming the review,
[as otherwise](work-and-clients.md#write-a-task), is not enough.

### Go back with a backup

Only when the older release, `<commit>` below, does not come up because it cannot read the
store, whether you went back to it or a failed update did so by itself. The Host's log says so
(`journalctl --user -u system-host`); a release that reads the store needs no restore.
A Host that the unit `system-host` does not run is stopped and started, wherever the steps say so, the way
it was started, and its log is where that way writes it: on a Mac, see [its table](#the-host-on-macos).
Going back this way gives up every Work that came after a backup that the older release made or reads. The
settings with the Schedules, the notes with the work list, and the Questions go back to that
backup too, being [in it](../../packages/host/README.md#backup). Copy nothing away first: step 3
sets the later ones aside, and steps 4 and 6 put them back. Submit nothing until the last step is done. The steps of a restore are those of
[Back up and restore](recovery-and-releases.md#back-up-and-restore):

1. Stop each timer or program of yours that submits, as in
   [step 2 of a move](recovery-and-releases.md#move-the-host-to-another-machine); it stays off until step 6.
   Then stop the Host and the backup timer, as in step 1 of a restore.
2. Run `system update --to <commit>`: with no Host serving, it only switches `current`.
3. Move the store aside and copy the backup, with the block in step 2 of a restore. For the
   backup made before an update, `<time>` there is `before-update/<time>`. The logins stay in
   the home, so there is nothing to sign in to.
4. Put back what came after the backup, from the directory that the block made in
   `<Host home>-replaced` (`~/.system-replaced` by default), `<set aside>` below:
   - The notes, the work list and the Questions, all in `projects/`. The notes then name Works
     that the store no longer has.

     ```sh
     (
       home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd) || { echo "no Host home there; nothing was moved" >&2; exit 1; }
       aside=$home-replaced/'<set aside>'
       [ -d "$aside/projects" ] || { echo "no projects in $aside; nothing was moved" >&2; exit 1; }
       if [ -e "$home/projects" ]; then mv "$home/projects" "$aside/projects-of-the-backup" || exit 1; fi
       cp -a "$aside/projects" "$home/"
     )
     ```

   - The later settings in `cordis.patch.yml`, by hand, without those that
     [close the way back](#what-closes-the-way-back), and `reports.yml`, copied over the one of
     the backup where it holds one.
   - Not `schedules/`: that state belongs to the store it was written with.

   With later Questions or settings a Schedule can [stand still after the
   restore](../../packages/host/README.md#a-schedule-that-stands-still-after-a-restore): when its `reason` in
   `system host status` names a key already admitted for a different request, take a way out from there.

   Set the Schedules aside in `cordis.patch.yml` before the start, as in
   [step 3 of a move](recovery-and-releases.md#move-the-host-to-another-machine): one whose
   time has passed would fire at the start. They come back last, as the `cordis.patch.yml` in
   `<set aside>` lists them, in its comment where they were set aside before. Those paused or
   deleted on the dashboard are in `ui/`, which a restore leaves as it is.
5. Read step 4 of a restore, on what happened outside after the backup, then start and look
   as in its step 5.
6. In this order: move the [machines that run Checks or Attempts](#update-and-go-back) to this release,
   connect the `system` MCP server again in each open session (`/mcp` in Claude Code), put
   the Schedules back, start again what submits (`systemctl --user enable --now` on each timer you
   disabled in step 1), and submit again.

## Back up every day

`system backup` copies what the Host knows into a new directory of
`~/.system-backups` and keeps the newest 7; the Host goes on serving.
[What the copy holds](../../packages/host/README.md#backup) and
[how to restore one](recovery-and-releases.md#back-up-and-restore) have their own
places. A copy on the same disk does not survive the loss of that disk: add
`--to <directory>` on another one, a directory of yours in which nobody else may write
([what is refused](../../packages/host/README.md#backup)). It holds no login.
Give each Host a directory of its own there. Where two machines back up into one directory, each can remove a copy the
other is making, whatever the paths of their homes; a backup names its home by the path alone, so with homes of one path
each also prunes the other's backups.

On Linux a systemd user timer runs it every day; [on macOS](#on-macos) launchd does. Write
`~/.config/systemd/user/system-backup.service`, with your `--to` and `--keep`
on the `ExecStart` line when you want others than the defaults, and with the full path of
your Host home there when it is not `~/.system`, since a unit does not see your shell's `SYSTEM_HOME`:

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

### On macOS

The LaunchDaemon `system-backup` runs the backup every day at midnight, without a login. launchd runs a time that the Mac slept through after
it wakes, and does not make up one missed while the Mac was off. As the user the Host is for, write its property list and check it. This block
prints the full path of the list:

```sh
(
  set -e
  home=${SYSTEM_HOME:-$HOME/.system}
  list=$home/system-backup.plist
  xml=$(printf '%s\n' "$home" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g')
  mkdir -p -m 700 "$home/logs"
  cat > "$list" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>system-backup</string>
  <key>UserName</key>
  <string>$(id -un)</string>
  <key>ProgramArguments</key>
  <array>
    <string>$xml/bin/system</string>
    <string>backup</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>0</integer>
    <key>Minute</key>
    <integer>0</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>$xml/logs/backup.out.log</string>
  <key>StandardErrorPath</key>
  <string>$xml/logs/backup.err.log</string>
</dict>
</plist>
EOF
  plutil -lint "$list"
  echo "$list"
)
```

For your `--to` or `--keep`, add each word as a `<string>` line of its own after `backup` before you paste the block, with a full path.
In such a word write `&amp;`, `&lt;` and `&gt;` for `&`, `<` and `>`, and put a `\` before each `$`, backquote and `\`: the
block is XML, and the shell expands what is in it.

An administrator then installs and loads it from any account and directory, with that path in its line `list=`, between
the quotes. The block copies the list to where only root can change it, takes away the copy's access list entries, shows
that copy and asks: [what to look for](#what-to-look-for-in-a-property-list). Only after a `y` does it put the copy in
its place and load it. It replaces no list that is there, also not one that came during the look:

```sh
(
  set -e
  list='<the path that the block printed>'
  [ ! -e /Library/LaunchDaemons/system-backup.plist ] || { echo 'a system-backup.plist is there already: it was not replaced' >&2; exit 1; }
  copy=/var/root/system-backup.plist
  sudo install -o root -g wheel -m 0644 "$list" "$copy"
  sudo /bin/chmod -N "$copy"
  sudo tail -n 1 "$copy" | grep -qx '</plist>' || { echo 'the property list is not whole or cannot be read; nothing was changed' >&2; exit 1; }
  (set -o pipefail; sudo plutil -p "$copy" | cat -v)
  user=$(sudo plutil -extract UserName raw -expect string "$copy") || user=
  [ "0$(id -u -- "$user" 2>/dev/null)" -gt 0 ] || { echo 'its UserName names no ordinary account; nothing was changed' >&2; exit 1; }
  printf 'Load exactly this list, which runs as %s? Type y: ' "$user"
  answer=
  read -r answer || :
  [ "$answer" = y ] || [ "$answer" = Y ] || { echo 'the answer was not y; nothing was changed' >&2; exit 1; }
  [ ! -e /Library/LaunchDaemons/system-backup.plist ] || { echo 'a system-backup.plist came there meanwhile: it was not replaced' >&2; exit 1; }
  sudo mv "$copy" /Library/LaunchDaemons/system-backup.plist
  sudo launchctl bootstrap system /Library/LaunchDaemons/system-backup.plist
  sudo rm "$list"
)
```

When the block failed, mend what the failed command named, such as a full disk, and go on by what is there:

- **It says that a list is there**, or its `bootstrap` line failed. A job that `launchctl print system/system-backup` finds is not
  always from that list: one loaded from an earlier list since removed runs on until it is unloaded. You are done only when you
  know that the job was loaded from the list that is there, and that list is the one you want. Otherwise, as after a failed
  `bootstrap` or with a list that is not whole: unload the job if it is found (`sudo launchctl bootout system/system-backup`),
  remove the list (`sudo rm /Library/LaunchDaemons/system-backup.plist`) and run the block again.
- **It stopped before that**, as when `install` failed, the list was refused or you did not type `y`: nothing was put in place. Run
  the block again; it makes the copy in `/var/root` anew.

The block removes the list at its `list=` only at its end. When that is gone or not whole, run the first block again.

| To | Do |
| --- | --- |
| Run one backup now | `sudo launchctl kickstart system/system-backup`. It returns before the backup ends. |
| See whether the last one failed | `launchctl print system/system-backup`: `last exit code` is 0 after a backup that was made, and another number after one that failed, which leaves every older copy in place. `logs/backup.err.log` in the Host home has the reason. |
| See whether it is still running | The same command: `state = running` |
| Read its line of JSON | As the user the Host is for, with `SYSTEM_HOME` set as for the first block when the Host home is another: `tail -n 1 "${SYSTEM_HOME:-$HOME/.system}/logs/backup.out.log"`. A backup that failed writes no line there, so this is then the line of an older one: first see that the last one did not fail, and compare the time in its `path`, which is in UTC, with the one you expect. |
| Remove it, also before you write a changed list | `sudo launchctl bootout system/system-backup`, then `sudo rm /Library/LaunchDaemons/system-backup.plist`. The copies stay. |

[What was tried on a Mac, and what was not](add-a-machine.md#what-has-been-tried).

## Keep the Host home under version control

Where System keeps its files, what each is and which may be deleted, is in
[the tree of the Host home](../../packages/host/README.md#the-host-home). Keep its settings and Project files, including
Questions, in a private local Git repository. This block works in the Host home:

```sh
(
set -e
cd "${SYSTEM_HOME:-$HOME/.system}"
git init
cat > .gitignore <<'EOF'
/.credentials.yaml*
/accounts/
/attachments/
/releases/
/source/
/source.set-aside-*/
/current
/.current-*
/bin/
/node/
/host.sock
/host*.lock
/state.sqlite*
/schedules/
/elsewhere/
/namespaces/
/logs/
/system-*.plist*
/ui/*
!/ui/schedules-aside.yml
/system-trial-*/
/system-muse-*/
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
too. The block ignores every entry that the table marks as a login, state or code, and `ui/names.json`, which can
hold emails; the top-level `schedules/` is state, not Questions. In a repository whose `.gitignore` lacks a line of the
block, add it: `system-trial-*/` and `system-muse-*/` too can hold a copy of a login. A value from
`.credentials.yaml` must never appear in a tracked file: keep credential
references in settings and inspect the staged diff before committing.

After every settings or Question change, stage the changed files, inspect
`git diff --cached` and commit. Use `git log` to inspect changes and
`git revert <commit>` to undo one instead of keeping hand copies of settings.
Never push this repository to a public remote; any remote must be private.

## Agent tools

[`.agents/README.md`](../../.agents/README.md) lists the skills a coding agent
uses in this repository.

## When something fails

| Symptom | Cause and fix |
| --- | --- |
| `ERR_PNPM_UNSUPPORTED_ENGINE` on install | The shell's Node is older than the floor. Select Node 24 and run the install again. |
| `ERR_PNPM_IGNORED_BUILDS` after adding a dependency | The new dependency has an install script. Decide it in `allowBuilds` in `pnpm-workspace.yaml`; the default answer is `false`. |
| `ERR_PNPM_NO_MATURE_MATCHING_VERSION` when adding or updating a dependency, or `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` on install | A version asked for, or in the lockfile, was published less than a day ago (`minimumReleaseAge` in `pnpm-workspace.yaml`). Take an older one or wait. If it cannot wait, such as a security repair, name the exact version (`name@1.2.3`), one for each the error lists, in `minimumReleaseAgeExclude` in the same file, and remove it when that version is a day old. |
| `pnpm host check` exits 1 | A row is `not mounted`. The boot names it and its reason on stderr; the report names it on stdout. |
| `pnpm host` exits 3 | A Host is already running on this home. Ask it with `pnpm system host status`. `pnpm host check` also exits 3 beside another check. |
| `pnpm host serve` exits 1 with "a Host check is already running" | A `host check` holds the home until its boot has ended. Start the Host again then; the unit `system-host` does so by itself. |
| A Host test fails with status `null` | The Host did not exit within the test's bound. Run `SYSTEM_HOME=$(mktemp -d) pnpm host check` to see why. |
| The boot stops on `cordis.patch.yml` | Your settings in the Host home cannot be applied. The message names the file; fix or remove it. |
| After a run with `sandbox: true`, a new login shell has lost its `PATH` (an older `tmux`, no `claude`) | The CLI's sandbox leaves an empty file in the home for each path it protects and that did not exist, among them `~/.bash_profile`, and bash then skips `~/.profile`. Seen with bubblewrap 0.4.0. Delete the empty `~/.bash_profile`; the other empty files (`~/.zshrc`, `~/.npmrc`, `~/.netrc` and the like) do no harm and can go too. |
| The Host does not start, a Check is not run or a step of a case fails, with "no process namespace can be made"; with `sandbox: true`, a Check is rejected with "containment" | `bwrap` is missing or unprivileged user namespaces are off. On Ubuntu 24.04, [allow them to `bwrap` alone](#allow-bubblewrap-its-namespaces-on-ubuntu-2404). |
| `not connected` from the command line or an MCP tool | No Host is serving this home, or one is still starting, which can take a minute or longer. Run `systemctl --user is-active system-host`: when it prints `active` or `activating`, start nothing and ask again; when no answer comes, `journalctl --user -u system-host` says why, such as a Host that crashes and is [started again each minute](#install-the-host). Otherwise start the service, or `pnpm host serve` where no unit runs the Host; do not submit a new Work to recover an old one. |
| A Work failed | Follow [After a failure](work-and-clients.md#after-a-failure). With one Account for a step, a Host stop can end the Work (`stopped with the Host`): submit it again with a new `--key`. |
| `system update` exits 1 with "does not boot" | The new release fails its boot trial with your settings; the message ends with why. `current` is untouched and the Host kept serving. Fix `cordis.patch.yml`, or update to another commit. |
| `system update` exits 1 after a restart | The Host did not come up on the new release and was put back on the one before; only when `current` named that release already and the Host ran no other is there none to go back to, and `current` stays on it. `journalctl --user -u system-host` has the reason. Before you call the release bad, look there for a start that was only slow: one that needs longer than [the wait](../../packages/host/README.md#the-install) counts as failed, and shows no error between its start and its stop. Then find what slowed it and run the update again. |
| `system update` exits 1 with "the launcher bin/system could not be written" | The update did switch: `current` names the new release. Fix what the message names under `bin/` in the Host home and run the update again to write the launcher. |
| `system update` exits 1 with "could not be asked" | `systemctl --user` cannot reach systemd from this shell, such as one started by `cron` or `sudo -u`, so the update cannot tell whether the unit runs the Host. Nothing was switched. Run it from a login session of the user, or set `XDG_RUNTIME_DIR=/run/user/$(id -u)`. |
| `system update` exits 1 with "listens and does not answer" | A Host serves the home and left three asks in a row unanswered. Nothing was switched. Run the update again once the Host answers or is stopped. |
| `system update` exits 1 with "no Host has answered" | The Host went away while the update waited for its Works, and did not come back within five minutes. Nothing was switched. Start the Host and run the update again; when it is to stay stopped, run the update again as it is, and it only switches. |
| `system update` exits 3 | Another update of this home is running. |
| `system update` says that the Host is not the unit, or runs from a checkout | It switched `current` and restarted nothing. A Host that runs from the install is restarted by whoever started it; one from a checkout moves to the install when you stop it, [write the unit](#install-the-host) and restart the unit. |
| `system` ends with "Cannot find module" and a path under `current`, or the shell finds no `bin/system` | `current` or the launcher was removed, or there is no install yet. Run the first update from a checkout: `pnpm --silent host update`. |

An older Node only warns outside the install: a Host was seen to boot on
Node 22, which DSH does not support. Check `node --version` before trusting a run.

### Allow bubblewrap its namespaces on Ubuntu 24.04

`cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns` prints 1 where AppArmor restricts
them. These two commands of [`install.sh`](../../install.sh) allow them to `/usr/bin/bwrap`, which must
be the first `bwrap` on `PATH`. The restriction stays on for every other program, but any program
can then make user namespaces through `/usr/bin/bwrap`:

```sh
printf '%s\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile system-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '}' | sudo tee /etc/apparmor.d/system-bwrap >/dev/null
sudo apparmor_parser -r /etc/apparmor.d/system-bwrap
```

To undo it: `sudo apparmor_parser -R /etc/apparmor.d/system-bwrap && sudo rm /etc/apparmor.d/system-bwrap`.
