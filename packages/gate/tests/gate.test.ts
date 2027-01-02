/**
 * The rules that only read the change, asked of `asks()`; and the command, against a stand-in Host on a real socket, a stand-in
 * `gh`, and real git repositories. `run` calls the function of the command in this process; `start` runs the command as a child
 * process, for what only a process shows.
 */
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { after, describe, test, type TestContext } from 'node:test'
import { perform, type Handlers, type WorkView } from '@system/api'
import { evidenceOf, partsOf } from '@system/api/evidence'
import { serve, socketPath } from '@system/api/socket'
import { soloFrom } from '../../work/tests/support/solo.ts'
import { workflows } from '../../work/src/workflows.ts'
import { run as command } from '../src/index.ts'
import { asks, isRead, meeting } from '../src/rule.ts'
import { Repository } from '../src/github.ts'
import { standIn } from './support/gh.ts'
import { commitTree, git, tipOf, treeOn } from './support/remote.ts'

/** `run` changes the directory and the environment of the process: the slowest tests have each their own. */
const it = soloFrom(import.meta.filename, 3)

const ROOT = join(import.meta.dirname, '..', '..', '..')
const ENTRY = join(import.meta.dirname, '..', 'bin', 'gate.ts')
/** A bound for a run that hangs. One run takes seconds, and many times that on a machine others compute on. */
const LIMIT = 10 * 60_000
const ADDRESS = 'https://github.com/example/system.git'
const URL = 'https://github.com/example/system/pull/7'
/** When the pull request was opened, as GitHub writes it. */
const OPENED = '2026-12-01T00:00:00Z'
/** The verdicts on the criteria, which every review here gives unless a test takes them out. */
const VERDICTS = 'Criteria:\n- 5be90e6d/csv-output: not-met: packages/api/tests/a.test.ts:1\n- 5be90e6d/other: unknown: not read\n\n'
const CLEAN = `The change holds.\n\n${VERDICTS}Merge evidence: important=0; tests-weakened=0; always-asked=none\n`
/** A review whose short part names a finding that its last line does not count. */
const CONTRADICTED = CLEAN.replace('Merge', 'Short findings:\n- important: a.ts:1: x\n- minor: a.ts:2: y\nMerge')
const line = (important: number, tests: number, asked: string) =>
  `Read.\n\n${VERDICTS}Merge evidence: important=${important}; tests-weakened=${tests}; always-asked=${asked}\n`

test('the last line and the criterion verdicts `review.yml` asks for are read, with each kind and each word it names', () => {
  const instructions = workflows.review!.steps.flatMap((step) => (step.kind === 'worker' ? [step.instructions!] : [])).join('\n')
  const form = /`(Merge evidence: [^`]*<kinds>)`/.exec(instructions)![1]!
  // Every word in backticks on the line that names the kinds, but the name of the field itself.
  const words = [...instructions.match(/^\s*`always-asked` .*$/m)![0].matchAll(/`([^`]+)`/g)].map((match) => match[1]!).slice(1)
  assert.ok(words.includes('none'))
  const kinds = words.filter((word) => word !== 'none')
  assert.ok(kinds.length > 0)
  for (const asked of ['none', ...kinds, kinds.join(', ')]) {
    const written = form.replace('<number>', '2').replace('<number>', '3').replace('<kinds>', asked)
    assert.deepEqual(evidenceOf(`Read.\n\n${written}\n`), { important: 2, weakened: 3, kinds: asked }, written)
  }
  // The form of a criterion verdict stands there too, with each word it takes, and what it gives is read by the same parser.
  const [, asked] = /`(- <label>: <word>: [^`]*)`/.exec(instructions)!
  const heading = /the line `(Criteria:)` alone/.exec(instructions)![1]!
  const wordsTaken = /The word is ([^.;:]*)/.exec(instructions)![1]!
  const taken = [...wordsTaken.matchAll(/`([^`]+)`/g)].map((match) => match[1]!)
  assert.deepEqual(taken, ['met', 'not-met', 'unknown'])
  const given = taken.map((word, at) =>
    asked!
      .replace('<label>', `5be90e6d/c-${at}`)
      .replace('<word>', word)
      .replace(/<[^>]+>$/, `a.ts:${at}`),
  )
  const example = /such as `(- [^`]+)`/.exec(instructions)![1]!
  assert.deepEqual(partsOf([heading, ...given, example, 'Short findings:', '- none', form].join('\n')).verdicts, [
    { label: '5be90e6d/c-0', word: 'met', evidence: 'a.ts:0' },
    { label: '5be90e6d/c-1', word: 'not-met', evidence: 'a.ts:1' },
    { label: '5be90e6d/c-2', word: 'unknown', evidence: 'a.ts:2' },
    { label: '5be90e6d/csv-output', word: 'met', evidence: 'packages/cli/tests/export.test.ts:41' },
  ])
  // A number that no record can hold is not a count.
  assert.equal(evidenceOf(`Merge evidence: important=${'9'.repeat(400)}; tests-weakened=0; always-asked=none`), undefined)
})

const lines = (count: number, word = 'line') => Array.from({ length: count }, (_, at) => `${word} ${at}\n`).join('')

const catalog = (more = '') => `packages:\n  - "packages/*"\nallowBuilds:\n  koffi: false\ncatalog:\n  zod: ~4.6.6\n${more}`
/** A lock file as pnpm writes one: two documents, the first for pnpm itself. */
const lock = ({ zod = '4.6.6', packages = [] as string[], importer = '', catalog = '~4.6.6', takes = '{}', more = '' } = {}) => `---
lockfileVersion: '9.0'
packages:
  'pnpm@12.0.0':
    resolution: {integrity: sha512-pnpm}
---
lockfileVersion: '9.0'
catalogs:
  default:
    zod:
      specifier: ${catalog}
      version: 4.6.6
importers:
  packages/api:
    dependencies:
      zod:
        specifier: 'catalog:'
        version: ${zod}
${importer}packages:
${['zod@4.6.6', 'yaml@2.9.1', ...packages].map((key) => `  '${key}':\n    resolution: {integrity: sha512-${key}}\n`).join('')}snapshots:
  zod@4.6.6: ${takes}
  yaml@2.9.1: {}
${more}`

/** Lines of the log of a job, each with its time as GitHub writes it. */
const logged = (...lines: string[]) => lines.map((one) => `2026-12-01T00:00:00.0000000Z ${one}\r\n`).join('')
const merging = (head: string, base: string) => `HEAD is now at 1a2b3c4 Merge ${head} into ${base}`
/** The part of the log that `actions/checkout` writes for a pull request, with a group of its own, and the last line it writes there. */
const checkout = (last: string) =>
  logged(
    '##[group]Run actions/checkout@v7',
    '##[endgroup]',
    '##[group]Checking out the ref',
    "Note: switching to 'refs/remotes/pull/7/merge'.",
    last,
    '##[endgroup]',
  )
/** The part of a later step, whose command the runner colours. */
const step = (...lines: string[]) =>
  logged('##[group]Run test "$TESTS $REST" = \'success success\'', '\u001b[36;1mtest "$TESTS $REST" = \'success success\'\u001b[0m', '##[endgroup]', ...lines)
/** The log of a job that tested the merge of `head` into `base`. */
const checkedOut = (head: string, base: string) => checkout(merging(head, base)) + step()

/** A check run as GitHub lists one: a newer run has a higher ID, and one that has not ended has no conclusion. */
const ran = (id: number, name: string, conclusion: string | null = 'success') => ({
  id,
  name,
  status: conclusion === null ? 'in_progress' : 'completed',
  conclusion,
})

const BASE = {
  'README.md': 'System\n',
  'packages/api/src/a.ts': 'export const a = 1\n',
  'packages/api/tests/a.test.ts': "test('a', () => { assert.equal(a, 1) })\n",
  'pnpm-workspace.yaml': catalog(),
  'pnpm-lock.yaml': lock(),
  'package.json': '{ "name": "system" }\n',
}

/** `lost` is the Worker of a first Attempt that was lost. */
/** `version` is that of the Workflow, the present one by default. */
interface Review {
  version?: number
  worker?: string
  lost?: string
  text?: string
  head?: string
  url?: string
  status?: WorkView['status']
  admittedAt?: string
  endedAt?: string
  named?: false
}
type Files = Record<string, string | Buffer | undefined>
interface Setup {
  /** Files of `dev` beside those of BASE. */
  base?: Files
  /** The files of the pull request's one commit; `undefined` removes one. */
  change?: Files
  reviews?: Review[]
}

/** A remote whose `dev` is BASE and a clone of it, which each site copies instead of making them. */
const MODEL = mkdtempSync(join(tmpdir(), 'system-gate-model-'))
const [MODEL_REMOTE, MODEL_CHECKOUT] = [join(MODEL, 'system.git'), join(MODEL, 'checkout')]
git(MODEL_REMOTE, ['init', '--quiet', '--bare', '--template='])
const FIRST = commitTree(MODEL_REMOTE, treeOn(MODEL_REMOTE, undefined, BASE), [], 'a commit')
git(MODEL_REMOTE, ['update-ref', 'refs/heads/dev', FIRST])
execFileSync('git', ['clone', '--quiet', '--template=', '--branch', 'dev', MODEL_REMOTE, MODEL_CHECKOUT], { stdio: 'pipe' })
execFileSync('git', ['-C', MODEL_CHECKOUT, 'config', 'remote.origin.url', ADDRESS])

/** What a call of the command's function writes. What anything else writes, as the report of the tests, goes its way. */
const written = new AsyncLocalStorage<{ out: string; err: string }>()
for (const [name, stream] of [
  ['out', process.stdout],
  ['err', process.stderr],
] as const) {
  const write = stream.write.bind(stream) as (...args: unknown[]) => boolean
  stream.write = ((...args: unknown[]) => {
    const call = written.getStore()
    if (call) call[name] += args[0]
    return call ? true : write(...args)
  }) as typeof stream.write
}
/** The calls in this process that have not ended. */
let going = 0
after(() => {
  rmSync(MODEL, { recursive: true, force: true })
  // One that outlasted the bound of its test would keep this process after its last test has been told.
  if (going) setTimeout(() => process.exit(1), 1000).unref()
})

async function site(t: TestContext, { base: more = {}, change = { 'packages/api/src/a.ts': 'export const a = 2\n' }, reviews = [{}] }: Setup = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-gate-'))
  const [home, bin, remote, checkout] = [join(dir, 'home'), join(dir, 'bin'), join(dir, 'system.git'), join(dir, 'checkout')]
  mkdirSync(home)
  mkdirSync(bin)
  cpSync(MODEL_REMOTE, remote, { recursive: true })
  cpSync(MODEL_CHECKOUT, checkout, { recursive: true })
  appendFileSync(join(checkout, '.git', 'config'), `[url "${remote}"]\n\tinsteadOf = ${ADDRESS}\n`)
  const local = (...args: string[]) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8', stdio: 'pipe' })
  const commit = (parents: string[], files: Files, tree = treeOn(remote, parents[0], files), message = 'a commit') => commitTree(remote, tree, parents, message)
  const base = Object.keys(more).length ? commit([FIRST], more) : FIRST
  git(remote, ['update-ref', 'refs/heads/dev', base])
  const head = commit([base], change)
  const github = {
    repository: 'example/system',
    remote,
    pull: { number: 7, created_at: OPENED, state: 'open', html_url: URL, head: { sha: head, ref: 'topic' }, base: { ref: 'dev' } },
    checks: [ran(2, 'check'), ran(1, 'docs')],
    statuses: [] as { context: string; state: string }[],
    threads: [{ isResolved: true, path: 'README.md' }],
    logs: {} as Record<string, string>,
    /** Whether `gh` knows the flag that lets a log with escape sequences through. */
    allows: true,
    /** What `gh` says is the tip of `dev`, when it is not that of the remote. */
    dev: undefined as string | undefined,
    /** The other pull requests, and the issues, which have no address here. */
    issues: [] as object[],
    /** A part of the address of each read that GitHub refuses. */
    refuses: undefined as string | undefined,
  }
  const hub = standIn(bin, github)
  /** Makes a commit the head of the pull request. */
  const push = (commit: string) => {
    git(remote, ['update-ref', 'refs/heads/topic', commit])
    github.pull.head.sha = commit
  }
  push(head)

  const works = new Map<string, WorkView>()
  const artifacts = new Map<string, string>()
  /** The Works whose rows do not name the pull request, as an older Host gives them. */
  const unnamed = new Set<string>()
  const review = ({
    worker = 'codex/1',
    lost,
    text = CLEAN,
    head: read = head,
    url = URL,
    status = 'succeeded',
    admittedAt = '2026-12-01T00:00:00.000Z',
    endedAt = admittedAt,
    named,
    version = workflows.review!.version,
  }: Review = {}): string => {
    const id = `w-${String(works.size + 1).padStart(16, '0')}`
    artifacts.set(`result-${id}`, text)
    if (named === false) unnamed.add(id)
    works.set(id, {
      id,
      status,
      workflow: { id: 'review', version },
      task: `task-${id}`,
      integration: { state: 'none' },
      acceptance: 'unverified',
      events: 1,
      admittedAt,
      updatedAt: '2026-12-01T00:00:00.000Z',
      reviews: { work: 'w-reviewed', number: 7, url, head: read, mergeBase: base },
      steps: [
        {
          id: 'review',
          kind: 'worker',
          state: 'succeeded',
          attempts: [
            ...(lost ? [{ id: `${id}.review.0`, status: 'lost' as const, worker: lost }] : []),
            { id: `${id}.review.1`, status: 'succeeded', worker, endedAt },
          ],
        },
      ],
      ...(status === 'succeeded' ? { result: `result-${id}` } : {}),
    })
    return id
  }
  for (const one of reviews) review(one)
  /** The Works asked for with `work.show`, in order. */
  const shown: string[] = []
  /** When `hold` is set, `work.show` answers nothing until that many calls wait, and a moment more, so that any further call joins them. */
  const reading = { hold: 0, now: 0, most: 0, gate: Promise.withResolvers<void>() }
  const handlers = {
    // Two Works a page, so that a list of more is read only by a command that follows `next`.
    'work.list': ({ after }) => {
      const all = [...works.values()]
      const from = after === undefined ? 0 : all.findIndex(({ id }) => id === after) + 1
      const page = all.slice(from, from + 2)
      return {
        works: page.map(({ id, status, admittedAt, workflow, reviews }) => ({
          id,
          status,
          admittedAt,
          workflow: workflow?.id,
          ...(unnamed.has(id) || !reviews ? {} : { reviews: { number: reviews.number, url: reviews.url } }),
        })),
        ...(from + 2 < all.length ? { next: page.at(-1)!.id } : {}),
      }
    },
    'work.show': async ({ work }) => {
      shown.push(work)
      reading.most = Math.max(reading.most, ++reading.now)
      if (reading.hold) {
        if (reading.now === reading.hold) setTimeout(reading.gate.resolve, 500)
        // A command that reads fewer at a time is let go after a while, and `most` says how many it read.
        await Promise.race([reading.gate.promise, delay(5000, undefined, { ref: false })])
      }
      reading.now--
      return works.get(work)!
    },
    // A text comes in short parts, as a long one does, so its last line is never in the first.
    'artifact.read': ({ artifact, offset = 0 }) => {
      const text = artifacts.get(artifact)!
      const next = offset + 40
      const rest = next < text.length
      return { id: artifact, kind: 'text', bytes: text.length, offset, text: text.slice(offset, next), more: rest, ...(rest ? { next } : {}) }
    },
  } as Partial<Handlers> as Handlers
  const served = await serve(socketPath(home), (name, params) => perform(handlers, name, params))
  t.after(async () => {
    await served.close()
    hub.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const env = { HOME: dir, SYSTEM_HOME: home, PATH: bin }
  /** What a run gave, once nothing but reads was asked of `gh`. */
  const ended = (status: number | null, out: string, err: string) => {
    assert.deepEqual(
      hub.made.filter((call) => !/^api --method (?:GET|POST graphql) /.test(call)),
      [],
      'the command asks a write of `gh`',
    )
    return { status, answer: out.split('\n')[0]!, out, err }
  }
  const start = (args: string[] = ['7'], more: Record<string, string> = {}): Promise<ReturnType<typeof ended>> =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [ENTRY, ...args], { cwd: checkout, env: { ...process.env, ...env, ...more }, timeout: LIMIT })
      let out = ''
      let err = ''
      child.stdout.on('data', (chunk) => {
        out += chunk
      })
      child.stderr.on('data', (chunk) => {
        err += chunk
      })
      child.on('error', reject)
      child.on('close', (status) => {
        try {
          resolve(ended(status, out, err))
        } catch (error) {
          reject(error)
        }
      })
    })
  /** One at a time: the directory and the environment are those of this process. The bound of the test is that of the run. */
  const run = async (args: string[] = ['7']) => {
    assert.equal(going, 0, 'another run has not ended')
    const [from, was] = [process.cwd(), Object.keys(env).map((name) => [name, process.env[name]] as const)]
    const call = { out: '', err: '' }
    process.chdir(checkout)
    Object.assign(process.env, env)
    going++
    try {
      return ended(await written.run(call, () => command(args)), call.out, call.err)
    } finally {
      going--
      process.chdir(from)
      for (const [name, value] of was)
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
    }
  }

  return {
    dir,
    base,
    head,
    remote,
    github,
    /** Every call of `gh`. */
    made: hub.made,
    push,
    review,
    works,
    artifacts,
    shown,
    reading,
    commit,
    local,
    start,
    run,
    close: () => served.close(),
    /** A commit on `dev`. */
    advance: (files: Files): string => {
      const next = commit([tipOf(remote, 'dev')!], files)
      git(remote, ['update-ref', 'refs/heads/dev', next])
      return next
    },
    /** The tree git's own merge of two commits gives. */
    merged: (one: string, other: string): string => git(remote, ['merge-tree', '--write-tree', one, other]).trim(),
    /** Runs of the command with `more` of `gh` changed for them alone. */
    apart: (more: Partial<typeof github>) => ({
      run: async () => {
        const was = { ...github }
        Object.assign(github, more)
        try {
          return await run()
        } finally {
          Object.assign(github, was)
        }
      },
    }),
  }
}
type Site = Awaited<ReturnType<typeof site>>

/** Any character that is not printed, but the end of a line. */
const CONTROL = /[^\n\P{C}]/u
const STATUS: Record<string, number> = { merge: 0, 'not-yet': 3, ask: 4 }
/** The command gives this answer, for these reasons in this order and no other. */
async function answers(here: Pick<Site, 'run'>, answer: 'merge' | 'not-yet' | 'ask', ...reasons: RegExp[]): Promise<void> {
  const got = await here.run()
  assert.deepEqual([got.answer, got.status], [answer, STATUS[answer]], got.out + got.err)
  assert.doesNotMatch(got.out, CONTROL)
  gives(got.out.trimEnd().split('\n').slice(2), reasons)
}
/** Each line is what the pattern at its place says, and there is no other line. */
function gives(lines: string[], reasons: RegExp[]): void {
  assert.equal(lines.length, reasons.length, lines.join('\n'))
  for (const [at, reason] of reasons.entries()) assert.match(lines[at]!, reason)
}
/** Every row is asked, and each one that fails is told by its name. */
async function rows<Row extends readonly [string, ...unknown[]]>(cases: Row[], check: (...row: Row) => void | Promise<void>): Promise<void> {
  const failed: string[] = []
  for (const row of cases)
    try {
      await check(...row)
    } catch (error) {
      failed.push(`${row[0]}: ${(error as Error).message}`)
    }
  assert.ok(!failed.length, failed.join('\n\n'))
}
/** What the rules say of files of `base` that become those of `change`; `undefined` removes one. */
const asksOf = (base: Record<string, string>, change: Record<string, string | undefined>): string[] =>
  asks(Object.entries(change).map(([path, after]) => ({ path, added: 1, ...(isRead(path) ? { before: base[path], after } : {}) })))

const CI = 'CI or what `pnpm check` runs'
const RULE = 'the merge rule'
const INSTALL = 'how packages are installed'
const TOLD = 'what its reviewer is told'
/** Every listed file, by what it holds. */
const FILES: Record<string, string[]> = {
  [CI]: ['.github/workflows/check.yml', '.nvmrc', 'biome.json', 'package.json', 'scripts/docs.py', 'scripts/new.sh', 'scripts/tests.ts', 'tsconfig.json'],
  [RULE]: [
    'packages/api/src/evidence.ts',
    'packages/beside/bin/guard.ts',
    'packages/gate/README.md',
    'packages/gate/bin/gate.ts',
    'packages/gate/docs/new.md',
    'packages/gate/package.json',
    'packages/gate/src/github.ts',
    'packages/gate/src/index.ts',
    'packages/gate/src/rule.ts',
    'packages/merge/README.md',
    'packages/merge/bin/merge.ts',
    'packages/merge/docs/new.md',
    'packages/merge/package.json',
    'packages/merge/src/index.ts',
    'packages/merge/src/programs.ts',
    'packages/ui/src/peer.ts',
    'packages/work/workflows/review.yml',
  ],
  [INSTALL]: ['.npmrc', 'packages/api/.pnpmfile.cjs'],
}
/** Files the repository may hold and does not. */
const ABSENT = ['packages/gate/docs/new.md', 'packages/merge/docs/new.md', 'scripts/new.sh', ...FILES[INSTALL]!]
/** Every listed part: what it holds, its file and its name, which is a Markdown heading, a declaration or a key of a `package.json`. */
const PARTS: [string, string, string[]][] = [
  [CI, '.agents/project.md', ['Commands']],
  [RULE, '.agents/project.md', ['Rules']],
  [RULE, '.agents/skills/orchestration/SKILL.md', ['5. Prove the result', '6. Merge']],
  [RULE, '.agents/skills/release/SKILL.md', ['1. Ask once', '2. Merge into `dev`', '3. Rehearse that commit', '4. Move `main`, update the Host']],
  [RULE, 'docs/architecture/authority.md', ['Review and merge', 'Who acts']],
  [RULE, 'docs/operations/work-and-clients.md', ["Record an operator's answer", 'Prove the result', 'From a Work to `dev`', 'Ask for a review']],
  [RULE, 'packages/mcp/skills/system/SKILL.md', ['Prove the result', 'When to ask the operator']],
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
  [RULE, 'packages/work/src/record.ts', ['admitted', 'laterEvent', 'recordSchema', 'known', 'storedRecordSchema', 'fold']],
  [RULE, 'packages/beside/src/index.ts', ['GUARD']],
  [RULE, 'packages/beside/package.json', ['exports']],
]
const source = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
/** `text` with the part `name`, the outermost of that name, changed where it ends: a section under it at its end, or the end of the line that closes the declaration. */
function edited(text: string, name: string): string {
  if (text.startsWith('{')) return JSON.stringify({ ...JSON.parse(text), [name]: { './changed': './changed.ts' } })
  const lines = text.split('\n')
  const all = lines.flatMap((line, at) =>
    (/^#+ /.test(line) ? line.replace(/^#+ /, '') === name : new RegExp(`^ *(?:export )?(?:async )?(?:const|let|function) ${name}\\b`).test(line)) ? [at] : [],
  )
  const depth = (at: number) => lines[at]!.search(/\S/)
  const opens = all.filter((at) => all.every((other) => depth(at) <= depth(other)))
  assert.equal(opens.length, 1, `${name} opens one part of its file`)
  // An inner `const login` of the index of work counts with the listed one.
  assert.equal(all.length, name === 'login' ? 2 : 1, `${name} is declared once`)
  const at = opens[0]!
  const [, marks, indent] = /^(#*)( *)/.exec(lines[at]!)!
  if (marks) {
    const next = lines.findIndex((line, index) => index > at && new RegExp(`^#{1,${marks.length}} `).test(line))
    lines.splice(next < 0 ? lines.length : next, 0, `${marks}# Changed`, '')
  } else
    lines[lines[at]!.endsWith('{') ? lines.findIndex((line, index) => index > at && (line === `${indent}}` || line === `${indent}})`)) : at] += ' // changed'
  return lines.join('\n')
}
/** What the answer says the change touches, by kind. */
const touched = (reasons: string[]): Record<string, string[]> =>
  Object.fromEntries(
    reasons.map((reason) => /^the change touches (.+?): (.+)$/.exec(reason) ?? assert.fail(reason)).map(([, kind, what]) => [kind, what!.split('; ').sort()]),
  )

describe('what the change itself asks', () => {
  test('each listed file and part is asked about, by what it holds', () => {
    const base: Record<string, string> = {}
    const change: Record<string, string> = {}
    for (const path of Object.values(FILES).flat()) {
      base[path] = ABSENT.includes(path) ? '' : source(path)
      change[path] = `${base[path]}\n`
    }
    for (const [, path, names] of PARTS) {
      base[path] ??= source(path)
      for (const name of names) change[path] = edited(change[path] ?? base[path], name)
    }
    const expected = structuredClone(FILES)
    for (const [kind, path, names] of PARTS) expected[kind]!.push(...names.map((name) => `${path} (${name})`))
    for (const paths of Object.values(expected)) paths.sort()
    assert.deepEqual(touched(asksOf(base, change)), expected)
    const page = 'docs/architecture/authority.md'
    for (const name of ['Other machines', 'The findings loop'])
      assert.deepEqual(asksOf({ [page]: source(page) }, { [page]: edited(source(page), name) }), [], name)
    const dashboard = 'packages/ui/package.json'
    assert.deepEqual(asksOf({ [dashboard]: source(dashboard) }, { [dashboard]: edited(source(dashboard), 'exports') }), [], dashboard)
  })

  test('a file by which a change can instruct its reviewer is asked about by its name in any directory, and no other document or skill', () => {
    const told = [
      'AGENTS.md',
      '.agents/shared/AGENTS.md',
      '.agents/skills/test/CLAUDE.md',
      'docs/AGENTS.override.md',
      'packages/api/CLAUDE.md',
      'packages/a b\n/CLAUDE.local.md',
      'packages/api/GEMINI.md',
      // A machine whose file system does not tell the cases apart opens it under the other name.
      'packages/api/Claude.md',
      '.claude/settings.json',
      '.claude/agents/reader.md',
      'packages/api/.claude/rules/deep/a.md',
      '.codex/config.toml',
      '.gemini/settings.json',
      '.agents/hooks.json',
      '.agents/rules/a.md',
      '.agents/skills/test/.claude-plugin/plugin.json',
      // Each can be a link to a directory with any of these.
      '.claude',
      'packages/api/.codex',
      '.gemini',
      '.agents',
      '.agents/rules',
      '.claude/skills',
      '.agents/skills/test/.claude-plugin',
      '.agents/skills',
      // A skill that a reviewer is told to follow, and the link by which a CLI finds it.
      '.agents/skills/verify/SKILL.md',
      '.agents/skills/frontend-design/more.md',
      '.claude/skills/verify',
      'packages/api/.codex/skills/verify/SKILL.md',
      '.gemini/skills/verify/SKILL.md',
    ]
    const untold = [
      'README.md',
      'docs/agents.md.md',
      'docs/my-AGENTS.md',
      'docs/claude/settings.md',
      'my.claude/settings.json',
      '.agents/project.md',
      '.agents/replay/new.yml',
      '.agents/skills/test/SKILL.md',
      '.agents/skills/test/more.json',
      '.agents/skills/verify-more/SKILL.md',
      'docs/skills/verify/SKILL.md',
      '.claude/skills/test',
      '.claude/skills/test/SKILL.md',
      '.claude/commands/new.md',
      '.codex/skills/test/SKILL.md',
      '.mcp.json',
      'packages/mcp/skills/system/new.md',
    ]
    for (const path of told) assert.deepEqual(asksOf({}, { [path]: 'new\n' }), [`the change touches ${TOLD}: ${path}`])
    for (const path of untold) assert.deepEqual(asksOf({}, { [path]: 'new\n' }), [], path)
    // A skill of this repository whose description speaks to one who reviews is in the rule.
    const skills = readdirSync(join(ROOT, '.agents/skills')).map((name) => `.agents/skills/${name}/SKILL.md`)
    const forReviewers = skills.filter((path) => /^description:.*\breview(?:ing|ers?)\b/im.test(source(path)))
    assert.ok(forReviewers.length)
    for (const path of forReviewers) assert.equal(asksOf({}, { [path]: 'new\n' }).length, 1, path)
  })

  test('a named part that was removed or renamed', () => {
    const [skill, code, page] = ['.agents/skills/orchestration/SKILL.md', 'packages/work/src/index.ts', 'docs/architecture/authority.md']
    const gone = 'on one side only'
    const base = { [skill]: source(skill), [code]: source(code), [page]: source(page) }
    const change = {
      [skill]: source(skill).replace('\n## 6. Merge\n', '\n## 6. Merging\n'),
      [code]: source(code).replace('const admitReview =', 'const admitTheReview ='),
      // Its heading is text of a code block, and no longer a heading.
      [page]: source(page).replace('\n## Review and merge\n', '\n```\n## Review and merge\n```\n'),
    }
    assert.deepEqual(touched(asksOf(base, change)), {
      [RULE]: [`${skill} (6. Merge, ${gone})`, `${code} (admitReview, ${gone})`, `${page} (Review and merge, ${gone})`].sort(),
    })
  })

  test('code behind or between comments counts with the declaration before it, and a whole comment does not', () => {
    const [path, name] = ['packages/beside/src/index.ts', 'GUARD']
    const text = source(path)
    /** The source with these lines after the declaration. */
    const followed = (more: string) => text.replace(new RegExp(`^const ${name} = .*\n`, 'm'), (found) => `${found}${more}`)
    const code = [
      `/* Keep only per-user socket paths. */ ${name}.splice(0, 1)\n`,
      "/* Sockets handled separately. */.filter(path => path !== '/run')\n",
      `/*\n * Keep only per-user socket paths.\n */ ${name}.splice(0, 1)\n`,
      '  * 2\n',
      `/* Before. */ ${name}.splice(0, 1) /* Behind. */\n`,
      // A line of the comment looks like the next declaration.
      `/*\ntype of the paths\n*/ ${name}.splice(0, 1)\n`,
    ]
    for (const more of code) assert.deepEqual(touched(asksOf({ [path]: text }, { [path]: followed(more) })), { [RULE]: [`${path} (${name})`] }, more)

    const comments = [
      '',
      '// One line.\n',
      '\n/* One line. */  \n',
      '/**\n * Several lines,\n * and `code`.\n */\n',
      '/*\ntype of the paths\n/* and more\n*/\n\n// One line.\n',
    ]
    for (const was of comments) for (const is of comments) assert.deepEqual(asksOf({ [path]: followed(was) }, { [path]: followed(is) }), [], `${was} to ${is}`)
  })

  const whole = "test('a', async context => {\n  assert.equal(1, 1)\n  assert(2)\n})\ntest('b', () => {})\ntest('c', { skip: true }, () => {})\n"
  const path = 'packages/api/tests/b.test.ts'
  const both = (before: string, after: string | undefined): string[] => asksOf({ [path]: before }, { [path]: after })
  const asked = [`a test may be skipped or isolated: ${path}`]

  test('a removed test file is asked, and fewer tests or assertions in one are not', () => {
    assert.deepEqual(both(whole, undefined), [`a test file is removed: ${path}`])
    assert.deepEqual(both('contract()\n', undefined), [`a test file is removed: ${path}`], 'one whose tests another file declares')
    assert.deepEqual(both(whole, "test('a', () => {})\n"), [])
    // One under another name than `*.test.ts` is one when it held a test, in each form that `node:test` has.
    const shared = 'packages/api/tests/shared.ts'
    for (const held of [whole, "t.test('d', () => {})\n", "context.test('d', () => {})\n", "await parent.test('d', () => {})\n"])
      assert.deepEqual(asksOf({ [shared]: held }, { [shared]: undefined }), [`a test file is removed: ${shared}`], held)
    for (const none of ['assert.ok(1)\n', "// test('d', () => {})\n"]) assert.deepEqual(asksOf({ [shared]: none }, { [shared]: undefined }), [], none)
  })

  test('a new line that begins with a call that skips or isolates is asked, whatever stands around it', () => {
    for (const call of [
      "test.skip('d', () => {})",
      "  it.only('d', () => {})",
      "t.todo('later')",
      '  context.skip()',
      "describe.skip('d', () => {})",
      "suite.only('d', () => {})",
      "test.only('d', () => {})",
    ])
      assert.deepEqual(both(whole, `${whole}${call}\n`), asked, call)
    const skips = "test.skip('d', () => {})\n"
    assert.deepEqual(both(skips, skips), [])
    assert.deepEqual(both(skips, `${skips}${skips}`), asked, 'a second one like the first')
    assert.deepEqual(both(skips, skips.replace("'d'", "'e'")), asked, 'an edited title')
    assert.deepEqual(both(whole, `${whole}${skips}test('e', { skip }, () => {})\n`), asked, 'beside a line that only names one')
  })

  const named: [string, string][] = [
    ['the option `skip: true`', "test('c', { skip: true }, () => {})"],
    ['the option `skip` on a line of its own', "test('d', {\n  skip\n}, () => {})"],
    ["`test['skip']`", "test['skip']('d', () => {})"],
    ['a skip behind other code', "if (late) test.skip('d', () => {})"],
    ['the words in a string', 'const data = "test.skip(\'c\', { skip: true })"'],
    ['a property of a value', 'answer.todo.items = []'],
  ]
  test('any other new line that names a skip is not asked', () => rows(named, (_, line) => assert.deepEqual(both(whole, `${whole}${line}\n`), [])))

  const importer = `  packages/new:\n    dependencies:\n      yaml:\n        specifier: 'catalog:'\n        version: 2.9.1\n`
  const dependencies: [string, Record<string, string | undefined>, ...RegExp[]][] = [
    ['a lock file that is removed', { 'pnpm-lock.yaml': undefined }, /^pnpm-lock\.yaml is added or removed$/],
    ['a workspace file that is removed', { 'pnpm-workspace.yaml': undefined }, /^pnpm-workspace\.yaml is added or removed$/],
    ['a script of a package, which an install may run', { 'packages/api/package.json': '{ "scripts": { "postinstall": "x" } }\n' }, /install script/],
    ['a dependency added to the catalog', { 'pnpm-workspace.yaml': catalog('  left-pad: 1.0.0\n') }, /catalog.*left-pad/],
    ['a version raised in the catalog', { 'pnpm-workspace.yaml': catalog().replace('~4.6.6', '~4.7.0') }, /catalog.*zod/],
    ['an `allowBuilds` answer that is changed', { 'pnpm-workspace.yaml': catalog().replace('koffi: false', 'koffi: true') }, /allowBuilds changes$/],
    ['an `allowBuilds` answer that is removed', { 'pnpm-workspace.yaml': catalog().replace('allowBuilds:\n  koffi: false\n', '') }, /allowBuilds changes$/],
    ['a package added to the lock file', { 'pnpm-lock.yaml': lock({ packages: ['left-pad@1.0.0'] }) }, /^pnpm-lock\.yaml.*left-pad@1\.0\.0/],
    [
      'another content of a package that was there',
      { 'pnpm-lock.yaml': lock().replace('sha512-yaml@2.9.1', 'sha512-other') },
      /^pnpm-lock\.yaml: adds or changes yaml@2\.9\.1/,
    ],
    ['a version a package moves to', { 'pnpm-lock.yaml': lock({ zod: '2.9.1' }) }, /^pnpm-lock\.yaml: moves zod of packages\/api/],
    [
      'another version for a package to take',
      { 'pnpm-lock.yaml': lock({ takes: '{dependencies: {yaml: 2.9.1}}' }) },
      /^pnpm-lock\.yaml: changes what zod@4\.6\.6 takes/,
    ],
    ['a catalog of the lock file', { 'pnpm-lock.yaml': lock({ catalog: '~4.7.0' }) }, /^pnpm-lock\.yaml: changes the catalog default/],
    [
      'another key of the lock file',
      { 'pnpm-lock.yaml': lock({ more: 'overrides:\n  zod: 4.6.6\npatchedDependencies:\n  zod: abc\nsettings:\n  autoInstallPeers: true\n' }) },
      /^pnpm-lock\.yaml: overrides changes/,
      /^pnpm-lock\.yaml: patchedDependencies changes/,
      /^pnpm-lock\.yaml: settings changes/,
    ],
    [
      'a document added to the lock file',
      { 'pnpm-lock.yaml': lock({ more: "---\nlockfileVersion: '9.0'\n" }) },
      /^pnpm-lock\.yaml: the number of its documents changes/,
    ],
    ['a lock file that cannot be read', { 'pnpm-lock.yaml': '{\n' }, /^pnpm-lock\.yaml cannot be read/],
    [
      'a workspace package that takes a version already in the lock file, which is no new dependency',
      { 'pnpm-lock.yaml': lock({ importer }), 'packages/new/package.json': '{ "dependencies": { "yaml": "catalog:" } }\n' },
    ],
  ]
  test('each change of what is installed, or how, is asked, and a version that the lock file has is not', () =>
    rows(dependencies, (_, change, ...reasons) => gives(asksOf(BASE, change), reasons)))
})

test('two changes meet in each package both change, in a file all packages share when both change a package or such a file, and in a file of no package that both change', () =>
  rows<[string, string[], string[], string[]]>(
    [
      ['one package', ['packages/api/src/a.ts', 'packages/api/src/b.ts'], ['packages/api/README.md', 'packages/git/src/a.ts'], ['packages/api']],
      ['two packages', ['packages/api/src/a.ts'], ['packages/git/src/a.ts'], []],
      ['a shared file of the other', ['packages/api/src/a.ts'], ['tsconfig.json'], ['tsconfig.json']],
      ['a shared file of this one', ['scripts/new.sh'], ['packages/git/src/a.ts'], ['scripts/new.sh']],
      ['a shared file of each', ['package.json'], ['.github/a.yml'], ['.github/a.yml', 'package.json']],
      ['a file of no package that both change', ['install.sh', 'packages/api/src/a.ts'], ['install.sh'], ['install.sh']],
      ['another file of no package', ['install.sh'], ['biome.md', '.agents/skills/test/SKILL.md'], []],
      ['a file of no package and a package', ['install.sh'], ['packages/api/src/a.ts'], []],
      ['a file of no package and a shared file, on either side', ['install.sh'], ['package.json'], []],
      ['a shared file and a file of no package', ['package.json'], ['install.sh'], []],
    ],
    (_, ours, theirs, found) => assert.deepEqual(meeting(ours, theirs), found),
  ))

// One after another: a run has the directory and the environment of this process, and the setup runs `git` synchronously, which would keep the stand-ins of another test from answering in time.
describe('the command', () => {
  it('a pull request with all its evidence is `merge` with what was met, nothing is written, and the fetch reaches the ssh agent', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t)
    const [ssh, seen] = [join(here.dir, 'ssh'), join(here.dir, 'agent')]
    writeFileSync(ssh, `printf %s "$SSH_AUTH_SOCK" > '${seen}'\nexec git upload-pack '${here.remote}'\n`)
    here.local('config', 'remote.origin.url', 'git@github.com:example/system.git')
    here.local('config', 'ssh.variant', 'simple')
    const overSsh = { run: () => here.start(['7'], { GIT_SSH_COMMAND: `/bin/sh '${ssh}'`, SSH_AUTH_SOCK: '/run/agent.sock' }) }
    const held = () => [here.local('for-each-ref'), here.local('count-objects', '-v'), git(here.remote, ['for-each-ref'])]
    // The head is not in the checkout, so the command has to fetch it.
    const before = held()
    await answers(
      overSsh,
      'merge',
      /met: .*`check`/,
      /met: .*newest dev/,
      /met: .*conversation/,
      /met: read with its fixed line by the review Work w-0000000000000001$/,
    )
    assert.equal(readFileSync(seen, 'utf8'), '/run/agent.sock')
    assert.deepEqual(held(), before, 'no ref and no object is written to the checkout or the remote')
  })

  test('what cannot be read is a failure with its own exit status, never an answer', { timeout: LIMIT }, async (t) => {
    const here = await site(t)
    const failed = async (args: string[], why: RegExp, run = here.run) => {
      const got = await run(args)
      assert.deepEqual([got.status, got.out], [1, ''], got.err)
      assert.match(got.err, why)
      assert.doesNotMatch(got.err, CONTROL)
    }
    await failed([], /usage: gate <pull request number>/, here.start)
    await failed(['7', '--merge'], /usage/)
    await failed(['8'], /HTTP 404/, here.start)
    await here.close()
    await failed(['7'], /not.connected|no Host/i)
  })

  test('a GraphQL mutation is refused before `gh` is started', () => {
    const path = process.env.PATH
    // Were it not refused, it would find no `gh` here.
    process.env.PATH = ''
    try {
      assert.throws(() => void new Repository('example/system').query('mutation { a }', {}).catch(() => {}), /not a GraphQL query/)
    } finally {
      process.env.PATH = path
    }
  })

  test('the tip of a branch that GitHub does not have is `undefined`, and any other failure to read it is thrown', { timeout: LIMIT }, async (t) => {
    const here = await site(t)
    const tip = (branch: string) => {
      const path = process.env.PATH
      // Read as `gh` is started, which is before `tip` returns.
      process.env.PATH = join(here.dir, 'bin')
      try {
        return new Repository('example/system').tip(branch)
      } finally {
        process.env.PATH = path
      }
    }
    assert.equal(await tip('gone'), undefined)
    here.github.refuses = 'git/ref/heads/gone'
    await assert.rejects(tip('gone'), /HTTP 502/)
  })

  it('a `check` that ran on a merge with an older dev covers the join until dev changes a package of the change or what all packages share', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t)
    // The newest run of `check` counts, and so does its log.
    here.github.checks = [ran(5, 'check'), ran(2, 'check'), ran(1, 'docs')]
    here.github.logs['2'] = checkedOut(here.head, 'b'.repeat(40))
    const tested = (base: string) => {
      here.github.logs['5'] = checkedOut(here.head, base)
    }
    tested(here.base)
    const dev = here.advance({ 'packages/web/src/b.ts': 'b\n', 'docs/package.json': '{}\n', 'packages/README.md': 'all\n' })
    await answers(
      here,
      'merge',
      /met: /,
      new RegExp(`met: the run of \\\`check\\\` tested the join with dev ${here.base}, .*${dev}.* no package of the pull request`),
      /met: /,
      /met: /,
    )

    // What all packages share is enough alone.
    tested(dev)
    const paths = [
      'biome.json',
      'package.json',
      'pnpm-lock.yaml',
      'pnpm-workspace.yaml',
      'tsconfig.json',
      '.nvmrc',
      'scripts/docs.py',
      '.github/workflows/check.yml',
    ]
    here.advance(Object.fromEntries(paths.map((path) => [path, `${path}\n`])))
    await answers(
      here,
      'not-yet',
      /changed \.github\/workflows\/check\.yml, \.nvmrc, biome\.json, package\.json, pnpm-lock\.yaml, pnpm-workspace\.yaml, scripts\/docs\.py, tsconfig\.json$/,
    )
    // A file that dev moves out of a package of the change is one that package lost.
    const before = here.advance({ 'packages/api/tests/new.test.ts': 'new\n' })
    tested(before)
    here.advance({ 'packages/api/tests/a.test.ts': undefined, 'packages/web/tests/a.test.ts': BASE['packages/api/tests/a.test.ts'] })
    await answers(here, 'not-yet', new RegExp(`missing: the run of \\\`check\\\` tested the join with dev ${before}, .*changed packages/api$`))
    // Since the first run, dev has had all of them: each is named once.
    tested(here.base)
    await answers(
      here,
      'not-yet',
      /changed \.github\/workflows\/check\.yml, \.nvmrc, biome\.json, package\.json, packages\/api, pnpm-lock\.yaml, pnpm-workspace\.yaml, scripts\/docs\.py, tsconfig\.json$/,
    )
  })

  it('a head that conflicts with dev outside packages is `not-yet`, with nothing written, and a git that cannot tell is a failure', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { change: { 'README.md': 'Mine\n' } })
    here.github.logs['2'] = checkedOut(here.head, here.base)
    const dev = here.advance({ 'README.md': 'Theirs\n' })
    const held = () => [here.local('for-each-ref'), here.local('count-objects', '-v'), here.local('status', '--porcelain'), git(here.remote, ['for-each-ref'])]
    const before = held()
    await answers({ run: here.start }, 'not-yet', new RegExp(`missing: the head conflicts with the newest dev, ${dev}$`))
    assert.deepEqual(held(), before)

    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
    for (const [status, said, old] of [
      // As git before 2.38 answers: it takes the option for the first of three trees.
      [128, 'fatal: unknown rev --write-tree', true],
      [128, 'fatal: unable to write', false],
      // The status of a conflict, without the tree that a conflict comes with.
      [1, 'merge-tree: a commit - not something we can merge', false],
    ] as const) {
      // A link to git itself, which a write would follow.
      rmSync(join(here.dir, 'bin', 'git'))
      writeFileSync(
        join(here.dir, 'bin', 'git'),
        `#!/bin/sh\ncase " $* " in *" merge-tree "*) echo '${said}' >&2; exit ${status};; esac\nexec '${real}' "$@"\n`,
        { mode: 0o755 },
      )
      const got = await here.run()
      assert.deepEqual([got.status, got.out], [1, ''], got.err)
      assert.match(got.err, new RegExp(`conflict cannot be told${old ? ', which needs git 2\\.38 or later' : ''}: .*${said}`))
    }
  })

  it('when which dev `check` tested cannot be told, the answer is `not-yet` and says so', { timeout: LIMIT }, async (t) => {
    const here = await site(t)
    here.advance({ 'other.md': 'x\n' })
    const side = here.commit([here.base], { 'side.md': 'side\n' })
    git(here.remote, ['update-ref', 'refs/heads/side', side])
    here.local('fetch', '--quiet', 'origin')
    const later = step(merging(here.head, here.base))
    await rows<[string, string | undefined, RegExp, boolean?]>(
      [
        ['no log, as when GitHub has removed it', undefined, /HTTP 404/],
        // What a later step prints is not the checkout's.
        ['a checkout that names no merge commit', checkout('HEAD is now at 1a2b3c4 a commit') + later, /names no merge commit/],
        ['a checkout that did not run', later, /names no merge commit/],
        ['a checkout of another head', checkedOut('a'.repeat(40), here.base) + later, /of another head, a{40}/],
        ['the line in the middle of another, with its time', checkout(`Note: ${logged(merging(here.head, here.base)).trimEnd()}`), /names no merge commit/],
        ['a commit of another branch', checkedOut(here.head, side), new RegExp(`${side}, which is not a commit of dev`)],
        ['a commit that is not at hand', checkedOut(here.head, 'b'.repeat(40)), /b{40}, which is not a commit of dev/],
        ['an older `gh`, where only the read of the log fails', checkedOut(here.head, here.base), /unknown flag: --allow-escape-sequences/, false],
      ],
      (_, log, why, allows = true) =>
        answers(
          here.apart({ logs: log === undefined ? {} : { '2': log }, allows }),
          'not-yet',
          new RegExp(
            `missing: the head does not hold the newest dev [0-9a-f]{40}, and which dev the run of \\\`check\\\` tested cannot be told: .*${why.source}`,
          ),
        ),
    )
  })

  test('of several runs of one check only the newest counts, wherever it is in the list', { timeout: LIMIT }, async (t) => {
    const here = await site(t)
    here.github.checks = [ran(9, 'docs'), ran(3, 'docs', 'failure'), ran(4, 'check', 'cancelled'), ran(8, 'check'), ran(2, 'lint', null), ran(7, 'lint')]
    await answers(here, 'merge', /met: .*`check`/, /met: /, /met: /, /met: /)
    here.github.checks = [ran(9, 'docs', 'failure'), ran(3, 'docs'), ran(4, 'check'), ran(8, 'check', 'skipped'), ran(2, 'lint'), ran(7, 'lint', null)]
    await answers(here, 'not-yet', /missing: .*`docs` ended failure/, /missing: .*`check` ended skipped/, /missing: .*`lint` is in_progress/)
  })

  // Each kind of missing evidence is one line, and any one of them makes the answer `not-yet`: a kind that is not seen is a line less.
  const missing: [string, Setup, (here: Site) => void, ...RegExp[]][] = [
    [
      'a closed pull request with a red `check`, others not green, an old dev, an open conversation and no review that counts, with what the operator would then be asked',
      { change: { '.github/workflows/check.yml': 'on: push\n' }, reviews: [{ url: 'https://github.com/example/other/pull/7' }, { status: 'failed' }] },
      (here) => {
        const { github } = here
        github.pull.state = 'closed'
        // The last run and the open conversation are past the first page.
        github.checks = [
          ran(500, 'check', 'failure'),
          ran(499, 'docs\u001b[2J\u202e', null),
          ...Array.from({ length: 100 }, (_, at) => ran(400 - at, `more ${at}`, at === 99 ? 'cancelled' : 'success')),
        ]
        github.statuses.push({ context: 'deploy', state: 'pending' }, { context: 'scan', state: 'failure' })
        github.threads.push(...Array.from({ length: 100 }, () => ({ isResolved: true, path: 'a' })), { isResolved: false, path: 'packages/api/src/a.ts' })
        here.advance({ 'other.md': 'x\n' })
      },
      /missing: .*closed/,
      /missing: .*`check` ended failure/,
      /missing: .*`docs.*` is in_progress/,
      /missing: .*`more 99` ended cancelled/,
      /missing: .*`deploy` is pending/,
      /missing: .*`scan` is failure/,
      /missing: .*does not hold the newest dev [0-9a-f]{40}, and no run of `check` that succeeded/,
      /missing: .*conversation .*packages\/api\/src\/a\.ts/,
      /missing: no review Work/,
      /ask: .*CI or what `pnpm check` runs/,
    ],
    [
      'no `check` at all, and only a review of another head',
      { change: { 'packages/api/src/a.ts': lines(20) }, reviews: [{ head: 'a'.repeat(40) }] },
      (here) => {
        here.github.checks = [ran(1, 'docs')]
      },
      /missing: .*`check` did not run/,
      /missing: .*w-0000000000000001 read a{40}/,
    ],
    [
      'a skipped `check`, and for a small change only a review without the fixed line',
      { reviews: [{ text: 'No important finding.\n' }] },
      (here) => {
        here.github.checks = [ran(2, 'check', 'skipped'), ran(1, 'docs', 'skipped')]
      },
      /missing: .*`check` ended skipped/,
      /missing: .*w-0000000000000001 .*fixed line/,
    ],
    [
      'a large change with an important finding, texts without the fixed line and a running review',
      {
        change: { 'packages/api/src/a.ts': lines(200) },
        reviews: [
          { worker: 'codex/1' },
          { worker: 'codex/1', text: line(2, 0, 'none') },
          { worker: 'claude-code/1', status: 'running' },
          // The fixed line before the end, and with a kind it does not have.
          { worker: 'claude-code/1', text: `${CLEAN}\nimportant: it is broken.\n` },
          { worker: 'claude-code/1', text: line(0, 0, 'money') },
        ],
      },
      () => {},
      /missing: .*w-0000000000000003 .*still running/,
      /missing: .*w-0000000000000002 names 2 important/,
      /ask: .*w-0000000000000004 .*fixed line/,
      /ask: .*w-0000000000000005 .*fixed line/,
    ],
  ]
  it('each kind of missing evidence is told, and any one makes the answer `not-yet`', { timeout: LIMIT }, (t) =>
    rows(missing, async (_, setup, arrange, ...reasons) => {
      const here = await site(t, setup)
      arrange(here)
      await answers(here, 'not-yet', ...reasons)
    }),
  )

  test('no time leaves a review of the pull request out, also one stamped 90 minutes before the opening', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: [] })
    const [early, later] = ['2026-11-30T22:30:00.000Z', '2026-12-02T00:00:00.000Z']
    here.review({ admittedAt: early, text: line(1, 0, 'none') })
    here.review({ admittedAt: later })
    await answers(here, 'not-yet', /missing: .*w-0000000000000001 names 1 important/)

    here.works.clear()
    here.review({ admittedAt: early, status: 'running' })
    here.review({ admittedAt: early, text: line(0, 1, 'none') })
    here.review({ admittedAt: later })
    await answers(here, 'not-yet', /missing: .*w-0000000000000001 .*still running/, /ask: .*w-0000000000000002 names 1 test/)
  })

  test('only a `review` row that names this pull request, or names none, is asked for', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: [] })
    const other = 'https://github.com/example/system/pull/8'
    here.review({ url: other })
    here.review({ url: other, status: 'running' })
    // A stored reading of the diff alone names this pull request and is no review.
    const read = here.works.get(here.review({ text: line(1, 0, 'none') }))!
    here.works.set(read.id, { ...read, workflow: { id: 'diff-review', version: 1 } })
    const asked = [
      here.review({ url: URL.replace('example/system', 'Example/System') }),
      here.review({ named: false }),
      here.review({ url: other, named: false }),
    ]

    assert.equal((await here.run()).answer, 'merge')
    assert.deepEqual(here.shown.toSorted(), asked)

    // A row that does not say its Workflow may be a review nobody would read.
    here.works.set(asked[0]!, { ...here.works.get(asked[0]!)!, workflow: undefined } as unknown as WorkView)
    const unknown = await here.run()
    assert.deepEqual([unknown.status, unknown.out], [1, ''], unknown.err)
    assert.match(unknown.err, /so its reviews are not known/)
  })

  test('the `review` Works are asked for eight at a time', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: Array.from({ length: 20 }, () => ({})) })
    here.reading.hold = 8

    assert.equal((await here.run()).answer, 'merge')
    assert.deepEqual([here.reading.most, here.shown.length], [8, 20])
  })

  it('a change of one line of any file but an ordinary document needs one review of its head, and the operator is not asked', {
    timeout: LIMIT,
  }, async (t) => {
    const one = 'one\n'
    await rows<[string]>(
      [
        ['packages/api/src/new.ts'],
        ['packages/api/tests/new.test.ts'],
        ['packages/api/tests/new.md'],
        ['.agents/skills/test/more.md'],
        ['packages/mcp/skills/system/new.md'],
        ['.claude/commands/new.md'],
        ['packages/work/workflows/brainstorm.yml'],
        ['packages/api/cases/new.yml'],
      ],
      async (path) => {
        // An ordinary document beside it changes nothing.
        const here = await site(t, { change: { [path]: one, 'docs/a.md': one }, reviews: [] })
        await answers(here, 'not-yet', /missing: no review Work/)
        here.review({ head: 'a'.repeat(40) })
        await answers(here, 'not-yet', /missing: .*w-0000000000000001 read a{40}/)
        here.review()
        await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read .*w-0000000000000002$/)
      },
    )
  })

  it('a change of ordinary documents alone is `merge` without a review and says why, and a review that found something or still runs holds it', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { change: { 'README.md': lines(500), 'docs/long.md': lines(500) }, reviews: [] })
    const none = [/met: /, /met: /, /met: /, /met: no review is needed: only ordinary documents change$/]
    await answers(here, 'merge', ...none)
    // A clean review of an earlier head changes nothing. One that found something is closed only by a review of this head.
    here.review({ head: 'a'.repeat(40) })
    await answers(here, 'merge', ...none)
    const [other, open] = ['b'.repeat(40), /missing: .*w-0000000000000001 read a{40}/]
    for (const [text, ...asked] of [
      [line(1, 0, 'none')],
      [line(0, 1, 'none'), /ask: .*w-0000000000000002 \(an earlier head\) names 1 test/],
      [line(0, 0, 'credentials'), /ask: .*w-0000000000000002 \(an earlier head\) names .*: credentials$/],
      ['No line.\n'],
      [CONTRADICTED],
    ] as [string, ...RegExp[]][]) {
      here.works.clear()
      here.review({ head: 'a'.repeat(40) })
      here.review({ head: other, text })
      await answers(here, 'not-yet', open, /missing: .*w-0000000000000002 read b{40}/, ...asked)
    }
    here.review()
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read .*w-0000000000000003$/)

    here.works.clear()
    here.review({ text: line(1, 0, 'none') })
    here.review({ status: 'running' })
    await answers(here, 'not-yet', /missing: .*w-0000000000000002 .*still running/, /missing: .*w-0000000000000001 names 1 important/)

    here.works.clear()
    here.review({ head: other, status: 'running' })
    await answers(here, 'not-yet', /missing: .*w-0000000000000001 of an earlier head is still running/)

    // A clean review that does not count, or a writer who is not known, takes nothing from a change that needs none. One that names something does.
    here.works.clear()
    const id = `w-${'e'.repeat(16)}`
    const head = repaired(here, id, { 'docs/more.md': 'more\n' })
    development(here, id, 'codex/3')
    const own = here.review({ worker: 'codex/3', head })
    await answers(here, 'merge', ...none)
    here.works.delete(own)
    here.review({ worker: 'codex/3', head, text: line(0, 1, 'none') })
    await answers(here, 'not-yet', /missing: a review by an Account that did not write the newest change/, /ask: .* names 1 test/)
    here.works.clear()
    here.review({ head })
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read .*w-0000000000000001$/)
  })

  const backup = 'packages/host/src/backup.ts'
  const four = [/met: /, /met: /, /met: /, /met: read /] as const
  /** The commit of an Attempt of the Work `id`, on `parent`, as the head of the pull request. */
  const repaired = (here: Site, id: string, files: Files, parent = here.head): string => {
    const head = here.commit([parent], files, undefined, `system: implement of ${id}\n\nWork: ${id}\nAttempt: ${id}.implement.1`)
    here.push(head)
    return head
  }
  /** A `development` Work that the Host holds; `more` says what became of it. */
  const development = (here: Site, id: string, worker: string, more: Partial<WorkView> = {}) =>
    void here.works.set(id, {
      id,
      status: 'succeeded',
      workflow: { id: 'development', version: 7 },
      task: `task-${id}`,
      integration: { state: 'none' },
      acceptance: 'unverified',
      events: 1,
      admittedAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      steps: [{ id: 'implement', kind: 'worker', state: 'succeeded', attempts: [{ id: `${id}.implement.1`, status: 'succeeded', worker }] }],
      ...more,
    })

  const opener = `w-${'a'.repeat(16)}`
  /** The pull request as the Work `opener` opened it: its branch names the Work, whose Task is this text. Gives the commit of the Work. */
  const openedBy = (here: Site, task: string | object, outcome: 'opened' | 'found' = 'opened', files: Files = { 'packages/api/src/b.ts': 'b\n' }): string => {
    here.github.pull.head.ref = `feat/topic-w${'a'.repeat(8)}`
    here.artifacts.set(`task-${opener}`, typeof task === 'string' ? task : JSON.stringify({ title: 'A title long enough for two parts of the text', ...task }))
    const publication = { number: 7, url: URL, attempts: [{ at: '2026-12-01T00:00:00.000Z', outcome, number: 7, url: URL }] }
    development(here, opener, 'claude-code/1', { publication })
    return repaired(here, opener, files)
  }
  const unread = /missing: no review Work that succeeded has read this pull request$/
  const spared = [/met: /, /met: /, /met: /, new RegExp(`met: no review is needed: the Task of Work ${opener} asks for none$`)]

  it('a Task that asks for no review is `merge` without one and says so, and what a review names all the same, or the change itself, is held or asked', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    const head = openedBy(here, { review: 'none' })
    await answers(here, 'merge', ...spared)
    const again = '2026-12-02T00:00:00.000Z'
    for (const [found, ...reasons] of [
      [{ text: line(1, 0, 'none') }, /missing: .* names 1 important/],
      [{ text: 'No line.\n' }, /missing: .*fixed line/],
      [{ status: 'running' }, /missing: .*still running/],
      // A commit after the finding does not close it: a review does.
      [{ text: line(1, 0, 'none'), head: 'b'.repeat(40) }, /missing: .* read b{40}/],
    ] as [Review, ...RegExp[]][]) {
      const id = here.review({ head, ...found })
      await answers(here, 'not-yet', ...reasons)
      here.works.delete(id)
    }
    const old = here.review({ text: line(1, 0, 'none'), head: 'b'.repeat(40) })
    here.review({ head, admittedAt: again })
    await answers(here, 'merge', ...four)
    here.works.delete(old)
    const weak = await site(t, { reviews: [] })
    weak.review({ head: openedBy(weak, { review: 'none' }), text: line(0, 1, 'none') })
    await answers(weak, 'ask', /ask: .* names 1 test/)
    const rule = await site(t, { reviews: [] })
    openedBy(rule, { review: 'none' }, 'opened', { 'packages/gate/src/new.ts': 'new\n' })
    await answers(rule, 'ask', /ask: the change touches the merge rule/)
  })

  const faulty = `w-${'d'.repeat(16)}`
  /** Another pull request, merged into `dev` with the label, that a Work whose Task says `review` opened and that changed these files. */
  const late = (
    here: Site,
    { files = ['packages/api/src/z.ts'], review = 'none', ...more }: { files?: string[]; review?: string; [key: string]: unknown } = {},
  ) => {
    const url = 'https://github.com/example/system/pull/5'
    here.artifacts.set(`task-${faulty}`, JSON.stringify({ review }))
    development(here, faulty, 'claude-code/1', {
      publication: { number: 5, url, attempts: [{ at: '2026-11-01T00:00:00.000Z', outcome: 'opened', number: 5, url }] },
    })
    return {
      number: 5,
      state: 'closed',
      html_url: url,
      merged_at: '2026-11-02T00:00:00Z',
      head: { sha: 'e'.repeat(40), ref: `fix/early-w${'d'.repeat(8)}` },
      base: { ref: 'dev' },
      labels: ['late-fault'],
      files: files.map((filename) => ({ filename, status: 'modified' })),
      ...more,
    }
  }
  const braked = (where: string) =>
    new RegExp(`missing: a review is needed: pull request #5, merged without one and labelled \`late-fault\`, meets this one in ${where}$`)

  it('a merged change that nobody read and that is labelled `late-fault` puts one review back for its packages, until that review or the end of the label', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    const head = openedBy(here, { review: 'none' })
    await answers(here, 'merge', ...spared)
    const fault = late(here)
    here.github.issues = [fault]
    const brake = braked('packages/api')
    await answers(here, 'not-yet', unread, brake)
    // The writer of the change gives none that counts.
    const wrote = here.review({ head, worker: 'claude-code/1' })
    await answers(here, 'not-yet', /missing: a review by an Account that did not write the newest change is needed/, brake)
    here.works.delete(wrote)
    const found = here.review({ head, text: line(1, 0, 'none') })
    await answers(here, 'not-yet', /missing: .* names 1 important/)
    here.works.delete(found)
    const clean = here.review({ head })
    await answers(here, 'merge', ...four)
    here.works.delete(clean)
    await answers(here, 'not-yet', unread, brake)
    here.github.issues = [{ ...fault, labels: ['bug'] }]
    await answers(here, 'merge', ...spared)
  })

  it('the label puts no review back elsewhere, for ordinary documents, or from a change that was reviewed or not merged into dev', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    openedBy(here, { review: 'none' })
    const row = async (name: string, more: Parameters<typeof late>[1], ...reasons: RegExp[]) => {
      here.github.issues = [late(here, more)]
      await rows([[name]], () => answers(here, reasons.length ? 'not-yet' : 'merge', ...(reasons.length ? reasons : spared)))
    }
    await row('the same package', {}, unread, braked('packages/api'))
    await row('another package', { files: ['packages/git/src/a.ts'] })
    await row('one review', { review: 'one' })
    await row('two reviews', { review: 'two' })
    await row('closed without a merge', { merged_at: null })
    await row('merged into another branch', { base: { ref: 'main' } })
    // GitHub gives a moved file once, with both its paths.
    const filename = 'packages/git/src/z.ts'
    here.github.issues = [{ ...late(here), files: [{ filename, status: 'renamed', previous_filename: 'packages/api/src/z.ts' }] }]
    await answers(here, 'not-yet', unread, braked('packages/api'))
    await row('a file that all packages share', { files: ['tsconfig.json'] }, unread, braked('tsconfig.json'))
    const pages = await site(t, { change: { 'docs/a.md': 'a\n' }, reviews: [] })
    openedBy(pages, { review: 'none' }, 'opened', { 'packages/api/README.md': 'api\n' })
    pages.github.issues = [late(pages, { files: ['packages/api/README.md', 'docs/a.md', 'package.json'] })]
    await answers(pages, 'merge', ...spared)
    assert.ok(!pages.made.some((call) => call.includes('issues')), 'the label decides nothing for them, so it is not read')
  })

  it('every labelled pull request and every file of one is read, and when GitHub refuses or cuts a list there is no answer', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    openedBy(here, { review: 'none' })
    const elsewhere = Array.from({ length: 100 }, (_, at) => `packages/git/src/${at}.ts`)
    const fault = late(here, { files: [...elsewhere, 'packages/api/src/z.ts'] })
    // The first page of the list holds issues alone, which are no pull requests.
    here.github.issues = [...elsewhere.map((_, at) => ({ number: 100 + at, state: 'closed', labels: ['late-fault'] })), fault]
    await answers(here, 'not-yet', unread, braked('packages/api'))
    const failed = async (more: Partial<typeof here.github>, why: RegExp) => {
      const got = await here.apart(more).run()
      assert.deepEqual([got.status, got.out], [1, ''], got.err)
      assert.match(got.err, why)
    }
    for (const refuses of ['issues?', 'per_page=100&page=2', 'pulls/5', 'pulls/5/files', 'pulls/5/files?per_page=100&page=2'])
      await failed({ refuses }, /HTTP 502/)
    // GitHub lists no more than 3000 files of one.
    await failed({ issues: [{ ...fault, changed_files: 102 }] }, /lists 101 of the 102 files of pull request #5/)
  })

  it('labelled pull requests are asked for only when the Task asks for no review', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: [] })
    here.github.issues = [late(here)]
    for (const [review, asked] of [
      ['one', false],
      ['two', false],
      ['none', true],
    ] as const) {
      openedBy(here, { review })
      here.made.length = 0
      await here.run()
      assert.equal(
        here.made.some((call) => /issues|pulls\/5/.test(call)),
        asked,
        review,
      )
    }
  })

  it('a Task that asks for two reviews is `merge` only with two that count and name nothing important, also for ordinary documents', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    const code = openedBy(here, { review: 'two' })
    const second = new RegExp(`missing: the Task of Work ${opener} asks for two reviews, and the second is missing`)
    await answers(here, 'not-yet', unread)
    const first = here.review({ head: code })
    await answers(here, 'not-yet', new RegExp(`${second.source}$`))
    // The Account that wrote the change gives no second one, nor does a review without its last line or one of another head.
    const wrote = here.review({ head: code, worker: 'claude-code/1' })
    await answers(here, 'not-yet', new RegExp(`${second.source}; not counted: the review Work ${wrote} by claude-code/1$`))
    here.works.delete(wrote)
    const unlined = here.review({ head: code, text: 'No line.\n' })
    await answers(here, 'not-yet', /missing: .*fixed line/, second)
    here.works.delete(unlined)
    const other = here.review({ head: 'b'.repeat(40) })
    await answers(here, 'not-yet', second)
    here.works.delete(other)
    const found = here.review({ head: code, text: line(1, 0, 'none') })
    await answers(here, 'not-yet', /missing: .* names 1 important/)
    here.works.delete(found)
    // The second read a later edit of documents, and the first still counts over it.
    const page = here.commit([code], { 'docs/more.md': 'more\n' })
    here.push(page)
    const last = here.review({ head: page })
    await answers(here, 'merge', /met: /, /met: /, /met: /, new RegExp(`met: read .*${first} and the review Work ${last}$`))

    const pages = await site(t, { change: { 'docs/a.md': 'a\n' }, reviews: [] })
    const read = openedBy(pages, { review: 'two' }, 'opened', { 'docs/b.md': 'b\n' })
    await answers(pages, 'not-yet', unread)
    pages.review({ head: read })
    await answers(pages, 'not-yet', second)
    pages.review({ head: read })
    await answers(pages, 'merge', ...four)
  })

  it('the level is that of the Work that opened the pull request, after a repair and a commit by hand too, and `none` is never assumed', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    const repair = `w-${'c'.repeat(16)}`
    const level = async (task: string | object, answer: 'merge' | 'not-yet', ...reasons: RegExp[]) => {
      openedBy(here, task)
      // The Task of the repair says nothing of it: no program reads one there.
      here.artifacts.set(`task-${repair}`, JSON.stringify({ review: 'none' }))
      development(here, repair, 'claude-code/1', { repairs: opener })
      const repairing = repaired(here, repair, { 'packages/api/src/c.ts': 'c\n' }, here.github.pull.head.sha)
      const hand = here.commit([repairing], { 'packages/api/src/d.ts': 'd\n' })
      here.push(hand)
      await answers(here, answer, ...reasons)
      return hand
    }
    await level({ review: 'none' }, 'merge', /met: /, /met: /, /met: /, /met: .* asks for none$/)
    const hand = await level({ review: 'two' }, 'not-yet', unread)
    const one = here.review({ head: hand })
    await answers(here, 'not-yet', /missing: .* asks for two reviews/)
    here.works.delete(one)
    // No field, as before there was one; a Task that is no object or no JSON; a level that is none.
    for (const task of [{}, 'Add a file.', 'null', '["none"]', { review: 'None' }]) await level(task, 'not-yet', unread)

    openedBy(here, { review: 'none' })
    const held = here.works.get(opener)!
    const pull = (url: string) => ({ publication: { url, attempts: [{ at: held.admittedAt, outcome: 'opened' as const, url }] } })
    const others: (WorkView | undefined)[] = [
      // This Host does not hold it, though the text of a Task is there.
      undefined,
      // It opened another, it repairs one, and what it opened here is a comment.
      { ...held, ...pull(`${URL}9`) },
      { ...held, repairs: repair },
      { ...held, publication: { ...held.publication!, attempts: [{ ...held.publication!.attempts[0]!, comment: `${URL}#1` }] } },
    ]
    for (const other of others) {
      here.works.delete(opener)
      if (other) here.works.set(opener, other)
      await answers(here, 'not-yet', unread)
    }
    here.works.set(opener, held)
    // Somebody else may have opened one that the Host found, so its `none` does not hold, and its `two` does.
    openedBy(here, { review: 'none' }, 'found')
    await answers(here, 'not-yet', unread)
    here.review({ head: openedBy(here, { review: 'two' }, 'found') })
    await answers(here, 'not-yet', /missing: .* asks for two reviews/)
    // A branch that names no Work. Its files are its own: with those of the call before, one second could give both one commit, which has a review.
    openedBy(here, { review: 'none' }, 'opened', { 'packages/api/src/e.ts': 'e\n' })
    here.github.pull.head.ref = 'feat/topic'
    await answers(here, 'not-yet', /missing: .* read /)
    // A text that the Host cannot give is a failed read, which gives no answer.
    openedBy(here, { review: 'none' })
    here.artifacts.delete(`task-${opener}`)
    const got = await here.run()
    assert.deepEqual([got.status, got.out], [1, ''], got.err)
  })

  it('a Work that has the pull request in any try is held to the level of its Task, and `none` is taken only from one that opened it and succeeded', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    // One commit for all: only what the Host says of the Work changes.
    const head = openedBy(here, { review: 'two' })
    const held = here.works.get(opener)!
    const [at, second] = [held.admittedAt, /missing: the Task of Work \S+ asks for two reviews, and the second is missing$/]
    type Tries = NonNullable<WorkView['publication']>['attempts']
    const became = (status: WorkView['status'], attempts: Tries, address: { url?: string } = { url: URL }) =>
      void here.works.set(opener, { ...held, status, publication: { ...address, attempts } })
    const failed = { at, step: 'implement', outcome: 'failed' as const, reason: 'the head could not be read', number: 7, url: URL }
    const opened = { at, step: 'implement', outcome: 'opened' as const, number: 7, url: URL }
    const away = { at, step: 'implement', outcome: 'failed' as const, reason: 'away' }

    const clean = here.review({ head })
    for (const tries of [[failed], [failed, failed, failed], [away, { ...opened, comment: `${URL}#1` }]]) {
      became('failed', tries)
      await answers(here, 'not-yet', second)
    }
    // A try that names another pull request is none of this one.
    became('failed', [{ ...failed, url: `${URL}9` }], { url: `${URL}9` })
    await answers(here, 'merge', ...four)
    here.works.delete(clean)

    here.artifacts.set(`task-${opener}`, JSON.stringify({ review: 'none' }))
    became('succeeded', [failed, opened])
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: .* asks for none$/)
    for (const [status, tries] of [
      ['cancelled', [opened]],
      ['failed', [opened]],
      ['succeeded', [failed]],
    ] as [WorkView['status'], Tries][]) {
      became(status, tries)
      await answers(here, 'not-yet', unread)
    }

    // While it runs that is the one reason, also before its record has the address or while its tries fail.
    const runs = new RegExp(`missing: the Work ${opener}, whose Task asks for no review, is still running$`)
    for (const [tries, address] of [[[opened]], [[failed]], [[], {}], [[away], {}]] as [Tries, { url?: string }?][]) {
      became('running', tries, address)
      await answers(here, 'not-yet', runs)
    }
    // Also when no commit names it.
    became('running', [opened])
    here.push(here.commit([here.base], { 'packages/api/src/b.ts': 'by hand\n' }))
    await answers(here, 'not-yet', runs)
    // One that runs for another pull request is not waited for.
    became('running', [{ ...opened, url: `${URL}9` }], { url: `${URL}9` })
    await answers(here, 'not-yet', unread)
  })

  test('a large change of a login is `merge` with one clean review of the head and not without, and `ask` when it names credentials or permissions', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { base: { [backup]: 'old\n' }, change: { [backup]: lines(300) }, reviews: [] })
    here.local('config', 'color.ui', 'always')
    await answers(here, 'not-yet', /missing: no review Work/)
    const clean = here.review({ text: 'Read.\n\n`Merge evidence: important=0; tests-weakened=0; always-asked=none`\n' })
    await answers(here, 'merge', ...four)
    here.works.delete(clean)
    here.review({ text: line(0, 0, 'credentials, permissions') })
    await answers(here, 'ask', /ask: .* names .*: credentials, permissions$/)
  })

  it('a review does not count when its Account wrote a part of the change, nor when the Host cannot say who did', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: [] })
    const id = `w-${'e'.repeat(16)}`
    const code = repaired(here, id, { 'packages/api/src/b.ts': 'b\n' })
    const step = (name: string, kind: 'worker' | 'check', ...workers: string[]) => ({
      id: name,
      kind,
      state: 'succeeded' as const,
      attempts: workers.map((worker, at) => ({
        id: `${id}.${name}.${at + 1}`,
        status: at + 1 < workers.length ? ('failed' as const) : ('succeeded' as const),
        worker,
      })),
    })
    // The Host gives no change of an Attempt that left nothing, so each one of a step counts, but for a step that reads what the Check passed.
    development(here, id, 'codex/3', {
      steps: [step('implement', 'worker', 'codex/2', 'codex/3'), step('check', 'check'), step('review', 'worker', 'codex/1')],
    })
    const lacks = (why: string) => new RegExp(`missing: a review by an Account that did not write the newest change is needed; not counted: ${why}$`)
    for (const writer of ['codex/2', 'codex/3']) {
      // The Account that wrote the text is asked for, not the one of a first Attempt that was lost.
      const wrote = here.review({ worker: writer, lost: 'codex/1', head: code })
      await answers(here, 'not-yet', lacks(`the review Work ${wrote} by ${writer}`))
      here.works.delete(wrote)
    }
    const found = here.review({ worker: 'codex/1', head: code, text: line(1, 0, 'none') })
    // After an edit of documents, a later review by a writer closes no finding, also beside another one that counts.
    const [head, later] = [here.commit([code], { 'docs/more.md': 'more\n' }), '2026-12-02T00:00:00.000Z']
    here.push(head)
    here.review({ worker: 'codex/1', lost: 'codex/3', head: code })
    here.review({ worker: 'codex/3', head, admittedAt: later })
    await answers(here, 'not-yet', new RegExp(`missing: the review Work ${found} names 1 important`))
    here.works.delete(found)
    await answers(here, 'merge', ...four)
    // As a Work of another Host, whose Accounts are not known here.
    here.works.delete(id)
    await answers(here, 'not-yet', new RegExp(`missing: who wrote a part of the change is not known: this Host does not hold the Work ${id}$`))
  })

  it('a review by the writer of an older part counts and is named so, one by a writer of the newest change does not, and none by a writer does when the newest commit names no Attempt', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    const [first, repair] = [`w-${'e'.repeat(16)}`, `w-${'f'.repeat(16)}`]
    const code = repaired(here, first, { 'packages/api/src/b.ts': 'b\n' })
    development(here, first, 'codex/1')
    const head = here.commit([code], { 'packages/api/src/b.ts': 'c\n' }, undefined, `system: x\n\nWork: ${repair}\nAttempt: ${repair}.implement.3`)
    here.push(head)
    // The first Attempt left nothing; the second left files that the third went on from, so both wrote what its commit holds.
    const kept = { repository: '/repo', commit: 'c'.repeat(40), tree: 'd'.repeat(40) }
    const attempts = [
      { id: `${repair}.implement.1`, status: 'failed' as const, worker: 'codex/1' },
      { id: `${repair}.implement.2`, status: 'lost' as const, worker: 'codex/2', change: kept },
      { id: `${repair}.implement.3`, status: 'succeeded' as const, worker: 'codex/3', startedFrom: kept.commit },
    ]
    development(here, repair, 'codex/3', { steps: [{ id: 'implement', kind: 'worker', state: 'succeeded', attempts }] })
    const lacks = (id: string, worker: string, which = 'did not write the newest change') =>
      new RegExp(`missing: a review by an Account that ${which} is needed; not counted: the review Work ${id} by ${worker}$`)
    const refused = async (worker: string, at: string, which?: string) => {
      const id = here.review({ worker, head: at })
      await answers(here, 'not-yet', lacks(id, worker, which))
      here.works.delete(id)
    }
    for (const worker of ['codex/2', 'codex/3']) await refused(worker, head)
    const older = here.review({ worker: 'codex/1', head })
    const said = `the review Work ${older} is by codex/1, which wrote an older part of the change`
    await answers(here, 'merge', /met: /, /met: /, /met: /, new RegExp(`met: read .*Work ${older}; ${said}$`))
    // An operator who is asked hears it too.
    here.github.pull.base.ref = 'main'
    await answers(here, 'ask', /ask: .* goes into main/, new RegExp(`ask: ${said}$`))
    here.github.pull.base.ref = 'dev'
    here.works.delete(older)

    // A commit of an Attempt that changed nothing is passed over.
    const empty = here.commit([head], {}, undefined, `system: x\n\nWork: ${first}\nAttempt: ${first}.implement.1`)
    here.push(empty)
    await refused('codex/3', empty)
    const passed = here.review({ worker: 'codex/1', head: empty })
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: .* wrote an older part of the change$/)
    here.works.delete(passed)

    const names = (...ids: string[]) => `x\n\n${ids.map((id) => `Attempt: ${id}\n`).join('')}`
    const edit = { 'packages/api/src/b.ts': 'd\n' }
    for (const next of [
      here.commit([head], edit),
      here.commit([head], {}),
      here.commit([head], edit, undefined, names(`${repair}.implement.3`, `${first}.implement.1`)),
      here.commit([head], edit, undefined, names(`${repair}.implement.9`)),
      here.commit([head, here.advance({ 'docs/x.md': 'x\n' })], edit, undefined, names(`${repair}.implement.3`)),
    ]) {
      here.push(next)
      here.github.logs = { 2: checkedOut(next, tipOf(here.remote, 'dev')!) }
      await refused('codex/1', next, 'wrote no part of the change')
    }
    // The record of who wrote it names no Account.
    here.push(head)
    here.github.logs = { 2: checkedOut(head, here.base) }
    const { worker: _, ...nameless } = attempts[2]!
    development(here, repair, 'codex/3', { steps: [{ id: 'implement', kind: 'worker', state: 'succeeded', attempts: [...attempts.slice(0, 2), nameless] }] })
    await refused('codex/1', head, 'wrote no part of the change')
  })

  it('who left a change that another repair handed in wrote the newest change too, and a clean join with `dev` is no change, while any other merge bars every writer', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    const [other, root, failed, taker, aside] = ['a', 'b', 'c', 'd', 'e'].map((digit) => `w-${digit.repeat(16)}`) as [string, string, string, string, string]
    const change = { repository: '/repo', commit: 'c'.repeat(40), tree: 'd'.repeat(40) }
    const step = (work: string, id: string, status: 'succeeded' | 'failed', worker: string, more: object = {}) => ({
      id,
      kind: 'worker' as const,
      state: status,
      attempts: [{ id: `${work}.${id}.1`, status, worker, ...more }],
    })
    const opened = (url: string) => ({ url, attempts: [{ at: '2026-12-01T00:00:00.000Z', outcome: 'opened' as const, url }] })
    // The change goes on from one of another pull request, whose own failed repair is none of this one.
    const from = repaired(here, other, { 'packages/api/src/x.ts': 'x\n' })
    development(here, other, 'codex/1', { publication: opened(URL.replace('/7', '/8')) })
    development(here, aside, 'codex/1', { repairs: other, steps: [step(aside, 'implement', 'failed', 'codex/1', { change })] })
    const first = repaired(here, root, { 'packages/api/src/b.ts': 'b\n' }, from)
    // The first Work read its own change, and a repair inside it left another that nobody pushed.
    const check = { id: 'check', kind: 'check' as const, state: 'succeeded' as const, attempts: [{ id: `${root}.check.1`, status: 'succeeded' as const }] }
    const steps = [
      step(root, 'implement', 'succeeded', 'codex/1'),
      check,
      step(root, 'review', 'succeeded', 'codex/6'),
      step(root, 'repair-1', 'failed', 'codex/4', { change }),
    ]
    development(here, root, 'codex/1', { publication: opened(URL), steps })
    // One Account of the failed repair left a change, and one nothing.
    const [left] = step(failed, 'implement', 'failed', 'codex/2', { change }).attempts
    const nothing = { id: `${failed}.implement.2`, status: 'failed' as const, worker: 'codex/1' }
    development(here, failed, 'codex/2', {
      status: 'failed',
      repairs: root,
      steps: [{ id: 'implement', kind: 'worker', state: 'failed', attempts: [left!, nothing] }],
    })
    const top = repaired(here, taker, { 'packages/api/src/b.ts': 'c\n' }, first)
    development(here, taker, 'codex/3', { repairs: root })

    const at = (head: string) => {
      here.push(head)
      here.github.logs = { 2: checkedOut(head, tipOf(here.remote, 'dev')!) }
    }
    const refused = async (worker: string, head: string, which: string) => {
      const id = here.review({ worker, head })
      await answers(here, 'not-yet', new RegExp(`missing: a review by an Account that ${which} is needed; not counted: the review Work ${id} by ${worker}$`))
      here.works.delete(id)
    }
    const counts = async (worker: string, head: string, said: RegExp) => {
      const id = here.review({ worker, head })
      await answers(here, 'merge', /met: /, /met: /, /met: /, said)
      here.works.delete(id)
    }
    const older = /met: read .* by codex\/1, which wrote an older part of the change$/
    const olderAlone = async (head: string) => {
      at(head)
      for (const worker of ['codex/2', 'codex/3', 'codex/4']) await refused(worker, head, 'did not write the newest change')
      await counts('codex/1', head, older)
    }
    await olderAlone(top)
    await counts('codex/6', top, /met: read .*/)
    const every = async (head: string) => {
      at(head)
      for (const worker of ['codex/1', 'codex/2']) await refused(worker, head, 'wrote no part of the change')
    }

    const start = tipOf(here.remote, 'dev')!
    const dev = here.advance({ 'docs/x.md': 'x\n' })
    const join = here.commit([top, dev], {}, here.merged(top, dev))
    await olderAlone(join)
    // Also behind a second one.
    const next = here.advance({ 'docs/y.md': 'y\n' })
    await olderAlone(here.commit([join, next], {}, here.merged(join, next)))
    const branch = here.commit([start], { 'docs/z.md': 'z\n' })
    const joinedByHand = here.commit([top, next], { 'packages/api/src/b.ts': 'd\n', 'docs/x.md': 'x\n', 'docs/y.md': 'y\n' })
    await every(joinedByHand)
    await every(here.commit([join, branch], {}, here.merged(join, branch)))
    await every(here.commit([top, next, branch], {}, here.merged(top, next)))
    // A later commit that names an Attempt is the newest change again, whatever merge is below it.
    const later = here.commit([joinedByHand], { 'packages/api/src/b.ts': 'e\n' }, undefined, `x\n\nAttempt: ${taker}.implement.1`)
    await olderAlone(later)

    // A first Work whose record has no address is taken for that of this pull request.
    at(top)
    development(here, root, 'codex/1', { steps })
    await refused('codex/2', top, 'did not write the newest change')

    // The first Work of the repair is not held here, so nobody can say what its other repairs left.
    development(here, taker, 'codex/3', { repairs: `w-${'9'.repeat(16)}` })
    await refused('codex/1', top, 'wrote no part of the change')
  })

  it('tests that moved, and lines that name a skip but begin with none, are `merge` with one review that names no weakened test, and any other reason still asks', {
    timeout: LIMIT,
  }, async (t) => {
    const [from, to] = ['packages/api/tests/a.test.ts', 'packages/api/tests/b.test.ts']
    const [one, two] = ["test('one', () => { assert.ok(1) })\n", "test('two', { skip: 'later' }, () => { assert.ok(2) })\n"]
    const move = { [from]: one, [to]: two }
    const base = { [from]: one + two }
    const here = await site(t, { base, change: move })
    await answers(here, 'merge', ...four)
    here.works.clear()
    here.review({ text: line(0, 1, 'none') })
    await answers(here, 'ask', /ask: .* names 1 test/)

    const more: [Files, RegExp][] = [
      [{ [to]: `${two}test.skip('three', () => {})\n` }, /ask: a test may be skipped/],
      [{ [from]: undefined }, /ask: a test file is removed/],
      [{ 'CLAUDE.md': 'new\n' }, /ask: .*what its reviewer is told: CLAUDE\.md$/],
    ]
    for (const [files, reason] of more) await answers(await site(t, { base, change: { ...move, ...files } }), 'ask', reason)
  })

  test('what a review of an earlier head names is asked, but for `check`, which a review of the head settles', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: [] })
    const earlier = here.review({ text: line(0, 2, 'credentials, permissions, merge-rule, ci, dependency') })
    const head = here.commit([here.head], { 'packages/api/src/b.ts': 'b\n' })
    here.push(head)
    here.review({ head })
    await answers(
      here,
      'ask',
      new RegExp(`ask: the review Work ${earlier} \\(an earlier head\\) names 2 test`),
      new RegExp(`ask: the review Work ${earlier} \\(an earlier head\\) names .*: credentials, permissions, merge-rule, ci, dependency$`),
    )

    here.works.clear()
    const naming = here.review({ text: line(0, 0, 'check') })
    await answers(here, 'not-yet', new RegExp(`missing: .*${naming} read`))
    here.review({ head })
    await answers(here, 'merge', ...four)
    // What one that still runs will name is not known yet.
    const running = here.review({ status: 'running' })
    await answers(here, 'not-yet', new RegExp(`missing: the review Work ${running} of an earlier head is still running$`))

    // Also one that names it.
    here.works.clear()
    here.review({ head, text: line(0, 0, 'check') })
    await answers(here, 'merge', ...four)
  })

  it('a repair that runs, has still to push its commit or can still push it after a failed try holds the merge, and one that ended otherwise does not', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    const [root, repair] = [`w-${'a'.repeat(16)}`, `w-${'b'.repeat(16)}`]
    const candidate = { repository: '/repo', commit: 'c'.repeat(40), tree: 'd'.repeat(40) }
    const [destination, at] = [{ remote: 'origin', base: 'dev' }, '2026-12-01T00:00:00.000Z']
    const published = (url: string) =>
      development(here, root, 'codex/3', {
        candidate,
        publication: { destination, owner: root, number: 7, url, attempts: [{ at, outcome: 'opened', commit: candidate.commit }] },
      })
    published(URL)
    const head = repaired(here, root, { 'packages/api/src/a.ts': 'export const a = 3\n' })
    here.review({ head })
    const pushing = (attempts: NonNullable<WorkView['publication']>['attempts']): Partial<WorkView> => ({
      repairs: root,
      candidate,
      publication: { destination, owner: root, attempts },
    })
    const unmade: Partial<WorkView> = { repairs: root, publication: { destination, owner: root, attempts: [] } }
    development(here, repair, 'codex/3', { ...unmade, status: 'running' })
    await answers(here, 'not-yet', new RegExp(`missing: the repair Work ${repair} is still running$`))
    development(here, repair, 'codex/3', pushing([]))
    await answers(here, 'not-yet', new RegExp(`missing: the repair Work ${repair} succeeded and has still to push its commit$`))
    for (const ended of [
      { ...unmade, status: 'failed' as const },
      { ...unmade, status: 'failed' as const, reason: 'cancelled; the Worker was stopped' },
      unmade,
      pushing([{ at, outcome: 'failed', reason: 'the pull request branch moved; a new repair is needed' }]),
      pushing([{ at, outcome: 'found', commit: candidate.commit }]),
    ]) {
      development(here, repair, 'codex/3', ended)
      await answers(here, 'merge', ...four)
    }
    // Its push failed, and the head is still the commit it started from: `work.publish` can push it.
    const failed = { at, outcome: 'failed' as const, reason: '502 Bad Gateway' }
    const from = (commit: string) => ({ base: { repository: '/repo', commit, tree: 'd'.repeat(40) } })
    for (const tries of [[failed], [failed, failed]]) {
      development(here, repair, 'codex/3', { ...pushing(tries), ...from(head) })
      await answers(
        here,
        'not-yet',
        new RegExp(`missing: the repair Work ${repair} succeeded and its push failed; \`system work publish --work ${repair}\` tries it again$`),
      )
    }
    for (const ended of [
      // The head is another commit than its base.
      { ...pushing([failed]), ...from(candidate.commit) },
      // A try succeeded, or pushed the commit before it failed, and somebody took the commit off the branch.
      { ...pushing([failed, { at, outcome: 'found', commit: candidate.commit }]), ...from(head) },
      { ...pushing([{ ...failed, commit: candidate.commit }, failed]), ...from(head) },
    ]) {
      development(here, repair, 'codex/3', ended)
      await answers(here, 'merge', ...four)
    }
    // One of another pull request.
    published(URL.replace('/7', '/8'))
    development(here, repair, 'codex/3', { ...unmade, status: 'running' })
    await answers(here, 'merge', ...four)
    // A later repair is the head, and the first one, admitted before it, has still to push.
    published(URL)
    development(here, repair, 'codex/3', pushing([]))
    const later = `w-${'e'.repeat(16)}`
    const next = repaired(here, later, { 'packages/api/src/a.ts': 'export const a = 4\n' }, head)
    development(here, later, 'codex/3', { ...pushing([{ at, outcome: 'found', commit: next }]), admittedAt: '2026-12-02T00:00:00.000Z' })
    here.review({ head: next })
    await answers(here, 'not-yet', new RegExp(`missing: the repair Work ${repair} succeeded and has still to push its commit$`))
  })

  test('in a line written for a Workflow before version 6 `check` can mean CI, so it is `ask`', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: [{ version: 5, text: line(0, 0, 'check') }] })
    await answers(here, 'ask', /ask: .*w-0000000000000001 names .*: check$/)
  })

  it('a review that a development Work had by itself counts for the commit it read, whether or not the comment names it, and the Work is waited for while it goes on', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { reviews: [] })
    const id = 'w-00000000000000aa'
    const head = repaired(here, id, { 'packages/api/src/a.ts': 'export const a = 3\n' })
    const own = (commit: string, status: WorkView['status'] = 'succeeded', text = CLEAN, outcome: 'opened' | 'failed' = 'opened', url = URL) => {
      const { result } = here.works.get(here.review({ text }))!
      here.works.clear()
      const at = '2026-12-01T00:00:00.000Z'
      development(here, id, 'claude-code/1', {
        status,
        steps: [
          { id: 'implement', kind: 'worker', state: 'succeeded', attempts: [{ id: `${id}.implement.1`, status: 'succeeded', worker: 'claude-code/1' }] },
          { id: 'check', kind: 'check', state: 'succeeded', attempts: [] },
          { id: 'review', kind: 'worker', state: 'succeeded', attempts: [{ id: `${id}.review.1`, status: 'succeeded', worker: 'codex/1', output: result! }] },
        ],
        publication: {
          url,
          attempts: [
            { at, step: 'implement', outcome: 'opened', commit },
            { at, step: 'review', outcome, commit, comment: `${URL}#issuecomment-1` },
          ],
        },
      })
    }
    // The verdicts on the criteria, here one of them `not-met`, change no word of an answer, whatever the review found.
    for (const text of [CLEAN, line(1, 0, 'none'), CONTRADICTED]) {
      assert.ok(text.includes(VERDICTS))
      const told = []
      for (const one of [text, text.replace(VERDICTS, '')]) {
        own(head, 'succeeded', one)
        told.push(await here.run())
      }
      assert.deepEqual(told[0], told[1])
    }
    own(head)
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read with its fixed line by the review Attempt w-00000000000000aa\.review\.1/)
    own(head, 'succeeded', line(1, 0, 'none'))
    await answers(here, 'not-yet', /missing: the review Attempt \S+ names 1 important/)
    own(head, 'succeeded', CONTRADICTED)
    await answers(here, 'not-yet', /missing: the review Attempt \S+ names 1 important/)
    // Its Account also wrote a part. That of an Attempt of the review that was lost did not write the text.
    own(head)
    const [wrote, , reads] = here.works.get(id)!.steps
    wrote!.attempts[0]!.worker = 'codex/1'
    reads!.attempts.unshift({ id: `${id}.review.0`, status: 'lost', worker: 'codex/2' })
    await answers(
      here,
      'not-yet',
      /missing: a review by an Account that did not write the newest change is needed; not counted: the review Attempt \S+\.review\.1 by codex\/1$/,
    )
    own(head, 'running')
    await answers(here, 'not-yet', /missing: the review of Work w-00000000000000aa is still running, or a repair after it/)
    // It pushed its commit, and the answer that names the pull request was lost, or no try to open one is recorded yet.
    for (const publication of [{ attempts: [{ at: '2026-12-01T00:00:00.000Z', step: 'implement', outcome: 'failed' as const, commit: head }] }, undefined]) {
      development(here, id, 'claude-code/1', { status: 'running', ...(publication ? { publication } : {}) })
      await answers(here, 'not-yet', /missing: the review of Work w-00000000000000aa is still running, or a repair after it/, /missing: no review Work/)
    }
    // One that runs for another pull request does not hold this one.
    own(head, 'running', CLEAN, 'opened', `${URL}9`)
    await answers(here, 'not-yet', /missing: no review Work/)
    // One that ended without an address is not taken for the one that opened it.
    own(head, 'failed', line(1, 0, 'none'))
    delete here.works.get(id)!.publication!.url
    await answers(here, 'not-yet', /missing: no review Work/)
    // A repair Work is waited for as a repair of what it repairs, and not a second time.
    development(here, id, 'claude-code/1', { status: 'running', repairs: 'w-00000000000000bb' })
    development(here, 'w-00000000000000bb', 'claude-code/1', { publication: { url: URL, attempts: [] } })
    await answers(here, 'not-yet', /missing: the repair Work w-00000000000000aa is still running$/, /missing: no review Work/)
    here.works.clear()
    own('a'.repeat(40), 'succeeded', line(1, 0, 'none'))
    await answers(here, 'not-yet', /missing: the review Attempt .* read a{40}/)
    // What one names that the comment does not name is heard; one of a Work whose commit was taken from another pull request is not.
    own(head, 'failed', line(1, 0, 'none'), 'failed')
    await answers(here, 'not-yet', /missing: the review Attempt \S+ names 1 important/)
    own(head, 'succeeded', line(1, 0, 'none'), 'opened', `${URL}9`)
    await answers(here, 'not-yet', /missing: no review Work/)
    const texts = [line(1, 0, 'none'), CLEAN, 'It holds.\n', 'It holds too.\n'].map((text) => here.works.get(here.review({ text }))!.result!)
    here.works.clear()
    const step = (id: string, kind: 'worker' | 'check', state: 'succeeded' | 'failed', ...outputs: string[]) => ({
      id,
      kind,
      state,
      attempts: outputs.map((output, at) => ({ id: `${work}.${id}.${at + 1}`, status: state, worker: 'codex/1', output })),
    })
    const [work, at, earlier] = [id, '2026-12-01T00:00:00.000Z', 'a'.repeat(40)]
    // Each review counts for the commit it read: the first for the one before the repair.
    const [important, clean, unread, again] = texts as [string, string, string, string]
    const tried = (step: string, commit: string) => ({ at, step, outcome: 'opened' as const, commit })
    development(here, id, 'claude-code/1', {
      candidate: { repository: '/repo', commit: head, tree: 'd'.repeat(40) },
      steps: [
        step('implement', 'worker', 'succeeded'),
        step('check', 'check', 'succeeded'),
        step('review', 'worker', 'succeeded', important),
        step('repair-1', 'worker', 'succeeded'),
        step('check-1', 'check', 'succeeded'),
        step('review-1', 'worker', 'succeeded', clean),
      ],
      publication: { url: URL, attempts: [tried('implement', earlier), tried('review', earlier), tried('repair-1', head), tried('review-1', head)] },
    })
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read with its fixed line by the review Attempt w-00000000000000aa\.review-1\.1$/)
    // One that nobody could read is no reason to need none, and was never published.
    development(here, id, 'claude-code/1', {
      status: 'failed',
      candidate: { repository: '/repo', commit: head, tree: 'd'.repeat(40) },
      steps: [step('implement', 'worker', 'succeeded'), step('check', 'check', 'succeeded'), step('review', 'worker', 'failed', unread, again)],
      publication: { url: URL, attempts: [tried('implement', head)] },
    })
    await answers(here, 'not-yet', /missing: the review Attempt w-00000000000000aa\.review\.2 does not end with the fixed line/)
    // Its repair changed only documents, and the review after it closes the finding, but not one that ended later.
    const page = repaired(here, id, { 'docs/more.md': 'more\n' }, head)
    const timed = (one: ReturnType<typeof step>, startedAt: string, endedAt: string) => ({
      ...one,
      attempts: one.attempts.map((attempt) => ({ ...attempt, startedAt, endedAt })),
    })
    const times = ['2026-12-01T01:00:00.000Z', '2026-12-01T02:00:00.000Z', '2026-12-01T03:00:00.000Z', '2026-12-01T04:00:00.000Z'] as const
    for (const [answer, end, ...reasons] of [
      ['merge', times[1], ...four],
      ['not-yet', times[3], /missing: the review Attempt w-00000000000000aa\.review\.1 names 1 important/],
    ] as const) {
      development(here, id, 'claude-code/1', {
        steps: [
          step('check', 'check', 'succeeded'),
          timed(step('review', 'worker', 'succeeded', important), times[0], end),
          step('check-1', 'check', 'succeeded'),
          timed(step('review-1', 'worker', 'succeeded', clean), times[2], times[3]),
        ],
        publication: { url: URL, attempts: [tried('review', head), tried('review-1', page)] },
      })
      await answers(here, answer, ...reasons)
    }
  })

  it("a review still counts over merges of dev that are git's own and over edits of ordinary documents, and over no other commit", {
    timeout: LIMIT,
  }, async (t) => {
    const [page, skill, rule] = ['docs/architecture/authority.md', '.agents/skills/test/more.md', 'packages/gate/docs/conditions.md']
    const here = await site(t, {
      base: { [page]: source(page), 'AGENTS.md': source('AGENTS.md'), [skill]: 'old\n', 'docs/old.md': 'old\n' },
    })
    const one = here.advance({ 'one.md': 'one\n' })
    const first = here.commit([here.head, one], {}, here.merged(here.head, one))
    const two = here.advance({ 'two.md': 'two\n' })
    const second = here.commit([first, two], {}, here.merged(first, two))
    // Merges that hold only documents, or nothing, beside their first parent: one edited by hand, one of a branch that is not dev, one with a conflict solved.
    const byHand = here.commit([first, two], {}, treeOn(here.remote, here.merged(first, two), { 'more.md': 'more\n' }))
    const side = here.commit([two], { 'side.md': 'side\n' })
    const aside = here.commit([second, side], {}, here.merged(second, side))
    // The other cases keep the `dev` that is before it.
    const dev = here.commit([two], { 'packages/api/src/a.ts': 'export const a = 9\n' })
    git(here.remote, ['update-ref', 'refs/heads/dev-next', dev])
    const solved = here.commit([second, dev], {}, treeOn(here.remote, second, {}))
    /** Runs with the pull request at `sha`. A ref holds it, so that it can be fetched. */
    const at = (sha: string, more: { dev?: string } = {}) => {
      git(here.remote, ['update-ref', `refs/heads/at-${sha}`, sha])
      return here.apart({ pull: { ...here.github.pull, head: { ...here.github.pull.head, sha } }, ...more })
    }
    const then = (files: Files, message?: string, on = second) => here.commit([on], files, undefined, message)
    const [later, early] = [second, first].map((on) => then({ 'docs/new.md': 'new\n' }, undefined, on)) as [string, string]
    await rows<[string, string]>(
      [
        ['clean merges', second],
        [
          'documents added, changed and removed, and another part of a listed one',
          then({ 'more.md': 'more\n', 'docs/old.md': undefined, [page]: edited(source(page), 'The findings loop') }),
        ],
        ['a clean merge after a document', here.commit([early, two], {}, here.merged(early, two))],
      ],
      (_, sha) => answers(at(sha), 'merge', ...four),
    )
    const unread = /missing: .*w-0000000000000001 read/
    await rows<[string, ReturnType<typeof at>, ...RegExp[]]>(
      [
        ['a merge with a document changed by hand', at(byHand)],
        ['a clean merge of another branch', at(aside)],
        ['a merge with a conflict solved', at(solved, { dev })],
        ['a listed document', at(then({ [rule]: 'new\n' })), /ask: .*the merge rule/],
        ['a listed part', at(then({ [page]: edited(source(page), 'Who acts') })), /ask: .*the merge rule/],
        ['an instruction file', at(then({ 'AGENTS.md': edited(source('AGENTS.md'), 'Documents') })), /ask: .*what its reviewer is told/],
        ['a skill', at(then({ [skill]: 'new\n' }))],
        ['a skill moved to an ordinary page', at(then({ [skill]: undefined, 'docs/lean.md': 'old\n' }))],
        ['a source, whatever the message says', at(then({ 'packages/api/src/c.ts': 'c\n' }, 'docs: a page'))],
        ['a source beside a document', at(then({ 'packages/api/src/c.ts': 'c\n', 'more.md': 'more\n' }))],
        ['a source renamed to a document', at(then({ 'packages/api/src/a.ts': undefined, 'docs/a.md': 'export const a = 2\n' }))],
        ['a document of the tests', at(then({ 'packages/api/tests/a.md': 'new\n' }))],
        ['a binary document', at(then({ 'more.md': Buffer.from([0, 1]) })), /ask: .*binary/],
        ['a document after a source', at(then({ 'more.md': 'more\n' }, undefined, then({ 'packages/api/src/c.ts': 'c\n' })))],
      ],
      (_, other, ...more) => answers(other, 'not-yet', unread, ...more),
    )

    // A finding outlives an edit of documents, until a review of the edited head that was asked for after it. A merge gives such a review nothing new to read.
    const [ended, after] = ['2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.001Z']
    for (const [text, reason] of [
      [line(1, 0, 'none'), /missing: .*w-0000000000000001 names 1 important/],
      ['No line.\n', /: .*w-0000000000000001 .*fixed line/],
    ] as const) {
      here.works.clear()
      here.review({ text, endedAt: ended })
      await answers(at(later), 'not-yet', reason)
      const unread = here.review({ head: later, admittedAt: after, text: 'No line.\n' })
      await answers(at(later), 'not-yet', reason, new RegExp(`: .*${unread} .*fixed line`))
      here.works.delete(unread)
      // One asked for before the finding was known cannot have read it, whenever it ended.
      const early = here.review({ head: later, admittedAt: ended, endedAt: after })
      await answers(at(later), text === 'No line.\n' ? 'ask' : 'not-yet', reason)
      here.works.delete(early)
      here.review({ head: later, admittedAt: after })
      await answers(at(later), 'merge', ...four)
    }
    here.works.clear()
    here.review({ text: line(1, 0, 'none') })
    here.review({ head: second, admittedAt: after })
    await answers(at(second), 'not-yet', /missing: .*w-0000000000000001 names 1 important/)
  })

  test('a change read from git is `ask`: a file that instructs the reviewer, edited, added, moved or removed, a part, a skipped test and a binary file, whatever colour git writes', {
    timeout: LIMIT,
  }, async (t) => {
    const [page, tests, skill] = ['docs/architecture/authority.md', 'packages/api/tests/a.test.ts', '.agents/skills/test/SKILL.md'] as const
    const here = await site(t, {
      base: {
        'AGENTS.md': source('AGENTS.md'),
        'CLAUDE.md': source('CLAUDE.md'),
        'docs/CLAUDE.md': 'old\n',
        '.claude/settings.json': '{}\n',
        '.codex/config.toml': 'a = 1\n',
        'docs/old.md': 'old\n',
        [page]: source(page),
        [skill]: 'old\n',
      },
      change: {
        'AGENTS.md': edited(source('AGENTS.md'), 'Documents'),
        // Moved to another directory, which counts by both paths.
        'CLAUDE.md': undefined,
        'packages/api/CLAUDE.md': source('CLAUDE.md'),
        'docs/CLAUDE.md': undefined,
        'docs/AGENTS.md': 'new\n',
        '.claude/settings.json': undefined,
        'packages/api/.claude/settings.json': '{}\n',
        '.codex/config.toml': 'a = 2\n',
        '.codex/hooks.json': '{}\n',
        'docs/old.md': 'new\n',
        [page]: edited(source(page), 'Who acts'),
        [skill]: 'new\n',
        [tests]: `${BASE[tests]}test.skip('b', () => {})\n`,
        'packages/api/logo.png': Buffer.from([0, 1, 2]),
      },
      reviews: [{ worker: 'codex/1' }, { worker: 'claude-code/1' }],
    })
    here.local('config', 'color.ui', 'always')
    const told = [
      '.claude/settings.json',
      '.codex/config.toml',
      '.codex/hooks.json',
      'AGENTS.md',
      'CLAUDE.md',
      'docs/AGENTS.md',
      'docs/CLAUDE.md',
      'packages/api/.claude/settings.json',
      'packages/api/CLAUDE.md',
    ]
    await answers(
      here,
      'ask',
      new RegExp(`ask: the change touches what its reviewer is told: ${told.join('; ').replaceAll('.', '\\.')}$`),
      /ask: .*the merge rule: docs\/architecture\/authority\.md \(Who acts\)$/,
      /ask: .*logo\.png is binary/,
      /ask: .*skipped or isolated: packages\/api\/tests\/a\.test\.ts/,
    )
  })

  test('what a review names, one without the fixed line beside it, and a base that is not dev are `ask`', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: [{ text: line(0, 1, 'credentials, permissions, merge-rule, ci, dependency') }, { text: 'No important finding.\n' }] })
    here.github.pull.base.ref = 'main'
    await answers(
      { run: here.start },
      'ask',
      /ask: .*into main/,
      /ask: .*w-0000000000000001 names 1 test/,
      /ask: .*w-0000000000000001 names .*credentials, permissions, merge-rule, ci, dependency$/,
      /ask: .*w-0000000000000002 does not end with the fixed line/,
    )
  })
})
