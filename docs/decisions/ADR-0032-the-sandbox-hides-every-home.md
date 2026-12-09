---
id: ADR-0032
type: decision
status: accepted
date: 2026-12-09
summary: "The Sandbox of an Attempt or a check hides the directory that holds the homes, not only the passwd home; another user's data is shown only where the operator binds it (attemptData, checkEnv) or a toolchain on PATH needs it, read-only."
related: [ADR-0023, ADR-0030]
---

# The Sandbox hides every home

Settled by the operator on 2026-12-09 (Intent `f25832936edb`).

## Context

[ADR-0023](ADR-0023-the-sandbox-is-dshs-sandbox-local-with-a-local-patch.md) decision 2 says that the policy is an
allowlist, so what is not opened is hidden. The Sandbox mounts `/` read-only and hides only the passwd home and
`$DSH_HOME/system`. Every other home on the machine stayed readable, as far as Unix groups allowed it.

On this machine the operator's user is in group `bca`. So every Attempt and every sandboxed check could read
`/home/bca`, including HCLS casework, and the other homes on the machine. On 2026-12-09 the operator decided that
casework never enters a Worker Sandbox.

## Decision

1. The Sandbox hides the directory that holds the passwd home (`/home`). The passwd home is hidden alone only when
   that directory is `/`.
2. A path in another user's home is shown only when it is bound, and read-only:
   - data the operator lists in `attemptData` ([ADR-0030](ADR-0030-a-worker-reads-the-operators-data-paths.md))
     or `checkEnv`;
   - a PATH entry, a binary or a git helper that the Runtime or a check runs, with what its files need, the same
     rule as for the passwd home.
3. Nothing becomes writable that was not writable before.

## Consequences

- DNA's regress check still reads `/home/bca/mtDNA/LAB/raw` and `/home/bca/mtDNA/science/data/raw`, because they
  are bound through `checkEnv` and `attemptData`. The HCLS folders are not bound, so they stay hidden.
- A repository whose checks read another user's home must have those paths listed in the profile first.
- Paths outside the homes directory (`/srv`, `/mnt`) are still visible read-only. If they ever need hiding, that
  is a new decision.
