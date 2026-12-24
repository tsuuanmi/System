---
id: ADR-0010
type: decision
status: accepted
date: 2026-12-24
summary: "The Task is the unit of work: a structured request the Host checks when it is submitted. A Work that changed a repository has one pull request, which is its record, the place it is reviewed and what is merged. A research round is one pull request that the Host posts each research result on."
supersedes: [ADR-0007]
related: [requirements/philosophy, operations/work-and-clients, ADR-0002, ADR-0003, ADR-0005, ADR-0009]
---

# Make the Task the unit of work and its pull request the record

## Context

The design put a planning layer between the Plan and a Work: Items, with
versions, Claims and derived states ([ADR-0007](ADR-0007-version-items-and-repository-policy.md)).
Building System did not need it. The thirteen Works the Host has carried so far
each ran one Task to its end on the first Attempt, and no step of the Plan was
cut into planned parts first.

Three things were missing instead:

- A Task was free text. The Host could not say what a Task lacked before it ran,
  nor which of its requirements were left undone after.
- The result of a Work was a local branch and records in the Host home. Another
  session, or a reviewer who had no part in the Work, could neither read it nor
  comment on it.
- A milestone branch gathered several Works under one pull request, so that
  pull request was the record of a step and not of a Work, and its text was
  written by hand.

Git and GitHub already give a durable record that people and agents can read and
comment on, with review, required checks and control of the merge. System reuses
them before it builds its own.

## Decision

### The Task

- **A Task exists only as the pinned request of a Work**
  ([ADR-0002](ADR-0002-pin-work-and-evidence.md)). There is no Item and no Claim,
  and the Host stores no plan: what was not submitted is in the [Plan](../../PLAN.md)
  and in a Coordinator's notes. The work list of a Project, `TODO.yml`, is a file of
  those notes: the Host reads it, changes it only on a Coordinator's call
  (`todo.add`, `todo.change`) and keeps no copy of it. People and sessions may edit
  it by hand, and the state of an item is derived at each call and never written.
  The Task of a Work never changes. A changed
  intent is a new Task and a new Work.
- **One Task carries a whole step of the Plan** unless there is a reason. A
  further Task comes from what a review or a real run found. Cutting a step into
  Tasks beforehand needs one of the reasons the
  [Philosophy](../requirements/philosophy.md#whole-tasks-first) names.
- **A Task is an object that fits the schema its Workflow declares.** Each
  Workflow says what its Task must hold. A field is either data the Host reads
  or prose a Worker reads. It is written as a YAML file; the command line reads
  the file and MCP takes the same object.

The Task of the `development` Workflow:

| Field | Required | Holds |
| --- | --- | --- |
| `title` | yes | One line. It becomes the title of the pull request. |
| `goal` | yes | What must be true afterwards, and why. |
| `context` | no | What the Worker must know or read first. |
| `constraints` | no | A list: what must stay as it is, and what is out of scope. |
| `acceptance` | yes | A list of acceptance criteria. Each has an `id`, a short slug that is unique in the Task, and a `requirement`. |
| `repairs` | no | The ID of the Work this Task repairs. |
| `branch` | no | A purpose for the branch, following the [Host's branch rule](../../packages/work/README.md#branch-names); omitted on a repair. |

The tier, the Workflow, the repository with its ref and the Project are parameters
of the submission, not fields. No Task names a Check: the Check belongs to the
approved workspace. The Host records the version of the schema itself.

- **The Host refuses a Task that does not fit**, when it is submitted, and names
  the path of what is missing or wrong, such as `acceptance[1].id`. It checks that
  a required field is present and not empty and that the IDs are unique. It judges
  nothing else.
- **A Worker reports every acceptance criterion.** The final result of a Worker
  step holds one entry for each criterion: its `id`, one of `met`, `unmet` and
  `blocked`, and its evidence. The evidence is never empty, and for `met` it names
  something a reader can open: a test, a file and line, a command with its output.
  The step is done only when every criterion is `met`; otherwise it is blocked and
  the Work names the IDs. The Host matches IDs and judges nothing. A report is the
  Worker's statement, not a Verdict: whether it is true is for the Check and for
  review.

### The pull request

- **A Work has a pull request exactly when it has a candidate that passed its
  Check.** The Host then pushes the candidate as a branch and opens a draft pull
  request to the integration branch explicitly named by the workspace's
  `pullRequest: { remote, base }`. Both fields are required together; without
  that setting the result stays a local branch and the Work says why. The title is the Task's. The body says
  first what changes, whether each criterion is met as the Worker reported it, and
  the Check's Verdict; the rest of the Task, the Worker's evidence and the record of the Work with its cost
  stand folded below. The Worker's words are inert fenced text.
  The Host uses the operator's GitHub identity until System has one of its own.
  A Worker never pushes.
- **A replay has none.** A Work submitted with a `replay` label runs a recorded Task again on its base commit and is never published, whatever the workspace names, so it has no pull request even when its Check passed. It is counted apart in the report.
- **A Work without such a candidate has none**: a Work that failed, and a Work
  whose Workflow changes no repository, such as a `brainstorm`, a quick `research`
  or the text of a web Worker. Its record is in the Host. A report worth keeping
  is submitted as a Work that adds it to the repository. One exception, a research
  round, is next.
- **A research round is one pull request, opened by a Coordinator, that many
  research Works on one topic report to.** A `research` Task may name its `round`, the number
  of that pull request, and is then submitted with a `project` whose workspace
  names a pull request destination. When such a Work succeeds, the Host posts its
  stored result as one comment on the round's pull request, with the Work and
  Artifact IDs that lead back to the Host's store. No Worker changes a worktree,
  no Check gates a candidate, the Host opens nothing, and the pull request is read
  for its findings and is not merged for them.
- **A Task holds nothing that may not be published.** The pull request shows the
  whole Task, and the repository may be public. The Memory of a Project is never
  put in a pull request.
- **A repair is a Task that names the Work it repairs.** It starts from the head
  of that Work's pull request, and its candidate is added to the same pull request
  as one more commit.
- **There is no milestone branch.** One Work is one pull request to `dev`, merged
  by squash, and `dev` stays releasable after every merge. A step of the Plan is
  as many pull requests as it took Works.

### Review and merge

- **Review lives on the pull request and nowhere else.** Any session reviews with
  a comment review: every session acts under the operator's GitHub account, and
  GitHub lets no account approve its own pull request. A comment an agent writes
  begins with a line that names its role and its model, so a comment without that
  line is the operator's. A Coordinator posts there what it
  proved itself. A review is about the head it read: a commit added later has not been
  reviewed, except a merge of `dev` that the
  [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) names. The
  reviewer, not the Coordinator, says whether a fault is older than the change and not
  made worse by it. The Host does not read comments.
- **A Coordinator merges, or a command on the Operator's Approval; the Host never
  does.** The [command of `ui`](../../packages/ui/README.md#merge-what-the-operator-approved)
  merges only the head the Operator approved, after it has read the pull request,
  the [gate's](../../packages/gate/README.md) answer and the run of `check` on `dev`
  again. It never merges what the gate answers `not-yet`. The
  [dashboard's button](../../packages/ui/README.md#approve-a-merge-on-the-page)
  calls it. GitHub protects `dev`: the
  check named `check` must pass, every conversation must be resolved, and the rule
  holds for administrators too. So an open comment of any reader holds the merge.
  CI tests the join with `dev`, not the Coordinator.
- **Three records stay distinct.** The Check Verdict is the Host's evidence for
  the exact candidate. The required check is GitHub's gate on the merge. The merge
  is the Coordinator's acceptance on the operator's behalf, or through the command
  the operator's own: a Work counts as accepted when its pull request is merged into
  `dev`. None of them is a Verifier
  Verdict ([ADR-0009](ADR-0009-development-phase.md)).

### What is counted

Statistics come from the Work records and from GitHub, and nothing new is stored
for them: the Works accepted; the cost of each accepted pull request, repairs
included; the share of acceptance criteria met by the first Work; the repair Tasks
per pull request. A Work without a pull request is counted from its own record.

### Who acts

The role that writes Tasks, submits Works, reads their results, reviews and merges
is the Coordinator ([glossary](../../GLOSSARY.md),
[ADR-0003](ADR-0003-host-and-caller.md)). The one step the Operator can also take
without it is a merge, through the [command](#review-and-merge) above. A Worker is not one: it has none of
System's MCP tools yet, and it never gets the operation that submits a Work.

## Alternatives

- **Items with versions and Claims.** A second ledger, for planning. No Work
  needed it, the Plan and a Coordinator's notes already hold what is not yet
  submitted, and a pull request already holds what was done.
- **A Task as Markdown under fixed headings.** It is easier to write. The Host
  could then not name what is missing or match a report to a requirement, and
  every statistic would start by parsing prose.
- **More fields**: files to read first, a list of tests, criteria of completion
  apart from the behaviour asked for. Each field is one more place where a writer
  can be wrong. Two independent proposals, asked for through a `brainstorm` Work,
  both arrived at the smaller set.
- **A milestone branch for each step of the Plan.** Its pull request records a
  step, is written by hand, and hides the Work that made each commit.
- **The Host merges once the check passed.** That leaves no moment for a reader's
  objection. The merge stays a decision.
- **Review records in the Host.** They would rebuild what a pull request gives.

## Consequences

- The `work` row sets the Host's Slots and concurrent Checks with `slots` and
  `checks`, positive whole numbers defaulting to 1. An Account inherits its row's
  `maxConcurrentAttempts` (default 1), and may override it; Workers sharing a login
  share the smallest limit. Works on one repository run side by side in separate
  worktrees on pinned bases and get separate branches. Shared ref writes stay in
  the controller's lane. An unconfirmed Attempt from an earlier Host counts
  against its login and Slots, or against Checks, until confirmed stopped.

- Structured Tasks, criterion reports, publishing and repairs are implemented.
  Publishing runs after the terminal result is stored, outside the record lane,
  taking no Slot and holding no repository. Its outcomes, destination, pushed
  commit and pull request identity are durable; `work show` reads current state
  from GitHub and says unknown with the reason when GitHub does not answer.
- `work.publish` retries explicitly. It lists all pull requests of the owning
  Work's branch before pushing or opening. One open pull request to the recorded
  base is reused; a closed or merged one is reported, and duplicate heads or a
  different base stop the try. Concurrent tries for one Work share one execution.
  There is no timed retry. This cannot exclude another actor opening a pull
  request for the same branch concurrently.
- A repair refuses `ref`, an unknown Work, another repository, a repair (naming
  its owning Work instead), or a Work without an open pull request. It fetches
  and pins the remote head at admission. Its candidate uses a plain push to that
  branch; rejection after the branch moved asks for a new repair. A comment
  beginning `System Host: Work <id>` carries its Task and evidence; the Host
  looks for that marker before posting, including after a lost answer.
- Publishing the draft is the first external Effect, without Approval for the
  reasons in [ADR-0009](ADR-0009-development-phase.md). Workers never push.
- Workers run the tests their change can affect and the typecheck before reporting and
  fix failures, or report affected criteria as unmet or blocked with the failure. This
  Preflight is not the Host's exact-candidate Verdict and causes no automatic second
  Attempt. For a Work the whole Check runs on the Host and in CI and in no other step,
  unless its command is the only way to run the tests, because repeating it in the others caught nothing more.
- This supersedes the Item part of [ADR-0007](ADR-0007-version-items-and-repository-policy.md):
  Item versions, the Item schema, Claims, the derived Item states and unattended
  Item admissions. Its repository policy stands. It also replaces the milestones
  that [ADR-0005](ADR-0005-verified-integration-and-release.md) describes for the
  Development phase; how `main` moves by a release is unchanged.
- `work.submit` takes an object where it took a text, for every Workflow at once.
  There is no path for the earlier form.
- Tests cover: a refusal for each missing field, named by its
  path; a report with an unknown, a missing or a repeated ID; `met` without
  evidence; a step that is blocked when one criterion is not met; no pull request
  for a failed Check and for a Workflow that changes no repository; a repair that
  adds a commit to the same pull request; a restart or a lost reply between the
  push and the pull request that opens no second one.
- The schema is tried on real Tasks as they are written. A field that writers
  fill with boilerplate, or a criterion whose evidence a reviewer cannot find
  from the report, is a reason to change it here.

## Changes

- 2026-12-24: a command of `ui` merges a pull request that the operator approved, at exactly
  the head they saw, so that an approval needs no chat with a Coordinator. The Coordinator's
  rule for merging is unchanged, and the Host still merges nothing.
- 2026-12-23: the body of a pull request puts what changes, the criteria and the Verdict before the rest,
  which is folded, so that a reader sees the result first.
- 2026-12-23: the Host changes the work list in the notes on a Coordinator's call, so
  that no session needs to know the form of the file and two at once lose nothing. It
  stays one file and no second ledger.
- 2026-12-23: the whole Check of a candidate is the Host's and the join with `dev` is CI's;
  a Worker, a reviewer and a Coordinator run only what their step needs, and a review
  after a repair reads the repair, once the reviews the merge rule asks for have read the
  change whole.
- 2026-12-20: Configure Account concurrency, Host Slots and concurrent Checks;
  allow Works of one repository side by side while serializing shared ref writes,
  so many Tasks can progress together without releasing unconfirmed Attempts.

- 2026-12-20: Publish readable Markdown with the Task unchanged and Worker
  statements inert, so model text cannot notify people or close issues.
- 2026-12-20: development Tasks may name their branch; integration records it for publication and repairs.
- 2026-12-20: one Work, one pull request holds for a Work whose Worker changes the repository; a
  research round is one pull request, opened by a Coordinator, on which the Host posts the
  result of each of the round's research Works, so scheduled research is followed in one place and read for findings.
- 2026-12-19: first version, from the operator's decisions.
- 2026-12-20: a `review` Workflow reads the pull request of a recorded Work at the
  head the Host pinned, on a login that wrote none of it, and the Host posts its
  text as one comment that names role, Worker, model, review Work and head.
- 2026-12-20: implemented explicit workspace destinations, result-first draft
  publishing with durable retries and live GitHub state, repairs on the same
  branch with one evidence comment, and Worker Check Preflight. The Host uses
  git and gh with the operator's login, and never merges or forces a push.
- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
