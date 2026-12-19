---
type: operations
status: draft
summary: Submit and reopen Work by ID, find its evidence, and handle holds without retrying blindly.
decided-by: [ADR-0009]
related: [governance/documentation]
---

# Use System through a caller

Claude Projects or another MCP client may organize conversations and handoffs.
System owns the durable Work. A new thread should need the repository and Work
ID, not a transcript or the previous operator's credentials.

## Submit once

1. Identify the repository, intent, scope and observable success criteria. Name
   what may be changed or published before execution. Use read-only verification
   when checking an existing candidate; it is separate from approval and merge.
2. Review the approved repository policy and supported Workflow, then submit.
   The Work pins the subject, effective policy and criteria. A local preflight
   is feedback, not the recorded Verdict.
3. Keep the Work ID and admission receipt. If the call drops before the response,
   resolve the original request or look up the existing Work before resubmitting.

## Reopen and decide

| What the record says | What to do |
|---|---|
| Running or waiting | Distinguish an active Attempt from waiting for resources. Detaching or reconnecting does not cancel Work. |
| Held | Identify the missing evidence or authorized decision, who can supply it and what exact subject it concerns. A hold is not a pass. |
| Terminal | Read current result Artifacts and the Verdict for the exact subject and criteria. Name missing evidence. A result with no Verdict, such as any result a Verifier would judge while `verifiers` is disabled in the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase), is shown as unverified and accepted by hand, never as a pass. A successful run alone is not a merge or proof that an Item is done. |
| Cannot reach the same Host | Say **not connected**. Do not infer state from a previous chat or start a new Work to recover the old one. |

Handoff: give the next caller the repository, Work ID, last observed event
sequence and current Artifact/Verdict references when known. An earlier pass
does not establish the verdict on another subject or policy. A refreshed caller
must inspect current state. A handoff does not transfer authorization.

## Client compatibility

Prefer standard MCP SDK operations. Discover Tools and Resources at connection
time. Optional Tasks, subscriptions and elicitation must be measured per client
version and session kind; a declared capability does not prove a usable prompt.
When Task or Resource support is absent, prefer supported read Tools backed by
the same Work record. Neither tool discovery nor a client label grants authority
to approve, change credentials or publish. Record unavailable and untested
surfaces explicitly rather than reporting them as equivalent.
