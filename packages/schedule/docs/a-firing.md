---
summary: Which files are Questions, when a Schedule passes over one or rests, and what an edit of the settings changes
covers: [packages/schedule/src/index.ts, packages/api/src/questions.ts]
---
# A Firing

## Questions

They are in `<Host home>/projects/<project>/schedules/<name>/`. **An entry is a Question when its name ends in `.yml` and it is a file, or a link to one, that holds a YAML map with a `title` that is text and not blank.** Any other `.yml` entry is refused; an entry without that ending is ignored. Admission checks the rest of the Task.

Each Firing reads all files afresh and asks the first by filename after the last admitted one, starting again after the last. It passes over a refused entry; the `reason` names its path and fault. It also passes over one whose direction holds.

The request of a Firing is made once, with the Task and the [Topic that the name of the file gives](../../api/docs/schedules.md#change-a-question). It is sent again as it was stored, also when it is asked once more after a failure and the file is another one by then.

## When a direction holds

Research rests while nobody uses what it found. A Question is not asked while [its direction holds](../../research/docs/rounds.md#when-a-topic-holds): enough results of it wait for the operator, by the count of the rounds and [`holdAt`](../../research/README.md#settings), also in a Project that is not given to the Host.

- **Its direction** is the one that `research/topics/<topic>.yml` of the Project names for [the Topic of the file](../../api/docs/schedules.md#change-a-question). Without that outline, or without `direction` in it, the Question never rests.
- **One that was passed over** is asked at its next turn after the direction goes on. Nothing else in the order changes.
- **With none left to ask** the due time makes no Work, and the next one looks again. The [work report](../../../docs/operations/answer-how-system-is-doing.md#read-the-work-report) has it as the gap `resting`.
- **What cannot be read holds:** the Questions of an outline that cannot be used, and with `research/outcomes.yml` each whose outline names a direction. So do these when reading all the files fails or takes over 20 seconds.
- **Never held** are the retry of a failed Work, a request that is in the state file, and a Work asked by hand. Without the row `research-flow` nothing is.

`host.status` and `schedule.list` tell it as `held`, as the last Firing found it: each Topic with `why`, the first 100 of them, and `restsSince`, the due time since which nothing was left to ask. It is no `reason` and no `trouble`. To go on, [answer a result](../../research/docs/directions.md#hand-in-what-the-operator-said) or mend the file that `why` names.

## An edit of the settings

| Edit | What it does |
| --- | --- |
| `at` | The stored time goes without a Firing. Position, last Work and pending request stay |
| `project` | Nothing more is sent to the old Project, a retry included. A pending request that already admitted a Work keeps it; any other is dropped with a `reason` |
| `paused: true` | The stored time goes without a Firing. A failed last Work is not asked again, and trouble, `held` and `reason` go. Of a pending request the Work stays when one was admitted; else the request is dropped and its Question is asked again later |
| `paused` taken out | It waits for the next time of `at`. Position and last Work stay |
| Removed | Its state file stays |
| Added again under its name | It goes on where it was, and a stored time that is past fires once |

To start over, use a new name.
