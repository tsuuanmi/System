/**
 * Which packages a change affects: the selection scripts/unit-affected.ts (the `unit` check) and scripts/lint-affected.ts (the `lint` check) share
 * (ADR-0021 decision 1). Run from the repository root; every path is relative to it. Each caller names its own root files.
 *
 * A package is affected when a file under it changed, when a package it depends on is (transitively), or when its tests reach a changed
 * file of packages/testing/support. Its dependencies are the `@system/*` ones of its package.json plus those its tests reach through
 * packages/testing/support: a relative import into `packages/<dir>/` (cli.ts imports host/src) or a `@system/<name>` string (an import, or the
 * profile row `@system/testing` of fakes.ts). A package's own test files do not add dependencies: their names of other packages are mostly
 * test data (`'@system/cli'` in a schema test), and their real ones are in its package.json.
 * The scan reads packages/testing/support, `packages/<dir>/tests` and `packages/<dir>/smoke`, and scripts/. A file reaches another by a static
 * import, a literal `import()`, a relative path string inside a computed `import()`, or a string with its bare name (`join(here, 'x.mjs')`,
 * a helper started by path). A changed packages/testing/support file selects only the packages whose tests or smoke files reach it. The scan cannot tell,
 * and every package is selected, when a relative import does not resolve, when nothing reaches the changed file, or when a script of
 * package.json names it (clean-git-env.mjs is the `--import` of every run). A file that mentions testing/support and has an `import()` with no
 * string in it (`import(path)`) is taken to reach every packages/testing/support file.
 * Standards considered: pnpm `--filter "...[<base>]"` (the same dependents closure, from package.json alone, so it cannot see the test-only
 * imports of packages/testing/support, which no package declares), Nx and Turborepo `affected` (a project graph built from imports, of which
 * this is a small case, without adopting either build system).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, matchesGlob, normalize } from 'node:path'
import { gitSync } from '../packages/git/src/index.ts'

export type Manifest = { name: string; dir: string; deps: string[] }

/** The shared test stand-ins: a folder of the package `testing`, which is a package of its own for everything else. */
const SUPPORT = 'packages/testing/support'
const isSupport = (file: string) => file.startsWith(`${SUPPORT}/`)

export function packages(): Manifest[] {
  const found = readdirSync('packages', { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(`packages/${e.name}/package.json`))
    .map((e) => e.name)
    .sort()
  return found.map((dir) => {
    const json = JSON.parse(readFileSync(`packages/${dir}/package.json`, 'utf8')) as { name: string; dependencies?: object; devDependencies?: object }
    return { name: json.name, dir, deps: Object.keys({ ...json.dependencies, ...json.devDependencies }).filter((d) => d.startsWith('@system/')) }
  })
}

/** The `paths` rule of the checks step: read in order, `!` excludes, the last pattern matching a file decides. */
const included = (paths: string[], file: string) =>
  paths.reduce((in_, glob) => (glob.startsWith('!') ? (matchesGlob(file, glob.slice(1)) ? false : in_) : matchesGlob(file, glob) ? true : in_), false)

/** The files changed between `base` and `head`, Markdown left out; `undefined` when the base is unset or git does not know it. */
export function changedFiles(base: string | undefined, head = 'HEAD'): string[] | undefined {
  if (!base) return undefined
  try {
    return gitSync('.', ['diff', '--name-only', base, head])
      .split('\n')
      .filter((f) => f && !matchesGlob(f, '**/*.md'))
  } catch {
    return undefined // an unknown base
  }
}

/** `--name value` from the command line. */
export const flag = (name: string) => {
  const i = process.argv.indexOf(name)
  return i < 0 ? undefined : process.argv[i + 1]
}

/** The package directory a path is in (`packages/<dir>/...`), `undefined` outside packages/. */
const owner = (file: string) => /^packages\/([^/]+)\//.exec(file)?.[1]
/** `tests` or `smoke` for a file under `packages/<dir>/tests` or `packages/<dir>/smoke`. */
const kind = (file: string) => /^packages\/[^/]+\/(tests|smoke)\//.exec(file)?.[1]

const SOURCE = /\.(ts|mts|mjs|js)$/
function walk(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => {
      const path = `${dir}/${e.name}`
      if (e.isDirectory()) return ['node_modules', 'lib', 'dist', 'fixtures'].includes(e.name) ? [] : walk(path)
      return SOURCE.test(e.name) ? [path] : []
    })
}

const IMPORT = /(?:^|[;\s])(?:import|export)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?(['"])([^'"\n]+)\1/gm
const DYNAMIC = /\bimport\s*\(([^)]*)\)/g
const STRING = /(['"`])([^'"`\n]*)\1/g
const SYSTEM = /['"`]@system\/([\w.-]+)/g

/** Per scanned file, the files and the packages (names) it reaches directly; the files that cannot tell; the imports that do not resolve. */
type Scan = {
  files: string[]
  text: Map<string, string>
  reaches: Map<string, Set<string>>
  packages: Map<string, Set<string>>
  wild: Set<string>
  unresolved: string[]
}

function scan(all: Manifest[]): Scan {
  const files = [...walk(SUPPORT), ...all.flatMap((p) => [...walk(`packages/${p.dir}/tests`), ...walk(`packages/${p.dir}/smoke`)]), ...walk('scripts')]
  const byDir = new Map(all.map((p) => [p.dir, p.name]))
  const s: Scan = { files, text: new Map(), reaches: new Map(), packages: new Map(), wild: new Set(), unresolved: [] }
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const reach = new Set<string>()
    const names = new Set<string>()
    const add = (target: string) => {
      const to = [target, target.replace(/\.js$/, '.ts')].find((t) => existsSync(t) && statSync(t).isFile())
      if (!to) {
        s.unresolved.push(`${file}: ${target}`)
        return
      }
      reach.add(to)
      const dir = owner(to)
      if (dir && !isSupport(to) && byDir.has(dir)) names.add(byDir.get(dir)!)
    }
    const specifier = (spec: string) => {
      if (spec.startsWith('./') || spec.startsWith('../')) add(normalize(join(dirname(file), spec)))
      else if (spec.startsWith('@system/testing/support/')) add(`${SUPPORT}/${spec.slice('@system/testing/support/'.length)}`)
    }
    for (const m of text.matchAll(IMPORT)) specifier(m[2]!)
    for (const m of text.matchAll(DYNAMIC)) {
      const strings = [...m[1]!.matchAll(STRING)].map((x) => x[2]!).filter((x) => !x.includes('${'))
      if (strings.length) {
        for (const x of strings) specifier(x)
      } else if (!m[1]!.includes('${') && text.includes('testing/support')) s.wild.add(file)
    }
    for (const m of text.matchAll(SYSTEM)) names.add(`@system/${m[1]}`)
    s.text.set(file, text)
    s.reaches.set(file, reach)
    s.packages.set(file, names)
  }
  return s
}

/** Whether `file` names `target` in a string: its bare name (`join(repo, 'packages', 'testing', 'support', 'x.mjs')`) or a relative path to it (`new URL('./x.mjs', import.meta.url)`). */
function names(s: Scan, file: string, target: string): boolean {
  const quoted = new RegExp(`['"\`]([^'"\`\\s]*?)${basename(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`, 'g')
  for (const [, prefix] of s.text.get(file)!.matchAll(quoted)) {
    if (prefix === '' || (/^\.\.?\/(.*\/)?$/.test(prefix!) && normalize(join(dirname(file), prefix!, basename(target))) === target)) return true
  }
  return false
}

/** The scanned files that reach `target`, directly or through other scanned files (empty when nothing does). */
function users(s: Scan, target: string): Set<string> {
  const seen = new Set(s.files.filter((f) => f !== target && (s.reaches.get(f)!.has(target) || names(s, f, target))))
  if (seen.size && isSupport(target)) for (const f of s.wild) seen.add(f)
  for (let grew = true; grew; ) {
    grew = false
    for (const f of s.files)
      if (!seen.has(f) && f !== target && [...s.reaches.get(f)!].some((t) => seen.has(t))) {
        seen.add(f)
        grew = true
      }
  }
  return seen
}

/** The packages (names) a scanned file reaches through the packages/testing/support files it imports (and by its own imports and strings when `own`). */
function reachedPackages(s: Scan, file: string, own: boolean): Set<string> {
  const out = new Set<string>()
  const seen = new Set<string>()
  for (const stack = [file]; stack.length; ) {
    const f = stack.pop()!
    if (seen.has(f)) continue
    seen.add(f)
    if (isSupport(f) || (own && f === file)) for (const n of s.packages.get(f) ?? []) out.add(n)
    for (const t of s.reaches.get(f) ?? []) if (s.reaches.has(t)) stack.push(t)
  }
  return out
}

export type Selection = { all: true; reason: string } | { all: false; dirs: string[]; files: string[] }

/**
 * What `touched` (undefined: no base) affects: the package directories, sorted, and the scanned files outside packages/ (scripts/) that reach a
 * changed file or a selected package. `roots`: globs whose change selects everything. `kinds`: the folders of a package whose files, when they
 * reach a changed packages/testing/support file, select it (`tests` for unit; `tests` and `smoke` for lint).
 */
export function affected(all: Manifest[], touched: string[] | undefined, roots: string[], kinds: string[]): Selection {
  if (!touched) return { all: true, reason: 'no base' }
  const root = touched.find((file) => included(roots, file))
  if (root) return { all: true, reason: `${root} changed` }
  const s = scan(all)
  if (s.unresolved.length) return { all: true, reason: `the scan cannot resolve ${s.unresolved[0]}` }
  const scripts = Object.values((JSON.parse(readFileSync('package.json', 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {}).join('\n')
  const name = (dir: string) => all.find((p) => p.dir === dir)?.name
  // 1. The packages a changed file is in, and those that depend on them by package.json (transitively): their code changed.
  const seen = new Set(
    touched
      .filter((file) => !isSupport(file))
      .map(owner)
      .map((dir) => name(dir ?? ''))
      .filter((n) => n !== undefined),
  )
  for (let grew = true; grew; ) {
    grew = false
    for (const p of all)
      if (!seen.has(p.name) && p.deps.some((d) => seen.has(d))) {
        seen.add(p.name)
        grew = true
      }
  }
  // 2. Only their tests changed: the packages whose tests (`kinds`) reach a changed test file, or a package of step 1 through packages/testing/support.
  // Their code did not change, so they select no dependents.
  const tested = new Set<string>()
  const outside = new Set<string>()
  for (const file of touched) {
    const dir = owner(file)
    if (!dir && s.reaches.has(file)) for (const user of users(s, file)) if (!owner(user)) outside.add(user) // a scripts/ file: the scripts files that import it
    if (!dir || !name(dir) || (!isSupport(file) && !kind(file))) continue
    if (isSupport(file)) {
      if (scripts.includes(file)) return { all: true, reason: `${file} is named by a script of package.json` }
      tested.add(name(dir)!)
    }
    const found = existsSync(file) ? users(s, file) : new Set<string>()
    if (isSupport(file) && found.size === 0) return { all: true, reason: `the scan cannot tell what uses ${file}` }
    for (const user of found) {
      const by = owner(user)
      if (!by) outside.add(user)
      else if (!isSupport(user) && kinds.includes(kind(user) ?? '')) tested.add(name(by)!)
    }
  }
  for (const file of s.files) {
    const dir = owner(file)
    if (dir && !isSupport(file) && name(dir) && kinds.includes(kind(file) ?? '') && [...reachedPackages(s, file, false)].some((n) => seen.has(n)))
      tested.add(name(dir)!)
    if (!dir && [...reachedPackages(s, file, true)].some((n) => seen.has(n))) outside.add(file)
  }
  for (const n of tested) seen.add(n)
  return { all: false, dirs: all.filter((p) => seen.has(p.name)).map((p) => p.dir), files: [...outside].sort() }
}
