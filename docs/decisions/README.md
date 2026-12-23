# Architecture Decision Records

An ADR records the decisions of one functional area, their rationale and the
consequences. It is amended in place as building System teaches more
([profile](../governance/documentation.md#decisions-by-functional-area)); its
`Changes` list says what changed. Proposed ADRs are open choices, not approved
policy. Accepted ADRs are the operator's decisions; neither status says that
anything is implemented.

<!-- docs:begin index:decision -->
- [ADR-0001 — Build on DSH and Cordis; keep Work independent of them](ADR-0001-control-plane-boundaries.md) — accepted — System builds on DSH, Cordis and the MCP SDK; Work, evidence and authority stay its own.
- [ADR-0002 — Pin Work and bind acceptance to immutable evidence](ADR-0002-pin-work-and-evidence.md) — proposed — Resume by exact Work and Artifact identity, not by session or model judgment.
- [ADR-0003 — Resume admitted Work without letting the Host invent it](ADR-0003-host-and-caller.md) — proposed — Keep Work recovery in the Host and Item selection in the Coordinator.
- [ADR-0004 — Enforce operator authority at the execution boundary](ADR-0004-authorization-and-isolation.md) — proposed — Keep protected operations separate from untrusted Work and candidate code.
- [ADR-0005 — Integrate only the candidate that passed its checks](ADR-0005-verified-integration-and-release.md) — proposed — Pin the tested candidate and approval, and separate integration from release.
- [ADR-0006 — Use one Worker registry for every kind of Worker](ADR-0006-replaceable-worker-runtimes.md) — proposed — Keep every kind of Worker (CLI, website, API) behind one contract, with System choosing the Account.
- [ADR-0007 — Version Items and repository policy outside the checkout](ADR-0007-version-items-and-repository-policy.md) — superseded-in-part — Use pinned, immutable Item and repo-config versions with guarded current pointers.
- [ADR-0008 — Expose Work through MCP without moving authority](ADR-0008-mcp-tasks-events-and-operator-approval.md) — proposed — MCP presents durable Work, complete event pages, and confirmed operator actions.
- [ADR-0009 — Use a lean gate during the Development phase](ADR-0009-development-phase.md) — accepted — Use one exact-candidate integration Check during Development; enable the `verifiers` row for citation checks and the limits of a case; turn off operator Approval, the sandbox of the Worker and of the Check, and the dedicated DSH Sandbox row until each is needed.
- [ADR-0010 — Make the Task the unit of work and its pull request the record](ADR-0010-task-and-pull-request.md) — accepted — The Task is the unit of work: a structured request the Host checks when it is submitted. A Work that changed a repository has one pull request, which is its record, the place it is reviewed and what a Coordinator merges. A research round is one pull request that the Host posts each research result on.
<!-- docs:end index:decision -->
