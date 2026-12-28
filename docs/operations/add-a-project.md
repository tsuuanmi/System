---
summary: How to approve a repository on the Host - its row, its Check, its Memory - and see that Works run in it
related: ["[[docs/operations/prove-a-check]]", "[[docs/operations/remove-a-project]]", "[[docs/operations/turn-on-the-sandbox]]", "[[docs/operations/coordinator-notes]]"]
---
# Add a Project

You need an [installed Host](install.md) that serves, its user, and [Node 24 on `PATH`](install.md#with-one-command), which a machine set up by `install.sh` may lack. For another Host home, set `SYSTEM_HOME` to it first.

## 1. Know what you approve

Workers run commands in worktrees of the repository, and the Host runs its Check and opens draft pull requests at the destination you name. **With the sandbox off, the default, those commands have your disk, home and network.** [With it on](turn-on-the-sandbox.md) they have less, and a Worker's can still read most of the disk.

- Approve only a repository that holds nothing sensitive ([the Development phase](../architecture/development-phase.md#what-is-on-and-off)).
- Keep secrets out of Tasks and the Memory: they reach every Worker of a Work, website Workers too. Only a `diff-review` is given no Memory.
- With the sandbox on, a Claude Code Worker's commands reach only the hosts of `allowedDomains`, and a Codex Worker's none. For a repository in another language, fill its package store under `commandHome` before the first Task or, for Claude Code, add its registry to `allowedDomains`.

## 2. Add the row

Edit `cordis.patch.yml` in the Host home. A patch's `config` replaces the whole config of the row, so keep what is there and add to the list. With a workspace that was there and the new `Website`, the whole entry is:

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
| `path` | Yes | Absolute path of the repository |
| `name` | No | Name of the Project, and of its directory in `projects/` of the Host home. Letters, digits, `.`, `_` and `-`, with no leading dot; unique on the Host, which does not boot with two alike. Without it, the last segment of `path` |
| `pullRequest` | No | Where draft pull requests go. Without it a passed Work keeps a local branch, and `review` and `repairs` are refused: read the difference and merge it yourself, or give the branch as `ref` to the next Task ([Prove the result](work-and-clients.md#prove-the-result)) |
| `pullRequest.remote`, `.base` | With `pullRequest` | A named git remote with a GitHub URL, and the destination branch. Neither is guessed |
| `check.name` | Yes | The name recorded with the Verdict; not empty |
| `check.run` | Yes | The shell command of the one Check, run on the exact candidate; not empty |
| `check.timeoutSeconds` | No | A positive whole number of seconds, at most 2147463 (some 24 days); default 600 |

The [`work` package](../../packages/work/README.md#settings) owns these fields.

**Choose the Check.** Take the repository's own. With no tests, take the smallest command that fails when the project is broken: a syntax check, a build, one run of the program. One that always passes, such as `true`, proves nothing. It gets a fresh checkout without ignored folders such as `.venv`, so the command builds them: `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python -m pytest`. For an analysis, see [Run an analysis again as a Check](check-an-analysis.md).

**To publish**, the Host's `git` must be able to fetch and push, and a signed-in `gh` on its `PATH` to read, open and comment on pull requests. Without that, publishing fails, not the start of the Host.

Then [run the Check by hand](prove-a-check.md) on the commit the first Task would start from.

## 3. Try the settings

The `work` row waits for a restart, as does each edit that [does not apply live](../../packages/host/docs/settings.md#what-applies-when). In `system host status`, `settings.pendingRestart` names the waiting rows, and `settings.reason` says why an edit is refused, or names a patch whose `id` is no row.

Before the restart, try the file in a home that is thrown away. This opens no store of yours and serves nothing. It names the program itself, because the launcher `system` fixes its Host home:

```sh
project_host=${SYSTEM_HOME:-"$HOME/.system"}
project_trial=$(mktemp -d)
chmod 700 "$project_trial"
cp "$project_host/cordis.patch.yml" "$project_trial/cordis.patch.yml"
SYSTEM_HOME="$project_trial" node "$project_host/current/packages/host/bin/host.ts" check
```

It worked with exit 0 and `"ready": true`. **A misspelt row `id` gives that too and does nothing**: only `settings.reason` names it. A refused workspace gives exit 1 and `not mounted`, with the setting on stderr. A malformed file can end the boot before any JSON. **Mend the settings and repeat the trial until it succeeds**: the restart takes the file as it is. Afterwards:

```sh
rm -rf "$project_trial"
```

## 4. Restart

A restart interrupts running Attempts. So submit nothing, wait until `works.running` of `system host status` is 0, and [restart](run-the-host.md). It worked when the status says `"ready": true` with the installed release as `root`; for a minute or longer it can say `not connected`.

## Give it its Memory

The Memory is one file with what every Worker of the Project must know. Write it before the first Work, under the Project's name (here `System`):

```sh
home=${SYSTEM_HOME:-~/.system}
mkdir -p -m 700 "$home" "$home/projects/System"
$EDITOR "$home/projects/System/memory.md"
```

| Topic | Behaviour |
| --- | --- |
| Who reads it | Every Worker of a Work gets the text of the moment the Work was admitted, before the Task. A change reaches the Works admitted afterwards |
| What belongs in it | [Keep a project's notes](coordinator-notes.md#the-notes) |
| Size | 16 KiB reach a Worker. A longer file is cut at a line, and the Worker is told so |
| See what was told | `system work show --work <id>` names the `memory` Artifact, when the file is not empty, and the `prompt` of each Attempt. `system artifact read --artifact <id>` prints either |

More: [`work`](../../packages/work/docs/submit-a-work.md#project-and-memory).

## See that it works

With Accounts that [offer the brainstorm steps](give-an-account-work.md#ask-for-a-brainstorm), ask one small question, with your Project's name:

```sh
printf '%s\n' 'title: Check the Project' 'goal: Suggest one sentence for a welcome page.' |
  system work submit --workflow brainstorm --project Website --task -
```

`refused: no Worker with brainstorm.idea is ready on this Host` also means that the Project is known: look at the Accounts. Else `system work show --work <id>` has the state, the reason, `memory`, the Attempts and the `result`.

This tries neither the Check nor publishing. For those, carry a small [development Work](develop.md#run-a-work) and read its Verdict and publication. A question about the repository (`investigate`) needs an Account with `investigate.report` ([how to ask](ask-for-research.md)).

## Afterwards

- **Two Projects on one Host** share its Slots, its Accounts and the limit of Checks at once: `checks` of the `work` row and the places on [other machines](../../packages/verification/docs/other-machines.md).
- **To take it off:** [Remove a Project](remove-a-project.md).
- **Questions on a schedule:** [Schedule as a Coordinator](execution-and-portability.md#schedule-as-a-coordinator).
