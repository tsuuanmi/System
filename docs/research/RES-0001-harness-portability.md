---
id: RES-0001
type: research
status: active
summary: "Evaluate how an operator reopens Work and finds the next authorized decision."
related: [ADR-0008, architecture/component-boundaries, RES-0008, RES-0009]
---

# Harness Portability and Operator Attention

## Question

What can System learn from agent harnesses without borrowing their conversation state, authorization or execution model?

## Approach

Start with the operator's task: reopen the right Work, see what is waiting and who can act, and reach its exact Artifact and Verdict. Conversation continuity, process status and a verified outcome answer different questions. A lost process is uncertain until reconciled; a failed status read is not permission to repeat a write.

Use [T3 Code](RES-0008-t3-code.md) and [Orca](RES-0009-orca.md) to select a narrow trial. Prefer a fixture or adaptation of an existing interface over a new daemon, package or store. Inspect licenses and scope at exact revisions before reusing source.

## Evaluation

Compare a read-only exception summary with a minimal status response on the same authorized fixtures. Include Work ID, hold reason, decision owner, evidence and freshness. Test stale data, duplicate holds, a changed candidate and unknown termination. Compare time to decision, actions per verified Work, missed holds and wrong actions. Do not adopt if it weakens authorization or increases wrong actions.
