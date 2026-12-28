---
summary: Write an engineering case, what its commands get, and how the verdict is made
covers: [packages/verification/src/engineering.ts, packages/verification/src/index.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/README]]"]
---
# Engineering cases

Part of [verification](../README.md). Code: `src/engineering.ts`. A case says which limits a running system must keep, and how they are measured. Three program Workers carry the steps of the Workflow [`engineering`](../../work/docs/workflows.md#engineering): `measure`, `faults` and `verdict`.

## The case

```yaml
id: small                       # the name of the file
system: The Host of this test   # what is judged, one line
limits:
  - id: start
    statement: the Host starts quickly
    unit: s
    max: 10                     # max or min, one of the two
measure: node measure.mjs       # one command, which only reads
faults: node faults.mjs         # one command, which breaks something and watches
faultsRepeatable: true          # optional: faults may run again after a stop of the Host
```

The Task names it by its ID, for `cases/<id>.yml`, or by its path, `<directories>/cases/<id>.yml`. No directory is searched. The case and the checkout come from the commit the Work pinned. A faulty case, or a window that is not two ISO times with a zone in their order, fails the step before any command runs and names the field.

## What a command gets

It runs with `/bin/sh -c` in a checkout of that commit, in a [process namespace](../../runtime/docs/process-namespace.md) of its own, for at most 30 minutes.

| Variable | `measure` | `faults` |
| --- | --- | --- |
| `SYSTEM_SINCE`, `SYSTEM_UNTIL` | The window of the Task | The same |
| `SYSTEM_HOME` | The home of the serving Host | Unset |
| `HOME` | The operator's | An empty directory, so a Host started there makes its own home |
| `PATH` | The Host's | The Host's, without the commands of the serving Host |
| `TMPDIR` | A directory that is removed after the run | The same |

`GIT_NO_REPLACE_OBJECTS`, `LANG` and the mark of the Attempt are the only others. **Nothing contains the command.** That `measure` only reads, and that `faults` leaves the serving Host alone, is for the review of the case to establish.

`faults` does not find `system` through its `PATH`: a directory in the home of the serving Host is left out, and one that holds links into it, as `~/.local/bin` does, is replaced by a directory of links to its other entries. A Python environment linked so does not find its `pyvenv.cfg`. A copy of a command of that home, or a script that calls one, is not recognized.

## What a command answers

The last line of stdout is one JSON object: for each limit `{"value": <number>, "source": "<where it was read>"}` or `{"unknown": "<why it was not measured>"}`. A limit is `unknown`, with the reason, when the command left it out or gave no finite number with a source. All are when the command failed, ran out of time, left processes that could not be ended, named a limit the case does not have, or wrote no such last line in the last 64 KiB. None of this fails the step.

## The verdict

`verdict` gives each limit with its value, its source and `met`, `broken` or `not measured`. A value equal to its bound is met. When both commands measured a limit, the value that breaks it counts. The case holds only when every limit is met and neither command failed. The Work succeeds whatever the table says. The `report` of a Worker follows as written, under a line that says so.

## After a stop of the Host

A step that was cut off runs once more. `faults` may have been cut off with a fault in place, so it runs again only with `faultsRepeatable: true`: say it only when a second run is safe wherever the first one ended. Without it the second Attempt fails before the command. A release that does not know the field refuses the case. The checkout and `system-case-<attempt>` are removed as [those of a Check](after-a-restart.md).
