# @system/host

The `system-host` row ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)):
provides the `hostProcess` service that `system host` (the argv parsing stays in
[`@system/cli`](../cli/README.md)) runs. `run()` starts the Host core of the `work` row on the
home, serves the operation table of [`@system/host-protocol`](../host-protocol/README.md) on its sockets, and ends
on SIGTERM or SIGINT (status 0) or on new code on disk (`UPGRADE_EXIT`).

**Injects**, each declared optional, so a composition without one still starts and `run()` names
what is missing: `work`, `artifacts` and `capabilities` (needed to serve), `credentials` (see below).

- The `credentials.*` operations are served only while the `credentials` row is mounted; with it
  disabled the Host boots and answers them as unknown methods.
- `workflowFile`, `workersView` and `releaseHolds` are the services the operation table reads. A
  Workflow file not in the input's base commit comes from [`packages/workflows`](../workflows).

For one release (N-1), `index.ts` (`VERSION`, `connectHello`, `tableOf`), `socket.ts` and `operations.ts` re-export
`@system/host-protocol`: the previous release's `system update` and clients import them from `packages/host/lib/` by path.

[tests](tests) run them without a booted profile; `system host` as a process is covered by the
[smoke tests](../testing/smoke/README.md) (`host-process.test.ts`).
