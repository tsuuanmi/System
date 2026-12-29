---
summary: How to approve a pull request on the dashboard, how long that holds, and what its end means
covers: [packages/ui/src/approve-button.ts, packages/ui/src/page/script/approve-dialog.js, packages/ui/src/page/script/gate-lines.js, packages/ui/src/page/script/fates.js]
---
# Approve a merge

Part of [ui](../README.md). With the setting `approve`, "Review" reads an open pull request of one repository. "Approve and merge" then merges exactly the head that was shown, through [the merge command](merge-command.md). The button is there only when nothing is missing but your approval, or a check with the newest `dev`.

**Set it up** as the [setup guide](../../../docs/operations/open-the-dashboard.md#turn-on-more) says. The checkout decides which repository is merged in: name the same one in `repository`, else each read fails. A page on another device needs [an SSH key for this alone](run-by-hand.md#approve-from-another-device).

## How long an approval holds

One press is enough. No time ends it, and closing the page stops nothing. It is tried again, at first each minute, later every 10, while the gate answers `not-yet`, `dev` is red, the evidence cannot be read, another merge holds the lock or the command cannot start. It ends when:

- the pull request is merged or closed, or has another head or base;
- the gate gives an `ask:` line that was not shown: nothing is merged, and the dialog shows the new answer;
- it was ready and is a draft again;
- you press "Take the approval back", there while it waits;
- a step of the merge fails, or the command starts and gives no answer.

A press counts only for what was read in the last 30 minutes. The command is ended after 11 minutes for a read and 35 for a merge.

## What the rows say of a press

The row of a question on Home, and the button in the list of open pull requests in place of "Review", say what became of a press until 30 minutes after its end. The reason stands in that list and where the question is open.

| Words | When |
| --- | --- |
| "Merging…" | The press was made, or its merge runs |
| "Waiting for dev", "Waiting for PR 7" | `dev` is red, or another merge runs |
| "Waiting" | The gate answers `not-yet` |
| "Trying again" | It waits for something else, such as evidence that could not be read |
| "Merged", "Closed" | The command or a read said so |
| "Not merged" | The command merged nothing |
| "Not sent" | You took the approval back, or the dashboard refused the press |
| "Not known" | The command does not know, or the press got no answer |

A question that names several says first what goes on, then what went wrong, else how many are over: "1 of 2 merged". A press that was refused or got no answer is told only in the window where it was made, until the page is loaded anew.

## After a stop, and with two pages

A stop of the page cuts off a merge that runs. Approvals without an end are in `ui/approvals.json` of the Host home, mode 0600, and go on at the next start, also one that was cut off. When the page says that this file could not be written, a new start may try again an approval that is over.

Only the page that holds the lock `ui/approvals.lock` offers approvals; another takes over once the first has ended. If it cannot read the file, press again for each that is not merged.

**A second page on another device** keeps approvals of its own. Each goes on until it is taken back where it was made.

## The end

**When the outcome is "Not known", look at the pull request before you do anything else.** Only a refusal of the server says that a press started nothing.
