/**
 * Item ckt-11 (ADR-0021 decision 1): runs the unit tests of the packages a change affects, in one `node --test`. scripts/affected.ts selects them:
 * the packages whose files changed between the base and HEAD, those that depend on them (transitively), and, for a change under
 * packages/testing/support, only the packages whose tests reach the changed file; every package when the base is unset or unknown, or a root file
 * changed (package.json, pnpm-lock.yaml, tsconfig.json, packages/testing/package.json, .system; Markdown excepted). `.system` stays a
 * root: package tests read `.system/checks.yaml` by path (packages/verifiers/tests/criteria-pins.test.ts), which no import shows.
 * The import and the env are those of the `test` script of package.json; the exclusions are its (the `web` set and the `upgrade` file of scripts/test-sets.json: scripts/test-sets.ts `unit()` is the one list). scripts/hooks/pre-push uses it against `origin/dev`.
 * Usage (from the repository root): node scripts/unit-affected.ts [--base <ref>] [--head <ref>] [--list]   (base defaults to $SYSTEM_CHECK_BASE; --list only prints the packages)
 */
import { spawnSync } from 'node:child_process'
import { affected, changedFiles, flag, packages } from './affected.ts'
import { unit } from './test-sets.ts'

const ROOT = ['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'packages/testing/package.json', '.system/**']

const all = packages()
const selection = affected(all, changedFiles(flag('--base') ?? process.env.SYSTEM_CHECK_BASE, flag('--head')), ROOT, ['tests'])
const dirs = selection.all ? all.map((p) => p.dir) : selection.dirs
if (process.argv.includes('--list')) {
  for (const dir of dirs) console.log(dir)
  process.exit(0)
}
console.log(`unit-affected: ${dirs.length ? dirs.join(', ') : 'no package'}${selection.all ? ` (every package: ${selection.reason})` : ''}`)
// The `unit` set's files of these packages: the upgrade rehearsal (two release builds, the `upgrade` check's) never runs here.
const files = unit(dirs)
if (files.length === 0) process.exit(0)
const r = spawnSync(process.execPath, ['--import', './packages/testing/support/clean-git-env.mjs', '--test', ...files], {
  stdio: 'inherit',
  env: { ...process.env, SYSTEM_NO_BROWSER: '1' },
})
process.exit(r.status ?? 1)
