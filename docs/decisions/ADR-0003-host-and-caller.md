---
id: ADR-0003
status: accepted
date: 2026-12-27
summary: "Keep Work recovery in the Host and selection of work in the Coordinator."
related: ["[[docs/architecture/system-architecture]]", "[[docs/operations/recovery-and-releases]]"]
---

# Resume admitted Work without letting the Host invent it

## Context

Clients can disconnect while Work is active. A schedule can fire without finding eligible work. Neither event should create another writer or leave the operator guessing what happened.

## Decision

Keep one authoritative Work ledger with serialized admission, transitions and durable command receipts. Resume admitted Work only within pinned authority, attempt budgets and recovery policy. A client that loses the Host must not create a competing store writer. Any storage topology must prove that concurrent clients cannot create divergent Work state.

Use one client application contract (MCP and a thin CLI where useful). Selection belongs to a Coordinator; deterministic schedules choose only within authorized rules, deduplicate overlaps, and report no-op, failure or result explicitly. An approved discovery loop can propose tasks but has no implicit authority to start or publish them; the one exception is the [findings loop](#the-findings-loop).

Recover through the same exact Work and its Artifacts. Keep an uncertain Worker slot occupied until the earlier Attempt is positively known to have stopped, apart from [a website turn on another machine](ADR-0004-authorization-and-isolation.md#placement-and-portability). Test a second restart as well as the first.

### Bounded schedules and reflection

For recurring research, the operator declares Schedules in the Host's settings, each for one Project, with a Workflow, a cadence and ordered Questions of one Topic or several. The Host fires them itself. On Linux systemd says when the cadence next elapses; on macOS the row computes it. A Host that was down at a due time fires once for all it missed. A Firing is skipped, not queued, while the last Work runs, a retry included. A failed Work's Question is asked once more at once; after a failed retry the next Firing asks the next Question. No planner, queue or ledger is added. State, keys and trouble are in the [schedule package](../../packages/schedule/README.md#time-and-state).

A Firing's Work produces a report Artifact; the report starts no further Work by itself. The Coordinator may propose follow-up against evidence but cannot expand Intent, accept a finding or authorize effects. Here too the one exception is the [findings loop](#the-findings-loop): it covers the Works and the pull request described there, with its check, review and repairs, and nothing else. Intent and acceptance stay as they were.

Before a trial that removes model scaffolding, set a sample size and acceptance thresholds. Compare first-Work completion, escaped defects and operator effort on matched authorized Work. Split Work only when dependencies, independent judgment or measurable value justify it.

### The findings loop

The loop that finds gaps in System is the Coordinator's program for the findings lists, outside the Host. It may write a Task from a finding with enough evidence, start its Work and have the Host open a draft pull request before the operator is asked, only within this grant. The Host can keep the lists for it, and can carry a finding that this program or a Coordinator started through its check, change, review and repairs as [one run](../../packages/evolution/README.md), within the same grant, limits, exclusions and stops. It sorts nothing, chooses no finding and still starts nothing from a finding by itself.

**Evidence first.** A finding qualifies only when the check shows its gap in the code with the file and line, and only with at least one failed Work in the Host's record, or a recorded act the operator had to do by hand, or in the third or the fourth way below. Except in the fourth way, an `investigate` Work on another provider than the one that proposed the finding compares it with the newest `dev`, the other findings, the open pull requests and the recorded decisions, and writes the Task. A Task quotes only the Host's record and lines of code: no words of a web page enter it, and it names an outside source by its Work ID.

The third way needs no failed Work and no act of the operator, but all of these:

- an answer of a `research` Work names the gap;
- that `investigate` Work, on another provider than the one that proposed the finding, shows the gap in the newest `dev` with the file and line;
- the Host's record gives a number from before the change, with the way to read it again and the value that counts as better.

After the release that carries such a change, the loop reads the number again in the same way and brings a change that did not reach the value to the Coordinator. The Coordinator, not the loop, opens the pull request that takes the change back. That pull request is outside this grant and its limits and counts, and is merged only on the operator's answer, because it also takes back the change's test.

The fourth way is for a fault in System's own code that running the code shows. It needs no failed Work, no act of the operator and no number. Once a day one Worker reads a part of the repository for faults. A second Worker runs each fault at the pinned commit and keeps only those that hold: a fault qualifies only when that Worker saw it happen, and one it only read stays for a Coordinator. The second Worker sees only that the fault happens: no `investigate` Work compares it with other findings or recorded decisions. It writes the Task, which says what was seen when the fault was run and whose first criterion is a test that fails before the change. A program outside the Host submits that Task as an ordinary `development` Work, not as the Host's one run, and that Work opens the draft pull request and has it reviewed and repaired by itself.

The program submits at most 2 such Works a day, and at most 3 of them are not yet merged or closed; one that ends without a pull request holds no place and counts as dropped. It never submits the same fault twice; only a Coordinator may. No change of this way writes a file that another open pull request or another running Work of this way changes. After two dropped in a row it submits no new one until the operator answers, and one switch turns it off. It marks no pull request ready, merges none and closes none: a Coordinator reads each draft. A pull request whose finished change touches anything under "Never under the grant" waits for the operator's answer before it is merged, also where the merge rule would not ask. Every other one follows the merge rule from the first. Each has an independent review, whatever its size, and the bug-fix limit of "Start and review" holds.

**The change.** It starts with a test that fails for the named cause; without such a test it stops.

**Limits.** At most 3 pull requests open at once, each with at most 2 repairs after a review. A large change may be made in parts that are each useful: the check may write the Task of the first part and say what is left.

**Shared files.** No change of the loop writes a file that another open pull request changes: it waits until that one is merged or closed. Before the change is made it waits for every open pull request that shares a file with it. Once its own is open it waits only for those with a lower number, which were opened before it, so that two never wait for each other.

**Never under the grant,** but asked as before: logins or credentials, permissions, CI, the Check and the code that runs or contains it, a new dependency, a raised dependency version, an install script, a test deleted, skipped, loosened or isolated, a release, a step on the installed Host, the Host's settings, decision records, the merge rule and these limits.

**Stopped.** A finding can be stopped at any step, a broken limit included. As part of the grant, except in the fourth way, every stop after the loop itself has opened a pull request for the finding must close that pull request and delete its branch; one closed this way counts as dropped under "Stop". For a run that the Host stopped, whoever started it does this: the Host closes no pull request. A change that touches what is never under the grant is asked as before, so its finding goes to `propose` with the reason. A finding stopped for any other reason goes back to `waiting` with the reason and is taken again only on a new failure.

**Pull request.** It says that System opened it. Except in the fourth way, whose pull request has the body of an ordinary Work's, made from its Task, it names the finding, the test and the finding's evidence: the failed Work or Works, or the recorded act, or the two Works and the number of the third way. Except in the fourth way, the first 10 wait for the operator's answer; after them the merge rule of the [orchestration skill](../../.agents/skills/orchestration/SKILL.md#6-merge) holds. The grant covers no release.

**Stop.** After two pull requests in a row are dropped, the loop opens no new one until the operator answers; whoever starts a run holds to this, because the Host does not count it. One switch turns all of the program off, and the Host carries a run only while the operator has that on in its settings.

**Start and review.** The loop may start once this decision is in `dev`. While `dev` takes only bug fixes before a release candidate, what the loop opens stays a draft and is not merged, also after its first 10 pull requests. After its first 10 pull requests it stays only if at least 7 were merged, at most 1 had the wrong cause and the operator needed under 5 minutes a day.

## Consequences

A Schedule's trouble leaves the Host serving and other Schedules firing. The [findings loop](#the-findings-loop) can put a draft pull request before the operator that nobody asked for, so it is bounded, can be turned off and has to earn its place.

## Changes

- 2026-12-27: the operator decided a fourth way for the findings loop, because running the code already shows that such a fault is real: its fix may be written and a draft pull request opened before asking, at most 2 a day and 3 not yet merged or closed, without the wait of the first 10 pull requests, by the merge rule, except that each has an independent review and one that touches what is never under the grant waits for the operator.
- 2026-12-25: a website turn on another machine is excepted from keeping the slot until the earlier Attempt is known to have stopped, as [ADR-0004](ADR-0004-authorization-and-isolation.md#placement-and-portability) says.
- 2026-12-24: the operator decided that the findings loop has no limit on the size of a change nor on the number of new changes a day, because its first run was stopped for a change that needed more lines than the limit gave; that a file which another open pull request changes makes a run wait instead of ending it; and that one failed Work is enough evidence when the check shows the gap in the code with its file and line. At most three open at once, two repairs and all that is never under the grant stay.
- 2026-12-24: the operator decided that the Host carries a finding through its check, change, review and repairs as one run, which the loop's program or a Coordinator starts, because a program outside the Host waited up to three hours between two steps and nobody saw them as one thing; the grant, limits, exclusions and stops stay, and the Host still chooses no finding.
- 2026-12-24: the operator accepted this record.
- 2026-12-23: the operator decided the third way for a finding to qualify, because an improvement that no failure announced could never qualify; and that the loop may start once this decision is in `dev`, so that what it learns is used sooner.
- 2026-12-22: the operator decided that the findings loop may start a Work and have a draft pull request opened before asking, within fixed limits, as the one grant beside the rule that a proposal carries no authority.
- 2026-12-21: the operator decided that the Host fires Schedules declared in its settings, catches up once and asks a failed Question once more, without a planner, queue or ledger.
