---
id: ADR-0007
type: decision
status: proposed
date: 2026-12-19
summary: "Use pinned, immutable Item and repo-config versions with guarded current pointers."
related: [architecture/control-plane, RES-0003]
---

# Version Items and repository policy outside the checkout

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
  authorized it and by what channel. A caller's note that a human agreed
  is provenance, not equivalent to a human confirmation when one is
  required.

## Consequences and acceptance

Test two concurrent edits, restart with a stale pointer, immutable history,
bad anchors, policy changes during Work, no-effect success and skipped-step
failure. A v1 import, if approved later, must be explicit, repeatable after
an interruption, and leave already pinned records readable. Publish no
project-private data in Item or config metadata.

## Historical evidence

V1's accepted Anchor, ID and completion decisions survive the move away from
Git. ADR-0033 is superseded in part: the one-YAML-file-per-Item store moved
to the Host under ADR-0049, and MCP resource subscriptions were dropped under
ADR-0035. ADR-0052 moved repository policy out as well. V1 specified staged
readers/migration plus a last-written migration marker; none of those old
paths, CLI commands, or the earlier STATUS.md format is a v2 dependency.

[ADR-0029 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0029-an-item-line-rests-on-checked-anchors.md),
[ADR-0033 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0033-items-are-schema-files.md),
[ADR-0041 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0041-the-host-allocates-item-ids.md),
[ADR-0042 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0042-an-item-is-done-by-a-work-that-merges-nothing.md),
[ADR-0049 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0049-items-are-kept-as-artifacts-in-the-hosts-store.md),
[ADR-0052 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0052-a-repository-needs-no-system-directory.md).
