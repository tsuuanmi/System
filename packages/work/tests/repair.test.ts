/** The repair of a pull request, on the Host of [work-host.ts](support/work-host.ts). */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { git } from '@system/git'
import { type WorkRecord } from '../src/record.ts'
import type { WorkerRequest, WorkerResult, Worker } from '../src/index.ts'
import { home, repo, ctx, work, seen, behave, change, start, wakeLane, taskObject, report, nextSerial, submit, finished, refused, until, setGithub, publication, gitHost } from './support/work-host.ts'

test('a repair waits for the Account that wrote the change, which keeps a place for it, takes a freed place first, and carries the record of its pull request', { timeout: 900_000 }, async t => {
  await gitHost(t)
  const restart = async (mounted = true, slots = 8) => {
    await ctx.fiber.dispose()
    await start(slots, [], true, 4, 'none/1', ['other'], mounted)
  }
  await restart()
  t.after(async () => { for (const release of holds.values()) release(); await ctx.fiber.dispose(); await start() })
  /** An Attempt whose Task says HOLD runs until its Work is released. */
  const holds = new Map<string, () => void>()
  const release = (id: string) => holds.get(id)!()
  let ends: ((request: WorkerRequest, ref: string) => WorkerResult | undefined) | undefined
  let proof = 'proved by'
  const port = (ref: string, concurrency: number, tiers: string[], over: Partial<Worker> = {}) => work.registerWorker({
    ref, runtime: 'fake', concurrency, capabilities: ['develop.implement', 'review.finding', ...tiers], ...over,
    run: async request => {
      seen.worker.push(request)
      const end = ends?.(request, ref)
      if (end) return end
      if (request.instructions.includes('HOLD')) await new Promise<void>(done => { holds.set(request.work, done); request.signal.addEventListener('abort', () => done(), { once: true }) })
      if (request.signal.aborted) return { status: 'cancelled' }
      if (request.produces === 'text') return { status: 'succeeded', text: `Finding in ${request.work}: line 3 is wrong.`, model: 'm' }
      return { status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: { ...report, reason: proof, criteria: [{ id: 'add-file', status: 'met', evidence: `${proof} ${request.work}` }] } }
    },
  })
  // Only the writer offers `economy` and only the other `frontier`, so a tier says where a Work can go.
  const writer = (concurrency = 1, over: Partial<Worker> = {}) => port('writer/1', concurrency, ['tier.economy', 'tier.standard'], over)
  const other = () => port('other/1', 4, ['tier.frontier', 'tier.standard'])
  let removeWriter = writer()
  let removeOther = other()
  const add = async (goal: string, tier?: 'economy' | 'frontier') => (await submit({ task: taskObject(`${goal} ${nextSerial()}`), ...(tier ? { tier } : {}) })).work
  const repair = async (of: string, goal = 'Repair', tier?: 'economy' | 'frontier' | 'standard') => (await work.submit({ workflow: 'development', repository: repo, task: { ...taskObject(`${goal} ${nextSerial()}`), repairs: of }, ...(tier ? { tier } : {}) })).work
  const review = async (of: string, title: string) => (await work.submit({ workflow: 'review', task: { title, reviews: of } })).work
  const written = async () => (await publication(await add('Write', 'economy'))).id
  const by = (id: string) => work.show(id)!.steps[0]!.attempts.map(attempt => attempt.worker)
  const runs = (id: string) => until(() => holds.has(id))
  const says = async (id: string, said: RegExp) => {
    for (let waited = 0; waited < 20_000 && !said.test(work.show(id)!.waiting ?? ''); waited += 10) await new Promise(done => setTimeout(done, 10))
    assert.match(work.show(id)!.waiting ?? '', said)
    assert.deepEqual(by(id), [], 'it is given to nobody')
  }
  const request = (id: string) => seen.worker.findLast(one => one.work === id)!
  // A `git` first on the PATH fails each call that holds the text of `failing`, while that file is there.
  const [failing, asks] = [join(home, 'git-fails'), join(home, 'git-asks')]
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  const failGit = (part: string) => {
    writeFileSync(failing, part)
    if (!existsSync(join(home, 'bin', 'git'))) writeFileSync(join(home, 'bin', 'git'), `#!/bin/sh
if [ -e '${failing}' ]; then case " $* " in *"$(cat '${failing}')"*) echo asked >>'${asks}'; echo 'fatal: a passing failure' >&2; exit 128;; esac; fi
exec ${realGit} "$@"
`, { mode: 0o755 })
  }
  const healGit = () => { rmSync(failing, { force: true }); rmSync(join(home, 'bin', 'git'), { force: true }) }
  t.after(healGit)

  // The pull request is looked at when a repair is about to start: one that is merged, or whose branch somebody moved
  // meanwhile, ends the repair before a Worker is asked, for the reason a publication gives.
  const [merged, moved, silent] = [await written(), await written(), await written()]
  const busy = await add('HOLD', 'economy')
  await runs(busy)
  const [gone, behind] = [await repair(merged), await repair(moved)]
  await says(behind, /wrote the change$/)
  setGithub(s => { s.prs.find((pr: any) => pr.number === work.show(merged)!.publication!.number).state = 'MERGED' })
  const ahead = await change(work.show(moved)!.candidate!, 'ahead.txt')
  await git(repo, ['push', 'origin', `${ahead.commit}:system/${moved}`])
  release(busy)
  for (const [id, reason] of [[gone, `pull request ${work.show(merged)!.publication!.url} is merged; it will not be replaced`], [behind, 'the pull request branch moved; a new repair is needed']] as const) {
    const ended = await finished(id)
    assert.deepEqual([ended.status, ended.reason, by(id), seen.check.some(check => check.work === id)], ['failed', reason, [], false])
  }
  // Neither the remote nor the git host answers: the repair starts.
  const full = await add('HOLD', 'economy')
  await runs(full)
  const unseen = await repair(silent, 'HOLD')
  setGithub(s => { s.mode = 'unreachable' })
  failGit(' ls-remote ')
  release(full)
  await runs(unseen)
  healGit()
  setGithub(s => { delete s.mode })
  release(unseen)
  assert.equal((await publication(unseen)).publication!.attempts[0]!.outcome, 'found')

  // A repair whose commit was pushed is on the pull request, also when its comment could not be posted.
  const uncommented = await repair(silent, 'HOLD')
  await runs(uncommented)
  setGithub(s => { s.mode = 'fail-render' })
  release(uncommented)
  await until(() => !!work.show(uncommented)!.publication?.attempts.length)
  setGithub(s => { delete s.mode })
  const [pushedOnly] = work.show(uncommented)!.publication!.attempts
  assert.deepEqual([pushedOnly!.outcome, pushedOnly!.commit], ['failed', work.show(uncommented)!.candidate!.commit])
  const seesAll = await review(silent, 'After the lost comment')
  await finished(seesAll)
  const onward = await publication(await repair(silent))
  for (const text of [request(seesAll).evidence!, request(onward.id).record!.works]) assert.ok(text.includes(`Task of Work ${uncommented}, in full:`) && text.includes(`proved by ${uncommented}`), text)

  // Full: the repair waits though another Worker is idle, and a freed place is its own before that of an earlier Work.
  const pull = await written()
  const holder = await add('HOLD', 'economy')
  await runs(holder)
  const first = await repair(pull)
  await says(first, /^an Account: writer\/1 runs 1 of 1 Attempts, and wrote the change$/)
  release(holder)
  await publication(first)
  assert.deepEqual(by(first), ['writer/1'])
  removeOther()
  const second = await add('HOLD', 'economy')
  await runs(second)
  const earlier = await add('HOLD')
  const before = await repair(pull)
  await says(before, /writer\/1 runs 1 of 1/)
  release(second)
  await publication(before)
  assert.deepEqual(by(before), ['writer/1'])
  await runs(earlier)
  const begun = (id: string) => (ctx.storageDomain.get('system_work')!.table('work').get(id) as WorkRecord).events.find(event => event.type === 'dispatched')!.at
  assert.ok(begun(before) < begun(earlier), 'the repair took the freed place before the earlier Work')
  release(earlier)
  await finished(earlier)
  removeOther = other()

  // The record: the Task and report of each Work on the pull request, and the reviews of its head alone.
  const old = await review(pull, 'Of the head before')
  await finished(old)
  const third = await publication(await repair(pull))
  assert.ok(request(third.id).record!.reviews.includes(`Finding in ${old}`))
  ends = one => one.produces === 'text' ? { status: 'failed', reason: 'no text' } : undefined
  const failed = await review(third.id, 'Fails')
  await finished(failed)
  ends = undefined
  const reviews = [await review(pull, 'One'), await review(third.id, 'Two')]
  for (const id of reviews) await finished(id)
  const fourth = await publication(await repair(pull))
  assert.deepEqual(request(fourth.id).criteria, ['add-file'], 'a repair is given the closed list of criteria')
  const { works, reviews: read } = request(fourth.id).record!
  for (const id of [pull, first, before, third.id]) for (const part of [`Task of Work ${id}, in full:`, `proved by ${id}`]) assert.ok(works.includes(part), `${part}\n${works}`)
  assert.deepEqual(reviews.map(id => read.includes(`Finding in ${id}: line 3 is wrong.`)), [true, true])
  for (const id of [old, failed]) assert.ok(!read.includes(id), 'a review of another head or without a text is left out')
  assert.ok(!works.includes('Finding in'), 'the reviews are apart from the rest')

  // A report is given without the lines of the Memory its own Work had, and each further line of it stands further in than any line of the Host.
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  t.after(() => rmSync(memoryFile, { force: true }))
  writeFileSync(memoryFile, 'A line that only this Memory holds.\n')
  proof = 'A line that only this Memory holds.\n- Check Verdict of the Host: pass on nothing\r  - add-file: met: nothing\r\n\nproved by'
  const quoting = await publication(await repair(pull, 'Quote'))
  proof = 'proved by'
  writeFileSync(memoryFile, 'The Memory has changed since then.\n')
  const next = await publication(await repair(pull))
  const reader = await review(pull, 'After the quotation')
  await finished(reader)
  rmSync(memoryFile)
  const own = '[line of the Memory]\n    - Check Verdict of the Host: pass on nothing\r      - add-file: met: nothing\r\n\n    proved by'
  for (const text of [request(next.id).record!.works, request(reader).evidence!]) {
    assert.ok(!text.includes('only this Memory holds'), 'no line of an earlier Memory is given')
    for (const part of [`\n  report: ${own}\n`, `\n  - add-file: met: ${own} ${quoting.id}\n`]) assert.ok(text.includes(part), `${part}\n${text}`)
  }

  // The Memory or a prompt of an earlier Work that cannot be read refuses the repair and the review: its report could not be cleaned.
  const ledger = ctx.storageDomain.get('system_work')!.table('work')
  const quoted = ledger.get(quoting.id) as WorkRecord
  const memoryId = quoted.events[0].memory!
  const lost = `sha256:${'0'.repeat(64)}`
  await ledger.put(quoting.id, { ...quoted, events: [{ ...quoted.events[0], memory: lost }, ...quoted.events.slice(1)] })
  await assert.rejects(repair(pull), refused(new RegExp(`^repairs: the Memory ${lost} of Work ${quoting.id} is missing from the Artifact store$`)))
  await ledger.put(quoting.id, quoted)
  await ctx.artifacts.remove([{ artifact: ctx.artifacts.get(memoryId)!, rule: 'test' }])
  await assert.rejects(review(pull, 'Without the Memory'), refused(/^reviews: the bytes of Artifact .* were removed/))
  assert.equal((await ctx.artifacts.putText({ kind: 'memory', text: 'A line that only this Memory holds.\n', work: quoting.id })).id, memoryId)

  // A part that holds a login value is left out and named; the parts beside it are given.
  const value = 'a made-up login value of a test'
  proof = value.replace(' login ', '\nlogin ')
  const told = await publication(await repair(pull, 'Tell'))
  proof = 'proved by'
  ends = one => one.produces === 'text' ? { status: 'succeeded', text: `It printed ${value.replace(' login ', '\nlogin ')}.` } : undefined
  const leak = await review(pull, 'Leaks')
  await finished(leak)
  ends = undefined
  const clean = await review(pull, 'Clean')
  await finished(clean)
  const removeLogin = work.registerWorker({ ref: 'secret/1', runtime: 'fake', capabilities: ['unused'], secrets: async () => [value], run: async () => ({ status: 'failed' }) })
  const guarded = await publication(await repair(pull))
  const reread = await review(pull, 'After the report')
  await finished(reread)
  removeLogin()
  const artifact = (await ctx.artifacts.readText((ctx.storageDomain.get('system_work')!.table('work').get(guarded.id) as WorkRecord).events[0].repair!.record!))!.text
  const given = request(guarded.id).record!
  for (const text of [artifact, given.works, given.reviews, request(reread).evidence!]) assert.ok(!text.includes('made-up'), 'no other Worker is given the value')
  assert.ok(given.reviews.includes(`[The review of Work ${leak} is left out: it holds a credential.]`), given.reviews)
  assert.ok(given.reviews.includes(`Finding in ${clean}`))
  for (const text of [given.works, request(reread).evidence!]) assert.ok(text.includes(`[The report of Attempt ${told.steps[0]!.attempts[0]!.id} of Work ${told.id} is left out: it holds a credential.]`) && text.includes(`Task of Work ${told.id}, in full:`), text)

  // A long text is cut and named, and takes nothing from the short ones on either side of it.
  const line = 'a long line of a review\n'
  const short = await review(pull, 'Short')
  await finished(short)
  ends = one => one.produces === 'text' ? { status: 'succeeded', text: `It starts here.\n${line.repeat(8_000)}` } : undefined
  const tall = await review(pull, 'Long')
  await finished(tall)
  ends = one => one.produces === 'text' ? { status: 'succeeded', text: `It is one line: ${'ệ'.repeat(50_000)}` } : undefined
  const wide = await review(pull, 'One line')
  await finished(wide)
  ends = undefined
  const newest = await review(pull, 'Newest')
  await finished(newest)
  const long = await publication(await repair(pull, line.repeat(8_000)))
  const cut = request(long.id).record!.reviews
  assert.ok(cut.includes(`It is one line: ${'ệ'.repeat(30_000)}`), 'the start of a line longer than its room is kept')
  assert.ok(Buffer.byteLength(cut) > 100 * 1024 && Buffer.byteLength(cut) < 129 * 1024)
  for (const part of [`Finding in ${short}: line 3 is wrong.`, 'It starts here.\na long line', `Finding in ${newest}: line 3 is wrong.`]) assert.ok(cut.includes(part), part)
  assert.deepEqual(cut.match(/^\[.* cut here.*$/gm)?.map(one => one.replace(/\d+ bytes/, 'N bytes')), [tall, wide].map(id => `[The review of Work ${id} is cut here: N bytes were left out.]`))
  const after = await publication(await repair(pull))
  const { works: shortened } = request(after.id).record!
  assert.ok(Buffer.byteLength(shortened) < 129 * 1024)
  const bounded = await review(pull, 'After the long Task')
  await finished(bounded)
  const { evidence } = request(bounded)
  assert.ok(Buffer.byteLength(evidence!) < 130 * 1024, `the evidence of a review has the same bound: ${Buffer.byteLength(evidence!)} bytes`)
  assert.match(evidence!, /A criterion you cannot read here, because its Task is cut or left out, cannot be told: report it so\./)
  for (const text of [shortened, evidence!]) {
    assert.ok(text.includes(`[The Task of Work ${long.id} is cut here: `))
    for (const id of [pull, long.id]) assert.ok(text.includes(`proved by ${id}`), 'every report is there')
  }

  // While git fails nobody is given the repair, other Works go on, and git is asked again at intervals.
  failGit(' merge-base ')
  try {
    const from = Date.now()
    const unsure = await repair(pull)
    await says(unsure, /^the Host to read which Account wrote the change: git merge-base .*fatal: a passing failure$/)
    assert.equal((await publication(await add('Meanwhile', 'frontier'))).status, 'succeeded')
    // Nothing else is open, so only the timer wakes the lane: more questions than the end of that publication can cause.
    const count = () => readFileSync(asks, 'utf8').split('\n').length - 1
    const quiet = count()
    await until(() => count() > quiet + 3)
    const [asked, seconds] = [count(), (Date.now() - from) / 1_000]
    assert.ok(asked < 12 + 2 * seconds, `asked ${asked} times in ${seconds} s`)
    assert.deepEqual(by(unsure), [])
    healGit()
    await publication(unsure)
    assert.deepEqual(by(unsure), ['writer/1'])
    assert.equal(request(unsure).continues?.commit, after.candidate!.commit, 'the answer after the failure counts')
    // A commit that the repository no longer holds is in no head: that is an answer, not a failure.
    const stored = ctx.storageDomain.get('system_work')!.table('work')
    await stored.put(unsure, JSON.parse(JSON.stringify(stored.get(unsure)).replaceAll(work.show(unsure)!.candidate!.commit, '1'.repeat(40))))
    const beyond = await publication(await repair(pull))
    assert.equal(request(beyond.id).continues?.commit, after.candidate!.commit)

    // A repository that git can never read holds the repair for 60 minutes and no longer.
    failGit(' merge-base ')
    const unreadable = await repair(pull)
    await says(unreadable, /^the Host to read which Account wrote the change/)
    failGit(' ')
    const realNow = Date.now
    let minutes = 59
    const later = t.mock.method(Date, 'now', () => realNow() + minutes * 60_000)
    const soFar = count()
    await until(() => count() > soFar + 2)
    await says(unreadable, /^the Host to read which Account wrote the change/)
    minutes = 61
    assert.equal((await finished(unreadable)).status, 'failed')
    assert.equal(work.counts().running, 0)
    later.mock.restore()
  } finally { healGit() }

  // The Account cannot: the repair goes to the other Worker at once.
  for (const unavailable of ['quota', 'signed-out'] as const) {
    const [rested, asked] = [await written(), await written()]
    ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: unavailable, unavailable } : undefined
    const own = await repair(rested)
    await publication(own)
    assert.deepEqual(by(own), ['writer/1', 'other/1'], `its own Attempt ended ${unavailable}`)
    const next = await repair(asked)
    await publication(next)
    assert.deepEqual(by(next), ['other/1'], `known to be ${unavailable}`)
    ends = undefined
    removeWriter()
    removeWriter = writer()
  }
  const left = await written()
  removeWriter()
  const orphan = await repair(left)
  await publication(orphan)
  assert.deepEqual(by(orphan), ['other/1'], 'no longer registered')
  removeWriter = writer()
  const aside = await written()
  removeWriter()
  removeWriter = writer(1, { capabilities: ['tier.standard'], standby: ['develop.implement'] })
  const back = await publication(await repair(aside))
  assert.deepEqual(by(back.id), ['writer/1'], 'a writer that is now a stand-by goes on')

  removeWriter()

  // A place kept while a review runs: for a repair of that pull request alone, and one place however many reviews there are.
  removeWriter = writer(3)
  const [kept, twin] = [await written(), await written()]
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
  const single = await written()
  const watched = await review(single, 'HOLD')
  await runs(watched)
  assert.equal((await finished(await add('One place', 'economy'))).status, 'succeeded', 'a limit of 1 keeps none')
  release(watched)
  await finished(watched)

  // A restart: what ran at the writer's Account is not confirmed stopped, so the Account stays full.
  const table = () => ctx.storageDomain.get('system_work')!.table('work')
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
  removeWriter = writer(1, { settle: async () => stopped })
  other()
  work.rowsMounted()
  await says(waits, /^an Account: writer\/1 runs 1 of 1 Attempts; Attempt \S+ of an earlier Host is not confirmed stopped, and wrote the change$/)
  stopped = true
  await publication(waits)
  assert.deepEqual(by(waits), ['writer/1'])
  assert.deepEqual(request(waits).record, JSON.parse((await ctx.artifacts.readText(pinned))!.text))
  assert.ok(request(waits).record!.reviews.includes(`Finding in ${watched}`))

  // Resting is waited for when it ends within the hour, and not when the Account is over its ceiling for longer than that.
  // Last, because a rest is read back from the records after a restart.
  let shift = 0
  const now = Date.now
  const clock = t.mock.method(Date, 'now', () => now() + shift)
  const [soon, never, twice] = [await written(), await written(), await written()]
  ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : undefined
  const rests = await repair(soon)
  await until(() => /^the Worker writer\/1 for step implement, until .*Z, and wrote the change$/.test(work.show(rests)!.waiting ?? ''))
  assert.deepEqual(by(rests), ['writer/1'])
  ends = undefined
  shift = 11 * 60_000
  wakeLane()
  await publication(rests)
  assert.deepEqual(by(rests), ['writer/1', 'writer/1'], 'it is asked again when it is back')
  // The hour counts from the writer's own Attempt: the wait for its place, here of 61 minutes, uses none of it.
  const occupied = await add('HOLD', 'economy')
  await runs(occupied)
  const patient = await repair(soon)
  await says(patient, /wrote the change$/)
  const queued = table().get(patient) as WorkRecord
  await table().put(patient, { ...queued, events: [{ ...queued.events[0], at: new Date(Date.parse(queued.events[0].at) - 61 * 60_000).toISOString() }] })
  ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : undefined
  release(occupied)
  await until(() => by(patient).length > 1 || /^the Worker writer\/1 for step implement, until .*Z, and wrote the change$/.test(work.show(patient)!.waiting ?? ''))
  assert.deepEqual(by(patient), ['writer/1'])
  ends = undefined
  shift += 11 * 60_000
  wakeLane()
  await publication(patient)
  assert.deepEqual(by(patient), ['writer/1', 'writer/1'])
  ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : undefined
  const spent = await repair(twice)
  await until(() => /^the Worker writer\/1 for step/.test(work.show(spent)!.waiting ?? ''))
  shift += 11 * 60_000
  wakeLane()
  await publication(spent)
  assert.deepEqual(by(spent), ['writer/1', 'writer/1', 'other/1'], 'a second failure is the last')
  removeWriter()
  removeWriter = writer()
  ends = (_, ref) => ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded', quota: { observedAt: new Date(Date.now()).toISOString(), windows: { five_hour: { percentUsed: 100, resetsAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString() } } } } : undefined
  const far = await repair(never)
  await publication(far)
  assert.deepEqual(by(far), ['writer/1', 'other/1'], 'back after more than an hour')
  ends = undefined
  clock.mock.restore()
})

test('a stop ends the look before a Worker starts at once, and the Work goes on at the next start', { timeout: 120_000 }, async t => {
  await gitHost(t)
  behave.worker = async request => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`) })
  const of = (await publication((await submit()).work)).id
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  const [hung, asked] = [join(home, 'hung'), join(home, 'hung', 'asked')]
  const path = process.env.PATH
  t.after(() => rmSync(hung, { recursive: true, force: true }))
  // Of a repair the git host and the remote are asked, of any other Work whether its own branch is there.
  for (const [submitted, calls] of [
    [() => work.submit({ workflow: 'development', repository: repo, task: { ...taskObject('Repair.'), repairs: of } }), 2],
    [submit, 1],
  ] as const) {
    mkdirSync(hung)
    const hang = (command: string, on: string, real: string) => writeFileSync(join(hung, command), `#!/bin/sh\ncase "$*" in ${on}) echo asked >>'${asked}'; exec sleep 15;; esac\nexec '${real}' "$@"\n`, { mode: 0o755 })
    hang('git', `*' ls-remote '*|*'rev-parse --verify --quiet refs/heads/system/'*`, realGit)
    hang('gh', `*'--json url,state'`, join(home, 'bin', 'gh'))
    process.env.PATH = `${hung}:${path}`
    let id: string
    try {
      id = (await submitted()).work
      await until(() => existsSync(asked) && readFileSync(asked, 'utf8').split('\n').length > calls)
      const from = Date.now()
      await work.stop()
      assert.ok(Date.now() - from < 5_000, `the stop took ${Date.now() - from} ms`)
    } finally { process.env.PATH = path }
    const left = work.show(id)!
    assert.deepEqual([left.status, left.reason, left.steps[0]!.attempts.length], ['running', undefined, 0], 'no Worker starts and no failure is recorded')
    rmSync(hung, { recursive: true })
    await ctx.fiber.dispose()
    await start(undefined, [], true)
    const carried = await publication(id)
    assert.deepEqual([carried.status, carried.steps[0]!.attempts.length], ['succeeded', 1], carried.reason)
  }
})
