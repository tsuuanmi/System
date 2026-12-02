# Tests

Unit tests of `@system/test` itself (run by `corepack pnpm test`):

- [smoke-sets.test.ts](smoke-sets.test.ts) — every smoke file is in exactly one of `smoke`, `smoke:full`, `test:web` and the install-guide check.
- [layer-gate.test.ts](layer-gate.test.ts) — the layer tests' skip decision ([layer-gate.ts](../support/layer-gate.ts)).
- [repo.test.ts](repo.test.ts) — the git-repository builder ([repo.ts](../support/repo.ts)), also under a hostile global git config.
- [copy-release.test.ts](copy-release.test.ts) — `copyRelease` ([cli.ts](../support/cli.ts)) works where `/tmp` is another device.
- [config-schema.test.ts](config-schema.test.ts), [config-schema-runtimes.test.ts](config-schema-runtimes.test.ts) — the profile's rows through a real Loader: a wrongly typed `Config` of `artifacts`, `work`, `effects`, `verifiers`, `runtime-cli` and `runtime-web` is refused at activation, naming the field, and the schema defaults are today's. They load other packages' sources, so they live here; the packages are devDependencies of `@system/test`, which is how the `unit` check selects them ([config-schema-selection.test.ts](../../../scripts/tests/config-schema-selection.test.ts)).
