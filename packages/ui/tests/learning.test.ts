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

test('the Topics of every Project are given with their insights, note and times, also with a field that is not known, and no other file', (t) => {
  const { home, put } = site(t)
  assert.deepEqual(readLearning(home), { topics: [], refused: [], more: [] }, 'a home without projects')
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
  assert.deepEqual(readLearning(other), { topics: [], more: [], refused: [{ project: '', file: 'projects', why: `the directory projects ${linked}` }] })
  // Of very many files of a Project the first 200 are read, and the rest are counted.
  for (let n = 100; n < 300; n++) put(topic({ topic: `a${n}` }), `a${n}.yml`)
  const { topics, more } = readLearning(home)
  assert.deepEqual([topics.length, more], [200, [{ project: 'shop', count: 2 }]])
})
