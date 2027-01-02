/** A development Work goes on through its review and repairs until a review of its exact commit names no important finding. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import type { WorkView } from '@system/api'
import { git, resolve } from '@system/git'
import type { Worker, WorkerRequest, WorkerResult } from '../src/index.ts'
import { workflows } from '../src/workflows.ts'
import { SUMMARY } from '../src/publish.ts'
import { soloFrom } from './support/solo.ts'
import {
  behave,
  change,
  ctx,
  finished,
  gitHost,
  github,
  home,
  listPage,
  nextSerial,
  passing,
  publication,
  read,
  refused,
  registerLogin,
  registerWorker,
  repo,
  report,
  setGithub,
  soon,
  start,
  submit,
  taskObject,
  wakeLane,
  work,
} from './support/work-host.ts'

/** The Host, the clock and the stand-in git host are one for a process: the slowest tests have each their own. */
const it = soloFrom(import.meta.filename, 3)

/** A review with its last line, and its important findings before that. */
const verdictOf = (important: number) =>
  `${Array.from({ length: important }, (_, n) => `**Important ${n + 1}: line ${n + 3} is wrong**\nIt shows in added.txt.\n`).join('\n')}\nMinor: a name.\n\nShort findings:\n${Array.from({ length: important }, (_, n) => `- important: added.txt:${n + 3}: line ${n + 3} is wrong\n`).join('')}- minor: added.txt:1: a name\nMerge evidence: important=${important}; tests-weakened=0; always-asked=none`

/** What the Workers answer for one Work: its change, its reviews in turn, clean once none is left; its repairs in turn; the step that runs until the Host stops. */
interface Plan {
  first?: (request: WorkerRequest) => Promise<WorkerResult>
  reviews?: (string | Partial<WorkerResult> | ((request: WorkerRequest) => Promise<string>))[]
  repairs?: ((request: WorkerRequest) => Promise<WorkerResult>)[]
  held?: string | undefined
}

/** Ends once the Host tells the Worker to stop. A Worker that waits for anything else waits for this too, or it keeps the Host from stopping. */
const stopOf = ({ signal }: WorkerRequest) =>
  new Promise<void>((done) => (signal.aborted ? done() : signal.addEventListener('abort', () => done(), { once: true })))

/** Every request of the file: the Works of one test run side by side and are read by its parts. */
const asked: WorkerRequest[] = []

/** A Host that publishes, one Account that writes and two that only read. */
async function rounds(t: TestContext) {
  await gitHost(t, false)
  const plans = new Map<string, Plan>()
  let sending: Promise<string> | undefined
  const send = (plan: Plan = {}, over: Parameters<typeof submit>[0] = {}): Promise<string> =>
    (sending = submit({ tier: 'economy', ...over }).then(({ work: id }) => {
      plans.set(id, plan)
      return id
    }))
  const register = (ref: string, over: Partial<Worker> = {}) =>
    work.registerWorker({
      ref,
      runtime: 'fake',
      capabilities: ['develop.implement', 'review.finding'],
      settle: async () => true,
      ...over,
      run: async (request) => {
        asked.push(request)
        await sending
        const plan = plans.get(request.work) ?? {}
        if (plan.held === request.step) {
          plan.held = undefined
          await stopOf(request)
          return { status: 'cancelled' }
        }
        if (request.produces === 'text') {
          const planned = plan.reviews?.shift() ?? verdictOf(0)
          const next = typeof planned === 'function' ? await planned(request) : planned
          return typeof next === 'string'
            ? { status: 'succeeded', text: `Read by ${ref}.\n${next}`, model: 'm' }
            : { status: 'failed', reason: 'no answer', ...next }
        }
        const own = request.step === 'implement' ? plan.first : plan.repairs?.shift()
        return own
          ? own(request)
          : { status: 'succeeded', change: await change(request.base!, `${request.step}.txt`), report: { ...report, reason: `did ${request.step}` } }
      },
    })
  const readers = new Map<string, () => void>()
  let writer: () => void
  const registerWriter = (login?: string) => {
    writer = register('writer/1', {
      capabilities: ['develop.implement', 'review.finding', 'tier.economy'],
      concurrency: 3,
      ...(login === undefined ? {} : { login }),
    })
  }
  /** The operator gives the Account that writes another login. */
  const changeLogin = () => {
    writer()
    registerWriter('another login')
  }
  const restart = async () => {
    await ctx.fiber.dispose()
    await start(8, [], true, 4, 'none/1', ['other'], false)
    registerWriter()
    for (const ref of ['reader/1', 'reader/2']) readers.set(ref, register(ref, { capabilities: ['review.finding'], concurrency: 3 }))
    work.rowsMounted()
  }
  await restart()
  t.after(async () => {
    await ctx.fiber.dispose()
    await start()
  })
  return { send, register, readers, restart, changeLogin }
}

const steps = (view: WorkView) => view.steps.map((step) => [step.id, step.state, step.attempts.map((attempt) => attempt.worker ?? 'check')])
const pr = (view: WorkView) => github().prs.find((one: any) => one.number === view.publication!.number)
/** The one comment of the pull request: its state and the lines that name a review or a repair. */
const told = (view: WorkView): { state: string; parts: string[]; body: string } => {
  const comments = pr(view).comments ?? []
  assert.deepEqual(
    comments.map((comment: any) => comment.body.split('\n')[0]),
    [SUMMARY],
    'one comment',
  )
  const { body } = comments[0]
  return { body, state: /^\*\*(.+?):\*\*/m.exec(body)![1]!, parts: body.match(/^- (?:Review|Repair) .*/gm) ?? [] }
}
const line = (kind: 'Review' | 'Repair', attempt: { id: string }, commit: string, important = 0) =>
  `- ${kind} \`${attempt.id}\`, head \`${commit.slice(0, 12)}\`${kind === 'Repair' ? '' : `: important ${important}, minor 1, tests weakened 0`}`
const remoteHead = (view: WorkView) => resolve(github().remote, `refs/heads/${view.integration.branch}`)
const requests = (id: string, step: string) => asked.filter((request) => request.work === id && request.step === step)
/** What somebody else does to the pull request of a Work: close or merge it, or push a commit on its branch. */
const setPr = (id: string, state: 'CLOSED' | 'MERGED') =>
  setGithub((s) => {
    s.prs.find((one: any) => one.number === work.show(id)!.publication!.number).state = state
  })
/** The pull request is merged into its base branch on the remote, by a squash unless a merge commit is asked for, at the commit the Work pushed unless another is named. */
const merge = async (id: string, head = work.show(id)!.candidate!.commit, how: 'squash' | 'merge commit' = 'squash') => {
  const { remote } = github()
  const base = (await resolve(remote, 'refs/heads/dev'))!
  const commit = (
    await git(remote, [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.invalid',
      'commit-tree',
      `${head}^{tree}`,
      '-p',
      base,
      ...(how === 'squash' ? [] : ['-p', head]),
      '-m',
      how,
    ])
  ).trim()
  await git(remote, ['update-ref', 'refs/heads/dev', commit, base])
  setGithub((s) => {
    Object.assign(
      s.prs.find((one: any) => one.headRefName === work.show(id)!.integration.branch),
      { state: 'MERGED', headRefOid: head },
    )
  })
}
/** The same, and its branch deleted. */
const mergeAndDelete = async (id: string, ...as: [head?: string, how?: 'squash' | 'merge commit']) => {
  await merge(id, ...as)
  await git(github().remote, ['update-ref', '-d', `refs/heads/${work.show(id)!.integration.branch}`])
}
const pushOn = async (request: WorkerRequest) => {
  const human = await change(request.base!, 'human.txt')
  await git(repo, ['push', 'origin', `${human.commit}:refs/heads/system/${request.work}`])
  return human.commit
}
/**
 * The clock the Host reads. It stands still until `ahead` lets it run, so many milliseconds ahead of the real one, and again from
 * `hold`, at the present or less than the 60 s to a second try after it.
 * The record of a try has the real time, so none that fails while it stands is made again, however long the test takes. It
 * is not set to the past, where the Host would pass over what earlier tests recorded since.
 */
function heldClock(t: TestContext) {
  const now = Date.now
  let read = now
  t.mock.method(Date, 'now', () => read())
  const hold = (after = 0) => {
    const at = now() + after
    read = () => at
  }
  hold()
  return {
    hold,
    ahead: (ms: number) => {
      read = () => now() + ms
    },
  }
}
/** The failed tries to publish what a step gave. */
const failedTries = (id: string, step: string) =>
  (work.show(id)!.publication?.attempts ?? []).filter((attempt) => attempt.step === step && attempt.outcome === 'failed').length

/** A repair for each of `count` Works: once the last has its change, every comment fails, and all of them end. */
function repairsTogether(count: number, file: (request: WorkerRequest) => string) {
  const all = Promise.withResolvers<void>()
  let waiting = count
  return async (request: WorkerRequest): Promise<WorkerResult> => {
    const made = await change(request.base!, file(request))
    if (--waiting === 0) {
      setGithub((s) => {
        s.mode = 'fail-comment'
      })
      all.resolve()
    }
    await Promise.race([all.promise, stopOf(request)])
    return request.signal.aborted ? { status: 'cancelled' } : { status: 'succeeded', change: made, report }
  }
}
/** Waits until the first repair of each Work was published once and failed. While the clock is held no failed publication is tried again, so one of an earlier step ends the wait. */
async function repairsFailedOnce(ids: string[]): Promise<void> {
  const tries = (id: string) => work.show(id)!.publication?.attempts ?? []
  const early = () =>
    ids.flatMap((id) =>
      tries(id)
        .filter((one) => one.outcome === 'failed' && one.step !== 'repair-1')
        .map((one) => `Work ${id}: the publication of step ${one.step} failed before the repairs: ${one.reason}`),
    )
  await soon(() => early().length > 0 || ids.every((id) => failedTries(id, 'repair-1') === 1), 90)
  assert.ok(early().length === 0, early().join('\n'))
  for (const id of ids) assert.equal(failedTries(id, 'repair-1'), 1, `Work ${id}: the failed publications of repair-1 in ${JSON.stringify(tries(id))}`)
}

test('a development Work ends with a clean review, is repaired by its writer, ends failed at the limit, and has an unreadable review asked once more of another Account', {
  timeout: 300_000,
}, async (t) => {
  const { send, register } = await rounds(t)
  // A third that could be asked for a review that two did not give.
  register('reader/3', { capabilities: ['review.finding'], concurrency: 3 })
  const clean = await send({ reviews: [`${verdictOf(0)}\nand more`] })
  const repaired = await send({ reviews: [verdictOf(1)] })
  let early: unknown
  const limit = await send({
    reviews: [verdictOf(1), verdictOf(2), verdictOf(2)],
    repairs: [
      async (request) => ({ status: 'succeeded', change: await change(request.base!, 'one.txt'), report }),
      async (request) => {
        early = await submit({ ref: undefined, task: { ...taskObject('Repair it.'), repairs: request.work } }).catch((error: unknown) => error)
        return { status: 'succeeded', change: await change(request.base!, 'two.txt'), report }
      },
    ],
  })
  const contradicted = await send({ reviews: [verdictOf(1).replace('important=1', 'important=0')] })
  const disputed = await send({
    reviews: [verdictOf(1)],
    repairs: [async (request) => ({ status: 'succeeded', change: request.base!, report: { ...report, reason: 'The finding is wrong.' } })],
  })
  const many = Array.from({ length: 3_000 }, (_, at) => `- 5be90e6d/c-${at}: met: a.ts:${at}`)
  const unreadable = await send({ reviews: [{ reason: 'out of time' }, `Criteria:\n${many.join('\n')}\nNo line.`] })
  register('strong/1', { capabilities: ['develop.implement', 'tier.frontier'], concurrency: 3 })
  const untiered = await send({ reviews: [verdictOf(1)] }, { tier: undefined })

  await t.test('clean, with a minor finding and after a review without the fixed line: one pull request, one comment and no repair', async () => {
    const view = await finished(clean)
    assert.equal(view.status, 'succeeded', view.reason)
    const [first, second] = view.steps[2]!.attempts
    assert.deepEqual(steps(view).slice(0, 2), [
      ['implement', 'succeeded', ['writer/1']],
      ['check', 'succeeded', ['check']],
    ])
    assert.deepEqual([view.steps.length, first!.status, second!.status], [3, 'failed', 'succeeded'])
    assert.ok(
      first!.worker !== second!.worker && [first, second].every((attempt) => attempt!.worker!.startsWith('reader/')),
      'the writer reads nothing, and no reader twice',
    )
    assert.equal(github().prs.filter((one: any) => one.headRefName === view.integration.branch).length, 1)
    assert.deepEqual([told(view).state, told(view).parts], ['Clean', [line('Review', second!, view.candidate!.commit)]])
    assert.match(told(view).body, /An ID with a dot is an Attempt of the Work before the dot/)
    const [given] = requests(view.id, 'review')
    const common = readFileSync(new URL('../../../.agents/shared/AGENTS.md', import.meta.url), 'utf8').trim()
    assert.match(common, /The instructions of your step, .* win over them\./)
    assert.equal(
      given!.stepInstructions,
      [
        (workflows.review!.steps[0] as { instructions: string }).instructions.trimEnd(),
        'What follows is given by System to every Worker. The instructions of the step above, of the repository and the Task win over it.',
        common,
      ].join('\n\n'),
      'a review has the common instructions of System, and neither a skill nor anything else',
    )
    assert.equal(given!.base!.commit, view.candidate!.commit)
    for (const part of [`Head you read: ${view.candidate!.commit}`, 'add-file: Add the file.', 'did implement', `pass on ${view.candidate!.commit}`])
      assert.ok(given!.evidence!.includes(part), part)
    const draft = (value: boolean) =>
      setGithub((s) => {
        s.prs.find((one: any) => one.number === view.publication!.number).isDraft = value
      })
    assert.equal((await work.inspect(view.id))!.publication!.state, 'draft')
    draft(false)
    assert.equal((await work.publish(view.id)).publication!.state, 'open', 'its answer is read afresh')
    draft(true)
    assert.equal(view.publication!.attempts.length, work.show(view.id)!.publication!.attempts.length, 'nothing is left to publish')
  })

  await t.test('repaired: the writer goes on in its session with the text of the comment, until a clean review of the new head', async () => {
    const view = await finished(repaired)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.deepEqual(steps(view).slice(3), [
      ['repair-1', 'succeeded', ['writer/1']],
      ['check-1', 'succeeded', ['check']],
      ['review-1', 'succeeded', [view.steps[5]!.attempts[0]!.worker]],
    ])
    const [repair] = requests(view.id, 'repair-1')
    const written = view.steps[0]!.attempts[0]!
    const first = (await resolve(repo, `${view.candidate!.commit}^`))!
    assert.deepEqual([repair!.continues?.attempt, repair!.continues?.commit, repair!.base!.commit], [written.id, first, first])
    assert.match(repair!.continues!.say!, /^[^\n]*important finding[^\n]*minor one[^\n]*not about a document[^\n]*$/)
    assert.ok(
      repair!.record!.reviews.includes('**Important 1: line 3 is wrong**') &&
        repair!.record!.reviews.startsWith(`Review Attempt ${view.steps[2]!.attempts[0]!.id} by reader/`),
      repair!.record!.reviews,
    )
    assert.ok(repair!.record!.works.includes('did implement'))
    assert.deepEqual(
      ['# Test first', '# Verification before a claim'].map((title) => repair!.stepInstructions!.split(`${title}\n`).length - 1),
      [1, 1],
      'a Worker without that session has the skills of the step it repeats',
    )
    const [again] = requests(view.id, 'review-1')
    assert.ok(
      again!.instructions.includes(first) && again!.instructions.includes('Important 1: line 3 is wrong'),
      'the next review is given the head read last and its findings',
    )
    assert.ok(again!.evidence!.includes('did repair-1'))
    const [review, fixed, reread] = [2, 3, 5].map((at) => view.steps[at]!.attempts[0]!)
    assert.deepEqual(
      [told(view).state, told(view).parts],
      ['Clean', [line('Review', review!, first, 1), line('Repair', fixed!, view.candidate!.commit), line('Review', reread!, view.candidate!.commit)]],
    )
    assert.equal(await remoteHead(view), view.candidate!.commit)
  })

  await t.test('without a tier: the change and its repair are written at frontier, which the pull request says, and the review asks for none', async () => {
    const view = await finished(untiered)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.equal(view.tier, 'frontier')
    assert.deepEqual(
      ['implement', 'review', 'repair-1', 'review-1'].map((step) => requests(untiered, step).map(({ tier }) => tier)),
      [['frontier'], [undefined], ['frontier'], [undefined]],
    )
    assert.match(pr(view).body, /^Tier: frontier$/m)
  })

  await t.test(
    'contradicted: a review that names an important finding above a last line that counts none is not clean, and the writer repairs it',
    async () => {
      const view = await finished(contradicted)
      assert.deepEqual(
        [view.status, requests(contradicted, 'repair-1').length, view.candidate!.commit === requests(contradicted, 'review-1')[0]?.base!.commit],
        ['succeeded', 1, true],
        view.reason,
      )
    },
  )

  await t.test(
    'limit: a third review with an important finding ends the Work failed, all kept, the review linked, and only then a Work that repairs it is admitted',
    async () => {
      const view = await finished(limit)
      assert.equal(view.status, 'failed')
      assert.ok(
        view.reason!.endsWith(
          `2 important findings are open on pull request #${view.publication!.number}, in the review of ${view.candidate!.commit.slice(0, 12)}; the comment on it is ${pr(view).comments[0].url}`,
        ),
        view.reason,
      )
      assert.deepEqual(
        steps(view)
          .slice(6)
          .map(([id, state, by]) => [id, state, by!.length]),
        [
          ['repair-2', 'succeeded', 1],
          ['check-2', 'succeeded', 1],
          ['review-2', 'succeeded', 1],
        ],
      )
      assert.deepEqual([told(view).state, told(view).parts.length], ['Not clean', 5])
      assert.deepEqual([pr(view).state, await remoteHead(view), view.integration.state], ['OPEN', view.candidate!.commit, 'done'])
      assert.ok(refused(/^repairs: Work \S+ still runs.*wait for its end/)(early), String(early))
      const { work: later } = await submit({ ref: undefined, task: { ...taskObject('Repair it.'), repairs: limit } })
      assert.deepEqual(
        (await finished(later)).steps.map(({ id }) => id),
        ['implement', 'check'],
        'its review is asked for apart',
      )
      const { reviews } = requests(later, 'implement')[0]!.record!
      assert.deepEqual(
        ['review', 'review-1', 'review-2'].map((step) => reviews.includes(`Review Attempt ${limit}.${step}.1 by `)),
        [false, false, true],
        'the repair of an ended Work is given the review that Work had of its head, and none of an earlier one',
      )
    },
  )

  await t.test(
    'broken: a later review and repair read beside each Attempt the Verdict on its own commit, and which commit is not on the pull request',
    async () => {
      const left = { ...report, criteria: [{ id: 'add-file', status: 'check' as const, evidence: 'left to the Check' }] }
      const plan = (): Plan => ({
        first: async (request) => ({ status: 'succeeded', change: await change(request.base!, `${request.work}.txt`), report: left }),
        reviews: [verdictOf(1)],
        repairs: [async (request) => ({ status: 'succeeded', change: await change(request.base!, 'broken.txt'), report: left })],
      })
      const [failing, unanswered] = [await send(plan()), await send(plan())]
      behave.check = async (request) => {
        if (!request.attempt.includes('.check-1.')) return passing(request)
        if (request.work === unanswered) throw new Error('the Check could not run')
        return passing(request, { exitCode: 1 })
      }
      for (const [id, verdict] of [
        [failing, 'fail'],
        [unanswered, 'not known'],
      ] as const) {
        const view = await finished(id)
        assert.deepEqual([view.status, view.steps[3]!.state, view.steps[4]!.state], ['failed', 'succeeded', 'failed'], view.reason)
        const [on, off] = [requests(id, 'repair-1')[0]!.base!.commit, view.candidate!.commit]
        assert.equal(await remoteHead(view), on)
        const review = await submit({ repository: undefined, ref: undefined, workflow: 'review', task: { title: 'Read it', reviews: id } })
        await finished(review.work)
        const { work: later } = await submit({ ref: undefined, task: { ...taskObject('Repair it.'), repairs: id } })
        await finished(later)
        for (const text of [requests(review.work, 'review')[0]!.evidence!, requests(later, 'implement')[0]!.record!.works]) {
          const lines = text.split('\n')
          const criteria = lines.filter((one) => one.startsWith('  - add-file: '))
          assert.deepEqual(
            criteria,
            ['pass', verdict].map((one) => `  - add-file: check (answered by the Check, not by the Worker; Verdict of the Check: ${one}): left to the Check`),
            text,
          )
          assert.deepEqual(
            ['implement', 'repair-1'].map((step) => lines[lines.indexOf(`- Attempt ${id}.${step}.1 by writer/1: succeeded`) + 1]),
            [`  commit: ${on}, on the pull request`, `  commit: ${off}, not on the pull request`],
            text,
          )
          assert.deepEqual(
            lines.filter((one) => one.startsWith('- Check Verdict of the Host: ')).map((one) => one.split(';')[0]),
            [`- Check Verdict of the Host: pass on ${on}`, ...(id === failing ? [`- Check Verdict of the Host: fail on ${off}`] : [])],
            text,
          )
        }
      }
    },
  )

  await t.test('disputed: a repair that changes nothing ends the Work failed, with its report kept, the finding still open and no other review', async () => {
    const view = await finished(disputed)
    assert.equal(view.status, 'failed')
    assert.equal(
      view.reason,
      `step repair-1 failed: the writer changed nothing for the open findings, so whoever submitted the Work decides; 1 important finding is open on pull request #${view.publication!.number}, in the review of ${view.candidate!.commit.slice(0, 12)}; the comment on it is ${pr(view).comments[0].url}`,
    )
    assert.deepEqual(
      [view.steps[3]!.attempts.length, view.steps[3]!.attempts[0]!.report!.reason, requests(disputed, 'review-1').length],
      [1, 'The finding is wrong.', 0],
    )
    assert.deepEqual([told(view).state, told(view).parts.length, pr(view).state, await remoteHead(view)], ['Not clean', 1, 'OPEN', view.candidate!.commit])
  })

  await t.test('unreadable: two reviews that give nothing to act on end the Work, and nothing is posted', async () => {
    const view = await finished(unreadable)
    assert.equal(view.status, 'failed')
    assert.match(view.reason!, /step review failed: .*fixed line/)
    assert.equal(view.steps[2]!.attempts.length, 2)
    assert.match((await read(view.steps[2]!.attempts[1]!.output))!, /No line\.$/, 'what it says can be read')
    // What it says of the criteria is given too, as far as an answer can hold it, and by no Attempt without a text.
    const readings = async () => (await work.inspect(unreadable))!.steps[2]!.attempts.map(({ reading }) => reading)
    const [none, some] = await readings()
    assert.deepEqual([none, some!.commit, some!.verdicts![0]], [undefined, view.candidate!.commit, { label: '5be90e6d/c-0', word: 'met', evidence: 'a.ts:0' }])
    const bytes = some!.verdicts!.reduce((sum, one) => sum + Buffer.byteLength(JSON.stringify(one)), 0)
    assert.ok(bytes <= 65_536 && bytes > 65_000, `${bytes} bytes`)
    assert.equal(some!.verdicts!.length + some!.omitted!, 3_000)
    assert.equal('reading' in work.show(unreadable)!.steps[2]!.attempts[1]!, false, 'the record has none of it')
    await ctx.artifacts.remove([{ artifact: ctx.artifacts.get(view.steps[2]!.attempts[1]!.output!)!, rule: 'test' }])
    assert.deepEqual(await readings(), [undefined, { commit: view.candidate!.commit }], 'a text that is gone fails no answer')
    assert.deepEqual([pr(view).state, pr(view).comments], ['OPEN', []])
  })
})

it('a Work whose Task asks for no review ends succeeded only once its draft is open, also where nobody could review, is published again like any other, and another level has the steps of a review', {
  timeout: 300_000,
}, async (t) => {
  await gitHost(t, false)
  const asks = (review?: string) =>
    submit({ task: { ...taskObject(`Ask for ${review} review: ${nextSerial()}.`), ...(review === undefined ? {} : { review }) } })
  for (const level of [undefined, 'one', 'two']) await assert.rejects(asks(level), refused(/^no Worker with review\.finding is ready/), level)
  // It has not ended before the draft is there: the end is all that is waited for.
  const view = await finished((await asks('none')).work)
  assert.deepEqual([view.status, view.check?.verdict], ['succeeded', 'pass'], view.reason)
  assert.deepEqual(
    view.steps.map(({ id }) => id),
    ['implement', 'check'],
  )
  assert.deepEqual(
    view.publication!.attempts.map(({ outcome }) => outcome),
    ['opened'],
  )
  assert.equal(pr(view).isDraft, true)

  // A repair of it is published after its end, as every repair is: its try names no step.
  const adds = behave.worker
  behave.worker = async (request) => ({ status: 'succeeded', change: await change(request.base!, 'repair.txt'), report })
  const repair = await submit({ ref: undefined, task: { ...taskObject('Repair it.'), repairs: view.id } })
  const ended = await finished(repair.work)
  behave.worker = adds
  assert.equal(ended.status, 'succeeded', ended.reason)
  const repaired = await publication(repair.work)
  assert.deepEqual([repaired.status, repaired.publication!.attempts.map(({ outcome, step }) => [outcome, step])], ['succeeded', [['found', undefined]]])

  // The git host is away for the first try, then for good; then the Worker's statement holds a login value, which no try mends.
  const clock = heldClock(t)
  const mode = (mode?: string) => setGithub((s) => void (mode === undefined ? delete s.mode : (s.mode = mode)))
  mode('unreachable')
  const { work: once } = await asks('none')
  assert.ok(await soon(() => failedTries(once, 'implement') > 0 || work.show(once)!.status !== 'running', 120))
  assert.equal(work.show(once)!.status, 'running')
  assert.match(work.show(once)!.waiting ?? '', /to publish again what step implement gave: could not reach github\.com$/)
  mode()
  clock.ahead(10 * 60_000)
  wakeLane()
  const mended = await finished(once)
  assert.deepEqual([mended.status, mended.publication!.attempts.map(({ outcome }) => outcome)], ['succeeded', ['failed', 'opened']], mended.reason)

  // The try that opened it fails right after, as it reads the pull request back or then its head: the next one says that this Work
  // opened it. One that somebody else opened before the first try is found, also after a try that failed on it.
  const shim = join(home, 'bin', 'git')
  t.after(() => rmSync(shim, { force: true }))
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  const noHead = `#!/bin/sh\ncase " $* " in *' fetch '*'refs/heads/system/'*) echo 'no head' >&2; exit 1;; esac\nexec '${realGit}' "$@"\n`
  const theirs: typeof adds = async (request, ...rest) => {
    setGithub((s) => {
      const number = s.prs.length + 1
      const url = `https://github.com/test/project/pull/${number}`
      const head = { headRefName: `system/${request.work}`, headRefOid: request.base!.commit }
      s.prs.push({ number, url, state: 'OPEN', isDraft: true, baseRefName: 'dev', ...head, comments: [] })
    })
    return adds(request, ...rest)
  }
  for (const [how, reason, outcome] of [
    ['reading it back', /could not reach github\.com/, 'opened'],
    ['reading its head', /no head/, 'opened'],
    ['somebody else opened it', /couldn't find remote ref/, 'found'],
  ] as const) {
    clock.hold()
    if (how === 'reading it back') mode('unreachable-after-create')
    if (how === 'reading its head') writeFileSync(shim, noHead, { mode: 0o755 })
    if (outcome === 'found') behave.worker = theirs
    const { work: id } = await asks('none')
    assert.ok(await soon(() => failedTries(id, 'implement') > 0 || work.show(id)!.status !== 'running', 120), how)
    behave.worker = adds
    mode()
    rmSync(shim, { force: true })
    const { number, url } = github().prs.find((one: any) => one.headRefName === `system/${id}`)
    const [first] = work.show(id)!.publication!.attempts
    assert.match(first!.reason!, reason, how)
    assert.deepEqual([first!.outcome, first!.number, first!.url], ['failed', number, url], how)
    if (outcome === 'found') await git(repo, ['push', 'origin', `${work.show(id)!.candidate!.commit}:refs/heads/system/${id}`])
    clock.ahead(10 * 60_000)
    wakeLane()
    const view = await finished(id)
    const tries = view.publication!.attempts.map((one) => [one.outcome, one.url])
    assert.deepEqual(
      [view.status, tries],
      [
        'succeeded',
        [
          ['failed', url],
          [outcome, url],
        ],
      ],
      `${how}: ${view.reason}`,
    )
  }

  mode('unreachable')
  const lost = await finished((await asks('none')).work)
  mode()
  assert.deepEqual([lost.status, failedTries(lost.id, 'implement')], ['failed', 3])
  assert.match(lost.reason!, /step implement could not be put on the pull request in 3 tries: could not reach github\.com$/)
  // By hand it is published all the same, and stays failed.
  assert.deepEqual([(await work.publish(lost.id)).publication!.attempts.at(-1)!.outcome, work.show(lost.id)!.status], ['opened', 'failed'])
  const secret = 'made-up-login-value-in-a-title-123456'
  const drop = registerLogin('holder/1', () => [secret])
  const kept = await finished((await submit({ task: { ...taskObject('Hold it.'), title: `Use ${secret}`, review: 'none' } })).work)
  drop()
  assert.deepEqual([kept.status, failedTries(kept.id, 'implement'), kept.publication!.number], ['failed', 1, undefined], kept.reason)
  assert.ok(!kept.reason!.includes(secret))

  t.after(registerWorker('reader/1', ['review.finding']))
  for (const level of [undefined, 'one', 'two']) {
    const { work: id } = await asks(level)
    assert.deepEqual(
      work.show(id)!.steps.map((step) => step.id),
      ['implement', 'check', 'review'],
      level,
    )
    await finished(id)
  }
})

it('a result that did not reach the pull request is published again by the Host itself, in 3 tries, and a branch that somebody else moved or deleted is refused at once', {
  timeout: 300_000,
}, async (t) => {
  const { send } = await rounds(t)
  const clock = heldClock(t)
  const id = await send({
    reviews: [verdictOf(1), verdictOf(1)],
    repairs: [
      async (request) => {
        setGithub((s) => {
          s.mode = 'unreachable'
        })
        const made = await change(request.base!, 'away.txt')
        // The timer the Host sets when the try has failed is then 2 s long, and as much longer as the way there takes. Each time it runs out before the clock goes on, it is set again.
        clock.hold(58_000)
        return { status: 'succeeded', change: made, report }
      },
      async (request) => {
        await pushOn(request)
        // Past the time of every further try.
        clock.ahead(10 * 60_000)
        return { status: 'succeeded', change: await change(request.base!, 'late.txt'), report }
      },
    ],
  })
  await soon(() => failedTries(id, 'repair-1') > 0 || work.show(id)!.status !== 'running', 120)
  assert.match(work.show(id)!.waiting ?? '', /Z, to publish again what step repair-1 gave: could not reach github\.com$/)
  setGithub((s) => {
    delete s.mode
  })
  // Past the time of the second try and not of a third.
  clock.ahead(60_000)
  // Nothing else is open and nobody asks: only the lane's own timer goes on with the Work.
  assert.ok(await soon(() => requests(id, 'review-1').length > 0, 120), `the Host did not try again: ${work.show(id)!.waiting}`)
  assert.equal(failedTries(id, 'repair-1'), 1)

  await soon(() => work.show(id)!.status !== 'running' || failedTries(id, 'repair-2') > 3, 120)
  const view = work.show(id)!
  assert.deepEqual([view.status, failedTries(id, 'repair-2')], ['failed', 1])
  assert.match(view.reason!, /pull request: the pull request branch moved.*1 important finding is open/)
  assert.equal(told(view).parts.length, 3)

  // Somebody takes the last commit off the branch, or deletes it, while the repair runs.
  for (const [how, put] of [
    ['moved back', (head: string) => resolve(repo, `${head}^`)],
    ['deleted', async () => undefined],
  ] as const) {
    let to: string | undefined
    const gone = await finished(
      await send({
        reviews: [verdictOf(1)],
        repairs: [
          async (request) => {
            to = await put(request.base!.commit)
            await git(repo, ['push', '--force', 'origin', `${to ?? ''}:refs/heads/system/${request.work}`])
            return { status: 'succeeded', change: await change(request.base!, 'back.txt'), report }
          },
        ],
      }),
    )
    assert.deepEqual([gone.status, failedTries(gone.id, 'repair-1'), await remoteHead(gone)], ['failed', 1, to], `${how}: ${gone.reason}`)
    assert.match(gone.reason!, /pull request: the pull request branch moved; a new repair is needed/)
  }

  const out = await finished(
    await send({
      reviews: [verdictOf(1)],
      repairs: [
        async (request) => {
          setGithub((s) => {
            s.mode = 'unreachable'
          })
          return { status: 'succeeded', change: await change(request.base!, 'out.txt'), report }
        },
      ],
    }),
  )
  assert.deepEqual([out.status, failedTries(out.id, 'repair-1')], ['failed', 3])
  assert.match(out.reason!, /in 3 tries: could not reach github\.com/)
  setGithub((s) => {
    delete s.mode
  })
  // A git host that fails under a push says that it was rejected too, of a branch that nobody moved.
  const hook = join(github().remote, 'hooks', 'pre-receive')
  const failing = await finished(
    await send({
      reviews: [verdictOf(1)],
      repairs: [
        async (request) => {
          writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
          return { status: 'succeeded', change: await change(request.base!, 'fail.txt'), report }
        },
      ],
    }),
  )
  rmSync(hook)
  assert.deepEqual([failing.status, failedTries(failing.id, 'repair-1')], ['failed', 3])
})

it('a Host stopped in the review and in the repair goes on with the same Works and posts nothing twice', {
  timeout: 300_000,
}, async (t) => {
  const { send, restart } = await rounds(t)
  const stopped = [await send({ reviews: [verdictOf(1)], held: 'review' }), await send({ reviews: [verdictOf(1)], held: 'repair-1' })]
  const [read, repaired] = stopped as [string, string]
  assert.ok(
    await soon(() => requests(read, 'review').length > 0 && requests(repaired, 'repair-1').length > 0),
    JSON.stringify(stopped.map((id) => work.show(id))),
  )
  await restart()
  for (const id of stopped) {
    const view = await finished(id)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.equal(told(view).parts.length, 3)
    assert.equal(view.steps[3]!.attempts.at(-1)!.worker, 'writer/1')
    assert.equal(github().prs.filter((one: any) => one.headRefName === view.integration.branch).length, 1)
  }
})

it('a reader that gave no review is not asked again, and nobody who wrote any of the change reviews it', {
  timeout: 300_000,
}, async (t) => {
  const { send, register, readers } = await rounds(t)
  readers.get('reader/2')!()
  const alone = await finished(await send({ reviews: ['No line.'] }))
  assert.deepEqual([alone.status, alone.steps[2]!.attempts.length], ['failed', 1])
  assert.match(alone.reason!, /reader\/1 \(gave no review that ends with its fixed line\)/)

  // The writer is signed out, so a reader that can write repairs: neither may read the change after that.
  const both = { capabilities: ['develop.implement', 'review.finding', 'tier.economy'], concurrency: 2 }
  const passed = await finished(
    await send({
      reviews: [
        async () => {
          for (const ref of ['third/1', 'second/1']) register(ref, both)
          return verdictOf(1)
        },
      ],
      // The reader leaves during that repair, so only those who wrote are left for the next review.
      repairs: [
        async () => ({ status: 'failed', reason: 'signed out', unavailable: 'signed-out' }),
        async (request) => ({ status: 'failed', reason: 'signed out', unavailable: 'signed-out', change: request.base! }),
        async (request) => {
          readers.get('reader/1')!()
          return { status: 'succeeded', change: await change(request.base!, 'second.txt'), report }
        },
      ],
    }),
  )
  assert.equal(passed.status, 'failed')
  assert.match(passed.reason!, /second\/1 \(wrote the change under review\)/)
  assert.match(passed.reason!, /third\/1 \(signed out\)/, 'whose repair left the candidate as it was wrote nothing')
  const [writer, , , repairer, , last] = passed.steps
  assert.notEqual(repairer!.attempts.at(-1)!.worker, writer!.attempts[0]!.worker)
  assert.deepEqual([repairer!.state, last!.attempts], ['succeeded', []])

  assert.deepEqual(
    repairer!.attempts.map(({ worker }) => worker),
    ['writer/1', 'third/1', 'second/1'],
  )
})

test('a pull request that is closed, merged, moved or may not be written to ends its Work at once, with the reason and nothing private in it', {
  timeout: 300_000,
}, async (t) => {
  const { send, register } = await rounds(t)
  // Past the time of every further try: one that is made is made at once.
  const now = Date.now
  t.mock.method(Date, 'now', () => now() + 10 * 60_000)
  const [secret, path] = ['made-up-login-value-0123456789', '/srv/private/notes.txt']
  register('kept/1', { capabilities: ['other'], secrets: async () => [secret] })
  const during = (state: 'CLOSED' | 'MERGED', important: number) =>
    send({
      reviews: [
        async (request) => {
          setPr(request.work, state)
          return verdictOf(important)
        },
      ],
    })
  const found = [await during('CLOSED', 1), await during('MERGED', 1), await during('CLOSED', 0), await during('MERGED', 0)]
  let human = ''
  const moved = await send({
    reviews: [
      async (request) => {
        human = await pushOn(request)
        return verdictOf(0)
      },
    ],
  })
  const closed = await send({
    reviews: [verdictOf(1)],
    repairs: [
      async (request) => {
        setPr(request.work, 'CLOSED')
        return { status: 'succeeded', change: await change(request.base!, 'late.txt'), report }
      },
    ],
  })
  const kept = await send({ reviews: [verdictOf(1), `Important 1: ${secret} is in ${path}\n${verdictOf(2)}`] })

  await t.test('closed or merged during a review: no repair starts, and only a clean review of a merged one succeeds', async () => {
    const views = await Promise.all(found.map(finished))
    assert.deepEqual(
      views.map((view) => [view.status, told(view).parts.length, requests(view.id, 'repair-1').length]),
      [
        ['failed', 1, 0],
        ['failed', 1, 0],
        ['failed', 1, 0],
        ['succeeded', 1, 0],
      ],
    )
    views.forEach((view, index) =>
      assert.ok(
        view.reason!.startsWith(`pull request #${view.publication!.number} was ${index % 2 ? 'merged' : 'closed'} when its review was published`),
        view.reason,
      ),
    )
    assert.deepEqual(
      views.map((view) => /1 important finding is open/.test(view.reason!)),
      [true, true, false, false],
    )
  })

  await t.test('moved during a clean review: the Work succeeds and names the head that nobody read', async () => {
    const view = await finished(moved)
    assert.deepEqual(
      [view.status, view.reason],
      ['succeeded', `the head of pull request #${view.publication!.number} is ${human}, and the review read ${view.candidate!.commit}`],
    )
  })

  await t.test('closed during a repair: its publication is tried once', async () => {
    const view = await finished(closed)
    assert.deepEqual([view.status, failedTries(closed, 'repair-1')], ['failed', 1])
    assert.match(view.reason!, /is closed; it will not be replaced/)
  })

  await t.test('a review that holds a login value: tried once, and the reason has the number of its findings, no text of it and no other review', async () => {
    const view = await finished(kept)
    const all = JSON.stringify([view, await listPage(), await work.wait(kept, 1)])
    assert.deepEqual([all.includes(secret), all.includes(path)], [false, false])
    assert.deepEqual([view.status, failedTries(kept, 'review-1'), told(view).parts.length], ['failed', 1, 3])
    assert.deepEqual([told(view).body.includes(secret), told(view).body.includes(path)], [false, false])
    assert.ok(
      view.reason!.endsWith(
        `2 important findings are open on pull request #${view.publication!.number}, in the review of ${view.candidate!.commit.slice(0, 12)}; the comment on it is ${pr(view).comments[0].url}`,
      ),
      view.reason,
    )
  })
})

it('a review inside a Work goes neither to the writer, also with another login, nor to one of an earlier Work its change goes on from', {
  timeout: 300_000,
}, async (t) => {
  const { send, register, readers, changeLogin } = await rounds(t)
  for (const remove of readers.values()) remove()
  const left = [register('first/1', { capabilities: ['review.finding'] })]
  const readBy = (view: WorkView, step = 0) => view.steps[step]!.attempts.map(({ worker }) => worker)
  register('earlier/1', { capabilities: ['develop.implement', 'review.finding', 'tier.frontier'] })
  const signed =
    (file: string) =>
    async (request: WorkerRequest): Promise<WorkerResult> => ({
      status: 'succeeded',
      change: await change(request.base!, file, 'new\n', `system: ${request.step}\n\nWork: ${request.work}\nAttempt: ${request.attempt}`),
      report,
    })
  const earlier = await finished(await send({ first: signed('earlier.txt') }, { tier: 'frontier' }))
  assert.deepEqual([earlier.status, readBy(earlier)], ['succeeded', ['earlier/1']])
  for (const remove of left) remove()
  const barred = await finished(
    await send(
      {
        first: async (request) => {
          changeLogin()
          // Its commit names no Attempt, so no writer may read it.
          return { status: 'succeeded', change: await change(request.base!, 'later.txt'), report }
        },
      },
      { ref: earlier.candidate!.commit },
    ),
  )
  assert.equal(barred.status, 'failed')
  assert.match(barred.reason!, /writer\/1 \(wrote the change under review\)/)
  assert.match(barred.reason!, /earlier\/1 \(wrote the change under review\)/)
  assert.deepEqual(readBy(barred, 2), [])
})

it('a repair that was pushed is not pushed again when only its comment failed, also when its pull request was merged with it and its branch deleted, one merged without it fails, also by a Host started since, and one too large to look through is tried once', {
  timeout: 300_000,
}, async (t) => {
  const { send, restart } = await rounds(t)
  const clock = heldClock(t)
  const pushed = repairsTogether(3, () => 'pushed.txt')
  const ids = [
    await send({ reviews: [verdictOf(1)], repairs: [pushed] }),
    await send({ reviews: [verdictOf(1)], repairs: [pushed] }),
    await send({ reviews: [verdictOf(1)], repairs: [pushed] }),
  ]
  const [merged, reset, closed] = ids as [string, string, string]
  await repairsFailedOnce(ids)
  for (const id of ids) assert.equal(await remoteHead(work.show(id)!), work.show(id)!.candidate!.commit, `Work ${id}: its repair was pushed`)
  setGithub((s) => {
    delete s.mode
  })
  // A review Work of the pushed commit names an important finding, and the comment that shows it holds a login value.
  const beside = await send(
    { reviews: [verdictOf(1)] },
    { tier: undefined, repository: undefined, ref: undefined, workflow: 'review', task: { title: 'Read it too', reviews: merged } },
  )
  assert.equal((await publication(beside)).publication!.attempts.at(-1)!.outcome, 'found')
  const removeLogin = registerLogin('comment/login', () => ['`: `added.txt:3: line 3 is wrong'])
  await mergeAndDelete(merged)
  setPr(closed, 'CLOSED')
  const before = requests(reset, 'repair-1')[0]!.base!.commit
  await git(github().remote, ['update-ref', `refs/heads/system/${reset}`, before])
  // Past the time of the second try and not of a third: the first one that meets what happened has to settle each Work.
  clock.ahead(61_000)
  wakeLane()
  const views = await Promise.all(ids.map(finished))
  assert.deepEqual(
    views.map(({ status }) => status),
    ['succeeded', 'failed', 'failed'],
    JSON.stringify(views.map(({ reason }) => reason)),
  )
  assert.match(views[0]!.reason!, /was merged when its review was published$/)
  assert.match(
    views[0]!.publication!.attempts.findLast((one) => one.step === 'repair-1')!.reason ?? '',
    /^the comment on the reviews and repairs holds a credential of Worker comment\/login[^]*; it was written without any finding$/,
  )
  removeLogin()
  assert.match(views[1]!.reason!, /the pull request branch moved to/)
  assert.equal(await remoteHead(views[1]!), before, 'who took the commit off the branch meant to')
  assert.match(views[2]!.reason!, /is closed, not merged; the commit [0-9a-f]{40} was pushed to its branch/)

  // Past the time of every further try: one that is made is made at once.
  clock.ahead(10 * 60_000)
  const large = await finished(
    await send({
      reviews: [verdictOf(1)],
      repairs: [async (request) => ({ status: 'succeeded', change: await change(request.base!, 'large.txt', 'x'.repeat(33 * 1024 * 1024)), report })],
    }),
  )
  assert.deepEqual([large.status, failedTries(large.id, 'repair-1')], ['failed', 1])
  assert.match(large.reason!, /larger than the 32 MiB/)

  // One merged with a commit that only the git host has, and its branch deleted; one merged before the push, which its branch still holds.
  clock.hold()
  const last = repairsTogether(2, (request) => `${request.work}.txt`)
  const [withMore, without] = [await send({ reviews: [verdictOf(1)], repairs: [last] }), await send({ reviews: [verdictOf(1)], repairs: [last] })]
  await repairsFailedOnce([withMore, without])
  const lost = work.show(without)!.candidate!.commit
  assert.equal(await remoteHead(work.show(without)!), lost)
  setPr(without, 'MERGED')
  setGithub((s) => {
    s.prs.find((one: any) => one.number === work.show(without)!.publication!.number).staleHead = requests(without, 'repair-1')[0]!.base!.commit
  })
  const { commit, tree } = work.show(withMore)!.candidate!
  const more = (await git(github().remote, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit-tree', tree, '-p', commit, '-m', 'more'])).trim()
  await mergeAndDelete(withMore, more)
  setGithub((s) => {
    delete s.mode
  })
  // As after a stop of the Host during the later try, before its record: the next Host has only that of the first.
  await restart()
  clock.ahead(10 * 60_000)
  wakeLane()
  const outside = await finished(withMore)
  assert.deepEqual([outside.status, failedTries(withMore, 'repair-1')], ['failed', 2])
  assert.ok(outside.reason!.includes(`the pull request branch moved to ${more}`), outside.reason)
  const left = await finished(without)
  assert.deepEqual([left.status, failedTries(without, 'repair-1')], ['failed', 2], left.reason)
  assert.ok(left.reason!.includes(`pull request ${left.publication!.url} is merged, and the pushed commit ${lost} is not in it`), left.reason)
})

test('a branch that is moved while its pull request is opened leaves a Work that names the pull request, and a review of it is admitted', {
  timeout: 300_000,
}, async (t) => {
  const { send } = await rounds(t)
  // Past the time of every further try: one that is made is made at once.
  const now = Date.now
  t.mock.method(Date, 'now', () => now() + 10 * 60_000)
  // The remote itself puts a commit on the first branch it is sent.
  const hook = `#!/bin/sh
read old new ref
rm "$0"
git update-ref "$ref" "$(git -c user.name=h -c user.email=h@h commit-tree -p "$new" -m human "$new^{tree}")"
`
  writeFileSync(join(github().remote, 'hooks', 'post-receive'), hook, { mode: 0o755 })
  const view = await finished(await send())
  assert.deepEqual([view.status, failedTries(view.id, 'implement')], ['failed', 1])
  const [{ number, url }] = github().prs.filter((one: any) => one.headRefName === view.integration.branch)
  assert.deepEqual([view.publication!.number, view.publication!.url, view.publication!.repository], [number, url, 'test/project'])
  const review = await finished(
    (await submit({ repository: undefined, ref: undefined, workflow: 'review', task: { title: 'Read it', reviews: view.id } })).work,
  )
  assert.deepEqual([review.status, review.reviews!.head], ['succeeded', await remoteHead(view)])
  assert.ok(requests(review.id, 'review')[0]!.evidence!.includes('add-file: Add the file.'), 'with the Task of the Work whose pull request it is')
})

it('a change whose pull request was opened and merged, and whose branch was deleted, before the Host had the answer goes on to its review, one merged by a merge commit ends without a review of nothing, and one whose pull request is open without its branch fails', {
  timeout: 300_000,
}, async (t) => {
  const { send } = await rounds(t)
  const clock = heldClock(t)
  const first = async (request: WorkerRequest, file = 'first.txt'): Promise<WorkerResult> => {
    setGithub((s) => {
      s.mode = 'lost-create'
    })
    return { status: 'succeeded', change: await change(request.base!, file), report }
  }
  // A file of its own: two Works that make the same change can have one commit, and the merge of one would hold the head of the other.
  const own = (request: WorkerRequest) => first(request, `${request.work}.txt`)
  const [taken, open, gone, there] = [await send({ first }), await send({ first }), await send({ first: own }), await send({ first: own })]
  const unread = await send({ first: own }, { task: { ...taskObject('Ask for no review of what is merged at once.'), review: 'none' } })
  await soon(() => [taken, open, gone, there, unread].every((id) => failedTries(id, 'implement') === 1), 90)
  await mergeAndDelete(taken)
  await mergeAndDelete(gone, undefined, 'merge commit')
  await merge(there, undefined, 'merge commit')
  await merge(unread, undefined, 'merge commit')
  await git(github().remote, ['update-ref', '-d', `refs/heads/system/${open}`])
  setGithub((s) => {
    delete s.mode
  })
  clock.ahead(10 * 60_000)
  wakeLane()
  const [one, other, asked] = [await finished(taken), await finished(open), await finished(unread)]
  assert.deepEqual([asked.status, failedTries(unread, 'implement')], ['succeeded', 1], `asks for no review: ${asked.reason}`)
  assert.deepEqual([one.status, failedTries(taken, 'implement'), requests(taken, 'review').length], ['succeeded', 1, 1], one.reason)
  assert.match(one.reason!, /was merged when its review was published$/)
  assert.equal(other.status, 'failed')
  assert.match(other.reason!, /in 3 tries: .*couldn't find remote ref/)
  for (const [id, branch] of [
    [gone, 'deleted'],
    [there, 'still there'],
  ] as const) {
    const view = await finished(id)
    assert.deepEqual(
      [view.status, failedTries(id, 'implement'), requests(id, 'review').length],
      ['failed', 2, 0],
      `merged by a merge commit, its branch ${branch}: ${view.reason}`,
    )
    assert.ok(
      view.reason!.endsWith(`the base branch dev already holds the head ${view.candidate!.commit} of the pull request, so there is no range left to review`),
      view.reason,
    )
  }
})

it('the review after a repair by another Account goes to one that wrote nothing, idle or only busy, else to the writer of the first change, also by a Host started since, and never to the one that repaired', {
  timeout: 300_000,
}, async (t) => {
  const { send, register, readers, restart } = await rounds(t)
  const signed = async (request: WorkerRequest): Promise<WorkerResult> => ({
    status: 'succeeded',
    change: await change(request.base!, `${request.step}.txt`, 'new\n', `system: ${request.step}\n\nWork: ${request.work}\nAttempt: ${request.attempt}`),
    report,
  })
  const using = (percentUsed: number) => async () => ({
    quota: {
      observedAt: new Date().toISOString(),
      windows: { five_hour: { percentUsed, resetsAt: new Date(Date.now() + 10 * 60_000).toISOString() } },
    },
  })
  /** The only one with a reading below its ceiling, so it comes first wherever it is not barred. */
  const repairer = () => register('second/1', { capabilities: ['develop.implement', 'review.finding', 'tier.economy'], quota: using(10) })
  const clean = (over: Partial<Worker> = {}) => register('clean/1', { capabilities: ['review.finding'], ...over })
  const leave = () => {
    for (const remove of readers.values()) remove()
  }
  /** A Work written by `writer/1` and repaired by `second/1`; at the end of the repair the readers leave, the first writer is back as `back/1`, and `then` says who else is there. `reviews` are the answers after that. */
  const repaired = (then: () => void, { reviews = [], ...plan }: Plan = {}) =>
    send({
      first: signed,
      reviews: [
        async () => {
          repairer()
          return verdictOf(1)
        },
        ...reviews,
      ],
      repairs: [
        async () => ({ status: 'failed', reason: 'signed out', unavailable: 'signed-out' }),
        async (request) => {
          leave()
          register('back/1', { login: 'writer/1', capabilities: ['review.finding'] })
          then()
          return signed(request)
        },
      ],
      ...plan,
    })
  const at = (id: string, step: string) =>
    work
      .show(id)!
      .steps.find((one) => one.id === step)!
      .attempts.map(({ worker }) => worker)
  const readByClean = async (id: string) => {
    const view = await finished(id)
    assert.deepEqual([view.status, at(id, 'repair-1'), at(id, 'review-1')], ['succeeded', ['writer/1', 'second/1'], ['clean/1']], view.reason)
    assert.doesNotMatch(told(view).body, /older part/)
  }

  // One that wrote nothing is idle.
  await readByClean(await repaired(() => void clean()))

  // It is only busy, with the review of another Work.
  await restart()
  leave()
  clean()
  const other = await send({ held: 'review' })
  assert.ok(await soon(() => requests(other, 'review').length > 0), JSON.stringify(work.show(other)))
  readers.set('reader/1', register('reader/1', { capabilities: ['review.finding'] }))
  readers.delete('reader/2')
  const waits = await repaired(() => {})
  assert.ok(
    await soon(() => /^an Account: clean\/1 runs 1 of 1 Attempts$/.test(work.show(waits)!.waiting ?? '') || requests(waits, 'review-1').length > 0),
    JSON.stringify(work.show(waits)),
  )
  assert.deepEqual(at(waits, 'review-1'), [])
  await work.cancel(other)
  await readByClean(waits)

  // It has tried the step: it gave no review that ends with the fixed line, or found the text too long, for its whole provider.
  for (const [why, answer, ...refs] of [
    ['no fixed line', 'No line.', 'clean/1'],
    ['too long', { reason: 'the text is too long', unavailable: 'too-long' }, 'clean/1', 'clean/2'],
  ] as const) {
    await restart()
    const tried = await finished(await repaired(() => refs.forEach((ref) => void register(ref, { capabilities: ['review.finding'] })), { reviews: [answer] }))
    const [first, ...later] = at(tried.id, 'review-1')
    assert.deepEqual([tried.status, first?.split('/')[0], later], ['succeeded', 'clean', ['back/1']], `${why}: ${tried.reason}`)
    assert.match(told(tried).parts.at(-1)!, /; its Account wrote an older part of the change$/, why)
  }

  // It is out of quota, though back within the hour, and another is signed out.
  await restart()
  const out = () => {
    clean({ quota: using(95) })
    register('away/1', { capabilities: ['review.finding'], quota: async () => ({ unavailable: 'signed-out' }) })
  }
  const id = await repaired(out, { held: 'review-1' })
  assert.ok(await soon(() => requests(id, 'review-1').length > 0 || work.show(id)!.status !== 'running'), JSON.stringify(work.show(id)))
  assert.deepEqual([at(id, 'repair-1'), at(id, 'review-1')], [['writer/1', 'second/1'], ['back/1']], work.show(id)!.reason)
  await restart()
  // The next Host has `writer/1`, which wrote the older part, the one that repaired, and the two that are out.
  leave()
  repairer()
  out()
  const done = await finished(id)
  assert.deepEqual([done.status, at(id, 'review-1')], ['succeeded', ['back/1', 'writer/1']], done.reason)
  assert.match(told(done).parts.at(-1)!, /; its Account wrote an older part of the change$/)
  assert.doesNotMatch(told(done).parts[0]!, /older part/)
})
