---
summary: Runs a repository's one Check on one exact commit, checks quotations and judges the limits of a case
covers: [packages/verification/src/index.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/README]]", "[[docs/architecture/development-phase]]"]
---
# verification

Runs a repository's one Check on one exact commit and reports what happened. The Work Controller turns the report into a Verdict.

## How it works

1. `work` asks for a Check, and the runner takes the first [other machine](docs/other-machines.md) with a free place, else the Host's own.
2. It checks the commit out into a new worktree in a scratch directory.
3. It tries the containment, or the process namespace alone, on a command that does nothing.
4. The Check runs under its time limit, and the worktree goes.

Quotations and cases are steps of a [Workflow](../work/README.md), run by the Workers of the row `verifiers`, which use no model.

## Contract

- It never runs without the containment that the row asks for, and never without its process namespace.
- It cannot signal a process of the Host, of an Attempt or of another Check, and on Linux cannot see one. Files are open unless the row says `sandbox: true`, and the network unless it says `network: false` too.
- From another machine only a pass is taken; any other result is run again on the Host's machine.
- A Check that could not run gives no Verdict.
- A quotation counts as absent only on an opened page that can prove it, and a limit of a case as met only when it was measured.

## Find what you need

| You want to | Read |
| --- | --- |
| See what a Check gets, why it stopped, or what a killed Host leaves | [Run a Check](docs/run-a-check.md) |
| Contain a Check | [Containment](docs/containment.md) |
| Run Checks on a Mac | [Containment on macOS](docs/containment-on-macos.md) |
| Let another machine take Checks | [Checks on other machines](docs/other-machines.md) |
| Write or check quotations | [Citations](docs/citations.md) |
| See why a page was not opened | [Open a page](docs/open-a-page.md) |
| Write an operations case | [Operations cases](docs/operations.md) |

## Settings

Row `checks`. Every field is optional; a mistake in one stops the row from mounting and names the field. Row `verifiers` has no settings. [macOS](docs/containment-on-macos.md) refuses `bwrap` and `machines`.

| Field | Default | Meaning |
| --- | --- | --- |
| `sandbox` | `false` | `true` runs the Check [contained](docs/containment.md). `readable` to `bwrap` need it |
| `readable` | none | Absolute paths the Check may read. One that is a Unix socket opens that socket |
| `writable` | none | Absolute paths it may write, with every socket in them |
| `network` | `true` | `false` leaves no network |
| `hide` | none | More directories to hide |
| `bwrap` | `bwrap` | The bubblewrap program |
| `env` | none | More variables. Not `HOME`, `PATH`, `CI`, `GIT_NO_REPLACE_OBJECTS` or `SYSTEM_ATTEMPT` |
| `machines` | none | [Other machines](docs/other-machines.md) that take Checks |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/checks.ts`, `src/scratch.ts` | The row `checks`, the runner and the scratch directory | `tests/checks.test.ts` |
| `src/contain.ts` | The rules of the containment | `tests/contain.test.ts` |
| `src/remote.ts`, `src/protocol.ts`, `bin/check-machine.ts` | Checks on other machines | `tests/remote.test.ts` |
| `src/index.ts`, `src/citations.ts`, `src/quotations.ts`, `src/page-text.ts`, `src/pdf-text.ts` | The row `verifiers`, quotations, and the text of a page | `tests/citations.test.ts` |
| `src/operations.ts` | Cases, their commands and the table of limits | `tests/operations.test.ts` |

Test it: `node --test packages/verification/tests/*.test.ts`.

## Connected

Called by [work](../work/README.md). [research](../research/README.md) reads quotations with `src/quotations.ts`. Why the containment is off by default: [the Development phase](../../docs/architecture/development-phase.md#what-is-on-and-off).
