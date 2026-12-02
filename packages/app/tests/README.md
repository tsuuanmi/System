# @system/app tests

Unit tests run with `node --test` (Node 24 strips the types). They use fake
hosts only; the booted profile is covered by the [smoke test](../smoke/README.md).

- `forwarder.test.ts`: `bin/system` runs the same code as the bin-field entry of `@system/cli` (both go in release B of ADR-0024).
- `copy-release.test.ts`: `copyRelease` (test-support), which the update smoke tests use, works when `/tmp` is on another device than the checkout, as in the Sandbox.
