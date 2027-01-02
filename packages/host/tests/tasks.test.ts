/** The work list in the store, through a real Host: every change is kept, in what order the items stand, and what a restart, a kill and a backup leave. */
import assert from 'node:assert/strict'
import { spawnSync, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { ApiError, type Result } from '@system/api'
import { call, request, socketPath } from '@system/api/socket'
import { connect as client } from '../../mcp/tests/support/client.ts'
import { fold, recordSchema } from '../../work/src/record.ts'
import { writeState } from '../../work/tests/fixtures/ghstate.ts'
import { placeOf, submitFor } from '../src/items.ts'
import { seenBy } from '../src/tasks.ts'
import { listed, memoryTasks } from './fixtures/tasks.ts'
import { launcher, serveHost } from './support/process.ts'

const cli = resolve(import.meta.dirname, '../../cli/bin/system.ts')
const restoring = resolve(import.meta.dirname, '../../../docs/operations/restore-a-backup.md')
const MACHINE = 'laptop-3k'

const environment = (home: string) => {
  const { DSH_HOME: _dsh, ...rest } = process.env
  return { ...rest, SYSTEM_HOME: home }
}
/** A home with a directory for each Project, alone in a directory of this test. */
function homeOf(t: TestContext, projects: string[]): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-tasks-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = join(dir, 'home')
  mkdirSync(home, { mode: 0o700 })
  for (const project of projects) mkdirSync(join(home, 'projects', project), { recursive: true })
  writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([{ id: 'machines', config: { names: [MACHINE] } }]))
  return home
}
async function serve(t: TestContext, home: string): Promise<ChildProcess> {
  const { child } = await serveHost(environment(home), ({ child }) => t.after(() => void child.kill('SIGKILL')))
  return child
}
async function stop(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  const ended = once(child, 'exit')
  child.kill(signal)
  await ended
}
function ran(home: string, command: string, args: string[]): string {
  const run = spawnSync(command, args, { env: environment(home), encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL' })
  assert.equal(run.status, 0, run.stderr)
  return run.stdout
}
/** Send these in one write, so that the Host has them all at once and in this order; `answered` gets the place of each that is carried out. */
async function atOnce(home: string, requests: [name: string, params: object][], answered: (n: number) => void = () => {}): Promise<number[]> {
  const socket = connect(socketPath(home))
  socket.on('error', () => {})
  const done: number[] = []
  socket.write(requests.map(([method, params], id) => `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`).join(''))
  let replies = 0
  try {
    for await (const line of createInterface({ input: socket })) {
      const { id, result } = JSON.parse(line)
      if (result) {
        done.push(id)
        answered(id)
      }
      if (++replies === requests.length) break
    }
  } catch (error) {
    // A Host that is killed ends the connection or resets it, or breaks it while the requests are still written; `readline` throws the last two.
    if (!['ECONNRESET', 'EPIPE'].includes((error as NodeJS.ErrnoException).code!)) throw error
  }
  socket.destroy()
  return done
}
/** The IDs of a list in their order. */
const idsOf = async (home: string, project = 'shop') => (await call(socketPath(home), 'todo.list', { project, limit: 200 })).items!.map(({ id }) => id)
const refusal = (code: string, why: RegExp) => (error: unknown) => {
  assert.ok(error instanceof ApiError, String(error))
  assert.deepEqual([error.code, why.test(error.message)], [code, true], error.message)
  return true
}

test('every change of an item is kept with its time and its sender, also after it was removed, over a restart and in a backup that is restored; a TODO.yml is not touched', {
  timeout: 300_000,
}, async (t) => {
  const home = homeOf(t, ['shop', 'garden', 'bare'])
  const files = { shop: 'items: "broken', garden: 'items:\n  - { id: old, title: From the file, when: now }\n' }
  for (const [project, text] of Object.entries(files)) writeFileSync(join(home, 'projects', project, 'TODO.yml'), text)
  let host = await serve(t, home)
  const ask = (name: string, params: object, machine?: string) => request(socketPath(home), name, { project: 'shop', ...params }, undefined, machine)
  const history = async (params: object = {}) => (await ask('todo.history', { id: 'till', ...params })) as { changes: Record<string, unknown>[]; next?: number }
  const said = async () => [await history(), await idsOf(home), await history({ id: 'kept' })]

  const began = new Date().toISOString()
  await ask('todo.add', { id: 'kept', title: 'Stays', when: 'soon' }, MACHINE)
  const added = await ask('todo.add', { id: 'till', title: 'Mend the till', when: 'now', note: 'Ask ann@example.com', waits_until: '', more: false })
  assert.deepEqual(added, { item: { id: 'till', title: 'Mend the till', when: 'now', note: 'Ask [email]', state: 'to do', because: 'nothing is linked' } })
  for (const project of ['garden', 'bare']) assert.deepEqual(await idsOf(home, project), [], `${project} has an empty list`)
  await ask('todo.add', { project: 'bare', id: 'one', title: 'T', when: 'now' })
  await ask('todo.change', { id: 'till', waits_for: 'kept', waits_until: '2999-01-01', works: ['w-0123456789abcdef'], before: 'kept' }, MACHINE)
  await ask('todo.change', { id: 'till', waits_for: '', waits_until: '', works: [], more: true, done: '2026-12-24', note: '' })
  const removed = (await ask('todo.change', { id: 'till', remove: true })) as Result<'todo.change'>
  assert.deepEqual([removed.removed, removed.item.title, removed.item.done], [true, 'Mend the till', '2026-12-24'], 'a removed item is given as it was')

  const { changes } = await history()
  assert.deepEqual(
    changes.map(({ at: _at, ...change }) => change),
    [
      { set: { title: 'Mend the till', when: 'now', note: 'Ask [email]' }, after: 'kept' },
      { machine: MACHINE, set: { waits_for: 'kept', waits_until: '2999-01-01', works: ['w-0123456789abcdef'] }, first: true },
      { set: { waits_for: '', waits_until: '', works: [], more: true, done: '2026-12-24', note: '' } },
      { removed: true },
    ],
  )
  const times = [began, ...changes.map(({ at }) => String(at)), new Date().toISOString()]
  assert.deepEqual(times, times.toSorted(), 'each has the time at which it was made')
  assert.deepEqual(await idsOf(home), ['kept'])
  assert.equal((await history({ id: 'kept' })).changes[0]!.machine, MACHINE, 'an addition has its sender too')
  assert.deepEqual(await history({ limit: 3 }), { project: 'shop', id: 'till', changes: changes.slice(0, 3), next: 3 })
  assert.deepEqual(await history({ after: 3 }), { project: 'shop', id: 'till', changes: changes.slice(3) })
  assert.deepEqual(JSON.parse(ran(home, process.execPath, [cli, 'todo', 'history', '--project', 'shop', '--id', 'till'])), await history())
  assert.deepEqual(await ask('todo.history', { id: 'till' }, MACHINE), await history(), 'another machine may read it')
  await assert.rejects(history({ id: 'nobody' }), refusal('not_found', /^id: .*nobody/))
  // A removal sent again after a lost answer.
  const before = await said()
  await assert.rejects(ask('todo.change', { id: 'till', remove: true }), refusal('not_found', /^id: .*till.*removed at/))

  await stop(host)
  // A stored change may have set a text that no operation takes.
  const store = new DatabaseSync(join(home, 'state.sqlite'))
  const row = store.prepare('SELECT * FROM u_system_tasks_items WHERE value LIKE \'%"bare"%\'').get()!
  const change = { at: began, set: { title: 'Old', when: 'now', waiting: 'Which till?' }, place: { rank: 'n' } }
  const stored = { ...row, key: String(row.key).replace('one', 'old'), value: JSON.stringify({ project: 'bare', id: 'old', changes: [change] }) }
  const columns = Object.keys(stored)
  store.prepare(`INSERT INTO u_system_tasks_items (${columns}) VALUES (${columns.map(() => '?')})`).run(...Object.values(stored))
  store.close()
  host = await serve(t, home)
  const old = { project: 'bare', id: 'old' }
  const noted = (await ask('todo.change', { ...old, note: 'n' })) as Result<'todo.change'>
  assert.deepEqual(noted.item, { id: 'old', title: 'Old', when: 'now', note: 'n', state: 'to do', because: 'nothing is linked' })
  assert.deepEqual((await history(old)).changes[0]!.set, change.set)
  assert.deepEqual(await said(), before, 'a restart changes no answer')

  const { path } = JSON.parse(ran(home, process.execPath, [launcher, 'backup']))
  await ask('todo.add', { id: 'till', title: 'Mend it again', when: 'soon' })
  await ask('todo.change', { id: 'kept', remove: true })
  assert.deepEqual([(await history()).changes.length, await idsOf(home)], [5, ['till']], 'an id that was removed goes on with its history')
  await stop(host)
  // The block that the page on restoring gives to paste.
  const block = /^```sh\n(\(\n {2}home=[\s\S]*?)^```/m.exec(readFileSync(restoring, 'utf8'))![1]!
  ran(home, 'sh', ['-c', block.replaceAll('<time>', String(path).split('/').at(-1)!)])
  await serve(t, home)
  assert.deepEqual(await said(), before, 'the list is as at the time of the backup')
  for (const [project, text] of Object.entries(files)) {
    assert.equal(readFileSync(join(home, 'projects', project, 'TODO.yml'), 'utf8'), text)
    assert.deepEqual(readdirSync(join(home, 'projects', project)), ['TODO.yml'])
  }
  assert.deepEqual(readdirSync(join(home, 'projects', 'bare')), [], 'a list makes no file')
})

test('a question is asked and answered with the command line and over MCP, waits in status until it is answered, and is kept with its answer and both times over a restart; what cannot be asked or answered is refused with what to do and changes nothing', {
  timeout: 300_000,
}, async (t) => {
  const home = homeOf(t, ['shop', 'garden'])
  const host = await serve(t, home)
  const mcp = await client(t, home)
  const own = (name: string, params: object, machine?: string) => request(socketPath(home), name, { project: 'shop', ...params }, undefined, machine)
  const system = (operation: string, ...args: string[]) =>
    JSON.parse(ran(home, process.execPath, [cli, 'todo', operation, '--project', 'shop', '--id', 'till', ...args]))
  const tool = async (name: string, params: object) => (await mcp.call(name, { project: 'garden', id: 'hose', ...params })).structuredContent
  await own('todo.add', { id: 'till', title: 'Mend the till', when: 'now' })
  await own('todo.add', { project: 'garden', id: 'hose', title: 'Buy a hose', when: 'now' })
  const DETAIL = 'The old one leaks.\n\n- It is from ann@example.com.'
  const till = { question: 'Keep the old till?', recommend: 'No, it is slow.', detail: DETAIL.replace('ann@example.com', '[email]') }
  const hose = { question: 'Buy the long hose?', recommend: 'Yes.' }

  const { item } = system('ask', '--question', till.question, '--recommend', till.recommend, '--detail', DETAIL)
  const tillAt = item.asked.askedAt
  assert.deepEqual([item.state, item.because, item.asked], ['waiting', `the operator is asked: ${till.question}`, { ...till, askedAt: tillAt }])
  const hoseAt = (await tool('todo_ask', hose)).item.asked.askedAt
  const asked = async () => (await call(socketPath(home), 'status', {})).operator.asked
  const both = [
    { project: 'shop', item: 'till', title: 'Mend the till', ...till, askedAt: tillAt },
    { project: 'garden', item: 'hose', title: 'Buy a hose', ...hose, askedAt: hoseAt },
  ]
  assert.deepEqual(await asked(), { items: both, omitted: 0 }, 'the longest waiting first')
  const listed = async (project: string) => (await call(socketPath(home), 'todo.list', { project })).items[0]!
  const waiting = await listed('shop')
  assert.deepEqual([waiting.state, waiting.byHand, waiting.asked], ['waiting', undefined, { ...till, askedAt: tillAt }])

  // The same again changes nothing; what does not fit says what to do.
  await own('todo.add', { id: 'quiet', title: 'Nothing asked', when: 'now' })
  const history = async () => [await own('todo.history', { id: 'till' }), await own('todo.history', { project: 'garden', id: 'hose' })]
  const before = await history()
  await own('todo.ask', { id: 'till', ...till, detail: DETAIL })
  const fits = { id: 'quiet', question: 'Why?', recommend: 'Yes.' }
  for (const [name, params, code, why] of [
    ['todo.ask', { ...fits, id: 'till' }, 'refused', /^question: .*Keep the old till\?.*todo\.answer/],
    ['todo.ask', { id: 'till', question: till.question, recommend: 'Yes.' }, 'refused', /open question/],
    ['todo.ask', { ...fits, id: 'nowhere' }, 'not_found', /^id: .*no item nowhere/],
    ['todo.answer', { id: 'nowhere', answer: 'Yes' }, 'not_found', /^id: .*no item nowhere/],
    ['todo.ask', { ...fits, project: 'unknown' }, 'not_found', /^project: /],
    ['todo.answer', { id: 'quiet', answer: 'Yes' }, 'refused', /^id: nothing is asked.*notes\.add.*todo\.ask/],
    ['todo.answer', { id: 'till', answer: 'Yes', withdrawn: 'Old' }, 'invalid_params', /one of the two/],
    ['todo.answer', { id: 'till' }, 'invalid_params', /one of the two/],
    ['todo.ask', { ...fits, question: 'Say why.' }, 'invalid_params', /does not end with "\?"/],
    ['todo.ask', { ...fits, question: 'Why?\nWhen?' }, 'invalid_params', /not on one line/],
    ['todo.ask', { ...fits, question: `${'y'.repeat(200)}?` }, 'invalid_params', /200/],
    ['todo.ask', { ...fits, pulls: Array.from({ length: 11 }, (_, n) => n + 1) }, 'invalid_params', /pulls/],
    ['todo.ask', { ...fits, recommend: 'Yes.\nNo.' }, 'invalid_params', /not on one line/],
  ] as const)
    await assert.rejects(own(name, params), refusal(code, why), JSON.stringify(params))
  for (const name of ['todo.ask', 'todo.answer'])
    await assert.rejects(
      own(name, { ...fits, answer: 'Yes' }, MACHINE),
      refusal('refused', new RegExp(`may not ask for ${name}: .*only in a session on the Host's own machine`)),
    )
  assert.deepEqual(await history(), before)
  assert.deepEqual(await asked(), { items: both, omitted: 0 })

  // An answer, and a question that is taken back; then the item is as its Works leave it.
  const answer = 'Yes, until May.\nAsk ann@example.com.'
  const done = system('answer', '--answer', answer).item
  await tool('todo_answer', { withdrawn: 'The shed has one.' })
  assert.deepEqual(await own('todo.answer', { id: 'till', answer }), { item: done }, 'the same answer again changes nothing')
  assert.deepEqual(await asked(), { items: [], omitted: 0 })
  const { answeredAt, ...kept } = done.answered
  assert.deepEqual([done.state, done.asked], ['to do', undefined])
  assert.deepEqual(kept, { question: till.question, recommend: till.recommend, answer: 'Yes, until May.\nAsk [email].', askedAt: tillAt })
  assert.ok(answeredAt > tillAt)
  const said = async () => [await history(), await listed('shop'), await listed('garden')] as const
  const all = await said()
  assert.deepEqual(
    all[0].map((one) => (one as Result<'todo.history'>).changes.slice(1)),
    [
      [
        { at: tillAt, asked: till },
        { at: answeredAt, answered: { answer: 'Yes, until May.\nAsk [email].' } },
      ],
      [
        { at: hoseAt, asked: hose },
        { at: all[2].answered!.answeredAt, answered: { withdrawn: 'The shed has one.' } },
      ],
    ],
  )
  assert.deepEqual([all[1].state, all[1].answered], ['to do', { ...kept, answer: 'Yes, until May. Ask [email].', answeredAt }])
  await stop(host)
  await serve(t, home)
  assert.deepEqual(await said(), all, 'a restart changes no answer')

  // A new question leaves the last answer; an item that is taken out takes both with it, and its history keeps them.
  await own('todo.ask', { id: 'till', question: 'Sell it?', recommend: 'Yes.' })
  const second = await listed('shop')
  assert.deepEqual([second.asked!.question, second.answered!.answeredAt], ['Sell it?', answeredAt])
  await own('todo.change', { id: 'till', remove: true })
  await own('todo.add', { id: 'till', title: 'Mend the till', when: 'now', before: 'quiet' })
  const anew = await listed('shop')
  assert.deepEqual([anew.id, anew.state, anew.asked, anew.answered, (await asked()).items], ['till', 'to do', undefined, undefined, []])
  assert.equal(((await own('todo.history', { id: 'till' })) as Result<'todo.history'>).changes.length, 6)
})

test('an item names the goal it is for, a direction of its own Project or of another, which both lists give over a restart and after the direction went away; one that is not there or could not be read is refused with that and changes nothing', {
  timeout: 300_000,
}, async (t) => {
  const home = homeOf(t, ['shop', 'garden'])
  const directions = join(home, 'projects', 'shop', 'research', 'directions')
  mkdirSync(directions, { recursive: true })
  const put = (name: string, text: string) => writeFileSync(join(directions, `${name}.yml`), text)
  put('orders', 'title: Fewer lost orders\nstate: approved\n')
  put('Old runs', 'title: Cheaper runs\nstate: paused\n')
  put('broken', 'title: "secret')
  let host = await serve(t, home)
  const ask = (name: string, params: object) => request(socketPath(home), name, { project: 'garden', ...params }) as Promise<any>
  const goals = async () => (await ask('todo.list', {})).items.map(({ id, goal }: { id: string; goal?: string }) => [id, goal])
  const history = async (id = 'till') => (await ask('todo.history', { id })).changes.map(({ set }: { set?: object }) => set)
  const rest = { title: 'T', when: 'now' }

  const { item } = await ask('todo.add', { id: 'till', ...rest, goal: 'shop/orders' })
  assert.deepEqual(item, { id: 'till', ...rest, goal: 'shop/orders', state: 'to do', because: 'nothing is linked' })
  await ask('todo.add', { id: 'none', ...rest, goal: '' })
  await ask('todo.add', { id: 'hose', ...rest })
  assert.equal((await ask('todo.change', { id: 'hose', goal: 'shop/Old runs' })).item.goal, 'shop/Old runs')
  const set = [
    ['till', 'shop/orders'],
    ['none', undefined],
    ['hose', 'shop/Old runs'],
  ]
  const before = [await history(), await history('hose')]
  assert.deepEqual([await goals(), before], [set, [[{ ...rest, goal: 'shop/orders' }], [rest, { goal: 'shop/Old runs' }]]])

  const none = /^goal: .*no direction .*direction\.list/
  const unread = (file: string) => new RegExp(`^goal: .*not known: ${file} (?!.*secret)`)
  const refused = async (goal: string, code: string, why: RegExp) => {
    for (const [name, params] of [
      ['todo.change', { id: 'till', note: 'n' }],
      ['todo.add', { id: 'new', ...rest }],
    ] as const)
      await assert.rejects(ask(name, { ...params, goal }), refusal(code, why), `${name} ${goal}`)
  }
  for (const goal of ['shop/nowhere', 'garden/orders', 'unknown/orders', 'shop/..']) await refused(goal, 'not_found', none)
  for (const goal of ['orders', '/orders', 'shop/', 'shop/a/b', '../shop/orders', 'shop/orders\n'])
    await refused(goal, 'invalid_params', /<project>\/<direction>.*direction\.list.*at goal/s)
  await refused('shop/broken', 'refused', unread('research/directions/broken\\.yml'))
  // The whole directory, and no directory of a Project at all.
  const aside = join(home, 'aside')
  renameSync(directions, aside)
  writeFileSync(directions, '')
  await refused('shop/Old runs', 'refused', unread('research/directions'))
  rmSync(directions)
  assert.deepEqual([await goals(), [await history(), await history('hose')]], [set, before])

  // The direction is away: its items keep it, also when it is sent again, and it is given to no other.
  await ask('todo.change', { id: 'till', goal: 'shop/orders', note: 'n' })
  await refused('shop/Old runs', 'not_found', none)
  await stop(host)
  host = await serve(t, home)
  assert.deepEqual([await goals(), (await history()).slice(1)], [set, [{ note: 'n' }]])

  await ask('todo.change', { id: 'till', goal: '' })
  assert.deepEqual([(await goals())[0], (await history()).at(-1)], [['till', undefined], { goal: '' }])

  // Past the files that are read, one is not said to be missing.
  renameSync(aside, directions)
  for (let n = 0; n < 200; n++) put(`a-${n}`, 'title: T\nstate: approved\n')
  await refused('shop/orders', 'refused', unread('research/directions'))

  await stop(host)
  const patch = join(home, 'cordis.patch.yml')
  writeFileSync(
    patch,
    JSON.stringify([...JSON.parse(readFileSync(patch, 'utf8')), { id: 'research-flow', disabled: true }, { id: 'research', disabled: true }]),
  )
  await serve(t, home)
  await refused('shop/orders', 'refused', /^goal: the row research is not mounted/)
})

test('an item stands where before, after or its when put it, also when many come at once; what does not fit or is sent again changes nothing, and a kill leaves each item whole', {
  timeout: 300_000,
}, async (t) => {
  const start = ['a now', 'b now', 'c soon', 'd later']
  const item = (id: string, when = 'now', more: object = {}) => ({ id, title: 'T', when, ...more })
  const rows: [what: string, calls: object[], order: string][] = [
    ['after the last with the same when', [item('x')], 'a b x c d'],
    ['at the end without one', [item('x', 'never')], 'a b c d x'],
    ['before the first', [item('x', 'now', { before: 'a' })], 'x a b c d'],
    ['before one between', [item('x', 'later', { before: 'c' })], 'a b x c d'],
    ['after one between', [item('x', 'later', { after: 'a' })], 'a x b c d'],
    ['after the last', [item('x', 'now', { after: 'd' })], 'a b c d x'],
    ['two at one place', [item('x', 'now', { after: 'a' }), item('y', 'now', { after: 'a' })], 'a y x b c d'],
    ['a move down', [{ id: 'a', after: 'c' }], 'b c a d'],
    ['a move up', [{ id: 'd', before: 'b' }], 'a d b c'],
    ['a move to the start', [{ id: 'd', before: 'a' }], 'd a b c'],
    ['a move to the end', [{ id: 'a', after: 'd' }], 'b c d a'],
    ['a move to where it stands', [{ id: 'b', after: 'a' }], 'a b c d'],
    ['another when does not move', [{ id: 'a', when: 'later' }], 'a b c d'],
    ['a new one goes after the last with the when', [{ id: 'a', when: 'later' }, item('x', 'later')], 'a b c d x'],
    ['one that is gone leaves the others', [{ id: 'b', remove: true }], 'a c d'],
    ['one that was removed is placed anew', [{ id: 'a', remove: true }, item('a', 'later')], 'b c d a'],
    ['the list may become empty', [...'abcd'].map((id) => ({ id, remove: true })), ''],
    ['and begin again', [...[...'abcd'].map((id) => ({ id, remove: true })), item('x')], 'x'],
  ]
  const home = homeOf(t, [...rows.map((_, n) => `p-${n}`), 'shop', 'full'])
  const host = await serve(t, home)
  const writing = (project: string, fields: object): [string, object] => ['title' in fields ? 'todo.add' : 'todo.change', { project, ...fields }]
  const send = (project: string, fields: object) => request(socketPath(home), ...writing(project, fields))
  const begin = async (project: string) => {
    for (const one of start) await send(project, item(...(one.split(' ') as [string, string])))
  }
  for (const [n, [what, calls, order]] of rows.entries()) {
    await begin(`p-${n}`)
    for (const one of calls) await send(`p-${n}`, one)
    assert.equal((await idsOf(home, `p-${n}`)).join(' '), order, what)
  }
  assert.deepEqual(await idsOf(home), [], 'the list of one Project has nothing of another')
  // Every item of this one was removed.
  const emptied = `p-${rows.findIndex(([, , order]) => order === '')}`
  rmSync(join(home, 'projects', emptied), { recursive: true })
  assert.deepEqual(await idsOf(home, emptied), [], 'a Project that had an item is answered also without its directory')

  // At once: each finds what the ones before it left.
  await begin('shop')
  const many = Array.from({ length: 40 }, (_, n) => `n-${n}`)
  const burst = [...many.map((id) => item(id, 'now', { after: 'a' })), { id: 'd', before: 'a' }, { id: 'b', doing: 'By hand' }, item('last'), item('last')]
  assert.equal(
    (
      await atOnce(
        home,
        burst.map((one) => writing('shop', one)),
      )
    ).length,
    burst.length - 1,
    'one of two with the same id is refused',
  )
  assert.deepEqual(await idsOf(home), ['d', 'a', ...many.toReversed(), 'b', 'last', 'c'])

  const all = async () => {
    const ids = await idsOf(home)
    const histories = []
    for (const id of ids) histories.push(await request(socketPath(home), 'todo.history', { project: 'shop', id }))
    return [ids, histories]
  }
  // A wait for an item that was taken out closes a ring when the item is added again.
  await send('shop', { id: 'a', waits_for: 'd' })
  await send('shop', item('gone'))
  await send('shop', { id: 'c', waits_for: 'gone' })
  await send('shop', { id: 'gone', remove: true })
  await send('shop', { id: 'b', waits_for: 'a' })
  const before = await all()
  const noWaiting = /waits_for .*waits_until .*todo\.ask/
  // What was carried out and is sent again.
  await send('shop', { id: 'd', before: 'a' })
  await send('shop', { id: 'b', doing: 'By hand', waits_until: '', works: [], more: false })
  for (const [fields, code, why] of [
    [item('n-39', 'now', { after: 'a' }), 'refused', /^id: n-39 is already an item/],
    [item('x', 'now', { before: 'nowhere' }), 'not_found', /^before: .*no other item nowhere/],
    [item('x', 'now', { after: 'nowhere' }), 'not_found', /^after: .*no other item nowhere/],
    [item('x', 'now', { after: 'a', before: 'b' }), 'invalid_params', /not both/],
    [item('Not A Slug'), 'invalid_params', /not a slug/],
    [item('x', 'Not A Slug'), 'invalid_params', /not a slug/],
    [item('x', 'now', { found: '2026-02-30' }), 'invalid_params', /at found/],
    [item('x', 'now', { works: ['w-1'] }), 'invalid_params', /not a Work ID/],
    [item('x', 'now', { pulls: [0] }), 'invalid_params', /at pulls/],
    [item('x', 'now', { state: 'done' }), 'invalid_params', /"state"/],
    [{ ...item('x'), title: ' ' }, 'invalid_params', /at title/],
    [{ id: 'a', done: 'yesterday' }, 'invalid_params', /at done/],
    [{ id: 'a', works: ['w-1'] }, 'invalid_params', /not a Work ID/],
    [{ id: 'a', doing: 'X', before: 'nowhere' }, 'not_found', /^before: .*no other item nowhere/],
    [{ id: 'a', after: 'a' }, 'not_found', /^after: .*no other item a/],
    [{ id: 'a', remove: true, doing: 'X' }, 'invalid_params', /takes no other field/],
    [{ id: 'a', waits_for: 'a' }, 'refused', /^waits_for: .*a → a$/],
    [{ id: 'd', waits_for: 'b', note: 'n' }, 'refused', /^waits_for: .*d → b → a → d$/],
    [item('gone', 'now', { waits_for: 'c' }), 'refused', /^waits_for: .*gone → c → gone$/],
    [{ id: 'a', waits_for: 'gone' }, 'not_found', /^waits_for: .*no other item gone/],
    [{ id: 'a', waits_until: 'soon' }, 'invalid_params', /at waits_until/],
    [{ id: 'a', release: 'abc1234' }, 'invalid_params', /whole hash/],
    [{ id: 'a', waiting: '' }, 'invalid_params', noWaiting],
    [item('x', 'now', { waiting: 'Why?' }), 'invalid_params', noWaiting],
    [{ id: 'nowhere', doing: 'X' }, 'not_found', /^id: .*no item nowhere/],
  ] as const)
    await assert.rejects(send('shop', fields), refusal(code, why), JSON.stringify(fields))
  for (const project of ['unknown', '..', '../shop'])
    await assert.rejects(send(project, item('x')), refusal(project === 'unknown' ? 'not_found' : 'invalid_params', /project/))
  assert.deepEqual(await all(), before)

  // More than one answer can carry.
  await send('full', item('x', 'now', { note: 'n'.repeat(900_000) }))
  for (const n of [1, 2, 3, 4, 5]) await send('full', { id: 'x', note: String(n).repeat(60_000), doing: String(n).repeat(60_000) })
  const pages: Result<'todo.history'>[] = []
  do pages.push(await call(socketPath(home), 'todo.history', { project: 'full', id: 'x', after: pages.at(-1)?.next ?? 0 }))
  while (pages.at(-1)!.next !== undefined)
  const kept = pages.flatMap(({ changes }) => changes)
  assert.deepEqual([pages.length > 1, kept.map(({ set }) => set!.note!.slice(0, 1))], [true, ['n', '1', '2', '3', '4', '5']])
  assert.ok(kept[0]!.set!.note!.endsWith('…'), 'a text that is cut says so')

  // Killed in the middle: what was answered is there, and no change is half. Each item is added, moved with a field, and removed.
  const steps = Array.from({ length: 130 }, (_, n) => `k-${n}`).flatMap((id): { id: string; ask: object; kept: object }[] => [
    { id, ask: item(id, 'killed', { note: id }), kept: { set: { title: 'T', when: 'killed', note: id }, after: 'c' } },
    { id, ask: { id, doing: id, after: 'a' }, kept: { set: { doing: id }, after: 'a' } },
    { id, ask: { id, remove: true }, kept: { removed: true } },
  ])
  let stopped: Promise<void> | undefined
  const answered = await atOnce(
    home,
    steps.map(({ ask }) => writing('shop', ask)),
    (n) => {
      if (n >= 30) stopped ??= stop(host, 'SIGKILL')
    },
  )
  await stopped
  await serve(t, home)
  const left: object[] = []
  for (const id of new Set(steps.map((one) => one.id))) {
    const told = await call(socketPath(home), 'todo.history', { project: 'shop', id }).catch((error: unknown) => {
      assert.ok(refusal('not_found', /never had an item/)(error))
    })
    if (!told) break
    left.push(...told.changes.map(({ at: _at, ...change }) => ({ id, kept: change })))
  }
  t.diagnostic(`${answered.length} of ${steps.length} were answered before the kill, and ${left.length} are kept`)
  assert.ok(left.length >= answered.length)
  assert.deepEqual(
    left,
    steps.slice(0, left.length).map(({ id, kept }) => ({ id, kept })),
    'each whole, in the order in which they came',
  )
})

test('a Host without the row tasks refuses what needs a list and lets a Work for a topic go on to admission, of its own client and of another machine', {
  timeout: 120_000,
}, async (t) => {
  const home = homeOf(t, ['shop'])
  const patch = join(home, 'cordis.patch.yml')
  writeFileSync(patch, JSON.stringify([...JSON.parse(readFileSync(patch, 'utf8')), { id: 'tasks', disabled: true }]))
  await serve(t, home)
  const without = refusal('refused', /the row tasks is not mounted/)
  for (const machine of [undefined, MACHINE]) {
    const ask = (name: string, params: object) => request(socketPath(home), name, { project: 'shop', ...params }, undefined, machine)
    await assert.rejects(
      ask('work.submit', { workflow: 'brainstorm', topic: 'soil', task: { title: 'T', goal: 'G' } }),
      refusal('refused', /^no Worker with brainstorm/),
    )
    await assert.rejects(ask('todo.add', { id: 'x', title: 'T', when: 'now' }), without)
  }
  await assert.rejects(call(socketPath(home), 'status', {}), without)
})

test('an item that another client adds while a Work is submitted for it is the item of that Work, and is not taken away with it', async () => {
  const tasks = memoryTasks()
  const take = placeOf(() => tasks, { workflow: 'development', task: { title: 'T' }, item: 'x' })('shop', undefined)
  // Its write is under way, so the submission does not find it yet.
  const [, taken] = await Promise.all([tasks.add({ project: 'shop', id: 'x', title: 'Theirs', when: 'now' }), take()])
  assert.deepEqual(taken, { item: 'x' })
})

test('an empty goal from a device leaves one that it is not told of, also when that is set at the same moment', async () => {
  const tasks = memoryTasks()
  const item = { project: 'shop', id: 'x' }
  await tasks.add({ ...item, title: 'T', when: 'now' })
  // The first write is under way when the device asks.
  await Promise.all([tasks.change({ ...item, goal: 'garden/aim' }), seenBy(tasks, ['shop']).change({ ...item, goal: '' }, MACHINE)])
  assert.equal(tasks.lists().get('shop')![0]!.goal, 'garden/aim')
})

test('a workspace whose name the operations of the list refuse gets no item, and the refusal says how to name it', () => {
  const tasks = memoryTasks()
  const task = { title: 'T' }
  for (const item of ['x', undefined])
    assert.throws(
      () => placeOf(() => tasks, { workflow: 'development', task, item })('my shop', undefined),
      refusal('refused', /^item: my shop is no name of a work list.*set `name` of its workspace in the settings/),
    )
  assert.equal(tasks.lists().size, 0)
  assert.equal(placeOf(() => tasks, { workflow: 'investigate', task, topic: 'soil' })('my shop', undefined)(), undefined)
})

test('the refusal of a submission that names neither names only the items that are not done, as todo.list states them, and does not wait long for the git host', {
  timeout: 120_000,
}, async (t) => {
  const home = homeOf(t, ['shop'])
  const repository = join(home, 'repository')
  ran(home, 'git', ['init', '--quiet', repository])
  ran(home, 'git', ['-C', repository, 'remote', 'add', 'origin', 'https://github.com/test/project.git'])
  mkdirSync(join(home, 'bin'))
  symlinkSync(resolve(import.meta.dirname, '../../work/tests/fixtures/gh.mjs'), join(home, 'bin', 'gh'))
  const github = join(home, 'github.json')
  const prs = [
    { number: 1, state: 'MERGED', mergedAt: '2026-12-01T00:00:00Z' },
    { number: 2, state: 'OPEN' },
  ]
  writeState(github, { calls: [], prs })
  const path = process.env.PATH
  t.after(() => {
    process.env.PATH = path
    delete process.env.FAKE_GH_STATE
  })
  process.env.PATH = `${join(home, 'bin')}:${path}`
  process.env.FAKE_GH_STATE = github

  const record = recordSchema.parse({
    id: 'w-0000000000000001',
    events: [
      {
        type: 'admitted',
        at: '2026-12-01T00:00:00Z',
        key: 'k',
        request: 'r',
        task: 't',
        workflow: { id: 'research', version: 1, steps: [{ id: 'idea', kind: 'worker', capability: 'x', produces: 'text' }] },
        project: 'shop',
        item: 'researched',
      },
      { type: 'terminal', at: '2026-12-02T00:00:00Z', status: 'succeeded' },
    ],
  })
  const works = [{ view: fold(record).view, events: record.events, publishing: false, title: async () => 'T' }]
  const projects = [{ name: 'shop', path: repository, pullRequest: { remote: 'origin', base: 'dev' } }]
  let read = 0
  const work: Parameters<typeof submitFor>[1] = {
    facts: () => (read++, { works, accounts: [], projects }),
    submit: async (_params, client) => {
      await client!.place('shop', undefined)()
      return { work: 'w-0000000000000002', status: 'running', key: 'k', duplicate: false }
    },
  }
  const tasks = memoryTasks()
  const submit = (item?: string) =>
    submitFor(process.cwd(), work, () => tasks, { workflow: 'development', task: { title: 'T' }, item } as Parameters<typeof submitFor>[3])
  const refused = async (there: string) => assert.rejects(submit(), refusal('refused', new RegExp(`of the Project shop \\(${there}; a new id adds`)))

  await listed(
    tasks,
    'shop',
    `items:
  - { id: merged, title: T, when: now, pulls: [1] }
  - { id: researched, title: T, when: now }
  - { id: said, title: T, when: now, done: '2026-12-01' }
  - { id: reopened, title: T, when: now, done: '2026-12-01', pulls: [2] }
  - { id: fresh, title: T, when: now }`,
  )
  await refused('not done are reopened, fresh')

  await submit('fresh')
  assert.equal(read, 1, 'a submission that names an item reads nothing of the Works')

  for (const id of ['reopened', 'fresh']) await tasks.change({ project: 'shop', id, remove: true })
  await refused('it has no item that is not done')

  // A git host that does not answer: what needs it is named, and what does not stays out.
  writeState(github, { calls: [], prs, mode: 'hang' })
  const began = Date.now()
  await refused('not done are merged')
  assert.ok(Date.now() - began < 8_000, `${Date.now() - began} ms`)
})
