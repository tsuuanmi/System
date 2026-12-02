# @system/app tests

Unit tests run with `node --test` (Node 24 strips the types). They use fake
hosts only; the booted profile is covered by the [smoke test](../smoke/README.md).

- `missing-service.test.ts`: `system host` without the host-process row names the missing service and exits 1.
- `copy-release.test.ts`: `copyRelease` (test-support), which the update smoke tests use, works when `/tmp` is on another device than the checkout, as in the Sandbox.
