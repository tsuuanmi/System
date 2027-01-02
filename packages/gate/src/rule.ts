/** What of the merge rule is read from the change itself. It reads nothing and asks nobody. */
import { isDeepStrictEqual } from 'node:util'
import { parse, parseAllDocuments } from 'yaml'
import { z } from 'zod'

/** One changed file. A binary one has no count. `before` and `after` are its text where `isRead`, absent where the file is not there. */
export interface Change {
  path: string
  added?: number
  before?: string
  after?: string
}

export const isTest = (path: string): boolean => /^packages\/[^/]+\/tests\/|\.test\.ts$/.test(path)

/** What every package shares: a change to it can break any of them. */
const SHARED = /^(?:(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.json|biome\.json|\.nvmrc)$|(?:scripts|\.github)\/)/
const packageOf = (path: string): string | undefined => /^packages\/[^/]+(?=\/)/.exec(path)?.[0]

/**
 * What of the files `dev` changed after a run of the Check makes that run out of date for a pull request that changes
 * `paths`: each package both change, and each file all packages share.
 */
export function outdating(paths: string[], since: string[]): string[] {
  const own = new Set(paths.flatMap((path) => packageOf(path) ?? []))
  return [
    ...new Set(
      since.flatMap((path) => {
        const found = packageOf(path)
        return SHARED.test(path) ? [path] : found && own.has(found) ? [found] : []
      }),
    ),
  ].sort()
}

/**
 * Where two changes meet: each package both change, each file all packages share when the other change has a package or such
 * a file, and each other file that both change.
 */
export function meeting(ours: string[], theirs: string[]): string[] {
  const inPackages = (paths: string[]) => paths.filter((path) => SHARED.test(path) || packageOf(path))
  const [own, other] = [inPackages(ours), inPackages(theirs)]
  const met = own.length && other.length ? [...outdating(own, other), ...outdating(other, own)] : []
  return [...new Set([...met, ...ours.filter((path) => !packageOf(path) && theirs.includes(path))])].sort()
}

const CI = 'CI or what `pnpm check` runs'
const RULE = 'the merge rule'

/**
 * What a CLI of a Runtime row takes from the repository it starts in, without being asked to open it: instruction files by
 * their name, its project settings with the rules, agents and hooks beside them, and a plugin, in any directory. A place that
 * holds them counts itself, since it can be a link. Of the skills only those count that a reviewer is told to follow: one whose
 * description speaks of reviewing, or of judging the report of another. Any other skill, and a command, is left out, though the
 * CLI shows its description to every reviewer. The case of a name is ignored, as some file systems do.
 */
const INSTRUCTS =
  /(?:^|\/)(?:(?:CLAUDE(?:\.local)?|AGENTS(?:\.override)?|GEMINI)\.md$|\.(?:claude|codex|gemini)(?:$|\/(?!(?:skills|commands)\/))|\.agents(?:$|\/(?:rules(?:$|\/)|skills$|[^/]+\.json$))|\.(?:agents|claude|codex|gemini)\/skills\/(?:frontend-design|verify)(?:$|\/)|\.claude-plugin(?:$|\/))/i

/** The files that the operator is asked about whenever they change, by what they hold. */
const FILES: [string, RegExp][] = [
  [CI, /^(?:\.github\/|scripts\/|package\.json$|tsconfig\.json$|biome\.json$|\.nvmrc$)/],
  [
    RULE,
    /^(?:packages\/(?:gate|merge)\/(?:src\/|bin\/|docs\/|package\.json$|README\.md$)|packages\/api\/src\/evidence\.ts$|packages\/beside\/bin\/guard\.ts$|packages\/ui\/src\/peer\.ts$|packages\/work\/workflows\/review\.yml$)/,
  ],
  ['what its reviewer is told', INSTRUCTS],
  ['how packages are installed', /(?:^|\/)(?:\.npmrc|\.pnpmfile\.[cm]?js)$/],
]

/** The parts of other files that the operator is asked about: a section of a document by its heading, a declaration of a source by its name, a key of a `package.json`. */
const PARTS: [string, string, string[]][] = [
  [CI, '.agents/project.md', ['Commands']],
  [RULE, '.agents/project.md', ['Rules']],
  [RULE, '.agents/skills/orchestration/SKILL.md', ['5. Prove the result', '6. Merge']],
  [RULE, '.agents/skills/release/SKILL.md', ['1. Ask once', '2. Merge into `dev`', '3. Rehearse that commit', '4. Move `main`, update the Host']],
  [RULE, 'docs/architecture/authority.md', ['Review and merge', 'Who acts']],
  [RULE, 'docs/operations/work-and-clients.md', ["Record an operator's answer", 'Prove the result', 'From a Work to `dev`', 'Ask for a review']],
  [RULE, 'packages/mcp/skills/system/SKILL.md', ['Prove the result', 'When to ask the operator']],
  // What ends the address of a process beside the Host with the Host.
  [RULE, 'packages/beside/src/index.ts', ['GUARD']],
  // Which file is the code of that guard for another package.
  [RULE, 'packages/beside/package.json', ['exports']],
  // What keeps a login that wrote the change from reviewing it.
  [
    RULE,
    'packages/work/src/index.ts',
    [
      'capable',
      'candidates',
      'passedOver',
      'lanePasses',
      'wroteFor',
      'barredFor',
      'login',
      'dispatchOf',
      'loginOf',
      'writersOf',
      'writes',
      'gaveNone',
      'writersIn',
      'chainOf',
      'reportsOn',
      'admitReview',
      'changesOf',
      'ownChange',
      'changeBefore',
      'writerFor',
      'landed',
      'withoutLogins',
      'publishStep',
      'admit',
    ],
  ],
  // What records the logins barred from a review and those that made an Attempt, and reads them back from the store.
  [RULE, 'packages/work/src/record.ts', ['admitted', 'laterEvent', 'recordSchema', 'known', 'storedRecordSchema', 'fold']],
]

/** A file whose text before and after the change is compared. */
export const isRead = (path: string): boolean =>
  isTest(path) || PARTS.some(([, file]) => file === path) || /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/.test(path)

/** The section under a heading of a document, up to the next heading of its level or above. A heading in a code block is text. */
function section(text: string, heading: string): string | undefined {
  const found: string[] = []
  let level = 0
  let fence = ''
  for (const line of text.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = ''
    } else if (mark) fence = mark
    else {
      const [, marks, title] = /^ {0,3}(#{1,6})\s+(.*?)\s*$/.exec(line) ?? []
      if (marks && marks.length <= level) level = 0
      if (marks && !level && title === heading) level = marks.length
    }
    if (level) found.push(line)
  }
  return found.length ? found.join('\n').trimEnd() : undefined
}

const DECLARES = /^( *)(?:export )?(?:default )?(?:async )?(?:function|const|let|var|class|interface|type|enum)\b\*?\s*([\w$]*)/
/** The blank lines and whole comments at the end of a text. A line with anything behind the end of a comment is code, and stays with what is before it. */
const TRAILING = /(?:\n[^\S\n]*(?:\/\/.*\r?|\/\*(?:(?!\*\/)[\s\S])*\*\/[^\S\n]*)?)+$/

/**
 * Every declaration of a name in a source, each up to the next declaration that is not deeper, so that a statement between
 * them counts with the first. The comment above a declaration is not part of it, nor of the one before, and a line inside a
 * comment declares nothing.
 */
function declaration(text: string, name: string): string | undefined {
  const found: string[][] = []
  let depth: number | undefined
  let inside = false
  for (const line of text.split('\n')) {
    const [opens, indent, declared] = (inside ? undefined : DECLARES.exec(line)) ?? []
    inside = inside ? !line.includes('*/') : /^\s*\/\*(?!.*\*\/)/.test(line)
    if (opens !== undefined && depth !== undefined && indent!.length <= depth) depth = undefined
    if (depth === undefined && declared === name) {
      depth = indent!.length
      found.push([])
    }
    if (depth !== undefined) found.at(-1)!.push(line)
  }
  return found.length ? found.map((lines) => lines.join('\n').replace(TRAILING, '')).join('\n') : undefined
}

/** A key of a `package.json`, in the order it is written, which decides between conditions. One that cannot be read is its whole text. */
function key(text: string, name: string): string | undefined {
  try {
    return JSON.stringify(mapOf(JSON.parse(text))[name])
  } catch {
    return text
  }
}

/** The named parts of a file whose text the change alters. One that only one side has was removed, renamed or added. */
function parts({ path, before, after }: Change, names: string[]): string[] {
  const read = path.endsWith('.md') ? section : path.endsWith('.json') ? key : declaration
  return names.flatMap((name) => {
    const [was, is] = [before, after].map((text) => (text === undefined ? undefined : read(text, name)))
    if (was === is) return []
    return [`${path} (${name}${was === undefined || is === undefined ? ', on one side only' : ''})`]
  })
}

/** Comments that begin a line. One behind code is left, since what looks like it can be part of a string. */
const COMMENTS = /^[ \t]*(?:\/\/.*|\/\*[\s\S]*?\*\/)/gm
const TESTS = /(?<![\w.$])(?:(?:test|it)(?:\.\w+)?|(?:await\s+[\w$]+|t|context)\.test)\s*\(/g
/** Read of a line without the space around it: one that begins with the call of a test function that skips or isolates. */
const SKIPS = /^(?:test|it|describe|suite|t|context)\.(?:skip|only|todo)\s*\(/
/** The new lines of a test file that begin so. */
function skips(before: string, after: string): string[] {
  const [had, now] = [before, after].map((text) =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => SKIPS.test(line)),
  )
  return now!.filter((line) => {
    const at = had!.indexOf(line)
    if (at >= 0) had!.splice(at, 1)
    return at < 0
  })
}

/** What one test file asks. Whether another edit of it loosens a test is for the review to say. */
function weakened({ path, before = '', after }: Change): string[] {
  if (after === undefined && (path.endsWith('.test.ts') || before.replace(COMMENTS, '').match(TESTS))) return [`a test file is removed: ${path}`]
  return skips(before, after ?? '').length ? [`a test may be skipped or isolated: ${path}`] : []
}

const map = z.record(z.string(), z.unknown())
type Mapping = z.infer<typeof map>
const mapOf = (value: unknown): Mapping => map.parse(value ?? {})
/** The keys of `after` whose value `before` does not have. */
const altered = (before: Mapping, after: Mapping): string[] => Object.keys(after).filter((key) => !isDeepStrictEqual(before[key], after[key]))
const either = (before: Mapping, after: Mapping): string[] => [...new Set([...Object.keys(before), ...Object.keys(after)])]

/** What `pnpm-workspace.yaml` adds or changes. An entry that only left the catalog asks for nothing. */
function workspace(before: string, after: string): string[] {
  const [old, now] = [mapOf(parse(before)), mapOf(parse(after))]
  return either(old, now).flatMap((key) => {
    if (isDeepStrictEqual(old[key], now[key])) return []
    if (key === 'catalog' || key === 'catalogs') return altered(mapOf(old[key]), mapOf(now[key])).map((name) => `the ${key} adds or changes ${name}`)
    return [`${key} changes`]
  })
}

/** The documents of a lock file: pnpm writes one for itself and one for the project. */
function documents(text: string): Mapping[] {
  return parseAllDocuments(text).map((document) => {
    if (document.errors.length) throw document.errors[0]!
    const value = mapOf(document.toJS())
    if (value.lockfileVersion === undefined) throw new Error('not a lock file')
    return value
  })
}

/** The version each dependency of one importer resolves to, without the peers pnpm writes after it. */
function resolved(importer: unknown): Map<string, string> {
  const found = new Map<string, string>()
  for (const section of Object.values(mapOf(importer)))
    for (const [name, value] of Object.entries(mapOf(section))) found.set(name, z.object({ version: z.string() }).parse(value).version.replace(/\(.*$/, ''))
  return found
}

/** What the lock file holds that it did not: a package, another content of one, or another version for a package that had one. */
function lock(before: string, after: string): string[] {
  const [old, now] = [documents(before), documents(after)]
  if (old.length !== now.length) return ['the number of its documents changes']
  return now.flatMap((document, at) =>
    either(old[at]!, document).flatMap((key) => {
      const [was, is] = [old[at]![key], document[key]]
      if (isDeepStrictEqual(was, is)) return []
      if (key === 'packages') return altered(mapOf(was), mapOf(is)).map((name) => `adds or changes ${name}`)
      if (key === 'snapshots')
        return altered(mapOf(was), mapOf(is))
          .filter((name) => name in mapOf(was))
          .map((name) => `changes what ${name} takes`)
      if (key === 'catalogs')
        return altered(mapOf(was), mapOf(is))
          .filter((name) => name in mapOf(was))
          .map((name) => `changes the catalog ${name}`)
      if (key === 'importers')
        return Object.entries(mapOf(is)).flatMap(([path, importer]) => {
          const had = resolved(mapOf(was)[path])
          return [...resolved(importer)]
            .filter(([name, version]) => had.has(name) && had.get(name) !== version)
            .map(([name, version]) => `moves ${name} of ${path} from ${had.get(name)} to ${version}`)
        })
      return [`${key} changes`]
    }),
  )
}

const scripts = (text: string | undefined): unknown => mapOf(JSON.parse(text ?? '{}')).scripts

/** What of one file asks the operator about dependencies and install scripts. */
function dependencies({ path, before, after }: Change): string[] {
  const whole = path === 'pnpm-workspace.yaml' ? workspace : path === 'pnpm-lock.yaml' ? lock : undefined
  try {
    if (whole) return before === undefined || after === undefined ? [`${path} is added or removed`] : whole(before, after).map((what) => `${path}: ${what}`)
    // The root package's file is asked about whole.
    if (path.endsWith('/package.json') && !isDeepStrictEqual(scripts(before), scripts(after)))
      return [`${path} changes its scripts, and an install script may run`]
    return []
  } catch (error) {
    return [`${path} cannot be read: ${(error as Error).message.split('\n')[0]}`]
  }
}

/** What of the listed files and parts the changes touch, by kind. */
function touches(changes: Change[]): string[] {
  const touched = new Map<string, string[]>()
  const touch = (kind: string, what: string[]) => void (what.length && touched.set(kind, [...(touched.get(kind) ?? []), ...what]))
  for (const change of changes) {
    for (const [kind, files] of FILES) if (files.test(change.path)) touch(kind, [change.path])
    for (const [kind, path, names] of PARTS) if (path === change.path) touch(kind, parts(change, names))
  }
  return [...touched].map(([kind, what]) => `the change touches ${kind}: ${what.join('; ')}`)
}

/** Every reason the change itself gives to ask the operator. */
export function asks(changes: Change[]): string[] {
  return [
    ...touches(changes),
    ...changes.flatMap(dependencies),
    ...changes.filter(({ added }) => added === undefined).map(({ path }) => `${path} is binary, so what changed in it cannot be read`),
    ...changes.filter(({ path }) => isTest(path)).flatMap(weakened),
  ]
}

/** Documents that an agent follows, which count as code. */
const STEERS = /^(?:\.agents\/skills|\.claude|packages\/mcp\/skills)\//

/** Whether the changes are of ordinary documents alone: no skill, none beside the tests, and none that gives a reason to ask. */
export const ordinary = (changes: Change[]): boolean =>
  changes.every(({ path }) => path.endsWith('.md') && !isTest(path) && !STEERS.test(path)) && !asks(changes).length
