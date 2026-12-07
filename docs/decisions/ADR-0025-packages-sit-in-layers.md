---
id: ADR-0025
type: decision
status: accepted
date: 2026-12-02
summary: "The packages sit in seven layers and a package depends only on a lower one (the bundle on testing is the one same-layer edge); `@system/attempt` holds what runs one attempt of a process for runtime-cli, runtime-web and verifiers; the Host client lives in `@system/host-protocol` and the bundled-Workflow reader in `@system/workflows`; `scripts/tests/package-layers.test.ts`, the `layers` check, enforces the table and is a Gate path."
related: [ADR-0017, ADR-0022, ADR-0024, ADR-0015]
---

# Packages sit in layers

Settled by the operator on 2026-12-02 (Intent `9c880c6e72c4`, wave 2), after that day's package, repeated-call and
dependency-graph reviews.

## Context

The reviews found a hidden cycle: `@system/schedule` and `@system/mcp` depended on `@system/cli` for the Host
client, so the cli loaded them by file path. `@system/runtime-web` and `@system/verifiers` depended on
`@system/runtime-cli` only for the code that runs one attempt (workspace, spawner, redaction, Node discovery,
process liveness), and runtime-web carried its own copies of some of it. Tests of low packages imported the source of
higher ones. Nothing said which edges were allowed, so each new one looked as good as the last.

## Decision

1. **Seven layers.** A package may depend on packages of a lower layer only, in its package.json and in every import of
   its files, by name or by a relative path into another package:

   | Layer | Packages |
   |---|---|
   | 0 | artifacts, git, workflows |
   | 1 | work, context |
   | 2 | host-protocol, attempt |
   | 3 | runtime-cli, runtime-web, verifiers, effects, doctor, bootstrap, install |
   | 4 | host, mcp, schedule |
   | 5 | cli |
   | 6 | bundle, testing |

   The one same-layer edge is the bundle on testing (ADR-0024 decision 3: the bundle resolves the fake-workers plugin).
   Tests may use the shared stand-ins of `@system/testing` (`packages/testing/support`); a test that composes packages
   above its own belongs to `@system/testing`. Code that runs declares in its package.json every package it imports.
2. **`@system/attempt` (layer 2)** holds what runs one attempt of an external process: `runAttempt`, the Workspace, the
   spawner, redaction, the Sandbox policy of a Workspace, Node discovery and process liveness (`processAlive`,
   `parentOf`, `startOf`). runtime-cli, runtime-web and verifiers use it; none of them depends on another.
3. **Seams moved down.** The Host client is `@system/host-protocol/client`; the bundled-Workflow reader is
   `@system/workflows`; the `system items carry` command line is the cli's, and schedule exports functions only. The
   cli imports schedule and mcp by name.
4. **Enforced by a check.** [`scripts/tests/package-layers.test.ts`](../../scripts/tests/package-layers.test.ts) holds
   this table and reads imports with the TypeScript compiler's preprocessor; the `layers` check of
   `.system/checks.yaml` runs it, and the test file is a Gate path, so a Work that changes the table is held for the
   operator. A new package fails the check until it has a layer here and there.

## Consequences

- A package can be changed or tested knowing only the layers below it; a cycle cannot come back unnoticed.
- The table is written twice, here and in the test; the test is the one that binds, and a change to it needs this ADR
  amended in the same change.
- `packages/install/bin/*.mjs` run unbuilt and still call git themselves; they are outside "every git call goes
  through `@system/git`" until they can import a built package.
- Standards considered: a layered architecture with a strict downward rule (adopted); dependency-cruiser and ESLint's
  `import/no-cycle` (rejected: a new dependency for a rule a short test states, and no-cycle allows upward edges that
  are not yet cycles); TypeScript project references alone (they reject cycles, not upward edges).

## Amended 2026-12-03: the names

The operator settled (Intent `f9bb7855e631`) that three packages are renamed, npm name and directory together, and a
naming rule for every package:

| Was | Is |
|---|---|
| `@system/host-process` (packages/host-process) | `@system/host-server` (packages/host-server) |
| `@system/mcp-server` (packages/mcp-server) | `@system/mcp` (packages/mcp) |
| `@system/test` (packages/test) | `@system/testing` (packages/testing) |

The layer table above uses the names of the second amendment below. The rule:

- A domain term stays bare (`work`, `artifacts`, `host`, `mcp`, `schedule`); a role is a suffix (`-server`, as in
  `host-server`, the process that serves what `host` defines); there is no `-utils`.
- The npm name equals the directory name (`@system/<directory>`).
- A package rename never changes a Cordis row id: the operator's profile names row ids (`system-host`), so only the
  `name:` of the row in `packages/bundle/cordis.patch.yml` changes.

The same change moved the Host's socket paths (`socketPath`, `operatorSocketPath`) to `@system/host/socket`, where the
thin client and the updater read them, and `serveHost` to `@system/host-server`. For one release the previous
layout still
answers: `packages/host/src/process.ts` re-exports the socket paths (the previous updater loads it by path), and the
updater probes a release by `lib/socket.js` with a fallback to `lib/process.js`.

## Amended 2026-12-03: host-protocol and host

The operator settled that the names match [GLOSSARY.md](../../GLOSSARY.md): a Host is "the one long-lived System
process", and the glossary says to avoid "server". Two packages stay, renamed, npm name and directory together:

| Was | Is |
|---|---|
| `@system/host` (packages/host): the JSON-RPC protocol, the operation table, the client; layer 2 | `@system/host-protocol` (packages/host-protocol) |
| `@system/host-server` (packages/host-server): the Host process, Cordis row `system-host`; layer 4 | `@system/host` (packages/host) |

`host-protocol` keeps the subpath exports `./client`, `./operations`, `./process` and `./socket`. The Cordis row id
`system-host` does not change (the rule above). The rename was done in that order, protocol first, so no import was
ever ambiguous. The `-server` suffix of the first amendment is retired for `host`: the package that is the process
takes the bare domain term.

Merging the two into one package was rejected: it breaks the layer rule. `install` (layer 3) imports the operation
table and the client to ask a running Host to stop, and it may not depend on layer 4, where the process sits. For one
release the updater still probes a release that holds the client in `packages/host` (`loadHostApi`).

## Amended 2026-12-03: web-driver folded into runtime-web

`@system/web-driver` is folded into `@system/runtime-web` (operator): runtime-web was its only importer, so the layer-0
row had no other reader. Its source is `packages/runtime-web/src/driver/`, its UI maps `packages/runtime-web/ui/`. The
layer table above no longer lists it.

## Proposed 2026-12-07 amendment: context as an L1 library (draft PR)

The operator requested a new `@system/context` package to evaluate source-preserving context views alongside stronger evidence-quality reporting. This paragraph records the **proposed amendment while the PR is open**; the binding seven-layer rule remains unchanged and acceptance requires reviewing/merging the Gate-path modification.

- Add `context` to **L1**, next to `work`, with an implementation that imports **only** the L0 `@system/artifacts/contract` types. Neither L1 package depends on the other.
- `@system/context` is a library, not a Cordis row; it does not introduce a second event ledger or Artifact store, and the shipped `system` profile stays unchanged.
- The new code is opt-in and unmounted. The layer table above and [`scripts/tests/package-layers.test.ts`](../../scripts/tests/package-layers.test.ts) are changed together so no invalid edges are silently permitted.
- Proof coverage remains a read-only helper in `@system/verifiers`, with Work/Verdict acceptance and the stable release v2 scope unchanged. See [architecture](../architecture/context-and-proof-coverage.md).
