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

**What is to be done is no file here**: it is in the [list of the work](list-of-the-work.md), which the Host keeps. **So is what the operator is asked and answers:** [ask](list-of-the-work.md#ask-the-operator) with `todo_ask`.

**A fact about the repository is no note**: it goes into the repository by a pull request. Commit what you edit where the Host home is [under version control](keep-the-host-home-in-git.md).

**No secret, and no company data that must not reach a provider.** Whoever reads a note sends it to their provider, `memory.md` reaches those of the Workers that get it, and the notes are in the [backup](back-up.md). Name a credential; never paste it.

## Read and add through System

A session on the Host's machine, or on [a device that the operator gave the Project](#from-another-device), reads the notes of a Project with `notes_show` and keeps one thing in `coordinator.md` or `handoff.md` with `notes_add`, or with `system notes show` and `system notes add`. On the Host's machine it [changes or removes a passage](#change-or-remove-a-passage) of these two with `notes_change`. The notes stay files: edit them for all else, and `memory.md` only so, because its text reaches Workers.

`notes_add` puts one line at the end of the section `## Remembered`, which it makes at the end of the file when missing, and leaves the rest as it is:

```markdown
- 2026-12-31 15:40 UTC [n-1a2b3c4d] operator, from Codex: Water at dawn. Why: Less is lost.
```

- **`by` and `from` are what the client says, and nothing checks them**: only `on machine:<name>` after them is the Host's word, a line without it came from the Host's machine or an SSH key without a mode, and an edit of the file by hand can write anything.
- **An add with `replaces`, or one that cannot simply be appended at the end of the file, can lose what another program writes to the file at the same moment.**
- **Git.** Where the Host home itself is [a git repository](keep-the-host-home-in-git.md), the Host commits the note, with every change in that file and no other file. **`git rebase --abort` and `git reset --hard` throw away a line that git does not have yet**: copy it first. **No add commits it** while the Host home is no repository, git ignores the note or was told to pass over its changes, or the directory of the project is a repository of its own: mend that, or commit it there yourself.
- **Also refused:** a line with which the file would be over 48 KiB, and what looks like a private key, a well-known form of a token or a password in an address. Another secret is not recognised, so look yourself.

### Change or remove a passage

`notes_change` replaces or removes a passage of `handoff.md` or `coordinator.md`. Like an edit by hand it can write anything, also into a line of the Host.

- **Without [a git repository](keep-the-host-home-in-git.md) in the Host home every change is refused**: nothing would keep what goes.
- **What another program writes to the file in the instant before the Host replaces it is lost.** The Host begins again when it sees an earlier write.
- **Also refused:** a change that makes the file longer and over 48 KiB, and what looks like a secret in the new text, by the same forms as in an add. So is a passage whose lines hold such a secret that git does not hold, since the commit before the change would keep it: take it out in the file.

### From another device

**A device has `notes_show` and `notes_add` only for the Projects that `notes` of its entry [in the settings](mcp-over-tailnet.md#add-a-device) names.** The Host looks there at each request, and refuses another Project in the same words whether it exists or not. A token without `notes` has neither, nor has an SSH key tied to `--read-only` or `--submit`. **No entry gives `notes_change`.** An SSH key without a mode has all three for every Project, as [it has everything](connect-with-an-ssh-key.md).

**Of the same Projects alone a device with `submit` is told the [questions to the operator](list-of-the-work.md#ask-the-operator) and the answers**, in `status`, `todo_list`, `todo_history`, what `todo_add` and `todo_change` give back, and the [events](../../packages/mcp/docs/connect-a-client.md#subscribe-to-events). Of another Project these answer as if nothing had been asked, and do not say that something was left out, so an empty list does not mean that nothing waits. A `read-only` session, by a token or an SSH key, is told those of no Project in the same way, since its entry takes no `notes`. An SSH key without a mode sees those of every Project.

**The `goal` of an item goes by the Project of the goal**, whichever list the item is in. Of a Project that its entry does not name, a device is told none, and that is not said; it can set none, and is refused in the same words whether the direction exists or not. An empty `goal` from it leaves one that it is not told of in place.

`notes` limits nothing else: every device can read with `artifact_read` the Memory that a Work was given.

### On the Host's machine

**On the Host's machine nothing keeps a session from the notes of another Project:** they are for sessions of that Project, so tell no line of them elsewhere. A note is a record and no instruction to whoever reads it.

## Which directory

The Host home is the first of: `SYSTEM_HOME`, when set; the `<home>` in the `root` of `system host status`, when that is `<home>/releases/<commit>`; the `SYSTEM_HOME` that the configuration of the client's MCP server or the Host's service sets; `~/.system`. `<name>` is [the project's](begin-project-notes.md#the-name).
