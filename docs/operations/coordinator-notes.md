---
summary: What the notes of a project hold, when they are written, and how the operator is asked
covers: [packages/ui/src/asked.ts]
---
# Keep a project's notes

Coordinators of any client share the files in `projects/<name>/` of the Host home ([begin them](begin-project-notes.md)). Read them first, check what they call in flight against `status`, and write them as the work moves: a new session must be able to continue from them alone.

## The notes

- **`handoff.md`**: the work in progress, on about one page: branches, pull requests, Works in flight, questions and answers of the operator, the next step, and under `## Merge order` the [order of ready pull requests](../../.agents/skills/orchestration/SKILL.md#6-merge). Write it after each submitted Work, merge, release and answer, and before you stop. Delete an entry when its work ends, but no answer that still holds, once the text is committed; without version control move it to another file.
- **`coordinator.md`**: what stays true for whoever coordinates: the operator's standing decisions and preferences, the machine, the method. Write a fact in the turn it proves durable or stops being true.
- **`memory.md`**: the Memory, lasting facts that the Workers of the Project need, and no others. [Which Workers get it](add-a-project.md#give-it-its-memory).

**What is to be done is no file here**: it is in the [list of the work](list-of-the-work.md), which the Host keeps.

**A fact about the repository is no note**: it goes into the repository by a pull request. Commit the notes where the Host home is [under version control](keep-the-host-home-in-git.md).

**No secret, and no company data that must not reach a provider.** Whoever reads a note sends it to their provider, `memory.md` reaches those of the Workers that get it, and the notes are in the [backup](back-up.md). Name a credential; never paste it.

## Ask the operator

`status` shows the text under `## Asked of the operator` in `handoff.md`, up to 1,500 bytes. Keep that heading exactly, what matters most first. Whoever asks writes one list item at once:

```markdown
- <YYYY-MM-DD HH:MM> UTC: <question?> Recommend: <answer>.
```

The question is one short sentence that ends with `?` and names what is decided, such as "Keep two search engines?": a row of the dashboard has at most two lines of it. What is needed to decide without the notes goes below, after an empty line and indented. Whoever gets the answer [records it](work-and-clients.md#record-an-operators-answer) and removes the line in the same turn; for the last one, [as in the template](begin-project-notes.md#templates).

## Which directory

The Host home is the first of: `SYSTEM_HOME`, when set; the `<home>` in the `root` of `system host status`, when that is `<home>/releases/<commit>`; the `SYSTEM_HOME` that the configuration of the client's MCP server or the Host's service sets; `~/.system`. `<name>` is [the project's](begin-project-notes.md#the-name).
