---
summary: Runs a repository's one Check on one exact commit, checks quotations and judges the limits of a case
covers: [packages/verification/src/index.ts, packages/verification/src/page-text.ts, packages/verification/src/pdf-text.ts, packages/verification/src/checks.ts, packages/verification/src/scratch.ts]
---
# verification

## How it works

The runner takes the first [other machine](docs/other-machines.md) with a free place, else the Host's own. It checks the commit out into a new worktree, tries the containment on a command that does nothing, and runs the Check under its time limit. Quotations and cases are steps of a [Workflow](../work/README.md), run by the Workers of the row `verifiers`, which use no model.

## Contract

- It never runs without the containment that the row asks for, and never without its process namespace.
- It cannot signal a process of the Host, of an Attempt or of another Check, and on Linux cannot see one. Files are open unless the row says `sandbox: true`, and the network unless it says `network: false` too.
- From another machine only a pass is taken; any other result is run again on the Host's machine.
- The Check gets every file of the commit, also where the workspace shows only some (`git sparse-checkout`). **The one exception is a partial clone:** a file that the workspace leaves out and whose content the clone lacks is not there. The sparse checkout of the Check's own worktree leaves out only these, so a `git reset --hard` in it keeps the others. The last line of the Check's stderr then says that the commit was checked without such files, and how many. Any other missing content gives no Verdict.
- Nothing is fetched for a Check: its own git gets `GIT_NO_LAZY_FETCH` too, which git 2.45 or later heeds.
- A Check that could not run gives no Verdict.
- A quotation counts as absent only on an opened page that can prove it, and a limit of a case as met only when it was measured.

## Find what you need

| You want to | Read |
| --- | --- |
| Contain a Check | [Containment](docs/containment.md) |
| Run Checks on a Mac | [Containment on macOS](docs/containment.md#on-macos) |
| Let another machine take Checks | [Checks on other machines](docs/other-machines.md) |
| Write quotations | [Citations](docs/citations.md) |
| Write an operations case | [Operations cases](docs/operations.md) |

## Settings

Row `checks`. Every field is optional; a mistake in one stops the row from mounting and names the field. Row `verifiers` has no settings. macOS refuses `bwrap` and `machines`.

| Field | Default | Meaning |
| --- | --- | --- |
| `sandbox` | `false` | `true` runs the Check [contained](docs/containment.md). `readable` to `bwrap` need it |
| `readable` | none | Absolute paths the Check may read. One that is a Unix socket opens that socket |
| `writable` | none | Absolute paths it may write, with every socket in them |
| `network` | `true` | `false` leaves no network |
| `hide` | none | More directories to hide |
| `bwrap` | `bwrap` | The bubblewrap program |
| `env` | none | More variables. Not `HOME`, `PATH`, `CI`, `GIT_NO_REPLACE_OBJECTS`, `GIT_NO_LAZY_FETCH` or `SYSTEM_ATTEMPT` |
| `machines` | none | [Other machines](docs/other-machines.md) that take Checks |
