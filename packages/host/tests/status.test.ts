/** What `status` makes of more than a test can carry through a Host: the Works are records folded as the Host folds them. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs, {
  chmodSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { operations } from '@system/api'
import { fold, recordSchema } from '../../work/src/record.ts'
import { readState, updateState, writeState } from '../../work/tests/fixtures/ghstate.ts'
import { status, todoList, type Sources } from '../src/status.ts'
import { addItem, changeItem } from '../src/todo-edit.ts'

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
function todo(home: string, project: string, text: string | Buffer): void {
  mkdirSync(join(home, 'projects', project), { recursive: true })
  writeFileSync(join(home, 'projects', project, 'TODO.yml'), text)
}
const answerOf = async (sources: Sources, hours = 24) => operations.status.result.parse(await status(sources, hours))
const todoOf = async (sources: Sources, params: object = {}) =>
  operations['todo.list'].result.parse(await todoList(sources, operations['todo.list'].params.parse({ project: 'repo', ...params })))

test('with 300 ended Works, 120 failed for 40 different reasons and the others not published, 12 Accounts signed out, 5 repositories with 100 pull requests, and more of everything than is shown, all in Vietnamese, the answer stays under 68 KB and each list says how many it left out', async (t) => {
  const long = 'Những việc cần người vận hành quyết định '.repeat(100)
  // Each names its Project and, as a review does, a pull request.
  const admitted = {
    project: 'mot-du-an-co-ten-dai',
    submittedFrom: 'm'.repeat(40),
    review: {
      work: 'w-1',
      number: 1000,
      url: 'https://github.com/test/project-0/pull/1000',
      repository: 'test/project-0',
      head: { repository: '/r', commit, tree: commit },
      mergeBase: commit,
      evidence: 'e',
      writers: [],
    },
  }
  const ended = Array.from({ length: 300 }, (_, n) =>
    record(n, n < 120 ? { status: 'failed', reason: `${String.fromCharCode(0x4e00 + (n % 40))} ${long}` } : { status: 'succeeded' }, {
      title: long,
      admitted,
      later: n < 120 ? [] : [{ type: 'published', at: at(0), outcome: 'failed', reason: long }],
    }),
  ).map((one) => ({ ...one, view: { ...one.view, result: `sha256:${'0'.repeat(64)}` } }))
  const running = Array.from({ length: 40 }, (_, n) => record(1000 + n, undefined, { title: long, admitted }))
  const refs = Array.from({ length: 45 }, (_, n) => `codex/${n + 1}`)
  const repositories = Array.from({ length: 5 }, (_, n) => `test/project-${n}`)
  const sources: Sources = {
    ...sourcesOf(t, [...ended, ...running], {
      facts: () => ({
        works: [...ended, ...running],
        accounts: refs.map((ref, n) => ({
          ref,
          login: `/login/${ref}`,
          ...(n < 31 || n > 42 ? {} : { signedOutAt: at(HOUR) }),
          ...(n === 43 ? { noReadingSince: at(HOUR) } : {}),
        })),
        projects: repositories.map((_, n) => ({
          name: `p${n}`,
          path: join(sources.home, 'repositories', `${n}`),
          pullRequest: { remote: 'origin', base: 'dev' },
        })),
      }),
      // The provider of one is paused. The last one is over, with a window that has reset since it was read; the one before it was asked and gave no reading.
      workers: () =>
        refs.map((ref, n) =>
          n === 43
            ? { ref, runtime: 'codex', capabilities: [], state: 'blind' as const }
            : n === 30
              ? { ref, runtime: 'codex', capabilities: [], state: 'paused' as const }
              : {
                  ref,
                  runtime: 'codex',
                  capabilities: [],
                  state: n === 44 ? ('over' as const) : ('headroom' as const),
                  ...(n === 44 ? {} : { until: at(-HOUR) }),
                  quota: {
                    observedAt: at(0),
                    windows: { five_hour: { percentUsed: n === 44 ? 90 : 10, resetsAt: at(-HOUR) }, seven_day: { percentUsed: 99, resetsAt: at(HOUR) } },
                  },
                },
        ),
      capacity: () => ({ slots: 3, unconfirmed: Array.from({ length: 11 }, (_, n) => `attempt-${n}-${'0'.repeat(36)}`) }),
      show: (id) => ({ ...running.find(({ view }) => view.id === id)!.view, waiting: long }),
    }),
    readiness: { ready: true, rows: Array.from({ length: 11 }, (_, n) => ({ id: `row-${n}`, name: 'x', state: 'not mounted' as const })) },
    sandbox: { 'claude-code': 'unknown', codex: 'unknown', checks: 'unknown' },
    settings: { pendingRestart: Array.from({ length: 11 }, (_, n) => `row-${n}`), reason: 'cordis.patch.yml: settings refused: a typo' },
    schedules: Array.from({ length: 12 }, (_, n) => ({
      name: `watch-${n}`,
      nextAt: at(-HOUR),
      ...(n === 0 ? {} : { trouble: (['failing', 'overrun', 'missed'] as const).map((kind) => ({ kind, since: at(HOUR), message: long })) }),
      ...(n < 2 ? {} : { reason: long }),
    })),
  }
  const { home } = sources
  for (let n = 0; n < 10; n++) {
    mkdirSync(join(home, 'projects', `p${n}`), { recursive: true })
    writeFileSync(join(home, 'projects', `p${n}`, 'HANDOFF.md'), `## Asked of the operator\n${long}`)
    todo(
      home,
      `p${n}`,
      JSON.stringify({
        items: Array.from({ length: 30 }, (_, i) => ({
          id: `${i}-${'x'.repeat(100)}`,
          title: long,
          when: 'w'.repeat(100),
          ...(i < 10 ? {} : i < 20 ? { done: at(HOUR).slice(0, 10), note: long } : { waiting: long }),
        })),
      }),
    )
  }
  for (const [n, repository] of repositories.entries()) repositoryAt(join(home, 'repositories', `${n}`), repository)
  const pulls = (from: number, to: number) =>
    repositories.flatMap((repository) =>
      Array.from({ length: to - from }, (_, n) => ({
        repository,
        number: 1000 + from + n,
        title: long,
        url: `https://github.com/${repository}/pull/${1000 + from + n}`,
        state: 'OPEN',
        isDraft: false,
      })),
    )
  const github = githubOf(t, home, { repositories, prs: pulls(0, 100) })

  const answer = await answerOf(sources)
  const bytes = Buffer.byteLength(JSON.stringify(answer, null, 2))
  assert.ok(bytes < 68 * 1024, `the answer has ${bytes} bytes as the command line prints it`)
  const shown = (list: { items: unknown[]; omitted: number }) => [list.items.length, list.omitted]
  assert.deepEqual(
    {
      running: shown(answer.running),
      failures: shown(answer.ended.failures),
      latest: shown(answer.ended.latest),
      accounts: shown(answer.accounts),
      signedOut: shown(answer.operator.signedOut),
      schedules: [answer.schedules.total, ...shown(answer.schedules.troubled)],
      unconfirmed: shown(answer.host.unconfirmed),
      notMounted: shown(answer.host.notMounted),
      pendingRestart: shown(answer.host.settings.pendingRestart),
      notPublished: shown(answer.ended.failures.items[0]!.works),
      asked: shown(answer.operator.asked),
      todo: shown(answer.todo),
      items: answer.todo.items.map(({ list }) => [...shown(list!), list!.omittedNotDone]),
      unlisted: [shown(answer.todo.unlisted.works), shown(answer.todo.unlisted.pullRequests)],
    },
    {
      running: [30, 10],
      failures: [10, 31],
      latest: [10, 290],
      accounts: [15, 30],
      signedOut: [12, 0],
      schedules: [12, 10, 1],
      unconfirmed: [10, 1],
      notMounted: [10, 1],
      pendingRestart: [10, 1],
      notPublished: [3, 177],
      asked: [8, 2],
      todo: [8, 2],
      items: [...Array(4).fill([2, 28, 18]), ...Array(4).fill([1, 29, 19])],
      unlisted: [
        [30, 310],
        [15, 485],
      ],
    },
  )
  assert.deepEqual(
    answer.todo.items[0]!.list!.items.map(({ id, state }) => [id.slice(0, 3), state]),
    [
      ['20-', 'waiting'],
      ['21-', 'waiting'],
    ],
    'what waits is not what the cut leaves out',
  )
  assert.equal(answer.ended.latest.items[0]!.id, ended[0]!.view.id, 'the newest first')
  assert.deepEqual(
    answer.accounts.items.slice(12),
    [
      { account: 'codex/31', state: 'paused', used: {} },
      { account: 'codex/44', state: 'blind', noReadingSince: at(HOUR), used: {} },
      { account: 'codex/45', state: 'over', used: { five_hour: 90 } },
    ],
    'an Account that needs attention is not the one left out',
  )
  assert.deepEqual(
    [answer.schedules.troubled.items[0]!.name, answer.schedules.troubled.items[0]!.trouble.length],
    ['watch-1', 3],
    'in trouble without a reason',
  )
  assert.equal(answer.host.release, commit)
  assert.equal(answer.host.servingSince, new Date(performance.timeOrigin).toISOString())
  const { servingSince: _, ...older } = answer.host
  operations.status.result.parse({
    ...answer,
    host: older,
    ended: { ...answer.ended, failures: { ...answer.ended.failures, items: answer.ended.failures.items.map(({ lastAt: _, ...group }) => group) } },
  })
  assert.deepEqual(answer.host.sandbox, sources.sandbox)
  assert.equal(answer.operator.settings, 'cordis.patch.yml: settings refused: a typo')
  assert.deepEqual(
    answer.pullRequests.items.map(({ open }) => [open?.items.length, open?.omitted, open?.atLeast]),
    repositories.map(() => [3, 97, undefined]),
  )
  for (const { text, omitted } of answer.operator.asked.items) assert.equal([...text!].length + omitted!, long.trim().length)

  // Short items fill the room to its end, where a wrong count of their bytes shows.
  for (let n = 0; n < 10; n++) todo(home, `p${n}`, JSON.stringify({ items: Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, title: 'T', when: 'soon' })) }))
  const short = await answerOf(sources)
  const filled = Buffer.byteLength(JSON.stringify(short, null, 2))
  assert.ok(short.todo.items.some(({ list }) => list!.omittedNotDone > 0) && filled < 68 * 1024, `the answer has ${filled} bytes`)
  assert.ok(filled > 67 * 1024, `the items leave room unused: the answer has ${filled} bytes`)

  // More are open than the call reads.
  updateState(github, (state) => {
    state.prs.push(...pulls(100, 150))
  })
  const more = await answerOf(sources)
  const {
    items: [first],
  } = more.pullRequests
  assert.deepEqual([first!.open!.omitted, first!.open!.atLeast], [98, true], 'the number left out is a lower bound')
  assert.deepEqual([answer.todo.unlisted.pullRequests.atLeast, more.todo.unlisted.pullRequests.atLeast], [undefined, true])
})

test('a publication that failed or goes on is not read as fine, failures that differ in numbers, in Artifact IDs or in the Workers left are one group, and no text shows an email', async (t) => {
  const review = {
    review: {
      work: 'w-1',
      number: 7,
      url: 'https://github.com/test/project/pull/7',
      repository: 'test/project',
      head: { repository: '/r', commit, tree: commit },
      mergeBase: commit,
      evidence: 'e',
      writers: [],
    },
  }
  const failedPost = (ago: number) => ({ type: 'published', at: at(ago), outcome: 'failed', reason: 'gh said ops@example.com is signed out' })
  const none = (list: string) => ({
    status: 'failed' as const,
    reason: `step idea failed: no Worker is left for x, tier.economy: ${list}; the pool ideas needs 2 reports and has 1`,
  })
  const kept = (n: number) => ({
    status: 'failed' as const,
    reason: `the text keeps no passage by its label, although the citation checks given to step 2 found ${n}`,
  })
  const cut = (one: string, two: string) => ({
    status: 'failed' as const,
    reason: `the Check gave no Verdict: the Check ended with SIGTERM while the Host was stopping; its output: sha256:${one.repeat(64)} (stdout), sha256:${two.repeat(64)} (stderr)`,
  })
  const publishing = { ...record(8, { status: 'succeeded' }), publishing: true }
  const works = [
    record(1, { status: 'succeeded' }, { title: 'Ask ops@example.com', admitted: review, later: [failedPost(0)] }),
    // It was published, and the last try to publish it again failed, a day after it ended.
    record(
      2,
      { status: 'succeeded' },
      { ago: 25 * HOUR, later: [{ type: 'published', at: at(25 * HOUR), outcome: 'opened', number: 7, url: review.review.url }, failedPost(0)] },
    ),
    record(
      3,
      { status: 'succeeded' },
      { admitted: review, later: [failedPost(0), { type: 'published', at: at(0), outcome: 'opened', number: 7, url: review.review.url }] },
    ),
    record(4, none('codex/1 (failed)')),
    record(5, none('codex/1 (out of quota), codex/2 (signed out)')),
    record(6, kept(46)),
    record(7, kept(1)),
    record(10, { status: 'failed', reason: 'ops1@example.com was refused' }),
    record(11, { status: 'failed', reason: 'ops2@example.com was refused' }),
    record(15, cut('a', '1')),
    record(16, cut('b', '2')),
    publishing,
    record(9, { status: 'failed', reason: 'long ago' }, { ago: 25 * HOUR }),
    // The first Work of a list item with the ID `schedule`, and the Works of two Firings.
    record(12, { status: 'succeeded' }, { admitted: { key: 'schedule/1' } }),
    record(13, { status: 'succeeded' }, { admitted: { key: 'schedule/watch/1' } }),
    record(14, { status: 'succeeded' }, { admitted: { key: 'schedule/watch/2/retry' } }),
  ]
  const cancelled = record(17, { status: 'cancelled', reason: 'a client cancelled the Work' })
  const apart = (await answerOf(sourcesOf(t, [cancelled]))).ended
  assert.deepEqual(
    [apart.submitted, apart.failures.items, apart.latest.items.map(({ status }) => status)],
    [{ succeeded: 0, failed: 0, notPublished: 0, cancelled: 1 }, [], ['cancelled']],
    'a cancelled Work is told, and is no failure',
  )
  const sources = sourcesOf(t, works)
  const { ended, running } = await answerOf(sources)
  assert.deepEqual(ended.submitted, { succeeded: 2, failed: 8, notPublished: 2, cancelled: 0 }, 'a Work that ended before the period is not counted')
  assert.deepEqual(ended.schedules, { succeeded: 2, failed: 0, notPublished: 0, cancelled: 0 })
  assert.deepEqual(
    ended.latest.items.map(({ id }) => id).filter((id) => works.slice(-3).some(({ view }) => view.id === id)),
    [works.at(-3)!.view.id],
    'a Work of a list item is listed, one of a Firing is not',
  )
  assert.equal((await answerOf(sources, 48)).ended.submitted.failed, 9)
  // The time of a group is that of its newest one, in either order; a publication counts from its failed attempt, not from the end of the Work.
  for (const answer of [ended, (await answerOf(sourcesOf(t, works.toReversed()))).ended])
    assert.deepEqual(answer.failures.items.map(({ reason, lastAt }) => [reason.slice(0, 7), lastAt]).sort(), [
      ['[email]', at(10 * 60_000)],
      ['gh said', at(0)],
      ['step id', at(4 * 60_000)],
      ['the Che', at(15 * 60_000)],
      ['the tex', at(6 * 60_000)],
    ])
  const id = (n: number) => works[n - 1]!.view.id
  assert.deepEqual(
    ended.failures.items.map(({ class: kind, reason, works }) => [kind, reason, works.items]),
    [
      ['not-published', 'gh said [email] is signed out', [id(1), id(2)]],
      ['no-worker', 'step idea failed: no Worker is left for x, tier.economy: <Workers>; the pool ideas needs 2 reports and has 1', [id(4), id(5)]],
      ['no-worker', 'the text keeps no passage by its label, although the citation checks given to step 2 found <number>', [id(6), id(7)]],
      ['no-worker', '[email] was refused', [id(8), id(9)]],
      [
        'no-worker',
        'the Check gave no Verdict: the Check ended with SIGTERM while the Host was stopping; its output: <artifact> (stdout), <artifact> (stderr)',
        [id(10), id(11)],
      ],
    ],
  )
  assert.deepEqual(
    ended.latest.items.slice(0, 3).map(({ id, title, status, reason }) => [id, title, status, reason]),
    [
      [id(1), 'Ask [email]', 'not-published', 'gh said [email] is signed out'],
      [id(2), 'A title', 'not-published', 'gh said [email] is signed out'],
      [id(3), 'A title', 'succeeded', undefined],
    ],
  )
  assert.deepEqual(
    running.items.map(({ id, waiting }) => [id, waiting]),
    [[publishing.view.id, 'the git host: its result is being published']],
  )
  assert.ok(!ended.latest.items.some(({ id }) => id === publishing.view.id), 'a Work is running or ended, never both')

  // The controller names a busy Account by its login: the answer names the Account.
  const busy = record(18)
  const named = sourcesOf(t, [busy], {
    facts: () => ({ works: [busy], accounts: [{ ref: 'codex/1', login: '/login/one' }], projects: [] }),
    show: () => ({ ...busy.view, waiting: 'an Account: /login/one runs 1 of 1 Attempts' }),
  })
  assert.equal((await answerOf(named)).running.items[0]!.waiting, 'an Account: codex/1 runs 1 of 1 Attempts')
})

test('notes that cannot be read are unknown with the reason, every other part stands, and the question that has waited longest is shown first, before every note that says in its own way that nothing is asked', async (t) => {
  const sources = sourcesOf(t, [record(1, { status: 'succeeded' })])
  const projects = join(sources.home, 'projects')
  const seen = async () => {
    const answer = await answerOf(sources)
    assert.equal(answer.ended.submitted.succeeded, 1)
    return answer.operator.asked
  }
  assert.deepEqual(await seen(), { items: [], omitted: 0 }, 'without notes nothing is unknown')

  for (const name of ['file', 'closed']) mkdirSync(join(projects, name), { recursive: true })
  writeFileSync(join(projects, 'README.md'), 'No notes of a Project.\n')
  writeFileSync(join(projects, 'file', 'HANDOFF.md'), '## Asked of the operator\n')
  chmodSync(join(projects, 'file', 'HANDOFF.md'), 0)
  chmodSync(join(projects, 'closed'), 0)
  t.after(() => {
    for (const path of [projects, join(projects, 'closed')])
      try {
        chmodSync(path, 0o700)
      } catch {}
  })
  const unread = 'the notes do not tell: HANDOFF.md could not be read (EACCES)'
  assert.deepEqual((await seen()).items.map(({ project, unknown }) => [project, unknown]).sort(), [
    ['closed', unread],
    ['file', unread],
  ])

  chmodSync(projects, 0)
  assert.deepEqual(await seen(), { items: [], omitted: 0, unknown: 'the notes do not tell: projects in the Host home could not be listed (EACCES)' })
  chmodSync(projects, 0o700)
  chmodSync(join(projects, 'closed'), 0o700)
  rmSync(projects, { recursive: true })
  writeFileSync(projects, '')
  assert.deepEqual(await seen(), { items: [], omitted: 0, unknown: 'the notes do not tell: projects in the Host home could not be listed (ENOTDIR)' })

  // Eight that ask, and more that ask nothing, one changed last and the others long ago. A question waits since the time it says, else since its file changed.
  rmSync(projects)
  const note = (name: string, text: string, changed: number) => {
    mkdirSync(join(projects, name), { recursive: true })
    writeFileSync(join(projects, name, 'HANDOFF.md'), `## Asked of the operator\n\n${text}\n`)
    utimesSync(join(projects, name, 'HANDOFF.md'), new Date(now - changed), new Date(now - changed))
  }
  const asked = (ago: number) => `- ${at(ago).slice(0, 16).replace('T', ' ')} UTC: Which machine?`
  for (let n = 1; n <= 6; n++) note(`asks-${n}`, asked(n * HOUR), (8 - n) * 60_000)
  note('asks-7', '- Nothing moves until you name a machine.', 7 * HOUR)
  note('asks-8', `${asked(HOUR / 2)}\n${asked(8 * HOUR)}`, 60_000)
  note('nothing', '- Nothing.', 0)
  const quiet = ['- Nothing.', '* Nothing.', '- Nothing now.', '1. None at the moment.', '_Nothing is asked._', '(none)', 'No open questions.', 'N/A']
  quiet.forEach((text, n) => note(`quiet-${n}`, text, (9 + n) * HOUR))
  const { items, omitted } = await seen()
  assert.deepEqual([items.map(({ project }) => project), omitted], [[8, 7, 6, 5, 4, 3, 2, 1].map((n) => `asks-${n}`), 1 + quiet.length])
  assert.equal(items.find(({ project }) => project === 'asks-7')!.changedAt, new Date(now - 7 * HOUR).toISOString())
})

/** Sources whose Project `repo` publishes to test/project; `prs` are what the git host has. */
function board(
  t: TestContext,
  works: Work[],
  prs: { number: number; state: 'OPEN' | 'CLOSED' | 'MERGED'; mergedAt?: string; mergeCommit?: { oid: string } }[],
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
    // The post of a research round is a comment on a pull request that is not the Work's.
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
  ]
  const id = (n: number) => works[n - 1]!.view.id
  const merged = { state: 'MERGED' as const, mergedAt: '2026-12-01T00:00:00Z' }
  const { sources, github } = board(t, works, [
    { number: 1, ...merged, mergedAt: at(HOUR) },
    { number: 2, ...merged, mergedAt: at(2 * HOUR) },
    { number: 3, state: 'OPEN' },
    ...[4, 5, 6, 7].map((number) => ({ number, state: 'CLOSED' as const })),
  ])
  const today = at(0).slice(0, 10)
  const long = 'By hand '.repeat(40).trim()
  const rows: [id: string, fields: string, state: string, because: string, unknown?: string][] = [
    [
      'done-first',
      `done: ${today}, waiting: Why?, works: [${id(3)}], pulls: [4]`,
      'done',
      `done on ${today}, says the list; its last Work ${id(3)} failed`,
      `its last Work ${id(3)} failed; ERROR; else waiting: Why?`,
    ],
    ['done-and-runs', `done: ${today}, works: [${id(1)}]`, 'in progress', `${id(1)} runs; the list says done on ${today}`],
    ['done-and-open', `done: 2026-01-01, pulls: [3]`, 'in progress', '#3 is open; the list says done on 2026-01-01', 'ERROR'],
    [
      'all-merged',
      `works: [${id(4)}], pulls: [2], waiting: Why?, doing: By hand`,
      'done',
      `#2, #1 are merged, the last on ${at(HOUR).slice(0, 10)}`,
      'ERROR; else waiting: Why?',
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
      `waiting: ops@example.com?, works: [${id(1)}], doing: By hand`,
      'in progress',
      `${id(1)} runs; By hand; the list says it waits for: [email]?`,
    ],
    ['waits-open', 'waiting: May I merge?, pulls: [3]', 'waiting', 'May I merge?', 'ERROR; else waiting: May I merge?'],
    ['waits-after', `waiting: Which machine?, works: [${id(3)}]`, 'waiting', `its last Work ${id(3)} failed; Which machine?`],
    ['more-waits', 'waiting: Why?, more: true, pulls: [1]', 'waiting', 'Why?'],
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
    ['no-pull-request', `works: [${id(3)}, ${id(2)}]`, 'in progress', `${id(2)} succeeded without a pull request; nothing further is linked`],
    ['round', `works: [${id(6)}]`, 'done', `${id(6)} succeeded on ${at(6 * 60_000).slice(0, 10)} and changes no repository`],
    ['more', 'more: true, pulls: [1]', 'in progress', '#1 is merged; nothing further is linked', 'ERROR'],
    ['failed', `works: [${id(3)}]`, 'to do', `its last Work ${id(3)} failed`],
    ['cancelled', `works: [${id(10)}]`, 'to do', `its last Work ${id(10)} was cancelled`],
    ['closed', 'pulls: [1, 4]', 'to do', '#1 is merged; #4 is closed', 'ERROR'],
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
  ]
  // Works are given newest last: the last Work of an item is the one admitted last.
  works.reverse()
  /** In the order of the rows; two answers, since one has no room for all of them. */
  const hand = new Map<string, string>()
  const seen = async () => {
    hand.clear()
    const all = new Map<string, string[]>()
    for (const part of [rows.slice(0, 14), rows.slice(14)]) {
      todo(
        sources.home,
        'repo',
        `items:\n${part.map(([id, fields]) => `  - { id: ${id}, title: The ${id} of ops@example.com, when: soon, ${fields} }\n`).join('')}`,
      )
      const items = listOf(await answerOf(sources)).list!.items
      for (const { id, title, when, state, because } of items) {
        assert.deepEqual([title, when], [`The ${id} of [email]`, 'soon'])
        all.set(id, [state, because])
      }
      const listed = (await todoOf(sources)).items!
      const same = (rows: typeof items) =>
        rows.map(({ id, title, when, state, because, released }) => ({ id, title, when, state, because, released })).sort((a, b) => a.id.localeCompare(b.id))
      assert.deepEqual(same(listed), same(items), 'todo.list and status never differ')
      for (const { id, byHand } of listed) if (byHand !== undefined) hand.set(id, byHand)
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
  assert.deepEqual(
    Object.fromEntries(hand),
    {
      'done-first': 'done',
      'done-and-more': 'done',
      'done-and-failed': 'done',
      'waits-open': 'waiting',
      'waits-after': 'waiting',
      'more-waits': 'waiting',
      'by-hand': 'doing',
      'doing-and-no-pull-request': 'doing',
    },
    'what a Work or a pull request says is not said by hand',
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
})

/** What both answers say of each item of `repo`, which are the same: its state and `because`. */
async function boardOf(sources: Sources): Promise<Record<string, string>> {
  const shown = (items: { id: string; state: string; because: string }[]) =>
    Object.fromEntries(items.map(({ id, state, because }) => [id, `${state}: ${because}`]).sort())
  const seen = shown(listOf(await answerOf(sources)).list!.items)
  assert.deepEqual(shown((await todoOf(sources, { earlier: true })).items!), seen)
  return seen
}
const listing = (rows: string[]) => `items:\n${rows.map((row) => `  - { title: T, when: soon, id: ${row} }\n`).join('')}`
const idOf = (n: number) => record(n).view.id

test('a wait ends by itself once all that `until` names has come, a day at its start in the time zone of the Host, and then its text counts no more', async (t) => {
  const { TZ } = process.env
  t.after(() => {
    if (TZ === undefined) delete process.env.TZ
    else process.env.TZ = TZ
  })
  process.env.TZ = 'Asia/Ho_Chi_Minh'
  const day = Date.parse('2027-01-08T00:00:00+07:00')
  t.mock.timers.enable({ apis: ['Date'], now: day - 1 })
  const failed = record(3, { status: 'failed', reason: 'x' })
  const works = [record(1), record(2), failed]
  const { sources, github } = board(t, works, [
    { number: 7, state: 'OPEN' },
    { number: 8, state: 'OPEN' },
  ])
  const setPull = (number: number) =>
    updateState(github, (state) => {
      Object.assign(
        state.prs.find((pr: { number: number }) => pr.number === number),
        { state: 'MERGED', mergedAt: '2027-01-07T00:00:00Z' },
      )
    })
  const text = listing([
    `pull, waiting: Which?, until: ["#7"], works: [${idOf(3)}]`,
    `day, waiting: Which?, until: [2027-01-08], works: [${idOf(3)}]`,
    `work, waiting: Which?, until: [${idOf(1)}], works: [${idOf(3)}]`,
    `item, waiting: Which?, until: [first], works: [${idOf(3)}]`,
    `all, until: ["#7", 2027-01-08, ${idOf(1)}, first], pulls: [7]`,
    'first, pulls: [8]',
    // A running Work comes before the wait, and `done` ends it.
    `runs, waiting: Which?, until: ["#8"], works: [${idOf(2)}]`,
    'closed, waiting: Which?, until: ["#8"], done: 2027-01-07',
    // None is named, so the text holds as it does alone.
    'none, waiting: Which?, until: []',
  ])
  todo(sources.home, 'repo', text)
  const [stopped, still] = [`its last Work ${idOf(3)} failed`, 'waiting: ']
  const rest = {
    closed: 'done: done on 2027-01-07, says the list',
    none: 'waiting: Which?',
    runs: `in progress: ${idOf(2)} runs; the list says it waits for: Which?; #8 is open`,
  }
  assert.deepEqual(await boardOf(sources), {
    ...rest,
    all: `waiting: #7 is open; 2027-01-08 has not begun; ${idOf(1)} runs and 1 more`,
    day: `${still}${stopped}; Which?; 2027-01-08 has not begun`,
    first: 'in progress: #8 is open',
    item: `${still}${stopped}; Which?; the item first is not done (in progress)`,
    pull: `${still}${stopped}; Which?; #7 is open`,
    work: `${still}${stopped}; Which?; ${idOf(1)} runs`,
  })

  setPull(7)
  t.mock.timers.setTime(day)
  // It succeeded, and its result is still being published.
  works[0] = { ...record(1, { status: 'succeeded' }), publishing: true }
  const come = `to do: ${stopped}`
  const second = await boardOf(sources)
  assert.deepEqual([second.pull, second.day, second.work], [come, come, `${still}${stopped}; Which?; ${idOf(1)} runs`])
  // Its own pull request is merged, and still it waits for the rest.
  assert.equal(second.all, `waiting: ${idOf(1)} runs; the item first is not done (in progress)`)

  works[0] = record(1, { status: 'succeeded' })
  setPull(8)
  const merged = (number: number) => `done: #${number} is merged, the last on 2027-01-07`
  assert.deepEqual(await boardOf(sources), {
    ...rest,
    runs: `in progress: ${idOf(2)} runs`,
    all: merged(7),
    first: merged(8),
    ...{ day: come, item: come, pull: come, work: come },
  })
  assert.equal(readFileSync(join(sources.home, 'projects', 'repo', 'TODO.yml'), 'utf8'), text)
})

test('what can never come keeps an item waiting and is named first, and a long text does not hide it', async (t) => {
  const works = [record(1, { status: 'failed', reason: 'x' }), record(2, { status: 'cancelled', reason: 'x' }), record(3)]
  const { sources, github } = board(t, works, [
    { number: 7, state: 'CLOSED' },
    { number: 8, state: 'OPEN' },
  ])
  const long = 'Which? '.repeat(60).trim()
  const today = at(0).slice(0, 10)
  todo(
    sources.home,
    'repo',
    listing([
      'closed, until: ["#8", "#7"]',
      `failed, until: [${idOf(1)}]`,
      `cancelled, until: [${idOf(2)}]`,
      'no-work, until: [w-ffffffffffffffff]',
      'no-item, until: [nowhere]',
      'one, until: [other]',
      'other, until: [one]',
      // A circle of three, one of which runs, and one item that waits for a part of it.
      `a, until: [b], works: [${idOf(3)}]`,
      'b, until: [c]',
      'c, until: [a]',
      'outside, until: [b]',
      // `done` on one opens a circle.
      'freed, until: [freeing]',
      `freeing, until: [freed], done: ${today}`,
      `long, waiting: "${long}", until: ["#7"]`,
      'unread, until: ["#99"]',
      // It waits for an item that waits for what can never come, also through a third one.
      'behind, until: ["#8", closed]',
      'far-behind, until: ["#8", behind]',
      // The form of a day or of a Work ID is never an item, also where one has it as its `id`; an entry given twice is one.
      '2999-01-08, until: [2999-01-08, 2999-01-08]',
      'w-eeeeeeeeeeeeeeee, pulls: [8]',
      'by-form, until: [w-eeeeeeeeeeeeeeee]',
    ]),
  )
  const seen = await boardOf(sources)
  const circle = (id: string) => `the item ${id} can never be done: it waits in or for a circle of items that wait for each other`
  const { long: cut, ...others } = seen
  assert.deepEqual(others, {
    closed: 'waiting: #7 is closed without a merge; #8 is open',
    failed: `waiting: ${idOf(1)} failed`,
    cancelled: `waiting: ${idOf(2)} was cancelled`,
    'no-work': 'waiting: the Host holds no Work w-ffffffffffffffff',
    'no-item': 'waiting: the list has no item nowhere',
    one: 'waiting: the item other and this one wait for each other',
    other: 'waiting: the item one and this one wait for each other',
    a: `in progress: ${idOf(3)} runs; the list says it waits for: ${circle('b')}`,
    b: `waiting: ${circle('c')}`,
    c: `waiting: ${circle('a')}`,
    outside: `waiting: ${circle('b')}`,
    freed: 'to do: nothing is linked',
    freeing: `done: done on ${today}, says the list`,
    unread: 'waiting: #99 is unknown: test/project has no pull request #99',
    behind: 'waiting: the item closed can never be done: it waits for what can never come; #8 is open',
    'far-behind': 'waiting: the item behind can never be done: it waits for what can never come; #8 is open',
    '2999-01-08': 'waiting: 2999-01-08 has not begun',
    'w-eeeeeeeeeeeeeeee': 'in progress: #8 is open',
    'by-form': 'waiting: the Host holds no Work w-eeeeeeeeeeeeeeee',
  })
  assert.match(cut!, /^waiting: Which\? .*…; #7 is closed without a merge$/)

  updateState(github, (state) => {
    state.mode = 'unreachable'
  })
  assert.equal((await boardOf(sources)).closed, 'waiting: #8 is unknown: could not reach github.com; #7 is unknown: could not reach github.com')
})

test('an item says the same on a page of its own as in `status`, however far what it waits for is, and the git host is asked once', async (t) => {
  const { sources, github } = board(
    t,
    [],
    [
      { number: 7, state: 'OPEN' },
      { number: 8, state: 'OPEN' },
    ],
  )
  const { home } = sources
  const count = 12_000
  todo(home, 'repo', listing(['first, until: [second, "#8"]', 'second, until: [third]', 'third, pulls: [7]']))
  const page = async () => (await todoOf(sources, { limit: 1 })).items!.map(({ state, because }) => ({ state, because }))
  const inStatus = async () =>
    listOf(await answerOf(sources))
      .list!.items.filter(({ id }) => id === 'first')
      .map(({ state, because }) => ({ state, because }))
  const before = await page()
  assert.deepEqual(before, [{ state: 'waiting', because: 'the item second is not done (waiting); #8 is open' }])
  assert.deepEqual(await inStatus(), before)
  updateState(github, (state) => {
    state.calls = []
    for (const pr of state.prs) Object.assign(pr, { state: 'MERGED', mergedAt: at(HOUR) })
  })
  assert.deepEqual(await page(), [{ state: 'waiting', because: 'the item second is not done (to do)' }], 'what it waits for has come, and nothing closes it')
  assert.deepEqual(
    readState(github).calls.map(({ args }: { args: string[] }) => args.join(' ').match(/pullRequest\(number: \d+\)/g)),
    [['pullRequest(number: 8)', 'pullRequest(number: 7)']],
  )
  assert.deepEqual(await inStatus(), await page())

  // A chain through the whole list is followed to its end, one item after the other.
  todo(home, 'repo', listing(Array.from({ length: count }, (_, n) => `i${n}, ${n === count - 1 ? 'pulls: [7]' : `until: [i${n + 1}]`}`)))
  assert.deepEqual(await page(), [{ state: 'waiting', because: 'the item i1 is not done (waiting)' }])
})

test('an item that holds nothing but answers is done when the last one ended, unless `more`, `doing`, a wait, a pull request or a stop holds it', async (t) => {
  const answer = (n: number, id: string, later: object[] = []) =>
    record(
      n,
      { status: 'succeeded' },
      { later, admitted: { workflow: { id, version: 1, steps: [{ id: 'report', kind: 'worker', capability: 'x', produces: 'text' }] } } },
    )
  const works = [
    record(5, { status: 'succeeded' }, { admitted: { ...change, key: 'k5' } }),
    record(4, undefined),
    answer(3, 'research', [{ ...published(3), outcome: 'failed', reason: 'x', number: undefined, url: undefined }]),
    answer(2, 'investigate'),
    answer(1, 'research'),
    record(10, { status: 'failed', reason: 'x' }, { admitted: { ...change, key: 'k10' } }),
    record(11, { status: 'succeeded' }, { admitted: { ...change, key: 'k11' }, later: [{ type: 'published', at: at(0), outcome: 'failed', reason: 'x' }] }),
    record(12, { status: 'succeeded' }, { admitted: { ...change, key: 'k12' }, later: [published(7)] }),
    // It reads the pull request of a change that no item below holds.
    record(
      9,
      { status: 'succeeded' },
      {
        admitted: {
          review: {
            work: idOf(12),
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
  ]
  const { sources } = board(t, works, [
    { number: 6, state: 'CLOSED' },
    { number: 7, state: 'OPEN' },
    { number: 8, state: 'MERGED', mergedAt: at(HOUR) },
  ])
  const [research, investigate, development] = [idOf(1), idOf(2), idOf(5)]
  const today = at(60_000).slice(0, 10)
  todo(
    sources.home,
    'repo',
    listing([
      `research, works: [${investigate}, ${research}]`,
      // Not every Work of these is held and an answer.
      `review, works: [${idOf(9)}]`,
      `after-review, works: [${idOf(9)}, ${research}]`,
      `after-change, works: [${development}, ${research}]`,
      `after-failed, works: [${idOf(10)}, ${research}]`,
      `after-unpublished, works: [${idOf(11)}, ${investigate}]`,
      `not-held, works: [${research}, w-ffffffffffffffff]`,
      `investigate, works: [${investigate}]`,
      `merged, works: [${research}], pulls: [8]`,
      `more, works: [${research}], more: true`,
      `doing, works: [${research}], doing: By hand`,
      `waits, works: [${research}], waiting: Which?`,
      `until, works: [${research}], until: ["#7"]`,
      // What it waited for has come, so neither the text holds it nor is `done` what closes it.
      `come, works: [${research}], waiting: Which?, until: ["#8"]`,
      `said, works: [${research}], done: ${today}`,
      `open, works: [${research}], pulls: [7]`,
      `closed, works: [${research}], pulls: [6]`,
      `runs, works: [${research}, ${idOf(4)}]`,
      `unposted, works: [${idOf(3)}]`,
      `development, works: [${development}]`,
    ]),
  )
  const nothing = (id: string) => `in progress: ${id} succeeded without a pull request; nothing further is linked`
  assert.deepEqual(await boardOf(sources), {
    research: `done: ${research} succeeded on ${today} and changes no repository`,
    investigate: `done: ${investigate} succeeded on ${at(120_000).slice(0, 10)} and changes no repository`,
    review: nothing(idOf(9)),
    'after-review': nothing(research),
    'after-change': nothing(research),
    'after-failed': nothing(research),
    'after-unpublished': nothing(investigate),
    'not-held': `in progress: the Host holds no Work w-ffffffffffffffff; ${research} succeeded without a pull request; nothing further is linked`,
    merged: `done: #8 is merged, the last on ${at(HOUR).slice(0, 10)}`,
    more: nothing(research),
    doing: 'in progress: By hand',
    waits: 'waiting: Which?',
    until: 'waiting: #7 is open',
    come: `done: ${research} succeeded on ${today} and changes no repository`,
    said: `done: done on ${today}, says the list`,
    open: 'in progress: #7 is open',
    closed: nothing(research),
    runs: `in progress: ${idOf(4)} runs`,
    unposted: `to do: the result of its last Work ${idOf(3)} was not published`,
    development: nothing(development),
  })
  const items = new Map((await todoOf(sources)).items!.map((item) => [item.id, item]))
  assert.deepEqual(
    ['research', 'investigate', 'merged'].map((id) => items.get(id)!.doneAt),
    [at(60_000), at(120_000), at(60_000)],
  )
  assert.deepEqual(
    ['research', 'doing', 'waits', 'until', 'come', 'said'].map((id) => items.get(id)!.byHand),
    [undefined, 'doing', 'waiting', undefined, undefined, undefined],
    'only `doing` keeps an answered item open, and a wait for facts rests on no words',
  )
})

test('a Work submitted with the key of an item moves it, as do its repair and its review; what belongs to no item is named', async (t) => {
  const keyed = (n: number, key: string, project: string, more: object = {}) => record(n, undefined, { admitted: { ...change, project, key, ...more } })
  const target = { number: 7, url: 'https://github.com/test/project/pull/7', repository: 'test/project' }
  const ninth = { work: record(14).view.id, branch: 'b', number: 9, url: 'https://github.com/test/project/pull/9', repository: 'test/project' }
  const review = { ...target, head: change.base, mergeBase: commit, evidence: 'e', writers: [] }
  const works = [
    keyed(9, 'mine/1', 'repo'),
    keyed(8, 'theirs/1', 'other'),
    keyed(7, 'mine/x', 'repo'),
    keyed(6, 'schedule/watch/1', 'repo'),
    keyed(5, 'closed/1', 'bad'),
    // It was admitted before the repair that brings the Work both repair, so it is not of the item.
    record(20, undefined, { ago: 13.5 * 60_000, admitted: { ...change, key: 'k20', repair: ninth } }),
    // The item has a repair and not the Work it repairs: the next repair of that one, a review of it and its pull request are of the item too.
    record(14, { status: 'succeeded' }, { admitted: { ...change, key: 'k14' }, later: [{ ...published(9), at: at(HOUR) }] }),
    keyed(13, 'again/1', 'repo', { repair: ninth }),
    record(12, { status: 'failed', reason: 'x' }, { admitted: { ...change, key: 'k12', repair: ninth } }),
    record(11, { status: 'succeeded' }, { admitted: { review: { ...review, work: record(14).view.id, number: 9, url: ninth.url } } }),
    record(4, { status: 'succeeded' }, { admitted: { ...change, key: 'repaired/1' }, later: [published(7)] }),
    keyed(3, 'k3', 'repo', { repair: { work: record(4).view.id, branch: 'b', ...target } }),
    record(2, undefined, { admitted: { review: { work: record(3).view.id, ...review } } }),
  ]
  const failed = { status: 'failed' as const, reason: 'x' }
  const unpublished = { type: 'published', outcome: 'failed', reason: 'x' }
  // What ended unnoticed, after all that runs: the last to end first. One of a Schedule, of an item, of long ago or that went well is not named.
  works.push(
    record(30, failed, { ago: 30 * HOUR }),
    record(31, failed, { ago: 8 * 24 * HOUR }),
    record(32, failed, { ago: 30 * HOUR, admitted: { key: 'schedule/watch/2' } }),
    record(33, { status: 'succeeded' }, { ago: 9 * 24 * HOUR, admitted: change, later: [{ ...unpublished, at: at(20 * HOUR) }] }),
    record(34, failed, { ago: 30 * HOUR, admitted: { ...change, key: 'mine/2' } }),
    record(35, { status: 'succeeded' }, { ago: 30 * HOUR }),
    record(36, failed, { ago: 30 * HOUR, admitted: { ...change, project: 'bad' } }),
  )
  // Three changes of no item: the last repair made good what failed or was not published in the first, failed in the second, where an earlier one went well, and still runs in the third.
  const repairOf = (n: number) => ({ ...change, key: `r${n}`, repair: { ...target, work: record(n).view.id, branch: 'b' } })
  works.push(
    record(40, { status: 'succeeded' }, { ago: 60 * HOUR, admitted: { ...change, key: 'k40' }, later: [{ ...unpublished, at: at(60 * HOUR) }] }),
    record(41, failed, { ago: 50 * HOUR, admitted: repairOf(40) }),
    record(42, { status: 'succeeded' }, { ago: 40 * HOUR, admitted: repairOf(40) }),
    record(43, { status: 'succeeded' }, { ago: 60 * HOUR, admitted: { ...change, key: 'k43' } }),
    record(44, { status: 'succeeded' }, { ago: 50 * HOUR, admitted: repairOf(43) }),
    record(45, failed, { ago: 40 * HOUR, admitted: repairOf(43) }),
    record(49, failed, { ago: 55 * HOUR, admitted: repairOf(43) }),
    record(46, { status: 'succeeded' }, { ago: 60 * HOUR, admitted: { ...change, key: 'k46' } }),
    record(47, failed, { ago: 35 * HOUR, admitted: repairOf(46) }),
    record(48, undefined, { admitted: repairOf(46) }),
  )
  const id = (n: number) => `w-${String(n).padStart(16, '0')}`
  const { sources, github } = board(
    t,
    works,
    [
      { number: 7, state: 'OPEN' },
      { number: 8, state: 'OPEN' },
      { number: 9, state: 'OPEN' },
    ],
    ['other', 'bad'],
  )
  todo(sources.home, 'repo', 'items:\n' + ['idle', 'theirs', 'repaired', 'mine', 'again'].map((one) => `  - { id: ${one}, title: T, when: soon }\n`).join(''))
  todo(sources.home, 'bad', 'items: none\n')
  const answer = await answerOf(sources)
  assert.deepEqual(
    listOf(answer).list!.items.map(({ id, state, because }) => [id, state, because]),
    [
      ['repaired', 'in progress', `${id(3)}, ${id(2)} run; #7 is open`],
      ['mine', 'in progress', `${id(9)} runs`],
      ['again', 'in progress', `its last Work ${id(12)} failed; ${id(13)} runs; #9 is open`],
      ['idle', 'to do', 'nothing is linked'],
      ['theirs', 'to do', 'nothing is linked'],
    ],
    'what is in progress first, each part in the order of the file',
  )
  const behind = async () => new Map((await todoOf(sources)).items!.map((item) => [item.id, item]))
  const development = (n: number, status: string, more: object = {}) => ({ id: id(n), workflow: 'development', status, ...more })
  const open = (number: number) => ({ repository: 'test/project', number, state: 'open' })
  // Newest first: a review and a repair name what they read or repair.
  const found = await behind()
  assert.deepEqual(found.get('repaired')!.works, [
    { id: id(2), workflow: 'brainstorm', status: 'running', reviews: id(3) },
    development(3, 'running', { repairs: id(4) }),
    development(4, 'succeeded'),
  ])
  assert.deepEqual(found.get('repaired')!.pulls, [open(7)])
  assert.deepEqual(found.get('again')!.works, [
    { id: id(11), workflow: 'brainstorm', status: 'succeeded', reviews: id(14) },
    development(12, 'failed', { repairs: id(14) }),
    development(13, 'running', { repairs: id(14) }),
  ])
  assert.deepEqual([found.get('again')!.pulls, found.get('idle')!.works, found.get('idle')!.pulls], [[open(9)], [], []])

  // The Work of a Schedule was submitted by no Coordinator, and what the list of `bad` names is not known.
  assert.deepEqual(answer.todo.unlisted, {
    works: { items: [id(48), id(20), id(8), id(7), id(33), id(30), id(47), id(45), id(49)], omitted: 0 },
    pullRequests: { items: ['test/project#8'], omitted: 0 },
  })

  updateState(github, (state) => {
    state.mode = 'unreachable'
  })
  assert.equal((await answerOf(sources)).todo.unlisted.unknown, 'the open pull requests of test/project were not read', 'none named is not none open')
  assert.deepEqual((await behind()).get('repaired')!.pulls, [{ repository: 'test/project', number: 7, unknown: 'could not reach github.com' }])
  // A Project that publishes nowhere has no repository to name.
  todo(sources.home, 'other', 'items:\n  - { id: a, title: T, when: soon, pulls: [7] }\n')
  assert.deepEqual((await todoOf(sources, { project: 'other' })).items![0]!.pulls, [
    { number: 7, unknown: 'the pull requests of the Project other, which has no destination, were not read' },
  ])

  updateState(github, (state) => {
    delete state.mode
  })
  todo(sources.home, 'repo', 'items: none\n')
  assert.deepEqual(
    (await answerOf(sources)).todo.unlisted,
    { works: { items: [id(8), id(30)], omitted: 0 }, pullRequests: { items: [], omitted: 0 } },
    'a list that cannot be read may name them',
  )
})

test('more items do not make `status` look through the Works more often, and each still gets its Works', async (t) => {
  let reads = 0
  // Every fourth is a repair of one Work, every fourth has the key of an item; the last one is of the item 0.
  const plain = Array.from({ length: 1000 }, (_, n) =>
    record(n, n === 0 ? undefined : { status: 'failed', reason: 'x' }, {
      ago: n * 60_000,
      admitted:
        n % 4 === 0
          ? { ...change, repair: { work: record(999).view.id, branch: 'b', number: 7, url: 'u', repository: 'test/project' } }
          : n % 4 === 1
            ? { project: 'repo', key: `item-${n % 200}/${n}` }
            : {},
    }),
  )
  const works = plain.map(
    (one) =>
      new Proxy(one, {
        get: (target, field) => {
          reads++
          return Reflect.get(target, field)
        },
      }),
  )
  const sources = sourcesOf(t, works)
  sources.work.facts = () => ({ works, accounts: [], projects: [{ name: 'repo', path: sources.home }] })
  const readsWith = async (items: number) => {
    // The first item names the repaired Work, and so has its repairs.
    todo(
      sources.home,
      'repo',
      `items:\n${Array.from({ length: items }, (_, n) => `  - { id: item-${n}, title: T, when: soon${n === 0 ? `, works: [${record(999).view.id}]` : ''} }\n`).join('')}`,
    )
    reads = 0
    const { list } = listOf(await answerOf(sources))
    return { reads, items: list!.items }
  }
  const few = await readsWith(2)
  const many = await readsWith(200)
  assert.ok(many.reads - few.reads < 10 * works.length, `198 items more took ${many.reads - few.reads} reads more of ${works.length} Works`)
  assert.deepEqual(
    many.items.slice(0, 3).map(({ id, state, because }) => [id, state, because]),
    [
      ['item-0', 'in progress', `${record(0).view.id} runs`],
      ['item-1', 'to do', `its last Work ${record(1).view.id} failed`],
      ['item-2', 'to do', 'nothing is linked'],
    ],
  )
})

test('a done item says whether the Host runs what was merged, and leaves the answer 7 days after the last merge or the done date', async (t) => {
  const DAY = 24 * HOUR
  const day = (ago: number) => at(ago).slice(0, 10)
  const failed = record(1, { status: 'failed', reason: 'x' })
  const { sources } = board(t, [failed], [])
  const { home, root } = sources
  repositoryAt(root, 'test/project')
  const git = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@localhost', ...args], { encoding: 'utf8' })
    assert.equal(status, 0, stderr)
    return stdout.trim()
  }
  const commitOne = () => {
    git('commit', '--quiet', '--allow-empty', '-m', 'c')
    return git('rev-parse', 'HEAD')
  }
  const inside = commitOne()
  const runs = commitOne()
  const ahead = commitOne()
  git('checkout', '--quiet', runs)
  const merged = (number: number, oid: string, ago = HOUR) => ({
    number,
    title: 'T',
    url: 'u',
    isDraft: false,
    state: 'MERGED',
    mergedAt: at(ago),
    mergeCommit: { oid },
  })
  updateState(process.env.FAKE_GH_STATE!, (state) => {
    // The Host's clone holds nothing of a commit merged after its last fetch.
    state.prs = [
      merged(1, inside),
      merged(2, ahead),
      merged(3, commit),
      merged(4, inside, 7 * DAY - HOUR),
      merged(5, inside, 7 * DAY + HOUR),
      { ...merged(6, ''), mergeCommit: null },
    ]
  })
  const items = [
    'has, pulls: [1]',
    'ahead, pulls: [1, 2]',
    'ahead-at-least, pulls: [2, 6]',
    'not-known, pulls: [6]',
    'unfetched, pulls: [3]',
    'recent, pulls: [5, 4]',
    'old, pulls: [5]',
    `by-date, done: ${day(5 * DAY)}`,
    `by-old-date, done: ${day(8 * DAY)}`,
    `merged-later, done: ${day(8 * DAY)}, pulls: [1]`,
    `failed-later, done: ${day(8 * DAY)}, works: [${failed.view.id}]`,
  ]
  /** Two answers, since one shows five done items of a list. */
  const seen = async () => {
    const all: unknown[] = []
    let earlier = 0
    for (const part of [items.slice(0, 5), items.slice(5)]) {
      todo(home, 'repo', `items:\n${part.map((one) => `  - { title: T, when: soon, id: ${one} }\n`).join('')}`)
      const list = listOf(await answerOf(sources)).list!
      all.push(...list.items.map(({ id, state, released }) => [id, state, released]))
      earlier += list.doneEarlier
    }
    return [all, earlier]
  }
  todo(home, 'repo', `items:\n${items.map((one) => `  - { title: T, when: soon, id: ${one} }\n`).join('')}`)
  /** Every page; a done item that is old is counted on the page it would stand on. */
  const pages = async (params: object) => {
    const ids: string[] = []
    let earlier = 0
    let after: string | undefined
    do {
      const page = await todoOf(sources, { limit: 4, ...params, ...(after === undefined ? {} : { after }) })
      ids.push(...page.items!.map(({ id, released }) => `${id} ${released}`))
      earlier += page.doneEarlier!
      after = page.next
    } while (after !== undefined)
    return { ids, earlier }
  }
  const all = [
    'has yes',
    'ahead no',
    'ahead-at-least no',
    'not-known unknown',
    'unfetched no',
    'recent yes',
    'old yes',
    'by-date undefined',
    'by-old-date undefined',
    'merged-later yes',
    'failed-later undefined',
  ]
  assert.deepEqual(await pages({}), { ids: all.filter((one) => !/^(old|by-old-date) /.test(one)), earlier: 2 })
  assert.deepEqual(await pages({ earlier: true }), { ids: all, earlier: 0 })
  // Each done item says when it was done, and one that a program found and that is left out for its age is still told of.
  todo(
    home,
    'repo',
    `items:\n${items.map((one) => `  - { title: T, when: soon, id: ${one}${/^(old|by-date)\b/.test(one) ? ', found: 2026-01-02' : ''} }\n`).join('')}  - { title: T, when: soon, id: open }\n`,
  )
  const told = async (params: object) => {
    const { items, doneEarlier, foundEarlier } = await todoOf(sources, params)
    return [
      items!.filter(({ id }) => ['has', 'old', 'by-date', 'open'].includes(id)).map(({ id, found, doneAt }) => [id, found, doneAt]),
      doneEarlier,
      foundEarlier,
    ]
  }
  const { prs } = readState(process.env.FAKE_GH_STATE!)
  const [has, byDate, open0] = [
    ['has', undefined, prs[0].mergedAt],
    ['by-date', '2026-01-02', day(5 * DAY)],
    ['open', undefined, undefined],
  ]
  assert.deepEqual(await told({}), [[has, byDate, open0], 2, 1])
  assert.deepEqual(await told({ earlier: true }), [[has, ['old', '2026-01-02', prs[4].mergedAt], byDate, open0], 0, undefined])
  todo(home, 'repo', `items:\n${items.map((one) => `  - { title: T, when: soon, id: ${one} }\n`).join('')}`)
  // One question to the git host for a page, about its pull requests alone, and none about the open ones.
  updateState(process.env.FAKE_GH_STATE!, (state) => {
    state.calls = []
  })
  await todoOf(sources, { limit: 1, after: 'has' })
  const { calls } = readState(process.env.FAKE_GH_STATE!)
  assert.deepEqual(
    calls.map(({ args }: { args: string[] }) => args.join(' ').match(/pullRequest\(number: \d+\)/g)),
    [['pullRequest(number: 1)', 'pullRequest(number: 2)']],
  )
  await assert.rejects(todoOf(sources, { after: 'gone' }), { code: 'not_found', message: /^after: .* has no item gone/ })
  assert.deepEqual(
    await seen(),
    [
      [
        ['has', 'done', 'yes'],
        ['ahead', 'done', 'no'],
        ['ahead-at-least', 'done', 'no'],
        ['not-known', 'done', 'unknown'],
        ['unfetched', 'done', 'no'],
        ['failed-later', 'done', undefined],
        ['merged-later', 'done', 'yes'],
        ['by-date', 'done', undefined],
        ['recent', 'done', 'yes'],
      ],
      2,
    ],
    'the last done first',
  )
  // A shallow clone does not hold every commit it contains.
  writeFileSync(join(root, '.git', 'shallow'), `${inside}\n`)
  assert.deepEqual((await seen())[0], [
    ['has', 'done', 'yes'],
    ['ahead', 'done', 'unknown'],
    ['ahead-at-least', 'done', 'unknown'],
    ['not-known', 'done', 'unknown'],
    ['unfetched', 'done', 'unknown'],
    ['failed-later', 'done', undefined],
    ['merged-later', 'done', 'yes'],
    ['by-date', 'done', undefined],
    ['recent', 'done', 'yes'],
  ])
  // The Host does not run the code of another repository.
  git('remote', 'set-url', 'origin', 'https://github.com/test/other.git')
  assert.deepEqual((await seen())[0], [
    ['has', 'done', 'unknown'],
    ['ahead', 'done', 'unknown'],
    ['ahead-at-least', 'done', 'unknown'],
    ['not-known', 'done', 'unknown'],
    ['unfetched', 'done', 'unknown'],
    ['failed-later', 'done', undefined],
    ['merged-later', 'done', 'unknown'],
    ['by-date', 'done', undefined],
    ['recent', 'done', 'unknown'],
  ])

  // Seven done items before 40 open ones: every open one is shown, and then the five done last.
  const title = 'Cho người vận hành thấy mọi việc còn phải làm trước ngày phát hành'
  const item = (id: string, fields = '') => `  - { id: ${id}, title: ${title}, when: before-30-december${fields} }\n`
  const done = [3, 1, 6, 0, 5, 2, 4].map((ago) => item(`done-${ago}`, `, done: ${day(Math.min(ago, 5) * DAY)}`))
  const open = (name: string) => Array.from({ length: 38 }, (_, n) => item(`${name}-${n}`))
  todo(home, 'repo', `items:\n${[...done, ...open('open'), item('doing', ', doing: By hand'), item('waits', ', waiting: Which machine?')].join('')}`)
  const shown = async (project = 'repo') => {
    const { items, omitted, omittedNotDone } = listOf(await answerOf(sources), project).list!
    return { ids: items.map(({ id }) => id), omitted, omittedNotDone }
  }
  const whole = ['doing', 'waits', ...Array.from({ length: 38 }, (_, n) => `open-${n}`), ...[0, 1, 2, 3, 4].map((ago) => `done-${ago}`)]
  assert.deepEqual(await shown(), { ids: whole, omitted: 2, omittedNotDone: 0 })
  // A Project that needs little of the 60 open items leaves the rest to the others.
  todo(home, 'more', `items:\n${open('other').slice(0, 3).join('')}`)
  assert.deepEqual(await shown(), { ids: whole, omitted: 2, omittedNotDone: 0 })
  // Where they do not all fit, the Projects share equally, and no done item stands for an open one.
  todo(home, 'more', `items:\n${[...open('other'), item('other-38'), item('other-39')].join('')}`)
  assert.deepEqual(await shown(), { ids: whole.slice(0, 30), omitted: 17, omittedNotDone: 10 })
  assert.deepEqual([(await shown('more')).ids.length, (await shown('more')).omittedNotDone], [30, 10])
})

test('100 items merged long ago hide no open item when the git host does not answer, and no question holds more than 100 numbers', async (t) => {
  const { sources, github } = board(
    t,
    [],
    Array.from({ length: 205 }, (_, n) => ({ number: n + 1, state: 'MERGED' as const, mergedAt: at(30 * 24 * HOUR) })),
  )
  const old = Array.from({ length: 100 }, (_, n) => `  - { id: old-${n}, title: T, when: soon, pulls: [${n * 2 + 1}, ${n * 2 + 2}] }\n`)
  const open = Array.from({ length: 10 }, (_, n) => `open-${n}`)
  todo(
    sources.home,
    'repo',
    `items:\n${old.join('')}${open.map((id) => `  - { id: ${id}, title: T, when: soon }\n`).join('')}  - { id: last, title: T, when: soon, pulls: [201, 202, 203, 204, 205] }\n`,
  )
  const { list } = listOf(await answerOf(sources))
  assert.deepEqual([list!.items.map(({ id }) => id), list!.doneEarlier], [open, 101], 'the answers of all questions count')
  const asked = readState(github)
    .calls.map(({ args }: { args: string[] }) => args.join(' ').match(/pullRequest\(number: \d+\)/g)?.length ?? 0)
    .filter((count: number) => count > 0)
  assert.deepEqual(
    asked.sort((a: number, b: number) => b - a),
    [100, 100, 5],
  )

  updateState(github, (state) => {
    state.unreadable = { repository: 'test/project', number: 205, after: 0 }
  })
  const partly = listOf(await answerOf(sources)).list!
  assert.deepEqual([partly.items.at(-1)!.state, partly.doneEarlier], ['unknown', 100], 'a question that fails leaves the answers of the others')

  updateState(github, (state) => {
    delete state.unreadable
    state.mode = 'unreachable'
  })
  const away = listOf(await answerOf(sources)).list!
  assert.deepEqual(
    away.items.slice(0, 11).map(({ id, state }) => [id, state]),
    [...open.map((id) => [id, 'to do']), ['old-0', 'unknown']],
  )
})

test('without the git host, what waits and what is to do in every Project is shown before the items that may be merged', async (t) => {
  const failed = (n: number, key: string) => record(n, { status: 'failed', reason: 'x' }, { admitted: { ...change, key } })
  const { sources, github } = board(t, [failed(1, 'fails/1'), failed(2, 'fails-more/1'), failed(3, 'closed/1')], [], ['other'])
  updateState(github, (state) => {
    state.mode = 'unreachable'
  })
  const many = (count: number, id: string, more = '') =>
    Array.from({ length: count }, (_, n) => `  - { id: ${id}-${n}, title: T, when: soon${more} }\n`).join('')
  const asks = '  - { id: asks, title: T, when: soon, pulls: [1], waiting: Which separator? }\n'
  const shown = async () => (await answerOf(sources)).todo.items.flatMap(({ list }) => (list ? [list.items.map(({ id, state }) => `${id} ${state}`)] : []))
  const ids = (count: number, id: string, state: string) => Array.from({ length: count }, (_, n) => `${id}-${n} ${state}`)

  todo(sources.home, 'repo', `items:\n${many(70, 'open')}${asks}`)
  assert.deepEqual(await shown(), [['asks unknown', ...ids(59, 'open', 'to do')]], 'what waits is not left out for what is to do')

  // What the list says is done is not held open by its last Work.
  const held = [
    ['closed', ', done: 2026-01-01'],
    ['fails', ''],
    ['fails-more', ', more: true'],
    ['by-hand', ', doing: Since noon'],
  ]
    .map(([id, more]) => `  - { id: ${id}, title: T, when: soon, pulls: [1]${more} }\n`)
    .join('')
  todo(sources.home, 'repo', `items:\n${many(70, 'open')}${held}`)
  assert.deepEqual(
    await shown(),
    [['fails unknown', 'fails-more unknown', 'by-hand unknown', ...ids(57, 'open', 'to do')]],
    'nor is an item whose last Work failed or that is worked on by hand',
  )

  todo(sources.home, 'repo', `items:\n${many(100, 'old', ', pulls: [2]')}${asks}`)
  todo(sources.home, 'other', `items:\n${many(40, 'open')}`)
  const lists = await shown()
  assert.deepEqual(
    lists.toSorted((a, b) => a.length - b.length),
    [['asks unknown', ...ids(19, 'old', 'unknown')], ids(40, 'open', 'to do')],
    'the old ones of one Project have only the room the open ones of all leave',
  )
})

test('todo.list asks for every repository of the pull requests of the page, of the sixth Project too, five calls at once', async (t) => {
  const repositories = Array.from({ length: 6 }, (_, n) => `test/project-${n}`)
  // The sixth Project has a pull request by its number, and one that a Work published to each repository.
  const works = repositories.map((repository, n) =>
    record(n + 1, { status: 'succeeded' }, { admitted: { ...change, project: 'p5', key: `spread/${n}` }, later: [{ ...published(2), repository }] }),
  )
  const sources = sourcesOf(t, works)
  const { home } = sources
  sources.work.facts = () => ({
    works,
    accounts: [],
    projects: repositories.map((repository, n) => ({
      name: `p${n}`,
      path: repositoryAt(join(home, `repository-${n}`), repository),
      pullRequest: { remote: 'origin', base: 'dev' },
    })),
  })
  const facts = sources.work.facts()
  sources.work.facts = () => facts
  githubOf(t, home, {
    repositories,
    prs: repositories.flatMap((repository) => [1, 2].map((number) => ({ repository, number, title: 'T', url: 'u', isDraft: false, state: 'OPEN' }))),
  })
  // Each call to the git host notes when it starts and when it ends.
  const calls = join(home, 'calls')
  const gh = join(home, 'bin', 'gh')
  rmSync(gh)
  writeFileSync(
    gh,
    `#!/bin/sh\necho + >> '${calls}'\nsleep 0.5\n'${resolve(import.meta.dirname, '../../work/tests/fixtures/gh.mjs')}' "$@"\ncode=$?\necho - >> '${calls}'\nexit $code\n`,
    { mode: 0o755 },
  )
  todo(home, 'p5', 'items:\n  - { id: one, title: T, when: soon, pulls: [1] }\n  - { id: spread, title: T, when: soon }\n')

  const [one] = (await todoOf(sources, { project: 'p5', limit: 1 })).items!
  assert.deepEqual([one!.state, one!.pulls], ['in progress', [{ repository: 'test/project-5', number: 1, state: 'open' }]])
  writeFileSync(calls, '')
  const [spread] = (await todoOf(sources, { project: 'p5', after: 'one' })).items!
  assert.deepEqual(spread!.pulls, repositories.map((repository) => ({ repository, number: 2, state: 'open' })).reverse())
  let running = 0
  assert.equal(
    Math.max(
      ...readFileSync(calls, 'utf8')
        .trim()
        .split('\n')
        .map((mark) => (running += mark === '+' ? 1 : -1)),
    ),
    5,
    'the most calls at once',
  )
})

test('an item says what it waits for however long its other words are, and todo.list gives its whole ID and no email', async (t) => {
  const id = `an-item-${'long-'.repeat(10)}id`
  const running = record(1)
  const { sources } = board(t, [running], [])
  const { projects } = sources.work.facts()
  const doing = 'd'.repeat(300)
  const waiting = `Which machine? ${'w'.repeat(300)}`
  todo(
    sources.home,
    'repo',
    `items:\n  - { id: ${id}, title: T, when: soon, works: [${running.view.id}], doing: ${doing}, waiting: "${waiting}" }\n  - { id: short, title: T, when: soon, works: [${running.view.id}], doing: ${doing}, waiting: Why? }\n`,
  )
  const listed = (await todoOf(sources)).items!
  for (const items of [listOf(await answerOf(sources)).list!.items, listed]) {
    const [long, short] = items.map(({ because }) => because)
    assert.match(long!, /^w-0{15}1 runs; d+…; the list says it waits for: Which machine\? w+…$/)
    assert.match(short!, /^w-0{15}1 runs; d+…; the list says it waits for: Why\?$/)
    for (const because of [long!, short!]) assert.ok(Buffer.byteLength(because) <= 220 && Buffer.byteLength(because) > 215, because)
  }
  assert.equal(listed[0]!.id, id)
  assert.equal((await todoOf(sources, { after: id })).items![0]!.id, 'short', 'a client gives the ID back')

  // Also where what stopped, or what was not read, is long.
  const stopped = record(2, { status: 'succeeded' }, { admitted: change, later: [{ type: 'published', at: at(0), outcome: 'failed', reason: 'x' }] })
  sources.work.facts = () => ({ works: [stopped], accounts: [], projects })
  const works = [stopped.view.id, ...['a', 'b', 'c', 'd'].map((digit) => `w-${digit.repeat(16)}`)].join(', ')
  todo(
    sources.home,
    'repo',
    `items:\n  - { id: waits, title: T, when: soon, works: [${works}], waiting: "${waiting}" }\n  - { id: unread, title: T, when: soon, works: [${works}], pulls: [99], done: 2026-01-01, waiting: Which of the two machines? }\n`,
  )
  const [waits, unread] = listOf(await answerOf(sources)).list!.items.map(({ because }) => because)
  assert.match(waits!, /^the result .*…; Which machine\? w{90,}…$/)
  assert.match(unread!, /^the result .*…; else waiting: Which of the two machines\?$/)

  // A repository and a mistyped ID are quoted by what could not be read.
  const repository = 'test/ops@example.com'
  updateState(process.env.FAKE_GH_STATE!, (state) => {
    state.repositories = [repository]
  })
  const elsewhere = record(3, { status: 'succeeded' }, { admitted: { ...change, key: 'a/1' }, later: [{ ...published(99), repository }] })
  sources.work.facts = () => ({ works: [elsewhere], accounts: [], projects })
  todo(sources.home, 'repo', 'items:\n  - { id: a, title: T, when: soon }\n')
  assert.deepEqual((await todoOf(sources)).items![0]!.pulls, [{ repository, number: 99, unknown: '[email] has no pull request #99' }])
  todo(sources.home, 'repo', 'items:\n  - { id: ops@example.com, title: T, when: soon }\n  - { id: ops@example.com, title: T, when: soon }\n')
  assert.match((await todoOf(sources)).unknown!, /\[email\] is the id of an earlier item/)
  assert.doesNotMatch((await todoOf(sources)).unknown!, /ops@/)
})

test('todo.list reads each Work a fixed number of times however many items the list has', async (t) => {
  let reads = 0
  let views = 0
  const works = Array.from({ length: 1000 }, (_, n) => {
    const one = record(n, { status: 'succeeded' }, { admitted: { ...change, key: `item-${n % 100}/${n}` } })
    return {
      ...one,
      get events() {
        reads++
        return one.events
      },
      get view() {
        views++
        return one.view
      },
    }
  })
  const { sources } = board(t, works, [])
  todo(sources.home, 'repo', `items:\n${Array.from({ length: 100 }, (_, n) => `  - { id: item-${n}, title: T, when: soon }\n`).join('')}`)
  const page = await todoOf(sources, { limit: 100 })
  assert.deepEqual([page.items!.length, page.items![99]!.works.length], [100, 10])
  // Walking all Works for each item would read them 100 times each.
  assert.ok(reads < 5 * works.length, `${reads} reads of ${works.length} Works`)
  assert.ok(views < 20 * works.length, `${views} reads of the views of ${works.length} Works`)
})

test('a TODO.yml that cannot be used is unknown with the path of what is wrong, a Project without one has none, and every other part stands', async (t) => {
  const { sources } = board(t, [record(1, { status: 'succeeded' })], [], ['bare'])
  const item = 'title: T, when: soon'
  for (const [text, unknown] of [
    ['items: "kept back" x', /^TODO\.yml is not YAML: [A-Z_]+ at line 1, column \d+$/],
    ['items: *none', /^TODO\.yml is not YAML: ReferenceError$/],
    ['the door code: 4711', /^TODO\.yml: items: .*; a field other than items$/],
    ['', /^TODO\.yml: .*expected object/],
    [`items: [{ id: a, ${item} }, { id: Not A Slug, ${item} }]`, /^TODO\.yml: items\[1\]\.id: not a slug$/],
    [`items: [{ id: a, ${item}, state: done }]`, /^TODO\.yml: items\[0\]: a field other than id, title, .*, note$/],
    [`items: [{ id: a, ${item} }, { id: b, ${item} }, { id: a, ${item} }]`, /^TODO\.yml: items\[2\]\.id: a is the id of an earlier item$/],
    [`items: [{ id: a, ${item}, until: [b, a] }]`, /^TODO\.yml: items\[0\]\.until: an item does not wait for itself$/],
    [`items: [{ id: a, ${item}, until: [b, 2027-02-30] }]`, /^TODO\.yml: items\[0\]\.until\[1\]: not a day/],
  ] as const) {
    todo(sources.home, 'repo', text)
    const answer = await answerOf(sources)
    assert.match(listOf(answer).unknown!, unknown)
    assert.equal(listOf(answer).list, undefined)
    assert.deepEqual(listOf(answer, 'bare'), { project: 'bare', none: true })
    assert.equal(answer.ended.submitted.succeeded, 1)
    assert.deepEqual(await todoOf(sources), listOf(answer))
  }
  assert.deepEqual(await todoOf(sources, { project: 'bare' }), { project: 'bare', none: true })
  await assert.rejects(todoOf(sources, { project: 'nobody' }), { code: 'not_found', message: 'project: this Host knows no Project nobody' })
  // Notes of a Project that is not approved are a Project too, as in `status`.
  mkdirSync(join(sources.home, 'projects', 'notes'))
  assert.deepEqual(await todoOf(sources, { project: 'notes' }), { project: 'notes', none: true })
})

test('an edit of the list changes the lines of its item alone: comments, folded and quoted texts, field order and long lines of the others stay byte for byte, and a form it cannot keep or an edit by another during the call is refused', (t) => {
  const { home } = sourcesOf(t, [])
  const read = () => readFileSync(join(home, 'projects', 'repo', 'TODO.yml'), 'utf8')
  const add = (fields: object) => addItem(home, operations['todo.add'].params.parse({ project: 'repo', ...fields }))
  const change = (fields: object) => changeItem(home, operations['todo.change'].params.parse({ project: 'repo', ...fields }))
  const head = '# Việc của dự án, theo thứ tự.\nitems:\n'
  const folded = `  # The operator, 2026-12-20: "làm trước Tết"
  - when: now   # field order is ours
    id: folded
    title: >-
      Một việc dài
      trên hai dòng
    note: "Anh nói: \\"đừng # xoá\\" ${'rất dài '.repeat(40)}"
    # still of folded
`
  const section = '\n  # ---- Later ----\n\n'
  const quoted = `  - {title: 'Chữ ''trích'': có dấu', id: quoted, when: later} # flow\n`
  const literal =
    '  # about literal\n  -\n    id: literal\n    title: L\n    when: later\n    waiting: Why? # asked twice\n    works:\n      - w-0000000000000001 # by hand\n    note: |\n      # no comment\n\n        kept\n'
  const end = '\n# the end\n'
  todo(home, 'repo', head + folded + section + quoted + literal + end)

  // A change puts a new file in the place of the list: who has the list open reads it whole, also when the write is cut off.
  const earlier = openSync(join(home, 'projects', 'repo', 'TODO.yml'), 'r')
  t.after(() => closeSync(earlier))
  add({ id: 'new', title: 'Hỏi: "ai?" # hôm nay', when: 'now', note: 'one\n\n # two\n' })
  assert.equal(readFileSync(earlier, 'utf8'), head + folded + section + quoted + literal + end)
  const added = '  - id: new\n    title: \'Hỏi: "ai?" # hôm nay\'\n    when: now\n    note: |\n      one\n\n       # two\n'
  assert.equal(read(), head + folded + added + section + quoted + literal + end, 'after the last item with the same when')
  change({ id: 'new', remove: true })
  assert.equal(read(), head + folded + section + quoted + literal + end)

  // Each field is set where it stands, added after the others, or removed; what is beside it stays.
  change({ id: 'literal', waiting: 'One?\nTwo?' })
  assert.ok(read().includes('    waiting: "One?\\nTwo?" # asked twice\n'))
  change({ id: 'literal', waiting: '', doing: 'By hand', works: ['w-0000000000000002'], pulls: [3], more: true, title: 'Dài '.repeat(60) })
  const changed = `  # about literal\n  -\n    id: literal\n    title: ${'Dài '.repeat(60).trim()}\n    when: later\n    works: [w-0000000000000002] # by hand\n    note: |\n      # no comment\n\n        kept\n    pulls: [3]\n    doing: By hand\n    more: true\n`
  assert.equal(read(), head + folded + section + quoted + changed + end)
  change({ id: 'folded', when: 'soon', note: '' })
  const shorter = folded.replace('when: now ', 'when: soon ').replace(/ {4}note: .*\n/, '')
  assert.equal(read(), head + shorter + section + quoted + changed + end)
  change({ id: 'quoted', done: '2026-12-23' })
  const done = `  - { title: "Chữ 'trích': có dấu", id: quoted, when: later, done: "2026-12-23" } # flow\n`
  assert.equal(read(), head + shorter + section + done + changed + end)

  // An item takes the comment directly above it along; a comment with an empty line under it stays.
  change({ id: 'literal', before: 'folded' })
  assert.equal(read(), head + changed + '\n' + shorter + section + done + end)
  change({ id: 'literal', after: 'quoted' })
  assert.equal(read(), head + shorter + section + done + '\n' + changed + end)
  add({ id: 'last', title: 'L', when: 'never' })
  change({ id: 'last', remove: true })
  assert.equal(read(), head + shorter + section + done + '\n' + changed + end)

  // The list may be empty, and end without a line break or with those of Windows.
  todo(home, 'repo', 'items: [] # none\r\n# end')
  add({ id: '123', title: 'null', when: 'now' })
  assert.equal(read(), 'items: # none\r\n  - id: "123"\r\n    title: "null"\r\n    when: now\r\n# end\r\n')
  change({ id: '123', remove: true })
  assert.equal(read(), 'items: [] # none\r\n# end\r\n')

  // A comment that an empty line parts from the items is of none: whatever is added, moved and removed around it, also until the list is empty, it stays where it is.
  const plain = (id: string, mark = '  ') => `${mark}- id: ${id}\n${mark}  title: T\n${mark}  when: now\n`
  const steps = [
    () => add({ id: 'n', title: 'T', when: 'now' }),
    () => change({ id: 'b', after: 'a' }),
    () => change({ id: 'b', before: 'a' }),
    ...['b', 'a', 'n'].map((id) => () => change({ id, remove: true })),
  ]
  for (const eol of ['\n', '\r\n'])
    for (const mark of ['', '  '])
      for (const far of ['  ', '      ']) {
        const parts = [`${far}# One\n\n${far}# Two\n\n`, plain('a', mark), `\n${far}# Three\n\n`, plain('b', mark), `\n${far}# Four\n`]
        for (const first of steps)
          for (const second of steps) {
            todo(home, 'repo', `items:\n${parts.join('')}`.replaceAll('\n', eol))
            for (const step of [first, second, ...steps.slice(3), steps[0]!])
              try {
                step()
              } catch (error) {
                assert.equal((error as { code: string }).code, step === steps[0] ? 'refused' : 'not_found')
              }
            assert.deepEqual(
              [...read().matchAll(/# (\w+)|- id: (\w)/g)].map(([, comment, id]) => comment ?? id).filter((one) => one !== 'n'),
              ['One', 'Two', 'Three', 'Four'],
            )
            change({ id: 'n', remove: true })
            assert.equal(read().match(/#/g)!.length, 4)
          }
      }
  todo(home, 'repo', 'items:\n  # Of the list:\n  [] # none\n      # under\n')
  add({ id: 'c', title: 'T', when: 'now' })
  assert.equal(read(), `items:\n  # Of the list:\n  # none\n\n${plain('c')}\n      # under\n`)
  change({ id: 'c', remove: true })
  assert.equal(read(), 'items:\n  # Of the list:\n  # none\n\n  []\n\n      # under\n')
  todo(home, 'repo', 'items:\n  # Of the list\n  []\n')
  add({ id: 'c', title: 'T', when: 'now' })
  assert.equal(read(), `items:\n  # Of the list\n\n${plain('c')}`)
  // Such a text would be written in a form that no field can follow.
  add({ id: 'd', title: 'T', when: 'now', note: 'x\n\n' })
  change({ id: 'd', waiting: 'Why?' })
  // An entry that YAML would read as a comment or a number stays a text.
  change({ id: 'd', until: ['#7', '123', '2027-01-08'] })
  assert.match(read(), /^    until: \["#7", "123", 2027-01-08\]$/m)

  // An empty line between all items stands beside a new one too.
  const one = (id: string) => `  - id: ${id}\n    title: T\n    when: now\n`
  todo(home, 'repo', `items:\n${one('a').replace('- ', '- doing: X\n    ')}\n${one('b')}`)
  change({ id: 'a', doing: '' })
  add({ id: 'd', title: 'T', when: 'now' })
  add({ id: 'c', title: 'T', when: 'now', before: 'd' })
  assert.equal(read(), `items:\n${['a', 'b', 'c', 'd'].map(one).join('\n')}`)

  // A long run of spaces in a text takes no time of its own: the Host does nothing else during an edit.
  const spaced = `items:\n${one('a')}    note: x${' '.repeat(40_000)}y\n${[...'bcdefghij'].map(one).join('')}`
  todo(home, 'repo', spaced)
  const started = performance.now()
  change({ id: 'a', title: 'New' })
  const took = performance.now() - started
  assert.equal(read(), spaced.replace('title: T', 'title: New'))
  assert.ok(took < 5_000, `the edit took ${Math.round(took)} ms`)

  for (const [text, why] of [
    ['items: [{ id: a, title: T, when: now }]\n', /TODO\.yml: items is written in brackets/],
    // Without `a` the title of `c` would silently be that of `b`.
    ['items:\n  - { id: b, title: &t B, when: now }\n  - { id: a, title: &t A, when: now }\n  - { id: c, title: *t, when: now }\n', /TODO\.yml .* by hand/],
    [Buffer.from('items: [] # Vi\xeat\n', 'latin1'), /TODO\.yml is not UTF-8/],
  ] as const) {
    todo(home, 'repo', text)
    assert.throws(() => change({ id: 'a', remove: true }), why)
    assert.deepEqual(readFileSync(join(home, 'projects', 'repo', 'TODO.yml')), Buffer.from(text))
  }

  // Another writes the list while the new one is flushed, just before it takes the place of the old one.
  const theirs = `items:\n${one('a')}${one('theirs')}`
  todo(home, 'repo', `items:\n${one('a')}`)
  const flush = fs.fsyncSync
  const during = t.mock.method(fs, 'fsyncSync', (fd: number) => {
    flush(fd)
    todo(home, 'repo', theirs)
  })
  syncBuiltinESMExports()
  try {
    assert.throws(() => add({ id: 'ours', title: 'T', when: 'now' }), { code: 'refused', message: /TODO\.yml was changed by somebody else during this call/ })
  } finally {
    during.mock.restore()
    syncBuiltinESMExports()
  }
  assert.equal(during.mock.callCount(), 1)
  assert.equal(read(), theirs)
  assert.deepEqual(readdirSync(join(home, 'projects', 'repo')), ['TODO.yml'], 'the list that was not written is gone')
})
