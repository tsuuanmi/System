/** A Topic that is given to the Host, on a real Host in a home of its own with a stand-in Worker. The rules of a turn, one by one, are in `rounds.test.ts`. */
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Input, OperationName } from '@system/api'
import { call, socketPath } from '@system/api/socket'
import { stringify } from 'yaml'
import { serveHost, temporaryHome } from '../../host/tests/support/process.ts'
import { until as when } from '../../host/tests/support/wait.ts'
import { apply, type FlowService } from '../src/flow.ts'

/** Long enough for some turns, which this Host makes each second. */
const SOME_TURNS_MS = 3500

test('a Host that is given a Project sends what the day allows of the waiting Questions, takes in the answers and tells the round, and one that is not given it leaves it alone', {
  timeout: 300_000,
}, async (t) => {
  const home = realpathSync(temporaryHome('system-flow-'))
  const research = join(home, 'projects/garden/research')
  const put = (path: string, value: unknown) => {
    mkdirSync(dirname(join(research, path)), { recursive: true })
    writeFileSync(join(research, path), typeof value === 'string' ? value : stringify(value))
  }
  // Outside the home, which no Worker may read.
  const outside = realpathSync(temporaryHome('system-flow-work-'))
  const gate = join(outside, 'gate')
  // From the worktree of an Attempt, `attempts/<attempt>/work`: a path of this machine in the Task could hold the name of its user.
  const plan = {
    mode: 'text',
    text: 'A report.',
    run: ['sh', '-c', 'while [ ! -e ../../../gate ]; do sleep 0.1; done'],
    ran: '../../../ran',
    // The IDs of a Work and its Attempts come from its Task, and a Host stops processes by them: another run of this test has its own.
    unique: randomBytes(8).toString('hex'),
  }
  const task = (n: number) => ({
    title: `Which tide table is number ${n}?`,
    goal: `Open the page of the harbour office.\nFAKE ${JSON.stringify(plan)}`,
    decides: 'Which table the reader uses.',
    evidence: 'The page of the office.',
  })
  const question = (n: number) => ({ ...task(n), point: 'P1', from: `N${n}` })
  put('directions/tides.yml', { title: 'Tides', goal: 'Know the tides.', state: 'approved' })
  const outline = {
    title: 'Tide tables',
    direction: 'tides',
    state: 'active',
    serves: 'Which table to print.',
    since: '2026-01-01T00:00:00Z',
    points: [{ id: 'P1', ask: 'Which tables are there?', state: 'open' }],
  }
  put('topics/tables.yml', outline)
  const before = `${JSON.stringify({ rounds: [], claims: {}, closed: [], waiting: [1, 2, 3].map(question), tries: {}, reported: null, later: 'kept' })}\n`
  put('state/tables.json', before)
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
  const account = (n: number) => ({ ref: `claude-code/${n}`, tokenRef: 'TOKEN', capabilities: ['research.investigate', 'research.synthesis', 'tier.standard'] })
  const command = resolve(import.meta.dirname, '../../runtime/tests/fixtures/fake-claude.mjs')
  writeFileSync(
    join(home, 'cordis.patch.yml'),
    stringify([
      { id: 'claude-code', config: { command, root: join(outside, 'attempts'), accounts: [account(1), account(2)] } },
      { id: 'research-flow', config: { everySeconds: 1 } },
    ]),
  )
  const { DSH_HOME: _, ...env } = process.env
  const serve = () =>
    serveHost({ ...env, SYSTEM_HOME: home }, ({ child, exited }) =>
      t.after(async () => {
        child.kill('SIGTERM')
        await exited
      }),
    )
  let host = await serve()
  const ask = <N extends OperationName>(name: N, params: Input<N>) => call(socketPath(home), name, params)
  const works = async () => (await ask('work.list', {})).works
  const show = () => ask('topic.show', { project: 'garden', topic: 'tables' })
  const state = () => JSON.parse(readFileSync(join(research, 'state/tables.json'), 'utf8'))
  async function until<T>(what: string, tried: () => Promise<T | undefined | false>): Promise<T> {
    for (const end = Date.now() + 60_000; Date.now() < end; await sleep(100)) {
      const found = await tried()
      if (found) return found
    }
    throw new Error(`not in 60 s: ${what}: ${JSON.stringify(await show())} ${host.output.stderr}`)
  }
  const untouched = async (count: number, text: string, why: string) => {
    await sleep(SOME_TURNS_MS)
    assert.equal((await works()).length, count, why)
    assert.equal(readFileSync(join(research, 'state/tables.json'), 'utf8'), text, why)
    assert.equal('flow' in (await show()), false, why)
  }

  const files = readdirSync(research).sort()
  await untouched(0, before, 'without flow.yml')
  assert.deepEqual(readdirSync(research).sort(), files)
  put('flow.yml', { by: 'program', aDay: 2 })
  await untouched(0, before, 'with another word in it')
  assert.equal(existsSync(join(research, 'events.jsonl')), false)

  // Without a restart.
  put('flow.yml', { by: 'host', aDay: 2 })
  await until('two Works', async () => (await works()).length === 2)
  const running = await until('both are followed', async () => {
    const { flow } = await show()
    return flow?.round?.questions.length === 2 && flow.round.questions.every((one) => one.status === 'running') && flow.stands === undefined && flow
  })
  const sent = state().rounds[0].questions
  assert.deepEqual(running, {
    round: {
      n: 1,
      began: state().rounds[0].began,
      questions: [1, 2].map((n) => ({ title: `Which tide table is number ${n}?`, point: 'P1', work: sent[n - 1].work, status: 'running' })),
    },
    waiting: 1,
  })
  for (const [n, { work, task }] of sent.entries()) {
    const view = await ask('work.show', { work })
    assert.equal(view.workflow.id, 'research')
    const pools = view.steps.filter(({ id }) => /^reports-\d+\.report$/.test(id))
    assert.equal(pools.length, 2)
    const given = JSON.parse((await ask('artifact.read', { artifact: view.task })).text)
    assert.deepEqual(given, task)
    assert.equal(given.title, question(n + 1).title)
    assert.match(given.context, /^THIS QUESTION SERVES P1\.$/m)
  }
  assert.deepEqual(
    new Set((await ask('research.list', { project: 'garden', topic: 'tables' })).results.map(({ work }) => work)),
    new Set(sent.map((one: { work: string }) => one.work)),
  )

  // By hand, while the round is open.
  const { work: mine } = await ask('work.submit', {
    workflow: 'research',
    project: 'garden',
    topic: 'tables',
    reports: 1,
    task: { ...task(9), title: 'Asked by hand', context: 'THIS QUESTION SERVES P1.' },
  })
  await until('it joins the round', async () => (await show()).flow?.round?.questions.length === 3)
  assert.deepEqual((await show()).flow!.round!.questions[2], { title: 'Asked by hand', point: 'P1', by: 'hand', work: mine, status: 'running' })

  writeFileSync(gate, '')
  const answered = await until('the round is answered', async () => {
    const { flow } = await show()
    return flow?.round?.answered !== undefined && flow
  })
  const after = state()
  assert.match(answered.stands!, /^round 1 has its answers, and is not judged/)
  assert.deepEqual([answered.waiting, answered.round!.questions.map(({ status }) => status)], [1, ['succeeded', 'succeeded', 'succeeded']])
  assert.match(after.rounds[0].answered, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  for (const { work, result } of after.rounds[0].questions) assert.equal(result, (await ask('work.show', { work })).result)
  assert.deepEqual([after.waiting.map((one: { from: string }) => one.from), after.later], [['N3'], 'kept'])
  assert.equal(readFileSync(join(research, 'events.jsonl'), 'utf8').trim().split('\n').length, 3)

  // Taken back, nothing further is sent, also where a Question could be; given again, it is.
  rmSync(join(research, 'flow.yml'))
  await sleep(SOME_TURNS_MS)
  after.rounds[0].ended = after.rounds[0].answered
  const judged = JSON.stringify(after)
  put('state/tables.json', judged)
  await untouched(3, judged, 'taken back')
  put('flow.yml', { by: 'host', aDay: 3 })
  await until('the third', async () => (await works()).length === 4 && state().rounds[1]?.questions[0].work !== undefined)

  // What a kill leaves that came after the admission and before its receipt was written. The outline is another one since.
  host.child.kill('SIGKILL')
  await host.exited
  const cut = state()
  const [{ work: admitted, title, goal, point, decides, evidence }] = cut.rounds[1].questions
  cut.rounds[1] = { n: 2, began: cut.rounds[1].began, questions: [{ point, title, goal, decides, evidence }] }
  put('state/tables.json', JSON.stringify(cut))
  put('topics/tables.yml', { ...outline, title: 'Tables of the tide' })
  host = await serve()
  await until('the Work is found again', async () => state().rounds[1].questions[0].work === admitted)
  assert.equal((await works()).length, 4)
  assert.equal(readFileSync(join(research, 'events.jsonl'), 'utf8').trim().split('\n').length, 4)

  // A state that cannot be read is told at once, and a flow.yml that cannot be is among what is not known.
  put('state/tables.json', '{"secret')
  assert.deepEqual((await show()).flow, { stands: 'the state file cannot be used: is not JSON' })
  assert.equal('flow' in (await ask('topic.show', { project: 'garden', topic: 'tables', point: 1 })), false, 'a later part comes alone')
  put('flow.yml', 'by: [secret')
  const unread = await show()
  assert.deepEqual([unread.flow, unread.unread.items.map(({ file }) => file)], [undefined, ['research/flow.yml']])
  assert.doesNotMatch(JSON.stringify(unread), /secret/)
})

test('the names of this machine, its user, their home and the Accounts keep a Question back; no second turn begins while one goes on, a stop waits for the admission that is open and sends nothing more, and without a Project that is given nothing is asked of the Works', async (t) => {
  const home = temporaryHome('system-flow-')
  const research = join(home, 'projects/garden/research')
  const put = (path: string, value: unknown) => {
    mkdirSync(dirname(join(research, path)), { recursive: true })
    writeFileSync(join(research, path), stringify(value))
  }
  put('directions/tides.yml', { title: 'Tides', goal: 'Know the tides.', state: 'approved' })
  mkdirSync(join(research, 'state'))
  const topic = (name: string, asked: string[]) => {
    const waiting = asked.map((title) => ({ point: 'P1', title, goal: 'Look.', decides: 'It.', evidence: 'A page.' }))
    writeFileSync(join(research, `state/${name}.json`), JSON.stringify({ waiting }))
    put(`topics/${name}.yml`, {
      title: 'Tables',
      direction: 'tides',
      state: 'active',
      serves: 'A table.',
      points: [{ id: 'P1', ask: 'Which?', state: 'open' }],
    })
  }
  // The home of the user is one that no general form of a home tells.
  for (const [key, value] of Object.entries({ SYSTEM_HOME: home, HOME: '/srv/nest' })) {
    const before = process.env[key]
    t.after(() => void (before === undefined ? delete process.env[key] : (process.env[key] = before)))
    process.env[key] = value
  }
  const names = { machine: hostname(), user: userInfo().username, home: `${homedir()}/x`, account: 'reader/7' }
  for (const [name, said] of Object.entries(names)) topic(name, [`Is it ${said}?`])

  let service: FlowService | undefined
  let asked = 0
  let admit = () => {}
  const sent: string[] = []
  const tiers = new Set<unknown>()
  let fails = false
  const work = {
    workers: () => (asked++, [{ ref: 'reader/7' }]),
    facts: () => {
      if (fails) throw new Error('secret')
      return { works: [], accounts: [], projects: [] }
    },
    show: () => undefined,
    async submit({ key, tier }: { key: string; tier?: string }) {
      sent.push(key)
      tiers.add(tier)
      await new Promise<void>((done) => (admit = done))
      return { work: 'w-0000000000000001' }
    },
  }
  apply({ work, artifacts: {}, effect: () => {}, provide: (_: string, given: FlowService) => (service = given) } as never, { everySeconds: 1 })
  service!.start()
  t.after(() => {
    const ended = service!.stop()
    admit()
    return ended
  })
  await sleep(1500)
  assert.equal(asked, 0)
  put('flow.yml', { by: 'host' })
  const reasons = () => Object.keys(names).map((name) => service!.stands('garden', name)?.replace(/^waiting Question 1 is not sent: its Task would hold /, ''))
  await when(() => reasons()[0]?.startsWith('the name'), 'the first look', 20_000)
  assert.deepEqual(reasons(), ['the name of this machine', 'the name of the user the Host runs as', 'a path of a home', 'an Account'])
  // A turn that ends in a fault is told of each Topic, in no word of the fault, until one comes to its end.
  const fault = () => service!.stands('garden', 'machine')!
  fails = true
  await when(() => fault().startsWith('the last turn'), 'a turn that fails', 20_000)
  assert.equal(fault(), 'the last turn did not come to its end (unknown error)')
  fails = false
  await when(() => !fault().startsWith('the last turn'), 'a turn after it', 20_000)
  // The same of one that takes too long.
  const { timeout } = AbortSignal
  const short = t.mock.method(AbortSignal, 'timeout', () => timeout.call(AbortSignal, 1))
  await when(() => fault().startsWith('the last turn'), 'a turn that is too long', 20_000)
  assert.equal(fault(), 'the last turn did not come to its end (it took too long)')
  assert.deepEqual(new Set(short.mock.calls.map(({ arguments: [most] }) => most)), new Set([600_000]))
  short.mock.restore()
  await when(() => !fault().startsWith('the last turn'), 'the next turn', 20_000)
  topic('tables', ['Table 1?', 'Table 2?'])
  await when(() => sent.length, 'the first Question is sent', 20_000)
  const turns = asked
  await sleep(2500)
  assert.deepEqual([sent.length, asked], [1, turns])
  assert.deepEqual([...tiers], ['standard'])
  let stopped = false
  const stop = service!.stop().then(() => (stopped = true))
  await sleep(200)
  assert.equal(stopped, false)
  admit()
  await stop
  await sleep(1500)
  assert.equal(sent.length, 1)
})
