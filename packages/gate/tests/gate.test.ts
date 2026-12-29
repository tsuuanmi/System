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
import { dirname, join, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { after, describe, test, type TestContext } from 'node:test'
import { perform, type Handlers, type WorkView } from '@system/api'
import { evidenceOf } from '@system/api/evidence'
import { serve, socketPath } from '@system/api/socket'
import { Repository } from '@system/reports/github'
import { commitTree, git, tipOf, treeOn } from '../../reports/tests/support/remote.ts'
import { workflows } from '../../work/src/workflows.ts'
import { run as command } from '../src/index.ts'
import { asks, isRead, judging, recounts, rereads } from '../src/rule.ts'
import { standIn } from './support/gh.ts'

const ROOT = join(import.meta.dirname, '..', '..', '..')
const ENTRY = join(import.meta.dirname, '..', 'bin', 'gate.ts')
/** A bound for a run that hangs. One run takes seconds, and many times that on a machine others compute on. */
const LIMIT = 10 * 60_000
const ADDRESS = 'https://github.com/example/system.git'
const URL = 'https://github.com/example/system/pull/7'
/** When the pull request was opened, as GitHub writes it. */
const OPENED = '2026-12-01T00:00:00Z'
const CLEAN = 'The change holds.\n\nMerge evidence: important=0; tests-weakened=0; always-asked=none\n'
/** A review whose short part names a finding that its last line does not count. */
const CONTRADICTED = CLEAN.replace('Merge', 'Short findings:\n- important: a.ts:1: x\n- minor: a.ts:2: y\nMerge')
const line = (important: number, tests: number, asked: string) =>
  `Read.\n\nMerge evidence: important=${important}; tests-weakened=${tests}; always-asked=${asked}\n`

test('the last line `review.yml` asks for is read, with each kind it names', () => {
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
    pull: { number: 7, created_at: OPENED, state: 'open', html_url: URL, head: { sha: head }, base: { ref: 'dev' } },
    checks: [ran(2, 'check'), ran(1, 'docs')],
    statuses: [] as { context: string; state: string }[],
    threads: [{ isResolved: true, path: 'README.md' }],
    logs: {} as Record<string, string>,
    /** Whether `gh` knows the flag that lets a log with escape sequences through. */
    allows: true,
    /** What `gh` says is the tip of `dev`, when it is not that of the remote. */
    dev: undefined as string | undefined,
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
          attempts: [...(lost ? [{ id: `${id}.review.0`, status: 'lost' as const, worker: lost }] : []), { id: `${id}.review.1`, status: 'succeeded', worker }],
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
    push,
    review,
    works,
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
const asksOf = (base: Record<string, string>, change: Record<string, string | undefined>, rule = asks): string[] =>
  rule(Object.entries(change).map(([path, after]) => ({ path, added: 1, deleted: 1, ...(isRead(path) ? { before: base[path], after } : {}) })))
/** What the rules say needs reviews by two Accounts. */
const rereadsOf = (base: Record<string, string>, change: Record<string, string | undefined>): string[] => asksOf(base, change, rereads)

const CI = 'CI or what `pnpm check` runs'
const CHECK = 'the code that runs or contains the Check'
const LOGINS = 'logins or credentials'
const PERMISSIONS = 'permissions'
const RULE = 'the merge rule'
const INSTALL = 'how packages are installed'
const UNRUN = 'a script that neither CI nor `pnpm check` runs'
const JUDGES = 'what judges Research or Engineering, or a skill'
/** The kinds that need reviews by two Accounts. The operator is asked about each other one but `JUDGES`, which needs one review. */
const TWICE = [CHECK, LOGINS, PERMISSIONS, UNRUN]
/** Every listed file, by what it holds. */
const FILES: Record<string, string[]> = {
  [CI]: ['.github/workflows/check.yml', '.nvmrc', 'biome.json', 'package.json', 'scripts/docs.py', 'scripts/new.sh', 'scripts/tests.ts', 'tsconfig.json'],
  [UNRUN]: ['scripts/analysis-check.py', 'scripts/reopen-remote-control.sh'],
  [CHECK]: [
    'packages/git/src/index.ts',
    'packages/verification/bin/check-machine.ts',
    'packages/verification/package.json',
    'packages/verification/src/checks.ts',
    'packages/verification/src/contain.ts',
    'packages/verification/src/protocol.ts',
    'packages/verification/src/remote.ts',
    'packages/verification/src/scratch.ts',
    'packages/work/bin/macos-namespace.ts',
    'packages/work/src/elsewhere.ts',
    'packages/work/src/macos.ts',
    'packages/work/src/processes.ts',
    'packages/work/src/ssh.ts',
    'packages/work/src/workflows.ts',
    'packages/work/workflows/development.yml',
  ],
  [LOGINS]: [
    'packages/host/src/backup.ts',
    'packages/host/src/home.ts',
    'packages/host/src/release.ts',
    'packages/host/src/scratch.ts',
    'packages/host/src/settings.ts',
    'packages/mcp/bin/gateway.ts',
    'packages/mcp/bin/http.ts',
    'packages/mcp/src/gateway.ts',
    'packages/mcp/src/http.ts',
    'packages/mcp/src/row.ts',
    'packages/runtime/bin/worker-machine.ts',
    ...['antigravity', 'claude-code', 'codex', 'index', 'machine-protocol', 'remote'].map((name) => `packages/runtime/src/${name}.ts`),
    ...['chatgpt/http', 'chatgpt/index', 'deepseek/index', 'gemini/http', 'gemini/index', 'kimi/index', 'muse/index'].map(
      (name) => `packages/website/src/providers/${name}.ts`,
    ),
    'packages/website/bin/website-machine.ts',
    'packages/website/src/remote.ts',
    'packages/website/src/row.ts',
    'packages/website/src/secrets.ts',
    'packages/website/src/transport.ts',
    'packages/work/src/accounts.ts',
    'packages/work/src/publish.ts',
  ],
  [PERMISSIONS]: [
    '.claude/settings.json',
    'install.sh',
    'packages/api/src/socket.ts',
    'packages/host/cordis.yml',
    'packages/host/src/machines.ts',
    'packages/host/src/scratch.ts',
    'packages/host/src/settings.ts',
    'packages/host/src/todo-edit.ts',
    'packages/host/src/unit.ts',
    'packages/mcp/bin/gateway.ts',
    'packages/mcp/bin/http.ts',
    'packages/mcp/bin/mcp.ts',
    'packages/mcp/src/gateway.ts',
    'packages/mcp/src/http.ts',
    'packages/mcp/src/row.ts',
    'packages/runtime/bin/worker-machine.ts',
    ...['antigravity', 'claude-code', 'codex', 'index', 'remote'].map((name) => `packages/runtime/src/${name}.ts`),
  ],
  [RULE]: [
    'CLAUDE.md',
    'packages/api/src/evidence.ts',
    'packages/gate/README.md',
    'packages/gate/bin/gate.ts',
    'packages/gate/docs/new.md',
    'packages/gate/package.json',
    'packages/gate/src/index.ts',
    'packages/gate/src/rule.ts',
    'packages/merge/README.md',
    'packages/merge/bin/merge.ts',
    'packages/merge/docs/new.md',
    'packages/merge/package.json',
    'packages/merge/src/index.ts',
    'packages/reports/src/github.ts',
    'packages/ui/bin/approve.ts',
    'packages/ui/bin/guard.ts',
    'packages/ui/src/approve-button.ts',
    'packages/ui/src/approve.ts',
    'packages/ui/src/peer.ts',
    'packages/work/workflows/review.yml',
  ],
  [INSTALL]: ['.npmrc', 'packages/api/.pnpmfile.cjs'],
  // Some are listed above too, or in part below, and lead to that as well.
  [JUDGES]: [
    ...[
      'development/SKILL',
      'docs/SKILL',
      'orchestration/SKILL',
      'release/SKILL',
      'research/SKILL',
      'research/schedules',
      'test/SKILL',
      'test/lean',
      'test/standard',
      'verify/SKILL',
    ].map((name) => `.agents/skills/${name}.md`),
    'cases/small.yml',
    'packages/mcp/skills/intent/SKILL.md',
    'packages/mcp/skills/system/SKILL.md',
    'packages/schedule/bin/faults.ts',
    'packages/schedule/bin/measure.ts',
    'packages/schedule/cases/schedules.yml',
    ...['checks', 'citations', 'contain', 'engineering', 'index', 'page-text', 'pdf-text', 'protocol', 'remote', 'scratch'].map(
      (name) => `packages/verification/src/${name}.ts`,
    ),
    ...['attest', 'brainstorm', 'development', 'engineering', 'investigate', 'research', 'review', 'sort'].map((name) => `packages/work/workflows/${name}.yml`),
  ],
}
/** Files the repository may hold and does not. */
const ABSENT = ['.claude/settings.json', 'cases/small.yml', 'packages/gate/docs/new.md', 'packages/merge/docs/new.md', 'scripts/new.sh', ...FILES[INSTALL]!]
/** Every listed part: what it holds, its file and its name, which is a Markdown heading, a declaration or a key of a `package.json`. */
const PARTS: [string, string, string[]][] = [
  [CI, '.agents/project.md', ['Commands']],
  [CHECK, 'packages/git/package.json', ['exports']],
  [CHECK, 'packages/work/package.json', ['exports']],
  [CHECK, 'packages/work/src/index.ts', ['runCheck', 'integrate', 'advance', 'runWorker', 'baseOf', 'evidenceFor', 'readingTask', 'publishStep']],
  [CHECK, 'packages/work/src/record.ts', ['checkSchema', 'dropped', 'nextMoves', 'movesOf', 'toPublish', 'nextMove']],
  [LOGINS, 'packages/host/bin/host.ts', ['closedHome', 'home']],
  [LOGINS, 'packages/mcp/package.json', ['exports']],
  [LOGINS, 'packages/runtime/package.json', ['exports']],
  [LOGINS, 'packages/website/package.json', ['exports']],
  [LOGINS, 'packages/website/src/providers/gemini/protocol.ts', ['ORIGIN', 'endpoints']],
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
  [PERMISSIONS, 'docs/architecture/development-phase.md', ['What is on and off', 'The full set of Checks']],
  [PERMISSIONS, 'packages/api/package.json', ['exports']],
  [PERMISSIONS, 'packages/api/src/index.ts', ['readOnlyOperations', 'machineOperations', 'projectName', 'project', 'perform']],
  [PERMISSIONS, 'packages/host/bin/host.ts', ['machines', 'served']],
  [PERMISSIONS, 'packages/host/package.json', ['exports']],
  [PERMISSIONS, 'packages/host/src/status.ts', ['line', 'askedOf', 'waiting']],
  [PERMISSIONS, 'packages/host/src/todo.ts', ['readList']],
  [PERMISSIONS, 'packages/mcp/package.json', ['exports']],
  [PERMISSIONS, 'packages/mcp/src/index.ts', ['MODES', 'createServer']],
  [PERMISSIONS, 'packages/runtime/package.json', ['exports']],
  [PERMISSIONS, 'packages/work/src/index.ts', ['admit']],
  [PERMISSIONS, 'packages/work/src/report.ts', ['withoutEmails']],
  [RULE, '.agents/project.md', ['Rules']],
  [RULE, '.agents/skills/orchestration/SKILL.md', ['5. Prove the result', '6. Merge']],
  [RULE, '.agents/skills/release/SKILL.md', ['1. Ask once', '2. Merge into `dev`', '3. Rehearse that commit', '4. Move `main`, update the Host']],
  [RULE, 'AGENTS.md', ['Work in the workspace', 'Boundaries']],
  [RULE, 'docs/architecture/work-and-pull-request.md', ['Review and merge', 'Who acts']],
  [RULE, 'docs/operations/work-and-clients.md', ["Record an operator's answer", 'Prove the result', 'From a Work to `dev`', 'Ask for a review']],
  [RULE, 'packages/mcp/skills/system/SKILL.md', ['Prove the result', 'When to ask the operator']],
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
  [RULE, 'packages/work/src/record.ts', ['admitted', 'laterEvent', 'recordSchema', 'known', 'storedRecordSchema', 'fold']],
  [RULE, 'packages/ui/src/server.ts', ['HERE', 'TAILNET', 'allowed', 'same', 'createUi', 'guard']],
  [RULE, 'packages/ui/src/row.ts', ['APPROVE', 'approveConfig', 'rowConfig']],
  [RULE, 'packages/ui/src/beside.ts', ['GUARD']],
  [RULE, 'packages/ui/package.json', ['exports']],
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
  test('each listed file and part is asked about, or needs one review or reviews by two Accounts, by what it holds', () => {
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
    const only = (kinds: string[]) => Object.fromEntries(Object.entries(expected).filter(([kind]) => kinds.includes(kind)))
    assert.deepEqual(touched(asksOf(base, change)), only([CI, RULE, INSTALL]))
    assert.deepEqual(touched(rereadsOf(base, change)), only(TWICE))
    assert.deepEqual(touched(asksOf(base, change, judging)), only([JUDGES]))
  })

  test('each file that a source of the Check imports by a relative path is listed as the Check', () => {
    // `workflows.ts` runs no Check: it reads the files that say which steps a Work has.
    const reached = new Set(FILES[CHECK]!.filter((path) => path.endsWith('.ts') && path !== 'packages/work/src/workflows.ts'))
    // A set gives what is added to it while it is read, so the imports of an import are followed too.
    for (const path of reached) {
      for (const [, imported] of source(path).matchAll(/\b(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) reached.add(join(dirname(path), imported!))
    }
    assert.deepEqual(
      [...reached].filter((path) => !touched(rereadsOf({ [path]: '' }, { [path]: '\n' }))[CHECK]?.includes(path)),
      [],
    )
  })

  test('each file in `src` and `bin` of the runtime is listed for a login or permissions, or the page of the lists says why not', () => {
    const files = ['packages/runtime/src', 'packages/runtime/bin'].flatMap((directory) =>
      readdirSync(join(ROOT, directory), { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) => relative(ROOT, join(entry.parentPath, entry.name))),
    )
    const unlisted = files.filter((path) => {
      const kinds = touched(rereadsOf({ [path]: '' }, { [path]: '\n' }))
      return !kinds[LOGINS] && !kinds[PERMISSIONS]
    })
    const reasoned = [...source('packages/gate/docs/listed-files.md').matchAll(/^- `(packages\/runtime\/(?:src|bin)\/[^`]+)`: \S/gm)].map(([, path]) => path!)
    const without = (paths: string[], others: string[]) => paths.filter((path) => !others.includes(path))
    assert.deepEqual(
      without(unlisted, reasoned),
      [],
      'place each new file of the runtime: one that holds or passes on a login or the settings of a sandbox goes into FILES of packages/gate/src/rule.ts, the tables of packages/gate/docs/listed-files.md and FILES of this test; any other gets a line with its reason under those tables',
    )
    assert.deepEqual(without(reasoned, unlisted), [], 'take out of packages/gate/docs/listed-files.md the reason for a file that is listed or is not there')
  })

  test('another part of such a file, and an edited test, give no reason', () => {
    const others: [string, string[]][] = [
      ['docs/architecture/work-and-pull-request.md', ['The Task', 'The evidence']],
      ['docs/architecture/development-phase.md', ['The condition']],
      ['.agents/project.md', ['Where tests live', 'Evidence map']],
      ['.agents/skills/orchestration/SKILL.md', ['1. Take over', '2. Choose who does it', '7. Hand over']],
      ['AGENTS.md', ['Documents']],
      ['packages/mcp/skills/system/SKILL.md', ['Submit once, then follow the ID']],
      ['packages/work/src/index.ts', ['bounded', 'running', 'bind', 'titleOf']],
      ['packages/work/src/record.ts', ['textName', 'oneProvider']],
      ['packages/verification/src/citations.ts', ['checkCitations']],
      ['packages/ui/src/server.ts', ['policyOf']],
      ['packages/ui/src/row.ts', ['makeNames']],
      ['packages/work/package.json', ['dependencies']],
      ['packages/api/src/index.ts', ['errorLine']],
      ['packages/host/bin/host.ts', ['stop']],
      ['packages/mcp/src/index.ts', ['submitInstructions', 'answered']],
      ['packages/git/package.json', ['version']],
      ['packages/website/src/providers/gemini/protocol.ts', ['DEFAULT_BL', 'summarize']],
      ['packages/website/src/providers/kimi/protocol.ts', ['answerText']],
    ]
    const base = Object.fromEntries(others.map(([path]) => [path, source(path)]))
    const change = Object.fromEntries(others.map(([path, names]) => [path, names.reduce((text, name) => edited(text, name), base[path]!)]))
    const kept = "test('real', { skip: !process.env.REAL }, () => { assert.ok(1) })\n"
    for (const rule of [asks, rereads, recounts])
      assert.deepEqual(
        asksOf(
          { ...BASE, ...base, 'packages/api/tests/kept.test.ts': kept },
          {
            ...change,
            'packages/api/tests/a.test.ts': "test('a', () => { assert.equal(a, 2) })\n",
            'packages/api/tests/kept.test.ts': `test('new', () => { assert.ok(2) })\n${kept}`,
          },
          rule,
        ),
        [],
      )
  })

  test('a named part that was removed or renamed', () => {
    const [skill, code, guide] = ['.agents/skills/orchestration/SKILL.md', 'packages/work/src/index.ts', 'AGENTS.md']
    const gone = 'on one side only'
    const base = { [skill]: source(skill), [code]: source(code), [guide]: source(guide) }
    const change = {
      [skill]: source(skill).replace('\n## 6. Merge\n', '\n## 6. Merging\n'),
      [code]: source(code).replace('const runCheck =', 'const runTheCheck ='),
      // Its heading is text of a code block, and no longer a heading.
      [guide]: source(guide).replace('\n## Boundaries\n', '\n```\n## Boundaries\n```\n'),
    }
    assert.deepEqual(touched(asksOf(base, change)), { [RULE]: [`${skill} (6. Merge, ${gone})`, `${guide} (Boundaries, ${gone})`].sort() })
    assert.deepEqual(touched(rereadsOf(base, change)), { [CHECK]: [`${code} (runCheck, ${gone})`] })
  })

  test('code behind or between comments counts with the declaration before it, and a whole comment does not', () => {
    const [path, name] = ['packages/website/src/providers/gemini/protocol.ts', 'ORIGIN']
    const text = source(path)
    /** The source with these lines after the declaration. */
    const followed = (more: string) => text.replace(new RegExp(`^export const ${name} = .*\n`, 'm'), (found) => `${found}${more}`)
    const code = [
      `/* Keep only per-user socket paths. */ ${name}.splice(0, 1)\n`,
      "/* Sockets handled separately. */.filter(path => path !== '/run')\n",
      `/*\n * Keep only per-user socket paths.\n */ ${name}.splice(0, 1)\n`,
      '  * 2\n',
      `/* Before. */ ${name}.splice(0, 1) /* Behind. */\n`,
      // A line of the comment looks like the next declaration.
      `/*\ntype of the paths\n*/ ${name}.splice(0, 1)\n`,
    ]
    for (const more of code) assert.deepEqual(touched(rereadsOf({ [path]: text }, { [path]: followed(more) })), { [LOGINS]: [`${path} (${name})`] }, more)

    const comments = [
      '',
      '// One line.\n',
      '\n/* One line. */  \n',
      '/**\n * Several lines,\n * and `code`.\n */\n',
      '/*\ntype of the paths\n/* and more\n*/\n\n// One line.\n',
    ]
    for (const was of comments)
      for (const is of comments) assert.deepEqual(rereadsOf({ [path]: followed(was) }, { [path]: followed(is) }), [], `${was} to ${is}`)
  })

  const whole = "test('a', async context => {\n  assert.equal(1, 1)\n  assert(2)\n})\ntest('b', () => {})\ntest('c', { skip: true }, () => {})\n"
  const path = 'packages/api/tests/b.test.ts'
  /** A test file that changes: what asks the operator, and what needs a review of the head. */
  const both = (before: string, after: string | undefined): [string[], string[]] => [
    asksOf({ [path]: before }, { [path]: after }),
    asksOf({ [path]: before }, { [path]: after }, recounts),
  ]
  const asked = [`a test may be skipped or isolated: ${path}`]
  const reviewed = [`a new line names a skip or its guard: ${path}`]

  test('fewer tests or assertions need a review of the head, and a removed test file is asked', () => {
    assert.deepEqual(both(whole, undefined), [[`a test file is removed: ${path}`], []])
    assert.deepEqual(both(whole, whole.replace("test('b'", "// test('b'")), [[], [`fewer tests are in ${path}`]])
    assert.deepEqual(both(whole, whole.replace('  assert(2)\n', '')), [[], [`fewer assertions are in ${path}`]])
    for (const subtest of ["t.test('d', () => {})", "context.test('d', () => {})", "await parent.test('d', () => {})"])
      assert.deepEqual(both(`${whole}  ${subtest}\n`, whole), [[], [`fewer tests are in ${path}`]], subtest)
    // One under another name than `*.test.ts` that holds tests is a test file too, and one that holds none only has a lower count.
    const shared = 'packages/api/tests/shared.ts'
    assert.deepEqual(asksOf({ [shared]: whole }, { [shared]: undefined }), [`a test file is removed: ${shared}`])
    assert.deepEqual(asksOf({ [shared]: 'assert.ok(1)\n' }, { [shared]: undefined }, recounts), [`fewer assertions are in ${shared}`])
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
      assert.deepEqual(both(whole, `${whole}${call}\n`), [asked, []], call)
    const skips = "test.skip('d', () => {})\n"
    assert.deepEqual(both(skips, skips), [[], []])
    assert.deepEqual(both(skips, `${skips}${skips}`), [asked, []], 'a second one like the first')
    assert.deepEqual(both(skips, skips.replace("'d'", "'e'")), [asked, []], 'an edited title')
    assert.deepEqual(both(whole, `${whole}${skips}test('e', { skip }, () => {})\n`), [asked, reviewed], 'beside a line that only names one')
  })

  const guarded = "const systemd = process.platform !== 'linux' && 'needs systemd'\ntest('old title', { timeout: 1, skip: systemd }, () => {})\n"
  const named: [string, string, string, string[]?][] = [
    ['an edited title before the same guard', guarded, guarded.replace('old title', 'new title')],
    ['a new named guard on a new test', guarded, `${guarded}test('new', { skip: systemd }, () => {})\n`],
    ['another condition of a named guard', guarded, guarded.replace('!==', '===')],
    ['the option `skip: true`, on a line like one that was there', whole, `${whole}test('c', { skip: true }, () => {})\n`],
    ['`skip` with a text', whole, `${whole}test('d', { 'skip': 'later' }, () => {})\n`],
    ['the option `skip` on a line of its own', whole, `${whole}test('d', {\n  skip\n}, () => {})\n`],
    ["`test['skip']`", whole, `${whole}test['skip']('d', () => {})\n`],
    ['a skip behind other code', whole, `${whole}if (late) test.skip('d', () => {})\n`],
    ['the words in a string', whole, `${whole}const data = "test.skip('c', { skip: true })"\n`],
    ['a property of a value', whole, `${whole}answer.todo.items = []\n`],
    [
      'the words in prose, and a declaration that is no guard',
      guarded,
      `${guarded}const linux = 1\ntest('only the newest counts, and a todo list may skip one', () => {})\n`,
      [],
    ],
  ]
  test('any other new line that names a skip or its guard needs a review of the head and is not asked, and prose gives no reason', () =>
    rows(named, (_, before, after, review = reviewed) => assert.deepEqual(both(before, after), [[], review])))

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

// One after another: a run has the directory and the environment of this process, and the setup runs `git` synchronously, which would keep the stand-ins of another test from answering in time.
describe('the command', () => {
  test('a pull request with all its evidence is `merge` with what was met, nothing is written, and the fetch reaches the ssh agent', {
    timeout: LIMIT,
  }, async (t) => {
    // 199 lines added and 1 deleted are not large, and those of tests and documents do not count.
    const here = await site(t, { change: { 'packages/api/src/a.ts': lines(199), 'docs/long.md': lines(500), 'packages/api/tests/b.test.ts': lines(500) } })
    const [ssh, seen] = [join(here.dir, 'ssh'), join(here.dir, 'agent')]
    writeFileSync(ssh, `printf %s "$SSH_AUTH_SOCK" > '${seen}'\nexec git upload-pack '${here.remote}'\n`)
    here.local('config', 'remote.origin.url', 'git@github.com:example/system.git')
    here.local('config', 'ssh.variant', 'simple')
    const overSsh = { run: () => here.start(['7'], { GIT_SSH_COMMAND: `/bin/sh '${ssh}'`, SSH_AUTH_SOCK: '/run/agent.sock' }) }
    const held = () => [here.local('for-each-ref'), here.local('count-objects', '-v'), git(here.remote, ['for-each-ref'])]
    // The head is not in the checkout, so the command has to fetch it.
    const before = held()
    await answers(overSsh, 'merge', /met: .*`check`/, /met: .*newest dev/, /met: .*conversation/, /met: .*w-0000000000000001; 200 lines/)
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

  test('a `check` that ran on a merge with an older dev covers the join until dev changes a package of the change or what all packages share', {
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

  test('a head that conflicts with dev outside packages is `not-yet`, with nothing written, and a git that cannot tell is a failure', {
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

  test('when which dev `check` tested cannot be told, the answer is `not-yet` and says so', { timeout: LIMIT }, async (t) => {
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
      'a large change that only one Account read with the fixed line, an important finding and a running review',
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
      /missing: .*w-0000000000000004 .*fixed line/,
      /missing: .*w-0000000000000005 .*fixed line/,
      /missing: 201 lines .*two Accounts .* there is codex\/1$/,
    ],
  ]
  test('each kind of missing evidence is told, and any one makes the answer `not-yet`', { timeout: LIMIT }, (t) =>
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

  test('a small change that touches nothing listed is `merge` without a review and says why, and a review that found something or still runs holds it', {
    timeout: LIMIT,
  }, async (t) => {
    // 19 lines added and 1 deleted. Those of tests and documents do not count.
    const here = await site(t, {
      change: { 'packages/api/src/a.ts': lines(19), 'docs/long.md': lines(500), 'packages/api/tests/b.test.ts': lines(500) },
      reviews: [],
    })
    const none = [
      /met: /,
      /met: /,
      /met: /,
      /met: no review is needed: 20 lines outside tests and documents are at most 20, .*touches nothing the gate lists\. .*Coordinator's own reading .*loosened test.* login, .*permission .*rule .*not listed$/,
    ]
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
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read .*w-0000000000000003; 20 lines/)

    here.works.clear()
    here.review({ text: line(1, 0, 'none') })
    here.review({ status: 'running' })
    await answers(here, 'not-yet', /missing: .*w-0000000000000002 .*still running/, /missing: .*w-0000000000000001 names 1 important/)

    here.works.clear()
    here.review({ head: other, status: 'running' })
    await answers(here, 'not-yet', /missing: .*w-0000000000000001 of an earlier head is still running/)
  })

  test('a change of 21 lines, and a small one that touches what is asked, is `not-yet` without a review', { timeout: LIMIT }, async (t) => {
    const none = /missing: no review Work/
    await answers(await site(t, { change: { 'packages/api/src/a.ts': lines(20) }, reviews: [] }), 'not-yet', none)
    await answers(await site(t, { change: { 'CLAUDE.md': 'Changed\n' }, reviews: [] }), 'not-yet', none, /ask: .*the merge rule: CLAUDE\.md$/)
  })

  test('a change of tests with 0 lines outside tests and documents is `merge` only with a clean review of the head, and one of documents alone, or with 1 line outside, needs none', {
    timeout: LIMIT,
  }, async (t) => {
    const [loosened, added] = ['packages/api/tests/a.test.ts', 'packages/api/tests/b.json']
    // As many tests and assertions as before, so that only a reader sees the loosened one.
    const here = await site(t, { change: { [loosened]: "test('a', () => { assert.ok(a) })\n", [added]: '{}\n', 'docs/a.md': lines(30) }, reviews: [] })
    const what = `whatever the size: the change has 0 lines outside tests and documents, and changes tests: ${loosened}; ${added}$`
    const lacks = new RegExp(`missing: a review of this head is needed, ${what}`)
    await answers(here, 'not-yet', /missing: no review Work/, lacks)
    here.review({ head: 'a'.repeat(40) })
    await answers(here, 'not-yet', /missing: .*w-0000000000000001 read a{40}/, lacks)
    const found = here.review({ text: line(1, 0, 'none') })
    await answers(here, 'not-yet', new RegExp(`missing: the review Work ${found} names 1 important`))
    here.works.delete(found)
    here.review()
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read .*; 0 lines/, new RegExp(`met: a review of this head was needed, ${what}`))

    for (const [change, size] of [
      [{ 'docs/a.md': lines(30) }, 0],
      [{ [loosened]: '', 'packages/api/src/new.ts': lines(1) }, 1],
    ] as const) {
      await answers(
        await site(t, { base: { [loosened]: '// a\n' }, change, reviews: [] }),
        'merge',
        /met: /,
        /met: /,
        /met: /,
        new RegExp(`met: no review is needed: ${size} lines`),
      )
    }
  })

  test('a small change of what judges Research or Engineering, or of a skill, added, removed or moved, is `merge` with one review of the head, and the operator is not asked', {
    timeout: LIMIT,
  }, async (t) => {
    const [measure, sort, skill] = ['packages/schedule/bin/measure.ts', 'packages/work/workflows/sort.yml', '.agents/skills/test/lean.md']
    const here = await site(t, {
      base: { [measure]: 'old\n', [sort]: 'id: sort\n' },
      change: { [measure]: undefined, [sort]: undefined, 'docs/sort.yml': 'id: sort\n', [skill]: lines(400), 'packages/api/cases/new.yml': 'id: new\n' },
      reviews: [{ head: 'a'.repeat(40) }],
    })
    const what = `the change touches what judges Research or Engineering, or a skill: ${[skill, 'packages/api/cases/new.yml', measure, sort].join('; ')}$`
    await answers(
      here,
      'not-yet',
      /missing: .*w-0000000000000001 read a{40}/,
      new RegExp(`missing: a review of this head is needed, whatever the size: ${what}`),
    )
    here.review()
    await answers(
      here,
      'merge',
      /met: /,
      /met: /,
      /met: /,
      /met: read .*w-0000000000000002; 4 lines/,
      new RegExp(`met: a review of this head was needed, whatever the size: ${what}`),
    )
    // One that the Work which made the head had by itself is heard as that of a `review` Work.
    const id = 'w-00000000000000ab'
    const { result } = here.works.get(here.review())!
    here.works.clear()
    const head = repaired(here, id, { 'docs/more.md': 'more\n' })
    const at = '2026-12-01T00:00:00.000Z'
    const own = (outputs: string[]) =>
      development(here, id, 'claude-code/1', {
        steps: [
          { id: 'implement', kind: 'worker', state: 'succeeded', attempts: [{ id: `${id}.implement.1`, status: 'succeeded', worker: 'claude-code/1' }] },
          {
            id: 'review',
            kind: 'worker',
            state: 'succeeded',
            attempts: outputs.map((output) => ({ id: `${id}.review.1`, status: 'succeeded', worker: 'codex/1', output })),
          },
        ],
        publication: { url: URL, attempts: ['implement', 'review'].map((step) => ({ at, step, outcome: 'opened' as const, commit: head })) },
      })
    own([])
    await answers(here, 'not-yet', /missing: no review Work/, new RegExp(`missing: a review of this head is needed, whatever the size: ${what}`))
    own([result!])
    await answers(
      here,
      'merge',
      /met: /,
      /met: /,
      /met: /,
      /met: read .*Attempt w-00000000000000ab\.review\.1/,
      new RegExp(`met: a review of this head was needed, whatever the size: ${what}`),
    )
  })

  test('a small change of permissions or of the code that runs the Check needs clean reviews of the head by two Accounts, also when a review names `check`, and is `ask` when one names `permissions`', {
    timeout: LIMIT,
  }, async (t) => {
    const record = 'docs/architecture/development-phase.md'
    const here = await site(t, {
      base: { [record]: source(record) },
      change: { [record]: edited(source(record), 'What is on and off'), 'packages/git/src/new.ts': 'new\n' },
      reviews: [],
    })
    here.local('config', 'color.ui', 'always')
    const what =
      'permissions: docs/architecture/development-phase\\.md \\(What is on and off\\); the change touches the code that runs or contains the Check: packages/git/src/new\\.ts'
    const lacks = (there: string) => new RegExp(`missing: reviews of this head by two Accounts are needed, and there is ${there}: the change touches ${what}$`)
    await answers(here, 'not-yet', /missing: no review Work/, lacks('none'))
    // Neither a second review by one Account nor one of an earlier head is the second.
    here.review({ worker: 'codex/1' })
    here.review({ worker: 'codex/1' })
    here.review({ worker: 'codex/2', head: 'a'.repeat(40) })
    await answers(here, 'not-yet', lacks('codex/1'))
    here.review({ worker: 'codex/2' })
    await answers(
      here,
      'merge',
      /met: /,
      /met: /,
      /met: /,
      /met: read .*w-0000000000000004; 1 lines/,
      new RegExp(`met: two Accounts read this head, and the operator is told after the merge: the change touches ${what}$`),
    )
    here.works.delete('w-0000000000000004')
    here.review({ worker: 'codex/2', text: line(0, 0, 'permissions') })
    await answers(here, 'ask', /ask: the review Work w-0000000000000004 names .*: permissions$/)

    const named = await site(t, { reviews: [{ worker: 'codex/1', text: line(0, 0, 'check') }] })
    await answers(named, 'not-yet', /missing: reviews of this head by two Accounts .* codex\/1: the review Work w-0000000000000001 names check$/)
    named.review({ worker: 'codex/2' })
    await answers(named, 'merge', ...four, /met: two Accounts .*names check$/)
  })

  const backup = 'packages/host/src/backup.ts'
  const works = 'packages/work/src/index.ts'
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

  test('a change of a login, a listed file or part of any size, is `merge` with clean reviews of the head by two Accounts, and `ask` when one names credentials', {
    timeout: LIMIT,
  }, async (t) => {
    const sites: [Setup, string, boolean][] = [
      [{ base: { [backup]: 'old\n' }, change: { [backup]: 'new\n' } }, 'packages/host/src/backup\\.ts', false],
      [{ base: { [backup]: 'old\n' }, change: { [backup]: lines(300) } }, 'packages/host/src/backup\\.ts', true],
      [{ base: { [works]: source(works) }, change: { [works]: edited(source(works), 'recordOf') } }, 'packages/work/src/index\\.ts \\(recordOf\\)', false],
    ]
    for (const [setup, what, large] of sites) {
      const here = await site(t, { ...setup, reviews: [] })
      const lacks = (there: string) => [
        ...(large ? [/missing: 301 lines/] : []),
        new RegExp(`missing: reviews of this head by two Accounts are needed, and there is ${there}: the change touches logins or credentials: ${what}$`),
      ]
      await answers(here, 'not-yet', /missing: no review Work/, ...lacks('none'))
      here.review({ worker: 'codex/1' })
      await answers(here, 'not-yet', ...lacks('codex/1'))
      const second = here.review({ worker: 'codex/2' })
      await answers(
        here,
        'merge',
        ...four,
        new RegExp(`met: two Accounts read this head, and the operator is told after the merge: the change touches logins or credentials: ${what}$`),
      )
      here.works.delete(second)
      const naming = here.review({ worker: 'codex/2', text: line(0, 0, 'credentials') })
      await answers(here, 'ask', new RegExp(`ask: the review Work ${naming} names .*: credentials$`))
    }
  })

  test('for a login no review counts of an earlier head, of an Account that wrote a part or of a Workflow before version 8', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { base: { [backup]: 'old\n' }, change: { [backup]: 'new\n' }, reviews: [{ worker: 'codex/2' }] })
    const id = `w-${'e'.repeat(16)}`
    const head = repaired(here, id, { [backup]: 'newer\n' })
    development(here, id, 'codex/3')
    here.review({ worker: 'codex/1', head })
    await answers(here, 'not-yet', /missing: reviews of this head by two Accounts are needed, and there is codex\/1: /)
    here.works.set(`w-${'9'.repeat(16)}`, { ...here.works.get(here.review({ worker: 'codex/3', head }))!, id: `w-${'9'.repeat(16)}` })
    here.works.delete('w-0000000000000004')
    await answers(here, 'not-yet', /there is codex\/1; not counted: codex\/3 of the review Work w-9{16} may have written a part of the change: /)
    here.works.delete(`w-${'9'.repeat(16)}`)
    const old = here.review({ worker: 'codex/4', head, version: 7 })
    await answers(here, 'not-yet', new RegExp(`there is codex/1; not counted: the review Work ${old} is of version 7 of its Workflow, .*: the change touches`))
    here.review({ worker: 'codex/4', head })
    await answers(here, 'merge', ...four, /met: two Accounts/)
  })

  test('a listed script needs two reviews of the head, the same two as a login and permissions beside it, and another script is `ask`', {
    timeout: LIMIT,
  }, async (t) => {
    const script = 'scripts/analysis-check.py'
    const here = await site(t, { base: { [script]: 'old\n' }, change: { [script]: 'new\n' } })
    await answers(
      here,
      'not-yet',
      /missing: reviews of this head by two Accounts are needed, and there is codex\/1: the change touches a script that neither CI nor `pnpm check` runs: scripts\/analysis-check\.py$/,
    )
    here.review({ worker: 'codex/2' })
    await answers(here, 'merge', ...four, /met: two Accounts .*scripts\/analysis-check\.py$/)

    const two = { reviews: [{ worker: 'codex/1' }, { worker: 'codex/2' }] }
    const mixed = await site(t, { change: { [script]: 'new\n', [backup]: 'new\n', 'packages/host/cordis.yml': 'new\n' }, ...two })
    await answers(mixed, 'merge', ...four, /met: two Accounts (?=.*a script )(?=.*logins or credentials: )(?=.*permissions: )/)
    const others = await site(t, { change: { 'scripts/docs.py': 'new\n', 'scripts/new.sh': 'new\n', [script]: 'new\n' }, ...two })
    await answers(others, 'ask', /ask: .*CI or what `pnpm check` runs: scripts\/docs\.py; scripts\/new\.sh$/)
  })

  test('a change of one line of a file that is listed whole needs two reviews, whichever declaration it is in', { timeout: LIMIT }, async (t) => {
    const [runtime, publishing] = ['packages/runtime/src/index.ts', 'packages/work/src/publish.ts']
    for (const [path, name, ...kinds] of [
      [runtime, 'loginNames', LOGINS, PERMISSIONS],
      [publishing, 'asWritten', LOGINS],
    ] as const) {
      const here = await site(t, { base: { [path]: source(path) }, change: { [path]: edited(source(path), name) } })
      await answers(
        here,
        'not-yet',
        new RegExp(`missing: reviews of this head by two Accounts .* codex/1: ${kinds.map((kind) => `the change touches ${kind}: ${path}`).join('; ')}$`),
      )
    }
  })

  test('tests that moved, and lines that name a skip but begin with none, are `merge` with one review that names no weakened test, at any size, and any other reason still asks', {
    timeout: LIMIT,
  }, async (t) => {
    const [from, to] = ['packages/api/tests/a.test.ts', 'packages/api/tests/b.test.ts']
    const [one, two] = ["test('one', () => { assert.ok(1) })\n", "test('two', () => { assert.ok(2) })\n"]
    const move = { [from]: one, [to]: two }
    const base = { [from]: one + two }
    const counts = `fewer tests are in ${from}; fewer assertions are in ${from}`
    // Tests alone changed, which is a second reason for that review.
    const alone = /: a review of this head (?:is|was) needed, whatever the size: the change has 0 lines /
    const here = await site(t, { base, change: move, reviews: [] })
    await answers(
      here,
      'not-yet',
      /missing: no review Work/,
      new RegExp(`missing: a review of this head that names no weakened test is needed: ${counts}$`),
      alone,
    )
    // Of a lower count each version of the Workflow asks where it went.
    const clean = here.review({ version: 7 })
    await answers(
      here,
      'merge',
      ...four,
      new RegExp(`met: a review of this head names no weakened test, and the operator is told after the merge: ${counts}$`),
      alone,
    )
    here.works.delete(clean)
    here.review({ text: line(0, 1, 'none') })
    await answers(here, 'ask', /ask: .* names 1 test/)

    const more: [Files, RegExp][] = [
      [{ [to]: `${two}test.skip('three', () => {})\n` }, /ask: a test may be skipped/],
      [{ [from]: undefined }, /ask: a test file is removed/],
      [{ 'CLAUDE.md': 'new\n' }, /ask: .*the merge rule: CLAUDE\.md$/],
    ]
    for (const [files, reason] of more) await answers(await site(t, { base, change: { ...move, ...files } }), 'ask', reason)

    const later = 'const later = 1 > 2\n'
    const guard = await site(t, {
      base: { [from]: `${later}test('one', { skip: later }, () => { assert.ok(1) })\n` },
      change: {
        [from]: `${later}test('two', { skip: later }, () => { assert.ok(1) })\ntest('three', { skip: 'later' }, () => {})\nconst data = 'test.skip()'\nanswer.todo.items = []\n`,
      },
      reviews: [],
    })
    await answers(guard, 'not-yet', /missing: no review Work/, /missing: a review of this head .*names a skip/, alone)
    const old = guard.review({ version: 7 })
    await answers(
      guard,
      'not-yet',
      new RegExp(
        `missing: a review of this head by version 8 or later of its Workflow is needed, .*not counted: the review Work ${old} is of version 7.*: a new line names a skip`,
      ),
    )
    guard.works.delete(old)
    const read = guard.review()
    await answers(guard, 'merge', ...four, /met: a review of this head .*names a skip/, alone)
    guard.works.delete(read)
    guard.review({ text: line(0, 1, 'none') })
    await answers(guard, 'ask', /ask: .* names 1 test/)
  })

  test('what a review of an earlier head names is asked, or needs two reviews of the head, whatever the size', { timeout: LIMIT }, async (t) => {
    for (const count of [100, 201]) {
      const here = await site(t, { change: { 'packages/api/src/a.ts': lines(count) }, reviews: [] })
      const earlier = here.review({ worker: 'codex/3', text: line(0, 2, 'credentials, permissions, merge-rule, ci, dependency') })
      const head = here.commit([here.head], { 'more.md': 'more\n' })
      here.push(head)
      here.review({ worker: 'codex/1', head })
      here.review({ worker: 'codex/2', head })
      await answers(
        here,
        'ask',
        new RegExp(`ask: the review Work ${earlier} \\(an earlier head\\) names 2 test`),
        new RegExp(`ask: the review Work ${earlier} \\(an earlier head\\) names .*: credentials, permissions, merge-rule, ci, dependency$`),
      )

      here.works.clear()
      const twice = here.review({ worker: 'codex/3', text: line(0, 0, 'check') })
      here.review({ worker: 'codex/1', head })
      await answers(
        here,
        'not-yet',
        new RegExp(`missing: reviews of this head by two Accounts .* codex/1: the review Work ${twice} \\(an earlier head\\) names check$`),
      )
      here.review({ worker: 'codex/2', head })
      await answers(here, 'merge', ...four, new RegExp(`met: two Accounts .*: the review Work ${twice} \\(an earlier head\\) names check$`))
      // What one that still runs will name is not known yet.
      const running = here.review({ worker: 'codex/4', status: 'running' })
      await answers(here, 'not-yet', new RegExp(`missing: the review Work ${running} of an earlier head is still running$`))
    }
  })

  test('a repair that runs, has still to push its commit or can still push it after a failed try holds the merge, and one that ended otherwise does not', {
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
    await answers(here, 'not-yet', new RegExp(`missing: the repair Work ${repair} succeeded and has still to push its commit$`))
  })

  test('in a line written for a Workflow before version 6 `check` can mean CI, so it is `ask`', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: [{ version: 5, text: line(0, 0, 'check') }] })
    await answers(here, 'ask', /ask: .*w-0000000000000001 names .*: check$/)
  })

  test('a review that a development Work had by itself counts for the commit it read, whether or not the comment names it, and the Work is waited for while it goes on', {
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
    own(head)
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read with its fixed line by the review Attempt w-00000000000000aa\.review\.1/)
    own(head, 'succeeded', line(1, 0, 'none'))
    await answers(here, 'not-yet', /missing: the review Attempt \S+ names 1 important/)
    own(head, 'succeeded', CONTRADICTED)
    await answers(here, 'not-yet', /missing: the review Attempt \S+ names 1 important/)
    own(head, 'running')
    await answers(here, 'not-yet', /missing: the review of Work w-00000000000000aa is still running, or a repair after it/)
    // It pushed its commit, and the answer that names the pull request was lost, or no try to open one is recorded yet.
    for (const publication of [{ attempts: [{ at: '2026-12-01T00:00:00.000Z', step: 'implement', outcome: 'failed' as const, commit: head }] }, undefined]) {
      development(here, id, 'claude-code/1', { status: 'running', ...(publication ? { publication } : {}) })
      await answers(here, 'not-yet', /missing: the review of Work w-00000000000000aa is still running, or a repair after it/)
    }
    // One that runs for another pull request does not hold this one.
    own(head, 'running', CLEAN, 'opened', `${URL}9`)
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: no review is needed/)
    // One that ended without an address is not taken for the one that opened it.
    own(head, 'failed', line(1, 0, 'none'))
    delete here.works.get(id)!.publication!.url
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: no review is needed/)
    // A repair Work is waited for as a repair of what it repairs, and not a second time.
    development(here, id, 'claude-code/1', { status: 'running', repairs: 'w-00000000000000bb' })
    development(here, 'w-00000000000000bb', 'claude-code/1', { publication: { url: URL, attempts: [] } })
    await answers(here, 'not-yet', /missing: the repair Work w-00000000000000aa is still running$/)
    here.works.clear()
    own('a'.repeat(40), 'succeeded', line(1, 0, 'none'))
    await answers(here, 'not-yet', /missing: the review Attempt .* read a{40}/)
    // What one names that the comment does not name is heard; one of a Work whose commit was taken from another pull request is not.
    own(head, 'failed', line(1, 0, 'none'), 'failed')
    await answers(here, 'not-yet', /missing: the review Attempt \S+ names 1 important/)
    own(head, 'succeeded', line(1, 0, 'none'), 'opened', `${URL}9`)
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: no review is needed/)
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
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read with its fixed line by the review Attempt w-00000000000000aa\.review-1\.1;/)
    // One that nobody could read is no reason to need none, and was never published.
    development(here, id, 'claude-code/1', {
      status: 'failed',
      candidate: { repository: '/repo', commit: head, tree: 'd'.repeat(40) },
      steps: [step('implement', 'worker', 'succeeded'), step('check', 'check', 'succeeded'), step('review', 'worker', 'failed', unread, again)],
      publication: { url: URL, attempts: [tried('implement', head)] },
    })
    await answers(here, 'not-yet', /missing: the review Attempt w-00000000000000aa\.review\.2 does not end with the fixed line/)
  })

  test('a large change with reviews by two Accounts, also of one provider, is `merge`, also when one writes the fixed line in backticks', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { change: { 'packages/api/src/a.ts': lines(200) }, reviews: [{ worker: 'codex/1' }, { worker: 'codex/1', lost: 'codex/2' }] })
    await answers(here, 'not-yet', /missing: 201 lines .*two Accounts .* there is codex\/1$/)
    here.review({ worker: 'codex/2', text: 'Read.\n\n`Merge evidence: important=0; tests-weakened=0; always-asked=none`\n' })
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: .*w-0000000000000001 and .*w-0000000000000002 and .*w-0000000000000003; 201 lines/)
  })

  test('an earlier review of a large change counts only while at most 200 lines came after the head it read', { timeout: LIMIT }, async (t) => {
    const here = await site(t, { reviews: [{ worker: 'codex/1' }, { worker: 'codex/2' }] })
    const after = (count: number, earlier = here.head) => {
      const head = here.commit([earlier], { 'packages/api/src/b.ts': lines(count), 'docs/long.md': lines(500) })
      git(here.remote, ['update-ref', `refs/heads/at-${count}`, head])
      here.review({ worker: 'codex/3', head })
      return here.apart({ pull: { ...here.github.pull, head: { sha: head } } })
    }
    const [most, more] = [after(200), after(201)]
    here.review({ worker: 'codex/4', head: 'a'.repeat(40) })
    await answers(
      most,
      'merge',
      /met: /,
      /met: /,
      /met: /,
      /met: read .*w-0000000000000003 and .*w-0000000000000001 \(an earlier head\) and .*w-0000000000000002 \(an earlier head\); 202 lines/,
    )
    await answers(
      more,
      'not-yet',
      /missing: 203 lines .*two Accounts .* there is codex\/3; .*201 lines came after the head that .*w-0000000000000001 read, 201 lines came after the head that .*w-0000000000000002 read, .*w-0000000000000005 read is not at hand$/,
    )

    // Git gives no counts for a file that held a NUL byte in the earlier head.
    const binary = here.commit([here.head], { 'packages/api/src/b.ts': 'export const b = 1\0\n' })
    here.review({ worker: 'codex/1', head: binary })
    here.review({ worker: 'codex/2', head: binary })
    await answers(
      after(500, binary),
      'not-yet',
      /missing: 502 lines .*two Accounts .* there is codex\/3; .*a binary file came after the head that .*w-0000000000000006 read, a binary file came after the head that .*w-0000000000000007 read$/,
    )
  })

  test('a large change that two Accounts read at an earlier head needs one clean review of the present one, and an Account that wrote a part of it is none of the two', {
    timeout: LIMIT,
  }, async (t) => {
    const here = await site(t, { change: { 'packages/api/src/a.ts': lines(200) }, reviews: [] })
    const [earlier, repair] = [here.head, `w-${'f'.repeat(16)}`]
    // A merge of dev whose conflict was solved by hand: what git merges alone is not counted, and the solved lines are.
    const dev = here.advance({ 'packages/api/src/a.ts': 'export const a = 9\n', 'packages/web/src/big.ts': lines(300) })
    const joined = here.commit([earlier, dev], { 'packages/web/src/big.ts': lines(300) })
    const head = here.commit(
      [joined],
      { 'packages/api/src/b.ts': 'b\n' },
      undefined,
      `system: implement of ${repair}\n\nWork: ${repair}\nAttempt: ${repair}.implement.2`,
    )
    here.push(head)
    here.review({ worker: 'codex/1', head: earlier, text: line(1, 0, 'none') })
    here.review({ worker: 'codex/2', head: earlier })
    const written = (worker: string, first = 'claude-code/9') => {
      const [review] = here.works.values()
      const { reviews: _, result: __, ...work } = review!
      here.works.set(repair, {
        ...work,
        id: repair,
        workflow: { id: 'development', version: 1 },
        steps: [
          {
            id: 'implement',
            kind: 'worker',
            state: 'succeeded',
            attempts: [
              { id: `${repair}.implement.1`, status: 'failed', worker: first, unavailable: 'quota' },
              { id: `${repair}.implement.2`, status: 'succeeded', worker },
            ],
          },
          // Who only read it, or was asked to and gave nothing, wrote none of it.
          { id: 'check', kind: 'check', state: 'succeeded', attempts: [] },
          {
            id: 'review',
            kind: 'worker',
            state: 'succeeded',
            attempts: ['lost' as const, 'succeeded' as const].map((status, at) => ({ id: `${repair}.review.${at + 1}`, status, worker: `codex/${2 - at}` })),
          },
        ],
      })
    }
    written('claude-code/1')
    await answers(here, 'not-yet', /missing: .*w-0000000000000001 read/, /missing: .*w-0000000000000002 read/)
    const now = here.review({ worker: 'codex/1', head })
    await answers(here, 'merge', /met: /, /met: /, /met: /, new RegExp(`met: read .*${now} and .*w-0000000000000001 .* and .*w-0000000000000002 .*; 202 lines`))
    // The Host gives no change of an Attempt that left nothing nor of one whose record names none, so each counts as a writer.
    for (const [last, first] of [['codex/2'], ['claude-code/1', 'codex/2']] as const) {
      written(last, first)
      await answers(
        here,
        'not-yet',
        /missing: 202 lines .*two Accounts .* there is codex\/1; not counted: codex\/2 of the review Work w-0000000000000002 may have written a part of the change$/,
      )
    }
    // The only reading that could count is one of an earlier head, by an Account that wrote a part since.
    const held = [now, 'w-0000000000000001'].map((id) => [id, here.works.get(id)!] as const)
    for (const [id] of held) here.works.delete(id)
    await answers(
      here,
      'not-yet',
      /missing: .*w-0000000000000002 read/,
      /missing: 202 lines .*two Accounts .* there is none; not counted: codex\/2 of the review Work w-0000000000000002 may have written a part of the change$/,
    )
    for (const [id, work] of held) here.works.set(id, work)
    here.works.delete(repair)
    here.works.delete('w-0000000000000002')
    await answers(here, 'not-yet', /missing: 202 lines .*two Accounts .* there is codex\/1$/)
    // With two reviews of this head nobody asks for the Work that wrote it, which this Host does not hold.
    here.review({ worker: 'codex/2', head })
    await answers(here, 'merge', /met: /, /met: /, /met: /, /met: read /)

    // More than 200 lines that a merge of dev was solved with.
    const solved = here.commit([earlier, dev], { 'packages/api/src/a.ts': lines(200, 'solved'), 'packages/web/src/big.ts': lines(300) })
    git(here.remote, ['update-ref', 'refs/heads/solved', solved])
    here.review({ worker: 'codex/3', head: solved })
    await answers(
      here.apart({ pull: { ...here.github.pull, head: { sha: solved } } }),
      'not-yet',
      /missing: 201 lines .*two Accounts .* there is codex\/3; not counted: 4\d\d lines came after the head that .*w-0000000000000001 read/,
    )
  })

  test("a review still counts over merges of dev that are git's own, and over no other commit", { timeout: LIMIT }, async (t) => {
    // Too large to need no review.
    const here = await site(t, { change: { 'packages/api/src/a.ts': 'export const a = 2\n', 'packages/api/src/b.ts': lines(20) } })
    const one = here.advance({ 'one.md': 'one\n' })
    const first = here.commit([here.head, one], {}, here.merged(here.head, one))
    const two = here.advance({ 'two.md': 'two\n' })
    const second = here.commit([first, two], {}, here.merged(first, two))
    const unread = /missing: .*w-0000000000000001 read/
    // A merge changed by hand.
    const byHand = here.commit([first, two], {}, treeOn(here.remote, here.merged(first, two), { 'packages/api/src/a.ts': 'export const a = 3\n' }))
    // An ordinary commit on top of a clean merge.
    const ordinary = here.commit([second], { 'more.md': 'more\n' })
    // A clean merge of a branch that is not dev.
    const side = here.commit([two], { 'side.md': 'side\n' })
    const aside = here.commit([second, side], {}, here.merged(second, side))
    // A merge of dev that needed a conflict solved. The other cases keep the `dev` that is before it.
    const dev = here.commit([two], { 'packages/api/src/a.ts': 'export const a = 9\n' })
    git(here.remote, ['update-ref', 'refs/heads/dev-next', dev])
    const solved = here.commit([second, dev], {}, treeOn(here.remote, second, {}))
    /** Runs with the pull request at `sha`. A ref holds it, so that it can be fetched. */
    const at = (sha: string, more: { dev?: string } = {}) => {
      git(here.remote, ['update-ref', `refs/heads/at-${sha}`, sha])
      return here.apart({ pull: { ...here.github.pull, head: { sha } }, ...more })
    }
    await answers(at(second), 'merge', /met: /, /met: /, /met: /, /met: .*w-0000000000000001/)
    await rows<[string, ReturnType<typeof at>]>(
      [
        ['a merge changed by hand', at(byHand)],
        ['an ordinary commit on a clean merge', at(ordinary)],
        ['a clean merge of another branch', at(aside)],
        ['a merge with a conflict solved', at(solved, { dev })],
      ],
      (_, other) => answers(other, 'not-yet', unread),
    )
  })

  test('a change read from git is `ask`: a listed file moved elsewhere, a part, a skipped test and a binary file, whatever colour git writes', {
    timeout: LIMIT,
  }, async (t) => {
    const [listed, moved, guide, tests] = ['CLAUDE.md', 'packages/api/CLAUDE.md', 'AGENTS.md', 'packages/api/tests/a.test.ts'] as const
    const here = await site(t, {
      base: { [listed]: source(listed), [guide]: source(guide) },
      change: {
        [listed]: undefined,
        [moved]: source(listed),
        [guide]: edited(source(guide), 'Boundaries'),
        [tests]: `${BASE[tests]}test.skip('b', () => {})\n`,
        'packages/api/logo.png': Buffer.from([0, 1, 2]),
      },
      reviews: [{ worker: 'codex/1' }, { worker: 'claude-code/1' }],
    })
    here.local('config', 'color.ui', 'always')
    await answers(
      here,
      'ask',
      /ask: .*the merge rule: AGENTS\.md \(Boundaries\); CLAUDE\.md$/,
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
