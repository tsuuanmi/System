import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { assertConsistent, caller, fixture, seeded, unfinished, type Fixture } from '../../testing/support/fixture.ts'
import { WorkController } from '@system/work'
import { commitLane } from '../src/lane.ts'
import { fold, workRecordSchema, type WorkRecord } from '../src/record.ts'

const dir = mkdtempSync(join(tmpdir(), 'system-host-'))
after(() => rmSync(dir, { recursive: true, force: true }))
let homes = 0
const newHome = () => {
  const path = join(dir, `home-${homes++}`)
  mkdirSync(path)
  return path
}
const turn = () => new Promise((resolve) => setImmediate(resolve))
const types = (record: WorkRecord) =>
  record.events.map((e) => (e.type === 'terminal' ? `terminal:${e.outcome}` : 'stepId' in e ? `${e.type}:${e.stepId}` : e.type))

async function until(condition: () => boolean): Promise<void> {
  for (let tries = 0; tries < 12_000 && !condition(); tries++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(condition(), true, 'the Host should finish the Work without an explicit run')
}

const turns = async () => {
  for (let n = 0; n < 20; n++) await turn()
}

function countPublishes(f: Fixture): () => number {
  const publisher = f.capabilities.routeEffect('git.publish').selected!
  const apply = publisher.apply.bind(publisher)
  let count = 0
  publisher.apply = async (intent) => {
    count++
    return apply(intent)
  }
  return () => count
}

test('no copy of the store outlives its Host: a second Host is refused while one runs a Work, and the next one starts from what the first wrote', async () => {
  const f = fixture()
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('brainstorm.yaml'))
  f.hold('idea-b')
  const running = first.run(id)
  await f.arrived('idea-b')
  // The refused Host never loads the store, so it has no copy to act on.
  await assert.rejects(f.startHost(home), /another Host already runs/)
  f.release('idea-b')
  const done = await running
  const attempts = [...f.attempts]
  assertConsistent(f, id)
  await first.close()

  const next = await f.startHost(home)
  assert.deepEqual(next.view.get(id), done)
  assert.deepEqual(unfinished(next), [])
  assert.deepEqual(types(await next.run(id)), types(done))
  assert.deepEqual(f.attempts, attempts, 'a Work the first Host finished is not run again')
  await next.close()
})

test('the lane runs one section at a time, in order, and a failure does not block the next', async () => {
  const lane = commitLane()
  const log: string[] = []
  const section = (name: string, turns: number, fails = false) =>
    lane(name, async () => {
      log.push(`start ${name}`)
      for (let n = 0; n < turns; n++) await turn()
      log.push(`end ${name}`)
      if (fails) throw new Error(name)
    })
  const [a, b, c] = [section('a', 5, true), section('b', 0), section('c', 2)]
  await assert.rejects(a, /a/)
  await Promise.all([b, c])
  assert.deepEqual(log, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c'])
})

test('a stuck lane section is named by host status, and logged once after laneQuietMs, and again when it ends', async () => {
  const f = fixture()
  const lines: string[] = []
  const host = await f.startHost(newHome(), { logger: { error: (l) => lines.push(`error ${l}`), warn: (l) => lines.push(`warn ${l}`) }, laneQuietMs: 20 })
  assert.equal(host.view.lane(), undefined, 'an idle lane names no section')
  let release!: () => void
  const stuck = (host as unknown as { lane: (name: string, s: () => Promise<void>) => Promise<void> }).lane(
    'test:stuck work:x',
    () => new Promise<void>((resolve) => (release = resolve)),
  )
  await turns()
  assert.equal(host.view.lane()?.section, 'test:stuck work:x')
  assert.equal(typeof host.view.lane()?.since, 'number')
  await until(() => lines.some((l) => l.includes('test:stuck work:x')))
  assert.equal(lines.filter((l) => l.startsWith('warn') && l.includes('test:stuck work:x')).length, 1)
  release()
  await stuck
  assert.equal(host.view.lane(), undefined)
  assert.equal(lines.filter((l) => l.includes('test:stuck work:x')).length, 2, 'one line when it runs long, one when it ends')
  await host.close()
})

test('run and cancel submitted together: the cancel is decided first, so nothing is dispatched', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const { id } = await host.submit(f.admission('brainstorm.yaml'))
  const running = host.run(id)
  assert.equal(await host.cancel(id, { caller, reason: 'stop' }), 'requested')
  assert.deepEqual(types(await running), ['admitted', 'terminal:cancelled'])
  assert.deepEqual(f.attempts, [])
  assertConsistent(f, id)
  await host.close()
})

test('a cancel and the report of a held attempt in the same turn: both are recorded, in order, and the record replays', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const { id } = await host.submit(f.admission('brainstorm.yaml'))
  f.hold('idea-b')
  const running = host.run(id)
  await f.arrived('idea-b')
  const cancelling = host.cancel(id, { caller, reason: 'stop' })
  f.release('idea-b')
  assert.equal(await cancelling, 'requested')
  assert.deepEqual(types(await running), ['admitted', 'dispatched:idea-a', 'dispatched:idea-b', 'observed:idea-a', 'observed:idea-b', 'terminal:cancelled'])
  assertConsistent(f, id)
  await host.close()
})

test('writes of different Works never overlap: every change goes through the one lane', async () => {
  const f = fixture({ seed: 3 })
  let writing = 0
  let most = 0
  const counted = async <T>(write: () => Promise<T>) => {
    most = Math.max(most, ++writing)
    try {
      return await write()
    } finally {
      writing--
    }
  }
  const { put, update } = f.table
  f.table.put = (key, value) => counted(() => put.call(f.table, key, value))
  f.table.update = (key, fn) => counted(() => update.call(f.table, key, fn))
  const host = await f.startHost(newHome())
  const ids = await Promise.all(['brainstorm.yaml', 'develop.yaml', 'brainstorm.yaml'].map(async (file) => (await host.submit(f.admission(file))).id))
  await Promise.all(ids.map((id) => host.run(id)))
  assert.equal(most, 1)
  for (const id of ids) assertConsistent(f, id)
  await host.close()
})

test('two runs of one Work together: one drives it, the other is refused, nothing interleaves', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const { id } = await host.submit(f.admission('brainstorm.yaml'))
  const results = await Promise.allSettled([host.run(id), host.run(id)])
  assert.deepEqual(
    results.map((r) => r.status),
    ['fulfilled', 'rejected'],
  )
  assert.equal(f.attempts.length, 3)
  assertConsistent(f, id)
  await host.close()
})

for (let seed = 1; seed <= 20; seed++) {
  test(`seed ${seed}: run, cancel and run again at random moments lose and repeat no event`, async () => {
    const f = fixture({ seed })
    const host = await f.startHost(newHome())
    const { id } = await host.submit(f.admission('develop.yaml'))
    const random = seeded(seed + 1000)
    const running = host.run(id)
    for (let n = Math.floor(random() * 30); n > 0; n--) await turn()
    const settled = await Promise.allSettled([host.cancel(id, { caller, reason: 'stop' }), host.run(id), running])
    assert.equal(settled[2]!.status, 'fulfilled')
    assertConsistent(f, id)
    await host.close()
  })
}

test('a closed Host writes nothing, even when its attempt reports late', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const { id } = await host.submit(f.admission('brainstorm.yaml'))
  f.hold('idea-a')
  const running = host.run(id)
  await f.arrived('idea-a')
  await host.close()
  f.release('idea-a')
  await assert.rejects(running, /Host is closed/)
  assert.deepEqual(types(f.controller.get(id)!), ['admitted', 'dispatched:idea-a', 'dispatched:idea-b'])
  await assert.rejects(host.run(id), /Host is closed/)
})

test('a late report of an attempt already marked lost, on a running Host, writes nothing that counts', async () => {
  const f = fixture()
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('brainstorm.yaml'))
  f.hold('idea-b')
  const running = first.run(id)
  await f.arrived('idea-b')
  await turns()
  await first.close()
  const second = await f.startHost(home)
  const before = second.view.get(id)!
  assert.deepEqual(types(before), ['admitted', 'dispatched:idea-a', 'dispatched:idea-b', 'observed:idea-a', 'attempt-lost:idea-b'])
  f.release('idea-b')
  await assert.rejects(running, /Host is closed/)
  await turns()
  const after = second.view.get(id)!
  assert.deepEqual(after.events, before.events, 'the late report added no event')
  assert.equal(after.state.steps['idea-b']!.state, 'pending')
  assert.deepEqual(after.state.steps['idea-b']!.outputs, {})
  assert.deepEqual(f.attempts, ['idea-a', 'idea-b'], 'nothing was dispatched again')
  assertConsistent(f, id)
  await second.close()
})

test('submitting twice with one commandId gives one Work; its ID derives from the commandId', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const first = await host.submit(f.admission('brainstorm.yaml'), { commandId: 'cmd-1' })
  const again = await host.submit(f.admission('brainstorm.yaml'), { commandId: 'cmd-1' })
  assert.equal(again.id, first.id)
  assert.equal(host.view.list().length, 1)
  assert.equal(first.events.length, 1)
  assert.match(first.id, /^work:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  const elsewhere = fixture()
  const elsewhereHost = await elsewhere.startHost(newHome())
  assert.equal(
    (await elsewhereHost.submit(elsewhere.admission('brainstorm.yaml'), { commandId: 'cmd-1' })).id,
    first.id,
    'the same commandId gives the same ID in another store',
  )
  await elsewhereHost.close()
  assert.notEqual((await host.submit(f.admission('brainstorm.yaml'), { commandId: 'cmd-2' })).id, first.id)
  await host.close()
})

test('without a commandId every submit is a new Work', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const a = await host.submit(f.admission('brainstorm.yaml'))
  const b = await host.submit(f.admission('brainstorm.yaml'))
  assert.notEqual(a.id, b.id)
  assert.equal(a.receipts, undefined)
  await host.close()
})

test('the same commandId with different arguments is refused', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const admission = f.admission('brainstorm.yaml')
  const { id } = await host.submit(admission, { commandId: 'cmd-1' })
  await assert.rejects(
    host.submit({ ...admission, caller: { type: 'human', operatorId: 'someone-else' } }, { commandId: 'cmd-1' }),
    /commandId cmd-1 .* different arguments/,
  )
  await assert.rejects(host.run(id, { commandId: 'cmd-1' }), /commandId cmd-1 .* different arguments/)
  const { id: other } = await host.submit(f.admission('develop.yaml'))
  await host.run(id, { commandId: 'cmd-2' })
  await assert.rejects(host.run(other, { commandId: 'cmd-2' }), /commandId cmd-2 .* different arguments/)
  assert.equal(f.controller.get(other)!.events.length, 1, 'the refused run did nothing')
  await host.close()
})

test('the same run twice dispatches once', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const { id } = await host.submit(f.admission('brainstorm.yaml'))
  const first = await host.run(id, { commandId: 'run-1' })
  const again = await host.run(id, { commandId: 'run-1' })
  assert.equal(first.state.status, 'succeeded')
  assert.equal(again.state.status, 'succeeded')
  assert.equal(f.attempts.length, 3)
  assert.equal(f.controller.get(id)!.events.length, first.events.length)
  await host.close()
})

test('a refusal is remembered: the same retry again gives the same error, a different one is refused', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const { id } = await host.submit(f.admission('brainstorm.yaml'))
  await host.run(id)
  const args = { caller, reason: 'again', commandId: 'retry-1' }
  const first = await host.retry(id, args).catch((error: Error) => error)
  assert.match((first as Error).message, /only failed, cancelled or held Work is retried/)
  assert.equal(await host.retry(id, args).catch((error: Error) => error), first)
  await assert.rejects(host.retry(id, { ...args, reason: 'other' }), /different arguments/)
  await host.close()
})

test('a receipt is stored in the Work record, in the update of the event that caused it, and survives a restart', async () => {
  const f = fixture()
  const updates: { events: number; receipts: number }[] = []
  const update = f.table.update.bind(f.table)
  let last = { events: 0, receipts: 0 }
  f.table.update = async (key, fn) => {
    const next = await update(key, fn)
    const now = { events: next.events.length, receipts: next.receipts?.length ?? 0 }
    if (now.receipts !== last.receipts) updates.push({ events: now.events - last.events, receipts: now.receipts })
    last = now
    return next
  }
  const home = newHome()
  const host = await f.startHost(home)
  const { id } = await host.submit(f.admission('brainstorm.yaml'), { commandId: 'sub-1' })
  last = { events: 1, receipts: 1 }
  await host.run(id, { commandId: 'run-1' })
  assert.deepEqual(updates, [{ events: 1, receipts: 2 }], 'the receipt grew in the update that appended the terminal event')
  const stored = f.controller.get(id)!
  assert.equal(stored.events.at(-1)!.type, 'terminal')
  assert.deepEqual(
    stored.receipts!.map((r) => [r.commandId, r.result]),
    [
      ['sub-1', { workId: id, status: 'running' }],
      ['run-1', { workId: id, status: 'succeeded' }],
    ],
  )
  await host.close()

  const restarted = await f.startHost(home)
  const attempts = f.attempts.length
  const again = await restarted.run(id, { commandId: 'run-1' })
  assert.equal(again.state.status, 'succeeded')
  assert.equal(f.attempts.length, attempts)
  assert.equal((await restarted.submit(f.admission('brainstorm.yaml'), { commandId: 'sub-1' })).id, id)
  await assert.rejects(restarted.run(id, { commandId: 'sub-1' }), /different arguments/)
  await restarted.close()
})

test('a Work whose held publish the operator approved while the Host drained is run on by the next Host (resumeok-1)', async () => {
  const f = fixture()
  const publishes = countPublishes(f)
  f.capabilities.routeEffect('git.publish').selected!.approval = () => 'marking the pull request ready for review'
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('develop.yaml'))
  const held = await first.run(id)
  assert.equal(held.state.status, 'held')
  assert.equal(publishes(), 0)
  // The approval is recorded and the publish intended; the Host is cut before the remote answers.
  const deciding = first.decide(id, { decision: 'approved', caller, reason: 'reviewed' })
  await until(() => first.view.get(id)!.state.status === 'succeeded')
  const approved = await deciding
  assert.equal(approved.state.status, 'succeeded')
  const cut = intendedEffect(f, approved)
  assert.deepEqual(
    cut.events.slice(-2).map((e) => e.type),
    ['decided', 'effect-intended'],
  )
  await first.close()
  const second = await f.startHost(home)
  await until(() => second.view.get(id)!.state.status === 'succeeded')
  assert.equal(publishes(), 2, 'the approved publish ran once more, after the reconcile found it absent')
  await second.close()
})

test('a Work whose held publish was denied is not carried on by the next Host', async () => {
  const f = fixture()
  f.capabilities.routeEffect('git.publish').selected!.approval = () => 'marking the pull request ready for review'
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('develop.yaml'))
  await first.run(id)
  const denied = await first.decide(id, { decision: 'denied', caller, reason: 'no' })
  assert.equal(denied.state.status, 'failed')
  await first.close()
  const second = await f.startHost(home)
  await turns()
  assert.equal(second.view.get(id)!.state.status, 'failed')
  await second.close()
})

test('a cancel that is only requested is receipted with the terminal event it leads to', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const { id } = await host.submit(f.admission('brainstorm.yaml'))
  f.hold('idea-a')
  const running = host.run(id, { commandId: 'run-1' })
  await f.arrived('idea-a')
  assert.equal(await host.cancel(id, { caller, reason: 'stop', commandId: 'cancel-1' }), 'requested')
  f.release('idea-a')
  await running
  assert.deepEqual(
    f.controller.get(id)!.receipts!.map((r) => [r.commandId, r.result.status]),
    [
      ['run-1', 'cancelled'],
      ['cancel-1', 'cancelled'],
    ],
  )
  assert.equal(await host.cancel(id, { caller, reason: 'stop', commandId: 'cancel-1' }), 'requested')
  await host.close()
})

test('a cancel that is recorded directly is receipted too', async () => {
  const f = fixture()
  const host = await f.startHost(newHome())
  const { id } = await host.submit(f.admission('brainstorm.yaml'))
  const done = await host.cancel(id, { caller, reason: 'stop', commandId: 'cancel-1' })
  assert.notEqual(done, 'requested')
  assert.deepEqual(
    f.controller.get(id)!.receipts!.map((r) => r.commandId),
    ['cancel-1'],
  )
  await host.close()
})

test('records written before receipts are still valid; a record with them is too', async () => {
  const f = fixture()
  const record = await f.admit('brainstorm.yaml')
  assert.equal(workRecordSchema.parse(record).receipts, undefined)
  const receipt = { commandId: 'c', args: 'a'.repeat(64), result: { workId: record.id, status: 'running' as const } }
  assert.deepEqual(workRecordSchema.parse({ ...record, receipts: [receipt] }).receipts, [receipt])
  assert.equal(workRecordSchema.safeParse({ ...record, receipts: [{ ...receipt, result: { workId: record.id } }] }).success, false)
})

/** A Host killed (simulated: closed) while idea-b is held at its barrier, and a new Host on the same store. */
async function killedMidAttempt(f: Fixture, home: string, options: { goneAtStart?: boolean } = {}) {
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('brainstorm.yaml'))
  f.hold('idea-b')
  const running = first.run(id, { commandId: 'run-1' })
  await f.arrived('idea-b')
  // idea-a reports while idea-b is held.
  for (let n = 0; n < 20; n++) await turn()
  await first.close()
  f.release('idea-b')
  await assert.rejects(running, /Host is closed/)
  if (options.goneAtStart) f.gone(first.view.get(id)!.state.steps['idea-b']!.attempts[0]!)
  return { id, second: await f.startHost(home) }
}

test('a lost Worker attempt confirmed gone at start is dispatched again without work run', async () => {
  const f = fixture()
  const { id, second } = await killedMidAttempt(f, newHome(), { goneAtStart: true })
  try {
    await until(() => second.view.get(id)!.state.status === 'succeeded')
    const record = second.view.get(id)!
    assert.deepEqual(types(record), [
      'admitted',
      'dispatched:idea-a',
      'dispatched:idea-b',
      'observed:idea-a',
      'attempt-lost:idea-b',
      'dispatched:idea-b',
      'observed:idea-b',
      'dispatched:synthesis',
      'observed:synthesis',
      'terminal:succeeded',
    ])
    assert.deepEqual(f.attempts, ['idea-a', 'idea-b', 'idea-b', 'synthesis'])
    const attempts = record.state.steps['idea-b']!.attempts
    assert.equal(attempts.length, 2)
    assert.notEqual(attempts[1], attempts[0], 'recovery creates a fresh attempt and retains the lost one')
    assert.deepEqual(second.slots.uncertain(), [])
    assert.deepEqual(unfinished(second), [])
    assertConsistent(f, id)
  } finally {
    await second.close()
  }
})

test('a lost Worker attempt not confirmed gone is not dispatched again', async () => {
  const f = fixture()
  const { id, second } = await killedMidAttempt(f, newHome())
  const record = second.view.get(id)!
  assert.deepEqual(types(record), ['admitted', 'dispatched:idea-a', 'dispatched:idea-b', 'observed:idea-a', 'attempt-lost:idea-b'])
  assert.equal(record.state.status, 'running')
  assert.deepEqual(unfinished(second), [id])
  assert.deepEqual(second.slots.uncertain(), [{ workId: id, stepId: 'idea-b', attemptId: record.state.steps['idea-b']!.attempts[0]! }])
  for (let n = 0; n < 20; n++) await turn()
  assert.deepEqual(f.attempts, ['idea-a', 'idea-b'], 'nothing is dispatched by itself')
  // The lost attempt may still run: until its process is confirmed gone it keeps its Account's slot (slots.test.ts).
  f.gone(record.state.steps['idea-b']!.attempts[0]!)
  assert.deepEqual(
    (await second.slots.settle()).map((l) => l.stepId),
    ['idea-b'],
  )
  assert.deepEqual(second.slots.uncertain(), [])
  await turns()
  assert.deepEqual(f.attempts, ['idea-a', 'idea-b'], 'settling after start still waits for an explicit run')
  const done = await second.run(id, { commandId: 'run-1' })
  assert.equal(done.state.status, 'succeeded')
  assert.deepEqual(f.attempts, ['idea-a', 'idea-b', 'idea-b', 'synthesis'])
  assert.deepEqual(unfinished(second), [])
  assertConsistent(f, id)
  await second.close()
})

test('a lost Worker attempt whose live process is verified as its own is ended at start and dispatched again as a restart', async () => {
  const f = fixture()
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('brainstorm.yaml'))
  f.hold('idea-b')
  const running = first.run(id, { commandId: 'run-1' })
  await f.arrived('idea-b')
  for (let n = 0; n < 20; n++) await turn()
  await first.close()
  f.release('idea-b')
  await assert.rejects(running, /Host is closed/)
  const lost = first.view.get(id)!.state.steps['idea-b']!.attempts[0]!
  f.orphan(lost)
  const second = await f.startHost(home)
  try {
    await until(() => second.view.get(id)!.state.status === 'succeeded')
    assert.deepEqual(f.ended, [lost])
    assert.deepEqual(f.attempts, ['idea-a', 'idea-b', 'idea-b', 'synthesis'])
    assert.deepEqual(second.slots.uncertain(), [])
  } finally {
    await second.close()
  }
})

test('a lost check (verifier) attempt confirmed gone at start is not dispatched again', async () => {
  const f = fixture({ checks: 1 })
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('checks.yaml'))
  f.hold('checks')
  const running = first.run(id)
  await f.arrived('checks')
  await first.close()
  f.release('checks')
  await assert.rejects(running, /Host is closed/)
  f.gone(f.checkAttempts[0]!)
  const second = await f.startHost(home)
  try {
    await turns()
    assert.equal(f.checkAttempts.length, 1)
    assert.deepEqual(f.attempts, [])
    assert.deepEqual(second.slots.uncertain(), [])
    assert.deepEqual(types(second.view.get(id)!), ['admitted', 'dispatched:checks', 'attempt-lost:checks'])
    assert.equal(second.view.get(id)!.state.status, 'running')
    assert.equal((await second.run(id)).state.status, 'succeeded')
    assert.equal(f.checkAttempts.length, 2)
    assertConsistent(f, id)
  } finally {
    await second.close()
  }
})

for (const other of ['unconfirmed Worker', 'settled verifier'] as const) {
  test(`a settled Worker attempt with another lost ${other} is not dispatched again`, async () => {
    const f = fixture({ checks: 1 })
    const home = newHome()
    const first = await f.startHost(home)
    const admission = f.admission('brainstorm.yaml')
    admission.spec.steps = [admission.spec.steps[0]!, other === 'unconfirmed Worker' ? admission.spec.steps[1]! : f.admission('checks.yaml').spec.steps[0]!]
    const otherStep = other === 'unconfirmed Worker' ? 'idea-b' : 'checks'
    const { id } = await first.submit(admission)
    f.hold('idea-a')
    f.hold(otherStep)
    const running = first.run(id)
    await Promise.all([f.arrived('idea-a'), f.arrived(otherStep)])
    await first.close()
    f.release('idea-a')
    f.release(otherStep)
    await assert.rejects(running, /Host is closed/)
    const before = first.view.get(id)!
    f.gone(before.state.steps['idea-a']!.attempts[0]!)
    if (other === 'settled verifier') f.gone(before.state.steps[otherStep]!.attempts[0]!)
    const second = await f.startHost(home)
    try {
      await turns()
      assert.deepEqual(f.attempts, other === 'unconfirmed Worker' ? ['idea-a', 'idea-b'] : ['idea-a'])
      assert.equal(f.checkAttempts.length, other === 'settled verifier' ? 1 : 0)
      assert.equal(second.slots.uncertain().length, other === 'unconfirmed Worker' ? 1 : 0)
      assert.equal(second.view.get(id)!.state.status, 'running')
      assert.equal(second.view.get(id)!.events.filter((e) => e.type === 'attempt-lost').length, 2)
      assertConsistent(f, id)
    } finally {
      await second.close()
    }
  })
}

test('replay is deterministic after automatic re-dispatch and another Host restart adds no event', async () => {
  const sequences: string[][] = []
  for (let run = 0; run < 2; run++) {
    const f = fixture()
    const home = newHome()
    const { id, second } = await killedMidAttempt(f, home, { goneAtStart: true })
    try {
      await until(() => second.view.get(id)!.state.status === 'succeeded')
      assert.equal(second.view.replay(id).matches, true)
      assertConsistent(f, id)
      sequences.push(types(second.view.get(id)!))
    } finally {
      await second.close()
    }
    const before = f.controller.get(id)!
    const attempts = [...f.attempts]
    const third = await f.startHost(home)
    try {
      await turns()
      assert.equal(third.view.get(id)!.events.length, before.events.length)
      assert.deepEqual(third.view.get(id), before)
      assert.deepEqual(f.attempts, attempts)
      assert.equal(third.view.replay(id).matches, true)
    } finally {
      await third.close()
    }
  }
  assert.deepEqual(sequences[0], sequences[1])
})

test('a Work that finished is not marked, and a held Work stays held', async () => {
  const f = fixture()
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('brainstorm.yaml'))
  await first.run(id)
  const events = first.view.get(id)!.events.length
  await first.close()
  const second = await f.startHost(home)
  assert.equal(second.view.get(id)!.events.length, events)
  assert.deepEqual(unfinished(second), [])
  await second.close()
})

/** A Software Engineering Work whose publish effect was intended and never observed. */
function intendedEffect(f: Fixture, record: WorkRecord): WorkRecord {
  const cut = record.events.findIndex((e) => e.type === 'effect-intended') + 1
  const events = record.events.slice(0, cut)
  const stored = {
    ...record,
    events,
    state: fold(
      f.controller.specOf(record).steps.map((s) => s.id),
      events,
    ),
  }
  f.table.rows.set(record.id, workRecordSchema.parse(stored))
  return stored
}

test('an effect left intended is reconciled on start, and an applied one is not applied again', async () => {
  const f = fixture()
  const publishes = countPublishes(f)
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('develop.yaml'))
  intendedEffect(f, await first.run(id))
  await first.close()
  f.remote.state = 'applied'
  const second = await f.startHost(home)
  const record = second.view.get(id)!
  assert.equal(Object.values(record.state.effects)[0]!.state, 'applied')
  assert.equal(record.state.status, 'running', 'it is not resumed by itself')
  assert.equal(record.events.at(-1)!.type, 'effect-observed')
  assert.equal(record.events.filter((e) => e.type === 'effect-intended').length, 1)
  await turns()
  assert.equal(publishes(), 1, 'start only reconciles the effect')
  assert.deepEqual(second.view.get(id), record, 'no new dispatch or effect after recovery')
  const done = await second.run(id)
  assert.equal(done.state.status, 'succeeded')
  assert.equal(done.events.filter((e) => e.type === 'effect-intended').length, 1, 'the publish is not redone')
  await second.close()
})

test('an effect found absent on start is published only by an explicit run', async () => {
  const f = fixture()
  const publishes = countPublishes(f)
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('develop.yaml'))
  intendedEffect(f, await first.run(id))
  await first.close()
  const second = await f.startHost(home)
  assert.equal(Object.values(second.view.get(id)!.state.effects)[0]!.state, 'absent')
  assert.equal(second.view.get(id)!.state.status, 'running')
  const recovered = second.view.get(id)!
  await turns()
  assert.equal(publishes(), 1, 'an absent effect is not applied automatically')
  assert.deepEqual(second.view.get(id), recovered, 'no new dispatch or effect after recovery')
  const done = await second.run(id)
  assert.equal(done.state.status, 'succeeded')
  assert.equal(Object.values(done.state.effects)[0]!.state, 'applied')
  assert.equal(publishes(), 2, 'only the explicit run publishes again')
  assert.deepEqual(
    done.events.filter((e) => e.type === 'attempt-lost'),
    [],
    'an effect step has no attempt to lose',
  )
  workRecordSchema.parse(done)
  assertConsistent(f, id)
  await second.close()
})

test('a settled Worker attempt with an effect found absent at start is not dispatched again', async () => {
  const f = fixture()
  const publishes = countPublishes(f)
  const home = newHome()
  const first = await f.startHost(home)
  const admission = f.admission('develop.yaml')
  admission.spec.steps.push({ ...f.admission('brainstorm.yaml').spec.steps[1]!, dependsOn: ['integrate.checks'] })
  const { id } = await first.submit(admission)
  f.hold('idea-b')
  const running = first.run(id)
  await f.arrived('idea-b')
  await until(() => first.view.get(id)!.events.some((e) => e.type === 'effect-observed'))
  await first.close()
  f.release('idea-b')
  await assert.rejects(running, /Host is closed/)
  // Simulate losing the effect observation while the independent Worker is in flight.
  const record = first.view.get(id)!
  const events = record.events.filter((e) => e.type !== 'effect-observed').map((e, seq) => ({ ...e, seq }))
  const cut = workRecordSchema.parse({
    ...record,
    events,
    state: fold(
      admission.spec.steps.map((s) => s.id),
      events,
    ),
  })
  f.table.rows.set(id, cut)
  f.gone(cut.state.steps['idea-b']!.attempts[0]!)
  const attempts = [...f.attempts]
  const second = await f.startHost(home)
  try {
    const recovered = second.view.get(id)!
    assert.deepEqual(second.slots.uncertain(), [])
    assert.equal(recovered.events.filter((e) => e.type === 'attempt-lost').length, 1)
    assert.equal(Object.values(recovered.state.effects)[0]!.state, 'absent')
    await turns()
    assert.deepEqual(second.view.get(id), recovered)
    assert.deepEqual(f.attempts, attempts)
    assert.equal(publishes(), 1)
    assert.equal((await second.run(id)).state.status, 'succeeded')
    assert.equal(publishes(), 2)
    assertConsistent(f, id)
  } finally {
    await second.close()
  }
})

test('an effect whose outcome stays unknown holds the Work when it is run', async () => {
  const f = fixture()
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('develop.yaml'))
  intendedEffect(f, await first.run(id))
  await first.close()
  f.remote.state = 'unknown'
  const second = await f.startHost(home)
  assert.equal(Object.values(second.view.get(id)!.state.effects)[0]!.state, 'unknown')
  assert.equal((await second.run(id)).state.status, 'held')
  await second.close()
})

test('a Work submit does not hold the commit lane while STATUS.md is being read', async () => {
  const f = fixture()
  let reading!: () => void
  let started!: () => void
  const began = new Promise<void>((go) => {
    started = go
  })
  const slow = new Promise<void>((go) => {
    reading = go
  })
  f.specStore.taskOf = () => ({ task: { instructions: 'x', base: 'sha256:' + 'b'.repeat(64), item: 'a-1' }, repository: '/repo' }) as never
  f.specStore.withNote = async (input) => input
  let reads = 0
  const host = await f.startHost(newHome(), {
    readStatus: async () => {
      if (reads++ === 0) {
        started()
        await slow
      }
      return {
        repository: '/repo',
        commit: 'c'.repeat(12),
        ref: 'dev',
        note: 'read dev',
        aim: [],
        items: [{ id: 'a-1', title: 'One', done: false }],
        problems: [],
      }
    },
  })
  const submit = host.submit({ ...f.admission('brainstorm.yaml'), force: false })
  await began
  // STATUS.md is being read: the lane is free, so a section runs now.
  try {
    assert.equal(
      await Promise.race([
        host.claim('/repo', 'a-2', caller, true).then(
          () => 'claimed',
          () => 'refused',
        ),
        new Promise((r) => setTimeout(() => r('lane held'), 1000)),
      ]),
      'claimed',
    )
  } finally {
    reading()
  }
  assert.equal((await submit).state.status, 'running')
  await host.close()
})

test('a recovered Work whose run rejects is logged with its Work ID, not dropped', async () => {
  const f = fixture()
  const home = newHome()
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('brainstorm.yaml'))
  await first.close()
  const run = WorkController.prototype.run
  WorkController.prototype.run = () => Promise.reject(new Error('the store is gone'))
  const lines: string[] = []
  let second
  try {
    second = await f.startHost(home, { logger: { error: (line) => lines.push(line) } })
    await until(() => lines.length > 0)
  } finally {
    WorkController.prototype.run = run
    await second?.close()
  }
  assert.match(lines[0]!, new RegExp(id))
  assert.match(lines[0]!, /the store is gone/)
})

test('a resumed Work whose run rejects is logged with its Work ID', async () => {
  const f = fixture()
  const run = WorkController.prototype.run
  const lines: string[] = []
  const host = await f.startHost(newHome(), { logger: { error: (line) => lines.push(line) } })
  try {
    const { id } = await host.submit(f.admission('brainstorm.yaml'))
    WorkController.prototype.run = () => Promise.reject(new Error('cannot run'))
    assert.deepEqual(host.resume([id]), [id])
    await until(() => lines.length > 0)
    assert.match(lines[0]!, new RegExp(id))
    assert.match(lines[0]!, /cannot run/)
  } finally {
    WorkController.prototype.run = run
    await host.close()
  }
})

test('a Work held on an inconclusive verdict is verified again once when the Host starts with another check environment (reverify-1)', async () => {
  const f = fixture()
  const home = newHome()
  f.verdicts.push('inconclusive')
  const first = await f.startHost(home)
  const { id } = await first.submit(f.admission('checks.yaml'))
  const held = await first.run(id)
  assert.equal(held.state.status, 'held')
  assert.equal(held.events.findLast((e) => e.type === 'terminal')?.hold, 'inconclusive')
  assert.equal(f.checkAttempts.length, 1)
  await first.close()

  // The same environment: nothing is asked again.
  const same = await f.startHost(home)
  await turns()
  assert.equal(f.checkAttempts.length, 1)
  await same.close()

  // Another environment: asked once, by the Host, with the reason recorded.
  f.environment.value = 'env-2'
  f.verdicts.push('inconclusive')
  const changed = await f.startHost(home)
  await until(() => f.checkAttempts.length === 2 && changed.view.get(id)?.events.filter((e) => e.type === 'verified').length === 2)
  const reopened = changed.view.get(id)!.events.find((e) => e.type === 'reopened')
  assert.ok(reopened?.type === 'reopened')
  assert.deepEqual(reopened.caller, { type: 'host', operatorId: 'host' })
  assert.equal(reopened.reason, 'verified again by the Host: the check environment changed')
  const verdicts = changed.view.get(id)!.events.filter((e) => e.type === 'verified')
  assert.deepEqual(
    verdicts.map((e) => e.type === 'verified' && e.environment),
    ['env-1', 'env-2'],
  )
  assertConsistent(f, id)
  await changed.close()

  // Its second verdict came from this environment: no third run, whatever follows.
  const again = await f.startHost(home)
  await turns()
  assert.equal(f.checkAttempts.length, 2)
  await again.close()
})

test('a verifier that gives no check environment records none, so no key unknown to the last release reaches a stored verdict (reverify-1)', async () => {
  const f = fixture()
  f.environment.value = undefined
  f.verdicts.push('inconclusive')
  const host = await f.startHost(newHome())
  const { id } = await host.submit(f.admission('checks.yaml'))
  const held = await host.run(id)
  const verdict = held.events.findLast((e) => e.type === 'verified')
  assert.ok(verdict)
  assert.equal('environment' in verdict, false)
  await host.close()
})

test('i-13: an after-Item done by a merge adds nothing, a given Artifact is not added twice, and only direct after-Items count', async () => {
  const { Artifacts } = await import('@system/artifacts')
  const { memoryBlobStore, memoryRecordTable } = await import('../../testing/support/memory.ts')
  const { makeRepo } = await import('../../testing/support/repo.ts')
  const { WorkService } = await import('../src/index.ts')
  const { readStatus } = await import('../src/gate.ts')
  const { GIT_TREE_KIND, TASK_KIND, gitTreeSchema, taskSchema } = await import('../src/kinds.ts')
  const { ITEM_KIND, itemSchema } = await import('../src/item.ts')
  const { mergedWork, workRecord } = await import('../../testing/support/records.ts')
  const seed = makeRepo({
    branch: 'dev',
    remote: true,
    files: {
      'README.md': 'hello\n',
      ...Object.fromEntries(
        (
          [
            ['r-1', 'First report'],
            ['r-2', 'Second report'],
            ['m-1', 'Merged'],
            ['n-1', 'Not done'],
            ['m-2', 'Middle', ['r-1']],
            ['t-1', 'Top', ['r-2', 'm-1']],
            ['f-1', 'Far', ['m-2']],
            ['l-1', 'Blocked', ['r-1', 'n-1']],
            ['o-1', 'Alone'],
          ] as Array<[string, string, string[]?]>
        ).map(([id, title, after]) => [
          `.system/items/${id}.yaml`,
          [
            `id: ${id}`,
            `title: ${title}`,
            `goal: Carry out ${id}`,
            'anchors:',
            '  - path: README.md',
            '    excerpt: hello',
            'files: []',
            'tests: []',
            'entryNone: unit only',
            'doneWhen: []',
            ...(after ? [`after: [${after.join(', ')}]`] : []),
            '',
          ].join('\n'),
        ]),
      ),
    },
  })
  try {
    const local = seed.clone('local').dir
    const artifacts = new Artifacts(memoryRecordTable(), memoryBlobStore())
    artifacts.registerKind({ ...TASK_KIND, content: taskSchema })
    artifacts.registerKind({ ...GIT_TREE_KIND, content: gitTreeSchema })
    artifacts.registerKind({ ...ITEM_KIND, content: itemSchema })
    const file = async (text: string) =>
      (
        await artifacts.putBytes({
          kind: 'file',
          schemaVersion: 1,
          data: Buffer.from(text),
          mediaType: 'text/plain',
          classification: 'local-private',
          producer: { type: 'operator', ref: 'tan' },
        })
      ).id
    const [a, b, c, d] = [await file('a'), await file('b'), await file('c'), await file('d')]
    const repository = (await readStatus(local)).repository
    const records = new Map<string, WorkRecord>()
    const effectless = (id: string, item: string, results: Record<string, string>) =>
      records.set(
        id,
        workRecord(id, { item: { id: item, repository } })
          .dispatch('investigate')
          .observe('investigate')
          .finish('succeeded', { results })
          .build(),
      )
    effectless('work:r1-old', 'r-1', { 'investigate.report': d })
    effectless('work:r1', 'r-1', { 'investigate.report': a, 'investigate.sources': b })
    effectless('work:r2', 'r-2', { 'investigate.report': c })
    records.set('work:m1', mergedWork('work:m1', { item: { id: 'm-1', repository } }))
    const table = { keys: () => records.keys(), get: (k: string) => records.get(k) }
    const work = new WorkService(undefined as never, artifacts, { table } as never)
    const content = (id: string) => (artifacts.get(id) as { envelope: { content: { instructions: string; context?: string[] } } }).envelope.content
    const who = { type: 'human', operatorId: 'tan' } as const
    // The Item's own item@1 Artifact is in every Task's context (itemf-3); these assertions are about the results added.
    const withoutItem = (c: string[] | undefined) => c?.filter((id) => (artifacts.get(id) as { envelope: { kind: string } }).envelope.kind !== 'item')

    // (1), (3): m-1 (a merge) adds nothing and has no line; the Artifact c the caller gave is not added twice.
    const top = content((await work.newTask('x', local, 'origin/dev', who, [c], 't-1')).task)
    assert.deepEqual(withoutItem(top.context), [c])
    assert.match(top.instructions, /^Carry out Item t-1 \(\.system\/items\/t-1\.yaml\):\n/)
    assert.ok(
      top.instructions.endsWith(`\n\nResults of the Items this one comes after:\nItem r-2 (Second report) results: investigate.report: ${c}`),
      top.instructions,
    )

    // The last Work of an Item counts; its results come in the order the record gives.
    const mid = content((await work.newTask('x', local, 'origin/dev', who, [], 'm-2')).task)
    assert.deepEqual(withoutItem(mid.context), [a, b])
    assert.ok(
      mid.instructions.endsWith(
        `\n\nResults of the Items this one comes after:\nItem r-1 (First report) results: investigate.report: ${a}, investigate.sources: ${b}`,
      ),
      mid.instructions,
    )

    // (5): far comes after mid only; r-1 is reached only through mid, so nothing is added.
    {
      const t = content((await work.newTask('x', local, 'origin/dev', who, [], 'f-1')).task)
      assert.doesNotMatch(t.instructions, /Results of the Items/)
      assert.deepEqual(withoutItem(t.context), [])
    }

    // (4): an Item with no after gets the Task it got before.
    {
      const t = content((await work.newTask('x', local, 'origin/dev', who, [], 'o-1')).task)
      assert.doesNotMatch(t.instructions, /Results of the Items/)
      assert.deepEqual(withoutItem(t.context), [])
    }

    // (2): with the gate skipped (`force`), a not-done after-Item adds nothing; the done one still does.
    const forced = content((await work.newTask('x', local, 'origin/dev', who, [], 'l-1')).task)
    assert.deepEqual(withoutItem(forced.context), [a, b])
    assert.doesNotMatch(forced.instructions, /Item n-1 \(/)
  } finally {
    seed.cleanup()
  }
})
