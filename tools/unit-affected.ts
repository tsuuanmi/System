/**
 * Item ckt-11 (ADR-0021 decision 1): runs the unit tests of the packages a change affects, in one `node --test`. tools/affected.ts selects them:
 * the packages whose files changed between the base and HEAD, those that depend on them (transitively), and, for a change under
 * packages/test-support, only the packages whose tests reach the changed file; every package when the base is unset or unknown, or a root file
 * changed (package.json, pnpm-lock.yaml, tsconfig.json, packages/test-support/package.json, .system; Markdown excepted). `.system` stays a
 * root: package tests read `.system/checks.yaml` by path (packages/verifiers/tests/criteria-pins.test.ts), which no import shows.
 * The import, the env and the exclusions are those of the `test` script of package.json. tools/hooks/pre-push uses it against `origin/dev`.
 * Usage (from the repository root): node tools/unit-affected.ts [--base <ref>] [--head <ref>] [--list]   (base defaults to $SYSTEM_CHECK_BASE; --list only prints the packages)
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { affected, changedFiles, flag, packages } from './affected.ts'

const ROOT = ['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'packages/test-support/package.json', '.system/**']

/** The files the `test` script of package.json leaves out (its `grep -Ev` pattern, which a JavaScript regular expression reads the same). */
function excluded(): RegExp | undefined {
  const script = (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts?: Record<string, string> }).scripts?.test ?? ''
  const pattern = /grep -Ev '([^']*)'/.exec(script)?.[1]
  return pattern ? new RegExp(pattern) : undefined
}

const all = packages()
const selection = affected(all, changedFiles(flag('--base') ?? process.env.SYSTEM_CHECK_BASE, flag('--head')), ROOT, ['tests'])
const dirs = selection.all ? all.map((p) => p.dir) : selection.dirs
if (process.argv.includes('--list')) {
  for (const dir of dirs) console.log(dir)
  process.exit(0)
}
console.log(`unit-affected: ${dirs.length ? dirs.join(', ') : 'no package'}${selection.all ? ` (every package: ${selection.reason})` : ''}`)
const skip = excluded()
const files = dirs.flatMap((dir) => (existsSync(`packages/${dir}/tests`) ? readdirSync(`packages/${dir}/tests`).sort().filter((f) => f.endsWith('.test.ts')).map((f) => `packages/${dir}/tests/${f}`) : [])).filter((f) => !skip?.test(f))
if (files.length === 0) process.exit(0)
const r = spawnSync(process.execPath, ['--import', './packages/test-support/clean-git-env.mjs', '--test', ...files], { stdio: 'inherit', env: { ...process.env, SYSTEM_NO_BROWSER: '1' } })
process.exit(r.status ?? 1)
