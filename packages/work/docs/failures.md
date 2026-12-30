---
summary: Why a Work failed, and which failures the Host tries again by itself
covers: [packages/work/src/record.ts]
related: ["[[packages/work/docs/routing]]"]
---
# Failures

Code: `movesOf` in `src/record.ts`. The `reason` in `work.show` says why a Work ended. What a Coordinator does next is in [After a failure](../../../docs/operations/after-a-failure.md).

- `no Worker is left for ...`: every Account is spent, away for too long, or [may not take it](routing.md#when-no-worker-is-left).
- `this Host does not go on with a research whose steps name a provider`: it was admitted under version 7 of `research` or before. Ask the question again.
- `invalid structured final result: ...`: [the report](run-an-attempt.md#the-report).
- `the Check gave no Verdict: ...`: [it could not run](../../verification/docs/run-a-check.md#why-it-stopped), or was stopped twice.
- `the Host stopped while the Attempt was running`: a second stop [of the same step](after-a-restart.md#the-step-that-was-stopped).
- `the branch <name> already exists at ...`: [its result is there](how-a-work-moves.md#branch-names), or somebody made it.
- `the pull request branch moved`: others pushed to it or deleted it [before the repair was pushed](repairs.md#how-it-lands).
- `the Host could not carry out the <kind> move: ...`: git or the disk failed, [as below](#a-move-that-fails).
- `the result of step <step> could not be put on the pull request`: [publishing failed](development.md#when-it-cannot-be-published) for good.

After any other failed publication the Work keeps its status, and [`publication.reason`](publish.md#try-again) says why.

## A write that fails

A write to the ledger that fails ends no Work and loses no outcome: it is made again each second until it succeeds. An outcome that does not fit the ledger is not written again: an Attempt then ends `failed`, and `work.publish` fails without a record of the try. A result text that cannot be stored is kept in memory meanwhile. **Free the disk before you stop the Host:** the stop waits for that text only as long as its limit allows.

## A move that fails

When git or the disk fails as an Attempt is about to start or a branch is made, the Host looks whether the repository can be read and written.

- **It can.** The move is made once more. If it fails again, the Work ends.
- **It cannot.** The Work stays running without a Slot, and the moves of that repository are tried in turn, at most 30 seconds apart. After 60 minutes the Work fails with the last error.

This does not cover what fails after an Attempt was dispatched, nor a publication.
