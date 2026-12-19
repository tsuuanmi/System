# Architectural decisions

These ADRs capture proposed choices for the new repository, not completed implementation.
The original v1 statuses and rationale remain in the [v1 map](../governance/v1-migration.md).
New IDs are independent of the previous numbering.

<!-- docs:begin index:decision -->
- [ADR-0001 — Keep the control plane independent of the execution framework](ADR-0001-control-plane-boundaries.md) — proposed — System owns Work, evidence and authority; reuse composition without locking into a package layout.
- [ADR-0002 — Pin Work and bind acceptance to immutable evidence](ADR-0002-pin-work-and-evidence.md) — proposed — Resume by exact Work and Artifact identity, not by session or model judgment.
- [ADR-0003 — Resume admitted Work without letting the Host invent it](ADR-0003-host-and-caller.md) — proposed — Keep Work recovery in the Host and Item selection in the caller.
- [ADR-0004 — Enforce operator authority at the execution boundary](ADR-0004-authorization-and-isolation.md) — proposed — Keep protected operations separate from untrusted Work and candidate code.
- [ADR-0005 — Integrate only the candidate that passed its checks](ADR-0005-verified-integration-and-release.md) — proposed — Pin the tested candidate and approval, and separate integration from release.
- [ADR-0006 — Use one Worker registry for replaceable runtimes](ADR-0006-replaceable-worker-runtimes.md) — proposed — Keep provider-specific execution and Account state behind capability contracts.
- [ADR-0007 — Version Items and repository policy outside the checkout](ADR-0007-version-items-and-repository-policy.md) — proposed — Use pinned, immutable Item and repo-config versions with guarded current pointers.
- [ADR-0008 — Expose Work through MCP without moving authority](ADR-0008-mcp-tasks-events-and-operator-approval.md) — proposed — MCP presents durable Work, complete event pages, and confirmed operator actions.
<!-- docs:end index:decision -->
