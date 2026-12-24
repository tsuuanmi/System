/** A repair Work goes to the Account that wrote the change, with the record of its pull request. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Worker, WorkerRequest, WorkerResult } from '../src/index.ts'
import type { WorkRecord } from '../src/record.ts'
import { change, ctx, finished, gitHost, home, next, publication, repo, report, seen, soon, start, submit, taskObject, until, wakeLane, work } from './support/controller.ts'

type Tier = 'economy' | 'frontier' | 'standard'

/** A Host that publishes, with the Account that writes and another one: a tier says where a Work can go. */
async function accounts(t: TestContext) {
  await gitHost(t)
  /** An Attempt whose Task says HOLD runs until its Work is released. */
  const holds = new Map<string, () => void>()
  /** What an Attempt ends with instead of doing its Task. */
  const answers: { ends?: ((request: WorkerRequest, ref: string) => WorkerResult | undefined) | undefined; proof: string } = { proof: 'proved by' }
  const port = (ref: string, concurrency: number, tiers: string[], over: Partial<Worker> = {}) => work.registerWorker({
    ref, runtime: 'fake', concurrency, capabilities: ['develop.implement', 'review.finding', ...tiers], ...over,
    run: async request => {
      seen.worker.push(request)
      const end = answers.ends?.(request, ref)
      if (end) return end
      if (request.instructions.includes('HOLD')) await new Promise<void>(done => { holds.set(request.work, done); request.signal.addEventListener('abort', () => done(), { once: true }) })
      if (request.signal.aborted) return { status: 'cancelled' }
      if (request.produces === 'text') return { status: 'succeeded', text: `Finding in ${request.work}: line 3 is wrong.`, model: 'm' }
      return { status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, criteria: [{ id: 'add-file', status: 'met', evidence: `${answers.proof} ${request.work}` }] } }
    },
  })
  // Only the writer offers `economy` and only the other `frontier`.
  const writer = (concurrency = 1, over: Partial<Worker> = {}) => port('writer/1', concurrency, ['tier.economy', 'tier.standard'], over)
  const other = () => port('other/1', 4, ['tier.frontier', 'tier.standard'])
  const restart = async (mounted = true, slots = 8) => {
    await ctx.fiber.dispose()
    await start(slots, [], true, 4, 'none/1', ['other'], mounted)
  }
  await restart()
  t.after(async () => { for (const release of holds.values()) release(); await ctx.fiber.dispose(); await start() })
  const add = async (goal: string, tier?: Tier) => (await submit({ task: taskObject(`${goal} ${next()}`), ...(tier ? { tier } : {}) })).work
  const repair = async (of: string, goal = 'Repair', tier?: Tier) => (await work.submit({ workflow: 'development', repository: repo, task: { ...taskObject(`${goal} ${next()}`), repairs: of }, ...(tier ? { tier } : {}) })).work
  const review = async (of: string, title: string) => (await work.submit({ workflow: 'review', task: { title, reviews: of } })).work
  /** As many Works on a pull request of their own, written at the same time by an Account with room for them. */
  const written = async (count: number, tier: Tier = 'economy'): Promise<string[]> => {
    const remove = writer(4)
    const ids: string[] = []
    while (ids.length < count) ids.push(await add('Write', tier))
    for (const id of ids) await publication(id)
    remove()
    return ids
  }
  const by = (id: string) => work.show(id)!.steps[0]!.attempts.map(attempt => attempt.worker)
  /** Whom the step went to, once it was given to as many. */
  const wentTo = async (id: string, count = 1) => { await soon(() => by(id).length >= count); return by(id) }
  const runs = async (id: string) => assert.ok(await soon(() => holds.has(id)), work.show(id)!.waiting)
  const says = async (id: string, said: RegExp) => {
    await soon(() => said.test(work.show(id)!.waiting ?? '') || by(id).length > 0)
    assert.deepEqual(by(id), [], 'it is given to nobody')
    assert.match(work.show(id)!.waiting ?? '', said)
  }
  const request = (id: string) => seen.worker.findLast(one => one.work === id)!
  const table = () => ctx.storageDomain.get('system_work')!.table('work')
  return { answers, writer, other, restart, release: (id: string) => holds.get(id)!(), add, repair, review, written, by, wentTo, runs, says, request, table }
}

test('a repair waits for the Account that wrote the change, takes a freed place first, and carries the record of its pull request', { timeout: 300_000 }, async t => {
  const { answers, writer, other, release, add, repair, review, written, by, runs, says, request, table } = await accounts(t)
  other()
  const [pull, lone] = await written(2) as [string, string]
  writer()

  // Full: the repair waits though another Worker is idle, and a freed place is its own before that of an earlier Work.
  const old = await review(pull, 'Of the head before')
  await finished(old)
  const second = await add('HOLD', 'economy')
  await runs(second)
  const earlier = await add('HOLD', 'economy')
  const before = await repair(pull)
  await says(before, /^an Account: writer\/1 runs 1 of 1 Attempts, and wrote the change$/)
  release(second)
  await publication(before)
  assert.deepEqual(by(before), ['writer/1'])
  await runs(earlier)
  const begun = (id: string) => (table().get(id) as WorkRecord).events.find(event => event.type === 'dispatched')!.at
  assert.ok(begun(before) < begun(earlier), 'the repair took the freed place before the earlier Work')
  release(earlier)
  assert.ok(request(before).record!.reviews.includes(`Finding in ${old}`))

  // The record: the Task and report of each Work on the pull request, and the reviews of its head alone.
  const value = 'a made-up login value of a test'
  const line = 'a long line of a review\n'
  answers.ends = one => {
    if (one.produces !== 'text') return undefined
    if (one.instructions.includes('Fails')) return { status: 'failed', reason: 'no text' }
    if (one.instructions.includes('Leaks')) return { status: 'succeeded', text: `It printed ${value.replace(' login ', '\nlogin ')}.` }
    return one.instructions.includes('Long') ? { status: 'succeeded', text: `It starts here.\n${line.repeat(8_000)}` } : undefined
  }
  const failed = await review(before, 'Fails')
  const reviews = [await review(pull, 'One'), await review(before, 'Two')]
  for (const id of [failed, ...reviews]) await finished(id)
  answers.proof = value
  const told = await publication(await repair(pull))
  answers.proof = 'proved by'
  const { works, reviews: read } = request(told.id).record!
  for (const id of [pull, before]) for (const part of [`Task of Work ${id}, in full:`, `proved by ${id}`]) assert.ok(works.includes(part), `${part}\n${works}`)
  assert.deepEqual(reviews.map(id => read.includes(`Finding in ${id}: line 3 is wrong.`)), [true, true])
  for (const id of [old, failed]) assert.ok(!read.includes(id), 'a review of another head or without a text is left out')
  assert.ok(!works.includes('Finding in'), 'the reviews are apart from the rest')

  // A part that holds a login value is left out and named; a long one is cut and named, and takes nothing from those on either side of it.
  const [leak, short, tall, newest, only] = [await review(pull, 'Leaks'), await review(pull, 'Short'), await review(pull, 'Long'), await review(pull, 'Newest'), await review(lone, 'Leaks alone')]
  for (const id of [leak, short, tall, newest, only]) await finished(id)
  const removeLogin = work.registerWorker({ ref: 'secret/1', runtime: 'fake', capabilities: ['unused'], secrets: async () => [value], run: async () => ({ status: 'failed' }) })
  const [long, unreviewed] = [await repair(pull, line.repeat(8_000)), await repair(lone)]
  await publication(long)
  assert.equal((await publication(unreviewed)).status, 'succeeded')
  assert.equal(request(unreviewed).record!.reviews, '', 'a repair whose only review is left out has none')
  const reread = await review(pull, 'After the report')
  await finished(reread)
  removeLogin()
  const artifact = (await ctx.artifacts.readText((table().get(long) as WorkRecord).events[0].repair!.record!))!.text
  const given = request(long).record!
  for (const text of [artifact, given.works, given.reviews, request(reread).evidence!]) assert.ok(!text.includes('made-up'), 'no other Worker is given the value')
  for (const text of [given.works, request(reread).evidence!]) assert.ok(text.includes(`[The report of Attempt ${told.steps[0]!.attempts[0]!.id} of Work ${told.id} is left out: it holds a credential.]`) && text.includes(`Task of Work ${told.id}, in full:`), text)
  const cut = given.reviews
  assert.ok(Buffer.byteLength(cut) > 100 * 1024 && Buffer.byteLength(cut) < 129 * 1024)
  for (const part of [`[The review of Work ${leak} is left out: it holds a credential.]`, `Finding in ${short}: line 3 is wrong.`, 'It starts here.\na long line', `Finding in ${newest}: line 3 is wrong.`]) assert.ok(cut.includes(part), part)
  assert.deepEqual(cut.match(/^\[.* cut here.*$/gm)?.map(one => one.replace(/\d+ bytes/, 'N bytes')), [`[The review of Work ${tall} is cut here: N bytes were left out.]`])
  const after = await publication(await repair(pull))
  const { works: shortened } = request(after.id).record!
  assert.ok(Buffer.byteLength(shortened) < 129 * 1024)
  assert.ok(shortened.includes(`[The Task of Work ${long} is cut here: `))
  for (const id of [pull, long]) assert.ok(shortened.includes(`proved by ${id}`), 'every report is there')
})

test('while git fails a repair is given to nobody, the Host asks again by its own clock, and after 60 minutes any Worker takes it', { timeout: 300_000 }, async t => {
  const { writer, other, add, repair, written, by, wentTo, says, request, table } = await accounts(t)
  // Written with the tier of the repairs: only then does a repair go on in the session of the change.
  const [pull] = await written(1, 'standard') as [string]
  writer()
  other()
  const [failing, asks] = [join(home, 'merge-base-fails'), join(home, 'merge-base-asks')]
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  writeFileSync(failing, '')
  writeFileSync(join(home, 'bin', 'git'), `#!/bin/sh
case " $* " in *' merge-base '*) if [ -e '${failing}' ]; then echo asked >>'${asks}'; echo 'fatal: a passing failure' >&2; exit 128; fi;; esac
exec ${realGit} "$@"
`, { mode: 0o755 })
  t.after(() => rmSync(join(home, 'bin', 'git'), { force: true }))
  const asked = () => readFileSync(asks, 'utf8').split('\n').length - 1
  const from = Date.now()
  const unsure = await repair(pull)
  await says(unsure, /^the Host to read which Account wrote the change: git merge-base .*fatal: a passing failure$/)
  assert.equal((await finished(await add('Meanwhile', 'frontier'))).status, 'succeeded', 'other Works go on')
  // Nothing but the repair is open now and nobody asks: only the Host's own clock wakes the lane.
  const before = asked()
  assert.ok(await soon(() => asked() > before + 2, 30), `git was asked ${asked() - before} times more in 30 s`)
  const [count, seconds] = [asked(), (Date.now() - from) / 1_000]
  assert.ok(count < 12 + 2 * seconds, `asked ${count} times in ${seconds} s`)
  assert.deepEqual(by(unsure), [])
  rmSync(failing)
  const repaired = await publication(unsure)
  assert.deepEqual(by(unsure), ['writer/1'])
  assert.equal(request(unsure).continues?.commit, work.show(pull)!.candidate!.commit, 'the answer after the failure counts')

  // It is asked for as long as a rest is waited for; then any Worker takes the repair, from the Task and the record.
  writeFileSync(failing, '')
  const spent = await repair(pull)
  await says(spent, /^the Host to read which Account/)
  const now = Date.now
  const clock = t.mock.method(Date, 'now', () => now() + 61 * 60_000)
  assert.equal((await wentTo(spent)).length, 1, `after 61 minutes it still waits for ${work.show(spent)!.waiting}`)
  await publication(spent)
  clock.mock.restore()
  assert.equal(request(spent).continues, undefined)
  assert.ok(request(spent).record!.works.includes('Task of Work'))
  rmSync(failing)

  // A commit that the repository no longer holds is in no head: that is an answer, not a failure.
  await table().put(spent, JSON.parse(JSON.stringify(table().get(spent)).replaceAll(work.show(spent)!.candidate!.commit, '1'.repeat(40))))
  const beyond = await repair(pull)
  await wentTo(beyond)
  await finished(beyond)
  assert.equal(request(beyond).continues?.commit, repaired.candidate!.commit)
})

test('while a review runs the writer keeps a place for a repair of that pull request alone, and a restart leaves its Account full', { timeout: 300_000 }, async t => {
  const { writer, other, restart, release, add, repair, review, written, by, wentTo, runs, says, request, table } = await accounts(t)
  other()
  const [kept, twin, single] = await written(3) as [string, string, string]
  // One place however many reviews there are.
  let removeWriter = writer(3)
  const reading = [await review(kept, 'HOLD one'), await review(kept, 'HOLD two'), await review(twin, 'HOLD three')]
  for (const id of reading) await runs(id)
  const taken = [await add('HOLD', 'economy'), await add('HOLD', 'economy')]
  for (const id of taken) await runs(id)
  const refusedPlace = await add('HOLD', 'economy')
  await says(refusedPlace, /^an Account: writer\/1 runs 2 of 3 Attempts, and keeps its last place for a repair of pull request #\d+$/)
  const last = await repair(kept, 'HOLD')
  await runs(last)
  assert.deepEqual(by(last), ['writer/1'], 'the repair takes the place that is kept')
  release(last)
  await publication(last)
  await says(refusedPlace, /keeps its last place/)
  // The other login changes one pull request, and the reviews of the other one end: nothing is left to keep a place for.
  await publication(await repair(kept, 'Taken over', 'frontier'))
  await says(refusedPlace, /keeps its last place/)
  release(reading[2]!)
  await runs(refusedPlace)
  assert.deepEqual(reading.slice(0, 2).map(id => work.show(id)!.status), ['running', 'running'], 'a review of a pull request that another login changed since keeps no place')
  for (const id of [...taken, refusedPlace, reading[0]!, reading[1]!]) release(id)
  for (const id of [...taken, refusedPlace, ...reading]) await finished(id)
  removeWriter()
  removeWriter = writer(1)
  const watched = await review(single, 'HOLD')
  await runs(watched)
  assert.deepEqual(await wentTo(await add('One place', 'economy')), ['writer/1'], 'a limit of 1 keeps none')
  release(watched)
  await finished(watched)

  // A restart: what ran at the writer's Account is not confirmed stopped, so the Account stays full.
  const running = await add('HOLD', 'economy')
  await runs(running)
  const waits = await repair(single)
  await says(waits, /writer\/1 runs 1 of 1/)
  const asItRan = table().get(running) as WorkRecord
  const pinned = (table().get(waits) as WorkRecord).events[0].repair!.record!
  await restart(false)
  await table().put(running, asItRan)
  // Started once more: a Host lists the Works that have not ended when it starts. The one Slot is taken too, and the Account is still what is named.
  await restart(false, 1)
  let stopped = false
  writer(1, { settle: async () => stopped })
  other()
  work.rowsMounted()
  await says(waits, /^an Account: writer\/1 runs 1 of 1 Attempts; Attempt \S+ of an earlier Host is not confirmed stopped, and wrote the change$/)
  stopped = true
  await publication(waits)
  assert.deepEqual(by(waits), ['writer/1'])
  assert.deepEqual(request(waits).record, JSON.parse((await ctx.artifacts.readText(pinned))!.text))
  assert.ok(request(waits).record!.reviews.includes(`Finding in ${watched}`))
})

// Last, because a rest is read back from the records after a restart.
test('a repair goes to another Account when its writer cannot take it, and to its writer while that is a stand-by or back within the hour', { timeout: 300_000 }, async t => {
  const { answers, writer, other, repair, written, by, wentTo } = await accounts(t)
  other()
  const [quota, signedOut, left, aside, never, twice] = await written(6) as [string, string, string, string, string, string]
  let removeWriter = writer()
  const renew = (over: Partial<Worker> = {}) => { removeWriter(); removeWriter = writer(1, over) }
  for (const [unavailable, of] of [['quota', quota], ['signed-out', signedOut]] as const) {
    answers.ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: unavailable, unavailable } : undefined
    assert.deepEqual(await wentTo(await repair(of), 2), ['writer/1', 'other/1'], `its own Attempt ended ${unavailable}`)
    renew()
  }
  answers.ends = undefined
  removeWriter()
  assert.deepEqual(await wentTo(await repair(left)), ['other/1'], 'no longer registered')
  removeWriter = writer(1, { capabilities: ['tier.standard'], standby: ['develop.implement'] })
  const back = await repair(aside)
  assert.deepEqual(await wentTo(back), ['writer/1'], 'a writer that is now a stand-by goes on')
  await finished(back)
  renew()

  // Resting is waited for when it ends within the hour, and not when the Account is over its ceiling for longer than that.
  let shift = 0
  const now = Date.now
  t.mock.method(Date, 'now', () => now() + shift)
  answers.ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : undefined
  const spent = await repair(twice)
  await until(() => /^the Worker writer\/1 for step implement, until .*Z, and wrote the change$/.test(work.show(spent)!.waiting ?? ''))
  assert.deepEqual(by(spent), ['writer/1'])
  shift += 11 * 60_000
  wakeLane()
  assert.deepEqual(await wentTo(spent, 3), ['writer/1', 'writer/1', 'other/1'], 'it is asked again when it is back, and a second failure is the last')
  assert.equal((await finished(spent)).status, 'succeeded')
  renew()
  answers.ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded', quota: { observedAt: new Date(Date.now()).toISOString(), windows: { five_hour: { percentUsed: 100, resetsAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString() } } } } : undefined
  const far = await repair(never)
  assert.deepEqual(await wentTo(far, 2), ['writer/1', 'other/1'], 'back after more than an hour')
  await finished(far)
})
