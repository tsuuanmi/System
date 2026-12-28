---
summary: How to find a fact about DSH or Cordis in the installed packages, where to read, the traps the packages do not confess and how a stack version is raised.
related: ["[[docs/research/RES-0010-dsh-0-3-stack-qualification]]"]
---

# DSH and Cordis, as installed

Read this when a task needs a fact about DSH or Cordis as System uses them (the shape of a Profile
row, the patch dialect of `cordis.yml` and `cordis.patch.yml`, how `boot` starts a tree, or a service
a row injects: storage, attachments, subprocess, sandbox), and when a stack version is raised. Facts
come from the installed version, never from memory.

System uses DSH as a library of plugins on Cordis: no DSH launcher, profile or bundle is installed, so
there is no DSH documentation tree either. The installed packages are the documentation: each ships its
`README.md`, its types and its sources.

## Find a fact

1. **Version.** The `catalog` of `pnpm-workspace.yaml` names the one version of each package.
2. **Package.** Resolve it from the System package that depends on it, never from the shell's directory:

   ```sh
   node -p "require('node:path').dirname(require.resolve('@deepseek-ai/dsh-app-boot/package.json', { paths: ['packages/host'] }))"
   ```

3. **Read** its `README.md`, then the declarations under `lib/types/`, then the owning file under `src/`.
4. **Run it** when reading does not settle the question: a script of a few lines that boots a tree in a
   temporary home. `packages/*/tests/cordis.yml` are working trees to start from, and `boot` runs more
   than once in one process.
5. **Report** what could be neither read nor run as unverified.

## Where to read

| Question | Package | Resolve from |
| --- | --- | --- |
| A row module (`name`, `inject`, `apply`), `ctx.provide`, `ctx.effect`, `ctx.get`, `ctx.fiber` | `@deepseek-ai/cordis` | `packages/host` |
| `boot`, the Profile file, the patch dialect, `!!js dshHomePath(...)`, a row that did not mount | `@deepseek-ai/dsh-app-boot`, and the Cordis loader it depends on | `packages/host` |
| `ctx.storageDomain`: `defineDomain`, `domainTable`, `open`, a table's reads and writes | `@deepseek-ai/dsh-storage-domain`; the store under it is `dsh-storage` with `dsh-storage-sqlite` | `packages/host` |
| `ctx.attachments`: `saveFile`, `readFileStream`, its errors | `@deepseek-ai/dsh-attachment`; the files are `dsh-attachment-local` | `packages/artifacts` |
| `ctx.subprocess`: `spawn`, process groups, signals, bounded output | `@deepseek-ai/dsh-subprocess`; the processes are `dsh-subprocess-local` | `packages/runtime` |
| The `sandbox` row and its policy | `@deepseek-ai/dsh-sandbox-local` | `packages/host` |

What System already found out about this stack, with what was run and what was only read, is in
[RES-0010](../research/RES-0010-dsh-0-3-stack-qualification.md).

## Traps the packages do not confess

- A file that augments Cordis (`declare module '@deepseek-ai/cordis' { interface Context { ... } }`) must
  also import from that module, `import type {} from '@deepseek-ai/cordis'` at the least. Without the
  import the declaration replaces the module and `Context` loses its own members.
- A patch entry's `config` replaces the row's whole config; it is not merged into the Profile's.
- A bare row name is resolved from the `node_modules` beside the configuration file, so a row and its
  package are added to `packages/host` together.
- `ctx.storageDomain.open` is asynchronous and fails when a stored record does not fit the table's schema.

## Raising a version

Change the catalog, install, run the [checks of a change](../../.agents/skills/development/SKILL.md#4-fast-checks-then-the-check), then read the diff of each package's `README.md` and
`lib/types/` between the two versions for what System calls. A trap above that the new version removes is
deleted here in the same change.
