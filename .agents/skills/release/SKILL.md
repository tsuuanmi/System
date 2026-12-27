---
name: release
description: Use before merging a batch of pull requests into dev for a release, moving main, updating the installed Host or going back to an earlier release, and after Claude Code was updated, when a suspended thread does not wake or another Claude Code version is wanted (reopening `claude remote-control`). Orders the steps, puts them to the operator as one question and names the document that owns each one.
---

# Release

The way from reviewed pull requests to the Host that runs them. Each step names
where its rule lives. [AGENTS.md](../../../AGENTS.md) wins where this skill
disagrees.

## 1. Ask once

Put the whole batch to the operator as one question, before the first merge:

- the pull requests, in merge order, each with what it changes for the operator
  and what is not proven yet;
- every pull request on `dev` since the last release that would go out with them,
  including those merged without asking under the [merge rule](../orchestration/SKILL.md#6-merge),
  which spares only the question about the merge; name each merged change whose
  stored data an older release cannot read;
- the trials still to run, with the limit of each (which Account, how many Works);
- that the [reading of the whole release](#3-rehearse-that-commit) follows the merges;
- when you stop: a red Check, a red run on macOS, a failed trial, an important fault
  found by the reading, an update that went back.

A yes covers the merges, `main` and `system update` for exactly that batch, and
going back when the new release fails. Ask again only when the batch changes: a
pull request joins, the head of one moves or a trial gives a result the question did
not foresee.
[Record the answer](../../../docs/operations/work-and-clients.md#record-an-operators-answer)
in `HANDOFF.md`, naming each pull request with its head commit and, once they are
merged, the release commit; and on each pull request of the batch.
Without a yes to the release, merge what was approved and stop at step 2.

## 2. Merge into `dev`

Squash-merge in the order you gave
([From a Work to `dev`](../../../docs/operations/work-and-clients.md#from-a-work-to-dev)).
A pull request that is not in the release waits until the release commit is fixed.
The release commit is the last merge of the batch. Its evidence is the `check` run
of that commit, not of the pull request's head:

```sh
gh api repos/<owner>/<repository>/commits/<commit>/check-runs --jq '.check_runs[] | "\(.name) \(.conclusion)"'
```

Start the tests on macOS on that commit too, at once, while it is the head of `dev`:
`gh workflow run macos.yml --ref dev`. The command above then shows the run as `macos`.
One that got no runner is started again, not counted as a failure
([the run on macOS](../../project.md#the-run-on-macos)). After three without a runner, or
while the workflow is not on `main` yet, go on without it and tell the operator that this
release is not proven on macOS; in the second case start it once `main` has moved.

Done when `check` says `success` for the full hash of the release commit, and `macos` too
unless it could not run. A local `pnpm check` adds nothing to a green run.

## 3. Rehearse that commit

- Have the release read once as a whole. `git fetch` first: the Host resolves a commit in
  the local repository. An `investigate` Work at the release commit
  ([how to ask](../../../docs/operations/work-and-clients.md#ask-for-research)) reads the
  change from the release that serves to that commit. Read the commit that serves yourself
  (`root` in `system host status` ends in it) and write both into the Task. A change too
  large for one Work is divided by package, a Work for each part, with nothing left out.
  The Task asks for every fault of behaviour, `important` or `minor`, with its file and line
  and the pull request it came from; the guide's limit on quotations does not limit the faults.
  - Step 4 waits for the reading, and an important fault holds it until it is repaired or
    the operator decides.
  - When the release commit moves after a reading, by a repair or any other merge, a Work
    reads in the same way everything after the last commit read, and the code it touches,
    not the whole again. Step 4 waits for that reading too.
  - Faults from pull requests merged without a review of their own can end
    [the trial of the merge rule](../orchestration/SKILL.md#6-merge), which says how
    many do. When they end it, tell the operator.
- Run `corepack pnpm audit --prod` in a checkout of the release commit: it lists the known
  security faults of the packages the Host runs, and exits 0 when there is none. One rated
  `high` or `critical` holds step 4 until it is repaired or the operator decides; name the
  others to the operator. When the audit cannot be asked, say that the release goes out without it.
- [Rehearse the release](../../../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine)
  on a Host of its own.
- [Open a copy of the store](../../../docs/operations/recovery-and-releases.md#open-a-copy-of-the-store)
  with it: `system update` tries the settings only.
- When the update path changed, step 6 of the rehearsal tries it: on a scratch
  home and never with the installed `system`, which would move the installed Host.
- A change at a boundary with the outside needs its one real run
  ([evidence map](../../project.md#evidence-map)), within the limit the operator
  gave.
- [Rehearse the way back](../../../docs/operations/recovery-and-releases.md#rehearse-the-way-back):
  the release before opens a store this one wrote. It tries neither every kind of record nor
  the settings: note also whether a new event kind, Workflow or setting
  [closes the way back](../../../docs/operations/setup.md#what-closes-the-way-back).

## 4. Move `main`, update the Host

1. Move `main` to the release commit, never to the head of `dev`:
   `git push origin <commit>:refs/heads/main`. A push that is refused is a finding,
   not something to force.
2. Read `system host status`: the release that serves now is the one to go back to.
   Note its commit in `HANDOFF.md`.
3. Submit nothing from here on, and stop the timer that submits, where there is one:
   `systemctl --user stop system-reports.timer system-reports.service`. An open run of the
   `evolution` row submits by itself: see that none does, or
   [turn the row off](../../../docs/operations/setup.md#carry-findings-through-as-runs) until step 9:
   that needs a restart, which cancels running Attempts, so restart only at `works.running` 0. No Schedule
   may be due before step 8 is done (`nextAt` in `system host status`). When one is, or
   shows no `nextAt`, set the Schedules aside until step 9, as
   [steps 3 and 10 of a move](../../../docs/operations/recovery-and-releases.md#move-the-host-to-another-machine)
   do on one Host; one whose time passes meanwhile fires once when it is back.
4. Wait for `works.running` 0 there, then `system backup --to <Host home>-backups/before-update`
   (`~/.system-backups/before-update` by default), where no daily backup removes it: it can be the only way back
   ([why](../../../docs/operations/setup.md#what-closes-the-way-back)). Note the `path` it
   prints in `HANDOFF.md`. When it fails because an attachment is missing, on a release
   without `research.clean` after a cleaning, make it with `pnpm --silent host backup` and the same `--to`,
   [from a checkout of the newer release](../../../docs/operations/setup.md#what-closes-the-way-back).
   When it fails otherwise, do not update: go to step 9.
5. `system update --to <commit>`, directly after it.
6. Wait until `system host status` says `ready: true`, after an update that went back too.
   When no Host answers within some minutes, see [Go back](#6-go-back).
   No update writes the unit file. After one that stayed, when
   `grep StartLimitIntervalSec=0 ~/.config/systemd/user/system-host.service` prints nothing,
   [write the unit again](../../../docs/operations/setup.md#write-the-unit-again), which restarts the
   Host, and wait for `ready: true` once more.
7. Move the checkout on each machine under `machines` of the `checks` and the `claude-code` row, and on each
   [`machine` of a website or `local-model` Account](../../../packages/website/README.md#turns-on-another-machine),
   to the release that serves now ([command](../../../docs/operations/setup.md#update-and-go-back)).
8. Connect the `system` MCP server again in each open session (`/mcp` in Claude
   Code): until then the session keeps the process of the release before.
9. Where you turned the `evolution` row off, turn it on and restart once more, at `works.running` 0.
   Then submit again: start the timer you stopped in step 3 and put back the Schedules you set aside.
10. After an update that stayed, add a setting that only the new release understands now, not before.

## 5. Look, then record

Done when each line holds:

- `system host status` has `ready: true`, a `root` that ends in the release commit
  and the Schedules it had before.
- A Work admitted after the update ended `succeeded`, a scheduled one or one you
  submit.
- The dashboard, where there is one, opens at its address on a device it is used from; ask
  the operator when you have none. Its port on the Host's machine does not show that
  ([why](../../../packages/ui/README.md#the-path-of-the-row)).
- `HANDOFF.md` names the release, the one to go back to and what stays unproven
  ([project notes](../../../docs/operations/coordinator-notes.md)).
- The store the Check opens is
  [remade from the release](../../../docs/operations/recovery-and-releases.md#remake-the-store-of-the-previous-release)
  that serves now, in a pull request to `dev`.
- The operator's overview page, where one exists, has a new version.
- The operator has one message: what is running, what it changes for them, and how
  far back they can go.

## 6. Go back

When the new release does not come up, `system update` has already gone back: go on with
steps 6 to 9 of the update and report the reason it printed, once you have ruled out
[a start that was only slow](../../../docs/operations/setup.md#when-something-fails). An update
that was interrupted after the switch has not gone back:
[do it by hand](../../../docs/operations/setup.md#update-and-go-back), then the same steps.
Only when the older release cannot read the store now, so that no Host answers in step 6,
begin at step 4 below.
When the new release runs and misbehaves, go back by hand, and say so:

1. Do step 3 of the update, with every Schedule set aside, and wait for `works.running` 0.
   Make no backup: it could remove the one made before the update.
2. Take out the settings that [close the way back](../../../docs/operations/setup.md#what-closes-the-way-back).
3. `system update --to <previous commit>`. When it prints `"restarted": true`, the older
   release opened the store: restore nothing and go to step 5. On `"restarted": false` it
   restarted no Host: have whoever started the Host restart it on that release, unless it
   runs it already, and go to step 5 once `system host status` is `ready` with that `root`.
4. Only when the older release does not come up because it cannot read the store, take steps
   1 to 5, not 6, of [Go back with a backup](../../../docs/operations/setup.md#go-back-with-a-backup),
   with the one noted in step 4 of the update. After any other failure restore nothing; report the reason.
5. Only now steps 6 to 9 of the update, in step 9 the Schedules before the timer: a restore
   after them would lose what was submitted. Before you submit a repair, read what an older
   release [does not give it](../../../docs/operations/setup.md#what-closes-the-way-back).

## 7. Reopen Remote Control

A release of System does not move the `claude remote-control` servers of the machine.
[Reopen Remote Control](../../../docs/operations/reopen-remote-control.md) when Claude Code
was updated, a thread does not wake or another version is wanted. It interrupts what runs in
every listed project, so follow the page from "Before".
