/**
 * What the Host does with the words of the operator in the inbox of a Project that is given to it, and with what they approved: each once,
 * also over a stop. Over files of a home of its own; what a real Host adds is in `directions.test.ts` and `flow.test.ts`.
 */
import assert from 'node:assert/strict'
import fs, { chmodSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { test } from 'node:test'
import { parse } from 'yaml'
import { createInbox } from '../src/inbox.ts'
import { turn, type Host } from '../src/rounds.ts'
import { DIRECTION, EMPTY, OUTLINE, site, START } from './support/site.ts'

const by = 'dashboard'
const NOW = '2026-12-31T04:49:00.000Z'
/** The time of the word number `n`, before the look. */
const at = (n: number) => `2026-12-31T04:${String(n).padStart(2, '0')}:00.000Z`
const id = (n: number) => `p-${String(n).padStart(16, '0')}`
const files = (...ns: number[]) => ns.map((n) => `${id(n)}.json`)
const WHAT = ['A quay for ferries', 'Lamps on every pier', 'Some ropes nearby', 'Two bells ring', 'One boat less']
const outcome = (n: number, more: object = {}) => ({
  id: `O${n}`,
  topic: 'tables',
  kind: 'development',
  what: WHAT[n % 5],
  why: 'The office prints one.',
  measure: 'How often it is used.',
  level: 'low',
  state: 'proposed',
  at: '2026-12-30T00:00:00Z',
  ...more,
})

/** The Project `garden`, given to the Host, with an inbox. */
function garden() {
  const s = site()
  s.put('research/state/tables.json', EMPTY)
  const path = (part: string) => s.file(`research/${part}`)
  const yml = (part: string) => parse(readFileSync(path(part), 'utf8'))
  return {
    ...s,
    /** Hands in the word number `n`, said at `when`. */
    word: (n: number, what: object, when = at(n)) => s.put(`research/inbox/${id(n)}.json`, { id: id(n), at: when, by, ...what }),
    yml,
    text: (part: string) => readFileSync(path(part), 'utf8'),
    /** The names of the files of words: those that wait, were taken and were refused. */
    names: () =>
      ['inbox', 'inbox/taken', 'inbox/refused'].map((part) =>
        existsSync(path(part))
          ? readdirSync(path(part))
              .filter((name) => !['taken', 'refused'].includes(name))
              .sort()
          : [],
      ),
    /** What the file of a word says once it was refused, or taken. */
    moved: (n: number, to = 'refused') => JSON.parse(readFileSync(path(`inbox/${to}/${files(n)[0]}`), 'utf8')),
    said: () => s.events().filter(({ kind }) => kind === 'said'),
  }
}

test('the files after words of each kind are those that the rules give: what a word is about changes, and every other field stays', async () => {
  const s = garden()
  s.put('research/directions/tides.yml', '# By hand\ntitle: Tides\ngoal: Know the tides.\nstate: proposed # not yet\nprivate: [ heron ]\nlater: { a: 1 }\n')
  chmodSync(s.file('research/directions/tides.yml'), 0o600)
  s.put('research/directions/winds.yml', {
    ...DIRECTION,
    topics: ['tables'],
    approved: { at: '2026-12-01', by: 'session' },
    feedback: [{ at: '2026-12-01', text: 'Old.' }],
  })
  s.put('research/topics/tables.yml', { ...OUTLINE, feedback: null, later: 'kept' })
  s.put('research/outcomes.yml', [outcome(1, { mine: { kept: 1 } }), outcome(2, { kind: 'insight' }), outcome(3, { state: 'done', done_at: START })])
  s.put('research/held.yml', [outcome(4, { mine: 'too' }), outcome(5)])
  const long = `${'từng chữ '.repeat(12)}cuối`
  s.word(1, { kind: 'direction', goal: 'Đường nào\n ngắn?', shown: { title: 'x' }, mine: 'kept' })
  s.word(2, { kind: 'direction', goal: long })
  s.word(3, { kind: 'direction', goal: 'Find the shoals.', title: 'Shoals  & reefs of the whole northern coast line' })
  s.word(4, { kind: 'approve', direction: 'tides' })
  s.word(5, { kind: 'pause', direction: 'winds' })
  s.word(6, { kind: 'feedback', direction: 'winds', text: ' Shorter,\n please. ' })
  s.word(7, { kind: 'feedback', topic: 'tables', text: 'x'.repeat(1001) })
  s.word(8, { kind: 'answer', topic: 'tables', outcome: 'O1', said: 'later', why: 'Not\nnow.' })
  s.word(9, { kind: 'answer', topic: 'tables', outcome: 'O2', said: 'used' })
  s.word(10, { kind: 'answer', topic: 'tables', outcome: 'O3', said: 'unused' })
  s.word(11, { kind: 'answer', topic: 'tables', outcome: 'O4', said: 'dropped' })
  const first = JSON.parse(s.text(`inbox/${files(1)[0]}`))
  await s.look()

  const said = (n: number) => ({ at: at(n), by })
  const made = (n: number, title: string, goal: string) => ({ title, goal, state: 'approved', approved: said(n), topics: [] })
  assert.deepEqual(readdirSync(s.file('research/directions')).sort(), [
    'duong-nao-ngan.yml',
    'shoals-reefs-of-the-whole-northern-coast.yml',
    'tides.yml',
    'tung-chu-tung-chu-tung-chu-tung-chu-tung.yml',
    'winds.yml',
  ])
  assert.deepEqual(s.yml('directions/duong-nao-ngan.yml'), made(1, 'Đường nào ngắn?', 'Đường nào ngắn?'))
  // 80 characters, cut at the last space.
  assert.deepEqual(s.yml('directions/tung-chu-tung-chu-tung-chu-tung-chu-tung.yml'), made(2, `${'từng chữ '.repeat(8)}từng…`, long))
  assert.deepEqual(
    s.yml('directions/shoals-reefs-of-the-whole-northern-coast.yml'),
    made(3, 'Shoals & reefs of the whole northern coast line', 'Find the shoals.'),
  )
  assert.equal(
    s.text('directions/tides.yml'),
    `# By hand\ntitle: Tides\ngoal: Know the tides.\nstate: approved # not yet\nprivate: [ heron ]\nlater: { a: 1 }\napproved:\n  at: "${at(4)}"\n  by: "dashboard"\n`,
  )
  assert.equal((statSync(s.file('research/directions/tides.yml')).mode & 0o777).toString(8), '600')
  assert.deepEqual(s.yml('directions/winds.yml'), {
    ...DIRECTION,
    topics: ['tables'],
    state: 'paused',
    approved: { at: '2026-12-01', by: 'session' },
    feedback: [
      { at: '2026-12-01', text: 'Old.' },
      { ...said(6), text: 'Shorter, please.' },
    ],
  })
  assert.deepEqual(s.yml('topics/tables.yml'), { ...OUTLINE, feedback: [{ ...said(7), text: 'x'.repeat(1000) }], later: 'kept' })
  const answered = (n: number, word: number, state: string, more: object = {}, why = '') => ({
    ...outcome(n, more),
    state,
    answer: { ...said(word), said: state, why },
  })
  assert.deepEqual(s.yml('outcomes.yml'), [
    answered(1, 8, 'later', { mine: { kept: 1 } }, 'Not now.'),
    answered(2, 9, 'used', { kind: 'insight' }),
    answered(3, 10, 'unused', { done_at: START }),
    answered(4, 11, 'dropped', { mine: 'too' }),
    // The next one comes up: a result was done after the last answer.
    outcome(5),
  ])
  assert.deepEqual(s.yml('held.yml'), [])
  assert.deepEqual(s.names(), [[], files(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11), []])
  assert.deepEqual(s.moved(1, 'taken'), { ...first, taken: { at: NOW, result: 'done', why: '' } })
  const modes = ['', files(1)[0]].map((name) => (statSync(s.file(`research/inbox/taken/${name}`)).mode & 0o777).toString(8))
  assert.deepEqual(modes, ['700', '600'])
  const line = (n: number, what: string, on: object, said: string | null) => ({
    ...{ at: START, kind: 'said', input: id(n), what, by, on, said },
    result: 'taken',
    why: '',
  })
  const on = (outcome: string) => ({ topic: 'tables', outcome })
  assert.deepEqual(
    s.said().map(({ id, ...one }) => (assert.match(id, /^e-[0-9a-f]{16}$/), one)),
    [
      line(1, 'direction', {}, 'Đường nào ngắn?'),
      line(2, 'direction', {}, long),
      line(3, 'direction', {}, 'Find the shoals.'),
      line(4, 'approve', { direction: 'tides' }, null),
      line(5, 'pause', { direction: 'winds' }, null),
      line(6, 'feedback', { direction: 'winds' }, 'Shorter, please.'),
      line(7, 'feedback', { topic: 'tables' }, 'x'.repeat(1000)),
      line(8, 'answer', on('O1'), 'later'),
      line(9, 'answer', on('O2'), 'used'),
      line(10, 'answer', on('O3'), 'unused'),
      line(11, 'answer', on('O4'), 'dropped'),
    ],
  )
  // The readers of the page take all of it, and nothing waits or was refused.
  const { learning, feedback } = createInbox(s.home, 'session', { now: () => Date.parse(START) }).shown('garden')
  assert.deepEqual([learning.research.refused, feedback.starting, feedback.said, feedback.refused], [[], [], [], []])
})

test('the name of a new direction spells out no email and no path of its title or its words, which its file keeps', async () => {
  const s = garden()
  const long = `${'n'.repeat(60)}@example.com`
  const goals = ['Ask ann@example.com about tides', 'Read /home/ann/heron/log first', `Tell ${long} ${'why '.repeat(20)}now`]
  for (const [n, goal] of goals.entries()) s.word(n + 1, { kind: 'direction', goal })
  s.word(4, { kind: 'direction', goal: 'Find the shoals.', title: 'Shoals for ann@example.com' })
  await s.look()
  const names = ['ask-private-about-tides', 'read-private-first', 'shoals-for-private', 'tell-private-why-why-why-why-why-why-why']
  assert.deepEqual(readdirSync(s.file('research/directions')).sort(), [...names, 'tides'].map((name) => `${name}.yml`).sort())
  const { title, goal } = s.yml('directions/ask-private-about-tides.yml')
  assert.deepEqual([title, goal, s.yml('directions/shoals-for-private.yml').title], [goals[0], goals[0], 'Shoals for ann@example.com'])
  assert.deepEqual(s.names(), [[], files(1, 2, 3, 4), []])
})

test('two words on one thing are done in the order in which they were said, whatever their files are named, and the Topics of that look follow the last one', async () => {
  const s = garden()
  s.put('research/state/tables.json', { ...EMPTY, waiting: [{ point: 'P1', title: 'Table 1?', goal: 'Open it.', decides: 'It.', evidence: 'A page.' }] })
  s.put('research/outcomes.yml', [outcome(1, { kind: 'operations' })])
  s.word(9, { kind: 'pause', direction: 'tides' }, at(1))
  s.word(1, { kind: 'approve', direction: 'tides' }, at(2))
  s.word(8, { kind: 'answer', topic: 'tables', outcome: 'O1', said: 'dropped' }, at(3))
  s.word(2, { kind: 'answer', topic: 'tables', outcome: 'O1', said: 'later' }, at(4))
  // At one time the name of the file decides.
  s.word(7, { kind: 'feedback', direction: 'tides', text: 'Second.' }, at(5))
  s.word(6, { kind: 'feedback', direction: 'tides', text: 'First.' }, at(5))
  assert.equal(await s.look(), undefined)
  const { state, feedback } = s.yml('directions/tides.yml')
  const [answered] = s.yml('outcomes.yml')
  assert.deepEqual([state, feedback.map(({ text }: { text: string }) => text), s.orders.length], ['approved', ['First.', 'Second.'], 1])
  assert.deepEqual([answered.state, answered.answer.at], ['later', at(4)])
  assert.deepEqual(
    s.said().map(({ input }) => input),
    [9, 1, 8, 2, 6, 7].map(id),
  )
  s.word(3, { kind: 'pause', direction: 'tides' }, at(6))
  assert.equal(await s.look(), 'the state of its direction is not approved')
})

test('a word is refused for each reason, in no word of its file, the next ones are done, and only what may be a pause that cannot be read stops the Topics', async () => {
  const s = garden()
  const secret = 'ann@example.com /home/ann/heron'
  s.put('research/directions/Odd Name.yml', DIRECTION)
  symlinkSync(s.file('research/directions/tides.yml'), s.file('research/directions/link.yml'))
  s.put('research/directions/full.yml', { ...DIRECTION, feedback: Array.from({ length: 500 }, () => ({ at: '2026-12-01', text: 'Old.' })) })
  s.put('research/directions/long.yml', { ...DIRECTION, later: 'x'.repeat(1024 * 1024 - 300) })
  const twice = [outcome(3), outcome(3)]
  const entries = [outcome(1), outcome(2, { state: 'done' }), ...twice, outcome(4, { kind: 'heron' })]
  s.put('research/outcomes.yml', [...entries, { id: 'O5', topic: 'tables', level: 'low', state: 'proposed' }])
  s.put(`research/inbox/taken/${files(1)[0]}`, { id: id(1), at: at(1), kind: 'pause', direction: 'tides' })
  const answer = { kind: 'answer', topic: 'tables', outcome: 'O1', said: 'dropped' }
  const cases: [word: object, why: string][] = [
    [{ kind: 'pause', direction: 'tides' }, 'a file of this name was taken already'],
    [{ kind: 'heron' }, 'it has not the form of a word'],
    [{ kind: 'feedback', direction: 'tides' }, 'it has not the form of a word'],
    [{ kind: 'approve', direction: 'tides', at: secret }, 'it has not the form of a word'],
    [{ kind: 'approve', direction: 'tides', by: 7 }, 'it does not say by which way it came'],
    [{ kind: 'pause', direction: 'nowhere' }, 'the direction is not there'],
    [{ kind: 'pause', direction: '../directions/tides' }, 'the direction has no plain name'],
    [{ kind: 'pause', direction: 'Odd Name' }, 'the direction has no plain name'],
    [{ kind: 'pause', direction: 'link' }, 'the direction is a link or no file'],
    [{ kind: 'feedback', topic: 'nowhere', text: 'x' }, 'the Topic is not there'],
    [{ kind: 'feedback', topic: secret, text: secret }, 'the Topic has no plain name'],
    [{ kind: 'feedback', direction: 'full', text: 'x' }, 'the direction could not be read any more with it'],
    [{ kind: 'feedback', direction: 'long', text: 'x'.repeat(400) }, 'the direction could not be read any more with it'],
    [{ kind: 'direction', goal: 'Tides' }, 'there is a direction of this name already'],
    [{ kind: 'direction', goal: '潮?' }, 'no name can be made of its title'],
    [{ ...answer, outcome: 'O9' }, 'the outcome is not there'],
    [{ ...answer, topic: 'other' }, 'the outcome is not there'],
    [{ ...answer, outcome: 'O3' }, 'another outcome has the same ID'],
    [{ ...answer, outcome: 'O5' }, 'the entry of the outcome cannot be used'],
    [{ ...answer, said: 'used' }, 'the outcome does not take that answer in its state'],
    [{ ...answer, outcome: 'O2' }, 'the outcome does not take that answer in its state'],
    [{ ...answer, outcome: 'O4' }, 'the outcome does not take that answer in its state'],
  ]
  for (const [n, [word]] of cases.entries()) s.word(n + 1, word)
  s.word(30, { kind: 'feedback', direction: 'tides', text: 'Done all the same.' })
  const before = s.text('outcomes.yml')
  // What will be refused is not shown as done while it waits either.
  const { results } = createInbox(s.home, 'session').shown('garden').learning.research
  assert.deepEqual(
    results
      .filter(({ id }) => id === 'O1' || id === 'O2')
      .map(({ state }) => state)
      .sort(),
    ['done', 'proposed'],
  )
  assert.equal(await s.look(), 'no Question waits')
  for (const [n, [word, why]] of cases.entries())
    assert.deepEqual(s.moved(n + 1), { id: id(n + 1), at: at(n + 1), by, ...word, taken: { at: NOW, result: 'refused', why } }, why)
  assert.deepEqual(s.names()[0], [])
  const { state, feedback } = s.yml('directions/tides.yml')
  assert.deepEqual([state, feedback.length, s.text('outcomes.yml')], ['approved', 1, before])
  assert.deepEqual(readdirSync(s.file('research/directions')).sort(), ['Odd Name.yml', 'full.yml', 'link.yml', 'long.yml', 'tides.yml'])
  const records = s.said()
  assert.deepEqual(records.map(({ result, why }) => `${result} ${why}`).sort(), [...cases.map(([, why]) => `refused ${why}`), 'taken '].sort())
  assert.doesNotMatch(s.text('events.jsonl'), /\bann\b/)
  const told = records.find(({ input }) => input === id(11))
  assert.deepEqual([told.said, told.on], ['[private] [private]', { topic: '[private] [private]' }])

  // Where it is not known whether a file is a pause, it stays, and the other words are done.
  const stops = 'research/inbox cannot be used, and a pause may wait there: '
  const unread: [file: string, why: string][] = [
    ['{"heron', 'is no press of the page'],
    ['{}', 'is no press of the page'],
    [JSON.stringify({ id: id(40), at: at(40), by, kind: 'pause' }), 'is no press of the page'],
    [JSON.stringify('x'.repeat(1024 * 1024)), 'is over 1 MiB'],
  ]
  for (const [n, [text, why]] of unread.entries()) {
    s.put(`research/inbox/${files(40)[0]}`, text)
    s.word(41 + n, { kind: 'feedback', direction: 'tides', text: `Number ${n}.` })
    assert.equal(await s.look(), stops + why)
    assert.deepEqual([s.names()[0], s.yml('directions/tides.yml').feedback.length], [files(40), 2 + n])
    const { refused } = createInbox(s.home, 'session').shown('garden').learning.research
    assert.deepEqual(
      refused.flatMap(({ file, why }) => (/^research\/inbox\/p-/.test(file) ? [[file, why]] : [])),
      [[`research/inbox/${files(40)[0]}`, why]],
    )
  }
  rmSync(s.file(`research/inbox/${files(40)[0]}`))
  assert.equal(await s.look(), 'no Question waits')
})

test('a word waits, and that is told, while the file that it is about or a folder of its way cannot be used; it is done once that is mended', async () => {
  const s = garden()
  const told = (why: string) => `a word of the operator is not carried out yet: ${why}`
  s.put('research/directions/winds.yml', 'title: [')
  s.put('research/outcomes.yml', 'heron: 1')
  s.word(1, { kind: 'pause', direction: 'winds' })
  s.word(2, { kind: 'answer', topic: 'tables', outcome: 'O1', said: 'later' })
  s.word(3, { kind: 'feedback', topic: 'tables', text: 'Shorter.' })
  const stands = (await s.look())!
  assert.ok(stands.includes(told('the direction cannot be used: ')), stands)
  assert.ok(stands.includes('; outcomes.yml cannot be used: is no YAML list'), stands)
  assert.deepEqual([s.names(), s.said().length], [[files(1, 2), files(3), []], 1])
  s.put('research/directions/winds.yml', DIRECTION)
  s.put('research/outcomes.yml', [outcome(1)])
  await s.look()
  assert.deepEqual([s.names()[0], s.yml('directions/winds.yml').state, s.yml('outcomes.yml')[0].state], [[], 'paused', 'later'])

  const away = s.file('away')
  for (const part of ['inbox/taken', 'state']) {
    renameSync(s.file(`research/${part}`), away)
    symlinkSync(away, s.file(`research/${part}`))
    s.word(4, { kind: 'pause', direction: 'tides' })
    const why = (await s.look())!
    assert.ok(why.includes(told(`the directory ${part.split('/').at(-1)} is a link`)), part)
    // A pause holds while it waits.
    if (part !== 'state') assert.match(why, /^the state of its direction is not approved; /)
    assert.deepEqual([s.names()[0], s.yml('directions/tides.yml').state], [files(4), 'approved'])
    rmSync(s.file(`research/${part}`))
    renameSync(away, s.file(`research/${part}`))
  }
  for (const begun of ['{"heron', { file: '../heron.json', to: 'refused', moved: '{}', line: '{}' }]) {
    s.put('research/state/.word.json', begun)
    assert.ok((await s.look())!.includes(told('state/.word.json cannot be used: it has not the form of a word that was begun')))
    assert.equal(existsSync(s.file('research/inbox/heron.json')), false)
  }
  rmSync(s.file('research/state/.word.json'))
  assert.equal(await s.look(), 'the state of its direction is not approved')
})

test('a stop at any write, and two looks at one time, do each word and each approved outcome once, and lose no entry', async (t) => {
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
      throw new Error('killed')
    }
    const done = run()
    if (dies) {
      killed = true
      throw new Error('killed')
    }
    return done
  }
  for (const name of ['writeFileSync', 'renameSync', 'appendFileSync', 'rmSync', 'mkdirSync'] as const) {
    const real = fs[name] as (...given: unknown[]) => unknown
    t.mock.method(fs, name, (...given: unknown[]) =>
      dying(
        () => real(...given),
        // A file of which only a part was written.
        () => name === 'writeFileSync' && real(given[0], String(given[1]).slice(0, 40), ...given.slice(2)),
      ),
    )
  }
  syncBuiltinESMExports()
  // One that nobody began, and one that somebody did: the operator turns both down.
  const taken = [5, 6].map((n) => ({ ...outcome(n), state: 'approved', item: `research-o${n}` }))
  const made = () => {
    const s = garden()
    rmSync(s.file('research/state'), { recursive: true })
    s.put('research/outcomes.yml', [outcome(1, { mine: 1 }), outcome(2, { state: 'approved', item: 'research-o2' }), ...taken])
    for (const { item } of taken) s.list.push({ project: 'garden', id: item, title: 'x', note: 'Approved' })
    s.begun.add('research-o6')
    s.put('research/held.yml', [outcome(3, { mine: 'too' }), outcome(4)])
    s.finished['research-o2'] = START
    s.word(1, { kind: 'direction', goal: 'Find the shoals.' })
    s.word(2, { kind: 'pause', direction: 'tides' })
    s.word(3, { kind: 'approve', direction: 'tides' })
    s.word(4, { kind: 'feedback', direction: 'tides', text: 'Shorter.' })
    s.word(5, { kind: 'feedback', topic: 'tables', text: 'Longer.' })
    s.word(6, { kind: 'answer', topic: 'tables', outcome: 'O3', said: 'later' })
    s.word(7, { kind: 'answer', topic: 'tables', outcome: 'O3', said: 'approved' })
    s.word(8, { kind: 'pause', direction: 'nowhere' })
    s.word(9, { kind: 'answer', topic: 'tables', outcome: 'O5', said: 'dropped' })
    s.word(10, { kind: 'answer', topic: 'tables', outcome: 'O6', said: 'later' })
    return s
  }
  type Made = ReturnType<typeof made>
  const ends = (s: Made) => ({
    names: s.names(),
    directions: readdirSync(s.file('research/directions'))
      .filter((file) => file.endsWith('.yml'))
      .map((file) => [file, s.yml(`directions/${file}`)]),
    outline: s.yml('topics/tables.yml'),
    lists: [s.yml('outcomes.yml'), s.yml('held.yml')] as Record<string, unknown>[][],
    // A line that a stop cut off stays by itself, and the whole one stands below it.
    said: s
      .text('events.jsonl')
      .trim()
      .split('\n')
      .flatMap((one) => (one.endsWith('}') ? [JSON.parse(one)] : []))
      .filter(({ kind }) => kind === 'said'),
    list: s.list,
    left: ['.word.json', '.outcomes.json'].filter((name) => existsSync(s.file(`research/state/${name}`))),
  })
  const run = async (looks: (s: Made, host: Host) => Promise<unknown>) => {
    const s = made()
    count = 0
    killed = false
    const host: Host = {
      ...s.host,
      async list(item) {
        // One that is cut off is on the list, and nobody hears of it.
        const there = s.host.list(item)
        dying(() => {})
        return there
      },
      async takeBack(item) {
        const taken = s.host.takeBack(item)
        dying(() => {})
        return taken
      },
    }
    await looks(s, host)
    armed = false
    await turn(s.home, s.host)
    return ends(s)
  }
  const cut = (s: Made, host: Host) => {
    armed = true
    return turn(s.home, host)
  }
  const whole = await run(cut)
  const places = count
  assert.deepEqual(
    whole.lists[0]!.map(({ id, state, item, mine }) => [id, state, item, mine]),
    [
      ['O1', 'proposed', undefined, 1],
      ['O2', 'done', 'research-o2', undefined],
      ['O3', 'approved', 'research-o3', 'too'],
      ['O5', 'dropped', undefined, undefined],
      ['O6', 'later', 'research-o6', undefined],
    ],
  )
  assert.deepEqual(whole.list.map(({ id, note }) => [id, note.split('\n').length]).sort(), [
    ['research-o3', 1],
    ['research-o6', 2],
  ])
  assert.deepEqual([whole.lists[1]!.length, whole.said.length, whole.list.length, whole.left], [1, 10, 2, []])
  assert.deepEqual(whole.names, [[], files(1, 2, 3, 4, 5, 6, 7, 9, 10), files(8)])
  assert.ok(places > 50, String(places))
  for (last = 1; last <= places; last++)
    for (after of [false, true]) {
      const end = await run(cut)
      assert.equal(killed, true)
      assert.deepEqual(end, whole, `cut off at ${last} of ${places}, ${after ? 'after' : 'before'} it was carried out`)
    }
  last = 0
  assert.deepEqual(await run((s, host) => Promise.all([turn(s.home, host), turn(s.home, host)])), whole)

  // A file that comes again after it was taken does not bring back an answer that a later one replaced.
  const s = made()
  const again = s.text(`inbox/${files(6)[0]}`)
  await turn(s.home, s.host)
  s.put(`research/inbox/${files(6)[0]}`, again)
  await turn(s.home, s.host)
  const [state, { taken: put }] = [s.yml('outcomes.yml').find(({ id }: { id: string }) => id === 'O3').state, s.moved(6)]
  assert.deepEqual([state, put.why, s.moved(6, 'taken').taken.result], ['approved', 'a file of this name was taken already', 'done'])
})

test('of a Project that is not given to the Host no file changes, whatever waits there', async () => {
  for (const flow of [undefined, { by: 'program' }]) {
    const s = garden()
    rmSync(s.file('research/flow.yml'))
    if (flow) s.put('research/flow.yml', flow)
    s.put('research/outcomes.yml', [outcome(1), outcome(2, { state: 'approved' })])
    s.approve()
    s.put('research/directions/shoals.yml', { title: 'Shoals', goal: 'Know them.', state: 'approved', topics: ['depths'] })
    s.word(1, { kind: 'pause', direction: 'tides' })
    s.word(2, { kind: 'heron' })
    s.put('research/state/.word.json', '{}')
    const tree = () =>
      readdirSync(s.file(''), { recursive: true, encoding: 'utf8' })
        .sort()
        .map((name) => {
          const stat = statSync(s.file(name))
          return [name, stat.mtimeMs, stat.isFile() && readFileSync(s.file(name), 'utf8')]
        })
    const before = tree()
    assert.equal((await turn(s.home, s.host)).size, 0)
    assert.deepEqual([tree(), s.list, s.judged], [before, [], []])
  }
})

test('an approved outcome is one item of the work list with its words, and it is done when the list says that the item is', async () => {
  const s = garden()
  const approved = (n: number, more: object = {}) =>
    outcome(n, { state: 'approved', answer: { at: '2026-12-31T11:01:00+07:00', by, said: 'approved', why: '' }, ...more })
  const long = 'long '.repeat(50)
  s.put('research/outcomes.yml', [
    approved(1, { what: `Ask\n ann@example.com ${long}`, mine: 'kept' }),
    approved(2, { kind: 'operations', measure: '', answer: undefined }),
    outcome(3, { state: 'later' }),
    approved(4, { item: 'by-hand' }),
  ])
  await s.look()
  const why = 'Why: The office prints one.'
  const [title, project] = [`Ask [private] ${long}`.slice(0, 200).trim(), 'garden']
  assert.deepEqual(s.list, [
    {
      project,
      id: 'research-o1',
      title,
      note: `Approved 2026-12-31T04:01 UTC, result O1 of the Topic tables. ${why} Measure: How often it is used.`,
    },
    { project, id: 'research-o2', title: WHAT[2], note: `Approved, result O2 of the Topic tables. ${why} Measure: none` },
  ])
  const shown = () => s.yml('outcomes.yml').map(({ id, state, item, done_at, mine }: Record<string, unknown>) => [id, state, item, done_at, mine])
  const between = [
    ['O2', 'approved', 'research-o2', undefined, undefined],
    ['O3', 'later', undefined, undefined, undefined],
  ]
  const byHand = ['O4', 'approved', 'by-hand', undefined, undefined]
  assert.deepEqual(shown(), [['O1', 'approved', 'research-o1', undefined, 'kept'], ...between, byHand])
  await s.look()
  assert.equal(s.list.length, 2)
  // One of which the day alone is known is done now.
  Object.assign(s.finished, { 'research-o1': '2026-12-31T04:30:00Z', 'by-hand': '2026-12-30' })
  s.at(1)
  await s.look()
  assert.deepEqual(shown(), [
    ['O1', 'done', 'research-o1', '2026-12-31T04:30:00Z', 'kept'],
    ...between,
    ['O4', 'done', 'by-hand', '2026-12-31T05:49:00Z', undefined],
  ])

  // What keeps one off the list is told, and stops neither the others nor the Topic.
  const told = (why: string) => `no Question waits; what was approved is not all on the work list: ${why}`
  s.put('research/outcomes.yml', [approved(5), approved(5, { topic: 'other' }), approved(6, { id: 'heron' }), approved(7, { what: ' ' }), approved(8)])
  assert.equal(await s.look(), told('4 approved results have no words, or no ID of their own such as O1'))
  assert.equal(s.list.at(-1)!.id, 'research-o8')
  const refusing = async (more: Partial<Host>) => (await turn(s.home, { ...s.host, ...more })).get('garden/tables')
  s.put('research/outcomes.yml', [approved(9)])
  assert.equal(await refusing({ list: async () => ({ refused: 'no list' }) }), told('no list'))
  assert.equal(shown()[0][2], undefined)
  await s.look()
  assert.equal(await refusing({ finished: async () => ({ refused: 'no list' }) }), told('no list'))
  // An answer that came while the list was asked stays.
  await refusing({
    finished: async () => {
      s.put('research/outcomes.yml', [approved(9, { state: 'dropped', item: 'research-o9' })])
      return { done: { 'research-o9': START }, gone: [] }
    },
  })
  assert.equal(shown()[0][1], 'dropped')
})

test('what was approved and is then dropped or put off leaves the work list, unless somebody began it: that stays and says so once; approved again it is listed again, and no later answer is lost', async () => {
  const s = garden()
  s.put(
    'research/outcomes.yml',
    [1, 2, 3].map((n) => outcome(n, { state: 'approved' })),
  )
  await s.look()
  const ids = () => s.list.map(({ id }) => id).sort()
  assert.deepEqual(ids(), ['research-o1', 'research-o2', 'research-o3'])
  s.begun.add('research-o3')
  const answer = (word: number, n: number, said: string, why = '') => s.word(word, { kind: 'answer', topic: 'tables', outcome: `O${n}`, said, why })
  answer(1, 1, 'dropped')
  answer(2, 2, 'later')
  answer(3, 3, 'dropped', 'Ask\nann@example.com.')
  // The list of this Host cannot be written: that is told, and the next look tries again.
  const stands = (await turn(s.home, { ...s.host, takeBack: async () => ({ refused: 'no list' }) })).get('garden/tables')!
  assert.ok(
    stands.endsWith(
      'the work list: O1 is not approved any more, and may still be there: no list; O2 is not approved any more, and may still be there: no list; O3 is not approved any more, and may still be there: no list',
    ),
    stands,
  )
  assert.equal(ids().length, 3)
  assert.equal(await s.look(), 'no Question waits')
  await s.look()
  assert.deepEqual(ids(), ['research-o3'])
  const lines = () =>
    s.list
      .find(({ id }) => id === 'research-o3')!
      .note.split('\n')
      .slice(1)
  const dropped = 'Not approved any more: the operator answered dropped 2026-12-31T04:03 UTC. Why: Ask [private].'
  assert.deepEqual(lines(), [dropped])
  // Also where somebody wrote below it.
  const mine = 'Paper is ordered.'
  s.list[0]!.note += `\n${mine}`
  await s.look()
  assert.deepEqual(lines(), [dropped, mine])
  // Another answer on it is told too, and so is an approval: an earlier line alone would say the contrary.
  answer(4, 3, 'later')
  await s.look()
  const later = 'Not approved any more: the operator answered later 2026-12-31T04:04 UTC. Why: none'
  assert.deepEqual(lines(), [dropped, mine, later])
  for (const n of [1, 2, 3]) answer(4 + n, n, 'approved')
  await s.look()
  await s.look()
  assert.deepEqual(ids(), ['research-o1', 'research-o2', 'research-o3'])
  assert.match(lines()[3]!, /^Approved 2026-12-31T04:07 UTC, result O3 /)
  assert.equal(lines().length, 4)
  const shown = () => s.yml('outcomes.yml').map(({ state, item, taken_back }: Record<string, unknown>) => [state, item, taken_back])
  assert.deepEqual(
    shown(),
    [1, 2, 3].map((n) => ['approved', `research-o${n}`, undefined]),
  )
  // A stop after the item was taken off, and an approval before the next look.
  answer(8, 1, 'later')
  await turn(s.home, {
    ...s.host,
    async takeBack(item) {
      await s.host.takeBack(item)
      throw new Error('killed')
    },
  })
  assert.deepEqual(ids(), ['research-o2', 'research-o3'])
  answer(9, 1, 'approved')
  await s.look()
  assert.deepEqual([ids().length, shown()[0]], [3, ['approved', 'research-o1', undefined]])
})

test('an approved outcome keeps the others of its direction back while its item is on the work list or that is not known, and no longer once the item was removed', async () => {
  const s = garden()
  s.put('research/outcomes.yml', [outcome(1, { state: 'approved', answer: { at: '2026-12-31T04:00:00Z', by, said: 'approved', why: '' } })])
  s.put('research/held.yml', [outcome(2)])
  const offered = () => s.yml('outcomes.yml').map(({ id }: { id: string }) => id)
  await s.look()
  await s.look()
  assert.deepEqual(offered(), ['O1'])
  s.list.length = 0
  await turn(s.home, { ...s.host, finished: async () => ({ refused: 'no list' }) })
  assert.deepEqual(offered(), ['O1'])
  await s.look()
  assert.deepEqual(offered(), ['O1', 'O2'])
  assert.deepEqual([s.list, s.yml('outcomes.yml')[0].state], [[], 'approved'])
})

test('a word that would make a list too large waits alone, and one whose name is too long for a file is refused: the later ones are done', async () => {
  const s = garden()
  const big = (n: number, size: number) => outcome(n, { state: 'dropped', why: 'x'.repeat(size) })
  s.put('research/outcomes.yml', [big(1, 1024 * 1024 - 600)])
  // Of very low evidence, so that no look offers it.
  const held = outcome(2, { level: 'very low' })
  s.put('research/held.yml', [held])
  s.word(1, { kind: 'answer', topic: 'tables', outcome: 'O2', said: 'later', why: 'y'.repeat(900) })
  s.word(2, { kind: 'feedback', topic: 'q'.repeat(300), text: 'Shorter.' })
  s.word(3, { kind: 'pause', direction: 'q'.repeat(252) })
  // Of this one the file can be there, and no name with an ending more.
  const longest = 'q'.repeat(251)
  s.put(`research/directions/${longest}.yml`, DIRECTION)
  s.word(4, { kind: 'pause', direction: longest })
  for (const _ of [1, 2]) {
    assert.match((await s.look())!, /a word of the operator is not carried out yet: a list of the outcomes would be over 1 MiB/)
    assert.deepEqual([s.names(), existsSync(s.file('research/state/.word.json'))], [[files(1), files(4), files(2, 3)], false])
  }
  assert.deepEqual(
    [2, 3].map((n) => s.moved(n).taken.why),
    ['the Topic has a name that is too long', 'the direction has a name that is too long'],
  )
  assert.deepEqual([s.yml(`directions/${longest}.yml`).state, s.yml('held.yml')], ['paused', [held]])
  s.put('research/outcomes.yml', [big(1, 10)])
  await s.look()
  assert.deepEqual([s.names()[0], s.yml('outcomes.yml')[1].state], [[], 'later'])
})

test('a word that waits and an approval that is not on the work list are told of the Project too, which may have no outline', async () => {
  const s = garden()
  rmSync(s.file('research/topics'), { recursive: true })
  s.put('research/directions/winds.yml', 'title: [')
  s.put('research/outcomes.yml', [outcome(1, { state: 'approved' })])
  s.word(1, { kind: 'pause', direction: 'winds' })
  const stands = await turn(s.home, { ...s.host, list: async () => ({ refused: 'no list' }) })
  assert.deepEqual([...stands.keys()], ['garden/directions/'])
  assert.match(
    stands.get('garden/directions/')!,
    /^a word of the operator is not carried out yet: the direction cannot be used: [^;]*; what was approved is not all on the work list: no list$/,
  )
  rmSync(s.file('research/inbox'), { recursive: true })
  assert.equal((await turn(s.home, s.host)).size, 0)
})

test('more words than a look reads of any other directory are all done in one, also one whose file has the longest name', async () => {
  const s = garden()
  for (let n = 1; n <= 250; n++) s.word(n, { kind: 'pause', direction: 'nowhere' }, START)
  const longest = `${'q'.repeat(250)}.json`
  s.put(`research/inbox/${longest}`, { id: id(252), at: START, by, kind: 'approve', direction: 'tides' })
  s.word(251, { kind: 'pause', direction: 'tides' }, at(50))
  assert.equal(await s.look(), 'the state of its direction is not approved')
  assert.deepEqual([s.names()[0], s.names()[1], s.yml('directions/tides.yml').state], [[], [...files(251), longest], 'paused'])
})
