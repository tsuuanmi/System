# @system/install tests

- `service.test.ts`: the pure decisions of `system`: the Node choice, the unit text and when init installs
  it, `releaseEntry`, and the supervisor loop (restarts only on exit 75);
- `update.test.ts`: `system update` over fakes: the switch, the checks, revert, the pending install check;
- `build-lock.test.ts`: the rehearsal cache lock: a waiter goes on while the builder lives, a dead builder's lock is taken over;
- `probe-layout.test.ts`: the updater's probe of another release loads the socket paths from `socket.js`, or from `process.js` in a release laid before the Host reshape (N-1);
- `release.test.ts`: `prepareRelease` over a temporary repository and a fake Host.
