/** What `status` makes of more than a test can carry through a Host: the Works are records folded as the Host folds them. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { operations } from '@system/api'
import { fold, recordSchema } from '../../work/src/record.ts'
import { updateState, writeState } from '../../work/tests/fixtures/ghstate.ts'
import { status, type Sources } from '../src/status.ts'

const HOUR = 3_600_000
const commit = 'c'.repeat(40)
const now = Date.now()
const at = (ago: number) => new Date(now - ago).toISOString()
type Work = ReturnType<Sources['work']['facts']>['works'][number]

/** Work `n` ended `ago` milliseconds ago, or runs; `later` are events after its end. */
function record(n: number, end?: { status: 'succeeded' | 'failed'; reason?: string }, { ago = n * 60_000, title = 'A title', admitted = {}, later = [] }: { ago?: number; title?: string; admitted?: object; later?: object[] } = {}): Work {
  const parsed = recordSchema.parse({
    id: `w-${String(n).padStart(16, '0')}`,
    events: [
      { type: 'admitted', at: at(ago + HOUR), key: `k${n}`, request: 'r', task: 't', workflow: { id: 'brainstorm', version: 1, steps: [{ id: 'idea', kind: 'worker', capability: 'x', produces: 'text' }] }, ...admitted },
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
    work: { facts: () => ({ works, accounts: [], projects: [] }), show: (id) => works.find(({ view }) => view.id === id)?.view, workers: () => [], capacity: () => ({ slots: 3, unconfirmed: [] }), ...over },
  }
}
const answerOf = async (sources: Sources, hours = 24) => operations.status.result.parse(await status(sources, hours))

test('with 300 ended Works, 120 failed for 40 different reasons and the others not published, 14 Accounts signed out, 5 repositories with 100 pull requests, and more of everything than is shown, all in Vietnamese, the answer stays under 48 KB and each list says how many it left out', async (t) => {
  const long = 'Những việc cần người vận hành quyết định '.repeat(100)
  // Each names its Project and, as a review does, a pull request.
  const admitted = { project: 'mot-du-an-co-ten-dai', review: { work: 'w-1', number: 1000, url: 'https://github.com/test/project-0/pull/1000', repository: 'test/project-0', head: { repository: '/r', commit, tree: commit }, mergeBase: commit, evidence: 'e', writers: [] } }
  const ended = Array.from({ length: 300 }, (_, n) => record(n, n < 120 ? { status: 'failed', reason: `${String.fromCharCode(0x4e00 + n % 40)} ${long}` } : { status: 'succeeded' }, { title: long, admitted, later: n < 120 ? [] : [{ type: 'published', at: at(0), outcome: 'failed', reason: long }] }))
    .map((one) => ({ ...one, view: { ...one.view, result: `sha256:${'0'.repeat(64)}` } }))
  const running = Array.from({ length: 30 }, (_, n) => record(1000 + n, undefined, { title: long, admitted }))
  const refs = Array.from({ length: 45 }, (_, n) => `codex/${n + 1}`)
  const repositories = Array.from({ length: 5 }, (_, n) => `test/project-${n}`)
  const sources: Sources = {
    ...sourcesOf(t, [...ended, ...running], {
      facts: () => ({
        works: [...ended, ...running], accounts: refs.map((ref, n) => ({ ref, login: `/login/${ref}`, ...(n < 30 || n === 44 ? {} : { signedOutAt: at(HOUR) }) })),
        projects: repositories.map((_, n) => ({ name: `p${n}`, path: join(sources.home, 'repositories', `${n}`), pullRequest: { remote: 'origin', base: 'dev' } })),
      }),
      // The last one is over, with a window that has reset since it was read.
      workers: () => refs.map((ref, n) => ({ ref, runtime: 'codex', capabilities: [], state: n === 44 ? 'over' as const : 'headroom' as const, ...(n === 44 ? {} : { until: at(-HOUR) }), quota: { observedAt: at(0), windows: { five_hour: { percentUsed: n === 44 ? 90 : 10, resetsAt: at(-HOUR) }, seven_day: { percentUsed: 99, resetsAt: at(HOUR) } } } })),
      capacity: () => ({ slots: 3, unconfirmed: Array.from({ length: 11 }, (_, n) => `attempt-${n}-${'0'.repeat(36)}`) }),
      show: (id) => ({ ...running.find(({ view }) => view.id === id)!.view, waiting: long }),
    }),
    readiness: { ready: true, rows: Array.from({ length: 11 }, (_, n) => ({ id: `row-${n}`, name: 'x', state: 'not mounted' as const })) },
    sandbox: { 'claude-code': 'unknown', codex: 'unknown', checks: 'unknown' },
    settings: { pendingRestart: Array.from({ length: 11 }, (_, n) => `row-${n}`), reason: 'cordis.patch.yml: settings refused: a typo' },
    schedules: Array.from({ length: 12 }, (_, n) => ({ name: `watch-${n}`, nextAt: at(-HOUR), ...(n === 0 ? {} : { trouble: (['failing', 'overrun', 'missed'] as const).map((kind) => ({ kind, since: at(HOUR), message: long })) }), ...(n < 2 ? {} : { reason: long }) })),
  }
  const { home } = sources
  for (let n = 0; n < 10; n++) {
    mkdirSync(join(home, 'projects', `p${n}`), { recursive: true })
    writeFileSync(join(home, 'projects', `p${n}`, 'HANDOFF.md'), `## Asked of the operator\n${long}`)
  }
  for (const [n, repository] of repositories.entries()) {
    const path = join(home, 'repositories', `${n}`)
    assert.equal(spawnSync('git', ['init', '--quiet', path]).status, 0)
    assert.equal(spawnSync('git', ['-C', path, 'remote', 'add', 'origin', `https://github.com/${repository}.git`]).status, 0)
  }
  mkdirSync(join(home, 'bin'))
  symlinkSync(resolve(import.meta.dirname, '../../work/tests/fixtures/gh.mjs'), join(home, 'bin', 'gh'))
  const pulls = (from: number, to: number) => repositories.flatMap((repository) => Array.from({ length: to - from }, (_, n) => ({ repository, number: 1000 + from + n, title: long, url: `https://github.com/${repository}/pull/${1000 + from + n}`, state: 'OPEN', isDraft: false })))
  const github = join(home, 'github.json')
  writeState(github, { repositories, prs: pulls(0, 100), calls: [] })
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path; delete process.env.FAKE_GH_STATE })
  process.env.PATH = `${join(home, 'bin')}:${path}`
  process.env.FAKE_GH_STATE = github

  const answer = await answerOf(sources)
  const bytes = Buffer.byteLength(JSON.stringify(answer, null, 2))
  assert.ok(bytes < 48 * 1024, `the answer has ${bytes} bytes as the command line prints it`)
  const shown = (list: { items: unknown[]; omitted: number }) => [list.items.length, list.omitted]
  assert.deepEqual(
    {
      running: shown(answer.running), failures: shown(answer.ended.failures), latest: shown(answer.ended.latest), accounts: shown(answer.accounts), signedOut: shown(answer.operator.signedOut),
      schedules: [answer.schedules.total, ...shown(answer.schedules.troubled)], unconfirmed: shown(answer.host.unconfirmed), notMounted: shown(answer.host.notMounted), pendingRestart: shown(answer.host.settings.pendingRestart), notPublished: shown(answer.ended.failures.items[0]!.works), asked: shown(answer.operator.asked),
    },
    { running: [12, 18], failures: [10, 31], latest: [10, 290], accounts: [15, 30], signedOut: [14, 0], schedules: [12, 10, 1], unconfirmed: [10, 1], notMounted: [10, 1], pendingRestart: [10, 1], notPublished: [3, 177], asked: [8, 2] },
  )
  assert.equal(answer.ended.latest.items[0]!.id, ended[0]!.view.id, 'the newest first')
  assert.deepEqual(answer.accounts.items[14], { account: 'codex/45', state: 'over', used: { five_hour: 90 } }, 'an Account that needs attention is not the one left out')
  assert.deepEqual([answer.schedules.troubled.items[0]!.name, answer.schedules.troubled.items[0]!.trouble.length], ['watch-1', 3], 'in trouble without a reason')
  assert.equal(answer.host.release, commit)
  assert.deepEqual(answer.host.sandbox, sources.sandbox)
  assert.equal(answer.operator.settings, 'cordis.patch.yml: settings refused: a typo')
  assert.deepEqual(answer.pullRequests.items.map(({ open }) => [open?.items.length, open?.omitted, open?.atLeast]), repositories.map(() => [3, 97, undefined]))
  for (const { text, omitted } of answer.operator.asked.items) assert.equal([...text!].length + omitted!, long.trim().length)

  // More are open than the call reads.
  updateState(github, (state) => { state.prs.push(...pulls(100, 150)) })
  const { items: [first] } = (await answerOf(sources)).pullRequests
  assert.deepEqual([first!.open!.omitted, first!.open!.atLeast], [98, true], 'the number left out is a lower bound')
})

test('a publication that failed or goes on is not read as fine, failures that differ in numbers or in the Workers left are one group, and no text shows an email', async (t) => {
  const review = { review: { work: 'w-1', number: 7, url: 'https://github.com/test/project/pull/7', repository: 'test/project', head: { repository: '/r', commit, tree: commit }, mergeBase: commit, evidence: 'e', writers: [] } }
  const failedPost = (ago: number) => ({ type: 'published', at: at(ago), outcome: 'failed', reason: 'gh said ops@example.com is signed out' })
  const none = (list: string) => ({ status: 'failed' as const, reason: `step idea failed: no Worker is left for x, tier.economy: ${list}; the pool ideas needs 2 reports and has 1` })
  const kept = (n: number) => ({ status: 'failed' as const, reason: `the text keeps no passage by its label, although the citation checks given to step 2 found ${n}` })
  const publishing = { ...record(8, { status: 'succeeded' }), publishing: true }
  const works = [
    record(1, { status: 'succeeded' }, { title: 'Ask ops@example.com', admitted: review, later: [failedPost(0)] }),
    // It was published, and the last try to publish it again failed, a day after it ended.
    record(2, { status: 'succeeded' }, { ago: 25 * HOUR, later: [{ type: 'published', at: at(25 * HOUR), outcome: 'opened', number: 7, url: review.review.url }, failedPost(0)] }),
    record(3, { status: 'succeeded' }, { admitted: review, later: [failedPost(0), { type: 'published', at: at(0), outcome: 'opened', number: 7, url: review.review.url }] }),
    record(4, none('codex/1 (failed)')), record(5, none('codex/1 (out of quota), codex/2 (signed out)')),
    record(6, kept(46)), record(7, kept(1)),
    record(10, { status: 'failed', reason: 'ops1@example.com was refused' }), record(11, { status: 'failed', reason: 'ops2@example.com was refused' }),
    publishing,
    record(9, { status: 'failed', reason: 'long ago' }, { ago: 25 * HOUR }),
  ]
  const sources = sourcesOf(t, works)
  const { ended, running } = await answerOf(sources)
  assert.deepEqual(ended.submitted, { succeeded: 1, failed: 6, notPublished: 2 }, 'a Work that ended before the period is not counted')
  assert.equal((await answerOf(sources, 48)).ended.submitted.failed, 7)
  const id = (n: number) => works[n - 1]!.view.id
  assert.deepEqual(ended.failures.items.map(({ class: kind, reason, works }) => [kind, reason, works.items]), [
    ['not-published', 'gh said [email] is signed out', [id(1), id(2)]],
    ['no-worker', 'step idea failed: no Worker is left for x, tier.economy: <Workers>; the pool ideas needs 2 reports and has 1', [id(4), id(5)]],
    ['no-worker', 'the text keeps no passage by its label, although the citation checks given to step 2 found <number>', [id(6), id(7)]],
    ['no-worker', '[email] was refused', [id(8), id(9)]],
  ])
  assert.deepEqual(ended.latest.items.slice(0, 3).map(({ id, title, status, reason }) => [id, title, status, reason]), [
    [id(1), 'Ask [email]', 'not-published', 'gh said [email] is signed out'], [id(2), 'A title', 'not-published', 'gh said [email] is signed out'], [id(3), 'A title', 'succeeded', undefined],
  ])
  assert.deepEqual(running.items.map(({ id, waiting }) => [id, waiting]), [[publishing.view.id, 'the git host: its result is being published']])
  assert.ok(!ended.latest.items.some(({ id }) => id === publishing.view.id), 'a Work is running or ended, never both')
})

test('notes that cannot be read are unknown with the reason, and every other part stands', async (t) => {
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
  t.after(() => { for (const path of [projects, join(projects, 'closed')]) try { chmodSync(path, 0o700) } catch {} })
  const unread = 'the notes do not tell: HANDOFF.md could not be read (EACCES)'
  assert.deepEqual((await seen()).items.map(({ project, unknown }) => [project, unknown]).sort(), [['closed', unread], ['file', unread]])

  chmodSync(projects, 0)
  assert.deepEqual(await seen(), { items: [], omitted: 0, unknown: 'the notes do not tell: projects in the Host home could not be listed (EACCES)' })
  chmodSync(projects, 0o700)
  chmodSync(join(projects, 'closed'), 0o700)
  rmSync(projects, { recursive: true })
  writeFileSync(projects, '')
  assert.deepEqual(await seen(), { items: [], omitted: 0, unknown: 'the notes do not tell: projects in the Host home could not be listed (ENOTDIR)' })
})
