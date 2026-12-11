---
id: RES-0049
type: research
status: active
date: 2026-12-12
summary: How twelve durable orchestrators decide a run-time fan-out width, pass results to the join and tolerate failed branches, and three designs for System ranked (keep Items as the unit and add a join manifest, a tolerated-failure count and a width bound).
related: [RES-0029, RES-0048, ADR-0002, ADR-0042]
---

# Dynamic fan-out and result handoff in durable orchestrators, and what fits System

**Research as of 2026-12-12; evidence for a decision, not the decision.** Written by one research agent of the overnight review ([RES-0048](RES-0048-overnight-plugin-review-20261212.md)) from the pages it names; it ran none of the external systems. Code Anchors are of `dev` at `be185aa4`.

Date of all web reads: 2026-12-12. "Upstream documents" means I read their description; I ran none of these systems.
"Unknown" means the page I read did not say. Pages that did not answer are named under Gaps.

## 1. What System does today (read from the source)

- Static graph, capped. `packages/work/src/workflow.ts:22`: `const MAX_STEPS = 32`. Line 562: ``throw new WorkflowError([`with its Sub-workflows the workflow has ${steps.length} steps; at most ${MAX_STEPS}`])``.
- Sub-workflows are joined at admission, so width is fixed before any Worker runs. `workflow.ts:20`: `/** How many levels of Sub-workflows a Workflow may use. */ const MAX_DEPTH = 3`. ADR-0002 amendment: "A step `uses: <workflow file>` ... is expanded by the Workflow compiler when the Work is admitted ... and the expanded spec is pinned as any other."
- Dynamic growth is deferred. ADR-0002: "Dynamic graph growth, loops, compensation, conditionals and complex scheduling are deferred until concrete use cases demonstrate necessity." The amendment rejects "a step that submits a child Work and waits for it. It needs parent and child Work in the core (cascading cancel, budgets, restart recovery)".
- The fan-out today is outside the Work. `packages/workflows/plan.yaml`: `outputs: [items]`, "Write the output "items" as a YAML stream (documents separated by `---`), one document per Item". Nothing is written to the repository: "the caller session shows the verified `items` to the operator and only after the operator agrees writes them."
- Each branch is an `investigate` Work: `packages/workflows/investigate.yaml`: "There is no verifier and no accept: a finished Work means the two outputs exist, not that they are right"; `retry: { onFail: [investigate], max: 1 }`.
- The join is a `synthesise` Item. `synthesise.yaml`: "One Worker merges the reports in the Task's context into one report and one sources file"; the merged `sources` get `citations-v5`.
- ADR-0042 (accepted, "Not built yet: Items `i-12` and `i-13` carry it out"): decision 2, "When a Task is made for an Item, the result Artifacts of each Item it comes after that is done by decision 1 are added to the Task's context, and the Task's instructions name them by Item." It also lists "Dynamic fan-out inside one Work: ADR-0002 leaves dynamic graph growth out until a use shows the need; the first research of many Items is that use."
- RES-0029 already has "G4 - Bounded map/fan-out (defer): an upstream list Artifact fans out at most N child steps with deterministic composite IDs and joins in a declared aggregation Verifier ... Do not expand a model-chosen arbitrary graph after admission." This report does not repeat that comparison.

What System lacks, compared with the systems below: (1) a stated failure policy for the join (how many failed branches it tolerates); (2) a manifest that says which branch produced which result and which are missing; (3) a cap on parallel Works per Account or per resource; (4) a bound on the number of Items a `plan` may propose. I read none of these in the files above. I did not search the controller for a concurrency cap, so (3) may exist elsewhere in `packages/work/src` (`controller.ts`, `registry.ts`); check before acting.

## 2. Comparison table

"Width" = how many parallel branches and who decides. "Pinned" = how replay stays the same after the width is decided.

| System | Width decided by | Pinned for replay by | Results passed | Limits (upstream documents) | Partial failure | Join sees which branch |
|---|---|---|---|---|---|---|
| Temporal | Workflow code loops and starts N child workflows or activities | Event history records each start and result; replay re-runs code against the history (history docs) | By value in history; large payloads by claim check (External Storage, Public Preview, offload at 256 KiB default; service limit 2 MB per payload) | 51,200 events or 50 MB history, warn at 10,240 events or 10 MB; 2,000 pending activities, child workflows, signals, cancels per execution; advice: a parent should not spawn more than 1,000 children | Code decides: catch per child, retry policy per activity; parent close policy for children | Code holds the child handles in its own order; the result is the handle's result |
| Airflow | `expand()` over an upstream task's output; scheduler creates n copies "right before a mapped task is executed" | Map index per task instance, stored in the metadata DB | XCom in the metadata DB by default (small values); custom XCom backend can store in object storage and keep a reference | `max_map_length` default 1024, longer list fails the source task; `max_active_tis_per_dag` caps parallel runs | Trigger rules; an empty input marks the mapped task SKIPPED; per-index retry not stated on that page | Reduce task gets a lazy proxy over all mapped XComs; order of collected results not stated |
| Dagster | An op yields `DynamicOutput(value, mapping_key)`; downstream ops are "cloned for each dynamic output" | Mapping keys, "unique"; clones are named by key | `collect()` gives the fan-in op a list of values; IO manager moves values (not read on these pages) | Not stated on the page | Retry and resume of dynamic steps not stated on the page | Each clone has its mapping key |
| Dagster partitions | Dynamic partitions added at run time by a sensor ("you don't know the partitions in advance") | A partition key per materialization | Per-partition materialization | Not stated | "Dagster will launch a run for each partition" | By partition key |
| Prefect | `task.map` over an iterable at run time | Not stated on the pages I read | Futures; `.result()` blocks, `raise_on_failure=False` returns the exception | Thread pool `max_workers`; `.map` "can create many task instances very quickly" | Per-future state check | Futures in submit order (inference) |
| Argo Workflows | `withParam` takes a JSON array produced by an earlier step; `withItems` a static list | Node per item under a `TaskGroup` node in the Workflow status | `steps.X.outputs.parameters` = "a JSON array of the output parameter maps of each invocation"; artifacts by name through the artifact repository (loop aggregation not stated) | Workflow `parallelism` caps pods; node status offload exists "to avoid the 1MB limit in etcd"; output parameter limit not found | DAG "fail fast" by default; `failFast: false` runs all branches | Array index = iteration order (inference) |
| GitHub Actions | `matrix` from `fromJSON(needs.job.outputs.x)` | The matrix is expanded when the dependent job starts; the run record keeps the jobs | Job outputs by value, "maximum of 1 MB per job", "50 MB" per run; files through artifacts (storage 500 MB Free to 50 GB Enterprise) | "A job matrix can generate a maximum of 256 jobs per workflow run"; `max-parallel`; concurrent jobs 20 to 500 by plan | `fail-fast`: "all jobs that are in progress or queued will be cancelled"; `continue-on-error` per matrix value | Matrix outputs are merged: with the same name "the last matrix job that runs and sets the output will override"; order not guaranteed. So outputs must be unique per matrix job |
| Step Functions | Inline Map or Distributed Map over `ItemsPath` or an S3 `ItemReader` (JSON, CSV, object list) | Map Run resource with its own history per child; the input array is in the parent's recorded state | Inline: array in state, 256 KiB cap. Distributed: `ResultWriter` writes results to S3, files grouped by child status | Payload 256 KiB; history 25,000 events; Distributed Map up to 10,000 parallel children (default if unset); `MaxConcurrency` | `ToleratedFailurePercentage` or `ToleratedFailureCount`; default 0 so "the workflow fails if any one of its child workflow executions fails"; may keep running children briefly after the threshold is passed; `Retry` on the Map state applies to all children and makes a new Map Run; Map Run redrive | Result files per status in S3; child execution ARNs |
| Tekton | `matrix` params, fixed in the Pipeline spec | Spec in the Pipeline; TaskRuns listed in `childReferences` | Results are strings; matrix results "aggregated into an array of Results during reconciliation"; large data through Workspaces | Default 256 combinations (`default-max-matrix-combinations-count`); result 4096 bytes (termination message); `max-result-size` raises it | `retries` per fanned-out TaskRun; overall policy not described | Whole array only: "not being able to consume a singular result or specific combinations of results" |
| Nextflow | Channel contents at run time | Task hash of inputs, script, container; work dir named by hash; resume re-runs only changed hashes | Files in work dirs by path (reference); hash uses "full path, last modified timestamp, and file size" in standard mode | `maxForks` and similar (not read) | `errorStrategy` retry with `maxRetries` (page names retry and terminate; finish and ignore not read) | Channel ordering: "Processes do not necessarily process items in the order that they are received"; merging channels without a key makes inputs nondeterministic and breaks the cache, so use `join` on a key |
| Snakemake | A checkpoint rule runs; the DAG is "re-evaluated after the successful execution of every job spawned from a checkpoint"; aggregate input function reads the output or `glob_wildcards` a directory | The checkpoint output on disk is the pinned fact | Files | Not read | Not read | By wildcard value in the file name |
| Luigi | `yield` of task list inside `run()` | Task `complete()` via output targets; run is re-entered | Targets (files) | "the Task.run method will resume from scratch each time a new task is yielded"; `cache_task_completion` | Not read | By target |
| LangGraph | `Send(node, state)` list from a conditional edge "when ... the number of items is only known at runtime" | Checkpoints "at super-step boundaries"; "completed task results are restored from the checkpointer" | Shared state; reducer (`Annotated[list, operator.add]`) merges worker writes; without a reducer the last write replaces | `recursion_limit`, default 10,007 super-steps | Not stated on the page | Reducer order not stated; the join must tag each item itself |

URLs read (all 2026-12-12):
- Temporal limits https://docs.temporal.io/workflow-execution/limits ; child workflows https://docs.temporal.io/child-workflows ; external storage https://docs.temporal.io/external-storage
- Airflow https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/dynamic-task-mapping.html ; XCom https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/xcoms.html
- Dagster https://dagster.io/docs/guides/build/ops/dynamic-graphs ; https://dagster.io/docs/guides/build/partitions-and-backfills/partitioning-assets
- Prefect https://www.prefect.io/docs/v3/concepts/task-runners (results page returned 404)
- Argo https://argo-workflows.readthedocs.io/en/latest/walk-through/loops/ ; /variables/ ; /workflow-controller-configmap/ ; /walk-through/dag/ ; /walk-through/artifacts/ ; /fields/ (partly read)
- GitHub Actions https://docs.github.com/en/actions/using-jobs/using-a-matrix-for-your-jobs ; https://docs.github.com/en/actions/reference/limits ; https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax
- Step Functions https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html ; https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html
- Tekton https://tekton.dev/docs/pipelines/matrix/ ; https://tekton.dev/docs/pipelines/tasks/
- Nextflow https://docs.seqera.io/nextflow/cache-and-resume ; https://docs.seqera.io/nextflow/process
- Snakemake https://snakemake.readthedocs.io/en/stable/snakefiles/rules.html
- Luigi https://luigi.readthedocs.io/en/stable/tasks.html
- LangGraph https://docs.langchain.com/oss/python/langgraph/graph-api

Gaps (not answered by the pages I read): Temporal gRPC size limit and exact replay of child results; Airflow single-index retry and result order; Dagster IO manager and retry of dynamic steps; Prefect result persistence page (404) and `.map` result ordering; Argo output parameter size limit and artifact aggregation across a loop; Tekton failure policy for a matrix; Nextflow `errorStrategy` full list and `maxForks`; Snakemake keep-going; LangGraph result ordering; Luigi failure policy.

## 3. Patterns that repeat

1. Width is decided by data from an earlier step, and the data is recorded: Argo `withParam` array, Airflow upstream XCom, Step Functions input array or S3 reader, Snakemake checkpoint output, Temporal event history. Replay after the decision reads the recorded list, never recomputes it. This is the same rule as System's "replay from pinned specs and recorded observations".
2. Every system has a width cap, and the cap is a number in config, not an accident: 1024 (Airflow), 256 (Tekton, GitHub), 1,000 children advised (Temporal), 10,000 (Step Functions).
3. Small results by value, large by reference, and the line is drawn at about 1 KB to 1 MB: Tekton 4096 bytes, Step Functions 256 KiB, Temporal 2 MB, GitHub 1 MB. Past the line: S3 (ResultWriter), object-storage XCom, claim check, Workspaces, artifact repository. System already passes by Artifact ID, which is the reference form.
4. The join needs a key per branch, and the weakest designs lack one: GitHub matrix outputs overwrite each other, Tekton cannot read one combination, Nextflow channels lose order unless joined on a key. Dagster `mapping_key` and Step Functions per-status result files are the good forms.
5. Failure policy is explicit in the mature ones: Step Functions tolerated count or percentage (default 0), Argo `failFast`, GitHub `fail-fast` and `continue-on-error`. Retry of one branch is separate from the policy of the group.
6. Concurrency is capped per group (`max-parallel`, `MaxConcurrency`, `max_active_tis_per_dag`, Argo `parallelism`), and Step Functions warns not to exceed "the capacity of a downstream AWS service". None of the pages I read has a per-credential limit. System's rate limit lives on the Account, so this is System's own problem.
7. A parent holding many children pays in history size (Temporal: child status is in the parent history, children "generate more total Events than Activities"; "When in doubt, use an Activity").

## 4. Candidate designs for System, ranked

### Rank 1. Keep Items as the fan-out unit, add a join manifest and a failure policy

What it is: `plan` proposes N Items (width pinned as a verified `items` Artifact and then as files in git); each Item has its own Work; `synthesise` is an Item that names them in `after:`. Build ADR-0042 (Items `i-12`, `i-13`) as decided, then add three small things the other systems show are needed:
- a **join manifest**: the Task context of the joining Item lists, per `after` Item, `{item, state: done|failed|missing, artifact IDs}` as one Artifact, so the Worker and the verifier see which branch gave what and which gave nothing (Dagster `mapping_key`, Step Functions per-status result files);
- a **tolerated failure** field on the joining Item (count or percent, default 0, like Step Functions), so one failed search does not block the synthesis forever, and the synthesis states what is missing;
- a **width bound** checked by `plan.items-check` (for example at most 20 Items per Intent), like Airflow `max_map_length`.

Against the invariants:
- Replay deterministic: yes. Width is pinned twice (the verified Artifact, then the committed Item files). Each Work already pins its spec. No new controller path.
- Handoff by Artifact ID: yes, ADR-0042 decision 2 already says so; the manifest is one more Artifact.
- No domain branch: yes. The join is in the Host's Task creation, generic over Items.
- Config-first: the tolerated-failure and bound are Item fields or repository config. Admission of a Work is unchanged.
- Costs: width stays under human review (the operator sees the Items before they are written), which is a feature for "no model-chosen graph". Weakness: the `plan` step plus operator approval is a round trip, so it is not fully automatic, and the join is Host code that a Workflow file cannot vary.

What changes where (for the existing Items and follow-ups):
- `i-12`, `i-13` land the Host logic (not read in this run; ADR-0042 says not built).
- `.system/item.schema.json` and the Item parser: add optional `tolerate: {count|percent}` on an Item with `after`. First failing test: an Item with two `after` Items, one failed, `tolerate.count: 1`, becomes ready; with no `tolerate` it stays Blocked.
- The code that builds the Task context for an Item (Host, location to confirm): add the manifest Artifact. First failing test: the context holds a manifest naming a failed Item as `failed`.
- `packages/workflows/plan.yaml` and the `plan.items-check` verifier: refuse more Items than the bound. First failing test: 21 Items fail the check.
- `packages/workflows/prompts/synthesise.md` and `synthesise.yaml`: tell the Worker to read the manifest and write "missing branches" in the report.

### Rank 2. A `foreach` step expanded at admission from an input Artifact

What it is: a step `foreach: $work.input.list` (or a list Artifact already in the Task's context) with a `uses:` Sub-workflow body. The compiler reads the list when the Work is admitted and expands the body once per element with composite IDs (`investigate.0` ... `investigate.N-1`), as it already does for Sub-workflows. The expanded spec is pinned. This is Argo `withParam` fed by an earlier recorded step, and RES-0029 G4. It is not dynamic in the run: the width is known before the first Worker starts, so nothing about replay changes. A list produced by a step of the same Work (true run-time width) is a later step and needs the controller to record an "expansion" event with the list Artifact ID, which is Temporal's and Snakemake's model; I do not recommend it first.

Against the invariants:
- Replay: yes for the admission-time form (spec pinned after expansion). The run-time form needs a new recorded event and re-pinning, which breaks "Admission freezes an executable version" (ADR-0002 decision 5) unless an ADR amends it.
- Artifact handoff: yes, the join step reads `$steps.investigate.*.report` style refs; needs a syntax for "all of them", which `REF` in `workflow.ts:18` does not allow today (`/^\$(work\.input|steps\.((?:[a-z][a-z0-9-]*\.){0,3}[a-z][a-z0-9-]*)\.([a-z][a-z0-9-]*))$/`).
- No domain branch: yes. Config-first: yes, the body is a Workflow file.
- Costs: one Work holds all branches, so one worktree, one slot accounting, one failure record. `MAX_STEPS = 32` is a hard schema cap (`.max(MAX_STEPS)` in `workflow.ts:171`), and each branch costs at least one step plus its verifier, so 20 branches with a check each would exceed it. Raising it needs a reason in an ADR. A failed branch fails the Work unless a failure policy is added; the whole Work reruns or reopens as one. Branches in a Work cannot be released one by one.

What changes: `packages/work/src/workflow.ts` (new step kind `foreach`, the `REF` grammar for `.*` fan-in, a bound read from config, expansion in `join`); `docs/architecture/workflow-composition.md`; an ADR amending ADR-0002's "dynamic graph growth deferred". First failing test: a Workflow with `foreach` over a 3-element input list compiles to 3 steps with IDs `x.0`..`x.2` and the same pinned spec hash on a second compile; a 33rd step is refused.

### Rank 3. A parent Work that admits child Works

What it is: a step "spawn" that submits one child Work per element and waits (Temporal child workflows, Step Functions Distributed Map with its Map Run). ADR-0002 rejected it: "It needs parent and child Work in the core (cascading cancel, budgets, restart recovery)".

Against the invariants:
- Replay: possible, if the parent records each child Work ID and its result Artifact ID as observations. Needs parent-child records in the Work store; the stored-record rule in AGENTS.md ("the previous release refuses a record with a key it does not know") means a new key or a new event kind must be read-compatible with N-1.
- Handoff by Artifact ID: yes. No domain branch: yes. Config-first: yes.
- Costs: the most code. Cascading cancel, a parent that stays open for hours (Temporal's parent close policy exists because of exactly this), approval holds inside children, recovery after Host restart. Temporal advises "When in doubt, use an Activity" because children add history to the parent. It also hides the fan-out from Items, so `system status` shows one big Work, against "Keep project state in the repository". Charter 14 (use before expansion) argues against it until Rank 1 has been used and has failed.

What changes: `packages/work` (a new Work relation and controller path), the store schema, `docs/decisions` (a new ADR superseding the ADR-0002 rejection), and every status or report command. Not an hour of work; not a first step.

### Why this order
Rank 1 fixes the three things the real failure data points at: Items that never finish (already ADR-0042), a join that cannot see what failed, and no bound. It adds no controller mechanism. Rank 2 is worth doing only if a fan-out must live inside one Work (one worktree, one verdict) and the Item round trip proves too slow. Rank 3 is deferred until a use shows that neither works.

## 5. What to measure in a first run of 10 to 20 parallel research Works

Run `plan` once on one Intent with 15 research questions, write the Items, then let all `investigate` Works run, then `synthesise`.
- **Conflicts:** investigate Works merge nothing (ADR-0042), so expect zero merge conflicts. Record `conflict` count from `system work report` anyway; if any appears, a Work wrote to the repository and the Workflow is wrong.
- **Rate limits per Account:** web Accounts have `web.search` (ADR-0042: "a web Account has `web.search` and not `repo.write`"). Count Works held or failed for rate limit or signed-out, per Account number, and the peak number of Works running per Account at once. Compare with the recorded failure class `signed-out` (4 in the brief). Ask whether the Host serialises per Account or lets 15 start together (check `controller.ts`, not read here).
- **Cost:** total and per branch; brief baseline is $0.45 per verified Work, and `investigate` has no verifier so cost per report may be lower; synthesis at `tier.frontier` is the one expensive step. Report synthesis cost as a share of the total, and the input size of the synthesis Task (15 reports) against the Worker's context limit. This is the Artifact-size question the other systems answer with a 256 KiB to 2 MB line.
- **Wall time:** wait for the slowest branch (p90 Work in the brief is 19.3 min), time from last branch done to synthesis start (the Host join), time from the first `plan` to the final report, and the same with the cap lowered to 5 parallel, to show whether more width buys anything.
- **Failures tolerated:** how many branches failed, how many were retried once (`retry max: 1`), whether the synthesis ran with fewer than N reports and said which were missing. With today's rules (ADR-0042 "does not finish its Item", Item stays Blocked) one failed branch blocks the join forever; the run should show how often that happens, which is the case for `tolerate`.
- **Join quality:** does the synthesis cite every branch's sources and keep them attributed; `citations-v5` pass rate on the merged `sources`. Check each source ID in the final report maps to one branch's report, since the manifest is the proposed fix.
- **Determinism check:** replay the `synthesise` Work (`system work replay`, if that tool does what its name says; not tested here) and confirm same context Artifact IDs.

## 6. Open questions for the operator
- Is a width of 20 the bound, or should it come from `.system/repository.yaml`? (AGENTS.md: no hardcoded values.)
- Should a failed branch ever be tolerated by default for research, or only when the Item says so?
- Does System have, or want, a cap of concurrent Works per Account? I did not find one in the files I read.
