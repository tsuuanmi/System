---
summary: What a Coordinator, a Worker and candidate code may not do, what holds that, who may grant an Approval, and the rules for effects, releases and other machines
<<<<<<< HEAD
related: ["[[docs/architecture/development-phase]]", "[[docs/requirements/stability]]"]
=======
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
---
# Authority and isolation

Work may run code that a candidate supplies. It must not get the Operator's credentials, approvals or right to publish by that.

## What may not happen

- A Coordinator or Worker changes no permission of its own and publishes nothing to a protected target.
- A worktree, a prompt, a claimed identity or a session is no barrier. Only a credential, a process or a service boundary is.
- Candidate code is untrusted, and so are the tests and scripts it changes. It gets the workspace, tools, data and network it needs, and no access to the Host's store, the Operator's home, credentials or privileged services.
- An environment that cannot hold a required isolation is unavailable. There is no silent fallback.
- A Workflow is data and asks for capabilities: it gets no credential, installs nothing, opens no network and authorizes no effect.

In the [Development phase](development-phase.md) most of this is a rule and not yet a proven barrier. That is why only workspaces without sensitive data are approved.

## Who may grant an Approval

Only the Operator. A Coordinator, a Worker, a Schedule and a client can at most carry an Approval to where it is used.

| What is approved | How the Operator approves | Who acts on it |
| --- | --- | --- |
| A merge into `dev`, or a batch of them | An answer to a Coordinator, or a standing rule, [recorded](../operations/work-and-clients.md#record-an-operators-answer) | The Coordinator or, under a standing rule, the [merge program](../../packages/merge/README.md) |
| A merge of exactly one head | A request to the [merge command](../../packages/ui/docs/merge-command.md) | That command |
| A release, or a step on the installed Host | An answer to a Coordinator | The Coordinator, or the Operator |

In the [Development phase](development-phase.md) these are rules, not barriers: a process with the Operator's access on the Host's machine could run the merge command.

## Outside effects

The Host publishes a candidate that passed, as a draft, and its own comments. It writes down the intent before it calls the other side, and reads the state there before it tries again. Every other effect needs an Approval of its exact destination and subject.

Not built: an executor for other effects, operations that approve, and a record of who authorized what, under which policy, by a person's answer or a standing grant. When they come, the Operator's own answer counts and not a model's argument; a confirmation is bound to person, request and subject, expires and is used once. No secret appears in a prompt, a transcript or a result. Clients differ in what they support, so the boundary is what the Host enforces, never the name of the client.

## Integration and release

<<<<<<< HEAD
- Only the candidate that passed is integrated. When the integration branch moved, the [gate](../../packages/gate/docs/conditions.md#the-run-of-check) says whether the run still counts.
- The Check's command is the Operator's setting outside the checkout, pinned at admission. What the command runs comes from the candidate: a change of tests or scripts is for the reviews and the [listed files](../../packages/gate/docs/conditions.md#what-is-asked) to catch.
=======
- Only the candidate that passed is integrated. When the integration branch moved, the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) says whether the run still counts.
- The Check's command is the Operator's setting outside the checkout, pinned at admission. What the command runs comes from the candidate: a change of tests or scripts is for the reviews and the [listed files](../../packages/gate/src/rule.ts) to catch.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
- A release is a decision of its own about one fixed commit whose Check passed. It names the release to go back to. Checks after the install are a stage of their own and no permission to run a candidate's code against production.
- A Host takes a release only through its [update](../operations/update.md).

## Other machines

Another machine carries out steps, schedules nothing and keeps no record. It gets pinned inputs, a repository's data read-only for each scope and step, returns bounded outputs, has a pinned identity and inherits no path, environment or profile. While it is silent, its result is unknown: the step is not given out again and its place stays taken. The Host takes one result for each Attempt, so a late one is never read. Two exceptions:

- **A Check** runs again on the Host's machine before the silent run has settled. It writes nothing outside its checkout, which only the [containment](../../packages/verification/docs/containment.md#what-it-closes) enforces. Only a pass is taken from another machine, one with the Host's major and minor version of git and major version of Node.
- **A turn of a website Worker** only writes a text. Its Account is free again at once when contact is lost, the turn is cancelled or the Host died, while the turn there may go on for up to the row's time limit and 15 seconds. That can cost one more turn at once for that login, and the quota of a lost answer. This never holds for a Worker that runs programs or changes a repository.

Every other Attempt of a Worker has no exception:

- The Operator grants: a machine named on an Account may use that login, and a repository listed on a machine may go there. System chooses among those with both and a free place.
- The Host writes down the machine and its own ID before the first send, and sends again only under the same Attempt ID. From then on only that machine's answer ends the Attempt, also over a restart of the Host.

How each works: [Checks](../../packages/verification/docs/other-machines.md), [website turns](../../packages/website/docs/other-machine.md), [Attempts](../../packages/runtime/docs/other-machines.md). Each platform is proven by itself: the exact transport, isolation, denial, containment of credentials, safe interruption and cleanup, with a safe offline case that must be refused.
