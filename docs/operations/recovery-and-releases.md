---
type: operations
status: draft
summary: Protect durable state, reconcile interrupted attempts and effects, and verify controlled releases.
decided-by: [ADR-0009]
related: [governance/documentation]
---

# Recovery and releases

Use the original Work, Artifact and effect records. Never infer that a request is
safe to repeat just because no response arrived.

## Recover safely

| Situation | First action |
|---|---|
| Client disconnected | Reconnect to the same authority and follow the same Work ID from the last observed cursor. |
| Host unavailable or stalled | Distinguish endpoint failure from slow Work, record the release and environment, and inspect redacted diagnostics before restarting. |
| Attempt interrupted by a Host stop | Follow the same Work ID. The Host confirms a killed Attempt's processes stopped before recording it lost; until then it holds its resources. A lost or cancelled Attempt reopens its step once, using another Worker from the Work's base or repeating the Check on the same candidate. A second such interruption of that step fails the Work. Inspect its reason rather than submitting the Task again for the first interruption. |
| External effect outcome unknown | Reconcile with the receiving system and recorded effect identity before retrying. No duplicate publish, merge or notification. |
| Check inconclusive or Gate held | Compare the exact candidate and base, inspect the recorded reason and evidence, and leave approval to the authorized operator. Do not count a skipped or unavailable check as pass. |

Use a consistent snapshot of Work state, Artifact metadata and bytes, policy
and referenced repository state. Restore to an isolated environment first.
Read records back, verify referenced content and lineage, and report anything
missing. An integrity check is not repair. A release rollback is not a state
restore, and an older release needs proven read/write compatibility.

## Release or rollback

In the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase) the one Check is
a scoped integration gate, not release qualification or approval. The upgrade
rehearsal in step 2 is not required for each Development merge; it still supplies
necessary evidence when qualifying a release. A result without applicable proof
stays unverified.

1. Pin the candidate, base and test subject; inspect the required checks and
   their exact Verdicts. Keep pull request, integration and post-install
   evidence distinct. An earlier Verdict is only evidence for its own subject.
2. Rehearse the upgrade and rollback on a disposable Host ([how, on a machine](#rehearse-a-release-on-a-machine)). Verify both fresh
   startup and resumed Work, Artifact and Verdict readback after the change.
   Offline fake Workers can prove the control flow; they do not establish
   real-provider, production transport or production storage readiness.
3. Obtain required authorization before publishing or switching a release.
   Preserve the previous release and snapshot, avoid starting new work during
   the handoff, then reconcile pending submissions and effects before resuming.
   If verification or compatibility fails, stop and report the specific blocker.

### Rehearse a release on a machine

A commit is fit to release when a Host booted from it, on its own home, carried
one Work on each enabled Runtime ([evidence map](../../.agents/project.md#evidence-map)).
Steps, with `<...>` for what differs between machines:

1. **Host from the commit.** Make a worktree of the repository at `<commit>`,
   install its dependencies from the lockfile (`pnpm install --frozen-lockfile`)
   and make an empty directory `<rehearsal-home>`. Start the Host from the
   worktree with `SYSTEM_HOME=<rehearsal-home> pnpm host serve` and ask it with
   `SYSTEM_HOME=<rehearsal-home> pnpm --silent system ...`. The installed Host
   is not touched.
2. **Settings.** Write `cordis.patch.yml` in `<rehearsal-home>`:
   - one scratch repository as the only workspace, made for this rehearsal,
     with a Check that takes seconds (`node --test`). A Work's ID follows from
     its request, and its [branch](../../packages/work/README.md#branch-names)
     (the Task's `branch` with its Work suffix, or `system/<work id>` without it)
     is made once: on a
     repository where the same Task was carried from the same commit before,
     by any Host, the Work fails when its branch is made;
   - the `credentials` row with `config.path` set to the `.credentials.yaml` of
     the installed Host home, so the tokens are read where they are. The
     credentials plugin writes that file only when a Coordinator sets or removes a
     credential, which System never does;
   - the Account rows as the installed Host has them, with one difference that
     lets `--tier` choose the Runtime: the Accounts of one Runtime map only
     `economy`, those of the other only `standard`.
3. **Logins in place.** Use the login directories where they are: make
   `accounts` in `<rehearsal-home>` a link to `accounts` of the installed Host
   home, and remove the link afterwards. Never copy a token file or a login
   directory. A Codex login renews its refresh token inside its directory
   ([Runtime](../../packages/runtime/README.md)), so a copy goes stale and can
   sign the original out. A login carries at most its Account's
   `maxConcurrentAttempts` (default 1) within a Host;
   Hosts do not know of each other. Rehearse either while the installed Host has
   no Work running, or give the rehearsal only Accounts the installed Host is not
   running a Work on at that moment (`system work show` names the Workers of its
   running Works).
4. **Works.** Submit, and check what each must show:
   - on each Runtime, one `development` Work whose Task can be met: it ends
     `succeeded` with a passing Check and a report that says `met` for each
     criterion;
   - on one Runtime, a Task with a criterion that cannot be met: it ends
     `failed` naming that criterion;
   - one prose Work, if a prose Workflow is enabled: each step runs on a Worker
     that offers it;
   - one Task that does not fit its Workflow: it is refused, each path named.

   A [replay](../../.agents/replay/README.md) of an entry of the set is one way to supply a Task for this step: it is never published, so it opens no pull request on the repository of the rehearsal.

   Such a rehearsal, four Works whose Tasks take a Worker seconds, takes about
   three minutes.
5. **Afterwards.** Stop the rehearsal's Host by its own process ID, remove the
   `accounts` link, and look for process scopes the run left behind:
   `systemctl --user list-units --all 'dsh-subprocess-*'`.
6. **Update path.** When the update path changed, try `system update` and the
   way back on a scratch home as well: the steps are in
   [Update and go back](setup.md#update-and-go-back).

### Open a copy of the store

The boot trial of `system update` uses an empty store, so it does not show that the
new release reads the records the Host already has. Open a copy of them, on a home
where nothing can run:

1. Make an empty directory `<copy-home>` and copy the store while the Host serves,
   with SQLite's own backup (Node 24):

   ```sh
   node -e 'const { DatabaseSync, backup } = require("node:sqlite"); const [from, to] = process.argv.slice(1); const store = new DatabaseSync(from, { readOnly: true }); backup(store, to).then(() => store.close())' ~/.system/state.sqlite <copy-home>/state.sqlite
   ```

2. Write `cordis.patch.yml` in `<copy-home>` with `disabled: true` for the row of
   every Runtime, every website, `checks` and `verifiers`. Copy neither the operator's settings nor the credentials.
   **A Host continues the unfinished Works of its store**, so with Workers on the copy
   the same Work would run twice. Take the copy when no Work that changes a
   repository is unfinished: its last moves need no Worker.
3. From a worktree at the commit, `SYSTEM_HOME=<copy-home> pnpm host serve`. Then
   `SYSTEM_HOME=<copy-home> pnpm --silent system host status` is `ready` and counts the Works of the installed
   Host, and `system work list` and `work show` read them. A Work that was running
   stays so, with its Attempt under `unconfirmed`.
4. Stop that Host by its process ID and remove `<copy-home>`.

This reads the records. It does not read the attachments, and it does not show that
the release before can read what the new one writes.

On a machine, `system update` carries out the switch of step 3 for the Host's own
code: it boots the new release on a copy of the operator's settings before the
switch, verifies the Host on it afterwards and goes back to the previous release
when that fails ([Update and go back](setup.md#update-and-go-back)). It is not the
rehearsal of step 2: it switches code and proves nothing about records written by
a newer release.

For Coordinator handoff, see [Use System through a client](work-and-clients.md).
