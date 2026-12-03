# System

**System is the gate and the ledger for the work one operator delegates to AI Workers.**

**Work persists. Workers change. Humans govern.**

**Long-term direction:** Intent drives the work. Evidence determines
completion. Humans govern exceptions. The user delegates a versioned
outcome; System should eventually coordinate milestone/Item/Work graphs,
test each acceptance obligation and expose proof and meaningful progress
without requiring constant supervision. This is the
[draft Vision](docs/requirements/vision.md), not a statement that
automatic Intent planning is already shipped.

**Primary use cases:** **Software Development** and
**Scientific Research**. System should be used for real code changes
and reproducible, evidence-backed research—not endlessly expanded
without exercising either workflow. The MVP's technical tests are
a foundation; the separate
[Stable Version qualification](docs/requirements/stability.md)
requires practical usage and proof in both domains before any
version is labeled stable.

**Everything Is A Plugin** is the design philosophy: make meaningful
capabilities composable and independently testable behind typed seams,
without requiring a new package or runtime plugin for every function.
See [plugin composition principles](docs/architecture/plugin-composition-principles.md).

System manages work continuity, authorization and verifiable outcomes across
different Worker runtimes. It runs on a **DSH/Cordis host and plugin foundation**:
the active service composition is deliberately small, while optional
capabilities and community plugins can be enabled or disabled by configuration
without deleting their source.

**Current state:** the MVP-0 milestones and the iterations after them (Brainstorm
among them) are finished and recorded in [PLAN.md](PLAN.md) section 1; open work
is the Items of [STATUS.md](STATUS.md), and [GLOSSARY.md](GLOSSARY.md) is the
vocabulary. System runs on the `system` DSH profile: `system work` admits
Workflow files or direct Tasks and runs them durably, with Claude Code and Codex
accounts as Workers, verifies results with the repository's pinned checks or
citation checks, and publishes a checked commit as one pull request (a draft, or
merged when its base is on the `mergeInto` allowlist, `dev`; `main` stays the
operator's, ADR-0008). `system approve` is for a human at a terminal. The
original MVP-0 plan is kept at
[its pinned commit](https://github.com/tsuuanmi/System/blob/709942819e56c57452bf72c2db019c845fca1d74/PLAN.md) as history.

## Read and contribute

- [Product Charter](docs/requirements/purpose.md) — mission, purposes,
  philosophy and the MVP scope; authoritative product intent.
- [Future Vision](docs/requirements/vision.md) — draft Intent-to-evidence,
  multi-project coordination and milestone-level human supervision.
- [Stable Version](docs/requirements/stability.md) — fixed, usage-first
  gate for Software Development and Scientific Research after MVP.
- [Everything Is A Plugin](docs/architecture/plugin-composition-principles.md)
  — draft composable-capability contracts, testing and lifecycle boundaries.
- [Control-plane architecture](docs/architecture/control-plane.md) —
  DSH-hosted logical ownership, plugin boundaries and active composition.
- [Declarative Workflow composition](docs/architecture/workflow-composition.md)
  — Work/Task primitive; step graphs, Workers and verification in config files.
- [Artifact-ID and verification contracts](docs/architecture/artifact-verification.md)
  — deterministic handoff, exact-subject evidence and verifiers as capabilities.
- [Decisions](docs/decisions/README.md) — the accepted ADRs and their alternatives.
- [DSH evidence](docs/decisions/ADR-0001-control-plane-on-dsh.md#evidence-and-follow-up)
  — upstream sources behind the host choice (RES-0003, retired).
- [Brainstorm architecture](docs/architecture/brainstorm-composition.md) — three attempts, Artifact handoff, no new Team engine, and the shape of the three-attempt Workflow.
- [Host](docs/architecture/host.md#crash-and-recovery-invariants) — one long-lived process owning every Work; its crash and recovery invariants.
- [PLAN.md](PLAN.md) — finished milestones, standing decisions and open work; [STATUS.md](STATUS.md) lists the Items.
- [GLOSSARY.md](GLOSSARY.md) — the vocabulary.
- [Documentation router](docs/README.md) — current knowledge and authority.
- [Portable documentation governance](docs/governance/documentation-architecture.md)
  and [bootstrap guide](docs/governance/bootstrap.md) — reuse this governance
  in an unrelated repository.
- [Agent instructions](AGENTS.md).

## Build and run (development)

Needs Node `>=24.9.0` (DSH `0.2.2-rc.5` requires it) and corepack.

```sh
corepack pnpm install
corepack pnpm build
alias system='node packages/cli/lib/bin.js'   # the `bin` of packages/cli; an install links its launcher as `system`
system init      # create the `system` profile under $DSH_HOME (default ~/.dsh)
system doctor    # check the mounted rows and durable storage
corepack pnpm check  # build, typecheck, unit tests, offline smoke tests
```

The source is described in [packages](packages/README.md), [the `system` entry](packages/cli/README.md)
and the [smoke tests](packages/testing/smoke/README.md). Releases and `system update`:
[releases](docs/operations/releases.md).

## Operating System

The operator pages are [runbook](docs/operations/runbook.md) (the index),
[install and update](docs/operations/install-and-update.md) and
[using System](docs/operations/using-system.md); the commands are in the
[cli README](packages/cli/README.md#commands). A first use, after `system credentials set`
for each Worker (see the runbook):

```sh
TASK=$(system task new --repo <path> --text "<what to do>")   # the repository's base commit needs .system/checks.yaml and an `origin` remote
system work submit --workflow develop --input "$TASK"
system work show <work>          # events, verdicts, the published branch and pull request
```

The `develop` Workflow is the default for a change to a repository; the
others are in [workflows](packages/workflows/).

**System develops System:** [`.system/checks.yaml`](.system/checks.yaml) is
this repository's own required checks.
