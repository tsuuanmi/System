import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { memoryWorkTable } from '../../testing/support/memory.ts'
import type { QuotaReading as QuotaReport } from '../src/headroom.ts'
import { WorkController, type SpecStore } from '../src/controller.ts'
import { Slots } from '../src/slots.ts'
import { commitLane, type Lane } from '../src/lane.ts'
import { fold, TERMINAL, type WorkRecord } from '../src/record.ts'
import { Capabilities, type WorkerPort, type WorkerRequest, type WorkerResult } from '../src/registry.ts'
import { directTask, resolve, type ResolvedSpec } from '../src/workflow.ts'

const caller = { type: 'human', operatorId: 'quota-test' } as const
const digest = (value: string) => `sha256:${createHash('sha256').update(value).digest('hex')}`
const reading = (five: number, seven?: number, resetsAt?: string): QuotaReport => ({
  windows: { five_hour: { percentUsed: five, resetsAt }, ...(seven === undefined ? {} : { seven_day: { percentUsed: seven, resetsAt } }) },
})
// These structural additions are the Worker port contract in the SC plan.
// They compile on the old port too, without changing production code.
type Account = Pick<WorkerPort, 'ref' | 'status'> & {
  quota?: (fresh?: boolean) => Promise<QuotaReport>
  run?: (request: WorkerRequest) => Promise<WorkerResult | undefined>
}
const turns = async () => {
  for (let n = 0; n < 30; n++) await new Promise<void>((resolve) => setImmediate(resolve))
}
async function eventually(condition: () => boolean, message: string) {
  for (const end = Date.now() + 60_000; !condition() && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(condition(), message)
}
const dispatched = (record: WorkRecord) => record.events.filter((e) => e.type === 'dispatched')

async function setup(t: TestContext, accounts: Account[], pinned?: string, retry = false, lane?: Lane, failingVerdicts = 0) {
  const table = memoryWorkTable()
  const capabilities = new Capabilities()
  const stored = new Set<string>()
  const specs = new Map<string, ResolvedSpec>()
  const specStore: SpecStore = {
    unchangedBase: () => undefined,
    kindOf: (id) => (specs.has(id) ? 'workflow-spec' : stored.has(id) ? 'output' : undefined),
    putSpec: async (spec) => {
      const id = digest(JSON.stringify(spec))
      specs.set(id, structuredClone(spec))
      return id
    },
    getSpec: (id) => structuredClone(specs.get(id)),
    exists: (id) => stored.has(id) || specs.has(id),
    putVerdict: async (verdict) => {
      const id = digest(JSON.stringify(verdict))
      stored.add(id)
      return id
    },
    taskOf: () => undefined,
    withNote: async () => {
      throw new Error('no Item in quota routing tests')
    },
  }
  const ran: { worker: string; request: WorkerRequest }[] = []
  for (const account of accounts)
    capabilities.registerWorker({
      ...account,
      capabilities: ['research'],
      async run(request) {
        ran.push({ worker: account.ref, request })
        const result = await account.run?.(request)
        if (result) return result
        const output = digest(request.attemptId)
        stored.add(output)
        return { status: 'succeeded', outputs: { result: output } }
      },
    })
  let verdicts = 0
  if (failingVerdicts)
    capabilities.registerVerifier({
      ref: 'fake-verifier',
      version: '1',
      capabilities: ['research.citation-check'],
      accepts: ['output'],
      environment: () => 'test',
      async criteria(request) {
        const criteria = digest(`criteria/${request.name}`)
        stored.add(criteria)
        return criteria
      },
      async verify(request) {
        const evidence = digest(`evidence/${request.attemptId}`)
        stored.add(evidence)
        const verdict = verdicts++ < failingVerdicts ? 'fail' : 'pass'
        return { verdict, reason: 'scripted', subject: request.subject, criteria: request.criteria, evidence: [evidence] }
      },
    })
  const slots = new Slots(capabilities)
  // The plan adds a trailing quotaRetryMs constructor argument. Reflect keeps
  // this test seam compilable before that argument exists in production.
  const newController = (): WorkController => Reflect.construct(WorkController, [table, specStore, capabilities, lane, slots, undefined, 20])
  let controller = newController()
  const spec = failingVerdicts
    ? resolve(
        {
          schema: 'system.workflow/v1',
          id: 'verified',
          version: 1,
          steps: [
            { id: 'task', capabilities: ['research'], outputs: ['result'], retry: { onFail: ['check'], max: 1 } },
            { id: 'check', dependsOn: ['task'], verify: { capability: 'research.citation-check', subject: '$steps.task.result', criteria: 'c-v1' } },
            { id: 'accept', dependsOn: ['check'], accept: { requires: ['check'] } },
          ],
        },
        capabilities.available(),
      )
    : directTask(['research'], false, capabilities.available())
  if (retry) Object.assign(spec.steps[0]!, { retry: { onFail: ['task'], max: 1 } })
  const { id } = await controller.admit({ spec, caller, source: { kind: 'direct-task' }, ...(pinned ? { worker: pinned } : {}) })
  const runs: Promise<WorkRecord>[] = []
  t.after(async () => {
    // cancel rejects for terminal Works; cleanup must preserve the test's
    // assertion failure instead of introducing a hook failure.
    const record = controller.get(id)
    if (record && !TERMINAL.has(record.state.status)) await controller.cancel(id, { caller, reason: 'test cleanup' })
    await Promise.allSettled(runs)
  })
  return {
    id,
    ran,
    capabilities,
    table,
    slots,
    get controller() {
      return controller
    },
    record: () => controller.get(id)!,
    run: () => {
      const run = controller.run(id)
      runs.push(run)
      return run
    },
    reopen() {
      controller = newController()
      return controller
    },
  }
}

test('dispatch chooses the headroom Account and records every candidate reading', async (t) => {
  const f = await setup(t, [
    { ref: 'P', quota: async () => reading(91, 31) },
    { ref: 'S', quota: async () => reading(40) },
  ])
  const done = await f.run()
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(
    f.ran.map((r) => r.worker),
    ['S'],
  )
  const [event] = dispatched(done)
  assert.equal(event?.selected, 'S')
  assert.equal(event?.candidates.find((c) => c.ref === 'P')?.reason, 'over 80% (5h 91%)')
  assert.match(event!.candidates.find((c) => c.ref === 'S')!.reason, /^headroom 60%(?: \(|$)/)
})
test('a step reopened after a failing verdict is routed by quota, not blind', async (t) => {
  let reads = 0
  const f = await setup(
    t,
    [
      { ref: 'P', quota: async () => (reads++, reading(91, 31)) },
      { ref: 'S', quota: async () => reading(40) },
    ],
    undefined,
    false,
    undefined,
    1,
  )
  const done = await f.run()
  const events = dispatched(done).filter((e) => e.stepId === 'task')
  assert.equal(events.length, 2, 'the step was dispatched, then reopened and dispatched again')
  const reopened = events[1]!
  assert.equal(reopened.selected, 'S')
  assert.equal(reopened.candidates.find((c) => c.ref === 'P')?.reason, 'over 80% (5h 91%)')
  assert.match(reopened.candidates.find((c) => c.ref === 'S')!.reason, /^headroom 60%(?: \(|$)/)
})
test('dispatch chooses the Account with more headroom', async (t) => {
  const f = await setup(t, [
    { ref: 'S', quota: async () => reading(10) },
    { ref: 'P', quota: async () => reading(43, 31) },
  ])
  const [event] = dispatched(await f.run())
  assert.equal(event?.selected, 'S')
  assert.equal(event?.candidates.find((c) => c.ref === 'P')?.reason, 'headroom 57% (5h 43%, 7d 31%)')
})
for (const throws of [false, true]) {
  test(`unreadable quota stays usable (${throws ? 'reader throws' : 'unknown version'})`, async (t) => {
    const f = await setup(t, [
      {
        ref: 'P',
        quota: async () => {
          if (throws) throw new Error('unknown version')
          return { unreadable: 'unknown version' }
        },
      },
    ])
    const done = await f.run()
    assert.equal(done.state.status, 'succeeded')
    assert.equal(dispatched(done)[0]?.selected, 'P')
    assert.match(dispatched(done)[0]!.candidates[0]!.reason, /quota unreadable: .*unknown version/)
  })
}
for (const resetKnown of [true, false]) {
  test(`quota wait spends no attempt and starts after a reading drops (${resetKnown ? 'earliest reset known' : 'no reset: periodic retry'})`, async (t) => {
    const earliest = resetKnown ? new Date(Date.now() + 60_000).toISOString() : undefined
    const later = resetKnown ? new Date(Date.now() + 120_000).toISOString() : undefined
    let used = 91
    const f = await setup(t, [
      { ref: 'P', quota: async () => reading(used, 31, later) },
      { ref: 'S', quota: async () => reading(90, undefined, earliest) },
    ])
    const running = f.run()
    await turns()
    assert.deepEqual(dispatched(f.record()), [], 'waiting must not dispatch or spend an attempt')
    assert.equal(f.ran.length, 0)
    assert.deepEqual(f.record().state.steps.task!.attempts, [])
    const waiting = f.controller.live(f.id).find((entry) => String(entry.waiting) === 'quota')
    assert.ok(waiting, 'live view shows waiting: quota')
    assert.equal(Reflect.get(waiting, 'until'), earliest)
    for (const ref of ['P', 'S']) assert.equal(f.slots.hasFree(f.capabilities.workerFor(ref)!), true)
    used = 30
    await eventually(() => TERMINAL.has(f.record().state.status), 'a changed reading wakes the quota wait without a freed slot')
    const done = await running
    assert.equal(done.state.status, 'succeeded')
    assert.equal(dispatched(done).length, 1)
    assert.equal(done.state.steps.task!.attempts.length, 1)
    assert.deepEqual(
      f.ran.map((r) => r.worker),
      ['P'],
    )
    assert.deepEqual(f.controller.live(f.id), [])
  })
}
const waitings = (record: WorkRecord) => record.events.filter((e) => e.type === 'waiting')
test('a quota wait is recorded once with its reset, ended by the dispatch, and replays to the same state', async (t) => {
  const resetsAt = new Date(Date.now() + 120_000).toISOString()
  let used = 91
  const f = await setup(t, [{ ref: 'P', quota: async () => reading(used, 31, resetsAt) }])
  const running = f.run()
  await turns()
  assert.equal(waitings(f.record()).length, 1)
  assert.deepEqual({ ...waitings(f.record())[0] }, { ...waitings(f.record())[0], stepId: 'task', cause: 'quota', resetsAt })
  assert.deepEqual(f.record().state.steps.task!.waiting, { cause: 'quota', resetsAt, since: waitings(f.record())[0]!.at })
  await new Promise((resolve) => setTimeout(resolve, 80)) // several retry wake-ups with the same reset
  assert.equal(waitings(f.record()).length, 1, 'the same wait with the same reset appends nothing')
  assert.equal(f.controller.replay(f.id).matches, true)
  used = 30
  const done = await running
  assert.equal(done.state.status, 'succeeded')
  assert.equal(done.state.steps.task!.waiting, undefined, 'the dispatch ends the wait')
  assert.equal(waitings(done).length, 1)
  assert.equal(f.controller.replay(f.id).matches, true)
})
test('a quota wait with no known reset is recorded without resetsAt', async (t) => {
  const f = await setup(t, [{ ref: 'P', quota: async () => reading(91) }])
  void f.run()
  await turns()
  assert.equal(waitings(f.record()).length, 1)
  assert.equal(Reflect.has(waitings(f.record())[0]!, 'resetsAt'), false)
})
test('a pinned over-ceiling Account waits rather than failing or falling back', async (t) => {
  const f = await setup(
    t,
    [
      { ref: 'P', quota: async () => reading(91) },
      { ref: 'S', quota: async () => reading(10) },
    ],
    'P',
  )
  void f.run() // fire-and-forget: the Work is left waiting; setup() keeps the promise in `runs` and t.after settles it
  await turns()
  assert.deepEqual(dispatched(f.record()), [])
  assert.equal(f.record().state.status, 'running')
  assert.equal(String(f.controller.live(f.id)[0]?.waiting), 'quota')
})
test('reopening and replaying a succeeded Work use recorded reasons without calling quota', async (t) => {
  let calls = 0
  let used = 43
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => {
        calls++
        return reading(used, 31)
      },
    },
  ])
  const done = await f.run()
  assert.ok(calls > 0, 'dispatch must obtain a quota reading')
  const before = calls
  const decisions = dispatched(done)
  assert.equal(decisions[0]?.candidates[0]?.reason, 'headroom 57% (5h 43%, 7d 31%)')
  used = 99
  await f.reopen()
  assert.equal(f.controller.replay(f.id).matches, true)
  assert.deepEqual(dispatched(f.record()), decisions)
  assert.equal(calls, before, 'replay must not re-read changed quota')
})
test('recovery marks a recorded dispatched attempt lost without re-routing or reading quota', async (t) => {
  let calls = 0
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => {
        calls++
        return reading(40)
      },
    },
  ])
  const done = await f.run()
  assert.ok(calls > 0, 'dispatch must obtain a quota reading')
  const before = calls
  // Simulate a durable crash boundary: only admitted/dispatched persisted.
  const event = dispatched(done)[0]!
  const events = done.events.slice(0, event.seq + 1)
  f.table.rows.set(f.id, { ...done, events, state: fold(['task'], events) })
  f.reopen()
  await f.controller.interrupt(f.id)
  assert.equal(f.record().events.at(-1)?.type, 'attempt-lost')
  assert.deepEqual(dispatched(f.record()), [event])
  assert.equal(f.controller.replay(f.id).matches, true)
  assert.equal(calls, before)
})
test('cancelling a quota wait ends the Work and clears the live entry and retry', async (t) => {
  let calls = 0
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => {
        calls++
        return reading(91)
      },
    },
  ])
  const running = f.run()
  await turns()
  assert.equal(String(f.controller.live(f.id)[0]?.waiting), 'quota')
  await f.controller.cancel(f.id, { caller, reason: 'stop quota wait' })
  assert.equal((await running).state.status, 'cancelled')
  assert.deepEqual(f.controller.live(f.id), [])
  assert.deepEqual(f.ran, [])
  const before = calls
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(calls, before, 'cancelled waits leave no retry that reads quota')
})

const outOfCredits = 'codex/1 exit 1: Your workspace is out of credits. Add credits to continue.'
const fiveHourLimit = "claude-code/c4 exit 1: You've hit your 5-hour limit · resets 6pm (Asia/Ho_Chi_Minh)"
const observations = (record: WorkRecord) => record.events.filter((event) => event.type === 'observed')

test('a limited attempt moves the step to the other Account and the Work succeeds', async (t) => {
  let limited = false
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => reading(limited ? 100 : 30),
      run: async () => {
        if (!limited) {
          limited = true
          return { status: 'failed', outputs: {}, reason: outOfCredits, failure: { kind: 'quota' } }
        }
      },
    },
    { ref: 'S', quota: async () => reading(50) },
  ])
  const done = await f.run()
  assert.equal(done.state.status, 'succeeded')
  const events = done.events.filter((event) => event.type === 'dispatched' || event.type === 'observed')
  assert.deepEqual(
    events.map((event) => (event.type === 'dispatched' ? ['dispatched', event.selected] : ['observed', event.status, Reflect.get(event, 'limited')])),
    [
      ['dispatched', 'P'],
      ['observed', 'failed', true],
      ['dispatched', 'S'],
      ['observed', 'succeeded', undefined],
    ],
  )
  assert.equal(observations(done)[0]?.reason, outOfCredits)
  assert.deepEqual(
    f.ran.map((r) => r.worker),
    ['P', 'S'],
  )
  assert.equal(done.state.steps.task!.state, 'succeeded')
  assert.equal(done.state.steps.task!.attempts.length, 2, 'both attempts remain in the record')
  assert.equal(dispatched(done)[1]?.candidates.find((c) => c.ref === 'P')?.selected, false)
})

test('a 5-hour limit message is recorded limited and the step moves to another Account', async (t) => {
  let limited = false
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => reading(limited ? 100 : 30),
      run: async () => {
        if (!limited) {
          limited = true
          return { status: 'failed', outputs: {}, reason: fiveHourLimit, failure: { kind: 'quota' } }
        }
      },
    },
    { ref: 'S', quota: async () => reading(50) },
  ])
  const done = await f.run()
  assert.equal(done.state.status, 'succeeded')
  assert.equal(Reflect.get(observations(done)[0]!, 'limited'), true)
  assert.deepEqual(
    f.ran.map((r) => r.worker),
    ['P', 'S'],
  )
})

test('with one Account a limited step waits on quota', async (t) => {
  let used = 30
  let first = true
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => reading(used),
      run: async () => {
        if (first) {
          first = false
          used = 100
          return { status: 'failed', outputs: {}, reason: outOfCredits, failure: { kind: 'quota' } }
        }
      },
    },
  ])
  const running = f.run()
  await eventually(() => f.controller.live(f.id).some((entry) => String(entry.waiting) === 'quota'), 'limited step must wait on quota')
  assert.equal(TERMINAL.has(f.record().state.status), false)
  assert.equal(f.record().state.steps.task!.state, 'pending')
  assert.equal(dispatched(f.record()).length, 1)
  assert.equal(observations(f.record()).length, 1)
  assert.equal(Reflect.get(observations(f.record())[0]!, 'limited'), true)
  used = 10
  await eventually(() => TERMINAL.has(f.record().state.status), 'quota retry must wake the pending step')
  assert.equal((await running).state.status, 'succeeded')
  assert.deepEqual(
    dispatched(f.record()).map((event) => event.selected),
    ['P', 'P'],
  )
})

test('agyf-1: toolchain and adapter failures try again on another Account, and fail when none is left', async (t) => {
  for (const [reason, kind] of [
    ['only /usr/bin/node v10.19.0 is present', 'toolchain'],
    ['agy denied read_file (headless mode cannot prompt) and ended with no response', 'adapter'],
  ] as const) {
    const f = await setup(t, [
      { ref: 'P', quota: async () => reading(10), run: async () => ({ status: 'failed', outputs: {}, reason, failure: { kind } }) },
      { ref: 'S', quota: async () => reading(20) },
    ])
    const done = await f.run()
    assert.equal(done.state.status, 'succeeded', reason)
    assert.deepEqual(
      f.ran.map((r) => r.worker),
      ['P', 'S'],
    )
    assert.equal(done.events.filter((e) => e.type === 'reopened').length, 0)
  }

  const single = await setup(t, [
    {
      ref: 'P',
      quota: async () => reading(10),
      run: async () => ({ status: 'failed', outputs: {}, reason: 'invalid model selection', failure: { kind: 'adapter' } }),
    },
  ])
  const failed = await single.run()
  assert.equal(failed.state.status, 'failed')
  assert.deepEqual(
    single.ran.map((r) => r.worker),
    ['P'],
  )
})

test('a limited attempt drops the cached quota reading', async (t) => {
  let attempted = false
  let cached = reading(30)
  const calls: { ref: string; fresh?: boolean; attempted: boolean }[] = []
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async (fresh) => {
        calls.push({ ref: 'P', fresh, attempted })
        if (fresh) cached = reading(100)
        return cached
      },
      run: async () => {
        attempted = true
        return { status: 'failed', outputs: {}, reason: outOfCredits, failure: { kind: 'quota' } }
      },
    },
    {
      ref: 'S',
      quota: async (fresh) => {
        calls.push({ ref: 'S', fresh, attempted })
        return reading(50)
      },
    },
  ])
  // Inspect after observation even if a broken controller keeps routing to P.
  void f.run() // fire-and-forget: the Work is left waiting; setup() keeps the promise in `runs` and t.after settles it
  await eventually(() => observations(f.record()).length > 0, 'the first attempt must be observed')
  assert.equal(calls.filter((call) => call.ref === 'P' && call.fresh === true && call.attempted).length, 1)
  assert.equal(
    calls.some((call) => call.ref === 'S' && call.fresh === true),
    false,
  )
  await eventually(() => TERMINAL.has(f.record().state.status), 'fresh quota routes to S')
  assert.equal(f.record().state.status, 'succeeded')
})

test('a limited attempt spends no retry', async (t) => {
  for (const genuineFailure of [false, true]) {
    let limited = false
    let failed = false
    const f = await setup(
      t,
      [
        {
          ref: 'P',
          quota: async () => reading(limited ? 100 : 30),
          run: async () => {
            limited = true
            return { status: 'failed', outputs: {}, reason: outOfCredits, failure: { kind: 'quota' } }
          },
        },
        {
          ref: 'S',
          quota: async () => reading(50),
          run: async () => {
            if (genuineFailure && !failed) {
              failed = true
              return { status: 'failed', outputs: {}, reason: 'temporary failure before sending', retryable: true }
            }
          },
        },
      ],
      undefined,
      true,
    )
    const done = await f.run()
    assert.equal(done.state.status, 'succeeded', `genuine failure: ${genuineFailure}`)
    const reopens = done.events.filter((event) => event.type === 'reopened')
    assert.equal(reopens.length, genuineFailure ? 1 : 0)
    assert.ok(reopens.every((event) => event.automatic === true))
    assert.equal(observations(done).filter((event) => Reflect.get(event, 'limited') === true).length, 1)
    assert.deepEqual(
      f.ran.map((r) => r.worker),
      genuineFailure ? ['P', 'S', 'S'] : ['P', 'S'],
    )
  }
})

test('replaying a Work with a limited attempt reads the record, not the provider', async (t) => {
  let limited = false
  let calls = 0
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => {
        calls++
        return reading(limited ? 100 : 30)
      },
      run: async () => {
        limited = true
        return { status: 'failed', outputs: {}, reason: outOfCredits, failure: { kind: 'quota' } }
      },
    },
    {
      ref: 'S',
      quota: async () => {
        calls++
        return reading(50)
      },
    },
  ])
  const done = await f.run()
  assert.equal(done.state.status, 'succeeded')
  assert.equal(Reflect.get(observations(done)[0]!, 'limited'), true)
  const before = calls
  f.reopen()
  assert.equal(f.controller.replay(f.id).matches, true)
  assert.deepEqual(f.record().state.steps, done.state.steps)
  assert.deepEqual(fold(['task'], f.record().events), done.state)
  assert.deepEqual(f.record().events, done.events)
  assert.equal(calls, before)
})

for (const earlierDay of [false, true]) {
  test(earlierDay ? 'attempts of earlier UTC days are not counted' : 'dispatch breaks a tie among unreadable Accounts by attempts that UTC day', async (t) => {
    const f = await setup(
      t,
      ['D', 'c2'].map((ref) => ({ ref, quota: async () => ({ unreadable: 'setup-token' }) })),
    )
    const first = await f.run()
    assert.equal(dispatched(first)[0]?.selected, 'D')
    // D has one attempt today; c2's two attempts yesterday must not
    // outweigh it, even when the controller reconstructs history from storage.
    if (earlierDay) {
      const yesterday = new Date(Date.now() - 86_400_000).toISOString()
      for (let i = 0; i < 2; i++) {
        const old = structuredClone(first)
        old.id = `work:c2-yesterday-${i}`
        old.events = old.events.map((event) => ({ ...event, at: yesterday, ...(event.type === 'dispatched' ? { selected: 'c2' } : {}) }))
        f.table.rows.set(old.id, old)
      }
    }
    f.reopen()
    const spec = directTask(['research'], false, f.capabilities.available())
    const next = await f.controller.admit({ spec, caller, source: { kind: 'direct-task' } })
    const done = await f.controller.run(next.id)
    assert.equal(dispatched(done)[0]?.selected, 'c2')
  })
}

test('a limited Account takes no step before the default 5 hours are over, even when every reader fails', async (t) => {
  let first = true
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => {
        throw new Error('reader down')
      },
      run: async () => {
        if (first) {
          first = false
          return { status: 'failed', outputs: {}, reason: outOfCredits, failure: { kind: 'quota' } }
        }
      },
    },
  ])
  void f.run() // fire-and-forget: the Work is left waiting; setup() keeps the promise in `runs` and t.after settles it
  await eventually(() => f.controller.live(f.id).some((entry) => String(entry.waiting) === 'quota'), 'limited step must wait on quota')
  // The retry interval is 20 ms here; the Account stays passed over through many retries.
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(dispatched(f.record()).length, 1)
  assert.equal(TERMINAL.has(f.record().state.status), false)
})
test('a limited Account is free again at the reset its error text gives', async (t) => {
  let first = true
  const reset = new Date(Date.now() + 150).toISOString()
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => ({ unreadable: 'down' }),
      run: async () => {
        if (first) {
          first = false
          return { status: 'failed', outputs: {}, reason: `usage limit reached; resets at ${reset}`, failure: { kind: 'quota', resetsAt: reset } }
        }
      },
    },
  ])
  const running = f.run()
  await eventually(() => f.controller.live(f.id).some((entry) => String(entry.waiting) === 'quota'), 'limited step must wait on quota')
  assert.equal(dispatched(f.record()).length, 1)
  // The retry timers are unref'd: poll so this test keeps the event loop alive.
  await eventually(() => TERMINAL.has(f.record().state.status), 'the reset must free the Account')
  assert.equal((await running).state.status, 'succeeded')
  assert.ok(Date.now() >= Date.parse(reset), 'the second attempt starts after the reset')
  assert.equal(dispatched(f.record()).length, 2)
})

// cm-2: the third Outside failure in a row on a step holds the Work instead of dispatching again.
async function withLost(t: TestContext, lostAttempts: number) {
  const f = await setup(t, [{ ref: 'P', quota: async () => reading(10) }])
  const done = await f.run()
  const [admitted] = done.events
  const first = dispatched(done)[0]!
  const events: WorkRecord['events'] = [admitted!]
  for (let n = 0; n < lostAttempts; n++) {
    const attemptId = `attempt:lost-${n}`
    events.push(
      { ...first, seq: events.length, attemptId },
      { type: 'attempt-lost', seq: events.length + 1, at: first.at, stepId: 'task', attemptId, reason: 'the host stopped before the attempt reported' },
    )
  }
  f.table.rows.set(f.id, { ...done, events, state: fold(['task'], events) })
  f.ran.length = 0
  f.reopen()
  return f
}

test('three attempt-lost in a row hold the Work instead of dispatching again', async (t) => {
  const f = await withLost(t, 3)
  const held = await f.run()
  assert.equal(held.state.status, 'held')
  assert.match(held.state.reason!, /^step task held after 3 Outside failures in a row \(last cause: restart\)/)
  assert.deepEqual(f.ran, [], 'nothing was dispatched')
  assert.equal(held.state.awaiting, 'task')
  // Only a human goes on: an Approval runs it again.
  const approved = await f.controller.decide(f.id, { caller, decision: 'approved', reason: 'the host is stable now' })
  assert.equal(approved.state.status, 'succeeded')
  assert.equal(f.ran.length, 1)
})

test('two attempt-lost do not hold: the step is dispatched again', async (t) => {
  const f = await withLost(t, 2)
  assert.equal((await f.run()).state.status, 'succeeded')
  assert.equal(f.ran.length, 1)
})

test('three limited attempts in a row hold the Work', async (t) => {
  const f = await setup(t, [
    { ref: 'P', quota: async () => reading(10), run: async () => ({ status: 'failed', outputs: {}, reason: outOfCredits, failure: { kind: 'quota' } }) },
  ])
  const held = await f.run()
  assert.equal(held.state.status, 'held')
  assert.match(held.state.reason!, /^step task held after 3 Outside failures in a row \(last cause: quota\)/)
  assert.equal(f.ran.length, 3)
  assert.equal(observations(held).filter((e) => Reflect.get(e, 'limited') === true).length, 3)
})

test('two limited attempts then a finished one reset the count', async (t) => {
  let n = 0
  const f = await setup(t, [
    {
      ref: 'P',
      quota: async () => reading(10),
      run: async () => (++n <= 2 ? { status: 'failed', outputs: {}, reason: outOfCredits, failure: { kind: 'quota' } } : undefined),
    },
  ])
  assert.equal((await f.run()).state.status, 'succeeded')
})

test('an old record with three lost attempts and no hold replays unchanged', async (t) => {
  const f = await withLost(t, 3)
  const before = structuredClone(f.record())
  assert.equal(f.controller.replay(f.id).matches, true)
  assert.deepEqual(f.record(), before)
  assert.equal(f.record().state.status, 'running')
})

test('route-1: a step reopened after a retryable failure goes to an Account of another Runtime', async (t) => {
  const status = (runtime: string) => async () => ({ runtime, available: true, reason: 'ready', capabilities: ['research'] })
  const f = await setup(
    t,
    [
      // codex/1 has the most headroom, so it is first; it fails retryable. codex/2 would be next by headroom.
      {
        ref: 'codex/1',
        status: status('codex'),
        quota: async () => reading(5),
        run: async () => ({ status: 'failed', outputs: {}, reason: 'exit 0, no findings', retryable: true }),
      },
      { ref: 'codex/2', status: status('codex'), quota: async () => reading(10) },
      { ref: 'claude-code/1', status: status('claude-code'), quota: async () => reading(40) },
    ],
    undefined,
    true,
  )
  const done = await f.run()
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(
    f.ran.map((r) => r.worker),
    ['codex/1', 'claude-code/1'],
  )
  const second = dispatched(done)[1]!
  assert.match(second.candidates.find((c) => c.ref === 'codex/2')!.reason, /Runtime codex failed/)
})

test('route-1: with no other Runtime, an Account that did not fail comes before one that did', async (t) => {
  const status = async () => ({ runtime: 'codex', available: true, reason: 'ready', capabilities: ['research'] })
  const f = await setup(
    t,
    [
      { ref: 'codex/1', status, quota: async () => reading(5), run: async () => ({ status: 'failed', outputs: {}, reason: 'x', retryable: true }) },
      { ref: 'codex/2', status, quota: async () => reading(50) },
    ],
    undefined,
    true,
  )
  const done = await f.run()
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(
    f.ran.map((r) => r.worker),
    ['codex/1', 'codex/2'],
  )
})

test('a quota reading that waits leaves the commit lane free', async (t) => {
  const lane = commitLane()
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  let called = false
  const f = await setup(
    t,
    [
      {
        ref: 'P',
        quota: async () => {
          called = true
          await held
          return reading(10)
        },
      },
    ],
    undefined,
    false,
    lane,
  )
  const running = f.run()
  await eventually(() => called, 'the quota reader to be called')
  let entered = false
  void lane('test:probe', async () => {
    entered = true
  })
  try {
    await eventually(() => entered, 'the lane to be free while the quota is read')
  } finally {
    release()
  }
  const done = await running
  assert.equal(done.state.status, 'succeeded')
  assert.equal(dispatched(done)[0]?.selected, 'P')
})
