---
id: ADR-0007
type: decision
status: superseded-in-part
date: 2026-12-23
summary: "Use pinned, immutable Item and repo-config versions with guarded current pointers."
related: [architecture/system-architecture, ADR-0009, ADR-0010, RES-0003]
---

# Version Items and repository policy outside the checkout

**Superseded in part.** [ADR-0010](ADR-0010-task-and-pull-request.md) withdraws the
Item: Item versions, the Item schema, Claims, the derived Item states and unattended
Item admissions below are no longer the design. The Task is the unit of work. What
this record says of repository policy (`repo-config`) stands as proposed.

## Context

A checkout can tell System where its code is, but a Worker must not be able
to change the Item or verification rules for the Work it is carrying out.

## Decision

- The authoritative Host store keeps immutable, content-addressed
  `item@1` versions with producer and timestamp, keyed by repository and Item
  ID through a current pointer with history. Updates require comparing the
  version read to the current version; store the Artifact before advancing
  the pointer. Use existing storage, not a second Work ledger. Writes take
  effect without a project commit. The Host allocates monotonic `i-<n>` IDs
  per repository, never reuses one, and preserves existing imported IDs.
- Define a strict, versioned schema and generate the editor schema from the
  same definition. Fields cover purpose (title, goal, Intent), evidence
  (anchors, changed paths, tests, completion criteria), order (actual
  dependencies/Claims), execution (Workflow, branch, capability tier) and
  bounds (invariants and exclusions). No mandatory named model. Check that
  anchors actually quote the pinned tip, paths exist unless marked new, and
  a code change names a test through an entry point or explicitly explains
  why none applies. An escaped defect names a Guardrail or explains its
  absence. Reads and writes expose typed results; workers only receive the
  pinned Item version via their Task.
- Derive Ready/Blocked/Done, stale anchor and idle Claim information from
  records and the integration tip; don't store a second status. Claims can
  be released. Finish an Item without a commit when its pinned Workflow has
  no effect and succeeds with all required steps completed. Downstream
  Tasks receive those result Artifacts for actual data dependencies;
  merged inputs already in the repository need no duplicate copy.
- Version `repo-config@1` the same way, independently of the checkout. Use
  stable repository identity rather than mutable config as the key. Config
  owns branch/remote, entry tests, checks, Gate paths and after-install
  policy. Show the proposed config and record approval for trust-affecting
  changes before switching the active version. At admission, pin the
  approved config version and derive exact checks and gates from it; pass
  pinned criteria to the Worker for Preflight, not from its checkout. An
  unregistered repo receives a typed setup error, not implicit policy.
- Unattended Item admissions require an authorized confirmation bound to
  the **current version**; a new version invalidates it. Record who
  authorized it and by what channel. A Coordinator's note that a human agreed
  is provenance, not equivalent to a human confirmation when one is
  required.

## Consequences

The anchor check is not built: it belongs to the Item part, which ADR-0010 supersedes. The files the operator is always asked about are in the [gate command](../../packages/gate/src/rule.ts).

Test two concurrent edits, restart with a stale pointer, immutable history,
bad anchors, policy changes during Work, no-effect success and skipped-step
failure. Test that an unregistered repository cannot admit Work and a new Item version
invalidates its prior confirmation. Do not publish private data from Item or
configuration metadata.

## Changes

- 2026-12-19: the Item part is superseded by [ADR-0010](ADR-0010-task-and-pull-request.md).
  No Work needed a planning layer, and a pull request already records what a Work did.
- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
- 2026-12-23: corrected what the Consequences say of the anchor check and of the files the operator is asked about, because they tied both to the full set of Checks, which has neither as a member; no decision changed.
