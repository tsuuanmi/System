---
summary: What nobody but the Operator may do, who reviews and merges, and which risks are accepted
---
# Authority

## What may not happen

- A Coordinator or Worker changes no permission of its own and publishes nothing to a protected target.
- Only a credential, a process or a service boundary is a barrier, never a worktree, prompt, claimed identity or session.
- Candidate code, its tests too, is untrusted: it gets no access to the Host's store, the Operator's home, credentials or privileged services.
- An environment that cannot hold a required isolation is unavailable, without silent fallback.
- A Workflow gets no credential, installs nothing, opens no network and authorizes no effect.
- **Only the Operator grants an Approval**, [recorded](../operations/work-and-clients.md#record-an-operators-answer) for its exact destination and subject: a merge, unless a standing rule covers it, a release, a step on the installed Host, and every outside effect but the Host's drafts and comments.
- No login is in a prompt, a result, a log or an Artifact. What is derived keeps its inputs' restrictions; nothing enforces that.
- System works around no limit, lock or block, and records each move of a step to another Account. A new way to read a Provider is first compared with the old on the same results.

Most of this is [no barrier yet](development-phase.md).

## Review and merge

- **Whoever wrote the newest change never reviews it. An Account that wrote an older part reviews only when none that wrote nothing can, now or once it is idle.** A review holds for the head it read and what the [gate](../../packages/gate/docs/conditions.md#the-review) lets follow. The reviewer says whether a fault is older than the change.
- An agent's comment begins with its role and model; any other is the Operator's. A session puts its own review there.
- **The Host never merges.** A Coordinator does, or the [merge program](../../packages/merge/README.md) where the gate answers `merge`; [a draft](../../packages/merge/docs/drafts-and-hold.md#drafts) only once its Works have ended. The label `hold` keeps one from it.
- The git host protects `dev`, for administrators too: the required check passes and every conversation is resolved.

## Who acts

A Coordinator submits Works and merges. Beside it, without being asked each time:

- A [Schedule](../../packages/schedule/README.md) submits its next Question at each due time, but none whose [direction holds](../../packages/schedule/docs/a-firing.md#when-a-direction-holds).
- The [rounds of research](../../packages/research/docs/rounds.md) submit the Questions of a Topic, their judgement, the [report](../../packages/research/docs/report.md) of the Topic and the [first outlines](../../packages/research/docs/outlines.md) of an approved direction, for a Project that is given to the Host.
- The [findings loop](#the-findings-loop) submits `development` Works under its grant, and merges nothing.
- The [merge program](../../packages/merge/README.md) merges where the gate answers `merge`, and submits no Work.

A Worker never pushes or submits a Work, and has none of System's MCP tools.

## Other machines

Another machine schedules nothing. The Operator names the machine on an Account and the repository on the machine. The Host records machine and Attempt ID before the first send, and resends only under that ID. Only that machine's answer ends the Attempt, also after a restart; while it is silent the step and what it holds stay taken. Only the first result is read. Except:

- **A Check** runs again on the Host's machine. Only a pass is taken from elsewhere, with the Host's major and minor version of git and major of Node.
- **A website turn** only writes a text: its Account is free at once, while the lost turn may last the row's time limit and 15 seconds. Accepted: a second turn, lost quota.

## Website Workers

Only the rows of [`website`](../../packages/website/README.md) and its [check of a pasted login](../../packages/ui/docs/store-a-login.md) use a private protocol, within [its contract](../../packages/website/README.md#contract). **The Operator accepts that this may break a provider's terms and that an Account may be restricted.** An Account that another person may still open gets only Tasks with nothing private, and no kind of work depends on it alone. No program checks this.

## The findings loop

Unasked, a Coordinator's program outside the Host may submit unlimited `development` Works for faults of System's repository, whose **drafts** are opened, checked and reviewed, and get at most two repairs. Only a Coordinator submits a fault twice.

- **Sources,** ordered by failure frequency: Work failures recorded at least twice in three days; minor findings of merged pull requests' last reviews; and one repository part a Worker reads daily.
- **A fault qualifies** when a second Worker saw it happen at the pinned commit **and** shows it in the newest code by file and line; one only read is a Coordinator's.
- That Worker writes the Task: what it saw and, as first criterion, a test that fails before the change for the named cause, else the Work stops. It quotes only the Host's record and code, naming outside sources by Work ID.
- Before the change it waits for every open pull request that shares a file, and once its own is open only for those opened earlier. It changes no file that another running Work of the loop changes.
- It marks none ready, merges none, closes none. Each draft gets an independent review, and `hold` until its Work ended and a Coordinator read it. It names System as author.
- **Once the last ten ended Works of the loop pass** (at least 7 merged, each merged one judged after its merge, at most 1 with its fault still there), its new drafts get no `hold` for a reading. One with a known fault is still held, and one already held keeps the label until a Coordinator takes it off. When a later ten do not pass, new drafts are held again and open drafts of the loop that had no `hold` get it.
- **Never under the grant, asked first:** logins, permissions, CI, the Check and what runs or contains it, a new dependency, a raised version, an install script, a test deleted, skipped, loosened or isolated, a release, the installed Host, its settings, `docs/architecture/`, `docs/requirements/`, the merge rule and these limits. Such a finding goes to `propose` with its reason.
- **After a merge** another Worker runs the case at the merged commit and its parent. Host-record faults are also counted 3 days before the Work and 3 once a release with the change serves. The answer, kept with that release, is helped, helped in part, not helped or unclear. Helped in part: the fault itself is gone, and what got worse harms less, and less often, than the fault did. What is left is judged like any other fault and gets a Task only when worth a repair. A change whose fault still comes, or that made something worse by as much, did not help. A loop pull request may take back or narrow an unhelpful or harmful change of the loop.
- **It stops** until the Operator answers, at a broken limit or after two in a row, or four of the last ten, were dropped or unhelpful; helped in part and unclear do not count to the stop. A switch ends it. Dropped includes Works without pull requests. Its Works count apart from System's task measures.
