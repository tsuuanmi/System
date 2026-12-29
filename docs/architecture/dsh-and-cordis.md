---
summary: How a fact about DSH or Cordis is found in the installed packages, their traps and known faults, and how a stack version is raised
related: ["[[docs/architecture/system-architecture]]", "[[docs/architecture/built-on]]"]
---
# DSH and Cordis, as installed

System uses DSH as a library of plugins on Cordis. No launcher, profile or bundle of DSH is installed: they bring the whole application, about ten times the packages. So the installed packages are the documentation. Facts come from them, never from memory.

## Find a fact

1. The `catalog` of `pnpm-workspace.yaml` names the one version of each package.
2. Resolve the package from the System package that depends on it:

   ```sh
   node -p "require('node:path').dirname(require.resolve('@deepseek-ai/dsh-app-boot/package.json', { paths: ['packages/host'] }))"
   ```

3. Read its `README.md`, then `lib/types/`, then the file under `src/`.
4. When reading does not settle it, run a few lines that boot a tree in a temporary home. `packages/*/tests/cordis.yml` are trees to start from.
5. Report what could be neither read nor run as unverified.

| Question | Package | Resolve from |
| --- | --- | --- |
| A row module, `ctx.provide`, `ctx.effect`, `ctx.get`, `ctx.fiber` | `@deepseek-ai/cordis` | `packages/host` |
| `boot`, the Profile file, patches, a row that did not mount | `@deepseek-ai/dsh-app-boot` and its Cordis loader | `packages/host` |
| `ctx.storageDomain` | `@deepseek-ai/dsh-storage-domain`, over `dsh-storage` and `dsh-storage-sqlite` | `packages/host` |
| `ctx.attachments` | `@deepseek-ai/dsh-attachment`, files in `dsh-attachment-local` | `packages/artifacts` |
| `ctx.subprocess` | `@deepseek-ai/dsh-subprocess`, processes in `dsh-subprocess-local` | `packages/runtime` |
| The `sandbox` row | `@deepseek-ai/dsh-sandbox-local` | `packages/host` |

## Traps

- A file that augments Cordis (`declare module '@deepseek-ai/cordis'`) must also import from it, `import type {} from '@deepseek-ai/cordis'` at the least. Without it the declaration replaces the module.
- A patch entry's `config` replaces the row's whole config. It is not merged.
- A bare row name is resolved from the `node_modules` beside the configuration file: add a row and its package to `packages/host` together.
- `ctx.storageDomain.open` is asynchronous and fails when a stored record does not fit the schema.

## Known faults that no patch covers

Make a patch when the first thing that meets the fault is built, and prove the fault on the installed version first.

| Package | Fault | Patch it when |
| --- | --- | --- |
| `dsh-storage-sqlite` | No `busy_timeout`, so a second process on the store can fail with "database is locked" | A second process writes to the store |
| `dsh-sandbox-local` | Its policy cannot hide a path, pin one read-only or allow one writable file | The `sandbox` row is enabled |

## Raise a version

Change the catalog, install, and run the [checks of a change](../../.agents/skills/development/SKILL.md#4-fast-checks-then-the-check). Read the diff of each package's `README.md` and `lib/types/` for what System calls, and look at the traps and faults above again: what the new version removes is deleted here in the same change.
