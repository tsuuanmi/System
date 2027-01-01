# System glossary

| Term | Meaning |
| --- | --- |
| Accepted outcome | A Work whose pull request was merged into the integration branch. Without one, acceptance stays unknown. |
| Task | The unit of work: the request a Work carries, pinned when it is submitted. |
| Repair | A change that continues from the result on a pull request, to fix what a review or a run found: a step of the same Work, or a Task that names an earlier one ([repairs](packages/work/docs/repairs.md)). |
| Finding | One thing a review, a run or research saw that would change something: what was seen, where, and what it would change. It is no Verdict. One about System waits for the evidence that [admits a change](docs/requirements/requirements.md#add-on-evidence). |
| Replay | A recorded Task run again on its base commit, as a Work that is never published. It carries a label. |
| Workflow | A versioned configuration of steps, dependencies and checks. |
| Project | An approved workspace under a name, a repository with its Check or a folder that is only read, with its Memory; or a name with only a directory in the Host home, for [Works without a repository](packages/work/docs/submit-a-work.md#project-and-memory). |
| Memory | Facts about a Project on one Host that stay true and do not belong in its repository, such as where a tool is on that machine. |
| Work | One durable run of a Task. |
| Topic | A set of Questions that serve one decision or watch one thing a Project depends on. |
| Round, of a Topic | The Questions of a Topic that are asked together and judged once all are answered ([rounds](packages/research/docs/rounds.md)). |
| Schedule | A Topic's Questions, or those of several Topics, asked in order at a declared cadence, for one Project. |
| Firing, Question | One turn of a Schedule; one Task file of it. |
| Attempt | One execution of a step by a Worker or Verifier. |
| Artifact | A stored, immutable input, output or evidence record. Its ID gives no permission. |
| Check | A command a repository defines that a change must pass before it is merged. |
| Verifier | A component that evaluates an Artifact against stated criteria. |
| Verdict | The recorded result of a Check or a Verifier for the exact subject, criteria and version. A result without one is unverified, not passed. |
| Criterion verdict | What the reader of a change says of one acceptance criterion at the commit it read: `met`, `not-met` or `unknown`, with what it opened. It is not the Verdict of a Check and decides no merge ([its form](packages/work/docs/review.md#the-criterion-verdicts)). |
| Approval | An Operator's recorded decision on a pending action, bound to the exact subject it covers. |
| Operator | The person who delegates work and makes decisions reserved for human approval. |
| Operator act | A decision asked of the Operator, or a command the Operator has to type, so that a Work can go on. |
| Coordinator | Whoever acts for an Operator towards the Host: writes Tasks, submits Works, reads their results, reviews and merges. |
| Host | The System service responsible for durable Work, policy and evidence. |
| Worker | An eligible executor; it may use an account, model, deterministic tool or runtime. |
| Runtime | The tool that executes an Attempt, such as a coding agent's command line. |
| Provider | Who answers a Worker's steps: the part of the Worker's ref before the slash. |
| Lane | One of the parallel members of a Workflow's pool, such as one report of a `research` ([lanes](packages/work/docs/workflows.md#the-file)). |
| Headroom | What the fullest window of an Account's quota reading leaves below the Account's ceiling ([routing](packages/work/docs/routing.md)). |
| Slot | Room on a Host for one Attempt of a Worker to run. A Check takes none. |
| Release | One commit of the release branch, installed in a Host home. |
| Account | A configured identity with its own access and service limits. |
| Tier | How strong a model a step asks for: economy, standard or frontier. Each Account maps them to its own models. |
| Profile | The configuration that lists a Host's plugins and says which are enabled. |
| Development phase | The period in which one Check gates integration and some controls are off ([what is on and off](docs/architecture/development-phase.md)). |
