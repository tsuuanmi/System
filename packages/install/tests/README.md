# @system/install tests

- `service.test.ts`: the pure decisions of `system`: the Node choice, the unit text and when init installs
  it, `releaseEntry`, and the supervisor loop (restarts only on exit 75);
- `update.test.ts`: `system update` over fakes: the switch, the checks, revert, the pending install check;
- `release.test.ts`: `prepareRelease` over a temporary repository and a fake Host.
- `copy-release.test.ts`: `copyRelease` (test-support), which the update smoke tests use, works when `/tmp` is on another device than the checkout, as in the Sandbox.
