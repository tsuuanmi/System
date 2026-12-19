---
type: operations
status: draft
summary: Qualify Host environments, authorize Accounts and Machines, and schedule without duplicate work.
related: [architecture/modules, governance/documentation]
---

# Execution and portability

A **caller device** connects to System, a **Machine** supplies execution
resources, an **Account** is an authorized provider identity, and a **Worker**
executes with declared capabilities. Changing one does not grant access to the
others. The Host is the authority for Work regardless of where the caller runs.

## Qualify the environment

1. Check platform prerequisites, writable durable storage, required tools and
   resources. Keep installable code apart from the Work and Artifact stores.
2. Check the transport and its authority boundary. Do not assume every cloud
   environment permits listening sockets, Unix sockets or a user service. An MCP
   stdio session and a long-lived Host are distinct deployment modes; report
   unsupported features rather than relabeling an experiment as a full Host.
3. Use a disposable workspace to prove intake, completion, exact evidence
   readback, restart recovery and denied unauthorized mutations. Report the
   release, platform, transport and which checks were actually exercised.

The [v1 operations guide](https://github.com/tsuuanmi/system-version-1/tree/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/operations)
describes its Unix-socket Host. That is historical evidence, not a v2 install
path or a Dot Cloud support claim.

## Admit execution resources

- Match capability, data locality, authorization, available slots and budget.
  Report unknown quota and account health explicitly. Quota, entitlement or
  connectivity failures are not authority to circumvent provider controls.
- Keep credentials and browser profiles with approved administration; exposed
  inventory is status, not secrets or permission to enroll a device. Test
  unfamiliar runtimes with synthetic inputs before sending real material.
- A disconnected or interrupted Attempt can still be running. Establish the
  attempt's status before reusing its capacity or assuming outputs survive a
  takeover. Do not treat queued Works or open tabs as proof of concurrent progress.

## Schedule as a caller

A scheduler applies a bounded selection policy and submits via the same Work
path; it is not another Work ledger. Separate a read-only readiness check from a
run. Persist the pending submission and advance schedule position only after a
matching Work receipt. Avoid overlapping passes for the same scope. Report
nothing eligible, blocked, interrupted, and failed distinctly; a timer firing is
not evidence that Work finished. Follow normal approval rules for every effect.

See the [module boundaries](../architecture/modules.md) and
[recovery runbook](recovery-and-releases.md).
