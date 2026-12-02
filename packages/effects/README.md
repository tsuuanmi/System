# @system/effects

The `effects` row: System's external effect providers
([ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md)
decisions 10-11, MVP-03). **Injects:** `capabilities`, `artifacts`,
`credentials` (DSH). Workers never hold these credentials.

## The contract (`EffectPort` in `@system/work`)

A provider has a `ref`, a `version`, the subject kinds it `accepts`, and
`validate(params)` (at admission), `approval(intent)` (a reason when an
operator must approve), `apply(intent)` and `reconcile(intent)`, which only
reads. An intent's `operationId` is stable for one Work, step and subject.
The controller records `effect-intended` before `apply` and
`effect-observed` after it; after a lost host or a failed `apply` it calls
`reconcile` and applies again only when the remote shows the effect `absent`.
`unknown` holds the Work for the operator.

## `git.publish` for GitHub (version 1)

```yaml
- id: effects
  config:
    remote: origin                   # the remote of the subject's repository
    base: dev                        # what pull requests target (ADR-0008)
    mergeInto: [dev]                 # the bases System may merge into; default none
    apiUrl: https://api.github.com
    apiBackstopMs: 300000            # optional; the wide backstop of one API call, from the clocks table
    repository: owner/name           # optional; parsed from a github.com remote
    tokenRef: GITHUB_TOKEN           # system credentials set GITHUB_TOKEN
```

- **Apply:** push the exact `git-tree` commit to `system/<work>` with a
  lease on the commit just read, then reuse the branch's open pull request or
  open one as a **draft**. A branch already at the commit is not pushed again.
- **The branch moves only from a commit System published** (pinned under
  `refs/system/artifacts/` when an attempt was captured); any other commit
  there is refused, never overwritten.
- **Reconcile:** `applied` when the branch holds the commit and its pull
  request is open (and ready, if asked) or, with `merge: true`, when the base
  holds the change; `absent` otherwise; `unknown` when the remote or the API
  cannot be read. It only reads the remote, but for the branch deletion after a merge.
- **Parameters:** `ready: true|false`, `merge: true|false` and `base: m/<name>`
  (a Batch branch the Work publishes against instead of the configured `base`; the
  controller sets it from the Task's `branch`, ckt-7; it needs the same `mergeInto` entry
  as the configured base to merge, and the branch must exist on the remote). `ready: true`
  marks the pull request ready for review and needs an operator's approval.
  `merge: true` needs none (ADR-0008 authorises it), but `validate` refuses it
  unless `base` is in `mergeInto`, and refuses it together with `ready`.
- **Token:** git receives it through `GIT_CONFIG_*` environment variables (an
  `http.extraHeader`), never in its arguments; the API through the
  Authorization header.
- **Merge (`merge: true`), the merge queue** ([ADR-0008 amendment](../../docs/decisions/ADR-0008-dev-integration-branch.md)):
  one change at a time per base. A change that holds the base's tip goes in
  as it is. Any other is merged with the tip by `git merge-tree` (a conflict
  is `failed`, naming the files); the merge commit is pinned, stored as a
  `git-tree@1` and checked with the effect's `required` checks and their
  pinned criteria. When the target moved but no check of the pinned checks file
  (`paths` and `on:` as the verifier reads them, `merge_group`) selects both a file the Work
  changed and a file the target changed since the Work's base, the re-check is skipped and
  the merge record says `re-check skipped: disjoint (<checks>)` (ckt-6). The re-check is a verification like any other
  (`mergeCheck`): it runs the verifier ref and version pinned at admission,
  binds subject, criteria and evidence through Verification (`packages/work/src/verification.ts`, shared with the controller)
  (a pass without stored evidence is refused) and stores a verdict Artifact
  per check, named in `detail.verdicts`. A verdict other than `pass` or
  `inconclusive` is `failed`. An `inconclusive` verdict, or a verifier version
  that changed since admission, holds the Work (`held`: the merge commit, no
  push) for an Approval of that commit; so does a change touching a **gate
  path** (Item gate-1, RES-0018): the `gates:` globs of `.system/checks.yaml`
  at the base tip (never the change's own edit of the list; `!` excludes)
  select the files the change touches, and after its checks pass the Work is
  held, the reason naming the paths and that `system approve <work>` approves
  that commit (a change that already holds the tip is held too, without a
  check). When the tip's `.system/checks.yaml` is there but cannot be read
  for its gates (the format's parser refuses it, or git fails), every file of
  the change is held the same way (fail closed); no file at all is no gates.
  The approved commit is pushed as it
  is (`approvedMerge`) while the base is still its parent, and an Approval
  given for another commit counts for nothing. A gate-path Approval is of the
  change's own commit (Item gate-3): when the base moved, the change is merged
  and its merge checks run again, and no second Approval is asked while the
  change's commit is the approved one and the `gates:` list at the new tip
  selects no file of it that the list the Approval was given under did not;
  another commit, or a list widened over the change, holds again. The commit goes to `system/<work>`, the pull request is opened ready, and the base moves to
  exactly that commit by a push with a lease on the checked tip; if the base
  moved, the change is merged and checked again (three rounds at most). A
  conflict and a failing check on the merge return `rejected: 'conflict' |
  'merge-check'` and `detail.base`, the `git-tree@1` Artifact of the tip (sc-7):
  a Worker step that lists the publish step in `retry.onFail` is reopened on that
  tip with its previous change and the reason as input
  ([workflow composition](../../docs/architecture/workflow-composition.md)). No
  other failure sets `rejected`, and an unknown outcome is never retried. The
  outcome detail adds `merged: "true"`, `mergeCommit` and, after a merge,
  `checkedOn` (the tip it was checked with). GitHub's merge endpoint is not
  used. A branch protection requiring pull requests refuses the push, which
  is `failed` with git's message.
- **The branch is deleted after the merge:** once the base holds the change (in `apply`, or in `reconcile` after a restart), `system/<work>` is deleted on the remote with `git push --delete`, best effort: `detail.branchDeleted` is `"true"` (also when it was already gone) or `"false"` with `branchDeleteReason`, and the outcome never changes. A publish without merge, a refused one and a reopened Work keep the branch.
- **One at a time:** the queue merges one change at a time; the batch mode of ct-3 was removed (ct-4), and a profile that still sets `mergeBatchSize` stops the Host at start.
- **Build output (fl-8):** before any push, apply lists the files the change
  adds to its base (`git diff --diff-filter=A`; the base is the change's
  parent, else the merge base with the remote-tracking base branch). A
  `__pycache__/` or `node_modules/` path, a `*.pyc`, a `.DS_Store`, or a path
  that the base's own `.gitignore` files ignore (`git check-ignore --no-index`)
  fails the change as `rejected: 'build-output'`, naming the files, with no
  `detail.base`; nothing is pushed or opened. The step that lists the publish
  step in `retry.onFail` is reopened with its previous change and the reason,
  as for a failing check. This holds whatever the change's `.gitignore` says.
- **Required checks (ADR-0008, clarified 2026-11-07):** System merges once its
  own verifier (`code.required-checks` over `.system/checks.yaml`) has passed
  on the exact commit it moves the base to. It does not wait for GitHub's CI.
- **Base:** a pull request is the branch's only when its `base` is the
  configured one. An open pull request for the branch that targets another
  base makes `apply` `failed`, naming both bases; it is never merged or
  retargeted. A pull request merged into another base does not count as
  merged. Only the operator merges `dev` into `main`.

## Verified

Against a real bare git remote (`file://`) and a fake GitHub API, in unit
tests and on the booted profile (`packages/testing/smoke/publish*.test.ts`), including a host
killed after the pull request was created, one killed during the push and one
killed once the base moved (a `post-receive` hook of the remote). The merge
queue's rounds (a change merged with a tip that has another, a conflict, a
failed check on the merge, a tip moving while it is checked) are unit tests.
The tests do not touch github.com; System itself publishes its Works as pull
requests and merges them into `dev` on GitHub, which is the live use.

Sources: [src/github.ts](src/github.ts), [src/index.ts](src/index.ts);
tests: [tests](tests/README.md).
