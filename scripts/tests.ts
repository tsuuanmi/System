/**
 * Prints the test files that a change can reach: `node scripts/tests.ts [<file> ...]`, without a file for what differs
 * from the common ancestor with `origin/dev`, files not committed among it. It is a fast choice for the one who writes
 * the change, and `scripts/check-tests.ts` runs it for a change of documents alone.
 *
 * A test reaches what it imports, what a file it reaches names by its path, and the package.json of each. A file of the
 * tests means a path from its folder, its package, `packages` or the root; another file from its folder or its package.
 * An `import type` loads nothing: the typecheck covers it.
 *
 * Not seen, and for the table `ALSO`: a file reached only through a path put together at run time; through the listing of
 * a directory, unless a file of the tests names that directory and it is under `tests/`; through a path that a file
 * outside the tests means from another folder; through a document that only such a file names; through a path that
 * a file names which is neither TypeScript, JavaScript nor a `cordis.yml`; through a path whose quote pairs with one
 * before it on the line, as in a shell line or a regular expression; or by `README.md` or a name with a space.
 *
 * `packages/host/tests/layers.test.ts` holds the choice to the documents that a test reads: it works out each path in
 * the sources that a test reaches, and names the test whose document is missing here. It cannot see a document read by
 * the listing of a directory, by a name from a loop, a destructured value, an object or the text of a file, by a function
 * that another file calls or that is handed on as a value, as in `.map(read)`, by a path that a function returns, by a
 * constant of another file in a file that itself holds no text `.md`, by a program that is neither TypeScript nor
 * JavaScript, or by a file that the choice does not reach. Three such cases that are known are held there by name; of
 * the skills, which the Host loads all, those count that a Workflow names.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
/** The paths a git command lists; it is given `-z`, or prints one line. */
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1e8 })
    .split(/[\0\n]/)
    .filter(Boolean)
const files = new Set(git('ls-files', '-z', '--cached', '--others', '--exclude-standard'))
const under = (directory: string) => [...files].filter((file) => file.startsWith(`${directory}/`))
/** Empty for a deleted file, which is still among `files`: what reaches it has to be chosen. */
const read = (file: string) => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '')

const HOST = 'packages/host/bin/host.ts'
/** What no import and no path shows. A name that ends in `/` is every file of a directory, deleted ones among them. */
export const ALSO: Record<string, string[]> = {
  'packages/runtime/tests/contract.test.ts': [HOST],
  'packages/website/tests/contract.test.ts': [HOST],
  'packages/schedule/bin/faults.ts': [HOST, 'packages/host/tests/fixtures/schedule-settings.ts', 'packages/runtime/tests/fixtures/fake-claude.mjs'],
  'packages/work/src/workflows.ts': ['packages/work/workflows/'],
  'packages/work/src/shared.ts': ['.agents/shared/AGENTS.md', '.agents/skills/test/SKILL.md', '.agents/skills/verify/SKILL.md'],
  'packages/host/tests/work.test.ts': ['packages/verification/bin/check-machine.ts'],
  // It lists the directory.
  'packages/gate/tests/workflow.test.ts': ['.github/'],
  // It reads the documents that the skills of a Coordinator name with a heading.
  'packages/mcp/tests/mcp.test.ts': [
    ...['coordinator-notes', 'execution-and-portability', 'mcp-over-tailnet', 'recovery-and-releases', 'setup', 'work-and-clients'].map(
      (name) => `docs/operations/${name}.md`,
    ),
    '.agents/skills/orchestration/SKILL.md',
    '.agents/skills/research/schedules.md',
    'packages/api/README.md',
  ],
}
/** These read the whole repository. */
export const EVERYTHING = ['packages/host/tests/layers.test.ts', 'packages/gate/tests/gate.test.ts']
/** A change of these can change every test. */
const EVERY_TEST = /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.json|\.nvmrc|\.npmrc)$/

/**
 * The files that a specifier `@system/<package>[/<path>]` loads, by the exports of the package, and its package.json,
 * also when no export serves the specifier or the file of the export is not there.
 */
function exported(specifier: string): string[] {
  const [, name, path = ''] = /^@system\/([a-z]+)(\/.+)?$/.exec(specifier) ?? []
  const manifest = `packages/${name}/package.json`
  if (!files.has(manifest)) return []
  // A deleted package: its importers reach the package.json, which is among what differs.
  if (!existsSync(join(root, manifest))) return [manifest]
  const { exports = {} } = JSON.parse(read(manifest)) as { exports?: Record<string, string> }
  const subpath = `.${path}`
  return [
    manifest,
    ...Object.entries(exports).flatMap(([key, target]) => {
      const [before, after] = key.split('*') as [string, string?]
      if (after === undefined) return key === subpath ? [join(dirname(manifest), target)] : []
      if (!subpath.startsWith(before) || !subpath.endsWith(after)) return []
      return [join(dirname(manifest), target.replace('*', subpath.slice(before.length, subpath.length - after.length)))]
    }),
  ]
}

const IMPORT = /(?:^|[\s;}])(?:import|export)\s+(?!type\b)(?:[^'"`;]*?\sfrom\s*)?['"]([^'"\n]+)['"]|\bimport\(\s*['"]([^'"\n]+)['"]/gm
const SPECIFIER = /@system\/[a-z]+(?:\/[a-z-]+)?/g
/** The arguments of a `join(...)` or `resolve(...)`, with up to two calls inside one another. */
const JOINED = /\b(?:join|resolve)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g
/**
 * A string of no or one character that stands as one in code. It is taken out before the paths are read: left in, its
 * quote pairs with the quote of the next string. Quotes inside a longer string, as of a shell line, are left.
 */
const SHORT = /(?<=(?:[([{,=:?+|&>]|\breturn|\bcase)\s*)(['"`])(?:\\.|(?!\1)[^\\\n])?\1(?=\s*(?:[,)\]}:;+?|&.=!]|$))/gm
const literals = (text: string) => [...text.replace(SHORT, '').matchAll(/['"`]([^'"`\n]{2,160})['"`]/g)].map(([, literal]) => literal!)

/** The files that `file` names in one step, some of which may not be there. */
function next(file: string): string[] {
  const found = (ALSO[file] ?? []).flatMap((named) => (named.endsWith('/') ? under(named.slice(0, -1)) : [named]))
  // The rows of a Host: each names a file beside the Profile or an export of a package.
  if (file.endsWith('/cordis.yml')) {
    return [...read(file).matchAll(/\bname: '?([^\s']+)/g)].flatMap(([, name]) => (name!.startsWith('.') ? [join(dirname(file), name!)] : exported(name!)))
  }
  if (!/\.(?:ts|mjs|js)$/.test(file)) return found

  const code = read(file)
    .replace(/(?<!['"`:/*\w])\/\*[^]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1')
    .replace(/^(?:import|export) type\b[^'"]*['"][^'"\n]+['"]/gm, '')
  const [top, name] = file.split('/')
  const home = top === 'packages' ? `packages/${name}` : '.'
  if (home !== '.') found.push(`${home}/package.json`)
  for (const [, one, other] of code.matchAll(IMPORT)) {
    const specifier = (one ?? other)!
    found.push(...(specifier.startsWith('.') ? [join(dirname(file), specifier)] : exported(specifier)))
  }

  const ofTests = file.includes('/tests/')
  if (ofTests) found.push(...(code.match(SPECIFIER) ?? []).flatMap(exported))
  // A path is a literal, or the literals of a `join(...)`. Outside the tests an import is followed above and only there.
  const text = ofTests ? code : code.replace(IMPORT, '')
  const paths = [...literals(text), ...[...text.matchAll(JOINED)].map(([, inside]) => literals(inside!).join('/'))]
  const bases = ofTests ? [dirname(file), home, `${home}/src`, `${home}/tests`, `${home}/bin`, 'packages', '.'] : [dirname(file), home]
  for (const literal of paths) {
    const path = literal.replace(/\$\{[^}]*\}\/?/g, '').replace(/^\/+/, '')
    if (!path || path === 'README.md' || path.includes(' ')) continue
    for (const base of bases) {
      const target = normalize(join(base, path))
      if (files.has(target)) found.push(target)
      else if (ofTests && target.includes('/tests/')) found.push(...under(target))
    }
  }
  return found
}

const steps = new Map<string, string[]>()
/** Every file that `test` reaches. A document counts only where a file of the tests or `ALSO` names it. */
export function reached(test: string): Set<string> {
  if (EVERYTHING.includes(test)) return files
  const seen = new Set([test])
  for (const file of seen) {
    if (!steps.has(file))
      steps.set(
        file,
        next(file).filter((to) => files.has(to) && !to.endsWith('.test.ts') && (!to.endsWith('.md') || file.includes('/tests/') || ALSO[file]?.includes(to))),
      )
    for (const to of steps.get(file)!) seen.add(to)
  }
  return seen
}

/** Every test file, by name. */
export const testFiles = () => [...files].filter((file) => /^packages\/[^/]+\/tests\/[^/]+\.test\.ts$/.test(file) && existsSync(join(root, file))).sort()

/** What differs from the common ancestor with `origin/dev`, deleted files and files not committed among it. */
export const differing = () => [
  ...git('diff', '-z', '--name-only', '--no-renames', git('merge-base', 'origin/dev', 'HEAD')[0]!),
  ...git('ls-files', '-z', '--others', '--exclude-standard'),
]

/** The test files that a change of these files can reach. */
export function testsOf(changed: string[]): string[] {
  // A deleted file is no longer listed by git, and a test can still name it.
  for (const file of changed) files.add(file)
  if (changed.some((file) => EVERY_TEST.test(file))) return testFiles()
  return testFiles().filter((test) => {
    const reach = reached(test)
    return changed.some((file) => reach.has(file))
  })
}

if (import.meta.main) {
  const given = process.argv.slice(2).map((file) => relative(root, resolve(file)))
  // A name that is mistaken would choose too little without a word.
  if (given.some((file) => !files.has(file))) {
    const known = new Set([...files, ...differing()])
    const unknown = given.filter((file) => !known.has(file))
    if (unknown.length) throw new Error(`neither in the repository nor deleted since the common ancestor with origin/dev: ${unknown.join(', ')}`)
  }
  for (const test of testsOf(given.length ? given : differing())) console.log(test)
}
