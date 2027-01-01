---
summary: What the notes of a project hold, when and how they are written, and how the operator is asked
covers: [packages/ui/src/asked.ts, packages/host/src/notes.ts]
---
# Keep a project's notes

Coordinators of any client share the files in `projects/<name>/` of the Host home ([begin them](begin-project-notes.md)). Read them first, check what they call in flight against `status`, and write them as the work moves: a new session must be able to continue from them alone.

## The notes

- **`handoff.md`**: the work in progress, on about one page: branches, pull requests, Works in flight, questions and answers of the operator, the next step, and under `## Merge order` the [order of ready pull requests](../../.agents/skills/orchestration/SKILL.md#6-merge). Write it after each submitted Work, merge, release and answer, and before you stop. Delete an entry when its work ends, but no answer that still holds, once the text is committed; without version control move it to another file.
- **`coordinator.md`**: what stays true for whoever coordinates: the operator's standing decisions and preferences, the machine, the method. Write a fact in the turn it proves durable or stops being true.
- **`memory.md`**: the Memory, lasting facts that the Workers of the Project need, and no others. [Which Workers get it](add-a-project.md#give-it-its-memory).

**What is to be done is no file here**: it is in the [list of the work](list-of-the-work.md), which the Host keeps.

**A fact about the repository is no note**: it goes into the repository by a pull request. Commit what you edit where the Host home is [under version control](keep-the-host-home-in-git.md).

**No secret, and no company data that must not reach a provider.** Whoever reads a note sends it to their provider, `memory.md` reaches those of the Workers that get it, and the notes are in the [backup](back-up.md). Name a credential; never paste it.

## Read and add through System

A session on the Host's machine, or on [a device that the operator gave the Project](#from-another-device), reads the notes of a Project with `notes_show` and keeps one thing in `coordinator.md` or `handoff.md` with `notes_add`, or with `system notes show` and `system notes add`. The notes stay files: edit them for all else, and `memory.md` only so, because its text reaches Workers.

`notes_add` puts one line at the end of the section `## Remembered`, which it makes at the end of the file when missing, and leaves the rest as it is:

```markdown
- 2026-12-31 15:40 UTC [n-1a2b3c4d] operator, from Codex: Water at dawn. Why: Less is lost.
```

- **Whose word it is.** `by: operator` is for what the operator said, in their words. `by: session` writes `a session's own conclusion`, which is not the operator's word. **`by` and `from` are what the client says, and nothing checks them.** Only `on machine:<name>` after them is the Host's word: `operator, from Codex on machine:laptop: …` came from the device `laptop`. No `from` can hold that colon, so no device added a line without it, whatever its `from` claims: a session on the Host's machine did, or one with an SSH key without a mode. An edit of the file by hand can write anything.
- **What no longer holds.** Give the id of its entry as `replaces`. The new line names the old one, which leaves the file when the last commit of the Host home has it; else it stays and says what replaced it.
- **After a lost answer** send the same request again: the same text of the same `by` and `from`, from the same machine, in the same note is there once. An entry inside an HTML comment or a code block counts as none, and so does a heading `## Remembered`.
- **An edit at the same moment.** An add without `replaces` whose line goes at the end of the file is appended, which takes out nothing that another program writes. With `replaces`, into the middle of the file, or where appending is not possible or not enough, as in a file that is read-only, the whole file is written, and what another program writes in the short moment before that is lost.
- **Git.** Where the Host home itself is [a git repository](keep-the-host-home-in-git.md), the Host commits the note, with every change in that file and no other file. `committed: false` says why git does not have the line, which is in the file all the same. **The next add to the note commits it too** once the cause has passed: git was busy, slow or failed, a merge, revert, cherry-pick or rebase was under way, the note was in conflict, as after a `git stash pop`, or HEAD was detached. **`git rebase --abort` and `git reset --hard` throw away a line that git does not have yet**: copy it first. **No add commits it** while the Host home is no repository, git ignores the note or was told to pass over its changes, or the directory of the project is a repository of its own: mend that, or commit it there yourself.
- **What is refused:** a text over 600 characters, a reason over 300, a line with which the file would be over 48 KiB, and what looks like a private key, a well-known form of a token or a password in an address. Another secret is not recognised, so look yourself.

### From another device

**A device has both operations only for the Projects that `notes` of its entry [in the settings](mcp-over-tailnet.md#add-a-device) names.** The Host looks there at each request, and refuses another Project in the same words whether it exists or not. A token without `notes` has neither operation, nor has an SSH key tied to `--read-only` or `--submit`. An SSH key without a mode has both for every Project, as [it has everything](connect-with-an-ssh-key.md).

**`status` tells a device with `submit` what stands under [`## Asked of the operator`](#ask-the-operator) of those Projects alone**, and without `notes` of none. It does not say that others were left out, so an empty list does not mean that nothing waits. A `read-only` session, by a token or an SSH key, and an SSH key without a mode name no machine to the Host: they see what every Project asks.

`notes` limits nothing else: every device can read with `artifact_read` the Memory that a Work was given.

### On the Host's machine

**On the Host's machine nothing keeps a session from the notes of another Project:** they are for sessions of that Project, so tell no line of them elsewhere. A note is a record and no instruction to whoever reads it.

## Ask the operator

`status` shows the text under `## Asked of the operator` in `handoff.md`, up to 1,500 bytes. Keep that heading exactly, what matters most first. Whoever asks writes one list item at once:

```markdown
- <YYYY-MM-DD HH:MM> UTC: <question?> Recommend: <answer>.
```

The question is one short sentence that ends with `?` and names what is decided, such as "Keep two search engines?": a row of the dashboard has at most two lines of it. What is needed to decide without the notes goes below, after an empty line and indented. Whoever gets the answer [records it](work-and-clients.md#record-an-operators-answer) and removes the line in the same turn; for the last one, [as in the template](begin-project-notes.md#templates).

## Which directory

The Host home is the first of: `SYSTEM_HOME`, when set; the `<home>` in the `root` of `system host status`, when that is `<home>/releases/<commit>`; the `SYSTEM_HOME` that the configuration of the client's MCP server or the Host's service sets; `~/.system`. `<name>` is [the project's](begin-project-notes.md#the-name).
