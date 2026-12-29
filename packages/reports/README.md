---
summary: Asks each research Question never asked and carries the results into private repositories, one pull request a Topic
related: ["[[packages/schedule/README]]", "[[packages/api/README]]", "[[docs/operations/work-and-clients]]"]
---
# reports

One command, for a timer, that carries the results of research Topics into private repositories on GitHub, with one pull request a Topic. It is a client of the running Host and holds no state.

## How it works

1. It reads `<Host home>/reports.yml`, the files of [Questions](docs/ask-a-question.md) that its entries name, and the `research` Works of those Projects.
2. It submits each Question that was never asked, and does not wait for its result.
3. It gives each finished result [to a Question](docs/ask-a-question.md#match-a-result-to-its-question).
4. It [writes what the repository lacks](docs/files-it-writes.md) as one commit on [the Topic's branch](docs/files-it-writes.md#branches-and-pull-requests), and opens a pull request where none is open.

## Contract

- It asks before each write whether the repository is private. When the answer is missing, `public` or `internal`, it writes nothing there.
- It reads, lists and writes no file outside the Topic's directory, and makes no clone.
- It never forces a push, deletes a branch, or merges, closes or approves a pull request.
- It mentions nobody: a pull request's text is fixed words with the Topic's name. GitHub still tells people who watch the repository.
- Text that a person wrote outside its markers stays as it is.
- A fault of one Question, Topic or entry is named, and the others are still carried. A lost Host ends the run.

## Find what you need

| You want to | Read |
| --- | --- |
| Set up the timer, or know what a run costs | [Run it](docs/run-it.md) |
| Add a Question, or see why it was not asked or its result not written | [Ask a Question](docs/ask-a-question.md) |
| Write on a page, mend a refused file, or merge, close or delete a branch | [The files it writes](docs/files-it-writes.md) |

## Settings

`<Host home>/reports.yml` is a list of entries. Every field is required and an unknown one is refused:

```yaml
- project: garden             # an approved workspace: its Memory goes with each Question
  schedule: weekly            # the directory of the Questions
  repository: example/answers # owner/name on GitHub, private
  base: main                  # the branch the pull requests target
  directory: notes/topics     # where the Topics are, inside the repository
  page: known.md              # a Topic's page
  reports: reports            # a Topic's directory of reports, one file a day
```

A name in a path holds letters, digits, `.`, `_` and `-`, and starts with no dot. `base` cannot be a branch of the results of a Topic it serves. Entries may share a directory of Questions or a place in a repository, [within rules](docs/ask-a-question.md#two-entries).

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `bin/reports.ts` | The entry | `tests/reports.test.ts` |
| `src/index.ts` | One run: the settings, the Questions, whose result it is, the branch | `tests/reports.test.ts` |
| `src/page.ts` | The command's part of a file, and its markers | `tests/reports.test.ts` |
| `src/github.ts` | One repository through `gh api`, also for [`gate`](../gate/README.md) | `tests/reports.test.ts` |

Test it: `node --test packages/reports/tests/reports.test.ts`.

## Connected

Called by a timer of the operator, or by hand. Its place among the clients: [component boundaries](../../docs/architecture/component-boundaries.md).
