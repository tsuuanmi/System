---
summary: How to find out whether a running system keeps the limits written for it, also under injected faults
covers: [packages/work/workflows/operations.yml]
related: ["[[packages/verification/docs/operations]]", "[[docs/operations/submit-and-follow]]"]
---
# Judge a running system

A Work of the Workflow `operations` measures a system from `since` to `until`, injects faults and compares both with the limits of a case. It needs an approved repository and an Account with [`operations.report`](add-an-account.md#choose-which-steps-it-takes).

1. **Write the case and merge it before the window it will judge**, as `cases/<id>.yml` or `<directories>/cases/<id>.yml` ([format](../../packages/verification/docs/operations.md)). Review its two commands as code that runs as the operator: `measure` may only read the serving Host, and `faults` works on a scratch Host it starts itself. Write `faultsRepeatable: true` only when `faults` may run again after a cut at any point.
2. **Submit**, naming the commit the system runs:

   ```sh
   system work submit --workflow operations --repository <workspace> --ref <commit> --task judge.yml
   ```

   ```yaml
   title: Does the system keep its limits
   case: small     # or its path, such as packages/x/cases/small.yml
   since: 2026-01-01T00:00:00Z
   until: 2026-01-08T00:00:00Z
   ```

3. **Read the table** at the start of `result`, not the report's words: a Work that succeeded can say that the case does not hold.

When a stop of the Host ended the Work because `faults` may not run again, look at what `faults` left, then submit again with another `--key`.
