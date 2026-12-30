---
summary: The Operator's grant that lets a program start Work from a fault and open a draft pull request, with its limits and stops
related: ["[[docs/requirements/philosophy]]", "[[docs/architecture/work-and-pull-request]]"]
---
# The findings loop

A proposal carries no authority, with one exception: this grant. A program of the Coordinator, outside the Host, may submit a Work for a fault that was seen when the code ran, and have the Host open a **draft pull request before the Operator is asked**. It covers these Works, their check, change, review and repairs, in System's own repository, and nothing else. It covers no release.

## When a fault qualifies

A Worker ran the code at the pinned commit and saw the fault happen, **and** shows it in the newest code with the file and line.

Once a day one Worker reads a part of the repository for faults, and a second one runs each. A fault it only read stays for a Coordinator. The second writes the Task: what was seen when it ran, and as first criterion a test that fails before the change. A Task quotes only the Host's record and lines of code: no words of a web page enter it, and an outside source is named by its Work ID. The program submits it as an ordinary `development` Work.

- At most 2 such Works a day, and at most 3 not yet merged or closed. One that ends without a pull request holds no place and counts as dropped.
- The same fault is never submitted twice, except by a Coordinator.
- It writes no file that another open pull request or another running Work of the loop changes.
- It marks no pull request ready, merges none and closes none. A Coordinator reads each draft, and each has an independent review, whatever its size. So it puts [the label `hold`](../../packages/merge/docs/drafts-and-hold.md#the-label-hold) on each draft while the Work that opened it still runs, which the merge program waits for. The Coordinator takes it off once the draft was read and nothing else here holds it.
- One that touches anything [never under the grant](#never-under-the-grant) waits for the Operator, also where the merge rule would not ask.

## The change

- It starts with a test that fails for the named cause; without one it stops.
- At most 3 pull requests are open at once, each with at most 2 repairs after a review. A large change may be made in parts that are each useful.
- It waits, before the change, for every open pull request that shares a file with it. Once its own is open it waits only for those opened before it, so that two never wait for each other.
- The pull request says that System opened it.
- The [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) holds from the first pull request on.
- While the integration branch takes only bug fixes before a release candidate, everything stays a draft and is not merged.

## Never under the grant

Asked as before: logins or credentials, permissions, CI, the Check and the code that runs or contains it, a new dependency, a raised version, an install script, a test deleted, skipped, loosened or isolated, a release, a step on the installed Host, the Host's settings, the recorded decisions (`docs/architecture/` and `docs/requirements/`), the merge rule and these limits.

## When it stops

- A broken limit stops the finding.
- A finding that touches what is never under the grant goes to `propose` with the reason.
- After two dropped in a row the loop opens nothing new until the Operator answers. Whoever runs the program holds to this: the Host does not count.
- One switch turns the program off.
- After its first 10 pull requests it stays only if at least 7 were merged, at most 1 had the wrong cause, and the Operator needed under 5 minutes a day.
