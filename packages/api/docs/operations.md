---
summary: Which operation does what, and what each one refuses
covers: [packages/api/src/index.ts]
related: ["[[packages/api/docs/call-an-operation]]", "[[docs/operations/work-and-clients]]"]
---
# Operations

Part of [api](../README.md). `system help <operation>` and the MCP tools say what each does and give its parameters.

## That change nothing

- How it stands: [`status`](status.md), `host.status` (rows, Schedules, refused settings), [`worker.list`](../../work/docs/routing.md), and `account.list`, which shows [the login of each website Account](../../website/docs/sign-in.md#see-whose-login-it-is), emails included.
- The work: [`todo.list`](work-list.md#read-the-whole-list), [`todo.history`](work-list.md#see-what-changed), `work.list`, `work.show`, [`work.wait`](../../../docs/operations/submit-and-follow.md#wait-for-the-end), [`work.report`](report.md) and `artifact.read`, which gives a text in parts.
- Schedules: [`schedule.list`](schedules.md), with the Questions of each.
- Projects: [`project.list`](projects-and-topics.md#see-them), with their topics.
- Research: [`research.list` and `research.show`](research-results.md), and `research.cleanable` (what `research.clean` would remove now).

## That change state

| Operation | What it does |
| --- | --- |
| `work.submit` | [Admits a Work](#submit-a-work) |
| `work.cancel` | [Ends a Work](../../../docs/operations/cancel-a-work.md) that is no longer wanted, once its Attempt or Check has stopped |
| `work.publish` | Tries to publish a finished Work again |
| `todo.add`, `todo.change` | [Write the work list](work-list.md#change-the-list) of a Project |
| `schedule.change`, `question.change` | [Make, change, pause or delete](schedules.md) a Schedule, and write or rest a Question |
| `project.add`, `topic.add` | [Add](projects-and-topics.md#add-one) a Project for research, or a topic |
| `research.change` | [Marks](../../research/docs/results.md#the-mark) research results as handled, or takes the mark away |
| `research.clean` | Gives the answer of `research.cleanable`. **With `delete` it removes those texts for good**, [within limits](../../research/docs/cleaning.md). Refused until the operator's settings allow it, and while a backup or another cleaning runs |

## Submit a Work

- `task` has the [fields its Workflow declares](../../../docs/architecture/work-and-pull-request.md#the-task).
- Development, investigate and operations need an approved `repository`. The other Workflows refuse `repository` and `ref`, and take a [`project`](../../work/docs/submit-a-work.md#project-and-memory) for its Memory.
- Each but a review, a repair and a replay needs [an `item` or a `topic`](../../../docs/operations/submit-and-follow.md#what-it-is-for).
- The same request again returns the same Work with `duplicate: true`: with a `key` always, without one only while the commit it pins has not moved.
