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
async function open(operations: unknown, { hash = '#operations', width = 1280, hide = false, tasks = [] as string[], title = '' } = {}) {
  const shown = {
    ...view({
      status: {
        result: status((answer) => {
          answer.operator.asked.items = []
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
    Intl: { DateTimeFormat: Intl.DateTimeFormat, Collator: Intl.Collator },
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
    localStorage: { getItem: () => (hide ? '1' : null), setItem() {} },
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
  stage: 'operations',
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
const unmeasured = (html: string) => {
  const [, group] = /<section id="unmeasured"><h2>Not measured<\/h2>([\s\S]*?)<\/section>/.exec(html) ?? []
  return group && [...group.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map(([, name]) => text(name!))
}
/** The limits of the product that is shown: the line of each, whether it has the colour of a fault, and what it opens to. */
const limits = (html: string) =>
  [...html.matchAll(/<details data-note="limit [^"]*"[^>]*><summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map(([, line, held]) => [
    text(line!),
    /\bbad\b/.test(line!),
    text(held!),
  ])
const pane = (html: string) => html.split('id="lane-product-')[1] ?? assert.fail('no product is shown')

test('a product shows its broken limits first, then those not known, then those kept, each with its value, its limit and what it opens to; its row counts them', async () => {
  const days = Array.from({ length: 16 }, (_, n) => [`2025-12-${n + 10}`, n === 14 ? null : n])
  const one = product({
    measures: [
      measure('exact', {
        unit: '%',
        min: 85,
        max: undefined,
        value: 85,
        history: [
          ['2025-12-29', null],
          ['2025-12-30', 85],
        ],
      }),
      measure('unknown', { value: null, why: 'The record is too young.', how: 'Due times without a record.' }),
      measure('above', { unit: 'USD', max: 6, value: 6.5, how: 'The cost of a day.' }),
      measure('top', { max: 0, value: 0 }),
      measure('below', { unit: '%', min: 85, max: undefined, value: 84.9, history: [[days[15]![0], 99], ...[...days].reverse()] }),
    ],
    stops: [
      { title: 'First review', count: 10 },
      { title: 'The Check', count: 0 },
    ],
  })
  const { html } = await open(
    files(
      product({ product: 'a', title: 'A kept one', measures: [measure('a'), measure('b')] }),
      product({ product: 'b', title: 'B not known', measures: [measure('a', { value: null }), measure('b', { value: null }), measure('c')] }),
      product({ product: 'c', title: 'C without', measures: [] }),
      one,
    ),
  )
  assert.deepEqual(rows(html()), [
    ['#operations?product=shop/example', 'Example 2 of 5 broken', 'bad'],
    ['#operations?product=shop/a', 'A kept one All 2 kept', ''],
    ['#operations?product=shop/b', 'B not known 2 not known', ''],
    ['#operations?product=shop/c', 'C without No limits', ''],
  ])
  // The first of the list stands beside it.
  assert.match(html(), /id="product-shop\/example"[^>]* aria-current="true"/)
  const last = days
    .slice(-14)
    .map(([day, value]) => `${String(day).slice(-2)} Dec 2025: ${value ?? 'not known'}`)
    .join(' · ')
  assert.deepEqual(limits(pane(html())), [
    ['The above 6.5 USD, broken at most 6 USD', true, 'The cost of a day.'],
    ['The below 84.9 %, broken at least 85 %', true, last],
    ['The unknown not known at most 1', false, 'Due times without a record. Not known: The record is too young.'],
    // Exactly on the limit is kept, and a line of one value is none.
    ['The exact 85 % at least 85 %', false, 'Nothing more is known.'],
    ['The top 0 at most 0', false, 'Nothing more is known.'],
  ])
  assert.match(text(pane(html())), /Where tasks stopped First review 10 The Check 0$/)
  // The limits and the stops are the two halves that stand beside each other where there is room.
  assert.match(
    html(),
    /<\/nav><div class="halves"><section class="limits">[\s\S]*<\/details><\/section><section class="stops"><h3 class="hh">Where tasks stopped<\/h3>/,
  )
  // The list has the width of that of Research, and what is beside it the rest.
  assert.match(html(), /<div class="cols res">/)
})

test('a product says when it was measured, and after 26 hours that it is not measured since; its stage is marked among the links to the three pages', async () => {
  for (const [updated, says] of [
    ['2026-01-14T07:00:00.000Z', '<p class="d">Measured at 07:00, 14 Jan</p>'],
    ['2026-01-14T06:59:00.000Z', '<p class="bad">Not measured since 06:59, 14 Jan</p>'],
  ] as const) {
    const { html } = await open(files(product({ updated, stage: 'development' })))
    const [, line] = /<h2 id="mid" tabindex="-1">Example<\/h2>(<p [^>]*>[^<]*<\/p>)/.exec(pane(html()))!
    assert.equal(line, says)
    const [, stages] = /<nav class="stages" aria-label="Stages">(.*?)<\/nav>/.exec(html())!
    assert.equal(stages, '<a href="#research">Research</a><a href="#tasks" aria-current="step">Development</a><a href="#operations">Operations</a>')
    // Without stops the limits have the whole width: there is no second column, not even an empty one.
    assert.doesNotMatch(html(), /Where tasks stopped|class="(?:halves|stops)"/)
    assert.match(html(), /<\/nav><section class="limits">/)
  }
  // Nor is there one for limits that a product with stops does not have.
  const { html } = await open(files(product({ measures: [], stops: [{ title: 'First review', count: 10 }] })))
  assert.match(html(), /<\/nav><section class="stops"><h3 class="hh">Where tasks stopped<\/h3>/)
  assert.doesNotMatch(html(), /class="(?:halves|limits)"/)
})

test('a product says when it is measured next, and that a measurement failed or was missed by more than an hour, in the list too', async () => {
  // It is 09:00 on 15 Jan. The product keeps its limit.
  const updated = '2026-01-15T06:00:00.000Z'
  const next = '2026-01-16T06:00:00.000Z'
  const before = '2026-01-14T06:00:00.000Z'
  const kept = ['All 1 kept', '']
  const not = ['Not measured', 'bad']
  for (const [times, name, says, fact] of [
    [{ updated, next }, 'd', 'Measured at 06:00, next at 06:00, 16 Jan', kept],
    // Late by an hour at most is not missed, however old the numbers are.
    [{ updated: before, next: '2026-01-15T08:01:00.000Z' }, 'd', 'Measured at 06:00, 14 Jan, next at 08:01', kept],
    [{ updated: before, next: '2026-01-15T08:00:00.000Z' }, 'd', 'Measured at 06:00, 14 Jan, next at 08:00', kept],
    [{ updated: before, next: '2026-01-15T07:59:00.000Z' }, 'bad', 'The measurement due at 07:59 was missed. These numbers are from 06:00, 14 Jan', not],
    [{ updated: before, next, failed: updated }, 'bad', 'The measurement at 06:00 failed. These numbers are from 06:00, 14 Jan', not],
    // One that failed is said to have failed, also when the next is missed or not known.
    [{ updated: before, next: updated, failed: updated }, 'bad', 'The measurement at 06:00 failed. These numbers are from 06:00, 14 Jan', not],
    [{ updated: before, failed: updated }, 'bad', 'The measurement at 06:00 failed. These numbers are from 06:00, 14 Jan', not],
    [{ updated: '2026-01-14T07:00:00.000Z' }, 'd', 'Measured at 07:00, 14 Jan', kept],
    [{ updated: '2026-01-14T06:59:00.000Z' }, 'bad', 'Not measured since 06:59, 14 Jan', not],
  ] as const) {
    const { html } = await open(files(product(times)))
    const [, colour, line] = /<h2 id="mid" tabindex="-1">Example<\/h2><p class="(\w+)">([^<]*)<\/p>/.exec(pane(html()))!
    assert.deepEqual([colour, line], [name, says])
    assert.deepEqual(rows(html()), [['#operations?product=shop/example', `Example ${fact[0]}`, fact[1]]], says)
  }
  // It stands in place of the count of the broken limits.
  const { html } = await open(files(product({ measures: [measure('a', { value: 2 })], updated: before, failed: updated })))
  assert.deepEqual(rows(html())[0]!.slice(1), ['Example Not measured', 'bad'])
})

/** The row of the bottleneck, each of its three parts; and the rows under "Spent for each $1 of writing". */
const bottleneck = (html: string) =>
  // The names stand in a `p` of the row, which base.css keeps to the length of a line.
  /<div class="li"><span class="d">(Bottleneck[^<]*)<\/span><p>([^<]*)<\/p><span class="d">([^<]*)<\/span><\/div>/.exec(html)?.slice(1).map(text)
const writing = (html: string) => {
  const [, held] = /<h\d class="hh">Spent for each \$1 of writing<\/h\d>([\s\S]*?)<\/section>/.exec(html) ?? []
  return held && [...held.matchAll(/<div class="li qq"><div>([\s\S]*?)<\/div><span class="d">([\s\S]*?)<\/span><\/div>/g)].map(([, ...row]) => row.map(text))
}

test('the place that stops the most tasks stands above the limits with its count and that of all, each that shares the first place is named, and without a stop there is none', async () => {
  const at = async (...counts: number[]) => {
    const stops = counts.map((count, n) => ({ title: ['The Check', 'First review', 'A repair', 'The merge'][n], count }))
    const { html } = await open(files(product({ stops })))
    const shown = bottleneck(html())
    if (shown) assert.ok(html().indexOf('>Bottleneck this week<') < html().indexOf('<section class="limits">'), 'above the limits')
    assert.equal(/Bottleneck/.test(html()), shown !== undefined)
    return shown
  }
  assert.deepEqual(await at(4, 12, 9), ['Bottleneck this week', 'First review', '12 of 25'])
  assert.deepEqual(await at(9, 4, 9), ['Bottleneck this week', 'The Check and A repair', '9 of 22 each'])
  assert.deepEqual(await at(5, 5, 5, 1), ['Bottleneck this week', 'The Check, First review and A repair', '5 of 16 each'])
  assert.equal(await at(), undefined)
  // Places that stopped nothing are no bottleneck.
  assert.equal(await at(0, 0), undefined)
})

test('what is spent for each $1 of writing has a row for each kind of work, the highest first, in the column of the stops, and no empty column without limits or stops', async () => {
  const perWriting = [
    { title: 'Documents', value: 0 },
    { title: 'Features', value: 10.25 },
    { title: 'Repairs', value: 3.7 },
  ]
  const spent = [
    ['Features', '10.25 USD'],
    ['Repairs', '3.7 USD'],
    ['Documents', '0 USD'],
  ]
  const stops = [{ title: 'First review', count: 10 }]
  const both = (await open(files(product({ perWriting, stops })))).html()
  assert.deepEqual(writing(both), spent)
  assert.match(both, /<div class="halves"><section class="limits">/)
  assert.match(text(both.split('<section class="stops">')[1]!), /^Where tasks stopped First review 10 Spent for each \$1 of writing Features/)
  for (const none of [{}, { perWriting: [] }]) assert.doesNotMatch((await open(files(product({ stops, ...none })))).html(), /Spent for/)
  // Beside limits alone it is the second column; alone it has the whole width, and no other section is drawn.
  const beside = (await open(files(product({ perWriting })))).html()
  assert.match(beside, /<div class="halves"><section class="limits">[\s\S]*<\/section><section class="stops"><h3 class="hh">Spent for/)
  assert.doesNotMatch(beside, /Where tasks stopped|Bottleneck/)
  const alone = (await open(files(product({ measures: [], perWriting })))).html()
  assert.deepEqual(writing(alone), spent)
  assert.match(alone, /<\/nav><section class="stops"><h3 class="hh">Spent for/)
  assert.deepEqual([alone.split('<section class="stops">').length, /class="(?:halves|limits)"|Where tasks stopped/.test(alone)], [2, false])
})

test('an opened limit links to the task that mends it where its own Project has one', async () => {
  const shown = files(product({ measures: [measure('errors'), measure('missed'), measure('costs')] }))
  const { html } = await open(shown, { tasks: ['shop/broken-limit-errors', 'library/broken-limit-missed', 'shop/costs'] })
  // By its whole name, as a row of Tasks has it.
  assert.deepEqual(
    [...pane(html()).matchAll(/<a href="([^"]*task=[^"]*)">([^<]*)<\/a>/g)].map(([, to, name]) => [plain(to!), plain(name!)]),
    [['#tasks?task=shop/broken-limit-errors', 'Mend shop/broken-limit-errors: it keeps its limit again']],
  )
  assert.match(String(limits(html())[0]![2]), /^Mend shop/)
  // A title of which nothing is left as a name is shown as it is written.
  const bare = await open(shown, { tasks: ['shop/broken-limit-errors'], title: '.' })
  assert.equal(limits(bare.html())[0]![2], '.')
})

test('with Hide emails on, an address that only the marks in a title interrupt is hidden in the link of a limit and in the row, the table and the heading of its task', async () => {
  // Each address as its title writes it, and as the name has it with the switch off: some marks stay in a name.
  const cases = [
    ['desk@**example.com**', 'desk@example.com'],
    ['desk@**`example.com`**', 'desk@**example.com**'],
    ['desk@exam*ple*.com', 'desk@exam*ple*.com'],
    ['night\\_desk@**example.com**', 'night\\_desk@example.com'],
  ].flatMap(([written, open]) => [false, true].map((hide) => ({ hide, written, name: `Ask ${hide ? 'hidden' : open} for a reading` })))
  for (const { hide, written, name } of cases) {
    const as = { hide, tasks: ['shop/broken-limit-errors'], title: `Ask ${written} for a reading` }
    const at = await open(files(product()), as)
    const link = limits(at.html())[0]![2]
    const row = (html: string) => text(/<a class="(?:card|task)"[^>]*>([\s\S]*?)<\/a>/.exec(html)![1]!)
    const list = row(at.go('#tasks'))
    const table = row(at.press({ mode: 'table' }))
    const opened = await open(files(product()), { ...as, hash: '#tasks?task=shop/broken-limit-errors' })
    const heading = text(/<h2><span class="d who">[\s\S]*?<\/span>([^<]*)<\/h2>/.exec(opened.html())![1]!)
    assert.deepEqual({ link, list, table, heading }, { link: name, list: name, table: name, heading: name })
  }
})

test('a Project without a file is not measured, one whose file is left out is named with why, and a Project chosen in the head shows only what is of it', async () => {
  const at = await open(files(product()))
  assert.deepEqual([rows(at.html()).length, unmeasured(at.html())], [1, ['library']])
  assert.match(at.html(), /<section id="measured"><h2>Measured<\/h2><a class="it" id="product-shop\/example"/)
  at.press({ project: 'library' })
  assert.deepEqual([rows(at.html()), unmeasured(at.html())], [[], ['library']])
  assert.doesNotMatch(at.html(), /Measured<|lane-product-|No product/)
  at.press({ project: 'shop' })
  assert.deepEqual([rows(at.html()).length, unmeasured(at.html())], [1, undefined])
  // Without any file one sentence says so.
  assert.equal(text((await open(files())).html()), 'Operations No product is measured yet.')
  const unread = (more: object) => open({ ...files(), ...more })
  // Whether a Project whose file was not read is measured is not known.
  const out = await unread({ refused: [{ project: 'shop', file: 'a.yml', why: 'title is no text' }], more: [{ project: 'library', count: 2 }] })
  assert.equal(text(out.html()), 'Operations shop/a.yml is left out: title is no text 2 files of library/operations are not read.')
  out.press({ project: 'shop' })
  assert.doesNotMatch(out.html(), /library/)
  const all = await unread({ refused: [{ project: '', file: 'projects', why: 'could not be read (EACCES)' }] })
  assert.equal(text(all.html()), 'Operations projects is left out: could not be read (EACCES)')
  assert.match(text((await open(undefined)).html()), /^Operations What is measured is not known/)
  // A Project that only a file of Operations names is in the head too.
  assert.match((await open(files(product({ project: 'bakery' })))).head(), /data-project="bakery"/)
})

test('in one column the list stands first and a product at its own address, with the way back to its row; beside the list the chosen one stays', async () => {
  const shown = files(product(), product({ product: 'other', title: 'Other' }))
  const phone = await open(shown, { width: 402 })
  assert.deepEqual([rows(phone.html()).length, phone.html().includes('lane-product-')], [2, false])
  const html = phone.go('#operations?product=shop/other')
  assert.match(html, /^<p class="back"><a href="#operations"><svg [\s\S]*?<\/svg>Operations<\/a><\/p><h1>Other<\/h1>/)
  assert.deepEqual([rows(html), limits(html).length, phone.head()], [[], 1, ''])
  assert.match(text(html), /^Operations Other shop /)
  phone.go('#operations')
  assert.equal(phone.focused.at(-1), 'product-shop/other')
  // One that has the name of its Project says it once.
  const same = await open(files(product({ title: 'Shop' })), { width: 402, hash: '#operations?product=shop/example' })
  assert.match(text(same.html()), /^Operations Shop Measured /)
  const wide = await open(shown)
  const chosen = () => /id="product-([^"]*)"[^>]* aria-current="true"/.exec(wide.html())?.[1]
  assert.equal(chosen(), 'shop/example')
  wide.go('#operations?product=shop/other')
  assert.deepEqual([chosen(), wide.focused.at(-1)], ['shop/other', 'mid'])
  // After a press on a row the focus stays in the list.
  const before = wide.focused.length
  wide.focus('product-shop/example')
  wide.go('#operations?product=shop/example')
  assert.deepEqual([chosen(), wide.focused.slice(before)], ['shop/example', []])
  wide.go('#operations?product=shop/other')
  wide.go('#research')
  wide.go('#operations')
  assert.deepEqual([chosen(), wide.location.hash], ['shop/other', '#operations?product=shop/other'])
  // One that is not there leaves the first.
  for (const gone of ['shop/none', '%', 'shop']) {
    wide.go(`#operations?product=${gone}`)
    assert.equal(chosen(), 'shop/example', gone)
  }
})

test('the words of a file are shown as text, and an email in one is hidden with the switch on', async () => {
  const bad = (what: string) => `<img alt="${what}"> ${what}@example.com`
  const shown = {
    ...files(
      product({
        title: bad('title'),
        measures: [measure('a', { title: bad('name'), unit: bad('unit'), value: null, how: bad('how'), why: bad('why') }), measure('b', { unit: bad('unit') })],
        stops: [{ title: bad('stop'), count: 1 }],
        perWriting: [{ title: bad('kind'), value: 1 }],
      }),
    ),
    refused: [{ project: bad('project'), file: `${bad('file')}.yml`, why: 'title is no text' }],
  }
  for (const width of [402, 1280])
    for (const hide of [false, true]) {
      const at = await open(shown, { hide, width })
      const html = at.html() + at.go('#operations?product=shop/example')
      assert.doesNotMatch(html, /<img/)
      assert.match(String(bottleneck(html)?.[1]), hide ? /^<img alt="stop"> (?!stop@)/ : /^<img alt="stop"> stop@example\.com$/)
      for (const what of ['title', 'name', 'unit', 'how', 'why', 'stop', 'kind', 'project', 'file']) {
        assert.ok(plain(html).includes(`<img alt="${what}"> `), what)
        assert.equal(plain(html).includes(`${what}@example.com`), !hide, `${what} ${hide}`)
      }
    }
})
