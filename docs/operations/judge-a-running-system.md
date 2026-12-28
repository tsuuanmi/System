---
summary: How to find out whether a running system keeps the limits written for it, also under injected faults
covers: [packages/work/workflows/engineering.yml]
related: ["[[packages/verification/docs/engineering]]", "[[docs/operations/submit-and-follow]]"]
---
# Judge a running system

A Work of the Workflow `engineering` measures a system from `since` to `until`, injects faults and compares both with the limits of a case.

**First:** an approved repository, and one Account with [`engineering.report`](setup.md#let-an-account-explain-an-engineering-result).

1. **Write the case and merge it before the window it will judge**, as `cases/<id>.yml` or `<directories>/cases/<id>.yml`, such as beside the package whose commands it runs ([format](../../packages/verification/docs/engineering.md)). Review its two commands as code that runs as the operator: `measure` may only read the serving Host, and `faults` works on a scratch Host it starts itself. Write `faultsRepeatable: true` when `faults` may run again after a stop of the Host cut it off at any point.
2. **Submit**, naming the commit the system runs:

   ```sh
   system work submit --workflow engineering --repository <workspace> --ref <commit> --task judge.yml
   ```

   ```yaml
   title: Does the system keep its limits
   # For cases/small.yml; a case elsewhere by its path, such as packages/x/cases/small.yml.
   case: small
   since: 2026-01-01T00:00:00Z
   until: 2026-01-08T00:00:00Z
   ```

3. **Read the table** at the start of `result`, not the report's words, for what holds. A Work that succeeded can say that the case does not hold.

The proposals of the report are for you to turn into Tasks.

| You see | Do |
| --- | --- |
| A limit `not measured` | Read the reason in the table. The outputs of the steps `measure` and `faults` hold the end of what each command printed |
| The Work failed after a stop of the Host, and its reason says that `faults` may not run again | Look at what `faults` left, then submit the Task again with another `--key` |

A program step that a stop cut off runs again once, but `faults` only with `faultsRepeatable: true`.
