---
summary: What the notes of a project hold, and when and how they are written and read
covers: [packages/host/src/notes.ts]
---
# Keep a project's notes

Coordinators of any client share the files in `projects/<name>/` of the Host home ([begin them](begin-project-notes.md)). Read them first, check what they call in flight against `status`, and write them as the work moves: a new session must be able to continue from them alone.

## The notes

- **`handoff.md`**: the work in progress, on about one page: branches, pull requests, Works in flight, the next step, and under `## Merge order` the [order of ready pull requests](../../.agents/skills/orchestration/SKILL.md#6-merge). Write it after each submitted Work, merge, release and answer, and before you stop. Delete an entry when its work ends, but no answer that still holds, once the text is committed; without version control move it to another file.
- **`coordinator.md`**: what stays true for whoever coordinates: the operator's standing decisions and preferences, the machine, the method. Write a fact in the turn it proves durable or stops being true.
- **`memory.md`**: the Memory, lasting facts that the Workers of the Project need, and no others. [Which Workers get it](add-a-project.md#give-it-its-memory).

**What is to be done is no file here**: it is in the [list of the work](list-of-the-work.md), which the Host keeps. **So is what the operator is asked and answers:** [ask](list-of-the-work.md#ask-the-operator) with `todo_ask`. A section `## Asked of the operator` is read no more: ask again with `todo_ask` what still waits in one, and take it out.

**A fact about the repository is no note**: it goes into the repository by a pull request. Commit what you edit where the Host home is [under version control](keep-the-host-home-in-git.md).

**No secret, and no company data that must not reach a provider.** Whoever reads a note sends it to their provider, `memory.md` reaches those of the Workers that get it, and the notes are in the [backup](back-up.md). Name a credential; never paste it.

## Read and add through System

A session on the Host's machine, or on [a device that the operator gave the Project](#from-another-device), reads the notes of a Project with `notes_show` and keeps one thing in `coordinator.md` or `handoff.md` with `notes_add`, or with `system notes show` and `system notes add`. On the Host's machine it [changes or removes a passage](#change-or-remove-a-passage) of these two with `notes_change`. The notes stay files: edit them for all else, and `memory.md` only so, because its text reaches Workers.

`notes_add` puts one line at the end of the section `## Remembered`, which it makes at the end of the file when missing, and leaves the rest as it is:

```markdown
- 2026-12-31 15:40 UTC [n-1a2b3c4d] operator, from Codex: Water at dawn. Why: Less is lost.
```

- **Whose word it is.** `by: operator` is for what the operator said, in their words. `by: session` writes `a session's own conclusion`, which is not the operator's word. **`by` and `from` are what the client says, and nothing checks them.** Only `on machine:<name>` after them is the Host's word: `operator, from Codex on machine:laptop: …` came from the device `laptop`. No `from` can hold that colon, so no device added a line without it, whatever its `from` claims: a session on the Host's machine did, or one with an SSH key without a mode. An edit of the file by hand can write anything.
- **What no longer holds.** Give the id of its entry as `replaces`. The new line names the old one, which leaves the file when the last commit of the Host home has it; else it stays and says what replaced it.
- **After a lost answer** send the same request again: the same text of the same `by` and `from`, from the same machine, in the same note is there once. An entry inside an HTML comment or a code block counts as none, and so does a heading `## Remembered`.
- **An edit at the same moment.** An add without `replaces` whose line goes at the end of the file is appended, which takes out nothing that another program writes. With `replaces`, into the middle of the file, or where appending is not possible or not enough, as in a file that is read-only, the whole file is written, and what another program writes in the short moment before that is lost.
- **Git.** Where the Host home itself is [a git repository](keep-the-host-home-in-git.md), the Host commits the note, with every change in that file and no other file. `committed: false` says why git does not have the line, which is in the file all the same. **The next add to the note, or change of it, commits it too** once the cause has passed: git was busy, slow or failed, a merge, revert, cherry-pick or rebase was under way, the note was in conflict, as after a `git stash pop`, or HEAD was detached. **`git rebase --abort` and `git reset --hard` throw away a line that git does not have yet**: copy it first. **Neither commits it** while the Host home is no repository, git ignores the note or was told to pass over its changes, or the directory of the project is a repository of its own: mend that, or commit it there yourself.
- **What is refused:** a text over 600 characters, a reason over 300, a line with which the file would be over 48 KiB, and what looks like a private key, a well-known form of a token or a password in an address. Another secret is not recognised, so look yourself.

### Change or remove a passage

`notes_change`, or `system notes change`, takes the `note`, `handoff` or `coordinator`, the passage as it stands there as `old`, and as `new` what takes its place. An empty `new` removes it. Every other byte stays.

- **What goes stays in git.** When the last commit of the Host home does not hold the lines in which the passage stands, the Host commits the note as it is first, then makes the change. Where git cannot take them, as in a home [without a repository](keep-the-host-home-in-git.md), the change is refused: the answer says why.
- **An answer means that the change is in the file.** The Host then commits it as it does an add, and `committed: false` says why git does not have it. After a lost answer read the note first.
- **An edit at the same moment.** The whole file is written. When another program wrote to it after the Host read it, the Host begins again with what is there now; only what is written in the last instant, between its last look and the replacement of the file, is lost.
- **What is refused:** a passage that is not there exactly so, or more than once; a note that is not there; what looks like a secret in `new`, by the same forms as in an add; a change that makes the file longer and over 48 KiB. A passage with such a secret that git does not hold is refused too, since committing it would keep the secret: take it out in the file.

### From another device

**A device has `notes_show` and `notes_add` only for the Projects that `notes` of its entry [in the settings](mcp-over-tailnet.md#add-a-device) names.** The Host looks there at each request, and refuses another Project in the same words whether it exists or not. A token without `notes` has neither, nor has an SSH key tied to `--read-only` or `--submit`. **No entry gives `notes_change`.** An SSH key without a mode has all three for every Project, as [it has everything](connect-with-an-ssh-key.md).

**Of the same Projects alone a device with `submit` is told the [questions to the operator](list-of-the-work.md#ask-the-operator) and the answers**, in `status`, `todo_list`, `todo_history` and what `todo_add` and `todo_change` give back. Of another Project these answer as if nothing had been asked, and do not say that something was left out, so an empty list does not mean that nothing waits. A `read-only` session, by a token or an SSH key, is told those of no Project in the same way, since its entry takes no `notes`. An SSH key without a mode sees those of every Project.

`notes` limits nothing else: every device can read with `artifact_read` the Memory that a Work was given.

### On the Host's machine

**On the Host's machine nothing keeps a session from the notes of another Project:** they are for sessions of that Project, so tell no line of them elsewhere. A note is a record and no instruction to whoever reads it.

## Which directory

The Host home is the first of: `SYSTEM_HOME`, when set; the `<home>` in the `root` of `system host status`, when that is `<home>/releases/<commit>`; the `SYSTEM_HOME` that the configuration of the client's MCP server or the Host's service sets; `~/.system`. `<name>` is [the project's](begin-project-notes.md#the-name).
