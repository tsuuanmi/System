/** A development Work goes on through its review and repairs until a review of its exact commit names no important finding. */
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import type { WorkView } from '@system/api'
import { git, resolve } from '@system/git'
import type { Worker, WorkerRequest, WorkerResult } from '../src/index.ts'
import { workflows } from '../src/workflows.ts'
import { SUMMARY } from '../src/publish.ts'
import {
  change,
  ctx,
  faultyGit,
  finished,
  gitHost,
  github,
  listPage,
  read,
  refused,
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
          if (!request.signal.aborted) await new Promise<void>((done) => request.signal.addEventListener('abort', () => done(), { once: true }))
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
  const unreadable = await send({ reviews: [{ reason: 'out of time' }, 'No line.'] })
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
    await work.publish(view.id)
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
    assert.match(repair!.continues!.say!, /^[^\n]*important finding[^\n]*$/)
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
    assert.deepEqual([pr(view).state, pr(view).comments], ['OPEN', []])
  })
})

test('a result that did not reach the pull request is published again by the Host itself, in 3 tries, and a branch that somebody else moved or deleted is refused at once', {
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

test('a Host stopped in the review and in the repair goes on with the same Works and posts nothing twice, and the writer keeps a place for the repair', {
  timeout: 300_000,
}, async (t) => {
  const { send, restart } = await rounds(t)
  const stopped = [await send({ reviews: [verdictOf(1)], held: 'review' }), await send({ reviews: [verdictOf(1)], held: 'repair-1' })]
  const [read, repaired] = stopped as [string, string]
  assert.ok(
    await soon(() => requests(read, 'review').length > 0 && requests(repaired, 'repair-1').length > 0),
    JSON.stringify(stopped.map((id) => work.show(id))),
  )
  // Of the 3 places of the writer the repair has one and another Work the second; the last is kept for the Work in its review.
  const other = await send({ held: 'implement' })
  assert.ok(await soon(() => requests(other, 'implement').length > 0))
  const later = await send()
  await soon(() => /^an Account/.test(work.show(later)!.waiting ?? '') || requests(later, 'implement').length > 0)
  assert.deepEqual(
    [work.show(later)!.waiting, requests(later, 'implement').length],
    [`an Account: writer/1 runs 2 of 3 Attempts, and keeps its last place for a repair of pull request #${work.show(read)!.publication!.number}`, 0],
  )
  await restart()
  for (const id of stopped) {
    const view = await finished(id)
    assert.equal(view.status, 'succeeded', view.reason)
    assert.equal(told(view).parts.length, 3)
    assert.equal(view.steps[3]!.attempts.at(-1)!.worker, 'writer/1')
    assert.equal(github().prs.filter((one: any) => one.headRefName === view.integration.branch).length, 1)
  }
  assert.equal((await finished(later)).status, 'succeeded')

  // No repair follows the last review, so no place is kept while it runs: three other Works have all three.
  const last = await send({ reviews: [verdictOf(1), verdictOf(1)], held: 'review-2' })
  assert.ok(await soon(() => requests(last, 'review-2').length > 0), work.show(last)!.reason)
  const others = [await send({ held: 'implement' }), await send({ held: 'implement' }), await send({ held: 'implement' })]
  assert.ok(await soon(() => others.every((id) => requests(id, 'implement').length > 0), 30), JSON.stringify(others.map((id) => work.show(id)!.waiting)))
})

test('a reader that gave no review is not asked again, and nobody who wrote any of the change reviews it; who wrote it last keeps a place while another review reads it', {
  timeout: 300_000,
}, async (t) => {
  const { send, register, readers } = await rounds(t)
  readers.get('reader/2')!()
  const alone = await finished(await send({ reviews: ['No line.'] }))
  assert.deepEqual([alone.status, alone.steps[2]!.attempts.length], ['failed', 1])
  assert.match(alone.reason!, /reader\/1 \(gave no review that ends with its fixed line\)/)

  // The writer is signed out, so a reader that can write repairs: neither may read the change after that.
  const both = { capabilities: ['develop.implement', 'review.finding', 'tier.economy'], concurrency: 2 }
  let beside = ''
  const passed = await finished(
    await send({
      reviews: [
        async (request) => {
          beside = await send(
            { held: 'review' },
            { tier: undefined, repository: undefined, ref: undefined, workflow: 'review', task: { title: 'Read it too', reviews: request.work } },
          )
          assert.ok(await soon(() => requests(beside, 'review').length > 0))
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

  // The other review still runs, so the login of the repair keeps a place for the next one, and the first writer none.
  assert.deepEqual([work.show(beside)!.status, passed.steps[3]!.attempts.map(({ worker }) => worker)], ['running', ['writer/1', 'third/1', 'second/1']])
  const held = await send({ held: 'implement' })
  assert.ok(await soon(() => requests(held, 'implement').length > 0))
  const later = await send()
  await soon(() => /^an Account/.test(work.show(later)!.waiting ?? '') || requests(later, 'implement').length > 0)
  assert.match(
    work.show(later)!.waiting ?? '',
    new RegExp(`second/1 runs 1 of 2 Attempts, and keeps its last place for a repair of pull request #${passed.publication!.number}$`),
  )
})

test('a pull request that is closed, merged, moved or may not be written to ends its Work at once, with the reason and nothing private in it', {
  timeout: 300_000,
}, async (t) => {
  const { send, register, restart } = await rounds(t)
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

  await t.test('closed before the repair starts again: no Worker is asked, and the finding is still said to be open', async () => {
    const cut = await send({ reviews: [verdictOf(1)], held: 'repair-1' })
    await soon(() => requests(cut, 'repair-1').length === 1)
    setPr(cut, 'CLOSED')
    await restart()
    const view = await finished(cut)
    assert.deepEqual([view.status, requests(cut, 'repair-1').length], ['failed', 1])
    assert.match(view.reason!, /is closed; it will not be replaced.*; 1 important finding is open/)
  })
})

test('a result whose branch cannot be made ends its Work with what is open, and is not published by hand', { timeout: 300_000 }, async (t) => {
  const { send } = await rounds(t)
  const taken =
    (branch: string, file: string) =>
    async (request: WorkerRequest): Promise<WorkerResult> => {
      await git(repo, ['branch', branch.replace('ID', request.work), request.base!.commit])
      return { status: 'succeeded', change: await change(request.base!, file), report }
    }
  const [first, repair] = [
    await send({ first: taken('system/ID', 'taken.txt') }),
    await send({ reviews: [verdictOf(1)], repairs: [taken('system/ID-repair-1', 'again.txt')] }),
  ]
  const views = [await finished(first), await finished(repair)] as const
  assert.deepEqual(
    views.map(({ status, integration }) => [status, integration.state]),
    [
      ['failed', 'pending'],
      ['failed', 'done'],
    ],
  )
  assert.match(views[1].reason!, /could not carry out the integrate move: .*; 1 important finding is open on pull request/)
  const remote = () => git(github().remote, ['for-each-ref'])
  const [refs, pulls] = [await remote(), github().prs.length]
  for (const id of [first, repair]) await assert.rejects(async () => work.publish(id), refused(/no finished candidate that passed its Check/))
  assert.deepEqual([await remote(), github().prs.length], [refs, pulls])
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

test('a repair that ran out of time goes on once from its kept files, one that left none ends the Work, and a stop of the Host then costs it no Attempt', {
  timeout: 300_000,
}, async (t) => {
  const { send, restart } = await rounds(t)
  const reason = 'attempt timed out after 60 minutes'
  let half = ''
  const cut = async (request: WorkerRequest): Promise<WorkerResult> => {
    const made = await change(request.base!, `half-${request.attempt}.txt`)
    half = made.commit
    return { status: 'failed', reason, timedOut: true, change: made }
  }
  const nothing = async (request: WorkerRequest): Promise<WorkerResult> => ({ status: 'failed', reason, timedOut: true, change: request.base! })
  const [once, twice, empty] = [
    await send({ reviews: [verdictOf(1)], repairs: [cut] }),
    await send({ reviews: [verdictOf(1)], repairs: [cut, cut] }),
    await send({ reviews: [verdictOf(1)], repairs: [nothing] }),
  ]
  const view = await finished(once)
  assert.equal(view.status, 'succeeded', view.reason)
  const [first, second] = requests(once, 'repair-1')
  assert.deepEqual(
    [view.steps[3]!.attempts.map(({ worker }) => worker), first!.kept, second!.kept],
    [['writer/1', 'writer/1'], undefined, view.steps[3]!.attempts[0]!.change!.commit],
  )
  assert.deepEqual(
    [second!.base!.commit, second!.continues],
    [first!.base!.commit, first!.continues],
    'on the reviewed commit, in the session that wrote the change',
  )
  const [ended, left] = [await finished(twice), await finished(empty)]
  assert.deepEqual(
    [ended, left].map(({ status, steps }) => [status, steps[3]!.attempts.length]),
    [
      ['failed', 2],
      ['failed', 1],
    ],
  )
  assert.match(ended.reason!, /an earlier Attempt of the step had already reached the time limit with a change; 1 important finding is open on pull request/)
  assert.ok(half)

  const stopped = await send({
    reviews: [verdictOf(1)],
    repairs: [
      async (request) => {
        work.holdMoves()
        return nothing(request)
      },
    ],
  })
  await soon(() => /cancelled|failed/.test(work.show(stopped)!.steps[3]?.attempts[0]?.status ?? ''))
  assert.equal(work.show(stopped)!.steps[3]!.attempts[0]!.status, 'cancelled')
  await restart()
  const after = await finished(stopped)
  assert.deepEqual([after.status, after.steps[3]!.attempts.length], ['succeeded', 2], after.reason)
})

test('a second review of one head goes to another Account, whichever of the two is inside its Work, and a review inside goes neither to the writer, also with another login, nor to one of an earlier Work its change goes on from', {
  timeout: 300_000,
}, async (t) => {
  const { send, register, readers, changeLogin } = await rounds(t)
  const review = async (of: string) =>
    (await submit({ repository: undefined, ref: undefined, workflow: 'review', task: { title: 'Read it too', reviews: of } })).work
  const readBy = (view: WorkView, step = 0) => view.steps[step]!.attempts.map(({ worker }) => worker)
  // By its quota the first is preferred to the second, and that to the third.
  const reader = (ref: string, percentUsed: number) =>
    register(ref, {
      capabilities: ['review.finding'],
      concurrency: 3,
      quota: async () => ({ quota: { observedAt: new Date().toISOString(), windows: { five_hour: { percentUsed } } } }),
    })
  for (const remove of readers.values()) remove()
  const left = [reader('first/1', 5), reader('second/1', 40)]
  const clean = await finished(await send())
  assert.deepEqual([readBy(clean, 2), readBy(await finished(await review(clean.id)))], [['first/1'], ['second/1']], 'after the one inside')

  // The Host is asked for a review of the head while the one inside, which then gives nothing to act on, still reads it.
  let beside = ''
  const both = await finished(
    await send({
      reviews: [
        async (request) => {
          beside = await review(request.work)
          await finished(beside)
          left.push(reader('third/1', 60))
          return 'No line.'
        },
      ],
    }),
  )
  assert.deepEqual([readBy(work.show(beside)!), readBy(both, 2)], [['second/1'], ['first/1', 'third/1']], 'beside it, and before the one inside')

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
          return signed('later.txt')(request)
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

test('a review and a repair that wait for an Account over its ceiling have it asked again by a timer of the Host, before its window resets', {
  timeout: 120_000,
}, async (t) => {
  const { send, register, readers } = await rounds(t)
  for (const remove of readers.values()) remove()
  // The clock of the record too: it stands still but for the ticks, and the timers of the Host run.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  /** An Account that is over its ceiling once told so, with a window that resets 50 minutes later: within the hour a step waits. */
  const metered = (ref: string, capabilities: string[]) => {
    const account = {
      asks: 0,
      resetsAt: '',
      over: () => {
        account.resetsAt = new Date(Date.now() + 50 * 60_000).toISOString()
      },
    }
    register(ref, {
      capabilities,
      quota: async () => {
        account.asks++
        return {
          quota: {
            observedAt: new Date().toISOString(),
            windows: { five_hour: account.resetsAt ? { percentUsed: 90, resetsAt: account.resetsAt } : { percentUsed: 5 } },
          },
        }
      },
    })
    return account
  }
  /** The Account has room again soon after it was asked. The lane, woken just before 30 minutes have passed, asks nobody: its own timer does. */
  const askedAgain = async (id: string, step: string, ref: string, account: ReturnType<typeof metered>) => {
    await soon(() => (work.show(id)!.waiting ?? '').includes(` for step ${step}, until `) || work.show(id)!.status !== 'running')
    assert.equal(work.show(id)!.waiting, `the Worker ${ref} for step ${step}, until ${account.resetsAt}`, work.show(id)!.reason)
    account.resetsAt = ''
    const { asks } = account
    t.mock.timers.tick(30 * 60_000 - 300)
    wakeLane()
    await new Promise((done) => setTimeout(done, 100))
    assert.deepEqual([account.asks, requests(id, step).length], [asks, 0], 'not asked before 30 minutes')
    t.mock.timers.tick(300)
    assert.ok(await soon(() => requests(id, step).length > 0, 10), `${step} did not start: ${work.show(id)!.waiting ?? work.show(id)!.reason}`)
    const view = await finished(id)
    assert.deepEqual([view.status, view.steps.find((one) => one.id === step)!.attempts.map(({ worker }) => worker)], ['succeeded', [ref]], view.reason)
  }
  const reader = metered('reader/3', ['review.finding'])
  reader.over()
  await askedAgain(await send(), 'review', 'reader/3', reader)

  const writer = metered('metered/1', ['develop.implement', 'tier.frontier'])
  const repaired = await send(
    {
      reviews: [
        async () => {
          // What was read of the Account before its Attempt is stale by the end of the review.
          writer.over()
          t.mock.timers.tick(11 * 60_000)
          return verdictOf(1)
        },
      ],
    },
    { tier: 'frontier' },
  )
  await askedAgain(repaired, 'repair-1', 'metered/1', writer)
})

test('a repair that queued past its hour for the login that wrote the change does not wait for the rest of that login, and waits for another Account that is back soon', {
  timeout: 120_000,
}, async (t) => {
  for (const spent of [false, true])
    await t.test(spent ? 'every Account over its ceiling' : 'the login rests and another Account is free', async (t) => {
      const { send, register } = await rounds(t)
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
      const { promise: gate, resolve: free } = Promise.withResolvers<void>()
      t.after(() => free())
      const inMinutes = (count: number) => new Date(Date.now() + count * 60_000).toISOString()
      const over = (resetsAt: string) => ({ quota: { observedAt: inMinutes(0), windows: { five_hour: { percentUsed: 90, resetsAt } } } })
      const writes = ['develop.implement', 'tier.frontier']
      let first: Awaited<ReturnType<NonNullable<Worker['quota']>>> = {}
      let second: typeof first = {}
      let looks = 0
      register('first/1', { capabilities: writes, quota: async () => first })
      const id = await send(
        {
          reviews: [
            async () => {
              // Its login is taken and another Account could make the repair: it waits for a place of its own login all the same.
              work.registerWorker({
                ref: 'holder/1',
                login: 'first/1',
                runtime: 'fake',
                get concurrency() {
                  looks += 1
                  return 1
                },
                capabilities: ['brainstorm.idea', 'brainstorm.synthesis'],
                run: async () => {
                  await gate
                  return { status: 'succeeded', text: 'An idea.' }
                },
              })
              const { work: held } = await work.submit({
                task: { title: 'Idea', goal: `Hold the login that wrote the change, ${spent ? 'then spent' : 'then resting'}.` },
                workflow: 'brainstorm',
              })
              await soon(() => work.show(held)!.steps[0]!.state === 'running')
              register('second/1', { capabilities: writes, quota: async () => second })
              return verdictOf(1)
            },
          ],
        },
        { tier: 'frontier' },
      )
      const says = async (said: string) => {
        await soon(() => work.show(id)!.waiting === said || work.show(id)!.status !== 'running', 10)
        assert.equal(work.show(id)!.waiting, said, work.show(id)!.reason)
      }
      await says('an Account: first/1 runs 1 of 1 Attempts, and wrote the change')
      // The clock moves only once the controller has looked at the taken login, and so has seen the repair queue.
      const before = looks
      wakeLane()
      assert.ok(await soon(() => looks > before, 10), 'the controller looked at the login')
      t.mock.timers.tick(61 * 60_000)
      first = spent ? over(inMinutes(300)) : { unavailable: 'overloaded' }
      const back = inMinutes(5)
      if (spent) second = over(back)
      free()
      if (spent) {
        // Routed like any step now, so the time it queued for that login is not counted in its hour.
        await says(`the Worker second/1 for step repair-1, until ${back}`)
        second = {}
        t.mock.timers.setTime(Date.parse(back))
        wakeLane()
      }
      await soon(() => requests(id, 'repair-1').length > 0, 10)
      assert.deepEqual(
        work
          .show(id)!
          .steps.find((step) => step.id === 'repair-1')!
          .attempts.map(({ worker }) => worker),
        ['second/1'],
        work.show(id)!.waiting,
      )
      assert.equal((await finished(id)).status, 'succeeded')
    })
})

test('each branch of a Work waits out a fault of its repository, and nothing of one is carried into the next', { timeout: 300_000 }, async (t) => {
  const { send } = await rounds(t)
  const faulty = faultyGit(t, repo)
  const after =
    (file: string, fault: () => void) =>
    async (request: WorkerRequest): Promise<WorkerResult> => {
      const made = await change(request.base!, file)
      fault()
      return { status: 'succeeded', change: made, report }
    }
  const id = await send({
    first: after('one.txt', faulty.failOnce),
    reviews: [verdictOf(1), verdictOf(1)],
    repairs: [after('two.txt', faulty.failOnce), after('three.txt', faulty.fail)],
  })
  await soon(
    () => (work.show(id)!.steps.at(-2)!.id === 'check-2' && /integrate move/.test(work.show(id)!.waiting ?? '')) || work.show(id)!.status !== 'running',
    90,
  )
  assert.match(work.show(id)!.waiting ?? work.show(id)!.reason!, /^the integrate move to be made again: .*the fault of this test/s)
  assert.deepEqual(steps(work.show(id)!).at(-2), ['check-2', 'succeeded', ['check']], 'the branch of the second repair')
  faulty.mend()
  const view = await finished(id)
  assert.equal(view.status, 'succeeded', view.reason)
  assert.equal(await resolve(repo, `refs/heads/system/${id}-repair-2`), view.candidate!.commit)
})

test('a repair that was pushed is not pushed again when only its comment failed, also when its pull request was merged with it and its branch deleted, one merged without it fails, also by a Host started since, and one too large to look through is tried once', {
  timeout: 300_000,
}, async (t) => {
  const { send, register, restart } = await rounds(t)
  const clock = heldClock(t)
  const all = Promise.withResolvers<void>()
  let waiting = 3
  const pushed = async (request: WorkerRequest): Promise<WorkerResult> => {
    const made = await change(request.base!, 'pushed.txt')
    if (--waiting === 0) {
      setGithub((s) => {
        s.mode = 'fail-render'
      })
      all.resolve()
    }
    await all.promise
    return { status: 'succeeded', change: made, report }
  }
  const ids = [
    await send({ reviews: [verdictOf(1)], repairs: [pushed] }),
    await send({ reviews: [verdictOf(1)], repairs: [pushed] }),
    await send({ reviews: [verdictOf(1)], repairs: [pushed] }),
  ]
  const [merged, reset, closed] = ids as [string, string, string]
  await soon(() => ids.every((id) => failedTries(id, 'repair-1') === 1), 90)
  for (const id of ids)
    assert.deepEqual([failedTries(id, 'repair-1'), await remoteHead(work.show(id)!)], [1, work.show(id)!.candidate!.commit], work.show(id)!.reason)
  await mergeAndDelete(merged)
  setPr(closed, 'CLOSED')
  const before = requests(reset, 'repair-1')[0]!.base!.commit
  await git(github().remote, ['update-ref', `refs/heads/system/${reset}`, before])
  setGithub((s) => {
    delete s.mode
  })
  // Only one form of the comment holds this value: it is written without any finding, and the repair says so.
  const removeForm = register('form/login', { capabilities: ['other'], secrets: async () => ['This text is shown as written'] })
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
    /^the comment on the reviews and repairs holds a credential of Worker form\/login[^]*; it was written without any finding$/,
  )
  removeForm()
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
  waiting = 2
  const both = Promise.withResolvers<void>()
  const last = async (request: WorkerRequest): Promise<WorkerResult> => {
    const made = await change(request.base!, `${request.work}.txt`)
    if (--waiting === 0) {
      setGithub((s) => {
        s.mode = 'fail-render'
      })
      both.resolve()
    }
    await both.promise
    return { status: 'succeeded', change: made, report }
  }
  const [withMore, without] = [await send({ reviews: [verdictOf(1)], repairs: [last] }), await send({ reviews: [verdictOf(1)], repairs: [last] })]
  await soon(() => [withMore, without].every((id) => failedTries(id, 'repair-1') === 1), 90)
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

test('a change whose pull request was opened and merged, and whose branch was deleted, before the Host had the answer goes on to its review, one merged by a merge commit ends without a review of nothing, and one whose pull request is open without its branch fails', {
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
  await soon(() => [taken, open, gone, there].every((id) => failedTries(id, 'implement') === 1), 90)
  await mergeAndDelete(taken)
  await mergeAndDelete(gone, undefined, 'merge commit')
  await merge(there, undefined, 'merge commit')
  await git(github().remote, ['update-ref', '-d', `refs/heads/system/${open}`])
  setGithub((s) => {
    delete s.mode
  })
  clock.ahead(10 * 60_000)
  wakeLane()
  const [one, other] = [await finished(taken), await finished(open)]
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
