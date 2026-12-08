# Tests

Unit tests of `@system/testing` itself (run by `corepack pnpm test`):

- [smoke-sets.test.ts](smoke-sets.test.ts) — every smoke file is in exactly one of `smoke`, `smoke:full`, `test:web` and the install-guide check.
- [entry-coverage.test.ts](entry-coverage.test.ts) — every Host operation and `system` command is driven by a file under `smoke/`; [entry-exemptions.json](entry-exemptions.json) lists today's uncovered names with reasons and may only shrink (Item entry-1).
- [install-lock.test.ts](install-lock.test.ts) — the browser-install lock ([install-lock.ts](../support/install-lock.ts)): a lock released between the refused take and the look at it is taken at the next try, a stale one is removed, a refusal other than `EEXIST` is thrown.
- [layer-gate.test.ts](layer-gate.test.ts) — the layer tests' skip decision ([layer-gate.ts](../support/layer-gate.ts)).
- [repo.test.ts](repo.test.ts) — the git-repository builder ([repo.ts](../support/repo.ts)), also under a hostile global git config.
- [copy-release.test.ts](copy-release.test.ts) — `copyRelease` ([cli.ts](../support/cli.ts)) works where `/tmp` is another device.
- [config-schema.test.ts](config-schema.test.ts), [config-schema-runtimes.test.ts](config-schema-runtimes.test.ts) — the profile's rows through a real Loader: a wrongly typed `Config` of `artifacts`, `work`, `effects`, `verifiers`, `runtime-cli` and `runtime-web` is refused at activation, naming the field, and the schema defaults are today's. They load other packages' sources, so they live here; the packages are devDependencies of `@system/testing`, which is how the `unit` check selects them ([config-schema-selection.test.ts](../../../scripts/tests/config-schema-selection.test.ts)).
- [reload.test.ts](reload.test.ts) — reloading the `verifiers` plugin through a real Loader while `artifacts` stays up registers its kinds again without a duplicate-kind error (it loads `verifiers` over `work` and `artifacts`, so it is not a test of `work`).
- [host-upgrade.test.ts](host-upgrade.test.ts) — a supervised Host on new code (injected hash): the install's supervisor (`install/bin/service.mjs`) over the Host's `serveHost`. It starts nothing new, exits 75 after its held attempt finishes, and the next Host serves the new version and runs the Works queued meanwhile; a client calling during the swap succeeds after its retry; a hello from the new code upgrades an idle Host; a change seen once is ignored; a stop while draining exits 0.
