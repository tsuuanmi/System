/** What the answers of research taught: the files of `projects/<project>/learning/`, as the page is given them. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { stringify } from 'yaml'
import { readLearning } from '../src/learning.ts'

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
  return { home, put }
}

test('the Topics of every Project are given with their insights and note, also with a field that is not known, and no other file', (t) => {
  const { home, put } = site(t)
  assert.deepEqual(readLearning(home), { topics: [], refused: [], more: [] }, 'a home without projects')
  put(topic({ later: 1, insights: [insight({ later: 1, learned: 'One\u202e way' }), insight({ do: 'Set one.' })] }))
  put('[', '.retries.yml.tmp')
  put(topic({ topic: 'tax', title: 'Tax', insights: [] }), 'tax.yml', 'library')
  mkdirSync(join(home, 'projects', 'empty'))
  assert.deepEqual(readLearning(home), {
    refused: [],
    more: [],
    topics: [
      { project: 'library', topic: 'tax', title: 'Tax', note: '# Retries\n', insights: [] },
      // What turns the direction of writing is taken out.
      { project: 'shop', topic: 'retries', title: 'Retries', note: '# Retries\n', insights: [insight({ learned: 'One way' }), insight({ do: 'Set one.' })] },
    ],
  })
})

test('a file of learning that cannot be used is left out whole and named with why, without a word of it', (t) => {
  const { home, put } = site(t)
  put(topic({ topic: 'good' }), 'good.yml')
  const field = (more: object) => topic({ insights: [insight(), insight(more)] })
  const cases: [string | object, string | RegExp][] = [
    ['title: [secret', /^is not YAML that can be read: [A-Z_]+ at line 1, column \d+$/],
    ['title: secret\ntitle: secret\n', 'is not YAML that can be read: DUPLICATE_KEY'],
    ['- secret', 'is not a YAML map'],
    [`note: ${'x'.repeat(1024 * 1024)}`, 'is over 1 MiB'],
    [topic({ topic: 'secret' }), 'topic is not the name of the file'],
    [topic({ title: ' ' }), 'title is no text'],
    [topic({ updated: 'secret' }), 'updated is no time'],
    [topic({ work: 'secret' }), 'work is no Work ID'],
    [topic({ note: 3 }), 'note is no text'],
    [topic({ insights: 'secret' }), 'insights is no list of at most 3'],
    [topic({ insights: [insight(), insight(), insight(), insight()] }), 'insights is no list of at most 3'],
    [topic({ insights: ['secret'] }), 'insight 1 is no map'],
    [field({ learned: '' }), 'learned of insight 2 is no text'],
    [field({ why: 3 }), 'why of insight 2 is no text'],
    [field({ do: 3 }), 'do of insight 2 is neither a text nor null'],
    ...['http://example.com/', 'javascript:alert(1)', 'https://example.com/ secret', 'https://'].map((source): [object, string] => [
      field({ source }),
      'source of insight 2 is no https address',
    ]),
    ...['2026-02-30', '14 January', '2026-01-14T08:00:00Z'].map((since): [object, string] => [field({ since }), 'since of insight 2 is no day']),
  ]
  for (const [text, why] of cases) {
    put(text)
    const { topics, refused } = readLearning(home)
    assert.deepEqual(
      topics.map((one) => one.topic),
      ['good'],
    )
    assert.deepEqual(
      refused.map(({ project, file }) => [project, file]),
      [['shop', 'retries.yml']],
      String(why),
    )
    if (typeof why === 'string') assert.equal(refused[0]!.why, why)
    else assert.match(refused[0]!.why, why)
  }
  // Nothing outside the directory is read through a link, of a file or of the directory itself.
  rmSync(join(home, 'projects/shop/learning/retries.yml'))
  writeFileSync(join(home, 'out.yml'), stringify(topic()))
  symlinkSync(join(home, 'out.yml'), join(home, 'projects/shop/learning/retries.yml'))
  mkdirSync(join(home, 'projects/library'))
  symlinkSync(join(home, 'projects/shop/learning'), join(home, 'projects/library/learning'))
  assert.deepEqual(readLearning(home).refused, [
    { project: 'library', file: 'learning', why: 'the directory learning is a link to another place, or no directory' },
    { project: 'shop', file: 'retries.yml', why: 'is a link or no file' },
  ])
  // Nor is a Project that is a link, or a `projects` that is one.
  symlinkSync(join(home, 'projects/shop'), join(home, 'projects/linked'))
  assert.deepEqual(
    [...readLearning(home).topics, ...readLearning(home).refused].filter(({ project }) => project === 'linked'),
    [],
  )
  const other = site(t).home
  symlinkSync(join(home, 'projects'), join(other, 'projects'))
  assert.deepEqual(readLearning(other), {
    topics: [],
    more: [],
    refused: [{ project: '', file: 'projects', why: 'the directory projects is a link to another place, or no directory' }],
  })
  // Of very many files of a Project the first 200 are read, and the rest are counted.
  for (let n = 0; n < 200; n++) put(topic({ topic: `a${String(n).padStart(3, '0')}` }), `a${String(n).padStart(3, '0')}.yml`)
  const { topics, more, refused } = readLearning(home)
  assert.deepEqual(
    [topics.length, topics.at(-1)!.topic, more, refused.map(({ project }) => project)],
    [200, 'a199', [{ project: 'shop', count: 2 }], ['library']],
  )
})
