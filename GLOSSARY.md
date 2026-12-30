# System glossary

Use ordinary language in prose, and the exact term for a record or role. The definitions describe the design, not a shipped interface.

| Term | Meaning |
| --- | --- |
| Accepted outcome | A Work whose pull request was merged into the integration branch. Without a pull request, acceptance stays unknown until someone records that the result was used. |
| Task | The unit of work: the request a Work carries, pinned when it is submitted. It states a goal and its acceptance criteria, in the form its Workflow asks for. |
| Repair | A change that continues from the result on a pull request, to fix what a review or a run found: a step of the same Work, or a Task that names an earlier one ([who takes it](packages/work/docs/repairs.md)). |
| Finding | One thing a review, a run or research saw that would change something: what was seen, where, and what it would change. It is a statement, not a Verdict. An important one on a pull request is answered by a Repair and a new review, or by the Operator. One about System waits for the evidence that [admits a change](docs/requirements/philosophy.md#add-on-evidence). |
| Replay | A recorded Task run again on its base commit, as a Work that is never published. It carries a label, and the report counts it apart by that label. |
| Workflow | A versioned configuration of steps, dependencies and checks. It says what a Task for it must hold. |
| Project | An approved workspace under a name, with its Check and its Memory; or a name with only a directory in the Host home, for [Works without a repository](packages/work/docs/submit-a-work.md#project-and-memory). |
| Memory | Facts about a Project on one Host that stay true and do not belong in its repository, such as where a tool is on that machine. The Host gives them to every Worker. |
| Work | One durable run of a Task. A retry can create another Attempt without replacing the Work. |
| Topic | A set of Questions that serve one decision or watch one thing a Project depends on. |
| Round | The pull request a Topic's research results are posted on. |
| Schedule | A Topic's Questions, or those of several Topics, asked in order at a declared cadence, for one Project. |
| Firing | One turn of a Schedule. |
| Question | One Task file of a Schedule. |
| Attempt | One execution of a step by a Worker or Verifier. |
| Artifact | A stored, immutable input, output or evidence record, with provenance. It is not a permission or a verdict. |
| Check | A command a repository defines that a change must pass before it is merged, such as a build or a test run. |
| Verifier | A component that evaluates an Artifact against stated criteria, such as a report's citations. It is not a Check. |
| Verdict | The recorded result of a Check or a Verifier for the exact subject, criteria and version. A result without one is unverified, not passed. |
| Approval | An Operator's recorded decision on a pending action, bound to the exact subject it covers. |
| Operator | The person who delegates work and makes decisions reserved for human approval. |
| Operator act | A decision asked of the Operator, or a command the Operator has to type, so that a Work can go on. |
| Coordinator | Whoever acts for an Operator towards the Host: writes Tasks, submits Works, reads their results, reviews and merges. An agent session, a Schedule under approved rules, or the Operator at the command line. It reaches the Host through a client. |
| Host | The System service responsible for durable Work, policy and evidence. Distinct from the machine it runs on. |
| Worker | An eligible executor; it may use an account, model, deterministic tool or runtime. |
| Runtime | The tool that executes an Attempt, such as a coding agent's command line. |
| Provider | Who answers a Worker's steps: the part of the Worker's ref before the slash. |
| Lane | One of the parallel members of a Workflow's pool, such as one report of a `research` ([lanes](packages/work/docs/workflows.md#lanes)). |
| Headroom | What the fullest window of an Account's quota reading leaves below the Account's ceiling ([routing](packages/work/docs/routing.md)). |
| Slot | Room on a Host for one Attempt of a Worker to run. A Check takes none. |
| Release | One commit of the release branch, installed in a Host home. A Host runs one release at a time; an update moves it to another one and back. |
| Account | A configured identity with its own access and service limits. Credentials are not Work artifacts. |
| Tier | How strong a model a step asks for: economy, standard or frontier. Each Account maps them to its own models. |
| Profile | The configuration that lists a Host's plugins and says which are enabled. |
| Development phase | The period in which one Check gates integration and some controls are off ([what is on and off](docs/architecture/development-phase.md)). |

Which package holds what: [Component boundaries](docs/architecture/component-boundaries.md).
