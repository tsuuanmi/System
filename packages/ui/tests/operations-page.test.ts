/** The page Operations, drawn by the script of the page against a stand-in DOM, on made-up products. No browser. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext, Script } from 'node:vm'
import { readPage } from '../src/page.ts'
import { view } from '../src/view.ts'
import { AT, hostStatus, researchList, status, workerList, workList } from './support/answers.ts'

process.env.TZ = 'UTC'
const PROGRAM = new Script(/<script>([\s\S]*?)<\/script>/.exec(readPage())![1]!)
const CLOCK = new Script('Date = class extends Date { constructor(...a) { super(...(a.length ? a : [NOW])) } }')

const plain = (html: string) => html.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
const text = (html: string) =>
  plain(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

/** Opens the page at `hash` on what System answers and these files of Operations. */
async function open(operations: unknown, { hash = '#operations', width = 1280, tasks = [] as string[], title = '' } = {}) {
  const shown = {
    ...view({
      status: {
        result: status((answer) => {
          answer.operator.asked.items = []
          answer.running.items = []
          answer.todo.items = ['library', 'shop'].map((project) => ({
            project,
            list: {
              items: tasks
                .filter((one) => one.startsWith(`${project}/`))
                .map((one) => ({
                  id: one.split('/')[1],
                  title: title || `**Mend** \`${one}\`: it keeps its limit again.`,
                  when: 'now',
                  state: 'to do',
                  because: 'nothing is linked',
                })),
              omitted: 0,
              omittedNotDone: 0,
              doneEarlier: 0,
            },
          }))
        }),
      },
      host: { result: hostStatus() },
      workers: { result: workerList() },
      research: { result: researchList() },
      works: { result: workList() },
      shown: [],
    }),
    operations,
  }
  const elements = new Map<string, any>()
  const byId = (id: string) => {
    if (!elements.has(id))
      elements.set(id, {
        id,
        dataset: {},
        innerHTML: '',
        textContent: '',
        focus: () => focused.push(id),
        querySelector: () => null,
        contains: () => false,
        classList: { toggle() {} },
        close() {},
      })
    return elements.get(id)
  }
  const focused: string[] = []
  const listeners = new Map<string, (event?: object) => void>()
  const location = { hash }
  const context = createContext({
    location,
    NOW: AT,
    // A browser can lack the rest of `Intl`, such as `ListFormat`.
    Intl: { DateTimeFormat: Intl.DateTimeFormat, Collator: Intl.Collator, NumberFormat: Intl.NumberFormat },
    URLSearchParams,
    AbortController,
    CSS: { escape: (s: string) => s },
    history: { state: null, replaceState: (_: unknown, __: string, to: string) => void (location.hash = to) },
    document: {
      getElementById: (id: string) => (byId('view').innerHTML.includes(`id="${id}"`) || !/^(product-|lane-|mid$)/.test(id) ? byId(id) : null),
      querySelector: () => null,
      querySelectorAll: () => [],
      activeElement: null,
      documentElement: { classList: { add() {}, remove() {} } },
      title: '',
      visibilityState: 'visible',
    },
    addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
    fetch: async (url: string) => ({ ok: url.startsWith('view.json'), status: 404, json: async () => JSON.parse(JSON.stringify(shown)) }),
    setInterval() {},
    setTimeout() {},
    clearTimeout() {},
    scrollTo() {},
    matchMedia: (query: string) => ({ matches: query.startsWith('(max-width:820px)') && width <= 820, addEventListener() {} }),
  })
  CLOCK.runInContext(context)
  PROGRAM.runInContext(context)
  for (let n = 0; n < 5; n++) await new Promise((resolve) => setImmediate(resolve))
  const html = (): string => byId('view').innerHTML
  return {
    html,
    location,
    focused,
    /** The element with this ID has the focus. */
    focus: (id: string) => void (context.document.activeElement = { id }),
    head: (): string => byId('pj').innerHTML,
    /** Follow a link of the page. */
    go(to: string) {
      location.hash = to
      listeners.get('hashchange')!()
      return html()
    },
    press(dataset: Record<string, string>) {
      listeners.get('click')!({ target: { closest: (selector: string) => (selector === 'button' ? { dataset } : null) } })
      return html()
    },
  }
}

const measure = (id: string, more: object = {}) => ({ id, title: `The ${id}`, unit: '', max: 1, value: 0, history: [], ...more })
const product = (more: object = {}) => ({
  project: 'shop',
  product: 'example',
  title: 'Example',
  updated: '2026-01-15T06:00:00.000Z',
  measures: [measure('errors')],
  stops: [],
  ...more,
})
const files = (...products: object[]) => ({ products, refused: [], more: [] })
/** The rows of the products, each with the class of its fact, and the names that are not measured. */
const rows = (html: string) =>
  [...html.matchAll(/<a class="it" id="product-[^"]*" href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, to, row]) => [
    plain(to!),
    text(row!),
    /class="st ?(\w*)"/.exec(row!)![1],
  ])
/** The limits of the product that is shown: the line of each, whether it has the colour of a fault, and what it opens to. */
const limits = (html: string) =>
  [...html.matchAll(/<details data-note="limit [^"]*"[^>]*><summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map(([, line, held]) => [
    text(line!),
    /\bbad\b/.test(line!),
    text(held!),
  ])
/** The head of the product that is shown: its name, and when it was measured. */
const HEAD = /<h2 id="mid" tabindex="-1">(?:<i [^>]*><\/i>)?Example<\/h2>(<p class="(\w+)">([^<]*)<\/p>)/
const pane = (html: string) => html.split('id="lane-product-')[1] ?? assert.fail('no product is shown')

test('a product shows its broken limits first, then those not known, then those kept, with its stops and what is spent, highest first; its row counts them', async () => {
  const one = product({
    measures: [
      measure('exact', { unit: '%', min: 85, max: undefined, value: 85 }),
      measure('unknown', { value: null, why: 'The record is too young.', how: 'Due times without a record.' }),
      measure('above', { unit: 'USD', max: 6, value: 6.5, how: 'The cost of a day.' }),
      measure('below', {
        min: 5,
        max: undefined,
        value: 4,
        history: [
          ['2025-12-30', 6],
          ['2025-12-31', null],
          ['2026-01-01', 4],
        ],
      }),
    ],
    stops: [{ title: 'First review', count: 10 }],
    perWriting: [
      { title: 'Documents', value: 0 },
      { title: 'Features', value: 10.25 },
    ],
  })
  const { html } = await open(
    files(
      product({ product: 'a', title: 'A' }),
      product({ product: 'b', title: 'B', measures: [measure('a', { value: null })] }),
      product({ product: 'c', title: 'C', measures: [] }),
      one,
    ),
    { tasks: ['shop/broken-limit-above', 'library/broken-limit-below'] },
  )
  assert.deepEqual(rows(html()), [
    ['#operations?product=shop/example', 'Example 2 of 4 missed', 'bad'],
    ['#operations?product=shop/a', 'A All 1 met', ''],
    ['#operations?product=shop/b', 'B 1 not known', ''],
    ['#operations?product=shop/c', 'C No limits', ''],
  ])
  assert.deepEqual(limits(pane(html())), [
    // The task of its own Project that mends it.
    ['The above $6.5 at most $6', true, 'The cost of a day. Mend shop/broken-limit-above: it keeps its limit again'],
    ['The below 4 at least 5', true, '30 Dec 2025: 6 · 31 Dec 2025: not known · 1 Jan: 4'],
    ['The unknown not known at most 1', false, 'Due times without a record. Not known: The record is too young.'],
    ['The exact 85% at least 85%', false, 'Nothing more is known.'],
  ])
  assert.match(text(pane(html())), /Where tasks stopped First review 10 Spent for each \$1 of writing Features \$10\.25 Documents \$0$/)
})

test('the lists of a product stand as they are written beside its limits, after its stops and what is spent, and an empty one leaves no heading', async () => {
  const lists = [
    { title: 'Cost by step', rows: ['Writing $9', 'Checking $38'].map((row) => ({ title: row.split(' ')[0], value: row.split(' ')[1] })) },
    { title: 'Nothing yet', rows: [] },
    { title: 'Calls', rows: [{ title: 'Example site', value: '726, 14% failed' }] },
  ]
  const own = 'Cost by step Writing $9 Checking $38 Calls Example site 726, 14% failed'
  const beside = async (more: object) => {
    const { html } = await open(files(product(more)))
    const [, held] = /<div class="halves"><section class="limits">[\s\S]*?<\/section><section class="stops">([\s\S]*?)<\/section><\/div>/.exec(html()) ?? []
    return held === undefined ? html().includes('class="stops"') : text(held)
  }
  assert.equal(await beside({ lists }), own)
  const both = { stops: [{ title: 'Review', count: 1 }], perWriting: [{ title: 'Documents', value: 2 }], lists }
  assert.equal(await beside(both), `Where tasks stopped Review 1 Spent for each $1 of writing Documents $2 ${own}`)
  for (const empty of [[], [lists[1]]]) assert.equal(await beside({ lists: empty }), false)
})

test('the value of a row of a short list shrinks and wraps, and its title keeps a share of the row; a row of research keeps its value whole', async () => {
  const { html } = await open(files(product({ lists: [{ title: 'Calls', rows: [{ title: 'Example site', value: 'long '.repeat(20) }] }] })))
  // The rules below reach the title and the value by these classes.
  assert.match(
    html(),
    /<section class="stops"><h3 class="hh">Calls<\/h3><div class="li qq"><div>Example site<\/div><span class="d">(?:long ){20}<\/span><\/div><\/section>/,
  )
  const style = /<style>([\s\S]*?)<\/style>/.exec(readPage())![1]!.replace(/\/\*[\s\S]*?\*\//g, '')
  const set = (selector: string) =>
    [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, heads]) => heads!.trim() === selector).map(([, , held]) => held!.trim().replace(/\s+/g, ' '))
  assert.deepEqual(set('.stops .qq > .d'), ['flex: 0 1 auto;'], 'the value may shrink')
  assert.deepEqual(set('.stops .qq > div:first-child'), ['min-width: 40%;'], 'the title has a share')
  assert.match(set('.li').join(' '), /overflow-wrap: anywhere;/, 'a value without a space wraps too')
  assert.deepEqual([set('.qq > .d'), set('.qq > div:first-child')], [['flex: none;'], ['flex: 1;']])
})

test('a product says when it is measured next, and in the list too that a measurement failed or was missed by more than an hour', async () => {
  // It is 09:00 on 15 Jan.
  const [updated, before] = ['2026-01-15T06:00:00.000Z', '2026-01-14T06:00:00.000Z']
  for (const [times, says, fact] of [
    [{ updated, next: '2026-01-16T06:00:00.000Z' }, 'Measured at 06:00, next at 06:00, 16 Jan', 'All 1 met'],
    [{ updated: before, next: '2026-01-15T08:00:00.000Z' }, 'Measured at 06:00, 14 Jan, next at 08:00', 'All 1 met'],
    [{ updated: before, next: '2026-01-15T07:59:00.000Z' }, 'The measurement due at 07:59 was missed. These numbers are from 06:00, 14 Jan', 'Not measured'],
    [{ updated: before, failed: updated }, 'The measurement at 06:00 failed. These numbers are from 06:00, 14 Jan', 'Not measured'],
    [{ updated: '2026-01-14T06:59:00.000Z' }, 'Not measured since 06:59, 14 Jan', 'Not measured'],
  ] as const) {
    const { html } = await open(files(product(times), product({ product: 'z', title: 'Z' })), { hash: '#operations?product=shop/example' })
    assert.deepEqual([HEAD.exec(pane(html()))![3], rows(html())[0]![1]], [says, `Example ${fact}`])
  }
})

test('a title with marks inside an address has one name in the link of a limit and in the row and the heading of its task', async () => {
  // Each address as its title writes it, and as the name has it: some marks stay in a name.
  const cases = [
    ['desk@**example.com**', 'desk@example.com'],
    ['desk@**`example.com`**', 'desk@**example.com**'],
    ['desk@exam*ple*.com', 'desk@exam*ple*.com'],
    ['night\\_desk@**example.com**', 'night\\_desk@example.com'],
  ].map(([written, open]) => ({ written, name: `Ask ${open} for a reading` }))
  for (const { written, name } of cases) {
    const as = { tasks: ['shop/broken-limit-errors'], title: `Ask ${written} for a reading` }
    const at = await open(files(product()), as)
    const link = limits(at.html())[0]![2]
    const row = (html: string) => text(/<a class="card"[^>]*>[\s\S]*?<span data-fit="" class="t">([\s\S]*?)<\/span>/.exec(html)![1]!)
    const list = row(at.go('#goals?other=shop'))
    const opened = await open(files(product()), { ...as, hash: '#goals?task=shop/broken-limit-errors' })
    const heading = text(/<h2 id="mid" tabindex="-1"><span class="d who">[\s\S]*?<\/span>([^<]*)<\/h2>/.exec(opened.html())![1]!)
    assert.deepEqual({ link, list, heading }, { link: name, list: name, heading: name })
  }
})

test('a file that is left out is named with why; in one column the list stands first and a product at its own address, and beside the list the chosen one stays', async () => {
  const shown = files(product(), product({ product: 'other', title: 'Other' }))
  const out = await open({ ...files(), refused: [{ project: 'shop', file: 'a.yml', why: 'title is no text' }], more: [{ project: 'library', count: 2 }] })
  assert.equal(text(out.html()), 'Operations shop/a.yml is left out: title is no text 2 files of library/operations are not read. Schedule')
  assert.equal(text((await open(files())).html()), 'Operations No product is measured yet. Schedule')
  const phone = await open(shown, { width: 402 })
  assert.deepEqual([rows(phone.html()).length, phone.html().includes('lane-product-')], [2, false])
  assert.match(text(phone.go('#operations?product=shop/other')), /^Operations Other shop /)
  const wide = await open(shown)
  wide.go('#operations?product=shop/other')
  wide.go('#goals')
  wide.go('#operations')
  assert.equal(/id="product-([^"]*)"[^>]* aria-current="true"/.exec(wide.html())?.[1], 'shop/other')
})

test('the calendar of the questions stands behind a row below the products, also where one product stands alone, and is a page of its own in one column', async () => {
  const href = /<a class="it" id="schedule" href="([^"]*)"/
  for (const products of [[product()], [product(), product({ product: 'other', title: 'Other' })], []])
    for (const width of [402, 1280]) {
      const at = await open(files(...products), { width })
      const html = at.html()
      const to = href.exec(html)![1]!
      assert.ok(html.indexOf('id="schedule"') > html.lastIndexOf('id="product-'), 'below the products')
      assert.equal(to, '#operations?schedule')
      const shown = at.go(to)
      assert.match(text(shown), width === 402 ? /^Operations Schedule Being asked now / : /^Operations .* Schedule Schedule Being asked now /)
      assert.equal(/id="schedule"[^>]* aria-current="true"/.test(shown), width > 820)
    }
})

test('the words of a file are shown as text', async () => {
  const bad = (what: string) => `<img alt="${what}"> ${what}@example.com`
  const shown = {
    ...files(
      product({
        title: bad('title'),
        measures: [measure('a', { title: bad('name'), unit: bad('unit'), value: null, how: bad('how'), why: bad('why') }), measure('b', { unit: bad('unit') })],
        stops: [{ title: bad('stop'), count: 1 }],
        perWriting: [{ title: bad('kind'), value: 1 }],
        lists: [{ title: bad('list'), rows: [{ title: bad('row'), value: bad('fact') }] }],
      }),
    ),
    refused: [{ project: bad('project'), file: `${bad('file')}.yml`, why: 'title is no text' }],
  }
  for (const width of [402, 1280]) {
    const at = await open(shown, { width })
    const html = at.html() + at.go('#operations?product=shop/example')
    assert.doesNotMatch(html, /<img/)
    for (const what of ['title', 'name', 'unit', 'how', 'why', 'stop', 'kind', 'list', 'row', 'fact', 'project', 'file'])
      assert.ok(plain(html).includes(`<img alt="${what}"> ${what}@example.com`), what)
  }
})
