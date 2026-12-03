/** Claude Code's quota parsers: synthetic `get_usage` answers and `rate_limit_event`s, no CLI or account access. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claudeUsage, object } from '../../testing/support/quota.ts'
import type { QuotaEvent } from '../src/quota.ts'
import { quotaFromRateLimitEvent, quotaFromUsage } from '../src/quota/claude-code.ts'

const OBS = Date.parse('2026-11-10T12:00:00.000Z')
const iso = (ms: number) => new Date(ms).toISOString()
const FIVE = '2026-11-10T14:00:00.000Z'
const SEVEN = '2026-11-15T09:00:00.000Z'
const cw = (utilization: unknown = 42, resets_at: unknown = FIVE) => ({ utilization, resets_at })
const expected = () => ({
  observedAt: iso(OBS),
  windows: { five_hour: { percentUsed: 42, resetsAt: FIVE }, seven_day: { percentUsed: 17.5, resetsAt: SEVEN } },
})
function unreadable(value: unknown, reason?: RegExp) {
  const report = object(value)
  assert.deepEqual(Object.keys(report), ['unreadable'])
  assert.equal(typeof report.unreadable, 'string')
  assert.ok(typeof report.unreadable === 'string' && report.unreadable.length > 0)
  if (reason) assert.match(report.unreadable, reason)
}
const windows = (report: unknown) => object(object(report).windows)

test('Claude normalizes both percentage windows and ISO resets', () => {
  assert.deepEqual(quotaFromUsage(claudeUsage({ five_hour: cw(), seven_day: cw(17.5, '2026-11-15T09:00:00+00:00') }), OBS), expected())
})
test('Claude ignores every unrelated entry, even junk', () => {
  assert.deepEqual(
    quotaFromUsage(
      claudeUsage({
        five_hour: cw(),
        seven_day: cw(17.5, SEVEN),
        extra: {
          model_scoped: [{ display_name: 'x', utilization: 3, resets_at: null }],
          extra_usage: { utilization: 'junk' },
          seven_day_opus: null,
          seven_day_oauth_apps: 7,
          unknown: 'junk',
        },
      }),
      OBS,
    ),
    expected(),
  )
})
test('Claude null windows and null utilization are absent, but neither window is unreadable', () => {
  for (const five_hour of [null, cw(null, null), undefined]) {
    assert.deepEqual(windows(quotaFromUsage(claudeUsage({ five_hour, seven_day: cw(17.5, SEVEN) }), OBS)), {
      seven_day: { percentUsed: 17.5, resetsAt: SEVEN },
    })
  }
  unreadable(quotaFromUsage(claudeUsage(), OBS), /does not match the checked schema/)
})
for (const [label, bad] of [
  ['negative', cw(-1)],
  ['over 100', cw(101)],
  ['string share', cw('42')],
  ['NaN', cw(NaN)],
  ['number window', 7],
  ['string window', 'x'],
  ['array window', []],
  ['seconds reset', cw(42, 1792851600)],
  ['invalid reset', cw(42, 'tomorrow')],
] as const) {
  test(`Claude ${label} makes the entire answer unreadable`, () => {
    unreadable(quotaFromUsage(claudeUsage({ five_hour: bad, seven_day: cw(17.5, SEVEN) }), OBS), /five_hour/)
    unreadable(quotaFromUsage(claudeUsage({ five_hour: cw(), seven_day: bad }), OBS), /seven_day/)
  })
}
test('Claude requires the availability boolean and a rate_limits object', () => {
  for (const answer of [null, 7, [], {}, { rate_limits_available: false }, { rate_limits: {} }, { rate_limits_available: true, rate_limits: [] }])
    unreadable(quotaFromUsage(answer, OBS))
})
const resetCases: ReadonlyArray<readonly [number, number, boolean]> = [
  [100, -3_600_000, false],
  [100, 3 * 3_600_000, true],
  [50, 401 * 86_400_000, false],
  [50, 399 * 86_400_000, true],
  [100, 401 * 86_400_000, false],
  [50, -3_600_000, true],
]
for (const [percentUsed, delta, kept] of resetCases) {
  test(`Claude reset at ${percentUsed}% and offset ${delta} is ${kept ? 'kept' : 'dropped'}`, () => {
    assert.deepEqual(windows(quotaFromUsage(claudeUsage({ five_hour: cw(percentUsed, iso(OBS + delta)) }), OBS)), {
      five_hour: { percentUsed, ...(kept ? { resetsAt: iso(OBS + delta) } : {}) },
    })
  })
}
test('Claude events use fractions and seconds; rejected without a share means 100%', () => {
  const event = (info: object) => ({ type: 'rate_limit_event', rate_limit_info: info })
  assert.deepEqual(
    quotaFromRateLimitEvent(event({ status: 'allowed', rateLimitType: 'five_hour', utilization: 0.42, resetsAt: Date.parse(FIVE) / 1000 }), OBS),
    [{ window: 'five_hour', percentUsed: 42, resetsAt: FIVE }],
  )
  assert.deepEqual(quotaFromRateLimitEvent(event({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: Date.parse(FIVE) / 1000 }), OBS), [
    { window: 'five_hour', percentUsed: 100, resetsAt: FIVE },
  ])
  for (const info of [
    { status: 'allowed', rateLimitType: 'seven_day_opus', utilization: 0.42 },
    { status: 'allowed', rateLimitType: 'five_hour' },
    { status: 'allowed', rateLimitType: 'five_hour', utilization: 1.3 },
  ])
    assert.deepEqual(quotaFromRateLimitEvent(event(info), OBS), [])
  assert.deepEqual(quotaFromRateLimitEvent({ type: 'result' }, OBS), [])
})
test('a get_usage answer with no window, or a window without a reset, is unreadable with the schema error', () => {
  unreadable(quotaFromUsage(claudeUsage({}), OBS), /does not match the checked schema/)
  unreadable(quotaFromUsage(claudeUsage({ five_hour: cw(42, null) }), OBS), /does not match the checked schema.*resets_at/)
  unreadable(quotaFromUsage(claudeUsage({ five_hour: cw(), seven_day: cw(120) }), OBS), /does not match the checked schema/)
})

const UNIFIED = {
  type: 'rate_limit_event',
  rate_limit_info: {
    status: 'allowed',
    resetsAt: 1794315600,
    rateLimitType: 'five_hour',
    unifiedWindows: {
      five_hour: { utilization: 0.43, resetsAt: 1794315600, status: 'allowed' },
      seven_day: { utilization: 0.31, resetsAt: 1794682800, status: 'allowed' },
    },
  },
}
const unifiedEvents = (): QuotaEvent[] => [
  { window: 'five_hour', percentUsed: 43, resetsAt: iso(1794315600 * 1000) },
  { window: 'seven_day', percentUsed: 31, resetsAt: iso(1794682800 * 1000) },
]
const eventReading = (observedAt = OBS) => ({
  observedAt: iso(observedAt),
  windows: {
    five_hour: { percentUsed: 43, resetsAt: iso(1794315600 * 1000) },
    seven_day: { percentUsed: 31, resetsAt: iso(1794682800 * 1000) },
  },
  source: 'rate_limit_event',
})
const streamEvent = (info: object) => ({ type: 'rate_limit_event', rate_limit_info: info })

test('Claude events read both unifiedWindows', () => {
  for (const { resetsAt } of unifiedEvents()) assert.ok(Math.abs(Date.parse(resetsAt!) - OBS) < 400 * 86_400_000)
  assert.deepEqual(quotaFromRateLimitEvent(UNIFIED, OBS), unifiedEvents())
})
test('a bad unified window does not drop the other window', () => {
  assert.deepEqual(
    quotaFromRateLimitEvent(
      streamEvent({
        unifiedWindows: {
          five_hour: { utilization: 1.3 },
          seven_day: UNIFIED.rate_limit_info.unifiedWindows.seven_day,
        },
      }),
      OBS,
    ),
    [unifiedEvents()[1]],
  )
})
for (const utilization of [undefined, null]) {
  test(`a rejected unified window with ${utilization} utilization means 100%`, () => {
    assert.deepEqual(
      quotaFromRateLimitEvent(
        streamEvent({
          unifiedWindows: {
            five_hour: { status: 'rejected', utilization, resetsAt: Date.parse(FIVE) / 1000 },
          },
        }),
        OBS,
      ),
      [{ window: 'five_hour', percentUsed: 100, resetsAt: FIVE }],
    )
  })
}
test('unifiedWindows ignores model-specific keys', () => {
  assert.deepEqual(
    quotaFromRateLimitEvent(
      streamEvent({
        unifiedWindows: {
          ...UNIFIED.rate_limit_info.unifiedWindows,
          seven_day_opus: { utilization: 0.9 },
        },
      }),
      OBS,
    ),
    unifiedEvents(),
  )
})
test('unifiedWindows wins over top-level utilization', () => {
  assert.deepEqual(quotaFromRateLimitEvent({ ...UNIFIED, rate_limit_info: { ...UNIFIED.rate_limit_info, utilization: 0.9 } }, OBS), unifiedEvents())
})
