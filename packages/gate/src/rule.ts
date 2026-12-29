/** What of the merge rule is read from the change itself. It reads nothing and asks nobody. */
import { isDeepStrictEqual } from 'node:util'
import { parse, parseAllDocuments } from 'yaml'
import { z } from 'zod'

/** One changed file. A binary one has no counts. `before` and `after` are its text where `isRead`, absent where the file is not there. */
export interface Change {
  path: string
  added?: number
  deleted?: number
  before?: string
  after?: string
}

/** The kinds of the line that need clean reviews by two Accounts. The operator is asked about each other one. */
export const TWICE = ['check']

export const isTest = (path: string): boolean => /^packages\/[^/]+\/tests\/|\.test\.ts$/.test(path)

/** The lines added or deleted outside tests and documents. */
export const size = (changes: Change[]): number =>
  changes.filter(({ path }) => !isTest(path) && !path.endsWith('.md')).reduce((sum, { added = 0, deleted = 0 }) => sum + added + deleted, 0)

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

const CI = 'CI or what `pnpm check` runs'
const CHECK = 'the code that runs or contains the Check'
const LOGINS = 'logins or credentials'
const PERMISSIONS = 'permissions'
const RULE = 'the merge rule'
const UNRUN = 'a script that neither CI nor `pnpm check` runs'
const JUDGES = 'what judges Research or Engineering, or a skill'

/** What needs reviews by two Accounts. The operator is asked about each other kind but `JUDGES`, which needs one review. */
const REREAD = new Set([CHECK, LOGINS, PERMISSIONS, UNRUN])

/**
 * The scripts that neither CI nor `pnpm check` runs, but a test that runs one as the thing it tests; `workflow.test.ts` holds
 * the list to that. `scripts/tests.ts` is none of them: a test file with a rule of its own imports it, so its code runs beside that rule.
 */
export const SCRIPTS = ['scripts/analysis-check.py', 'scripts/reopen-remote-control.sh']

/** The files that count whenever they change, by what they hold. */
const FILES: [string, { test(path: string): boolean }][] = [
  [UNRUN, { test: (path) => SCRIPTS.includes(path) }],
  [CI, { test: (path) => !SCRIPTS.includes(path) && /^(?:\.github\/|scripts\/|package\.json$|tsconfig\.json$|biome\.json$|\.nvmrc$)/.test(path) }],
  [
    CHECK,
    /^(?:packages\/verification\/(?:src\/(?:checks|contain|protocol|remote|scratch)\.ts|bin\/check-machine\.ts|package\.json)$|packages\/work\/(?:src\/(?:elsewhere|macos|processes|ssh|workflows)\.ts|bin\/macos-namespace\.ts|workflows\/development\.yml)$|packages\/git\/src\/)/,
  ],
  // `publish.ts` keeps a login value out of what is published, `home.ts` closes the directory of the logins to other users, and
  // `transport.ts` gives the requests of the website providers but `muse` their connection.
  [
    LOGINS,
    /^packages\/(?:runtime\/(?:bin\/worker-machine|src\/(?:antigravity|claude-code|codex|index|machine-protocol|remote))\.ts|website\/(?:bin\/website-machine|src\/(?:remote|row|secrets|transport|providers\/[^/]+\/(?:http|index)))\.ts|work\/src\/(?:accounts|publish)\.ts|host\/src\/(?:backup|home|release|scratch|settings)\.ts|mcp\/(?:bin\/(?:gateway|http)|src\/(?:gateway|http|row))\.ts)$/,
  ],
  // `.claude/` holds settings of Claude Code, `cordis.yml` which rows run, and `install.sh` the commands an
  // administrator runs with root rights. `unit.ts` writes the property list that they install on a Mac, with the user the Host
  // runs as. The files of the runtime and `scratch.ts` hold the settings of a sandbox beside a login; the others, what
  // another device may ask, `todo-edit.ts` and `projects.ts` of the host where it may write, and `projects.ts` of `work` which
  // directory is a Project.
  [
    PERMISSIONS,
    /^(?:\.claude\/|install\.sh$|packages\/(?:host\/(?:cordis\.yml|src\/(?:machines|projects|scratch|settings|todo-edit|unit)\.ts)|work\/src\/projects\.ts|runtime\/(?:bin\/worker-machine|src\/(?:antigravity|claude-code|codex|index|remote))\.ts|api\/src\/socket\.ts|mcp\/(?:bin\/(?:gateway|http|mcp)|src\/(?:gateway|http|row))\.ts)$)/,
  ],
  [
    RULE,
    /^(?:CLAUDE\.md$|packages\/(?:gate|merge)\/(?:src\/|bin\/|package\.json$|README\.md$)|packages\/reports\/src\/github\.ts$|packages\/api\/src\/evidence\.ts$|packages\/ui\/(?:src\/(?:approve|approve-button|peer)|bin\/(?:approve|guard))\.ts$|packages\/work\/workflows\/review\.yml$)/,
  ],
  ['how packages are installed', /(?:^|\/)(?:\.npmrc|\.pnpmfile\.[cm]?js)$/],
  // `packages/schedule/bin/` holds what the case of this repository runs.
  [JUDGES, /^(?:packages\/(?:verification\/src|work\/workflows|schedule\/bin|mcp\/skills)|\.agents\/skills)\/|(?:^|\/)cases\/[^/]+\.yml$/],
]

/** The parts of other files that count: a section of a document by its heading, a declaration of a source by its name, a key of a `package.json`. */
const PARTS: [string, string, string[]][] = [
  [CI, '.agents/project.md', ['Commands']],
  // Which file is the code that the Host imports to run a Check.
  [CHECK, 'packages/git/package.json', ['exports']],
  [CHECK, 'packages/work/package.json', ['exports']],
  // With what gives a reviewer the evidence and the commit it reads.
  [CHECK, 'packages/work/src/index.ts', ['runCheck', 'integrate', 'advance', 'runWorker', 'baseOf', 'evidenceFor', 'readingTask', 'publishStep']],
  // The Check a Work pins, and what a failed one blocks.
  [CHECK, 'packages/work/src/record.ts', ['checkSchema', 'dropped', 'nextMoves', 'movesOf', 'toPublish', 'nextMove']],
  // What closes the Host home before anything is kept there.
  [LOGINS, 'packages/host/bin/host.ts', ['closedHome', 'home']],
  // Which file is the code that holds a login.
  [LOGINS, 'packages/mcp/package.json', ['exports']],
  [LOGINS, 'packages/runtime/package.json', ['exports']],
  [LOGINS, 'packages/website/package.json', ['exports']],
  // Where the cookie of the Account is sent.
  [LOGINS, 'packages/website/src/providers/gemini/protocol.ts', ['ORIGIN', 'endpoints']],
  // What makes the guard of `publish.ts`, of which Workers, what passes it on, and what cleans the texts given to a Worker or published.
  [
    LOGINS,
    'packages/work/src/index.ts',
    [
      'workers',
      'staged',
      'retired',
      'loginGuard',
      'complete',
      'registered',
      'redaction',
      'reviewAsWritten',
      'reviewText',
      'partsOn',
      'recordOf',
      'fitFindings',
      'entriesOf',
      'comment',
      'ownRecord',
      'postReview',
      'postChange',
      'publishStep',
      'publish',
      'service',
    ],
  ],
  [PERMISSIONS, 'docs/decisions/ADR-0009-development-phase.md', ['Decision']],
  // What another device may ask, and what holds a request to it.
  [PERMISSIONS, 'packages/api/src/index.ts', ['readOnlyOperations', 'machineOperations']],
  // What holds its parameters to the contract, and with that the Project it names inside `projects/`; and the list that its Works must have an item of.
  [PERMISSIONS, 'packages/api/src/index.ts', ['perform', 'projectName', 'project']],
  [PERMISSIONS, 'packages/host/src/todo.ts', ['readList']],
  // What refuses a repository that is no approved workspace, and holds a Work from another machine to an item of the work list and to the machine's number of open Works.
  [PERMISSIONS, 'packages/work/src/index.ts', ['admit']],
  // What takes emails and the names of logins out of texts of `status`.
  [PERMISSIONS, 'packages/host/src/status.ts', ['line', 'askedOf', 'waiting']],
  [PERMISSIONS, 'packages/work/src/report.ts', ['withoutEmails']],
  [PERMISSIONS, 'packages/host/bin/host.ts', ['machines', 'served']],
  [PERMISSIONS, 'packages/mcp/src/index.ts', ['MODES', 'createServer']],
  // Which file is the code that holds a permission.
  [PERMISSIONS, 'packages/api/package.json', ['exports']],
  [PERMISSIONS, 'packages/host/package.json', ['exports']],
  [PERMISSIONS, 'packages/mcp/package.json', ['exports']],
  [PERMISSIONS, 'packages/runtime/package.json', ['exports']],
  [RULE, '.agents/project.md', ['Rules']],
  [RULE, '.agents/skills/orchestration/SKILL.md', ['5. Prove the result', '6. Merge']],
  [RULE, '.agents/skills/release/SKILL.md', ['1. Ask once', '2. Merge into `dev`', '3. Rehearse that commit', '4. Move `main`, update the Host']],
  [RULE, 'AGENTS.md', ['Work in the workspace', 'Boundaries']],
  [RULE, 'docs/decisions/ADR-0010-task-and-pull-request.md', ['Review and merge', 'Who acts']],
  [RULE, 'docs/operations/work-and-clients.md', ["Record an operator's answer", 'Prove the result', 'From a Work to `dev`', 'Ask for a review']],
  [RULE, 'packages/mcp/skills/system/SKILL.md', ['Prove the result', 'When to ask the operator']],
  // Who may press the merge button of the dashboard.
  [RULE, 'packages/ui/src/server.ts', ['HERE', 'TAILNET', 'allowed', 'same', 'createUi', 'guard']],
  [RULE, 'packages/ui/src/row.ts', ['APPROVE', 'approveConfig', 'rowConfig']],
  // What ends the address of the page with the Host.
  [RULE, 'packages/ui/src/beside.ts', ['GUARD']],
  // Which file is the code that the merge program merges with.
  [RULE, 'packages/ui/package.json', ['exports']],
  // What keeps a login that wrote the change from reviewing it.
  [
    RULE,
    'packages/work/src/index.ts',
    [
      'capable',
      'candidates',
      'barredFor',
      'login',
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
const ASSERTIONS = /\bassert(?:\.\w+)*\s*\(/g

/** Read of a line without the space around it: one that begins with the call of a test function that skips or isolates. */
const SKIPS = /^(?:test|it|describe|suite|t|context)\.(?:skip|only|todo)\s*\(/
/** A line that names one of the words as code does: as a property, in brackets or as an option. In a string it looks the same. */
const NAMES = /\.(?:skip|only|todo)\b|(?:^|[{,[]\s*)(['"`]?)(?:skip|only|todo)\1\s*(?:[\]},:(]|$)/
const DECLARED = /^(?:export )?(?:const|let|var|function) ([\w$]+)/

/** The new lines of a test file that name a skip, or declare what a `skip:` of the file names. */
function skips(before: string, after: string): string[] {
  const guards = new Set(['skip', ...[...after.matchAll(/\bskip\W{0,3}:(.*)/g)].flatMap(([, condition]) => condition!.match(/[\w$]+/g) ?? [])])
  const [had, now] = [before, after].map((text) =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => NAMES.test(line) || guards.has(DECLARED.exec(line)?.[1] ?? '')),
  )
  return now!.filter((line) => {
    const at = had!.indexOf(line)
    if (at >= 0) had!.splice(at, 1)
    return at < 0
  })
}

const count = (text: string, what: RegExp): number => text.replace(COMMENTS, '').match(what)?.length ?? 0

/**
 * What one test file gives: `ask` is for the operator; `fewer` and `named` need a review of the head that names no weakened test. An
 * edited assertion gives nothing: whether it is looser is for the review to say.
 */
function weakened({ path, before = '', after }: Change): { ask: string[]; fewer: string[]; named: string[] } {
  if (after === undefined && (path.endsWith('.test.ts') || count(before, TESTS))) return { ask: [`a test file is removed: ${path}`], fewer: [], named: [] }
  const now = after ?? ''
  const added = skips(before, now)
  return {
    ask: added.some((line) => SKIPS.test(line)) ? [`a test may be skipped or isolated: ${path}`] : [],
    fewer: [
      ...(count(now, TESTS) < count(before, TESTS) ? [`fewer tests are in ${path}`] : []),
      ...(count(now, ASSERTIONS) < count(before, ASSERTIONS) ? [`fewer assertions are in ${path}`] : []),
    ],
    named: added.some((line) => !SKIPS.test(line)) ? [`a new line names a skip or its guard: ${path}`] : [],
  }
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

/** What of the listed files and parts the changes touch, by kind, for the kinds that `wanted` names. */
function touches(changes: Change[], wanted: (kind: string) => boolean): string[] {
  const touched = new Map<string, string[]>()
  const touch = (kind: string, what: string[]) => void (what.length && touched.set(kind, [...(touched.get(kind) ?? []), ...what]))
  for (const change of changes) {
    for (const [kind, files] of FILES) if (files.test(change.path)) touch(kind, [change.path])
    for (const [kind, path, names] of PARTS) if (path === change.path) touch(kind, parts(change, names))
  }
  return [...touched].filter(([kind]) => wanted(kind)).map(([kind, what]) => `the change touches ${kind}: ${what.join('; ')}`)
}

/** Every reason the change itself gives for reviews of its head by two Accounts, whatever its size. */
export const rereads = (changes: Change[]): string[] => touches(changes, (kind) => REREAD.has(kind))

/** Those of them that are logins, for which fewer reviews count. */
export const logins = (changes: Change[]): string[] => touches(changes, (kind) => kind === LOGINS)

/** Every reason the change itself gives for one review of its head, whatever its size: what it touches, or that it is of tests alone. */
export function judging(changes: Change[]): string[] {
  const tests = size(changes) ? [] : changes.filter(({ path }) => isTest(path)).map(({ path }) => path)
  return [
    ...touches(changes, (kind) => kind === JUDGES),
    ...(tests.length ? [`the change has 0 lines outside tests and documents, and changes tests: ${tests.join('; ')}`] : []),
  ]
}

/** Every reason the change itself gives for one review of its head that names no weakened test, whatever its size. */
export const recounts = (changes: Change[]): string[] =>
  changes
    .filter(({ path }) => isTest(path))
    .flatMap((change) => {
      const { fewer, named } = weakened(change)
      return [...fewer, ...named]
    })

/** Those of them that are lines that name a skip, for which fewer reviews count. */
export const guards = (changes: Change[]): string[] => changes.filter(({ path }) => isTest(path)).flatMap((change) => weakened(change).named)

/** Every reason the change itself gives to ask the operator. */
export function asks(changes: Change[]): string[] {
  return [
    ...touches(changes, (kind) => !REREAD.has(kind) && kind !== JUDGES),
    ...changes.flatMap(dependencies),
    ...changes.filter(({ added }) => added === undefined).map(({ path }) => `${path} is binary, so what changed in it cannot be read`),
    ...changes.filter(({ path }) => isTest(path)).flatMap((change) => weakened(change).ask),
  ]
}
