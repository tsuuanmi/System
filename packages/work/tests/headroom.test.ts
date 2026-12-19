import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Quota } from '@system/api'
import { rankByHeadroom, type Candidate } from '../src/headroom.ts'

const NOW = Date.parse('2026-12-21T00:00:00.000Z')
const later = '2026-12-21T05:00:00.000Z'
const earlier = '2026-12-20T05:00:00.000Z'
const reading = (windows: Record<string, [number, string?]>): Quota => ({
  observedAt: new Date(NOW).toISOString(),
  windows: Object.fromEntries(Object.entries(windows).map(([name, [percentUsed, resetsAt]]) => [name, { percentUsed, ...(resetsAt ? { resetsAt } : {}) }])),
})
const a = (ref: string, used: number, r?: Quota, signedOut = false): Candidate => ({ ref, used, signedOut, ...(r ? { reading: r } : {}) })

test('rankByHeadroom orders by the worse window, keeps blind Accounts last and never chooses over or signed-out ones', () => {
  const cases: { name: string; candidates: Candidate[]; order: string[]; states?: Record<string, string> }[] = [
    { name: 'most headroom wins', candidates: [a('a', 1, reading({ five_hour: [50, later] })), a('b', 2, reading({ five_hour: [10, later] }))], order: ['b', 'a'] },
    { name: 'the worse window decides', candidates: [a('a', 1, reading({ five_hour: [5, later], seven_day: [70, later] })), a('b', 2, reading({ five_hour: [40, later] }))], order: ['b', 'a'] },
    { name: 'exactly at the ceiling is over', candidates: [a('a', 1, reading({ five_hour: [80, later] })), a('b', 2, reading({ five_hour: [79, later] }))], order: ['b'], states: { a: 'over', b: 'headroom' } },
    { name: 'a blind Account comes after every Account with headroom', candidates: [a('a', 0), a('b', 5, reading({ five_hour: [75, later] }))], order: ['b', 'a'], states: { a: 'blind' } },
    { name: 'a window past its reset no longer counts', candidates: [a('a', 1, reading({ five_hour: [90, earlier], seven_day: [20, later] })), a('b', 2, reading({ five_hour: [30, later] }))], order: ['a', 'b'] },
    { name: 'a reading with no window left is no reading', candidates: [a('a', 1, reading({ five_hour: [99, earlier] })), a('b', 2, reading({ five_hour: [30, later] }))], order: ['b', 'a'], states: { a: 'blind' } },
    { name: 'equal headroom goes to the least recently used, then registration order', candidates: [a('a', 3, reading({ w: [20] })), a('b', 1, reading({ w: [20] })), a('c', 1, reading({ w: [20] }))], order: ['b', 'c', 'a'] },
    { name: 'blind ones go least recently used first', candidates: [a('a', 3), a('b', 1)], order: ['b', 'a'] },
    { name: 'signed-out is never in the order', candidates: [a('a', 0, reading({ w: [1] }), true), a('b', 1)], order: ['b'], states: { a: 'signed-out' } },
  ]
  for (const c of cases) {
    const ranking = rankByHeadroom(c.candidates, 80, NOW)
    assert.deepEqual(ranking.order, c.order, c.name)
    for (const [ref, state] of Object.entries(c.states ?? {})) assert.equal(ranking.states[ref]?.state, state, `${c.name}: ${ref}`)
  }
  const over = rankByHeadroom([a('a', 0, reading({ five_hour: [90, '2026-12-21T01:00:00.000Z'], seven_day: [85, later] }))], 80, NOW)
  assert.deepEqual(over.states.a, { state: 'over', until: later })
})
