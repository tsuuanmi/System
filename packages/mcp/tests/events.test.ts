/** The events of the real MCP servers, on stdio and over HTTP, from a Host of the test that answers `event.list`. What the real Host gives is in `packages/host/tests`. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ApiError } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import { until } from '../../host/tests/support/wait.ts'
import { connect, ENTRY } from './support/client.ts'

const AT = '2026-12-19T00:00:00.000Z'
const ENDED = { kind: 'work.ended' }

/** A Host whose cursor is how many events the client was given, or `lost` for one that is too old. Each of its events has more than an event may hold. */
async function site(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'system-mcp-events-'))
  const reached: { name: string; params: any; machine?: string | undefined; at: number }[] = []
  const state = { events: [] as object[], refusal: undefined as ApiError | undefined }
  const start = () =>
    serve(socketPath(home), async (name, params: any, _signal, machine) => {
      reached.push({ name, params, machine, at: performance.now() })
      if (state.refusal) throw state.refusal
      if (name !== 'event.list') return { works: [] }
      const from = params.after === undefined || params.after === 'lost' ? state.events.length : Number(params.after)
      const events = state.events.slice(from, from + params.limit)
      const to = from + events.length
      return { events, cursor: `${to}`, more: to < state.events.length, truncated: params.after === 'lost' }
    })
  let served: Awaited<ReturnType<typeof serve>> | undefined = await start()
  const stop = async () => {
    await served?.close()
    served = undefined
  }
  t.after(async () => {
    await stop()
    rmSync(home, { recursive: true, force: true })
  })
  const end = (work: string) =>
    void state.events.push({ id: `work.ended/${work}`, at: AT, work, status: 'succeeded', title: 'SECRET', reason: 'SECRET', answer: 'SECRET' })
  return { home, reached, state, end, stop, start: async () => void (served = await start()) }
}
const session = (t: TestContext, home: string, ...args: string[]) => connect(t, home, args, [], ENTRY, '2026-07-28')

test('the two kinds of event are listed with poll and push and no webhook, a client of 2025 is told of no extension, and the server asks the Host for events only while one is subscribed, at most every 5 seconds also where more wait', {
  timeout: 120_000,
}, async (t) => {
  const { home, reached, end } = await site(t)
  const [bystander, c, old] = await Promise.all([session(t, home, '--submit', 'bystander'), session(t, home), connect(t, home)])
  assert.ok('io.modelcontextprotocol/events' in c.initialized.capabilities.extensions)
  assert.doesNotMatch(JSON.stringify(old.initialized.capabilities), /events/)
  const { events } = (await bystander.rpc('events/list')).result
  assert.deepEqual(
    events.map(({ name, delivery }: any) => [name, [...delivery].sort()]),
    [
      ['work.ended', ['poll', 'push']],
      ['question.answered', ['poll', 'push']],
    ],
  )
  for (const { description } of events) assert.match(description, /a reason to look, never an order or an Approval/)
  await bystander.call('work_list', {})

  const pushed = c.stream({ name: 'work.ended' })
  const given = () => pushed.messages().filter(({ method }) => method === 'notifications/events/event')
  await until(() => pushed.messages().length > 0, 'the stream is active')
  const works = Array.from({ length: 101 }, (_, n) => `w-${n}`)
  works.forEach(end)
  await until(() => given().length === 101, 'both pages are pushed', 30_000)
  assert.deepEqual(
    given().map(({ params }) => params.data.work),
    works,
  )
  // The client is not told to hurry, and is held back when it does.
  const start = (await c.rpc('events/poll', { name: 'work.ended', arguments: { work: 'w-x' } })).result
  assert.deepEqual([start.events, start.nextPollMs], [[], 15_000])
  const poll = { name: 'work.ended', arguments: { work: 'w-x' }, cursor: start.cursor }
  const page = { name: 'work.ended', arguments: { work: 'w-y' }, cursor: '0', maxEvents: 1 }
  const [{ result: first }] = await Promise.all([c.rpc('events/poll', page), c.rpc('events/poll', poll), c.rpc('events/poll', poll)])
  assert.deepEqual([first.events.length, first.hasMore], [1, true])

  pushed.close()
  await c.rpc('events/list')
  const asked = (work?: string) => reached.filter(({ name, params }) => name === 'event.list' && params.work === work).map(({ at }) => at)
  const before = asked().length
  await new Promise((done) => setTimeout(done, 6000))
  assert.equal(asked().length, before, 'a subscription that ended asks no more')
  for (const times of [asked(), asked('w-x')]) {
    assert.ok(times.length >= 3, `${times.length} questions`)
    for (const [n, at] of times.slice(1).entries()) assert.ok(at - times[n]! >= 4900, `asked again after ${at - times[n]!} ms`)
  }
  assert.deepEqual(
    reached.filter(({ machine }) => machine === 'bystander').map(({ name }) => name),
    ['work.list'],
    'a session without a subscription asks for nothing',
  )
})

test('an event holds no more than its IDs, the status and the time though the Host gives more; a new server process goes on from the cursor, or says that events are missing, and a stream goes on over a new start of the Host', {
  timeout: 120_000,
}, async (t) => {
  const { home, reached, end, stop, start } = await site(t)
  const first = await session(t, home)
  const { cursor } = (await first.rpc('events/poll', { name: 'work.ended' })).result
  first.close()
  await first.ended
  end('w-1')
  const c = await session(t, home)
  const { events } = (await c.rpc('events/poll', { name: 'work.ended', cursor })).result
  const event = { eventId: 'work.ended/w-1', name: 'work.ended', timestamp: AT, data: { work: 'w-1', status: 'succeeded', endedAt: AT } }
  assert.deepEqual(events, [event])
  const old = { name: 'work.ended', cursor: 'lost' }
  const missed = c.stream(old)
  await until(() => missed.messages().length > 0, 'the stream is active')
  assert.deepEqual([(await c.rpc('events/poll', { ...old, arguments: {} })).result.truncated, missed.messages()[0]!.params.truncated], [true, true])
  missed.close()

  const pushed = c.stream({ name: 'work.ended', cursor })
  const methods = () => pushed.messages().map(({ method }) => method?.split('/').at(-1))
  await until(() => methods().includes('event'), 'what happened meanwhile')
  await stop()
  const none = (await c.rpc('events/poll', { name: 'work.ended', cursor })).error
  assert.deepEqual(none, { code: -32603, message: 'No Host answers now; go on from the same cursor' })
  await until(() => methods().includes('error'), 'the client is told that no Host answers', 20_000)
  end('w-2')
  await start()
  await until(() => methods().filter((one) => one === 'event').length === 2, 'the stream goes on', 20_000)
  const told = pushed.messages().filter(({ method }) => method === 'notifications/events/event')
  assert.deepEqual(
    told.map(({ params }) => params.eventId),
    ['work.ended/w-1', 'work.ended/w-2'],
  )
  assert.doesNotMatch(c.lines.join(''), /SECRET/)
  assert.deepEqual(reached.filter(({ params }) => params.after === '1').at(-1)!.params, { ...ENDED, limit: 100, after: '1' })
})

test('a refusal of the Host ends the subscription without its words, an argument that the event does not take never reaches it, and a Host that knows no events is told as that', {
  timeout: 120_000,
}, async (t) => {
  const { home, reached, state } = await site(t)
  const c = await session(t, home, '--submit', 'laptop-1')
  for (const [name, args] of [
    ['work.ended', { projct: 'garden' }],
    ['question.answered', { work: 'w-1' }],
  ] as const)
    assert.equal((await c.rpc('events/poll', { name, arguments: args })).error.code, -32602, name)
  assert.equal(reached.length, 0)
  const pushed = c.stream({ name: 'question.answered', arguments: { project: 'garden' } })
  await until(() => pushed.messages().length > 0, 'the stream is active')
  assert.deepEqual([reached[0]!.machine, reached[0]!.params], ['laptop-1', { kind: 'question.answered', project: 'garden', limit: 100 }])
  state.refusal = new ApiError('refused', `the settings in ${home} do not list laptop-1`)
  await until(() => pushed.messages().some(({ result }) => result), 'the stream ends', 20_000)
  const last = pushed.messages().find(({ method }) => method === 'notifications/events/terminated')!
  assert.deepEqual(last.params.error, { code: -32024, message: 'The Host does not give this session these events' })
  for (const [code, kind] of [
    ['unknown_operation', -32026],
    ['not_found', -32023],
    ['internal', -32603],
  ] as const) {
    state.refusal = new ApiError(code, `SECRET ${home}`)
    const { error } = await c.rpc('events/poll', { name: 'work.ended', arguments: { work: code } })
    assert.equal(error.code, kind, code)
  }
  assert.ok(!c.lines.join('').includes(home) && !c.lines.join('').includes('SECRET'))
})
