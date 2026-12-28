---
summary: Asks each research Question never asked and carries the results into private repositories, one pull request a Topic
related: ["[[packages/schedule/README]]", "[[packages/api/README]]", "[[docs/operations/work-and-clients]]"]
---
# reports

One command, for a timer, that carries the results of research Topics into private repositories on GitHub, with one pull request a Topic. It is a client of the running Host and holds no state of its own. The repository is not a workspace of the Host, so no Worker gets a checkout of it. For results as comments on a workspace's pull request, use [a round](../../docs/operations/work-and-clients.md#follow-research-on-a-round).

## How it works

1. It reads `<Host home>/reports.yml`, the files of [Questions](docs/ask-a-question.md) that its entries name, and then the `research` Works of those Projects.
2. It submits each Question that was never asked, and does not wait for its result.
3. It gives each finished result [to a Question](docs/match-a-result.md), and so to a Topic.
4. It [writes what the repository lacks](docs/files-it-writes.md) of the Topic as one commit, puts that on [the Topic's branch](docs/branches.md) and opens a pull request where none is open.
5. It [prints a line](docs/run-it.md#what-a-run-says) for each of these, and for each failure.

## Contract

- It asks GitHub before each write whether the repository is private. When the answer is missing, `public` or `internal`, it writes nothing there.
- It reads, lists and writes no file outside the Topic's directory, and makes no clone. It calls the GitHub API through `gh api`.
- It never forces a push, deletes a branch, or merges, closes or approves a pull request.
- It mentions nobody: a pull request's text is fixed words with the Topic's name. GitHub still tells people who watch the repository.
- It judges no result, compares no answers and runs no model.
- Text that a person wrote outside its markers stays as it is.
- A fault of one Question, Topic or entry is named, and the others are still carried. A lost Host ends the run.

## Find what you need

| You want to | Read |
| --- | --- |
| Set up the timer, or know what a run costs | [Run it](docs/run-it.md) |
| Add a Question or a Topic, or see why one was not asked | [Ask a Question](docs/ask-a-question.md) |
| See why a result was not written | [Match a result to its Question](docs/match-a-result.md) |
| Write on a page the command also writes, or mend a refused file | [The files it writes](docs/files-it-writes.md) |
| Merge, close or delete a branch of results | [Branches and pull requests](docs/branches.md) |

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

A name in a path holds letters, digits, `.`, `_` and `-`, and starts with no dot. `base` cannot be [a branch of the results](docs/branches.md) of a Topic it serves: that Topic is refused by name before anything is written for it. Such a branch may be the base for any other Topic. Entries may share a directory of Questions or a place in a repository, [within rules](docs/match-a-result.md#two-entries).

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `bin/reports.ts` | The entry | `tests/reports.test.ts` |
| `src/index.ts` | One run: the settings, the Questions, whose result it is, the branch | `tests/reports.test.ts` |
| `src/page.ts` | The command's part of a file, and its markers | `tests/reports.test.ts` |
| `src/github.ts` | One repository through `gh api`. [`gate`](../gate/README.md) reads GitHub with it too | `tests/reports.test.ts` |

Test it: `node --test packages/reports/tests/reports.test.ts`. It runs the real entry against a stand-in Host and a stand-in `gh`. No test calls GitHub.

## Connected

Called by a timer of the operator, or by hand. It asks the Host through the operations of [`api`](../api/README.md), as any client. Its place among the clients: [component boundaries](../../docs/architecture/component-boundaries.md).
