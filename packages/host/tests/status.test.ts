/** What `status` makes of more than a test can carry through a Host: the Works are records folded as the Host folds them. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs, {
  existsSync,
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
import { updateState, writeState } from '../../work/tests/fixtures/ghstate.ts'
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

test('what the notes ask is shown up to the next heading, the question that has waited longest first and a note that asks nothing last; notes that cannot be read are unknown with the reason', async (t) => {
  const sources = sourcesOf(t, [])
  const projects = join(sources.home, 'projects')
  const seen = async () => (await answerOf(sources)).operator.asked
  assert.deepEqual(await seen(), { items: [], omitted: 0 }, 'without notes nothing is unknown')

  const note = (name: string, text: string, changed: number) => {
    mkdirSync(join(projects, name), { recursive: true })
    writeFileSync(join(projects, name, 'HANDOFF.md'), `# Handoff\n\n## Asked of the operator\n${text}\n\n## Next step\nNOT ASKED\n`)
    utimesSync(join(projects, name, 'HANDOFF.md'), new Date(now - changed), new Date(now - changed))
  }
  // A shell comment in a fenced block looks like a heading; so does the heading asked for, in a template.
  const fenced = '- Run this?\n  ```sh\n# build it\n  ```\n~~~~md\n## Next step\n~~~\n## Asked of the operator\n~~~~\n'
  // A question waits since the time it says, else since its file changed; a note that asks nothing comes last, however old.
  note(
    'says',
    `- ${at(3 * HOUR)
      .slice(0, 16)
      .replace('T', ' ')} UTC: ops@example.com?\n${fenced}${'x'.repeat(2000)}`,
    5 * HOUR,
  )
  note('changed', '- Nothing moves until you name a machine.', 4 * HOUR)
  const quiet = ['- Nothing.', '1. None at the moment.', '_Nothing is asked._', '(none)', 'No open questions.', 'N/A']
  quiet.forEach((text, n) => note(`quiet-${n}`, text, (6 + n) * HOUR))
  const { items } = await seen()
  assert.deepEqual(
    items.slice(0, 2).map(({ project }) => project),
    ['changed', 'says'],
  )
  assert.match(items[1]!.text!, /UTC: \[email\]\?\n- Run this/)
  assert.ok(items[1]!.text!.includes(`${fenced}xxx`), items[1]!.text)
  assert.equal(
    items[1]!.text!.length + items[1]!.omitted!,
    `- 2026-12-01 00:00 UTC: [email]?\n${fenced}`.length + 2000,
    'to the next heading outside a fenced block',
  )

  rmSync(projects, { recursive: true })
  mkdirSync(join(projects, 'closed'), { recursive: true })
  chmodSync(join(projects, 'closed'), 0)
  t.after(() => existsSync(join(projects, 'closed')) && chmodSync(join(projects, 'closed'), 0o700))
  assert.deepEqual(
    (await seen()).items.map(({ project, unknown }) => [project, unknown]),
    [['closed', 'the notes do not tell: HANDOFF.md could not be read (EACCES)']],
  )
  chmodSync(join(projects, 'closed'), 0o700)
  rmSync(projects, { recursive: true })
  writeFileSync(projects, '')
  assert.deepEqual(await seen(), { items: [], omitted: 0, unknown: 'the notes do not tell: projects in the Host home could not be listed (ENOTDIR)' })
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
  const nothing = 'succeeded without a pull request; nothing further is linked'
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
    ['no-pull-request', `works: [${id(3)}, ${id(2)}]`, 'in progress', `${id(2)} ${nothing}`],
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
    // An answer alone is done; one of these is not, or is not alone.
    ['review', `works: [${id(7)}]`, 'in progress', `${id(7)} ${nothing}`],
    ['answer-and-more', `works: [${id(2)}], more: true`, 'in progress', `${id(2)} ${nothing}`],
    ['answer-after-change', `works: [${id(9)}, ${id(2)}]`, 'in progress', `${id(2)} ${nothing}`],
    ['answer-and-not-held', `works: [${id(2)}, w-ffffffffffffffff]`, 'in progress', `the Host holds no Work w-ffffffffffffffff; ${id(2)} ${nothing}`],
    ['answer-and-merged', `works: [${id(2)}], pulls: [1]`, 'done', `#1 is merged, the last on ${at(HOUR).slice(0, 10)}`, 'ERROR'],
    ['answer-and-closed', `works: [${id(2)}], pulls: [4]`, 'in progress', `${id(2)} ${nothing}`, 'ERROR'],
  ]
  // Works are given newest last: the last Work of an item is the one admitted last.
  works.reverse()
  /** In the order of the rows; three answers, since one has no room for all of them. */
  const hand = new Map<string, string>()
  const ended = new Map<string, string | undefined>()
  const seen = async () => {
    hand.clear()
    const all = new Map<string, string[]>()
    for (const part of [rows.slice(0, 14), rows.slice(14, 28), rows.slice(28)]) {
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
  assert.deepEqual(
    ['round', 'all-merged', 'answer-and-merged', 'done-first', 'failed'].map((id) => ended.get(id)),
    [at(6 * 60_000), at(HOUR), at(2 * 60_000), at(3 * 60_000), undefined],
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
})

const listing = (rows: string[]) => `items:\n${rows.map((row) => `  - { title: T, when: soon, id: ${row} }\n`).join('')}`
test('a Work is of the item its record names and of no other; without one it is of the item of its key, as are its repair and its review; what belongs to no item and to no topic is named', async (t) => {
  const id = (n: number) => record(n).view.id
  const keyed = (n: number, key: string, project: string, more: object = {}) => record(n, undefined, { admitted: { ...change, project, key, ...more } })
  const target = { number: 7, url: 'https://github.com/test/project/pull/7', repository: 'test/project' }
  const review = { ...target, work: id(3), head: change.base, mergeBase: commit, evidence: 'e', writers: [] }
  const { sources, github } = board(
    t,
    [
      keyed(8, 'theirs/1', 'other'),
      keyed(7, 'mine/x', 'repo'),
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
  todo(
    sources.home,
    'repo',
    `${listing(['theirs', 'repaired', 'mine'])}  - { id: named, title: T, when: soon }\n  - { id: lists, title: T, when: soon, works: [${id(40)}] }\n`,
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
    'what is in progress first, each part in the order of the file',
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

test('a done item says whether the Host runs what was merged, and leaves the answer 7 days after the last merge, the done date or the end of its answer', async (t) => {
  const DAY = 24 * HOUR
  const day = (ago: number) => at(ago).slice(0, 10)
  const answered = record(1, { status: 'succeeded' }, { ago: 8 * DAY })
  const { sources, github } = board(t, [answered], [])
  const { home, root } = sources
  repositoryAt(root, 'test/project')
  const git = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@localhost', ...args], { encoding: 'utf8' })
    assert.equal(status, 0, stderr)
    return stdout.trim()
  }
  const [runs, ahead] = [1, 2].map(() => {
    git('commit', '--quiet', '--allow-empty', '-m', 'c')
    return git('rev-parse', 'HEAD')
  })
  git('checkout', '--quiet', runs!)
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
  todo(
    home,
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
  todo(home, 'repo', listing([...[3, 1, 5, 0, 5, 2, 4].map((ago, n) => `done-${ago}-${n}, done: ${day(ago * DAY)}`), ...open, 'asks, waiting: Which?']))
  const shown = async () => {
    const { items, omitted, omittedNotDone } = listOf(await answerOf(sources)).list!
    return [items.map(({ id }) => id), omitted, omittedNotDone]
  }
  assert.deepEqual(await shown(), [['asks', ...open, 'done-0-3', 'done-1-1', 'done-2-5', 'done-3-0', 'done-4-6'], 2, 0])
  todo(home, 'more', listing(open))
  assert.deepEqual(await shown(), [['asks', ...open.slice(0, 29)], 18, 11])
})

test('an item says what it waits for however long its other words are, and todo.list gives its whole ID and no email', async (t) => {
  const id = `an-item-${'long-'.repeat(10)}id`
  // A repository and a mistyped ID are quoted by what could not be read.
  const repository = 'test/ops@example.com'
  const elsewhere = record(3, { status: 'succeeded' }, { admitted: { ...change, key: 'a/1' }, later: [{ ...published(99), repository }] })
  const { sources, github } = board(t, [record(1), elsewhere], [])
  updateState(github, (state) => {
    state.repositories = [repository]
  })
  todo(
    sources.home,
    'repo',
    `items:\n  - { id: ${id}, title: T, when: soon, works: [${record(1).view.id}], doing: ${'d'.repeat(300)}, waiting: Why? }\n  - { id: a, title: T, when: soon }\n`,
  )
  const [long, a] = (await todoOf(sources)).items!
  assert.equal(long!.id, id)
  assert.match(long!.because, /^w-0{15}1 runs; d+…; the list says it waits for: Why\?$/)
  assert.deepEqual(a!.pulls, [{ repository, number: 99, unknown: '[email] has no pull request #99' }])
  todo(sources.home, 'repo', 'items:\n  - { id: ops@example.com, title: T, when: soon }\n  - { id: ops@example.com, title: T, when: soon }\n')
  assert.match((await todoOf(sources)).unknown!, /\[email\] is the id of an earlier item/)
})

test('a TODO.yml that cannot be used is unknown with the path of what is wrong, a Project without one has none, and every other part stands', async (t) => {
  const { sources } = board(t, [record(1, { status: 'succeeded' })], [], ['bare'])
  const item = 'title: T, when: soon'
  for (const [text, unknown] of [
    ['items: "kept back" x', /^TODO\.yml is not YAML: [A-Z_]+ at line 1, column \d+$/],
    ['the door code: 4711', /^TODO\.yml: items: .*; a field other than items$/],
    [`items: [{ id: a, ${item} }, { id: Not A Slug, ${item} }]`, /^TODO\.yml: items\[1\]\.id: not a slug$/],
    [`items: [{ id: a, ${item}, state: done }]`, /^TODO\.yml: items\[0\]: a field other than id, title, .*, note$/],
    [`items: [{ id: a, ${item} }, { id: b, ${item} }, { id: a, ${item} }]`, /^TODO\.yml: items\[2\]\.id: a is the id of an earlier item$/],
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
  change({
    id: 'literal',
    waiting: '',
    doing: 'By hand',
    works: ['w-0000000000000002', 'w-0000000000000003'],
    pulls: [3],
    more: true,
    title: 'Dài '.repeat(60),
  })
  const changed = `  # about literal\n  -\n    id: literal\n    title: ${'Dài '.repeat(60).trim()}\n    when: later\n    works: [w-0000000000000002, w-0000000000000003] # by hand\n    note: |\n      # no comment\n\n        kept\n    pulls: [3]\n    doing: By hand\n    more: true\n`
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

  // The list may be empty, and end without a line break or with those of Windows.
  todo(home, 'repo', 'items: [] # none\r\n# end')
  add({ id: '123', title: 'null', when: 'now' })
  assert.equal(read(), 'items: # none\r\n  - id: "123"\r\n    title: "null"\r\n    when: now\r\n# end\r\n')
  change({ id: '123', remove: true })
  assert.equal(read(), 'items: [] # none\r\n# end\r\n')
  const one = (id: string) => `  - id: ${id}\n    title: T\n    when: now\n`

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

  // An empty line between all items stands beside a new one too.
  todo(home, 'repo', `items:\n${one('a').replace('- ', '- doing: X\n    ')}\n${one('b')}`)
  change({ id: 'a', doing: '' })
  add({ id: 'd', title: 'T', when: 'now' })
  add({ id: 'c', title: 'T', when: 'now', before: 'd' })
  assert.equal(read(), `items:\n${['a', 'b', 'c', 'd'].map(one).join('\n')}`)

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
