# reports

One command that carries the results of research Topics into private repositories on
GitHub, with one pull request a Topic. Each run asks the [Questions](../../GLOSSARY.md)
that were never asked, writes the results the repository does not hold yet, and ends.
A timer runs it every few minutes. It is a client of the running Host, through the
operations of [`api`](../api/README.md), and holds no state of its own.

The repository is not a workspace of the Host, so no Worker gets a checkout of it. For
results as comments on a workspace's pull request, use
[a round](../../docs/operations/work-and-clients.md#follow-research-on-a-round).

## Settings

`<Host home>/reports.yml` is a list of entries. Every field is required and an unknown
one is refused:

```yaml
- project: garden             # an approved workspace: its Memory goes with each Question
  schedule: weekly            # the directory of the Questions
  repository: example/answers # owner/name on GitHub, private
  base: main                  # the branch the pull requests target
  directory: notes/topics     # where the Topics are, inside the repository
  page: known.md              # a Topic's page
  reports: reports            # a Topic's directory of reports, one file a day
```

A name in a path holds letters, digits, `.`, `_` and `-`, and starts with no dot.

## Questions

A Question is a `research` Task in
`<Host home>/projects/<project>/schedules/<schedule>/`, named `<topic>--<question>.yml`.
Both names are lowercase letters, digits and single hyphens; any other name is refused
by name. A new file adds a Question, and a Topic with it, with no other edit. The
directory is the one a [Schedule](../schedule/README.md#settings-and-questions) of that
name asks from in turn, so one Schedule can carry many Topics. The command does not need
the Schedule to exist.

- **Asked once.** A Question whose present Task no `research` Work of the Project was
  given, by this command, a Schedule or a person, is submitted under the key
  `reports/<project>/<file>/<SHA-256 of the file>`. A run that repeats the request finds
  the same Work. A change to the Task asks again; a change to a comment in the file does
  not. A Schedule's `round` is not counted as a change. Asking again later, or after a
  failure, is the Schedule's.
- **Whose result.** A succeeded `research` Work of the Project belongs to the Question
  whose `title` its Task has. Two files with one title are ambiguous: the second is
  refused. A replay is no result.

## What it writes

For each Topic, only inside `<directory>/<topic>/`:

| File | The command's part |
| --- | --- |
| `<reports>/<YYYY-MM-DD>.md` | One part for each Question, with that day's newest result |
| `<page>` | One part for each Question, with its newest result |

A part gives the Question's title, the day, the Work ID and the result as the Host stored
it, with its citation block. A result's day is the day its Work was admitted, in the time
zone of the machine that runs the command. A running or failed Work writes nothing.

**The markers.** The command owns what is between these two lines and nothing else:

```text
<!-- system:results 3f9a0c12be47 -->
<!-- /system:results 3f9a0c12be47 -->
```

Text outside them is kept as it is. A file without them gets them at its end. To choose
the place on a page, write the two lines there yourself, with any one word of letters and
digits in both. The word lets a result hold a marker of its own without ending the part.
Inside, `system:result <question> <Work ID>` opens each Question's part, and
`system:written` on the page lists every Work written for the Topic, which is how the
next run knows what the repository holds. The part of a Question whose file is gone stays.

**The branch.** A Topic's branch is `research/<topic>`:

| State | A new result |
| --- | --- |
| Its pull request is open | One more commit on the branch, on top of what a person pushed |
| Its pull request was merged or closed | The branch starts again from the files of `base`, and another pull request is opened. It also brings the results that `base` lacks, such as those of a pull request closed without a merge |
| The branch has commits that no pull request held | They stay: the commit goes on top, and a pull request is opened |

Without a new result nothing is written or opened; what a closed pull request held is not
new. When an old branch is still there after a merge or a close, its last commit becomes
the second parent of the new one. The branch then only ever moves forward, so a push that
arrives during a run is not lost, and the new pull request's list of commits can show
the earlier ones; its changes are against `base` alone. A repository that deletes merged
branches does not show them.

## What it never does

- Write to a repository that is not private. It asks GitHub before each write and stops
  when the answer is missing, `public` or `internal`.
- Read, list or write a file outside the Topic's directory, or make a clone. It calls the
  GitHub REST API through `gh api`.
- Force a push, delete a branch, or merge, close or approve a pull request.
- Mention anyone: the pull request's text is fixed words with the Topic's name. GitHub
  still tells people who watch the repository about a new pull request.
- Judge a result, compare two answers or run a model.

## Run it

```sh
node ~/.system/current/packages/reports/bin/reports.ts
```

It needs a serving Host in `SYSTEM_HOME` (default `~/.system`) and `gh` on the `PATH`,
signed in to an account that may write to the repositories. It prints one line for each
Question asked and each pull request written. Each failure is one line on stderr, and the
exit status is then 1; other Questions, Topics and entries are still carried. Two runs at
once do no harm: GitHub refuses the later move of a branch, that run says so, and the next
run does the rest.

To run it from a systemd user timer, write the two units, with the `PATH` that finds
`node` and `gh` on your machine:

```ini
# ~/.config/systemd/user/system-reports.service
[Service]
Type=oneshot
Environment=PATH=/path/to/node/bin:/path/to/gh/bin:/usr/bin:/bin
ExecStart=/path/to/node/bin/node %h/.system/current/packages/reports/bin/reports.ts

# ~/.config/systemd/user/system-reports.timer
[Timer]
OnCalendar=*:0/5
[Install]
WantedBy=timers.target
```

Then `systemctl --user daemon-reload` and
`systemctl --user enable --now system-reports.timer`. Failures are in
`journalctl --user -u system-reports`. systemd does not start a second run while one is
still going.

**Limit.** Each run shows every Work of the Host that names no repository, to find the
research Works, and the Host asks GitHub about each of those that has a pull request, such
as a review or a round. On a Host with many of them, run the timer less often.

## Tests

`tests/reports.test.ts` runs the real entry as a child process against a stand-in Host on
a real socket in a temporary `SYSTEM_HOME`, and a stand-in `gh` that answers the REST
calls from a bare git repository. No test calls GitHub.
