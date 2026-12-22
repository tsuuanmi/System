/** What of the merge rule is read from the change itself and from a review's fixed line. It reads nothing and asks nobody. */
import { isDeepStrictEqual } from 'node:util'
import { parse, parseAllDocuments } from 'yaml'
import { z } from 'zod'

/** One changed file. A binary one has no counts. `before` and `after` are its text where `isRead`, absent where the file is not there. */
export interface Change {
  path: string
  added?: number
  deleted?: number
  /** The lines added, of a test. */
  lines: string[]
  before?: string
  after?: string
}

/** The last line a `review` Worker writes; its form is in the instructions of the Workflow. */
const KIND = '(?:credentials|permissions|check|dependency)'
const LINE = new RegExp(`^Merge evidence: important=(\\d+); tests-weakened=(\\d+); always-asked=(none|${KIND}(?:, ${KIND})*)$`)

export interface Evidence { important: number; weakened: number; kinds: string }

export function evidenceOf(text: string): Evidence | undefined {
  const found = LINE.exec(text.trimEnd().split('\n').at(-1)!)
  return found ? { important: Number(found[1]), weakened: Number(found[2]), kinds: found[3]! } : undefined
}

export const isTest = (path: string): boolean => /^packages\/[^/]+\/tests\/|\.test\.ts$/.test(path)

/** A file whose text is read for what it says about dependencies and install scripts. */
export const isRead = (path: string): boolean => /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/.test(path)

/** The lines added or deleted outside tests and documents. */
export const size = (changes: Change[]): number =>
  changes.filter(({ path }) => !isTest(path) && !path.endsWith('.md')).reduce((sum, { added = 0, deleted = 0 }) => sum + added + deleted, 0)

/** The files the operator is always asked about, by what they hold. */
const PATHS: [string, RegExp][] = [
  ['CI, the Check or the code that runs or contains it', /^(?:\.github\/|scripts\/|packages\/verification\/(?:src\/|package\.json$)|packages\/work\/src\/processes\.ts$|package\.json$|tsconfig\.json$|\.nvmrc$)/],
  ['logins or credentials', /^(?:packages\/(?:runtime|website)\/src\/|packages\/work\/src\/accounts\.ts$|packages\/host\/src\/(?:backup|scratch|settings)\.ts$)/],
  ['permissions', /^(?:\.claude\/|packages\/host\/cordis\.yml$)/],
  ['the merge rule', /^(?:packages\/gate\/(?:src\/|bin\/|package\.json$)|packages\/reports\/src\/github\.ts$|packages\/work\/workflows\/review\.yml$|AGENTS\.md$|CLAUDE\.md$|\.agents\/skills\/orchestration\/|docs\/decisions\/ADR-0010|docs\/operations\/work-and-clients\.md$)/],
  ['how packages are installed', /(?:^|\/)(?:\.npmrc|\.pnpmfile\.[cm]?js)$/],
]

const SKIPS = /\b(?:test|it|describe|suite|t)\.(?:skip|only|todo)\b|\b(?:skip|only|todo)\s*:/

const map = z.record(z.string(), z.unknown())
type Mapping = z.infer<typeof map>
const mapOf = (value: unknown): Mapping => map.parse(value ?? {})
/** The keys of `after` whose value `before` does not have. */
const altered = (before: Mapping, after: Mapping): string[] => Object.keys(after).filter(key => !isDeepStrictEqual(before[key], after[key]))
const either = (before: Mapping, after: Mapping): string[] => [...new Set([...Object.keys(before), ...Object.keys(after)])]

/** What `pnpm-workspace.yaml` adds or changes. An entry that only left the catalog asks for nothing. */
function workspace(before: string, after: string): string[] {
  const [old, now] = [mapOf(parse(before)), mapOf(parse(after))]
  return either(old, now).flatMap(key => {
    if (isDeepStrictEqual(old[key], now[key])) return []
    if (key === 'catalog' || key === 'catalogs') return altered(mapOf(old[key]), mapOf(now[key])).map(name => `the ${key} adds or changes ${name}`)
    return [`${key} changes`]
  })
}

/** The documents of a lock file: pnpm writes one for itself and one for the project. */
function documents(text: string): Mapping[] {
  return parseAllDocuments(text).map(document => {
    if (document.errors.length) throw document.errors[0]!
    const value = mapOf(document.toJS())
    if (value.lockfileVersion === undefined) throw new Error('not a lock file')
    return value
  })
}

/** The version each dependency of one importer resolves to, without the peers pnpm writes after it. */
function resolved(importer: unknown): Map<string, string> {
  const found = new Map<string, string>()
  for (const section of Object.values(mapOf(importer))) for (const [name, value] of Object.entries(mapOf(section))) found.set(name, z.object({ version: z.string() }).parse(value).version.replace(/\(.*$/, ''))
  return found
}

/** What the lock file holds that it did not: a package, another content of one, or another version for a package that had one. */
function lock(before: string, after: string): string[] {
  const [old, now] = [documents(before), documents(after)]
  if (old.length !== now.length) return ['the number of its documents changes']
  return now.flatMap((document, at) => either(old[at]!, document).flatMap(key => {
    const [was, is] = [old[at]![key], document[key]]
    if (isDeepStrictEqual(was, is)) return []
    if (key === 'packages') return altered(mapOf(was), mapOf(is)).map(name => `adds or changes ${name}`)
    if (key === 'snapshots') return altered(mapOf(was), mapOf(is)).filter(name => name in mapOf(was)).map(name => `changes what ${name} takes`)
    if (key === 'catalogs') return altered(mapOf(was), mapOf(is)).filter(name => name in mapOf(was)).map(name => `changes the catalog ${name}`)
    if (key === 'importers') return Object.entries(mapOf(is)).flatMap(([path, importer]) => {
      const had = resolved(mapOf(was)[path])
      return [...resolved(importer)].filter(([name, version]) => had.has(name) && had.get(name) !== version).map(([name, version]) => `moves ${name} of ${path} from ${had.get(name)} to ${version}`)
    })
    return [`${key} changes`]
  }))
}

const scripts = (text: string | undefined): unknown => mapOf(JSON.parse(text ?? '{}')).scripts

/** What of one file asks the operator about dependencies and install scripts. */
function dependencies({ path, before, after }: Change): string[] {
  const whole = path === 'pnpm-workspace.yaml' ? workspace : path === 'pnpm-lock.yaml' ? lock : undefined
  try {
    if (whole) return before === undefined || after === undefined ? [`${path} is added or removed`] : whole(before, after).map(what => `${path}: ${what}`)
    // The root package's file is asked about whole.
    if (path.endsWith('/package.json') && !isDeepStrictEqual(scripts(before), scripts(after))) return [`${path} changes its scripts, and an install script may run`]
    return []
  } catch (error) {
    return [`${path} cannot be read: ${(error as Error).message.split('\n')[0]}`]
  }
}

/** Every reason the change itself gives to ask the operator. */
export function asks(changes: Change[]): string[] {
  const touched = PATHS.flatMap(([kind, paths]) => {
    const found = changes.filter(({ path }) => paths.test(path)).map(({ path }) => path)
    return found.length ? [`the change touches ${kind}: ${found.join(', ')}`] : []
  })
  const binary = changes.filter(({ added }) => added === undefined).map(({ path }) => `${path} is binary, so what changed in it cannot be read`)
  const tests = changes.filter(({ path }) => isTest(path)).flatMap(({ path, deleted, lines }) => [
    ...(deleted ? [`a line of a test is deleted: ${path}`] : []),
    ...(lines.some(line => SKIPS.test(line)) ? [`a test may be skipped or isolated: ${path}`] : []),
  ])
  return [...touched, ...changes.flatMap(dependencies), ...binary, ...tests]
}
