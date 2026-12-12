---
description: "The library that runs one attempt of an external process for every Runtime, for maintainers of Runtimes
and verifiers."
kind: "package-reference"
---

# @system/attempt

## Summary

`@system/attempt` is a library (ADR-0017 decision 2), not a Cordis plugin: it has no `apply`, no `Config` and no row in
the bundle. It holds what runs one attempt of an external process, whichever Runtime runs it.
[runtime-cli](../runtime-cli/README.md)
(the agent CLIs), [runtime-web](../runtime-web/README.md) (the ChatGPT website) and [verifiers](../verifiers/README.md)
(confined check runs) import it; it imports only [artifacts](../artifacts/README.md), [git](../git/README.md),
[work](../work/README.md) and the DSH subprocess types, never a row. What stays in runtime-cli: the Accounts, the
adapters of each CLI, `agentWorker` (which uses all of the above) and the Runtimes' abilities. The web Runtime's
ability `web.search` is declared by Claude Code in runtime-cli and by runtime-web, not by an attempt.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Import it from `runtime-cli`, `runtime-web` or `verifiers`; [index.ts](src/index.ts) is the whole public surface.

### Attempt lifecycle

`runAttempt` and `TurnContext` ([lifecycle.ts](src/lifecycle.ts)): the attempt lifecycle, written once. A Runtime gives
only its
turn; the lifecycle prepares the workspace, applies the optional time and stall limits, maps a cancel, stores the
redacted log and
prompt as Artifacts and captures the declared outputs.

### Workspace

Capture reads each `out/<slot>` file with `readSafe` ([safe-read.ts](src/safe-read.ts)), which checks the opened
descriptor (no symlink, nothing outside `out/`, a regular file with one link) through Linux `/proc/self/fd`, reads it
once and closes it. A refused required slot fails the attempt as a missing one with `refused: slot=cause` in the reason
and without `retryable` (provisional; the retry policy is unsettled); a refused optional slot is omitted; a missing or
empty slot behaves as before. Other platforms are not verified.

`Workspace`, `prepare`, `capture`, `cleanup`, `mediaTypeOf` ([workspace.ts](src/workspace.ts)): the attempt
directory
(`home/`, read-only `in/`, `out/`, and `work/`, a detached worktree of the input commit), and `linkDependencies`
([dependencies.ts](src/dependencies.ts)): a sandboxed attempt's `node_modules`, linked from a cache keyed by the base's
lockfile hash. `prepare` takes the attempt's abort signal and passes it to the install (the real `corepack` call and an
`install` stand-in); a failure after the worktree was added (the install, a carried change) removes its registration,
lock and the attempt directory, then rethrows, and an aborted install leaves no temporary or completed cache entry. The
signal ends the direct `corepack` child only: its descendants are not signalled. The workspace knows nothing of a Work's steps: the prompt text and the layout of a reopened step's inputs
(the failure files, the carry-over of a previous change, given to `runAttempt` as `Reopen`) are runtime-cli's
([prompt.ts](../runtime-cli/src/prompt.ts), [reopen.ts](../runtime-cli/src/reopen.ts)).

### Sandbox policy

`attemptPolicy`, `attemptSandbox`, `hostRelease`, `liesIn`, `sandboxPolicy`, `startCommand`, `realHost` ([sandbox.ts](src/sandbox.ts)): the policy of DSH's Sandbox
around an
attempt, from the host's facts as arguments; what exactly is bound is stated once in that file's header. It is
confinement of a
workspace, not of a Runtime, so verifiers confine check runs with it too. `Confiner` is the part of `ctx.sandbox` System
calls.

### Spawning and process identity

-  `Spawner`, `SpawnSpec` ([process.ts](src/process.ts)), `subprocessSpawner`, `lazyVersion` ([spawner.ts](src/spawner.ts)):
  the spawn seam over the DSH subprocess service, and the lazy `<command> --version` ask.
-  `recordingPid`, `readIdentity`, `startOf`, `parentOf`, `processAlive`, `exited` ([process.ts](src/process.ts)): the
  identity a
  recording shell writes before it starts the CLI, and the questions asked of a process by ID (Linux `/proc`, never
  message text). A
  start time recorded with the ID tells a reused ID from the process.

### Redaction

`maskValues`, `redactString`, `redactValue`, `redactLog` ([redact.ts](src/redact.ts)): secrets masked wherever an
attempt's log,
prompt, reason and summary carry them.

### Node discovery

`nodeBin`, `satisfies`, `installedNodes` ([node.ts](src/node.ts)): the Node a repository's `engines.node` asks for, for
the PATH of a
check and of a Worker alike; `scripts/node-bin.ts` prints it.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/lifecycle.ts`](src/lifecycle.ts) | `runAttempt`, `TurnContext` |
| [`src/workspace.ts`](src/workspace.ts) | `Workspace`, `prepare`, `capture`, `cleanup`, `mediaTypeOf`, `Reopen` |
| [`src/dependencies.ts`](src/dependencies.ts) | `linkDependencies` |
| [`src/sandbox.ts`](src/sandbox.ts) | `attemptPolicy`, `attemptSandbox`, `hostRelease`, `liesIn`, `sandboxPolicy`, `startCommand`, `realHost` |
| [`src/spawner.ts`](src/spawner.ts) | `subprocessSpawner`, `lazyVersion`, `CAPTURE_CUT_MARKER` |
| [`src/process.ts`](src/process.ts) | `Spawner`, `SpawnSpec`, `Confiner`, `recordingPid`, `readIdentity`, `startOf`, `parentOf`, `processAlive`, `exited` |
| [`src/redact.ts`](src/redact.ts) | `maskValues`, `redactString`, `redactValue`, `redactLog` |
| [`src/node.ts`](src/node.ts) | `nodeBin`, `satisfies`, `installedNodes` |

### Tests

[tests](tests/README.md) cover the lifecycle with a stand-in turn, the dependency cache, redaction, Node discovery and the process questions. The layer itself (a real Sandbox around a fake agent) is tested where the agent runs: [runtime-cli](../runtime-cli/tests/README.md) `sandbox.test.ts`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0017](../../docs/decisions/ADR-0017-plugin-boundaries-follow-dsh-seams.md) - why this is a library, not a plugin.
- [`@system/runtime-cli`](../runtime-cli/README.md) and [`@system/runtime-web`](../runtime-web/README.md) - the
  Runtimes that run a turn inside the lifecycle.
- [`@system/verifiers`](../verifiers/README.md) - confines check runs with the Sandbox policy.
- [`@system/git`](../git/README.md) - the worktree and capture the workspace uses.
- [source notes](src/README.md).

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [@system/mcp](../mcp/README.md) owns what a session sees. The prompt of an attempt is written by [runtime-cli](../runtime-cli/README.md) or [runtime-web](../runtime-web/README.md); this package stores it as an Artifact, redacted.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Process questions are Linux-only** — `readIdentity`, `startOf` and `parentOf` read `/proc`.
