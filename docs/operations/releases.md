---
type: operations
status: active
reviewed: 2026-11-27
summary: Updating the installed release, rolling it back, and the dev branch.
covers: [packages/install/bin/update.mjs]
---

# Releases

Part of the [runbook](runbook.md).

This page is the mechanism of a release. Whether a release may be called
a *stable release* is a product question, answered by the
[stable release gate](../requirements/stability.md).

## Upgrading

`system update [--wait <minutes>] [--to <release>]` moves the install to the newest commit of
`main`, and only to code that passed its own checks on this machine:

- it fetches `main` (the commit already current is nothing to do); for a new
  commit it first asks the Host to start no new Worker attempt until the update
  ends, by the file `~/.system/upgrade-hold.json` (the commit, the update's pid,
  since when), and logs when the hold began. Verify and effect attempts still
  start, since the release check is a verify attempt of that Host; Worker
  attempts already running go on. So the drain at the switch overlaps the build
  and the release check, and waits only for the Worker attempts that were running
  when the update began. The update removes the file however it ends (a failed
  build, profile trial or check lifts the hold, and Worker attempts start
  again); the Host ignores a file whose update is gone or that names the commit
  it runs, and logs the hold's start and how long it lasted;
- it finds the new release's `system` by the `bin` field of its `packages/cli/package.json`, and runs it as `node
  <entry>`; a release without that field is refused, naming it. A change of where the entry is follows the N-1 rule: the
  running release's updater looks in the places it knows, so a release keeps the old place (a forwarder) for one release
  before it is deleted;
- it adds `releases/<commit>`, a worktree of its own, and runs
  `corepack pnpm install --frozen-lockfile` and `corepack pnpm build` there.
  The last build is kept as `~/.system/build-cache/<commit>-<lockfile hash>`
  (its `node_modules` hardlinked, a copy where links fail across devices, and
  its `packages` with their `lib/` and `*.tsbuildinfo` copied); only the last
  build is kept, written whole before it is renamed into place. A new release of
  a commit whose entry is there is filled from it instead (`node_modules`
  hardlinked, as pnpm already links them from its store, and `packages` copied,
  so no file a build writes is shared) and confirmed
  by `corepack pnpm install --frozen-lockfile --offline`, with no `pnpm build`;
  a failed copy builds as before. A release is a directory of its own, never a
  link to another, and nothing changes it after its checks;
- when the Host's systemd user unit exists, it runs the new release's own
  composition with the overlays read from the unit `system init` wrote (`node <entry> --patch <overlay> --dump-config`,
  where `<entry>` is the `bin` field of the release's `packages/cli/package.json`); when that exits non-zero, it prints
  its output, leaves `current` where it was and exits 1;
- it checks that commit by a Work, `packages/workflows/checks.yaml` on a task whose
  base is the commit, and prints the Work ID: the evidence, bound to the exact
  commit. Both the release check and the `afterInstall` check below are judged
  by the Work's recorded terminal state (`succeeded` passes; `failed`,
  `cancelled`, `held`, a missing Work ID or an unreadable Work fails closed; a
  still-running Work is followed while its record keeps changing, and given up on
  after `--wait` without a new event), not by the `work submit`
  client's exit status. A failed build or check leaves `current` where it was. With a
  `current`, the commit is checked as a change from the release that runs now,
  so `paths` selects the checks by the files that differ between the two
  releases; the first install checks the whole commit. When the release that runs now knows the
  criteria `repo-checks-release-v1`, the check is of the event `release` (a check's `on:`), by a
  workflow `update` writes; otherwise `checks.yaml` (event `pull_request`).
  This repository's release check runs `upgrade` and `install-guide`, which a Work's
  checks step does not run; the merge into `dev` (`merge_group`) runs them too, so the
  release check reuses those passes for the same tree (inst-4,
  [ADR-0014](../decisions/ADR-0014-checks-in-tiers-by-event.md)); a
  failure there leaves `current` where it was, and `system work report` counts it as a
  late-caught defect;
- it writes the install's launcher `~/.system/bin/system` and links the skill `item-line` into `~/.claude/skills` (see [Install and start](install-and-update.md)),
  switches `current` (a new link renamed over it), then asks the Host as a
  client of the new code, which makes the Host drain and restart on it (below);
- once the Host runs the new code it logs how long the drain waited after the
  switch, and when the hold began;
- if no Host answers for `--wait` (default 75 minutes, more than one attempt's
  time limit; each look at which the old Host answers `UPGRADING`, draining, starts
  the count again, so `--wait` bounds the time from the old Host's exit to the
  new Host's first answer; `system update` says so once, at the first such look), it switches `current` back, and the
  unit's next start runs the code before. While it waits it reads the unit
  (`systemctl --user is-failed system`): once the unit has failed it does not
  wait on, but switches `current` back at once, runs `reset-failed` and `start`
  on the unit, and prints the last lines of the unit's journal as the reason;
- once the Host runs it, the commit's `.system/checks.yaml` may list
  `afterInstall` checks (the schema of `checks`): `system update` runs them as a
  Work of the verifier `release.install-check`, with the installed `system` on
  PATH, and prints the Work ID (a Verdict bound to the commit). When one fails
  it switches `current` back to the release before, asks the Host to run it, and
  names the failed check. Releases other than the current one and the one
  before are removed;
- `~/.system/pending-install-check.json` is the Install record
  ([GLOSSARY](../../GLOSSARY.md)): from the first step it names the commit and
  each step it passed (`built`; `profile`, a hash of the unit and its overlays;
  `task` and `releaseCheck`, the Work, its verdict and its criteria: the event
  and the release it was compared with). `system update` for the same commit
  skips each step already passed: the build while `releases/<commit>` is there,
  the profile trial while the unit and overlays are unchanged, and the release
  check by its stored verdict only when it succeeded with the same criteria (the
  same running release and event), so an update killed after its release check
  passed starts no second release check Work. Another commit's record is
  replaced, and an Install that finishes removes it;
- the switch first adds to the record the release before, the workflow and
  `installCheck: pending`; a passed check removes the record, and a failed one
  or a Host that does not come up switches `current` back and keeps the record
  without them. When `system update` is killed after the switch (the Host may
  wait a long time for a running attempt), the Host that starts on that release
  finds the pending check for its own commit and runs
  `system update --finish-pending` itself: the same check and the same switch
  back, with no session. A live `system update` completes its own check, and
  one run again on the commit already current leaves the check to the Host.

While it upgrades the Host starts no new attempt and lets the running ones
finish; Works can still be submitted and wait. The log lines, exit status,
retries and exit grace are in [the Host](../architecture/host.md#upgrading-on-new-code-d).
A `system` command run meanwhile waits for the Host (every `UPGRADING` answer
starts its 3 s clock again) and says so once on stderr; the update's own probe
gets the refusal at once and `system mcp` after 3 s, reads still work, and a change over
a read-only connection says to retry once the Host has restarted.
`systemctl --user restart system` stops the Host at once and interrupts the
attempts. A Host run from a development checkout restarts itself on a build
there, not while the `.building` file `corepack pnpm build` keeps exists.

A release is cut at one commit of `dev` ([ADR-0019](../decisions/ADR-0019-a-release-is-cut-at-a-commit.md)):

```
system release prepare <commit> > report.md
gh pr create --base main --head release/<commit> --body-file report.md
```

`system release prepare` creates and pushes the branch `release/<first 7 hex of the commit>` at that commit of
`dev` (refused for a commit not on `dev`'s first-parent history, or while another `release/*` branch on the remote is
not yet an ancestor of `main` unless `--allow-pending` is passed after looking), so the pull request's head does not move while `dev`
takes more Works, and writes the release report to stdout as Markdown, from records: the Items and Works merged in
`main..<commit>` with each Work's Account and cost (as `work report` gives them), the Escaped defects recorded for
those Items, the docs waivers of the range (the `Docs-Unchanged:` trailers of its commits), the paths of the
range under `packages/verifiers/src`, `packages/effects/src` and
`packages/workflows/*.yaml`, and "How to revert" with the
commit `~/.system/current` runs. It never merges and never opens the pull request: the caller does, then the
operator merges it, then `system update`. `system release approve <commit>` is the Operator's approval of a commit.
A release that touches `packages/verifiers/src`, `packages/effects/src` or `packages/workflows/*.yaml` is the
Operator's own, not delegated ([PLAN.md](../../PLAN.md), "Release delegated"), unless the Operator approved its commit;
`system work report` lists a caller's release that did (`releaseViolations`).
The docs CI's `impact` check fails when the release changes a path a doc `covers:` without changing
that doc ([the tool](../../scripts/docs.py), [governance](../governance/documentation.md)). When the doc
is still true, a `Docs-Unchanged: <path> — <reason>` trailer of a commit of the range (or a line
`docs-unchanged: <path> — <reason>` in the pull request body) waives it. System's `docs` check runs the same
impact check on every Work, reading the trailers of `<base>..HEAD`, so most are found earlier; nothing is
cleared at a release. Editing the body does not rerun CI: close and reopen the pull request.

The release report, the pull request body, ends with a "How to revert" part: the command
`system update --to <commit>` with the commit of the release before (the `main` commit the install runs now), and
what a revert does not undo (a record schema change, above).

## Rollback

`system update --to <release>` (a commit in `~/.system/releases`, or a unique prefix of one; normally the
release before, which `ls ~/.system/releases` shows next to `current`) switches `current` to that kept release
through the same switch, drain and `afterInstall` check as an update (the pending record, the Host asked until
it runs it, a failed check or a Host that does not come up switches back to the release it left). It fetches,
builds and checks nothing: a kept release passed that when it was installed. A release not in `releases/` is
refused and nothing changes; the release already current is nothing to do. `packages/install/bin/upgrade-rehearsal.mjs`
rehearses a revert to the previous release and, through that release's CLI, reads back a Work the new release wrote; with
`--add-record-key <name>` it adds an unknown key to that stored record first and expects the revert to end non-zero with `current`
on the new release and the Work table unchanged, then fails naming the refusal and the record. A revert never touches the store.

```
system update --to <commit>
```

Like an update it makes the Host drain: running attempts finish first (`--wait`). `systemctl --user restart
system` stops the Host at once and interrupts them. What the Host then runs again by itself, and what waits
for `system work run`, is in [Stop, restart, status](install-and-update.md#stop-restart-status). A release
refuses a store whose records it does not know only if a later release changed the record schema (`git diff
<commit>..<later> -- packages/work/src/record.ts packages/artifacts/src` shows it).

## The dev branch

System merges a Work's change into `dev` only through its merge queue
([effects README](../../packages/effects/README.md), [ADR-0008](../decisions/ADR-0008-dev-integration-branch.md)).
A conflict fails the publish step naming the files; a check that fails on the
merge names it in the reason. Do not require pull requests in `dev`'s branch
protection: the push would be refused.

The queue merges one change at a time; a profile that still sets `mergeBatchSize`
stops the Host at start (the option was removed, ct-4).

A hand push to `dev` can run the fast checks first: in your checkout run
`git config core.hooksPath scripts/hooks` (`scripts/hooks/pre-push`; bypass once with `git push --no-verify`).
System's own publish pushes from attempt worktrees with `core.hooksPath=/dev/null`, so the hook never runs for it.
The hook acts only on a push to the remote named `origin` whose URL is not a local path or a `file:` URL,
and it clears every inherited `GIT_*` repository variable before a check runs,
so it cannot change the operator's repository.
The sandbox Account option (iso-1) is the second guard: inside its layer, a linked worktree cannot write
the main repository's `config` or `hooks/`; `packages/runtime-cli/tests/sandbox.test.ts` shows it.
