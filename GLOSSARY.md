# System glossary

Use ordinary engineering language in prose. Keep the exact System term when referring to a specific record or role. These definitions describe the target design, not a shipped API or schema.

| Term | Meaning |
| --- | --- |
| Intent | The goal and reason for delegating it, including the desired outcome and relevant limits. |
| Outcome | The state the operator wants. A successful run can support it without proving it. |
| Accepted outcome | A Work whose pull request was merged into the integration branch, by a Coordinator, by the [merge program](packages/merge/README.md) or on the Operator's Approval. For a Work that has no pull request, acceptance stays unknown until someone records that its result was used. |
| Task | The unit of work: the request a Work carries, pinned when it is submitted. It states a goal and its Acceptance criteria, in the form its Workflow asks for. A plan that was not submitted is not a Task. |
| Acceptance criterion | One requirement of a Task, under an ID that stays the same. A Worker reports each as met, unmet, blocked or left to the Check (`check`), with its evidence. That report is the Worker's statement, not a Verdict. |
| Repair | A change that continues from the result on a pull request, to fix what a review or a run found: a step of the same `development` Work after its review, or a Task that names an earlier Work. It waits for the Account that changed the pull request last, and another Account takes it when that one [cannot, or may not be asked again](packages/work/README.md#repairs-and-publication-safety). |
| Finding | One thing a review, a run or either kind of research saw that would change something: what was seen, where, and what it would change. It is a statement, not a Verdict. An important Finding on a pull request is answered by a Repair and a new review, which a `development` Work [has by itself](packages/work/README.md#review-and-repairs-inside-a-work) up to two times, or by the operator when it is disputed; the Coordinator may set aside a minor one; a fault that the reviewer says is older than the change and not made worse by it is listed apart, does not hold the pull request and becomes work of its own; a Finding about System waits for the evidence that [admits a change](docs/requirements/philosophy.md#add-on-evidence). |
| Evolution run | One Finding carried by the Host through its check and its change, each an ordinary Work, the change with its own review and repairs, up to a pull request that waits for the Operator. A Coordinator or its program starts it. In the client contract and in its package it is called a run. |
| Insight | One claim that several Findings of a Project support together, with the one next step it asks for. |
| Replay | A recorded Task run again on its base commit, as a Work that is never published. It carries a label, and the report counts it apart by that label. |
| Workflow | A versioned configuration of steps, dependencies and checks. It says what a Task for it must hold. A Task need not be split into multiple steps. |
| Project | An approved workspace under a name, with its Check and its Memory. |
| Memory | Facts about a Project on one Host that stay true and do not belong in its repository, such as where a tool is on that machine; the Host gives them to every Worker, but for the readers of a [`diff-review`](packages/work/README.md#diff-review). What is true of the repository is written in the repository. |
| Work | One durable run of a Task. A retry can create another Attempt without replacing the Work. |
| Pull request | The record of a Work that changed a repository: where its Task and its evidence are read, where it is reviewed, and what is merged, by a Coordinator, by the merge program or on the Operator's Approval. A Work that changes no repository has none. |
| Research | Asking sources for a decision. `research` asks outside sources opened on the web; `investigate` asks the project's own repository at a pinned commit. Both return a text with evidence and Findings. |
| Line of research | Research on one proposed direction that goes on and changes with its findings and the Operator's steering, until it ends in a result that can be put to use or in a stated reason to stop. A Coordinator carries it from one Work to the next. |
| Topic | A set of Questions that serve one decision or watch one thing a Project depends on. |
| Round | The pull request a Topic's research results are posted on. |
| Schedule | A Topic's Questions, or those of several Topics, asked in order at a declared cadence, for one Project. |
| Firing | One turn of a Schedule. |
| Question | One Task file of a Schedule. |
| Attempt | One execution of a step by a Worker or Verifier. |
| Artifact | A stored, immutable input, output or evidence record, with provenance. It is not a permission or a verdict. |
| Check | A command a repository defines that a change must pass before it is merged, such as a build or a test run. |
| Preflight | Feedback from a check run during an Attempt. It does not replace evidence on the integration candidate. |
| Gate | Policy that prevents a protected transition until its required evidence or Approval exists. |
| Guardrail | A bound on behavior, such as a protective check or enforced permission. Record which one missed a defect rather than treating it as an operator Approval. |
| Case | A file of a repository that names one running system, the limits it must keep and the commands that measure it and inject faults. The `engineering` Workflow judges it. |
| Verifier | A component that evaluates an Artifact against stated criteria. Judging a report's citations is one example; a Verifier is not a Check. |
| Verdict | The recorded result of a Check or a Verifier for the exact subject, criteria and version. A Check Verdict covers its Check only; a result without an applicable Verdict is unverified, not passed. |
| Approval | An Operator's recorded decision on a pending action, bound to the exact subject it covers. |
| Effect | An authorized external change, such as publishing a result. A successful Attempt does not authorize it. |
| Operator | The person who delegates work and makes decisions reserved for human approval. |
| Operator act | A decision asked of the Operator, or a command the Operator has to type, so that a Work can go on. |
| Coordinator | Whoever acts for an Operator towards the Host: writes Tasks, submits Works, reads their results, reviews and merges. A coding-agent session, a Schedule under rules the Operator approved beforehand, or the Operator at the command line. A chat thread is not the Work record. A Coordinator outside the Host reaches it through a client, a plain word and not a term. Earlier called Caller; do not use that word for the role. |
| Host | The System service responsible for durable Work, policy and evidence. Distinct from the machine it runs on. |
| Worker | An eligible executor; it may use an account, model, deterministic tool or runtime. |
| Runtime | The tool that executes an Attempt, such as a coding-agent CLI or a browser session. |
| Quota reading | What a Provider says of how much of an Account's limits is used, window by window, and when each resets, and, where it says, which free resets of them are left. It is observed at a time and goes stale. |
| Provider | Who answers a Worker's steps, such as Google, OpenAI or DeepSeek: the part of the Worker's ref before the slash, as in `gemini-website/2`. Steps of one Work that ask for the same capability are answered by different Providers, except in a Work that reviews its change; a pool's [lanes](packages/work/README.md#lanes) prefer that. |
| Lane | One of the parallel members of a Workflow's pool, such as one report of a `research` with its citation note. Any able Account takes it, and no two lanes of a pool have the same Account. |
| Headroom | How much of an Account's quota System may still use: what the fullest window of its Quota reading leaves below the Account's quota ceiling ([routing](packages/work/README.md#routing)). |
| Slot | Room on a Host for one Attempt of a Worker to run. The `work` row sets any positive whole number of Slots, default 1; a Check takes none. |
| Machine | A computer that supplies execution resources to Workers. |
| Need | A word for what a Work needs of the Machine that runs its Attempts and its Check, such as `gpu`. The operator gives the words to Machines, and who submits a Work names needs, never a Machine ([needs](packages/work/README.md#needs-of-a-work)). |
| Release | One commit of the release branch, installed in a Host home. A Host runs one release at a time; an update moves it to another one and back. |
| Account | A configured identity with its own access and service limits. Credentials are not Work artifacts. |
| Tier | How strong a model a step asks for: economy, standard or frontier. Each Account maps the tiers it offers to its own models. |
| Sandbox | The boundary that isolates an Attempt from the rest of the Machine it runs on. |
| Component | A logical responsibility with an owning contract; not a folder, package or process. |
| Composition | The selected implementations and wiring for one running instance. The composition root establishes that wiring. |
| Package | A unit of build, dependencies or distribution; it can contain multiple components, contracts or plugin entries. |
| Plugin | A selectable implementation at a supported extension port with a declared lifecycle; loading it does not grant authority. |
| Profile | The configuration that lists a Host's Plugins and says which are enabled. |
| Development phase | The bootstrap period when one scoped Check gates integration and the first Verifier checks research quotations. Workers and Checks run only in approved workspaces that hold nothing sensitive, with the operator's own access where the sandbox, a setting, is off; isolation is proven before sensitive Work ([ADR-0009](docs/decisions/ADR-0009-development-phase.md)). See the Profile milestones in Component Boundaries. |
| Capability | What an executor can do. Distinct from permission to do it and evidence that it can meet this task's acceptance criteria. |

See [Component Boundaries](docs/architecture/component-boundaries.md) for placement, activation rules and the Development phase.
