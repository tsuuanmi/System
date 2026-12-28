---
summary: Approve a pull request on the dashboard - what the dialog says, how long an approval holds, and what each end means
covers: [packages/ui/src/approve-button.ts, packages/ui/src/page/script/approve-dialog.js, packages/ui/src/page/script/gate-lines.js, packages/ui/src/page/script/fates.js]
related: ["[[packages/ui/docs/merge-command]]", "[[packages/ui/docs/who-can-reach-it]]", "[[packages/gate/README]]"]
---
# Approve a merge

Part of [ui](../README.md). With the setting `approve`, "Review" stands on each open pull request of one repository, on System and in the dialog of [a question that names one](what-it-shows.md#home). Where System does not list them all, a field takes a number. It reads the pull request. "Approve and merge" then merges exactly the head that was shown, through [the merge command](merge-command.md), which reads all evidence again.

**Set it up** as the [setup guide](../../../docs/operations/setup.md#open-the-dashboard) says. It needs Linux, `serve`, and `git` and `gh` on the Host's `PATH`, with `gh` signed in under the Host's `HOME` to an account that may merge and comment. The checkout decides which repository is merged in, so name the same one in `repository`; else each read fails. For a page on another device, see [an SSH key for this alone](run-by-hand.md#approve-from-another-device).

## What the dialog says

First the gate's answer in words and who acts next, then what is still waited for and what is yours to decide. "Approve and merge" is there only when nothing else is missing.

- "You have nothing to do now" stands only when each ends without you. An open conversation, a check that waits for a person and a line the page does not know may wait for you.
- "Its check ran before the newest changes of dev": where that is all the gate misses, the button is there all the same.
- "The lines as they were given" has every line of the gate, whole.

## How long an approval holds

One press is enough, and no time ends it. Closing the page stops nothing. It ends when:

- the pull request is merged or closed, or has another head or base;
- the gate gives an `ask:` line that was not shown: nothing is merged, and the dialog shows the new answer;
- it was ready when it was read for the approval, or at a try since, and is a draft again;
- you take it back;
- marking it ready, the comment, the merge or a read after one of these fails, or the command starts and gives no answer.

It is tried again, a minute after each of the first ten tries and then every 10 minutes, while the gate answers `not-yet`, `dev` is red, the checkout or the evidence cannot be read, the lock of the merges cannot be taken, or the command cannot start.

- **What a press needs.** The server takes it only for a number and head that a read of the last 30 minutes answered with `merge` or `ask`, from a page that showed that answer with those reasons.
- **One at a time.** Two presses for one head on one page, also from two devices, are one approval. One merge runs at a time, and the one due longest goes next.
- **Take the approval back** stands in the dialog while it waits. Then this page sends nothing more for it. When a stop had cut its merge off, the outcome is said to be not known.
- **Time.** The command is ended after 11 minutes for a read and 35 for a merge.

## After a stop, and with two pages

A stop of the page ends what runs. Approvals without an end are in `ui/approvals.json` of the Host home, mode 0600, and go on at the next start, also one whose merge ran. After a write of that file that failed, the page writes it again each minute and at its stop. A page that starts or takes over before that goes well would try again an approval that is over: System and the dialog say so. A file that cannot be read or written is said on System too.

Only the page that holds the lock `ui/approvals.lock` reads pull requests for approval and takes, shows and carries out approvals. A page without it has no "Review", says why on System, and tries every 5 seconds. It gets the lock once the other page has ended, also by a kill, and goes on with the approvals in the file. Those of another `repository` stay there for a page of that one. The file of the lock stays, and keeps no page from it. An approvals file that cannot be read then is left as it is until a press: press again for each that is not merged.

Two limits:

- **A second page run by hand on another device** keeps its approvals in the Host home of that device. A press there is an approval of its own, neither page shows that of the other, and it goes on until it is taken back there.
- **A dashboard of a release that knows no lock** does not hold back another page.

## The end

It is said as the command answered: merged; not merged, and why; not sent; or not known. **When it is not known, look at the pull request before you do anything else.** "Merged" with a remark means that the command did not carry out the request itself, as when someone else merged. Only a refusal of the server says that a press started nothing. When a merge ends, the server reads System again.

The rows on Home and System follow a press in every browser until 30 minutes after its end. A dashboard started again knows only the presses that have no end.

| Words that need a look | When |
| --- | --- |
| "Waiting for dev" | `dev` is red |
| "Not merged" | The command merged nothing; the second line says why |
| "Not sent" | You took the approval back, or the dashboard refused the press |
| "Not known" | The command does not know, or the press got no answer |
