---
summary: How to go on with a Work from its record, in a new session or after a handover
related: ["[[docs/operations/submit-and-follow]]", "[[docs/operations/after-a-failure]]", "[[docs/operations/after-a-host-stop]]", "[[docs/operations/coordinator-notes]]"]
---
# Reopen a Work

You need the repository and the Work ID, not a transcript or the previous operator's credentials. Run `system work show --work <id>` (MCP: `work_show`).

| What the record says | What to do |
| --- | --- |
| Running or waiting | Tell an active Attempt from waiting for resources, and follow this same ID. Detaching or reconnecting does not cancel a Work; [`work cancel`](cancel-a-work.md) does. Do not submit the Task again while it runs, also [after a Host stop](after-a-host-stop.md) |
| `succeeded` | Read the exact Artifact and any applicable Verdict, then [prove the result](work-and-clients.md#prove-the-result) |
| `failed` | [Find the cause](after-a-failure.md) |
| `cancelled` | [What ends and what stays](cancel-a-work.md). Submit it again only when it is wanted after all |
| The same Host cannot be reached | Say **not connected**. Do not infer state from a previous chat or start a new Work to recover the old one |

In the [Development phase](../architecture/development-phase.md), a Check Verdict covers only the candidate it exercised. Without a Verifier Verdict, show the wider result as unverified and record any manual acceptance separately. A successful run alone is not a merge.

## Hand over

- Give the next Coordinator the repository, the Work ID, the last observed event sequence and the current Artifact and Verdict references when known.
- Tell the operator what changed for them and what needs their decision, each decision once, with your recommendation.

## Take over

- Inspect the current state. An earlier pass does not establish the Verdict on another commit or Check.
- A handover does not by itself transfer authorization: only a [recorded answer](work-and-clients.md#record-an-operators-answer) holds for the next Coordinator, for its subject alone.
- A takeover is complete when you can name each Work in flight, each pull request and what it waits for.
