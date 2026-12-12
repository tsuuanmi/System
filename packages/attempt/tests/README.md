# @system/attempt tests

- `lifecycle.test.ts` specifies the attempt lifecycle both Runtimes share with a stand-in turn: the time limit and its reason, cancel
  with partial outputs, a missing declared output, the bounded log.
- `prepare-failure.test.ts` a preparation that fails after the worktree was added, and the signal that reaches the install;
  `capture.test.ts` the refusal of unsafe `out/<slot>` files.
- `dependencies.test.ts` the cache of `node_modules` and the Sandbox policy that mounts it; `release.test.ts` the release and the
  host paths the Sandbox policy binds; `redact.test.ts` secret masking; `node.test.ts` the Node a repository asks for;
  `process.test.ts` the questions asked of a process by ID.

The layer itself (a real Sandbox around a fake agent) is tested where the agent runs: [runtime-cli](../../runtime-cli/tests/README.md) `sandbox.test.ts`.
