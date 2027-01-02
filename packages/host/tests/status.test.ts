/** What `status` makes of more than a test can carry through a Host: the Works are records folded as the Host folds them. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { operations } from '@system/api'
import { fold, recordSchema } from '../../work/src/record.ts'
import { updateState, writeState } from '../../work/tests/fixtures/ghstate.ts'
import { approvedLists, asking, listWrites } from '../src/items.ts'
import { status, todoList, type Sources } from '../src/status.ts'
import type { Tasks } from '../src/tasks.ts'
import { listed, memoryTasks } from './fixtures/tasks.ts'

const HOUR = 3_600_000
const commit = 'c'.repeat(40)
const now = Date.now()
const at = (ago: number) => new Date(now - ago).toISOString()
type Work = ReturnType<Sources['work']['facts']>['works'][number]

/** Work `n` ended `ago` milliseconds ago, or runs; `later` are events after its end. */
function record(
  n: number,
  end?: { status: 'succeeded' | 'failed' | 'cancelled'; reason?: string },
  { ago = n * 60_000, title = 'A title', admitted = {}, later = [] }: { ago?: number; title?: string; admitted?: object; later?: object[] } = {},
): Work {
  const parsed = recordSchema.parse({
    id: `w-${String(n).padStart(16, '0')}`,
    events: [
      {
        type: 'admitted',
        at: at(ago + HOUR),
        key: `k${n}`,
        request: 'r',
        task: 't',
        workflow: { id: 'brainstorm', version: 1, steps: [{ id: 'idea', kind: 'worker', capability: 'x', produces: 'text' }] },
        ...admitted,
      },
      ...(end ? [{ type: 'terminal', at: at(ago), ...end }] : []),
      ...later,
    ],
  })
  return { view: fold(parsed).view, events: parsed.events, publishing: false, title: async () => title }
}

function sourcesOf(t: TestContext, works: Work[], over: Partial<Sources['work']> = {}): Sources {
  // The Host knows its release by the real path, and /var is a symlink on macOS.
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'system-status-')))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return {
    home,
    root: join(home, 'releases', commit),
    readiness: { ready: true, rows: [] },
    sandbox: {},
    settings: { pendingRestart: [] },
    schedules: [],
    work: {
      facts: () => ({ works, accounts: [], projects: [] }),
      show: (id) => works.find(({ view }) => view.id === id)?.view,
      workers: () => [],
      capacity: () => ({ slots: 3, unconfirmed: [] }),
      ...over,
    },
    tasks: memoryTasks(),
  }
}
/** A repository at `path` whose `origin` is `repository` on GitHub. */
function repositoryAt(path: string, repository: string): string {
  assert.equal(spawnSync('git', ['init', '--quiet', path]).status, 0)
  assert.equal(spawnSync('git', ['-C', path, 'remote', 'add', 'origin', `https://github.com/${repository}.git`]).status, 0)
  return path
}
/** The stand-in for `gh` answers with `state` until the test ends; its state file is returned. */
function githubOf(t: TestContext, home: string, state: object): string {
  mkdirSync(join(home, 'bin'))
  symlinkSync(resolve(import.meta.dirname, '../../work/tests/fixtures/gh.mjs'), join(home, 'bin', 'gh'))
  const github = join(home, 'github.json')
  writeState(github, { calls: [], ...state })
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
    delete process.env.FAKE_GH_STATE
  })
  process.env.PATH = `${join(home, 'bin')}:${path}`
  process.env.FAKE_GH_STATE = github
  return github
}
const todo = ({ tasks }: Sources, project: string, text: string) => listed(tasks as Tasks, project, text)
const answerOf = async (sources: Sources, hours = 24) => operations.status.result.parse(await status(sources, hours))
const todoOf = async (sources: Sources, params: object = {}) =>
  operations['todo.list'].result.parse(await todoList(sources, operations['todo.list'].params.parse({ project: 'repo', ...params })))

test('a list that is cut says how many it left out, and leaves out neither the newest Work nor an Account that needs attention', async (t) => {
  const ended = Array.from({ length: 12 }, (_, n) => record(n, { status: 'succeeded' }))
  const refs = Array.from({ length: 17 }, (_, n) => `codex/${n + 1}`)
  const sources: Sources = {
    ...sourcesOf(t, ended, {
      facts: () => ({
        works: ended,
        accounts: refs.map((ref, n) => ({
          ref,
          login: `/login/${ref}`,
          ...(n === 0 ? { signedOutAt: at(HOUR) } : n === 15 ? { noReadingSince: at(HOUR) } : {}),
        })),
        projects: [],
      }),
      // One was asked and gave no reading. The last one is over, with a window that has reset since it was read.
      workers: () =>
        refs.map((ref, n) => ({
          ref,
          runtime: 'codex',
          capabilities: [],
          state: n === 15 ? ('blind' as const) : n === 16 ? ('over' as const) : ('headroom' as const),
          ...(n === 16
            ? {
                quota: {
                  observedAt: at(0),
                  windows: { five_hour: { percentUsed: 90, resetsAt: at(-HOUR) }, seven_day: { percentUsed: 99, resetsAt: at(HOUR) } },
                },
              }
            : {}),
        })),
    }),
    sandbox: { codex: 'unknown' },
    settings: { pendingRestart: Array.from({ length: 11 }, (_, n) => `row-${n}`), reason: 'cordis.patch.yml: settings refused: a typo' },
    schedules: [
      { name: 'fine', nextAt: at(-HOUR) },
      { name: 'late', nextAt: at(-HOUR), trouble: [{ kind: 'missed', since: at(HOUR), message: 'm' }] },
    ],
  }
  const answer = await answerOf(sources)
  const shown = (list: { items: unknown[]; omitted: number }) => [list.items.length, list.omitted]
  assert.deepEqual([answer.ended.latest, answer.accounts, answer.host.settings.pendingRestart].map(shown), [
    [10, 2],
    [15, 2],
    [10, 1],
  ])
  assert.equal(answer.ended.latest.items[0]!.id, ended[0]!.view.id, 'the newest first')
  assert.deepEqual(answer.accounts.items.slice(1, 3), [
    { account: 'codex/16', state: 'blind', noReadingSince: at(HOUR), used: {} },
    { account: 'codex/17', state: 'over', used: { five_hour: 90 } },
  ])
  assert.deepEqual(
    answer.operator.signedOut.items.map(({ account }) => account),
    ['codex/1'],
  )
  assert.deepEqual([answer.schedules.total, answer.schedules.troubled.items.map(({ name }) => name)], [2, ['late']])
  assert.equal(answer.operator.settings, sources.settings.reason)
  assert.deepEqual(
    [answer.host.release, answer.host.servingSince, answer.host.sandbox],
    [commit, new Date(performance.timeOrigin).toISOString(), sources.sandbox],
  )
})

test('a publication that failed or goes on is not read as fine, failures that differ in numbers, in Artifact IDs or in the Workers left are one group, and no text shows an email', async (t) => {
  const failedPost = { type: 'published', at: at(0), outcome: 'failed', reason: 'gh said ops@example.com is signed out' }
  const failed = (reason: string) => ({ status: 'failed' as const, reason })
  const none = (list: string) => failed(`no Worker is left for x: ${list}; the pool ideas needs 2`)
  const done = { status: 'succeeded' as const }
  const publishing = { ...record(8, done), publishing: true }
  const works = [
    record(1, done, { title: 'Ask ops@example.com', later: [failedPost] }),
    // It was published, and the last try to publish it again failed, a day after it ended.
    record(2, done, { ago: 25 * HOUR, later: [{ ...published(7), at: at(25 * HOUR) }, failedPost] }),
    record(3, done, { later: [failedPost, published(7)] }),
    record(4, none('codex/1 (failed)')),
    record(5, none('codex/1 (out of quota), codex/2 (signed out)')),
    record(6, failed(`step 2 found 46; its output: sha256:${'a'.repeat(64)}`)),
    record(7, failed(`step 2 found 1; its output: sha256:${'b'.repeat(64)}`)),
    publishing,
    record(9, failed('long ago'), { ago: 25 * HOUR }),
    record(10, { status: 'cancelled', reason: 'a client cancelled the Work' }),
    // The first Work of a list item with the ID `schedule`, and the Work of a Firing.
    record(12, done, { admitted: { key: 'schedule/1' } }),
    record(13, done, { admitted: { key: 'schedule/watch/1' } }),
  ]
  const id = (n: number) => record(n).view.id
  const sources = sourcesOf(t, works)
  const { ended, running } = await answerOf(sources)
  assert.deepEqual(ended.submitted, { succeeded: 2, failed: 4, notPublished: 2, cancelled: 1 }, 'a Work that ended before the period is not counted')
  assert.deepEqual(ended.schedules, { succeeded: 1, failed: 0, notPublished: 0, cancelled: 0 })
  assert.equal((await answerOf(sources, 48)).ended.submitted.failed, 5)
  // The time of a group is that of its newest one; a publication counts from its failed attempt, not from the end of the Work.
  assert.deepEqual(
    ended.failures.items.map(({ class: kind, reason, works, lastAt }) => [kind, reason, works.items, lastAt]),
    [
      ['not-published', 'gh said [email] is signed out', [id(1), id(2)], at(0)],
      ['no-worker', 'no Worker is left for x: <Workers>; the pool ideas needs 2', [id(4), id(5)], at(4 * 60_000)],
      ['no-worker', 'step 2 found <number>; its output: <artifact>', [id(6), id(7)], at(6 * 60_000)],
    ],
  )
  assert.deepEqual(
    ended.latest.items.map(({ id, title, status }) => [id, title, status]),
    [
      [id(1), 'Ask [email]', 'not-published'],
      [id(2), 'A title', 'not-published'],
      [id(3), 'A title', 'succeeded'],
      ...[4, 5, 6, 7].map((n) => [id(n), 'A title', 'failed']),
      [id(10), 'A title', 'cancelled'],
      [id(12), 'A title', 'succeeded'],
    ],
    'neither a Work of a Firing nor one whose result is being published',
  )
  assert.deepEqual(
    running.items.map(({ id, waiting }) => [id, waiting]),
    [[publishing.view.id, 'the git host: its result is being published']],
  )

  // The controller names a busy Account by its login: the answer names the Account.
  const busy = record(18)
  const named = sourcesOf(t, [busy], {
    facts: () => ({ works: [busy], accounts: [{ ref: 'codex/1', login: '/login/one' }], projects: [] }),
    show: () => ({ ...busy.view, waiting: 'an Account: /login/one runs 1 of 1 Attempts' }),
  })
  assert.equal((await answerOf(named)).running.items[0]!.waiting, 'an Account: codex/1 runs 1 of 1 Attempts')
})

test('the Host part says when the health check last ran, nothing without its file, and that the time is not known when the file does not tell it', async (t) => {
  const sources = sourcesOf(t, [])
  const file = join(sources.home, 'health-check.json')
  const seen = async () => (await answerOf(sources)).host
  assert.equal('healthCheck' in (await seen()), false, 'without the file the field is left out')

  // Long ago, and with a field that a later check may add: the age is not judged.
  writeFileSync(file, '{ "at": "2020-02-03T04:05:06Z", "faults": 0 }\n')
  assert.deepEqual((await seen()).healthCheck, { at: '2020-02-03T04:05:06.000Z' })
  // As `date -u -Iseconds` and Python's `isoformat` write UTC; another offset names its moment as well.
  for (const at of ['2020-02-03T04:05:06+00:00', '2020-02-03T04:05:06.000000+00:00', '2020-02-03T11:05:06+07:00']) {
    writeFileSync(file, JSON.stringify({ at }))
    assert.deepEqual((await seen()).healthCheck, { at: '2020-02-03T04:05:06.000Z' }, at)
  }

  const unknown = (why: string) => ({ unknown: `when the health check last ran is not known: health-check.json ${why}` })
  const noTime = unknown('holds no time with its zone as "at"')
  for (const text of [
    '',
    '{ "at": "2026-',
    'null',
    '[]',
    '{}',
    '{ "at": 1 }',
    '{ "at": "ops@example.com" }',
    '{ "at": "2026-02-30T00:00:00Z" }',
    '{ "at": "2026-02-03T04:05:06" }',
    '{ "at": "2026-02-03T04:05:06+99:99" }',
  ]) {
    writeFileSync(file, text)
    assert.deepEqual((await seen()).healthCheck, noTime, text)
  }
  writeFileSync(file, `{ "at": "2020-02-03T04:05:06Z" }${' '.repeat(4096)}`)
  assert.deepEqual((await seen()).healthCheck, unknown('is over 4 KiB'))

  rmSync(file)
  symlinkSync('nowhere', file)
  assert.deepEqual((await seen()).healthCheck, unknown('could not be read (ELOOP)'))
  rmSync(file)
  mkdirSync(file)
  assert.deepEqual((await seen()).healthCheck, unknown('is not a file'))
  rmSync(file, { recursive: true })
  // Opening a named pipe to read it would wait for a writer, and the Host with it.
  assert.equal(spawnSync('mkfifo', [file]).status, 0)
  assert.deepEqual((await seen()).healthCheck, unknown('is not a file'))
})

/** Sources whose Project `repo` publishes to test/project; `prs` are what the git host has. */
function board(
  t: TestContext,
  works: Work[],
  prs: { number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; mergedAt?: string; mergeCommit?: { oid: string }; repository?: string; headRefOid?: string }[],
  others: string[] = [],
) {
  const sources = sourcesOf(t, works)
  const path = repositoryAt(join(sources.home, 'repository'), 'test/project')
  const destination = { path, pullRequest: { remote: 'origin', base: 'dev' } }
  sources.work.facts = () => ({ works, accounts: [], projects: [{ name: 'repo', ...destination }, ...others.map((name) => ({ name, path }))] })
  const github = githubOf(t, sources.home, {
    prs: prs.map((pr) => ({ title: 'A title', url: `https://github.com/test/project/pull/${pr.number}`, isDraft: false, ...pr })),
  })
  return { sources, github }
}
/** A day that has not begun. */
const LATER = '2999-01-01'
/** When each commit of `releaseAt` was made, two days ago. */
const RELEASED = new Date(Math.floor(now / 1000) * 1000 - 48 * HOUR).toISOString()
/** The repository that the Host runs from, at `serving`: it contains `older`, and `ahead` comes after it. */
function releaseAt(root: string) {
  repositoryAt(root, 'test/project')
  const git = (...args: string[]) => {
    const env = { ...process.env, GIT_COMMITTER_DATE: RELEASED }
    const { status, stdout, stderr } = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@localhost', ...args], { encoding: 'utf8', env })
    assert.equal(status, 0, stderr)
    return stdout.trim()
  }
  const [older, serving, ahead] = ['a', 'b', 'c'].map((message) => {
    git('commit', '--quiet', '--allow-empty', '-m', message)
    return git('rev-parse', 'HEAD')
  }) as [string, string, string]
  git('checkout', '--quiet', serving)
  return { git, older, serving, ahead }
}
const listOf = (answer: Awaited<ReturnType<typeof answerOf>>, project = 'repo') => answer.todo.items.find((one) => one.project === project)!
const published = (number: number) => ({
  type: 'published',
  at: at(0),
  outcome: 'opened',
  number,
  url: `https://github.com/test/project/pull/${number}`,
  repository: 'test/project',
})
const change = {
  workflow: { id: 'development', version: 1, steps: [{ id: 'implement', kind: 'worker', capability: 'x' }] },
  repository: '/r',
  base: { repository: '/r', commit, tree: commit },
  check: { name: 'c', run: 'c', timeoutSeconds: 1 },
  project: 'repo',
}

test('the state of each item follows from its Works, its pull requests and the list, the first that fits; without the git host only the items that need it are unknown', async (t) => {
  const works = [
    record(1),
    record(2, { status: 'succeeded' }),
    record(3, { status: 'failed', reason: 'x' }),
    record(4, { status: 'succeeded' }, { admitted: change, later: [published(1)] }),
    { ...record(5, { status: 'succeeded' }), publishing: true },
    // The post of a stored research Work is a comment on a pull request that is not the Work's.
    record(6, { status: 'succeeded' }, { later: [published(3)] }),
    // A review that ended after the failed Work it read.
    record(
      7,
      { status: 'succeeded' },
      {
        ago: 2.5 * 60_000,
        admitted: {
          review: {
            work: record(3).view.id,
            number: 7,
            url: 'u',
            repository: 'test/project',
            head: change.base,
            mergeBase: commit,
            evidence: 'e',
            writers: [],
          },
        },
      },
    ),
    record(8, { status: 'failed', reason: 'x' }, { ago: 1.5 * HOUR }),
    record(9, { status: 'succeeded' }, { ago: 3 * HOUR, admitted: change, later: [{ type: 'published', at: at(0), outcome: 'failed', reason: 'x' }] }),
    record(10, { status: 'cancelled', reason: 'x' }),
    record(11, { status: 'succeeded' }, { admitted: change, later: [{ ...published(2), repository: 'test/other' }] }),
    record(12, { status: 'succeeded' }, { admitted: { project: 'repo', item: 'elsewhere' } }),
  ]
  const id = (n: number) => works[n - 1]!.view.id
  const merged = { state: 'MERGED' as const, mergedAt: '2026-12-01T00:00:00Z' }
  /** So many and so long that the end of a reason that names them is cut. */
  const lost = Array.from({ length: 13 }, (_, n) => `w-${'f'.repeat(14)}${n + 10}`)
  const big = Array.from({ length: 13 }, (_, n) => 2_000_000_000 + n)
  const { sources, github } = board(t, works, [
    { number: 1, ...merged, mergedAt: at(HOUR) },
    { number: 2, ...merged, mergedAt: at(2 * HOUR) },
    { number: 3, state: 'OPEN' },
    ...[4, 5, 6, 7, 9].map((number) => ({ number, state: 'CLOSED' as const })),
    { number: 8, ...merged, mergedAt: at(HOUR) },
    ...big.map((number) => ({ number, ...merged })),
    { number: 2, state: 'CLOSED', repository: 'test/other' },
  ])
  updateState(github, (state) => {
    state.repositories = ['test/other']
  })
  const facts = sources.work.facts()
  const other = { name: 'other', path: repositoryAt(join(sources.home, 'other'), 'test/other'), pullRequest: { remote: 'origin', base: 'dev' } }
  sources.work.facts = () => ({ ...facts, projects: [...facts.projects, other] })
  const today = at(0).slice(0, 10)
  const long = 'By hand '.repeat(40).trim()
  const nothing = 'succeeded without a pull request; nothing further is linked'
  const { older, serving, ahead } = releaseAt(sources.root)
  const notYet = `the release ${ahead.slice(0, 12)} does not serve`
  const rows: [id: string, fields: string, state: string, because: string, unknown?: string][] = [
    [
      'done-first',
      `done: ${today}, waits_until: ${LATER}, works: [${id(3)}], pulls: [4]`,
      'done',
      `done on ${today}, says the list; its last Work ${id(3)} failed`,
      `its last Work ${id(3)} failed; ERROR; else waiting: the day ${LATER}`,
    ],
    ['done-and-runs', `done: ${today}, works: [${id(1)}]`, 'in progress', `${id(1)} runs; the list says done on ${today}`],
    ['done-and-open', `done: 2026-01-01, pulls: [3]`, 'in progress', '#3 is open; the list says done on 2026-01-01', 'ERROR'],
    [
      'all-merged',
      `works: [${id(4)}], pulls: [2], waits_until: ${LATER}, doing: By hand`,
      'done',
      `#2, #1 are merged, the last on ${at(HOUR).slice(0, 10)}`,
      `ERROR; else waiting: the day ${LATER}`,
    ],
    [
      'failed-before',
      `works: [${id(8)}, w-ffffffffffffffff], pulls: [1]`,
      'done',
      `#1 is merged, the last on ${at(HOUR).slice(0, 10)}; the Host holds no Work w-ffffffffffffffff`,
      `its last Work ${id(8)} failed; the Host holds no Work w-ffffffffffffffff; ERROR`,
    ],
    ['failed-after', `works: [${id(3)}], pulls: [1]`, 'to do', `its last Work ${id(3)} failed; #1 is merged`, `its last Work ${id(3)} failed; ERROR`],
    [
      'unpublished-after',
      `works: [${id(9)}], pulls: [1]`,
      'to do',
      `the result of its last Work ${id(9)} was not published; #1 is merged`,
      `the result of its last Work ${id(9)} was not published; ERROR`,
    ],
    ['one-unread', 'pulls: [1, 99]', 'unknown', 'test/project has no pull request #99', 'ERROR'],
    ['merged-and-runs', `works: [${id(1)}], pulls: [1]`, 'in progress', `${id(1)} runs`],
    [
      'waits-and-runs',
      `waits_until: ${LATER}, works: [${id(1)}], doing: By hand`,
      'in progress',
      `${id(1)} runs; By hand; the list says it waits for: the day ${LATER}`,
    ],
    [
      'waits-open',
      `waits_until: ${LATER}, pulls: [3]`,
      'in progress',
      `#3 is open; the list says it waits for: the day ${LATER}`,
      `ERROR; else waiting: the day ${LATER}`,
    ],
    ['waits-after', `waits_until: ${LATER}, works: [${id(3)}]`, 'waiting', `its last Work ${id(3)} failed; it waits for the day ${LATER}`],
    ['more-waits', `waits_until: ${LATER}, more: true, pulls: [1]`, 'waiting', `it waits for the day ${LATER}`],
    ['runs', `works: [${id(1)}, ${id(3)}]`, 'in progress', `${id(1)} runs`],
    ['publishes', `works: [${id(5)}]`, 'in progress', `${id(5)} runs`],
    ['is-open', 'pulls: [1, 3]', 'in progress', '#3 is open', 'ERROR'],
    [
      'open-and-failed',
      `works: [${id(3)}], pulls: [3], doing: ${long}`,
      'in progress',
      `its last Work ${id(3)} failed; #3 is open; ${long}`.slice(0, 217) + '…',
      `its last Work ${id(3)} failed; ERROR`,
    ],
    ['by-hand', 'doing: By hand', 'in progress', 'By hand'],
    ['no-pull-request', `works: [${id(3)}, ${id(2)}]`, 'in progress', `${id(2)} ${nothing}`],
    ['round', `works: [${id(6)}]`, 'done', `${id(6)} succeeded on ${at(6 * 60_000).slice(0, 10)} and changes no repository`],
    ['more', 'more: true, pulls: [1]', 'in progress', '#1 is merged; nothing further is linked', 'ERROR'],
    ['failed', `works: [${id(3)}]`, 'to do', `its last Work ${id(3)} failed`],
    ['cancelled', `works: [${id(10)}]`, 'to do', `its last Work ${id(10)} was cancelled`],
    ['closed', 'pulls: [1, 4]', 'to do', '#1 is merged; #4 is closed', 'ERROR'],
    // A merged one with a higher number, of the same repository, replaces a closed one, and no other.
    ['replaced', 'pulls: [4, 8]', 'done', `#8 is merged, the last on ${at(HOUR).slice(0, 10)}`, 'ERROR'],
    ['replaced-and-closed', 'pulls: [4, 8, 9]', 'to do', '#8 is merged; #4, #9 are closed', 'ERROR'],
    ['closed-elsewhere', `works: [${id(11)}], pulls: [8]`, 'to do', '#8 is merged; test/other#2 is closed', 'ERROR'],
    ['replaced-and-more', 'pulls: [4, 8], more: true', 'in progress', '#8 is merged; nothing further is linked', 'ERROR'],
    ['replaced-and-waits', `pulls: [4, 8], waits_until: ${LATER}`, 'waiting', `it waits for the day ${LATER}`, `ERROR; else waiting: the day ${LATER}`],
    ['replaced-and-doing', 'pulls: [4, 8], doing: By hand', 'in progress', 'By hand', 'ERROR'],
    [
      'replaced-and-unread',
      `works: [${id(2)}], pulls: [4, 8, 99]`,
      'in progress',
      `${id(2)} succeeded without a pull request; test/project has no pull request #99`,
      'ERROR',
    ],
    ['replaced-and-done', `done: ${today}, pulls: [4, 8]`, 'done', `done on ${today}, says the list`, 'ERROR'],
    ['many', 'pulls: [4, 5, 6, 7]', 'to do', '#4, #5, #6 and 1 more are closed', 'ERROR'],
    ['nothing', 'note: No Work yet', 'to do', 'nothing is linked'],
    ['mistyped', `works: [w-ffffffffffffffff]`, 'to do', 'the Host holds no Work w-ffffffffffffffff'],
    [
      'no-such',
      'pulls: [99], works: [w-ffffffffffffffff]',
      'unknown',
      'the Host holds no Work w-ffffffffffffffff; test/project has no pull request #99',
      'the Host holds no Work w-ffffffffffffffff; ERROR',
    ],
    ['done-anyway', `done: ${today}, pulls: [1]`, 'done', `done on ${today}, says the list`, 'ERROR'],
    ['done-and-more', `done: ${today}, more: true, pulls: [1]`, 'done', `done on ${today}, says the list`, 'ERROR'],
    [
      'done-and-failed',
      `done: ${today}, works: [${id(3)}], pulls: [1]`,
      'done',
      `done on ${today}, says the list; its last Work ${id(3)} failed`,
      `its last Work ${id(3)} failed; ERROR`,
    ],
    ['merged-review', `works: [${id(7)}], pulls: [1]`, 'done', `#1 is merged, the last on ${at(HOUR).slice(0, 10)}`, 'ERROR'],
    ['doing-and-no-pull-request', `works: [${id(2)}], doing: By hand`, 'in progress', 'By hand'],
    ['doing-and-more', 'more: true, pulls: [1], doing: By hand', 'in progress', 'By hand'],
    // An answer alone is done; one of these is not, or is not alone.
    ['review', `works: [${id(7)}]`, 'in progress', `${id(7)} ${nothing}`],
    ['answer-and-more', `works: [${id(2)}], more: true`, 'in progress', `${id(2)} ${nothing}`],
    ['answer-after-change', `works: [${id(9)}, ${id(2)}]`, 'in progress', `${id(2)} ${nothing}`],
    ['answer-and-not-held', `works: [${id(2)}, w-ffffffffffffffff]`, 'in progress', `the Host holds no Work w-ffffffffffffffff; ${id(2)} ${nothing}`],
    ['answer-and-merged', `works: [${id(2)}], pulls: [1]`, 'done', `#1 is merged, the last on ${at(HOUR).slice(0, 10)}`, 'ERROR'],
    ['answer-and-closed', `works: [${id(2)}], pulls: [4]`, 'in progress', `${id(2)} ${nothing}`, 'ERROR'],
    // Both waits must have ended.
    ['first', 'note: Not begun', 'to do', 'nothing is linked'],
    ['finished', `done: ${today}`, 'done', `done on ${today}, says the list`],
    ['waits-item', 'waits_for: first', 'waiting', 'it waits for the item first'],
    ['waits-two', `waits_for: first, waits_until: ${LATER}`, 'waiting', `it waits for the item first and the day ${LATER}`],
    ['waits-item-yet', 'waits_for: first, waits_until: 2026-01-01', 'waiting', 'it waits for the item first'],
    ['waits-day-yet', `waits_for: finished, waits_until: ${LATER}`, 'waiting', `it waits for the day ${LATER}`],
    ['waited', 'waits_for: finished, waits_until: 2026-01-01', 'to do', 'nothing is linked'],
    ['waited-and-answered', `waits_for: finished, works: [${id(6)}]`, 'done', `${id(6)} succeeded on ${at(6 * 60_000).slice(0, 10)} and changes no repository`],
    // The release that serves decides, whatever else is linked.
    ['release-serves', `release: ${serving}, more: true, pulls: [4]`, 'done', `the release that serves contains ${serving.slice(0, 12)}`],
    [
      'release-serves-and-runs',
      `release: ${older}, works: [${id(1)}], waits_for: first`,
      'done',
      `the release that serves contains ${older.slice(0, 12)}; ${id(1)} runs`,
    ],
    ['release-merged', `release: ${ahead}, works: [${id(4)}], pulls: [2]`, 'in progress', `#2, #1 are merged; ${notYet}`, `ERROR; ${notYet}`],
    ['release-answered', `release: ${ahead}, works: [${id(6)}]`, 'in progress', `${id(6)} succeeded without a pull request; ${notYet}`],
    ['release-said-done', `release: ${ahead}, done: ${today}`, 'to do', `${notYet}; the list says done on ${today}`],
    ['release-runs', `release: ${ahead}, done: ${today}, works: [${id(1)}]`, 'in progress', `${id(1)} runs; ${notYet}; the list says done on ${today}`],
    ['release-waits', `release: ${ahead}, waits_for: first`, 'waiting', `${notYet}; it waits for the item first`],
    ['waits-release', 'waits_for: release-merged', 'waiting', 'it waits for the item release-merged'],
    // The last Work stopped after something was merged, and more is to come.
    [
      'stop-unpublished',
      `works: [${id(9)}], more: true, pulls: [1, 2]`,
      'in progress',
      `the result of its last Work ${id(9)} was not published; #1, #2 are merged`,
      `the result of its last Work ${id(9)} was not published; ERROR`,
    ],
    [
      'stop-not-held',
      `works: [${id(3)}, w-ffffffffffffffff], more: true, pulls: [1]`,
      'in progress',
      `its last Work ${id(3)} failed; the Host holds no Work w-ffffffffffffffff; #1 is merged`,
      `its last Work ${id(3)} failed; the Host holds no Work w-ffffffffffffffff; ERROR`,
    ],
    [
      'stop-cancelled',
      `works: [${id(10)}], more: true, pulls: [1, 4]`,
      'in progress',
      `its last Work ${id(10)} was cancelled; #1 is merged`,
      `its last Work ${id(10)} was cancelled; ERROR`,
    ],
    [
      'stop-release',
      `works: [${id(3)}], release: ${ahead}, done: ${today}, pulls: [1]`,
      'in progress',
      `its last Work ${id(3)} failed; #1 is merged; ${notYet}; the list says done on ${today}`,
      `its last Work ${id(3)} failed; ERROR; ${notYet}; the list says done on ${today}`,
    ],
    [
      'stop-cut',
      `works: [${id(9)}, ${lost.join(', ')}], more: true, pulls: [${big.join(', ')}]`,
      'in progress',
      `the result of its last Work ${id(9)} was not published; the Host holds no Work ${lost.slice(0, 3).join(', ')} and 10 more; #${big.slice(0, 3).join(', #')} and 10 more are merged`.slice(
        0,
        217,
      ) + '…',
      `the result of its last Work ${id(9)} was not published; the Host holds no Work ${lost.slice(0, 3).join(', ')} and 10 more; ERROR`,
    ],
    // Something goes on, or may.
    ['stop-doing', `works: [${id(3)}], more: true, pulls: [1], doing: By hand`, 'in progress', `its last Work ${id(3)} failed; By hand`],
    ['stop-runs', `works: [${id(3)}, ${id(1)}], more: true, pulls: [1]`, 'in progress', `${id(1)} runs`],
    [
      'stop-open',
      `works: [${id(3)}], more: true, pulls: [1, 3]`,
      'in progress',
      `its last Work ${id(3)} failed; #3 is open`,
      `its last Work ${id(3)} failed; ERROR`,
    ],
    [
      'stop-unread',
      `works: [${id(3)}], more: true, pulls: [1, 99]`,
      'in progress',
      `its last Work ${id(3)} failed; #1 is merged; test/project has no pull request #99`,
      `its last Work ${id(3)} failed; ERROR`,
    ],
    [
      'stop-of-another',
      `works: [${id(3)}, ${id(12)}], more: true, pulls: [1]`,
      'in progress',
      `its last Work ${id(3)} failed; ${id(12)} is of another item; #1 is merged`,
      `its last Work ${id(3)} failed; ${id(12)} is of another item; ERROR`,
    ],
  ]
  /** The items that stand still: in progress, and nothing goes on. */
  const stalled = [
    ...['no-pull-request', 'more', 'replaced-and-more', 'review', 'answer-and-more', 'answer-after-change', 'answer-and-not-held', 'answer-and-closed'],
    ...['stop-unpublished', 'stop-not-held', 'stop-cancelled', 'stop-release', 'stop-cut'],
  ]
  // Works are given newest last: the last Work of an item is the one admitted last.
  works.reverse()
  const [second, third] = ['first', 'stop-unpublished'].map((first) => rows.findIndex(([id]) => id === first))
  /** In the order of the rows; six answers, since one has no room for all of them. */
  const hand = new Map<string, string>()
  const ended = new Map<string, string | undefined>()
  const still = new Set<string>()
  const seen = async () => {
    hand.clear()
    still.clear()
    const all = new Map<string, string[]>()
    for (const part of [rows.slice(0, 14), rows.slice(14, 28), rows.slice(28, 38), rows.slice(38, second), rows.slice(second, third), rows.slice(third)]) {
      await todo(
        sources,
        'repo',
        `items:\n${part.map(([id, fields]) => `  - { id: ${id}, title: The ${id} of ops@example.com, when: soon, ${fields} }\n`).join('')}`,
      )
      const items = listOf(await answerOf(sources)).list!.items
      for (const { id, title, when, state, because, stalled } of items) {
        assert.deepEqual([title, when], [`The ${id} of [email]`, 'soon'])
        if (stalled) still.add(id)
        all.set(id, [state, because])
      }
      const listed = (await todoOf(sources)).items!
      const same = (rows: typeof items) =>
        rows
          .map(({ id, title, when, state, because, stalled, released }) => ({ id, title, when, state, because, stalled, released }))
          .sort((a, b) => a.id.localeCompare(b.id))
      assert.deepEqual(same(listed), same(items), 'todo.list and status never differ')
      for (const { id, byHand, doneAt } of listed) {
        if (byHand !== undefined) hand.set(id, byHand)
        ended.set(id, doneAt)
      }
      // A result that is still being published runs, as the state of its item says.
      for (const { works } of listed.filter(({ id }) => id === 'publishes'))
        assert.deepEqual(
          works.map(({ status }) => status),
          ['running'],
        )
    }
    return rows.map(([id]) => [id, ...(all.get(id) ?? [])])
  }
  assert.deepEqual(
    await seen(),
    rows.map(([id, , state, because]) => [id, state, because]),
  )
  assert.deepEqual([...still].sort(), stalled.toSorted(), 'the items that stand still, and no other')
  assert.deepEqual(
    Object.fromEntries(hand),
    {
      'done-first': 'done',
      'done-and-more': 'done',
      'done-and-failed': 'done',
      'by-hand': 'doing',
      'replaced-and-doing': 'doing',
      'doing-and-no-pull-request': 'doing',
      finished: 'done',
    },
    'what a Work or a pull request says is not said by hand',
  )
  assert.deepEqual(
    ['round', 'all-merged', 'replaced', 'answer-and-merged', 'done-first', 'failed'].map((id) => ended.get(id)),
    [at(6 * 60_000), at(HOUR), at(HOUR), at(2 * 60_000), at(3 * 60_000), undefined],
    'an item is done when the last of its answers, merges and stops ended',
  )

  updateState(github, (state) => {
    state.mode = 'unreachable'
  })
  assert.deepEqual(
    await seen(),
    rows.map(([id, , state, because, unknown]) =>
      unknown === undefined ? [id, state, because] : [id, 'unknown', unknown.replace('ERROR', 'could not reach github.com')],
    ),
  )
  const read = new Set(rows.flatMap(([id, , , , unknown]) => (unknown === undefined ? [id] : [])))
  assert.deepEqual([...still].sort(), stalled.filter((id) => read.has(id)).sort(), 'one that is unknown is not said to stand still')
})

test('a wait ends without a write when the other item is done or removed and when the day begins here; an item that is not on the page is looked at too, and one that the git host does not tell is still waited for', async (t) => {
  const { sources, github } = board(t, [], [{ number: 1, state: 'OPEN' }])
  const tasks = sources.tasks as Tasks
  const zone = process.env.TZ
  t.after(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  // The two are 26 hours apart: on the day that it is in the one, that day has not begun in the other.
  process.env.TZ = 'Pacific/Kiritimati'
  const today = new Date()
  const day = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
  const rows = ['merged, pulls: [1]', 'gone', 'after-merge, waits_for: merged', 'over, waits_for: after-merge', 'after-gone, waits_for: gone']
  await todo(sources, 'repo', listing([...rows, `dated, waits_until: ${day}`]))
  const written = () => ['after-merge', 'over', 'after-gone', 'dated'].map((id) => tasks.history({ project: 'repo', id, after: 0, limit: 50 }))
  const before = written()
  const seen = async (after: string) => (await todoOf(sources, { after })).items.map(({ id, state }) => `${id} ${state}`)
  assert.deepEqual(await seen('gone'), ['after-merge waiting', 'over waiting', 'after-gone waiting', 'dated to do'])
  process.env.TZ = 'Etc/GMT+12'
  assert.equal((await seen('gone'))[3], 'dated waiting')
  await tasks.change({ project: 'repo', id: 'gone', remove: true })
  updateState(github, (all) => {
    Object.assign(all.prs[0], { state: 'MERGED', mergedAt: at(0) })
  })
  assert.deepEqual(await seen('merged'), ['after-merge to do', 'over waiting', 'after-gone to do', 'dated waiting'])
  assert.deepEqual(written(), before, 'nothing was written')
  await tasks.add({ project: 'repo', id: 'gone', title: 'T', when: 'soon' })
  assert.equal((await seen('merged'))[2], 'after-gone waiting', 'an id that is added again is waited for again')
  // What a write answers looks at the other item as well.
  const writes = listWrites(
    sources.home,
    sources.root,
    sources.work,
    () => tasks,
    async () => {},
  )
  assert.equal((await writes['todo.change']({ project: 'repo', id: 'over', note: 'n' })).item.because, 'it waits for the item after-merge')
  updateState(github, (all) => {
    all.mode = 'unreachable'
  })
  assert.equal((await todoOf(sources, { after: 'merged' })).items[0]!.because, 'it waits for the item merged')
})

test('a list of 200 items that wait one for the next is read within a second, and so is a ring that the store holds', async (t) => {
  const { sources } = board(t, [], [])
  const ids = Array.from({ length: 200 }, (_, n) => `n-${n}`)
  await todo(sources, 'repo', listing(ids.map((id, n) => (n === 0 ? id : `${id}, waits_for: n-${n - 1}`))))
  const stored = (id: string, waits_for: string) => ({
    project: 'repo',
    id,
    changes: [{ at: at(0), set: { title: 'T', when: 'now', waits_for }, place: { rank: id } }],
  })
  for (const [what, tasks, count] of [
    ['a chain', sources.tasks, 199],
    ['a ring', memoryTasks([stored('a', 'b'), stored('b', 'c'), stored('c', 'b')]), 3],
  ] as const) {
    const began = performance.now()
    const { items } = await todoOf({ ...sources, tasks }, { limit: 200 })
    assert.ok(performance.now() - began < 1000, `${what}: ${performance.now() - began} ms`)
    assert.equal(items.filter(({ state }) => state === 'waiting').length, count, what)
  }
})

test('the item of a release is done once the Host runs that commit or a later one, since the commit or the end of its last Work, and unknown where git cannot tell', async (t) => {
  const work = record(1, { status: 'succeeded' }, { ago: HOUR })
  const { sources } = board(t, [work], [])
  const { git, serving, ahead } = releaseAt(sources.root)
  await todo(
    sources,
    'repo',
    listing([`next, release: ${ahead}`, `worked, release: ${ahead}, works: [${work.view.id}]`, 'waits, waits_for: next', `now, release: ${serving}`]),
  )
  const seen = async () => (await todoOf(sources)).items.map(({ id, state }) => `${id} ${state}`)
  assert.deepEqual(await seen(), ['next to do', 'worked in progress', 'waits waiting', 'now done'])
  git('checkout', '--quiet', ahead)
  git('commit', '--quiet', '--allow-empty', '-m', 'later')
  assert.deepEqual(await seen(), ['next done', 'worked done', 'waits to do', 'now done'])
  assert.deepEqual(
    (await todoOf(sources)).items.slice(0, 2).map(({ doneAt }) => doneAt),
    [RELEASED, at(HOUR)],
  )
  const tasks = sources.tasks as Tasks
  await tasks.ask({ project: 'repo', id: 'next', question: 'Keep it?', recommend: 'Yes.' }, { ended: false })
  assert.deepEqual((await seen()).slice(0, 3), ['next waiting', 'worked done', 'waits waiting'], 'an open question comes before the release')
  await tasks.answer({ project: 'repo', id: 'next', answer: 'Yes' })
  git('checkout', '--quiet', serving)
  writeFileSync(join(sources.root, '.git', 'shallow'), `${serving}\n`)
  assert.deepEqual(await seen(), ['next unknown', 'worked unknown', 'waits waiting', 'now done'])
  const notKnown = /^whether the release that serves contains [0-9a-f]{12} is not known: /
  assert.match((await todoOf(sources)).items[0]!.because, notKnown)
  rmSync(join(sources.root, '.git'), { recursive: true })
  const { items } = await todoOf(sources)
  assert.deepEqual([items[3]!.state, notKnown.test(items[3]!.because)], ['unknown', true], items[3]!.because)
})

const listing = (rows: string[]) => `items:\n${rows.map((row) => `  - { title: T, when: soon, id: ${row} }\n`).join('')}`

test('a question about pull requests is asked while one of them is open or not known, and is over without a write once all are merged or closed; then another may be asked, and nothing is left to answer', async (t) => {
  const works = [record(1, undefined, { admitted: { ...change, item: 'runs' } })]
  const { sources, github } = board(t, works, [
    { number: 1, state: 'OPEN' },
    { number: 2, state: 'OPEN' },
  ])
  const tasks = sources.tasks as Tasks
  const operate = asking(sources.home, sources.root, sources.work, () => tasks)
  const ask = async (id: string, question: string, pulls?: number[]) =>
    operate['todo.ask'](operations['todo.ask'].params.parse({ project: 'repo', id, question, recommend: 'Yes.', pulls }))
  const answer = async (id: string) => operate['todo.answer']({ project: 'repo', id, answer: 'Yes' })
  const become = (number: number, state: string) =>
    updateState(github, (all) => {
      all.prs.find((one: { number: number }) => one.number === number).state = state
    })
  const reach = (mode: string | undefined) =>
    updateState(github, (all) => {
      all.mode = mode
    })
  const history = () => tasks.history({ project: 'repo', id: 'both', after: 0, limit: 50 })
  /** What `status` and `todo.list` say of the item and its question: they never differ. */
  const seen = async (id = 'both') => {
    const { operator, todo } = await answerOf(sources)
    const row = (await todoOf(sources)).items.find((one) => one.id === id)!
    const { state, because } = todo.items.find((one) => one.project === 'repo')!.list.items.find((one) => one.id === id)!
    assert.deepEqual([state, because], [row.state, row.because])
    const asked = operator.asked.items.find((one) => one.item === id)
    assert.deepEqual(asked?.pulls, row.asked?.pulls)
    return [state, because, asked?.pulls?.map((one) => `${one.repository}#${one.number} ${one.state ?? one.unknown}`)]
  }
  await todo(sources, 'repo', listing(['both', `runs, done: ${at(0).slice(0, 10)}`, 'plain', 'old']))
  await ask('both', 'Merge both?', [1, 2])
  await ask('runs', 'Go on?')
  assert.deepEqual(await seen(), ['waiting', 'the operator is asked: Merge both?', ['test/project#1 open', 'test/project#2 open']])
  assert.deepEqual(await seen('runs'), ['waiting', `${works[0]!.view.id} runs; the operator is asked: Go on?`, undefined], 'also an item that runs and is done')
  become(1, 'MERGED')
  assert.deepEqual((await seen())[2], ['test/project#1 merged', 'test/project#2 open'])
  become(2, 'CLOSED')
  const over = [await seen(), history()]
  assert.deepEqual(over[0], ['to do', 'nothing is linked', undefined])
  await assert.rejects(answer('both'), { code: 'refused', message: /^id: nothing is asked.*Merge both\?.*was over/ })
  await ask('both', 'Merge both?', [1, 2])
  reach('unreachable')
  const unread = 'could not reach github.com'
  assert.deepEqual(await seen(), ['waiting', 'the operator is asked: Merge both?', [`test/project#1 ${unread}`, `test/project#2 ${unread}`]])
  await assert.rejects(ask('both', 'And now?'), { code: 'refused', message: /^question: .*Merge both\?/ })
  reach(undefined)
  assert.deepEqual([await seen(), history()], over, 'nothing was written')

  await assert.rejects(ask('old', 'Merge the old one?', [1]), { code: 'refused', message: /^pulls: none of these pull requests is open/ })
  await ask('plain', 'Merge 99?', [99])
  assert.equal((await seen('plain'))[0], 'waiting', 'a number that the repository does not have hides no question')
  await ask('both', 'And now?')
  assert.deepEqual((await seen()).slice(0, 2), ['waiting', 'the operator is asked: And now?'])
  // Also where more Projects publish than are listed, and each of them had a question: its own repository is read.
  const { facts } = sources.work
  const many = [1, 2, 3, 4, 5].map((n) => ({
    name: `p-${n}`,
    path: repositoryAt(join(sources.home, `p-${n}`), `test/p-${n}`),
    pullRequest: { remote: 'origin', base: 'dev' },
  }))
  sources.work.facts = () => ({ ...facts(), projects: [...many, ...facts().projects] })
  await ask('old', 'Merge the new one?', [3])
  updateState(github, (all) => {
    all.prs.push({ number: 3, state: 'CLOSED' })
  })
  for (const { name } of many) {
    await tasks.add({ project: name, id: 'x', title: 'T', when: 'now' })
    await tasks.ask({ project: name, id: 'x', question: 'Merge?', recommend: 'Yes.', pulls: [3] }, { ended: false })
  }
  assert.equal((await seen('old'))[0], 'to do')
  assert.equal((await answerOf(sources)).pullRequests.omitted, 1, 'the open ones of five repositories are listed')
  // Not known does not keep an answer out.
  reach('unreachable')
  await answer('plain')
  assert.equal((await seen('plain'))[0], 'to do')
  // A git host that answers nothing holds neither operation after its write.
  await tasks.change({ project: 'repo', id: 'plain', pulls: [1] })
  await ask('plain', 'And this?')
  reach('hang')
  assert.match((await answer('plain')).item.because, /did not answer in time/)
})

test('status gives the questions that wait longest and says how many it left out, each with its detail cut to a share, and todo.list gives a detail whole; with the most pull requests of each the answer stays under its limit', async (t) => {
  const { sources } = board(t, [], [])
  const ids = Array.from({ length: 17 }, (_, n) => `q-${n}`)
  await todo(sources, 'repo', listing(ids))
  const detail = `Two\nlines ${'ư'.repeat(900)}`
  for (const id of ids)
    await (sources.tasks as Tasks).ask(
      { project: 'repo', id, question: 'Why?', recommend: 'Yes.', detail, pulls: Array.from({ length: 10 }, (_, n) => n + 1) },
      { ended: false },
    )
  // Why a state is not known is long where the directory of the Project is gone.
  rmSync(sources.work.facts().projects[0]!.path, { recursive: true, force: true })
  const answer = await answerOf(sources)
  assert.ok(Buffer.byteLength(JSON.stringify(answer, null, 2)) < 40 * 1024, 'the questions leave the lists room')
  const { asked } = (await answerOf(sources)).operator
  assert.deepEqual([asked.items.map(({ item }) => item), asked.omitted], [ids.slice(0, 15), 2])
  for (const one of asked.items) assert.match(one.detail!, /^Two\nlines ư{100,150}…$/)
  assert.equal((await todoOf(sources)).items[16]!.asked!.detail, detail)
})

test('a Work is of the item its record names and of no other; without one it is of an item whose works name it, as are its repair and its review, and never by its key; what belongs to no item and to no topic is named', async (t) => {
  const id = (n: number) => record(n).view.id
  const keyed = (n: number, key: string, project: string, more: object = {}) => record(n, undefined, { admitted: { ...change, project, key, ...more } })
  const target = { number: 7, url: 'https://github.com/test/project/pull/7', repository: 'test/project' }
  const review = { ...target, work: id(3), head: change.base, mergeBase: commit, evidence: 'e', writers: [] }
  const { sources, github } = board(
    t,
    [
      keyed(8, 'theirs/1', 'other'),
      keyed(7, 'mine/1', 'repo'),
      // Older than the others: the record says one item, the key and the list another.
      keyed(40, 'mine/2', 'repo', { item: 'named' }),
      keyed(41, 'mine/3', 'repo', { item: 'gone' }),
      record(42, undefined, { admitted: { topic: 'soil' } }),
      record(4, { status: 'succeeded' }, { admitted: { ...change, key: 'repaired/1' }, later: [published(7)] }),
      keyed(3, 'k3', 'repo', { repair: { ...target, work: id(4), branch: 'b' } }),
      record(2, undefined, { admitted: { review } }),
      // What ended unnoticed is named after all that runs, and what went well or is of a Schedule is not.
      record(30, { status: 'failed', reason: 'x' }, { ago: 30 * HOUR }),
      record(32, { status: 'failed', reason: 'x' }, { ago: 30 * HOUR, admitted: { key: 'schedule/watch/2' } }),
      record(35, { status: 'succeeded' }, { ago: 30 * HOUR }),
    ],
    [
      { number: 7, state: 'OPEN' },
      { number: 8, state: 'OPEN' },
    ],
    ['other'],
  )
  await todo(
    sources,
    'repo',
    `${listing(['theirs', `repaired, works: [${id(4)}]`, 'mine'])}  - { id: named, title: T, when: soon }\n  - { id: lists, title: T, when: soon, works: [${id(40)}] }\n`,
  )
  const answer = await answerOf(sources)
  assert.deepEqual(
    listOf(answer).list!.items.map(({ id, state, because }) => [id, state, because]),
    [
      ['repaired', 'in progress', `${id(3)}, ${id(2)} run; #7 is open`],
      ['named', 'in progress', `${id(40)} runs`],
      ['theirs', 'to do', 'nothing is linked'],
      ['mine', 'to do', 'nothing is linked'],
      ['lists', 'to do', `${id(40)} is of another item`],
    ],
    'what is in progress first, each part in the order of the list',
  )
  // Newest first: a review and a repair name what they read or repair.
  const { works, pulls } = (await todoOf(sources)).items!.find((item) => item.id === 'repaired')!
  assert.deepEqual(works, [
    { id: id(2), workflow: 'brainstorm', status: 'running', reviews: id(3) },
    { id: id(3), workflow: 'development', status: 'running', repairs: id(4), pull: { repository: 'test/project', number: 7 } },
    { id: id(4), workflow: 'development', status: 'succeeded', pull: { repository: 'test/project', number: 7 } },
  ])
  assert.deepEqual(pulls, [{ repository: 'test/project', number: 7, state: 'open' }])
  assert.deepEqual(answer.todo.unlisted, {
    works: { items: [id(41), id(8), id(7), id(30)], omitted: 0 },
    pullRequests: { items: ['test/project#8'], omitted: 0 },
  })
  updateState(github, (state) => {
    state.mode = 'unreachable'
  })
  assert.equal((await answerOf(sources)).todo.unlisted.unknown, 'the open pull requests of test/project were not read', 'none named is not none open')
})

test('an open pull request says how its checks stand by the last run of each, and without the git host it is unknown and every other part stands', async (t) => {
  // `check` failed first and passed when it was run again; another run of its workflow, which a newer one replaced, was cancelled. `lint` still runs in the second pull request. In the third `check` failed in another run of its workflow, as for another event. In the last two `check` is queued again: gh gives such a run no start time, or the zero date.
  const run = (name: string, conclusion: string, startedAt: string | null, id = 1, status = conclusion ? 'COMPLETED' : 'IN_PROGRESS') => ({
    __typename: 'CheckRun',
    workflowName: 'CI',
    name,
    status,
    conclusion,
    startedAt,
    detailsUrl: `https://github.com/test/project/actions/runs/${id}/job/1`,
  })
  const passed = [
    run('check', 'CANCELLED', '2026-12-23T00:30:00Z', 2),
    run('check', 'SUCCESS', '2026-12-23T02:00:00Z'),
    run('check', 'FAILURE', '2026-12-23T01:00:00Z'),
    { __typename: 'StatusContext', context: 'docs', state: 'SUCCESS' },
  ]
  const rows = [
    ['passed', []],
    ['pending', [run('lint', '', '2026-12-23T01:00:00Z')]],
    ['failing', [run('check', 'FAILURE', '2026-12-23T01:00:00Z', 3)]],
    ['pending', [run('check', '', null, 1, 'QUEUED')]],
    ['pending', [run('check', '', '0001-01-01T00:00:00Z', 1, 'QUEUED')]],
  ] as const
  const prs = rows.map(([, more], n) => ({ number: n + 1, state: 'OPEN' as const, statusCheckRollup: [...passed, ...more] }))
  const { sources, github } = board(t, [record(1, { status: 'succeeded' })], prs)
  const { items } = (await answerOf(sources)).pullRequests
  assert.deepEqual(
    items.map(({ repository, open }) => [repository, open!.items.map(({ number, checks }) => [number, checks])]),
    [['test/project', rows.map(([checks], n) => [n + 1, checks]).reverse()]],
  )
  updateState(github, (state) => {
    state.mode = 'unreachable'
  })
  const without = await answerOf(sources)
  assert.match(without.pullRequests.items[0]!.unknown!, /could not reach github.com/)
  assert.equal(without.ended.submitted.succeeded, 1)
})

test('an open pull request has the answer of the last run of the merge program only for the head that is open now; of no run, an old one, another repository and a file that cannot be used it says that instead', async (t) => {
  const head = 'a'.repeat(40)
  const { sources } = board(t, [], [{ number: 1, state: 'OPEN', headRefOid: head }])
  const file = join(sources.home, 'merge-answers.json')
  const seen = async () => (await answerOf(sources)).pullRequests.items[0]!.open!.items[0]!.merge
  const why = 'the gate answers not-yet: missing: no review'
  const ran = { at: at(60_000), repository: 'test/project', answers: [{ number: 1, head, answer: 'wait', why }] }
  const write = (more: object = {}) => writeFileSync(file, JSON.stringify({ ...ran, ...more }))
  const last = (rest: string, when = ran.at) => ({ unknown: `the last run of the merge program, which ended at ${when}, ${rest}` })
  const unusable = (rest: string) => ({ unknown: `what the merge program answered is not known: merge-answers.json ${rest}` })

  assert.deepEqual(await seen(), { unknown: 'no run of the merge program is recorded' })
  const answered = { answer: 'wait', why, head, at: ran.at }
  // With a field that a later program may add, and the name of the repository in other cases, as GitHub takes it.
  write({ repository: 'Test/Project', more: 1 })
  assert.deepEqual(await seen(), answered)
  write({ answers: [{ ...ran.answers[0], why: `${'y'.repeat(600)} ops@example.com` }] })
  assert.equal((await seen())!.why, `${'y'.repeat(397)}…`)
  write({ answers: [{ ...ran.answers[0], why: 'ops@example.com waits' }] })
  assert.equal((await seen())!.why, '[email] waits')

  write({ answers: [{ ...ran.answers[0], head: 'b'.repeat(40) }] })
  assert.deepEqual(await seen(), last(`answered for another head, ${'b'.repeat(40)}`))
  write({ answers: [{ ...ran.answers[0], number: 2 }] })
  assert.deepEqual(await seen(), last('left no answer for it'))
  write({ repository: 'test/other' })
  assert.deepEqual(await seen(), last('was of another repository'))
  write({ at: at(59 * 60_000) })
  assert.equal((await seen())!.answer, 'wait')
  // Also one that the clock, set back since, puts far ahead.
  for (const ago of [61 * 60_000, -2 * HOUR]) {
    write({ at: at(ago) })
    assert.deepEqual(await seen(), last('is not of the last hour', at(ago)))
  }

  for (const text of ['', '{ "at": "2026-', 'null', '{}', JSON.stringify({ ...ran, at: 'now' }), JSON.stringify({ ...ran, answers: [{ number: 1 }] })]) {
    writeFileSync(file, text)
    assert.deepEqual(await seen(), unusable('does not hold the answers of a run'), text)
  }
  writeFileSync(file, JSON.stringify(ran) + ' '.repeat(256 * 1024))
  assert.deepEqual(await seen(), unusable('is over 256 KiB'))
  rmSync(file)
  const elsewhere = join(sources.home, 'elsewhere.json')
  writeFileSync(elsewhere, JSON.stringify(ran))
  symlinkSync(elsewhere, file)
  assert.deepEqual(await seen(), unusable('could not be read (ELOOP)'))
})

test('a done item says whether the Host runs what was merged, and leaves the answer 7 days after the last merge, the done date or the end of its answer', async (t) => {
  const DAY = 24 * HOUR
  const day = (ago: number) => at(ago).slice(0, 10)
  const answered = record(1, { status: 'succeeded' }, { ago: 8 * DAY })
  const { sources, github } = board(t, [answered], [])
  const { root } = sources
  const { git, serving: runs, ahead } = releaseAt(root)
  const merged = (number: number, oid: string | undefined, ago = HOUR) => ({
    number,
    title: 'T',
    url: 'u',
    isDraft: false,
    state: 'MERGED',
    mergedAt: at(ago),
    mergeCommit: oid === undefined ? null : { oid },
  })
  updateState(github, (state) => {
    state.prs = [merged(1, runs), merged(2, ahead), merged(4, runs, 7 * DAY - HOUR), merged(5, runs, 7 * DAY + HOUR), merged(6, undefined)]
  })
  await todo(
    sources,
    'repo',
    listing([
      'has, pulls: [1]',
      'ahead, pulls: [1, 2]',
      'not-known, pulls: [6]',
      'recent, pulls: [5, 4]',
      'old, pulls: [5]',
      `by-old-date, done: ${day(8 * DAY)}, found: 2026-01-02`,
      `answered, works: [${answered.view.id}]`,
    ]),
  )
  const seen = async () => {
    const { items, doneEarlier } = listOf(await answerOf(sources)).list!
    return [items.map(({ id, state, released }) => `${id} ${state} ${released}`), doneEarlier]
  }
  assert.deepEqual(await seen(), [['has done yes', 'ahead done no', 'not-known done unknown', 'recent done yes'], 3])

  const listed = async (params: object) => {
    const { items, doneEarlier, foundEarlier, next } = await todoOf(sources, params)
    return [items!.map(({ id }) => id), doneEarlier, foundEarlier, next]
  }
  const young = ['has', 'ahead', 'not-known', 'recent']
  assert.deepEqual(await listed({}), [young, 3, 1, undefined])
  assert.deepEqual(await listed({ earlier: true }), [[...young, 'old', 'by-old-date', 'answered'], 0, undefined, undefined])
  assert.deepEqual(await listed({ limit: 2 }), [['has', 'ahead'], 0, undefined, 'ahead'])
  await assert.rejects(todoOf(sources, { after: 'gone' }), { code: 'not_found', message: /^after: .* has no item gone/ })
  // A shallow clone does not hold every commit it contains.
  writeFileSync(join(root, '.git', 'shallow'), `${runs}\n`)
  assert.deepEqual((await seen())[0], ['has done yes', 'ahead done unknown', 'not-known done unknown', 'recent done yes'])
  // The Host does not run the code of another repository.
  git('remote', 'set-url', 'origin', 'https://github.com/test/other.git')
  assert.deepEqual((await seen())[0], ['has done unknown', 'ahead done unknown', 'not-known done unknown', 'recent done unknown'])

  // Every open item is shown before the five done last, and what waits first. Where they do not all fit, the Projects share equally.
  const open = Array.from({ length: 40 }, (_, n) => `open-${n}`)
  await todo(
    sources,
    'repo',
    listing([...[3, 1, 5, 0, 5, 2, 4].map((ago, n) => `done-${ago}-${n}, done: ${day(ago * DAY)}`), ...open, `asks, waits_until: ${LATER}`]),
  )
  const shown = async () => {
    const { items, omitted, omittedNotDone } = listOf(await answerOf(sources)).list!
    return [items.map(({ id }) => id), omitted, omittedNotDone]
  }
  assert.deepEqual(await shown(), [['asks', ...open, 'done-0-3', 'done-1-1', 'done-2-5', 'done-3-0', 'done-4-6'], 2, 0])
  await todo(sources, 'more', listing(open))
  assert.deepEqual(await shown(), [['asks', ...open.slice(0, 29)], 18, 11])
})

test('an item says what it waits for however long its other words are, and todo.list gives its whole ID and no email', async (t) => {
  const id = `an-item-${'long-'.repeat(10)}id`
  // A repository and a mistyped ID are quoted by what could not be read.
  const repository = 'test/ops@example.com'
  const elsewhere = record(3, { status: 'succeeded' }, { admitted: { ...change, item: 'a' }, later: [{ ...published(99), repository }] })
  const { sources, github } = board(t, [record(1), elsewhere], [])
  updateState(github, (state) => {
    state.repositories = [repository]
  })
  await todo(
    sources,
    'repo',
    `items:\n  - { id: ${id}, title: T, when: soon, works: [${record(1).view.id}], doing: ${'d'.repeat(300)}, waits_until: ${LATER} }\n  - { id: a, title: T, when: soon }\n`,
  )
  const [long, a] = (await todoOf(sources)).items!
  assert.equal(long!.id, id)
  assert.match(long!.because, /^w-0{15}1 runs; d+…; the list says it waits for: the day 2999-01-01$/)
  assert.deepEqual(a!.pulls, [{ repository, number: 99, unknown: '[email] has no pull request #99' }])
})

test('a Project that project.list gives has a list, empty without an item, and one with an item keeps it without its directory; one that is not there is refused', async (t) => {
  const { sources } = board(t, [record(1, { status: 'succeeded' })], [], ['bare'])
  mkdirSync(join(sources.home, 'projects', 'notes'), { recursive: true })
  await todo(sources, 'gone', listing(['kept']))
  const empty = { items: [], omitted: 0, omittedNotDone: 0, doneEarlier: 0 }
  const { items } = (await answerOf(sources)).todo
  assert.deepEqual(
    items.map(({ project, list }) => [project, list.items.length ? list.items.map(({ id }) => id) : list]),
    [
      ['gone', ['kept']],
      ['bare', empty],
      ['notes', empty],
      ['repo', empty],
    ],
    'those with an item first',
  )
  for (const project of ['bare', 'notes', 'repo']) assert.deepEqual(await todoOf(sources, { project }), { project, items: [], doneEarlier: 0 })
  assert.equal((await todoOf(sources, { project: 'gone' })).items.length, 1)
  await assert.rejects(todoOf(sources, { project: 'nobody' }), { code: 'not_found', message: 'project: this Host knows no Project nobody' })
  // The directories cannot be listed: what is in the store is told all the same.
  rmSync(join(sources.home, 'projects'), { recursive: true })
  writeFileSync(join(sources.home, 'projects'), '')
  const { todo: without } = await answerOf(sources)
  assert.deepEqual(
    [without.items.map(({ project }) => project), without.unknown],
    [['gone', 'repo', 'bare'], 'projects in the Host home is a link or no directory'],
  )
})

test('an approved result of research is one item, and it is done by a merged pull request, a release or a word by hand, never by a Work that only read', async (t) => {
  const works = [
    record(1, { status: 'succeeded' }),
    record(2, { status: 'succeeded' }, { admitted: change, later: [published(1)] }),
    record(3, { status: 'succeeded' }, { admitted: change, later: [published(2)] }),
  ]
  const id = (n: number) => works[n - 1]!.view.id
  const { sources, github } = board(t, works, [
    { number: 1, state: 'MERGED', mergedAt: at(2 * HOUR), mergeCommit: { oid: commit } },
    { number: 2, state: 'OPEN' },
  ])
  const tasks = sources.tasks as Tasks
  mkdirSync(join(sources.home, 'projects', 'repo'), { recursive: true })
  const { older, ahead } = releaseAt(sources.root)
  const lists = approvedLists(sources.home, sources.root, sources.work, () => tasks)
  const item = { project: 'repo', id: 'research-o1', title: 'Use the warm table', note: 'Approved' }
  await Promise.all([lists.add(item), lists.add(item)])
  await lists.add({ ...item, title: 'Another title' })
  assert.deepEqual(
    tasks
      .lists()
      .get('repo')!
      .map(({ id, title, note, when }) => ({ id, title, note, when })),
    [{ id: 'research-o1', title: 'Use the warm table', note: 'Approved', when: 'next' }],
  )
  await assert.rejects(lists.add({ ...item, id: 'research-o2', title: '' }), /the work list does not take the title of an item$/)
  await assert.rejects(lists.add({ ...item, project: 'nowhere' }), /nowhere/)

  await todo(
    sources,
    'repo',
    `items:
  - { id: read, title: T, when: next, works: [${id(1)}] }
  - { id: read-and-merged, title: T, when: next, works: [${id(1)}, ${id(2)}] }
  - { id: merged, title: T, when: next, works: [${id(2)}] }
  - { id: open, title: T, when: next, works: [${id(3)}] }
  - { id: by-hand, title: T, when: next, done: 2026-12-30 }
  - { id: reopened, title: T, when: next, done: 2026-12-30, works: [${id(3)}] }
  - { id: serves, title: T, when: next, release: ${older} }
  - { id: ahead, title: T, when: next, release: ${ahead} }
  - { id: unasked, title: T, when: next, done: 2026-12-30 }
`,
  )
  const asked = ['read', 'read-and-merged', 'merged', 'open', 'by-hand', 'reopened', 'serves', 'ahead', 'gone']
  const { done, gone } = await lists.finished('repo', asked)
  assert.deepEqual(gone, ['gone'])
  assert.deepEqual(Object.keys(done).sort(), ['by-hand', 'merged', 'read-and-merged', 'serves'])
  assert.deepEqual([done.merged, done['by-hand']], [at(2 * HOUR), '2026-12-30'])
  assert.deepEqual(await lists.finished('empty', asked), { done: {}, gone: asked })
  updateState(github, (state) => {
    state.mode = 'unreachable'
  })
  assert.deepEqual(Object.keys((await lists.finished('repo', asked)).done).sort(), ['by-hand', 'serves'], 'what the git host does not say is not done')
})

test('an approved result that the operator turns down leaves the list while nobody began its item; else the item stays and its note says so once', async (t) => {
  const works = [record(1, { status: 'cancelled' }, { admitted: { ...change, item: 'has-work' } }), record(2, { status: 'failed' })]
  const { sources } = board(t, works, [{ number: 1, state: 'CLOSED' }])
  const tasks = sources.tasks as Tasks
  const { ahead } = releaseAt(sources.root)
  const lists = approvedLists(sources.home, sources.root, sources.work, () => tasks)
  const begun = [
    'has-work',
    `names-work, works: [${works[1]!.view.id}]`,
    'names-no-work-here, works: [w-00000000000000ff]',
    'pull, pulls: [1]',
    'doing, doing: paper is ordered',
    'done, done: 2026-12-30',
    `waits, waits_until: ${LATER}`,
    'waits-for, waits_for: doing',
    `release, release: ${ahead}`,
    'asked',
    'answered',
  ]
  await todo(sources, 'repo', listing(['untouched, note: Approved, goal: shop/orders', ...begun]))
  for (const id of ['asked', 'answered']) await tasks.ask({ project: 'repo', id, question: 'Now?', recommend: 'Yes.' }, { ended: false })
  await tasks.answer({ project: 'repo', id: 'answered', answer: 'Yes' })
  const ids = begun.map((one) => one.split(',')[0]!)
  const note = 'Not approved any more.'
  const take = async (id: string) => (await lists.takeBack({ project: 'repo', id, note })).stays
  for (const _ of [1, 2]) {
    assert.deepEqual([await take('untouched'), await take('never-there')], [false, false])
    for (const id of ids) assert.equal(await take(id), true, id)
  }
  const items = tasks.lists().get('repo')!
  assert.deepEqual(
    items.map(({ id, note }) => [id, note]),
    ids.map((id) => [id, note]),
  )
  assert.equal(tasks.history({ project: 'repo', id: 'untouched', after: 0, limit: 50 }).changes.at(-1)!.removed, true)
  assert.equal(tasks.history({ project: 'repo', id: 'pull', after: 0, limit: 50 }).changes.length, 2)
  // Approved again, the item that stayed says that too, and the one that was removed is there again.
  const again = { project: 'repo', title: 'T', note: 'Approved again' }
  for (const id of ['untouched', 'pull', 'pull']) await lists.add({ ...again, id })
  const noteOf = (name: string) =>
    tasks
      .lists()
      .get('repo')!
      .find(({ id }) => id === name)!.note
  assert.deepEqual([noteOf('untouched'), noteOf('pull')], ['Approved again', `${note}\nApproved again`])
  assert.equal(await take('pull'), true)
  assert.equal(noteOf('pull'), `${note}\nApproved again\n${note}`, 'the last line is what holds')
})
