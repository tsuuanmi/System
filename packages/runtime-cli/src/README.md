# @system/runtime-cli source

- [adapters/](adapters/README.md) — one adapter per CLI Runtime (invocation, auth staging, parse, progress, summary, quota reader, identity) and the registry.
- [quota.ts](quota.ts) — the shared part of the quota readers: `QuotaReport`/`QuotaWindow`, the cache, the JSON Schema compiler, the probe process (`exchange`, `cliVersionOf`) and the failure shape. [quota/](quota/): one reader per vendor (`claude-code.ts`, `codex.ts`, `antigravity.ts`), each plugging into `quota.ts`; the adapter of a Runtime chooses it, and `quota.ts` imports none.
- [runtimes.ts](runtimes.ts) — the Runtime names, abilities and the invocation and parse types. The attempt lifecycle, workspace, Sandbox policy, spawner, redaction and Node discovery are [@system/attempt](../../attempt/README.md).
- [agent.ts](agent.ts) — one account as a `WorkerPort`, behind a `Spawner` seam.
- [index.ts](index.ts) — the Cordis row (it exports only `apply`, `name`, `inject`, `Config`): accounts, DSH subprocess and credentials; the `web` Accounts are the runtime-web row's.
- [contract.ts](contract.ts) — what other packages import (`@system/runtime-cli/contract`, ADR-0017): the `QuotaReport` type.

See the [package README](../README.md).
