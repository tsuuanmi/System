---
type: architecture
status: draft
related: [requirements/purpose, requirements/stability]
---

# The durable Work control plane

These are target contracts for the fresh repository, not deployed features.
The predecessor selected DSH/Cordis for hosting and composition; it is
historical implementation evidence, not an installed dependency here.

~~~text
Operator -> caller (MCP client or CLI) -> Host / Work controller
                                          |      |        |
                                     Worker   Verifier   Effect
                                          \      |        /
                                       Work ledger + Artifacts
~~~

This is a responsibility map, not a service or package layout.

| Owner | Responsibility |
|---|---|
| Operator | Sets Intent, scope, acceptance and delegated authority; decides exceptions. |
| Caller | Owns conversation and Item selection. Submits an authorized Task and observes the original Work. Schedule triggers and proposed plans do not grant authority. |
| Host | Owns one authoritative Work ledger per store: admission, pinned versions, step transitions, recovery and effective policy. Resumes admitted Work; never chooses new Items. |
| Worker / runtime | Performs one authorized Attempt against exact inputs. Produces Artifacts and reports observations, not acceptance. |
| Verifier | Checks the exact subject against pinned criteria and supplies evidence. System binds and records the Verdict. |
| Effect adapter | Applies only explicit, authorized effects on verified subjects; reconciles uncertain outcomes. |

## Work and Workflow

**Intent** is the requested outcome; an **Item** is a selectable unit under
it. A **Task** carries executable instructions and authorized scope, with or
without an Item. Admitting a Task creates **Work**, with optional versioned
Workflow steps. Each execution of a step is a distinct **Attempt**. One
Work can use one whole-task Worker; a configured DAG is not mandatory.

Admission validates the effective composition, types, inputs, dependency
graph and references before execution. Pin the resolved Workflow and
criteria at admission. A config edit affects new Work only. Pin the
chosen Item version and approved repository check configuration when
required; stale selection or unavailable required capability must not
silently degrade. Workflow data requests existing capabilities. It cannot
install plugins, grant credentials, enable egress or authorize an effect.

Use declarative Worker, verify, effect and acceptance steps where needed.
Independent steps may overlap only within data, permission and resource
constraints. Each input names an exact Artifact, not a session transcript.
An optional Brainstorm composition can keep separately attributable
proposals and a synthesis; delivery of ideas without verification is not
validated quality, and provider diversity is not proof of independence.

## Evidence and acceptance

- **Artifact identity:** a typed, immutable reference to exact content,
  inputs and subject. Keep producer and Attempt provenance attributable.
  Missing required bytes make the evidence unavailable, not equivalent.
- **Verdict binding:** record subject, criterion version, verifier version,
  evidence IDs and check environment where relevant. A different subject
  or criteria, stale base, missing or unreadable evidence, or a pass with
  no evidence must not become a valid pass. Distinguish fail,
  inconclusive, error and a retried/flaky pass.
- **Verification versus delivery:** qualifying repository changes need
  checks on the exact candidate/integration result and separately
  authorized publication. Research citation verification and claim
  acceptance are separate. An Item can finish without a publish effect;
  successful Work does not prove the overall Intent.
- **Authority:** record who authorized what, for which exact subject and
  policy version. Distinguish human confirmation from standing delegation.
  A Worker result, model score, tool flag or client transport alone cannot
  grant operator authority.

## Recovery and external effects

Persist admitted input IDs and dispatch before running the Attempt.
Serialize state transitions and command receipts; do slow work outside the
write path. Repeat only a read, an idempotent operation or an eligible
request with the original receipt identity and arguments. Client disconnect
is not cancellation. Replay reconstructs state from stored observations
without asking models again or re-running completed steps.

Record an interrupted Attempt as lost; keep observed partials as unaccepted
Artifacts. Dispatch a replacement only after the old attempt is settled and
retry is safe under recorded bounds. Otherwise hold and explain why. A
restart cannot reset the budget. Unreadable newer state is not an empty
store; preserve it, block conflicting Work and surface the upgrade need.

For an external effect, record a stable operation identity and intent
before applying it, then its observed outcome. After a lost response,
inspect remote state: record **applied** without repeating it; retry a
provably **absent** operation only when still authorized; hold an
**unknown** outcome. A serialized Work update does not atomically commit
Artifact bytes or remote actions. The return path shows the current
blocker, exact Work/Artifact/Verdict and next authorized decision.

## Replaceable seams and trust

Use the SDK at the MCP caller boundary; negotiate optional features and
qualify the actual clients before relying on them. MCP is not an executor
protocol. Reuse suitable configured runtimes, standard tooling, Git
worktrees and composition services without making another service or
workspace an authority for Work. A capability does not need its own
package or process. An in-process plugin is not a sandbox; enforce
credentials, data locality, egress and effect limits independently.
Only use accounts, tools and machines under their actual permissions.

Before adding a dependency or capability, compare no change, direct reuse,
configuration and a narrow adapter on pinned end-to-end tasks. Qualify
timeouts, cancellation, stale proof, unauthorized effects, reconnect/replay
and real-Host recovery. Prove safe drain, record compatibility and rollback.
Do not silently swap a running Attempt. Remote CLI/check execution,
universal platform support and independent multi-operator tenancy are
not established by the predecessor's existing adapters.

The pinned predecessor sources preserve details not repeated here:
[ownership](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/architecture/control-plane.md),
[Host and recovery](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/architecture/host.md),
[Work events](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/architecture/work-record.md),
[Workflow](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/architecture/workflow-composition.md),
[Artifact verification](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/architecture/artifact-verification.md),
[Brainstorm](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/architecture/brainstorm-composition.md),
[plugin seams](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/architecture/plugin-composition-principles.md),
and [reuse and replacement](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/architecture/reuse-first-architecture.md).
