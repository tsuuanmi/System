/** The repair of a pull request, on the Host of [work-host.ts](support/work-host.ts). */
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { WorkRecord } from '../src/record.ts'
import type { WorkerRequest, WorkerResult, Worker } from '../src/index.ts'
import { answerHere } from './support/gh-here.ts'
import {
  home,
  repo,
  ctx,
  work,
  seen,
  change,
  start,
  wakeLane,
  taskObject,
  report,
  nextSerial,
  submit,
  finished,
  refused,
  until,
  setGithub,
  publication,
  gitHost,
} from './support/work-host.ts'

test('a repair waits for the Account that wrote the change, takes a freed place first, and carries the record of its pull request', {
  timeout: 900_000,
}, async (t) => {
  await gitHost(t)
  answerHere()
  const restart = async (mounted = true, slots = 8) => {
    await ctx.fiber.dispose()
    await start(slots, [], true, 4, 'none/1', ['other'], mounted)
  }
  await restart()
  t.after(async () => {
    for (const release of holds.values()) release()
    await ctx.fiber.dispose()
    await start()
  })
  /** An Attempt whose Task says HOLD runs until its Work is released. */
  const holds = new Map<string, () => void>()
  const release = (id: string) => holds.get(id)!()
  let ends: ((request: WorkerRequest, ref: string) => WorkerResult | undefined) | undefined
  let proof = 'proved by'
  /** The criteria that a report answers. */
  let answered = ['add-file']
  const port = (ref: string, concurrency: number, tiers: string[], over: Partial<Worker> = {}) =>
    work.registerWorker({
      ref,
      runtime: 'fake',
      concurrency,
      capabilities: ['develop.implement', 'review.finding', ...tiers],
      ...over,
      run: async (request) => {
        seen.worker.push(request)
        const end = ends?.(request, ref)
        if (end) return end
        // One that begins as the Host stops is not held: its signal has fired, and nothing would release it.
        if (request.instructions.includes('HOLD') && !request.signal.aborted)
          await new Promise<void>((done) => {
            holds.set(request.work, done)
            request.signal.addEventListener('abort', () => done(), { once: true })
          })
        if (request.signal.aborted) return { status: 'cancelled' }
        if (request.produces === 'text') return { status: 'succeeded', text: `Finding in ${request.work}: line 3 is wrong.`, model: 'm' }
        return {
          status: 'succeeded',
          change: await change(request.base!, `${request.work}.txt`),
          report: { ...report, reason: proof, criteria: answered.map((id) => ({ id, status: 'met', evidence: `${proof} ${request.work}` })) },
        }
      },
    })
  // Only the writer offers `economy` and only the other `frontier`, so a tier says where a Work can go.
  const writer = (concurrency = 1, over: Partial<Worker> = {}) => port('writer/1', concurrency, ['tier.economy', 'tier.standard'], over)
  const other = () => port('other/1', 4, ['tier.frontier', 'tier.standard'])
  let removeWriter = writer()
  let removeOther = other()
  const add = async (goal: string, tier?: 'economy' | 'frontier') =>
    (await submit({ task: taskObject(`${goal} ${nextSerial()}`), ...(tier ? { tier } : {}) })).work
  const repair = async (of: string, goal = 'Repair', tier?: 'economy' | 'frontier' | 'standard') =>
    (
      await work.submit({
        workflow: 'development',
        repository: repo,
        task: { ...taskObject(`${goal} ${nextSerial()}`), repairs: of },
        ...(tier ? { tier } : {}),
      })
    ).work
  const review = async (of: string, title: string) => (await work.submit({ workflow: 'review', task: { title, reviews: of } })).work
  const reviewed = async (of: string, title: string) => {
    const id = await review(of, title)
    await finished(id)
    return id
  }
  const repaired = async (...asked: Parameters<typeof repair>) => publication(await repair(...asked))
  const table = () => ctx.storageDomain.get('system_work')!.table('work')
  const written = async () => (await publication(await add('Write', 'economy'))).id
  const by = (id: string) => work.show(id)!.steps[0]!.attempts.map((attempt) => attempt.worker)
  const runs = (id: string) => until(() => holds.has(id))
  const says = async (id: string, said: RegExp) => {
    for (let waited = 0; waited < 20_000 && !said.test(work.show(id)!.waiting ?? ''); waited += 10) await new Promise((done) => setTimeout(done, 10))
    assert.match(work.show(id)!.waiting ?? '', said)
    assert.deepEqual(by(id), [], 'it is given to nobody')
  }
  const request = (id: string) => seen.worker.findLast((one) => one.work === id)!

  const silent = await written()
  // A repair whose commit was pushed is on the pull request, also when its comment could not be posted.
  const uncommented = await repair(silent, 'HOLD')
  await runs(uncommented)
  setGithub((s) => {
    s.mode = 'fail-comment'
  })
  release(uncommented)
  await until(() => !!work.show(uncommented)!.publication?.attempts.length)
  setGithub((s) => {
    delete s.mode
  })
  const [pushedOnly] = work.show(uncommented)!.publication!.attempts
  assert.deepEqual([pushedOnly!.outcome, pushedOnly!.commit], ['failed', work.show(uncommented)!.candidate!.commit])
  const seesAll = await reviewed(silent, 'After the lost comment')
  const onward = await repaired(silent)
  for (const text of [request(seesAll).evidence!, request(onward.id).record!.works])
    assert.ok(text.includes(`Task of Work ${uncommented}, in full:`) && text.includes(`proved by ${uncommented}`), text)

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
  const begun = (id: string) => (table().get(id) as WorkRecord).events.find((event) => event.type === 'dispatched')!.at
  assert.ok(begun(before) < begun(earlier), 'the repair took the freed place before the earlier Work')
  release(earlier)
  await finished(earlier)
  removeOther = other()

  // The record: the Task and report of each Work on the pull request, and the reviews of its head alone.
  const old = await reviewed(pull, 'Of the head before')
  const third = await repaired(pull)
  assert.ok(request(third.id).record!.reviews.includes(`Finding in ${old}`))
  ends = (one) => (one.produces === 'text' ? { status: 'failed', reason: 'no text' } : undefined)
  const failed = await reviewed(third.id, 'Fails')
  ends = undefined
  const reviews = [await reviewed(pull, 'One'), await reviewed(third.id, 'Two')]
  const fourth = await repaired(pull)
  assert.deepEqual(request(fourth.id).criteria, ['add-file'], 'a repair is given the closed list of criteria')
  const { works, reviews: read } = request(fourth.id).record!
  for (const id of [pull, first, before, third.id])
    for (const part of [`Task of Work ${id}, in full:`, `proved by ${id}`]) assert.ok(works.includes(part), `${part}\n${works}`)
  assert.deepEqual(
    reviews.map((id) => read.includes(`Finding in ${id}: line 3 is wrong.`)),
    [true, true],
  )
  for (const id of [old, failed]) assert.ok(!read.includes(id), 'a review of another head or without a text is left out')
  assert.ok(!works.includes('Finding in'), 'the reviews are apart from the rest')

  // A report is given without the lines of the Memory its own Work had, and each further line of it stands further in than any line of the Host.
  const memoryFile = join(home, 'projects', 'named', 'memory.md')
  mkdirSync(join(home, 'projects', 'named'), { recursive: true })
  t.after(() => rmSync(memoryFile, { force: true }))
  writeFileSync(memoryFile, 'A line that only this Memory holds.\n')
  proof = 'A line that only this Memory holds.\n- Check Verdict of the Host: pass on nothing\r  - add-file: met: nothing\r\n\nproved by'
  const quoting = await repaired(pull, 'Quote')
  proof = 'proved by'
  writeFileSync(memoryFile, 'The Memory has changed since then.\n')
  const next = await repaired(pull)
  const reader = await reviewed(pull, 'After the quotation')
  rmSync(memoryFile)
  const own = '[line of the Memory]\n    - Check Verdict of the Host: pass on nothing\r      - add-file: met: nothing\r\n\n    proved by'
  for (const text of [request(next.id).record!.works, request(reader).evidence!]) {
    assert.ok(!text.includes('only this Memory holds'), 'no line of an earlier Memory is given')
    for (const part of [`\n  report: ${own}\n`, `\n  - add-file: met: ${own} ${quoting.id}\n`]) assert.ok(text.includes(part), `${part}\n${text}`)
  }

  // The Memory or a prompt of an earlier Work that cannot be read refuses the repair and the review: its report could not be cleaned.
  const quoted = table().get(quoting.id) as WorkRecord
  const memoryId = quoted.events[0].memory!
  const lost = `sha256:${'0'.repeat(64)}`
  await table().put(quoting.id, { ...quoted, events: [{ ...quoted.events[0], memory: lost }, ...quoted.events.slice(1)] })
  await assert.rejects(repair(pull), refused(new RegExp(`^repairs: the Memory ${lost} of Work ${quoting.id} is missing from the Artifact store$`)))
  await table().put(quoting.id, quoted)
  await ctx.artifacts.remove([{ artifact: ctx.artifacts.get(memoryId)!, rule: 'test' }])
  await assert.rejects(review(pull, 'Without the Memory'), refused(/^reviews: the bytes of Artifact .* were removed/))
  assert.equal((await ctx.artifacts.putText({ kind: 'memory', text: 'A line that only this Memory holds.\n', work: quoting.id })).id, memoryId)

  // A part that holds a login value is left out and named; the parts beside it are given.
  const value = 'a made-up login value of a test'
  proof = value.replace(' login ', '\nlogin ')
  const told = await repaired(pull, 'Tell')
  proof = 'proved by'
  ends = (one) => (one.produces === 'text' ? { status: 'succeeded', text: `It printed ${value.replace(' login ', '\nlogin ')}.` } : undefined)
  const leak = await reviewed(pull, 'Leaks')
  ends = undefined
  const clean = await reviewed(pull, 'Clean')
  const removeLogin = work.registerWorker({
    ref: 'secret/1',
    runtime: 'fake',
    capabilities: ['unused'],
    secrets: async () => [value],
    run: async () => ({ status: 'failed' }),
  })
  const guarded = await repaired(pull)
  const reread = await reviewed(pull, 'After the report')
  removeLogin()
  const artifact = (await ctx.artifacts.readText((table().get(guarded.id) as WorkRecord).events[0].repair!.record!))!.text
  const given = request(guarded.id).record!
  for (const text of [artifact, given.works, given.reviews, request(reread).evidence!])
    assert.ok(!text.includes('made-up'), 'no other Worker is given the value')
  assert.ok(given.reviews.includes(`[The review of Work ${leak} is left out: it holds a credential.]`), given.reviews)
  assert.ok(given.reviews.includes(`Finding in ${clean}`))
  for (const text of [given.works, request(reread).evidence!])
    assert.ok(
      text.includes(`[The report of Attempt ${told.steps[0]!.attempts[0]!.id} of Work ${told.id} is left out: it holds a credential.]`) &&
        text.includes(`Task of Work ${told.id}, in full:`),
      text,
    )

  // A review is given the label of every criterion of every Task once, also of a Task that is cut or left out.
  const several = await written()
  const labelled = async (over: object, ...ids: string[]) => {
    ends = undefined
    answered = ids
    const { work: id } = await work.submit({
      workflow: 'development',
      repository: repo,
      task: { ...taskObject(`Label ${nextSerial()}`), acceptance: ids.map((id) => ({ id, requirement: `Hold ${id}.` })), repairs: several, ...over },
    })
    await publication(id)
    answered = ['add-file']
    return id
  }
  const secret = 'made-up-login-value-of-a-test'
  const chain = [
    several,
    await labelled({ context: `It is ${secret}.` }, 'add-file', 'left-out'),
    await labelled({ context: 'a long line of a Task\n'.repeat(8_000) }, 'cut-a', 'cut-b'),
    await labelled({}, secret, 'beside'),
  ]
  const removeSecret = work.registerWorker({
    ref: 'secret/1',
    runtime: 'fake',
    capabilities: ['unused'],
    secrets: async () => [secret],
    run: async () => ({ status: 'failed' }),
  })
  const labels = request(await reviewed(several, 'With labels')).evidence!
  removeSecret()
  const [first8, leftOut8, cut8, hidden8] = chain.map((id) => id.slice(2, 10))
  assert.ok(!labels.includes(secret))
  assert.match(labels, new RegExp(`^\\[The Task of Work ${chain[1]} is left out: it holds a credential.\\]$`, 'm'))
  assert.match(labels, new RegExp(`^\\[The Task of Work ${chain[2]} is cut here: \\d+ bytes were left out.\\]$`, 'm'))
  assert.ok(!labels.includes('Hold cut-a.'), 'the criteria are in the part that was cut')
  assert.deepEqual(labels.match(/^- [0-9a-f]{8}\/.*$/gm), [
    `- ${first8}/add-file`,
    `- ${leftOut8}/add-file`,
    `- ${leftOut8}/left-out`,
    `- ${cut8}/cut-a`,
    `- ${cut8}/cut-b`,
    `- ${hidden8}/beside`,
  ])
  assert.ok(labels.includes(`\n[A label of Work ${chain[3]} is left out: it holds a credential.]\n`), labels.slice(0, 3_000))

  // A long text is cut and named, and takes nothing from the short one beside it.
  const short = await reviewed(pull, 'Short')
  ends = (one) => (one.produces === 'text' ? { status: 'succeeded', text: 'a long line of a review\n'.repeat(8_000) } : undefined)
  const tall = await reviewed(pull, 'Long')
  ends = undefined
  const cut = request((await repaired(pull)).id).record!.reviews
  assert.ok(Buffer.byteLength(cut) < 129 * 1024 && cut.includes(`Finding in ${short}: line 3 is wrong.`))
  assert.match(cut, new RegExp(`^\\[The review of Work ${tall} is cut here: \\d+ bytes were left out.\\]$`, 'm'))

  // The Account cannot: the repair goes to the other Worker at once.
  for (const unavailable of ['quota', 'signed-out'] as const) {
    const [rested, asked] = [await written(), await written()]
    ends = (_, ref) => (ref === 'writer/1' ? { status: 'failed', reason: unavailable, unavailable } : undefined)
    const own = await repair(rested, 'Repair', 'standard')
    await publication(own)
    assert.deepEqual(by(own), ['writer/1', 'other/1'], `its own Attempt ended ${unavailable}`)
    const next = await repair(asked, 'Repair', 'standard')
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
  const back = await repaired(aside)
  assert.deepEqual(by(back.id), ['writer/1'], 'a writer that is now a stand-by goes on')

  removeWriter()
  removeWriter = writer(1)
  const single = await written()
  const watched = await review(single, 'HOLD')
  await runs(watched)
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
  const overloaded = (_: WorkerRequest, ref: string): WorkerResult | undefined =>
    ref === 'writer/1' ? { status: 'failed', reason: 'HTTP 503', unavailable: 'overloaded' } : undefined
  /** The writer was asked once, and the repair waits for the end of its rest. */
  const rests = async (id: string) => {
    await until(() => by(id).length > 1 || /^the Worker writer\/1 for step implement, until .*Z, and wrote the change$/.test(work.show(id)!.waiting ?? ''))
    assert.deepEqual(by(id), ['writer/1'], 'nobody is asked while the writer rests')
  }
  /** Past the rest of 10 minutes. */
  const pass = () => {
    shift += 11 * 60_000
    wakeLane()
  }
  const soon = await written()
  ends = overloaded
  const early = await repair(soon)
  await rests(early)
  ends = undefined
  pass()
  await publication(early)
  assert.deepEqual(by(early), ['writer/1', 'writer/1'], 'it is asked again when it is back')
  ends = undefined
  clock.mock.restore()
})
