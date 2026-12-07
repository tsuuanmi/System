# @system/verifiers tests

Both verifiers against real git repositories, a local HTTP server and the
real Artifact store over in-memory tables. The booted profile is covered by
[packages/testing/smoke/verify.test.ts](../../testing/smoke/README.md).

- `coverage.test.ts`: independent oracle matching, wrong subject/criteria, quote presence versus claim support, missing/corrupt evidence, no oracle and failure-over-pass behavior (no Work acceptance change).
