/** The operation `event.list` over a list in memory and records of Works: what it gives since a cursor, and to whom. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { operations, type Input } from '@system/api'
import type { Facts } from '@system/work'
import { listEvents } from '../src/events.ts'
import { seenBy } from '../src/tasks.ts'
import { memoryTasks } from './fixtures/tasks.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const NOW = Date.parse('2026-12-19T12:00:00.000Z')
const iso = (time: number) => new Date(time).toISOString()

/** A Host that holds Works whose ends a test sets; `ask` asks as it is at `now`. */
function site() {
  const ends = new Map<string, { project?: string; status: string; at?: string }>()
  const works = () =>
    [...ends].map(([id, { project, status, at }]) => ({
      view: { id, project, status, reason: 'SECRET reason' },
      events: [{ type: 'admitted', at: iso(NOW - DAY) }, ...(at === undefined ? [] : [{ type: 'terminal', at, status }])],
      publishing: false,
      title: async () => 'SECRET title',
    }))
  const facts = () => ({ works: works(), accounts: [], projects: [{ name: 'garden', path: '/g' }] }) as unknown as Facts
  const tasks = memoryTasks()
  const ask = (params: Partial<Input<'event.list'>>, now: number, seen = tasks) =>
    operations['event.list'].result.parse(
      listEvents({ home: '/nowhere', work: { facts }, tasks: () => seen }, operations['event.list'].params.parse({ kind: 'work.ended', ...params }), now),
    )
  const end = (id: string, at: number, status = 'succeeded', project = 'garden') => void ends.set(id, { project, status, at: iso(at) })
  return { ends, tasks, ask, end }
}
const ids = ({ events }: { events: { work?: string | undefined }[] }) => events.map(({ work }) => work)

test('a cursor gives each Work that ended since once, with only its IDs, its status and the time, for one Work, one Project or all, and nothing from before it', () => {
  const { ends, ask, end } = site()
  end('old', NOW - DAY)
  end('just', NOW - 10)
  ends.set('runs', { project: 'garden', status: 'running' })
  const scopes = [{}, { project: 'garden' }, { work: 'a' }]
  ends.set('a', { project: 'garden', status: 'running' })
  const starts = scopes.map((scope) => ask(scope, NOW))
  for (const start of starts) assert.deepEqual([start.events, start.more, start.truncated], [[], false, false])
  end('a', NOW + 1000, 'failed')
  end('b', NOW + 2000, 'cancelled')
  end('c', NOW + 3000, 'succeeded', 'orchard')
  const later = scopes.map((scope, n) => ask({ ...scope, after: starts[n]!.cursor }, NOW + 5000))
  assert.deepEqual(later.map(ids), [['a', 'b', 'c'], ['a', 'b'], ['a']])
  assert.deepEqual(later[0]!.events[0], { id: 'work.ended/a', at: iso(NOW + 1000), project: 'garden', work: 'a', status: 'failed' })
  assert.deepEqual(
    ask({ after: starts[0]!.cursor }, NOW + 9000),
    { ...later[0], cursor: ask({ after: starts[0]!.cursor }, NOW + 9000).cursor },
    'the same again',
  )
  for (const [n, scope] of scopes.entries()) assert.deepEqual(ids(ask({ ...scope, after: later[n]!.cursor }, NOW + 6000)), [])
  assert.throws(() => ask({ work: 'nowhere' }, NOW), { code: 'not_found' })
  assert.throws(() => ask({ project: 'nowhere' }, NOW), { code: 'not_found' })
  assert.throws(() => ask({ kind: 'question.answered', work: 'a' }, NOW), /only an event work.ended/)
})

test('pages lose and repeat nothing, also of one moment, and neither does an end that is recorded up to a minute late or while the clock went back; one that is recorded later is told to be missing, once', () => {
  const { ask, end } = site()
  const start = ask({}, NOW).cursor
  const all = Array.from({ length: 7 }, (_, n) => `w${n}`)
  for (const [n, id] of all.entries()) end(id, NOW + (n < 5 ? 1000 : 2000))
  const given: (string | undefined)[] = []
  let after = start
  for (const more of [true, true, true, false]) {
    const page = ask({ after, limit: 2 }, NOW + 3000)
    assert.equal(page.more, more)
    given.push(...ids(page))
    after = page.cursor
  }
  assert.deepEqual(given, all)
  end('late', NOW + 3000 - 59_000)
  const late = ask({ after }, NOW + 4000)
  assert.deepEqual(ids(late), ['late'])
  // The clock goes back by half a minute.
  end('back', NOW - 26_000)
  const back = ask({ after: late.cursor }, NOW - 25_000)
  assert.deepEqual([ids(back), back.truncated], [['back'], false])
  const next = ask({ after: back.cursor }, NOW + 5000)
  assert.deepEqual([ids(next), next.truncated], [[], false])
  end('later', NOW - 2 * MINUTE)
  const missed = ask({ after: next.cursor }, NOW + 6000)
  assert.deepEqual([ids(missed), missed.truncated], [[], true])
  assert.equal(ask({ after: missed.cursor }, NOW + 7000).truncated, false)
})

test('what is over 7 days old is not given but told to be missing, once; so it is after a cursor that cannot be read or lies ahead', () => {
  const { ask, end } = site()
  const start = ask({}, NOW).cursor
  const then = NOW + 8 * DAY
  const quiet = ask({ after: start }, then)
  assert.deepEqual([quiet.events, quiet.truncated], [[], false], 'nothing happened, so nothing is missing')
  end('gone', then - 7 * DAY - MINUTE)
  end('kept', then - 7 * DAY + MINUTE)
  end('new', then - MINUTE)
  const first = ask({ after: start, limit: 1 }, then)
  assert.deepEqual([ids(first), first.truncated, first.more], [['kept'], true, true])
  const second = ask({ after: first.cursor }, then)
  assert.deepEqual([ids(second), second.truncated, second.more], [['new'], false, false])
  for (const [n, after] of ['', 'nonsense', `${start}x`, ask({}, then + 2 * MINUTE).cursor].entries()) {
    const lost = ask({ after }, then)
    assert.deepEqual([lost.events, lost.truncated], [[], true], after)
    end(`next${n}`, then + 1)
    assert.deepEqual(ids(ask({ after: lost.cursor }, then + 2)), [`next${n}`], 'it goes on from now')
  }
})

test('an answer of the operator is an event with its Project and item alone, also of an item that was asked again or removed, and no withdrawn question is one; a device is given those of its Projects', async () => {
  const { tasks, ask } = site()
  const all = [tasks, seenBy(tasks, ['garden']), seenBy(tasks, [])]
  const kind = 'question.answered'
  const starts = all.map((seen) => ask({ kind }, Date.now(), seen).cursor)
  const question = async (project: string, id: string, answered: object) => {
    await tasks.ask({ project, id, question: 'SECRET?', recommend: 'SECRET' }, { ended: false })
    await tasks.answer({ project, id, ...answered })
  }
  for (const [project, id] of [
    ['garden', 'hose'],
    ['garden', 'shed'],
    ['orchard', 'quince'],
  ] as const)
    await tasks.add(operations['todo.add'].params.parse({ project, id, title: 'SECRET', when: 'now' }))
  await question('garden', 'hose', { answer: 'SECRET' })
  await question('garden', 'hose', { answer: 'SECRET' })
  await question('garden', 'shed', { withdrawn: 'SECRET' })
  await question('orchard', 'quince', { answer: 'SECRET' })
  await tasks.change({ project: 'garden', id: 'hose', remove: true })
  const since = all.map((seen, n) => ask({ kind, after: starts[n]! }, Date.now(), seen))
  const hose = ['question.answered/garden/hose/2', 'question.answered/garden/hose/4']
  const quince = 'question.answered/orchard/quince/2'
  assert.deepEqual(
    since.map(({ events }) => events.map(({ id }) => id).sort()),
    [[...hose, quince], hose, []],
  )
  const one = since[0]!.events.find(({ id }) => id === quince)!
  const { answeredAt } = tasks.lists().get('orchard')![0]!.answered!
  assert.deepEqual(one, { id: quince, at: answeredAt, project: 'orchard', item: 'quince' })
  assert.deepEqual(ask({ kind, project: 'orchard', after: starts[0]! }, Date.now()).events, [one])
  assert.deepEqual(ask({ kind, project: 'orchard', after: starts[1]! }, Date.now(), all[1]).events, [])
  assert.doesNotMatch(JSON.stringify(since), /SECRET/)
})
