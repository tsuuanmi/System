---
summary: What a Coordinator, a Worker and candidate code may not do, what holds that, and the rules for effects, releases and other machines
related: ["[[docs/architecture/component-boundaries]]", "[[docs/architecture/development-phase]]", "[[docs/operations/recovery-and-releases]]", "[[docs/requirements/stability]]"]
---
# Authority and isolation

Work may run code that a candidate supplies. It must not get the Operator's credentials, approvals or right to publish by that.

## What may not happen

- A Coordinator or Worker grants no Approval, changes no permission of its own and publishes nothing to a protected target.
- A worktree, a prompt, a claimed identity or a session is no barrier. Only a credential, a process or a service boundary is.
- Candidate code is untrusted, and so are the tests and scripts it changes. It gets the workspace, tools, data and network it needs, and no access to the Host's store, the Operator's home, credentials or privileged services.
- An environment that cannot hold a required isolation is unavailable. There is no silent fallback.

In the [Development phase](development-phase.md) most of this is a rule and not yet a proven barrier. That is why only workspaces without sensitive data are approved.

## Outside effects

The Host publishes a candidate that passed, as a draft, and its own comments. It writes down the intent before it calls the other side, and reads the state there before it tries again. Every other effect needs an Approval of its exact destination and subject.

Not built: an executor for other effects, operations that approve, and a record of who authorized what, under which policy, by a person's answer or a standing grant. When they come, the Operator's own answer counts and not a model's argument; a confirmation is bound to person, request and subject, expires and is used once. No secret appears in a prompt, a transcript or a result. Clients differ in what they support, so the boundary is what the Host enforces, never the name of the client.

## Integration and release

- Only the candidate that passed is integrated. When the integration branch moved, the [gate](../../packages/gate/docs/conditions.md#the-run-of-check) says whether the run still counts.
- The Check's command is the Operator's setting outside the checkout, pinned at admission. What the command runs comes from the candidate: a change of tests or scripts is for the reviews and the [listed files](../../packages/gate/docs/conditions.md#what-is-asked) to catch.
- A release is a decision of its own about one fixed commit whose Check passed. It names the release to go back to. Checks after the install are a stage of their own and no permission to run a candidate's code against production.
- A Host takes a release only through its [update](../operations/update.md): it first boots the release on a copy of the settings, waits until no Work is unfinished, and goes back when the new one does not answer. It leaves the store as it is.

Not built: tiers of checks, a versioned policy for each repository, and a Host that joins and checks again a candidate whose base moved.

## Other machines

Another machine carries out steps. It is no scheduler and keeps no record. It gets pinned inputs, with a repository's data read-only for each scope and step, and returns bounded outputs. Its identity is pinned, and it inherits no path, environment or profile. While it is silent, its result is unknown: the step is not given out again, and what it holds stays taken: a Check its place there, an Attempt its Slot and Account. Two exceptions:

| | A Check | A turn of a website Worker |
| --- | --- | --- |
| What may happen | It runs again on the Host's machine before the silent run has settled | The Account is free again at once when contact is lost, the turn is cancelled or the Host died, while the turn there may go on for up to the row's time limit and 15 seconds |
| Why it is harmless | It writes nothing outside its checkout, which only the [containment](../../packages/verification/docs/containment.md#what-it-closes) enforces | It only writes a text |
| What it can cost | A second run | One more turn at once for that login, and the quota of a lost answer |
| Also | Only a pass is taken from there, from a machine with the Host's major and minor version of git and major version of Node | It never holds for a Worker that runs programs or changes a repository |

The Host takes one result for each Attempt, so a late one is never read.

Every other Attempt of a Worker has no exception:

- The Operator grants: a machine named on an Account may use that login, and a repository listed on a machine may go there. System chooses among those that have both.
- The Host writes down the machine and its own ID before the first send, and sends again only under the same Attempt ID. From then on only that machine's answer ends the Attempt, also over a restart of the Host.
- The login goes there for each Attempt and is written to no file. The change comes back as one commit on the pinned base, or is refused.

How each works: [Checks](../../packages/verification/docs/other-machines.md), [website turns](../../packages/website/docs/other-machine.md), [Attempts](../../packages/runtime/docs/other-machines.md). Each platform is proven by itself: the exact transport, isolation, denial, containment of credentials, safe interruption and cleanup, with a safe offline case that must be refused. A pass on one says nothing of another.
