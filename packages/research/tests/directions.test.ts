/** What a session reads of the directions of research and hands in of the operator's words, asked of a real Host in a home of its own. */
import assert from 'node:assert/strict'
import fs, {
  existsSync,
  lutimesSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { ApiError, machineOperations, type Input, type OperationName } from '@system/api'
import { call, request, socketPath } from '@system/api/socket'
import { createInbox } from '@system/research/inbox'
import { parse, stringify } from 'yaml'
import { serveHost, temporaryHome } from '../../host/tests/support/process.ts'
import { until } from '../../host/tests/support/wait.ts'
import { apply, type ResearchService } from '../src/index.ts'
import { inThread } from '../src/thread.ts'

const SCHEDULE = [{ name: 'weekly', project: 'shop', workflow: 'research', at: '*-*-* 03:33:33', paused: true }]
const POINT = { ask: 'How long?', state: 'answered', answer: 'A minute.', level: 'low', why_level: ['One source.'], sources: ['https://example.com/a'] }
const INSIGHT = { learned: 'Retries need a limit.', why: 'Two manuals say so.', do: null, source: 'https://example.com/b', since: '2026-01-14' }
const WORK = 'w-0000000000000001'
const report = (note: string) => ({
  topic: 'retries',
  title: 'Retries',
  updated: '2026-01-14T08:00:00Z',
  work: WORK,
  answers: [WORK],
  insights: [INSIGHT],
  note,
})
const result = (id: string, kind: string, state = 'proposed', why = 'It holds.') => ({
  id,
  topic: 'retries',
  kind,
  what: `What ${id} says`,
  why,
  level: 'low',
  state,
  at: '2026-01-10',
})

/** A Host whose home has the Projects `shop`, with research, and `library`, without. */
async function site(t: TestContext) {
  const home = temporaryHome('system-directions-')
  const put = (path: string, value: unknown) => {
    const file = join(home, 'projects/shop', path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof value === 'string' ? value : stringify(value))
  }
  put('research/directions/orders.yml', {
    title: 'Fewer lost orders',
    goal: 'Lose none, says ann@example.com.',
    state: 'approved',
    topics: ['retries', 'Two words'],
    feedback: [{ at: '2026-01-02', text: 'Keep it small.' }],
    private: 'secret',
  })
  put('research/directions/cheap.yml', { title: 'Cheaper runs', state: 'proposed' })
  put('research/topics/retries.yml', { title: 'Retries', direction: 'orders', points: [POINT], feedback: [{ at: '2026-01-03', text: 'Shorter.' }] })
  put('research/outcomes.yml', [result('O1', 'insight'), result('O2', 'development'), result('O3', 'operations', 'later'), result('O4', 'development', 'done')])
  put('learning/retries.yml', report('# Retries\nSee https://example.com/c\n'))
  mkdirSync(join(home, 'projects/library'))
  const rows = [
    { id: 'schedule', config: { schedules: SCHEDULE } },
    { id: 'machines', config: { names: ['laptop'] } },
    { id: 'research-flow', config: { everySeconds: 1 } },
  ]
  writeFileSync(join(home, 'cordis.patch.yml'), stringify(rows))
  const { DSH_HOME: _, ...env } = process.env
  await serveHost({ ...env, SYSTEM_HOME: home }, ({ child, exited }) =>
    t.after(async () => {
      child.kill('SIGTERM')
      await exited
    }),
  )
  const ask = <N extends OperationName>(name: N, params: Input<N>) => call(socketPath(home), name, params)
  const inbox = join(home, 'projects/shop/research/inbox')
  const files = () => (existsSync(inbox) ? readdirSync(inbox).filter((name) => name !== 'refused') : [])
  /** The `seen` of each direction and result. */
  const seen = async () => {
    const { directions, results } = await ask('direction.list', {})
    return new Map([...directions.map((one) => [one.direction, one.seen] as const), ...results.map((one) => [one.id!, one.seen!] as const)])
  }
  return { home, put, ask, inbox, files, seen }
}
/** The refusal of this code and reason, in no word that a file or the caller gave. */
const refusal = (code: string, why: RegExp) => (error: unknown) => {
  assert.ok(error instanceof ApiError, String(error))
  assert.deepEqual([error.code, why.test(error.message), /secret/.test(error.message)], [code, true, false], error.message)
  return true
}
const LIMIT = { timeout: 120_000 }

test(
  'a session reads the directions, the results and which of them wait, and a Topic with its outline and joined report; a file that cannot be used is counted and named without its words',
  LIMIT,
  async (t) => {
    const { put, ask } = await site(t)
    const all = await ask('direction.list', {})
    const cheap = { project: 'shop', direction: 'cheap', title: 'Cheaper runs', goal: '', state: 'proposed', waits: true }
    const orders = { project: 'shop', direction: 'orders', title: 'Fewer lost orders', goal: 'Lose none, says [email].', state: 'approved' }
    assert.deepEqual(
      all.directions.map(({ seen, ...one }) => (assert.match(seen, /^[0-9a-f]{12}$/), one)),
      [
        { ...cheap, takes: ['approve', 'pause'], topics: [], feedback: [] },
        { ...orders, takes: ['pause'], topics: ['shop/retries'], topicsLeftOut: 1, feedback: [{ at: '2026-01-02', text: 'Keep it small.' }] },
      ],
    )
    const development = ['approved', 'later', 'dropped']
    assert.deepEqual(
      all.results.map(({ id, kind, state, level, why, waits, takes }) => [id, kind, state, level, why, waits, takes]),
      [
        // An insight can be answered and does not wait, as on the page.
        ['O1', 'insight', 'proposed', 'low', 'It holds.', undefined, ['used', 'dropped']],
        ['O2', 'development', 'proposed', 'low', 'It holds.', true, development],
        ['O3', 'operations', 'later', 'low', 'It holds.', undefined, development],
        ['O4', 'development', 'done', 'low', 'It holds.', undefined, ['used', 'unused']],
      ],
    )
    // Done for more than seven days without a word it counts as not used, and keeps its state and its answers.
    const old = { done_at: '2026-01-11T08:00:00Z' }
    const fresh = { done_at: new Date().toISOString() }
    put('research/outcomes.yml', [
      { ...result('O1', 'insight', 'done'), ...old },
      { ...result('O2', 'development', 'done'), ...old },
      { ...result('O3', 'operations', 'done'), ...fresh },
      { ...result('O4', 'operations', 'unused'), ...old },
    ])
    const built = ['used', 'unused']
    assert.deepEqual(
      (await ask('direction.list', {})).results.map(({ id, state, unused, waits, takes }) => [id, state, unused, waits, takes]),
      [
        ['O1', 'done', undefined, undefined, []],
        ['O2', 'done', true, undefined, built],
        ['O3', 'done', undefined, undefined, built],
        ['O4', 'unused', undefined, undefined, built],
      ],
    )
    put('research/outcomes.yml', [
      result('O1', 'insight'),
      result('O2', 'development'),
      result('O3', 'operations', 'later'),
      result('O4', 'development', 'done'),
    ])
    const none = { items: [], omitted: 0 }
    assert.deepEqual([all.unread, all.next], [none, undefined])
    const waiting = await ask('direction.list', { project: 'shop', waiting: true })
    assert.deepEqual([waiting.directions.map((one) => one.direction), waiting.results.map((one) => one.id)], [['cheap'], ['O2']])
    assert.deepEqual((await ask('direction.list', { project: 'library' })).directions, [])
    await assert.rejects(ask('direction.list', { project: 'nowhere' }), refusal('not_found', /^project: /))

    const topic = await ask('topic.show', { project: 'shop', topic: 'retries' })
    const { why_level: whyLevel, ...point } = POINT
    assert.deepEqual(topic, {
      project: 'shop',
      topic: 'retries',
      title: 'Retries',
      outline: { direction: 'orders', points: [{ ...point, whyLevel }], count: 1, amendments: [] },
      report: { updated: '2026-01-14T08:00:00Z', insights: [INSIGHT], works: [WORK], text: '# Retries\nSee https://example.com/c\n', characters: 36 },
      feedback: [{ at: '2026-01-03', text: 'Shorter.' }],
      refused: none,
      unread: none,
    })
    await assert.rejects(ask('topic.show', { project: 'shop', topic: 'none' }), refusal('not_found', /^topic: /))

    // An address with an @ that begins no email stays whole, in a field and in a text; an email in one is taken out alone.
    const whole = [
      'https://medium.com/@jane.doe/retry-budgets',
      'https://social.example/@jane@social.example/1',
      'https://unpkg.com/react@18.2.0/umd/react.js',
      'https://unpkg.com/react@19.0.0-beta.min.js',
      'https://github.com/a/b/tree/main/node_modules/@types/node/index.d.ts',
      'https://example.com/logo@2x.png',
      'https://cdn.jsdelivr.net/npm/htmx.org@latest.min.js',
      'https://cdn.example/npm/chart.js@next.css?v=1',
    ]
    const mailed = 'https://example.com/list?of=ann@example.com&page=2'
    const mail = 'Ask <ann@example.com>, ann.lee+x@mail.example.com or mailto:@ann@example.com'
    // An email that a file is named by, and what could be one: only a script or a style of one plain word is surely none.
    const people = ['ann@example.com', 'ann@example.com.js', 'ann@example.js.com', 'ann@corp.json', 'ann@example.min.js.org'].map(
      (one) => `https://example.com/of/${one}`,
    )
    const taken = [...people.map(() => 'https://example.com/of/[email]'), 'or [email]']
    put('learning/retries.yml', {
      ...report([...whole, mailed, mail, ...people, 'or ann.lee@latest.min.js'].join(' ')),
      insights: whole.slice(0, 3).map((source) => ({ ...INSIGHT, source })),
    })
    put('research/topics/retries.yml', { title: 'Retries', points: [{ ...POINT, sources: [...whole, mailed] }] })
    const cited = await ask('topic.show', { project: 'shop', topic: 'retries' })
    const without = 'https://example.com/list?of=[email]&page=2'
    assert.deepEqual(cited.outline!.points[0]!.sources, [...whole, without])
    assert.deepEqual(
      cited.report!.insights.map((one) => one.source),
      whole.slice(0, 3),
    )
    assert.equal(cited.report!.text, [...whole, without, 'Ask <[email]>, [email] or mailto:@[email]', ...taken].join(' '))
    put('learning/retries.yml', report('# Retries\nSee https://example.com/c\n'))
    await assert.rejects(ask('topic.show', { project: 'nowhere', topic: 'retries' }), refusal('not_found', /^project: /))

    put('research/directions/bad.yml', 'title: [secret')
    put('research/outcomes.yml', ['secret', result('O1', 'insight')])
    put('research/topics/retries.yml', { title: 'Retries', points: 'secret' })
    const bad = await ask('direction.list', {})
    assert.equal(bad.directions.length, 2)
    assert.deepEqual(bad.unread.items.map(({ project, file }) => `${project} ${file}`).sort(), [
      'shop research/directions/bad.yml',
      'shop research/outcomes.yml',
      'shop research/topics/retries.yml',
    ])
    assert.match(bad.unread.items.find((one) => one.file.endsWith('outcomes.yml'))!.why, /^1 of its entries/)
    const half = await ask('topic.show', { project: 'shop', topic: 'retries' })
    assert.deepEqual([half.outline, half.report?.characters], [undefined, 36])
    assert.deepEqual(half.unread.items, [{ project: 'shop', file: 'research/topics/retries.yml', why: 'points is no list of at most 500' }])
    put('learning/retries.yml', 'topic: secret')
    const gone = await ask('topic.show', { project: 'shop', topic: 'retries' })
    assert.deepEqual(
      [gone.title, gone.report, gone.unread.items.map((one) => one.file).sort()],
      [undefined, undefined, ['learning/retries.yml', 'research/topics/retries.yml']],
    )
    assert.doesNotMatch(JSON.stringify([all, topic, bad, half, gone]), /secret|ann@/)
    // Of very many bad files some are named and all are counted: the first 200 of a directory one by one, and the others as one.
    for (let n = 100; n < 310; n++) put(`research/directions/a${'x'.repeat(150)}${n}.yml`, 'secret')
    const { unread } = await ask('direction.list', {})
    assert.ok(unread.items.length > 0 && unread.omitted > 0)
    assert.equal(unread.items.length + unread.omitted, 204)
    // One that may be among those that are not read is not said to be missing.
    for (let n = 100; n < 310; n++) put(`learning/a${n}.yml`, { topic: `a${n}`, title: 'T' })
    const past = await ask('topic.show', { project: 'shop', topic: 'zinc' })
    assert.deepEqual(past.unread.items, [{ project: 'shop', file: 'learning', why: '11 of its files are past the first 200, and not read' }])
  },
)

test('a session is told of a damaged press, of feedback that was refused and of where a Topic stands, as the page shows them', LIMIT, async (t) => {
  const { put, ask } = await site(t)
  const show = (topic: string, more = {}) => ask('topic.show', { project: 'shop', topic, ...more })
  const now = new Date().toISOString()
  const refuse = (n: number, press: object) => {
    const id = `p-${String(n).padStart(16, '0')}`
    put(`research/inbox/refused/${id}.json`, JSON.stringify({ id, at: now, ...press, taken: { at: now, result: 'refused', why: 'secret' } }))
  }
  refuse(1, { kind: 'feedback', topic: 'retries', text: 'Shorter, says ann@example.com.' })
  refuse(2, { kind: 'feedback', topic: 'gone', text: 'Longer.' })
  // This one is of a result, and direction.list has it.
  refuse(3, { kind: 'answer', topic: 'retries', outcome: 'O2', said: 'later' })
  const told = await show('retries')
  assert.deepEqual(told.refused, { items: [{ at: now, text: 'Shorter, says [email].' }], omitted: 0 })
  assert.equal((await show('retries', { offset: 5 })).refused, undefined, 'a later part comes alone')
  const gone = await show('gone')
  assert.deepEqual(
    [gone.refused!.items.map((one) => one.text), gone.outline, gone.report],
    [['Longer.'], undefined, undefined],
    'also of a Topic without a file',
  )

  put('research/inbox/bad.json', 'secret')
  put('research/inbox/refused/worse.json', '{}')
  const damaged = await show('retries')
  assert.deepEqual(damaged.unread.items, [
    { project: 'shop', file: 'research/inbox/bad.json', why: 'is no press of the page' },
    { project: 'shop', file: 'research/inbox/refused/worse.json', why: 'is no press of the page' },
  ])
  assert.doesNotMatch(JSON.stringify([told, gone, damaged]), /secret|ann@/)

  // Of several that list a Topic the state decides, not the name.
  put('research/directions/again.yml', { title: 'Again', state: 'paused', topics: ['late'] })
  put('research/directions/odd.yml', { title: 'Odd', state: 'secret', topics: ['early', 'both'] })
  put('research/directions/cheap.yml', { title: 'Cheaper runs', state: 'proposed', topics: ['both', 'early', 'late', 'lost', 'library/other'] })
  put('research/directions/orders.yml', { title: 'Fewer lost orders', state: 'approved', topics: ['retries', 'moved', 'both'] })
  put('research/topics/named.yml', { title: 'Named', direction: 'cheap' })
  put('research/topics/moved.yml', { title: 'Moved', direction: 'cheap' })
  put('research/topics/lost.yml', { title: 'Lost', direction: 'nowhere' })
  put('research/topics/free.yml', { title: 'Free' })
  const { directions } = await ask('direction.list', {})
  assert.deepEqual(Object.fromEntries(directions.map((one) => [one.direction, one.topics.toSorted()])), {
    again: [],
    cheap: ['library/other', 'shop/late', 'shop/lost', 'shop/moved', 'shop/named'],
    odd: ['shop/early'],
    orders: ['shop/both', 'shop/retries'],
  })
})

test('what the looks of the Host left undone is told with the directions, also in a Project without an outline and while nothing waits', LIMIT, async (t) => {
  const { put, ask, home } = await site(t)
  const stands = async (project?: string) => (await ask('direction.list', { waiting: true, ...(project ? { project } : {}) })).stands
  assert.deepEqual(await stands(), { items: [], omitted: 0 })
  rmSync(join(home, 'projects/shop/research/topics'), { recursive: true })
  put('research/directions/bad.yml', 'title: [secret')
  const id = `p-${'1'.repeat(16)}`
  put(`research/inbox/${id}.json`, JSON.stringify({ id, at: new Date().toISOString(), by: 'session', kind: 'pause', direction: 'bad' }))
  put('research/flow.yml', { by: 'host' })
  const told = async () => (await stands('shop')).items
  await until(async () => (await told()).length === 2, 'both are told', 20_000)
  const [direction, whole] = await told()
  assert.deepEqual(direction, {
    ...{ project: 'shop', direction: 'orders' },
    why: 'its Topics get no outline yet: the row research-flow has no setting judge, which names the repository where it would be',
  })
  assert.deepEqual([whole!.project, whole!.direction], ['shop', undefined])
  assert.match(whole!.why, /^a word of the operator is not carried out yet: the direction cannot be used: /)
  assert.doesNotMatch(JSON.stringify([direction, whole]), /secret/)
  assert.deepEqual(await stands('library'), { items: [], omitted: 0 })
  put('research/flow.yml', 'by: [secret')
  await until(async () => (await told()).length === 1, 'the fault of its file', 20_000)
  assert.match((await told())[0]!.why, /^is not YAML that can be read/)
  put('research/flow.yml', { by: 'program' })
  assert.deepEqual(await told(), [], 'taken back')
})

test('a temporary file that was left over is gone after a later word, and one that may have a writer stays', async (t) => {
  const home = temporaryHome('system-directions-')
  const inbox = join(home, 'projects/shop/research/inbox')
  mkdirSync(inbox, { recursive: true })
  const HOUR = 3_600_000
  const left = (n: number, hours: number, name = `.p-${n.toString(16).padStart(16, '0')}.tmp`) => {
    writeFileSync(join(inbox, name), 'secret')
    const at = new Date(Date.now() - hours * HOUR)
    utimesSync(join(inbox, name), at, at)
    return name
  }
  const say = async () => {
    const kept = await createInbox(home, 'session').press(
      { project: 'shop', kind: 'direction', goal: 'Why?' },
      async () => new Set(),
      () => undefined,
    )
    return 'id' in kept ? 'kept' : kept.why
  }
  const there = () =>
    readdirSync(inbox)
      .filter((name) => !name.endsWith('.json'))
      .sort()
  const stay = [left(1, 0), left(2, 23), left(3, 48, '.other.tmp'), '.p-000000000000000d.tmp', '.p-000000000000000e.tmp'].sort()
  // What is no file under such a name is none of its own, and holds no word back.
  mkdirSync(join(inbox, '.p-000000000000000d.tmp'))
  symlinkSync(join(home, 'nothing'), join(inbox, '.p-000000000000000e.tmp'))
  for (const name of stay.slice(-2)) lutimesSync(join(inbox, name), 0, 0)
  left(4, 25)
  assert.equal(await say(), 'kept')
  assert.deepEqual(there(), stay)
  // One whose writer ended well after the names were read is gone, and that holds no word back.
  const real = fs.readdirSync
  const names = t.mock.method(fs, 'readdirSync', ((...given: Parameters<typeof real>) =>
    given[0] === realpathSync(inbox) ? [...real(...given), '.p-000000000000000f.tmp'] : real(...given)) as never)
  syncBuiltinESMExports()
  try {
    assert.equal(await say(), 'kept')
  } finally {
    names.mock.restore()
    syncBuiltinESMExports()
  }
  // Also where the word itself is refused, for as many wait.
  for (let n = 0; n < 50; n++) writeFileSync(join(inbox, `${n}.json`), '{}')
  left(5, 25)
  assert.equal(await say(), 'full')
  assert.deepEqual(there(), stay)
  // Of very many some go with each word.
  for (let n = 100; n < 350; n++) left(n, 25)
  await say()
  const rest = there().length
  assert.ok(rest > stay.length && rest < 250, String(rest))
  await say()
  assert.deepEqual(there(), stay)
})

test('a queued call whose client is gone before its turn is refused with that reason, and nothing is written', async (t) => {
  const home = temporaryHome('system-directions-')
  const research = join(home, 'projects/shop/research')
  mkdirSync(research, { recursive: true })
  const { SYSTEM_HOME: before } = process.env
  t.after(() => (before === undefined ? delete process.env.SYSTEM_HOME : (process.env.SYSTEM_HOME = before)))
  process.env.SYSTEM_HOME = home
  // Through the Host nobody would get the reason: the connection of the call is what ended. So the row alone, without its stores.
  let service: ResearchService | undefined
  const table = () => ({})
  const row = {
    storageDomain: { open: async () => ({ table, close: async () => {} }) },
    work: { facts: () => ({ works: [], projects: [] }) },
    get: () => undefined,
    fiber: { uid: 1 },
    effect: () => {},
    provide: (_: string, given: ResearchService) => (service = given),
  }
  await apply(row as never, {})
  const caller = new AbortController()
  const first = service!.directions({ waiting: false, after: 0, limit: 1 })
  const queued = service!.say({ project: 'shop', kind: 'direction', goal: 'Why?' }, [], caller.signal)
  caller.abort()
  await assert.rejects(queued, refusal('refused', /^the call was ended before its turn, so nothing was done$/))
  assert.deepEqual((await first).directions, [])
  assert.equal(existsSync(join(research, 'inbox')), false)

  // Without the row that asks the rounds, a Topic of a Project that is given to the Host says so.
  mkdirSync(join(research, 'topics'))
  writeFileSync(join(research, 'topics/retries.yml'), 'title: Retries')
  writeFileSync(join(research, 'flow.yml'), 'by: host')
  const { flow } = await service!.topic({ project: 'shop', topic: 'retries', offset: 0, point: 0 })
  assert.deepEqual(flow, { waiting: 0, stands: 'the row research-flow is not mounted, so nothing is asked' })
  // Of a long round it is told how many of its Questions are left out.
  mkdirSync(join(research, 'state'))
  const questions = Array.from({ length: 30 }, (_, n) => ({ title: `${n} ${'t'.repeat(1000)}`, goal: 'x' }))
  writeFileSync(join(research, 'state/retries.json'), JSON.stringify({ rounds: [{ n: 1, began: '2026-12-31T00:00:00Z', questions }] }))
  const { round, cut } = (await service!.topic({ project: 'shop', topic: 'retries', offset: 0, point: 0 })).flow!
  assert.deepEqual([round!.questions.length, round!.omitted, cut], [19, 11, true])
})

test('a long answer comes in pages, each entry that was shortened says so, and a report is given whole over its parts', LIMIT, async (t) => {
  const { put, ask } = await site(t)
  const show = (more: object) => ask('topic.show', { project: 'shop', topic: 'retries', ...more })
  // A character of two halves where the first part ends, an email, and characters that take six in an answer.
  const note = `${'a'.repeat(39_999)}\u{1f600}${'ü'.repeat(39_990)} ann@example.com ${'\u0001'.repeat(50_000)}`
  put('learning/retries.yml', JSON.stringify(report(note)))
  const points = Array.from({ length: 60 }, (_, n) => ({ ...POINT, ask: `Point ${n}?`, answer: 'x'.repeat(n === 59 ? 9000 : 3000) }))
  put('research/topics/retries.yml', { title: 'Retries', points })
  const parts: string[] = []
  for (let offset: number | undefined = 0; offset !== undefined; ) {
    const { report: part, outline } = await show({ offset })
    assert.equal(outline === undefined, offset > 0, 'a later part of the report comes alone')
    assert.ok(part!.text.length <= 40_000 && part!.text.isWellFormed())
    parts.push(part!.text)
    offset = part!.nextOffset
  }
  assert.equal(parts.join(''), note.replace('ann@example.com', '[email]'))
  assert.ok(parts.length > 2)
  const asked: NonNullable<Awaited<ReturnType<typeof show>>['outline']>['points'] = []
  let turns = 0
  for (let point: number | undefined = 0; point !== undefined; turns++) {
    const { outline, report: beside } = await show({ point })
    assert.equal(beside === undefined, point > 0, 'later points come alone')
    assert.equal(outline!.count, 60)
    asked.push(...outline!.points)
    point = outline!.nextPoint
  }
  assert.deepEqual(
    asked.map((one) => one.ask),
    points.map((one) => one.ask),
  )
  assert.ok(turns > 1)
  assert.deepEqual([asked[59]!.cut, asked[59]!.answer!.length, asked[59]!.answer!.at(-1), asked[58]!.cut], [true, 4001, '…', undefined])
  await assert.rejects(show({ point: 1, offset: 1 }), refusal('invalid_params', /not both/))

  const feedback = Array.from({ length: 300 }, (_, n) => ({ at: new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString(), text: 'x'.repeat(200) }))
  put('research/directions/orders.yml', { title: 'Orders', state: 'approved', goal: 'g'.repeat(5000), feedback })
  put(
    'research/outcomes.yml',
    Array.from({ length: 130 }, (_, n) => result(`R${n}`, 'development', 'proposed', 'w'.repeat(1000))),
  )
  const named: string[] = []
  let pages = 0
  for (let after: number | undefined = 0; after !== undefined; pages++) {
    const page: Awaited<ReturnType<typeof ask<'direction.list'>>> = await ask('direction.list', { after, limit: 100 })
    assert.ok(JSON.stringify(page).length < 200_000)
    named.push(...page.directions.map((one) => one.direction), ...page.results.map((one) => one.id!))
    const orders = page.directions.find((one) => one.direction === 'orders')
    if (orders) {
      assert.deepEqual([orders.cut, orders.goal.length, orders.feedback[0]!.at], [true, 4001, feedback.at(-1)!.at], 'the newest is kept')
      assert.ok(orders.feedback.length < 300)
    }
    after = page.next
  }
  assert.deepEqual(named, ['cheap', 'orders', ...Array.from({ length: 130 }, (_, n) => `R${n}`)])
  assert.ok(pages > 1)
  assert.equal((await ask('direction.list', { limit: 1 })).next, 1)

  // Of a list that is cut the newest stay.
  const long = 'x'.repeat(1000)
  const days = Array.from({ length: 40 }, (_, n) => new Date(Date.now() - (40 - n) * 3_600_000).toISOString())
  const taken = { at: new Date().toISOString(), result: 'refused', why: 'no' }
  for (const [n, at] of days.entries()) {
    const press = { id: `p-${String(n).padStart(16, '0')}`, at, by: 'session', kind: 'direction', goal: long }
    put(`research/inbox/${press.id}.json`, JSON.stringify(press))
    put(`research/inbox/refused/${press.id}.json`, JSON.stringify({ ...press, taken }))
  }
  put('research/topics/retries.yml', { title: 'Retries', points: [], amendments: days.map((at) => ({ at, what: long, why: 'Asked.' })) })
  const { starting, refused } = await ask('direction.list', {})
  const { amendments, cut } = (await show({})).outline!
  assert.equal(cut, true)
  for (const list of [starting.items, refused.items, amendments]) {
    assert.ok(list.length > 5 && list.length < 40)
    assert.deepEqual(
      list.map((one) => one.at),
      days.toReversed().slice(0, list.length),
    )
  }
})

test(
  'each kind of word that is handed in is one file that the reader of the page takes and shows as done, and the Host carries each out once the Project is given to it',
  LIMIT,
  async (t) => {
    const { home, put, ask, inbox, files, seen } = await site(t)
    const page = createInbox(home, 'dashboard')
    const before = new Set<string>()
    /** Hands it in, holds the one new file to what it must be, and gives what the page then has. */
    const say = async (params: object, fields: object, title: string, words: string, state: string) => {
      const { id, file } = await ask('research.say', { project: 'shop', ...params } as never)
      const [name, ...more] = files().filter((one) => !before.has(one))
      assert.deepEqual([name, more, file], [`${id}.json`, [], `projects/shop/research/inbox/${id}.json`])
      before.add(name!)
      const { at, ...held } = JSON.parse(readFileSync(join(inbox, name!), 'utf8'))
      assert.equal(new Date(at).toISOString(), at)
      const { kind } = params as { kind: string }
      assert.deepEqual(held, { id, by: 'session', kind, ...fields, shown: { title, words, state } })
      const { learning, feedback } = page.shown()
      const { directions, results, refused } = learning.research
      assert.deepEqual([refused, feedback.refused], [[], []])
      const states = new Map([...directions.map((d) => [d.direction, d.state] as const), ...results.map((r) => [r.id, r.state] as const)])
      return { states, directions, feedback }
    }
    const goal = 'Why do orders\nget lost?'
    const started = await say({ kind: 'direction', goal: ` ${goal} ` }, { goal }, 'New direction', 'Start', '')
    assert.deepEqual(
      started.feedback.starting.map((one) => one.goal),
      [goal],
    )
    const approve = { kind: 'approve', direction: 'cheap', seen: (await seen()).get('cheap') }
    assert.equal((await say(approve, { direction: 'cheap' }, 'Cheaper runs', 'Approve', 'proposed')).states.get('cheap'), 'approved')
    const pause = { kind: 'pause', direction: 'orders', seen: (await seen()).get('orders') }
    assert.equal((await say(pause, { direction: 'orders' }, 'Fewer lost orders', 'Pause', 'approved')).states.get('orders'), 'paused')
    const about = { direction: 'cheap', text: 'x'.repeat(1000) }
    const told = await say({ kind: 'feedback', ...about, seen: (await seen()).get('cheap') }, about, 'Cheaper runs', 'Send', 'approved')
    assert.deepEqual(
      told.directions.find((one) => one.direction === 'cheap')!.feedback.map((one) => one.text),
      [about.text],
    )
    const good = { topic: 'retries', text: 'Good.' }
    const onTopic = await say({ kind: 'feedback', ...good }, good, 'Retries', 'Send', '')
    assert.deepEqual(
      onTopic.feedback.said.map((one) => one.text),
      ['Good.'],
    )
    const shown = await ask('topic.show', { project: 'shop', topic: 'retries' })
    assert.deepEqual(
      shown.feedback!.map((one) => one.text),
      ['Good.', 'Shorter.'],
    )
    // A Topic that only a Schedule names.
    await say({ kind: 'feedback', topic: 'weekly', text: 'Good.' }, { topic: 'weekly', text: 'Good.' }, 'weekly', 'Send', '')
    const waits = await ask('topic.show', { project: 'shop', topic: 'weekly' })
    assert.deepEqual([waits.feedback!.map((one) => one.text), waits.outline, waits.report], [['Good.'], undefined, undefined], 'also of a Topic without a file')
    for (const [id, said, words, state] of [
      ['O1', 'used', 'Use', 'proposed'],
      ['O2', 'approved', 'Approve', 'proposed'],
      ['O3', 'dropped', 'Drop', 'later'],
      ['O4', 'unused', 'Not used', 'done'],
      ['O4', 'used', 'Used', 'unused'],
    ] as const) {
      const params = { kind: 'answer', topic: 'retries', result: id, said, seen: (await seen()).get(id) }
      const { states } = await say(params, { outcome: id, topic: 'retries', said }, `What ${id} says`, words, state)
      assert.equal(states.get(id), said)
    }
    const left = await ask('direction.list', { waiting: true })
    assert.deepEqual([left.directions, left.results, left.starting.items.map((one) => one.goal)], [[], [], [goal]], 'what was answered waits no longer')

    // One that the program did not carry out is told, without its reason.
    const name = files().find((one) => JSON.parse(readFileSync(join(inbox, one), 'utf8')).outcome === 'O2')!
    const press = JSON.parse(readFileSync(join(inbox, name), 'utf8'))
    mkdirSync(join(inbox, 'refused'))
    writeFileSync(join(inbox, name), JSON.stringify({ ...press, taken: { at: new Date().toISOString(), result: 'refused', why: 'secret' } }))
    renameSync(join(inbox, name), join(inbox, 'refused', name))
    const { refused } = await ask('direction.list', {})
    assert.deepEqual(refused, { items: [{ project: 'shop', at: press.at, kind: 'answer', topic: 'retries', result: 'O2', said: 'approved' }], omitted: 0 })

    // Nobody carries them out until the Project is given to the Host, and then its next look does.
    const research = join(home, 'projects/shop/research')
    const yml = (path: string) => parse(readFileSync(join(research, path), 'utf8'))
    const waiting = files()
    const words = waiting.map((one) => JSON.parse(readFileSync(join(inbox, one), 'utf8')))
    assert.equal(words.length, 10)
    put('research/flow.yml', { by: 'host' })
    await until(
      () => files().every((one) => one === 'taken'),
      async () => `${files()} ${JSON.stringify((await ask('topic.show', { project: 'shop', topic: 'retries' })).flow)}`,
      30_000,
    )
    // One is about a Topic without an outline, which only a Schedule names.
    const weekly = words.find((one) => one.topic === 'weekly')
    const [done, not] = ['taken', 'refused'].map((part) => readdirSync(join(inbox, part)).sort())
    assert.deepEqual([done, not], [waiting.filter((one) => one !== `${weekly.id}.json`), [name, `${weekly.id}.json`].sort()])
    const said = (find: (one: any) => boolean) => {
      const { at, by } = words.findLast(find)
      return { at, by }
    }
    assert.deepEqual(yml('directions/why-do-orders-get-lost.yml'), {
      ...{ title: 'Why do orders get lost?', goal: 'Why do orders get lost?', state: 'approved' },
      approved: said((one) => one.kind === 'direction'),
      topics: [],
    })
    const cheap = yml('directions/cheap.yml')
    assert.deepEqual(
      [cheap.state, cheap.approved, cheap.feedback],
      ['approved', said((one) => one.kind === 'approve'), [{ ...said((one) => one.direction === 'cheap' && one.text), text: about.text }]],
    )
    assert.deepEqual([yml('directions/orders.yml').state, yml('directions/orders.yml').private], ['paused', 'secret'])
    assert.deepEqual(
      yml('topics/retries.yml').feedback.map((one: { text: string }) => one.text),
      ['Shorter.', 'Good.'],
    )
    assert.deepEqual(
      yml('outcomes.yml').map((one: { state: string }) => one.state),
      ['used', 'proposed', 'dropped', 'used'],
    )
    const records = () =>
      readFileSync(join(research, 'events.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((one) => JSON.parse(one))
        .filter(({ kind }) => kind === 'said')
    assert.deepEqual(
      records()
        .map(({ input }) => `${input}.json`)
        .sort(),
      waiting,
    )

    // What is held comes up by the answers, and not before them.
    const more = (id: string, state?: string) => ({ ...result(id, 'development', state), what: `${id} ${id}a ${id}b` })
    put('research/held.yml', [more('O15')])
    put('research/outcomes.yml', [more('O11'), more('O12'), more('O13'), more('O14', 'done')])
    const offered = () => yml('outcomes.yml').map((one: { id: string }) => one.id)
    await sleep(2500)
    assert.deepEqual(offered(), ['O11', 'O12', 'O13', 'O14'])
    for (const [id, said] of [
      ['O11', 'dropped'],
      ['O14', 'used'],
    ] as const)
      await ask('research.say', { project: 'shop', kind: 'answer', topic: 'retries', result: id, said, seen: (await seen()).get(id)! })
    await until(
      () => offered().includes('O15'),
      () => JSON.stringify([yml('outcomes.yml'), yml('held.yml'), records().at(-1)]),
      30_000,
    )
    assert.deepEqual([yml('held.yml'), records().length], [[], waiting.length + 2])
  },
)

test(
  'words about what is not there, that the thing does not take or that changed, and ones that are missing, empty or too long, are refused with what is wrong, and nothing is written',
  LIMIT,
  async (t) => {
    const { home, put, ask, inbox, files, seen } = await site(t)
    const now = await seen()
    const [cheap, orders, o1, o2] = ['cheap', 'orders', 'O1', 'O2'].map((key) => now.get(key)!)
    const answer = { kind: 'answer', topic: 'retries', result: 'O1', said: 'used', seen: o1 }
    const approve = { kind: 'approve', direction: 'cheap', seen: cheap }
    const text = 'secret'
    put('research/directions/odd.yml', { title: 'Odd', state: 'secret' })
    put('schedules/weekly/retired/old--how.yml', { title: 'How?' })
    for (const [params, code, why] of [
      [{ kind: 'direction', goal: text, project: 'library' }, 'refused', /^project: .*folder research/],
      [{ kind: 'direction', goal: text, project: 'nowhere' }, 'not_found', /^project: /],
      [{ ...approve, direction: 'secret' }, 'not_found', /^direction: /],
      [{ ...approve, direction: '../directions/cheap' }, 'not_found', /^direction: /],
      [{ ...approve, direction: 'orders', seen: orders }, 'refused', /^kind: .*state/],
      [{ kind: 'pause', direction: 'odd', seen: orders }, 'refused', /^kind: .*state/],
      [{ ...approve, seen: orders }, 'refused', /^seen: .*changed/],
      [{ kind: 'feedback', direction: 'cheap', text, seen: orders }, 'refused', /^seen: .*changed/],
      [{ kind: 'feedback', topic: 'none', text }, 'not_found', /^topic: /],
      // A Question at rest names no Topic.
      [{ kind: 'feedback', topic: 'old', text }, 'not_found', /^topic: /],
      [{ kind: 'feedback', topic: 'retries', text: ' \n' }, 'refused', /empty/],
      [{ kind: 'feedback', topic: 'retries', text: 'secret'.repeat(200) }, 'refused', /1,000 characters/],
      [{ kind: 'direction', goal: '' }, 'refused', /empty/],
      [{ ...answer, result: 'secret' }, 'not_found', /^result: /],
      [{ ...answer, topic: 'tax' }, 'not_found', /^result: /],
      [{ ...answer, said: 'approved' }, 'refused', /^said: /],
      [{ ...answer, result: 'O2', seen: o2 }, 'refused', /^said: /],
      [{ ...answer, result: 'O2', said: 'unused', seen: o2 }, 'refused', /^said: /],
      [{ ...answer, said: 'unused' }, 'refused', /^said: /],
      [{ ...answer, result: 'O4', said: 'dropped' }, 'refused', /^said: /],
      [{ ...answer, seen: o2 }, 'refused', /^seen: .*changed/],
      // Words that would be dropped, and a thing that is not named.
      [{ ...approve, text }, 'invalid_params', /approve takes direction, seen and nothing else/],
      [{ kind: 'approve', direction: 'cheap' }, 'invalid_params', /approve takes/],
      [{ kind: 'feedback', text }, 'invalid_params', /feedback takes/],
      [{ kind: 'feedback', text, direction: 'cheap', topic: 'retries', seen: cheap }, 'invalid_params', /feedback takes/],
      [{ kind: 'secret' }, 'invalid_params', /kind/],
    ] as [object, string, RegExp][])
      await assert.rejects(ask('research.say', { project: 'shop', ...params } as never), refusal(code, why), JSON.stringify(params).slice(0, 200))
    assert.equal(existsSync(inbox), false)
    const last = { project: 'shop', ...approve } as never
    symlinkSync(home, inbox)
    await assert.rejects(ask('research.say', last), refusal('refused', /inbox is a link/))
    rmSync(inbox)
    mkdirSync(inbox)
    for (let n = 0; n < 50; n++) writeFileSync(join(inbox, `${n}.json`), '{}')
    await assert.rejects(ask('research.say', last), refusal('refused', /^50 .*20 minutes/))
    assert.equal(files().length, 50)
    // Settings that cannot be read name no Topic, as on the page.
    writeFileSync(join(home, 'cordis.patch.yml'), '[secret')
    await assert.rejects(ask('research.say', { project: 'shop', kind: 'feedback', topic: 'weekly', text }), refusal('not_found', /^topic: /))
  },
)

test(
  'words about a direction whose title or goal, or a result whose text, reason or level, was rewritten since it was read are refused, and nothing is written',
  LIMIT,
  async (t) => {
    const { put, ask, files, seen } = await site(t)
    const cheap = { title: 'Cheaper runs', goal: 'Spend less.', state: 'proposed' }
    const o2 = result('O2', 'development')
    // Longer than what the file of a word holds of a title, and than what a session is given of a text.
    const long = 'x'.repeat(5000)
    const { level: _, ...without } = o2
    for (const [before, after] of [
      [cheap, { ...cheap, goal: 'Spend more.' }],
      [{ ...cheap, goal: undefined }, cheap],
      // A session is given `[email]` for both.
      [
        { ...cheap, goal: 'Ask ann@example.com.' },
        { ...cheap, goal: 'Ask bob@example.com.' },
      ],
      [
        { ...cheap, goal: `${long}a` },
        { ...cheap, goal: `${long}b` },
      ],
      [
        { ...cheap, title: `${long}a` },
        { ...cheap, title: `${long}b` },
      ],
    ]) {
      put('research/directions/cheap.yml', before)
      const about = { project: 'shop', direction: 'cheap', seen: (await seen()).get('cheap')! }
      put('research/directions/cheap.yml', after)
      for (const said of [{ kind: 'approve' }, { kind: 'pause' }, { kind: 'feedback', text: 'Good.' }] as const)
        await assert.rejects(
          ask('research.say', { ...about, ...said }),
          refusal('refused', /^seen: the state, the title or goal of a direction, .*changed/),
          JSON.stringify(after).slice(-60),
        )
    }
    for (const [before, after] of [
      [o2, { ...o2, why: 'Another reason.' }],
      [o2, { ...o2, level: 'high' }],
      [o2, { ...o2, state: 'later' }],
      [without, o2],
      [
        { ...o2, why: `${long}a` },
        { ...o2, why: `${long}b` },
      ],
      [
        { ...o2, what: `${long}a` },
        { ...o2, what: `${long}b` },
      ],
    ]) {
      put('research/outcomes.yml', [before])
      const answer = { project: 'shop', kind: 'answer', topic: 'retries', result: 'O2', said: 'approved', seen: (await seen()).get('O2')! } as const
      put('research/outcomes.yml', [after])
      await assert.rejects(
        ask('research.say', answer),
        refusal('refused', /^seen: the state, .* or the what, why or level of a result changed/),
        JSON.stringify(after).slice(-60),
      )
    }
    assert.deepEqual(files(), [])
  },
)

test('a session on another device is refused each of these operations, and the Host answers others while it reads large files', LIMIT, async (t) => {
  const { home, put, ask, files } = await site(t)
  for (const [operation, params] of [
    ['direction.list', {}],
    ['topic.show', { project: 'shop', topic: 'retries' }],
    ['research.say', { project: 'shop', kind: 'direction', goal: 'Why?' }],
  ] as const) {
    assert.equal(machineOperations.includes(operation), false)
    await assert.rejects(request(socketPath(home), operation, params, 10_000, 'laptop'), refusal('refused', /may not ask for/))
  }
  assert.deepEqual(files(), [])
  await request(socketPath(home), 'project.list', {}, 10_000, 'laptop')
  put('research/directions/big.yml', `title: Big\nstate: proposed\nlater: [${'a, '.repeat(200_000)}a]\n`)
  let read = false
  const reading = ask('direction.list', {}).then((page) => ((read = true), page))
  // One after the other, so that the last is asked well after the read began.
  for (let n = 0; n < 20; n++) await ask('host.status', {})
  assert.equal(read, false, 'the Host answered 20 times before the files were read')
  // Its caller goes before its turn comes.
  const left = call(socketPath(home), 'research.say', { project: 'shop', kind: 'direction', goal: 'Why?' }, { timeoutMs: 50 })
  await assert.rejects(left, /did not answer/)
  assert.equal(read, false, 'it was still waiting')
  await ask('direction.list', { project: 'library' })
  assert.equal(read, true, 'one read at a time')
  assert.deepEqual(files(), [], 'what nobody waits for any more is not written')
  assert.equal((await reading).directions.length, 3)
})

test('a read that takes too long, or that a stop of the Host or a fault ends, says so', async () => {
  const home = temporaryHome('system-directions-')
  const asked = { read: 'directions', params: { waiting: false, after: 0, limit: 1 }, undone: { stands: [] } } as const
  await assert.rejects(inThread(home, asked, new AbortController().signal, 1), refusal('refused', /too long/))
  await assert.rejects(inThread(home, asked, AbortSignal.abort()), refusal('refused', /the Host stops/))
  const say = { say: { project: 'shop', kind: 'direction', goal: 'Why?' }, named: [] } as const
  await assert.rejects(
    inThread(home, say as never, new AbortController().signal, 1),
    refusal('refused', /too long\. It is not known whether the words were kept/),
  )
  // What goes wrong in the thread ends it alone, and its message is not told.
  await assert.rejects(
    inThread(home, { read: 'topic' } as never, new AbortController().signal),
    refusal('refused', /^the files of research could not be read$/),
  )
})
