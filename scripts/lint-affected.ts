/**
 * The `lint` check of .system/checks.yaml: runs eslint (eslint.config.js) on what a change affects, where `corepack pnpm lint` (`eslint .`) lints
 * everything. scripts/affected.ts selects the packages as for `unit`: those whose files changed, those that depend on them (the rules are
 * type-aware, so a dependency's types can change a dependent's result), and those whose tests or smoke files reach a changed packages/testing/support file.
 * eslint gets their directories, the changed files outside packages/ and the scripts/ files that import a changed file or a selected package.
 * It lints everything (`eslint .`) when the base is unset or unknown, or a lint root changed: eslint.config.js, package.json,
 * pnpm-lock.yaml, pnpm-workspace.yaml, tsconfig.json, patches/ (the config, the rules' versions, or the types of every file).
 * Not eslint's `--cache`: each check runs in a fresh worktree, so there is no cache to reuse, and the cache is keyed by a file's own content and
 * the config, not by the types it imports, so it can keep a stale result under a type-aware rule.
 * Usage (from the repository root): node scripts/lint-affected.ts [--base <ref>] [--head <ref>] [--list]   (base defaults to $SYSTEM_CHECK_BASE; --list only prints the paths)
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { affected, changedFiles, flag, packages } from './affected.ts'

const ROOT = ['eslint.config.js', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json', 'patches/**']
const LINTED = /\.(ts|mts|cts|js|mjs|cjs)$/

const touched = changedFiles(flag('--base') ?? process.env.SYSTEM_CHECK_BASE, flag('--head'))
const selection = affected(packages(), touched, ROOT, ['tests', 'smoke'])
const paths = selection.all
  ? ['.']
  : [
      ...new Set([
        ...selection.dirs.map((dir) => `packages/${dir}`),
        ...(touched ?? []).filter((file) => !file.startsWith('packages/') && LINTED.test(file) && existsSync(file)),
        ...selection.files,
      ]),
    ].sort()
if (process.argv.includes('--list')) {
  for (const path of paths) console.log(path)
  process.exit(0)
}
console.log(`lint-affected: ${paths.length ? paths.join(' ') : 'nothing'}${selection.all ? ` (everything: ${selection.reason})` : ''}`)
if (paths.length === 0) process.exit(0)
const r = spawnSync('node_modules/.bin/eslint', ['--no-error-on-unmatched-pattern', ...paths], { stdio: 'inherit' })
process.exit(r.status ?? 1)
