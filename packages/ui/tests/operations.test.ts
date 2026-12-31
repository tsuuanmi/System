/** The limits of the products in use: the files of `projects/<project>/operations/`, as the page is given them. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

test('the products of every Project are given with their measures, stops, what a task costs beside its writing and lists of their own, also with a field that is not known, and no other file', (t) => {
  const { home, put } = site(t)
  assert.deepEqual(readOperations(home), { products: [], refused: [], more: [] }, 'a home without projects')
  mkdirSync(join(home, 'projects', 'empty'), { recursive: true })
  const history = Array.from({ length: 400 }, (_, n) => [new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10), n % 2 ? n : null])
  const stops = Array.from({ length: 20 }, (_, n) => ({ title: `Stop ${n}`, count: n }))
  // From 0 on, and as it is written; 20 are as many as there may be.
  const perWriting = Array.from({ length: 20 }, (_, n) => ({ title: `Kind ${n}`, value: n / 8 }))
  const written = perWriting.map((one, n) => ({ ...one, title: `Kind\u202e ${n}`, later: 1 }))
  // In the order of the file, each as long as it may be, but for one without rows.
  const lists = Array.from({ length: 10 }, (_, n) => ({
    title: `List ${9 - n}`,
    rows: Array.from({ length: n === 1 ? 0 : 20 }, (_, m) => ({ title: `Row ${19 - m}`, value: `${m}, 14% failed` })),
  }))
  const ownLists = lists.map(({ title, rows }) => ({
    title: `${title}\u202e`,
    rows: rows.map((row) => ({ title: `${row.title}\u202e`, value: `${row.value}\u202e`, later: 1 })),
    later: 1,
  }))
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
      lists: ownLists,
      next: '2026-01-15T06:00:00Z',
      failed: '2026-01-14T18:00:00Z',
      since: 'x',
      until: 3,
      release: '0123abc',
      tasks: 40,
      later: { a: 1 },
    }),
  )
  put('product: tax\ntitle: Tax\nupdated: "2026-01-14T14:25:41Z"\nmeasures: []\n', 'tax.yml', 'library')
  put('[', '.example.yml.tmp')
  const { products, refused, more } = readOperations(home)
  assert.deepEqual([refused, more, products.length], [[], [], 2])
  assert.deepEqual(products[0], {
    project: 'library',
    product: 'tax',
    title: 'Tax',
    updated: '2026-01-14T14:25:41Z',
    measures: [],
    stops: [],
  })
  const { measures: read, ...rest } = products[1]!
  assert.deepEqual(rest, {
    project: 'shop',
    product: 'example',
    title: 'Example',
    updated: '2026-01-14T14:25:41.956Z',
    next: '2026-01-15T06:00:00Z',
    failed: '2026-01-14T18:00:00Z',
    stops,
    perWriting,
    lists,
  })
  assert.equal(read.length, 50)
  // What turns the direction of writing is taken out, and what the page does not know is not given to it.
  assert.deepEqual(JSON.parse(JSON.stringify(read.slice(0, 2))), [
    { id: 'merged', title: 'Tasks done', unit: '%', min: 85, value: 82.7, history },
    { id: 'missed-2', title: 'One way', unit: '', max: 0, value: null, how: 'Due times', why: 'too young', history: [] },
  ])
})

test('a file of a product that cannot be used is left out whole and named with why, without a word of it', (t) => {
  const { home, put } = site(t)
  put(product({ product: 'good' }), 'good.yml')
  const second = (more: object) => product({ measures: [measure(), measure(more)] })
  const refused = (text: string | object, why: RegExp) => {
    put(text)
    const read = readOperations(home)
    assert.deepEqual([read.products.map((one) => one.product), read.refused.map(({ project, file }) => [project, file])], [['good'], [['shop', 'example.yml']]])
    assert.match(read.refused[0]!.why, why)
  }
  refused('title: [secret', /^is not YAML that can be read: [A-Z_]+ at line 1, column \d+$/)
  refused(product({ product: 'secret' }), /^product is not the name of the file$/)
  refused(product({ updated: 'secret' }), /^updated is no time$/)
  refused(product({ next: 'secret' }), /^next is no time$/)
  refused(second({ id: 'Secret' }), /^id of measure 2 is not lower-case letters, digits and single hyphens$/)
  refused(second({}), /^an id of measures is there twice$/)
  refused(second({ max: 90 }), /^measure 2 has not exactly one of min and max$/)
  refused(second({ value: 'secret' }), /^value of measure 2 is neither a number nor null$/)
  refused(second({ history: [['2026-01-14', 'secret']] }), /^history of measure 2 is no list of at most 400 days with a number or null$/)
  refused(product({ stops: [{ title: 'secret', count: -3 }] }), /^stops is no list of at most 20 titles with a whole number of 0 or more$/)
  refused(product({ perWriting: [{ title: 'secret', value: -0.01 }] }), /^perWriting is no list of at most 20 titles with a number of 0 or more$/)
  const row = { title: 'secret', value: 'secret' }
  const list = { title: 'secret', rows: [row] }
  for (const lists of [
    null,
    list,
    ['secret'],
    [list, { rows: [row] }],
    [{ ...list, title: ' ' }],
    [{ title: 'secret' }],
    [{ ...list, rows: ['secret'] }],
    [{ ...list, rows: [row, { value: 'secret' }] }],
    [{ ...list, rows: [{ ...row, value: 3 }] }],
    Array(11).fill(list),
    [{ ...list, rows: Array(21).fill(row) }],
  ])
    refused(product({ lists }), /^lists is no list of at most 10 titles, each with at most 20 rows of a title and a text$/)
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
  const research = { directions: [], outlines: [], results: [], left: [], refused: [], more: [] }
  assert.deepEqual([answer.status, learning], [200, { topics: [], refused: [], more: [], research }])
  assert.deepEqual([operations?.products.map((one: any) => one.title), operations?.refused.map((one: any) => one.file)], [['Example'], ['bad.yml']])
})
