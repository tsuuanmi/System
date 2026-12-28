---
summary: What each Account lost of each week at its reset, how readings are put to weeks, and what they cannot tell
covers: [packages/work/src/readings.ts]
related: ["[[packages/api/docs/report]]", "[[packages/work/README]]"]
---
# The weeks of the report

Part of [api](../README.md). Code: `packages/work/src/readings.ts`. `weeks` of [`work.report`](report.md) has one entry for each Account and each week (the window `seven_day`) that ended in the period and up to now.

| Part | What it says |
| --- | --- |
| `account` | The Worker's ref |
| `resetsAt` | The last reset time announced for the week |
| `percentUsed`, `observedAt` | Of the last reading before the reset |
| `lost` | 100 less `percentUsed`, in points |
| `unknown`, in place of `lost` | The last reading is more than 6 hours older than the reset |
| `resetEarlyBy`, in place of `lost` | The week was reset early: a reading taken before the old reset time names a new one. The week ends at the time that reading counts from, which is the value |

An Account of which no week is known has one entry, whatever the period, with `account` and `unknown`: its provider gives no quota reading, none of it is kept, none names the reset of a week, or the kept readings cannot be read.

## How readings are put to weeks

- Reset times within an hour of each other name one week.
- A later reset time after a reading of 0 percent, before the old time passed, is the same week, not started: a provider that starts a week at its first use moves the reset until then. The old time gives no entry and no loss.
- A reading can be dated [earlier than it was taken](../../runtime/docs/settings.md#an-account-of-either-row). One dated before its week could begin, 7 days before the reset, counts from at most an hour after that beginning. So a reset less than an hour early can be told as one on time.
- An announced time that moves by seconds is no early reset.
- While the present week runs, a reading that names a reset time named before is of a provider that lags behind and is left out. A reset that did go back, as after a change to another login and back, looks the same and is left out too.

## What it cannot tell

- What one Attempt cost: several run at once, and the operator uses the same Accounts.
- What was used after the last reading.
- A week in which no reading was taken, which is not listed, or whose readings are older than the [90 days they are kept](../../work/docs/accounts.md#the-readings-that-are-kept).
