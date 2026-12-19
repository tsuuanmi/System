/** The report is a pure function of the views of the Works, the state of each pull request and the declared criteria. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkView } from '@system/api'
import { report, type PullRequestState } from '../src/report.ts'

const SHA = 'a'.repeat(40)
type Step = WorkView['steps'][number]
type Attempt = Step['attempts'][number]
const worker = (attempt: Partial<Attempt> = {}, state: Step['state'] = 'succeeded'): Step => ({ id: 'implement', kind: 'worker', state, attempts: [{ id: 'a', status: state === 'succeeded' ? 'succeeded' : 'failed', ...attempt }] })
const check = (state: Step['state'], attempt: Partial<Attempt> = {}): Step => ({ id: 'check', kind: 'check', state, attempts: [{ id: 'c', status: state === 'succeeded' ? 'succeeded' : 'failed', ...attempt }] })
const verdict = (v: 'pass' | 'fail') => ({ verdict: v, subject: SHA, name: 'check', run: 'x', exitCode: v === 'pass' ? 0 : 1, timedOut: false, durationMs: 1 })
const view = (id: string, over: Partial<WorkView> = {}): WorkView => ({
  id, status: 'succeeded', workflow: { id: 'development', version: 1 }, task: 't', steps: [worker(), check('succeeded')], integration: { state: 'done' }, acceptance: 'unverified', events: 1,
  admittedAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...over,
})
const opened = (id: string, number: number, over: Partial<WorkView> = {}) => view(id, { publication: { attempts: [], number, url: `https://github.com/o/r/pull/${number}`, repository: 'o/r' }, ...over })
const usage = (n: number) => ({ inputTokens: n, outputTokens: 2 * n, costUsd: n / 10, durationMs: 1000 * n })
const none = new Map<string, PullRequestState>()

test('pull requests, repairs, accepted outcomes, criteria and time to merge come from the groups', () => {
  const criterion = (status: 'met' | 'unmet') => ({ status: 'done' as const, reason: '', criteria: [{ id: 'a', status: 'met' as const, evidence: 'e' }, { id: 'b', status: status, evidence: 'e' }, { id: 'c', status: 'met' as const, evidence: 'e' }] })
  const views = [
    // A: merged after two repairs; its first Work reported one criterion of three unmet, and one Attempt reported no usage.
    opened('A', 1, { steps: [worker({ usage: usage(1), report: criterion('unmet') }), check('succeeded')] }),
    view('A1', { repairs: 'A', steps: [worker({ usage: usage(2) }), check('succeeded')] }),
    view('A2', { repairs: 'A', steps: [worker({ usage: usage(3) }, 'failed'), { ...worker({ usage: usage(4) }), id: 'again' }, check('succeeded')] }),
    // B: merged without a repair; a first Work whose Runtime reported nothing.
    opened('B', 2, { admittedAt: '2026-12-02T00:00:00.000Z', steps: [worker({ report: criterion('met') }), check('succeeded')] }),
    // C: still open. It cost something, and is no accepted outcome.
    opened('C', 3, { steps: [worker({ usage: usage(100) }), check('succeeded')] }),
    view('R', { workflow: { id: 'review', version: 1 }, reviews: { work: 'A', number: 1, url: 'u', head: SHA, mergeBase: SHA }, publication: { attempts: [], number: 1 }, steps: [worker({ usage: usage(50) })] }),
    view('P', { workflow: { id: 'brainstorm', version: 1 }, status: 'running', steps: [worker({ usage: usage(60) })], integration: { state: 'none' } }),
  ]
  const states = new Map<string, PullRequestState>([
    ['A', { state: 'merged', mergedAt: '2026-12-01T10:00:00.000Z' }],
    ['B', { state: 'merged', mergedAt: '2026-12-02T02:00:00.000Z' }],
    ['C', { state: 'open' }],
  ])
  const criteria = new Map([['A', ['a', 'b', 'c']], ['B', ['a', 'b', 'c']], ['C', ['a']]])
  const result = report({ views, pullRequests: states, criteria })
  assert.deepEqual(result.works, { total: 7, byWorkflow: { development: 5, review: 1, brainstorm: 1 }, byStatus: { succeeded: 6, failed: 0, running: 1 } })
  assert.deepEqual(result.pullRequests, { recorded: 3, open: 1, merged: 2, closed: 0, mergedWithoutRepair: 1, repairWorks: 2, repairsPerPullRequest: 2 / 3, unknown: [] })
  assert.deepEqual(result.acceptedOutcomes, { count: 2, inputTokens: 1 + 2 + 3 + 4, outputTokens: 2 * (1 + 2 + 3 + 4), costUsd: 1, durationMs: 10_000, attempts: 5, attemptsWithoutUsage: 1 })
  assert.deepEqual(result.criteria, { declared: 7, met: 2 + 3 + 0 }, 'A: two of three met, B: three, C: none reported')
  assert.deepEqual(result.timeToMerge, { count: 2, medianMs: 6 * 3600_000, longestMs: 10 * 3600_000 })
})

test('a pull request the git host could not give is listed with the reason and is in no count of a state', () => {
  const views = [opened('A', 1), opened('B', 2), opened('C', 3), view('D', { steps: [worker()], integration: { state: 'none' } })]
  const states = new Map<string, PullRequestState>([['A', { state: 'closed' }], ['B', { state: 'unknown', reason: 'gh auth login' }]])
  const result = report({ views, pullRequests: states, criteria: new Map() })
  assert.deepEqual(result.pullRequests.unknown, [{ work: 'B', url: 'https://github.com/o/r/pull/2', reason: 'gh auth login' }, { work: 'C', url: 'https://github.com/o/r/pull/3', reason: 'the pull request was not read' }])
  assert.deepEqual([result.pullRequests.recorded, result.pullRequests.closed, result.pullRequests.merged, result.acceptedOutcomes.count, result.timeToMerge.count], [3, 1, 0, 0, 0])
  assert.deepEqual(report({ views: [], pullRequests: none, criteria: new Map() }).timeToMerge, { count: 0 })
})

test('a failed Work falls in the class its record shows, whatever its reason says', () => {
  const failed = (id: string, over: Partial<WorkView>) => view(id, { status: 'failed', reason: `reason of ${id}`, integration: { state: 'pending' }, ...over })
  const unmet = { status: 'done' as const, reason: '', criteria: [{ id: 'a', status: 'unmet' as const, evidence: 'e' }] }
  const views = [
    failed('criterion', { steps: [worker({ report: unmet }, 'failed')] }),
    failed('check-fail', { steps: [worker(), check('failed')], check: verdict('fail'), integration: { state: 'blocked' } }),
    failed('check-none', { steps: [worker(), check('failed')] }),
    failed('lost', { steps: [worker({ status: 'lost' }, 'failed')] }),
    failed('lost-check', { steps: [worker(), check('failed', { status: 'lost' })] }),
    failed('no-worker', { steps: [{ id: 'implement', kind: 'worker', state: 'pending', attempts: [{ id: 'a', status: 'failed', unavailable: 'quota' }] }, { id: 'check', kind: 'check', state: 'pending', attempts: [] }] }),
    failed('branch', { steps: [worker(), check('succeeded')] }),
    failed('crash', { steps: [worker({ reason: 'the Worker could not be run: boom' }, 'failed')] }),
    failed('crash-too', { steps: [worker({ reason: 'the Worker could not be run: boom' }, 'failed')], reason: 'the Worker could not be run: boom' }),
    view('fine'),
  ]
  assert.deepEqual(report({ views, pullRequests: none, criteria: new Map() }).failures, [
    { class: 'criterion-not-met', works: ['criterion'] },
    { class: 'check-failed', works: ['check-fail'] },
    { class: 'check-no-verdict', works: ['check-none'] },
    { class: 'attempt-lost', works: ['lost', 'lost-check'] },
    { class: 'no-worker', works: ['no-worker'] },
    { class: 'branch-not-made', works: ['branch'] },
    { class: 'other', works: ['crash'], reason: 'reason of crash' },
    { class: 'other', works: ['crash-too'], reason: 'the Worker could not be run: boom' },
  ])
})
