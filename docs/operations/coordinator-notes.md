---
summary: What the notes of a project hold, when they are written, and how the operator is asked
covers: [packages/ui/src/asked.ts]
related: ["[[docs/operations/begin-project-notes]]", "[[docs/operations/list-of-the-work]]", "[[docs/operations/answer-how-system-is-doing]]"]
---
# Keep a project's notes

Coordinators of any client share the files in `projects/<name>/` of the Host home ([begin them](begin-project-notes.md)). Read them first, check what they call in flight against [`status`](../../packages/api/docs/status.md), and write them as the work moves: a session can end without warning, and a new one must be able to continue from them alone.

## The notes

- **`HANDOFF.md`**: the work in progress, on about one page: branches, pull requests, Works in flight, questions and answers of the operator, the next step, and under `## Merge order` the [order of ready pull requests](../../.agents/skills/orchestration/SKILL.md#6-merge). Write it after each submitted Work, merge, release and answer, and before you stop. Older entries go to `HANDOFF-history.md`, but no answer that still holds.
- **`coordinator.md`**: what stays true for whoever coordinates: the operator's standing decisions and preferences, the machine, the method. Write a fact in the turn it proves durable or stops being true.
- **`memory.md`**: the Memory, lasting facts that every Worker needs, and no others. The Host [gives it to every Worker](add-a-project.md#give-it-its-memory), but not to the readers of a `diff-review`.
- **`TODO.yml`**: the [list of the work](list-of-the-work.md), in order of priority.

**A fact about the repository is no note**: it goes into the repository by a pull request. A decision lives here, not only in one client's private memory. Commit the notes where the Host home is [under version control](keep-the-host-home-in-git.md).

**No secret, and no company data that must not reach a provider.** Whoever reads a note sends it to their provider, `memory.md` reaches those of the Workers, and the notes are in the [backup](back-up.md). Name a credential; never paste it.

## Ask the operator

`status` shows the text under `## Asked of the operator` in `HANDOFF.md`, up to 1,500 bytes. Keep that heading exactly, what matters most first. Whoever asks writes one list item at once:

```markdown
- <YYYY-MM-DD HH:MM> UTC: <question?> Recommend: <answer>.
```

The question is one short sentence that ends with `?` and names what is decided, such as "Keep two search engines?": a row of the dashboard has only its [short name](../../packages/ui/docs/rows-and-projects.md#short-names). What is needed to decide without the notes goes below, after an empty line and indented. Whoever gets the answer [records it](work-and-clients.md#record-an-operators-answer) and removes the line in the same turn. When none is left, write `- Nothing.`

## Which directory

The Host home is the first of: `SYSTEM_HOME`, when set; the `<home>` in the `root` of `system host status`, when that is `<home>/releases/<commit>`; the `SYSTEM_HOME` that the configuration of the client's MCP server or the Host's service sets; `~/.system`. `<name>` is [the project's](begin-project-notes.md#the-name).
