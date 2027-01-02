---
name: release
description: Use before merging a batch of pull requests into dev for a release, moving main, updating the installed Host or going back to an earlier release, and after Claude Code was updated, when a suspended thread does not wake or another Claude Code version is wanted (reopening `claude remote-control`).
---

# Release

## 1. Ask once

Before the first merge, put the whole batch to the operator as one question:

- the pull requests in merge order: what each changes for the operator, what is not proven;
- every other pull request on `dev` since the last release, also one merged without asking under the
  [merge rule](../orchestration/SKILL.md#6-merge); name each change whose stored data an older release cannot read;
- the trials still to run, with the Account and the number of Works of each;
- that a [reading of the whole](#3-rehearse-that-commit) follows;
- when you stop: a red Check or macOS run, a failed trial, an important fault from the reading, an update that went back.

A yes covers the merges, `main` and `system update` for exactly that batch, and going back when the release fails. Ask again
when a pull request joins, a head moves or a trial gives a result the question did not foresee.
[Record the answer](../../../docs/operations/work-and-clients.md#record-an-operators-answer) on each pull request and in
`handoff.md`, with each head commit and, once merged, the release commit. Without a yes to the release, merge what was approved
and stop at step 2.

## 2. Merge into `dev`

[Squash-merge](../../../docs/operations/work-and-clients.md#from-a-work-to-dev) in the order you gave. The last merge is the
release commit; until then other pull requests wait. Its evidence is its own `check` run:

```sh
gh api repos/<owner>/<repository>/commits/<commit>/check-runs --jq '.check_runs[] | "\(.name) \(.conclusion)"'
```

At once, while it is the head of `dev`, start the [tests on macOS](../../project.md#the-run-on-macos), listed as `macos`. When
it cannot run, also after three runs without a runner, go on and tell the operator that this release is not proven on macOS.

Done when `check`, and `macos` unless it could not run, says `success` for the full hash of the release commit.

## 3. Rehearse that commit

- **Read the release as a whole.** After `git fetch`, an [`investigate`](../../../docs/operations/ask-for-research.md) Work at
  the release commit reads the change since the commit that serves (`root` in `system host status`). Divide a large change by
  package, leaving nothing out. Ask for every fault of behaviour, `important` or `minor`, with file, line and pull request,
  without a limit on their number. Step 4 waits for the reading, and an important fault holds it until repaired or the operator
  decides. When the release commit moves, a Work reads what came after
  too.
- **`corepack pnpm audit --prod`** in a checkout of the release commit. A `high` or `critical` fault holds step 4 in the same
  way; name the others, or that the audit could not run.
- **[Rehearse the release](../../../docs/operations/rehearse-a-release.md)**: on a scratch Host, on a copy of the store, the way
  back and, when it changed, the update path. Note which new event kind, Workflow or setting
  [closes the way back](../../../docs/operations/update.md#what-closes-the-way-back), which it does not show.
- **A change at a boundary with the outside** needs its [one real run](../../project.md#evidence-map), within the operator's
  limit.

## 4. Move `main`, update the Host

1. `git push origin <release commit>:refs/heads/main`, never the head of `dev`. Do not force a refused push: it is a finding.
   Then, when this release has an item in the [list of the work](../../../docs/operations/list-of-the-work.md#the-fields), set
   its `release` to the full hash of the release commit, with `todo_change`: the item is done once the Host runs it. When
   the release commit moves, set it again. **When the Host refuses `release`, leave it out until
   [Look, then record](#5-look-then-record) says so**, and give no item `goal`, `waits_for` or `waits_until` before that either: the release that serves now
   [cannot open a store](../../../docs/operations/update.md#what-closes-the-way-back) that ever held one of them.
2. Note in `handoff.md` the release that serves now: the one to go back to.
3. Until step 9, submit nothing and stop what submits:
   - each timer of the operator that submits, where there is one: `systemctl --user stop <name>.timer <name>.service`;
   - the Schedules, when one is due before step 8 is done or shows no `nextAt` in `system host status`: set them aside as
     [steps 2 and 10 of a move](../../../docs/operations/move-the-host.md) do. One whose time passes fires once when back.
4. At `works.running` 0, `system backup --to <Host home>/backups/before-update`, where no daily backup removes it: it can be the
   only way back. Note the `path` it prints in `handoff.md`. **When it fails, do not update**: go to step 9.
5. Directly after it, `system update --to <commit>`.
6. Wait for `ready: true` in `system host status`, also after an update that went back. When no Host answers within some
   minutes, [go back](#6-go-back). After an update that stayed, when
   `grep StartLimitIntervalSec=0 ~/.config/systemd/user/system-host.service` prints nothing,
   [write the unit again](../../../docs/operations/run-the-host.md#write-the-unit-again), which restarts the Host, and wait
   again.
7. [Move the checkout](../../../docs/operations/update.md) on each other machine, of the `checks` and `claude-code` rows and of
   [website Accounts](../../../packages/website/docs/other-machine.md), to the release that serves now.
8. An open session takes the tools of the release that serves now after its next call. Connect the `system` MCP server again
   only in one that [needs more than that](../../../packages/mcp/docs/connect-a-client.md#after-an-update).
9. Start those timers and put back the Schedules.
10. Only after an update that stayed, add a setting that only the new release understands.

## 5. Look, then record

Done when:

- `system host status` has `ready: true`, a `root` that ends in the release commit and the Schedules it had before;
- a Work admitted after the update `succeeded`;
- the dashboard, if any, opens on a device it is used from (else ask the operator): its port on the machine of the Host does not show that;
- `handoff.md` names the release and what stays unproven;
- the store the Check opens is [remade](../../../docs/operations/rehearse-a-release.md#remake-the-store-of-the-previous-release) from this release by a pull
  request;
- only when the Host before refused `release`, and only after all of the above: the item of this release has it. From then on
  no more than the backup leads back to the release before;
- the operator was told what runs, what it changes for them and how far back they can go.

## 6. Go back

The numbers of "the update" are those of step 4.

**It does not come up:** `system update` went back by itself, unless it was interrupted after the switch: then
[go back by hand](../../../docs/operations/update.md#go-back). Rule out [a slow start](../../../docs/operations/when-something-fails.md), do steps 6
to 9 of the update and report the reason it printed.

**It runs and misbehaves:** go back by hand, and say so.

1. Do step 3 of the update with every Schedule set aside, and wait for `works.running` 0. Make no backup: it could remove the one
   made before the update.
2. [Go back](../../../docs/operations/update.md#go-back). On `"restarted": false`, have whoever started the Host restart it on that release.
3. Once the Host is `ready` with that `root`, do steps 6 to 9 of the update, in step 9 the Schedules before the timers.

**In either case**, only when no Host answers because the older release cannot read the store, do steps 1 to 5 of
[Go back with a backup](../../../docs/operations/update.md#go-back-with-a-backup), with the backup noted in step 4 of the update, and only
then steps 6 to 9: a restore after them would lose what was submitted. After any other failure restore nothing: report the reason.

## 7. Reopen Remote Control

When Claude Code was updated, a thread does not wake or another version is wanted,
[reopen the `claude remote-control` servers](../../../docs/operations/reopen-remote-control.md): it interrupts what runs in
every project.
