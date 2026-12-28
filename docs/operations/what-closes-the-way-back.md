---
summary: Which records and settings an older release cannot take, and what to do before going back to one
related: ["[[docs/operations/update]]", "[[docs/operations/go-back-with-a-backup]]", "[[docs/operations/recovery-and-releases]]"]
---
# What closes the way back

Read this before `system update --to <commit>` to an earlier release. Nothing converts the store for it: go back no further than a release that reads what the store holds, or [go back with a backup](go-back-with-a-backup.md).

To see what a release has, look in it: `git grep <name> <commit> -- <file>` in a checkout, or `git merge-base --is-ancestor <commit named here> <release>`, which exits 0 when the release has that commit.

## Records in the store

Each of these stays closed when the Works have ended, too.

| The store has | Closed for a release |
| --- | --- |
| A `development` Work of version 11 or later, admitted for a workspace with a pull request destination | That is older: its pinned review and repair steps need one that reads them |
| A `research` Work of version 8 or later | That is older: its pinned lanes need one that reads them |
| A [cancelled Work](work-and-clients.md#cancel-a-work), also one that has not ended yet | Whose `packages/work/src/record.ts` does not name `cancel-requested` |
| A Work that ended or continued after a `too-long` [refusal](../../packages/work/README.md#routing), or a `lost` Attempt with a [kept `change` or a reason why nothing was kept](../../packages/work/README.md#slots-ownership-and-restart) | From before those values |
| A Work that [another machine submitted](connect-with-an-ssh-key.md) | Whose `record.ts` names neither `submittedFrom` nor `storedRecordSchema`. Taking the name out of the settings does not change the record. Tried on 2026-12-23 |

**The general rule.** A release whose `record.ts` names `storedRecordSchema` keeps a field of a Work record that it does not know; one without that name refuses the record. Every release refuses an event type or a value of a known field that it does not know, a record that lacks a field it requires, and an Artifact record with an unknown field. So make a field you add safe to ignore, and what an older release may not ignore a new event type.

**What you see.** The `work` row does not mount, nor does a row that needs it. `host serve` exits 1 and prints `work (@system/work): DomainError: domain 'system_work': stored record '<work>' in table 'work' does not match its schema`, with the path of the event, such as `unavailable`, `change`, `reason` or `submittedFrom`. The boot trial does not catch it, because it uses an empty store.

- When the update restarts the unit `system-host`, it goes back by itself to the release before and exits 1. Stay on that one or a newer one, or [use a backup](go-back-with-a-backup.md). `journalctl --user -u system-host` has the message.
- When it restarts nothing, it switches `current`, and the failure shows at the next start. Run `system update --to <commit>` with the commit it printed as `previous`, and start the Host again.

## Settings to take out first

System's rows (`work`, `claude-code`, `codex`, the website rows, `checks`, `machines`, `research`, `schedule`, `evolution`, `ui` and `mcp`) refuse a config key they do not know. A refused row does not mount, nor does a row that needs it, so the boot trial fails and the update ends before the switch. **Add a setting that only the newer release knows after the update, and remove it before going back**: added before, it also breaks the automatic way back.

| Setting | For a release | Do |
| --- | --- | --- |
| `approve`, `schedules` or `changelog` in the `ui` row | Whose `ui` row lacks it | Remove the lines |
| `works` in an entry of the `mcp` row | Whose `packages/mcp/src/row.ts` does not name it | Take it out. That release also refuses a device that submits until `names` of the `machines` row lists it |
| `disabled: true` on the `schedule` row | Without commit `bad4929`. It passes the trial and stops at its start | Take the line out and write `config: { schedules: [] }`, with the list kept in a comment: that also fires nothing |
| `sandbox: true` together with `machines` on the `checks` row | Without commit `e2edf62` | Take out one of the two |
| A list in `accounts[].machine` of the `claude-code` row | Whose `workerMachineSchema` in `packages/runtime/src/remote.ts` does not name `attempts` | Write one name in place of the list, or take `machine` out. Take `attempts` out of each entry of `machines` too |
| `reports` on a Schedule | Whose `packages/work/workflows/research.yml` has a `version` below 13 (for `reports: 1`) or below 8 (for any number) | Take it out; versions 8 to 12 take 2 or more |
| An [`antigravity` row](../../packages/runtime/README.md#the-antigravity-row) | Without `packages/runtime/src/antigravity.ts`: the trial names the row as `not mounted` | Take the row out |

An entry for a row that the older release does not have can stay, and does nothing. That release prints `patch: entry "<row>" not found`: so with `ui`, `machines` and `mcp`. One without the `mcp` row serves [no device](mcp-over-tailnet.md#add-a-device), and names the entry in `settings.reason` of `system host status`; without commit `3ce7d27` only in the Host's log.

## Other things to settle first

- **A page behind [a proxy of your own](open-the-dashboard.md#with-a-proxy-of-your-own)**, for a release without the `ui` row: turn the address off (`tailscale serve --https=8443 off`, with your `--socket` if any). Nothing of yours listens on its port afterwards.
- **A [key](connect-with-an-ssh-key.md#revoke-a-key) of a Coordinator on another device**, for a release without its read-only or submit mode: revoke it.
- **An Attempt on another machine.** A release whose `claude-code` row knows no `machines` does not ask the machine, and begins the step again while the first still runs. One without commit `1724c641` asks it, but has the [files that stayed](../../packages/runtime/README.md#files-that-could-not-be-captured) removed when a change could not be captured. Go back to either once `elsewhere/` in the Host home is empty.
- **[`diff-review`](../../packages/work/README.md#diff-review) Works**, for a release without that Workflow: let them end. It runs an unfinished one without the diff. One that succeeded it can take for a review, in what a repair is given and when it writes the comment of the pull request again, the state of the head included; its gate does not count it.
- **An [engineering case](../../packages/verification/README.md#engineering-workers) with `faultsRepeatable`**, for a release without commit `60ef75d`, which refuses it, so nothing is measured: take the field out and submit at a commit without it.
- **An item with `found` in a [`TODO.yml`](coordinator-notes.md#the-list-of-the-work)**, for a release whose `todoFields` in `packages/api/src/index.ts` does not name `found`. It starts, but refuses the whole list: `status` and `todo.list` give it as `unknown`, and `todo.add`, `todo.change` and a Work from another machine for that Project are refused. Stop the program that writes the field and take the `found` lines out.

## While the older release serves

- **After `research.clean` removed texts**, a release without that operation cannot make a backup: it takes a removed text for a missing one ([artifacts](../../packages/artifacts/README.md)). Make it from a checkout of the newer release: `pnpm --silent host backup --to <directory>`, also the one before the next update. Every backup made before stays good, and one from before the cleaning brings the texts back.
- **Without commit `7f81e62`** the Worker of a repair gets no review text and no record of the earlier Works, and the Host does not say so. Write each finding whole into the repair Task; naming the review, [as otherwise](work-and-clients.md#write-a-task), is not enough.
- **Without commit `033cd21b`** a `system-trial-*` or `system-muse-*` directory that a killed update or Host left in the Host home is not removed. It can hold a copy of a login: remove it by hand once no update and no turn of Muse uses it.
