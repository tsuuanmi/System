/** A development Work goes on through its review and repairs until a review of its exact commit names no important finding. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { WorkView } from '@system/api'
import { git, resolve } from '@system/git'
import type { Worker, WorkerRequest, WorkerResult } from '../src/index.ts'
import { workflows } from '../src/workflows.ts'
import { change, ctx, finished, gitHost, github, repo, report, setGithub, soon, start, submit, work } from './support/controller.ts'

/** A review with its last line, and the names of its important findings before that. */
const verdictOf = (important: number) => `${Array.from({ length: important }, (_, n) => `**Important ${n + 1}: line ${n + 3} is wrong**\nIt shows in added.txt.\n`).join('\n')}\nMinor: a name.\n\nMerge evidence: important=${important}; tests-weakened=0; always-asked=none`

/** What the Workers answer for one Work: its reviews in turn, clean once none is left; its repairs in turn; the step that runs until the Host stops. */
interface Plan {
  reviews?: (string | Partial<WorkerResult>)[]
  repairs?: ((request: WorkerRequest) => Promise<WorkerResult>)[]
  held?: string | undefined
}

/** Every request of the file: the Works of one test run side by side and are read by its parts. */
const asked: WorkerRequest[] = []

/** A Host that publishes, one Account that writes and two that only read. */
async function rounds(t: TestContext) {
  await gitHost(t, false)
  const plans = new Map<string, Plan>()
  let sending: Promise<string> | undefined
  const send = (plan: Plan = {}): Promise<string> => (sending = submit({ tier: 'economy' }).then(({ work: id }) => { plans.set(id, plan); return id }))
  const register = (ref: string, over: Partial<Worker> = {}) => work.registerWorker({
    ref, runtime: 'fake', capabilities: ['develop.implement', 'review.finding'], settle: async () => true, ...over,
    run: async request => {
      asked.push(request)
      await sending
      const plan = plans.get(request.work)!
      if (plan.held === request.step) {
        plan.held = undefined
        if (!request.signal.aborted) await new Promise<void>(done => request.signal.addEventListener('abort', () => done(), { once: true }))
        return { status: 'cancelled' }
      }
      if (request.produces === 'text') {
        const next = plan.reviews?.shift() ?? verdictOf(0)
        return typeof next === 'string' ? { status: 'succeeded', text: `Read by ${ref}.\n${next}`, model: 'm' } : { status: 'failed', reason: 'no answer', ...next }
      }
      const own = request.step === 'implement' ? undefined : plan.repairs?.shift()
      return own ? own(request) : { status: 'succeeded', change: await change(request.base!, `${request.step}.txt`), report: { ...report, reason: `did ${request.step}` } }
    },
  })
  const readers = new Map<string, () => void>()
  const restart = async () => {
    await ctx.fiber.dispose()
    await start(8, [], true, 4, 'none/1', ['other'], false)
    register('writer/1', { capabilities: ['develop.implement', 'review.finding', 'tier.economy'], concurrency: 3 })
    for (const ref of ['reader/1', 'reader/2']) readers.set(ref, register(ref, { capabilities: ['review.finding'], concurrency: 3 }))
    work.rowsMounted()
  }
  await restart()
  t.after(async () => { await ctx.fiber.dispose(); await start() })
  return { send, register, readers, restart }
}

const steps = (view: WorkView) => view.steps.map(step => [step.id, step.state, step.attempts.map(attempt => attempt.worker ?? 'check')])
const pr = (view: WorkView) => github().prs.find((one: any) => one.number === view.publication!.number)
const lines = (view: WorkView): string[] => pr(view).comments.map((comment: any) => comment.body.split('\n')[0])
const remoteHead = (view: WorkView) => resolve(github().remote, `refs/heads/${view.integration.branch}`)
const requests = (id: string, step: string) => asked.filter(request => request.work === id && request.step === step)
/** The failed tries to publish what a step gave. */
const failedTries = (id: string, step: string) => (work.show(id)!.publication?.attempts ?? []).filter(attempt => attempt.step === step && attempt.outcome === 'failed').length

test('a development Work ends with a clean review, is repaired by its writer, ends failed at the limit, and has an unreadable review asked once more of another Account', { timeout: 300_000 }, async t => {
  const { send } = await rounds(t)
  const clean = await send({ reviews: [`${verdictOf(0)}\nand more`] })
  const repaired = await send({ reviews: [verdictOf(1)] })
  // The second repair shows the finding wrong and changes nothing: the next review decides, and the same commit is not checked again.
  const limit = await send({
    reviews: [verdictOf(1), verdictOf(2), verdictOf(2)],
    repairs: [async request => ({ status: 'succeeded', change: await change(request.base!, 'one.txt'), report }), async request => ({ status: 'succeeded', change: request.base!, report })],
  })
  const unreadable = await send({ reviews: [{ reason: 'out of time' }, 'No line.'] })

  await t.test('clean, with a minor finding and after a review without the fixed line: one pull request, one comment and no repair', async () => {
    const view = await finished(clean)
    assert.equal(view.status, 'succeeded', view.reason)
    const [first, second] = view.steps[2]!.attempts
    assert.deepEqual(steps(view).slice(0, 2), [['implement', 'succeeded', ['writer/1']], ['check', 'succeeded', ['check']]])
    assert.deepEqual([view.steps.length, first!.status, second!.status], [3, 'failed', 'succeeded'])
    assert.deepEqual([first!.worker, second!.worker].sort(), ['reader/1', 'reader/2'], 'the writer reads nothing, and no reader twice')
    assert.equal(github().prs.filter((one: any) => one.headRefName === view.integration.branch).length, 1)
    assert.deepEqual(lines(view), [`Reviewer: ${second!.worker}, model m; review Attempt ${view.id}.review.2; head ${view.candidate!.commit}`])
    assert.ok(pr(view).comments[0].body.includes('Minor: a name.'))
    const [read] = requests(view.id, 'review')
    assert.equal(read!.stepInstructions, (workflows.review!.steps[0] as { instructions: string }).instructions)
    assert.equal(read!.base!.commit, view.candidate!.commit)
    for (const part of [`Head you read: ${view.candidate!.commit}`, 'add-file: Add the file.', 'did implement', `pass on ${view.candidate!.commit}`]) assert.ok(read!.evidence!.includes(part), part)
    await work.publish(view.id)
    assert.equal(lines(view).length, 1, 'nothing is left to publish')
  })

  await t.test('repaired: the writer goes on in its session with the text of the comment, until a clean review of the new head', async () => {
    const view = await finished(repaired)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.deepEqual(steps(view).slice(3), [['repair-1', 'succeeded', ['writer/1']], ['check-1', 'succeeded', ['check']], ['review-1', 'succeeded', [view.steps[5]!.attempts[0]!.worker]]])
    const [repair] = requests(view.id, 'repair-1')
    const written = view.steps[0]!.attempts[0]!
    const first = (await resolve(repo, `${view.candidate!.commit}^`))!
    assert.deepEqual([repair!.continues?.attempt, repair!.continues?.commit, repair!.base!.commit], [written.id, first, first])
    assert.match(repair!.continues!.say!, /^[^\n]*important finding[^\n]*$/)
    assert.ok(repair!.record!.reviews.includes('Important 1: line 3 is wrong') && !repair!.record!.reviews.includes('Reviewer:'))
    assert.ok(repair!.record!.works.includes('did implement'))
    const [again] = requests(view.id, 'review-1')
    assert.ok(again!.instructions.includes(first) && again!.instructions.includes('Important 1: line 3 is wrong'), 'the next review is given the head read last and its findings')
    assert.ok(again!.evidence!.includes('did repair-1'))
    assert.deepEqual(lines(view).map(line => line.replace(/model.*/, '')), [`Reviewer: ${view.steps[2]!.attempts[0]!.worker}, `, `System Host: Work ${view.id}, repair-1`, `Reviewer: ${view.steps[5]!.attempts[0]!.worker}, `])
    assert.ok(pr(view).comments[1].body.includes('did repair-1') && !pr(view).comments[1].body.includes('did implement'))
    assert.equal(await remoteHead(view), view.candidate!.commit)
  })

  await t.test('limit: a third review with an important finding ends the Work failed, all kept, the finding named', async () => {
    const view = await finished(limit)
    assert.equal(view.status, 'failed')
    assert.match(view.reason!, /2 important findings are open .*: line 3 is wrong; line 4 is wrong; .*issuecomment/)
    assert.deepEqual(steps(view).slice(6).map(([id, state, by]) => [id, state, by!.length]), [['repair-2', 'succeeded', 1], ['check-2', 'succeeded', 0], ['review-2', 'succeeded', 1]])
    assert.equal(lines(view).length, 5)
    assert.deepEqual([pr(view).state, await remoteHead(view), view.integration.state], ['OPEN', view.candidate!.commit, 'done'])
  })

  await t.test('unreadable: two reviews that give nothing to act on end the Work, and nothing is posted', async () => {
    const view = await finished(unreadable)
    assert.equal(view.status, 'failed')
    assert.match(view.reason!, /step review failed: .*fixed line/)
    assert.equal(view.steps[2]!.attempts.length, 2)
    assert.deepEqual([pr(view).state, lines(view)], ['OPEN', []])
  })
})

test('a result that did not reach the pull request is published again by the Host itself, in 3 tries, and a branch that somebody else moved is refused', { timeout: 300_000 }, async t => {
  const { send } = await rounds(t)
  // The time of a try is written by the real clock and read by this one, so the 60 s to the next one take 6 s.
  let shift = 54_000
  const now = Date.now
  t.mock.method(Date, 'now', () => now() + shift)
  const id = await send({
    reviews: [verdictOf(1), verdictOf(1)],
    repairs: [
      async request => { setGithub(s => { s.mode = 'unreachable' }); return { status: 'succeeded', change: await change(request.base!, 'away.txt'), report } },
      async request => {
        const human = await change(request.base!, 'human.txt')
        await git(repo, ['push', 'origin', `${human.commit}:refs/heads/system/${request.work}`])
        // Past the time of every further try.
        shift += 10 * 60_000
        return { status: 'succeeded', change: await change(request.base!, 'late.txt'), report }
      },
    ],
  })
  await soon(() => failedTries(id, 'repair-1') > 0 || work.show(id)!.status !== 'running', 120)
  assert.match(work.show(id)!.waiting ?? '', /Z, to publish again what step repair-1 gave: could not reach github\.com$/)
  setGithub(s => { delete s.mode })
  // Nothing else is open and nobody asks: only the lane's own timer goes on with the Work.
  assert.ok(await soon(() => requests(id, 'review-1').length > 0, 45), `the Host did not try again: ${work.show(id)!.waiting}`)
  assert.equal(failedTries(id, 'repair-1'), 1)

  await soon(() => work.show(id)!.status !== 'running' || failedTries(id, 'repair-2') > 3, 120)
  const view = work.show(id)!
  assert.deepEqual([view.status, failedTries(id, 'repair-2')], ['failed', 3])
  assert.match(view.reason!, /in 3 tries: the pull request branch moved.*1 important finding is open/)
  assert.equal(lines(view).length, 3)
})

test('a Host stopped in the review and in the repair goes on with the same Works and posts nothing twice, and the writer keeps a place for the repair', { timeout: 300_000 }, async t => {
  const { send, restart } = await rounds(t)
  const stopped = [await send({ reviews: [verdictOf(1)], held: 'review' }), await send({ reviews: [verdictOf(1)], held: 'repair-1' })]
  const [read, repaired] = stopped as [string, string]
  assert.ok(await soon(() => requests(read, 'review').length > 0 && requests(repaired, 'repair-1').length > 0), JSON.stringify(stopped.map(id => work.show(id))))
  // Of the 3 places of the writer the repair has one and another Work the second; the last is kept for the Work in its review.
  const other = await send({ held: 'implement' })
  assert.ok(await soon(() => requests(other, 'implement').length > 0))
  const later = await send()
  await soon(() => /^an Account/.test(work.show(later)!.waiting ?? '') || requests(later, 'implement').length > 0)
  assert.deepEqual([work.show(later)!.waiting, requests(later, 'implement').length], [`an Account: writer/1 runs 2 of 3 Attempts, and keeps its last place for a repair of pull request #${work.show(read)!.publication!.number}`, 0])
  await restart()
  for (const id of stopped) {
    const view = await finished(id)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.equal(lines(view).length, 3)
    assert.equal(view.steps[3]!.attempts.at(-1)!.worker, 'writer/1')
    assert.equal(github().prs.filter((one: any) => one.headRefName === view.integration.branch).length, 1)
  }
  assert.equal((await finished(later)).status, 'succeeded')
})

test('a reader that gave no review is not asked again, and nobody who wrote any of the change reviews it', { timeout: 300_000 }, async t => {
  const { send, register, readers } = await rounds(t)
  readers.get('reader/2')!()
  const alone = await finished(await send({ reviews: ['No line.'] }))
  assert.deepEqual([alone.status, alone.steps[2]!.attempts.length], ['failed', 1])
  assert.match(alone.reason!, /reader\/1 \(gave no review that ends with its fixed line\)/)

  // The writer is signed out, so a reader that can write repairs: neither may read the change after that.
  register('second/1', { capabilities: ['develop.implement', 'review.finding', 'tier.economy'] })
  const passed = await finished(await send({
    reviews: [verdictOf(1)],
    // The reader leaves during that repair, so only those who wrote are left for the next review.
    repairs: [async () => ({ status: 'failed', reason: 'signed out', unavailable: 'signed-out' }), async request => {
      readers.get('reader/1')!()
      return { status: 'succeeded', change: await change(request.base!, 'second.txt'), report }
    }],
  }))
  assert.equal(passed.status, 'failed')
  assert.match(passed.reason!, /second\/1 \(wrote the change under review\)/)
  const [writer, , , repairer, , last] = passed.steps
  assert.notEqual(repairer!.attempts.at(-1)!.worker, writer!.attempts[0]!.worker)
  assert.deepEqual([repairer!.state, last!.attempts], ['succeeded', []])
})
