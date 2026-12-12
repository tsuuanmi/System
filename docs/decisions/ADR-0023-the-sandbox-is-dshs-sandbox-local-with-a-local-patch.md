---
id: ADR-0023
type: decision
status: accepted
date: 2026-12-01
summary: The Sandbox of a CLI Worker's Attempt is DSH's dsh-sandbox-local with a local patch adding hidden, read-only and single-file roots; the policy is an allowlist that hides the home and $DSH_HOME/system and opens only what the Attempt needs; the patch is kept with no upstream Discussion; an enforcement other than full is refused.
related: [ADR-0016, ADR-0004]
---

# The Sandbox is DSH's dsh-sandbox-local with a local patch

Amends [ADR-0016](ADR-0016-the-gate-is-enforced-by-reachability.md) decision 2 (what the layer is and what it hides
and binds); its decisions 1, 3 and 4 stand. The moves are Items sbx-1 to sbx-4 in [.system/items/](../../.system/items/).
"Sandbox" is the [GLOSSARY](../../GLOSSARY.md) term.

## Context

- ADR-0016 put one bubblewrap layer of System's own around a CLI Runtime's process. DSH ships `dsh-sandbox-local`
  with the same engine, a report of `full` or `partial` enforcement and a Landlock runner, but its policy has no
  hidden roots, read-only roots or single-file binds
  ([RES-0022](../research/RES-0022-dsh-plugins-cli-driving-and-the-scheduled-session.md),
  Sandbox). Two implementations of the same mounts would drift.

## Decision

1. **The Sandbox is `ctx.sandbox`**, DSH's `dsh-sandbox-local` mounted as the bundle's `sandbox-local` row.
   System no longer builds bubblewrap arguments; it builds a policy (`adapters/sandbox.ts`) and calls `confine`.
2. **The policy is an allowlist.** Hide the passwd home and `$DSH_HOME/system`; open only what the Attempt needs: the
   Attempt root and the git common dir writable, the toolchain, git's `config` and `hooks/` read-only, the links to
   Account state as single writable files. Reading is not harmless: a Worker that can only read a secret can still
   send it over the network, which is kept. So what is not opened is hidden, not merely made read-only.
   [ADR-0032](ADR-0032-the-sandbox-hides-every-home.md) widens "the passwd home" to the directory that holds
   the homes.
3. **A local patch** of `@deepseek-ai/dsh-sandbox-local` (`pnpm patch`, in `patches/`) adds the policy fields
   `hiddenRoots`, `readOnlyRoots` and `writableFiles`, as the storage-sqlite patch is kept. It is **kept with no
   upstream Discussion**: the Operator decided not to ask DSH for the fields; each DSH version bump re-applies it and
   runs `packages/runtime-cli/tests/sandbox.test.ts` ([patches/README.md](../../patches/README.md)).
4. **`partial` is refused.** A runner that cannot hide a path (Landlock, Seatbelt) reports `partial` when the new
   fields are used; the Attempt then fails with cause `load` and the Runtime never runs, as when the Sandbox is
   missing or fails to prepare (ADR-0016 decision 3).
5. **Three named sockets are hidden unless the Host allows them (operator amendment, Item i-34).** The session bus, the
   gpg-agent and the Docker daemon each give their caller the Operator's authority, and the network is kept, so a Worker
   that reaches one can act outside the Attempt. The patch's Config (`LocalSandboxProvider`, read by its constructor)
   holds `allowSockets`, a per-machine list of the names `session-bus`, `gpg-agent` and `docker`, empty by default
   (machine configuration, never a repository, Task, Workflow or Worker setting). Allowing a name grants only the socket
   nodes it resolves to, never their directory. Addresses come from Host facts when `confine` is called, before the
   Worker's environment exists: `DBUS_SESSION_BUS_ADDRESS` (D-Bus address grammar) and the XDG runtime directory's
   `bus`; `gpgconf --list-dirs` (machine-readable `name:value`); `DOCKER_HOST`, `docker context inspect` (JSON) and the
   XDG runtime directory's `docker.sock`; plus explicit overrides (`sessionBusAddress`, `gpgAgentSockets`,
   `dockerEndpoints`) for what discovery cannot see. A denied socket is hidden after every policy mount. bubblewrap
   0.4.0 cannot bind over a socket node, so the node's directory is replaced by an empty tmpfs and every other entry is
   bound back read-only; an allowed socket that an earlier tmpfs hid is bound back as that exact node. What a mount
   cannot hide (a bound abstract D-Bus address, a node under a writable root, the root directory) or a runner that
   cannot mount reports `partial`, which decision 4 refuses. An absent service is not an error; a discovery command that
   makes no answer within `discoveryTimeoutMs` fails the call. The Sandbox stays enabled and the network stays open: no
   network namespace, and any other Unix socket or TCP endpoint is not blocked.

## Alternatives not taken

- **A `runnerCommand` wrapper adding our mounts** after DSH's: the probe is skipped and enforcement is always
  reported `full`, which claims what nobody measured.
- **Keep our own bubblewrap layer:** a second implementation to keep equal to DSH's.
- **Ask DSH for the fields first:** no answer is needed to proceed, and waiting leaves the gate open.
- **Accept `partial`:** it would run a Worker with the home in reach, the case ADR-0016 exists to close.

## Consequences

- A DSH release can change the patched file; the patch fails to apply and the bump stops until it is re-applied.
- Only a machine whose runner can hide paths runs CLI Workers with the option on.
- `code.required-checks`, a Worker's code, runs in the Sandbox with the same policy builder (Item sbx-6); the paths the verifiers row's `checkEnv` names are bound read-only, or writable by `checkWritable` (Item sbxenv-1). The passwd home, `$DSH_HOME/system`, and the Host's install directory (its releases, `bin` and `profile.yml`) stay hidden from them, and no `checkEnv` bind may expose them (Item sbxenv-3); [the verifiers README](../../packages/verifiers/README.md#the-sandbox-item-sbx-6) states which values are bound, left unbound or refused.
- **What the Sandbox shows of the install (Items sbxpre-1, sbxpre-3):** when the install's `bin/system` is on PATH and the
  Host's own code lies in one of the install's releases, the Attempt gets its own `system` first on PATH, a script in its
  throwaway home that runs that release (the one the Host runs, by its real path, resolved once, never what `current` names
  at that moment) and that release's real directory is read-only. A Host run from anywhere else (a checkout) gets neither. The Sandbox cannot show the
  `current` link (it mounts real paths), so the launcher would find no release; `profile.yml`, the state directory and every
  other release stay hidden. This lets a sandboxed Attempt run `system checks preflight`.
- **Exception (Item sbx-7): `release.install-check` runs outside the Sandbox.** Its commands are the released code the
  Operator approved, run against the Install; the Sandbox hides `~/.system/current`, the releases and the Host's socket
  under `$DSH_HOME/system`, so every afterInstall check failed ("no release is current") and the update switched back.
  A check that must see the Install and the Host cannot also be denied them.
