/** What the answers of research taught: the files of `projects/<project>/learning/`, as the page is given them. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { stringify } from 'yaml'
import { readLearning } from '@system/research/learning'

const insight = (more: object = {}) => ({
  learned: 'Retries need a limit.',
  why: 'Two manuals say so.',
  do: null,
  source: 'https://example.com/a',
  since: '2026-01-14',
  ...more,
})
const topic = (more: object = {}) => ({
  topic: 'retries',
  title: 'Retries',
  updated: '2026-01-14T08:00:00Z',
  work: 'w-0000000000000001',
  insights: [insight()],
  note: '# Retries\n',
  ...more,
})

function site(t: { after(run: () => void): void }) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-l-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const put = (text: string | object, file = 'retries.yml', project = 'shop') => {
    mkdirSync(join(home, 'projects', project, 'learning'), { recursive: true })
    writeFileSync(join(home, 'projects', project, 'learning', file), typeof text === 'string' ? text : stringify(text))
  }
  /** A file of `research/`, by its path there. */
  const research = (text: string | object, path: string, project = 'shop') => {
    const file = join(home, 'projects', project, 'research', path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof text === 'string' ? text : stringify(text))
  }
  return { home, put, research }
}
/** What is given of `research/` where no Project has it. */
const NOTHING = { directions: [], outlines: [], results: [], left: [], refused: [], more: [] }

test('the Topics of every Project are given with their insights, note and times, also with a field that is not known, and no other file', (t) => {
  const { home, put } = site(t)
  assert.deepEqual(readLearning(home), { topics: [], refused: [], more: [], research: NOTHING }, 'a home without projects')
  put(topic({ later: 1, insights: [insight({ later: 1, learned: 'One\u202e way' }), insight({ do: 'Set one.' })] }))
  put('[', '.retries.yml.tmp')
  const passed = { looked: '2026-01-15T09:00:30+01:00', next: '2026-01-16T08:00Z' }
  put(topic({ topic: 'tax', title: 'Tax', insights: [], answers: ['w-00000000000000a1', 'w-00000000000000a2'], ...passed }), 'tax.yml', 'library')
  // One that only names a Topic, also with the answers that belong to it: at most 500.
  put({ topic: 'bare', title: 'Bare', ...passed }, 'bare.yml', 'library')
  const most = Array.from({ length: 500 }, (_, n) => `w-${String(n).padStart(16, '0')}`)
  put({ topic: 'full', title: 'Full', answers: most }, 'full.yml', 'library')
  mkdirSync(join(home, 'projects', 'empty'))
  assert.deepEqual(readLearning(home), {
    refused: [],
    more: [],
    // These Projects have no directory `research`.
    research: NOTHING,
    topics: [
      { project: 'library', topic: 'bare', title: 'Bare', note: '', insights: [], answers: [], ...passed },
      { project: 'library', topic: 'full', title: 'Full', note: '', insights: [], answers: most },
      {
        project: 'library',
        topic: 'tax',
        title: 'Tax',
        updated: '2026-01-14T08:00:00Z',
        ...passed,
        note: '# Retries\n',
        insights: [],
        answers: ['w-00000000000000a1', 'w-00000000000000a2'],
      },
      // What turns the direction of writing is taken out.
      {
        project: 'shop',
        topic: 'retries',
        title: 'Retries',
        updated: '2026-01-14T08:00:00Z',
        note: '# Retries\n',
        insights: [insight({ learned: 'One way' }), insight({ do: 'Set one.' })],
        answers: [],
      },
    ],
  })
})

test('a file of learning that cannot be used is left out whole and named with why, without a word of it, and no link is followed', (t) => {
  const { home, put } = site(t)
  put(topic({ topic: 'good' }), 'good.yml')
  const field = (more: object) => topic({ insights: [insight(), insight(more)] })
  for (const [text, why] of [
    ['title: [secret', /^is not YAML that can be read: [A-Z_]+ at line 1, column \d+$/],
    ['title: secret\ntitle: secret\n', /^is not YAML that can be read: DUPLICATE_KEY$/],
    [`note: ${'x'.repeat(1024 * 1024)}`, /^is over 1 MiB$/],
    [topic({ topic: 'secret' }), /^topic is not the name of the file$/],
    [topic({ updated: 'secret' }), /^updated is no time$/],
    [topic({ work: undefined }), /^work is no Work ID$/],
    [topic({ answers: ['secret'] }), /^answers is no list of at most 500 Work IDs$/],
    [topic({ insights: [insight(), insight(), insight(), insight()] }), /^insights is no list of at most 3$/],
    [field({ why: 3 }), /^why of insight 2 is no text$/],
    [field({ source: 'javascript:secret' }), /^source of insight 2 is no https address$/],
    [field({ since: '2026-02-30' }), /^since of insight 2 is no day$/],
  ] as const) {
    put(text)
    const { topics, refused } = readLearning(home)
    assert.deepEqual([topics.map((one) => one.topic), refused.map(({ project, file }) => [project, file])], [['good'], [['shop', 'retries.yml']]], String(why))
    assert.match(refused[0]!.why, why)
  }
  // Nothing outside the directory is read through a link: of a file, of the directory, of a Project or of `projects`.
  rmSync(join(home, 'projects/shop/learning/retries.yml'))
  writeFileSync(join(home, 'out.yml'), stringify(topic()))
  symlinkSync(join(home, 'out.yml'), join(home, 'projects/shop/learning/retries.yml'))
  mkdirSync(join(home, 'projects/library'))
  symlinkSync(join(home, 'projects/shop/learning'), join(home, 'projects/library/learning'))
  symlinkSync(join(home, 'projects/shop'), join(home, 'projects/linked'))
  const linked = 'is a link to another place, or no directory'
  assert.deepEqual(readLearning(home).refused, [
    { project: 'library', file: 'learning', why: `the directory learning ${linked}` },
    { project: 'shop', file: 'retries.yml', why: 'is a link or no file' },
  ])
  const other = site(t).home
  symlinkSync(join(home, 'projects'), join(other, 'projects'))
  const refused = [{ project: '', file: 'projects', why: `the directory projects ${linked}` }]
  assert.deepEqual(readLearning(other), { topics: [], more: [], refused, research: { ...NOTHING, refused } })
  // Of very many files of a Project the first 200 are read, and the rest are counted.
  for (let n = 100; n < 300; n++) put(topic({ topic: `a${n}` }), `a${n}.yml`)
  const { topics, more } = readLearning(home)
  assert.deepEqual([topics.length, more], [200, [{ project: 'shop', count: 2 }]])
})

const direction = (more: object = {}) => ({ title: 'Fewer lost orders', goal: 'Lose none.', state: 'approved', ...more })
const point = (more: object = {}) => ({ id: 'p1', ask: 'How long?', state: 'open', ...more })
const outline = (more: object = {}) => ({ title: 'Retries', state: 'active', points: [point()], ...more })
const result = (more: object = {}) => ({
  id: 'r1',
  topic: 'retries',
  kind: 'development',
  what: 'Set a limit.',
  state: 'proposed',
  at: '2026-01-14T08:00:00Z',
  ...more,
})

test('the directions, the outlines and the results of every Project are given as far as they are shown, never what is private, and a state or level that is not known as unknown', (t) => {
  const { home, research } = site(t)
  research(
    direction({
      title: 'Fewer\u202e lost orders',
      approved: { at: '2025-12-31', by: 'secret' },
      topics: ['retries', 'library/tax'],
      feedback: [{ at: '2026-01-02T08:00:00Z', text: 'Good.', by: 'secret' }],
      private: 'secret',
      later: 'secret',
    }),
    'directions/orders.yml',
  )
  research({ title: 'Bare', state: 'secret' }, 'directions/bare.yml', 'library')
  const known = {
    answer: 'A minute.',
    level: 'very low',
    why_level: ['One source.'],
    missing: 'A trial.',
    sources: ['https://example.com/a'],
  }
  research(
    outline({
      direction: 'orders',
      serves: 'secret',
      points: [
        point({ state: 'answered', ...known, later: 'secret' }),
        point({ state: 'secret', level: 'secret', answer: '', missing: null }),
        point({ state: 'not-found' }),
      ],
      amendments: [{ at: '2026-01-03', what: 'One point more', why: 'It was asked.' }],
      feedback: [{ at: '2026-01-03', text: 'Shorter.', by: 'secret' }],
    }),
    'topics/retries.yml',
  )
  research({ title: 'Tax', state: 'secret' }, 'topics/tax.yml', 'library')
  research(
    [
      result({ id: 'O1', why: 'It holds.', measure: 'Lost orders', level: 'low', answer: { at: '2026-01-15', said: 'secret' } }),
      result({ at: '2026-01-15', kind: 'secret', level: 'secret', state: 'secret' }),
    ],
    'outcomes.yml',
  )
  mkdirSync(join(home, 'projects/garden/research'), { recursive: true })
  const given = readLearning(home)
  assert.deepEqual(given, {
    topics: [],
    refused: [],
    more: [],
    research: {
      ...NOTHING,
      directions: [
        { project: 'library', direction: 'bare', title: 'Bare', goal: '', state: 'unknown', topics: [], feedback: [] },
        {
          project: 'shop',
          direction: 'orders',
          title: 'Fewer lost orders',
          goal: 'Lose none.',
          state: 'approved',
          approved: '2025-12-31',
          topics: ['shop/retries', 'library/tax'],
          feedback: [{ at: '2026-01-02T08:00:00Z', text: 'Good.' }],
        },
      ],
      outlines: [
        { project: 'library', topic: 'tax', title: 'Tax', points: [], amendments: [] },
        {
          project: 'shop',
          topic: 'retries',
          title: 'Retries',
          direction: 'orders',
          points: [
            {
              ask: 'How long?',
              state: 'answered',
              answer: 'A minute.',
              level: 'very low',
              whyLevel: ['One source.'],
              missing: 'A trial.',
              sources: ['https://example.com/a'],
            },
            { ask: 'How long?', state: 'unknown', level: 'unknown', whyLevel: [], sources: [] },
            { ask: 'How long?', state: 'not-found', whyLevel: [], sources: [] },
          ],
          amendments: [{ at: '2026-01-03', what: 'One point more', why: 'It was asked.' }],
          feedback: [{ at: '2026-01-03', text: 'Shorter.' }],
        },
      ],
      // The newest first.
      results: [
        { id: 'r1', project: 'shop', topic: 'retries', kind: 'unknown', what: 'Set a limit.', level: 'unknown', state: 'unknown', at: '2026-01-15' },
        {
          id: 'O1',
          project: 'shop',
          topic: 'retries',
          kind: 'development',
          what: 'Set a limit.',
          why: 'It holds.',
          measure: 'Lost orders',
          level: 'low',
          state: 'proposed',
          at: '2026-01-14T08:00:00Z',
        },
      ],
    },
  })
  assert.doesNotMatch(JSON.stringify(given), /secret/)
})

test('a file of research that cannot be used is left out whole with why, without a word of it, no link is followed, and of the results only the entry that cannot be used is left out and counted', (t) => {
  const { home, research } = site(t)
  research(direction(), 'directions/good.yml')
  research(outline(), 'topics/good.yml')
  const many = Array.from({ length: 501 }, () => 'secret')
  const left = (path: string, text: string | object, why: RegExp) => {
    research(text, path)
    const { directions, outlines, refused } = readLearning(home).research
    assert.deepEqual(
      [directions.map((one) => one.direction), outlines.map((one) => one.topic), refused.map(({ project, file }) => [project, file])],
      [['good'], ['good'], [['shop', `research/${path}`]]],
      String(why),
    )
    assert.match(refused[0]!.why, why)
    rmSync(join(home, 'projects/shop/research', path))
  }
  const huge = `title: ${'x'.repeat(1024 * 1024)}`
  for (const [text, why] of [
    ['title: [secret', /^is not YAML that can be read: [A-Z_]+ at line 1, column \d+$/],
    ['title: secret\ntitle: secret\n', /^is not YAML that can be read: DUPLICATE_KEY$/],
    ['- secret', /^is not a YAML map$/],
    [huge, /^is over 1 MiB$/],
    [direction({ title: 3 }), /^title is no text$/],
    [direction({ goal: ['secret'] }), /^goal is no text$/],
    [direction({ state: 3 }), /^state is no text$/],
    [direction({ approved: 'secret' }), /^approved is no map$/],
    [direction({ approved: { at: 'secret' } }), /^at of approved is no day or time$/],
    [direction({ topics: 'secret' }), /^topics is no list of at most 500$/],
    [direction({ topics: many }), /^topics is no list of at most 500$/],
    [direction({ topics: ['secret', 3] }), /^entry 2 of topics is no text$/],
    [direction({ topics: ['secret/'] }), /^entry 1 of topics names no Topic$/],
    [direction({ feedback: [{ at: '2026-02-30', text: 'secret' }] }), /^at of entry 1 of feedback is no day or time$/],
    [direction({ feedback: [{ at: '2026-01-02' }] }), /^text of entry 1 of feedback is no text$/],
  ] as const)
    left('directions/bad.yml', text, why)
  for (const [text, why] of [
    [huge, /^is over 1 MiB$/],
    [outline({ title: '' }), /^title is no text$/],
    [outline({ direction: ['secret'] }), /^direction is no text$/],
    [outline({ points: { secret: 1 } }), /^points is no list of at most 500$/],
    [outline({ points: ['secret'] }), /^entry 1 of points is no map$/],
    [outline({ points: [point(), point({ ask: undefined })] }), /^ask of entry 2 of points is no text$/],
    [outline({ points: [point({ state: undefined })] }), /^state of entry 1 of points is no text$/],
    [outline({ points: [point({ answer: 3 })] }), /^answer of entry 1 of points is no text$/],
    [outline({ points: [point({ level: 3 })] }), /^level of entry 1 of points is no text$/],
    [outline({ points: [point({ why_level: 'secret' })] }), /^why_level of entry 1 of points is no list of at most 500$/],
    [outline({ points: [point({ sources: ['https://example.com/', 'javascript:secret'] })] }), /^entry 2 of sources of entry 1 of points is no https address$/],
    [outline({ amendments: [{ at: '2026-01-02', what: 3, why: 'secret' }] }), /^what of entry 1 of amendments is no text$/],
  ] as const)
    left('topics/bad.yml', text, why)
  for (const [text, why] of [
    [huge, /^is over 1 MiB$/],
    ['secret: 1', /^is no YAML list$/],
  ] as const)
    left('outcomes.yml', text, why)
  // Each entry that cannot be used is counted, and the others stay.
  const wrong = [
    'secret',
    result({ topic: undefined }),
    result({ kind: 3 }),
    result({ what: '' }),
    result({ why: 3 }),
    result({ measure: ['secret'] }),
    result({ level: 3 }),
    result({ state: undefined }),
    result({ at: 'secret' }),
  ]
  const entries = (list: object[]) => {
    research(list, 'outcomes.yml')
    const { results, left, refused } = readLearning(home).research
    return [results.map((one) => one.what), left, refused]
  }
  assert.deepEqual(entries([result({ what: 'One' }), ...(wrong as object[]), result({ what: 'Two' })]), [['One', 'Two'], [{ project: 'shop', count: 9 }], []])
  // Of very many the newest 500.
  const [results, more] = entries([result({ what: 'Old', at: '2025-01-01' }), ...Array.from({ length: 500 }, () => result())])
  assert.deepEqual([(results as string[]).length, (results as string[]).includes('Old'), more], [500, false, [{ project: 'shop', count: 1 }]])
  // A Topic whose ID is no plain one is left out by itself: of a result with that, and of a direction counted there.
  const odd = ['\ud800', 'Two words', '../up', 'a--b', 'Upper']
  assert.deepEqual(entries([...odd.map((topic) => result({ topic })), result({ what: 'One' })]), [['One'], [{ project: 'shop', count: 5 }], []])
  research(JSON.stringify(direction({ topics: ['\ud800', 'shop/Two words', 'libr\ud800/tax', 'retries', 'library/tax'] })), 'directions/good.yml')
  const [kept] = readLearning(home).research.directions
  assert.deepEqual([kept!.topics, kept!.left], [['shop/retries', 'library/tax'], 3])
  left('topics/Two words.yml', outline(), /^the name of the file is no plain Topic ID$/)
  // An ID that two results of a Topic have names neither of them.
  research([result({ id: 'O1' }), result({ id: 'O1' }), result({ id: 'O1', topic: 'tax' }), result({ id: '../O2' })], 'outcomes.yml')
  assert.deepEqual(
    readLearning(home).research.results.map((one) => one.id),
    [undefined, undefined, 'O1', undefined],
  )
  // Done for more than seven days without a word: not used. What is no time says nothing.
  const done = (at: unknown, more = {}) => result({ state: 'done', done_at: at, ...more })
  const edge = '2026-01-08T09:00:00Z'
  const now = Date.parse('2026-01-15T09:00:00Z')
  const second = '2026-01-08T08:59:59Z'
  research(
    [
      done(second),
      done(second, { kind: 'operations' }),
      done(edge),
      done(undefined),
      done('2026-01-02'),
      done(3),
      ...['insight', 'secret'].map((kind) => done(second, { kind })),
      result({ done_at: second }),
    ],
    'outcomes.yml',
  )
  assert.deepEqual(
    readLearning(home, undefined, now).research.results.map((one) => one.unused ?? one.unusedFrom),
    [true, true, '2026-01-15T09:00:00.000Z', ...Array(6).fill(undefined)],
  )
  rmSync(join(home, 'projects/shop/research/outcomes.yml'))
  for (let n = 100; n < 300; n++) research(outline(), `topics/a${n}.yml`)
  const { outlines, more: files } = readLearning(home).research
  assert.deepEqual([outlines.length, files], [200, [{ project: 'shop', part: 'research/topics', count: 1 }]])
  // A link is not followed: of a file, of a directory below `research`, or of that itself.
  const out = site(t)
  out.research(direction(), 'directions/orders.yml')
  out.research([result()], 'outcomes.yml')
  out.research(outline(), 'topics/retries.yml')
  const real = join(out.home, 'projects/shop/research')
  const linked = site(t).home
  mkdirSync(join(linked, 'projects/a/research/directions'), { recursive: true })
  symlinkSync(join(real, 'directions/orders.yml'), join(linked, 'projects/a/research/directions/orders.yml'))
  symlinkSync(join(real, 'topics'), join(linked, 'projects/a/research/topics'))
  symlinkSync(join(real, 'outcomes.yml'), join(linked, 'projects/a/research/outcomes.yml'))
  mkdirSync(join(linked, 'projects/b'))
  symlinkSync(real, join(linked, 'projects/b/research'))
  const place = 'is a link to another place, or no directory'
  assert.deepEqual(readLearning(linked).research, {
    ...NOTHING,
    refused: [
      { project: 'a', file: 'research/directions/orders.yml', why: 'is a link or no file' },
      { project: 'a', file: 'research/topics', why: `the directory topics ${place}` },
      { project: 'a', file: 'research/outcomes.yml', why: 'is a link or no file' },
      { project: 'b', file: 'research', why: `the directory research ${place}` },
    ],
  })
})
