/** The report is a pure function of the views of the Works and the state of each pull request. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkView } from '@system/api'
import { operations } from '@system/api'
import { report as build, type PullRequestState } from '../src/report.ts'

const SHA = 'a'.repeat(40)
type Step = WorkView['steps'][number]
type Attempt = Step['attempts'][number]
const worker = (attempt: Partial<Attempt> = {}, state: Step['state'] = 'succeeded'): Step => ({
  id: 'implement',
  kind: 'worker',
  state,
  attempts: [{ id: 'a', status: state === 'succeeded' ? 'succeeded' : 'failed', ...attempt }],
})
const check = (state: Step['state'], attempt: Partial<Attempt> = {}): Step => ({
  id: 'check',
  kind: 'check',
  state,
  attempts: [{ id: 'c', status: state === 'succeeded' ? 'succeeded' : 'failed', ...attempt }],
})
const verdict = (v: 'pass' | 'fail') => ({ verdict: v, subject: SHA, name: 'check', run: 'x', exitCode: v === 'pass' ? 0 : 1, timedOut: false, durationMs: 1 })
const view = (id: string, over: Partial<WorkView> = {}): WorkView => ({
  id,
  status: 'succeeded',
  workflow: { id: 'development', version: 1 },
  task: 't',
  steps: [worker(), check('succeeded')],
  integration: { state: 'done' },
  acceptance: 'unverified',
  events: 1,
  admittedAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
})
const opened = (id: string, number: number, over: Partial<WorkView> = {}) =>
  view(id, { publication: { attempts: [], number, url: `https://github.com/o/r/pull/${number}`, repository: 'o/r' }, ...over })
const usage = (n: number) => ({ inputTokens: n, outputTokens: 2 * n, costUsd: n / 10, durationMs: 1000 * n })
const none = new Map<string, PullRequestState>()
const BASE = { repository: '/r', commit: SHA, tree: SHA }
const first = (id: string, over: Partial<WorkView> = {}) => view(id, { base: BASE, ...over })
const report = ({ views, pullRequests, all }: { views: WorkView[]; pullRequests: Map<string, PullRequestState>; all?: WorkView[] }) =>
  build({ views, all: all ?? views, pullRequests })
const met = (...statuses: Array<'met' | 'unmet' | 'blocked' | 'check'>) => ({
  status: 'done' as const,
  reason: '',
  criteria: statuses.map((status, i) => ({ id: `c${i}`, status, evidence: 'e' })),
})

test('pull requests, repairs, accepted outcomes and time to merge come from the groups, and each Workflow gets what its Works took', () => {
  const views = [
    // A: merged after two repairs; one Attempt reported no usage.
    opened('A', 1, { steps: [worker({ usage: usage(1) }), check('succeeded')] }),
    view('A1', { repairs: 'A', steps: [worker({ usage: usage(2) }), check('succeeded')] }),
    view('A2', { repairs: 'A', steps: [worker({ usage: usage(3) }, 'failed'), { ...worker({ usage: usage(4) }), id: 'again' }, check('succeeded')] }),
    // B: merged without a repair; one Attempt reported nothing, one reported tokens and no cost.
    opened('B', 2, {
      admittedAt: '2026-12-02T00:00:00.000Z',
      steps: [worker(), { ...worker({ usage: { inputTokens: 0 } }), id: 'again' }, check('succeeded')],
    }),
    // C: still open. It cost something, and is no accepted outcome.
    opened('C', 3, { steps: [worker({ usage: usage(100) }), check('succeeded')] }),
    view('R', {
      workflow: { id: 'review', version: 1 },
      reviews: { work: 'A', number: 1, url: 'u', head: SHA, mergeBase: SHA },
      publication: { attempts: [], number: 1 },
      steps: [worker({ usage: usage(50) })],
    }),
    // A stored research Work that posted its result on a pull request: a destination and a number, and no candidate. It is counted under its Workflow and holds no pull request.
    view('Q', {
      workflow: { id: 'research', version: 4 },
      publication: {
        destination: { remote: 'origin', base: 'dev' },
        owner: 'Q',
        attempts: [],
        number: 9,
        url: 'https://github.com/o/r/pull/9',
        repository: 'o/r',
      },
      steps: [worker({ worker: 'muse-website/1', usage: usage(70) }), { ...worker({ worker: 'citations/quote', usage: usage(9) }), id: 'quote' }],
      integration: { state: 'none' },
    }),
    // D and E: merged after repairs inside the Work; a Coordinator had to ask for one more of E.
    opened('D', 4, {
      admittedAt: '2026-12-02T00:00:00.000Z',
      steps: [worker(), check('succeeded'), ...['repair-1', 'repair-2'].map((id) => ({ ...worker(), id }))],
    }),
    opened('E', 5, {
      admittedAt: '2026-12-02T00:00:00.000Z',
      steps: [
        worker(),
        check('succeeded'),
        { ...worker(), id: 'repair-1' },
        { ...worker({ status: 'failed', unavailable: 'quota' }, 'pending'), id: 'repair-2' },
      ],
    }),
    view('E1', { repairs: 'E', steps: [worker()] }),
    view('P', { workflow: { id: 'brainstorm', version: 1 }, status: 'running', steps: [worker({ usage: usage(60) })], integration: { state: 'none' } }),
  ]
  const states = new Map<string, PullRequestState>([
    ['A', { state: 'merged', mergedAt: '2026-12-01T10:00:00.000Z' }],
    ['B', { state: 'merged', mergedAt: '2026-12-02T02:00:00.000Z' }],
    ['C', { state: 'open' }],
    ['D', { state: 'merged', mergedAt: '2026-12-02T03:00:00.000Z' }],
    ['E', { state: 'merged', mergedAt: '2026-12-02T04:00:00.000Z' }],
  ])
  const result = report({ views, pullRequests: states })
  assert.deepEqual(result.works, {
    total: 11,
    byWorkflow: { development: 8, review: 1, research: 1, brainstorm: 1 },
    byStatus: { succeeded: 10, failed: 0, cancelled: 0, running: 1 },
  })
  assert.deepEqual(result.pullRequests, {
    recorded: 5,
    open: 1,
    merged: 4,
    closed: 0,
    mergedWithoutRepair: 1,
    mergedRepairedInside: 1,
    repairWorks: 6,
    repairsPerPullRequest: 6 / 5,
    unknown: [],
  })
  assert.deepEqual(result.acceptedOutcomes, {
    count: 4,
    inputTokens: 1 + 2 + 3 + 4,
    outputTokens: 2 * (1 + 2 + 3 + 4),
    costUsd: 1,
    durationMs: 10_000,
    attempts: 13,
    attemptsWithoutUsage: 8,
    attemptsWithoutCost: 1,
  })
  assert.deepEqual(result.timeToMerge, { count: 4, medianMs: 3.5 * 3600_000, longestMs: 10 * 3600_000 })
  const took = (workflow: string, works: number, attempts: number, n: number, without = 0) => ({
    workflow,
    works,
    attempts,
    inputTokens: n,
    outputTokens: 2 * n,
    costUsd: n / 10,
    durationMs: 1000 * n,
    attemptsWithoutUsage: without,
    attemptsWithoutCost: without,
  })
  assert.deepEqual(
    result.workflows,
    [
      took('brainstorm', 1, 1, 60),
      { ...took('development', 8, 14, 1 + 2 + 3 + 4 + 100, 1), attemptsWithoutUsage: 8 },
      took('research', 1, 1, 70),
      took('review', 1, 1, 50),
    ],
    'failed Attempts and repairs are in the sums, and the step the Host did itself is not',
  )
})

test('a pull request the git host could not give is listed with the reason and is in no count of a state', () => {
  const views = [opened('A', 1), opened('B', 2), opened('C', 3), view('D', { steps: [worker()], integration: { state: 'none' } })]
  const states = new Map<string, PullRequestState>([
    ['A', { state: 'closed' }],
    ['B', { state: 'unknown', reason: 'gh auth login' }],
  ])
  const result = report({ views, pullRequests: states })
  assert.deepEqual(result.pullRequests.unknown, [
    { work: 'B', url: 'https://github.com/o/r/pull/2', reason: 'gh auth login' },
    { work: 'C', url: 'https://github.com/o/r/pull/3', reason: 'the pull request was not read' },
  ])
  assert.deepEqual(
    [result.pullRequests.recorded, result.pullRequests.closed, result.pullRequests.merged, result.acceptedOutcomes.count, result.timeToMerge.count],
    [3, 1, 0, 0, 0],
  )
  assert.deepEqual(report({ views: [], pullRequests: none }).timeToMerge, { count: 0 })
})

test('a long list of unknown pull requests is cut, its last entry says how many are left out, and the reply fits the unchanged contract', () => {
  const views = Array.from({ length: 6000 }, (_, n) => opened(`w-${String(n).padStart(16, '0')}`, n + 1))
  const unknownFor = (reason: string, works = views) => {
    const result = report({ views: works, pullRequests: new Map(works.map((one) => [one.id, { state: 'unknown', reason }])) })
    // The contract has no field for the cut: a client that refuses every field it does not know reads the reply.
    operations['work.report'].result.parse(result)
    assert.ok(Buffer.byteLength(JSON.stringify(result, null, 2)) < 256 * 1024)
    const { recorded, open, merged, closed, unknown } = result.pullRequests
    const omitted = recorded - open - merged - closed - unknown.length
    return { unknown, omitted }
  }
  const reason = 'the git host did not name pull request 1 of o/r'
  const { unknown, omitted } = unknownFor(reason)
  assert.ok(unknown.length > 200 && omitted > 0, `${unknown.length} entries are shown`)
  assert.deepEqual(
    unknown.map(({ work }) => work),
    views.slice(0, unknown.length).map(({ id }) => id),
  )
  assert.ok(unknown.slice(0, -1).every((one) => one.reason === reason))
  assert.equal(unknown.at(-1)!.reason, `${reason}; ${omitted} more pull requests of unknown state are left out of this list`)

  // What `gh` wrote is the reason of each pull request of its repository, however long it is; three bytes a letter.
  const long = unknownFor('ệ'.repeat(100_000))
  assert.ok(long.unknown.length > 50)
  assert.match(long.unknown.at(-1)!.reason, new RegExp(`^ệ+…; ${long.omitted} more pull requests`))
  const one = unknownFor('ệ'.repeat(100_000), views.slice(0, 1))
  assert.match(one.unknown[0]!.reason, /^ệ+…$/, 'nothing is left out, and nothing says so')
  assert.equal(unknownFor('😀'.repeat(50_000), views.slice(0, 1)).unknown[0]!.reason, `${'😀'.repeat(149)}…`, 'no character is cut in its middle')

  // Two entries of 32 KiB each, most of it in letters of three bytes, are the longest list that is whole.
  const two = views.slice(0, 2)
  const besides = Buffer.byteLength(JSON.stringify(unknownFor('', two).unknown[0]))
  const fits = 'ệ'.repeat(10_000) + 'x'.repeat(32 * 1024 - 30_000 - besides)
  assert.deepEqual(
    unknownFor(fits, two).unknown.map((entry) => entry.reason),
    [fits, fits],
    'a list with room for all is given whole',
  )
  assert.ok(
    unknownFor(`${fits}x`, two).unknown.every((entry) => entry.reason.length === 300),
    'a list with a byte too much is cut',
  )
})

test('a long list of failures is grouped by reason and cut, says how many Works are left out, and the reply fits the unchanged contract', () => {
  const id = (n: number) => `w-${n.toString(16).padStart(16, '0')}`
  const failed = (reasons: string[], over: Partial<WorkView> = {}) =>
    reasons.map((reason, n) => view(id(n), { status: 'failed', reason, steps: [worker({}, 'failed')], ...over }))
  const failuresOf = (views: WorkView[]) => {
    const result = report({ views, pullRequests: none })
    // The contract has no field for the cut: a client that refuses every field it does not know reads the reply.
    operations['work.report'].result.parse(result)
    assert.ok(Buffer.byteLength(JSON.stringify(result, null, 2)) < 256 * 1024)
    return { failures: result.failures, omitted: result.works.byStatus.failed - result.failures.reduce((sum, { works }) => sum + works.length, 0) }
  }
  /** A word of its own for each number, which no pattern takes for a number. */
  const word = (n: number) => [...String(n)].map((digit) => 'abcdefghij'[Number(digit)]).join('')

  // Each reason is its own: the first ones stay, after the class that has one Work.
  const own = Array.from({ length: 6000 }, (_, n) => `${'the Worker could not be run '.repeat(8)}${word(n)}`)
  const verdictless = view('w-check', { status: 'failed', steps: [worker(), check('failed')], integration: { state: 'pending' } })
  const {
    failures: [first, ...others],
    omitted,
  } = failuresOf([...failed(own), verdictless])
  assert.deepEqual(first, { class: 'check-no-verdict', works: ['w-check'] })
  assert.ok(others.length > 100 && omitted === 6000 - others.length, `${others.length} entries are shown`)
  assert.deepEqual(
    others.map(({ works }) => works),
    others.map((_, n) => [id(n)]),
  )
  assert.deepEqual(
    others.map(({ reason }) => reason),
    own.slice(0, others.length).map((reason, n) => (n < others.length - 1 ? reason : `${reason}; ${omitted} more failed Works are left out of this list`)),
  )

  // One reason but for a number and an ID, and one said by more Works than the list has room for.
  const alike = failuresOf([...failed(own.slice(0, 1000)), ...failed(Array.from({ length: 4000 }, (_, n) => `no answer in 9 s, try ${n} of ${id(n)}`))])
    .failures[0]!
  assert.equal(alike.reason, 'no answer in 9 s, try <number> of <work>; 3980 more Works of this entry are left out')
  assert.deepEqual(
    alike.works,
    Array.from({ length: 20 }, (_, n) => id(n)),
  )
  const lost = failuresOf(failed(own, { steps: [worker({ status: 'lost' }, 'failed')] }))
  assert.deepEqual(lost.failures, [
    { class: 'attempt-lost', works: Array.from({ length: 20 }, (_, n) => id(n)), reason: '5980 more Works of this entry are left out' },
  ])

  const [long] = failuresOf(failed(['ệ'.repeat(100_000)])).failures
  assert.equal(long!.reason, `${'ệ'.repeat(299)}…`, 'nothing is left out, and nothing says so')
})

test('the work of a report grows with the Works and not with their square', () => {
  /** How often the report reads a field of a Work, over a store in which every kind of group grows. */
  const readsOver = (size: number) => {
    let reads = 0
    const views = Array.from({ length: size }, (_, n) => {
      const id = `w-${n}`
      const kind = n % 10
      const one =
        kind < 4
          ? { ...view(id, { status: 'failed' }), key: `schedule/${kind < 2 ? 'daily' : `one-${n}`}/${n}` }
          : kind < 6
            ? opened(id, n)
            : kind < 8
              ? view(id, { repairs: `w-${n - 2}` })
              : kind === 8
                ? view(id, { replay: `label-${n}` })
                : view(id, { project: `project-${n}` })
      return new Proxy(one, {
        get: (target, field) => {
          reads++
          return Reflect.get(target, field)
        },
      })
    })
    report({ views, pullRequests: none })
    return reads
  }
  const [small, large] = [readsOver(1000), readsOver(4000)]
  assert.ok(large < 5 * small, `four times the Works took ${large / small} times the reads`)

  /** The processor time over failures of which each has a reason of its own, the least of three. */
  const timeOver = (size: number) => {
    const views = Array.from({ length: size }, (_, n) => view(`w-${n}`, { status: 'failed', reason: `reason ${n}`, steps: [worker({}, 'failed')] }))
    return Math.min(
      ...[1, 2, 3].map(() => {
        const start = process.cpuUsage()
        report({ views, pullRequests: none })
        const { user, system } = process.cpuUsage(start)
        return user + system
      }),
    )
  }
  timeOver(2000)
  const [few, many] = [timeOver(2000), timeOver(32_000)]
  assert.ok(many < 64 * few, `sixteen times the failures took ${many / few} times the time`)
})

test('a Host with no recorded pull request gives no repairs per pull request, and the result fits the contract', () => {
  for (const views of [[], [view('D', { steps: [worker()], integration: { state: 'none' } })]]) {
    const result = report({ views, pullRequests: none })
    assert.equal(result.pullRequests.repairsPerPullRequest, 0)
    operations['work.report'].result.parse(result)
  }
})

test('criteria are counted over the first Works, from the last report each gave', () => {
  const views = [
    view('review', { workflow: { id: 'review', version: 1 }, steps: [worker({ report: met('met', 'met') })] }),
    view('brainstorm', { workflow: { id: 'brainstorm', version: 1 }, steps: [worker({ report: met('met') })] }),
    opened('opened', 1, { base: BASE, steps: [worker({ report: met('met', 'met', 'met') }), check('succeeded')] }),
    first('unmet', { status: 'failed', integration: { state: 'pending' }, steps: [worker({ report: met('met', 'unmet', 'check') }, 'failed')] }),
    first('silent', { status: 'failed', integration: { state: 'pending' }, steps: [worker({}, 'failed')] }),
    first('repair', { repairs: 'opened', steps: [worker({ report: met('met', 'met') })] }),
  ]
  assert.deepEqual(report({ views, pullRequests: none }).criteria, { declared: 6, met: 4, worksWithoutReport: 1 })
})

test('a failed Work falls in the class its record shows, and by its reason only where a repair nobody was asked for ended with its pull request or for want of a Worker', () => {
  const failed = (id: string, over: Partial<WorkView>) => view(id, { status: 'failed', reason: `reason of ${id}`, integration: { state: 'pending' }, ...over })
  const unmet = { status: 'done' as const, reason: '', criteria: [{ id: 'a', status: 'unmet' as const, evidence: 'e' }] }
  const reads = (state: Step['state'], id = 'review'): Step => ({ ...worker({}, state), id, ...(state === 'pending' ? { attempts: [] } : {}) })
  const repaired = [reads('succeeded'), { ...worker(), id: 'repair-1' }, { ...check('succeeded'), id: 'check-1' }, reads('pending', 'review-1')]
  /** `tried` is the last try to publish: its step and how it ended. */
  const inside = (id: string, tried?: [step: string, outcome: 'opened' | 'failed'], after: Step[] = [reads('pending')]) =>
    failed(id, {
      steps: [worker(), check('succeeded'), ...after],
      integration: { state: after.length > 1 ? 'done' : 'pending' },
      publication: { attempts: tried ? [{ at: '2026-12-01T00:00:00.000Z', step: tried[0], outcome: tried[1] }] : [] },
    })
  const views = [
    failed('criterion', { steps: [worker({ report: unmet }, 'failed')] }),
    failed('check-fail', { steps: [worker(), check('failed')], check: verdict('fail'), integration: { state: 'blocked' } }),
    failed('check-none', { steps: [worker(), check('failed')] }),
    failed('lost', { steps: [worker({ status: 'lost' }, 'failed')] }),
    failed('lost-check', { steps: [worker(), check('failed', { status: 'lost' })] }),
    failed('no-worker', {
      steps: [
        { id: 'implement', kind: 'worker', state: 'pending', attempts: [{ id: 'a', status: 'failed', unavailable: 'quota' }] },
        { id: 'check', kind: 'check', state: 'pending', attempts: [] },
      ],
    }),
    failed('branch', { steps: [worker(), check('succeeded')] }),
    failed('not-captured', { steps: [worker({ report: met('met', 'check'), reason: 'could not capture the change' }, 'failed')] }),
    failed('crash', { steps: [worker({ reason: 'the Worker could not be run: boom' }, 'failed')] }),
    failed('crash-too', { steps: [worker({ reason: 'the Worker could not be run: boom' }, 'failed')], reason: 'the Worker could not be run: boom' }),
    failed('slow', { steps: [worker({}, 'failed')], reason: 'no answer in 3 s' }),
    failed('slower', { steps: [worker({}, 'failed')], reason: 'no answer in 4 s' }),
    // Works that review their own change: a step that waits is no want of a Worker while the result before it is not on the pull request.
    inside('review-waits', ['implement', 'opened']),
    inside('no-branch', undefined),
    inside('not-published', ['implement', 'failed']),
    inside('no-branch-again', ['review', 'opened'], repaired),
    inside('closed', ['review', 'opened'], [reads('succeeded'), { ...worker({}, 'pending'), id: 'repair-1', attempts: [] }]),
    {
      ...inside('nobody', ['review', 'opened'], [reads('succeeded'), { ...worker({}, 'pending'), id: 'repair-1', attempts: [] }]),
      reason: 'step repair-1 failed: no Worker is left for develop.implement: a/1 (signed out); 1 important finding is open',
    },
    inside('writer-away', ['review', 'opened'], [reads('succeeded'), { ...worker({ unavailable: 'quota' }, 'pending'), id: 'repair-1' }]),
    view('fine'),
  ]
  assert.deepEqual(report({ views, pullRequests: none }).failures, [
    { class: 'criterion-not-met', works: ['criterion'] },
    { class: 'check-failed', works: ['check-fail'] },
    { class: 'check-no-verdict', works: ['check-none'] },
    { class: 'attempt-lost', works: ['lost', 'lost-check'] },
    { class: 'no-worker', works: ['no-worker', 'review-waits', 'nobody', 'writer-away'] },
    { class: 'branch-not-made', works: ['branch', 'no-branch', 'no-branch-again'] },
    { class: 'other', works: ['not-captured'], reason: 'reason of not-captured' },
    { class: 'other', works: ['crash'], reason: 'reason of crash' },
    { class: 'other', works: ['crash-too'], reason: 'the Worker could not be run: boom' },
    { class: 'other', works: ['slow'], reason: 'no answer in 3 s' },
    { class: 'other', works: ['slower'], reason: 'no answer in 4 s' },
    { class: 'other', works: ['not-published'], reason: 'reason of not-published' },
    { class: 'other', works: ['closed'], reason: 'reason of closed' },
  ])
})

test('replays are counted apart by label and are in none of the other figures', () => {
  const base = [
    opened('A', 1, { base: BASE, steps: [worker({ usage: usage(1), report: met('met', 'met') }), check('succeeded')] }),
    first('B', { status: 'failed', reason: 'x', steps: [worker({ report: met('met', 'unmet') }, 'failed')], integration: { state: 'none' } }),
  ]
  const states = new Map<string, PullRequestState>([['A', { state: 'merged', mergedAt: '2026-12-01T10:00:00.000Z' }]])
  const replays = [
    first('R1', { replay: 'a', check: verdict('pass'), steps: [worker({ usage: usage(2), report: met('met', 'met', 'met') }), check('succeeded')] }),
    first('R2', {
      replay: 'a',
      status: 'failed',
      reason: 'y',
      steps: [
        {
          ...worker({ usage: { inputTokens: 4, outputTokens: 8, durationMs: 1000 }, report: met('met', 'unmet') }, 'failed'),
          attempts: [
            { id: 'a', status: 'failed' },
            { id: 'b', status: 'failed', usage: { inputTokens: 4, outputTokens: 8, durationMs: 1000 }, report: met('met', 'unmet') },
          ],
        },
      ],
    }),
    first('R3', { replay: 'b', status: 'running', steps: [worker()], integration: { state: 'pending' } }),
  ]
  const plain = report({ views: base, pullRequests: states })
  const result = report({ views: [...base, ...replays], all: [...base, ...replays], pullRequests: states })
  operations['work.report'].result.parse(result)
  assert.deepEqual({ ...result, replays: [] }, plain)
  assert.deepEqual(plain.replays, [])
  assert.deepEqual(result.replays, [
    {
      label: 'a',
      works: 2,
      byStatus: { succeeded: 1, failed: 1, cancelled: 0, running: 0 },
      failed: ['R2'],
      criteria: { declared: 5, met: 4, worksWithoutReport: 0 },
      checksPassed: 1,
      cost: { count: 2, inputTokens: 6, outputTokens: 12, costUsd: 0.2, durationMs: 3000, attempts: 3, attemptsWithoutUsage: 1, attemptsWithoutCost: 1 },
    },
    {
      label: 'b',
      works: 1,
      byStatus: { succeeded: 0, failed: 0, cancelled: 0, running: 1 },
      failed: [],
      criteria: { declared: 0, met: 0, worksWithoutReport: 1 },
      checksPassed: 0,
      cost: { count: 1, inputTokens: 0, outputTokens: 0, costUsd: 0, durationMs: 0, attempts: 1, attemptsWithoutUsage: 1, attemptsWithoutCost: 0 },
    },
  ])
})

test('each Worker gets its Attempts by how they ended, the times it was unavailable by kind, and its median duration', () => {
  const ms = (durationMs: number) => ({ durationMs })
  const views = [
    view('A', {
      workflow: { id: 'research', version: 7 },
      integration: { state: 'none' },
      steps: [
        { id: 'a.report', kind: 'worker', state: 'succeeded', attempts: [{ id: '1', status: 'succeeded', worker: 'muse-website/1', usage: ms(30) }] },
        {
          id: 'synthesis',
          kind: 'worker',
          state: 'succeeded',
          attempts: [
            { id: '2', status: 'failed', worker: 'muse-website/1', unavailable: 'quota', usage: ms(10) },
            { id: '3', status: 'succeeded', worker: 'gemini-website/1', usage: ms(40) },
          ],
        },
      ],
    }),
    view('B', {
      status: 'failed',
      reason: 'x',
      integration: { state: 'none' },
      steps: [
        {
          id: 'synthesis',
          kind: 'worker',
          state: 'failed',
          attempts: [
            { id: '4', status: 'failed', worker: 'muse-website/1', usage: ms(20) },
            { id: '5', status: 'lost', worker: 'gemini-website/1' },
          ],
        },
      ],
    }),
    view('R', { replay: 'a', steps: [worker({ worker: 'muse-website/1' })] }),
  ]
  const result = report({ views, pullRequests: none })
  operations['work.report'].result.parse(result)
  assert.deepEqual(
    result.workers,
    [
      { worker: 'gemini-website/1', attempts: 2, byStatus: { succeeded: 1, lost: 1 }, unavailable: {}, medianDurationMs: 40 },
      { worker: 'muse-website/1', attempts: 3, byStatus: { succeeded: 1, failed: 2 }, unavailable: { quota: 1 }, medianDurationMs: 20 },
    ],
    "a replay is in no Worker's figures, and an Attempt without a duration is in no median",
  )
})

test('Schedules group Firings with their retry, count running Works apart and time only ended Works', () => {
  const scheduled = (id: string, key: string, status: WorkView['status'], minutes: number) => ({
    ...view(id, { status }),
    key,
    ...(status === 'running' ? {} : { endedAt: new Date(Date.parse('2026-12-01T00:00:00Z') + minutes * 60_000).toISOString() }),
  })
  const views = [
    scheduled('a', 'schedule/daily/0', 'failed', 1),
    scheduled('ar', 'schedule/daily/0/retry', 'succeeded', 2),
    { ...scheduled('b', 'schedule/daily/1', 'failed', 3), steps: [worker(), check('failed')], check: verdict('fail') },
    {
      ...scheduled('br', 'schedule/daily/1/retry', 'failed', 4),
      reason: 'words of a Worker',
      endedBy: 'synthesis',
      steps: [worker(), { ...worker({}, 'failed'), id: 'synthesis' }],
    },
    scheduled('c', 'schedule/daily/2', 'failed', 5),
    scheduled('cr', 'schedule/daily/2/retry', 'running', 0),
    scheduled('d', 'schedule/daily/3', 'succeeded', 6),
    scheduled('e', 'schedule/weekly/0', 'running', 0),
    scheduled('bad', 'schedule/daily/4/extra', 'succeeded', 90),
    view('ordinary'),
    { ...scheduled('replay', 'schedule/daily/9', 'succeeded', 90), replay: 'trial' },
  ]
  const result = report({ views, pullRequests: none })
  assert.deepEqual(result.schedules, [
    {
      name: 'daily',
      questionsEnded: 3,
      firstFailures: 2,
      unanswered: 1,
      cancelled: 0,
      pendingQuestions: 1,
      failedPendingQuestions: 1,
      retries: 3,
      running: 1,
      duration: { count: 6, medianMs: 210_000, p95Ms: 360_000, longestMs: 360_000 },
      failures: { other: 3, 'check-failed': 1 },
      otherSteps: { '(no failed step)': 2, synthesis: 1 },
    },
    {
      name: 'weekly',
      questionsEnded: 0,
      firstFailures: 0,
      unanswered: 0,
      cancelled: 0,
      pendingQuestions: 1,
      failedPendingQuestions: 0,
      retries: 0,
      running: 1,
      duration: { count: 0 },
      failures: {},
      otherSteps: {},
    },
  ])
  assert.deepEqual(result.scheduleDuration, result.schedules[0]!.duration, 'pooled duration excludes ordinary Works and includes retries')
  // A retry admitted outside the window still settles the Question of its first Work.
  const cross = report({ views: [views[0]!], all: views, pullRequests: none })
  assert.equal(cross.schedules[0]?.questionsEnded, 1)
  assert.equal(cross.schedules[0]?.unanswered, 0)
  const many = Array.from({ length: 20 }, (_, i) => scheduled(`n${i}`, `schedule/${i % 2 ? 'odd' : 'even'}/${i}`, 'succeeded', i + 1))
  const pooled = report({ views: many, pullRequests: none })
  assert.deepEqual(pooled.scheduleDuration, { count: 20, medianMs: 630_000, p95Ms: 1_140_000, longestMs: 1_200_000 })
  const abandoned = scheduled('abandoned', 'schedule/daily-watch/9', 'failed', 7)
  const later = scheduled('later', 'schedule/daily-watch/10', 'running', 0)
  const distractors = [
    scheduled('earlier', 'schedule/daily-watch/8', 'succeeded', 1),
    scheduled('other', 'schedule/other/11', 'succeeded', 1),
    scheduled('retry-only', 'schedule/daily-watch/11/retry', 'succeeded', 1),
    { ...scheduled('replay-later', 'schedule/daily-watch/12', 'succeeded', 1), replay: 'trial' },
  ]
  assert.deepEqual(
    report({ views: [abandoned], pullRequests: none }).schedules.map((schedule) => schedule.name),
    ['daily-watch'],
    'hyphenated Schedule names are included',
  )
  for (const inPeriod of [false, true]) {
    const ended = report({ views: inPeriod ? [abandoned, later] : [abandoned], all: [...distractors, later, abandoned], pullRequests: none }).schedules[0]!
    assert.deepEqual(
      [ended.questionsEnded, ended.firstFailures, ended.unanswered, ended.pendingQuestions],
      [1, 1, 1, inPeriod ? 1 : 0],
      'a later first Firing settles a failure without retry, even outside the window',
    )
  }
  const pending = report({ views: [abandoned], all: [abandoned, ...distractors], pullRequests: none }).schedules[0]!
  assert.equal(pending.failedPendingQuestions, 1, 'a failed first Work awaiting a retry is visible apart from other pending Questions')
  assert.equal(pending.questionsEnded, 0, 'earlier Firings, other Schedules, retries and replays cannot settle it')
  operations['work.report'].result.parse(result)
  // A cancelled Question has ended, whichever of its Works was cancelled, and is told apart from the failed and the unanswered.
  const ended = report({
    views: [
      scheduled('s', 'schedule/watch/0', 'cancelled', 1),
      scheduled('t', 'schedule/watch/1', 'failed', 2),
      scheduled('tr', 'schedule/watch/1/retry', 'cancelled', 3),
    ],
    pullRequests: none,
  })
  assert.deepEqual(ended.schedules, [
    {
      name: 'watch',
      questionsEnded: 2,
      firstFailures: 1,
      unanswered: 0,
      cancelled: 2,
      pendingQuestions: 0,
      failedPendingQuestions: 0,
      retries: 1,
      running: 0,
      duration: { count: 3, medianMs: 120_000, p95Ms: 180_000, longestMs: 180_000 },
      failures: { other: 1 },
      otherSteps: { '(no failed step)': 1 },
    },
  ])
  assert.deepEqual([ended.works.byStatus, ended.failures.map(({ works }) => works)], [{ succeeded: 0, failed: 1, cancelled: 2, running: 0 }, [['t']]])
})

test('each Project gets its direct and Schedule Works, their wait for the first dispatch, and its Worker Attempts by provider', () => {
  const minutes = (n: number) => new Date(Date.parse('2026-12-01T00:00:00.000Z') + n * 60_000).toISOString()
  const of = (
    id: string,
    project: string | undefined,
    status: WorkView['status'],
    dispatched: number | undefined,
    steps: Step[],
    over: { key?: string; replay?: string; workflow?: WorkView['workflow'] } = {},
  ) => ({
    ...view(id, { status, steps, ...(project === undefined ? {} : { project }) }),
    ...(dispatched === undefined ? {} : { dispatchedAt: minutes(dispatched) }),
    ...over,
  })
  const scheduled = (n: number) => ({ key: `schedule/daily/${n}` })
  const live: Step = { id: 'implement', kind: 'worker', state: 'running', attempts: [{ id: 'l', status: 'running', worker: 'muse-website/1' }] }
  const views = [
    of('a1', 'beta', 'succeeded', 10, [worker({ worker: 'codex/1', usage: usage(1) }), check('succeeded')]),
    of('a2', 'beta', 'running', 30, [live]),
    of('a3', 'beta', 'running', undefined, []),
    // Between two steps: dispatched, and no Attempt runs now. Its first Attempt told no tokens, the others told 0.
    of(
      's1',
      'beta',
      'running',
      1,
      [{ durationMs: 500 }, { inputTokens: 0, outputTokens: 0, durationMs: 250 }, { outputTokens: 0 }].map((usage) => worker({ worker: 'codex/2', usage })),
      scheduled(0),
    ),
    of('s2', 'beta', 'failed', 3, [worker({ worker: 'codex/1' }, 'failed')], { key: 'schedule/daily/0/retry' }),
    // Its Check runs: it does not wait, though no Attempt of a Worker runs.
    of('b3', 'alpha', 'running', 9, [worker(), check('running', { status: 'running' })]),
    of('b1', 'alpha', 'succeeded', 5, [worker({ worker: 'operations/measure', usage: usage(9) }), worker({ worker: 'codex/1', usage: usage(2) })]),
    // A stored Work of `engineering`, which is no Workflow of this release.
    of('b2', 'alpha', 'succeeded', 7, [worker({ worker: 'citations/note', usage: usage(9) }), worker({ worker: 'engineering/measure', usage: usage(9) })], {
      ...scheduled(1),
      workflow: { id: 'engineering', version: 2 },
    }),
    of('n1', undefined, 'succeeded', 2, [worker({ worker: 'codex/1', usage: usage(3) })]),
    of('r1', 'beta', 'running', 90, [live], { replay: 'trial' }),
  ]
  const result = report({ views, pullRequests: none })
  operations['work.report'].result.parse(result)
  const waited = (...ms: number[]) =>
    ms.length === 0
      ? { count: 0 }
      : { count: ms.length, medianMs: (ms.reduce((a, b) => a + b) / ms.length) * 60_000, p95Ms: ms.at(-1)! * 60_000, longestMs: ms.at(-1)! * 60_000 }
  const group = (works: number, running: number, waiting: number, ...ms: number[]) => ({ works, running, waiting, toFirstDispatch: waited(...ms) })
  const spent = (provider: string, attempts: number, n: number, over: object = {}) => ({
    provider,
    attempts,
    inputTokens: n,
    outputTokens: 2 * n,
    costUsd: n / 10,
    durationMs: 1000 * n,
    attemptsWithoutUsage: 0,
    attemptsWithoutCost: 0,
    ...over,
  })
  assert.deepEqual(result.projects, [
    { project: 'alpha', direct: group(2, 1, 0, 5, 9), scheduled: group(1, 0, 0, 7), providers: [spent('codex', 1, 2)] },
    {
      project: 'beta',
      direct: group(3, 2, 1, 10, 30),
      scheduled: group(2, 1, 1, 1, 3),
      providers: [
        spent('codex', 5, 1, { durationMs: 1750, attemptsWithoutUsage: 2, attemptsWithoutCost: 3 }),
        spent('muse-website', 1, 0, { attemptsWithoutUsage: 1 }),
      ],
    },
    { project: null, direct: group(1, 0, 0, 2), scheduled: group(0, 0, 0), providers: [spent('codex', 1, 3)] },
  ])
})
