---
id: ADR-0004
type: decision
status: accepted
date: 2026-12-27
summary: "Keep protected operations separate from untrusted Work and candidate code."
related: [operations/execution-and-portability, ADR-0009]
---

# Enforce operator authority at the execution boundary

## Context

Work may execute code supplied by a candidate without trusting it with the operator's credentials, approval authority or publication rights.

## Decision

An ordinary Coordinator and Worker cannot grant approval, change their own permissions or publish directly to a protected target. A worktree, UI prompt, identity claim or terminal presence is not enforcement. Use an actual credential, process or service boundary.

Treat executable candidate code as untrusted, including checks it may change. Default-deny access to the Host store, operator homes, credentials and privileged services; grant only the required workspace, tools, data and permitted network access. An environment that cannot enforce required isolation is unavailable, not an unconfined fallback.

The authorized effect executor persists intent before calling a remote service. Reconcile whether the effect was applied, absent or unknown before retrying. Preserve authorized partial output as unaccepted evidence on interruption where possible.

### Placement and portability

Remote machines are execution boundaries, not schedulers or ledgers. Verify peer identity, check capabilities before admission, and transfer only pinned inputs and bounded outputs. Grant repository data read-only per scope and step; do not inherit arbitrary paths, environment or profiles. Apart from the two exceptions below, a disconnected executor's result remains unknown until reconciled, with no redispatch or released capacity until it has settled.

The first exception is a Check. One on another machine that stays silent past its deadline, gives no clean result or does not pass is run again on the Host's own machine before the first run has settled, except for a Work whose needs that machine does not meet (below). The Host takes one result for an Attempt, so a late result is never read. A second run is harmless because a Check is to write nothing outside its own checkout, which only [its containment](../../packages/verification/README.md#what-the-containment-enforces) enforces. Otherwise only a pass is taken from another machine, because a difference between the machines can make a Check fail. A pass that only a difference allows stays possible, so a machine gets no Check when the first two numbers of its git version, or the first of its Node version, are not the Host's. The peer is verified by a pinned SSH host key. How it works is in the [verification package](../../packages/verification/README.md#checks-on-other-machines).

The second exception is a turn of a website row on another machine. It is for such turns only, not for a Worker that runs programs or changes a repository. Its Attempt can end while the turn there goes on, in three ways: `failed` and `overloaded` when contact with that machine is lost; `cancelled` when it is cancelled, a stop of the Host among the causes; and `lost` when the Host died during it. In the first two the `ssh` on the Host's machine has ended or is killed with the call. In the third the next Host asks `settle`, which looks only at processes on the Host's machine and answers `true` once no `ssh` is left there. In all three the Account's capacity is then released, and the step, where Work gives it out again, can start before the turn there has ended. After a closed connection it goes on for at most 15 seconds. When the network is cut without a word, the program there may not notice, and the turn can go on up to the row's time limit and 15 seconds more. This is harmless because such a turn only writes a text and changes nothing on either machine, and because the Host takes one result for an Attempt, so a late result is never read; [ADR-0006](ADR-0006-replaceable-worker-runtimes.md#website-workers) already lets another Worker take a step whose turn a website may have accepted. Each Attempt that ended so can cost one more turn of that login for that time, above `maxConcurrentAttempts`, and the quota of a turn whose answer is lost. The peer is verified by a pinned SSH host key. How it works is in the [website package](../../packages/website/README.md#turns-on-another-machine).

Every other Attempt of a Worker has no exception, because it may write what its Worker decides. An Account of Claude Code can name one machine or several, and its Attempts for the repositories listed there run on them. The operator grants, and System chooses: naming a machine on an Account is the operator's grant of that login to it, listing a repository on a machine is the grant of that repository, and for each Attempt the Host takes, among the machines that have both, the first in the order of the Account with a free place. A place is one of the Attempts that the operator lets the Host have there at once, and it is held until the Attempt is proven to have ended there, also over a restart of the Host. Who submits a Work names no machine for it. The Host writes down the target machine before the first send, and sends again only under the same Attempt ID, so a lost answer cannot start an Attempt twice. An address can come to lead to another machine, so each has an ID of its own, which the Host writes down with the target and names in every request about the Attempt: a machine with another ID refuses it, and that says nothing of the Attempt. From then on only that machine's answer ends the Attempt: lost contact is waited out, and a later Host asks the same machine. Before the first send, a machine that is full, away or unable leads to the next one that the Account names, and after the last to a run on the Host's own machine. So does one that refused the `start` and then says that it holds nothing of the Attempt. The change is taken as one commit on the pinned base or refused, and the Host keeps the only record. The Account's token goes to that machine for each Attempt and is written to no file. It is sent again only where that machine has just answered; an address that changes in that moment still takes it to another one, whose program drops it. How it works is in the [Runtime package](../../packages/runtime/README.md#an-attempt-on-another-machine). An Attempt of any other Worker runs only on the Host's machine; one that is to run elsewhere needs the same rules.

Qualify each platform and mode separately. A macOS Worker pass is not Linux verification or native Host support. Test the exact transport, isolation, denial, credential containment, safe interruption and cleanup.

A Work can state needs, words that the operator gives to machines. Its Attempts and its Check run only on a machine that offers them all, chosen by System among those granted as above; needs that nothing meets are refused at admission. For such a Work a run on the Host's own machine, that of an Attempt that no other machine took and the second run of a Check, happens only where the Host's machine offers them too. Where it does not, a Check that failed on the other machine is failed: a second run on a machine that lacks what the Work needs would say nothing of the change; one whose machine fell silent is made once more, on a machine that meets the needs, which is as harmless as the second run above. Needs are no boundary for private text, because the Host keeps the Task, the logs and the result of every Work. How it works is in the [Work package](../../packages/work/README.md#needs-of-a-work).

### Not built

- A boundary that keeps a Worker or a Coordinator from the operator's own access while the sandbox is off: until then the limits on their authority are rules, and what is kept from a Worker is no boundary ([ADR-0009](ADR-0009-development-phase.md)).
- An executor in the Host for Effects other than publishing a Work's candidate or its comment, with an Approval for each.
- Attempts of Codex on another machine, and a choice of machine by its measured load: the Host counts only its own Attempts there.

## Consequences

In the Development phase ([ADR-0009](ADR-0009-development-phase.md)) the isolation above is not yet proven: the sandbox is a setting, and where it is off Workers and candidate Checks have the operator's own access. The limits on authority hold as rules, which nothing enforces: an ordinary Coordinator or Worker may not grant approval, change its own permissions or publish directly to a protected target. Restrict the scope to approved workspaces that hold nothing sensitive. Before sensitive Work is admitted, turn the sandbox on and prove the isolation on the target environment, with a safe offline rejection fixture.

Explicitly qualified post-install checks are a separate release stage, not permission to run arbitrary candidate code against production.

## Changes

- 2026-12-23: by the operator's decision, isolation is proven before sensitive Work ([ADR-0009](ADR-0009-development-phase.md)), and the Development phase had no sandbox; the line of 2026-12-25 replaces that second part.
- 2026-12-23: a silent Check on another machine may run again before it has settled, and only a pass is taken from there, so that no Work depends on a machine that is only there to help.
- 2026-12-24: the operator accepted this record.
- 2026-12-25: the sandbox is a setting in the Development phase, no longer absent from it, because the Host that carries Works runs with it on ([ADR-0009](ADR-0009-development-phase.md#decision)); the isolation still counts as not proven.
- 2026-12-25: the operator decided that the Account of a website turn on another machine is free at once when contact with that machine is lost, and when the Host is stopped or dies during the turn, for such turns only, because such a turn only writes a text. A cancel frees it too. So its Attempt can end in three ways while the turn there goes on: `failed` on a lost contact, `cancelled` on a cancel or a stop of the Host, and `lost` when the Host died.
- 2026-12-25: Attempts of Claude Code may run on another machine that the operator names, under the rules this record had set for it, so that the Host's machine does not bound how many Works run.
- 2026-12-27: an Account of Claude Code may name several machines, and the Host chooses one with a free place for each Attempt, because placing a Work is System's job and not that of whoever submits it. The grants stay the operator's.
- 2026-12-27: a Work may state what it needs of a machine, by the operator's decision, and is honoured or refused; a failure of its Check counts from another machine where the Host's own does not meet the needs.
