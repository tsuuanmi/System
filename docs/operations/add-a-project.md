---
summary: How to approve a repository or a folder on the Host, and how to take it off again
---
# Add a Project

You need an [installed Host](install.md), its user, and [Node 24 on `PATH`](install.md#with-one-command). For another Host home, set `SYSTEM_HOME` first.

## 1. Know what you approve

Workers run commands in worktrees of the repository, and the Host runs its Check and opens draft pull requests. **With the sandbox off, the default, those commands have your disk, home and network.** [With it on](turn-on-the-sandbox.md) a Worker's can still read most of the disk.

- Approve only a repository that holds nothing sensitive ([the Development phase](../architecture/development-phase.md#what-is-on-and-off)).
- Keep secrets out of Tasks and the Memory: both reach Workers, and a Task can reach outside websites.
- With the sandbox on, fill its package store under `commandHome` first: Workers reach [few hosts or none](turn-on-the-sandbox.md#what-each-can-reach).

## 2. Add the row

Edit `cordis.patch.yml` in the Host home. **A patch's `config` replaces the whole config of the row**, so keep what is there and add to the list:

```yaml
- id: work
  config:
    workspaces:
      - path: /home/me/workspaces/website
        name: Website
        pullRequest: { remote: origin, base: main }
        check:
          name: check
          run: npm ci && npm test
          timeoutSeconds: 600
```

| Field | Meaning |
| --- | --- |
| `path` | Required. Absolute path of the repository |
| `name` | Name of the Project and of its directory in `projects/` of the Host home: letters, digits, `.`, `_` and `-`, no leading dot, unique on the Host. Default: the last segment of `path` |
| `pullRequest` | A git remote with a GitHub URL, and the destination branch. It needs `git` that can push and a signed-in `gh`. Without it a passed Work keeps a local branch, and `review` and `repairs` are refused |
| `files` | Only for [a folder that is read](#add-a-folder-that-is-only-read) |
| `results` | Absolute path of [a folder that gets the answers](#get-the-answers-as-files), outside the Host home |
| `check.name`, `check.run` | Required without `files`. The name recorded with the Verdict, and the shell command |
| `check.timeoutSeconds` | A whole number up to 2147463; default 600 |

**Choose the Check.** Take the repository's own, or else the smallest command that fails when the project is broken. It gets a fresh checkout without ignored folders, so it installs what it needs.

### Add a folder that is only read

An entry with `files` names a plain folder, such as notes that nobody commits. `investigate` reads its present files, by hand or [by a Schedule](execution-and-portability.md#schedule-as-a-coordinator), and `development` and `operations` are refused there, the latter because it would run commands from the folder that nobody reviewed:

```yaml
      - path: /home/me/notes
        files: ['*.md']
```

- `files` holds git pathspecs (`pathspec` in `git help glossary`): `*.md` matches at any depth, `plans` all of that directory, and `':!drafts'` takes away.
- **Left out, without a word:** links, and each file or directory whose name begins with a dot. Ignore rules leave nothing out.
- A git repository can be named too. Its uncommitted files are read, and its commits are not. One inside the folder is read as any directory.
- The Host writes nothing in the folder, but for answers where [`results`](#get-the-answers-as-files) names a place in it. Each Work reads a copy of its own: [how long it stays](../../packages/work/docs/submit-a-work.md#a-folder).
- Take the entry out [before you go back](../../packages/work/README.md#going-back) to a release that does not know `files`.

### Get the answers as files

With `results`, in an entry with or without `files`, the answer of each `investigate` Work of that workspace is also put as one new file into the folder you name. Make the folder first: the Host makes none.

```yaml
      - path: /home/me/notes
        files: ['*.md', ':!answers']
        results: /home/me/notes/answers
```

- **When:** once the Work succeeded. A Work keeps the folder that the settings named when it was admitted. One submitted from another machine, a replay and any other Workflow leave no file.
- **What:** `2026-12-31 The title.md`, with the day of the Work's end in UTC and the title of its Task, holds the text of the answer. In the name `/`, `\`, `:` and control characters become `-`, dots at the start of the title go, and a long title is cut. Where the name is taken, the ID of the Work is added. `publication.file` of `system work show --work <id>` is the path.
- **Once:** nothing that is there is changed. After the Host recorded the file it never writes it again, so edit, move or delete it as you like.
- **Answers inside a folder that is read are read by the next Work**, unless a pattern takes them away, as `':!answers'` does above.
- **When it fails**, as for a folder that is missing or closed, the Work stays succeeded, `system status` counts it as not published, and `publication.reason` of `work show` has the cause. Mend it and run `system work publish --work <id>`. [What else refuses it](../../packages/work/docs/publish.md#an-answer-as-a-file).
- Take `results` out [before you go back](../../packages/work/README.md#going-back) to a release that does not know it.

## 3. Try the settings

Before the restart, try the file in a home that is thrown away:

```sh
project_host=${SYSTEM_HOME:-"$HOME/.system"}
project_trial=$(mktemp -d)
cp "$project_host/cordis.patch.yml" "$project_trial/"
SYSTEM_HOME="$project_trial" node "$project_host/current/packages/host/bin/host.ts" check
rm -rf "$project_trial"
```

It worked when it prints `"ready": true`; otherwise stderr names the fault. **Mend the file and repeat until it succeeds**: the restart takes it as it is. **A misspelt row `id` passes and does nothing**: only `settings.reason` of `system host status` names it.

## 4. Restart

A restart interrupts running Attempts. Submit nothing, wait until `works.running` of `system host status` is 0, and [restart](run-the-host.md). It worked when `settings.pendingRestart` names no row. Then carry one small `development` Work, which tries the Check and publishing, or for a folder one `investigate`.

## Give it its Memory

The Memory is one file with [what the Workers of the Project must know](coordinator-notes.md#the-notes): `projects/<name>/memory.md` in the Host home, its directory with mode 700. A Work gets the text of the moment it was admitted, at most 16 KiB. [Website Workers](../../packages/website/README.md#contract) and [`antigravity`](../../packages/runtime/docs/antigravity.md#one-run) are not given it: what they need is in the Task.

## Remove a Project

This deletes nothing, and the operator approves it. In this order:

1. In `cordis.patch.yml`, remove from the `schedule` row each entry whose `project` is this one; write `schedules: []` when none is left. Remove its entry of [`reports.yml`](../../packages/reports/README.md#settings) once its answers are carried.
2. While the Project is still listed, ask for the reviews and repairs you want. Then wait until `system status` shows none of its Works among `running`, with `running.omitted` at 0: removing the row stops none.
3. Delete its entry from `workspaces`. After the last one write `workspaces: []`: an empty `workspaces:` is refused.
4. [Try the settings](#3-try-the-settings), then [restart](#4-restart).

The Host then refuses Works in its repository and reviews of this Project, unless another entry has its path or name. Its Works, Artifacts and `projects/<name>/` stay. [The copies of a folder](../../packages/work/docs/submit-a-work.md#a-folder) go at the restart.
