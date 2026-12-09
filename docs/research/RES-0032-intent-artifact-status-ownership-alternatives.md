---
id: RES-0032
type: research
status: active
date: 2026-12-03
summary: Structured Intent, Item, Work and Artifact views beyond PLAN.md and STATUS.md.
related: [RES-0028, RES-0030, RES-0031, ADR-0003, ADR-0012, ADR-0020, ADR-0025]
---

# Intent, Artifacts and Status: should System still manage Items in Markdown?

**Operator feedback 2026-12-03**
(said by the operator in the review session of pull request #726;
that session's decisions are Intent `701b95cf11b4`):
development delivery is largely satisfactory;
verification is the largest suspected pain, and PLAN.md / STATUS.md may be an
inefficient long-term management interface. This is **research, not a
decision to move truth into Beads, GitHub Issues, a UI or a second database**.
The aim is to **learn graph, metadata and observability patterns**, not replace
the System ledger. The desired future relationship is developed in
[RES-0033](RES-0033-intent-to-evidence-graph-vision.md).

System baseline on dev 123741c094c1:
[PLAN](../../PLAN.md), [.system/items/](../../.system/items/),
[operator records](../../packages/work/src/operator-records.ts),
[status parser](../../packages/work/src/status-parse.ts),
[Work gate](../../packages/work/src/gate.ts),
[status derivation](../../packages/work/src/status.ts),
[Project status](../../packages/work/src/project-status.ts),
[Work events](../architecture/work-record.md),
[Artifact identities](../architecture/artifact-verification.md),
[Scheduled caller](../../packages/schedule/README.md) and
[doc governance](../governance/documentation-architecture.md).

## What is already stored where?

| Thing | Current durable home | What it means | Not to duplicate |
|---|---|---|---|
| Operator Intent | content-addressed intent@1 Artifact, with optional supersedes and settledBy | Why and desired outcome authorized by operator | Not a conversation memory or PLAN paragraph |
| Product purpose and binding decisions | Charter and accepted ADRs | Why the System exists / trusted policy | Not re-encoded in issue labels |
| Strategy, history and open-work overview | PLAN.md | Context, milestone and decisions; historical notes | Not the execution ledger |
| Item list and dependency/priority hints | STATUS.md in repository | What a caller may choose/claim; after/released, intent/workflow/branch markers | Not an accepted/verdict Work |
| Claim | DSH Work domain Claim table | Which caller holds an Item before Work starts | Cannot be simultaneously claimed in Beads and System without reconciliation |
| Task / pinned Workflow | Task Artifact and workflow-spec@1 Artifact | Instructions plus immutable execution plan | Not mutable tracker text during active Work |
| Work / Attempt / Step | DSH storage-domain Work event log | What was admitted, attempted, observed, retried and held | Not a task board status |
| Produced Artifact | DSH content-addressed Artifacts and attachment store | Exact bytes, provenance and evidence | Not a filename or a copied reviewer comment |
| Verification and Effect | Verdict Artifacts plus Work events/effect intents | What was proved, published or uncertain | Not a green checkbox or "done" label |
| Operator records | confirmation, escaped-defect, release-approval Artifacts | Human judgments, downstream defects, release authority | Not a chat message or arbitrary webhook |

The strongest current asset is that the **execution truth already lives
outside PLAN/STATUS**. Replacing PLAN/STATUS must not erase this advantage.

## Real constraints and friction to measure

- STATUS.md is plain Markdown with line-oriented Items and trailing
  machine-readable markers. Its parser supports one repository, ordered
  priority, after/released edges, optional intent prefix and Workflow.
  It validates malformed lines, duplicate IDs and dependency cycles.
- Its Item parser has a MAX_LINES limit and long Item lines may encode
  multi-paragraph requirements; line count is not a useful complexity
  budget in itself. This is a testable usability concern, not a measured
  defect assertion.
- PLAN.md stores strategic context, standing decisions, closed milestones
  and open-work notes; an unstructured file can repeat or age independently
  of actual Work events and authoritative ADRs.
- Work status is already reconstructed from durable Work events. A Markdown
  Status view can drift if text is edited to reflect a guessed state.
- Item IDs and 12-character Intent prefixes are human-friendly, but a
  separate graph/metadata model may improve provenance, reachability and
  explanation across repositories.
- Markdown is cheap, git-reviewable, offline, and editable by agents and
  humans; replacing it requires proving tangible gain over improved views.

Measure: Item parse/merge conflicts, number of status corrections, duplicated
or orphaned Items, operator time to locate a blocker, effort to revise an
Intent, unreachable or undiscovered follow-ups, stale path references and
time spent navigating long PLAN/STATUS files.

## External patterns (verified from docs, not integrated)

### Beads — structured graph as Item store

[Repository](https://github.com/gastownhall/beads),
[concept model](https://github.com/gastownhall/beads/blob/main/docs/core-concepts/index.md),
[Dolt architecture](https://github.com/gastownhall/beads/blob/main/docs/architecture/index.md).
Structured issue fields: title, description, design, acceptance_criteria,
notes, status, priority; typed dependency edges and provenance
(discovered-from), comments and events. A ready frontier + atomic claim
makes eligible work inspectable, while Dolt supports versioned history and
multi-writer sync. See deeper System mapping in
[RES-0028](RES-0028-beads-vs-system-work.md).

**Useful:** typed Item graph, readiness explanation, provenance, notes and
acceptance text. **Not enough:** issue close does not prove an exact System
Artifact against pinned criteria. If adopted, Beads would be an *Item
source* or adapter, not the Work ledger.

### Paperclip — hierarchical goals, Issues and gated review

[Repository](https://github.com/paperclipai/paperclip),
[core concepts](https://github.com/paperclipai/paperclip/blob/master/docs/start/core-concepts.md),
[task management](https://github.com/paperclipai/paperclip/blob/master/docs/guides/board-operator/managing-tasks.md),
[execution policy](https://github.com/paperclipai/paperclip/blob/master/docs/guides/execution-policy.md).
Goals/projects link to parent Issues; Issues have assignee, priority,
status, activity/history and optional enforced review/approval stages.
A Done event can be intercepted and recorded as in_review pending
another participant; decisions are traceable.

**Useful:** visual answer to "why is this Item being done?", stage-level
review and operator attention queues. **Not enough:** multiple reviewers
or stage completion cannot replace System exact-subject Verifier evidence;
agents must not gain operator authority. Paperclip's multi-organization
business hierarchy is a non-goal for System's current single operator.

### Sortie and Symphony — external tracker as caller

[Sortie](https://github.com/sortie-ai/sortie),
[Symphony](https://github.com/openai/symphony).
Both read task trackers and drive agents with controlled workspaces.
**Useful:** reconciliation, eligibility, remote tracker links, durable
dispatch receipts. **Do not copy:** another automatic admission path that
lets an untrusted issue title grant work/effect rights. The Host's accepted
ADR-0012 responsibility boundary still applies.

### Mission Control — queryable operational surfaces

[Repository](https://github.com/builderz-labs/mission-control).
Run history, task/agent ownership, spend and verification are surfaced via
the web control panel. **Useful:** operator questions answered from real
records; not a reason to duplicate existing DSH Work state in SQLite.

### Zeroshot — one run, typed graph and evidence state

[Repository](https://github.com/the-open-engine/zeroshot),
[execution contract](https://github.com/the-open-engine/zeroshot/blob/main/docs/concepts/execution.md).
Graph checkpoints, typed dataflow and review signals are a model for
*within-Work* decisions. It is not an Item planner/Intent authority.
See [RES-0029](RES-0029-typed-graph-work-execution.md).

## Data graph the operator should be able to inspect

~~~text
Intent@version --supersedes--> Intent@prior
  | authorizes / motivates
  v
Goal / Initiative (optional view)
  | contains
  v
Item A ---blocks---> Item B ---discovered-from---> Item C
  | chooses pinned Task and Workflow
  v
Work -> Step -> Attempt -> Output Artifact
  |                           |
  |                           +----> Verifier criteria + evidence -> Verdict
  |
  +----> authorized Effect intent -> observed PR / merge
  |
  +----> Outcome / operator action / escaped defect
~~~

**Important:** this is a **conceptual trace graph**, not a declaration that
all such edges, goals or Initiative objects already exist. Do not introduce
an object for every box. First derive edges from current Intent prefixes,
Task/Work/Artifact references, git state and current STATUS markers.

Questions the view must answer, without reading a conversation:

1. What Intent does this change serve, and which accepted revision?
2. Which Items exist for it, what is Ready, Blocked, Held or waiting on me?
3. Which Work/Attempt tried this Item, and what exact Artifact did it produce?
4. Which DoD criterion is unproved, and which Verifier/evidence is missing?
5. What did the external effect actually publish, and on which commit?
6. What newly discovered work is linked to an earlier failed/reviewed Work?
7. Which open Items have no Intent link, invalid dependency or stale path?
8. Which report is derived from source data, versus edited by an agent?

## Alternatives and tradeoffs

| Option | Canonical Item truth | Benefits | Costs and recommendation |
|---|---|---|---|
| A: Keep files, generate better views | STATUS.md | Minimal risk; graph/readiness/Intent trace from existing contracts | **Preferred first**: prove visibility solves friction |
| B: Store rich metadata beside existing Item line | STATUS.md plus a versioned sidecar file | Typed priorities, DoD links, discoverability with Git review | Risks two edit surfaces; justify a single parser contract |
| C: Read-only Beads/GitHub bridge | STATUS.md/System gate; external discovery only | Try graph/UI and external issue intake without migration | Require dedup, provenance and clear readonly direction |
| D: Move canonical Item store to Beads | Beads issue graph, System Claim/Work after admission | Rich dependency/multi-writer workflows | Large migration, dual claims/conflicts, security/version risk; **defer** |
| E: Use GitHub Issues as canonical Items | GitHub issues, one System adapter | Hosted UX and collaboration | Offline dependency, API limits, tracker authority; **defer** |
| F: Build a native Item database | New System Item table | Structured operations and indexes | Violates simplify-first until real evidence; do not default |

Plan does not have to be eliminated if it retains *strategy/history only*.
STATUS need not be eliminated if a generated, typed CLI view answers live
state clearly. One authoritative owner per fact is a stronger objective
than eliminating every Markdown file.

## Recommended three-stage investigation

### S0 — Observe the present, read-only

Reconstruct 10–20 representative Intent -> Item -> Work -> Artifact ->
Verdict paths using existing Host operations and repository references.
Report gaps: missing Intent, stale Item path, duplicated status, ambiguous
DoD, need for cross-repository dependency, operator effort to navigate.
Use git/Host data to check rather than assuming the source state is stale.

**Immediate low-risk target:** a command/report like "Intent view" or
"Item explain" that joins existing records with *no new write endpoint*.
Suggested output: Ready / Blocked with typed reason; Work IDs and event
freshness; latest exact-subject Verdict; unsatisfied criteria; remaining
operator action; latest PR/merge. Commands are **names for discussion,
not committed interfaces**.

### S1 — Test alternative Item graph and stable projections

Prototype an offline read-only Beads import/export converter for the same
fixture Items, with stable IDs and all relevant edges. Compare:
parsing quality, ready-frontier parity, ability to explain dependency,
discovered-from links and maintenance overhead. Keep System's gate
authoritative. No automatic Beads->Work submission and no second claim.

Build an **Intent trace coverage report** before an Intent database/UI:
for each Item, does it reference an authorized intent@1, a pinned Task and
a verifiable outcome? Do not count intentional old Items as failures
without context.

### S2 — Decide canonical store only with measured ROI

If alternatives solve a recurring pain that generated views cannot,
prepare a separate operator-reviewed ADR and data migration:
- Define one canonical Item source; stop writes to the former source.
- Migrate ID/history/dependency/Intent references without losing Work IDs.
- Snapshot existing STATUS and validate readiness/status parity.
- Reconcile claims atomically; forbid two mutable claim authorities.
- Make external source unavailability degrade safely: existing Works
  still recover; new admission is held/queued rather than guessed.
- Keep immutable Intent and Artifact storage in System; a link to a
  Bead/issue never substitutes for the exact Artifact ID.
- Provide read-only fallback and a reversible cutover/tested rollback
  for a bounded trial; account for divergence before rolling back.
- Update source-local READMEs, docs/ADRs, checks and CLI/schedule
  semantics together. A migration is **not** a docs-only PR.

## Evaluation matrix

| Failure / scenario | Must hold |
|---|---|
| STATUS edited after Work admitted | Work keeps pinned Task/Workflow and Artifact identity |
| Beads/GitHub down or rate limited | Existing Work recovery unaffected |
| Git branch merge changes Item ordering | Stable IDs and deterministic priority/readiness |
| Same Item claimed through two adapters | Never two unauthorized Works or split Claim |
| Discovered issue created by Worker | Metadata proposal, not newly granted authority |
| Intent superseded mid-Work | Existing Work preserves original pinned interpretation |
| Issue marked done but Verifier inconclusive | System Work remains unaccepted |
| Case with subject commit changed | Old verification is stale and visible |
| High-risk approval requested from outside UI | Operator-only socket remains exclusive |
| Read-only view stale after restart | Rebuild from Host/Git, no invented states |
| Markdown vs Beads disagree | One defined authority, explicit diagnostic |
| A research report has no PR | Valid outcome path to stored Artifact/Verifier |

Measure first-Work merge rate, operator touches, time to find and explain
blocked work, duplicate/abandoned Items, false-ready items, edit conflicts,
repair frequency, release integrity and new dependencies/security overhead.
The goal is **less attention per verified outcome**, not a more elaborate
board, schema or new long-term storage requirement.

## Operator decisions for a future proposal

1. Is the current bottleneck primarily **DoD/evidence adequacy** or **Item
   discovery/visibility**? Compare rather than combining untested rewrites.
2. Does Status remain a repository-owned file or become a projection of
   structured Issue/Item data? This changes caller/repository governance.
3. Are new Items created only by an operator/caller as currently, and what
   is a discoverable candidate vs an authorized Item?
4. Should PLAN keep only strategy and historical context while ADRs/Work
   events remain canonical for decisions and current execution?
5. How should Intent -> Item -> Work -> Artifact -> Verdict linkage be
   exposed without introducing a duplicate store?

**Recommendation:** prioritize the DoD/evidence investigation from
[RES-0031](RES-0031-definition-of-done-evidence-assurance.md), while
prototyping only **read-only derived views** for Intent/Item/Work/Artifact.
Keep both Work and Artifact storage intact. Do not replace PLAN/STATUS
before comparative observations demonstrate a significant improvement.
