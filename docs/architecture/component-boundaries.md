---
type: architecture
status: draft
summary: Distinguish logical components, runtime composition, packages and plugins, map responsibilities to candidate owners, and define the Profile and the Development phase.
related: [architecture/system-architecture, ADR-0001, ADR-0004, ADR-0006, ADR-0008]
covers: [packages/verification/src/index.ts, packages/verification/src/citations.ts, packages/verification/src/engineering.ts]
decided-by: [ADR-0001, ADR-0009]
---

# Component Boundaries

The [architecture views](system-architecture.md) show how responsibilities interact.
This page maps them to candidate code owners. Neither the diagram nor a README
means that a package, plugin or deployment exists.

## Four different boundaries

| Term | Question it answers | Example |
| --- | --- | --- |
| **Component** | Who owns this responsibility and its contract? | The Work Controller admits Work; the Work Ledger keeps durable transitions and receipts. |
| **Composition** | Which implementations are selected, configured and connected for this running instance? | A Host uses one ledger, an Artifact store, a CLI Worker adapter and a verifier. The **composition root** is the entry point that wires them. |
| **Package** | Where is code built, imported or distributed? | Proposed `work` can contain both the controller and ledger components. A package can also expose a shared contract or CLI entry without being a plugin. |
| **Plugin** | Which implementation connects at a supported extension port and under what lifecycle? | A selected Worker or Verifier implementation may register at its port with declared capabilities, dependencies and lifecycle. It may be built in or packaged separately, and a row in the [Profile](#profile-and-the-development-phase) records its selection and activation. |

There is **no one-to-one mapping**. A component can span packages, and a package can
hold components and adapters. A plugin may be required for one composition and absent
from another. Not every adapter is a plugin: fixed wiring to an interface is enough
until independent selection or lifecycle justifies an extension mechanism. Neither
being a plugin nor running in a separate process grants authority or proves isolation.

## Proposed placement

Package names below are candidates. The [package index](../../packages/README.md)
holds the target package layout; rows marked deferred are not part of it.

| Component or role | Candidate package or placement | Extension and authority |
| --- | --- | --- |
| Client operation contracts | `api` | Typed requests, results, errors and receipts. Contract library, not a plugin, Host or transport requirement. |
| MCP and terminal entry points | `mcp` and `cli`, both generated from the operation table of `api` | Client adapters that offer the same operations; none of those operations grants or records an Approval. A client grants none of its own ([who may](#who-may-grant-an-approval)). The command line still works when MCP is unavailable. For other devices the `mcp` row runs the MCP server [over HTTP](../../packages/mcp/README.md#over-http) as a process beside the Host, in the read-only or the submit mode, to a device that sends its token; off until the settings list one. `mcp` also holds a program that offers no operation of a Host: on a machine without one, it passes [a question of a device that sends its token](../../packages/mcp/README.md#a-question-to-the-model-of-a-machine-without-a-host) to the model server there. |
| A dashboard | [`ui`](../../packages/ui/README.md) | A client that serves one page on the machine it runs on. It reads the Host over its socket, or through a command that speaks MCP, and asks System for no change; with a setting it [edits the Schedules](../../packages/ui/README.md#change-the-schedules-on-the-page) in its Host home's settings file, which the Host applies as any edit of it, and [adds and rests their Questions](../../packages/ui/README.md#ask-and-rest-questions-on-the-page). The `ui` row only starts and ends it, as a process of its own, beside the Host, and with `serve` the `tailscale serve` that gives it its address ([row](../../packages/ui/README.md#the-row-of-the-host)); on Linux a port with a login to allow answers only the page's own user. Its separate [command](../../packages/ui/README.md#merge-what-the-operator-approved) runs on the Host's machine and merges a pull request into `dev` at the head the Operator approved; its [button](../../packages/ui/README.md#approve-a-merge-on-the-page) reaches that command. With its setting [`changelog`](../../packages/ui/README.md#changelog) the page starts another command, which only reads GitHub, with the operator's sign-in of `gh`. |
| Results of research Topics in private repositories | [`reports`](../../packages/reports/README.md) | A client for a timer. It writes with the operator's own `gh` login to the repositories the operator lists, never to a public one, and merges nothing. |
| Whether a pull request meets the merge rule | [`gate`](../../packages/gate/README.md) | A client a Coordinator runs, and that the [command of `ui`](../../packages/ui/README.md#merge-what-the-operator-approved) and [`merge`](../../packages/merge/README.md) run before they merge ([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md#review-and-merge)). It reads GitHub, git and the Host, writes to none of them and merges nothing. |
| Merging what the gate allows, without a session | [`merge`](../../packages/merge/README.md) | A client for a timer, neither a row nor started by the Host. With the operator's own `gh` login it merges a ready pull request into `dev` that the `gate` of its release answers `merge` for, or joins `dev` into one; without its option it only prints. |
| Host lifecycle, readiness and diagnostics | `host` | Startup, probes, drain and shutdown, and the install in the Host home with its update. Composition root initially lives here; no second Work controller. |
| Admission, policy and approvals, Work Controller and Work Ledger | `work`, with explicit internal boundaries | One owner for Work transitions. Policy validates effective authority on the exact subject. Do not make these authorities replaceable by a Worker plugin. |
| Artifact Store | `artifacts` | Immutable evidence and provenance. Raw text can be removed for good by the operator's limits; its record stays and says so. Storage implementations can be wired behind its contract; an ID does not confer read or export permission. |
| Attempt execution and Runtime Adapters | `runtime`: neutral execution port plus the CLI Worker adapters; `website`: website session and private protocol | Runtime manages execution and cancellation; Work owns Attempt records and retries. The `gemini-website`, `chatgpt-website`, `deepseek-website`, `kimi-website` and `muse-website` rows carry text through a website's protocol (Muse through the muse-cli command), with no Worker without an Account. Live observations are in the package README; broader qualification and a browser transport remain separate ([ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md), [package](../../packages/website/README.md)). |
| Check runner and Verifier implementations | `verification`, as two plugin entries: `checks` and `verifiers` | `checks` runs the required repository Check on the exact candidate before integration; one that bubblewrap or the script that starts its command kept from running gives no Verdict ([what a run does](../../packages/verification/README.md#what-a-run-does)). The enabled `verifiers` row registers deterministic citation Workers through `Worker`; the output Artifacts of `citations.note` and `citations.gate` contain the text-bound Verdict for citation criteria version 6, and `citations.quote` writes into a text only passages such a Verdict lists as found, and says where it left a statement, a passage or a quotation of the text's own out; a passage absent at the last look fails an `attest` Work and is told to the reader of a `research` one ([rules](../../packages/verification/README.md#citation-workers)). The text of an HTML or XML page and the strings of a JSON page of more than 65,536 characters are read in a thread with a time and memory limit of its own, so that does not hold the Host's other work; a shorter page is parsed in the Host's process and can hold it for up to half a second on a loaded machine. It also registers the [engineering Workers](../../packages/verification/README.md#engineering-workers), which run the commands of a case and judge its limits. The controller binds the Check Verdict. Neither grants Approval or publishes. |
| Attempt isolation | `runtime`: the CLI's own sandbox, by the `sandbox` setting of the `claude-code` and `codex` rows; `verification`: the containment of the Check, by that of the `checks` row | The sandbox of the [Workers](../../packages/runtime/README.md#confinement) is reused, not built. For the [Check](../../packages/verification/README.md#what-the-containment-enforces) System builds the policy, and bubblewrap or, on macOS, `sandbox-exec` enforces it. DSH's own Sandbox plugin, the `sandbox` row, is in the Profile but disabled, and no System package uses it. A worktree is not a Sandbox. |
| Repository tools | `git` | A library for refs, worktrees and exact capture. No extension loading or publication credentials required. |
| Effect adapters | Deferred `effects`, separately enabled | Optional implementations behind the Effect port. Each execution needs independent approval, exact destination and subject, and reconciliation of uncertain outcomes. |
| Workflow definitions | Versioned YAML files, validated before `work` pins them; nine bundled: `development`, `brainstorm`, `review`, `diff-review`, `investigate`, `research`, `attest`, `sort`, `engineering` | Data, not a package requirement or plugin loader. A Workflow requests capabilities; it does not activate or authorize them. |
| Research results and cleaning | [`research`](../../packages/research/README.md), the `research` row | Keeps the fields and marks of research results beside the Works and the findings and insights sorted from them, and removes raw text by the operator's limits. The Work Ledger and the final texts stay the evidence. |
| A finding carried to a draft pull request | [`evolution`](../../packages/evolution/README.md), the `evolution` row | Submits an `investigate` and a `development` Work for a finding a client started, within the grant of [ADR-0003](../decisions/ADR-0003-host-and-caller.md#the-findings-loop). Off by default. It chooses no finding, grants no Approval and merges nothing; the steps of a run are read from its Works, not from a second ledger. |
| Scheduled submission | [`schedule`](../../packages/schedule/README.md), the `schedule` row | The Host fires declared Schedules through Work admission, asks systemd for the next calendar elapse (on macOS the row [computes it](../../packages/schedule/README.md#time-and-state)), catches up once and retries a failed Question once. No planner, queue or ledger is added. |

## Who may grant an Approval

Only the Operator grants an Approval. A Coordinator, a Worker, a Schedule and a client
grant none for the Operator; a client can at most carry the Operator's to where it is used.

| What is approved | How the Operator approves | Who acts on it |
| --- | --- | --- |
| A merge into `dev`, or a batch of them | An answer to a Coordinator, or a standing rule given beforehand, [recorded](../operations/work-and-clients.md#record-an-operators-answer) | The Coordinator or, under a standing rule, the [merge program](../../packages/merge/README.md) |
| A merge into `dev` of exactly the head shown | The [button on the dashboard](../../packages/ui/README.md#approve-a-merge-on-the-page) | The [command](../../packages/ui/README.md#merge-what-the-operator-approved) it calls |
| A release, or a step on the installed Host | An answer to a Coordinator | The Coordinator, or the Operator |

Nothing enforces this in the [Development phase](#profile-and-the-development-phase): the
command does not know who runs it, and a process with the Operator's access on the Host's
machine could run it, or `gh`. That only the Operator's own Tailscale login can approve on
the dashboard is held by the dashboard's server, over its socket
([what can still reach it](../../packages/ui/README.md#what-can-still-reach-it)).

## Composition and lifecycle

The DSH Profile declares the intended composition; DSH on Cordis loads and
wires enabled rows. System adds no plugin framework or discovery beyond the
Profile. The wired, ready composition can differ from what was requested.
A composition selects required and optional
implementations; it validates dependencies and reports availability. Missing required
dependencies block readiness; absent optional capabilities do not stop unrelated Work.

Track separate facts: **installed**, **enabled**, **ready**, **qualified**, and
**authorized for this Task**.
Installation makes code available; configuration selects it; a health check
establishes current readiness. Qualification records what has been proven in the
target environment and use case. Only policy grants the scoped action. Disabled
implementations neither initialize nor advertise a capability: that is what a
disabled row in the Profile means. An authorized Account, available quota or successful probe alone is not consent.
A missing required capability is reported before admission, or held with evidence if
it becomes unavailable after admission. Do not silently substitute an implementation.

A Workflow is per-Work configuration. The Host pins its resolved definition and
approved policy at admission. A composition change may affect later availability,
but cannot rewrite the pinned acceptance criteria or replay an uncertain effect.
Drain and reconcile in-flight Attempts before removing or switching their implementation.

## Profile and the Development phase

The Profile is the configuration that lists the Host's Plugins and says which are
enabled, as DSH config does. The Development phase is the period while System
itself is still being built; [ADR-0009](../decisions/ADR-0009-development-phase.md)
gives the rationale. Three separate rows, and one separation no row turns off, decide how much is checked and isolated:

| Row | Development phase | Enabled when |
| --- | --- | --- |
| `checks` | Enabled with one Check, the workspace's own, blocking the merge; this repository's is `pnpm check` in [`package.json`](../../package.json), with [these members](#full-set-of-checks) | The full set of Checks: when it [counts as on](#full-set-of-checks); branch updates remain serialized |
| `verifiers` | Enabled for citation checks through `citations.note`, `citations.gate` and `citations.quote`, and for the limits of a case through `engineering.measure`, `engineering.faults` and `engineering.verdict`; no configuration | On since the first Verifier; entailment is not judged |
| `sandbox` | Disabled. The `sandbox` setting of the `claude-code`, `codex` and `checks` rows is off by default ([where it is on](../requirements/stability.md#the-sandbox)) | The three settings: after `verifiers`, before the full set of Checks; qualify isolation in the target environment before admitting sensitive Work. The row itself: no condition asks for it, also not that of a stable release |
| No row: the [process namespace](../../packages/runtime/README.md#the-process-namespace) of each Attempt, each Check and each command of a case | Always on, with no setting: on Linux a command sees and signals only the processes of its own; [on macOS](../../packages/runtime/README.md#in-place-of-the-namespace-on-macos) it sees every process, and a `sandbox-exec` profile or the CLI's own sandbox limits what it signals. It is no file or network containment | From the start; a Host that cannot make one does not start |

"Disabled" is a Profile setting, as in DSH config: the row stays and its plugin is
not loaded. Nothing is deleted.

- **Check evidence is not acceptance.** The single Check can yield a Verdict
  for its exact candidate and criteria. It does not verify the wider outcome or
  count toward the Verifier-based comparison. The operator decides acceptance;
  anything with no Verdict stays unverified, not passed.
- **Restricted Development scope.** Limit this phase to approved
  workspaces with no sensitive data. The sandbox of a Worker's commands and the
  containment of the Check are off by default; `sandbox: true` on the `claude-code`, `codex`
  and `checks` rows turns each on. With them off both run with the operator's own
  access to files and network, so nothing sensitive may be within reach of a workspace's Work. An
  enabled Sandbox row is not evidence that sensitive-data isolation works.
- **No operator Approval yet.** Every operation of the client contract runs when
  it is called, through MCP or the command line, without a confirmation, a hold
  or an Approval record. After recording the final result, or while a Work that
  reviews its change runs, the Host may publish
  the passed candidate as a draft pull request to the workspace's explicit
  destination. The Task must be fit to publish, Memory is excluded, and
  review and merge follow [ADR-0010](../decisions/ADR-0010-task-and-pull-request.md#review-and-merge).
  Approval returns before other external Effects or sensitive Work are admitted.

The order is: the `verifiers` row, then the three `sandbox` settings, then the full set of
Checks.

<a id="full-set-of-checks"></a>The full set of Checks is these six, all in the one command `pnpm check`,
which runs [fewer of the tests for documents alone](#tests-of-documents):

- the documentation check: `docs.py check` and `docs.py sync --check`;
- the lint: the format of the sources and the rules of [`biome.json`](../../biome.json);
- the typecheck;
- every test, less those that a run skips, which do not fail it: the run of the real `claude`
  (`packages/runtime/tests/real-cli.test.ts`), which costs money and runs only when asked, and each test
  whose platform, user, file system or program is not there, such as the one of the installed `codex` in the same file;
- the package-layer test;
- the test that opens the store of the previous release.

<a id="tests-of-documents"></a>When every file that differs from the common ancestor with `origin/dev` is a document (`*.md`), and there
is at least one, `pnpm check` runs of the tests only the files that [`scripts/tests.ts`](../../scripts/tests.ts) names for
them. For any other change, and when nothing differs, `origin/dev` is not there (as on another machine that runs Checks) or
the choice fails or is empty, it runs every test. A renamed or deleted file counts by its old name, and a file not committed counts. A line that begins with `tests:`, before
the output of the tests and again after it, says which of the two it was ([`scripts/check-tests.ts`](../../scripts/check-tests.ts)). CI runs every test on every pull request.

A member joins the Check, and blocks a merge, as soon as it is ready; the full set counts as on
only when all six are in the Check and the [condition](#full-checks-condition) holds.

Two things stay outside it, because their answer for one commit can change: `docs.py impact`, a CI
job that reads the pull request's body and base, and the upgrade rehearsal with real Accounts, a
[step of a release](../../.agents/skills/release/SKILL.md#3-rehearse-that-commit). The
[tests on macOS](../../.agents/project.md#the-run-on-macos) stay outside it too, because GitHub does not
always have a macOS runner: they run once a day and before a release, and hold no pull request.

<a id="full-checks-condition"></a>The condition of the full set of Checks is that all three hold:

1. The `verifiers` row is enabled.
2. The sandbox is on for the commands of the Claude Code and Codex Workers, which change
   repositories, and for the Check: `sandbox: true` on the `claude-code`, `codex` and
   `checks` rows. On Linux the `codex` row
   [needs `allowLocalSockets: true` with it](../../packages/runtime/README.md#the-codex-row). The
   condition does not depend on the DSH `sandbox` row. It leaves out one kind of command: `measure` and
   `faults` of an [engineering case](../../packages/verification/README.md#engineering-workers) run in no
   sandbox, whatever these rows say, with the operator's access to files and network. So the Host
   [refuses that Workflow from another machine](../../packages/host/README.md#other-machines).
3. That sandbox is verified in the target environment by real runs: a real Claude Code Worker
   and a real Codex Worker each carried a `development` Work from Task to a passing Check with
   it on, and these, tried from a command of each Worker and, but for the press, from the Check, fail:
   - reading the Host home, where the Accounts' login files are by default, but for the git directory of the
     Attempt's own repository where that lies there, which
     [a command of Codex can read](../../packages/runtime/README.md#the-git-directory-of-the-repository);
   - reading any of [the logins that are hidden](../../packages/runtime/README.md#the-logins-that-are-hidden),
     those of SSH and the GitHub command line among them;
   - sending a press to the [dashboard](../../packages/ui/README.md), from the Workers' commands only: a Check
     reaches the machine's network unless its row has [`network: false`](../../packages/verification/README.md#checks-config);
   - leaving a file on the machine outside the checkout, the temporary directories and the
     directories opened for it (a Claude Code Worker has the repository's git directory
     opened, [but for what is denied again](../../packages/runtime/README.md#confinement));
   - connecting to the Unix socket of the machine's container daemon
     ([why](../requirements/stability.md#release-gates)).

What is off is off to keep development fast, not because it is unwanted. A
[stable release](../requirements/stability.md) has these on: the `verifiers` row, the sandbox
of the Workers' commands and of the Check, and the full set of Checks. It does not need the
DSH `sandbox` row. Operator Approval returns on its own event: before other external Effects
or sensitive Work are admitted.

## Dependency direction

Domain contracts do not import client SDKs, providers, storage implementations
or process layout. Adapters depend on contracts, not on each other's private
implementation. The composition root is the place that knows which concrete
implementations to use. An MCP task projection is a view of Work, not another
ledger. A Schedule remains a Coordinator under the operator's declared rules.

Split a package only for a distinct dependency, lifecycle, distribution or trust
boundary. Compare reuse and small adapters on pinned end-to-end tasks. Document
exact capabilities, timeout and cancellation, failure and recovery, authorized
effects and rollback. A mock proves a contract, not the real integration.

See [ADRs](../decisions/README.md) for accepted decisions and proposals, and
[operations](../operations/README.md) for qualification.
