import assert from 'node:assert/strict'
import { test } from 'node:test'
import { costCoverage, spendTotals, usageOutcome, usageRecord, usageTotals } from '../src/usage.ts'
import type { WorkEvent, WorkRecord } from '../src/record.ts'

const counts = { inputTokens: 10, cacheReadTokens: 2, outputTokens: 3, source: 's' }

test('usageRecord: tokens with a cost are known, tokens without a cost or a cache split are partial with the reason, nothing is unavailable', () => {
  assert.deepEqual(usageRecord({ ...counts, costUsd: 1 }), { state: 'observed', ...counts, costUsd: 1, outcome: 'known', origin: 'stream' })
  assert.deepEqual(usageRecord(counts), { state: 'observed', ...counts, outcome: 'partial', reason: 'the Runtime reported no cost', origin: 'stream' })
  const { cacheReadTokens: _, ...unsplit } = counts
  assert.deepEqual(usageRecord({ ...unsplit, costUsd: 1 }), {
    state: 'observed',
    ...unsplit,
    costUsd: 1,
    outcome: 'partial',
    reason: 'the Runtime did not split cache use',
    origin: 'stream',
  })
  assert.deepEqual(usageRecord(undefined, 'a stopped attempt reports no usage'), {
    state: 'unknown',
    outcome: 'unavailable',
    reason: 'a stopped attempt reports no usage',
    origin: 'none',
  })
  assert.deepEqual(usageRecord(undefined), { state: 'unknown', outcome: 'unavailable', reason: 'the Worker reported no usage', origin: 'none' })
})

test('usageOutcome: an old record without an outcome is derived from what it holds', () => {
  assert.deepEqual(usageOutcome({ state: 'unknown' }), { outcome: 'unavailable', reason: 'not recorded', origin: 'none' })
  assert.equal(usageOutcome({ state: 'observed', ...counts, costUsd: 1 }).outcome, 'known')
  assert.equal(usageOutcome({ state: 'observed', ...counts }).outcome, 'partial')
})

const at = '2026-11-26T00:00:00.000Z'
const attempt = (
  n: number,
  runtime: string,
  usage: WorkEvent extends infer E ? (E extends { type: 'observed'; usage: infer U } ? U : never) : never,
): WorkEvent[] => [
  {
    type: 'dispatched',
    seq: 0,
    at,
    stepId: 's',
    attemptId: `a:${n}`,
    executor: 'worker',
    capability: 'c',
    selected: `${runtime}/acct`,
    candidates: [],
    inputs: {},
  },
  { type: 'observed', seq: 0, at, stepId: 's', attemptId: `a:${n}`, status: 'succeeded', outputs: {}, usage },
]

test('costCoverage counts known, partial and unavailable attempts per Runtime, never unknown as zero cost', () => {
  const record = {
    id: 'work:1',
    events: [
      ...attempt(1, 'claude-code', usageRecord({ ...counts, costUsd: 1 })),
      ...attempt(2, 'claude-code', usageRecord(undefined, 'x')),
      ...attempt(3, 'codex', usageRecord(counts)),
      ...attempt(4, 'codex', { state: 'unknown' }),
    ],
  } as unknown as WorkRecord
  assert.deepEqual(costCoverage([record]), { 'claude-code': { known: 1, partial: 0, unavailable: 1 }, codex: { known: 0, partial: 1, unavailable: 1 } })
})

const day = (d: string, h = '12') => `2026-11-${d}T${h}:00:00.000Z`
const work = (name: string, admittedAt: string, ...attempts: [string, Parameters<typeof usageRecord>[0] | 'unknown'][]): WorkRecord =>
  ({
    id: `work:${name}`,
    events: [
      { type: 'admitted', seq: 0, at: admittedAt, caller: { type: 'agent', operatorId: 't' }, specId: 'x', source: { kind: 'direct-task' } },
      ...attempts.flatMap(([ref, usage], n) =>
        attempt(n, ref.split('/')[0]!, usage === 'unknown' ? { state: 'unknown' } : usageRecord(usage)).map((e) =>
          e.type === 'dispatched' ? { ...e, selected: ref } : e,
        ),
      ),
    ],
  }) as unknown as WorkRecord

test('usageTotals: sums over a fixed set of records, in total and per Runtime, Account and local day; no usage is counted apart, never as zero', () => {
  const local = new Date(2026, 10, 20, 12).toISOString()
  const localNext = new Date(2026, 10, 21, 12).toISOString()
  const records = [
    work(
      'a',
      local,
      ['claude-code/main', { inputTokens: 100, cacheReadTokens: 60, cacheWriteTokens: 10, outputTokens: 7, costUsd: 1.5, source: 's' }],
      ['claude-code/main', 'unknown'],
    ),
    work(
      'b',
      localNext,
      ['codex/alt', { inputTokens: 50, cacheReadTokens: 20, outputTokens: 3, source: 's' }],
      ['codex/alt', { inputTokens: 9, outputTokens: 1, costUsd: 0.25, source: 's' }],
    ),
  ]
  const t = usageTotals(records)
  assert.deepEqual(t.total, {
    inputTokens: 159,
    cacheReadTokens: 80,
    cacheWriteTokens: 10,
    freshInputTokens: 60,
    outputTokens: 11,
    cacheReadShare: 80 / 150,
    costUsd: 1.75,
    attempts: { known: 1, partial: 2, unavailable: 1 },
  })
  assert.deepEqual(Object.keys(t.byRuntime).sort(), ['claude-code', 'codex'])
  assert.equal(t.byRuntime['claude-code']!.inputTokens, 100)
  assert.deepEqual(t.byRuntime['claude-code']!.attempts, { known: 1, partial: 0, unavailable: 1 })
  assert.equal(t.byRuntime.codex!.cacheReadShare, 20 / 50)
  assert.equal(t.byRuntime.codex!.costUsd, 0.25)
  assert.deepEqual(Object.keys(t.byAccount).sort(), ['claude-code/main', 'codex/alt'])
  assert.equal(t.byAccount['codex/alt']!.outputTokens, 4)
  const days = Object.keys(t.byDay).sort()
  assert.equal(days.length, 2)
  assert.equal(t.byDay[days[0]!]!.inputTokens, 100)
  assert.equal(t.byDay[days[1]!]!.inputTokens, 59)
})

test('usageTotals: nothing observed gives unknown share and no cost, not zero', () => {
  const t = usageTotals([work('c', day('20'), ['codex/alt', 'unknown'])])
  assert.equal(t.total.cacheReadShare, 'unknown')
  assert.equal('costUsd' in t.total, false)
  assert.deepEqual(t.total.attempts, { known: 0, partial: 0, unavailable: 1 })
  assert.equal(usageTotals([]).total.cacheReadShare, 'unknown')
})

test('reportspend-1: each observed attempt is in one of failed, redone, unaccepted and accepted, and the four add up to the total', () => {
  const u = (n: number, costUsd?: number) => usageRecord({ inputTokens: n, outputTokens: 1, source: 's', ...(costUsd === undefined ? {} : { costUsd }) })
  const ev = (type: string, extra: object) => ({ type, seq: 0, at, ...extra }) as unknown as WorkEvent
  const obs = (id: string, step: string, status: string, usage: ReturnType<typeof usageRecord>) =>
    ev('observed', { stepId: step, attemptId: id, status, outputs: {}, usage })
  const rec = (name: string, status: string, events: WorkEvent[]) =>
    ({ id: `work:${name}`, state: { status }, events: [ev('admitted', {}), ...events] }) as unknown as WorkRecord
  const records = [
    // accepted Work: a failed attempt, a redone one (step reopened by its own stepId), the one that replaced it, and one reset by a later step
    rec('ok', 'succeeded', [
      obs('a1', 's', 'failed', u(10, 1)),
      obs('a2', 's', 'succeeded', u(20, 2)),
      obs('a4', 't', 'succeeded', u(5, 0.5)),
      ev('reopened', { stepId: 's', reason: 'r', reset: ['t'] }),
      obs('a3', 's', 'succeeded', u(30, 3)),
      obs('a5', 't', 'succeeded', u(6, 0.6)),
    ]),
    // failed Work with a succeeded attempt, a cancelled one and one without usage
    rec('bad', 'failed', [
      obs('b1', 's', 'succeeded', u(40, 4)),
      obs('b2', 's', 'cancelled', u(50)),
      obs('b3', 's', 'succeeded', { state: 'unknown' } as never),
    ]),
  ]
  const spend = spendTotals(records)
  const parts = ['failed', 'redone', 'unaccepted', 'accepted'] as const
  assert.deepEqual(
    parts.map((p) => spend[p].inputTokens),
    [60, 25, 40, 36],
  )
  assert.deepEqual(spend.failed.attempts, { known: 0, partial: 2, unavailable: 0 })
  assert.deepEqual(spend.unaccepted.attempts, { known: 0, partial: 1, unavailable: 1 })
  assert.equal(spend.failed.costUsd, 1)
  assert.equal('costUsd' in spend.unaccepted, true)
  const total = usageTotals(records).total
  assert.equal(
    parts.reduce((n, p) => n + spend[p].inputTokens, 0),
    total.inputTokens,
  )
  assert.equal(
    parts.reduce((n, p) => n + spend[p].outputTokens, 0),
    total.outputTokens,
  )
  assert.equal(
    parts.reduce((n, p) => n + (spend[p].costUsd ?? 0), 0),
    total.costUsd,
  )
  for (const k of ['known', 'partial', 'unavailable'] as const)
    assert.equal(
      parts.reduce((n, p) => n + spend[p].attempts[k], 0),
      total.attempts[k],
    )
})
