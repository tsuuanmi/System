/**
 * Prints the test files that a change can reach: `node scripts/tests.ts [<file> ...]`, without a file for what differs
 * from the common ancestor with `origin/dev`, files not committed among it. It is a fast choice for the one who writes
 * the change; the Check runs every test.
 *
 * A test reaches what it imports, what a file of the tests or a command names by its path, and the package.json of each.
 * An `import type` loads nothing: the typecheck covers it.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
/** The paths a git command lists; it is given `-z`, or prints one line. */
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1e8 }).split(/[\0\n]/).filter(Boolean)
const files = new Set(git('ls-files', '-z', '--cached', '--others', '--exclude-standard'))
const under = (directory: string) => [...files].filter((file) => file.startsWith(`${directory}/`))
/** Empty for a deleted file, which is still among `files`: what reaches it has to be chosen. */
const read = (file: string) => existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : ''

const HOST = 'packages/host/bin/host.ts'
/** What no import and no path in a test shows. */
export const ALSO: Record<string, string[]> = {
  [HOST]: ['packages/host/cordis.yml'],
  'packages/runtime/tests/contract.test.ts': [HOST],
  'packages/website/tests/contract.test.ts': [HOST],
  'packages/schedule/bin/faults.ts': [HOST, 'packages/host/tests/fixtures/schedule-settings.ts', 'packages/runtime/tests/fixtures/fake-claude.mjs'],
  'packages/verification/src/citations.ts': ['packages/verification/src/page-text.ts'],
  'packages/work/src/macos.ts': ['packages/work/bin/macos-namespace.ts'],
  'packages/work/src/workflows.ts': under('packages/work/workflows'),
  'packages/host/tests/ui.test.ts': ['packages/ui/bin/ui.ts', 'packages/ui/bin/guard.ts', 'packages/ui/tests/support/tailscale.ts'],
  'packages/host/tests/work.test.ts': ['packages/verification/bin/check-machine.ts', 'packages/runtime/tests/fixtures/fake-codex.mjs'],
  'packages/host/tests/worker-rows.test.ts': ['packages/host/cordis.yml'],
}
/** These read the whole repository. */
export const EVERYTHING = ['packages/host/tests/layers.test.ts', 'packages/gate/tests/gate.test.ts']
/** A change of these can change every test. */
const EVERY_TEST = /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.json|\.nvmrc|\.npmrc)$/

/** The files that a specifier `@system/<package>[/<path>]` loads, by the exports of the package. */
function exported(specifier: string): string[] {
  const [, name, path = ''] = /^@system\/([a-z]+)(\/.+)?$/.exec(specifier) ?? []
  const manifest = `packages/${name}/package.json`
  if (!files.has(manifest)) return []
  // A deleted package: its importers reach the package.json, which is among what differs.
  if (!existsSync(join(root, manifest))) return [manifest]
  const { exports = {} } = JSON.parse(read(manifest)) as { exports?: Record<string, string> }
  const subpath = `.${path}`
  return Object.entries(exports).flatMap(([key, target]) => {
    const [before, after] = key.split('*') as [string, string?]
    if (after === undefined) return key === subpath ? [join(dirname(manifest), target)] : []
    if (!subpath.startsWith(before) || !subpath.endsWith(after)) return []
    return [join(dirname(manifest), target.replace('*', subpath.slice(before.length, subpath.length - after.length)))]
  })
}

const IMPORT = /(?:^|[\s;}])(?:import|export)\s+(?!type\b)(?:[^'"`;]*?\sfrom\s*)?['"]([^'"\n]+)['"]|\bimport\(\s*['"]([^'"\n]+)['"]/gm
const SPECIFIER = /@system\/[a-z]+(?:\/[a-z-]+)?/g
const literals = (text: string) => [...text.matchAll(/['"`]([^'"`\n]{2,160})['"`]/g)].map(([, literal]) => literal!)

/** The files that `file` names in one step, some of which may not be there. */
function next(file: string): string[] {
  const found = [...ALSO[file] ?? []]
  // The rows of a Host: each names a file beside the Profile or an export of a package.
  if (file.endsWith('/cordis.yml')) {
    return [...read(file).matchAll(/\bname: '?([^\s']+)/g)].flatMap(([, name]) => name!.startsWith('.') ? [join(dirname(file), name!)] : exported(name!))
  }
  if (!/\.(?:ts|mjs|js)$/.test(file)) return found

  const code = read(file).replace(/(?<!['"`:/*\w])\/\*[^]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
    .replace(/^(?:import|export) type\b[^'"]*['"][^'"\n]+['"]/gm, '')
  const [top, name] = file.split('/')
  const home = top === 'packages' ? `packages/${name}` : '.'
  if (home !== '.') found.push(`${home}/package.json`)
  for (const [, one, other] of code.matchAll(IMPORT)) {
    const specifier = (one ?? other)!
    found.push(...specifier.startsWith('.') ? [join(dirname(file), specifier)] : exported(specifier))
  }

  const ofTests = file.includes('/tests/')
  if (ofTests) found.push(...(code.match(SPECIFIER) ?? []).flatMap(exported))
  // A path is a literal, or the literals of a `join(...)`.
  const paths = [...literals(code), ...[...code.matchAll(/join\(([^()]*)\)/g)].map(([, inside]) => literals(inside!).join('/'))]
  const bases = ofTests ? [dirname(file), home, `${home}/src`, `${home}/tests`, `${home}/bin`, 'packages', '.'] : [dirname(file), home]
  for (const literal of paths) {
    const path = literal.replace(/\$\{[^}]*\}\/?/g, '').replace(/^\/+/, '')
    if (!path || path === 'README.md' || path.includes(' ')) continue
    for (const base of bases) {
      const target = normalize(join(base, path))
      // Outside the tests, a `.ts` file that is named and not imported is not loaded.
      if (files.has(target)) { if (ofTests || !target.endsWith('.ts')) found.push(target) }
      else if (ofTests && target.includes('/tests/')) found.push(...under(target))
    }
  }
  return found
}

const steps = new Map<string, string[]>()
/** Every file that `test` reaches. A document counts only where a file of the tests names it. */
export function reached(test: string): Set<string> {
  if (EVERYTHING.includes(test)) return files
  const seen = new Set([test])
  for (const file of seen) {
    if (!steps.has(file)) steps.set(file, next(file).filter((to) => files.has(to) && !to.endsWith('.test.ts') && (!to.endsWith('.md') || file.includes('/tests/'))))
    for (const to of steps.get(file)!) seen.add(to)
  }
  return seen
}

/** What differs from the common ancestor with `origin/dev`, deleted files and files not committed among it. */
const differing = () => [
  ...git('diff', '-z', '--name-only', '--no-renames', git('merge-base', 'origin/dev', 'HEAD')[0]!),
  ...git('ls-files', '-z', '--others', '--exclude-standard'),
]

if (import.meta.main) {
  const given = process.argv.slice(2).map((file) => relative(root, resolve(file)))
  const changed = given.length ? given : differing()
  // A deleted file is no longer listed by git, and a test can still name it.
  for (const file of changed) files.add(file)
  const tests = [...files].filter((file) => /^packages\/[^/]+\/tests\/[^/]+\.test\.ts$/.test(file) && existsSync(join(root, file))).sort()
  const all = changed.some((file) => EVERY_TEST.test(file))
  for (const test of tests) {
    const reach = all ? undefined : reached(test)
    if (!reach || changed.some((file) => reach.has(file))) console.log(test)
  }
}
