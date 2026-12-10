---
id: ADR-0040
type: decision
status: proposed
date: 2026-12-10
summary: "Proposed: the Host may run a step on another Machine it reaches over SSH - checks first, Worker attempts later; still one Host and one store, the Sandbox required on the other Machine, no server installed there, pinned host keys, code and results carried as hashed bundles, an Account signed in on the Machine it runs on, and an `ssh` exit without the command's exit code recorded as unknown. Nothing is built before the stable release."
related: [ADR-0001, ADR-0007, ADR-0013, ADR-0014, RES-0046, RES-0047]
---

# A step may run on another Machine over SSH

Proposed. The operator settled these decisions on 2026-12-10 in a grilling session over
[RES-0046](../research/RES-0046-orca-study-round-4.md), and settled that no Item opens before the stable release
([stability](../requirements/stability.md)): this is a new integration and a change of authority, both outside the
frozen scope. Nothing here is implemented.

## Context

- Everything a step needs is on the Host's own computer today: the worktree is added from a local repository path, a
  process is known by its pid and start time, the Sandbox command is built from local paths and hides `~/.ssh`, an
  Account's credential is a local file or an environment value, and outputs are read from a local directory.
- The one recorded reason to leave that computer is its load: on 2026-11-20 the shared machine stood at a load
  average of about 274 on 256 cores and checks timed out ([ADR-0014](ADR-0014-checks-in-tiers-by-event.md)).
- [ADR-0007](ADR-0007-one-long-lived-host.md) is one Host per machine; [ADR-0001](ADR-0001-control-plane-on-dsh.md)
  defers a distributed control plane. No decision speaks of running a process elsewhere.
- Orca, read in RES-0046, does it with a long-lived server installed on the other machine, signs in there by hand,
  runs the agent in no sandbox, trusts an unknown host key on first contact and checks no digest on what comes back.
  One of its rules is System's own rule for an effect of unknown outcome: a command whose channel close was not
  confirmed has not been shown to end.
- Javis OS records a user whose Claude plan account was locked after unattended use on a VPS
  ([RES-0047](../research/RES-0047-javis-os-study.md)); one report, cause not stated.

## Decision

1. **Purpose.** A step runs on another Machine to take load off the Host's own. Data or hardware that exists only
   elsewhere, work that goes on while the Host's computer is off, and Accounts signed in elsewhere are not reasons
   this decision serves.
2. **One Host, one store.** The Host stays where it is and owns every Work. The other Machine runs no Host and
   keeps no store; what it holds for a step is disposable.
3. **The Sandbox is required there.** A check or an attempt on another Machine runs in the Sandbox, built on that
   Machine. A Machine that cannot build it is refused when it is added, not at the first step.
4. **No server on the other Machine.** Each step is one batch `ssh` command the Host starts and watches, as it
   watches a local process. Nothing is installed there to stay.
5. **Pinned host keys.** The Host connects only to a host key the operator pinned, with strict checking; an unknown
   or changed key refuses the step. Host names, users and key paths come from config, never from code.
6. **Code and results travel as hashed bundles.** The pinned commit goes over as a `git bundle`; the change comes
   back as a bundle and the other outputs as an archive; the Host hashes what it received before it stores it. No
   path of the other Machine is trusted and no directory is shared.
7. **An unknown end is unknown.** When `ssh` ends without the remote command's own exit code, the step's outcome is
   recorded as unknown and it is not run again until a probe of that Machine (its boot ID and a scan for the step's
   processes) shows the command is dead.
8. **A credential stays on its Machine.** An Account is signed in by hand on the Machine its attempts run on, and
   belongs to that one Machine. The Host sends no token.
9. **Checks first.** The first use is a check run on another Machine: checks are what the load starved, and a check
   needs no credential. A Worker's attempt on another Machine comes after, with decision 8.
10. **After the stable release.** No Item opens before the release gate passes. This record stays proposed until
    then and is accepted, changed or withdrawn with what use has shown by that time.

## Considered

- **A second Host on the other machine:** two stores and two owners of Work; ADR-0007 exists to avoid that.
- **A long-lived server there, as Orca has:** it exists because a terminal must outlive its client; System's steps
  are batch commands, and a server is one more thing to install, update and trust.
- **A shared directory (NFS, sshfs):** a mutable path between Machines is what the Artifact rule forbids.
- **Trust on first use:** the first connection is the one an attacker would answer.
- **Sending the Account's token for each attempt:** one sign-in used from two addresses, on the report above.
- **Attempts first:** it needs decisions 6 and 8 at once and moves the credential question to the front for a gain
  (model time is not the Host's CPU) smaller than moving the checks.

## Consequences

- GLOSSARY gains **Machine**; "remote host", "node" and "runner" are not used.
- Two seams already carry a process or a whole attempt (`Spawner`, `WorkerPort`); which one a Machine sits behind is
  for the Items, not for this record.
- A step on another Machine can fail for a new Outside reason (the Machine or the link); it needs a failure kind,
  accepted by readers one release before a producer writes it.
- The Host's computer still carries the store, the Verifiers' bookkeeping and every merge; moving checks does not
  remove it as the single point of failure.
- Open: how a Machine is named in config and checked when added, how its toolchain is kept equal to the Host's
  (the check environment digest), and what the operator sees when a Machine is unreachable.
