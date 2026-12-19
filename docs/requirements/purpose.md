---
type: requirement
status: active
related: [architecture/control-plane, requirements/stability]
---

# Product charter

**Work persists. Workers change. Humans govern.** Give System a bounded
outcome, agree on what would prove it, and step away. Return to the same
Work, its result and the evidence for it, without reconstructing state from
agent chats. That is System's proposed advantage, not a claim already
demonstrated by this repository.

## One product, three kinds of outcome

| Direction | What must be proved |
|---|---|
| Engineering | A system, integration, pipeline or workflow operates correctly under the intended reliability, data and operational constraints. |
| Development | An application, service, tool or change meets the requested software behavior on the exact version delivered. |
| Scientific Research | A scoped claim or analysis is traceable and reproducible, with counterevidence, limitations and uncertainty stated. A citation check alone does not establish the claim. |

These directions share one Work controller and evidence model. Classify the
outcome by what must be proved, not what tools were used. The same Intent
may involve multiple directions. The predecessor documented **develop**
and **research** workflows; **engineering** was a proposed configuration,
not a third engine or a validated release scope. This repository is
documentation-only at bootstrap.

## Product commitments

- **Continuity.** A replacement client or eligible Worker can open the
  original Work and inspect its recorded inputs, Artifacts, Verdicts and
  unresolved decisions. Reconnect by ID, not by resubmitting. Private model
  context and unrecorded partial outputs are not recoverable by default.
- **Exact evidence.** Worker completion is not acceptance. Bind verification
  to the exact Artifact and criteria; mark changed subjects' old proof
  stale. A report can be delivered without the requested claim being proved.
- **Bounded delegation.** Routine authorized work may proceed without
  prompts at every step. Escalate a material scope change, insufficient
  evidence, an uncertain effect, or a decision outside delegated
  authority. Never treat idle resources as permission.
- **Replaceability.** Build less. Reuse more. Verify outcomes. Stay
  replaceable. Qualify the best authorized, whole-task path before
  decomposing it. Model capability declarations establish eligibility,
  not competence. Keep the Work and evidence independent of client,
  provider, Account and machine. Support is qualified per combination.
- **Low operator attention.** On return, show the deliverable first, then
  the exact Work/Artifact/Verdict, what remains unknown, why it is waiting,
  and the next decision or responsible party, if any.

A caller such as Claude Projects can supply conversation, threads and
coordination through standard MCP. System does not need to own a new UI,
chat memory, model, plugin framework or multi-agent planner to deliver its
promise. The initial trust model is one operator, not shared tenancy.
[Architecture](../architecture/control-plane.md) owns the boundary between
caller, Work and execution.

## How to tell if it works

Compare **verified outcomes per operator act** against the best existing
path. The predecessor's concrete Development measure was verified Items
merged per recorded operator act, not total Work completions or messages.
Keep the denominators, record intervention time, repeat failures, escaped
defects, recovery fidelity, latency and total cost, and report unavailable
observations as unknown, not zero. Never relabel an unrecorded chat decision
as an operator approval. [Stable qualification](stability.md) defines the
separate evidence needed to label a release.

## Future direction, not admission authority

A versioned Intent and plan can connect milestones to Work and evidence.
Keep the plan/dependency view, execution DAG and evidence links distinct;
a completed DAG is not proof of the Intent. Neither a cross-project graph
nor an Intent-wide verifier is a bootstrap requirement.

An authorized caller could periodically read the active Intent and exact
prior evidence, rule out repeated or rejected leads, and propose one useful
next question with an evidence gap, a disconfirming check and a cost/stop
condition. **No worthwhile action** is a valid result. Test that idea first
on a bounded read-only engineering question using approved CI metadata:
compare it with normal review on pinned inputs and equal budgets, recording
accepted findings, rejected leads and operator time. No proposal widens
scope, changes priorities, admits Work or publishes effects on its own.

Historical sources: [charter](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/requirements/purpose.md) and
[draft vision](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/requirements/vision.md).
