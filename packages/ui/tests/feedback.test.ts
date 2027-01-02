/** What the operator answers on research: presses on a server with a Host home of its own, and the files they leave there. */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs, {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { stringify } from 'yaml'
import { createFeedback } from '../src/feedback.ts'
import { createSchedules } from '../src/schedules.ts'
import type { Options } from '../src/server.ts'
import { researchList } from './support/answers.ts'
import { answered, ask, linux, nowhere, READER, refusals, served, WRITER } from './support/press.ts'

const T0 = Date.parse('2026-01-15T09:00:00.000Z')
const MINUTE = 60_000
const WEEK = 7 * 24 * 60 * MINUTE
const ORDERS = { title: 'Fewer lost orders', state: 'approved' }
const CHEAP = { title: 'Cheaper runs', state: 'proposed' }
const RETRIES = { title: 'Retries', state: '' }

/** A Host home with two directions, a Topic and four results, and a page on it. Each press is a second after the one before. */
async function site(t: TestContext, options: Partial<Options> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-f-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const research = join(home, 'projects/shop/research')
  const put = (path: string, value: unknown) => {
    mkdirSync(dirname(join(research, path)), { recursive: true })
    writeFileSync(join(research, path), stringify(value))
  }
  put('directions/orders.yml', { ...ORDERS, topics: ['retries'], feedback: [{ at: '2026-01-02', text: 'Keep it small.' }] })
  put('directions/cheap.yml', CHEAP)
  put('topics/retries.yml', { title: 'Retries', feedback: [{ at: '2026-01-03', text: 'Shorter.' }] })
  const result = (id: string, kind: string, state = 'proposed') => ({ id, topic: 'retries', kind, what: `What ${id} says`, state, at: '2026-01-10' })
  put('outcomes.yml', [result('O1', 'insight'), result('O2', 'development'), result('O3', 'operations'), result('O4', 'development', 'done')])
  mkdirSync(join(home, 'projects/library'), { recursive: true })
  const clock = { now: T0 }
  const { port } = await served(t, {
    open: () => ({ ...nowhere(), ask: answered }) as never,
    schedules: createSchedules(home, { calendar: async () => '' }),
    feedback: createFeedback(home, { now: () => (clock.now += 1000) }),
    ...options,
  })
  const view = async () => (await ask(port, '/view.json', READER)).body
  const token: string = (await view()).feedback?.token
  const press = (body: object, headers: object = WRITER) => ask(port, '/feedback', headers as never, JSON.stringify({ token, project: 'shop', ...body }))
  const inbox = join(research, 'inbox')
  const files = () => (existsSync(inbox) ? readdirSync(inbox).filter((name) => !['taken', 'refused'].includes(name)) : [])
  const held = (name: string) => JSON.parse(readFileSync(join(inbox, name), 'utf8'))
  /** What the program does with a file that waits: it adds what became of it and moves it. */
  const take = (name: string, result: 'done' | 'refused') => {
    const to = join(inbox, result === 'done' ? 'taken' : 'refused')
    mkdirSync(to, { recursive: true })
    writeFileSync(join(inbox, name), JSON.stringify({ ...held(name), taken: { at: new Date(clock.now).toISOString(), result, why: 'secret reason' } }))
    renameSync(join(inbox, name), join(to, name))
    utimesSync(join(to, name), clock.now / 1000, clock.now / 1000)
  }
  return { home, research, inbox, port, token, view, press, files, held, take, put, clock }
}
const shown = (thing: { title: string; state: string }, words: string) => ({ shown: { ...thing, words } })
const result = (id: string, state = 'proposed') => ({ title: `What ${id} says`, state })
const answer = (outcome: string, said: string, words: string, state?: string) => ({
  kind: 'answer',
  outcome,
  topic: 'retries',
  said,
  ...shown(result(outcome, state), words),
})
const APPROVE = { kind: 'approve', direction: 'cheap', ...shown(CHEAP, 'Approve') }

test(
  'each kind of press leaves one whole file of its own, readable by its owner alone, with who, when, about what and what the page showed',
  linux,
  async (t) => {
    const { press, files, held, inbox } = await site(t)
    const seen = new Set<string>()
    const long = 'x'.repeat(1000)
    for (const [body, fields, stood] of [
      [
        { kind: 'direction', goal: ' Why do <b>orders\nget lost? ' },
        { goal: 'Why do <b>orders\nget lost?' },
        { title: 'New direction', words: 'Start', state: '' },
      ],
      [APPROVE, { direction: 'cheap' }, { title: 'Cheaper runs', words: 'Approve', state: 'proposed' }],
      [
        { kind: 'pause', direction: 'orders', ...shown(ORDERS, 'Pause') },
        { direction: 'orders' },
        { title: 'Fewer lost orders', words: 'Pause', state: 'approved' },
      ],
      [
        { kind: 'feedback', direction: 'cheap', text: long, ...shown({ ...CHEAP, state: 'approved' }, 'Send') },
        { direction: 'cheap', text: long },
        { title: 'Cheaper runs', words: 'Send', state: 'approved' },
      ],
      [
        { kind: 'feedback', topic: 'retries', text: 'Good.', ...shown({ ...RETRIES, state: '1 open' }, 'Send') },
        { topic: 'retries', text: 'Good.' },
        { title: 'Retries', words: 'Send', state: '1 open' },
      ],
      // Two like presses are two files.
      [answer('O1', 'used', 'Use'), { outcome: 'O1', topic: 'retries', said: 'used' }, { title: 'What O1 says', words: 'Use', state: 'proposed' }],
      [answer('O1', 'used', 'Use', 'used'), { outcome: 'O1', topic: 'retries', said: 'used' }, { title: 'What O1 says', words: 'Use', state: 'used' }],
      [answer('O3', 'later', 'Later'), { outcome: 'O3', topic: 'retries', said: 'later' }, { title: 'What O3 says', words: 'Later', state: 'proposed' }],
    ]) {
      // What the server makes itself is not taken from the page, nor a field that is none.
      const { status, body: said } = await press({ ...body, id: 'p-0000000000000000', at: 'never', by: 'secret', file: '../secret' })
      assert.equal(status, 200, JSON.stringify(said))
      const [name, ...more] = files().filter((one) => !seen.has(one))
      assert.deepEqual(more, [], 'one file, and nothing left half written')
      seen.add(name!)
      const { id, at, ...rest } = held(name!)
      assert.match(id, /^p-[0-9a-f]{16}$/)
      assert.equal(name, `${id}.json`)
      assert.equal(new Date(at).toISOString(), at)
      assert.deepEqual(rest, { by: 'dashboard', kind: (body as { kind: string }).kind, ...fields, shown: stood })
      assert.equal((statSync(join(inbox, name!)).mode & 0o777).toString(8), '600')
    }
    assert.equal(seen.size, 8)
    // While it is written nothing has its name yet, and one whose name is there takes the place of none.
    t.after(() => {
      t.mock.restoreAll()
      syncBuiltinESMExports()
    })
    const [write, during] = [fs.writeFileSync, [] as number[]]
    t.mock.method(crypto, 'randomBytes', () => Buffer.alloc(8, 1))
    t.mock.method(
      fs,
      'writeFileSync',
      (...args: Parameters<typeof write>) => (write(...args), void during.push(files().filter((one) => !/^\..*\.tmp$/.test(one)).length)),
    )
    syncBuiltinESMExports()
    assert.equal((await press({ kind: 'direction', goal: 'First' })).status, 200)
    const twice = await press({ kind: 'direction', goal: 'Second' })
    assert.deepEqual([twice.status, during], [409, [8, 9]])
    assert.match(twice.body.refused, /Nothing was kept.*EEXIST/)
    assert.deepEqual([files().length, held('p-0101010101010101.json').goal], [9, 'First'])
    assert.equal((statSync(inbox).mode & 0o777).toString(8), '700')
  },
)

test('presses that come together are each kept, and of two answers the one with the higher number holds what the other does', linux, async (t) => {
  const { press, files } = await site(t)
  const all = await Promise.all([press(answer('O1', 'used', 'Use')), press(answer('O2', 'later', 'Later')), press(answer('O3', 'dropped', 'Drop'))])
  assert.deepEqual([all.map(({ status }) => status), files().length], [[200, 200, 200], 3])
  const given = all
    .map(({ body }) => ({
      order: body.order,
      holds: new Set(body.learning.research.results.filter((one: any) => ['used', 'later', 'dropped'].includes(one.state)).map((one: any) => one.id)),
    }))
    .sort((a, b) => a.order - b.order)
  assert.deepEqual(
    given.map(({ order }) => order),
    [1, 2, 3],
  )
  // One can also hold a press that came right after it.
  for (const [n, { holds }] of given.entries()) assert.ok(holds.size > n && [...(given[n - 1]?.holds ?? [])].every((id) => holds.has(id)), `answer ${n + 1}`)
})

test(
  'a press is refused, and nothing is written, for what does not come from the page, what the page does not show, an answer of another kind, a text that is empty or too long, and a thing that changed',
  linux,
  async (t) => {
    const { press, files, token, home } = await site(t)
    for (const [headers, status, more] of refusals(token))
      assert.equal((await press({ ...APPROVE, ...more }, headers)).status, status, JSON.stringify([headers, more]))
    const text = { kind: 'feedback', direction: 'cheap', text: 'secret', ...shown(CHEAP, 'Send') }
    const topic = { kind: 'feedback', topic: 'retries', text: 'secret', ...shown(RETRIES, 'Send') }
    for (const [body, why] of [
      // Without the folder `research` a Project takes none, and a name is no path.
      ...['secret', 'library', '../shop', '', ['shop'], undefined].map(
        (project) => [{ kind: 'direction', goal: 'secret', project }, /not on the page/] as const,
      ),
      ...['secret', '../directions/cheap', ['cheap'], undefined].map((direction) => [{ ...APPROVE, direction }, /not on the page/] as const),
      ...['secret', '../retries', ['retries'], undefined].map((one) => [{ ...topic, topic: one }, /not on the page/] as const),
      [{ ...topic, direction: 'cheap' }, /not on the page/],
      [answer('secret', 'used', 'Use'), /not on the page/],
      [{ ...answer('O1', 'used', 'Use'), topic: 'secret' }, /not on the page/],
      [answer('O1', 'approved', 'Approve'), /takes no such answer/],
      [answer('O1', 'later', 'Later'), /takes no such answer/],
      [answer('O2', 'used', 'Use'), /takes no such answer/],
      [answer('O3', 'secret', 'Use'), /takes no such answer/],
      [answer('O3', 'constructor', 'Use'), /takes no such answer/],
      [answer('O4', 'dropped', 'Drop', 'done'), /takes no such answer/],
      [answer('O2', 'unused', 'Not used'), /takes no such answer/],
      [{ ...APPROVE, kind: 'secret' }, /Read the page again/],
      [{ ...text, text: ' \n ' }, /no text.*write/i],
      [{ ...text, text: undefined }, /no text.*write/i],
      [{ ...text, text: 'x'.repeat(1001) }, /1,000 characters.*shorten/i],
      [{ kind: 'direction', goal: '' }, /no text.*write/i],
      [{ kind: 'direction', goal: 'x'.repeat(1001) }, /1,000 characters.*shorten/i],
      [{ ...text, text: 'secret'.repeat(50_000) }, /1,000 characters.*shorten/i],
      // What stood there is no longer so, or is not said.
      [{ ...APPROVE, ...shown({ ...CHEAP, title: 'secret' }, 'Approve') }, /changed.*press again/i],
      [{ ...APPROVE, ...shown({ ...CHEAP, state: 'paused' }, 'Approve') }, /changed.*press again/i],
      [{ ...APPROVE, ...shown(CHEAP, 'secret') }, /changed.*press again/i],
      [{ kind: 'approve', direction: 'orders', ...shown(ORDERS, 'Approve') }, /changed.*press again/i],
      [{ ...APPROVE, kind: 'pause', ...shown(CHEAP, 'Pause') }, /changed.*press again/i],
      [{ ...APPROVE, shown: undefined }, /changed.*press again/i],
      [{ ...topic, shown: { title: 3, state: '', words: 'Send' } }, /changed.*press again/i],
    ] as [object, RegExp][]) {
      const { status, body: said } = await press(body)
      const what = JSON.stringify(body).slice(0, 200)
      assert.ok(status >= 400 && status < 500, `${status} ${what}`)
      assert.match(said.refused, why, what)
      assert.doesNotMatch(JSON.stringify(said), /secret/, what)
    }
    assert.deepEqual(files(), [])
    // Without the setting there is no such route, and the view says nothing of it. Nor on a page that no login guards.
    const body = JSON.stringify({ token, project: 'shop', ...APPROVE })
    const off = await served(t, { schedules: createSchedules(home) })
    const open = await served(t, { allow: undefined as never, schedules: createSchedules(home), feedback: createFeedback(home) })
    const { 'Tailscale-User-Login': _, ...local } = { ...WRITER, Host: 'localhost' }
    for (const [{ port }, headers] of [
      [off, WRITER],
      [open, local],
    ] as const) {
      const view = await ask(port, '/view.json', headers)
      assert.deepEqual([view.status, 'learning' in view.body, 'feedback' in view.body], [200, true, false])
      assert.deepEqual(await ask(port, '/feedback', headers, body), { status: 405, body: 'This page only reads.\n' })
    }
    assert.deepEqual(files(), [])
  },
)

test(
  'with 50 files waiting, with an inbox or a folder on the way that is a link, and where it cannot be written, a press is refused with what to do and leaves nothing',
  linux,
  async (t) => {
    const { press, files, inbox, home, research, view } = await site(t)
    for (let n = 0; n < 49; n++) assert.equal((await press({ kind: 'direction', goal: `Goal ${n}` })).status, 200)
    assert.deepEqual([(await press(APPROVE)).status, files().length], [200, 50])
    const more = await press({ kind: 'direction', goal: 'secret' })
    assert.deepEqual([more.status, files().length], [409, 50])
    assert.match(more.body.refused, /^50 presses .*press again/i)
    rmSync(inbox, { recursive: true })
    const out = join(home, 'out')
    mkdirSync(out)
    const refusedFor = async (why: RegExp) => {
      const { status, body } = await press(APPROVE)
      assert.equal(status, 409)
      assert.match(body.refused, why)
      assert.deepEqual(readdirSync(out), [])
    }
    symlinkSync(out, inbox)
    await refusedFor(/inbox is a link.*press again/i)
    assert.deepEqual((await view()).learning.research.refused, [
      { project: 'shop', file: 'research/inbox', why: 'the directory inbox is a link to another place, or no directory' },
    ])
    rmSync(inbox)
    mkdirSync(inbox)
    chmodSync(inbox, 0o500)
    await refusedFor(/EACCES.*press again/)
    chmodSync(inbox, 0o700)
    assert.deepEqual(files(), [])
    renameSync(research, join(home, 'real'))
    symlinkSync(join(home, 'real'), research)
    assert.deepEqual([(await press(APPROVE)).status, readdirSync(join(home, 'real/inbox'))], [422, []])
  },
)

test('a press that waits stands in its answer and in each view as if it was done, and one that was taken only as the files then say', linux, async (t) => {
  const { press, view, files, held, take, put, inbox } = await site(t)
  const parts = ({ learning, feedback: { token: _, ...feedback } }: any) => ({
    states: Object.fromEntries([
      ...learning.research.directions.map((d: any) => [d.direction, d.state]),
      ...learning.research.results.map((r: any) => [r.id, r.state]),
    ]),
    said: learning.research.directions.map((d: any) => d.feedback.map((f: any) => f.text)),
    outline: learning.research.outlines[0].feedback,
    feedback,
  })
  const before = {
    states: { cheap: 'proposed', orders: 'approved', O1: 'proposed', O2: 'proposed', O3: 'proposed', O4: 'done' },
    said: [[], ['Keep it small.']],
    outline: [{ at: '2026-01-03', text: 'Shorter.' }],
    feedback: { projects: ['shop'], starting: [], said: [], refused: [] },
  }
  assert.deepEqual(parts(await view()), before)
  await press(APPROVE)
  await press({ kind: 'pause', direction: 'orders', ...shown(ORDERS, 'Pause') })
  await press({ kind: 'feedback', direction: 'orders', text: 'Good.', ...shown({ ...ORDERS, state: 'paused' }, 'Send') })
  await press(answer('O1', 'dropped', 'Drop'))
  // The later of two answers counts.
  await press(answer('O2', 'later', 'Later'))
  await press(answer('O2', 'approved', 'Approve', 'later'))
  await press({ kind: 'direction', goal: 'Why?' })
  const last = await press({ kind: 'feedback', topic: 'retries', text: 'More.', ...shown(RETRIES, 'Send') })
  const now = parts(last.body)
  assert.deepEqual(now.states, { cheap: 'approved', orders: 'paused', O1: 'dropped', O2: 'approved', O3: 'proposed', O4: 'done' })
  assert.deepEqual(now.said, [[], ['Keep it small.', 'Good.']])
  const { starting, said, refused } = now.feedback
  assert.deepEqual(
    [starting.map((x: any) => [x.project, x.goal]), said.map((x: any) => [x.project, x.topic, x.text]), refused],
    [[['shop', 'Why?']], [['shop', 'retries', 'More.']], []],
  )
  assert.deepEqual(parts(await view()), now, 'a view that is read anew')
  // The program of this test changes no other file, so once all are taken the files say what was there before.
  for (const name of files()) take(name, 'done')
  assert.deepEqual(parts(await view()), before)
  // A result that is done meanwhile stays done, for an approval is no word on its use, and a file that is no press is told.
  await press(answer('O3', 'later', 'Later'))
  const o3 = (state: string) => put('outcomes.yml', [{ id: 'O3', topic: 'retries', kind: 'operations', what: 'What O3 says', state, at: '2026-01-10' }])
  o3('done')
  writeFileSync(join(inbox, 'other.json'), '{"secret": 1}')
  symlinkSync(join(inbox, 'other.json'), join(inbox, 'link.json'))
  const { research } = (await view()).learning
  assert.deepEqual(research.results[0].state, 'done')
  o3('unused')
  assert.equal((await view()).learning.research.results[0].state, 'unused', 'nor does it take the place of that word')
  const done_at = new Date().toISOString()
  put('outcomes.yml', [{ id: 'O3', topic: 'retries', kind: 'operations', what: 'What O3 says', state: 'done', at: '2026-01-10', done_at }])
  const from = new Date(Date.parse(done_at) + 7 * 24 * 60 * 60_000).toISOString()
  assert.equal((await view()).learning.research.results[0].unusedFrom, from)
  const used = await press(answer('O3', 'used', 'Used', 'done'))
  const [o3Now] = used.body.learning.research.results
  assert.deepEqual([used.status, o3Now.state, o3Now.unusedFrom], [200, 'used', undefined], 'with its word it counts as not used at no time')
  assert.deepEqual(research.refused, [
    { project: 'shop', file: 'research/inbox/link.json', why: 'is a link or no file' },
    { project: 'shop', file: 'research/inbox/other.json', why: 'is no press of the page' },
  ])
  // Where one of the folders of those that were taken cannot be read, what waits still stands, and that is told, also beside a refused press.
  await press({ kind: 'pause', direction: 'orders', ...shown(ORDERS, 'Pause') })
  take(files().find((one) => held(one).direction === 'orders')!, 'refused')
  await press(APPROVE)
  for (const part of ['taken', 'refused']) {
    rmSync(join(inbox, part), { recursive: true, force: true })
    symlinkSync(inbox, join(inbox, part))
    const { learning } = await view()
    assert.equal(learning.research.directions[0].state, 'approved', part)
    assert.ok(
      learning.research.refused.some((one: any) => one.file === `research/inbox/${part}` && /is a link/.test(one.why)),
      part,
    )
  }
})

test(
  'a press that the program refused is told for a week or until a later press about the same thing, without its reason, and a new direction with its text',
  linux,
  async (t) => {
    const { press, view, files, held, take, clock, inbox } = await site(t)
    const told = async () => (await view()).feedback.refused.map(({ at: _, id: __, ...one }: any) => one)
    await press(APPROVE)
    await press({ kind: 'direction', goal: 'First\n<i>goal' })
    await press({ kind: 'direction', goal: 'Second goal' })
    await press(answer('O2', 'dropped', 'Drop'))
    await press({ kind: 'feedback', topic: 'retries', text: 'My words', ...shown(RETRIES, 'Send') })
    for (const name of files()) take(name, 'refused')
    const approve = { project: 'shop', kind: 'approve', direction: 'cheap', words: 'Approve' }
    const goals = ['First\n<i>goal', 'Second goal'].map((goal) => ({ project: 'shop', kind: 'direction', goal, words: 'Start' }))
    const rest = [
      { project: 'shop', kind: 'answer', outcome: 'O2', topic: 'retries', said: 'dropped', words: 'Drop' },
      { project: 'shop', kind: 'feedback', topic: 'retries', text: 'My words', words: 'Send' },
    ]
    assert.deepEqual(await told(), [approve, ...goals, ...rest], 'both new directions keep their text')
    const seen = await view()
    assert.doesNotMatch(JSON.stringify(seen), /secret reason/)
    assert.equal(seen.learning.research.directions[0].state, 'proposed', 'it did not hold')
    // A later press takes the word away, while it waits and after it was taken; another thing keeps its own.
    await press(APPROVE)
    assert.deepEqual(await told(), [...goals, ...rest])
    take(files()[0]!, 'done')
    assert.deepEqual(await told(), [...goals, ...rest])
    // While those that were taken cannot be read it is not known which refusals a later press ended, so none is told, but that is.
    renameSync(join(inbox, 'taken'), join(inbox, 'away'))
    symlinkSync(inbox, join(inbox, 'taken'))
    assert.deepEqual(await told(), [])
    assert.deepEqual(
      (await view()).learning.research.refused.map((one: any) => one.file),
      ['research/inbox/taken'],
    )
    rmSync(join(inbox, 'taken'))
    renameSync(join(inbox, 'away'), join(inbox, 'taken'))
    assert.deepEqual(await told(), [...goals, ...rest])
    await press({ kind: 'direction', goal: 'Third' })
    assert.deepEqual(await told(), rest)
    clock.now += WEEK - MINUTE
    assert.deepEqual(await told(), rest)
    clock.now += 2 * MINUTE
    assert.deepEqual(await told(), [])
    // What was said of a direction and its approval are two things: neither takes the word of the other away.
    await press({ kind: 'feedback', direction: 'cheap', text: 'Too dear', ...shown(CHEAP, 'Send') })
    take(files().find((one) => held(one).kind === 'feedback')!, 'refused')
    await press({ kind: 'approve', direction: 'cheap', ...shown(CHEAP, 'Approve') })
    const dear = { project: 'shop', kind: 'feedback', direction: 'cheap', text: 'Too dear', words: 'Send' }
    assert.deepEqual(await told(), [dear])
    take(files().find((one) => held(one).kind === 'approve')!, 'refused')
    await press({ kind: 'feedback', direction: 'cheap', text: 'Good', ...shown(CHEAP, 'Send') })
    assert.deepEqual(await told(), [approve])
    clock.now += WEEK
    // The time that the file says counts, also where the file was copied since.
    for (const name of readdirSync(join(inbox, 'refused'))) utimesSync(join(inbox, 'refused', name), clock.now / 1000, clock.now / 1000)
    assert.deepEqual(await told(), [])
  },
)

test('a Topic that only an answer of the Host or a Schedule names takes feedback in its Project', linux, async (t) => {
  const answers = { results: researchList().results.map((one) => ({ ...one, topic: 'tax' })) }
  const open = () => ({ ...nowhere(), ask: async (op: string) => (op === 'research.list' ? answers : answered(op)) }) as never
  const { press, home, files } = await site(t, { open })
  const entry = { name: 'weekly', project: 'shop', workflow: 'research', at: 'weekly' }
  writeFileSync(join(home, 'cordis.patch.yml'), stringify([{ id: 'schedule', config: { schedules: [entry] } }]))
  const said: number[] = []
  for (const topic of ['tax', 'weekly', 'monthly'])
    said.push((await press({ kind: 'feedback', topic, text: 'Good.', ...shown({ title: 'Its title', state: '' }, 'Send') })).status)
  assert.deepEqual([said, files().length], [[200, 200, 422], 2])
})
