/** A Topic that is given to the Host, on a real Host in a home of its own with a stand-in Worker. The rules of a turn, one by one, are in `rounds.test.ts`. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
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
  // This Host has no place for a judgement, and says so once the turn has ended.
  await until('what is missing', async () =>
    (await show()).flow?.stands?.includes('(the row research-flow has no setting judge, which names the repository where it would be)'),
  )
  assert.deepEqual([answered.waiting, answered.round!.questions.map(({ status }) => status)], [1, ['succeeded', 'succeeded', 'succeeded']])
  assert.match(after.rounds[0].answered, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  for (const { work, result } of after.rounds[0].questions) assert.equal(result, (await ask('work.show', { work })).result)
  for (const { work, started } of after.rounds[0].questions) {
    const attempts = (await ask('work.show', { work })).steps.flatMap((step) => step.attempts.map(({ startedAt }) => startedAt!))
    assert.ok(attempts.length > 1)
    assert.equal(started, attempts.sort()[0], 'the start of its first Attempt')
  }
  assert.deepEqual([after.waiting.map((one: { from: string }) => one.from), after.later], [['N3'], 'kept'])
  assert.equal(readFileSync(join(research, 'events.jsonl'), 'utf8').trim().split('\n').length, 3)

  // Taken back, nothing further is sent, also where a Question could be; given again, it is.
  rmSync(join(research, 'flow.yml'))
  await sleep(SOME_TURNS_MS)
  after.rounds[0].ended = after.rounds[0].answered
  const judged = JSON.stringify(after)
  put('state/tables.json', judged)
  await untouched(3, judged, 'taken back')
  // While three results wait, which is the number without a setting, it holds.
  const result = { topic: 'tables', kind: 'development', what: 'Print it.', state: 'proposed', at: '2026-01-02' }
  put(
    'outcomes.yml',
    [1, 2, 3].map((n) => ({ ...result, id: `O${n}` })),
  )
  put('flow.yml', { by: 'host', aDay: 3 })
  await until('it holds', async () => (await show()).flow?.stands?.startsWith("3 results of its direction wait for the operator's answer"))
  assert.equal((await works()).length, 3)
  put(
    'outcomes.yml',
    [1, 2].map((n) => ({ ...result, id: `O${n}` })),
  )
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

test('a Host that has a place for it judges a round whose answers are in: one investigation on the commit that is named, then the claims, the outline, the records, the marks and the next round', {
  timeout: 300_000,
}, async (t) => {
  const home = realpathSync(temporaryHome('system-flow-'))
  const outside = realpathSync(temporaryHome('system-flow-work-'))
  const research = join(home, 'projects/garden/research')
  /**
   * In each Task, so that no Work here has the ID of one in a run of this test beside it: a Host ends what is left of an Attempt by that ID.
   * No name of this machine: the Host sends no Task that holds the name of its user, which the name of a folder here can.
   */
  const mark = randomBytes(8).toString('hex')
  const put = (path: string, value: unknown) => {
    mkdirSync(dirname(join(research, path)), { recursive: true })
    writeFileSync(join(research, path), typeof value === 'string' ? value : stringify(value))
  }
  const repo = join(outside, 'empty')
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', repo, '-c', 'user.name=x', '-c', 'user.email=x@example.com', ...args], { encoding: 'utf8', timeout: 20_000 }).trim()
  mkdirSync(repo)
  git('init', '-q')
  git('commit', '-q', '--allow-empty', '-m', 'Nothing')
  git('tag', 'bare')
  writeFileSync(join(repo, 'README.md'), 'Much to read.')
  git('add', '.')
  git('commit', '-q', '-m', 'Something')
  put('directions/tides.yml', { title: 'Tides', goal: 'Know the tides.', state: 'approved' })
  put('topics/tables.yml', {
    title: `Tide tables ${mark}`,
    direction: 'tides',
    state: 'active',
    serves: 'Which table to print.',
    since: '2026-01-01T00:00:00Z',
    points: [{ id: 'P1', ask: 'Which tables are there?', state: 'open' }],
  })
  const source = 'https://harbour.example/tides'
  const reported = `One a year.\n\n> A new table appears each January.\n\nSource: ${source}\n`
  // No page is opened here, so the text with a quotation that was found is the result of another Work.
  const found = `${reported}\n\n---\nCitation check (citations, version 6) of step quotations, sha256 ab: pass\n- found: [quotations:1] "A new table appears each January."\n`
  const asked = 'Which quay prints the northern table?'
  const report = `${reported}\nNEXT | P1 | ${asked} | ${source} | none | Order there\n`
  const next = {
    from: 'N1',
    point: 'P1',
    title: 'Ai in bảng của phía bắc?',
    goal: `Open the page of the northern office first. Report (1) who prints the table there and (2) since when it is so. ${mark}`,
    decides: 'Where the table is ordered.',
    evidence: 'The page of the office.',
  }
  const answer = {
    support: { C1: { is: 'full', says: null } },
    points: [{ id: 'P1', state: 'partly', answer: 'Mỗi năm một bảng.', claims: ['C1'], kind: 'standard', missing: 'phía bắc' }],
    next: [next],
  }
  const gate = join(outside, 'gate')
  writeFileSync(join(home, '.credentials.yaml'), 'version: 1\nrefs:\n  TOKEN: stand-in\n', { mode: 0o600 })
  const capabilities = ['research.investigate', 'research.synthesis', 'investigate.report', 'brainstorm.idea', 'brainstorm.synthesis', 'tier.standard']
  const command = resolve(import.meta.dirname, '../../runtime/tests/fixtures/fake-claude.mjs')
  writeFileSync(
    join(home, 'cordis.patch.yml'),
    stringify([
      { id: 'work', config: { workspaces: [{ path: repo, check: { name: 'none', run: 'true' } }] } },
      {
        id: 'claude-code',
        config: { command, root: join(outside, 'attempts'), accounts: [1, 2].map((n) => ({ ref: `claude-code/${n}`, tokenRef: 'TOKEN', capabilities })) },
      },
      { id: 'research-flow', config: { everySeconds: 1, judge: { repository: repo, ref: 'bare' } } },
    ]),
  )
  const { DSH_HOME: _, ...env } = process.env
  const host = await serveHost({ ...env, SYSTEM_HOME: home }, ({ child, exited }) =>
    t.after(async () => {
      child.kill('SIGTERM')
      await exited
    }),
  )
  const ask = <N extends OperationName>(name: N, params: Input<N>) => call(socketPath(home), name, params)
  const show = () => ask('topic.show', { project: 'garden', topic: 'tables' })
  async function until<T>(what: string, tried: () => Promise<T | undefined | false>): Promise<T> {
    for (const end = Date.now() + 30_000; Date.now() < end; await sleep(100)) {
      const done = await tried()
      if (done) return done
    }
    throw new Error(`not in 30 s: ${what}: ${JSON.stringify(await show())} ${JSON.stringify((await ask('work.list', {})).works)} ${host.output.stderr}`)
  }
  const goal = (text: string) => `Look: ${mark}.\nFAKE ${JSON.stringify({ mode: 'text', text })}`
  const at = { project: 'garden', topic: 'tables' }
  const asks = { title: 'By hand', goal: goal(report), decides: 'It.', evidence: 'A page.' }
  const [{ work: mine }, { work: theirs }, { work: other }] = await Promise.all([
    ask('work.submit', { workflow: 'research', ...at, reports: 1, task: asks }),
    ask('work.submit', { workflow: 'research', ...at, reports: 1, task: { ...asks, title: 'By another hand' } }),
    ask('work.submit', { workflow: 'brainstorm', ...at, task: { title: 'A text', goal: goal(found) } }),
  ])
  const results = await until('the answers', async () => {
    const views = await Promise.all([mine, theirs, other].map((work) => ask('work.show', { work })))
    return views.every(({ status }) => status === 'succeeded') && views.map(({ result }) => result!)
  })
  await ask('research.change', { works: [theirs], handled: 'dropped', note: 'Not of use.' })
  // What a Worker answers whose Task names no plan, as the Task of a judgement does not. Before that, the look at the quota would read it.
  for (const n of [1, 2]) {
    mkdirSync(join(home, `accounts/claude-code/${n}`), { recursive: true, mode: 0o700 })
    writeFileSync(
      join(home, `accounts/claude-code/${n}/fake-plan.json`),
      JSON.stringify({
        mode: 'text',
        text: `Decision: cannot tell\n\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\`\n`,
        run: ['sh', '-c', `while [ ! -e '${gate}' ]; do sleep 0.1; done`],
        ran: join(outside, 'ran'),
      }),
    )
  }
  const now = new Date().toISOString()
  const question = (work: string, result: string) => ({
    point: 'P1',
    title: work === mine ? 'Of the first' : 'Of the second',
    goal: 'x',
    work,
    at: now,
    status: 'succeeded',
    result,
    by: 'hand',
  })
  put(
    'state/tables.json',
    `${JSON.stringify({ rounds: [{ n: 1, began: now, answered: now, questions: [question(mine, results[2]!), question(theirs, results[1]!)] }], waiting: [] })}\n`,
  )
  put('flow.yml', { by: 'host' })

  const judging = await until('it is being judged', async () => (await show()).flow?.judging)
  assert.deepEqual([judging.round, judging.try], [1, 1])
  const view = await ask('work.show', { work: judging.work })
  assert.deepEqual([view.workflow.id, view.tier], ['investigate', 'standard'])
  assert.equal(JSON.stringify(view).includes(git('rev-parse', 'bare')), true)
  const task = JSON.parse((await ask('artifact.read', { artifact: view.task })).text)
  assert.match(task.context, /^C1 \(asked for P1, harbour\.example\): One a year\.\n {3}> A new table appears each January\.$/m)
  assert.match(task.context, /^N1 \(next, P1\): Which quay prints the northern table\? \| raised by/m)
  await sleep(SOME_TURNS_MS)
  assert.equal((await ask('work.list', {})).works.filter(({ workflow }) => workflow === 'investigate').length, 1)

  writeFileSync(gate, '')
  const flow = await until('the next round is sent', async () => {
    const { flow } = await show()
    return flow?.round?.n === 2 && flow.round.questions[0]?.work !== undefined && flow
  })
  assert.deepEqual([flow.judged, flow.waiting, flow.judging], [{ round: 1, work: judging.work, claims: 1, stand: 1 }, 0, undefined])
  assert.equal(flow.round!.questions[0]!.title, next.title)
  const { outline } = await show()
  assert.deepEqual(outline!.points, [
    { ask: 'Which tables are there?', state: 'partly', answer: 'Mỗi năm một bảng.', level: 'high', whyLevel: [], missing: 'phía bắc', sources: [source] },
  ])
  const events = readFileSync(join(research, 'events.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((one) => JSON.parse(one))
  assert.deepEqual(
    events.map(({ kind, claim, point, proposal, became, workers }) => [kind, claim ?? proposal ?? point, became ?? workers?.length]),
    [
      ['claim', 'C1', 1],
      ['point', 'P1', undefined],
      ['proposal', 'N1', 'asked'],
      ['question', 'N1', undefined],
    ],
  )
  const handled = async (work: string) => (await ask('research.show', { work })).handled
  const { at: marked, ...given } = (await handled(mine))!
  assert.ok(Date.parse(marked))
  assert.deepEqual(given, { to: 'findings', note: 'read by the Host for the judgement of round 1 of the Topic tables' })
  assert.partialDeepStrictEqual(await handled(theirs), { to: 'dropped', note: 'Not of use.' })
  // The second round has its answers soon, and is judged too: until it began there is one.
  const investigations = (await ask('work.list', {})).works.filter(({ workflow, admittedAt }) => workflow === 'investigate' && admittedAt < flow.round!.began)
  assert.deepEqual(
    investigations.map(({ id }) => id),
    [judging.work],
  )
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
  // One result is enough here to hold a Topic that asked before.
  topic('held', ['Table 0?'])
  const state = join(research, 'state/held.json')
  const began = '2026-01-01T00:00:00Z'
  const round = { n: 1, began, answered: began, ended: began, questions: [{ title: 'x', goal: 'x' }] }
  writeFileSync(state, JSON.stringify({ ...JSON.parse(readFileSync(state, 'utf8')), rounds: [round] }))
  put('outcomes.yml', [{ id: 'O1', topic: 'held', kind: 'operations', what: 'Print it.', state: 'proposed', at: '2026-01-02' }])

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
  apply({ work, artifacts: {}, effect: () => {}, provide: (_: string, given: FlowService) => (service = given) } as never, { everySeconds: 1, holdAt: 1 })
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
  assert.match(service!.stands('garden', 'held')!, /^1 result of its direction waits for the operator's answer/)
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
