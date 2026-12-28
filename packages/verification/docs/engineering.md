---
summary: How to write an engineering case, and how it is judged
covers: [packages/verification/src/engineering.ts, packages/verification/src/index.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/README]]"]
---
# Engineering cases

Part of [verification](../README.md). A case says which limits a running system must keep, and how they are measured. The Workflow [`engineering`](../../work/docs/workflows.md#engineering) runs it.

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

The Task names it by its ID, for `cases/<id>.yml`, or by its path, `<directories>/cases/<id>.yml`. The case and the checkout come from the commit the Work pinned. A faulty case or window fails the step before any command runs.

## What a command gets

It runs with `/bin/sh -c` in a checkout of that commit, in a [process namespace](../../runtime/docs/process-namespace.md) of its own, for at most 30 minutes. **Nothing else contains it.** That `measure` only reads, and that `faults` leaves the serving Host alone, is for the review of the case to establish.

- Both get the window of the Task in `SYSTEM_SINCE` and `SYSTEM_UNTIL`, and a `TMPDIR` that is removed after the run.
- `measure` gets the home of the serving Host in `SYSTEM_HOME`, and the operator's `HOME`.
- `faults` gets no `SYSTEM_HOME`, and an empty `HOME`, so a Host started there makes its own home. Its `PATH` leaves out the commands of the serving Host, but not a copy of one or a script that calls one.

## What a command answers

The last line of stdout is one JSON object: for each limit `{"value": <number>, "source": "<where it was read>"}` or `{"unknown": "<why it was not measured>"}`. A limit without a finite number and a source is `unknown`. All are when the command failed, ran out of time, left processes that could not be ended, named a limit the case does not have, or wrote no such line. None of this fails the step.

## The verdict

`verdict` gives each limit with its value, its source and `met`, `broken` or `not measured`. A value equal to its bound is met. When both commands measured a limit, the value that breaks it counts. The case holds only when every limit is met and neither command failed. **The Work succeeds whatever the table says.**

## After a stop of the Host

A step that was cut off runs once more. `faults` may have been cut off with a fault in place, so it runs again only with `faultsRepeatable: true`: say it only when a second run is safe wherever the first one ended. Without it the second Attempt fails before the command.
