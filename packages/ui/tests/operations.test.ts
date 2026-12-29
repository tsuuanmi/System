/** The limits of the products in use: the files of `projects/<project>/operations/`, as the page is given them. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readOperations } from '../src/operations.ts'
import { createSchedules } from '../src/schedules.ts'
import { createUi } from '../src/server.ts'

const measure = (more: object = {}) => ({ id: 'merged', title: 'Tasks done', unit: '%', min: 85, value: 82.7, ...more })
const product = (more: object = {}) => ({
  product: 'example',
  title: 'Example',
  stage: 'operations',
  updated: '2026-01-14T14:25:41.956Z',
  measures: [measure()],
  ...more,
})

function site(t: { after(run: () => void): void }) {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-o-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const put = (text: string | object, file = 'example.yml', project = 'shop') => {
    mkdirSync(join(home, 'projects', project, 'operations'), { recursive: true })
    writeFileSync(join(home, 'projects', project, 'operations', file), typeof text === 'string' ? text : JSON.stringify(text))
  }
  return { home, put }
}

test('the products of every Project are given with their measures, stops and what a task costs beside its writing, also with a field that is not known, and no other file', (t) => {
  const { home, put } = site(t)
  assert.deepEqual(readOperations(home), { products: [], refused: [], more: [] }, 'a home without projects')
  mkdirSync(join(home, 'projects', 'empty'), { recursive: true })
  const history = Array.from({ length: 400 }, (_, n) => [new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10), n % 2 ? n : null])
  const stops = Array.from({ length: 20 }, (_, n) => ({ title: `Stop ${n}`, count: n }))
  // From 0 on, and as it is written; 20 are as many as there may be.
  const perWriting = Array.from({ length: 20 }, (_, n) => ({ title: `Kind ${n}`, value: n / 8 }))
  const written = perWriting.map((one, n) => ({ ...one, title: `Kind\u202e ${n}`, later: 1 }))
  const missed = measure({
    id: 'missed-2',
    title: 'One\u202e way',
    unit: '',
    min: undefined,
    max: 0,
    value: null,
    how: 'Due\u202e times',
    why: 'too\u202e young',
  })
  // Every list as long as it may be.
  const measures = [measure({ history, later: 1 }), missed, ...Array.from({ length: 48 }, (_, n) => measure({ id: `m-${n}` }))]
  put(
    product({
      measures,
      stops,
      perWriting: written,
      next: '2026-01-15T06:00:00Z',
      failed: '2026-01-14T18:00:00Z',
      since: 'x',
      until: 3,
      release: '0123abc',
      tasks: 40,
      later: { a: 1 },
    }),
  )
  put('product: tax\ntitle: Tax\nstage: research\nupdated: "2026-01-14T14:25:41Z"\nmeasures: []\n', 'tax.yml', 'library')
  put('[', '.example.yml.tmp')
  const { products, refused, more } = readOperations(home)
  assert.deepEqual([refused, more, products.length], [[], [], 2])
  assert.deepEqual(products[0], {
    project: 'library',
    product: 'tax',
    title: 'Tax',
    stage: 'research',
    updated: '2026-01-14T14:25:41Z',
    measures: [],
    stops: [],
  })
  const { measures: read, ...rest } = products[1]!
  assert.deepEqual(rest, {
    project: 'shop',
    product: 'example',
    title: 'Example',
    stage: 'operations',
    updated: '2026-01-14T14:25:41.956Z',
    next: '2026-01-15T06:00:00Z',
    failed: '2026-01-14T18:00:00Z',
    stops,
    perWriting,
  })
  assert.equal(read.length, 50)
  // What turns the direction of writing is taken out, and what the page does not know is not given to it.
  assert.deepEqual(JSON.parse(JSON.stringify(read.slice(0, 2))), [
    { id: 'merged', title: 'Tasks done', unit: '%', min: 85, value: 82.7, history },
    { id: 'missed-2', title: 'One way', unit: '', max: 0, value: null, how: 'Due times', why: 'too young', history: [] },
  ])
})

test('a file of a product that cannot be used is left out whole and named with why, without a word of it, and a link is not followed', (t) => {
  const { home, put } = site(t)
  put(product({ product: 'good' }), 'good.yml')
  const second = (more: object) => product({ measures: [measure(), measure(more)] })
  const list = (length: number, one: unknown) => Array.from({ length }, () => one)
  const id = 'id of measure 2 is not lower-case letters, digits and single hyphens'
  const history = 'history of measure 2 is no list of at most 400 days with a number or null'
  const perWriting = 'perWriting is no list of at most 20 titles with a number of 0 or more'
  const stops = 'stops is no list of at most 20 titles with a whole number of 0 or more'
  const cases: [string | object, string | RegExp][] = [
    ['title: [secret', /^is not YAML that can be read: [A-Z_]+ at line 1, column \d+$/],
    ['title: secret\ntitle: secret\n', 'is not YAML that can be read: DUPLICATE_KEY'],
    ['- secret', 'is not a YAML map'],
    ...[undefined, 'secret'].map((product0): [object, string] => [product({ product: product0 }), 'product is not the name of the file']),
    ...[undefined, ' ', 3].map((title): [object, string] => [product({ title }), 'title is no text']),
    ...[undefined, 'secret'].map((stage): [object, string] => [product({ stage }), 'stage is not research, development or operations']),
    ...[undefined, 'secret', '2026-01-14'].map((updated): [object, string] => [product({ updated }), 'updated is no time']),
    ...[null, '', 'secret', '2026-01-14', 3].flatMap((one): [object, string][] => [
      [product({ next: one }), 'next is no time'],
      [product({ failed: one }), 'failed is no time'],
    ]),
    ...[undefined, 'secret', list(51, measure())].map((measures): [object, string] => [product({ measures }), 'measures is no list of at most 50']),
    [product({ measures: ['secret'] }), 'measure 1 is no map'],
    ...[undefined, 'Secret', 'a--b', '-a', 'a-', 'a b'].map((one): [object, string] => [second({ id: one }), id]),
    [second({ title: '' }), 'title of measure 2 is no text'],
    ...[undefined, 3].map((unit): [object, string] => [second({ unit }), 'unit of measure 2 is no text']),
    ...[{ max: 90 }, { min: undefined }].map((more): [object, string] => [second(more), 'measure 2 has not exactly one of min and max']),
    ...[{ min: 'secret' }, { min: null }, { min: undefined, max: 'secret' }].map((more): [object, string] => [
      second(more),
      'the limit of measure 2 is no number',
    ]),
    ...[undefined, 'secret'].map((value): [object, string] => [second({ value }), 'value of measure 2 is neither a number nor null']),
    // YAML can hold a number that is not finite.
    [
      'product: example\ntitle: A\nstage: research\nupdated: "2026-01-14T14:25:41Z"\nmeasures: [{ id: a, title: A, unit: "", max: 1, value: .inf }]',
      'value of measure 1 is neither a number nor null',
    ],
    // What may be left out is left out, and not empty or null.
    ...[3, '', null].flatMap((one): [object, string][] => [
      [second({ how: one }), 'how of measure 2 is no text'],
      [second({ why: one }), 'why of measure 2 is no text'],
    ]),
    [second({ history: null }), history],
    [product({ stops: null }), stops],
    [second({}), 'an id of measures is there twice'],
    ...['secret', ['secret'], [['secret', 1]], [['2026-01-14', 'secret']], list(401, ['2026-01-14', 1])].map((one): [object, string] => [
      second({ history: one }),
      history,
    ]),
    ...[
      'secret',
      ['secret'],
      [{ title: 'secret' }],
      [{ title: '', count: 1 }],
      list(21, { title: 'secret', count: 1 }),
      [{ title: 'secret', count: -3 }],
      [{ title: 'secret', count: 0.5 }],
    ].map((one): [object, string] => [product({ stops: one }), stops]),
    ...[
      null,
      'secret',
      ['secret'],
      [{ title: 'secret' }],
      [{ title: ' ', value: 1 }],
      [{ title: 'secret', value: 'secret' }],
      [{ title: 'secret', value: null }],
      [{ title: 'secret', value: -0.01 }],
      list(21, { title: 'secret', value: 1 }),
    ].map((one): [object, string] => [product({ perWriting: one }), perWriting]),
    ['product: example\ntitle: A\nstage: research\nupdated: "2026-01-14T14:25:41Z"\nmeasures: []\nperWriting: [{ title: secret, value: .inf }]', perWriting],
  ]
  for (const [text, why] of cases) {
    put(text)
    const { products, refused } = readOperations(home)
    assert.deepEqual(
      [products.map((one) => one.product), refused.map(({ project, file }) => [project, file])],
      [['good'], [['shop', 'example.yml']]],
      String(why),
    )
    if (typeof why === 'string') assert.equal(refused[0]!.why, why)
    else assert.match(refused[0]!.why, why)
  }
  rmSync(join(home, 'projects/shop/operations/example.yml'))
  writeFileSync(join(home, 'out.yml'), JSON.stringify(product()))
  symlinkSync(join(home, 'out.yml'), join(home, 'projects/shop/operations/example.yml'))
  mkdirSync(join(home, 'projects/library'))
  symlinkSync(join(home, 'projects/shop/operations'), join(home, 'projects/library/operations'))
  assert.deepEqual(readOperations(home).refused, [
    { project: 'library', file: 'operations', why: 'the directory operations is a link to another place, or no directory' },
    { project: 'shop', file: 'example.yml', why: 'is a link or no file' },
  ])
})

test('the answer of the page holds the products beside what was learned, also where a file is left out', async (t) => {
  const { home, put } = site(t)
  put(product())
  put('[secret', 'bad.yml')
  const ui = createUi({ open: () => assert.fail('System is not there'), schedules: createSchedules(home) })
  await new Promise<void>((resolve) => ui.listen(0, '127.0.0.1', resolve))
  t.after(() => void ui.close())
  const answer = await fetch(`http://127.0.0.1:${(ui.address() as AddressInfo).port}/view.json`)
  const { operations, learning } = (await answer.json()) as any
  assert.deepEqual([answer.status, learning], [200, { topics: [], refused: [], more: [] }])
  assert.deepEqual([operations?.products.map((one: any) => one.title), operations?.refused.map((one: any) => one.file)], [['Example'], ['bad.yml']])
})
