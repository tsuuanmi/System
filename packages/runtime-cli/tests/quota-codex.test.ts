/** Codex's quota parser: synthetic `account/rateLimits/read` answers and a real 0.171.0 answer, no CLI or account access. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { codexRateLimits, object } from '../../testing/support/quota.ts'
import { quotaFromRateLimits } from '../src/quota/codex.ts'

const OBS = Date.parse('2026-11-10T12:00:00.000Z')
const iso = (ms: number) => new Date(ms).toISOString()
const FIVE = '2026-11-10T14:00:00.000Z'
const SEVEN = '2026-11-15T09:00:00.000Z'
const xw = (usedPercent: unknown = 42, windowDurationMins: unknown = 300, resetsAt: unknown = Date.parse(FIVE) / 1000) => ({
  usedPercent,
  windowDurationMins,
  resetsAt,
})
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

const resetCases: ReadonlyArray<readonly [number, number, boolean]> = [
  [100, -3_600_000, false],
  [100, 3 * 3_600_000, true],
  [50, 401 * 86_400_000, false],
  [50, 399 * 86_400_000, true],
  [100, 401 * 86_400_000, false],
  [50, -3_600_000, true],
]
for (const [percentUsed, delta, kept] of resetCases) {
  test(`Codex reset at ${percentUsed}% and offset ${delta} is ${kept ? 'kept' : 'dropped'}`, () => {
    assert.deepEqual(windows(quotaFromRateLimits(codexRateLimits({ primary: xw(percentUsed, 300, (OBS + delta) / 1000) }), OBS)), {
      five_hour: { percentUsed, ...(kept ? { resetsAt: iso(OBS + delta) } : {}) },
    })
  })
}
test('Codex reads the snapshot, ignoring metadata, and converts seconds to ISO', () => {
  assert.deepEqual(quotaFromRateLimits(codexRateLimits({ primary: xw(), secondary: xw(17.5, 10080, Date.parse(SEVEN) / 1000) }), OBS), expected())
})
test('Codex maps by duration, not primary/secondary name, and skips unrelated durations', () => {
  assert.deepEqual(quotaFromRateLimits(codexRateLimits({ primary: xw(17.5, 10080, Date.parse(SEVEN) / 1000), secondary: xw() }), OBS), expected())
  for (const duration of [60, null]) {
    assert.deepEqual(windows(quotaFromRateLimits(codexRateLimits({ primary: xw(9, duration), secondary: xw() }), OBS)), {
      five_hour: { percentUsed: 42, resetsAt: FIVE },
    })
    unreadable(quotaFromRateLimits(codexRateLimits({ primary: xw(9, duration) }), OBS))
  }
  assert.deepEqual(windows(quotaFromRateLimits(codexRateLimits({ primary: xw(), secondary: null }), OBS)), { five_hour: { percentUsed: 42, resetsAt: FIVE } })
})
for (const [label, bad] of [
  ['negative', xw(-1)],
  ['over 100', xw(100.5)],
  ['string share', xw('9')],
  ['number window', 3],
  ['ISO reset', xw(9, 300, FIVE)],
  ['milliseconds reset', xw(9, 300, 1794000000000)],
  ['zero duration', xw(9, 0)],
] as const) {
  test(`Codex ${label} makes the whole report unreadable`, () => {
    unreadable(quotaFromRateLimits(codexRateLimits({ primary: bad, secondary: xw(17.5, 10080) }), OBS))
  })
}
test('Codex requires rateLimits', () => {
  unreadable(quotaFromRateLimits({}, OBS))
})
const CODEX_171 = JSON.parse(readFileSync(new URL('./codex-0.171.0-rate-limits.json', import.meta.url), 'utf8')) as unknown
test("Codex 0.171.0's real answer reads as 5h 30% and 7d 5% with their resets", () => {
  assert.deepEqual(quotaFromRateLimits(CODEX_171, OBS), {
    observedAt: iso(OBS),
    windows: { five_hour: { percentUsed: 30, resetsAt: iso(1795695432_000) }, seven_day: { percentUsed: 5, resetsAt: iso(1796282232_000) } },
  })
})
test('a Codex answer with no window, or a window without a reset, is unreadable with the schema error', () => {
  unreadable(quotaFromRateLimits(codexRateLimits({}), OBS), /does not match the checked schema/)
  unreadable(quotaFromRateLimits(codexRateLimits({ primary: xw(9, 300, null) }), OBS), /does not match the checked schema.*resetsAt/)
  unreadable(quotaFromRateLimits(codexRateLimits({ primary: xw('9') }), OBS), /does not match the checked schema/)
})
