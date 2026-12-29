---
summary: Which operation does what, and what each one refuses
covers: [packages/api/src/index.ts]
related: ["[[packages/api/docs/call-an-operation]]", "[[docs/operations/work-and-clients]]"]
---
# Operations

Part of [api](../README.md). `system help <operation>` and the MCP tools say what each does and give its parameters.

## That change nothing

- How it stands: [`status`](status.md), `host.status` (rows, Schedules, refused settings), [`worker.list`](../../work/docs/routing.md), and `account.list`, which shows [the login of each website Account](../../website/docs/sign-in.md#see-whose-login-it-is), emails included.
- The work: [`todo.list`](work-list.md#read-the-whole-list), `work.list`, `work.show`, [`work.wait`](../../../docs/operations/submit-and-follow.md#wait-for-the-end), [`work.report`](report.md) and `artifact.read`, which gives a text in parts.
- Projects: [`project.list`](projects-and-topics.md#see-them), with their topics.
- Research: [`research.list` and `research.show`](research-results.md), [`research.findings` and `research.insights`](../../research/docs/findings.md), `research.cleanable` (what `research.clean` would remove now) and `evolution.list`.

## That change state

| Operation | What it does |
| --- | --- |
| `work.submit` | [Admits a Work](#submit-a-work) |
| `work.cancel` | [Ends a Work](../../../docs/operations/cancel-a-work.md) that is no longer wanted, once its Attempt or Check has stopped |
| `work.publish` | Tries to publish a finished Work again |
| `todo.add`, `todo.change` | [Write the work list](work-list.md#change-the-list) of a Project |
| `project.add`, `topic.add` | [Add](projects-and-topics.md#add-one) a Project for research, or a topic |
| `research.change` | Marks research results as handled, or takes the mark away |
| `research.record` | [Writes](../../research/docs/findings.md) findings and insights and marks the results they came from: all or none |
| `research.clean` | Gives the answer of `research.cleanable`. **With `delete` it removes those texts for good**, [within limits](../../research/docs/cleaning.md). Refused until the operator's settings allow it, and while a backup or another cleaning runs |
| `evolution.start` | Starts the [run](../../evolution/README.md) that carries one finding to a change. [Refused](../../evolution/docs/a-run.md) while the row is off or a limit is reached |

## Submit a Work

- `task` has the [fields its Workflow declares](../../../docs/architecture/work-and-pull-request.md#the-task).
- Development, investigate and engineering need an approved `repository`. The other Workflows refuse `repository` and `ref`, and take a [`project`](../../work/docs/submit-a-work.md#project-and-memory) for its Memory.
- The same request again returns the same Work with `duplicate: true`: with a `key` always, without one only while the commit it pins has not moved.
