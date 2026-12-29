---
summary: What a Worker gets and returns, what is kept of a failed Attempt, and how to add a Worker
covers: [packages/work/src/ports.ts, packages/work/src/fit.ts, packages/work/src/log.ts, packages/work/src/shared.ts, packages/work/src/step-text.ts]
related: ["[[packages/runtime/README]]"]
---
# Run an Attempt

Code: `runWorker` in `src/index.ts`, `src/ports.ts`.

## What the Worker is given

In this order (kept as the Artifact `prompt`):

1. The `instructions` of the step, from the Workflow.
2. The common instructions of System, [`.agents/shared/AGENTS.md`](../../../.agents/shared/AGENTS.md), then each skill that the step names. What the starting commit has itself is left out: that file, or a skill of the same name in `.agents/skills` or `.claude/skills`.
3. The Memory of the Project.
4. The Task. A program gets the object itself.

A change step also gets the Check and the IDs of the criteria, a text step the whole texts of the steps it `reads`.

A text step returns a text of at most 256 KiB, not blank. A change step returns exactly one commit on the given one, and a report.

## The report

`status`, `reason`, and for each criterion its `id`, a `status` and `evidence`. An unknown, missing or repeated ID drops the report, keeps the change and fails the step, unless the Attempt ended by a stop, `unavailable` or at its time limit, whose rules then hold. **Nothing checks that evidence is true.**

One criterion `unmet` or `blocked` fails the step, also with `status: done`. `check` says that the change is complete as far as the Worker could see, and only the Check can answer: for a criterion that asks that the Check passes, or names a test that fails without the change too, or only because of the Worker's sandbox. Its evidence says what the Worker ran instead, or how the test fails on the base.

## A change that is kept

A failed, `cancelled` or `lost` Attempt can leave its files as one commit: [which ends keep one](../../runtime/docs/run-an-attempt.md), and [how to use it](../../../docs/operations/after-a-failure.md#read-a-kept-change). It is never the candidate. The next Attempt of the step starts from the latest kept change, whoever wrote it. The result is still one commit on the base, and each of these logins counts as [a writer](review.md#who-may-read-it).

## The time limit

- The first Attempt of a change step that reaches its limit **with a change** opens the step again, for any Worker. The Account does not rest.
- The next that reaches the limit fails the Work, its change kept.
- Without a change, and for a text step but the review inside a Work, the limit fails the step at once, unless the Attempt also ended `unavailable` or the Host was stopping.

## What is checked before it is stored

A stored record that does not fit its schema stops the row from starting. So a returned `usage` or `quota` that does not fit is left out, any other such part fails the Attempt, and such a Check result gives no Verdict. Of a log over 256 KiB the first 64 KiB and the end are stored.

## Edit the Accounts while the Host runs

After an [edit of a Worker row](../../host/docs/settings.md#what-applies-when) a running Attempt goes on with its old settings, also when its Account is removed. Text with a credential of a removed Account is refused for publication while `secrets()` still finds it, and **only until the Host restarts**.

## Add a Worker

Implement `Worker` of [`src/ports.ts`](../src/ports.ts); the comment above it lists the rules. In `tests/contract.test.ts` of the package, give `workerContract` ([`tests/support/worker-contract.ts`](../tests/support/worker-contract.ts)) the row ID, the kinds of step, and a factory that builds the Worker on a stand-in. One that starts processes also gives `host`, a script that runs its Attempt in a Host of its own: without it the case of a killed Host is not run. A new package also calls `coversProfile` there, and joins the list of packages in every such call.
