# System glossary

Use ordinary engineering language in prose. Keep the exact System term when referring to a specific record or role. These definitions describe the target design, not a shipped API or schema.

| Term | Meaning |
| --- | --- |
| Intent | The goal and reason for delegating it, including the desired outcome and relevant limits. |
| Outcome | The state the operator wants. A successful run can support it without proving it. |
| Item | A planned unit of work; it can lead to more than one Task. |
| Task | The pinned execution request: instructions, relevant context and any acceptance requirements. |
| Workflow | A versioned configuration of steps, dependencies and checks. A Task need not be split into multiple steps. |
| Work | One durable run of a Task. A retry can create another Attempt without replacing the Work. |
| Attempt | One execution of a step by a Worker or Verifier. |
| Artifact | A stored, immutable input, output or evidence record, with provenance. It is not a permission or a verdict. |
| Verifier | A check that evaluates a subject against specified criteria. |
| Verdict | A Verifier's result for the exact subject, criteria and check version. |
| Effect | An authorized external change, such as publishing a result. A successful Attempt does not authorize it. |
| Operator | The person who delegates work and makes decisions reserved for human approval. |
| Caller | The client or coordinator acting on an Operator's behalf. A chat thread is not the Work record. |
| Host | The System service responsible for durable Work, policy and evidence. Distinct from the machine it runs on. |
| Worker | An eligible executor; it may use an account, model, deterministic tool or runtime. |
| Account | A configured identity with its own access and service limits. Credentials are not Work artifacts. |
| Component | A logical responsibility with an owning contract; not a folder, package or process. |
| Composition | The selected implementations and wiring for one running instance. The composition root establishes that wiring. |
| Package | A unit of build, dependencies or distribution; it can contain multiple components, contracts or plugin entries. |
| Plugin | A selectable implementation at a supported extension port with a declared lifecycle; loading it does not grant authority. |
| Capability | What an executor can do. Distinct from permission to do it and evidence that it can meet this task's acceptance criteria. |

See [Component Boundaries](docs/architecture/component-boundaries.md) for placement and activation rules.
