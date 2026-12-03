# @system/work tests

- `workflow-files.test.ts` — `readWorkflowFile` and `usedFiles`: the Workflow files a caller sends.
- `workflow.test.ts` — both repository Workflow files, and every preflight refusal.
- `gate.test.ts` — the Item gate over a fake STATUS.md reader, no git: Ready, Blocked, busy, claimed, unreadable, no line, `force`.
- `controller.test.ts` — the controller over the shared in-memory Work table
  (durable before visible, like DSH); includes a second controller taking
  over a Work whose first host died mid-attempt, verdict binding, pinned
  criteria and verifier versions, and a crash during admission.
- `seam.test.ts` — the controller's dispatch, execute and observe phases
  with the [fixture](../../testing/support/README.md): Brainstorm and Software
  Engineering event sequences, a cancel request while an attempt is held at a
  barrier, and seeds 1 to 50 of random delays (replay matches, no event lost
  or repeated).
- `slots.test.ts` — H5, parallel steps and Account slots through a Host:
  Brainstorm's two proposals in execute at once, the synthesis waiting for both,
  two Works on one Account with a limit of 1 and of 2, admission order, a cancel
  with two attempts in flight, a Host killed with two attempts in flight (both
  lost, slots held until `settle`, nothing re-dispatched), and seeds 1 to 50 of
  three concurrent Brainstorms (replay matches, no event lost or repeated, never
  above the limit).
- `upgrade.test.ts` — `drain`, `held` and `resume`: no new attempt while
  draining, the running one finishes, and a later Host continues only the Works
  nothing interrupted.
- `host-lock.test.ts` — the Host lock: a second lock on a home refused (also by
  symlink), another home free, release and a SIGKILLed child freeing it at
  once, the off-Linux and missing-home errors.
- `host.test.ts` — the Host over the fixture: the lane (ordering, no
  overlapping writes, a cancel racing a held attempt, seeds 1 to 20, a closed
  Host writing nothing), `commandId` receipts (one Work, one dispatch,
  refusal on different arguments, kept in the record across a restart) and
  recovery (attempt lost, nothing run by itself, an explicit run continues,
  effects reconciled).
- `effects.test.ts` — effect steps with a scripted remote: intent before
  effect, reconciliation after a lost host or a throw, the unknown-outcome
  hold and its resumption, approval and denial, retrying only the effect.
- `conversation.test.ts` — `conversation@1`: a manifest over stored parts,
  stable IDs, corrections, and a task's
  context.
- `summary.test.ts` — operator touches, usage, failures and counts from a Work's events.
- `outside.test.ts` — classification of the recorded failure reasons of 2026-11-10/11.

Shared stand-ins come from [test support](../../testing/support/README.md).

The booted profile is covered by [packages/testing/smoke/work.test.ts](../../testing/smoke/README.md).
