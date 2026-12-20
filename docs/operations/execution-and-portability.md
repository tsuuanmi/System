---
type: operations
status: draft
summary: Qualify Host environments, authorize Accounts and Machines, and schedule without duplicate work.
decided-by: [ADR-0009]
related: [architecture/component-boundaries, governance/documentation]
---

# Execution and portability

A **client device** connects to System, a **Machine** supplies execution
resources, an **Account** is an authorized provider identity, and a **Worker**
executes with declared capabilities. Changing one does not grant access to the
others. The Host is the authority for Work regardless of where the client runs.

## Qualify the environment

1. Check platform prerequisites, writable durable storage, required tools and
   resources. Keep installable code apart from the Work and Artifact stores.
2. Check the transport and its authority boundary. Do not assume every cloud
   environment permits listening sockets, Unix sockets or a user service. MCP
   stdio is a client transport, not a Host lifetime guarantee. Report unsupported
   features rather than relabeling an experiment as a full Host.
3. Use a disposable workspace to prove intake, completion, exact evidence
   readback, restart recovery and denied unauthorized mutations. Report the
   release, platform, transport and which checks were actually exercised.

Dot Cloud and other managed environments need their own qualification. Prove
the transport, durable recovery and execution isolation independently. A working
MCP session does not qualify a managed Host or a candidate Check.

When using the [Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase),
keep both the Worker and candidate Check in an approved, non-sensitive workspace
with enforced containment. A CLI write restriction does not hide readable
secrets. Exclude Host and operator credentials, unrelated homes and protected
write access. If the required boundary is not available, use an approved isolated
fixture or do not run the Work.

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

## Schedule as a Coordinator

A scheduler applies a bounded selection policy and submits via the same Work
path; it is not another Work ledger. Separate a read-only readiness check from a
run. Persist the pending submission and advance schedule position only after a
matching Work receipt. Avoid overlapping passes for the same scope. Report
nothing eligible, blocked, interrupted, and failed distinctly; a timer firing is
not evidence that Work finished. Follow normal approval rules for every effect.

See the [module boundaries](../architecture/component-boundaries.md) and
[recovery runbook](recovery-and-releases.md).
