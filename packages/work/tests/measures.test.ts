import assert from 'node:assert/strict'
import { test } from 'node:test'
import { failureClass } from '../src/failures.ts'
import { rangeReport } from '../src/measures.ts'
import { isCallerRelease, releasesByMaker } from '../src/releases.ts'
import type { EscapedDefect } from '../src/operator-records.ts'
import type { WorkEvent, WorkRecord } from '../src/record.ts'

const agent = { type: 'agent' as const, operatorId: 'tan' }
const id = (c: string) => `sha256:${c.repeat(64)}`
type Unnumbered = WorkEvent extends infer E ? (E extends WorkEvent ? Omit<E, 'seq'> : never) : never
const T = (day: string, time = '00:00:00') => `2026-11-${day}T${time}.000Z`

function record(name: string, status: WorkRecord['state']['status'], events: Unnumbered[]): WorkRecord {
  return {
    id: `work:${name}`,
    events: events.map((e, seq) => ({ ...e, seq }) as WorkEvent),
    state: { status, specId: id('a'), criteria: {}, steps: {}, effects: {}, results: {} },
  }
}
const admitted = (at: string, item?: string): Unnumbered =>
  ({
    type: 'admitted',
    at,
    caller: agent,
    specId: id('a'),
    source: { kind: 'direct-task' },
    ...(item ? { item: { id: item, repository: '/r' } } : {}),
  }) as Unnumbered
const dispatch = (at: string, n: number): Unnumbered => ({
  type: 'dispatched',
  at,
  stepId: 'task',
  attemptId: `attempt:${n}`,
  executor: 'worker',
  capability: 'c',
  selected: 'w',
  candidates: [],
  inputs: {},
})
const observed = (at: string, n: number, usage: { costUsd?: number } | 'unknown', extra: object = {}): Unnumbered =>
  ({
    type: 'observed',
    at,
    stepId: 'task',
    attemptId: `attempt:${n}`,
    status: 'succeeded',
    outputs: {},
    usage: usage === 'unknown' ? { state: 'unknown' } : { state: 'observed', inputTokens: 1, outputTokens: 1, source: 's', ...usage },
    ...extra,
  }) as Unnumbered
const terminal = (at: string, outcome: 'succeeded' | 'failed' | 'held' | 'cancelled', reason = 'r'): Unnumbered => ({
  type: 'terminal',
  at,
  outcome,
  reason,
  results: {},
})
const verdictFail = (at: string, reason: string, failure?: object): Unnumbered =>
  ({ type: 'verified', at, stepId: 'checks', verdict: 'fail', reason, ...(failure ? { failure } : {}) }) as unknown as Unnumbered
const merged = (r: WorkRecord): WorkRecord => ({ ...r, state: { ...r.state, effects: { e: { state: 'applied', detail: { merged: 'true' } } } as never } })
const summary = (toolShare: number | 'unknown') => ({
  runtime: 'claude-code',
  toolCalls: {},
  filesRead: [],
  filesEdited: [],
  longest: [],
  toolSeconds: 1,
  toolShare,
  durationMs: 10,
  numTurns: 1,
})

const A = merged(
  record('a', 'succeeded', [
    admitted(T('15', '00:00:00'), 'x-1'),
    dispatch(T('15', '00:00:01'), 1),
    observed(T('15', '00:00:02'), 1, { costUsd: 1.5 }, { summary: summary(0.2) }),
    terminal(T('15', '01:00:00'), 'succeeded'),
  ]),
)
const B = record('b', 'failed', [
  admitted(T('16'), 'x-2'),
  dispatch(T('16', '00:00:01'), 1),
  observed(T('16', '00:00:02'), 1, 'unknown'),
  verdictFail(T('16', '00:00:03'), 'unit failed', { kind: 'check', check: 'unit' }),
  verdictFail(T('16', '00:00:04'), 'quota exceeded', { kind: 'check' }),
  terminal(T('16', '00:10:00'), 'failed'),
])
const C = merged(
  record('c', 'succeeded', [
    admitted(T('17'), 'x-2'),
    dispatch(T('17', '00:00:01'), 1),
    observed(T('17', '00:00:02'), 1, { costUsd: 0.5 }, { summary: summary(0.4) }),
    verdictFail(T('17', '00:00:03'), 'unit failed', { kind: 'check', check: 'unit' }),
    terminal(T('17', '03:00:00'), 'succeeded'),
  ]),
)
const D = record('d', 'running', [admitted(T('17', '01:00:00'))])
const OLD = record('old', 'succeeded', [admitted(T('10')), terminal(T('10', '00:01:00'), 'succeeded')])

test('the five measures over a range, with their counts', () => {
  const r = rangeReport([C, OLD, D, A, B], { since: '2026-11-15', escaped: 1 })
  assert.equal(r.works, 4)
  assert.deepEqual(r.verifiedSuccessRate, { rate: 2 / 3, accepted: 2, ended: 3 })
  // B fails unit (change-verdict) and quota; C's unit failure recurs, and nothing earlier had it.
  assert.deepEqual(r.recurringFailureRate, { rate: 1 / 3, recurring: 1, failures: 3 })
  assert.deepEqual(r.escapedDefectRate, { rate: 1 / 2, escaped: 1, itemsMerged: 2, source: 'override (--escaped)' })
  assert.deepEqual(r.costPerVerifiedWork, { usd: 1, knownCostUsd: 2, accepted: 2, acceptedWithKnownCost: 2, worksWithUnknownCost: 1 })
  assert.deepEqual(r.timeToVerifiedResolution, { medianMs: (3 * 3600_000 + 3600_000) / 2, p90Ms: 3 * 3600_000, accepted: 2 })
  assert.deepEqual(r.toolSecondsPerSecond, { mean: 0.30000000000000004, attempts: 2 })
})

test('the range bounds are by admission: since inclusive, until exclusive', () => {
  assert.equal(rangeReport([A, B, C, OLD], { since: '2026-11-15', until: '2026-11-17' }).works, 2)
  assert.equal(rangeReport([A, B, C, OLD], { since: '2026-11-16T00:00:00.000Z', until: '2026-11-17T00:00:00.000Z' }).works, 1)
})

test('with nothing to divide by, or no input, a measure is unknown, never zero', () => {
  const empty = rangeReport([OLD], { since: '2026-11-15' })
  assert.equal(empty.works, 0)
  assert.equal(empty.verifiedSuccessRate.rate, 'unknown')
  assert.equal(empty.recurringFailureRate.rate, 'unknown')
  assert.equal(empty.costPerVerifiedWork.usd, 'unknown')
  assert.equal(empty.timeToVerifiedResolution.medianMs, 'unknown')
  assert.equal(empty.toolSecondsPerSecond.mean, 'unknown')
  const noEscaped = rangeReport([A, C], { since: '2026-11-15' })
  assert.deepEqual(noEscaped.escapedDefectRate, { rate: 'unknown', escaped: 'unknown', itemsMerged: 2, source: 'none' })
  const noCost = rangeReport([B], { since: '2026-11-15' })
  assert.equal(noCost.costPerVerifiedWork.usd, 'unknown')
})

const costWork = (id: string, status: 'succeeded' | 'failed', ...costs: ({ costUsd: number } | 'unknown')[]) =>
  record(id, status, [
    admitted(T('20', '00:00:00')),
    ...costs.map((c, i) => observed(T('20', `00:00:0${i + 1}`), i + 1, c)),
    terminal(T('20', '01:00:00'), status),
  ])
const costOf = (...works: WorkRecord[]) => rangeReport(works, { since: '2026-11-15' }).costPerVerifiedWork

test('cost per verified Work is over the Works whose cost is fully known, and says how many', () => {
  // Today's code divides 3 by 3 accepted: 1.0.
  assert.deepEqual(costOf(costWork('k1', 'succeeded', { costUsd: 1 }), costWork('k2', 'succeeded', { costUsd: 2 }), costWork('k3', 'succeeded', 'unknown')), {
    usd: 1.5,
    knownCostUsd: 3,
    accepted: 3,
    acceptedWithKnownCost: 2,
    worksWithUnknownCost: 1,
  })
  // A Work with one costed and one uncosted attempt is unknown: its 1 is not in the numerator.
  assert.deepEqual(costOf(costWork('p1', 'succeeded', { costUsd: 1 }, 'unknown'), costWork('p2', 'succeeded', { costUsd: 2 })), {
    usd: 2,
    knownCostUsd: 2,
    accepted: 2,
    acceptedWithKnownCost: 1,
    worksWithUnknownCost: 1,
  })
  // A failed Work with known cost is part of what a verified Work costs.
  assert.deepEqual(costOf(costWork('f1', 'failed', { costUsd: 3 }), costWork('f2', 'succeeded', { costUsd: 1 })), {
    usd: 4,
    knownCostUsd: 4,
    accepted: 1,
    acceptedWithKnownCost: 1,
    worksWithUnknownCost: 0,
  })
  // No accepted Work with known cost: unknown, even with known cost elsewhere.
  assert.deepEqual(costOf(costWork('u1', 'succeeded', 'unknown'), costWork('u2', 'failed', { costUsd: 3 })), {
    usd: 'unknown',
    knownCostUsd: 3,
    accepted: 1,
    acceptedWithKnownCost: 0,
    worksWithUnknownCost: 1,
  })
})

const unit = (test: string) => `failed: unit: a.test.ts "${test}": boom`
/** The failure fields the checks Verifier writes for `unit(test)`: classification reads these, never the reason. */
const unitF = (test: string) => ({ kind: 'check' as const, check: 'unit', test: `a.test.ts "${test}"` })
const attempt = (at: string, n: number, reason: string, failure?: object): Unnumbered =>
  ({
    type: 'observed',
    at,
    stepId: 'task',
    attemptId: `attempt:${n}`,
    status: 'failed',
    outputs: {},
    reason,
    usage: { state: 'unknown' },
    ...(failure ? { failure } : {}),
  }) as Unnumbered

test('a failure of the change is keyed by its check and first failing test, from its fields', () => {
  assert.equal(failureClass({ kind: 'verdict', failure: unitF('x y') }), 'change:unit:a.test.ts "x y"')
  assert.equal(failureClass({ kind: 'verdict', failure: { kind: 'check', check: 'build' } }), 'change:build:')
  assert.equal(failureClass({ kind: 'verdict', failure: { kind: 'check', check: 'smoke', cause: 'timeout' } }), 'change:smoke:')
  assert.equal(failureClass({ kind: 'verdict' }), 'change-verdict', 'no fields and no unknown mark: the kind alone')
  assert.equal(failureClass({ kind: 'verdict', failure: unitF('x'), outside: 'quota' }), 'quota')
  assert.equal(failureClass({ kind: 'attempt', unknown: true }), 'unknown')
})

test('a reworded reason does not change the class of a failure', () => {
  assert.equal(failureClass({ kind: 'verdict', failure: unitF('t') }), failureClass({ kind: 'verdict', failure: unitF('t') }))
  const r = rangeReport(
    [
      record('p', 'failed', [admitted(T('15')), verdictFail(T('15', '00:00:01'), 'boom', unitF('t1')), terminal(T('15', '01:00:00'), 'failed')]),
      record('q', 'failed', [
        admitted(T('16')),
        verdictFail(T('16', '00:00:01'), 'something else entirely', unitF('t1')),
        terminal(T('16', '01:00:00'), 'failed'),
      ]),
    ],
    { since: '2026-11-15' },
  )
  assert.deepEqual(r.recurringFailureRate, { rate: 1 / 2, recurring: 1, failures: 2 })
})

test('a record without failure fields is unrecorded, counted apart and neither recurring nor unknown', () => {
  const r = rangeReport(
    [
      record('p', 'failed', [admitted(T('15')), verdictFail(T('15', '00:00:01'), unit('t1')), terminal(T('15', '01:00:00'), 'failed')]),
      record('q', 'failed', [admitted(T('16')), verdictFail(T('16', '00:00:01'), unit('t1')), terminal(T('16', '01:00:00'), 'failed')]),
    ],
    { since: '2026-11-15' },
  )
  assert.equal(r.unrecordedFailures, 2)
  assert.equal(r.unknownFailures, 0)
  assert.deepEqual(r.recurringFailureRate, { rate: 'unknown', recurring: 0, failures: 0 })
  assert.deepEqual(r.recurringClasses, [])
})

test('the same check on the same test recurs; two tests of one check do not; unknown is counted apart', () => {
  const work = (name: string, day: string, reasons: Unnumbered[]) =>
    record(name, 'failed', [admitted(T(day)), ...reasons, terminal(T(day, '01:00:00'), 'failed')])
  const same = rangeReport(
    [
      work('p', '15', [verdictFail(T('15', '00:00:01'), unit('t1'), unitF('t1'))]),
      work('q', '16', [verdictFail(T('16', '00:00:01'), unit('t1'), unitF('t1'))]),
    ],
    { since: '2026-11-15' },
  )
  assert.deepEqual(same.recurringFailureRate, { rate: 1 / 2, recurring: 1, failures: 2 })
  const differ = rangeReport(
    [
      work('p', '15', [verdictFail(T('15', '00:00:01'), unit('t1'), unitF('t1'))]),
      work('q', '16', [verdictFail(T('16', '00:00:01'), unit('t2'), unitF('t2'))]),
    ],
    { since: '2026-11-15' },
  )
  assert.deepEqual(differ.recurringFailureRate, { rate: 0, recurring: 0, failures: 2 })
  const unknown = rangeReport(
    [
      work('p', '15', [attempt(T('15', '00:00:01'), 1, 'strange', { kind: 'check' })]),
      work('q', '16', [attempt(T('16', '00:00:01'), 1, 'strange', { kind: 'check' })]),
    ],
    {
      since: '2026-11-15',
    },
  )
  assert.equal(unknown.unknownFailures, 2)
  assert.deepEqual(unknown.recurringFailureRate, { rate: 'unknown', recurring: 0, failures: 0 })
})

test('recurringClasses: classes seen 2+ times, by count, latest example, top 10, unknown as one class', () => {
  const work = (name: string, day: string, reasons: Unnumbered[]) =>
    record(name, 'failed', [admitted(T(day)), ...reasons, terminal(T(day, '01:00:00'), 'failed')])
  const fail = (day: string, t: string) => verdictFail(T(day, '00:00:01'), unit(t), unitF(t))
  const strange = (day: string) => attempt(T(day, '00:00:02'), 1, 'strange', { kind: 'check' })
  const r = rangeReport(
    [
      work('p', '15', [fail('15', 't1'), fail('15', 't2'), strange('15')]),
      work('q', '16', [fail('16', 't1'), strange('16')]),
      work('r', '17', [fail('17', 't1'), fail('17', 't3')]),
    ],
    { since: '2026-11-15' },
  )
  assert.deepEqual(base(r.recurringClasses), [
    { class: failureClass({ kind: 'verdict', failure: unitF('t1') }), count: 3, example: 'work:r' },
    { class: 'unknown', count: 2, example: 'work:q' },
  ])
  const agy = rangeReport(
    [
      work('t1', '15', [attempt(T('15', '00:00:01'), 1, 'only /usr/bin/node v10.19.0 is present', { kind: 'toolchain' })]),
      work('t2', '16', [attempt(T('16', '00:00:01'), 1, 'The sandbox has only Node 10.19', { kind: 'toolchain' })]),
      work('a1', '15', [attempt(T('15', '00:00:02'), 1, 'agy denied read_file (headless mode cannot prompt) and ended with no response', { kind: 'adapter' })]),
      work('a2', '16', [attempt(T('16', '00:00:02'), 1, 'invalid model selection', { kind: 'adapter' })]),
    ],
    { since: '2026-11-15' },
  )
  assert.deepEqual(base(agy.recurringClasses), [
    { class: 'toolchain', count: 2, example: 'work:t2' },
    { class: 'adapter', count: 2, example: 'work:a2' },
  ])
  assert.deepEqual(rangeReport([A, C], { since: '2026-11-15' }).recurringClasses.length, 0, 'a class seen once is not listed')
  const many = Array.from({ length: 12 }, (_, i) => [work(`m${i}a`, '15', [fail('15', `k${i}`)]), work(`m${i}b`, '16', [fail('16', `k${i}`)])]).flat()
  assert.equal(rangeReport(many, { since: '2026-11-15' }).recurringClasses.length, 10)
})

// reportcause-1: the fields a recurring class had before `first`, `last` and `parts`.
const base = (cs: { class: string; count: number; example: string }[]) => cs.map(({ class: c, count, example }) => ({ class: c, count, example }))

test("reportcause-1: a recurring class names its parts by check and cause, their counts add up to the class's, and first and last are the admissions of its earliest and latest Work", () => {
  const load = (day: string, check: string | undefined, cause?: string) =>
    record(`l${day}${check}${cause}`, 'failed', [
      admitted(T(day)),
      verdictFail(T(day, '00:00:01'), 'base fails too', { kind: 'load', ...(check ? { check } : {}), ...(cause ? { cause } : {}) }),
      terminal(T(day, '01:00:00'), 'failed'),
    ])
  const r = rangeReport([load('16', 'unit'), load('15', 'docs'), load('17', 'unit'), load('18', 'unit', 'timeout'), load('19', undefined)], {
    since: '2026-11-15',
  })
  const [c] = r.recurringClasses
  assert.equal(c!.class, 'load')
  assert.equal(c!.count, 5)
  assert.equal(c!.first, T('15'))
  assert.equal(c!.last, T('19'))
  assert.deepEqual(c!.parts, [
    { check: 'unit', count: 2, example: 'work:l17unitundefined' },
    { count: 1, example: 'work:l19undefinedundefined' },
    { check: 'unit', cause: 'timeout', count: 1, example: 'work:l18unittimeout' },
    { check: 'docs', count: 1, example: 'work:l15docsundefined' },
  ])
  assert.equal(
    c!.parts.reduce((n, p) => n + p.count, 0),
    c!.count,
  )
})

test('reportoper-1: needsOperator lists signed-out, toolchain and locked failures from their first one, latest first, and no other cause', () => {
  const attempt = (name: string, day: string, kind: string) =>
    record(name, 'failed', [
      admitted(T(day)),
      dispatch(T(day, '00:00:01'), 1),
      { ...observed(T(day, '00:00:02'), 1, 'unknown'), status: 'failed', reason: 'r', failure: { kind } } as Unnumbered,
      terminal(T(day, '01:00:00'), 'failed'),
    ])
  const load = (name: string, day: string) =>
    record(name, 'failed', [admitted(T(day)), verdictFail(T(day, '00:00:01'), 'base fails too', { kind: 'load' }), terminal(T(day, '01:00:00'), 'failed')])
  const r = rangeReport(
    [
      attempt('s', '15', 'signed-out'),
      attempt('t1', '16', 'toolchain'),
      attempt('t2', '18', 'toolchain'),
      attempt('k', '17', 'locked'),
      load('l1', '19'),
      load('l2', '20'),
      load('l3', '21'),
    ],
    { since: '2026-11-15' },
  )
  assert.deepEqual(r.needsOperator, [
    { cause: 'toolchain', count: 2, example: 'work:t2', last: T('18') },
    { cause: 'locked', count: 1, example: 'work:k', last: T('17') },
    { cause: 'signed-out', count: 1, example: 'work:s', last: T('15') },
  ])
  assert.deepEqual(rangeReport([load('l', '19')], { since: '2026-11-15' }).needsOperator, [])
})

const human = { type: 'human' as const, operatorId: 'tan' }
const reopenedBy = (at: string, caller: typeof human | typeof agent): Unnumbered =>
  ({ type: 'reopened', at, caller, stepId: 'task', reason: 'again' }) as Unnumbered
const withCommit = (r: WorkRecord, mergeCommit: string): WorkRecord => ({
  ...r,
  state: { ...r.state, effects: { e: { state: 'applied', detail: { merged: 'true', mergeCommit } } } as never },
})

test('headline: operator acts are Intents settled, confirmations, releases and human touches; Items merged per act', () => {
  const touched = merged(
    record('t', 'succeeded', [
      admitted(T('15'), 'h-1'),
      reopenedBy(T('15', '00:00:01'), human),
      reopenedBy(T('15', '00:00:02'), agent),
      terminal(T('15', '01:00:00'), 'succeeded'),
    ]),
  )
  const other = merged(record('u', 'succeeded', [admitted(T('16'), 'h-2'), reopenedBy(T('16', '00:00:01'), human), terminal(T('16', '01:00:00'), 'succeeded')]))
  const intents = [
    { at: T('15', '02:00:00'), settledBy: 'operator' as const },
    { at: T('16', '02:00:00'), settledBy: 'operator' as const },
    { at: T('16', '03:00:00') }, // a caller's Intent the operator did not settle: not counted
    { at: T('10'), settledBy: 'operator' as const }, // before the range
    { at: T('18'), settledBy: 'operator' as const }, // after `until`
  ]
  const confirmations = [{ date: '2026-11-16' }, { date: '2026-11-01' }]
  const releases = [T('15', '05:00:00'), T('17', '05:00:00'), T('09')]
  const r = rangeReport([touched, other], { since: '2026-11-15', until: '2026-11-18', intents, confirmations, releases })
  assert.deepEqual(r.headline, {
    itemsMerged: 2,
    parts: { intentsSettled: 2, confirmations: 1, releases: 2, humanTouches: 2 },
    operatorActs: 7,
    itemsPerAct: 2 / 7,
    releasesByCaller: 0,
  })
  // The 2026-11-17 case: Items merged with no touches, yet the operator acted.
  const acts = rangeReport([A, C], { since: '2026-11-15', intents: [{ at: T('15'), settledBy: 'operator' }], releases: [T('16')] }).headline
  assert.deepEqual(acts, {
    itemsMerged: 2,
    parts: { intentsSettled: 1, confirmations: 0, releases: 1, humanTouches: 0 },
    operatorActs: 2,
    itemsPerAct: 1,
    releasesByCaller: 0,
  })
  // An Intent without `settledBy` is not counted; nothing counted gives `no acts`, never Infinity.
  assert.deepEqual(rangeReport([A, C], { since: '2026-11-15', intents: [{ at: T('15') }] }).headline, {
    itemsMerged: 2,
    parts: { intentsSettled: 0, confirmations: 0, releases: 0, humanTouches: 0 },
    operatorActs: 0,
    itemsPerAct: 'no acts',
    releasesByCaller: 0,
  })
  assert.deepEqual(rangeReport([OLD], { since: '2026-11-15' }).headline, {
    itemsMerged: 0,
    parts: { intentsSettled: 0, confirmations: 0, releases: 0, humanTouches: 0 },
    operatorActs: 0,
    itemsPerAct: 'no acts',
    releasesByCaller: 0,
  })
  assert.equal(JSON.stringify(rangeReport([A], { since: '2026-11-15' }).headline).includes('null'), false)
})

test('ms-4: a release by a caller is reported apart as releasesByCaller and not counted as an operator act', () => {
  const r = rangeReport([A, C], {
    since: '2026-11-15',
    intents: [{ at: T('15'), settledBy: 'operator' }],
    releases: [T('16')],
    callerReleases: [T('16', '01:00:00'), T('17'), T('01')],
  })
  assert.deepEqual(r.headline, {
    itemsMerged: 2,
    parts: { intentsSettled: 1, confirmations: 0, releases: 1, humanTouches: 0 },
    operatorActs: 2,
    itemsPerAct: 1,
    releasesByCaller: 2,
  })
})

test("ms-4: the releases of 2026-11-26 (#466, #469, #471, #478, #490) are a caller's, a pull request before the delegation or an unmarked one is the operator's", () => {
  const merge = (n: number, extra = '') => `Merge pull request #${n} from tsuuanmi/dev\n\nRelease: x${extra}`
  for (const n of [466, 469, 471, 478, 490]) assert.equal(isCallerRelease(merge(n)), true, `#${n}`)
  for (const n of [456, 458, 449]) assert.equal(isCallerRelease(merge(n)), false, `#${n}`)
  assert.equal(isCallerRelease(merge(500, '\n\nReleased-By: caller')), true, 'the marker line in the pull request body')
  assert.equal(isCallerRelease(merge(500, ' Released-By: caller')), false, 'the marker is a line of its own')
  const log = [
    ['2026-11-26T10:46:23Z', 'm1 d1', merge(466)],
    ['2026-11-26T09:19:52Z', 'm2 d2', merge(456)],
    ['2026-11-26T15:43:46Z', 'm3 d3', merge(490)],
    ['2026-11-26T14:00:00Z', 'm4 f1', merge(491)],
  ]
    .map(([t, p, m]) => `${t}\x1f${p}\x1f${m}\n\x1e`)
    .join('')
  assert.deepEqual(releasesByMaker(log, new Set(['d1', 'd2', 'd3'])), {
    operator: ['2026-11-26T09:19:52.000Z'],
    caller: ['2026-11-26T10:46:23.000Z', '2026-11-26T15:43:46.000Z'],
  })
})

test('superseded and withdrawn defects are not counted; a supersedes chain resolves to its latest', () => {
  const n = merged(record('n', 'succeeded', [admitted(T('16'), 'd-2'), terminal(T('16', '01:00:00'), 'succeeded')]))
  const d = (id: string, extra: Partial<EscapedDefect> = {}): EscapedDefect & { id: string } => ({
    id,
    item: 'd-2',
    foundBy: 'w',
    reason: 'r',
    date: '2026-11-17',
    ...extra,
  })
  const count = (defects: (EscapedDefect & { id: string })[], withdrawals: { withdraws: string; reason: string; date: string }[] = []) =>
    rangeReport([n], { since: '2026-11-15', defects, withdrawals }).escapedDefectRate.escaped
  assert.equal(count([d('a'), d('b')]), 2)
  assert.equal(count([d('a'), d('b', { supersedes: 'a' })]), 1, 'a superseded defect is not counted')
  assert.equal(count([d('a'), d('b', { supersedes: 'a' }), d('c', { supersedes: 'b' })]), 1, 'a chain resolves to its latest')
  assert.equal(count([d('a'), d('b')], [{ withdraws: 'a', reason: 'x', date: '2026-11-17' }]), 1, 'a withdrawn defect is not counted')
  assert.equal(
    count([d('a'), d('b', { supersedes: 'a' })], [{ withdraws: 'b', reason: 'x', date: '2026-11-17' }]),
    0,
    'withdrawing the latest withdraws the chain',
  )
})

test('recorded defects count in the range of the merged Item, by Item or merge commit, and not outside it', () => {
  const m = withCommit(record('m', 'succeeded', [admitted(T('15'), 'd-1'), terminal(T('15', '01:00:00'), 'succeeded')]), 'abc1234567890')
  const n = merged(record('n', 'succeeded', [admitted(T('16'), 'd-2'), terminal(T('16', '01:00:00'), 'succeeded')]))
  const old = merged(record('o', 'succeeded', [admitted(T('10'), 'd-0'), terminal(T('10', '01:00:00'), 'succeeded')]))
  const defect = (subject: Partial<EscapedDefect>): EscapedDefect => ({ foundBy: 'work:z', reason: 'r', date: '2026-11-17', ...subject }) as EscapedDefect
  const defects = [
    defect({ commit: 'abc1234' }),
    defect({ item: 'd-2' }),
    defect({ item: 'd-2', reason: 'second' }),
    defect({ item: 'd-0' }),
    defect({ item: 'd-9' }),
  ]
  const r = rangeReport([m, n, old], { since: '2026-11-15', defects })
  assert.deepEqual(r.escapedDefectRate, { rate: 3 / 2, escaped: 3, itemsMerged: 2, source: 'records' })
  assert.deepEqual(rangeReport([m, n, old], { since: '2026-11-15', defects: [] }).escapedDefectRate, { rate: 0, escaped: 0, itemsMerged: 2, source: 'records' })
  assert.equal(rangeReport([m, n, old], { since: '2026-11-10', until: '2026-11-15', defects }).escapedDefectRate.escaped, 1)
})

test('--escaped stays an override that the report labels', () => {
  const r = rangeReport([A], { since: '2026-11-15', escaped: 4, defects: [{ item: 'x-1', foundBy: 'w', reason: 'r', date: '2026-11-17' }] })
  assert.deepEqual(r.escapedDefectRate, { rate: 4, escaped: 4, itemsMerged: 1, source: 'override (--escaped)' })
})

test('guard-1: rangeReport lists the counted defects of its range that have no guardrail', () => {
  const m = withCommit(record('m', 'succeeded', [admitted(T('15'), 'g-1'), terminal(T('15', '01:00:00'), 'succeeded')]), 'abc1234567890')
  const n = merged(record('n', 'succeeded', [admitted(T('16'), 'g-2'), terminal(T('16', '01:00:00'), 'succeeded')]))
  const old = merged(record('o', 'succeeded', [admitted(T('10'), 'g-0'), terminal(T('10', '01:00:00'), 'succeeded')]))
  const d = (id: string, extra: Partial<EscapedDefect> = {}): EscapedDefect & { id: string } => ({
    id,
    item: 'g-2',
    foundBy: 'w',
    reason: 'r',
    date: '2026-11-17',
    ...extra,
  })
  const defects = [
    d('d1', { item: undefined, commit: 'abc1234', reason: 'missing guardrail on commit' }),
    d('d2', { reason: 'has guardrail', guardrail: 'packages/work/tests/measures.test.ts' }),
    d('d3', { reason: 'old without guardrail' }),
    d('d4', { reason: 'superseded by d5', guardrail: 'unit', supersedes: 'd3' }),
    d('d5', { item: 'g-0', reason: 'outside range' }),
  ]
  const r = rangeReport([m, n, old], { since: '2026-11-15', defects })
  assert.deepEqual(r.defectsWithoutGuardrail, [{ id: 'd1', subject: 'abc1234', reason: 'missing guardrail on commit' }])
  assert.deepEqual(rangeReport([m, n], { since: '2026-11-15' }).defectsWithoutGuardrail, [])
})

test('ir-6: a flaky failure is keyed by its check and test; two Works failing the same flaky test are one class', () => {
  const fv = (n: string, v: 'fail' | 'pass', reason: string, extra: object = {}): Unnumbered =>
    ({
      type: 'verified',
      at: T('15', '00:00:01'),
      stepId: 'checks',
      attemptId: 'a',
      subject: id('c'),
      criteria: 'c',
      verdict: v,
      reason,
      verdictId: id(n),
      ...extra,
    }) as unknown as Unnumbered
  const work = (name: string, day: string, tests: string[]) => {
    const events: Unnumbered[] = [admitted(T(day))]
    tests.forEach((test, i) =>
      events.push(
        fv(`${name}${i}`, 'fail', 'boom', { failure: { kind: 'check', check: 'unit', test } }),
        fv(`${name}${i}r`, 'pass', 'passed', { rerunOf: id(`${name}${i}`) }),
      ),
    )
    return record(name, 'succeeded', [...events, terminal(T(day, '01:00:00'), 'succeeded')])
  }
  const x = 'x.test.ts "name"'
  const same = rangeReport([work('1', '15', [x]), work('2', '16', [x])], { since: '2026-11-15' })
  assert.deepEqual(base(same.recurringClasses), [{ class: 'flaky:unit:x.test.ts "name"', count: 2, example: 'work:2' }])
  const different = rangeReport([work('3', '15', [x]), work('4', '16', ['y.test.ts "other"'])], { since: '2026-11-15' })
  assert.deepEqual(different.recurringClasses, [])
  assert.equal(
    failureClass({ kind: 'verdict', failure: { kind: 'check', check: 'unit', test: 'x.test.ts "a"' }, outside: 'flaky' }),
    'flaky:unit:x.test.ts "a"',
  )
  assert.equal(failureClass({ kind: 'verdict', failure: { kind: 'check', check: 'unit' }, outside: 'flaky' }), 'flaky:unit:')
  assert.equal(failureClass({ kind: 'verdict', outside: 'flaky' }), 'flaky')
})

test('ct-2: a failed release verdict on a check the Works skip is a late-caught defect', () => {
  const rel = (name: string, check: string, criteria = 'repo-checks-release-v1') =>
    record(name, 'failed', [
      admitted(T('18')),
      { ...verdictFail(T('18', '00:00:03'), `failed: ${check} (exit 1)`, { kind: 'check', check }), criteria } as Unnumbered,
      terminal(T('18', '00:10:00'), 'failed'),
    ])
  const lateChecks = new Set(['upgrade', 'install-guide'])
  const count = (...rs: WorkRecord[]) => rangeReport(rs, { since: '2026-11-15', lateChecks }).lateCaughtDefects
  assert.deepEqual(count(rel('u', 'upgrade')), { count: 1, checks: ['upgrade'] })
  assert.deepEqual(count(rel('n', 'unit')), { count: 0, checks: [] })
  assert.deepEqual(count(rel('p', 'upgrade', 'repo-checks-v2')), { count: 0, checks: [] })
  assert.deepEqual(count(rel('a', 'upgrade'), rel('b', 'install-guide'), rel('c', 'upgrade')), { count: 3, checks: ['install-guide', 'upgrade'] })
  assert.deepEqual(rangeReport([rel('x', 'upgrade')], { since: '2026-11-15' }).lateCaughtDefects, { count: 0, checks: [] })
})

test('costCoverage: attempts with a known, partial and unavailable cost are counted per Runtime, so unknown cost is not read as zero (usage-1)', () => {
  const sel = (r: WorkRecord, runtime: string): WorkRecord => ({
    ...r,
    events: r.events.map((e) => (e.type === 'dispatched' ? { ...e, selected: `${runtime}/a` } : e)),
  })
  const r = rangeReport([sel(A, 'claude-code'), sel(B, 'codex'), sel(C, 'claude-code')], { since: '2026-11-15' })
  assert.deepEqual(r.costCoverage, { 'claude-code': { known: 0, partial: 2, unavailable: 0 }, codex: { known: 0, partial: 0, unavailable: 1 } })
})

const reopen = (at: string, automatic = true): Unnumbered =>
  ({
    type: 'reopened',
    at,
    stepId: 'task',
    reason: 'checks failed',
    ...(automatic ? { automatic: true } : { caller: { type: 'human', operatorId: 'tan' } }),
  }) as unknown as Unnumbered

test('reopen rounds (rounds-1): per Work, in total, median and p90 to pass, and Works failed after the cap', async () => {
  const { summarize } = await import('../src/summary.ts')
  const P0 = record('p0', 'succeeded', [admitted(T('20')), terminal(T('20', '01:00:00'), 'succeeded')])
  const P1 = record('p1', 'succeeded', [admitted(T('21')), reopen(T('21', '00:10:00')), terminal(T('21', '01:00:00'), 'succeeded')])
  const P3 = record('p3', 'succeeded', [
    admitted(T('22')),
    reopen(T('22', '00:10:00')),
    reopen(T('22', '00:20:00'), false),
    reopen(T('22', '00:30:00')),
    terminal(T('22', '01:00:00'), 'succeeded'),
  ])
  const F = record('f', 'failed', [
    admitted(T('23')),
    reopen(T('23', '00:10:00')),
    verdictFail(T('23', '00:20:00'), 'unit failed'),
    terminal(T('23', '01:00:00'), 'failed'),
  ])
  const G = record('g', 'failed', [admitted(T('24')), verdictFail(T('24', '00:20:00'), 'unit failed'), terminal(T('24', '01:00:00'), 'failed')])
  assert.equal(summarize(P1).reopenRounds, 1)
  assert.equal(summarize(P0).reopenRounds, 0)
  const r = rangeReport([P0, P1, P3, F, G], { since: '2026-11-20' }).reopenRounds
  assert.deepEqual(r.perWork, [
    { work: 'work:p0', rounds: 0, status: 'succeeded' },
    { work: 'work:p1', rounds: 1, status: 'succeeded' },
    { work: 'work:p3', rounds: 3, status: 'succeeded' },
    { work: 'work:f', rounds: 1, status: 'failed' },
    { work: 'work:g', rounds: 0, status: 'failed' },
  ])
  assert.equal(r.total, 5)
  assert.deepEqual({ median: r.medianToPass, p90: r.p90ToPass, passed: r.passed }, { median: 1, p90: 3, passed: 3 })
  assert.deepEqual(r.failedAfterCap, ['work:f'])
  const none = rangeReport([G], { since: '2026-11-20' }).reopenRounds
  assert.deepEqual({ median: none.medianToPass, p90: none.p90ToPass, failed: none.failedAfterCap }, { median: 'unknown', p90: 'unknown', failed: [] })
})

test('relgate-1: releaseViolations are the violations of the range, as merge and paths', () => {
  const v = (at: string, merge: string) => ({ merge, paths: ['workflows/develop.yaml'], at })
  const r = rangeReport([A], { since: '2026-11-15', until: '2026-11-18', violations: [v(T('16'), 'm1'), v(T('09'), 'm0'), v(T('19'), 'm2')] })
  assert.deepEqual(r.releaseViolations, [{ merge: 'm1', paths: ['workflows/develop.yaml'] }])
  assert.deepEqual(rangeReport([A], { since: '2026-11-15' }).releaseViolations, [])
})

test('rangeReport carries usage totals of the Works in the range; the Work without usage is counted apart (sum-1)', () => {
  const r = rangeReport([A, B, C, OLD], { since: '2026-11-15' })
  assert.equal(r.usage.total.inputTokens, 2)
  assert.equal(r.usage.total.costUsd, 2)
  assert.equal(r.usage.total.cacheReadShare, 'unknown')
  assert.deepEqual(r.usage.total.attempts, { known: 0, partial: 2, unavailable: 1 })
  assert.deepEqual(Object.keys(r.usage.byRuntime), ['w'])
})

test('fclass-1: approval holds are counted apart and leave recurring failures alone', () => {
  const hold = (name: string, day: string) =>
    record(name, 'held', [
      admitted(T(day)),
      {
        type: 'terminal',
        at: T(day, '01:00:00'),
        outcome: 'held',
        reason: 'publish awaits operator approval: gate path',
        results: {},
        awaiting: 'publish',
        hold: 'approval',
      } as Unnumbered,
    ])
  const r = rangeReport([hold('a', '15'), hold('b', '16')], { since: '2026-11-15' })
  assert.equal(r.approvalHolds, 2)
  assert.deepEqual(r.recurringClasses, [])
  assert.deepEqual(r.recurringFailureRate, { rate: 'unknown', recurring: 0, failures: 0 })
})

const reopenedFor = (at: string, caller: object | undefined, extra: object = {}): Unnumbered =>
  ({ type: 'reopened', at, stepId: 'task', reason: 'try again', ...(caller ? { caller } : { automatic: true }), ...extra }) as unknown as Unnumbered

test('unassistedRate: an Item merged on its first attempt is unassisted, one a caller retried is assisted and names the retry', () => {
  const clean = merged(record('u1', 'succeeded', [admitted(T('20'), 'u-1'), dispatch(T('20', '00:00:01'), 1), terminal(T('20', '01:00:00'), 'succeeded')]))
  const retried = merged(
    record('u2', 'succeeded', [
      admitted(T('20', '02:00:00'), 'u-2'),
      dispatch(T('20', '02:00:01'), 1),
      reopenedFor(T('20', '02:10:00'), agent),
      dispatch(T('20', '02:10:01'), 2),
      terminal(T('20', '03:00:00'), 'succeeded'),
    ]),
  )
  const r = rangeReport([clean, retried], { since: '2026-11-20' })
  assert.deepEqual(r.unassistedRate, { rate: 0.5, unassisted: 1, ended: 2, assisted: [{ item: 'u-2', works: ['work:u2'], acts: ['reopened task'] }] })
})

test("unassistedRate: System's own reopens, a Gate approval and a running Item are not assisting acts", () => {
  const auto = merged(
    record('u3', 'succeeded', [admitted(T('20'), 'u-3'), reopenedFor(T('20', '00:10:00'), undefined), terminal(T('20', '01:00:00'), 'succeeded')]),
  )
  const approved = merged(
    record('u4', 'succeeded', [
      admitted(T('20'), 'u-4'),
      terminal(T('20', '00:30:00'), 'held', 'awaits operator approval'),
      { type: 'decided', at: T('20', '00:40:00'), stepId: 'accept', decision: 'approved', reason: 'ok', caller: agent } as unknown as Unnumbered,
      terminal(T('20', '01:00:00'), 'succeeded'),
    ]),
  )
  const running = record('u5', 'running', [admitted(T('20'), 'u-5')])
  const r = rangeReport([auto, approved, running], { since: '2026-11-20' })
  assert.deepEqual(r.unassistedRate, { rate: 1, unassisted: 2, ended: 2, assisted: [] })
})

test('unassistedRate: cancel, forced admission, a pinned Worker, a Land Work and a merge no Work made assist', () => {
  const cancelled = record('u6', 'cancelled', [admitted(T('20'), 'u-6'), { ...terminal(T('20', '00:10:00'), 'cancelled'), caller: agent } as Unnumbered])
  const forced = record('u7', 'failed', [{ ...admitted(T('20'), 'u-7'), forced: true } as Unnumbered, terminal(T('20', '00:10:00'), 'failed')])
  const pinned = record('u8', 'failed', [{ ...admitted(T('20'), 'u-8'), worker: 'claude/a' } as Unnumbered, terminal(T('20', '00:10:00'), 'failed')])
  const land = merged(
    record('u9', 'succeeded', [
      { ...admitted(T('20'), 'u-9'), source: { kind: 'workflow-file', path: 'workflows/land.yaml' } } as Unnumbered,
      terminal(T('20', '00:10:00'), 'succeeded'),
    ]),
  )
  const integrate = merged(
    record('u11', 'succeeded', [
      { ...admitted(T('20'), 'u-11'), source: { kind: 'workflow-file', path: 'workflows/integrate.yaml' } } as Unnumbered,
      terminal(T('20', '00:10:00'), 'succeeded'),
    ]),
  )
  const hand = merged(record('u10', 'succeeded', [admitted(T('20'), 'u-10'), terminal(T('20', '00:10:00'), 'succeeded')]))
  const r = rangeReport([cancelled, forced, pinned, land, integrate, hand], {
    since: '2026-11-20',
    handMerges: [{ item: 'u-10', commit: 'abc', at: T('20', '05:00:00') }],
  })
  assert.equal(r.unassistedRate.rate, 0)
  assert.deepEqual(
    r.unassistedRate.assisted.map((a) => [a.item, a.acts]),
    [
      ['u-6', ['cancelled']],
      ['u-7', ['forced']],
      ['u-8', ['worker claude/a']],
      ['u-9', ['land']],
      ['u-11', ['land']],
      ['u-10', ['hand-merge']],
    ],
  )
})

test('unassistedRate is unknown with no Item that ended', () => {
  assert.deepEqual(rangeReport([OLD], { since: '2026-11-15' }).unassistedRate, { rate: 'unknown', unassisted: 0, ended: 0, assisted: [] })
})

test('speed-1: rangeReport includes duration over succeeded Works in the range', () => {
  const r = rangeReport([A, B, C, D, OLD], { since: '2026-11-15' })
  assert.deepEqual(r.duration, {
    works: 2,
    medianMinutes: 120,
    p90Minutes: 180,
    parts: {
      firstDispatchWaitMinutes: 1 / 60,
      workerAttemptsMinutes: 1 / 60,
      verifyAttemptsMinutes: 0,
      effectMinutes: 0,
    },
    reopenedShare: 0,
  })
})

test('failcount-1: two Works, each with one inconclusive verdict of cause load followed by its hold, report load with count 2 and 2 failures', () => {
  const held = (name: string, day: string) =>
    record(name, 'held', [
      admitted(T(day)),
      {
        type: 'verified',
        at: T(day, '00:01:00'),
        stepId: 'checks',
        verdict: 'inconclusive',
        reason: 'z',
        failure: { kind: 'load', check: 'unit' },
      } as unknown as Unnumbered,
      { ...terminal(T(day, '00:02:00'), 'held', 'inconclusive verification needs an operator decision'), hold: 'inconclusive' } as unknown as Unnumbered,
    ])
  const r = rangeReport([held('l1', '16'), held('l2', '17')], { since: '2026-11-15' })
  assert.deepEqual(
    r.recurringClasses.map((c) => [c.class, c.count]),
    [['load', 2]],
  )
  assert.equal(r.recurringFailureRate.failures, 2)
})
