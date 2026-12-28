---
summary: Runs a repository's one Check on one exact commit, checks quotations and judges the limits of a case
covers: [packages/verification/src/index.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/README]]", "[[docs/decisions/ADR-0009-development-phase]]"]
---
# verification

Runs a repository's one Check on one exact commit and reports what happened. It decides nothing: the Work Controller turns the report into a Verdict. The package also holds the program Workers that check quotations and judge the limits of an engineering case. They use no model.

## How it works

1. `work` asks for a Check of one commit.
2. The runner takes the first [other machine](docs/other-machines.md) with a free place, else the Host's own.
3. It checks the commit out into a new worktree in a scratch directory.
4. It tries the containment, or the process namespace alone, before the command.
5. The command runs under its time limit. The end of its output is kept.
6. The worktree goes, and `work` turns the result into a Verdict.

Quotations and cases do not take this way. They are Workers of the row `verifiers`, which a step of a [Workflow](../work/README.md) calls and which return text.

## Contract

- The Check runs on exactly the commit it judges, in a new worktree.
- It never runs without the containment that the row asks for, and never without its process namespace.
- It cannot see or signal a process of the Host, of an Attempt or of another Check. Files and network are open unless the row says `sandbox: true`.
- From another machine only a pass is taken; any other result is run again on the Host's machine.
- A Check that could not run gives no Verdict.
- A quotation counts as absent only on an opened page that can prove it.
- A limit of a case is met, broken or not measured. A failed command makes every limit of it `unknown`.

## Find what you need

| You want to | Read |
| --- | --- |
| Follow one Check, or see why it stopped | [Run a Check](docs/run-a-check.md) |
| Turn the containment on, or open what a Check needs | [Containment](docs/containment.md) |
| Contain a Check on a Mac | [Containment on macOS](docs/containment-on-macos.md) |
| Let another machine take Checks | [Checks on other machines](docs/other-machines.md) |
| Know how that machine is asked, and what stays there | [The calls to a machine](docs/machine-calls.md) |
| Write quotations, or read the result of their check | [Citations](docs/citations.md) |
| See why a page was not opened | [Open a page](docs/open-a-page.md) |
| See why words were not found on a page | [Match a quotation](docs/match-a-quotation.md) |
| Write an engineering case | [Engineering cases](docs/engineering.md) |
| Know what a killed Host leaves behind | [After a restart](docs/after-a-restart.md) |

## Settings

Row `checks`. Every field is optional; a mistake in one stops the row from mounting and names the field. Row `verifiers` has no settings.

| Field | Default | Meaning |
| --- | --- | --- |
| `sandbox` | `false` | `true` runs the Check [contained](docs/containment.md). `readable` to `bwrap` need it |
| `readable` | none | Absolute paths the Check may read. One that is a Unix socket opens that socket |
| `writable` | none | Absolute paths it may write, with every socket in them |
| `network` | `true` | `false` leaves only `lo`, and on macOS nothing |
| `hide` | none | More directories to hide |
| `bwrap` | `bwrap` | The bubblewrap program. Refused on macOS |
| `env` | none | More variables. Not `HOME`, `PATH`, `CI`, `GIT_NO_REPLACE_OBJECTS` or `SYSTEM_ATTEMPT` |
| `machines` | none | [Other machines](docs/other-machines.md) that take Checks. Refused on macOS |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/checks.ts` | The row `checks` and the runner | `tests/checks.test.ts` |
| `src/scratch.ts` | The scratch directory, its removal and settlement | `tests/checks.test.ts` |
| `src/contain.ts` | The rules of the containment, on Linux and macOS | `tests/contain.test.ts` |
| `src/remote.ts`, `src/protocol.ts`, `bin/check-machine.ts` | Checks on other machines | `tests/remote.test.ts` |
| `src/index.ts` | The row `verifiers` | `tests/citations.test.ts` |
| `src/citations.ts`, `src/page-text.ts`, `src/pdf-text.ts` | Quotations, and the text of a page | `tests/citations.test.ts` |
| `src/engineering.ts` | Cases, their commands and the table of limits | `tests/engineering.test.ts` |

Test it: `node --test packages/verification/tests/*.test.ts`, about three minutes. It uses real git repositories, a real subprocess service and the real `bwrap`. A test that needs the containment, `/proc` or `timeout` is skipped where they are missing.

## Connected

Called by [work](../work/README.md). What it is built on: [packages](../../docs/architecture/built-on.md). Why the containment is off by default: [ADR-0009](../../docs/decisions/ADR-0009-development-phase.md). `scripts/analysis-check.py` is another thing: [run an analysis again as a Check](../../docs/operations/check-an-analysis.md).
