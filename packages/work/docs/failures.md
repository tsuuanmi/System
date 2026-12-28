---
summary: Why a Work failed, which failures the Host tries again by itself, and what to do about the others
covers: [packages/work/src/record.ts]
related: ["[[packages/work/docs/routing]]", "[[packages/work/docs/development]]", "[[packages/work/docs/after-a-restart]]"]
---
# Failures

Part of [work](../README.md). Code: `movesOf` in `src/record.ts`, `passes` and `advance` in `src/index.ts`. The `reason` in `work.show` says why a Work ended. What to do next as a Coordinator is in [After a failure](../../../docs/operations/work-and-clients.md#after-a-failure).

| The reason says | It means |
| --- | --- |
| `no Worker is left for ...` | Every Account that offers it is spent, away for too long, or may not take it: [Routing](routing.md#when-no-worker-is-left) |
| `criteria not met: ...` | The Worker reported them `unmet` or `blocked`: [The report](run-an-attempt.md#the-report) |
| `invalid structured final result: ...` | The report names unknown, missing or repeated criteria. The change is kept |
| `an earlier Attempt of the step had already reached the time limit` | [Twice, with a change](run-an-attempt.md#the-time-limit). It is kept |
| `the Check "<name>" failed on <commit>` | A `fail` Verdict. `check` in `work.show` names its output |
| `the Check gave no Verdict: ...` | [It could not run](../../verification/docs/run-a-check.md#why-it-stopped), or was stopped twice |
| `the Host stopped while the Attempt was running` | A second stop [of the same step](after-a-restart.md#the-step-that-was-stopped) |
| `the branch <name> already exists at ...` | A backup was restored, or somebody made it: [Branch names](how-a-work-moves.md#branch-names) |
| `the pull request branch moved` | A repair started from [an older head](repairs.md#the-look-before-it-starts) |
| `the Host could not carry out the <kind> move: ...` | git or the disk failed: [below](#a-move-that-fails) |
| `the result of step <step> could not be put on the pull request` | [Publishing failed](development.md#when-it-cannot-be-published) for good |

After any other failed publication the Work keeps its status, and [`publication.reason`](publish.md#try-again) says why.

## A write that fails

A write to the ledger that fails ends no Work and loses no outcome. The lane makes it again after a second, until it succeeds, and stderr names the Work once. An outcome that does not fit the ledger is not written again: an Attempt then ends `failed`, and `work.publish` fails without a record of the try.

The text of a text step that cannot be stored is kept in memory and stored again each second; the Worker does not run again. **Free the disk before you stop the Host:** the stop waits for that text only as long as its limit allows. A log or prompt that cannot be stored is left out.

## A move that fails

When git or the disk fails as an Attempt is about to start or a branch is made, the Host asks whether the repository can be read and a ref can be written beside the branch of the Work.

- **Both work.** The move is made once more at once. If it fails again, the Work ends.
- **One does not**, as when the repository is away, its refs may not be written or the disk is full. The Work stays running without a Slot, and `waiting` says `the <kind> move to be made again: <error>`.

Then the repository pauses: one second, twice as long each time, at most 30. In each pause one Work tries, in turn, until a move succeeds. Works of other repositories go on. After 60 minutes of the same move the Work fails with the last error. They begin anew when the move is not tried for another reason, such as no free Slot, and when the Host restarts.

| Waits the 60 minutes, though it lasts | Ends the Work, though it passes |
| --- | --- |
| A repository that was deleted for good; a base commit that is gone | A lock on the Work's own branch; a reflog directory that cannot be written; another branch in the way of the name; any failure of a Work without a base commit |

This does not cover what fails after an Attempt was dispatched, nor a publication.
