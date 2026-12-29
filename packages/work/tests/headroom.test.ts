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
const inHours = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString()
const nextWeek = inHours(150)
const a = (ref: string, used: number, r?: Quota, rest?: Candidate['rest']): Candidate => ({
  ref,
  used,
  ...(r ? { reading: r } : {}),
  ...(rest ? { rest } : {}),
})

test('rankByHeadroom puts a week about to reset first, then orders by the worse window, keeps blind Accounts last and never chooses one that is over or rests', () => {
  const cases: { name: string; candidates: Candidate[]; order: string[]; states?: Record<string, string> }[] = [
    {
      name: 'most headroom wins: a five_hour window gives no preference however soon it resets',
      candidates: [a('a', 1, reading({ five_hour: [50, inHours(1)] })), a('b', 2, reading({ five_hour: [10, later] }))],
      order: ['b', 'a'],
    },
    {
      name: 'the worse window decides',
      candidates: [a('a', 1, reading({ five_hour: [5, later], seven_day: [70, nextWeek] })), a('b', 2, reading({ five_hour: [40, later] }))],
      order: ['b', 'a'],
    },
    {
      name: 'exactly at the ceiling is over',
      candidates: [a('a', 1, reading({ five_hour: [80, later] })), a('b', 2, reading({ five_hour: [79, later] }))],
      order: ['b'],
      states: { a: 'over', b: 'headroom' },
    },
    {
      name: 'a blind Account comes after every Account with headroom',
      candidates: [a('a', 0), a('b', 5, reading({ five_hour: [75, later] }))],
      order: ['b', 'a'],
      states: { a: 'blind' },
    },
    {
      name: 'a window past its reset no longer counts',
      candidates: [a('a', 1, reading({ five_hour: [90, earlier], seven_day: [20, later] })), a('b', 2, reading({ five_hour: [30, later] }))],
      order: ['a', 'b'],
    },
    {
      name: 'a reading with no window left is no reading',
      candidates: [a('a', 1, reading({ five_hour: [99, earlier] })), a('b', 2, reading({ five_hour: [30, later] }))],
      order: ['b', 'a'],
      states: { a: 'blind' },
    },
    {
      name: 'equal headroom goes to the least recently used, then registration order',
      candidates: [a('a', 3, reading({ w: [20] })), a('b', 1, reading({ w: [20] })), a('c', 1, reading({ w: [20] }))],
      order: ['b', 'c', 'a'],
    },
    { name: 'blind ones go least recently used first', candidates: [a('a', 3), a('b', 1)], order: ['b', 'a'] },
    {
      name: 'one that rests is never in the order, whatever its reading',
      candidates: [a('a', 0, reading({ w: [1] }), { state: 'signed-out', until: NOW + 1 }), a('b', 1), a('c', 2, undefined, { state: 'resting', until: NOW })],
      order: ['b', 'c'],
      states: { a: 'signed-out', c: 'blind' },
    },
    {
      name: 'a week that resets within 48 hours goes before more headroom',
      candidates: [a('a', 1, reading({ seven_day: [2, nextWeek] })), a('b', 2, reading({ five_hour: [7, later], seven_day: [52, inHours(38)] }))],
      order: ['b', 'a'],
    },
    {
      name: 'of two such weeks the sooner reset goes first',
      candidates: [a('a', 1, reading({ seven_day: [10, inHours(40)] })), a('b', 2, reading({ seven_day: [60, inHours(12)] }))],
      order: ['b', 'a'],
    },
    {
      name: 'equal resets go by headroom, then least recently used',
      candidates: [
        a('a', 1, reading({ seven_day: [50, inHours(12)] })),
        a('b', 3, reading({ seven_day: [20, inHours(12)] })),
        a('c', 2, reading({ seven_day: [20, inHours(12)] })),
      ],
      order: ['c', 'b', 'a'],
    },
    {
      name: 'exactly 48 hours is within',
      candidates: [a('a', 1, reading({ seven_day: [10, nextWeek] })), a('b', 2, reading({ seven_day: [50, inHours(48)] }))],
      order: ['b', 'a'],
    },
    {
      name: 'a week that resets later than 48 hours gives no preference',
      candidates: [a('a', 1, reading({ seven_day: [50, inHours(49)] })), a('b', 2, reading({ seven_day: [10, nextWeek] }))],
      order: ['b', 'a'],
    },
    {
      name: 'a week with no reset time gives no preference',
      candidates: [a('a', 1, reading({ seven_day: [50] })), a('b', 2, reading({ seven_day: [10, nextWeek] }))],
      order: ['b', 'a'],
    },
    {
      name: 'a week about to reset lifts no window over the ceiling',
      candidates: [
        a('a', 1, reading({ seven_day: [80, inHours(1)] })),
        a('b', 2, reading({ five_hour: [90, later], seven_day: [10, inHours(1)] })),
        a('c', 3, reading({ seven_day: [70, nextWeek] })),
      ],
      order: ['c'],
      states: { a: 'over', b: 'over' },
    },
    {
      name: 'headroom is the distance to the own ceiling of an Account',
      candidates: [
        { ...a('a', 1, reading({ five_hour: [40, later], seven_day: [5, nextWeek] })), ceiling: 50 },
        a('b', 2, reading({ five_hour: [60, later], seven_day: [5, nextWeek] })),
      ],
      order: ['b', 'a'],
    },
  ]
  for (const c of cases) {
    const ranking = rankByHeadroom(c.candidates, 80, NOW)
    assert.deepEqual(ranking.order, c.order, c.name)
    for (const [ref, state] of Object.entries(c.states ?? {})) assert.equal(ranking.states[ref]?.state, state, `${c.name}: ${ref}`)
  }
  const over = rankByHeadroom([a('a', 0, reading({ five_hour: [90, '2026-12-21T01:00:00.000Z'], seven_day: [85, later] }))], 80, NOW)
  assert.deepEqual(over.states.a, { state: 'over', until: later })
})
