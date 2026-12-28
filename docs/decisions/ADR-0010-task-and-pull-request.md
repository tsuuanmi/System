---
id: ADR-0010
status: accepted
date: 2026-12-26
summary: "The Task is the unit of work: a structured request the Host checks. A Work that changed a repository has one pull request: its record, the place it is reviewed and what is merged."
related: ["[[docs/requirements/philosophy]]", "[[docs/operations/work-and-clients]]", "[[docs/decisions/ADR-0002-pin-work-and-evidence]]", "[[docs/decisions/ADR-0003-host-and-caller]]", "[[docs/decisions/ADR-0005-verified-integration-and-release]]", "[[docs/decisions/ADR-0009-development-phase]]"]
---

# Make the Task the unit of work and its pull request the record

## Context

Building System did not need a planning layer of Items between the Plan and a Work.
Missing instead were a Task the Host can check, and a record of a Work
that another session or a reviewer can read and comment on. Git and GitHub already give
such a record, with review, required checks and control of the merge.

## Decision

### The Task

- **A Task exists only as the pinned request of a Work**
  ([ADR-0002](ADR-0002-pin-work-and-evidence.md)), and never changes: a changed intent
  is a new Task and a new Work. There is no Item and no Claim, and the Host stores no
  plan: what was not submitted is in the [Plan](../../PLAN.md) and in a Coordinator's
  notes. Their work list, `TODO.yml`, stays a file: the Host changes it only on a
  Coordinator's call (`todo.add`, `todo.change`) and keeps no copy of it, people may edit
  it by hand, and the state of an item is derived at each call and never written.
- **One Task carries a whole step of the Plan** unless there is one of the reasons the
  [Philosophy](../requirements/philosophy.md#whole-tasks-first) names. A further Task
  comes from what a review or a real run found.
- **A Task is an object that fits the schema its Workflow declares.** A field is either
  data the Host reads or prose a Worker reads.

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

- **The Host refuses a Task that does not fit**, when it is submitted, and names the
  path of what is missing or wrong, such as `acceptance[1].id`. It checks the form of the
  fields, not what they say.
- **A Worker reports every acceptance criterion**: its `id`, one of `met`, `unmet`,
  `blocked` and `check`, and its evidence, which is never empty and for `met` names something a
  reader can open: a test, a file and line, a command with its output. The step is done
  only when every criterion is `met` or `check`; otherwise it is blocked and the Work names
  the IDs that are `unmet` or `blocked`.
  A report is the Worker's statement, not a Verdict: whether it is true is for the Check
  and for review.
- **`check` leaves a criterion to the Check.** It means that the change is complete for it as
  far as the Worker could see, and that only what the Check runs is left: the criterion asks that the
  Check passes, or names a test that fails without the change too, or only because of the Worker's sandbox. The Check's Verdict
  answers it, never the Worker, and it is shown as that and never as met. Nothing verifies that the
  Check runs a test the criterion names. It is not for a test that the
  Worker could have run and did not. Without it, an honest Worker ended a Work whose change was whole.

### The pull request

- **A Work has a pull request exactly when it has a candidate that passed its Check.**
  The Host pushes the candidate as a branch and opens a draft pull request to the
  integration branch the workspace names in `pullRequest: { remote, base }`; without
  that setting the result stays a local branch and the Work says why. The title is the
  Task's. The body says first what changes, whether each criterion is met as the Worker
  reported it, and the Check's Verdict; the rest stands folded below. The Worker's words
  are inert fenced text. The Host uses the operator's GitHub identity until System has
  one of its own. A Worker never pushes.
- **A replay has none.** It runs a recorded Task again on its base commit, is never
  published and is counted apart in the report.
- **A Work without such a candidate has none**: one that failed before it had one, or whose Workflow
  changes no repository. Its record is in the Host. A report worth keeping is submitted
  as a Work that adds it to the repository.
- **A `review` Work reads the pull request of a recorded Work** at the head the Host
  pinned, on a login that wrote none of it. It reads, and runs only what one named doubt or
  the rule that matters most needs: development is test first, so the writer shows that a
  test can fail, and the Host runs the Check.
- **One comment of the Host says what the reviews found.** It names each review and each
  repair of the pull request and says whether the newest head is clean. The Host makes it
  anew from its records and changes no comment but its own.
- **A research round is one pull request, opened by a Coordinator, that many research
  Works report to.** A `research` Task may name its `round`, the number of that pull
  request. When such a Work succeeds, the Host posts its stored result there as one
  comment, with the Work and Artifact IDs. The pull request is read for its findings and
  is not merged for them.
- **A Task holds nothing that may not be published.** The pull request shows the whole
  Task, and the repository may be public. The Memory of a Project is never put in one.
- **A repair is a Task that names the Work it repairs, or a step of that Work.** It starts from the head of that
  Work's pull request, and its candidate is added there as one more commit.
- **There is no milestone branch.** One Work is one pull request to `dev`, merged by
  squash. A merge does not make `dev` releasable: a release takes a commit whose Check
  passed ([ADR-0005](ADR-0005-verified-integration-and-release.md#release-in-the-development-phase)).

### Review and merge

- **The text of a `review` Work lives in the Host, and what a session reviews itself is
  written on the pull request.** A session reviews with
  a comment review: every session acts under the operator's GitHub account, and
  GitHub lets no account approve its own pull request. A comment an agent writes
  begins with a line that names its role and its model, so a comment without that
  line is the operator's. A Coordinator posts there what it
  proved itself. A review is about the head it read: a commit added later has not been
  reviewed, except a merge of `dev` that the
  [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) names. The
  reviewer, not the Coordinator, says whether a fault is older than the change and not
  made worse by it. The Host acts on no comment; it
  only looks for its own.
- **A Coordinator merges, or the merge program what needs no question, or a command on
  the Operator's Approval; the Host never does.** The
  [merge program](../../packages/merge/README.md) merges only a pull request that
  is marked ready and that the gate answers `merge` for. The [command of `ui`](../../packages/ui/README.md#merge-what-the-operator-approved)
  merges only the head the Operator approved, after it has read the pull request,
  the [gate's](../../packages/gate/README.md) answer and the run of `check` on `dev`
  again. Of what the gate misses it passes over one thing, that `check` tested the join
  with an older `dev`: the Operator accepts that two pull requests that are each green can
  break `dev` together. The
  [dashboard's button](../../packages/ui/README.md#approve-a-merge-on-the-page)
  calls it. GitHub protects `dev`: the
  check named `check` must pass, every conversation must be resolved, and the rule
  holds for administrators too. So an open comment of any reader holds the merge.
  CI tests the join with `dev`, not the Coordinator.
- **Three records stay distinct.** The Check Verdict is the Host's evidence for
  the exact candidate. The required check is GitHub's gate on the merge. The merge,
  also by the merge program, is the Coordinator's acceptance on the operator's behalf, or
  through the command the operator's own: a Work counts as accepted when its pull request is merged into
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
without it is a merge, through the [command](#review-and-merge) above. The merge program
takes that one step too, for a pull request marked ready. A Worker is not one: it has none of
System's MCP tools yet, and it never gets the operation that submits a Work.

## Alternatives

- **Items with versions and Claims**: a second ledger, for planning, that no Work needed.
- **A Task as Markdown under fixed headings**: easier to write, but the Host could not
  name what is missing or match a report to a requirement.
- **More fields**, such as files to read or a list of tests: each is one more place where
  a writer can be wrong.
- **A milestone branch for each step of the Plan**: it records a step, is written by hand
  and hides the Work that made each commit.
- **The Host merges once the check passed**: no moment for a reader's objection.
- **Review records in the Host**: they would rebuild what a pull request gives.

## Consequences

- Works of one repository run side by side, within the
  [Slots and limits](../../packages/work/README.md#slots-ownership-and-restart) the
  operator sets. [Publishing](../operations/work-and-clients.md#from-a-work-to-dev) runs
  after the result is stored, or between the steps of a Work that reviews its change, and
  after the end of a Work is retried only by `work.publish`. What a repair refuses
  is in the [`work` package](../../packages/work/README.md#repairs-and-publication-safety).
- A Worker runs the tests its change can affect and the typecheck before it reports. For a
  Work the whole Check runs on the Host and in CI and in no other step, unless its command
  is the only way to run the tests, because repeating it elsewhere caught nothing more.
- How `main` moves by a release is in
  [ADR-0005](ADR-0005-verified-integration-and-release.md).
- A field that writers fill with boilerplate, or a criterion whose evidence a reviewer
  cannot find from the report, is a reason to change the schema here.

## Changes

- 2026-12-26: an approval on the dashboard passes over a join tested with an older `dev` and waits for no
  run of `check` there, so that one press is enough: the Host runs releases, and each release is checked by itself.
- 2026-12-25: a program merges a ready pull request that needs no question, so that no
  session stays open to wait for CI.
- 2026-12-25: a review reads, and the writer shows that its tests went red, because running and
  breaking took about three quarters of the time of a review. What only breaking the code
  found is asked of the writer, and one aimed run stays for a doubt that reading leaves open.
- 2026-12-25: a repair can be a step of the Work it repairs, whose results are published between its steps, so that
  a change is reviewed and repaired without a Coordinator's call. Such a Work can fail and have a pull request.
- 2026-12-25: a Worker can leave a criterion to the Check, so that a finished change is not lost
  over what only the Host runs.
- 2026-12-25: a pull request has one short comment on its reviews and repairs, kept up to date,
  so that its reader sees the state of the newest head at once.
- 2026-12-24: a command of `ui` merges what the operator approved, at exactly the head they
  saw, so that an approval needs no chat with a Coordinator.
- 2026-12-23: the body of a pull request puts the result first, for its reader.
- 2026-12-23: the Host changes the work list on a Coordinator's call, so that no session needs
  to know the form of the file and two at once lose nothing.
- 2026-12-23: the whole Check is the Host's and the join with `dev` is CI's; a review after a
  repair reads the repair, once the reviews the merge rule asks for have read the change whole.
- 2026-12-20: Works of one repository run side by side, so many Tasks can progress together.
- 2026-12-20: drafts go to explicit workspace destinations with the operator's login, never by
  force, and Worker statements are inert, so model text cannot notify people or close issues.
- 2026-12-20: development Tasks may name their branch; a `review` Workflow and research rounds
  post their results on a pull request, so they are read in one place.
- 2026-12-19: first version, from the operator's decisions.
