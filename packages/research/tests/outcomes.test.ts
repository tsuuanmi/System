/** Which outcomes of the reports of a Project are offered, and that a stop at any moment and two Topics at one time lose none. */
import assert from 'node:assert/strict'
import fs, { existsSync, readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { test } from 'node:test'
import { parse } from 'yaml'
import { hold, offer } from '../src/outcomes.ts'
import { turn, type Host } from '../src/rounds.ts'
import { answer, judged, NOTE, OUTCOME, REST, TOPIC, work } from './support/report.ts'
import { START } from './support/site.ts'

/** The Project with these Topics, each with the level of its one point, and with these outcomes. */
function lists(topics: Record<string, [direction: string, level: string]>, every: unknown[], held: unknown[] = []) {
  const s = judged()
  const topic = (name: string, [direction, level]: [string, string]) =>
    s.put(`research/topics/${name}.yml`, { title: name, direction, state: 'paused', points: [{ id: 'P1', ask: 'Which?', state: 'partly', level }] })
  for (const [name, of] of Object.entries(topics)) topic(name, of)
  s.put('research/outcomes.yml', every)
  s.put('research/held.yml', held)
  const ids = (list: Record<string, unknown>[]) => list.map(({ id }) => id)
  const sorted = (fresh?: Parameters<typeof hold>[2]) => {
    if (fresh) hold(s.file('research'), START, fresh)
    offer(s.file('research'), START)
    return [ids(s.offered()), ids(s.held())]
  }
  return { ...s, topic, sorted }
}
const WORDS = 'alder birch cedar dogwood elm fir gum hazel iris juniper kapok larch maple nutmeg oak pine quince'.split(' ')
const entry = (n: number, topic: string, kind = 'development', more: object = {}) => ({
  id: `O${n}`,
  topic,
  kind,
  what: `${WORDS[n]} ${WORDS[n]}wood ${WORDS[n]}leaf`,
  why: 'x',
  points: ['P1'],
  measure: 'x',
  level: 'low',
  state: 'proposed',
  at: `2026-12-${String(n).padStart(2, '0')}T00:00:00Z`,
  ...more,
})

test('of each direction three things to do and two insights are offered: what was seen first, then by evidence, the best of each Topic before the second of any, and never one twice', () => {
  // `c` and `d` are of another direction.
  const s = lists({ a: ['tides', 'high'], b: ['tides', 'low'], c: ['boats', 'low'], d: ['boats', 'very low'] }, [
    ...[1, 2, 3, 4].map((n) => entry(n, 'a')),
    entry(5, 'b'),
    ...[6, 7, 8].map((n) => entry(n, 'a', 'insight')),
    entry(9, 'c'),
    entry(10, 'd'),
    entry(11, 'c', 'development', { same: 'O9' }),
    entry(12, 'c', 'operations', { what: 'One two three four five' }),
    entry(13, 'c', 'operations', { what: 'One two three six seven' }),
    entry(14, 'a', 'development', { state: 'later', mine: { kept: 1 } }),
  ])
  assert.deepEqual(s.sorted(), [
    ['O1', 'O2', 'O5', 'O6', 'O7', 'O9', 'O12', 'O14'],
    ['O3', 'O4', 'O8', 'O10', 'O11', 'O13'],
  ])
  assert.deepEqual([s.offered()[0]!.level, s.held()[3]!.level, s.offered().at(-1)!.mine], ['high', 'very low', { kept: 1 }])
  assert.deepEqual(
    s.events().map(({ kind, outcome, topic, offered }) => [kind, outcome, topic, offered]),
    [
      ['offer', 'O3', 'a', false],
      ['offer', 'O4', 'a', false],
      ['offer', 'O8', 'a', false],
      ['offer', 'O10', 'd', false],
      ['offer', 'O11', 'c', false],
      ['offer', 'O13', 'c', false],
    ],
  )
  const [files, count] = [[s.offered(), s.held()], s.events().length]
  s.sorted()
  assert.deepEqual([s.offered(), s.held(), s.events().length], [...files, count], 'a second time nothing moves')

  // One whose level fell goes, and what waited behind it comes.
  s.topic('b', ['tides', 'very low'])
  assert.deepEqual(s.sorted(), [
    ['O1', 'O2', 'O3', 'O6', 'O7', 'O9', 'O12', 'O14'],
    ['O4', 'O5', 'O8', 'O10', 'O11', 'O13'],
  ])
  assert.partialDeepStrictEqual(s.events().slice(-2), [
    { kind: 'offer', outcome: 'O5', offered: false, level: 'very low' },
    { kind: 'offer', outcome: 'O3', offered: true, level: 'high' },
  ])
  assert.equal(s.held().find(({ id }) => id === 'O5')!.level, 'very low')

  const [low, high] = [
    ['tides', 'low'],
    ['tides', 'high'],
  ] as [[string, string], [string, string]]
  const several = lists(
    { a: low, b: high },
    [1, 2, 3].map((n) => entry(n, 'a')),
    [entry(4, 'b')],
  )
  assert.deepEqual(several.sorted()[0], ['O1', 'O2', 'O4'], 'the best of each Topic is before the second of any')
  const seen = lists({ a: low, b: high, c: low, d: low }, [entry(1, 'a'), entry(2, 'c'), entry(3, 'd')], [entry(4, 'b')])
  assert.deepEqual(seen.sorted()[0], ['O1', 'O2', 'O3'], 'what was seen is before what is new')
  const better = lists({ a: low, b: high, c: low, d: low }, [], [entry(1, 'a'), entry(2, 'c'), entry(3, 'd'), entry(4, 'b')])
  assert.deepEqual(better.sorted()[0], ['O1', 'O2', 'O4'], 'the better evidence is before the older one')
})

test('a new outcome is held until it is offered; an answer alone brings up none, but better evidence does, and so does the end of all that was approved, until the next answer', () => {
  const [EARLY, LATE, LAST] = ['2026-12-20T08:00:00Z', '2026-12-21T08:00:00Z', '2026-12-22T08:00:00Z']
  const fresh = {
    topic: 'a',
    work: work(5),
    outcomes: [{ kind: 'development', what: 'A quay for the ferry', why: 'x', points: ['P1'], measure: 'x', level: 'low' }],
  }
  const one = lists({ a: ['tides', 'low'] }, [])
  hold(one.file('research'), START, fresh)
  assert.deepEqual([one.offered(), one.held().map(({ id, state, level }) => [id, state, level])], [[], [['O1', 'proposed', 'low']]])
  assert.deepEqual(
    one.events().map(({ kind }) => kind),
    ['outcome'],
  )
  assert.deepEqual(one.sorted(), [['O1'], []])

  /** Which of two held ones come up beside one with this answer, in a direction whose points have this level. */
  const comes = (more: object, level = 'low', others: unknown[] = [], topics: Parameters<typeof lists>[0] = {}) => {
    const s = lists(
      { a: ['tides', level], b: ['boats', 'low'], ...topics },
      [entry(1, 'a', 'development', more), ...others],
      [entry(2, 'a'), entry(3, 'a', 'insight')],
    )
    return s.sorted()[0]!.filter((id) => id === 'O2' || id === 'O3')
  }
  const [both, none] = [['O2', 'O3'], []]
  const answer = { at: LATE }
  const cases: [why: string, came: unknown[], is: string[]][] = [
    ['no answer yet', comes({ state: 'proposed' }), both],
    ['dropped', comes({ state: 'dropped', answer }), none],
    ['put off', comes({ state: 'later', answer: { at: '2026-12-21' } }), none],
    ['an insight that is used', comes({ kind: 'insight', state: 'used', answer }), none],
    ['approved, and not done', comes({ state: 'approved', answer }), none],
    ['approved without a time', comes({ state: 'approved' }), none],
    ['better evidence', comes({ state: 'dropped', answer }, 'moderate'), both],
    ['better evidence while one is approved', comes({ state: 'approved', answer }, 'moderate'), both],
    ['an answer before the two', comes({ state: 'dropped', answer: { at: '2026-12-01' } }), both],
    ['an answer of another direction', comes({ state: 'proposed' }, 'low', [entry(4, 'b', 'development', { state: 'approved', answer })]), both],
    [
      'done after the last answer',
      comes({ state: 'done', done_at: LATE, answer: { at: EARLY } }, 'low', [entry(4, 'a', 'insight', { state: 'dropped', answer: { at: EARLY } })]),
      both,
    ],
    ['done, and an answer after it', comes({ state: 'done', done_at: EARLY }, 'low', [entry(4, 'a', 'insight', { state: 'dropped', answer })]), none],
    ['done, and another one is approved', comes({ state: 'done', done_at: LAST }, 'low', [entry(4, 'a', 'development', { state: 'approved', answer })]), none],
    // A word on its use is no answer that holds, and changes nothing of when it was done.
    [
      'done and used',
      comes({ state: 'used', done_at: LATE, answer: { at: LAST } }, 'low', [entry(4, 'a', 'insight', { state: 'dropped', answer: { at: EARLY } })]),
      both,
    ],
    [
      'done and not used, before the last answer',
      comes({ kind: 'operations', state: 'unused', done_at: EARLY, answer: { at: LAST } }, 'low', [entry(4, 'a', 'insight', { state: 'dropped', answer })]),
      none,
    ],
    [
      'done without a time of it',
      comes({ state: 'done', done_at: 'heron', answer }, 'low', [entry(4, 'a', 'insight', { state: 'dropped', answer: { at: EARLY } })]),
      both,
    ],
  ]
  for (const [why, came, is] of cases) assert.deepEqual(came, is, why)

  // An answer under a Topic whose outline cannot be read may be one of this direction.
  const unread = lists({ a: ['tides', 'low'] }, [entry(1, 'broken', 'development', { state: 'dropped', answer })], [entry(2, 'a')])
  unread.put('research/topics/broken.yml', 'points: [')
  assert.deepEqual(unread.sorted(), [['O1'], ['O2']])
  // A rise that finds no room is one still when there is room, also after an answer.
  const many = [4, 5, 6].map((n) => entry(n, 'a'))
  const full = lists({ a: ['tides', 'moderate'] }, [entry(1, 'a', 'development', { state: 'dropped', answer }), ...many], [entry(2, 'a')])
  assert.deepEqual([full.sorted()[1], full.held()[0]!.level], [['O2'], 'low'])
  full.put(
    'research/outcomes.yml',
    full.offered().map((one) => (one.id === 'O4' ? { ...one, state: 'later', answer: { at: LAST } } : one)),
  )
  assert.deepEqual(full.sorted()[1], [])
  // A list can name one point very many times.
  const long = lists({ a: ['tides', 'low'] }, [])
  long.put('research/held.yml', `[{ id: O2, topic: a, kind: insight, what: A pier, level: low, state: proposed, points: [${'P1,'.repeat(200_000)}] }]`)
  assert.throws(() => long.sorted(), /a list of the outcomes would be over 1 MiB/)
})

test('an outcome gets a number that none had, one that was told before is none, and what cannot be told apart or placed stays where it is', () => {
  const fresh = (...whats: string[]) => ({
    topic: 'a',
    work: work(5),
    outcomes: whats.map((what) => ({ kind: 'development', what, why: 'x', points: ['P1'], measure: 'x', level: 'high' })),
  })
  const twice = [
    { id: 'O3', what: 'no topic', state: 'proposed' },
    { id: 'O3', state: 'proposed' },
  ]
  const s = lists(
    { a: ['tides', 'high'] },
    [entry(2, 'a', 'development', { state: 'dropped' }), 'a line', ...twice, entry(4, 'broken', 'development', { level: 'very low' })],
    [entry(7, 'a')],
  )
  s.put('research/topics/broken.yml', 'points: [')
  const repeated = `${WORDS[2]} ${WORDS[2]}wood ${WORDS[2]}leaf again`
  assert.deepEqual(s.sorted(fresh('A quay for the ferry', repeated)), [['O2', 'O3', 'O3', 'O4', 'O7', 'O8', undefined], []])
  // It was taken out of the list by hand, and the records have it.
  s.put('research/outcomes.yml', [])
  assert.deepEqual(s.sorted(fresh('A lamp for some pier')), [['O9'], []])
  assert.deepEqual(
    s.events().flatMap(({ kind, outcome }) => (kind === 'outcome' ? [outcome] : [])),
    ['O8', 'O9'],
  )
  // A list that nobody could read again is not written.
  s.put('research/outcomes.yml', [entry(1, 'a', 'development', { state: 'done', why: 'x'.repeat(1024 * 1024 - 400) })])
  assert.throws(() => s.sorted(fresh('A bell for the tower', 'Some rope near wells')), /a list of the outcomes would be over 1 MiB/)
  assert.equal(s.offered().length, 1)
})

test('of a report two new outcomes at most are taken, and none where four of its Topic wait', async () => {
  const taken = async (count: number) => {
    const s = judged()
    s.put(
      'research/held.yml',
      Array.from({ length: count }, (_, n) => entry(n + 1, 'tables')),
    )
    await s.look()
    const what = ['A quay for the ferry', 'Lamps on every pier', 'Some ropes near wells']
    s.answer(answer(NOTE, { ...REST, outcomes: what.map((one) => ({ ...OUTCOME, what: one })) }))
    await s.look()
    return s.events().filter(({ kind }) => kind === 'outcome').length
  }
  assert.deepEqual([await taken(0), await taken(3), await taken(4)], [2, 1, 0])
})

test('two Topics whose reports end at one time, and a stop at any call and at any write: one Work a try, no outcome lost or in both files, and each record once', async (t) => {
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  let last = 0
  let count = 0
  let after = false
  let armed = false
  let killed = false
  const dying = <T>(run: () => T, half: () => unknown = () => {}): T => {
    if (!armed) return run()
    if (killed) throw new Error('killed')
    const dies = ++count === last
    if (dies && !after) {
      half()
      killed = true
    }
    if (killed) throw new Error('killed')
    const done = run()
    if (dies) killed = true
    if (killed) throw new Error('killed')
    return done
  }
  for (const name of ['writeFileSync', 'renameSync', 'appendFileSync', 'rmSync'] as const) {
    const real = fs[name] as (...given: unknown[]) => unknown
    t.mock.method(fs, name, (...given: unknown[]) =>
      dying(
        () => real(...given),
        // A file or a line of which only a part was written.
        () => name === 'writeFileSync' && real(given[0], String(given[1]).slice(0, 100), ...given.slice(2)),
      ),
    )
  }
  syncBuiltinESMExports()
  const told: Record<string, string[]> = {
    boats: ['A quay for the ferry', 'Lamps on every pier'],
    tables: ['Some ropes near wells', 'Bells ring in towers'],
  }
  const report = (topic: string) => answer(NOTE, { ...REST, outcomes: told[topic]!.map((what) => ({ ...OUTCOME, what })) })
  const two = () => {
    const s = judged()
    s.put('research/topics/boats.yml', TOPIC)
    s.put('research/state/boats.json', readFileSync(s.path, 'utf8'))
    const end = (textOf: (topic: string, nth: number) => string) => {
      const tries: Record<string, number> = {}
      for (const one of s.judged) {
        const nth = (tries[one.topic] ?? 0) + 1
        tries[one.topic] = nth
        if (one.status !== 'running') continue
        s.texts.set(`sha256:${one.work}`, textOf(one.topic, nth))
        Object.assign(one, { status: 'succeeded', result: `sha256:${one.work}` })
      }
    }
    return { ...s, end }
  }
  /** For each Topic a refused try and a good one, to the end; the first turns are cut off at one place. */
  const run = async () => {
    const s = two()
    // One that is offered goes, for its evidence fell, and one that is held comes up.
    const levels = [
      { id: 'P1', ask: 'x', level: 'very low' },
      { id: 'P2', ask: 'x', level: 'high' },
    ]
    s.put('research/topics/piers.yml', { ...TOPIC, state: 'paused', direction: 'none', points: levels })
    s.put('research/outcomes.yml', [entry(1, 'piers'), entry(2, 'piers', 'insight', { state: 'used', mine: 'kept' })])
    s.put('research/held.yml', [entry(3, 'piers', 'development', { points: ['P2'], mine: 'too' })])
    count = 0
    killed = false
    const host = { ...s.host } as Record<string, unknown>
    for (const name of ['results', 'work', 'task', 'submit', 'place', 'judge', 'text', 'reports', 'mark'] as const)
      host[name] = async (given: never) => {
        // A call that is cut off comes to its end in the Host, and nobody hears of it.
        let done: unknown
        const heard = dying(() => (done = (s.host[name] as (given: never) => unknown)(given)))
        await done
        return heard
      }
    for (let n = 0; n < 7; n++) {
      armed = !killed
      await turn(s.home, (armed ? host : s.host) as unknown as Host)
      armed = false
      s.end((topic, nth) => (nth === 1 ? 'no block' : report(topic)))
    }
    return s
  }
  /** What is the same whichever Topic came first: a stop can change their order, and so the numbers. */
  const ends = (s: Awaited<ReturnType<typeof run>>) => {
    const all = [...s.offered().map((one) => ({ ...one, where: 'offered' })), ...s.held().map((one) => ({ ...one, where: 'held' }))] as Record<
      string,
      unknown
    >[]
    const named = new Map(all.map(({ id, what }) => [id, what]))
    assert.equal(named.size, all.length, 'an ID stands twice')
    const plain = (many: object[]) => many.map((one) => JSON.stringify(one)).sort()
    // A line that a stop cut off stays by itself, and the whole one stands below it.
    const lines = readFileSync(s.file('research/events.jsonl'), 'utf8').trim().split('\n')
    const events = lines
      .flatMap((one) => (one.endsWith('}') ? [JSON.parse(one)] : []))
      .map(({ kind, topic, outcome, offered }) => ({ kind, topic, outcome: named.get(outcome), offered }))
    return {
      judged: s.judged.map(({ key }) => key.split('/').slice(2, 5).join(' ')).sort(),
      lists: plain(all.map(({ id: _, ...one }) => one)),
      events: plain(events),
      pages: ['tables', 'boats'].map((topic) => parse(readFileSync(s.file(`learning/${topic}.yml`), 'utf8')).note),
      states: ['tables', 'boats'].map((topic) => {
        const { reported, reporting } = JSON.parse(readFileSync(s.file(`research/state/${topic}.json`), 'utf8'))
        return [reported.rounds, reported.day, reporting]
      }),
      left: existsSync(s.file('research/state/.outcomes.json')),
    }
  }
  const whole = ends(await run())
  const places = count
  assert.deepEqual(whole.judged, ['boats report-1 1', 'boats report-1 2', 'tables report-1 1', 'tables report-1 2'])
  const of = (kind: string) => whole.events.filter((one) => one.includes(`"kind":"${kind}"`)).length
  // Two of the four new ones are offered beside the third that their direction has room for.
  assert.deepEqual([whole.lists.length, of('outcome'), of('offer'), of('report'), whole.left], [7, 4, 5, 2, false])
  assert.ok(places > 50, String(places))
  for (last = 1; last <= places; last++)
    for (after of [false, true]) {
      const s = await run()
      assert.equal(killed, true)
      assert.deepEqual(ends(s), whole, `cut off at ${last} of ${places}, ${after ? 'after' : 'before'} it was carried out`)
    }

  // Two looks at one time, as of a Host that stops and of the next one: both read the lists and write them.
  const s = two()
  await turn(s.home, s.host)
  assert.equal(s.judged.length, 2)
  s.end(report)
  await Promise.all([turn(s.home, s.host), turn(s.home, s.host)])
  await turn(s.home, s.host)
  const all = [...s.offered(), ...s.held()]
  assert.deepEqual([all.length, new Set(all.map(({ id }) => id)).size, new Set(all.map(({ what }) => what)).size], [4, 4, 4])
  assert.deepEqual(
    ['outcome', 'report'].map((kind) => s.events().filter((one) => one.kind === kind).length),
    [4, 2],
  )
})

test('what the operator answered while a move of an outcome was half done stays, and a move that cannot be read is told', () => {
  const s = lists({ a: ['tides', 'very low'] }, [entry(1, 'a', 'development', { state: 'approved', mine: 1 }), entry(2, 'a')])
  // What a stop left: both were to be held.
  const entries = [1, 2].map((n) => ({ entry: entry(n, 'a'), offered: false }))
  s.put('research/state/.outcomes.json', JSON.stringify({ entries, lines: [] }))
  assert.deepEqual(s.sorted(), [['O1'], ['O2']])
  assert.deepEqual([s.offered()[0]!.state, s.offered()[0]!.mine], ['approved', 1])
  s.put('research/state/.outcomes.json', '{"heron')
  assert.throws(() => s.sorted(), { message: 'state/.outcomes.json cannot be used: it has not the form of a change of the outcomes' })
})
