---
summary: How the parts of System work together, what each owns, and the rules that hold for all of them
related: ["[[docs/architecture/component-boundaries]]", "[[docs/architecture/work-and-pull-request]]", "[[docs/architecture/authority]]", "[[docs/architecture/workers]]", "[[docs/architecture/development-phase]]"]
---
# System architecture

System owns Work, evidence, authority and recovery. A Coordinator talks with the Operator and submits Tasks. A Worker carries one out and does not decide whether its result is accepted.

```mermaid
flowchart TB
    Operator["Operator"] <-->|"Intent, decisions"| Coordinator["Coordinator<br/>in any client"]
    Coordinator -->|"Submit and read, through MCP or the command line"| API
    subgraph Host["Host"]
        API["Operations"] --> Work["Work controller"]
        Work <--> Ledger["Work ledger"]
        Work <--> Artifacts["Artifact store"]
        Schedule["Schedules"] --> Work
    end
    Work -->|"Attempt"| Workers["Workers<br/>command line, website or API"]
    Work -->|"Exact candidate"| Check["The repository's Check"]
    Work -->|"Exact text"| Verifier["Verifiers"]
    Work -->|"Candidate that passed"| PullRequest["Pull request"]
```

Which package holds which part: [Component boundaries](component-boundaries.md). What is on today: [the Development phase](development-phase.md).

## From a Task to evidence

1. A Coordinator submits a Task. The Host checks its form, its workspace and whether some Worker can take it, and refuses it or admits a Work.
2. The Work pins the Task, the commit it starts from, the resolved Workflow and the criteria. Changing a definition later changes no admitted Work.
3. The Host records each Attempt before it starts, and gives it to an Account that offers the capability.
4. The Attempt's output becomes Artifacts. The Check judges the exact candidate, and a Verifier the exact text, where the Workflow asks for one.
5. The Verdict names its subject, criteria and version. Missing evidence is no pass.
6. The Host publishes a candidate that passed as a [draft pull request](work-and-pull-request.md). Who merges it: [Review and merge](work-and-pull-request.md#review-and-merge).
7. Anyone with the Work ID reads the same record again, from any client.

## Rules that hold everywhere

- **One controller.** Only the Work controller changes the state of a Work, one change at a time, with a receipt for each command. A client that loses the Host never writes to the store itself.
- **Reattach, do not resubmit.** A lost connection cancels nothing. A finished step is not run again, and no model is called again to rebuild a record.
- **One Attempt at a time.** A step is given out again only once its earlier Attempt is known to have stopped. The two exceptions are in [Authority](authority.md#other-machines).
- **Keep what was made.** What an interrupted Attempt left is stored as unaccepted evidence. A state that cannot be read blocks the Work and is never taken for an empty one.
- **Unknown is not absent.** Before an outside effect is tried again, its state is read from the other side.
- **Identity is not authority.** An Artifact ID, a login or a worktree gives no permission ([Authority](authority.md)).
- **The Host invents no work.** It resumes what was admitted and fires the [Schedules](../../packages/schedule/README.md) that the Operator declared. What to do next is the Coordinator's, except within the grant of the [findings loop](findings-loop.md). A Coordinator may propose a follow-up, but does not widen the Intent, accept a finding or authorize an effect.

## Built on others

System is a set of plugins on an existing framework, with the official MCP SDK at the client boundary ([built on](built-on.md)). Work, evidence and authority stay its own, so that the framework can be replaced:

- Work records stay readable without the framework's session model.
- System adds no plugin framework, no discovery beyond the Profile and no agent loop.
- Before a part is replaced, compare leaving, configuring and replacing it with a working example, its license and the way out. A replacement needs a safe drain, reconciliation and a way back.
- Code taken from another project keeps its source, revision and license.
- Versions of the stack are qualified together before they are pinned, and a local patch is judged again at every upgrade ([how](dsh-and-cordis.md)).
