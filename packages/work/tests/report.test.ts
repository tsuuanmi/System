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

test('pull requests, repairs and accepted outcomes come from the groups, and each Workflow gets what its Works took', () => {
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
    attemptsWithoutUsage: 9,
    attemptsWithoutCost: 9,
    attemptsWithoutDuration: 9,
  })
  // Eight without any usage, and the one of B that gave its input tokens alone.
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
    attemptsWithoutDuration: without,
  })
  assert.deepEqual(
    result.workflows,
    [took('brainstorm', 1, 1, 60), took('development', 8, 14, 1 + 2 + 3 + 4 + 100, 9), took('research', 1, 1, 70), took('review', 1, 1, 50)],
    'failed Attempts and repairs are in the sums, and the step the Host did itself is not',
  )
})

test('each sum holds what is known, and counts apart the Attempts of which it is not', () => {
  const { durationMs: _, ...timeless } = usage(2)
  const { outputTokens: __, ...half } = usage(4)
  const steps = [worker(), worker({ usage: timeless }), worker({ usage: { durationMs: 7 } }), worker({ usage: half }), worker({ usage: usage(8) })]
  const tookOf = (steps: Step[]) => report({ views: [view('A', { steps })], pullRequests: none }).workflows![0]
  const took = tookOf(steps)
  assert.deepEqual(took, {
    workflow: 'development',
    works: 1,
    attempts: 5,
    inputTokens: 2 + 4 + 8,
    outputTokens: 4 + 16,
    costUsd: 0.2 + 0.4 + 0.8,
    durationMs: 7 + 4000 + 8000,
    // The one without usage and the one with a duration alone; of tokens, the one that lacks half of them too.
    attemptsWithoutUsage: 3,
    attemptsWithoutCost: 2,
    attemptsWithoutDuration: 2,
  })

  // Each ran from 08:00 to 08:10 by the Host's record, which counts only where the Runtime gave no duration.
  const times = { startedAt: '2026-12-01T08:00:00.000Z', endedAt: '2026-12-01T08:10:00.000Z' }
  const timeOf = (attempt: Partial<Attempt>) => {
    const { durationMs, attemptsWithoutDuration } = tookOf([worker({ status: 'failed', ...times, ...attempt }, 'failed')])!
    return [durationMs, attemptsWithoutDuration]
  }
  assert.deepEqual(timeOf({}), [600_000, 0], 'cut off, without any usage')
  assert.deepEqual(timeOf({ usage: timeless }), [600_000, 0], 'with a usage that has no duration')
  assert.deepEqual(timeOf({ usage: { durationMs: 7 } }), [7, 0])
  assert.deepEqual(timeOf({ usage: { durationMs: 0 } }), [0, 0], 'none is a duration too')
  assert.deepEqual(timeOf({ status: 'lost' }), [0, 1], 'the end of a lost one is when it was found')
  assert.deepEqual(timeOf({ status: 'running', endedAt: undefined }), [0, 1])
  assert.deepEqual(timeOf({ endedAt: '2026-12-01T07:59:00.000Z' }), [0, 1], 'the clock was set back')
})

test('a pull request the git host could not give is listed with the reason and is in no count of a state', () => {
  const views = [opened('A', 1), opened('B', 2), opened('C', 3), view('D', { steps: [worker()], integration: { state: 'none' } })]
  const states = new Map<string, PullRequestState>([
    ['A', { state: 'closed' }],
    ['B', { state: 'unknown', reason: 'gh auth login' }],
  ])
  const result = report({ views, pullRequests: states })
  assert.deepEqual(result.pullRequests.unknown, [
    { reason: 'gh auth login', count: 1, works: ['B'] },
    { reason: 'the pull request was not read', count: 1, works: ['C'] },
  ])
  assert.deepEqual([result.pullRequests.recorded, result.pullRequests.closed, result.pullRequests.merged, result.acceptedOutcomes.count], [3, 1, 0, 0])
})

test('failures and unknown pull requests are grouped by reason, with a count and the first Works, and stay small however many there are', () => {
  const id = (n: number) => `w-${n.toString(16).padStart(16, '0')}`
  const ids = (length: number, from = 0) => Array.from({ length }, (_, n) => id(from + n))
  const failed = (reasons: string[], over: Partial<WorkView> = {}) =>
    reasons.map((reason, n) => view(id(n), { status: 'failed', reason, steps: [worker({}, 'failed')], ...over }))
  const failuresOf = (views: WorkView[]) => report({ views, pullRequests: none }).failures
  /** A word of its own for each number, which no pattern takes for a number. */
  const word = (n: number) => [...String(n)].map((digit) => 'abcdefghij'[Number(digit)]).join('')

  // Few or many, they are grouped alike: here one reason but for a number and an ID.
  for (const [many, shown] of [
    [2, 2],
    [21, 20],
    [6000, 20],
  ] as const) {
    assert.deepEqual(failuresOf(failed(ids(many).map((one, n) => `no answer in 9 s, try ${n} of ${one}`))), [
      { class: 'other', reason: 'no answer in 9 s, try <number> of <work>', count: many, works: ids(shown) },
    ])
    assert.deepEqual(failuresOf(failed(ids(many), { steps: [worker({ status: 'lost' }, 'failed')] })), [
      { class: 'attempt-lost', count: many, works: ids(shown) },
    ])
  }
  assert.equal(failuresOf(failed(['ệ'.repeat(100_000)]))[0]!.reason, `${'ệ'.repeat(299)}…`)

  // Each reason is its own and as long as JSON makes it: the last entry stands for all that have no room.
  const own = Array.from({ length: 6000 }, (_, n) => `${word(n)} ${'\u0001'.repeat(1000)}`)
  const verdictless = view('w-check', { status: 'failed', steps: [worker(), check('failed')], integration: { state: 'pending' } })
  const openers = own.map((_, n) => opened(id(6000 + n), n + 1))
  const states = new Map(openers.map((one, n) => [one.id, { state: 'unknown' as const, reason: own[n]! }]))
  const result = operations['work.report'].result.parse(report({ views: [...failed(own), verdictless, ...openers], pullRequests: states }))
  assert.ok(Buffer.byteLength(JSON.stringify(result, null, 2)) < 256 * 1024)
  const { failures } = result
  const { unknown } = result.pullRequests
  assert.deepEqual(failures[0], { class: 'check-no-verdict', count: 1, works: ['w-check'] }, 'a class without a reason comes first')
  assert.deepEqual(failures[1]!.works, [id(0)])
  assert.deepEqual([failures.length, unknown.length], [30, 30])
  assert.deepEqual(failures.at(-1), { class: 'other', reason: '5972 other reasons', count: 5972, works: ids(20, 28) })
  assert.deepEqual(unknown.at(-1), { reason: '5971 other reasons', count: 5971, works: ids(20, 6029) })
  assert.deepEqual(
    failuresOf(failed(own.slice(0, 30))).at(-1),
    { ...failures[1]!, reason: `${word(29)} ${'\u0001'.repeat(296)}…`, works: [id(29)] },
    'thirty reasons have room',
  )
})

test('a failed Work falls in the class its record shows, and by its reason only where a repair nobody was asked for ended with its pull request or for want of a Worker', () => {
  const failed = (id: string, over: Partial<WorkView>) => view(id, { status: 'failed', reason: `reason of ${id}`, integration: { state: 'pending' }, ...over })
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
    failed('criterion', { steps: [worker({ report: met('met', 'unmet') }, 'failed')] }),
    failed('blocked', { steps: [worker({ report: met('met', 'blocked') }, 'failed')] }),
    // Another Worker may meet the one, and none the other.
    failed('both', { steps: [worker({ report: met('unmet', 'blocked', 'unmet') }, 'failed')] }),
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
  const { failures } = operations['work.report'].result.parse(report({ views, pullRequests: none }))
  assert.deepEqual(failures, [
    { class: 'no-worker', count: 4, works: ['no-worker', 'review-waits', 'nobody', 'writer-away'] },
    { class: 'branch-not-made', count: 3, works: ['branch', 'no-branch', 'no-branch-again'] },
    { class: 'criterion-blocked', count: 2, works: ['blocked', 'both'] },
    { class: 'attempt-lost', count: 2, works: ['lost', 'lost-check'] },
    { class: 'criterion-not-met', count: 1, works: ['criterion'] },
    { class: 'check-failed', count: 1, works: ['check-fail'] },
    { class: 'check-no-verdict', count: 1, works: ['check-none'] },
    { class: 'other', reason: 'no answer in <number> s', count: 2, works: ['slow', 'slower'] },
    { class: 'other', reason: 'reason of not-captured', count: 1, works: ['not-captured'] },
    { class: 'other', reason: 'reason of crash', count: 1, works: ['crash'] },
    { class: 'other', reason: 'the Worker could not be run: boom', count: 1, works: ['crash-too'] },
    { class: 'other', reason: 'reason of not-published', count: 1, works: ['not-published'] },
    { class: 'other', reason: 'reason of closed', count: 1, works: ['closed'] },
  ])
})

test('replays are counted apart by label and are in none of the other figures', () => {
  const base = [opened('A', 1, { steps: [worker({ usage: usage(1) }), check('succeeded')] })]
  const replay = first('R', { replay: 'a', check: verdict('pass'), steps: [worker({ usage: usage(2), report: met('met', 'unmet') }), check('succeeded')] })
  const plain = report({ views: base, pullRequests: none })
  const result = report({ views: [...base, replay], pullRequests: none })
  assert.deepEqual({ ...result, replays: [] }, plain)
  assert.deepEqual(
    result.replays.map(({ label, works, criteria, checksPassed, cost }) => [label, works, criteria.declared, criteria.met, checksPassed, cost.inputTokens]),
    [['a', 1, 2, 1, 1, 2]],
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
  const cross = report({ views: [views[0]!], all: views, pullRequests: none }).schedules[0]!
  assert.deepEqual([cross.questionsEnded, cross.unanswered], [1, 0])
  // A cancelled Question has ended, whichever of its Works was cancelled, and is told apart from the unanswered.
  const ended = report({
    views: [
      scheduled('s', 'schedule/watch/0', 'cancelled', 1),
      scheduled('t', 'schedule/watch/1', 'failed', 2),
      scheduled('tr', 'schedule/watch/1/retry', 'cancelled', 3),
    ],
    pullRequests: none,
  }).schedules[0]!
  assert.deepEqual([ended.questionsEnded, ended.cancelled, ended.unanswered], [2, 2, 0])
})
