---
summary: Which records and settings an older release cannot take, and what to do before going back to one
related: ["[[docs/operations/go-back-with-a-backup]]"]
---
# What closes the way back

`system update --to <commit>` does not convert the store: go back no further than a release that reads what the store holds, or [go back with a backup](go-back-with-a-backup.md).

In a checkout, `git grep <name> <release> -- <file>` shows what a release knows, and `git merge-base --is-ancestor <commit> <release>` exits 0 when it has a commit named here.

## Records in the store

Also when the Works have ended:

| The store has | Closed for a release |
| --- | --- |
| A `development` Work of version 11 or later with a pull request destination, or a `research` Work of version 8 or later | Whose Workflow is of an older version |
| A [cancelled Work](cancel-a-work.md) | Whose `packages/work/src/record.ts` does not name `cancel-requested` |
| A `too-long` refusal, or a `lost` Attempt with [what it kept or why nothing](../../packages/work/docs/how-a-work-moves.md#what-runs-at-once) | From before those values |
| A Work that [another machine submitted](connect-with-an-ssh-key.md) | Whose `record.ts` names neither `submittedFrom` nor `storedRecordSchema` |

**The general rule.** A release whose `record.ts` names `storedRecordSchema` keeps an unknown field of a Work record; an older one refuses the record. Every release refuses an unknown event type, an unknown value of a known field, a missing required field, and an Artifact record with an unknown field. What an older release may not ignore must be a new event type.

**What you see.** The boot trial does not catch it. The Host exits 1, and its log says that a stored record `does not match its schema`. An update that restarted nothing does not go back by itself: run `system update --to` with the commit it printed as `previous`, then start the Host.

## Settings to take out first

A row refuses a setting it does not know. The boot trial then names the row, and the update ends before the switch. **Add a setting that only the newer release knows after the update, and take it out before going back**: added before, it also breaks the automatic way back. These need more, or are refused though the release knows the key:

- `disabled: true` on `schedule`, for a release without commit `bad4929`: the trial does not catch it, and the Host stops at its start. Write `config: { schedules: [] }` instead, with the list in a comment.
- `works` of a device in `mcp`: an older release refuses the row with it. Without it that release refuses a device that submits, until `names` of the `machines` row lists the device.
- The [`antigravity` row](../../packages/runtime/docs/antigravity.md), for a release without `packages/runtime/src/antigravity.ts`.
- `sandbox: true` together with `machines` on `checks`, for a release without commit `e2edf62`: take out one of the two.
- A list in `accounts[].machine` of `claude-code`, for a release whose `packages/runtime/src/remote.ts` does not name `attempts`: write one name, and take `attempts` out of each entry of `machines`.
- `reports: 1` on a Schedule, for a release whose `packages/work/workflows/research.yml` has a `version` below 13. One below 8 refuses any number.
- `faultsRepeatable` in an [operations case](../../packages/verification/docs/operations.md), for a release without commit `60ef75d`: it measures nothing. Submit at a commit whose case lacks the field.

## Other things to settle first

- **An Attempt on another machine**, for a release whose `claude-code` row knows no `machines`: it begins the step again while the first still runs. One without commit `1724c641` removes the [files of a change it could not capture](../../packages/runtime/docs/files-that-stay.md#a-change-that-could-not-be-captured). Go back to either once `elsewhere/` in the Host home is empty.
- **A [key](connect-with-an-ssh-key.md#revoke-a-key) of another device**, for a release without its read-only or submit mode: revoke it.
- **A dashboard behind [your own proxy](open-the-dashboard.md#with-a-proxy-of-your-own)**, for a release without the `ui` row: turn the address off. Nothing of yours holds its port then.
- **Works of `diff-review`**, for a release without this Workflow, which this one is too: let them end first, or their readers are asked without the diff. Here an ended one stays listed and shown as it was, and counts as no review.
- **The Workflow [`operations`](judge-a-running-system.md)**, for a release without `packages/work/workflows/operations.yml`, which calls it `engineering`. Before the update from such a release, and before going back to one, let the Works of this Workflow end: the other release has nobody for their next step. Before either, also name both `engineering.report` and `operations.report` in the [`capabilities`](give-an-account-work.md) of each Account that writes its report: a release takes the one it knows and lets the other be.
- **`found` or `until` in a [`TODO.yml`](list-of-the-work.md)**, for a release that does not know the field: stop the program that writes `found` and take the lines out, or it refuses the list. An item with `until` alone then no longer waits, and `waiting` holds until somebody removes it.

## While the older release serves

- **After `research.clean` removed texts**, a release without that operation cannot make a backup. Make each from a checkout of the newer one: `pnpm --silent host backup --to <directory>`. An older backup brings the texts back.
- **Without commit `7f81e62`** the Worker of a repair gets neither the review nor the earlier record, and nothing says so. Write each finding into the Task.
- **Without commit `033cd21b`** a killed update or Host can leave a copy of a login in `system-trial-*` or `system-muse-*` in the Host home. Remove it once no update and no Muse turn uses it.
