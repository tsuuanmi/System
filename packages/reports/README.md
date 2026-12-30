---
summary: Asks each research Question never asked and carries the results into private repositories, one pull request a Topic
---
# reports

One command, for a timer. It is a client of the running Host and holds no state.

## How it works

It reads `<Host home>/reports.yml`, the files of [Questions](docs/ask-a-question.md) that its entries name, and the `research` Works of those Projects. It submits each Question never asked, without waiting, gives each finished result [to a Question](docs/ask-a-question.md#match-a-result-to-its-question), and [writes what the repository lacks](docs/files-it-writes.md) as one commit on [the Topic's branch](docs/files-it-writes.md#branches-and-pull-requests).

## Contract

- It asks before each write whether the repository is private. When the answer is missing, `public` or `internal`, it writes nothing there.
- It reads, lists and writes no file outside the Topic's directory, and makes no clone.
- It never forces a push, deletes a branch, or merges, closes or approves a pull request.
- It mentions nobody: a pull request's text is fixed words with the Topic's name. GitHub still tells people who watch the repository.
- Text that a person wrote outside its markers stays as it is.
- A fault of one Question, Topic or entry is named, and the others are still carried.

## Find what you need

| You want to | Read |
| --- | --- |
| Set up the timer | [Run it](docs/run-it.md) |
| Add a Question, or see why it was not asked or its result not written | [Ask a Question](docs/ask-a-question.md) |
| Write on a page, mend a refused file, or merge, close or delete a branch | [The files it writes](docs/files-it-writes.md) |

## Settings

`<Host home>/reports.yml` is a list of entries. Every field is required and an unknown one is refused:

```yaml
- project: garden             # a Project of the Host: its Memory goes with each Question
  schedule: weekly            # the directory of the Questions
  repository: example/answers # owner/name on GitHub, private
  base: main                  # the branch the pull requests target
  directory: notes/topics     # where the Topics are, inside the repository
  page: known.md              # a Topic's page
  reports: reports            # a Topic's directory of reports, one file a day
```

A name in a path holds letters, digits, `.`, `_` and `-`, and starts with no dot. `base` cannot be a branch of the results of a Topic it serves. Entries may share a directory of Questions or a place in a repository, [within rules](docs/ask-a-question.md#two-entries).
