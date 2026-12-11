---
description: "Reference for the effects row: System's external effect providers (git.publish for GitHub and its merge queue), for operators and maintainers."
kind: "package-reference"
---

# @system/effects

## Summary

The `effects` Cordis row: System's external effect providers
([ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) decisions 10-11, MVP-03). Today one,
`git.publish` for GitHub, registered with `capabilities`. **Injects:** `capabilities`, `artifacts`, `credentials` (DSH).
Workers never hold these credentials: the token comes from the DSH credential store. The package does not own the
`EffectPort` contract, the effect records or the verdicts (`@system/work` does), and it does not run checks itself: the
merge queue calls the [verifiers](../verifiers/README.md) pinned at admission. Merge policy is
[ADR-0008](../../docs/decisions/ADR-0008-dev-integration-branch.md).

Effects and [`@system/git`](../git/README.md) are apart because git is a layer-0 library every package may call to read and
capture, while effects is the layer-3 row that changes the world under the controller's effect records and the release
hold ([ADR-0017](../../docs/decisions/ADR-0017-plugin-boundaries-follow-dsh-seams.md) decision 2,
[ADR-0019](../../docs/decisions/ADR-0019-a-release-is-cut-at-a-commit.md), [ADR-0025](../../docs/decisions/ADR-0025-packages-sit-in-layers.md)).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

A Workflow step names the `git.publish` effect; the controller admits it (`validate`), asks for an Approval when needed
and applies it. An operator configures the row in the composition.

### Composition

Every config field, its unit and default are described on `Config` in [src/index.ts](src/index.ts). The row in
[`packages/bundle/cordis.patch.yml`](../bundle/cordis.patch.yml) sets `remote`, `base`, `mergeInto`, `apiUrl` and
`tokenRef`; `apiBackstopMs` and `repository` are optional.

```yaml
- id: effects
  name: '@system/effects'
  config:
    remote: origin
    base: dev
    mergeInto: [dev]
    apiUrl: https://api.github.com
    tokenRef: GITHUB_TOKEN
```

A profile that still sets `mergeBatchSize` stops the Host at start (the merge queue merges one change at a time, ct-4).

### The contract (`EffectPort` in `@system/work`)

A provider has a `ref`, a `version`, the subject kinds it `accepts`, and `validate(params)` (at admission),
`approval(intent)` (a reason when an operator must approve), `apply(intent)` and `reconcile(intent)`, which only reads.
An intent's `operationId` is stable for one Work, step and subject. The controller records `effect-intended` before
`apply` and `effect-observed` after it; after a lost host or a failed `apply` it calls `reconcile` and applies again
only when the remote shows the effect `absent`. `unknown` holds the Work for the operator.

### `git.publish` for GitHub (version 1)

- **Apply:** push the exact `git-tree` commit to `system/<work>` with a lease on the commit just read, then reuse the
  branch's open pull request or open one as a **draft**. A branch already at the commit is not pushed again.
- **The branch moves only from a commit System published** (pinned under `refs/system/artifacts/` when an attempt was
  captured); any other commit there is refused, never overwritten.
- **Reconcile:** `applied` when the branch holds the commit and its pull request is open (and ready, if asked) or, with
  `merge: true`, when the base holds the change; `absent` otherwise; `unknown` when the remote or the API cannot be
  read. It only reads the remote, but for the branch deletion after a merge.
- **Parameters:** `ready: true|false`, `merge: true|false` and `base: m/<name>` (a Batch branch the Work publishes
  against instead of the configured `base`; the controller sets it from the Task's `branch`, ckt-7; it needs the same
  `mergeInto` entry as the configured base to merge, and the branch must exist on the remote). `ready: true` marks the
  pull request ready for review and needs an operator's approval. `merge: true` needs none (ADR-0008 authorises it), but
  `validate` refuses it unless `base` is in `mergeInto`, and refuses it together with `ready`.
- **Token:** git receives it through `GIT_CONFIG_*` environment variables (an `http.extraHeader`), never in its
  arguments; the API through the Authorization header.
- **Base:** a pull request is the branch's only when its `base` is the configured one. An open pull request for the
  branch that targets another base makes `apply` `failed`, naming both bases; it is never merged or retargeted. A pull
  request merged into another base does not count as merged. Only the operator merges `dev` into `main`.

### A remote with no forge ([ADR-0043](../../docs/decisions/ADR-0043-publishing-needs-no-forge.md))

GitHub is the forge only when `repository` is set or the remote is on github.com. Any other remote (GitLab, Bitbucket,
`file://`) is published over git alone: the branch is pushed and the merge queue below merges as it does on GitHub, but
no pull request is opened or read, `ready` marks nothing, reconcile reads the branch (or, with `merge`, the base), the
detail carries `forge: none` in place of `pullRequest`, and the GitHub token is never sent. Git authenticates to that
host with the machine's own SSH key or credential helper.

### Merge (`merge: true`), the merge queue

([ADR-0008 amendment](../../docs/decisions/ADR-0008-dev-integration-branch.md)) One change at a time per base. A change
that holds the base's tip goes in as it is. Any other is merged with the tip by `git merge-tree` (a conflict is
`failed`, naming the files); the merge commit is pinned, stored as a `git-tree@1` and checked with the effect's
`required` checks and their pinned criteria.

- **Re-check skipped when disjoint:** when the target moved but no check of the pinned checks file (`paths` and `on:` as
  the verifier reads them, `merge_group`) selects both a file the Work changed and a file the target changed since the
  Work's base, the re-check is skipped and the merge record says `re-check skipped: disjoint (<checks>)` (ckt-6).
- **The re-check is a verification like any other** (`mergeCheck`): it runs the verifier ref and version pinned at
  admission, binds subject, criteria and evidence through Verification (`packages/work/src/verification.ts`, shared with
  the controller) (a pass without stored evidence is refused) and stores a verdict Artifact per check, named in
  `detail.verdicts`. A verdict other than `pass` or `inconclusive` is `failed`.
- **Held for an Approval:** an `inconclusive` verdict, or a verifier version that changed since admission, holds the
  Work (`held`: the merge commit, no push) for an Approval of that commit. So does a change touching a **gate path** (Item
  gate-1, RES-0018): the `gates:` globs of `.system/checks.yaml` at the base tip (never the change's own edit of the
  list; `!` excludes) select the files the change touches, and after its checks pass the Work is held, the reason naming
  the paths and that `system approve <work>` approves that commit (a change that already holds the tip is held too,
  without a check). When the tip's `.system/checks.yaml` is there but cannot be read for its gates (the format's parser
  refuses it, or git fails), every file of the change is held the same way (fail closed); no file at all is no gates.
- **The checked merge** (ADR-0027 decision 2, speed-4) is pushed as it is (`checkedMerge`, the first evidence of the required verdict of a `merge` checks step) while the base's tip is still its parent, with no check; the reason says `pushed the checked merge`. A moved tip builds and checks a new merge as above.
- **The approved commit** is pushed as it is (`approvedMerge`) while the base is still its parent, and an Approval given
  for another commit counts for nothing. A gate-path Approval is of the change's own commit (Item gate-3): when the base
  moved, the change is merged and its merge checks run again, and no second Approval is asked while the change's commit
  is the approved one and the `gates:` list at the new tip selects no file of it that the list the Approval was given
  under did not; another commit, or a list widened over the change, holds again.
- **Push:** the commit goes to `system/<work>`, the pull request is opened ready, and the base moves to exactly that
  commit by a push with a lease on the checked tip; if the base moved, the change is merged and checked again (three
  rounds at most). GitHub's merge endpoint is not used. A branch protection requiring pull requests refuses the push,
  which is `failed` with git's message.
- **Rejections:** a conflict and a failing check on the merge return `rejected: 'conflict' | 'merge-check'` and
  `detail.base`, the `git-tree@1` Artifact of the tip (sc-7): a Worker step that lists the publish step in
  `retry.onFail` is reopened on that tip with its previous change and the reason as input
  ([workflow composition](../../docs/architecture/workflow-composition.md)). No other failure sets `rejected`, and an
  unknown outcome is never retried. The outcome detail adds `merged: "true"`, `mergeCommit` and, after a merge,
  `checkedOn` (the tip it was checked with).
- **The branch is deleted after the merge:** once the base holds the change (in `apply`, or in `reconcile` after a
  restart), `system/<work>` is deleted on the remote with `git push --delete`, best effort: `detail.branchDeleted` is
  `"true"` (also when it was already gone) or `"false"` with `branchDeleteReason`, and the outcome never changes. A
  publish without merge, a refused one and a reopened Work keep the branch.
- **Required checks (ADR-0008, clarified 2026-11-07):** System merges once its own verifier (`code.required-checks` over
  `.system/checks.yaml`) has passed on the exact commit it moves the base to. It does not wait for GitHub's CI.

### Build output (fl-8)

Before any push, apply lists the files the change adds to its base (`git diff --diff-filter=A`; the base is the change's
parent, else the merge base with the remote-tracking base branch). A `__pycache__/` or `node_modules/` path, a `*.pyc`,
a `.DS_Store`, or a path that the base's own `.gitignore` files ignore (`git check-ignore --no-index`) fails the change
as `rejected: 'build-output'`, naming the files, with no `detail.base`; nothing is pushed or opened. The step that lists
the publish step in `retry.onFail` is reopened with its previous change and the reason, as for a failing check. This
holds whatever the change's `.gitignore` says.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The row: `Config`, `apply` (reads the token from the credential store, refuses `mergeBatchSize`, registers the effect, provides `effects`) and `mergeCheck`, the merge queue's re-check. |
| [`src/github.ts`](src/github.ts) | `githubPublisher`: the `git.publish` provider (push, pull request, merge queue, build-output check, branch deletion), `branchOf`, `PublishConfig`. |

### Tests

`git.publish` against real bare git repositories and an in-process fake GitHub API: see [tests](tests/README.md). The
booted profile, with crashes on both sides of the remote effect, is covered by
[packages/testing/smoke/publish.test.ts](../testing/smoke/README.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) — MVP-0 operating decisions 10-11.
- [ADR-0008](../../docs/decisions/ADR-0008-dev-integration-branch.md) — the `dev` integration branch and the merge
  queue.
- [Workflow composition](../../docs/architecture/workflow-composition.md) — `retry.onFail` and effect steps.
- [Releases](../../docs/operations/releases.md) — how `dev` reaches `main`.
- [verifiers](../verifiers/README.md) — the checks the merge queue runs, `on:`, `paths` and the `gates:` globs.

-----

<a id="model-experience"></a>
## Model Experience

### Indirect consumer

Nothing directly: the effects put no text in front of a model. A `rejected` reason (`conflict`, `merge-check`,
`build-output`) reaches a Worker only when a step lists the publish step in `retry.onFail` and the controller reopens it
with the reason as input; `@system/work` and [workflows](../workflows/README.md) own that text.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **One provider** — `git.publish` is the only effect; it records a pull request on GitHub only. A GitLab or Bitbucket
  pull request is not opened (ADR-0043); such a remote is published over git alone.
- **One merge at a time** — the batch mode (ct-3) was removed (ct-4); a profile with `mergeBatchSize` stops the Host.
- **Three merge rounds** — a base that keeps moving while the merge is checked is merged and checked again at most three
  times.
- **No GitHub CI wait** — System merges on its own verifier's pass, not on GitHub's CI (ADR-0008).
- **Branch protection** — a rule requiring pull requests refuses the push, which is `failed`.
- **Unknown outcomes** — never retried; they hold the Work for the operator.
