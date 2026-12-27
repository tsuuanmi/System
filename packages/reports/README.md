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
A `base` that is a [branch of the results](#what-it-writes) of a Topic is refused by name for that Topic, before anything
is written for it, and is a base for any other Topic.

Two entries with the same `project`, `schedule`, `repository` and `directory` differ in both `page` and
`reports` or in neither. One that shares only one of the two with an earlier entry is refused by name, and
the earlier one is carried: a result that either file holds counts as written, so the other file would stay without it.
The refused one still [holds its place](#what-it-writes).

## Questions

The Questions are the `research` Tasks in
`<Host home>/projects/<project>/schedules/<schedule>/`. Which entries are Questions is
the rule of [`schedule`](../schedule/README.md#settings-and-questions), and a refused one
is named with its reason. The name says where the results go:

- `<topic>--<question>.yml`, both in lowercase letters, digits and single hyphens: to
  that Topic. A new file adds a Question, and a Topic with it, with no other edit.
- Any other name: to the Topic named as the Schedule.

The directory is the one a Schedule of that name asks from in turn, so one Schedule can
carry many Topics. The command does not need the Schedule to exist.

- **Asked once.** A Question whose present Task no `research` Work of the Project was
  given, by this command, a Schedule or a person, is submitted under the key
  `reports/<project>/<file>/<SHA-256 of the file>`, with `<schedule>--` before a file name
  that gives no Topic. A run that repeats the request finds
  the same Work. A change to the Task asks again; a change to a comment in the file does
  not. A Schedule's `round` is not counted as a change. Asking again later, or after a
  failure, is the Schedule's. The files are read before the Works are listed, so a Question
  tried by hand and then added is not asked twice.
- **Failed.** An active Question whose present Task was asked, and whose newest Work, by its title, failed, is
  named with that Work in each run, until a later Work of it is there or the Question rests.
- **Nothing asked on a guess.** While the Task of one `research` Work of a Project cannot be
  read, that Work may have asked any Question, so a run submits nothing for the Project. It
  names the Work and says so, and still carries the results of the other Works. This lasts
  until the Task can be read.
- **Whose result.** A succeeded `research` Work of the Project belongs to the Question
  whose `title` its Task has. Two files of a Project with one title are ambiguous, in one
  directory or in those of two entries: the command names the second, does not ask it and
  carries nothing for it, while a Schedule asks both. The order is that of the entries, and in
  a directory names that give a Topic come first. A file that cannot be read holds no title and
  holds back no other Question. So while the first of two files with one title is broken, or its
  directory cannot be listed, the second is asked and carried: this is accepted.
  Two entries may name one directory, to carry its results to [two places](#settings). A link to a directory
  counts as another directory, so its files have the titles of the first. A replay is no result.
- **Whose title is gone.** A result that a run finished under a title that no file of the entries of its
  Project has any more, as after a correction of the title or the removal of the file, is not written. It
  is named with its Topic, its title and its Work in each run, until

  - a file has the title: one in `retired/` takes the result and is never asked;
  - [`research.change`](../research/README.md#what-is-here) marks the result as handled;
  - the `directory` of an entry of the Project holds it, as it does one written before the file went.

  While an entry of the Project, a directory of one or a file in it cannot be read, the title could be there: the
  run names that fault and says nothing of these results. An entry whose `project` is missing, blank or not a valid name counts for all.
  Of several of one Topic, day and title only the newest is named, and none once that one is marked. No operation gives the key of a Work, so
  that the command asked it is read from the `topic` in `research.list`. A Topic with the name of an entry's
  Schedule can be of either, so a result of that Schedule is named too. One with the name of another
  directory in `schedules/` is taken for that Schedule's, and is not named. A Schedule whose directory
  was removed is taken for a Topic. A Work submitted by hand is not named.
  Where the Host has no `research` row, one line says that this is not known.
- **At rest.** The files in the directory's `retired/` are Questions
  [at rest](../../.agents/skills/research/schedules.md): none is ever asked, and a result the repository does not
  hold yet is carried as that of any other, also when its Work ended after the move. A missing
  `retired/` is nothing to say. One that cannot be listed, or a file in it that cannot be read, is
  named, and holds back no active Question. The files of all entries are read once, as a run begins: a
  Question moved after that is at rest from the next run on. As for an active Question, a result
  whose pull request was closed without a merge comes back with the Topic's next new one.
- **At rest, and another file.** An active file of the Project with the same title has the results,
  and nothing is said of the resting one. Otherwise a resting one gives way, whatever the order of
  the entries. Its result is not written, and is named with its Work and the cause in each run, while

  - another resting file of the Project has the same title: neither gets the result;
  - another file, active or at rest, gives the same place for its answers, as one of the same name can.
    A broken file at rest keeps its place, and its title holds back none;
  - an entry of the settings, its directory, a `retired/` that is there or an active file cannot be
    read, which could have either.

  Renaming, retitling or removing one of the files ends the first two. A result that the entry's
  `directory` in the repository already holds, for this Question or the other of its title, is not
  named, nor is one that a newer result of the same day replaces. One that only another entry's
  `directory` holds is still named, until one of the two files is removed. Neither a result in doubt nor one whose title
  is gone is named while a closed pull request of its Topic's [series](#what-it-writes) holds it in that `directory`. A result goes with its
  Question's title: when the file whose Topic holds it is removed or renamed to another Topic, the
  file that then has the title carries it once more, to its own Topic. A file at rest that links reach by
  two paths is one file, of the first entry that has it.

## What it writes

For each Topic, only inside `<directory>/<topic>/`:

| File | The command's part |
| --- | --- |
| `<reports>/<YYYY-MM-DD>.md` | One part for each Question, with that day's newest result |
| `<page>` | One part for each Question, with its newest result |

A part gives the Question's title, the day, the Work ID and the result as the Host stored
it, with its citation block. Two things are changed. A line of a result that starts, after
any spaces, as one of the markers below gets a backslash before its `<`, so
`<!-- /system:results 1 -->` is written `\<!-- /system:results 1 -->` and ends nothing. A code
fence that the result leaves open is closed below it, so that it takes in nothing that follows.
A result's day is the day its Work was admitted, in the time zone of the machine that runs
the command. A running or failed Work writes nothing.

**A result that cannot be read** is left out alone: the run names its Work and its Question's
file, writes the other results of the Topic, and does not list the Work as written, so a later
run writes it once it can be read. Until then the day's report shows the newest result of that
day that can be read, and the page the newest of all. A Topic with nothing else to write gets no
commit and no pull request. A shown result stays only against an older one, also while its Task
cannot be read. When the Host does not know its Work, as after a restore from an older backup, the day in
the part decides: a result of an earlier day does not replace it, and one of the
same day or a later one does. A part whose line with the day was taken away is replaced by any.
A Host that is not connected or does not answer is no fault of one result: the run ends there
with one line that says so.

**Two entries, one place.** Entries may share a Topic's files, each Question with its own part.
A Question whose file name gives the same Topic and Question as one of an earlier entry, in
the same repository and `directory` and with the same `page` or `reports`, would overwrite that
one's answers. It is named, not asked and not carried, whatever the `base`. A file
keeps its place also while refused or held back. While an entry is refused, or its directory
cannot be listed, a later entry with the same repository, `directory` and the same `page` or
`reports` is neither asked nor carried, and holds its place too. One line names it and the cause.
A refused entry whose fields do not give these holds back nothing.

**The markers.** The command owns what is between these two lines and nothing else:

```text
<!-- system:results 3f9a0c12be47 -->
<!-- /system:results 3f9a0c12be47 -->
```

Text outside them is kept as it is. A file without them gets them at its end. To choose
the place on a page, write the two lines there yourself, with any one word of letters and
digits in both. Inside, `system:result <question> <Work ID>` opens each Question's part, where a name
that gives no Topic stands in lowercase letters and digits with a digest,
and `system:written` on the page lists every Work written for the Topic, which is how the
next run knows what the repository holds. The part of a Question whose file is gone or at rest stays.

**A refused file.** The marker lines of a file must be exactly one whole part: one opening,
one closing with the same word, and whole Questions between them. Any other file is refused
by name and left alone, and nothing is written for its Topic until a person mends it: a
marker that is missing, doubled or indented, a second part, or an example of the markers on
lines of their own. An example inside a line of text is no marker.

A part inside a fenced block, of backticks or tildes, is an example and never the command's:
the file is refused. So is a file without markers that ends inside an unclosed fence, where
an added part would land. A closing fence is at least as long as its opening, and a fence
written inside an HTML comment is none. Only the text before the part counts, not what is
open inside it.

**The branch.** A Topic's branches are `research/<topic>`, then `research/<topic>.2`, `.3`
and so on. Each has one pull request:

| State | A new result |
| --- | --- |
| A pull request of the series is open | One more commit on its branch, on top of what a person pushed. With several open, the newest one |
| Every pull request of the series was merged or closed | Their branches are finished: the command never moves them, whether they are kept, pushed to or deleted. The next branch of the series starts at the present tip of `base` with one commit, and a pull request is opened. It also brings the results that `base` lacks, such as those of a pull request closed without a merge |
| The next branch of the series exists and had no pull request | It is a run that stopped half way, or a person's work: the commit goes on top, and a pull request is opened, unless the branch was started from another base |

Each commit of the command names its `base` in a line `Base: <base>` of its message. For a branch that
had no pull request the run looks from its tip down, among the commits that `base` lacks, for the first that names one. When
that is another `base`, the entry is refused for that Topic: the run names the branch and the cause, and writes nothing
for the Topic from that entry. It refuses in the same way a branch that

- holds commits of another base that `base` lacks, where the other bases are the default branch and those of the
  entries for the same repository that are not refused;
- has a commit of the command without that line, as an earlier release wrote it, above a commit that is not the command's and that `base` lacks;
- names no base in its newest 100 commits, while an older one is not in `base` either.

What a person started from a branch that none of these rules knows is taken for their own work. An entry
with the `base` the branch was started from continues it. Without one the branch stays until a person deletes it.

With no pull request of the series open, nothing is written or opened unless there is a
result that neither `base` nor any closed pull request of the series holds. With one open, a
run writes what its branch does not hold: an older pull request reopened after a later one
was merged gets a commit with results that `base` already has. A person's text on a finished
branch stays there and is not carried to the next.

The command asks a pull request's state just before it moves the branch, and GitHub cannot
make the two one step: one closed or merged in that moment still gets the commit, and one
reopened during a run can leave two of the series open.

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
Question asked and each pull request written. Each failure is one line on stderr, as is each
[failed Question and each result](#questions) that is not written, and the
exit status is then 1; other Questions, Topics and entries are still carried. Two runs at
once do no harm: GitHub refuses the later move of a branch, that run says so, and the next
run does the rest. A run that finds its pull request closed before the move leaves the branch as
it was, and the next run opens another.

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

**Limit.** Each run opens every `research` Work of the Projects in its settings, and the
Host asks GitHub about each of those that has a pull request, such as a round. It also lists
the pull requests of each repository, 100 a call. With many of either, run the timer less
often. A Topic whose Questions all rest costs the same calls of GitHub as any other while the Host
holds a result of it, and so does the Topic of a result whose title is gone. While there is one, the run also reads
`research.list`. The command follows every page of `work.list`. A Host whose `work.list` names no Workflow is
refused, because what was asked is then not known.

**Known limit: credentials and private text.** The command does not look for credentials, or for
anything else that is private, in what it carries. A token or password, a line of the Project's Memory,
which goes with each Question, or a path of the machine in a result goes into the private repository as the Host stored
it, and stays in its history.

## Tests

`tests/reports.test.ts` runs the real entry as a child process against a stand-in Host on
a real socket in a temporary `SYSTEM_HOME`, and a stand-in `gh` that answers the REST
calls from a bare git repository. No test calls GitHub.
