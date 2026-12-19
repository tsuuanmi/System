# System glossary

Use ordinary engineering language in prose. Keep the exact System term when referring to a specific record or role. These definitions describe the target design, not a shipped API or schema.

| Term | Meaning |
| --- | --- |
| Intent | The goal and reason for delegating it, including the desired outcome and relevant limits. |
| Outcome | The state the operator wants. A successful run can support it without proving it. |
| Item | A planned unit of work; it can lead to more than one Task. |
| Claim | A durable reservation for an Item within the allowed concurrency rules; not authority to publish. |
| Task | The pinned execution request: instructions, relevant context and any acceptance requirements. |
| Workflow | A versioned configuration of steps, dependencies and checks. A Task need not be split into multiple steps. |
| Project | An approved workspace under a name, with its Check and its Memory. |
| Memory | Facts about a Project that stay true and are not in its repository; the Host gives them to every Worker. |
| Work | One durable run of a Task. A retry can create another Attempt without replacing the Work. |
| Attempt | One execution of a step by a Worker or Verifier. |
| Artifact | A stored, immutable input, output or evidence record, with provenance. It is not a permission or a verdict. |
| Check | A command a repository defines that a change must pass before it is merged, such as a build or a test run. |
| Preflight | Feedback from a check run during an Attempt. It does not replace evidence on the integration candidate. |
| Gate | Policy that prevents a protected transition until its required evidence or Approval exists. |
| Guardrail | A bound on behavior, such as a protective check or enforced permission. Record which one missed a defect rather than treating it as an operator Approval. |
| Verifier | A component that evaluates an Artifact against stated criteria. Judging a report's citations is one example; a Verifier is not a Check. |
| Verdict | The recorded result of a Check or a Verifier for the exact subject, criteria and version. A Check Verdict covers its Check only; a result without an applicable Verdict is unverified, not passed. |
| Approval | An Operator's recorded decision on a pending action, bound to the exact subject it covers. |
| Effect | An authorized external change, such as publishing a result. A successful Attempt does not authorize it. |
| Operator | The person who delegates work and makes decisions reserved for human approval. |
| Caller | The client or coordinator acting on an Operator's behalf. A chat thread is not the Work record. |
| Host | The System service responsible for durable Work, policy and evidence. Distinct from the machine it runs on. |
| Worker | An eligible executor; it may use an account, model, deterministic tool or runtime. |
| Runtime | The tool that executes an Attempt, such as a coding-agent CLI or a browser session. |
| Quota reading | What a Provider says of how much of an Account's limits is used, window by window, and when each resets. It is observed at a time and goes stale. |
| Headroom | How much of an Account's quota is left: what the fullest window of its Quota reading leaves. A step goes to the Account with the most. |
| Machine | A computer that supplies execution resources to Workers. |
| Release | One commit of the release branch, installed in a Host home. A Host runs one release at a time; an update moves it to another one and back. |
| Account | A configured identity with its own access and service limits. Credentials are not Work artifacts. |
| Tier | How strong a model a step asks for: economy, standard or frontier. Each Account maps the tiers it offers to its own models. |
| Sandbox | The boundary that isolates an Attempt from the rest of the Machine it runs on. |
| Component | A logical responsibility with an owning contract; not a folder, package or process. |
| Composition | The selected implementations and wiring for one running instance. The composition root establishes that wiring. |
| Package | A unit of build, dependencies or distribution; it can contain multiple components, contracts or plugin entries. |
| Plugin | A selectable implementation at a supported extension port with a declared lifecycle; loading it does not grant authority. |
| Profile | The configuration that lists a Host's Plugins and says which are enabled. |
| Development phase | The bootstrap period when one scoped Check gates integration and the general Verifiers and dedicated Sandbox plugin are inactive. Execution still requires qualified containment for the proposed Work. See the Profile milestones in Component Boundaries. |
| Capability | What an executor can do. Distinct from permission to do it and evidence that it can meet this task's acceptance criteria. |

See [Component Boundaries](docs/architecture/component-boundaries.md) for placement, activation rules and the Development phase.
