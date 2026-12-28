---
summary: How many reports or readings a pool has, which Accounts write them, and when the pool goes on without one
covers: [packages/work/src/workflows.ts]
related: ["[[packages/work/docs/research]]", "[[packages/work/docs/diff-review]]", "[[packages/work/docs/routing]]"]
---
# Lanes

Part of [work](../README.md). Code: `expandPools` in `src/workflows.ts`, `lanePasses` in `src/index.ts`. A pool of a [Workflow](workflows.md#the-file) runs its steps once for each **lane**, named `<pool>-<n>`. Each lane is of another Account.

## How many

| The submission | Lanes |
| --- | --- |
| `reports: <n>`, from `min` of the pool to 100 | That many, also more than there are Accounts. Refused with fewer Accounts than `min` |
| No `reports` | One for each provider with a regular Worker for the first step. Stand-bys count where those are fewer than `lanes`. Never fewer than `lanes`, and refused with fewer Accounts than that |

`research` has `min: 1` and `lanes: 2`; `diff-review` has `min: 1`. The Work pins its lanes. Another `reports` is another request, and a Workflow without a pool refuses the field. A Schedule [has it too](../../schedule/README.md#settings-and-questions).

## Who takes a lane

One Account gives a pool one answer: an Account whose Attempt for another lane runs, succeeded or failed on the question is not asked again. One that was unavailable or stopped may be.

1. Regular Accounts come before stand-bys, also when a stand-by is of an unused provider. A stand-by takes a lane only when no regular one is left, idle or busy.
2. While fewer than two providers write or wrote a report, a lane prefers an unused provider and waits for its busy regular Account.
3. After that it takes an idle Account of an unused provider, else an idle one of a used provider, without waiting.
4. Among those, the [usual order](routing.md#the-order).

A provider whose Accounts all cannot work now is not waited for. A lane whose Worker ends `unavailable` goes on to the next Account in the same Work.

## When a lane drops out

When one of its steps fails, or when no Account is left for it and no other step of the Work runs. Its reason names each Worker. A step given up so is not opened again.

The pool goes on while `min` reports can still come, and the reason of the Work says how many are missing. Otherwise the Work fails once its running steps have ended, and says how many reports were needed and how many there were. When two or more reports are left, all by one provider, the reason says so.
