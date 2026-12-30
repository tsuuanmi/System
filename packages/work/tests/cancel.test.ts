/** A client ends a Work that is no longer wanted: what stops, what the record says and what no longer begins. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GitTree, WorkView } from '@system/api'
import type { WorkRecord } from '../src/record.ts'
import type { EndedAttempt, Left, WorkerRequest, WorkerResult } from '../src/index.ts'
import {
  behave,
  branch,
  change,
  ctx,
  eventsOf,
  failWrites,
  finished,
  gitHost,
  github,
  listPage,
  passing,
  read,
  refused,
  registerCheck,
  registerWorker,
  report,
  seen,
  setGithub,
  soon,
  start,
  stranger,
  submit,
  taskObject,
  unregister,
  until,
  work,
} from './support/work-host.ts'

const REASON = 'a client cancelled the Work'
const record = (id: string) => ctx.storageDomain.get('system_work')!.table('work').get(id) as WorkRecord
const aborted = ({ signal }: { signal: AbortSignal }) =>
  new Promise<void>((done) => (signal.aborted ? done() : signal.addEventListener('abort', () => done(), { once: true })))
const attempts = (view: WorkView) => view.steps.map((step) => step.attempts.map(({ status }) => status))
/** The turns that the lane needs to begin what it could begin, if a rule that holds it back were gone. */
const settled = async () => {
  for (let n = 0; n < 20; n++) await new Promise((done) => setTimeout(done, 10))
}

test('a waiting Work ends at once and starts no Worker, whoever waits for it is told, and an unknown and an ended Work are refused', {
  timeout: 120_000,
}, async (t) => {
  const gate = Promise.withResolvers<void>()
  behave.worker = async (request) => {
    await gate.promise
    return { status: 'succeeded', change: await change(request.base!) }
  }
  const holds = await submit()
  await until(() => seen.worker.length === 1)
  const task = taskObject('Add one file.')
  const { work: id } = await submit({ task, key: 'again/1' })
  await until(() => /a slot: 1 of 1/.test(work.show(id)!.waiting ?? ''))
  const waiting = work.wait(id, 20)
  // One call is over after 20 seconds, whatever limit it was given.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let answered: string | undefined
  void work.wait(holds.work, 3600).then(({ status }) => (answered = status))
  const turn = () => new Promise((done) => setImmediate(done))
  t.mock.timers.tick(19_999)
  await turn()
  assert.equal(answered, undefined)
  t.mock.timers.tick(1)
  await turn()
  assert.equal(answered, 'running')
  t.mock.timers.reset()
  failWrites(t, { 'cancel-requested': 1 })
  assert.deepEqual(await work.cancel(id), { id, status: 'cancelled', reason: REASON }, 'the answer says the end')
  assert.deepEqual(await waiting, { id, status: 'cancelled', reason: REASON })
  assert.deepEqual(eventsOf(id), ['admitted', 'cancel-requested', 'terminal'])

  await assert.rejects(work.cancel('w-0000000000000000'), { code: 'not_found', message: 'this Host holds no Work w-0000000000000000' })
  await assert.rejects(work.cancel(id), refused(new RegExp(`^Work ${id} has already ended: cancelled$`)))
  assert.equal(eventsOf(id).length, 3)
  const row = (await listPage()).works.find((one) => one.id === id)!
  assert.deepEqual([row.status, row.reason], ['cancelled', REASON])
  const again = await submit({ task, key: 'again/1' })
  assert.deepEqual([again.work, again.status, again.duplicate], [id, 'cancelled', true], 'only a new key starts the Task again')
  const { work: next } = await submit({ task, key: 'again/2' })
  gate.resolve()
  for (const one of [holds.work, next]) assert.equal((await finished(one)).status, 'succeeded')
  await assert.rejects(work.cancel(holds.work), refused(/has already ended: succeeded$/))
  assert.deepEqual(
    seen.worker.map((request) => request.work),
    [holds.work, next],
  )
})

test('a running Work is asked to stop once its request is recorded, whatever its Worker or Check then answers it begins nothing more, and another Work goes on', {
  timeout: 120_000,
}, async (t) => {
  await ctx.fiber.dispose()
  await start(3)
  registerWorker('fake/2')
  const gate = Promise.withResolvers<void>()
  let held = Promise.withResolvers<void>()
  t.after(async () => {
    gate.resolve()
    held.resolve()
    await ctx.fiber.dispose()
    await start()
  })
  const other = { signal: undefined as AbortSignal | undefined, id: '' }
  /** What the Worker of each Work answers once it was asked to stop, and the events of its Work when it was asked. */
  const answers = new Map<string, (request: WorkerRequest) => Promise<WorkerResult>>()
  const atStop = new Map<string, string[]>()
  const made = async (request: WorkerRequest): Promise<WorkerResult> => ({ status: 'succeeded', change: await change(request.base!) })
  let answerOf: ((request: WorkerRequest) => Promise<WorkerResult>) | undefined
  behave.worker = async (request) => {
    if (request.base?.repository === stranger) {
      other.signal = request.signal
      await gate.promise
      return made(request)
    }
    if (!answerOf) return made(request)
    answers.set(request.work, answerOf)
    await aborted(request)
    atStop.set(request.work, eventsOf(request.work))
    await held.promise
    return answers.get(request.work)!(request)
  }
  other.id = (await submit({ repository: stranger })).work
  await until(() => other.signal !== undefined)

  const kept = (request: WorkerRequest) => change(request.base!, 'half.txt')
  for (const [name, answer, status] of [
    ['is cancelled', async (request) => ({ status: 'cancelled', change: await kept(request), reason: 'stopped' }), 'cancelled'],
    ['fails', async () => ({ status: 'failed', reason: 'exit status 143' }), 'cancelled'],
    ['succeeds all the same', made, 'succeeded'],
  ] as [string, (request: WorkerRequest) => Promise<WorkerResult>, string][]) {
    answerOf = answer
    held = Promise.withResolvers<void>()
    const { work: id } = await submit()
    await until(() => seen.worker.some((request) => request.work === id))
    const said = await work.cancel(id)
    assert.deepEqual(said, { id, status: 'running', waiting: `Attempt ${id}.implement.1 to stop: the Work is being cancelled` }, name)
    assert.ok(await soon(() => atStop.has(id)), 'the Worker is asked to stop')
    assert.deepEqual(atStop.get(id), ['admitted', 'dispatched', 'cancel-requested'], 'the request is recorded before the stop')
    await work.cancel(id)
    assert.deepEqual(eventsOf(id), ['admitted', 'dispatched', 'cancel-requested'], 'a second cancel adds nothing')
    held.resolve()
    const view = await finished(id)
    await settled()
    assert.deepEqual(
      [view.status, view.reason, attempts(view), seen.check.length, await branch(id)],
      ['cancelled', REASON, [[status], []], 0, undefined],
      `the Worker ${name}`,
    )
    assert.deepEqual(eventsOf(id), ['admitted', 'dispatched', 'cancel-requested', 'observed', 'terminal'], `the Worker ${name}`)
    if (name === 'is cancelled') assert.ok(view.steps[0]!.attempts[0]!.change, 'the change it kept stays')
    if (name === 'fails') assert.equal(view.steps[0]!.attempts[0]!.reason, 'exit status 143; the Work was being cancelled')
  }

  answerOf = undefined
  for (const [name, end, status, verdict] of [
    ['passes', (request) => passing(request), 'succeeded', 'pass'],
    ['is killed', (request) => passing(request, { exitCode: null, signal: 'SIGTERM', stdout: 'cut\n' }), 'cancelled', undefined],
    [
      'cannot say',
      () => {
        throw new Error('its scope is gone')
      },
      'cancelled',
      undefined,
    ],
  ] as [string, typeof passing, string, string | undefined][]) {
    behave.check = async (request) => {
      await aborted(request)
      return end(request)
    }
    seen.check = []
    const { work: id } = await submit()
    await until(() => seen.check.length === 1)
    await work.cancel(id)
    assert.ok(await soon(() => work.show(id)!.status !== 'running'), `the Check ${name} and is asked to stop: ${JSON.stringify(record(id).events)}`)
    const view = await finished(id)
    await settled()
    assert.deepEqual(
      [view.status, attempts(view), view.check?.verdict, await branch(id)],
      ['cancelled', [['succeeded'], [status]], verdict, undefined],
      `the Check ${name}`,
    )
    const { reason } = view.steps[1]!.attempts[0]!
    if (name === 'is killed')
      assert.equal(
        await read(/^the Check ended with SIGTERM while the Work was being cancelled; its output: (\S+) \(stdout\)/.exec(reason!)?.[1]),
        'cut\n',
        reason,
      )
  }

  // A Check that waits for a place on the Host's machine leaves the queue and never begins.
  let began = 0
  const place = Promise.withResolvers<void>()
  behave.check = async (request) => {
    const leave = await request.hostPlace!(request.signal)
    began++
    await place.promise
    leave()
    return passing(request)
  }
  unregister.check()
  const elsewhere = work.registerCheck({
    elsewhere: 1,
    run: (request) => {
      seen.check.push(request)
      return behave.check(request)
    },
  })
  seen.check = []
  const { work: first } = await submit()
  await until(() => began === 1)
  const { work: queued } = await submit()
  await until(() => seen.check.length === 2)
  await work.cancel(queued)
  assert.deepEqual([(await finished(queued)).status, attempts(work.show(queued)!), began], ['cancelled', [['succeeded'], ['cancelled']], 1])
  place.resolve()
  assert.equal((await finished(first)).status, 'succeeded')
  elsewhere()
  registerCheck()

  // Steps that run at once are all asked.
  const stopped: string[] = []
  for (const ref of ['prose/1', 'prose/2'])
    work.registerWorker({
      ref,
      runtime: 'fake',
      capabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
      run: async (request) => {
        await aborted(request)
        stopped.push(request.step)
        return { status: 'cancelled' }
      },
    })
  const { work: prose } = await work.submit({ workflow: 'brainstorm', task: { title: 'Ideas', goal: 'Two at once.' } })
  await until(() => work.show(prose)!.steps.filter((step) => step.state === 'running').length === 2)
  await work.cancel(prose)
  assert.equal((await finished(prose)).status, 'cancelled')
  assert.equal(stopped.length, 2)

  assert.equal(other.signal!.aborted, false, 'the other Work was not asked to stop')
  behave.check = async (request) => passing(request)
  gate.resolve()
  assert.equal((await finished(other.id)).status, 'succeeded')
})

test('a Host that was killed between the request and the end of a Work ends it cancelled when it starts again, and begins nothing of it', {
  timeout: 120_000,
}, async (t) => {
  const { work: baseline } = await submit()
  await finished(baseline)
  const [admission] = record(baseline).events
  const at = '2020-01-01T00:00:00.000Z'
  const attempt = (id: string) => ({ type: 'dispatched', at, step: 'implement', attempt: `${id}.implement.1`, worker: 'fake/1', login: 'fake/1' })
  const requested = { type: 'cancel-requested', at }
  const seeds: Record<string, object[]> = { 'cut-waiting': [requested], 'cut-running': [attempt('cut-running'), requested] }
  for (const [id, events] of Object.entries(seeds))
    await ctx.storageDomain
      .get('system_work')!
      .table('work')
      .put(id, { id, events: [{ ...admission, at, key: id, request: id }, ...events] } as WorkRecord)
  await work.stop()
  await assert.rejects(work.cancel(baseline), refused(/^the Host is stopping and cancels no Work/))
  await ctx.fiber.dispose()
  seen.worker = []
  await start(1, [], false, undefined, 'another/1')
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  assert.equal((await finished('cut-waiting')).status, 'cancelled')
  assert.match(work.show('cut-running')!.waiting!, / is not confirmed stopped: its Account fake\/1 is not in the settings$/)
  work.registerWorker({
    ref: 'fake/1',
    runtime: 'fake',
    capabilities: ['develop.implement'],
    run: async (request) => {
      seen.worker.push(request)
      return { status: 'cancelled' }
    },
    settle: async () => true,
  })
  const view = await finished('cut-running')
  await settled()
  assert.deepEqual([view.status, attempts(view), seen.worker], ['cancelled', [['lost'], []], []])
})

test('a cancelled Attempt that may still run holds its Work, its Slot and its Account until its Worker says that nothing is left, also over a stop of the Host', {
  timeout: 120_000,
}, async (t) => {
  const baseline = await finished((await submit()).work)
  await ctx.fiber.dispose()
  await start(1, [], false, undefined, 'another/1', ['other'])
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  let left: boolean | Left = false
  let gives: WorkerResult['change']
  let asked = 0
  let told: unknown
  const register = (answers = async () => left) =>
    work.registerWorker({
      ref: 'far/1',
      runtime: 'fake',
      capabilities: ['develop.implement'],
      run: async (request) => {
        seen.worker.push(request)
        await aborted(request)
        return { status: 'cancelled', reason: 'it did not answer', log: 'its output', ...(gives && { change: gives }) }
      },
      settle: async (_, ended) => {
        asked++
        told = ended
        return answers()
      },
    })
  let remove = register()
  const begun = async () => {
    const { work: id } = await submit()
    await until(() => seen.worker.some((request) => request.work === id))
    return id
  }
  // What the Worker gave stands, and what only `settle` can say is added.
  const base = baseline.base!
  const [own, other] = [await change(base, 'own.txt'), await change(base, 'other.txt')]
  const reason = 'it did not answer; the Work was being cancelled'
  for (const [name, mine, answer, expected] of [
    ['only a reason', undefined, { reason: 'its change is too large' }, [`${reason}; its change is too large`, undefined]],
    ['another change', own, { change: other, reason: 'it was found' }, [reason, own.commit]],
    ['nothing', undefined, true, [reason, undefined]],
  ] as [string, GitTree | undefined, true | Left, unknown[]][]) {
    gives = mine
    left = answer
    const id = await begun()
    await work.cancel(id)
    const [attempt] = (await finished(id)).steps[0]!.attempts
    assert.deepEqual([attempt!.reason, attempt!.change?.commit], expected, name)
    assert.deepEqual(told, { work: id, step: 'implement', base: record(id).events[0].base, answered: true })
  }
  gives = undefined

  // Its Account leaves the settings before the cancel: the Worker that ran it is asked.
  const removed = await begun()
  remove()
  left = false
  asked = 0
  await work.cancel(removed)
  await until(() => asked >= 1)
  assert.equal(
    work.show(removed)!.waiting,
    `Attempt ${removed}.implement.1 of a cancelled Work is not confirmed stopped: its Account far/1 is not in the settings`,
  )
  left = true
  await soon(() => work.show(removed)!.status !== 'running', 30)
  assert.deepEqual([work.show(removed)!.status, work.capacity().unconfirmed], ['cancelled', []])
  remove = register()
  left = false
  asked = 0

  const id = await begun()
  const { work: next } = await submit()
  await work.cancel(id)
  assert.ok(await soon(() => asked >= 2), 'the Worker is asked until it says so')
  assert.deepEqual([eventsOf(id), work.capacity().unconfirmed], [['admitted', 'dispatched', 'cancel-requested'], [`${id}.implement.1`]])
  const unstopped = `Attempt ${id}.implement.1 of a cancelled Work is not confirmed stopped`
  assert.deepEqual([work.show(id)!.waiting, work.show(next)!.waiting], [unstopped, `a slot: 1 of 1 taken; ${unstopped}`])
  failWrites(t, { observed: 1 })
  const half = await change(base, 'half.txt')
  // An edit of the settings, as of the address of the machine: the Worker that is listed now is asked.
  remove()
  remove = register(async () => ({ change: half, reason: 'it ran far away' }))
  assert.ok(await soon(() => work.show(id)!.status !== 'running', 30), 'the Worker that is listed now is asked')
  const view = await finished(id)
  const [attempt] = view.steps[0]!.attempts
  assert.deepEqual(
    [view.status, attempt!.status, attempt!.reason, attempt!.change?.commit],
    ['cancelled', 'cancelled', 'it did not answer; the Work was being cancelled; it ran far away', half.commit],
  )
  assert.equal(await read(attempt!.log), 'its output')
  assert.deepEqual(eventsOf(id), ['admitted', 'dispatched', 'cancel-requested', 'observed', 'terminal'])

  // The next Work has the Slot now. Its Host stops before anybody said that its Attempt ended.
  await until(() => seen.worker.some((request) => request.work === next))
  remove()
  register()
  asked = 0
  await work.cancel(next)
  assert.ok(await soon(() => asked >= 1))
  await ctx.fiber.dispose()
  left = true
  await start(1, [], false, undefined, 'another/1', ['other'])
  assert.deepEqual(eventsOf(next), ['admitted', 'dispatched', 'cancel-requested'], 'no end that nobody proved')
  register()
  assert.deepEqual([(await finished(next)).status, attempts(work.show(next)!)], ['cancelled', [['lost'], []]])
  assert.equal((told as EndedAttempt).answered, undefined, 'the next Host has no answer of the Worker')
})

/** A review with as many important findings. */
const verdict = (important: number) =>
  `${'- important: added.txt:1: wrong\n'.repeat(important)}Merge evidence: important=${important}; tests-weakened=0; always-asked=none`

test('a Work that publishes and reviews its change ends without its next step, whether a publication goes on, waits for its next try or a repair waits for its writer, and what is made stays', {
  timeout: 120_000,
}, async (t) => {
  await gitHost(t, false)
  await ctx.fiber.dispose()
  await start(8, [], true, 4, 'none/1', ['other'])
  const [slowRead, slowWrite] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  t.after(async () => {
    slowRead.resolve()
    slowWrite.resolve()
    await ctx.fiber.dispose()
    await start()
  })
  let important = 0
  let reads = Promise.resolve()
  let writes = Promise.resolve()
  const reading = Promise.withResolvers<void>()
  const asked: WorkerRequest[] = []
  for (const [ref, capabilities] of [
    ['writer/1', ['develop.implement', 'tier.economy']],
    ['reader/1', ['review.finding']],
  ] as const)
    work.registerWorker({
      ref,
      runtime: 'fake',
      capabilities,
      concurrency: 3,
      run: async (request) => {
        asked.push(request)
        if (request.produces === 'text') {
          await reads
          return { status: 'succeeded', text: verdict(important) }
        }
        if (request.step !== 'implement') return { status: 'failed', reason: 'overloaded', unavailable: 'overloaded' }
        await writes
        return { status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report }
      },
    })
  const publishes = () => submit({ tier: 'economy' }).then(({ work: id }) => id)
  const stepsOf = (id: string) => asked.filter((request) => request.work === id).map(({ step }) => step)

  // Held in the last part of its publication, after the pull request was opened.
  const evidence = Promise.withResolvers<void>()
  const putText = ctx.artifacts.putText.bind(ctx.artifacts)
  let holds = false
  t.mock.method(ctx.artifacts, 'putText', async (input: Parameters<typeof putText>[0]) => {
    if (input.kind === 'review-evidence') {
      holds = true
      await evidence.promise
    }
    return putText(input)
  })
  const open = await publishes()
  await until(() => holds)
  assert.deepEqual(await work.cancel(open), { id: open, status: 'running', waiting: 'the end of a publication that had begun: the Work is being cancelled' })
  await settled()
  assert.equal(work.show(open)!.status, 'running', 'the end comes after what the publication did')
  evidence.resolve()
  const view = await finished(open)
  await settled()
  assert.deepEqual([view.status, view.publication!.attempts.map(({ outcome }) => outcome), stepsOf(open)], ['cancelled', ['opened'], ['implement']])
  assert.deepEqual(eventsOf(open).slice(-3), ['cancel-requested', 'published', 'terminal'])
  assert.equal(github().prs.find((one: any) => one.number === view.publication!.number).state, 'OPEN')
  assert.equal(await branch(open), view.candidate!.commit)

  // Between two tries of a publication, and then by hand.
  setGithub((s) => {
    s.mode = 'fail-create'
  })
  const between = await publishes()
  await until(() => work.show(between)!.publication?.attempts.length === 1)
  assert.equal((await work.cancel(between)).status, 'cancelled')
  setGithub((s) => {
    delete s.mode
  })
  await assert.rejects(work.publish(between), refused(/was cancelled, and nothing more of it is published$/))
  assert.equal(work.show(between)!.publication!.attempts.length, 1)

  // The writer's last place is kept while its change is read, in the Work and by a review Work, and no longer once both are cancelled.
  reads = slowRead.promise
  const read = await publishes()
  await until(() => stepsOf(read).includes('review'))
  const { work: beside } = await work.submit({ workflow: 'review', task: { title: 'Read it beside', reviews: read } })
  await until(() => stepsOf(beside).length === 1)
  writes = slowWrite.promise
  const writing = [await publishes(), await publishes()]
  await until(() => writing.every((id) => stepsOf(id).length === 1))
  const last = await publishes()
  await until(() => /^an Account: writer\/1 runs 2 of 3 Attempts, and keeps its last place/.test(work.show(last)!.waiting ?? ''))
  for (const id of [read, beside]) assert.equal((await work.cancel(id)).status, 'running')
  await soon(() => stepsOf(last).length === 1, 30)
  assert.deepEqual(
    [work.show(last)!.waiting, work.show(read)!.status, work.show(beside)!.status],
    ['the Worker writer/1 on step implement', 'running', 'running'],
  )
  slowRead.resolve()
  slowWrite.resolve()
  for (const id of [read, beside]) assert.equal((await finished(id)).status, 'cancelled')
  for (const id of [...writing, last]) assert.equal((await finished(id)).status, 'succeeded')

  // A repair that waits for the login that wrote the change, while a review Work of the same pull request runs.
  important = 1
  const resting = await publishes()
  await until(() => /^the Worker writer\/1 for step repair-1, until .*, and wrote the change$/.test(work.show(resting)!.waiting ?? ''))
  important = 0
  reads = reading.promise
  const { work: review } = await work.submit({ workflow: 'review', task: { title: 'Read it too', reviews: resting } })
  await until(() => stepsOf(review).length === 1)
  assert.deepEqual(await work.cancel(resting), { id: resting, status: 'cancelled', reason: REASON })
  assert.equal(asked.find((request) => request.work === review)!.signal.aborted, false)
  reading.resolve()
  assert.equal((await finished(review)).status, 'succeeded', 'a review of a cancelled Work goes on')
  assert.deepEqual(stepsOf(resting), ['implement', 'review', 'repair-1'])
})
