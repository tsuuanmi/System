/** The page Operations, drawn by the script of the page against a stand-in DOM, on made-up products. No browser. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createContext, Script } from 'node:vm'
import { readPage } from '../src/page.ts'
import { view } from '../src/view.ts'
import { AT, hostStatus, researchList, RUNNING, SECOND, status, workerList, workList } from './support/answers.ts'

process.env.TZ = 'UTC'
const PROGRAM = new Script(/<script>([\s\S]*?)<\/script>/.exec(readPage())![1]!)
const CLOCK = new Script('Date = class extends Date { constructor(...a) { super(...(a.length ? a : [NOW])) } }')

const plain = (html: string) => html.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
const text = (html: string) =>
  plain(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

/** Opens the page at `hash` on what System answers and these files of Operations. */
async function open(operations: unknown, { hash = '#operations', width = 1280, tasks = [] as string[], title = '', change = (_view: any) => {} } = {}) {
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
  // The made-up Host has a Schedule in trouble, which the tests of the products leave out.
  shown.schedules = shown.schedules.filter(({ name }) => name === 'shop-formats')
  change(shown)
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
      getElementById: (id: string) =>
        plain(byId('view').innerHTML).includes(`id="${id}"`) || !/^(product-|off-|well-|schedule$|task-|lane-|mid$)/.test(id) ? byId(id) : null,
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
    /** Press a link of the page that has an ID. */
    follow(id: string, to: string) {
      listeners.get('click')!({ target: { closest: (selector: string) => (selector === 'a' ? { id, dataset: {}, getAttribute: () => to } : null) } })
      return this.go(to)
    },
    /** The page reads again what has changed since. */
    async again(change: (view: any) => void) {
      change(shown)
      this.press({ now: '1' })
      for (let n = 0; n < 5; n++) await new Promise((resolve) => setImmediate(resolve))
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
const PRODUCT = '#operations?product=shop/example'
const LIMITS = '#operations?limits'
/** The rows of the list under a heading: what each leads to, its words and the class of its fact; and which one is marked. */
const listed = (html: string, heading: string) =>
  [...(html.split(`<h2>${heading}</h2>`)[1]?.split('</section>')[0] ?? '').matchAll(/<a (class="it"[^>]*)>([\s\S]*?)<\/a>/g)].map(([, tag, row]) => [
    plain(/ href="([^"]*)"/.exec(tag!)![1]!),
    text(row!),
    /class="st ?(\w*)"/.exec(row!)![1],
  ])
const marked = (html: string) => /<a class="it" id="([^"]*)"[^>]* aria-current="true"/.exec(html)?.[1]
/** The sentence below the title of the page. */
const sentence = (html: string) => /role="region"[^>]*><p>([^<]*)<\/p>/.exec(html)?.[1]
/** The rows of the products, each with the class of its fact, and the names that are not measured. */
const rows = (html: string) =>
  [...html.matchAll(/<a class="it" id="product-[^"]*" href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, to, row]) => [
    plain(to!),
    text(row!),
    /class="st ?(\w*)"/.exec(row!)![1],
  ])
/** The limits of the product that is shown: the line of each, whether it has the colour of a fault, and where a press on it leads. None opens in its place. */
const limits = (html: string) => {
  const [, held] = /<section class="limits">([\s\S]*?)<\/section>/.exec(html)!
  assert.doesNotMatch(held!, /<details|<button/)
  return [...held!.matchAll(/<(a|div) class="(?:it )?limit"([^>]*)>([\s\S]*?)<\/\1>/g)].map(([, , tag, line]) => [
    text(line!),
    /\bbad\b/.test(line!),
    plain(/ href="([^"]*)"/.exec(tag!)?.[1] ?? ''),
  ])
}
/** The head of the product that is shown: its name, and when it was measured. */
const HEAD = /Example<\/h2><section class="product">(<p class="(\w+)">([^<]*)<\/p>)/
const pane = (html: string) => html.split('<h2 id="mid"')[1] ?? assert.fail('nothing stands beside the list')

test('a product shows its broken limits first, then those not known, then those kept, with its stops and what is spent, highest first; its row counts them', async () => {
  const one = product({
    measures: [
      measure('exact', { unit: '%', min: 85, max: undefined, value: 85, how: 'Of a kept one this is not said.' }),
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
  const { html: first, go } = await open(
    files(
      product({ product: 'a', title: 'A' }),
      product({ product: 'b', title: 'B', measures: [measure('a', { value: null })] }),
      product({ product: 'c', title: 'C', measures: [] }),
      one,
    ),
    { tasks: ['shop/broken-limit-above', 'library/broken-limit-below', 'shop/broken-limit-exact'], hash: LIMITS },
  )
  let html = first()
  assert.deepEqual(rows(html), [
    ['#operations?product=shop/example', 'Example 2 of 4 missed', 'bad'],
    ['#operations?product=shop/a', 'A All 1 met', ''],
    ['#operations?product=shop/b', 'B 1 not known', ''],
    ['#operations?product=shop/c', 'C No limits', ''],
  ])
  html = go(PRODUCT)
  const above = '#operations?limit=shop/example/above'
  const below = '#operations?limit=shop/example/below'
  assert.deepEqual(limits(pane(html)), [
    ['The above $6.50 at most $6', true, above],
    ['The below 4 at least 5', true, below],
    ['The unknown not known at most 1', false, ''],
    ['The exact 85% at least 85%', false, ''],
  ])
  // Why one is not known stands below it without a press, and below a kept one the task that mends it, while that is open.
  assert.match(
    text(pane(html)),
    /The unknown not known at most 1 Due times without a record\. Not known: The record is too young\. The exact 85% at least 85% Mend shop\/broken-limit-exact: it keeps its limit again Where tasks/,
  )
  assert.match(pane(html), /<a href="#goals\?task=shop\/broken-limit-exact">/)
  const mended = await open(files(one), {
    tasks: ['shop/broken-limit-exact'],
    hash: PRODUCT,
    change: (view) => view.tasks.forEach((t: any) => (t.column = 'done')),
  })
  assert.doesNotMatch(mended.html(), /broken-limit-exact/)
  // What is counted, the last days and the task of its own Project that mends it stand where a missed one opens.
  assert.match(text(pane(go(above))), /The cost of a day\. Mend shop\/broken-limit-above: it keeps its limit again Open Example$/)
  assert.match(text(pane(go(below))), / 30\/12\/2025: 6 · 31\/12\/2025: not known · 01\/01: 4 Open Example$/)
  html = go(PRODUCT)
  assert.match(text(pane(html)), /Where tasks stopped First review 10 Spent for each \$1 of writing Features \$10\.25 Documents \$0$/)
})

test('the lists of a product stand as they are written below its limits, after its stops and what is spent, and an empty one leaves no heading', async () => {
  const lists = [
    { title: 'Cost by step', rows: ['Writing $9', 'Checking $38'].map((row) => ({ title: row.split(' ')[0], value: row.split(' ')[1] })) },
    { title: 'Nothing yet', rows: [] },
    { title: 'Calls', rows: [{ title: 'Example site', value: '726, 14% failed' }] },
  ]
  const own = 'Cost by step Writing $9 Checking $38 Calls Example site 726, 14% failed'
  const beside = async (more: object) => {
    const { html } = await open(files(product(more)), { hash: PRODUCT })
    const [, held] = /<\/p><section class="limits">[\s\S]*?<\/section><section class="stops">([\s\S]*?)<\/section><\/section>/.exec(html()) ?? []
    return held === undefined ? html().includes('class="stops"') : text(held)
  }
  assert.equal(await beside({ lists }), own)
  const both = { stops: [{ title: 'Review', count: 1 }], perWriting: [{ title: 'Documents', value: 2 }], lists }
  assert.equal(await beside(both), `Where tasks stopped Review 1 Spent for each $1 of writing Documents $2 ${own}`)
  for (const empty of [[], [lists[1]]]) assert.equal(await beside({ lists: empty }), false)
})

test('the value of a row of a short list shrinks and wraps, and its title keeps a share of the row; a row of research keeps its value whole', async () => {
  const { html } = await open(files(product({ lists: [{ title: 'Calls', rows: [{ title: 'Example site', value: 'long '.repeat(20) }] }] })), { hash: PRODUCT })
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
  // It is 09:00 on 15/01.
  const [updated, before] = ['2026-01-15T06:00:00.000Z', '2026-01-14T06:00:00.000Z']
  for (const [times, says, fact] of [
    [{ updated, next: '2026-01-16T06:00:00.000Z' }, 'Measured at 06:00, next at 06:00 16/01', 'All 1 met'],
    [{ updated: before, next: '2026-01-15T08:00:00.000Z' }, 'Measured at 06:00 14/01, next at 08:00', 'All 1 met'],
    [{ updated: before, next: '2026-01-15T07:59:00.000Z' }, 'The measurement due at 07:59 was missed. These numbers are from 06:00 14/01', 'Not measured'],
    [{ updated: before, failed: updated }, 'The measurement at 06:00 failed. These numbers are from 06:00 14/01', 'Not measured'],
    [{ updated: '2026-01-14T06:59:00.000Z' }, 'Not measured since 06:59 14/01', 'Not measured'],
  ] as const) {
    const { html, go } = await open(files(product(times), product({ product: 'z', title: 'Z' })), { hash: PRODUCT })
    assert.deepEqual([HEAD.exec(html())![3], rows(go(LIMITS))[0]![1]], [says, `Example ${fact}`])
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
    const missed = files(product({ measures: [measure('errors', { value: 2 })] }))
    const as = { tasks: ['shop/broken-limit-errors'], title: `Ask ${written} for a reading`, hash: '#operations?limit=shop/example/errors' }
    const at = await open(missed, as)
    const link = text(/<a href="#goals[^>]*>([\s\S]*?)<\/a>/.exec(pane(at.html()))![1]!)
    const row = (html: string) => text(/<a class="card"[^>]*>[\s\S]*?<span data-fit="" class="t">([\s\S]*?)<\/span>/.exec(html)![1]!)
    const list = row(at.go('#goals?tasks=next'))
    const opened = await open(files(product()), { ...as, hash: '#goals?task=shop/broken-limit-errors' })
    const heading = text(/<h2 id="mid" tabindex="-1"><span class="d who">[\s\S]*?<\/span>([^<]*)<\/h2>/.exec(opened.html())![1]!)
    assert.deepEqual({ link, list, heading }, { link: name, list: name, heading: name })
  }
})

test('a file that is left out is named with why in Limits; in one column the list stands first and each thing at its own address, with the way back, and beside the list the chosen one stays', async () => {
  const shown = files(product(), product({ product: 'other', title: 'Other' }))
  const out = await open(
    { ...files(), refused: [{ project: 'shop', file: 'a.yml', why: 'title is no text' }], more: [{ project: 'library', count: 2 }] },
    { hash: LIMITS },
  )
  assert.match(text(pane(out.html())), /Limits shop\/a\.yml is left out: title is no text 2 files of library\/operations are not read\.$/)
  assert.match(text(pane((await open(files(), { hash: LIMITS })).html())), /Limits No product is measured yet\.$/)
  const phone = await open(shown, { width: 402 })
  assert.deepEqual([listed(phone.html(), 'Runs well').length, phone.html().includes('id="mid"')], [3, false])
  assert.match(text(phone.go('#operations?product=shop/other')), /^Operations Other shop /)
  // Back in the list the row that leads there has the focus, and in Limits that of the product.
  for (const [to, row] of [
    ['#operations', 'well-limits'],
    [LIMITS, 'product-shop/other'],
  ] as const) {
    phone.go('#operations?product=shop/other')
    phone.focused.length = 0
    phone.go(to)
    assert.deepEqual(phone.focused, [row])
  }
  const wide = await open(shown)
  wide.go('#operations?product=shop/other')
  const before = pane(wide.html())
  assert.equal(marked(wide.html()), 'well-limits')
  wide.go('#goals')
  wide.go('#operations')
  assert.deepEqual([wide.location.hash, pane(wide.html())], ['#operations?product=shop/other', before])
})

/** One thing of each kind that is off, and around each something that is not. */
const OFF = {
  operations: files(
    product({
      measures: [
        measure('cost', {
          title: 'The cost of a day',
          unit: 'USD',
          max: 3,
          value: 4.1,
          how: 'All that was spent.',
          history: [
            ['2026-01-14', 2],
            ['2026-01-15', 4.1],
          ],
        }),
        measure('kept'),
      ],
    }),
    product({ project: 'library', product: 'books', title: 'Books', failed: '2026-01-15T07:00:00.000Z', measures: [measure('loans')] }),
    product({ project: 'library', product: 'late', title: 'Late one', next: '2026-01-15T07:00:00.000Z', measures: [measure('fees', { value: null })] }),
  ),
  change: (view: any) => {
    Object.assign(view.host, { ready: false, problems: ['not mounted: merge. It is needed', 'an edit of the settings was refused: <b>'] })
    view.schedules.push(
      { name: 'library-search', project: 'library', last: 'failed', nextAt: '2026-01-15T18:00:00.000Z', troubles: [] },
      { name: 'paused', project: 'library', last: 'failed', paused: true, troubles: ['two failed'] },
    )
  },
}

test('each thing that is off is one row under "Look at", which opens it, and the sentence counts them; with nothing off it says that all is well and the first row below stands beside the list', async () => {
  const at = await open(OFF.operations, { ...OFF, tasks: ['shop/broken-limit-cost'] })
  const rows = listed(at.html(), 'Look at')
  assert.deepEqual(
    rows.map(([, ...row]) => row),
    [
      ['The cost of a day $4.10 of $3', 'bad'],
      ['Measurement of Books Failed', 'bad'],
      ['Measurement of Late one Late', 'bad'],
      ['The Host is not ready Host', 'bad'],
      ['Not mounted: merge Host', 'bad'],
      ['An edit of the settings was refused: <b> Host', 'bad'],
      ['Search Failed', 'bad'],
    ],
  )
  assert.equal(sentence(at.html()), 'Seven things are off. Not all is known.')
  // Each row has the dot of its Project.
  assert.deepEqual(
    [
      ...at
        .html()
        .split('<h2>Runs well')[0]!
        .matchAll(/<a class="it" [^>]*><i class="dot[^"]*"(?: role="img" aria-label="(\w+)")?/g),
    ].map(([, project]) => project),
    ['shop', 'library', 'library', undefined, undefined, undefined, 'library'],
  )
  // The first one stands beside the list, until another is chosen.
  const says = [
    /^The cost of a day Value \$4\.10 At most \$3 Measured at 06:00 All that was spent\. 14\/01: 2 · 15\/01: 4\.1 Mend shop\/broken-limit-cost: it keeps its limit again Open Example$/,
    /^Books The measurement at 07:00 failed\. These numbers are from 06:00 The loans 0 at most 1$/,
    /^Late one The measurement due at 07:00 was missed\. /,
    /^Host The Host is not ready\.$/,
    /^Host Not mounted: merge\. It is needed$/,
    /^Host An edit of the settings was refused: <b>$/,
    /^Search The last question failed Next at 18:00 Open Search$/,
  ]
  const shown = (html: string) => text(pane(html).replace(/^[^>]*>/, ''))
  assert.match(shown(at.html()), says[0]!)
  for (const [n, [to]] of rows.entries()) {
    const html = at.go(to!)
    assert.match(shown(html), says[n]!)
    assert.equal(marked(html), /id="(off-[^"]*)"/.exec(html.split('<a class="it" ')[n + 1]!)![1])
  }
  // A row that is pressed beside what it opens keeps the focus.
  at.focus(marked(at.go(rows[1]![0]!))!)
  at.focused.length = 0
  at.go(rows[0]![0]!)
  assert.deepEqual(at.focused, [])
  // A phone has the same rows, and each opens as a page of its own with the way back to its row.
  const phone = await open(OFF.operations, { ...OFF, width: 402 })
  assert.deepEqual(listed(phone.html(), 'Look at'), rows)
  for (const [to, name] of rows) {
    const id = new RegExp('id="(off-[^"]*)" href="' + to!.replace(/[?/]/g, '\\$&')).exec(phone.html())![1]!
    assert.match(phone.go(to!), /^<p class="back"><a class="rep" href="#operations">/, name)
    // What is of a Project names it in place of the buttons of all.
    assert.equal(phone.head() === '', phone.html().includes('class="who d"'), name)
    phone.focused.length = 0
    phone.go('#operations')
    assert.deepEqual(phone.focused, [plain(id)])
  }
  // Of a chosen Project alone, with what is of the Host.
  at.press({ project: 'shop' })
  assert.equal(sentence(at.html()), 'Four things are off.')

  const one = await open(files(product({ measures: [measure('errors', { value: 12, max: 10, unit: 'minutes' })] })))
  assert.equal(sentence(one.html()), 'Everything runs. One thing is off.')
  assert.equal(listed(one.html(), 'Look at')[0]![1], 'The errors 12 of 10 minutes')
  // By itself it stays beside the list while it is off, also when something comes before it.
  const errors = marked(one.html())
  const two = await one.again((view) => view.operations.products[0].measures.unshift(measure('above', { value: 2 })))
  assert.deepEqual([listed(two, 'Look at').length, marked(two)], [2, errors])
  const well = await open(files(product()))
  assert.deepEqual([sentence(well.html()), well.html().includes('Look at'), marked(well.html())], ['All is well.', false, 'well-limits'])
})

test('a problem of the Host that is open stays open when a number or a name in its text changes with a read', async () => {
  const problems =
    (...L: string[]) =>
    (view: any) =>
      void (view.host.problems = L)
  for (const [before, after] of [
    ['1 Attempt is not confirmed stopped', '12 Attempts are not confirmed stopped'],
    ['not mounted: merge', 'not mounted: merge, ui and 3 more'],
  ] as const)
    for (const width of [402, 1280]) {
      const at = await open(files(product({ measures: [measure('errors', { value: 2 })] })), { width, change: problems('the sandbox of codex is off', before) })
      const cap = (t: string) => t[0]!.toUpperCase() + t.slice(1)
      const to = listed(at.html(), 'Look at').find(([, says]) => says === `${cap(before)} Host`)![0]!
      assert.ok(text(at.go(to)).endsWith(`Host ${cap(before)}`))
      const html = await at.again(problems('the sandbox of codex is off', after))
      assert.ok(text(html).endsWith(`Host ${cap(after)}`), text(html))
    }
})

test('Limits has each product with all that it has at its own address, Accounts leads to their quota on Home, and Schedules to the calendar', async () => {
  const two = files(
    product({
      measures: [measure('errors', { value: 2, how: 'Counted.' }), measure('calls')],
      stops: [{ title: 'Review', count: 3 }],
      perWriting: [{ title: 'Documents', value: 2 }],
      lists: [{ title: 'Calls', rows: [{ title: 'Site', value: '7' }] }],
    }),
    product({ product: 'other', title: 'Other' }),
  )
  const runs = (view: any) => {
    view.running = [RUNNING, SECOND].map((id) => ({ id, title: id, project: 'shop', workflow: 'development', since: AT, step: 'implement', workers: [] }))
    view.tasks = view.running.map(({ id }: any, n: number) => ({
      ...view.tasks[0],
      project: 'shop',
      id: `t${n}`,
      title: `Task ${n}`,
      column: 'progress',
      runs: [id],
      pulls: [],
    }))
    // The Work of a question is no task too.
    view.tasks.push({ ...view.tasks[0], unlisted: true, id: 'w-0000000000000007', runs: ['w-0000000000000007'] })
    view.results = [{ id: 'w-0000000000000007', title: 'How long?', project: 'shop', topic: 'waits', at: AT, status: 'running' }]
  }
  for (const width of [402, 1280]) {
    const at = await open(two, { width, change: runs, tasks: ['shop/x'] })
    assert.deepEqual(listed(at.html(), 'Runs well'), [
      [LIMITS, 'Limits 2 of 3 kept', ''],
      ['#home', 'Accounts 1 of 3 ready', ''],
      ['#operations?schedule', 'Schedules Next 12:00', ''],
    ])
    assert.match(at.html(), /href="#home" data-want="accounts"/)
    // What runs stands on the page Work alone, where its address from before leads.
    const running = at.go('#operations?running')
    assert.match(text(running), /Work Tasks Task 0 Writing, 1 min Task 1 Writing, 1 min How long\? Waits Asking, 1 min /)
    assert.deepEqual(
      [...running.matchAll(/class="card"[^>]* href="(#goals[^"]*)"/g)].map(([, to]) => plain(to!)),
      ['#goals?task=shop/t0', '#goals?task=shop/t1', '#goals?topic=shop/waits'],
    )
    // What the page of a product says stands in Limits too, each product under its name.
    const held = (html: string) => [...html.matchAll(/<section class="product">([\s\S]*?<\/section>(?:<\/div>)?)<\/section>/g)].map(([, one]) => text(one!))
    const all = held(at.go(LIMITS))
    const own = ['example', 'other'].map((one) => held(at.go(`#operations?product=shop/${one}`))[0]!)
    assert.deepEqual(all, [`Example 1 of 2 missed ${own[0]}`, `Other All 1 met ${own[1]}`])
    assert.equal(
      own[0],
      'Measured at 06:00 The errors 2 at most 1 The calls 0 at most 1 Where tasks stopped Review 3 Spent for each $1 of writing Documents $2 Calls Site 7',
    )
    const calendar = at.go('#operations?schedule')
    assert.match(
      text(calendar),
      width === 402 ? /^Operations Schedules Being asked now Waits 09:00 How long\? / : /^Operations .* Schedules Being asked now Waits 09:00 How long\? /,
    )
    if (width > 820) assert.equal(marked(calendar), 'schedule')
    assert.match(at.go('#home'), /<h2 id="accounts" tabindex="-1">Accounts<\/h2>/)
  }
})

test('what was not read or not measured is told as not known, and the sentence does not say that all is well', async () => {
  const unsure = 'Not all is known.'
  const at = async (operations: unknown, change = (_view: any) => {}) => {
    const { html } = await open(operations, { change })
    return [sentence(html()), ...listed(html(), 'Runs well').map(([, row]) => row)]
  }
  const good = files(product())
  const row = async (n: number, operations: unknown, change?: (view: any) => void) => {
    const all = await at(operations, change)
    return [all[0], all[n]]
  }
  const well = ['All is well.', 'Limits 1 of 1 kept', 'Accounts 1 of 3 ready', 'Schedules Next 12:00']
  assert.deepEqual(await at(good), well)
  const open1 = measure('open', { value: null })
  for (const [operations, fact] of [
    [undefined, 'Not known'],
    [files(), 'Not known'],
    [files(product({ measures: [open1] })), 'Not known'],
    [files(product({ measures: [open1, measure('a')] })), '1 of 2 kept, 1 not known'],
    [{ ...good, refused: [{ project: 'shop', file: 'a.yml', why: 'x' }] }, '1 of 1+ kept'],
    [{ ...good, more: [{ project: 'shop', count: 1 }] }, '1 of 1+ kept'],
  ] as const)
    assert.deepEqual(await row(1, operations), [unsure, `Limits ${fact}`])
  // The numbers of a measurement that failed say nothing of now: none of its limits counts as kept.
  const stale = product({ product: 'z', title: 'Z', failed: AT, measures: [measure('a'), measure('b', { value: 2 })] })
  assert.deepEqual(await row(1, files(product(), stale)), ['Two things are off. Not all is known.', 'Limits 1 of 3 kept, 1 not known'])
  assert.deepEqual(await row(1, files(product({ measures: [] }))), ['All is well.', 'Limits No limits'])
  const [accounts, schedules] = [2, 3]
  for (const [n, change, fact, says] of [
    [accounts, (view) => Object.assign(view, { accounts: [], accountsUnknown: true }), 'Accounts Not known', unsure],
    [schedules, (view) => Object.assign(view, { schedules: [], schedulesUnknown: true }), 'Schedules Not known', unsure],
    [schedules, (view) => (view.schedules[0].nextAt = undefined), 'Schedules Not known', 'All is well.'],
    [schedules, (view) => (view.schedules[0].paused = true), 'Schedules Paused', 'All is well.'],
    [schedules, (view) => (view.schedules = []), 'Schedules None', 'All is well.'],
    [schedules, (view) => (view.settings = { failed: 'no YAML', entries: [], turns: [] }), 'Schedules Next 12:00', unsure],
    // One that the Host has not read yet, and one whose questions could not be read.
    [schedules, (view) => (view.settings = { entries: [{ name: 'new' }], turns: [] }), 'Schedules Next 12:00', 'Not all is known.'],
    [schedules, (view) => (view.settings = { entries: [], turns: [{ name: 'shop-formats', failed: 'EACCES' }] }), 'Schedules Next 12:00', 'Not all is known.'],
    // At the ceiling of System an Account takes no Work, whatever the Host says of it.
    [accounts, (view) => (view.accounts[0].ceiling = 30), 'Accounts 0 of 3 ready', 'All is well.'],
    // What an old view says was so then.
    [accounts, (view) => (view.error = 'the Host is gone'), 'Accounts 1 of 3 ready', unsure],
    [accounts, (view) => (view.at = '2026-01-15T06:00:00.000Z'), 'Accounts 1 of 3 ready', unsure],
  ] as [number, (view: any) => void, string, string][])
    assert.deepEqual(await row(n, good, change), [says, fact])
})

test('the row "Schedules" names the soonest time at which a question is asked and "Rests" where all that would come rest, and an opened Schedule in trouble that rests names no time', async () => {
  const ask = (topic: string) => ({ title: `${topic}?`, topic })
  const turn = (name: string, questions: object[], more: object = {}) => ({
    name,
    questions,
    held: [{ topic: 'tides', why: "3 results of its direction wait for the operator's answer" }],
    refused: [],
    resting: 0,
    ...more,
  })
  const [soon, later] = ['2026-01-15T10:00:00.000Z', '2026-01-15T14:00:00.000Z']
  const at = (turns: object[], change = (_view: any) => {}) =>
    open(files(product()), {
      change: (view) => {
        view.schedules = [
          { name: 'soon', project: 'shop', nextAt: soon, last: 'failed', troubles: [] },
          { name: 'later', project: 'shop', nextAt: later, troubles: [] },
        ]
        view.settings = { entries: [], turns }
        change(view)
      },
    })
  const row = async (...of: Parameters<typeof at>) => listed((await at(...of)).html(), 'Runs well')[2]![1]
  const rests = turn('soon', [ask('tides'), ask('tides')])
  const both = [rests, turn('later', [ask('tides')])]
  assert.equal(await row([rests, turn('later', [ask('winds')])]), 'Schedules Next 14:00')
  assert.equal(await row(both), 'Schedules Rests')
  // One question that does not rest is asked at the time of its Schedule, and one that was not read may be.
  assert.equal(await row([turn('soon', [ask('tides'), ask('winds')])]), 'Schedules Next 10:00')
  assert.equal(await row([turn('soon', [ask('tides')], { more: 1 })]), 'Schedules Next 10:00')
  // One without a question has none that rests.
  assert.equal(await row([turn('soon', [])]), 'Schedules Next 10:00')
  // A paused one does not come, and of one without a known time it is not known whether it does.
  assert.equal(await row([rests], (view) => (view.schedules[1].paused = true)), 'Schedules Rests')
  assert.equal(await row([rests], (view) => (view.schedules[1].nextAt = undefined)), 'Schedules Not known')
  assert.equal(await row(both, (view) => (view.schedulesUnknown = true)), 'Schedules Not known')
  const opened = async (turns: object[]) => text(pane((await at(turns)).go('#operations?failed=soon')))
  assert.match(await opened(both), /The last question failed Rests Open /)
  assert.match(await opened([]), /The last question failed Next at 10:00/)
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
    const html = at.html() + at.go(LIMITS) + at.go(PRODUCT)
    assert.doesNotMatch(html, /<img/)
    for (const what of ['title', 'name', 'unit', 'how', 'why', 'stop', 'kind', 'list', 'row', 'fact', 'project', 'file'])
      assert.ok(plain(html).includes(`<img alt="${what}"> ${what}@example.com`), what)
  }
})
