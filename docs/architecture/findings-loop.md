---
summary: The Operator's grant that lets a program start Work from a finding and open a draft pull request, with its limits and stops
related: ["[[packages/evolution/README]]", "[[packages/research/README]]", "[[docs/requirements/philosophy]]", "[[docs/operations/give-an-account-work]]"]
---
# The findings loop

A proposal carries no authority, with one exception: this grant. The Coordinator's program for the findings lists, outside the Host, may write a Task from a finding, start its Work and have the Host open a **draft pull request before the Operator is asked**. It covers these Works, their check, change, review and repairs, in System's own repository, and nothing else. It covers no release.

The Host can carry such a finding as [one run](../../packages/evolution/README.md), within the same limits, while the Operator has that row on. It chooses no finding and starts nothing by itself.

## When a finding qualifies

The check shows the gap in the newest code with the file and line, **and** one of these holds:

| Way | Evidence |
| --- | --- |
| 1 | At least one failed Work in the Host's record |
| 2 | A recorded act the Operator had to do by hand |
| 3 | A `research` Work names the gap, **and** the Host's record gives a number from before the change, how to read it again and the value that counts as better |
| 4 | A Worker ran the code at the pinned commit and saw the fault happen |

In ways 1 to 3 an `investigate` Work, on another provider than the one that proposed the finding, compares it with the newest code, the other findings, the open pull requests and the recorded decisions, and writes the Task. A Task quotes only the Host's record and lines of code: no words of a web page enter it, and an outside source is named by its Work ID.

After the release that carries a change of way 3, the loop reads the number again. When it did not reach the value, the Coordinator, not the loop, opens the pull request that takes the change back. That one is outside this grant and merges only on the Operator's answer.

### The fourth way

Once a day one Worker reads a part of the repository for faults, and a second one runs each. A fault it only read stays for a Coordinator. The second writes the Task: what was seen when it ran, and as first criterion a test that fails before the change. A program outside the Host submits it as an ordinary `development` Work.

- At most 2 such Works a day, and at most 3 not yet merged or closed. One that ends without a pull request holds no place and counts as dropped.
- The same fault is never submitted twice, except by a Coordinator.
- It writes no file that another open pull request or another running Work of this way changes.
- It marks no pull request ready, merges none and closes none. A Coordinator reads each draft, and each has an independent review, whatever its size.
- One that touches anything [never under the grant](#never-under-the-grant) waits for the Operator, also where the merge rule would not ask.

## The change

- It starts with a test that fails for the named cause; without one it stops.
- At most 3 pull requests are open at once, each with at most 2 repairs after a review. A large change may be made in parts that are each useful.
- It waits, before the change, for every open pull request that shares a file with it. Once its own is open it waits only for those opened before it, so that two never wait for each other.
- The pull request says that System opened it. In ways 1 to 3 it names the finding, the test and the evidence.
- In ways 1 to 3 the first 10 wait for the Operator's answer; after them, and in way 4 from the start, the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) holds.
- While the integration branch takes only bug fixes before a release candidate, everything stays a draft and is not merged.

## Never under the grant

Asked as before: logins or credentials, permissions, CI, the Check and the code that runs or contains it, a new dependency, a raised version, an install script, a test deleted, skipped, loosened or isolated, a release, a step on the installed Host, the Host's settings, the recorded decisions (`docs/architecture/` and `docs/requirements/`), the merge rule and these limits.

## When it stops

- A broken limit stops the finding. In ways 1 to 3, after every stop, a broken limit or not, whoever started the finding closes the pull request that the loop opened for it and deletes its branch; the Host closes none. That counts as dropped.
- A finding that touches what is never under the grant goes to `propose` with the reason. In ways 1 to 3 any other goes back to `waiting` and is taken again only on a new failure.
- After two dropped in a row the loop opens nothing new until the Operator answers. Whoever starts a run holds to this: the Host does not count.
- One switch turns the program off, and another the Host's row.
- After its first 10 pull requests it stays only if at least 7 were merged, at most 1 had the wrong cause, and the Operator needed under 5 minutes a day.
