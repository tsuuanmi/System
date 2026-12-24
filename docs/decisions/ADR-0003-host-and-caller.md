---
id: ADR-0003
type: decision
status: proposed
date: 2026-12-23
summary: "Keep Work recovery in the Host and Item selection in the Coordinator."
related: [architecture/system-architecture, operations/recovery-and-releases]
---

# Resume admitted Work without letting the Host invent it

## Context

Clients can disconnect while Work is active. A schedule can fire without finding eligible work. Neither event should create another writer or leave the operator guessing what happened.

## Decision

Keep one authoritative Work ledger with serialized admission, transitions and durable command receipts. Resume admitted Work only within pinned authority, attempt budgets and recovery policy. A client that loses the Host must not create a competing store writer. Any storage topology must prove that concurrent clients cannot create divergent Work state.

Use one client application contract (MCP and a thin CLI where useful). Selection belongs to a Coordinator; deterministic schedules choose only within authorized rules, deduplicate overlaps, and report no-op, failure or result explicitly. An approved discovery loop can propose tasks but has no implicit authority to start or publish them; the one exception is the [findings loop](#the-findings-loop).

Recover through the same exact Work and its Artifacts. Keep an uncertain Worker slot occupied until the earlier Attempt is positively known to have stopped. Test a second restart as well as the first.

### Bounded schedules and reflection

For recurring research, the operator declares one Schedule per Topic and Project in the Host's settings, with its Workflow, cadence and ordered Questions. The Host fires it itself and asks `systemd-analyze calendar` when its expression next elapses; it does no calendar arithmetic. Keep the next time, last Question and last Work durably. A Host returning after a stored time fires once for what it missed, then asks for the next time. A first start waits for its first time. Skip a Firing while the last Work, including a retry, runs, without queuing it.

Admit each Question under an idempotent firing key with its request written first. A refused admission leaves the position. A Firing whose Work failed has the same Question asked once more at once, under a retry key, including a failure while the Host was down. A failed retry starts nothing further; the next Firing asks the next Question. Produce a report Artifact, not an automatic new Item. The Coordinator may propose follow-up against evidence but cannot expand Intent, accept a finding, or authorize effects; here too the one exception is the findings loop, and it covers the Works and the pull request that [The findings loop](#the-findings-loop) describes, with its check, review and repairs, and nothing else: Intent and acceptance stay as they were. No planner, queue or ledger is added.

Before a trial that removes model scaffolding, set a sample size and acceptance thresholds. Compare first-Work completion, escaped defects and operator effort on matched authorized Work. Split Work only when dependencies, independent judgment or measurable value justify it.

### The findings loop

The loop that finds gaps in System is the Coordinator's program for the findings lists, outside the Host. It may write a Task from a finding with enough evidence, start its Work and have the Host open a draft pull request before the operator is asked, only within this grant. The Host can keep the lists for it, and can carry a finding that this program or a Coordinator started through its check, change, review and repairs as [one run](../../packages/evolution/README.md), within the same grant, limits, exclusions and stops. It sorts nothing, chooses no finding and still starts nothing from a finding by itself.

**Evidence first.** A finding qualifies only when the check shows its gap in the code with the file and line, and only with at least one failed Work in the Host's record, or a recorded act the operator had to do by hand, or in the third way below. An `investigate` Work on another provider than the one that proposed the finding compares it with the newest `dev`, the other findings, the open pull requests and the recorded decisions, and writes the Task. A Task quotes only the Host's record and lines of code: no words of a web page enter it, and it names an outside source by its Work ID.

The third way needs no failed Work and no act of the operator, but all of these:

- an answer of a `research` Work names the gap;
- that `investigate` Work, on another provider than the one that proposed the finding, shows the gap in the newest `dev` with the file and line;
- the Host's record gives a number from before the change, with the way to read it again and the value that counts as better.

After the release that carries such a change, the loop reads the number again in the same way and brings a change that did not reach the value to the Coordinator. The Coordinator, not the loop, opens the pull request that takes the change back. That pull request is outside this grant and its limits and counts, and is merged only on the operator's answer, because it also takes back the change's test.

**The change.** It starts with a test that fails for the named cause; without such a test it stops.

**Limits.** At most 3 pull requests open at once, each with at most 2 repairs after a review. A large change may be made in parts that are each useful: the check may write the Task of the first part and say what is left.

**Shared files.** No change of the loop writes a file that another open pull request changes: it waits until that one is merged or closed. Before the change is made it waits for every open pull request that shares a file with it. Once its own is open it waits only for those with a lower number, which were opened before it, so that two never wait for each other.

**Never under the grant,** but asked as before: logins or credentials, permissions, CI, the Check and the code that runs or contains it, a new dependency, a raised dependency version, an install script, a test deleted, skipped, loosened or isolated, a release, a step on the installed Host, the Host's settings, decision records, the merge rule and these limits.

**Stopped.** A finding can be stopped at any step, a broken limit included. As part of the grant, every stop after the loop itself has opened a pull request for the finding must close that pull request and delete its branch; one closed this way counts as dropped under "Stop". For a run that the Host stopped, whoever started it does this: the Host closes no pull request. A change that touches what is never under the grant is asked as before, so its finding goes to `propose` with the reason. A finding stopped for any other reason goes back to `waiting` with the reason and is taken again only on a new failure.

**Pull request.** It says that System opened it, and names the finding, the test and the finding's evidence: the failed Work or Works, or the recorded act, or the two Works and the number of the third way. The first 10 wait for the operator's answer; after them the merge rule of the [orchestration skill](../../.agents/skills/orchestration/SKILL.md#6-merge) holds. The grant covers no release.

**Stop.** After two pull requests in a row are dropped, the loop opens no new one until the operator answers; whoever starts a run holds to this, because the Host does not count it. One switch turns all of the program off, and the Host carries a run only while the operator has that on in its settings.

**Start and review.** The loop may start once this decision is in `dev`. While `dev` takes only bug fixes before a release candidate, what the loop opens stays a draft and is not merged, also after its first 10 pull requests; for the release candidate of 2027-01-03 that time begins on 2026-12-30. After its first 10 pull requests it stays only if at least 7 were merged, at most 1 had the wrong cause and the operator needed under 5 minutes a day.

## Consequences

The Host fires declared Schedules and asks systemd only for the next elapse of their calendar expressions. It retries a failed Work's Question once, without adding a planner, queue or ledger. A run of a finding adds none either: what it did is read from its Works. A Schedule's reason is visible in `host.status`; its trouble leaves the Host serving and other Schedules firing. The [findings loop](#the-findings-loop) can put a draft pull request before the operator that nobody asked for, so it is bounded, can be turned off and has to earn its place.

## Changes

- 2026-12-24: the operator decided that the findings loop has no limit on the size of a change nor on the number of new changes a day, because its first run was stopped for a change that needed more lines than the limit gave; that a file which another open pull request changes makes a run wait instead of ending it; and that one failed Work is enough evidence when the check shows the gap in the code with its file and line. At most three open at once, two repairs and all that is never under the grant stay.
- 2026-12-24: the operator decided that the Host carries a finding through its check, change, review and repairs as one run, which the loop's program or a Coordinator starts, because a program outside the Host waited up to three hours between two steps and nobody saw them as one thing; the grant, limits, exclusions and stops stay, and the Host still chooses no finding.
- 2026-12-23: the operator decided that a finding of the findings loop also qualifies when research names the gap, the code confirms it and a number from before the change is recorded, because an improvement that no failure announced could never qualify and nothing read after a release whether a change had helped; the number is read again after the release, and a miss goes to the Coordinator; the limits, exclusions and stops stay.
- 2026-12-23: the operator decided that the findings loop may start as soon as this decision is in `dev`, instead of after the release candidate of 2027-01-03, so that what it learns is used sooner; its limits stay, and while `dev` takes only bug fixes its pull requests stay drafts.
- 2026-12-22: the operator decided that the findings loop may start a Work and have a draft pull request opened before asking, within fixed limits, as the one explicit grant beside the rule that a proposal carries no authority.
- 2026-12-21: the operator decided that the Host fires Schedules declared in its settings, uses systemd for their next elapse, catches up once and asks a failed Question once more, without a planner, queue or ledger.
- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
