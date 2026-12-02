# @system/attempt

A library (ADR-0017 decision 2), not a Cordis plugin: it has no `apply`, no `Config` and no row in the bundle.
It holds what runs one attempt of an external process, whichever Runtime runs it. [runtime-cli](../runtime-cli/README.md)
(the agent CLIs), [runtime-web](../runtime-web/README.md) (the ChatGPT website) and [verifiers](../verifiers/README.md)
(confined check runs) import it; it imports only [artifacts](../artifacts/README.md), [git](../git/README.md), [work](../work/README.md)
and the DSH subprocess types, never a row.

- `runAttempt` and `TurnContext` ([lifecycle.ts](src/lifecycle.ts)): the attempt lifecycle, written once. A Runtime gives only its
  turn; the lifecycle prepares the workspace, applies the optional time and stall limits, maps a cancel, stores the redacted log and
  prompt as Artifacts and captures the declared outputs.
- `Workspace`, `prepare`, `capture`, `cleanup`, `prompt`, `mediaTypeOf` ([workspace.ts](src/workspace.ts)): the attempt directory
  (`home/`, read-only `in/`, `out/`, and `work/`, a detached worktree of the input commit), and `linkDependencies`
  ([dependencies.ts](src/dependencies.ts)): a sandboxed attempt's `node_modules`, linked from a cache keyed by the base's lockfile hash.
- `attemptPolicy`, `sandboxPolicy`, `startCommand`, `realHost` ([sandbox.ts](src/sandbox.ts)): the policy of DSH's Sandbox around an
  attempt, from the host's facts as arguments; what exactly is bound is stated once in that file's header. It is confinement of a
  workspace, not of a Runtime, so verifiers confine check runs with it too. `Confiner` is the part of `ctx.sandbox` System calls.
- `Spawner`, `SpawnSpec`, `subprocessSpawner`, `lazyVersion`, `DRAIN_MS` ([spawner.ts](src/spawner.ts), [process.ts](src/process.ts)):
  the spawn seam over the DSH subprocess service, and the lazy `<command> --version` ask.
- `recordingPid`, `readIdentity`, `startOf`, `parentOf`, `processAlive`, `exited` ([process.ts](src/process.ts)): the identity a
  recording shell writes before it starts the CLI, and the questions asked of a process by ID (Linux `/proc`, never message text). A
  start time recorded with the ID tells a reused ID from the process.
- `maskValues`, `redactString`, `redactValue`, `redactLog` ([redact.ts](src/redact.ts)): secrets masked wherever an attempt's log,
  prompt, reason and summary carry them.
- `nodeBin`, `satisfies`, `installedNodes` ([node.ts](src/node.ts)): the Node a repository's `engines.node` asks for, for the PATH of a
  check and of a Worker alike; `scripts/node-bin.ts` prints it.

What stays in runtime-cli: the Accounts, the adapters of each CLI, `agentWorker` (which uses all of the above) and the Runtimes' abilities.
The web Runtime's abilities (`web.search`, `web.browse`) are runtime-web's, not an attempt's.
