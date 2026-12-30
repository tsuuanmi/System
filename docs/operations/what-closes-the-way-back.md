---
summary: Which records and settings an older release cannot take, and what to do before going back to one
related: ["[[docs/operations/update]]"]
---
# What closes the way back

`system update --to <commit>` does not convert the store: go back no further than a release that reads what the store holds, or [go back with a backup](update.md#go-back-with-a-backup).

In a checkout, `git grep <name> <release> -- <file>` shows what a release knows.

## Records in the store

**The general rule**, also when the Works have ended. A release whose `record.ts` names `storedRecordSchema` keeps an unknown field of a Work record; an older one refuses the record. Every release refuses an unknown event type, an unknown value of a known field, a missing required field, and an Artifact record with an unknown field. What an older release may not ignore must be a new event type.

**What you see.** The boot trial does not catch it. The Host exits 1, and its log says that a stored record `does not match its schema`. An update that restarted nothing does not go back by itself: run `system update --to` with the commit it printed as `previous`, then start the Host.

## Settings to take out first

A row refuses a setting it does not know. The boot trial then names the row, and the update ends before the switch. **Add a setting that only the newer release knows after the update, and take it out before going back**: added before, it also breaks the automatic way back.

## Works to let end first

**The Workflow [`operations`](judge-a-running-system.md)**, for a release without `packages/work/workflows/operations.yml`, which calls it `engineering`. Before the update from such a release, and before going back to one, let the Works of this Workflow end: the other release has nobody for their next step. Before either, also name both `engineering.report` and `operations.report` in the [`capabilities`](add-an-account.md#choose-which-steps-it-takes) of each Account that writes its report: a release takes the one it knows and lets the other be.
