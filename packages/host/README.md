---
description: "The system-host row: the Host process behind `system host`, for operators and maintainers of the
composition and the update path."
kind: "package-reference"
---

# @system/host

## Summary

`@system/host` is the `system-host` Cordis row
([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)). It provides the
`hostProcess` service that `system host` runs. `run()` starts the Host core of the `work` row on the home, serves the
operation table of [`@system/host-protocol`](../host-protocol/README.md) on its sockets, and ends on SIGTERM or SIGINT
(status 0) or on new code on disk (`UPGRADE_EXIT`). It does not parse `system host` arguments (that stays in
[`@system/cli`](../cli/README.md)), define the table or the transport (`@system/host-protocol`), or run Work itself
(`work` does).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

`system host` calls `hostProcess.run()` on the effective composition. The row takes no configuration (its `Config` is an
empty object).

### Composition

The row in [`packages/bundle/cordis.patch.yml`](../bundle/cordis.patch.yml):

```yaml
    - id: system-host
      name: '@system/host'
```

**Injects**, each declared optional, so a composition without one still starts and `run()` names what is missing:
`work`, `artifacts` and `capabilities` (needed to serve), `credentials` (see below).

### Serving rules

- The `credentials.*` operations are served only while the `credentials` row is mounted; with it disabled the Host boots
  and answers them as unknown methods.
- `workflowFile`, `workersView` and `releaseHolds` are the services the operation table reads. A Workflow file not in
  the input's base commit comes from [`packages/workflows`](../workflows).

### N-1 re-exports

For one release (N-1), `index.ts` (`VERSION`, `connectHello`, `tableOf`), `socket.ts` and `operations.ts` re-export
`@system/host-protocol`: the previous release's `system update` and clients import them from `packages/host/lib/` by
path.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The row (`name`, `Config`, `apply`), `run`, `workflowFile`, `workersView`, `releaseHolds`, and the N-1 re-exports |
| [`src/contract.ts`](src/contract.ts) | The `hostProcess` service type (`HostProcessService`), exported as `@system/host/contract` |
| [`src/serve.ts`](src/serve.ts) | `serveHost` (the table on the sockets of `@system/host-protocol/socket`, the timer that notices new code, the upgrade and its `upgrade.json` handoff), `exitWithin`, `UPGRADE_EXIT` |
| [`src/socket.ts`](src/socket.ts), [`src/operations.ts`](src/operations.ts) | N-1 re-exports of `@system/host-protocol/socket` and `/operations` |

### Tests

[tests](tests/README.md) run with `node --test` and no booted profile. `system host` as a process is covered by the [smoke tests](../testing/smoke/README.md) (`host-process.test.ts`).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md) - why the Host is its own
  package.
- [Host architecture](../../docs/architecture/host.md) - the lock, the commit lane, upgrading on new code.
- [`@system/host-protocol`](../host-protocol/README.md) - the table and the transport this row serves.
- [`@system/install`](../install/README.md) - the hold and the pending install check this row follows at start.
- [`@system/cli`](../cli/README.md) - parses `system host`.
- [source notes](src/README.md) and [test notes](tests/README.md).

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [@system/mcp](../mcp/README.md) owns what a session sees.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **N-1 re-exports** — the re-exports of `@system/host-protocol` in `index.ts`, `socket.ts` and `operations.ts` stay for
  one release; the release after the one that renamed host-server to host removes them.
