/**
 * The command as a child process, against a stand-in GitHub and a stand-in gate. Its `PATH` holds a `gh` of the test, `git`
 * and what that `gh` needs, so no run reaches the real `gh`.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test, type TestContext } from 'node:test'
import { serveHost, temporaryHome } from '../../host/tests/support/process.ts'
import { lives, until } from '../../host/tests/support/wait.ts'
import { perform, readOnlySession, type Handlers, type Result, type WorkView } from '../../api/src/index.ts'
import { call, request, serve, socketPath } from '../../api/src/socket.ts'
import { commitTree, git, treeOn } from '../../reports/tests/support/remote.ts'
import { GIT, github } from './support/github.ts'

const SUPPORT = join(import.meta.dirname, 'support')
const ENTRY = join(SUPPORT, 'entry.ts')
const BIN = join(import.meta.dirname, '..', 'bin', 'merge.ts')
/** The lock of the merges is an abstract Unix socket. */
const LINUX = { concurrency: 4, skip: process.platform !== 'linux' && 'merging needs Linux' }

const run = (status: string, conclusion: string | null = null) => [{ id: 1, name: 'check', status, conclusion, check_suite: { id: 1 } }]
const suite = (id: number, suite: number, status = 'completed', conclusion: string | null = status === 'completed' ? 'success' : null) => ({
  id,
  name: 'check',
  status,
  conclusion,
  check_suite: { id: suite },
})
const GREEN = run('completed', 'success')
const MET = ['met: the head holds the newest dev', 'met: no conversation is open']
const OUTDATED = `missing: the run of \`check\` tested the join with dev ${'d'.repeat(40)}, which is out of date: since then dev, now ${'e'.repeat(40)}, changed packages/api`
const CONFLICT = `missing: the head conflicts with the newest dev, ${'e'.repeat(40)}`
const head = (number: number) => String(number).padStart(40, 'a')

const merges = { gate: { answer: 'merge', reasons: MET } }
const stale = { gate: { answer: 'not-yet', reasons: [OUTDATED, 'ask: the operator decides'] } }
const asks = { gate: { answer: 'ask', reasons: ['ask: the operator decides'] } }
const lacks = { gate: { answer: 'not-yet', reasons: ['missing: no review Work has read this pull request'] } }
/** Its head has no run of `check`, and it lacks nothing else but, where given, the operator's answer. */
const unrun = (number: number, ...more: string[]) => ({
  gate: { answer: 'not-yet', reasons: [`missing: the check \`check\` did not run on ${head(number)}`, ...more] },
  checks: [],
})
/** The workflows of a head on which no run of `check` goes: one that ended, and another workflow. */
const ENDED = [
  { name: 'check', status: 'completed' },
  { name: 'macos', status: 'in_progress' },
]
/** The second line of the gate for such a head once `dev` moved. */
const BEHIND = `missing: the head does not hold the newest dev ${'e'.repeat(40)}, and no run of \`check\` that succeeded on it covers the join`
/** What the list says of a head that moved between it and the gate. */
const MOVED = { headRefOid: 'b'.repeat(40) }
/** Its head is a join with `dev`, on which `check` still runs. */
const joined = { gate: { answer: 'not-yet', reasons: ['missing: the check `check` is in_progress'] }, parents: [{}, {}], checks: run('in_progress') }

const HOLD = { labels: [{ name: 'hold' }] }
const id = (number: number) => `w-${String(number).padStart(8, '0')}00000000`
/** A Work as the Host shows it, ended unless `more` says otherwise. */
const work = (number: number, more: Partial<WorkView> = {}): WorkView => ({
  id: id(number),
  status: 'succeeded',
  workflow: { id: 'development', version: 7 },
  task: 'a-task',
  steps: [],
  integration: { state: 'none' },
  acceptance: 'unverified',
  events: 1,
  admittedAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...more,
})
const address = (number: number) => `https://github.com/example/system/pull/${number}`
const steps = (...ids: string[]): WorkView['steps'] =>
  ids.map((id) => ({ id, kind: id === 'check' ? ('check' as const) : ('worker' as const), state: 'succeeded' as const, attempts: [] }))
/** The Work that opened a pull request and had it reviewed, and the draft as the Host opens it. */
const opened = { at: '2026-12-01T00:00:00.000Z', outcome: 'opened' as const, commit: 'c'.repeat(40) }
const opener = (number: number, more: Partial<WorkView> = {}) =>
  work(number, {
    steps: steps('implement', 'check', 'review'),
    publication: { attempts: [{ ...opened, number, url: address(number) }], number, url: address(number) },
    ...more,
  })
/** A Work of the Workflow `review`, by its own number, that read a pull request. */
const review = (number: number, pull: number, more: Partial<WorkView> = {}) =>
  work(number, {
    workflow: { id: 'review', version: 11 },
    reviews: { work: id(pull), number: pull, url: address(pull), head: head(pull), mergeBase: head(1) },
    ...more,
  })
const draft = (number: number) => ({ isDraft: true, headRefName: `feat/topic-w${String(number).padStart(8, '0')}` })

/** A checkout that each site copies: a `git` for each would hold this process, which answers the calls of the others. */
const EMPTY = mkdtempSync(join(tmpdir(), 'system-merge-empty-'))
after(() => rmSync(EMPTY, { recursive: true, force: true }))
execFileSync(GIT, ['init', '--quiet', EMPTY], { env: { HOME: EMPTY } })

function site(t: TestContext, pulls: Record<number, object>, more: object = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'system-merge-'))
  const checkout = join(dir, 'a checkout')
  // Merges of one repository wait for each other across the machine, so each test has a repository of its own.
  const repository = `example/system-${randomUUID()}`
  cpSync(EMPTY, checkout, { recursive: true })
  appendFileSync(join(checkout, '.git', 'config'), `[remote "origin"]\n\turl = https://github.com/${repository}.git\n`)
  const all = Object.entries(pulls).map(([number, change]) => [
    number,
    {
      number: Number(number),
      title: 'A change',
      url: address(Number(number)),
      state: 'OPEN',
      isDraft: false,
      labels: [],
      isCrossRepository: false,
      baseRefName: 'dev',
      headRefName: 'topic',
      headRefOid: head(Number(number)),
      parents: [{}],
      checks: GREEN,
      statusCheckRollup: [],
      comments: [],
      // How often it was marked ready.
      marks: 0,
      ...change,
    },
  ])
  const state = structuredClone({ repository, dev: GREEN, works: [], shown: [], pulls: Object.fromEntries(all), ...more }) as any
  const { env, close, ...hub } = github(dir, state)
  const cache = process.env.NODE_COMPILE_CACHE
  t.after(() => {
    close()
    for (const pid of hub.pids)
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  mkdirSync(join(dir, 'home'))
  // The Host, which holds the `works` of the state, `page` of them at a time. It fails each request that `refuses` names, by
  // the operation or the Work or place asked for, never answers one that `silent` names, and `garbled` has what it answers in place of a record.
  // `shown` has the Works whose record was asked for, each given after `slow` milliseconds.
  const host = serve(socketPath(join(dir, 'home')), (name, params) => {
    const { work, after = 0 } = params as { work?: string; after?: string }
    const asked = [name, work ?? after]
    if (asked.includes(state.refuses)) throw new Error('the Host fails')
    if (asked.includes(state.silent)) {
      state.asked = true
      return new Promise(() => {})
    }
    if (work && work in (state.garbled ?? {})) return state.garbled[work]
    const from = state.works.findIndex((one: WorkView) => one.id === after) + 1
    const more = from + (state.page ?? 200) < state.works.length
    const works = state.works.slice(from, from + (state.page ?? 200))
    return perform(
      {
        'work.list': () => ({
          works: works.map(({ id, status, workflow, admittedAt, reviews }: WorkView) => ({
            id,
            status,
            workflow: workflow.id,
            admittedAt,
            ...(reviews && { reviews: { number: reviews.number, url: reviews.url } }),
          })),
          ...(more && { next: works.at(-1).id }),
        }),
        'work.show': async ({ work }: { work: string }) => {
          state.shown.push(work)
          if (state.slow) await new Promise((done) => setTimeout(done, state.slow))
          // What someone else did while the Works were read, after the gate answered.
          if (hub.gates.length) {
            Object.assign(state.pulls[7] ?? {}, state.onShow)
            Object.assign(state, state.after?.show)
          }
          return state.works.find((one: WorkView) => one.id === work)
        },
      } as unknown as Handlers,
      name,
      params,
    )
  })
  t.after(async () => (await host).close())
  const start = async (
    args: string[],
    {
      entry = ENTRY,
      limits = {},
      more = {},
      files,
      started,
    }: { entry?: string; limits?: object; more?: object; files?: number; started?: (child: ChildProcess) => void } = {},
  ) => {
    await host
    return new Promise<{ status: number | null; lines: string[]; err: string }>((resolve, reject) => {
      const command = [process.execPath, entry, ...args]
      // `files` is the most file descriptors the command may have.
      const [program = '', ...rest] = files ? ['/bin/sh', '-c', `ulimit -n ${files} && exec "$0" "$@"`, ...command] : command
      const child = spawn(program, rest, {
        cwd: dir,
        timeout: 60_000,
        env: {
          HOME: dir,
          SYSTEM_HOME: join(dir, 'home'),
          GH_STATE: join(dir, 'gate.json'),
          ...env,
          ...more,
          LIMITS: JSON.stringify(limits),
          ...(cache && { NODE_COMPILE_CACHE: cache }),
        },
      })
      let [out, err] = ['', '']
      child.stdout.on('data', (chunk) => {
        out += chunk
      })
      child.stderr.on('data', (chunk) => {
        err += chunk
      })
      child.stdin.end()
      started?.(child)
      child.on('error', reject)
      child.on('close', (status) => resolve({ status, lines: out.split('\n').slice(0, -1), err }))
    })
  }
  return {
    dir,
    repository,
    checkout,
    state,
    start,
    ...hub,
    /** Without and with `--merge`. The checkout is named from where the command runs. */
    dry: (options?: Parameters<typeof start>[1]) => start(['a checkout'], options),
    act: (options?: Parameters<typeof start>[1]) => start(['--merge', 'a checkout'], options),
  }
}
/** The one line of a pull request: what is done with it, and why. */
function of(lines: string[], number: number): string {
  const found = lines.filter((line) => line.startsWith(`#${number} `))
  assert.equal(found.length, 1, lines.join('\n'))
  return found[0]!.replace(/^#\d+ [0-9a-f]{40} /, '')
}
/** Every row, a few at a time. Each one that fails is named, by its first value. */
async function rows<Row extends readonly [string, ...unknown[]]>(cases: readonly Row[], check: (row: Row) => Promise<void>): Promise<void> {
  const failed: string[] = []
  const left = [...cases]
  const next = async (): Promise<void> => {
    for (let row = left.shift(); row; row = left.shift()) await check(row).catch((error) => failed.push(`${row![0]}: ${error.message}`))
  }
  await Promise.all(Array.from({ length: 6 }, next))
  assert.ok(!failed.length, failed.join('\n\n'))
}
describe('without --merge', { concurrency: 4 }, () => {
  test('one line for each open pull request says what would be done and why, and nothing is written', async (t) => {
    const here = site(t, { 3: stale, 4: asks, 5: lacks, 6: { ...merges, isDraft: true, ...HOLD }, 7: merges, 8: merges })
    const joins = site(t, { 3: stale, 9: stale })
    const [got, { lines }] = await Promise.all([here.dry(), joins.dry()])
    assert.equal(got.status, 0, got.err)
    assert.ok(got.lines.includes(`#7 ${head(7)} merge: the gate answers merge: ${MET.join('; ')}`), got.lines.join('\n'))
    assert.match(of(got.lines, 3), /^wait: #7 goes first.*out of date/)
    assert.match(of(got.lines, 4), /^ask: .*the operator decides$/)
    assert.match(of(got.lines, 5), /^wait: .*no review Work/)
    assert.match(of(got.lines, 8), /^wait: #7 goes first.*the gate answers merge/)
    assert.deepEqual(here.gates, [3, 4, 5, 7, 8])
    assert.match(of(lines, 3), /^join: .*out of date/)
    assert.match(of(lines, 9), /^wait: #3 is joined first/)
    assert.deepEqual([...here.writes, ...joins.writes], [])
  })

  test('the last run leaves its answers in the Host home, and `status` of a real Host gives each open pull request its own, also to a read-only session', async (t) => {
    const long = { baseRefName: 'x'.repeat(600) }
    const here = site(t, { 4: asks, 5: lacks })
    const home = temporaryHome('system-merge-host-')
    const workspace = { path: here.checkout, pullRequest: { remote: 'origin', base: 'dev' }, check: { name: 'c', run: 'true', timeoutSeconds: 1 } }
    writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([{ id: 'work', config: { workspaces: [workspace] } }]))
    const { DSH_HOME: _dsh, ...env } = process.env
    await serveHost({ ...env, SYSTEM_HOME: home, PATH: `${join(here.dir, 'bin')}:${env.PATH}` }, ({ child }) => t.after(() => void child.kill('SIGKILL')))
    const told = async (answer?: Result<'status'>) => {
      const { items } = (answer ?? (await call(socketPath(home), 'status', {}))).pullRequests
      assert.deepEqual([items.length, items[0]!.unknown], [1, undefined])
      return Object.fromEntries(items[0]!.open!.items.map(({ number, merge }) => [number, merge]))
    }
    const none = { unknown: 'no run of the merge program is recorded' }
    assert.deepEqual(await told(), { 4: none, 5: none })

    const began = new Date().toISOString()
    const more = { SYSTEM_HOME: home }
    const got = await here.dry({ more })
    assert.deepEqual([got.status, got.err], [0, ''])
    const all = await told()
    const at = all[4]!.at!
    assert.ok(began <= at && at <= new Date().toISOString(), at)
    assert.deepEqual(all, {
      4: { answer: 'ask', why: 'the gate answers ask: ask: the operator decides', head: head(4), at },
      5: { answer: 'wait', why: 'the gate answers not-yet: missing: no review Work has read this pull request', head: head(5), at },
    })
    assert.deepEqual(await told((await request(socketPath(home), 'status', {}, undefined, readOnlySession)) as Result<'status'>), all)
    assert.deepEqual(here.writes, [])

    // The file stays small: of more than it holds the newest, and of each the start of its words.
    const many = site(t, Object.fromEntries(Array.from({ length: 101 }, (_, n) => [n + 1, long])))
    assert.equal((await many.dry({ more })).status, 0)
    const { answers } = JSON.parse(readFileSync(join(home, 'merge-answers.json'), 'utf8')) as { answers: { number: number; why: string }[] }
    assert.deepEqual([answers.length, Math.min(...answers.map(({ number }) => number))], [100, 2])
    assert.deepEqual(new Set(answers.map(({ why }) => why)), new Set([`it goes into ${'x'.repeat(487)}`]))
    assert.deepEqual(
      readdirSync(home).filter((name) => name.startsWith('merge-')),
      ['merge-answers.json'],
    )
  })

  test('the command starts the gate of its own release, not one of the checkout, and its line for a run that no longer covers the join with dev makes a join', async (t) => {
    const here = site(t, { 7: {} })
    mkdirSync(join(here.checkout, 'packages', 'gate', 'bin'), { recursive: true })
    writeFileSync(join(here.checkout, 'packages', 'gate', 'bin', 'gate.ts'), `console.log('merge\\npull request #7 at ${head(7)}\\nmet: all')\n`)
    const remote = join(here.dir, 'system.git')
    git(remote, ['init', '--quiet', '--bare'])
    const commit = (parents: string[], files: Record<string, string>) => commitTree(remote, treeOn(remote, parents[0], files), parents, 'a commit')
    const tested = commit([], { 'packages/api/src/a.ts': 'a\n', 'packages/api/src/b.ts': 'b\n' })
    // An ordinary document, which needs no review.
    const own = commit([tested], { 'packages/api/README.md': 'changed\n' })
    git(remote, ['update-ref', 'refs/heads/dev', commit([tested], { 'packages/api/src/b.ts': 'changed\n' })])
    git(remote, ['update-ref', 'refs/heads/topic', own])
    execFileSync('git', ['-C', here.checkout, 'config', `url.${remote}.insteadOf`, `https://github.com/${here.repository}.git`])
    writeFileSync(
      join(here.dir, 'gate.json'),
      JSON.stringify({
        repository: here.repository,
        remote,
        pull: { number: 7, state: 'open', html_url: here.state.pulls[7].url, head: { sha: own, ref: 'topic' }, base: { ref: 'dev' } },
        checks: GREEN,
        statuses: [],
        threads: [],
        allows: true,
        logs: { 1: `2026-12-01T00:00:00Z ##[group]Run actions/checkout@v7\n2026-12-01T00:00:00Z HEAD is now at 1a2b3c4 Merge ${own} into ${tested}\n` },
      }),
    )
    here.state.pulls[7].headRefOid = own
    here.state.real = true
    const got = await here.dry({ entry: BIN })
    assert.match(of(got.lines, 7), new RegExp(`^join: the gate answers not-yet: missing: .*${tested}`))
    assert.equal(got.status, 0)

    // Without a run CI is started, also with the second line of a head that is behind `dev`: of a ready one and of a draft of a Work.
    const data = JSON.parse(readFileSync(join(here.dir, 'gate.json'), 'utf8'))
    writeFileSync(join(here.dir, 'gate.json'), JSON.stringify({ ...data, checks: [] }))
    here.state.pulls[7].checks = []
    const behind = /^start: the gate answers not-yet: missing: the check `check` did not run on [0-9a-f]{40}; missing: the head does not hold the newest dev/
    assert.match(of((await here.dry({ entry: BIN })).lines, 7), behind)
    Object.assign(here.state.pulls[7], draft(7))
    here.state.works = [opener(7)]
    assert.match(of((await here.dry({ entry: BIN })).lines, 7), behind)
    git(remote, ['update-ref', 'refs/heads/dev', tested])
    assert.match(of((await here.dry({ entry: BIN })).lines, 7), /^start: the gate answers not-yet: missing: the check `check` did not run on [0-9a-f]{40}$/)
  })
})

describe('with --merge', LINUX, () => {
  test('one pull request is merged at the head the gate judged, after a comment with the program, the head and what is met', async (t) => {
    const here = site(t, { 7: { ...merges, listed: MOVED }, 8: merges, 3: stale })
    const got = await here.act()
    assert.equal(got.status, 0, got.lines.join('\n') + got.err)
    assert.match(of(got.lines, 7), /^merged: /)
    assert.match(of(got.lines, 8), /^wait: #7 was merged/)
    assert.match(of(got.lines, 3), /^wait: #7 was merged/)
    // The stand-in refuses a merge at another head.
    assert.deepEqual(
      [here.gates, here.writes],
      [
        [3, 7, 8],
        ['comment 7', 'merge 7'],
      ],
    )
    const [{ body }] = here.state.pulls[7].comments
    for (const part of ['`packages/merge`', `\`${head(7)}\``, `\n\`\`\`text\n${MET.join('\n')}\n\`\`\`\n`]) assert.ok(body.includes(part), body)
  })

  test('a run that cannot write its answers merges, joins and starts as any other, and says so on one line of stderr', async (t) => {
    const cases: [Record<number, object>, string[], RegExp][] = [
      [{ 7: merges, 8: asks }, ['comment 7', 'merge 7'], /^merged: /],
      [{ 7: stale }, ['join 7'], /^joined: /],
      [{ 7: unrun(7) }, ['undo 7', 'ready 7'], /^started: /],
    ]
    await Promise.all(
      cases.map(async ([pulls, writes, what]) => {
        const here = site(t, pulls)
        // A directory that stands in the place of the file is not replaced.
        mkdirSync(join(here.dir, 'home', 'merge-answers.json', 'kept'), { recursive: true })
        const got = await here.act()
        assert.match(of(got.lines, 7), what)
        assert.deepEqual([got.status, here.writes], [0, writes])
        assert.match(got.err, /^merge: the answers for `status` could not be written: [^\n]+\n$/)
        assert.deepEqual(readdirSync(join(here.dir, 'home')).sort(), ['host.sock', 'merge-answers.json'], 'nothing is left of the try')
      }),
    )
  })

  test('what changed after the answer of the gate is not merged, nor joined, and the next one is taken', async (t) => {
    const cases: [object, RegExp][] = [
      [{ headRefOid: 'b'.repeat(40) }, /^wait: the head is now b{40}/],
      [{ isDraft: true }, /^wait: .* a draft again/],
      [{ baseRefName: 'main' }, /^wait: .* goes into main/],
      [{ state: 'CLOSED' }, /^wait: the pull request is closed/],
      [{ state: 'MERGED' }, /^wait: the pull request is merged/],
    ]
    await Promise.all(
      [
        { ...merges, writes: ['comment 7', 'merge 7'] },
        { ...stale, writes: ['join 7'] },
      ].map(async ({ gate, writes }) => {
        const here = site(t, { ...cases.map(([after]) => ({ gate: { ...gate, after } })), 7: { gate } })
        const got = await here.act()
        for (const [number, [, why]] of cases.entries()) assert.match(of(got.lines, number), why)
        assert.deepEqual([got.status, here.writes], [0, writes])
      }),
    )
  })

  test('a pull request that is a draft again after the comment is not merged, and one that someone else merged then is told so', async (t) => {
    const here = site(t, { 6: { ...merges, on: { comment: { isDraft: true } } }, 7: { ...merges, on: { comment: { state: 'MERGED' } } } })
    const elsewhere = site(t, { 7: { ...merges, on: { comment: { state: 'MERGED', headRefOid: 'b'.repeat(40) } } }, 8: merges })
    const [got, { lines }] = await Promise.all([here.act(), elsewhere.act()])
    assert.match(of(got.lines, 6), /^wait: not merged: the pull request is a draft again/)
    assert.match(of(got.lines, 7), /^merged: it was merged already$/)
    assert.deepEqual([got.status, here.writes], [1, ['comment 6', 'comment 7']])
    assert.match(of(lines, 7), /^wait: merged, but not as judged: it was merged already, at the head b{40}/)
    assert.match(of(lines, 8), /^wait: #7 was merged/)
  })

  test('nothing is written for `ask`, for another base, for another repository, or for an answer that is none', async (t) => {
    const here = site(t, {
      1: { gate: { ...merges.gate, status: 3 } },
      2: asks,
      3: { ...merges, baseRefName: 'main' },
      4: { ...merges, isCrossRepository: true },
      5: { gate: { fails: 'no Host answers' } },
      6: { gate: { answer: 'perhaps', reasons: MET } },
      7: { gate: { answer: 'merge', reasons: ['ask: the operator decides'] } },
      8: { gate: { answer: 'merge', reasons: [] } },
      9: merges,
      10: { gate: { ...merges.gate, number: 11 } },
    })
    const got = await here.act()
    assert.match(of(got.lines, 2), /^ask: /)
    assert.match(of(got.lines, 3), /^ask: it goes into main, not dev$/)
    assert.match(of(got.lines, 4), /^ask: it comes from another repository/)
    assert.match(of(got.lines, 5), /^wait: not judged: .*no Host answers/)
    for (const number of [1, 6, 7, 8, 10]) assert.match(of(got.lines, number), /^wait: not judged: the gate /)
    // The run went on, and says that not all was read.
    assert.match(of(got.lines, 9), /^merged: /)
    assert.deepEqual([got.status, here.writes], [1, ['comment 9', 'merge 9']])
  })

  test('a list that cannot be read, or a checkout that is none, writes nothing and is told', async (t) => {
    const here = site(t, { 7: merges }, { fail: { list: 'could not reach github.com' } })
    const [got, none] = await Promise.all([here.act(), here.start(['--merge', 'nowhere'])])
    assert.deepEqual([got.status, here.writes], [1, []])
    assert.match(got.err, /gh pr list failed: could not reach github\.com/)
    assert.deepEqual(readdirSync(join(here.dir, 'home')), ['host.sock'], 'the answers of an earlier run would stay')
    assert.equal(none.status, 1)
    assert.match(none.err, /not a repository on github\.com/)
  })

  test('a head that a run tried is not commented on, merged or joined again, whatever became of it and whatever the gate answers, and holds back no other', async (t) => {
    const tried = /^wait: an earlier run tried this head, and a Coordinator looks/
    const all = ['comment 7', 'merge 7', 'comment 8', 'merge 8']
    const left = async (here: ReturnType<typeof site>) => {
      const got = await here.act()
      for (const number of [7, 8]) assert.match(of(got.lines, number), tried)
      assert.deepEqual([got.status, here.writes], [0, all])
    }
    const refused = site(t, { 7: merges, 8: merges }, { fail: { merge: 'Pull request is not mergeable: the base branch policy prohibits the merge.' } })
    const lost = site(t, { 7: merges, 8: merges }, { fail: { merge: 'the answer was lost' } })
    await Promise.all(
      [refused, lost].map(async (here) => {
        const got = await here.act()
        assert.equal(got.status, 1)
        if (here === lost) {
          // Nothing more is merged while the outcome is not known.
          assert.match(of(got.lines, 7), /^wait: not merged, as far as is known: .*the answer was lost/)
          assert.match(of(got.lines, 8), /^wait: whether #7 was merged is not known/)
          assert.deepEqual(here.writes, all.slice(0, 2))
          await here.act()
        }
        await left(here)
      }),
    )
    const [{ body }] = refused.state.pulls[8].comments
    /** The comments of a pull request, one of them with the program's words for its head. */
    const said = (number: number, authorAssociation = 'OWNER', { before = '', after = '', viewerDidAuthor = false } = {}) => ({
      comments: [{ body: before + body.replaceAll(head(8), head(number)) + after, viewerDidAuthor, authorAssociation }],
    })

    // Neither the words of a stranger, also more than the 4 MiB that a program may print, nor a Coordinator's quote of the
    // comment are the program's. One of a Coordinator's other account is.
    const strangers = {
      1: said(1, 'NONE'),
      2: said(2, 'OWNER', { before: '> ' }),
      3: { comments: Array(70).fill(said(3, 'NONE', { after: 'x'.repeat(64 * 1024) }).comments[0]) },
    }
    const own = { 4: said(4, 'COLLABORATOR'), 5: said(5, 'NONE', { viewerDidAuthor: true }), 6: said(6, 'MEMBER'), 7: { ...said(7), listed: MOVED } }
    const authors = site(t, Object.fromEntries(Object.entries({ ...strangers, ...own }).map(([number, one]) => [number, { ...merges, ...one }])))
    const answers = site(t, { 1: { ...asks, ...said(1) }, 2: { ...stale, ...said(2) }, 3: { ...joined, ...said(3) }, 4: stale })
    const red = site(t, { 7: { ...merges, ...said(7) } }, { dev: run('completed', 'failure') })
    const unread = site(t, { 7: merges }, { fail: { comments: 'could not reach github.com' } })
    // A new head is tried again.
    refused.state.pulls[7].headRefOid = 'b'.repeat(40)
    refused.state.fail = {}
    const [anew, heard, any, stopped, unheard] = await Promise.all([refused, authors, answers, red, unread].map((here) => here.act()))
    assert.match(of(anew!.lines, 7), /^merged: /)
    assert.match(of(heard!.lines, 1), /^merged: /)
    for (const number of [2, 3]) assert.match(of(heard!.lines, number), /^wait: #1 was merged/)
    for (const number of [4, 5, 6, 7]) assert.match(of(heard!.lines, number), tried)
    assert.deepEqual(authors.writes, ['comment 1', 'merge 1'])
    for (const number of [1, 2, 3]) assert.match(of(any!.lines, number), tried)
    assert.deepEqual([any!.status, answers.writes], [0, ['join 4']])
    assert.match(of(stopped!.lines, 7), tried)
    assert.deepEqual(red.writes, [])
    assert.match(of(unheard!.lines, 7), /^wait: .*could not reach github\.com/)
    assert.deepEqual([unheard!.status, unread.writes], [1, []])
  })

  test('a run that is stopped during a merge or a join names the pull request, and the next run leaves the one it tried', async (t) => {
    const stopped = async (here: ReturnType<typeof site>) =>
      (await here.act({ started: (child) => void until(() => here.pids.length === 1, 'gh runs').then(() => child.kill('SIGTERM')) })).lines.at(-1)!
    const merging = site(t, { 6: lacks, 7: merges, 8: merges }, { hang: 'merge' })
    const [merge, join] = await Promise.all([merging, site(t, { 6: lacks, 7: stale, 8: lacks }, { hang: 'join' })].map(stopped))
    const others = await Promise.all(
      (['SIGINT', 'SIGHUP'] as const).map(async (signal) => {
        const here = site(t, { 7: merges }, { hang: 'comment' })
        const got = await here.act({ started: (child) => void until(() => here.pids.length === 1, 'gh runs').then(() => child.kill(signal)) })
        await until(() => here.pids.every((pid) => !lives(pid)), 'what it started is ended')
        return [got.status, got.lines.at(-1)!.split(';')[0]]
      }),
    )
    assert.deepEqual(others, [
      [1, 'stopped by SIGINT, during gh pr comment for #7'],
      [1, 'stopped by SIGHUP, during gh pr comment for #7'],
    ])
    assert.match(merge!, /^stopped by SIGTERM, during gh pr merge for #7;/)
    assert.match(join!, /^stopped by SIGTERM, during the join for #7;/)
    assert.deepEqual(readdirSync(`${merging.dir}/home`), ['host.sock'], 'it leaves no answers')
    merging.state.hang = undefined
    await merging.act()
    assert.deepEqual(merging.writes, ['comment 7', 'merge 7', 'comment 8', 'merge 8'])
  })

  test('only the lowest one that lacks nothing but the join and that GitHub does not refuse is joined, at its head, and none while a joined one waits for its CI', async (t) => {
    // Its head is a join on which no run of `check` goes, and a review is missing too, so none is started.
    const idle = (number: number) => ({ ...unrun(number, ...lacks.gate.reasons), parents: [{}, {}], workflows: ENDED })
    const here = site(t, {
      // A run that ended, a head that is no join, and a pull request of another repository hold nothing.
      1: { ...joined, checks: run('completed', 'failure') },
      2: { ...joined, parents: [{}] },
      3: { ...joined, isCrossRepository: true },
      4: { gate: { answer: 'not-yet', reasons: [OUTDATED, CONFLICT] } },
      5: { gate: { answer: 'not-yet', reasons: [OUTDATED, ...lacks.gate.reasons] } },
      6: { ...stale, headRefName: 'main' },
      7: { ...stale, headRefName: 'dev' },
      8: { ...stale, conflict: true },
      9: { ...stale, listed: MOVED },
      10: stale,
      11: idle(11),
    })
    // A run holds, also one that only the workflow tells of, and so does a workflow that cannot be read.
    const goes: [object, RegExp, object?][] = [
      [{ checks: run('queued') }, /^wait: #1 was joined/],
      [{ checks: run('in_progress') }, /^wait: #1 was joined/],
      [{ workflows: [...ENDED, { name: 'check', status: 'queued' }] }, /^wait: #1 was joined/],
      [{ workflows: [...ENDED, { name: 'check', status: 'in_progress' }] }, /^wait: #1 was joined/],
      [{}, /^wait: whether #1 was joined .*could not reach/, { fail: { workflows: 'could not reach github.com' } }],
    ]
    await Promise.all(
      goes.map(async ([pull, why, state]) => {
        const one = site(t, { 1: { ...idle(1), ...pull }, 10: stale }, state)
        assert.match(of((await one.act()).lines, 10), why, JSON.stringify(pull))
        assert.deepEqual(one.writes, [])
      }),
    )
    // One that the gate could not judge still holds, and so does one whose head cannot be read.
    const unjudged = site(t, { 1: { ...joined, gate: { fails: 'no Host answers' } }, 10: stale })
    const unread = site(t, { 1: joined, 10: stale }, { fail: { commit: 'could not reach github.com' } })
    // One whose outcome is not known is the last.
    const lost = site(t, { 5: stale, 10: stale }, { fail: { join: 'the answer was lost' } })
    const [first, held, blind, last] = await Promise.all([here, unjudged, unread, lost].map((one) => one.act()))
    assert.equal(first!.status, 0, first!.lines.join('\n') + first!.err)
    assert.match(of(first!.lines, 4), /^wait: .*conflicts/)
    assert.match(of(first!.lines, 6), /^wait: not joined: its head branch is main/)
    assert.match(of(first!.lines, 7), /^wait: not joined: its head branch is dev/)
    assert.match(of(first!.lines, 8), /^wait: not joined: .*merge conflict/)
    assert.match(of(first!.lines, 9), /^joined: /)
    assert.match(of(first!.lines, 10), /^wait: #9 is joined first/)
    assert.match(of(held!.lines, 10), /^wait: #1 was joined/)
    assert.match(of(blind!.lines, 10), /^wait: .*#1 .*could not reach/)
    assert.deepEqual([blind!.status, unjudged.writes, unread.writes], [1, [], []])
    assert.deepEqual([last!.status, lost.writes], [1, ['join 5']])
    const second = await here.act()
    assert.match(of(second.lines, 10), /^wait: #9 was joined with dev and waits for its CI/)
    // CI is started on the head that the join made.
    assert.deepEqual(here.writes, ['join 8', 'join 9', 'undo 9', 'ready 9'])
  })

  test('while `check` on dev is red, runs, did not run or cannot be read, nothing is merged and nothing joined', async (t) => {
    const cases: [object, RegExp, number][] = [
      [{ dev: run('completed', 'failure') }, /`check` on dev ended failure/, 0],
      [{ dev: run('in_progress') }, /`check` on dev is in_progress/, 0],
      [{ dev: [] }, /`check` has not run on the newest dev/, 0],
      // Each suite counts by its newest run, and one that failed is told before one that goes.
      [{ dev: [...run('completed', 'cancelled'), suite(2, 2)] }, /`check` on dev ended cancelled/, 0],
      [{ dev: [suite(1, 2, 'in_progress'), suite(2, 1, 'completed', 'failure')] }, /`check` on dev ended failure/, 0],
      [{ dev: [suite(1, 1), suite(2, 2, 'in_progress')] }, /`check` on dev is in_progress/, 0],
      [{ dev: [suite(1, 1), suite(3, 1, 'completed', 'failure'), suite(4, 2)] }, /`check` on dev ended failure/, 0],
      [{ fail: { dev: 'could not reach github.com' } }, /could not reach github\.com/, 1],
    ]
    // `dev` moved while the gate ran.
    const moved = site(t, { 3: { gate: { ...stale.gate, dev: run('queued') } }, 4: stale })
    // `dev` moved while the Works of a draft were read.
    const later = site(t, { 7: { ...merges, ...draft(7) } }, { works: [opener(7)], after: { show: { dev: run('queued') } } })
    const green = site(t, { 7: merges }, { dev: [suite(3, 1), suite(1, 1, 'completed', 'failure'), suite(2, 2)] })
    const [late, again, last] = await Promise.all([
      moved.act(),
      green.act(),
      later.act(),
      ...cases.map(async ([more, why, status]) => {
        const here = site(t, { 3: stale, 7: merges }, more)
        const got = await here.act()
        assert.ok(
          got.lines.some((line) => line.startsWith('nothing is merged or joined: ') && why.test(line)),
          `${why}: ${got.lines.join('\n')}`,
        )
        for (const number of [3, 7]) assert.match(of(got.lines, number), new RegExp(`^wait: .*${why.source}`))
        assert.deepEqual([got.status, here.writes], [status, []], String(why))
      }),
    ])
    assert.match(of(again.lines, 7), /^merged: /)
    assert.match(of(last.lines, 7), /^wait: `check` on dev is queued/)
    assert.deepEqual(later.writes, [])
    assert.match(of(late.lines, 4), /^wait: `check` on dev is queued/)
    assert.deepEqual(moved.writes, [])
  })

  test('two runs at once merge once', async (t) => {
    const here = site(t, { 7: { gate: { ...merges.gate, hold: true } }, 8: merges })
    const first = here.act()
    await until(() => here.gates.length === 1, 'the first run holds the lock')
    const second = here.act()
    // Without the lock the second run would reach the gate too.
    await until(() => here.waits().length > 0 || here.gates.length > 1, 'the second run waits for the lock')
    assert.deepEqual(here.gates, [7])
    here.release()
    const both = await Promise.all([first, second])
    assert.deepEqual(
      both.map(({ status }) => status),
      [0, 0],
    )
    assert.deepEqual(here.writes, ['comment 7', 'merge 7'])
  })

  test('a run from another checkout, whose origin writes the name in other cases, waits for the lock no longer than its limit and writes nothing', async (t) => {
    const here = site(t, { 7: { gate: { ...merges.gate, hold: true } }, 8: merges })
    const other = join(here.dir, 'another checkout')
    cpSync(EMPTY, other, { recursive: true })
    appendFileSync(join(other, '.git', 'config'), `[remote "origin"]\n\turl = https://github.com/${here.repository.toUpperCase()}.git\n`)
    const first = here.act()
    await until(() => here.gates.length === 1, 'the first run holds the lock')
    const got = await here.start(['--merge', other], { limits: { lock: 0.5 } })
    assert.equal(got.status, 1)
    assert.match(got.err, /the lock of the merges of this repository was not free after 0\.5 s, and nothing was written/)
    assert.deepEqual([here.gates, here.writes], [[7], []])
    here.release()
    assert.equal((await first).status, 0)
    assert.deepEqual(here.writes, ['comment 7', 'merge 7'])
  })

  test('the lock has the one name that every release takes', async (t) => {
    const here = site(t, { 7: merges })
    const held = createServer()
    const path = `\0system-approve:${createHash('sha256').update(here.repository).digest('hex')}`
    await new Promise<void>((done) => held.listen({ path }, done))
    t.after(() => held.close())
    assert.match((await here.act({ limits: { lock: 0.5 } })).err, /the lock of the merges of this repository was not free/)
    assert.deepEqual(here.writes, [])
  })

  test('a gate that hangs is ended with what it started, and the run goes on or, at a limit of its own, ends', async (t) => {
    const hangs = { gate: { hang: true } }
    const next = site(t, { 6: hangs, 7: merges })
    const whole = site(t, { 6: hangs, 7: merges })
    const told = site(t, { 6: hangs })
    // One after the other: the limits are short.
    const got = await next.act({ limits: { gate: 2 } })
    const cut = await whole.act({ limits: { total: 3 } })
    const stopped = await told.act({ started: (child) => void until(() => told.pids.length === 2, 'the gate runs').then(() => child.kill('SIGTERM')) })
    // After the time for judging nothing is joined, also when every pull request was judged.
    const late = site(t, { 3: stale, 6: { gate: { ...lacks.gate, delay: 6500 } }, 7: merges })
    const last = site(t, { 3: { gate: { ...stale.gate, delay: 6500 } } })
    const [slow, judged] = await Promise.all([late.act({ limits: { pass: 6 } }), last.act({ limits: { pass: 6 } })])
    assert.match(of(got.lines, 6), /^wait: not judged: the gate did not answer within 2 s/)
    assert.match(of(got.lines, 7), /^merged: /)
    assert.match(cut.lines.at(-1)!, /^stopped after 3 s, during the gate for #6;/)
    assert.match(stopped.lines.at(-1)!, /^stopped by SIGTERM, during the gate/)
    assert.match(of(slow.lines, 7), /^wait: not judged: the 6 s for judging were over/)
    for (const { lines } of [slow, judged]) assert.match(of(lines, 3), /^wait: the 6 s for judging were over; the gate answers not-yet/)
    assert.deepEqual([got.status, cut.status, stopped.status, slow.status, whole.writes, late.writes, last.writes], [1, 1, 1, 1, [], [], []])
    const pids = [...next.pids, ...whole.pids, ...told.pids]
    assert.equal(pids.length, 6)
    await until(() => pids.every((pid) => !lives(pid)), `still running: ${pids}`)
  })
})

describe('drafts and the label `hold`', LINUX, () => {
  test('a draft whose Works have ended is merged at the head the gate judged, and marked ready just before that', async (t) => {
    const works = [
      opener(7),
      work(1, { repairs: id(7), status: 'failed' }),
      work(2, { reviews: { work: id(7), number: 7, url: address(7), head: head(7), mergeBase: head(1) } }),
      // Of another pull request.
      opener(8, { status: 'running' }),
      work(3, { repairs: id(8), status: 'running' }),
      work(4, { status: 'running' }),
      work(5, { status: 'running', reviews: { work: id(8), number: 8, url: address(8), head: head(8), mergeBase: head(1) } }),
    ]
    const here = site(t, { 7: { ...merges, ...draft(7), listed: { ...draft(7), ...MOVED } } }, { works })
    // The branch of a Work whose Task names none, and a draft that lacks only the join.
    const join = site(t, { 9: { ...stale, isDraft: true, headRefName: `system/${id(9)}` } }, { works: [opener(9)] })
    const [dry, dryJoin] = await Promise.all([here.dry(), join.dry()])
    assert.deepEqual([...here.writes, ...join.writes], [])
    assert.match(of(dry.lines, 7), /^merge: the gate answers merge/)
    assert.match(of(dryJoin.lines, 9), /^join: /)
    const [got, { lines }] = await Promise.all([here.act(), join.act()])
    assert.match(of(got.lines, 7), /^merged: the gate answers merge/)
    assert.equal(got.status, 0, got.err)
    // The stand-in refuses a merge at another head, or of a draft.
    assert.deepEqual([here.writes, here.state.pulls[7].state], [['comment 7', 'ready 7', 'merge 7'], 'MERGED'])
    assert.match(of(lines, 9), /^joined: /)
    assert.deepEqual(join.writes, ['join 9'])
  })

  test('a draft whose Work asked for no review is merged once that Work succeeded, and one of a Work from before a Task could ask so is not', async (t) => {
    const none = (version: number, more: Partial<WorkView> = {}) =>
      opener(7, { workflow: { id: 'development', version }, steps: steps('implement', 'check'), ...more })
    await rows<[string, WorkView[], string[]]>(
      [
        ['it succeeded', [none(15)], ['comment 7', 'ready 7', 'merge 7']],
        ['a later version', [none(16)], ['comment 7', 'ready 7', 'merge 7']],
        ['from before', [none(14)], []],
        ['it failed', [none(15, { status: 'failed' })], []],
        ['its review did not succeed', [none(15, { steps: [...steps('implement', 'check'), { ...steps('review')[0]!, state: 'failed' }] })], []],
        ['a repair runs', [none(15), work(1, { status: 'running', repairs: id(7) })], []],
      ],
      async ([, works, writes]) => {
        const here = site(t, { 7: { ...merges, ...draft(7) } }, { works })
        await here.act()
        assert.deepEqual(here.writes, writes)
      },
    )
  })

  test('a draft waits, unmerged and not joined, while its Work, a repair or a review of it runs, when that cannot be read, when no Work of the Host opened it, and until a review of it succeeded', async (t) => {
    const reviews = { work: id(7), number: 7, url: address(7), head: head(7), mergeBase: head(1) }
    const runs = (number: number) => new RegExp(`^wait: the Work ${id(number)} of it still runs; the gate answers`)
    const none = /^wait: no Work of this Host opened it, so a Coordinator marks it ready; the gate answers/
    const unread = /^wait: .*whether its Works have ended cannot be read: /
    const unreviewed = /^wait: no review of it succeeded, so a Coordinator marks it ready; the gate answers/
    const failed = opener(7, { status: 'failed' })
    // The last value is the Works after which it is merged or joined.
    const cases: [string, object, RegExp, number, object?, WorkView[]?][] = [
      ['its Work failed', { works: [failed] }, unreviewed, 0, {}, [failed, review(2, 7)]],
      [
        'its Work was cancelled',
        { works: [opener(7, { status: 'cancelled' })] },
        unreviewed,
        0,
        {},
        [opener(7, { status: 'cancelled' }), review(2, 7, { reviews: { ...reviews, work: id(1), url: address(7).toUpperCase() } })],
      ],
      ['its Work has no review', { works: [opener(7, { steps: steps('implement', 'check') })] }, unreviewed, 0],
      [
        'the review of its Work did not succeed',
        { works: [opener(7, { steps: [...steps('implement', 'check'), { ...steps('review')[0]!, state: 'failed' }] })] },
        unreviewed,
        0,
      ],
      ['its Work failed, and so did its review', { works: [failed, review(2, 7, { status: 'failed' })] }, unreviewed, 0],
      ['its Work failed, and a review read another', { works: [failed, review(2, 8)] }, unreviewed, 0],
      ['its Work failed, and no `review` Work read it', { works: [failed, review(2, 7, { workflow: { id: 'diff-review', version: 1 } })] }, unreviewed, 0],
      ['its Work', { works: [opener(7, { status: 'running' })] }, runs(7), 0],
      ['a repair', { works: [opener(7), work(1, { status: 'running', repairs: id(7) })] }, runs(1), 0],
      ['a review', { works: [opener(7), work(2, { status: 'running', reviews })] }, runs(2), 0],
      [
        'a review of a repair',
        { works: [opener(7), work(1, { repairs: id(7) }), work(2, { status: 'running', reviews: { ...reviews, work: id(1) } })] },
        runs(2),
        0,
      ],
      ['the list fails', { works: [opener(7)], refuses: 'work.list' }, unread, 1],
      ['a later page fails', { works: [opener(7), work(1)], page: 1, refuses: id(7) }, unread, 1],
      ['the record of its Work fails', { works: [opener(7)], refuses: id(7) }, unread, 1],
      ['the record of a running one fails', { works: [opener(7), work(1, { status: 'running' })], refuses: id(1) }, unread, 1],
      ['the record of a running one is none', { works: [opener(7), work(1, { status: 'running' })], garbled: { [id(1)]: {} } }, unread, 1],
      ['a record is too long', { works: [opener(7)], garbled: { [id(7)]: opener(7, { reason: 'x'.repeat(3 * 2 ** 20) }) } }, unread, 1],
      ['a repair on a later page', { works: [opener(7), work(2), work(1, { status: 'running', repairs: id(7) })], page: 1 }, runs(1), 0],
      ['its Work on a later page', { works: [work(2), opener(7, { status: 'running' })], page: 1 }, runs(7), 0],
      // The Host found it there, opened by someone else, and wrote its comment on it.
      [
        'its Work found it',
        {
          works: [
            work(7, {
              publication: {
                attempts: [
                  { ...opened, outcome: 'found', commit: undefined, number: 7, url: address(7) },
                  { ...opened, number: 7, url: address(7), comment: `${address(7)}#1` },
                ],
                number: 7,
                url: address(7),
              },
            }),
          ],
        },
        none,
        0,
      ],
      ['no Work', { works: [opener(8)] }, none, 0],
      ['a branch that names no Work', { works: [opener(7)] }, none, 0, { headRefName: 'feat/topic' }],
      [
        'the Work it names opened another',
        { works: [work(7, { publication: { attempts: [{ ...opened, number: 8, url: address(8) }], number: 8, url: address(8) } })] },
        none,
        0,
      ],
      ['the Work it names repairs another', { works: [opener(7, { repairs: id(8) })] }, none, 0],
    ]
    await rows(
      cases.flatMap((one) => [merges, stale].map((gate) => [`${one[0]}, ${gate.gate.answer}`, one, gate] as const)),
      async ([, [, state, why, status, pull, reviewed], gate]) => {
        const here = site(t, { 7: { ...gate, ...draft(7), ...pull } }, state)
        for (const got of [await here.dry(), await here.act()]) {
          assert.match(of(got.lines, 7), why)
          assert.equal(got.status, status)
        }
        assert.deepEqual([here.writes, here.state.pulls[7].isDraft], [[], true])
        if (!reviewed) return
        here.state.works = reviewed
        await here.act()
        assert.deepEqual(here.writes, gate === merges ? ['comment 7', 'ready 7', 'merge 7'] : ['join 7'])
      },
    )
  })

  test('a draft for which the gate answers `ask` is not written to', async (t) => {
    const here = site(t, { 7: { ...asks, ...draft(7) } }, { works: [opener(7)] })
    const got = await here.act()
    assert.match(of(got.lines, 7), /^ask: the gate answers ask: ask: the operator decides$/)
    assert.deepEqual([got.status, here.writes, here.state.pulls[7].isDraft], [0, [], true])
  })

  test('one with the label `hold` is one line with that reason, and is not judged, merged, joined or marked, its Works are not read, nor does it hold back another', async (t) => {
    const works = [opener(1), opener(2)]
    const here = site(
      t,
      { 1: { ...merges, ...draft(1), ...HOLD }, 2: { ...stale, ...draft(2), ...HOLD }, 3: { ...merges, ...HOLD }, 4: { ...joined, ...HOLD }, 9: stale },
      { works },
    )
    const got = await here.act()
    for (const number of [1, 2, 3, 4]) assert.equal(of(got.lines, number), 'wait: the label `hold` keeps it back')
    assert.deepEqual([got.status, here.gates, here.writes, here.state.shown], [0, [9], ['join 9'], []])
  })

  test('the label that is added while the gate runs is the reason told, whatever the gate answers, and holds back no other', async (t) => {
    const late = ({ gate, ...more }: { gate: object }) => ({ ...more, gate: { ...gate, after: HOLD } })
    const here = site(t, { 1: late(asks), 2: late(lacks), 3: late(joined), 9: stale })
    const got = await here.act()
    for (const number of [1, 2, 3]) assert.equal(of(got.lines, number), 'wait: the label `hold` keeps it back')
    assert.deepEqual([got.status, here.writes], [0, ['join 9']])
  })

  test('a draft that waits for its CI after a join holds back another join only when it would be merged itself', async (t) => {
    const pulls = { 7: { ...joined, ...draft(7) }, 9: stale }
    const [none, runs, own] = [site(t, pulls), site(t, pulls, { works: [opener(7, { status: 'running' })] }), site(t, pulls, { works: [opener(7)] })]
    const [, , { lines }] = await Promise.all([none.act(), runs.act(), own.act()])
    assert.deepEqual([none.writes, runs.writes, own.writes], [['join 9'], ['join 9'], []])
    assert.match(of(lines, 9), /^wait: #7 was joined with dev and waits for its CI/)
  })

  test('one that no running Work holds is judged before the drafts that would wait for theirs, what the Works are after the gate decides, and the read for the order ends with the time for judging', async (t) => {
    const starts = [opener(7), opener(8, { status: 'running' })]
    const here = site(
      t,
      { 6: { ...merges, ...draft(6) }, 7: { ...merges, ...draft(7) }, 8: { gate: { ...merges.gate, works: starts }, ...draft(8) }, 9: lacks },
      { works: [opener(7, { status: 'running' }), opener(8)] },
    )
    const got = await here.act()
    assert.deepEqual(here.gates, [8, 9, 6, 7])
    assert.match(of(got.lines, 8), /^wait: the Work w-0000000800000000 of it still runs/)
    assert.match(of(got.lines, 7), /^merged: /)
    assert.deepEqual([got.status, here.writes], [0, ['comment 7', 'ready 7', 'merge 7']])
    const pulls = Object.fromEntries([1, 2, 3].map((number) => [number, { ...merges, ...draft(number) }]))
    const slow = site(t, pulls, { works: [1, 2, 3].map((number) => opener(number)), slow: 3500 })
    const late = await slow.act({ limits: { pass: 3 } })
    for (const number of [1, 2, 3]) assert.match(of(late.lines, number), /^wait: not judged: the 3 s for judging were over/)
    assert.deepEqual([slow.state.shown, slow.gates], [[id(3)], []])
  })

  test('the label is read again before each write: added while the gate runs, or after the comment or the mark, it stops the merge, the join and the mark', async (t) => {
    const late = (gate: object) => ({ gate: { ...gate, after: HOLD } })
    const cases: [string, object, string[], object?][] = [
      ['a merge, as the gate runs', late(merges.gate), []],
      ['a merge, as the gate runs, in other letters', { gate: { ...merges.gate, after: { labels: [{ name: 'HoLD' }] } } }, []],
      ['a join, as the gate runs', late(stale.gate), []],
      ['a mark, as the gate runs', { ...late(merges.gate), ...draft(7) }, []],
      ['a join, as the Works are read', { ...stale, ...draft(7) }, [], { onShow: HOLD }],
      ['a merge, after the comment', { ...merges, on: { comment: HOLD } }, ['comment 7']],
      ['a mark, after the comment', { ...merges, ...draft(7), on: { comment: HOLD } }, ['comment 7']],
      // What the program marked is a draft again.
      ['a merge, after the mark', { ...merges, ...draft(7), on: { ready: HOLD } }, ['comment 7', 'ready 7', 'undo 7']],
    ]
    await rows(cases, async ([, pull, writes, state]) => {
      const here = site(t, { 7: pull }, { works: [opener(7)], ...state })
      const { isDraft } = here.state.pulls[7]
      const got = await here.act()
      assert.match(of(got.lines, 7), /^wait: .*the label `hold` keeps it back/)
      assert.deepEqual([here.writes, here.state.pulls[7].state, here.state.pulls[7].isDraft], [writes, 'OPEN', isDraft])
    })
  })
})

describe('the start of CI', LINUX, () => {
  const ASK = 'ask: the operator decides'

  test('each draft that lacks only the run of `check`, also behind `dev` and with `ask:` lines, is marked ready once, beside a join and never before a merge', async (t) => {
    const pulls = { 7: { ...unrun(7), ...draft(7) }, 8: { ...unrun(8, BEHIND, ASK), ...draft(8) } }
    const works = [opener(7), opener(8)]
    const [here, beside, merging] = [site(t, pulls, { works }), site(t, { ...pulls, 9: stale }, { works }), site(t, { ...pulls, 9: merges }, { works })]
    const dry = await here.dry()
    for (const number of [7, 8]) assert.match(of(dry.lines, number), /^start: the gate answers not-yet: missing: the check `check` did not run/)
    assert.deepEqual([dry.status, here.writes], [0, []])
    const [got, { lines }, first] = await Promise.all([here.act(), beside.act(), merging.act()])
    for (const number of [7, 8]) assert.match(of(got.lines, number), /^started: the gate answers not-yet: missing: the check `check` did not run/)
    assert.deepEqual([got.status, here.writes, here.state.pulls[7].isDraft], [0, ['ready 7', 'ready 8'], false])
    assert.match(of(lines, 9), /^joined: /)
    assert.deepEqual(beside.writes, ['ready 7', 'ready 8', 'join 9'])
    // The merge puts such a run out of date.
    for (const number of [7, 8]) assert.match(of(first.lines, number), /^wait: #9 was merged/)
    assert.deepEqual(merging.writes, ['comment 9', 'merge 9'])
    assert.match(of((await here.act()).lines, 7), /^wait: .*`check` is queued/)
    assert.deepEqual(here.writes, ['ready 7', 'ready 8'])
  })

  test('one that is ready is made a draft and ready again, and when the mark fails twice the line says so and it is any other draft from then on', async (t) => {
    const all = ['undo 7', 'ready 7']
    const left = '; it is a draft now, and a person marks it ready$'
    // What is said and written, and whether it is a draft afterwards.
    const cases: [string, object, RegExp, string[], boolean][] = [
      ['nothing fails', {}, /^started: /, all, false],
      ['the reply of the undo is lost', { lost: 'undo' }, /^started: /, all, false],
      ['the reply of the mark is lost', { lost: 'ready' }, /^started: /, all, false],
      ['the mark fails once', { fail: { ready: 'no mark' }, once: true }, /^started: /, [...all, 'ready 7'], false],
      ['one failed read after the undo', { after: { undo: { blind: 1 } } }, /^started: /, all, false],
      ['the mark fails', { fail: { ready: 'no mark' } }, RegExp(`^wait: not started: gh pr ready failed: no mark${left}`), [...all, 'ready 7'], true],
      ['no read after the undo', { after: { undo: { blind: 2 } } }, RegExp(`^wait: not started: gh pr view failed: no view${left}`), ['undo 7'], true],
      ['`dev` red after the undo', { after: { undo: { dev: run('queued') } } }, RegExp(`^wait: not started: .*is queued${left}`), ['undo 7'], true],
      [
        'the undo fails',
        { fail: { undo: 'no undo' } },
        /^wait: not started: gh pr ready --undo failed: no undo; look whether it is a draft now$/,
        ['undo 7'],
        false,
      ],
    ]
    const owners: [string, object, object][] = [
      ['no Work', {}, {}],
      ['a Work', { headRefName: draft(7).headRefName }, { works: [opener(7)] }],
    ]
    await rows(
      cases.flatMap((one) => owners.map((owner) => [`${one[0]}, opened by ${owner[0]}`, one, owner] as const)),
      async ([, [, state, told, writes, isDraft], [owner, pull, works]]) => {
        const here = site(t, { 7: { ...unrun(7, BEHIND, ASK), ...pull } }, { ...state, ...works })
        const got = await here.act()
        assert.match(of(got.lines, 7), told)
        assert.deepEqual([got.status, here.writes, here.state.pulls[7].isDraft], [told.source.startsWith('^started') ? 0 : 1, writes, isDraft])
        assert.deepEqual(here.state.pulls[7].comments, [])
        if (!isDraft) return
        Object.assign(here.state, { fail: {}, after: {}, dev: GREEN })
        const next = of((await here.act()).lines, 7)
        assert.match(next, owner === 'a Work' ? /^started: / : /^wait: no Work of this Host opened it/)
        assert.deepEqual(here.writes, owner === 'a Work' ? [...writes, 'ready 7'] : writes)
      },
    )
  })

  test('nothing is started with another line, for one that is kept back, that changed or that runs, for a draft that may not be merged, or on a red `dev`', async (t) => {
    const OTHER = 'b'.repeat(40)
    const own = { ...unrun(7), ...draft(7) }
    const as = (after: object, pull: object = own) => ({ ...pull, gate: { ...unrun(7).gate, after } })
    const running = { works: [opener(7, { status: 'running' })] }
    const cases: [string, object, RegExp, object?, string[]?][] = [
      ['another line', { ...unrun(7, 'missing: no review'), ...draft(7) }, /no review$/],
      ['a conflict', { ...unrun(7, CONFLICT, BEHIND), ...draft(7) }, /covers the join$/],
      ['a conflict of a ready one', unrun(7, CONFLICT, BEHIND), /covers the join$/],
      ['behind `dev`, with a run', { ...own, gate: { answer: 'not-yet', reasons: [BEHIND] } }, /covers the join$/],
      ['held', { ...own, ...HOLD }, /`hold`/],
      ['held as the gate runs', as(HOLD), /`hold`/],
      ['held as the Works are read', own, /`hold`/, { onShow: HOLD }],
      ['another repository', { ...own, isCrossRepository: true }, /another repository/],
      ['another base', { ...own, baseRefName: 'main' }, /goes into main/],
      ['its Work runs', own, /still runs/, running],
      ['no Work opened it', own, /no Work of this Host/, { works: [] }],
      ['not reviewed', own, /no review of it succeeded/, { works: [opener(7, { status: 'failed' })] }],
      ['the head moved', as({ headRefOid: OTHER }), /the head is now b{40}/],
      ['the head moved as the Works are read', own, /the head is now b{40}/, { onShow: { headRefOid: OTHER } }],
      ['`check` is queued', as({ checks: run('queued') }), /`check` is queued on the head/],
      ['`check` is in progress on a ready one', as({ checks: run('in_progress') }, unrun(7)), /`check` is in_progress on the head/],
      // Before its first job, and between two jobs, only the workflow tells that it runs.
      [
        'the workflow is queued',
        as({
          workflows: [
            { name: 'docs', status: 'completed' },
            { name: 'check', status: 'queued' },
          ],
        }),
        /`check` is queued on the head/,
      ],
      ['the workflow of a ready one', as({ workflows: [{ name: 'check', status: 'in_progress' }] }, unrun(7)), /`check` is in_progress on the head/],
      ['marked by someone else', as({ isDraft: false }), /marked it ready/],
      ['a red `dev`', own, /`check` on dev ended failure/, { dev: run('completed', 'failure') }],
      ['`dev` red as the Works are read', own, /`check` on dev is queued/, { after: { show: { dev: run('queued') } } }],
      // Between the writes of one that is ready.
      ['held after the undo', { ...unrun(7), on: { undo: HOLD } }, /`hold` keeps it back; it is a draft now/, {}, ['undo 7']],
      ['moved after the undo', { ...unrun(7), on: { undo: { headRefOid: OTHER } } }, /the head is now b{40}; it is a draft now/, {}, ['undo 7']],
    ]
    await rows(cases, async ([, pull, why, state, writes = []]) => {
      const here = site(t, { 7: pull }, { works: [opener(7)], ...state })
      assert.match(of((await here.act()).lines, 7), RegExp(`^(wait|ask): .*${why.source}`))
      assert.deepEqual(here.writes, writes)
    })
    // Neither a run of `check` that ended nor another workflow holds the start back. Its head is a join, so it holds back another join,
    // also while nothing tells of the run that was just started.
    const joins = site(t, { 7: { ...own, workflows: ENDED, parents: [{}, {}], on: { ready: { checks: [] } } }, 9: stale }, { works: [opener(7)] })
    assert.match(of((await joins.dry()).lines, 9), /^wait: #7 was joined/)
    const { lines } = await joins.act()
    assert.match(of(lines, 7), /^started: /)
    assert.match(of(lines, 9), /^wait: #7 was joined with dev and waits for its CI/)
    assert.deepEqual(joins.writes, ['ready 7'])
  })
})

/** A preload for the command alone or, where it says so, for what it starts too. */
const preload = (script: string) => ({ NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(script)}` })

describe('what becomes of a merge', LINUX, () => {
  const OTHER = 'b'.repeat(40)
  const all = ['comment', 'ready', 'merge']
  /** A draft whose Work has ended: what is told of it, what was written, and whether it is a draft afterwards. */
  type Case = [string, { pull?: object; state?: object }, RegExp, string[], boolean, string?]
  const check = (t: TestContext, cases: Case[]) =>
    rows(cases, async ([, { pull, state }, told, writes, isDraft, is = 'OPEN']) => {
      const here = site(t, { 7: { ...merges, ...draft(7), ...pull }, 8: merges }, { works: [opener(7)], ...state })
      const got = await here.act()
      assert.match(of(got.lines, 7), told)
      const own = here.writes.filter((one) => one.endsWith(' 7')).map((one) => one.replace(' 7', ''))
      assert.deepEqual([own, here.state.pulls[7].state, here.state.pulls[7].isDraft], [writes, is, isDraft], got.lines.join('\n'))
      // Nothing more is merged after a merge, or where one may still go through.
      const last = /^merged|as far as is known/.test(of(got.lines, 7)) || told.source.includes('but not as judged')
      if (last) assert.ok(!here.writes.includes('merge 8'), got.lines.join('\n'))
      assert.equal(got.status, /^merged/.test(of(got.lines, 7)) ? 0 : 1)
    })

  test('what changed after the comment or the mark stops the merge, and what the program marked is a draft again, unless it is closed', async (t) => {
    const changes: [string, object, RegExp, string?][] = [
      ['base', { baseRefName: 'main' }, /^wait: not merged: the pull request goes into main, not dev$/],
      ['head', { headRefOid: OTHER }, /^wait: not merged: the head is now b{40}$/],
      ['closed', { state: 'CLOSED' }, /^wait: not merged: the pull request is closed/, 'CLOSED'],
      ['merged', { state: 'MERGED' }, /^merged: it was merged already$/, 'MERGED'],
      ['merged into another base', { state: 'MERGED', baseRefName: 'main' }, /^wait: merged, but not as judged: it was merged already, into main$/, 'MERGED'],
    ]
    await check(
      t,
      changes.flatMap(([name, change, told, state]): Case[] => [
        [`${name} after the comment`, { pull: { on: { comment: change } } }, told, ['comment'], true, state],
        [`${name} after the mark`, { pull: { on: { ready: change } } }, told, ['comment', 'ready', ...(state ? [] : ['undo'])], !state, state],
      ]),
    )
  })

  test('`dev` that is no longer green after the comment or the mark stops the merge, and a read that failed there leaves no draft ready', async (t) => {
    const queued = { dev: run('queued') }
    const red = /^wait: not merged: `check` on dev is queued$/
    await check(t, [
      ['dev after the comment', { state: { after: { comment: queued } } }, red, ['comment'], true],
      ['dev after the mark', { state: { after: { ready: queued } } }, red, ['comment', 'ready', 'undo'], true],
      ['dev of a ready one', { pull: { isDraft: false }, state: { after: { comment: queued } } }, red, ['comment'], false],
      ['a read after the comment', { state: { after: { comment: { blind: 1 } } } }, /^wait: not merged: gh pr view failed: no view$/, ['comment'], true],
      [
        'a read after the mark',
        { state: { after: { ready: { blind: 1 } } } },
        /^wait: not merged: gh pr view failed: no view$/,
        ['comment', 'ready', 'undo'],
        true,
      ],
      ['two reads after it', { state: { after: { ready: { blind: 2 } } } }, /^wait: not merged, as far as is known: /, ['comment', 'ready', 'undo'], true],
      ['no read after it', { state: { after: { ready: { blind: 99 } } } }, /^wait: not merged.*; it is still ready: .*no view$/, ['comment', 'ready'], false],
    ])
  })

  test('a merge that GitHub clearly refused is told so and its draft is a draft again; what may still go through is not undone, and nothing more is merged', async (t) => {
    const fails = (error: string, change?: object) => ({ state: { fail: { merge: error } }, ...(change && { pull: { failing: { merge: change } } }) })
    const [refused, unknown] = [
      /^wait: not merged: /,
      /^wait: not merged, as far as is known: .*may still be merged; `gh pr ready` was sent and is not undone$/,
    ]
    await check(t, [
      ['502', fails('HTTP 502: 502 Bad Gateway'), unknown, all, false],
      ['merges nothing', { state: { queued: true } }, unknown, all, false],
      ['base modified', fails('GraphQL: Base branch was modified. Review and try the merge again.'), refused, [...all, 'undo'], true],
      ['conflict', fails('X Pull request #7 is not mergeable: the merge commit cannot be cleanly created.'), refused, [...all, 'undo'], true],
      ['policy', fails('X Pull request #7 is not mergeable: the base branch policy prohibits the merge.'), refused, [...all, 'undo'], true],
      // One that is closed, or that someone else made a draft, needs no undo.
      ['a draft', fails('GraphQL: Pull Request is still a draft', { isDraft: true }), refused, all, true],
      ['closed', fails('HTTP 502: 502 Bad Gateway', { state: 'CLOSED' }), refused, all, false, 'CLOSED'],
      ['the head moves', { pull: { before: { merge: { headRefOid: OTHER } } } }, /^wait: not merged: .*the head is now b{40}$/, [...all, 'undo'], true],
      [
        'merged at another head',
        { pull: { before: { merge: { state: 'MERGED', headRefOid: OTHER } } } },
        /^wait: merged, but not as judged: .*the head is now b{40}$/,
        all,
        false,
        'MERGED',
      ],
      [
        'merged into another base',
        { pull: { before: { merge: { baseRefName: 'main' } } } },
        /^wait: merged, but not as judged: it was merged into main, not dev$/,
        all,
        false,
        'MERGED',
      ],
    ])
  })

  test('one that is ready, or that someone else marks ready meanwhile or anew, stays ready when its merge is refused', async (t) => {
    const refused = { headRefOid: OTHER }
    const unread = { fail: { marks: 'no events' } }
    const anew = { pull: { marks: 1, before: { merge: { ...refused, marks: 3 } } } }
    await check(t, [
      ['ready', { pull: { isDraft: false, before: { merge: refused } } }, /^wait: not merged: /, ['comment', 'merge'], false],
      ['marked meanwhile', { pull: { before: { ready: { isDraft: false }, merge: refused } } }, /^wait: not merged: /, all, false],
      ['marked anew', anew, /^wait: not merged: .*; someone marked it ready anew, so it stays ready$/, all, false],
      // Without that read the mark is the program's own, as is one after an earlier mark.
      ['anew, first count unread', { ...anew, state: { ...unread, after: { ready: { fail: {} } } } }, /^wait: not merged: .*b{40}$/, [...all, 'undo'], true],
      ['anew, second count unread', { ...anew, state: { after: { ready: unread } } }, /^wait: not merged: .*b{40}$/, [...all, 'undo'], true],
      ['marked once before', { pull: { marks: 1, before: { merge: refused } } }, /^wait: not merged: .*the head is now b{40}$/, [...all, 'undo'], true],
    ])
  })

  test('a draft that cannot be made one again is told as still ready, unless only the reply was lost or someone else merged', async (t) => {
    const before = { merge: { headRefOid: OTHER } }
    const writes = [...all, 'undo']
    await check(t, [
      ['fails', { pull: { before }, state: { fail: { undo: 'no undo' } } }, /^wait: not merged: .*; it is still ready: .*no undo$/, writes, false],
      ['only the reply is lost', { pull: { before }, state: { lost: 'undo' } }, /^wait: not merged: .*the head is now b{40}$/, writes, true],
      [
        'merged by someone else',
        { pull: { before, failing: { undo: { state: 'MERGED' } } }, state: { fail: { undo: 'no undo' } } },
        /^wait: merged, but not as judged: it was merged already, at the head b{40}, not /,
        writes,
        false,
        'MERGED',
      ],
    ])
  })

  test('a lost reply is read from GitHub and nothing is sent twice; a mark or a comment that failed stops the merge, with that said', async (t) => {
    const unseen = /^wait: not merged: the comment was not seen to be written, so no merge was sent: gh pr comment failed: no comment$/
    const older = { comments: [{ body: 'Another comment.', viewerDidAuthor: true, authorAssociation: 'OWNER' }] }
    await check(t, [
      ...['comment', 'ready', 'merge'].map((lost): Case => [`${lost} lost`, { state: { lost } }, /^merged: /, all, false, 'MERGED']),
      [
        'ready lost, then refused',
        { pull: { before: { merge: { headRefOid: OTHER } } }, state: { lost: 'ready' } },
        /^wait: not merged: /,
        [...all, 'undo'],
        true,
      ],
      ['ready fails', { state: { fail: { ready: 'no mark' } } }, /^wait: not merged: gh pr ready failed: no mark$/, ['comment', 'ready'], true],
      ['the comment fails', { pull: older, state: { fail: { comment: 'no comment' } } }, unseen, ['comment'], true],
      [
        'not known whether it was written',
        { state: { lost: 'comment', fail: { written: 'no read' } } },
        /^wait: not merged: whether the comment was written is not known, so no merge was sent: .*the answer was lost; .*no read$/,
        ['comment'],
        true,
      ],
      ['the comment of a ready one fails', { pull: { isDraft: false }, state: { fail: { comment: 'no comment' } } }, unseen, ['comment'], false],
      [
        'merged by someone else as the reply of the comment is lost',
        { pull: { on: { comment: { state: 'MERGED' } } }, state: { lost: 'comment', fail: { written: 'no read' } } },
        /^merged: it was merged already; whether the comment was written is not known, .*the answer was lost; .*no read$/,
        ['comment'],
        true,
        'MERGED',
      ],
      [
        'merged by someone else as the comment fails',
        { pull: { failing: { comment: { state: 'MERGED' } } }, state: { fail: { comment: 'no comment' } } },
        /^merged: it was merged already; the comment was not seen to be written, so no merge was sent: .*no comment$/,
        ['comment'],
        true,
        'MERGED',
      ],
    ])
  })

  test('after a merge call the pull request is read three times with a pause between: the first good read tells, and without one it is not known', async (t) => {
    await rows(
      [
        ['never read', { unread: 9 }, /^wait: not merged, as far as is known: the merge was sent; and what became of it cannot be read: .*could not reach/, 3],
        ['its reply lost, never read', { lost: 'merge', unread: 9 }, /^wait: not merged, as far as is known: .*the answer was lost; .*could not reach/, 3],
        ['one failed read', { unread: 1 }, /^merged: /, 1],
        ['its reply lost, one failed read', { lost: 'merge', unread: 1 }, /^merged: /, 1],
      ] as const,
      async ([, state, told, count]) => {
        const here = site(t, { 7: { ...merges, ...draft(7) } }, { works: [opener(7)], ...state })
        assert.match(of((await here.act()).lines, 7), told)
        assert.deepEqual(here.writes, ['comment 7', 'ready 7', 'merge 7'])
        assert.equal(here.unread.length, count)
        assert.ok(
          here.unread.slice(1).every((read, at) => read - here.unread[at]! >= 900),
          `${here.unread}`,
        )
      },
    )
  })
})

describe('what the program starts', LINUX, () => {
  test('a call that never answers is ended and named, and only after a merge call is the outcome not known', async (t) => {
    const cases: [string, RegExp, string[]][] = [
      ['dev', /^wait: the read of `check` on dev did not answer within 3 s; /, []],
      ['view', /^wait: not judged: gh pr view did not answer within 3 s$/, []],
      ['comment', /^wait: not merged: the comment was not seen to be written, .*gh pr comment did not answer within 3 s$/, ['comment 7']],
      ['ready', /^wait: not merged: gh pr ready did not answer within 3 s$/, ['comment 7', 'ready 7']],
      ['merge', /^wait: not merged, as far as is known: gh pr merge did not answer within 3 s; /, ['comment 7', 'ready 7', 'merge 7']],
    ]
    await rows(cases, async ([hang, told, writes]) => {
      const here = site(t, { 7: { ...merges, ...draft(7) } }, { works: [opener(7)], hang })
      const got = await here.act({ limits: { gh: 3 } })
      assert.match(of(got.lines, 7), told)
      assert.deepEqual([got.status, here.writes], [1, writes])
      await until(() => here.pids.every((pid) => !lives(pid)), `still running: ${here.pids}`)
    })
  })

  test('the whole answer of a gate is read, also when the program was held up for longer than the wait after its exit', async (t) => {
    // More than one read of a pipe takes, 64 KiB, and less than a pipe holds: the gate ends without a read.
    // Only its last line says that it is no `merge`.
    const reasons = [...Array.from({ length: 1500 }, (_, at) => `met: ${at} ${'x'.repeat(60)}`), 'ask: the operator decides']
    const here = site(t, { 7: { gate: { answer: 'merge', reasons } } })
    // The loop reads what a program said before it tells of an exit. Another program that has ended makes it tell of the
    // exit of the gate first: the gate goes on only in the read of that program, which waits until the gate has ended.
    // The stand-in `gh` needs the test's process, which is not held.
    const more = preload(`import { ChildProcess, spawn as start } from 'node:child_process'
import { readFileSync } from 'node:fs'
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const ended = (what, pid) => {
  for (const from = performance.now(); !readFileSync('/proc/' + pid + '/stat', 'utf8').includes(') Z '); pause(10))
    if (performance.now() - from > 30000) throw new Error(what + ' did not end in 30 s')
}
const spawn = ChildProcess.prototype.spawn
ChildProcess.prototype.spawn = function (options) {
  if (!options.args.join(' ').includes('gate.mjs')) return spawn.call(this, options)
  const other = start('/bin/echo', ['x'])
  ended('the other program', other.pid)
  const failed = spawn.call(this, options)
  this.kill('SIGSTOP')
  other.stdout.once('data', () => {
    this.kill('SIGCONT')
    ended('the gate', this.pid)
  })
  this.once('exit', () => process.nextTick(pause, 1500))
  return failed
}`)
    const got = await here.act({ more })
    assert.match(of(got.lines, 7), /^wait: not judged: the gate answers merge with reasons that do not say so$/)
    assert.deepEqual(here.writes, [])
  })

  test('without a lock nothing is written: one that cannot be made, a system that has none, and a stop while it is waited for', async (t) => {
    const spent = `import { Server } from 'node:net'
Server.prototype.listen = function () { process.nextTick(() => this.emit('error', Object.assign(new Error('listen EMFILE'), { code: 'EMFILE' }))); return this }`
    const [first, second] = [site(t, { 7: merges }), site(t, { 7: merges })]
    const [none, mac] = await Promise.all([
      first.act({ entry: BIN, more: preload(spent) }),
      second.act({ entry: BIN, more: preload("Object.defineProperty(process, 'platform', { value: 'darwin' })") }),
    ])
    assert.match(none.err, /^merge: listen EMFILE$/m)
    assert.match(mac.err, /^merge: merging needs Linux; this is darwin$/m)
    const here = site(t, { 7: { gate: { ...merges.gate, hold: true } } })
    const holder = here.act()
    await until(() => here.gates.length === 1, 'the first run holds the lock')
    const waiter = await here.act({ started: (child) => void until(() => here.waits().length > 0, 'the second run waits').then(() => child.kill('SIGTERM')) })
    assert.match(waiter.lines.at(-1)!, /^stopped by SIGTERM, during the wait for the lock of the merges;/)
    here.release()
    await holder
    assert.deepEqual([none.status, mac.status, waiter.status, first.writes, second.writes, here.writes], [1, 1, 1, [], [], ['comment 7', 'merge 7']])
  })
})
