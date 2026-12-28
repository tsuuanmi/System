---
summary: What a Worker is given and has to return, what is kept of a failed Attempt, and how to add a Worker
covers: [packages/work/src/ports.ts, packages/work/src/fit.ts, packages/work/src/log.ts, packages/work/src/shared.ts, packages/work/src/step-text.ts]
related: ["[[packages/runtime/README]]", "[[packages/website/README]]", "[[packages/work/docs/how-a-work-moves]]"]
---
# Run an Attempt

Part of [work](../README.md). Code: `runWorker` in `src/index.ts`, `src/ports.ts`. The controller gives a `WorkerRequest` and takes a `WorkerResult`.

## What the Worker is given

In this order in every prompt:

1. The `instructions` of the step, from the Workflow.
2. The common instructions of System, [`.agents/shared/AGENTS.md`](../../../.agents/shared/AGENTS.md), then the `SKILL.md` of each skill that the step names: `test` and `verify` for `implement` of `development` and its repairs, none for others.
3. The Memory of the Project.
4. The Task: its fields under plain headings in the declared order. A program gets the object itself.

A change step also gets the Check and the IDs of the criteria. A text step gets the whole texts of the steps it `reads`.

What the repository has itself is left out of the second part: the common instructions when the starting commit has that path, a skill when it has `.agents/skills/<name>/SKILL.md` or `.claude/skills/<name>/SKILL.md`, also through a link inside the commit. A step without a repository gets all. The step, the repository and the Task win over these texts. They come as text, because a Worker cannot read the Host home, and from the running release: a Work pins the names of skills only. A repair that goes on in its session does not get them again. The Artifact `prompt` holds what an Attempt was given.

## What it returns

| Step | Accepted | Fails the step |
| --- | --- | --- |
| Change | One commit on the given one, and a report | No change; a commit elsewhere; a report that does not fit; a criterion `unmet` or `blocked`, also with `status: done` |
| Text | A text of at most 256 KiB | A blank or longer one |

When git fails as the Host looks at the commit, the Attempt fails with `the change of the Worker could not be checked` and keeps its report and commit.

## The report

`status`, `reason`, and for each criterion its `id`, a `status` and `evidence`. The [Runtime](../../runtime/README.md#the-attempt) checks the form, the controller the IDs: an unknown, missing or repeated one drops the report, keeps the change and fails the step, unless the Attempt ended by a stop, `unavailable` or at its time limit, whose rules then hold. System checks that evidence is there, never that it is true.

| Status | Means |
| --- | --- |
| `met` | The Worker says so |
| `unmet`, `blocked` | The step is blocked: no candidate and no Check. The reason names the IDs |
| `check` | The change is complete as far as the Worker could see, and only the Check can answer |

`check` is for a criterion that asks that the Check passes, or names a test that fails without the change too, or only because of the Worker's sandbox. Its evidence says what the Worker ran instead, or how the test fails on the base. Such a test that no criterion names is told only in `reason`. Only a pass then lets the Work go on, and a pull request shows the criterion as answered by the Check. The record stores it as `blocked` with `answeredBy: check`, because a release that does not know the status would refuse the record.

## A change that is kept

A failed, `cancelled` or `lost` Attempt can leave its files as one commit, `change` on that Attempt: [which ends keep one](../../runtime/README.md#the-attempt), and [how to use it](../../../docs/operations/work-and-clients.md#read-a-failed-workers-change). It is never the candidate. An Attempt without `change` may still have changed something.

The next Attempt of the step starts from the latest kept change, whoever wrote it, and `work.show` names it as `startedFrom`. The result is still one commit on the base, and each of these logins counts as [a writer](review.md#who-may-read-it). An Attempt that undid all of it keeps none, so the one after it starts from the earlier commit again. When that commit cannot be checked out any more the Runtime starts from the base, and only the stored prompt tells.

## The time limit

- The first Attempt of a change step that reaches its limit **with a change** opens the step again, for any Worker, the same one included. The Account does not rest.
- The next that reaches the limit fails the Work, its change kept, whatever else ended it. Attempts between the two that ended `unavailable`, `lost` or `cancelled` count by their own rules.
- Without a change, and for a text step but the review inside a Work, the limit fails the step at once, unless the Attempt also ended `unavailable` or the Host was stopping.
- A text step whose CLI had printed its whole result with status `done` [succeeds](../../runtime/README.md#the-attempt).

## What is checked before it is stored

A stored record that does not fit its schema stops the row from starting. So of what a port returns:

- a `usage` or `quota` that does not fit is left out, and stderr names the field;
- any other part fails the Attempt and names the field: log and prompt are kept, but no change, report or text;
- a Check result that does not fit gives no Verdict.

A field that no schema names is [kept and ignored](../../../docs/operations/setup.md#update-and-go-back). Of a log over 256 KiB the first 64 KiB and the end are stored, with a line between that counts what was left out.

## Edit the Accounts while the Host runs

`replaceWorkers` applies an [edit of a Worker row](../../host/README.md#edits-while-the-host-serves) as one step. Until it ends, `worker.list` and admission see the old Workers, and Worker steps wait.

- A running Attempt goes on with its old settings and keeps its Slot, also when its Account is removed.
- What is known of an Account stays while its `ref` keeps its login.
- Text with a credential of a removed Account is refused for publication until the Host restarts, while `secrets()` still finds it.

## Add a Worker

Implement `Worker` of [`src/ports.ts`](../src/ports.ts); the comment above it lists the rules and what no test covers. Then join the contract cases in `tests/contract.test.ts` of the package: give `workerContract` ([`tests/support/worker-contract.ts`](../tests/support/worker-contract.ts)) the row ID, the kinds of step, and a factory that builds the Worker on a stand-in of its command or website for each way of answering. One that starts processes also names a script that runs its Attempt in a Host of its own.

A new package adds such a file, calls `coversProfile`, and joins the list of packages in every such call. Until then a Worker row of the Profile that no file covers fails the cases.
