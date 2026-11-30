/**
 * Item ckt-11 (ADR-0021 decision 1): runs the unit tests of the packages a change affects, in one `node --test`. A package is affected when a file under it
 * changed between the base and HEAD, or a `@system/*` package it depends on (transitively) is; every package is when the base is unset or unknown, or a root
 * file changed (package.json, pnpm-lock.yaml, tsconfig.json, packages/test-support, packages/fakes, .system; Markdown and .system/docs-waivers excepted).
 * The import, the env and the exclusions are those of the `test` script of package.json. tools/hooks/pre-push uses it against `origin/dev`.
 * Usage (from the repository root): node tools/unit-affected.ts [--base <ref>] [--head <ref>] [--list]   (base defaults to $SYSTEM_CHECK_BASE; --list only prints the packages)
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { matchesGlob } from 'node:path'

const ROOT = ['package.json', 'pnpm-lock.yaml', 'tsconfig.json', 'packages/test-support/**', 'packages/fakes/**', '.system/**', '!**/*.md', '!.system/docs-waivers']

type Manifest = { name: string; dir: string; deps: string[] }

function packages(): Manifest[] {
  const found = readdirSync('packages', { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(`packages/${e.name}/package.json`)).map((e) => e.name).sort()
  return found.map((dir) => {
    const json = JSON.parse(readFileSync(`packages/${dir}/package.json`, 'utf8')) as { name: string; dependencies?: object; devDependencies?: object }
    return { name: json.name, dir, deps: Object.keys({ ...json.dependencies, ...json.devDependencies }).filter((d) => d.startsWith('@system/')) }
  })
}

/** The `paths` rule of the checks step: read in order, `!` excludes, the last pattern matching a file decides. */
const included = (paths: string[], file: string) => paths.reduce((in_, glob) => glob.startsWith('!') ? (matchesGlob(file, glob.slice(1)) ? false : in_) : (matchesGlob(file, glob) ? true : in_), false)

/** The packages (directory names) affected by `touched`; `undefined` touched means every package. */
function affected(all: Manifest[], changed: string[] | undefined): string[] {
  const touched = changed?.filter((file) => !matchesGlob(file, '**/*.md') && file !== '.system/docs-waivers')
  if (!touched || touched.some((file) => included(ROOT, file))) return all.map((p) => p.dir)
  const seen = new Set(all.filter((p) => touched.some((file) => file.startsWith(`packages/${p.dir}/`))).map((p) => p.name))
  for (let grew = true; grew;) {
    grew = false
    for (const p of all) if (!seen.has(p.name) && p.deps.some((d) => seen.has(d))) { seen.add(p.name); grew = true }
  }
  return all.filter((p) => seen.has(p.name)).map((p) => p.dir)
}

/** The files the `test` script of package.json leaves out (its `grep -Ev` pattern, which a JavaScript regular expression reads the same). */
function excluded(): RegExp | undefined {
  const script = (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts?: Record<string, string> }).scripts?.test ?? ''
  const pattern = /grep -Ev '([^']*)'/.exec(script)?.[1]
  return pattern ? new RegExp(pattern) : undefined
}

const flag = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1] }
const base = flag('--base') ?? process.env.SYSTEM_CHECK_BASE
let touched: string[] | undefined
if (base) {
  try {
    touched = execFileSync('git', ['diff', '--name-only', base, flag('--head') ?? 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean)
  } catch {
    touched = undefined // an unknown base: every package
  }
}
const dirs = affected(packages(), touched)
if (process.argv.includes('--list')) {
  for (const dir of dirs) console.log(dir)
  process.exit(0)
}
console.log(`unit-affected: ${dirs.length ? dirs.join(', ') : 'no package'}${touched ? '' : ' (no base: every package)'}`)
const skip = excluded()
const files = dirs.flatMap((dir) => (existsSync(`packages/${dir}/tests`) ? readdirSync(`packages/${dir}/tests`).sort().filter((f) => f.endsWith('.test.ts')).map((f) => `packages/${dir}/tests/${f}`) : [])).filter((f) => !skip?.test(f))
if (files.length === 0) process.exit(0)
const r = spawnSync(process.execPath, ['--import', './packages/test-support/clean-git-env.mjs', '--test', ...files], { stdio: 'inherit', env: { ...process.env, SYSTEM_NO_BROWSER: '1' } })
process.exit(r.status ?? 1)
