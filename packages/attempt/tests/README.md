# @system/attempt tests

- `lifecycle.test.ts` specifies the attempt lifecycle both Runtimes share with a stand-in turn: the time limit and its reason, cancel
  with partial outputs, a missing declared output, the bounded log.
- `dependencies.test.ts` the cache of `node_modules` and the Sandbox policy that mounts it; `redact.test.ts` secret masking;
  `node.test.ts` the Node a repository asks for; `process.test.ts` the questions asked of a process by ID.
- `boundary.test.ts` the layering: runtime-web and verifiers depend on this package and not on runtime-cli, and this one on nothing above work.

The layer itself (a real Sandbox around a fake agent) is tested where the agent runs: [runtime-cli](../../runtime-cli/tests/README.md) `sandbox.test.ts`.
