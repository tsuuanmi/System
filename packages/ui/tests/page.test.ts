/** The script of the page, run against a stand-in DOM, on views made from made-up answers. No browser. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createContext, Script } from 'node:vm'
import { rowConfig } from '@system/work'
import type { Named } from '../src/names.ts'
import { readPage } from '../src/page.ts'
import { view, type Answers } from '../src/view.ts'
import { detail } from '../src/work.ts'
import { AT, hostStatus, researchList, RUNNING, SECOND, status, workerList, workList, workShow } from './support/answers.ts'

process.env.TZ = 'UTC'
const SERVED = readPage()
/**
 * The served page with its style and script in the close form that the assertions match: no room between the marks, `.5` for
 * `0.5`, no comments in the style, a new line only where the style has an empty one, and a semicolon before an empty line of the
 * script and before a `const`.
 */
const close = (page: string) =>
  page
    .replace(/(?<=<style>\n)[\s\S]*?(?=<\/style>)/, (style) =>
      style
        .replace(/\/\*[\s\S]*?\*\/\s*/g, '\n')
        .replace(/\s*\n\s*\n\s*/g, '\r')
        .replace(/(@media[^{]*\{(?:\s*@media[^{]*\{)?)\n *([\s\S]*?)\n\}/g, (all, query, rules) => (rules.includes('\r') ? `${query}\r${rules}\r}` : all))
        .replace(/[^{};\r]+\{/g, (head) =>
          head
            .replace(/ ?([>+~]) /g, '$1')
            .replace(' {', '{')
            .replace('@media (', '@media('),
        )
        .replace(/='([a-z]+)'\]/g, '=$1]')
        .replace(/([:,{};])[ \n]+/g, '$1')
        .replace(/;(?=[\r\n]*\})/g, '')
        .replace(/\n *(?=\})/g, '')
        .replace(/ ([!*]) ?/g, '$1')
        .replace(/(?<![\w.])0\./g, '.')
        .replace(/\n */g, ' ')
        .replaceAll('\r', '\n'),
    )
    .replace(/(?<=<script>)[\s\S]*?(?=<\/script>)/, (script) => script.replace(/ (=>?)\s+/g, '$1').replace(/(?<=\S)\n(?=\n|const )/g, ';\n'))
const SOURCE = close(SERVED)
/** The style with the value of the standard in the place of each space, corner, width and weight; a colour and a size of text keep their name. */
const STYLE = (() => {
  const style = /<style>([\s\S]*?)<\/style>/.exec(SOURCE)![1]!
  const standard = readFileSync(join(import.meta.dirname, '../src/page/style/standard.css'), 'utf8')
  const values = new Map([...standard.matchAll(/^ *(--[\w-]+): (\d+px|[46]00|#0000);/gm)].map(([, name, value]) => [name, value]))
  return style
    .replace(/var\((--[\w-]+)\)/g, (use, name) => values.get(name) ?? use)
    .replace(/calc\(-1\*(\d+px)\)/g, '-$1')
    .replace(/-1\*(?=\d+px)/g, '-')
})()
const SCRIPT = /<script>([\s\S]*?)<\/script>/.exec(SOURCE)![1]!
/** Compiled once for all the pages, as it is served. */
const PROGRAM = new Script(/<script>([\s\S]*?)<\/script>/.exec(SERVED)![1]!)
const CLOCK = new Script('Date = class extends Date { constructor(...a) { super(...(a.length ? a : [NOW])) } }')
/** The IDs of the elements that the page has before its script runs. */
const IDS = new Set([...SOURCE.slice(0, SOURCE.indexOf('<script>')).matchAll(/id="([^"]*)"/g)].map(([, id]) => id))
/** The formats of `Intl`, which are slow to make, one for each choice and time zone. */
const FORMATS = new Map<string, Intl.DateTimeFormat>()
class DateTimeFormat {
  constructor(locale: string, options: object) {
    const key = JSON.stringify([process.env.TZ, locale, options])
    const format = FORMATS.get(key) ?? new Intl.DateTimeFormat(locale, options)
    FORMATS.set(key, format)
    return format
  }
}

/** The windows that are a phone, for the style and for the script. */
const PHONE = '(max-width:820px),(max-height:500px) and (pointer:coarse)'
/** The windows of one column, whose board is one list: those of a phone. */
const LIST = PHONE
/** Where the rules of a phone begin, `phone.css`, which is after what the standard sets for one. */
const ON_PHONE = `@media${PHONE}{\n`
/** The windows of the wide layout: each condition of `LIST` denied, one query in the other, so that each window has exactly one of the two. An older browser does not read `not (… or …)`. */
const WIDE = LIST.split(',')
  .map((one) => `not all and ${one}`)
  .join('{@media ')

const made = (statusChange?: (answer: any) => void, change: Partial<Answers> = {}) =>
  view({
    status: { result: status(statusChange) },
    host: { result: hostStatus() },
    workers: { result: workerList() },
    research: { result: researchList() },
    works: { result: workList() },
    shown: [],
    ...change,
  })

/** Open the page on `shown` at the time of the answers; `at` goes to another of its views and gives its HTML. */
async function page(
  shown: unknown,
  {
    storage = new Map<string, string>(),
    gate = {} as { held?: Promise<unknown> },
    hash = '',
    item = async (_query: URLSearchParams): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }),
    login = async (_body: any, _options?: object): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }),
    standalone = false,
    whole = async (_work: string | null): Promise<{ status?: number; body: object }> => ({ status: 404, body: {} }),
  } = {},
) {
  const element = () => ({
    id: '',
    focus() {},
    value: '',
    className: '',
    hidden: false,
    dataset: {} as Record<string, string>,
    innerHTML: '',
    textContent: '',
    classList: { toggle() {}, contains: () => false },
    setAttribute() {},
    querySelector: (_selector: string): object | null => null,
    querySelectorAll: (_selector: string): object[] => [],
  })
  const elements = new Map<string, ReturnType<typeof element>>()
  const listeners = new Map<string, (event?: object) => void>()
  const byId = (id: string) => {
    if (!elements.has(id))
      elements.set(
        id,
        Object.assign(
          element(),
          id !== 'dlg'
            ? {}
            : {
                open: false,
                showModal() {
                  this.open = true
                },
                querySelector: () => ({ focus() {} }),
                close() {
                  this.open = false
                  listeners.get('close')?.({ target: { id: 'dlg' } })
                },
                contains: (one: { id?: string } | null) => !!one?.id && there(one.id),
              },
        ),
      )
    return elements.get(id)!
  }
  /** Whether the page holds an element of this ID now: one of its own, or one in what it wrote. The heading of a dialog gets its ID there. */
  const there = (id: string) =>
    id === 'dh' ? byId('dlg').innerHTML.includes('<h2') : IDS.has(id) || [...elements.values()].some(({ innerHTML }) => innerHTML.includes(`id="${id}"`))
  const location = { hash }
  /** The entries of the browser's history, for links and for going back. */
  const entries: { hash: string; state: unknown }[] = [{ hash, state: null }]
  let entry = 0
  const moved = (to: string) => {
    location.hash = to
    listeners.get('hashchange')!()
  }
  const history = {
    get state() {
      return entries[entry]!.state
    },
    replaceState: (state: unknown, _: string, url?: string) => {
      entries[entry] = { hash: url ?? entries[entry]!.hash, state }
      location.hash = entries[entry]!.hash
    },
    back: () => moved(entries[--entry]!.hash),
  }
  const asked: string[] = []
  const placed = new Map<string, { style: Record<string, string> }[]>()
  /** What the view was asked with, each time. */
  const views: string[] = []
  const timers: (() => void)[] = []
  const delays: number[] = []
  /** How long each time limit is that began. */
  const bounds: number[] = []
  /** What ends each request, the last one last. */
  const signals: (AbortSignal | undefined)[] = []
  /** The time limits of the requests that have no answer yet, 90 seconds. */
  const limits: (() => void)[] = []
  const intervals: { run: () => void; ms: number }[] = []
  /** What `document.querySelector` finds beside `main`. */
  const found = new Map<string, object>()
  let narrow = false
  let scrolls = 0
  // Below the wide layout; a test of that turns the window to it.
  let width = 800
  const turned: (() => void)[] = []
  /** The classes of the root element. */
  const root = new Set<string>()
  const context = createContext({
    location,
    history,
    NOW: AT,
    innerWidth: 1440,
    innerHeight: 810,
    Intl: { Collator: Intl.Collator, DateTimeFormat, NumberFormat: Intl.NumberFormat },
    URLSearchParams,
    AbortController,
    CSS: { escape: (s: string) => s },
    document: {
      getElementById: (id: string) => (!there(id) ? null : byId(id)),
      querySelector: (selector: string) =>
        selector === 'main' ? byId('main') : (found.get(selector) ?? (selector[0] === '#' && there(selector.slice(1)) ? byId(selector.slice(1)) : null)),
      querySelectorAll: (selector: string) => {
        const given = found.get(selector)
        if (Array.isArray(given)) return given
        // Only `tag[data-name]`, found in what the view holds; what the page sets on each is kept.
        const [, tag, name] = /^(\w+)\[data-(\w+)\]$/.exec(selector) ?? []
        if (tag === undefined) return []
        const held = [...(byId('view').innerHTML + byId('dlg').innerHTML).matchAll(new RegExp(`<${tag} data-${name}="([^"]*)"`, 'g'))].map(([, value]) => ({
          dataset: { [name!]: value! },
          style: {} as Record<string, string>,
          setAttribute() {},
        }))
        placed.set(selector, held)
        return held
      },
      activeElement: null,
      documentElement: { classList: { add: (one: string) => void root.add(one), remove: (one: string) => void root.delete(one) } },
      title: '',
      visibilityState: 'visible',
    },
    addEventListener: (name: string, listener: (event?: object) => void) => listeners.set(name, listener),
    // An answer to GET holds what there was when it was asked for.
    fetch: async (url: string, options?: { method?: string; body?: string; signal?: AbortSignal }) => {
      signals.push(options?.signal)
      if (url.startsWith('item.json')) {
        asked.push(url.slice(url.indexOf('?') + 1))
        const answer = await item(new URLSearchParams(url.slice(url.indexOf('?'))))
        return { ok: answer.status === 200, status: answer.status, json: async () => JSON.parse(JSON.stringify(answer.body)) }
      }
      if (url.startsWith('answer.json')) {
        const { status = 200, body } = await whole(new URLSearchParams(url.slice(url.indexOf('?'))).get('work'))
        return { ok: status === 200, status, json: async () => JSON.parse(JSON.stringify(body)) }
      }
      if (url === 'login') {
        const answer = await login(JSON.parse(options!.body!), options)
        return { ok: answer.status === 200, status: answer.status, json: async () => answer.body }
      }
      assert.notEqual(options?.method, 'POST', url)
      views.push(url)
      const { tag, reading, error } = shown as any
      const then = JSON.stringify(tag && url.includes(`have=${tag}`) ? { tag, reading, error } : shown)
      await gate.held
      return { ok: true, json: async () => JSON.parse(then) }
    },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) },
    setInterval: (run: () => void, ms: number) => void intervals.push({ run, ms }),
    scrollTo: () => void scrolls++,
    setTimeout: (run: () => void, ms: number) => (ms === 90_000 ? (bounds.push(ms), limits.push(run)) : (delays.push(ms), timers.push(run)), run),
    clearTimeout: (run?: () => void) => {
      for (const all of [timers, limits]) if (run && all.includes(run)) all.splice(all.indexOf(run), 1)
    },
    matchMedia: (query: string) => ({
      get matches() {
        return query === '(display-mode: standalone)'
          ? standalone
          : (query === LIST && (narrow || width <= 820)) || (query === '(min-width:1320px)' && !narrow && width >= 1320)
      },
      addEventListener: (_: string, listener: () => void) => void turned.push(listener),
    }),
  })
  CLOCK.runInContext(context)
  PROGRAM.runInContext(context)
  const settled = () => new Promise((resolve) => setImmediate(resolve))
  await settled()
  const at = (hash = '') => {
    location.hash = hash
    listeners.get('hashchange')!()
    return byId('view').innerHTML
  }
  /** Press the button that carries `dataset`, and give the HTML of the dialog. */
  const press = (dataset: Record<string, string>) => {
    byId('dlg')
    // With the name for a screen reader that the page gave it.
    const [[kind, value]] = Object.entries(dataset) as [[string, string]]
    const named = [...(byId('view').innerHTML + byId('qlist').innerHTML).matchAll(/data-(\w+)="([^"]*)" aria-label="([^"]*)"/g)].find(
      (x) => x[1] === kind && plain(x[2]!) === value,
    )
    listeners.get('click')!({ target: { closest: (selector: string) => (selector === 'button' ? { dataset, ariaLabel: named && plain(named[3]!) } : null) } })
    return byId('dlg').innerHTML
  }
  /** Read again with the focus on `active`, and give the selectors the page then focused in its view. */
  const refresh = async (active: object) => {
    const focused: string[] = []
    context.document.activeElement = { closest: () => null, ...active }
    byId('view').querySelector = (selector: string) => (selector === 'h1' ? null : { focus: () => focused.push(selector) })
    press({ now: '1' })
    await settled()
    return focused
  }
  const emit = (name: string, target: object, event: object = {}) => listeners.get(name)!({ target, ...event })
  const settle = async () => {
    for (let n = 0; n < 5; n++) await settled()
  }
  const chrome = () => ['nav', 'view', 'sync', 'old'].map((id) => byId(id).innerHTML + byId(id).textContent).join(' ') + context.document.title
  /** Let the time pass that the page waits for. */
  const later = async () => {
    for (const run of timers.splice(0)) run()
    await settle()
  }
  /** Let the time limit of each request without an answer pass. */
  const overdue = async () => {
    for (const run of limits.splice(0)) run()
    await settle()
  }
  /** Let one turn of each timer that repeats pass. */
  const turnOver = async () => {
    for (const { run } of intervals) run()
    await settle()
  }
  /** The window goes out of sight, or comes back. */
  const seen = (visible: boolean) => {
    context.document.visibilityState = visible ? 'visible' : 'hidden'
    listeners.get('visibilitychange')!()
  }
  /** The window becomes that of a phone, or of a computer, there of this width. */
  const turn = (to: boolean, wide = 1280) => {
    narrow = to
    width = wide
    for (const listener of turned) listener()
  }
  const passTo = (time: string) => {
    ;(context as { NOW?: string }).NOW = time
  }
  const focus = (active: object) => void (context.document.activeElement = active)
  /** Follow a link of the page. */
  const go = (to: string) => {
    entries.splice(++entry, Infinity, { hash: to, state: null })
    moved(to)
  }
  /** What the line of the outcomes says, the newest first. */
  const line = () => [...byId('told').innerHTML.matchAll(/<p>(.*?)<\/p>/g)].map(([, one]) => text(one!))
  /** Press the button that puts away the outcome that stands at this place. */
  const putAway = (nth = 0) => void press({ unsay: [...byId('told').innerHTML.matchAll(/data-unsay="(\d+)" aria-label="Put away: [^"]+"/g)][nth]![1]! })
  const dialog = () => byId('dlg') as ReturnType<typeof element> & { open: boolean; close(): void }
  return Object.assign(at, {
    root,
    line,
    putAway,
    turn,
    passTo,
    focus,
    seen,
    views: () => views.length,
    scrolls: () => scrolls,
    viewed: () => views,
    later,
    overdue,
    turnOver,
    intervals,
    timers,
    delays,
    bounds,
    signals,
    found,
    go,
    dialog,
    asked,
    history,
    location,
    press,
    refresh,
    emit,
    settle,
    byId,
    chrome,
    placed: (selector: string) => placed.get(selector)!.map(({ style }) => style),
    nav: () => byId('nav').innerHTML,
  })
}

const item = (id: string, more: object = {}) => ({ id, title: id, when: 'now', state: 'to do', because: 'nothing is linked', ...more })
const listed = (items: object[], omitted = 0) => ({ items, omitted, omittedNotDone: omitted, doneEarlier: 0 })
/** The whole titles of the tasks a page shows, in their order. */
const titles = (html: string) => [...html.matchAll(/<a class="card" title="([^"]*)"/g)].map(([, title]) => plain(title!))

/** The text of an attribute or of a line. */
const plain = (html: string) => html.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
/** A row of Home that waits for the operator: its key, its whole title, its Project and its lines. */
const waiting = (html: string) =>
  [
    ...html.matchAll(
      /<button class="it" id="[^"]*" data-(wait|sign)="([^"]*)" title="([^"]*)"(?: aria-current="true")?>(<i class="dot [^>]*><\/i>)?<span>([\s\S]*?)<\/span>(?:<span class="st[^>]*>[^<]*<\/span>)*<\/button>/g,
    ),
  ].map(([, kind, key, title, dot, lines]) => ({
    [kind!]: plain(key!),
    title: plain(title!),
    project: dots(dot ?? '')[0]?.[0],
    lines: [...lines!.matchAll(/<span (?:data-fit="" )?class="[td]">([\s\S]*?)<\/span>/g)].map(([, line]) => text(line!)),
  }))
/** The dialogs of the questions of Home, in the order of their rows. */
const sheets = (at: Awaited<ReturnType<typeof page>>) => waiting(at()).flatMap(({ wait }) => (wait === undefined ? [] : [at.press({ wait: wait as string })]))
/** The Projects of Research, each with the lines of its Topics as they stand. */
const groups = (html: string) =>
  [...html.matchAll(/<section class="proj"><h2>([\s\S]*?)<\/h2><section id="[^"]*">([\s\S]*?)<\/section>/g)].map(([, name, rows]) => [
    text(name!),
    ...[...rows!.matchAll(/<a class="it an one"[^>]*>([\s\S]*?)<\/a>/g)].map(([, row]) => text(row!)),
  ])
/** The address of a Topic. */
const topicAt = (project: string, topic: string) => `#research?topic=${encodeURIComponent(project)}/${encodeURIComponent(topic)}`
/** The pane of the wide layout. */
const paneOf = (html: string) =>
  (html.split(/<div class="lane pane"[^>]*>/)[1] ?? assert.fail('there is no second column')).split('<div class="lane" id="lane-system"')[0]!

const text = (html: string) =>
  plain(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

test('a waiting reason, an asked note, a title and a Project name are shown as text wherever they stand, and only an https address is a link', async () => {
  const bad = (what: string) => `<img alt="${what}">`
  const project = bad('project')
  const research = researchList()
  Object.assign(research.results[0]!, { project, title: bad('answer'), conclusion: bad('conclusion') })
  const shown = await page(
    made(
      (answer) => {
        Object.assign(answer.pullRequests.items[0].open.items[0], { title: bad('pull'), url: 'javascript:alert(1)' })
        answer.running.items = [{ ...answer.running.items[0], title: bad('work'), project, waiting: bad('waiting') }]
        answer.todo.items = [
          {
            project,
            list: {
              items: [{ id: 'a', title: bad('task'), when: 'now', state: 'to do', because: '#41 is open' }],
              omitted: 0,
              omittedNotDone: 0,
              doneEarlier: 0,
            },
          },
          { project, unknown: 'TODO.yml is not YAML' },
        ]
        answer.operator.asked.items = [
          { project, text: `${bad('intro')}\n- ${bad('note')}\n- 2026-01-15 07:00 UTC: Keep "all"?\n\n  Look. ${bad('folded')}`, omitted: 0 },
        ]
      },
      {
        research: { result: research },
      },
    ),
  )
  const see = (html: string, ...what: string[]) => {
    assert.ok(!html.includes('<img') && !html.includes('javascript:'), html)
    // A Project is a dot, whose name is an attribute.
    for (const one of what) assert.ok(text(html).includes(bad(one)) || (one === 'project' && dots(html).some(([name]) => name === bad(one))), `${one}: ${html}`)
  }
  see(shown(), 'note')
  const [question, note] = sheets(shown)
  see(question!, 'project', 'folded')
  see(note!, 'project', 'note')
  // A quote in a question does not end the name of its fold.
  assert.match(question!, /<details data-note="[^"]*Keep &#34;all&#34;\?">/)
  // What stands before the first item is not shown.
  assert.doesNotMatch(text(shown() + question + note), /intro/)
  // A running Work of no task, as a row of Tasks and, where it reads an open pull request, by the title of that.
  see(shown('#tasks'), 'project', 'task', 'work')
  const reads = await page(
    made(
      (answer) => {
        Object.assign(answer.pullRequests.items[0].open.items[0], { title: bad('pull') })
        answer.running.items = [{ ...answer.running.items[0], project, title: bad('work') }]
      },
      {
        lists: [['shop', { result: { project: 'shop', items: [], doneEarlier: 0 } as any }]],
        works: {
          result: { works: [{ ...workList().works[0]!, id: RUNNING, reviews: { number: 41, url: status().pullRequests.items[0]!.open!.items[0]!.url } }] },
        },
      },
    ),
  )
  see(reads('#tasks'), 'project', 'pull')
  // What a Work waits for, where its task is opened, and a reason that it failed.
  for (const [state, change, name] of [
    ['running', { waiting: bad('waiting') }, 'waiting'],
    ['failed', { reason: bad('failure') }, 'failure'],
  ] as const) {
    const work = shownWork(1, [['implement', 'pending', []]], (one) => Object.assign(one, { status: state, ...change }))
    see((await opensTask(work, state)).dialog().innerHTML, name)
  }
  shown.turn(false)
  see(shown('#tasks'), 'project', 'task', 'work')
  shown.turn(false, 800)
  see(shown('#research'), 'project')
  see(shown(topicAt(project, '')), 'project', 'answer')
  // The dialog of an answer: its title, and its conclusion, which stands there until the whole text is read.
  const dialog = shown.press({ answer: research.results[0]!.work })
  see(dialog + shown.byId('whole').innerHTML, 'answer', 'conclusion')
  shown.dialog().close()
  shown.turn(false)
  see(shown(), 'note', 'project')
  see(shown('#tasks'), 'project', 'task')
  see(shown(topicAt(project, '')), 'project', 'answer')
})

const asking = (...items: { project: string; text?: string; omitted?: number; unknown?: string }[]) =>
  made(
    (answer) => {
      answer.operator.signedOut.items = []
      answer.pullRequests.items[0].open.items = []
      answer.accounts.items = []
      answer.operator.asked.items = items.map((one) => ({ changedAt: '2026-01-15T08:00:00.000Z', ...one }))
    },
    { workers: { result: { workers: [] } } },
  )

test('a press on a question opens it whole, with what is recommended, its Project and age, its options, and the note under "Why"', async () => {
  const bad = '<img src=x onerror="a()">'
  const long = `May the nightly export run on the second machine as well, so that both shops have ${bad} before eight?`
  const at = await page(
    asking(
      { project: 'shop', text: `- 2026-01-15 07:00 UTC: ${long} Recommend: ${bad}.\n\n  It costs nothing.` },
      { project: 'library', text: '- 2026-01-15 06:00 UTC: Raise the limit? Recommend: ye', omitted: 1801 },
      { project: 'garden', text: `- The release waits. It needs a look at ${'x'.repeat(2000)}` },
      { project: 'attic', text: '2026-01-15 05:00 UTC: Which of these?\n1. Delete it.\n2. Keep it.' },
    ),
  )
  const [question, cut, options, note] = sheets(at) as [string, string, string, string]
  // In a window that becomes wide the question stands beside the list, and no dialog over it; one of something else stays.
  assert.equal(at.dialog().open, true)
  at.turn(false)
  assert.equal(at.dialog().open, false)
  at.turn(true)
  at.press({ acc: 'claude-code/1' })
  at.turn(false)
  assert.equal(at.dialog().open, true)
  at.dialog().close()
  at.turn(true)
  for (const html of [question, at()]) assert.ok(!html.includes('<img'), html)
  assert.equal(text(question), `${long} shop, asked 2 h ago I recommend: ${bad} . Why It costs nothing. You answer in your chat with the Coordinator.`)
  assert.match(question, /<details data-note="[^"]*"><summary>Why<\/summary>/)
  // A cut recommendation is not shown as one.
  assert.equal(
    text(cut),
    'Raise the limit? library, asked 3 h ago The recommendation was cut; see “Why”. Why Recommend: ye… There is more in this Project’s notes than is shown here. You answer in your chat with the Coordinator.',
  )
  assert.match(text(note), /^The release waits\. garden, notes changed 1 h ago Why It needs a look at x{2000} You answer/)
  assert.match(options, /<div class="note gap say">1\. Delete it\.\n2\. Keep it\.<\/div>/)
  assert.doesNotMatch(options, /<details/)
  // A cut item without another rest says that there is more.
  assert.match(
    text(sheets(await page(asking({ project: 'shop', text: '- Say wh', omitted: 40 })))[0]!),
    /^Say wh… shop, notes changed 1 h ago Why There is more in this Project’s notes than is shown here\. You answer/,
  )
  // The answer that is recommended stands out, and all of up to 200 characters stands beside it.
  const advised = async (recommend: string) =>
    sheets(await page(asking({ project: 'shop', text: `- 2026-01-15 07:00 UTC: Raise it? Recommend: ${recommend}` })))[0]!
  assert.match(
    await advised('merge 41, e.g. at noon, but only after the backup. It takes an hour.'),
    /<b>I recommend: merge 41<\/b>, e\.g\. at noon, but only after the backup\. It takes an hour\.<\/p>(?!.*<details)/,
  )
  const whole = `yes, ${'word '.repeat(39)}`.trim()
  assert.equal(whole.length, 199)
  assert.ok((await advised(`${whole}.`)).includes(`<b>I recommend: yes</b>${whole.slice(3)}.</p><p class="d gap">You answer`))
  assert.ok((await advised(`${whole} end.`)).includes(`<b>I recommend: yes</b>${whole.slice(3)}…</p><details data-note="why `))
  assert.match(await advised(`${whole}s.`), /word…<\/p><details/)
  assert.ok((await advised(`${whole} end.`)).includes(`<summary>Why</summary><div class="note gap say">${whole} end.</div>`))
  assert.match(await advised('merge it by hand'), /<b>I recommend: merge it by hand<\/b><\/p>/)
})

test('two notes of one Project that begin alike are two rows, each with its own dialog, which gives the focus back to it', async () => {
  const at = await page(
    asking({
      project: 'shop',
      text: ['The release waits. Say when.', 'The release waits. Say who.', 'The release waits. Say who.']
        .map((one) => `- 2026-01-15 07:00 UTC: ${one}`)
        .join('\n'),
    }),
  )
  const home = at()
  const ids = [...home.matchAll(/<button class="it" id="([^"]*)" data-wait/g)].map(([, id]) => id!)
  assert.equal(new Set(ids).size, 3)
  assert.deepEqual(
    sheets(at).map((html) => /Say \w+/.exec(html)![0]),
    ['Say when', 'Say who', 'Say who'],
  )
  at.dialog().close()
  const focused: string[] = []
  for (const id of ids) {
    at.found.set(`#${id}`, { focus: () => focused.push(id) })
    at.emit('click', { closest: (selector: string) => (selector === 'button' ? { id, dataset: { wait: id } } : null) })
    at.dialog().close()
  }
  assert.deepEqual(focused, ids)
  // When the first is answered, the others are still known by theirs.
  const fewer = await page(
    asking({ project: 'shop', text: ['Say who.', 'Say who.'].map((one) => `- 2026-01-15 07:00 UTC: The release waits. ${one}`).join('\n') }),
  )
  assert.deepEqual(
    waiting(fewer()).map(({ wait }) => wait),
    ids.slice(1).map(plain),
  )
})

test('a date at the front of a question is not in its row or heading, and the dialog says it and how long ago that was', async () => {
  const of = async (item: string) => {
    const { at, rows } = await asks([], { items: [item] })
    return [waiting(at())[0]!.lines[0], text(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(rows)![1]!), text(/<p class="d">([\s\S]*?)<\/p>/.exec(rows)![1]!)]
  }
  assert.deepEqual(await of('2026-01-14 07:4x UTC: May https://github.com/example/shop/pull/41 be merged? Recommend: yes.'), [
    'May PR 41 be merged?',
    'May PR 41 be merged?',
    'shop, asked 1 day ago, on 2026-01-14 07:4x UTC',
  ])
  assert.deepEqual(await of('2026-01-15: Merge pull request 41?'), ['Merge PR 41?', 'Merge pull request 41 ?', 'shop, asked today, on 2026-01-15'])
  assert.deepEqual(await of('2025-02-30: Say when.'), ['Say when', 'Say when.', 'shop, asked on 2025-02-30'])
})

test('a Project without the heading or without notes asks nothing and is no warning on Home; text before the list of the notes is shown as it is written where it holds a question, and is else said to be there', async () => {
  const none = await page(
    asking(
      { project: 'shop', text: '- Nothing.' },
      { project: 'library', unknown: 'the notes do not tell: there is no HANDOFF.md' },
      { project: 'garden', unknown: 'the notes do not tell: HANDOFF.md has no heading "## Asked of the operator"' },
    ),
  )
  assert.match(text(none()), /^Nothing waits for you /)
  assert.doesNotMatch(text(none()), /HANDOFF|library|garden|Something more/)
  const of = (body: string) =>
    page({
      ...made((answer) => {
        quiet(answer)
        answer.operator.asked.items = [{ project: 'shop', text: body, omitted: 0 }]
      }, noAccounts),
    })
  assert.match(text((await of('May the old export go?\n\n- Nothing.'))()), /^1 thing for you .*May the old export go\?/)
  const long = await of('The shop was rewritten. It took long.\n\nMay it go?\n\n- Nothing.')
  assert.match(text(sheets(long)[0]!), /^The shop was rewritten\. shop Why It took long\. May it go\? You answer/)
  const at = await of('The shop <b>waits</b> for a word.\n\n- Nothing.')
  assert.match(text(at()), /^Not known what waits Something more may wait The notes of shop hold more than is shown /)
})

test('where notes or sign-ins are left out, cut or not read, Home does not say that nothing waits, and a fold says what; what hides nothing is not said', async () => {
  const quietBut = (change: (answer: any) => void, view: object = {}) =>
    page({
      ...made((answer) => {
        quiet(answer)
        change(answer)
      }, noAccounts),
      ...view,
    })
  const unread = { project: '<img src=x>', unknown: 'the notes do not tell: HANDOFF.md could not be read (EACCES)' }
  const cases: [(answer: any) => void, RegExp][] = [
    [
      (answer) => {
        answer.operator.asked.items = [unread]
      },
      /notes of <img src=x>: the notes do not tell: HANDOFF\.md could not be read/,
    ],
    [
      (answer) => {
        answer.operator.asked.omitted = 2
      },
      /The notes of 2 more Projects are not shown/,
    ],
    [
      (answer) => {
        answer.operator.asked.unknown = 'projects in the Host home could not be listed (EACCES)'
      },
      /notes: projects in the Host home could not be listed/,
    ],
    [
      (answer) => {
        answer.operator.signedOut.omitted = 1
      },
      /1 more sign-in not shown/,
    ],
  ]
  for (const [change, says] of cases) {
    const none = await quietBut(change)
    assert.match(text(none()), /^Not known what waits Something more may wait (?!.*Nothing waits)/)
    assert.ok(!none().includes('<img'))
    assert.match(text(/<details data-note="unread"><summary>Something more may wait<\/summary>([\s\S]*?)<\/details>/.exec(none())![1]!), says)
    const one = await quietBut((answer) => {
      change(answer)
      answer.operator.asked.items.push({ project: 'shop', text: '- Say when.', omitted: 0 })
    })
    assert.match(text(one()), /^1 thing for you Something more may wait /)
    assert.match(text(one()), says)
  }
  // A text that was cut is said to be, where it is opened.
  const cut = await quietBut((answer) => {
    answer.operator.asked.items = [{ project: 'shop', text: '- Say when.\n- Say wh', omitted: 40 }]
  })
  assert.match(text(cut()), /^2 things for you /)
  assert.match(text(sheets(cut)[1]!), /There is more in this Project’s notes than is shown here\./)
  // Nor of a view that is old or whose newer one could not be read.
  for (const view of [{ at: '2026-01-15T06:00:00.000Z' }, { error: 'the Host is gone' }])
    assert.match(text((await quietBut(() => {}, view))()), /^Not known what waits /)
  // A Host with a problem says it in red, above what waits.
  const ill = await quietBut((answer) => {
    Object.assign(answer.host, { ready: false, notMounted: { items: ['<b>sandbox'], omitted: 0 } })
    answer.operator.asked.items = [{ project: 'shop', text: '- Say when.', omitted: 0 }]
  })
  assert.match(ill(), /<p class="bad">The Host is not ready\.<\/p><p class="bad">Not mounted: &#60;b&#62;sandbox<\/p><button class="it"/)
  // What was not read and hides no question and no sign-in is not said.
  for (const failed of ['host', 'research', 'works'] as const)
    assert.match(
      text((await page(made((answer) => quiet(answer), { ...noAccounts, [failed]: { failed: 'no answer' } })))()),
      /^Nothing waits for you (?!.*(no answer|Something more))/,
      failed,
    )
  // Pull requests are not asked of the operator.
  assert.match(
    text(
      (
        await quietBut((answer) => {
          answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }]
        })
      )(),
    ),
    /^Nothing waits for you (?!.*(gh is|Something more))/,
  )
})

test('an answer shows its outcome and how many points were found, or whether its evidence was, and only what it has', async () => {
  const shown = async (change: object) => {
    const research = researchList()
    const { evidence: _evidence, ...asked } = research.results[0]!
    research.results = [{ ...asked, ...change }]
    const at = await page(made(undefined, { research: { result: research } }))
    at('#research')
    return text(at.press({ answer: research.results[0]!.work }) + at.byId('whole').innerHTML)
  }
  const points = { found: 0, asked: 3, missing: ['a', 'b', 'c'] }
  assert.match(await shown({ outcome: 'no change needed', points }), / shop, no change needed, 0 of 3 points found, asked at 05:00 Once, on the total\. /)
  assert.match(await shown({ outcome: 'cannot tell' }), / shop, cannot tell, asked at /)
  assert.match(await shown({ points }), / shop, 0 of 3 points found, asked at /)
  assert.match(await shown({ evidence: 'partly found' }), / shop, evidence partly found, asked at /)
  assert.match(await shown({}), / shop, asked at /)
})

test('an answer stands under the topic of its Project whose file names it, else that of the Question that is asked, else what the Host says, else under none, and with no Project the last of all', async () => {
  const { evidence: _evidence, ...answer } = researchList().results[0]!
  const one = (n: number, change: object = {}) => ({ ...answer, work: ref(n), title: `Answer ${n}`, topic: 'split', ...change })
  const results = [
    // Named by a file of its Project, whatever its title and topic are, and without a Project by any file.
    one(1, { title: 'Asked', topic: 'host' }),
    one(2, { project: undefined }),
    one(3, { title: 'Asked', topic: 'host' }),
    // A Question of the same title in another Project is not its Question.
    one(4, { title: 'Asked', project: 'library', topic: 'host' }),
    one(5, { topic: 'host' }),
    // The Schedule split has Questions with topics in their file names, and whole has none.
    one(6),
    one(7, { topic: 'whole' }),
    one(8, { topic: undefined }),
    one(9, { project: undefined, title: 'Asked' }),
    one(10, { project: undefined, topic: 'host' }),
    // Named by a file of another Project too, or by that alone.
    one(11),
    one(12, { topic: 'host' }),
  ]
  const view = {
    ...made(undefined, { research: { result: { ...researchList(), results } as never } }),
    schedules: [],
    settings: {
      entries: ['split', 'whole'].map((name) => ({ name, project: 'shop', workflow: 'research', at: 'daily' })),
      turns: [
        {
          name: 'split',
          questions: [
            { title: 'Asked', topic: 'asked' },
            { title: 'Other', topic: 'split' },
          ],
          refused: [],
          resting: 0,
        },
        { name: 'whole', questions: [{ title: 'More', topic: 'whole' }], refused: [], resting: 0 },
      ],
    },
    learning: {
      topics: [
        { project: 'shop', topic: 'named', title: 'Named', note: '', insights: [], answers: [ref(1), ref(11)] },
        { project: 'library', topic: 'far', title: 'Far', note: '', insights: [], answers: [ref(2), ref(11), ref(12)] },
      ],
      refused: [],
      more: [],
    },
  }
  const at = await page(view)
  const placed = (at: Awaited<ReturnType<typeof page>>) => {
    const under = (project: string, topic: string) => [...at(topicAt(project, topic)).matchAll(/data-answer="w-0*(\d+)"/g)].map(([, n]) => Number(n))
    return [
      under('shop', 'named'),
      under('library', 'far'),
      under('shop', 'asked'),
      under('library', 'host'),
      under('shop', 'host'),
      under('shop', 'whole'),
      under('shop', ''),
      under('', ''),
      under('', 'host'),
      under('shop', 'split'),
    ]
  }
  const places = [[1, 11], [2], [3], [4], [5, 12], [7], [6, 8], [9], [10], []]
  assert.deepEqual(placed(at), places)
  // What has no topic is the last of its Project, and what has no Project the last of all.
  assert.deepEqual(
    groups(at('#research')).map(([name, ...rows]) => [name, rows.at(-1)]),
    [
      ['library', 'Host 05:00'],
      ['shop', 'Other answers 05:00'],
      ['No project', 'Other answers 05:00'],
    ],
  )
  // One that was deleted is not read: its answers stand under the topic whose file names them, else under what the Host says.
  const deleted = await page({ ...view, settings: { entries: view.settings.entries.slice(1), turns: view.settings.turns.slice(1) } })
  assert.deepEqual(placed(deleted), [[1, 11], [2], [], [4], [3, 5, 12], [7], [8], [], [10], [6]])

  // The Host cuts the title of an answer at 200 characters. What two Questions of different topics share up to there is of neither.
  const long = (start: string, end = start) => start.padEnd(200, start.at(-1)!) + end.repeat(50)
  const asked = [
    { title: long('a'), topic: 'one' },
    { title: long('b', '1'), topic: 'one' },
    { title: long('c', '1'), topic: 'two' },
    { title: long('c', '2'), topic: 'two' },
    // These differ in the last character that the Host gives.
    { title: `${'d'.repeat(199)}1`, topic: 'one' },
    { title: `${'d'.repeat(199)}2`, topic: 'two' },
    { title: long('Ask a@example.com e'), topic: 'two' },
    { title: 'Its own', topic: 'split' },
  ]
  const others = [
    { title: long('b', '2'), topic: 'two' },
    { title: long('b', '3'), topic: 'one' },
  ]
  const given = [...asked.map(({ title }) => ({ title })), { title: long('b'), topic: 'host' }, { title: 'Of the other Project', project: 'library' }]
  const wide = {
    ...view,
    ...made(undefined, {
      research: {
        result: { ...researchList(), results: given.map((change, n) => one(n + 1, { ...change, title: change.title.slice(0, 200) })) } as never,
      },
    }),
    schedules: [],
    settings: {
      ...view.settings,
      turns: [
        { name: 'split', questions: asked, refused: [], resting: 0 },
        { name: 'whole', questions: others, refused: [], resting: 0 },
      ],
    },
    learning: { topics: [], refused: [], more: [] },
  }
  // An email that is hidden moves the end of the title and not the answer.
  for (const hidden of ['', '1']) {
    const at = await page(wide, { storage: new Map([['hide-emails', hidden]]) })
    const under = (project: string, topic: string) =>
      [...at(topicAt(project, topic)).matchAll(/data-answer="w-0*(\d+)"/g)].map(([, n]) => Number(n)).sort((a, b) => a - b)
    assert.deepEqual(
      { one: under('shop', 'one'), two: under('shop', 'two'), none: under('shop', ''), host: under('shop', 'host') },
      { one: [1, 5], two: [3, 4, 6, 7], none: [2], host: [9] },
      `emails hidden: ${hidden}`,
    )
    // A Schedule with several topics takes nothing from the topic of its name in another Project.
    assert.deepEqual([under('shop', 'split'), under('library', 'split'), under('library', '')], [[8], [10], []])
  }
})

test('the answers of a topic are the newest first, 5 and a button for the rest, with a word where one failed, was cancelled or found nothing, and those that run as one line', async () => {
  const research = researchList()
  const { evidence: _evidence, ...plainOne } = research.results[0]!
  const one = (n: number, change: object = {}) => ({ ...plainOne, topic: 'tax', work: ref(n), title: `Question ${n}`, ...change })
  research.results = [
    one(20, { status: 'running' }),
    one(21, { status: 'running' }),
    one(27, { status: 'cancelled', admittedAt: '2026-01-12T05:00:00.000Z' }),
    one(26, { points: { found: 1, asked: 2, missing: ['a'] }, admittedAt: '2026-01-13T05:00:00.000Z' }),
    one(22, { title: 'Which `format`?' }),
    one(23, { status: 'failed' }),
    one(24, { points: { found: 0, asked: 2, missing: ['a', 'b'] } }),
    one(25, { evidence: 'not found' }),
  ]
  const at = await page(made(undefined, { research: { result: research } }))
  const tax = topicAt('shop', 'tax')
  const rows = () =>
    [...at(tax).matchAll(/<button class="it an" id="answer-(w-\d+)" data-answer="\1" title="[^"]*">([\s\S]*?)<\/button>/g)].map(([, , row]) => text(row!))
  assert.match(
    text(at(tax)),
    /^Research Tax shop The report is not known\. Answers 2 still running Question 20 Question 21 Which format\? 4 h ago .* Show 1 more$/,
  )
  const five = [
    'Which format? 4 h ago',
    'Question 23 4 h ago Failed',
    'Question 24 4 h ago Found nothing',
    'Question 25 4 h ago Found nothing',
    'Question 26 2 days ago',
  ]
  assert.deepEqual(rows(), five)
  at.press({ more: 'answers shop/tax' })
  assert.deepEqual(rows(), [...five, 'Question 27 3 days ago Cancelled'])
  // Each kind is a word with a class of its own, by which only a failure has a colour.
  assert.deepEqual(
    [...at(tax).matchAll(/<span class="st (\w+)">/g)].map(([, kind]) => kind),
    ['failed', 'nothing', 'nothing', 'stalled'],
  )
  // Its conclusion is in the dialog.
  assert.doesNotMatch(at(tax), /Once, on the total/)
  const none = await page({
    ...made(undefined, { research: { result: { results: [] } } }),
    schedules: [],
    settings: { entries: [], turns: [] },
    learning: { topics: [], refused: [], more: [] },
  })
  assert.equal(text(none('#research')), 'Research What is new 0 Questions 0 to come No topic yet.')
  const failed = await page(made(undefined, { research: { failed: 'no' } }))
  // Said on the page and on that of a topic, which else would seem to have no answer.
  for (const hash of ['#research', topicAt('shop', 'shop-formats')]) assert.match(text(failed(hash)), / The answers are not known\.$/, hash)
})

test('a press on an answer reads it whole and shows it as text with its headings and lists, says while it reads, and why it could not', async () => {
  const long = 'x'.repeat(400)
  const source = [
    '# Decision: <b>keep</b>',
    'One line',
    'and the **next** `a<b`.',
    '',
    '### Findings <i>',
    '',
    '1. First',
    '   goes on',
    '   - inner <img src=x onerror="a()">',
    '2. Second',
    '',
    'After [the <i>page](https://example.com/a_(b)) and [bad](javascript:alert(1)), javascript:alert(2).',
    '> Quoted',
    '',
    'See <u> http://example.com/x?a=1&b=2, (https://example.com/y).',
    '```',
    '# <no heading>',
    '```',
    '## Limits',
    long,
    'Ask a@example.com',
  ].join('\n')
  const id = 'w-0000000000000005'
  const asked: (string | null)[] = []
  let reply: () => Promise<{ status?: number; body: object }> = async () => ({ body: { text: source } })
  const research = researchList()
  research.results[0]!.conclusion = 'Once,\u202e on the total.'
  const at = await page(made(undefined, { research: { result: research } }), {
    whole: (work) => (asked.push(work), reply()),
    storage: new Map([['hide-emails', '1']]),
  })
  at('#research')
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(asked, [], 'a read of the page reads no answer')
  at.press({ answer: id })
  const shown = () => at.byId('whole').innerHTML
  assert.match(text(shown()), /^Once, on the total\. Reading the whole answer…$/)
  await at.settle()
  assert.deepEqual(asked, [id])
  const link = (to: string) => `<a href="${to}">${to}</a>`
  assert.equal(
    shown().replace(/&#(38|40|41|34|39);/g, (_, code) => String.fromCharCode(code)),
    [
      '<h3>Decision: &#60;b&#62;keep&#60;/b&#62;</h3>',
      '<p>One line<br>and the <b>next</b> <code>a&#60;b</code>.</p>',
      '<h4>Findings &#60;i&#62;</h4>',
      '<ol><li value="1">First<br>goes on<ul><li>inner &#60;img src=x onerror="a()"&#62;</li></ul></li><li value="2">Second</li></ol>',
      `<p>After the &#60;i&#62;page (${link('https://example.com/a_(b)')}) and [bad](javascript:alert(1)), javascript:alert(2).</p>`,
      '<blockquote>Quoted</blockquote>',
      `<p>See &#60;u&#62; ${link('http://example.com/x?a=1&b=2')}, (${link('https://example.com/y')}).</p>`,
      '<pre># &#60;no heading&#62;</pre>',
      '<h4>Limits</h4>',
      `<p>${long}<br>Ask hidden</p>`,
    ].join(''),
  )
  noSkip(`<h1>Research</h1>${at.dialog().innerHTML}${shown()}`, 'answer')
  for (const [written, as] of [
    // A fence with another backtick after it is text, and a block ends only at a fence that stands alone.
    ['```a` **b** `c`\nAfter', '<p>```a` **b** `c`<br>After</p>'],
    [
      '~~~old~~~ new\n- ~~~old~~~\n- ~~~ a ~b\n- ~~~**old**~~~ `a`\n- c',
      '<p>~~~old~~~ new</p><ul><li>~~~old~~~</li><li>~~~ a ~b</li><li>~~~**old**~~~ `a`</li><li>c</li></ul>',
    ],
    ['```sh\none\n``` two\n````\nAfter', '<pre>one\n``` two</pre><p>After</p>'],
    ['``` two words\none', '<pre>two words\none</pre>'],
    // A fence on the line of a list marker opens its block there, and what follows the block is no code.
    ['- ```sh\n  one\n  ```\n- two', '<ul><li><pre>  one</pre></li><li>two</li></ul>'],
    // A line right after a block of code or a quotation in a list ends the list, unless it is set in.
    ['- a\n  ```\n  b\n  ```\nAfter', '<ul><li>a<pre>  b</pre></li></ul><p>After</p>'],
    ['- a\n  > q\nAfter', '<ul><li>a<blockquote>q</blockquote></li></ul><p>After</p>'],
    ['- a\n  ```\n  b\n  ```\n  more', '<ul><li>a<pre>  b</pre><p>more</p></li></ul>'],
    ['- a\n  > q\n  more', '<ul><li>a<blockquote>q</blockquote><p>more</p></li></ul>'],
    // A paragraph set in as far as the outer item stands there, and one that is not set in ends the lists.
    [
      '1. One\n   - inner\n\n   outer\n\n   - more\n2. Two\n\nAfter',
      '<ol><li value="1">One<ul><li>inner</li></ul><p>outer</p><ul><li>more</li></ul></li><li value="2">Two</li></ol><p>After</p>',
    ],
    // What turns the direction of writing is taken out, before an email is looked for.
    ['a\u202eb https://example.com/\u2066c\u200f a@exam\u202eple.com', `<p>ab ${link('https://example.com/c')} hidden</p>`],
  ] as const) {
    reply = async () => ({ body: { text: written } })
    at.press({ answer: id })
    await at.settle()
    assert.equal(
      shown().replace(/&#(34|39);/g, (_, code) => String.fromCharCode(code)),
      as,
    )
  }
  // A very long run of backticks that is no fence does not hold the page.
  const run = `${'`'.repeat(300_000)}a\``
  reply = async () => ({ body: { text: run } })
  const began = performance.now()
  at.press({ answer: id })
  await at.settle()
  assert.equal(plain(shown()), `<p>${run}</p>`)
  assert.ok(performance.now() - began < 2_000, `it took ${Math.round(performance.now() - began)} ms`)
  // A line without a space wraps, and code does.
  assert.match(STYLE, /dialog\{overflow-wrap:anywhere;/)
  assert.match(STYLE, /\.whole pre\{[^}]*white-space:pre-wrap/)

  reply = async () => ({ body: { failed: 'the text was <removed>' } })
  at.press({ answer: id })
  await at.settle()
  assert.match(text(shown()), /^Once, on the total\. The whole answer could not be read: the text was <removed>\. Try again$/)
  assert.ok(!shown().includes('<removed>'))
  reply = async () => ({ body: { reason: 'no Worker <x>' } })
  at.press({ reanswer: id })
  assert.match(text(shown()), /Reading the whole answer…$/)
  await at.settle()
  assert.match(text(shown()), /^no Worker <x> It has no text\.$/)
  for (const [answer, says] of [
    [async () => ({ status: 404, body: {} }), /could not be read: the dashboard no longer lists this answer\. Try again$/],
    [async () => ({ status: 500, body: {} }), /could not be read: the dashboard answered 500\. Try again$/],
    [async () => ({ body: { failed: 'unknown operation research.show', missing: true } }), /could not be read: unknown operation research\.show\. Try again$/],
  ] as const) {
    reply = answer
    at.press({ answer: id })
    await at.settle()
    assert.match(text(shown()), says)
  }
  // One that comes after another dialog was opened is not shown there.
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  reply = async () => (await held, { body: { text: 'late' } })
  at.press({ answer: id })
  at.press({ acc: 'claude-code/1' })
  release()
  await at.settle()
  assert.doesNotMatch(at.dialog().innerHTML + shown(), /late/)
})

test('a topic says of each Schedule that asks its Questions what troubles it and what is not known, and of each Question when it comes or why it does not', async () => {
  const HOUR = '2026-01-15T11:00:00.000Z'
  const schedules = [
    { name: 'held', reason: '<b>no calendar</b>' },
    { name: 'fine', nextAt: HOUR },
  ]
  // Without the settings of the Host home its Questions are not known.
  const bare = await page(made(undefined, { host: { result: { ...hostStatus(), schedules } } }))
  assert.deepEqual(groups(bare('#research')).at(-1), ['No project', 'Fine', 'Held In trouble'])
  assert.equal(
    text(bare(topicAt('', 'held'))),
    'Research Held No project The report is not known. Questions <b>no calendar</b> Next time not known Its questions are not known.',
  )
  assert.doesNotMatch(bare(topicAt('', 'held')), /<b>/)
  const view = scheduled()
  view.results = []
  view.schedules = [
    { name: 'often', title: 'Beta', nextAt: '2026-01-15T08:50:00.000Z', troubles: ['late'], last: 'running' },
    { name: 'five', nextAt: '2026-01-15T08:55:00.000Z', troubles: [] },
  ] as never
  Object.assign(view.settings, {
    turns: [
      {
        name: 'often',
        nextAt: HOUR,
        questions: [
          { title: '<i>Gamma', topic: 'tax', at: HOUR },
          { title: 'Alpha', topic: 'often', at: '2026-01-15T13:00:00.000Z' },
          { file: 'tax--big.yml', topic: 'tax', why: 'is over 1 MiB', at: '2026-01-16T13:00:00.000Z' },
          { title: 'Delta', topic: 'tax', why: 'the Host <i>refuses it' },
        ],
        more: 5,
        refused: [{ file: 'tax--c<i>.yml', topic: 'tax', why: 'is not a YAML map' }],
        resting: 2,
      },
      { name: 'five', questions: [{ title: 'Late', topic: 'five' }], refused: [], resting: 0 },
      { name: 'morning', questions: [{ title: 'Only', topic: 'tax', at: '2026-01-16T08:00:00.000Z' }], refused: [], resting: 1 },
      { name: 'odd', failed: 'no <i>directory' },
    ],
  })
  const at = await page(view)
  assert.equal(
    text(at(topicAt('shop', 'tax'))),
    'Research Tax shop The report is not known. Questions often: late often: Asking now often: 5 more questions not read. ' +
      '<i>Gamma 11:00 tax--big.yml is over 1 MiB about Fri 13:00 Delta the Host <i>refuses it tax--c<i>.yml is not asked: is not a YAML map',
  )
  assert.doesNotMatch(at(topicAt('shop', 'tax')), /<i>/)
  assert.match(text(at(topicAt('shop', 'often'))), / 5 more questions not read\. Alpha about 13:00$/)
  // A time that has passed is no next one, also before the next read.
  at.passTo('2026-01-15T12:00:00.000Z')
  assert.match(text(at(topicAt('shop', 'tax'))), / tax--big\.yml is over 1 MiB about Fri 13:00 <i>Gamma Delta /)
  assert.ok(groups(at('#research')).flat().includes('Tax In trouble'))
  at.passTo(AT)
  assert.equal(text(at(topicAt('shop', 'five'))), 'Research Five shop The report is not known. Questions Was due at 08:55 Late')
  // One the Host has not read yet gives no times, and one whose Questions could not be read has the topic of its name.
  assert.equal(text(at(topicAt('library', 'tax'))), 'Research Tax library The report is not known. Questions Not read by the Host yet Only')
  assert.equal(
    text(at(topicAt('library', 'odd'))),
    'Research Odd library The report is not known. Questions Not read by the Host yet The questions are not shown: no <i>directory.',
  )
  // With two Schedules in one topic each line has the name of its own.
  view.settings.entries[2]!.project = 'shop'
  at.press({ now: '1' })
  await at.settle()
  assert.match(
    text(at(topicAt('shop', 'tax'))),
    /^Research Tax shop The report is not known\. Questions often: late .* morning: Not read by the Host yet <i>Gamma 11:00 .* Only tax--c/,
  )
  // How a Schedule repeats and how many of its Questions rest is not said.
  assert.doesNotMatch(text(at('#research') + at(topicAt('shop', 'tax'))), /[Ee]very|Daily/)
  for (const hash of ['#research', ...['tax', 'often', 'five'].map((topic) => topicAt('shop', topic))])
    assert.doesNotMatch(text(at(hash)), /\d (questions? )?resting/)
  // Of the one whose last question failed its topic says that it did, and of no other.
  view.schedules = [
    { name: 'five', nextAt: '2026-01-15T12:00:00.000Z', troubles: [] },
    { name: 'often', nextAt: '2026-01-15T08:55:00.000Z', troubles: [], last: 'failed' },
  ] as never
  const failed = await page(view)
  assert.match(text(failed(topicAt('shop', 'often'))), /often: The last question failed /)
  assert.doesNotMatch(text(failed(topicAt('shop', 'five'))), /question failed/)
  // A Schedule without a file of a Question says when it is due.
  Object.assign(view.settings, { turns: [{ name: 'five', questions: [], refused: [], resting: 0 }] })
  assert.match(text((await page(view))(topicAt('shop', 'five'))), /Questions No question yet\. Next at 12:00$/)
  // The topic with the nearest question stands first. One has no next time where the Host refuses the Question that comes first, and
  // its row says so where its Questions could not be read, also beside another Schedule of it, whose question may not be the next one.
  const alpha = { project: 'shop', topic: 'alpha', title: 'Alpha', note: '', insights: [], answers: [] }
  const rows = async (...turns: object[]) => {
    Object.assign(view.settings, { turns })
    return groups((await page({ ...view, learning: { topics: [alpha], refused: [], more: [] } }))('#research'))
      .flat()
      .filter((row) => /^(Alpha|Five)/.test(row))
  }
  const five = (...questions: object[]) => ({ name: 'five', questions, refused: [], resting: 0 })
  const stuck = { title: 'Stuck', topic: 'five', why: 'the Host refuses it' }
  const failing = { name: 'five', failed: 'no directory' }
  const often = { name: 'often', questions: [{ title: 'Known', topic: 'five', at: '2026-01-15T11:30:00.000Z' }], refused: [], resting: 0 }
  assert.deepEqual(await rows(five({ title: 'Free', topic: 'five' })), ['Five', 'Alpha'])
  assert.deepEqual(await rows(five(stuck, { title: 'After it', topic: 'five' })), ['Alpha', 'Five'])
  assert.deepEqual(await rows(failing), ['Alpha', 'Five questions not read'])
  assert.deepEqual(await rows(often, failing), ['Five questions not read In trouble', 'Alpha'])
})

const LEARNED = (n: number, since: string, more: object = {}) => ({
  learned: `Lesson ${n}`,
  why: `Reason ${n}`,
  do: null as string | null,
  source: `https://example.com/${n}`,
  since,
  ...more,
})
const learning = (note = '') => ({
  topics: [
    {
      project: 'shop',
      topic: 'retries',
      title: 'Retries <i>',
      updated: '2026-01-14T07:30:00Z',
      note,
      insights: [LEARNED(1, '2026-01-02'), LEARNED(2, '2026-01-14', { learned: 'Use <i> `twice`', do: 'Set <i> one' }), LEARNED(3, '2025-12-30')],
      // The one of `researchList`.
      answers: ['w-0000000000000005'],
    },
    {
      project: 'library',
      topic: 'tax',
      title: 'Tax',
      updated: '2026-01-11T07:30:00Z',
      note: 'Other note',
      insights: [LEARNED(4, '2026-01-10'), LEARNED(5, '2026-01-12'), LEARNED(6, '2026-01-01')],
      answers: [] as string[],
    },
  ],
  refused: [{ project: 'library', file: 'bad<i>.yml', why: 'is not a YAML map' }],
  more: [] as { project: string; count: number }[],
})

/** The days of what was learned: the heading of each, and the HTML that stands under it. */
const daysOf = (html: string) =>
  [...html.matchAll(/<section><h\d class="hh">([^<]*)<\/h\d><div>((?:<(?:a|button) [^]*?)?)<\/div><\/section>/g)].map(([, day, those]) => [day, those])

test('What is new lists every insight as a sentence with its topic, those of one day under one heading with that day, the newest first, and a press opens the topic: in the middle on a computer, on a page of its own on a phone', async () => {
  const held = learning('# Why it <b>matters')
  // Two of one day, of two topics.
  held.topics[1]!.insights[0]!.since = '2026-01-02'
  const at = await page({ ...scheduled(), learning: held })
  const rows = (html: string) =>
    daysOf(html).map(([day, those]) => [
      day,
      [...those!.matchAll(/<a class="it an full nw" id="([^"]*)" href="([^"]*)">([\s\S]*?)<\/a>/g)].map(([, id, to, row]) => [id, plain(to!), text(row!)]),
    ])
  // Every row of an insight, wherever it stands: one outside the days, or a second one, is seen here.
  const every = (html: string) =>
    [...html.matchAll(/<(a|button) [^>]*id="(insight-[^"]*)"(?: href="([^"]*)")?[^>]*>([\s\S]*?)<\/\1>/g)].map(([, , id, to = '', row]) => [
      id,
      plain(to),
      text(row!),
    ])
  const retries = topicAt('shop', 'retries')
  const tax = topicAt('library', 'tax')
  const all: [string, string[][]][] = [
    ['14 Jan', [['insight-shop/retries/1', retries, 'Use <i> twice Retries <i>']]],
    ['12 Jan', [['insight-library/tax/1', tax, 'Lesson 5 Tax']]],
    [
      '2 Jan',
      [
        ['insight-shop/retries/0', retries, 'Lesson 1 Retries <i>'],
        ['insight-library/tax/0', tax, 'Lesson 4 Tax'],
      ],
    ],
    ['1 Jan', [['insight-library/tax/2', tax, 'Lesson 6 Tax']]],
    ['30 Dec 2025', [['insight-shop/retries/2', retries, 'Lesson 3 Retries <i>']]],
  ]
  const each = all.flatMap(([, those]) => those)
  const dated = (level: number) => all.map(([day]) => `${level} ${day}`)
  // On a phone it is the first row of the list, with the number of its insights, and none of them stands there.
  const list = at('#research')
  assert.match(text(list), /^Research What is new 6 Questions library Tax 11 Jan /)
  assert.match(list, /<a class="it one" id="new" href="#research\?new"><span>/)
  assert.deepEqual(every(list), [])
  // Back from it is to its row, and back from a topic opened there to the insight that was pressed.
  const did: string[] = []
  for (const id of ['new', 'insight-library/tax/1']) Object.assign(at.byId(id), { focus: () => did.push(id) })
  const shown = () => at.byId('view').innerHTML
  at.go('#research')
  at.go('#research?new')
  assert.match(shown(), /^<p class="back"><a href="#research">/)
  assert.deepEqual([headings(shown()), rows(shown()), every(shown())], [['1 What is new', ...dated(2)], all, each])
  assert.doesNotMatch(shown(), /<i>|<i class="dot/)
  const followed = { id: 'insight-library/tax/1', tagName: 'A', getAttribute: () => tax }
  at.emit('click', { closest: (selector: string) => (selector === 'a' ? followed : null) })
  at.go(tax)
  assert.equal(headings(shown())[0], '1 Tax')
  at.history.back()
  assert.deepEqual([at.location.hash, headings(shown())[0], did.splice(0)], ['#research?new', '1 What is new', ['insight-library/tax/1']])
  at.history.back()
  assert.deepEqual([at.location.hash, headings(shown())[0], did.splice(0)], ['#research', '1 Research', ['new']])
  // On a computer it stands in the middle until a topic is chosen.
  at.turn(false)
  const pane = paneOf(at('#research'))
  assert.deepEqual([headings(pane), rows(pane), every(pane)], [['2 What is new', ...dated(3)], all, each])
  assert.match(at('#research'), /<a class="it one" id="new" href="#research" aria-current="true"><span><span class="t">What is new<\/span><span class="d">6</)
  assert.doesNotMatch(paneOf(at(tax)), /What is new|class="[^"]* nw"/)
  // A long title of a Topic is cut.
  assert.match(pane, /<span class="d">Tax<\/span>/)
  // A file left out, and those past the limit, are said in their Project, also in one that has nothing else, and one of none before all.
  const view = { ...scheduled({ entries: [] }), schedules: [], results: [], learning: learning() }
  Object.assign(view.learning, {
    refused: [
      { project: 'attic', file: 'bad<i>.yml', why: 'is not a YAML map' },
      { project: '', file: 'projects', why: 'could not be read (EACCES)' },
    ],
    more: [
      { project: 'shop', count: 2 },
      { project: 'library', count: 1 },
    ],
  })
  assert.match(
    text((await page(view))('#research')),
    / What is new 6 Questions 0 to come projects is left out: could not be read \(EACCES\) attic attic\/bad<i>\.yml is left out: is not a YAML map library Tax 11 Jan 1 file of library\/learning is not read\. shop Retries <i> 2 files of shop\/learning are not read\.$/,
  )
  // A page that reads no file of the Host home does not say that nothing was learned, and gives no number.
  const unread = await page(made())
  assert.match(text(unread('#research')), /^Research What is new Questions shop /)
  assert.match(text(unread('#research?new')), /What is new What was learned is not known: this page does not read it\.$/)
  const none = await page({ ...made(), learning: { topics: [], refused: [], more: [] } })
  assert.match(text(none('#research?new')), /What is new Nothing was learned yet\.$/)
  // Nor does one of which files were left out or not read: it says why, on a phone too, and what it knows beside that.
  const bad = { project: 'shop', file: 'retries.yml', why: 'title is no <b>text' }
  for (const phone of [false, true]) {
    const says = async (given: object, project?: string) => {
      const one = await page({ ...scheduled(), learning: { topics: [], refused: [], more: [], ...given } })
      one.turn(phone)
      one.go(phone ? '#research?new' : '#research')
      if (project) one.press({ project })
      // Its row says a number only where it is known: with nothing to show, that every file was read.
      const row = text(/<a class="it one" id="new"[\s\S]*?<\/a>/.exec(phone ? one('#research') : one.byId('view').innerHTML)![0])
      const unread = project !== 'library' && ('refused' in given || 'more' in given)
      assert.equal(row, `What is new${'topics' in given ? ' 6' : unread ? '' : ' 0'}`)
      if (phone) one.go('#research?new')
      const html = one.byId('view').innerHTML
      return text(phone ? html : paneOf(html)).replace(/^Research /, '')
    }
    const unknown = 'What is new What was learned is not known.'
    assert.equal(await says({}), 'What is new Nothing was learned yet.')
    assert.equal(await says({ refused: [bad] }), `${unknown} shop/retries.yml is left out: title is no <b>text`)
    assert.equal(await says({ more: [{ project: 'shop', count: 2 }] }), `${unknown} 2 files of shop/learning are not read.`)
    const every = { project: '', file: 'projects', why: 'could not be read (EACCES)' }
    assert.equal(await says({ refused: [every] }, 'shop'), `${unknown} projects is left out: could not be read (EACCES)`)
    assert.match(
      await says({ ...learning(), refused: [bad] }),
      /^What is new 14 Jan Use <i> twice .* Lesson 3 .* What else was learned is not known\. shop\/retries\.yml is left out: title is no <b>text$/,
    )
    // Of a Project that is shown alone, the files of another say nothing.
    assert.equal(await says({ refused: [bad], more: [{ project: 'shop', count: 2 }] }, 'library'), 'What is new Nothing was learned yet.')
  }
})

test('Research has a heading for each Project by name and a row for each topic, those with a question to come first, then by the newest answer or insight, each with the time of its report or else of its newest answer, an hour for today, and six before a button', async () => {
  const day = (n: number) => `2026-01-${n}T09:00:00.000Z`
  const research = researchList()
  const first = research.results[0]!
  research.results = [
    { ...first, work: ref(1), topic: 'old', admittedAt: day(10) },
    { ...first, work: ref(2), topic: 'new', admittedAt: day(13) },
    { ...first, work: ref(3), topic: 'retries', admittedAt: day(11) },
    // One that still runs is no answer yet.
    { ...first, work: ref(4), topic: 'my-shop-runs', project: 'My Shop', status: 'running' },
    { ...first, work: ref(6), topic: 'my-shop-runs', project: 'My Shop', admittedAt: '2026-01-15T07:05:00.000Z' },
    // The report of this topic is older than its answer.
    { ...first, work: ref(7), topic: 'tax', project: 'library', admittedAt: day(14) },
  ]
  const names = ['often', 'five']
  const view = {
    ...scheduled({ entries: names.map((name) => ({ name, project: 'shop', workflow: 'research', at: 'daily' })) }),
    results: made(undefined, { research: { result: research } }).results,
    schedules: names.map((name) => ({ name, nextAt: AT, troubles: [] })),
    learning: learning(),
  }
  Object.assign(view.settings, {
    turns: [
      {
        name: 'often',
        questions: [
          { title: 'a', topic: 'soon', at: '2026-01-15T12:00:00.000Z' },
          { title: 'b', topic: 'later', at: '2026-01-16T12:00:00.000Z' },
          { title: 'c', topic: 'soon', at: '2026-01-17T12:00:00.000Z' },
        ],
        refused: [],
        resting: 0,
      },
      { name: 'five', questions: [{ title: 'd', topic: 'five', at: '2026-01-15T13:00:00.000Z' }], refused: [], resting: 0 },
    ],
  })
  const at = await page(view)
  const shop = ['Soon', 'Five', 'Later', 'Retries <i> 11 Jan', 'New 13 Jan', 'Old 10 Jan']
  const all = [
    ['library', 'Tax 11 Jan'],
    ['My Shop', 'Runs 07:05'],
    ['shop', ...shop],
  ]
  for (const width of [800, 1280]) {
    at.turn(false, width)
    assert.deepEqual(groups(at('#research')), all)
    assert.doesNotMatch(at('#research'), /data-more="topics/)
  }
  // A report of today has its hour.
  view.learning.topics[1]!.updated = '2026-01-15T08:20:00+01:00'
  all[0] = ['library', 'Tax 07:20']
  // A seventh waits for the button, or for its own address.
  view.learning.topics.push({ project: 'shop', topic: 'bare', title: 'Bare', note: '', insights: [], answers: [] } as never)
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(groups(at('#research')), all)
  assert.match(text(at('#research')), / Old 10 Jan Show 1 more /)
  at.press({ more: 'topics shop' })
  assert.deepEqual(groups(at('#research')).at(-1), ['shop', ...shop, 'Bare'])
  const seventh = await page(view, { hash: topicAt('shop', 'bare') })
  assert.equal(text(seventh.byId('view').innerHTML), 'Research Bare shop No report yet.')
  seventh.turn(false)
  assert.match(seventh.byId('view').innerHTML, /href="#research\?topic=shop\/bare" title="Bare" aria-current="true"/)
  // On a phone the way back from it is to its row too.
  const back = await page(view, { hash: topicAt('shop', 'bare') })
  back.go('#research')
  assert.deepEqual(groups(back.byId('view').innerHTML).at(-1), ['shop', ...shop, 'Bare'])
  // One with a Schedule in trouble does not wait for the button.
  view.settings.entries.push({ name: 'zero', project: 'shop', workflow: 'research', at: 'daily' })
  view.schedules.push({ name: 'zero', troubles: ['late'] } as never)
  const troubled = await page(view)
  assert.deepEqual(groups(troubled('#research')).at(-1), ['shop', ...shop, 'Zero In trouble'])
  assert.match(text(troubled('#research')), / Zero In trouble Show 1 more$/)
})

/** The report of the topic `retries` of the Project shop in a window of this width, with this note. */
const reported = async (note: string, width = 1440, change: (view: any) => void = () => {}) => {
  const view = { ...scheduled(), learning: learning(note) }
  Object.assign(view.settings, {
    turns: [{ name: 'often', questions: [{ title: 'Which?', topic: 'retries', at: '2026-01-15T11:00:00.000Z' }], refused: [], resting: 0 }],
  })
  change(view)
  const hash = topicAt('shop', 'retries')
  const at = await page(view, { hash })
  at.turn(false, width)
  return { at, view, hash, shown: () => at.byId('view').innerHTML }
}
const articleOf = (html: string) => /<article class="whole report">([\s\S]*)<\/article>/.exec(html)![1]!
/** The HTML with the signs that `e` writes as numbers, but for those of a tag. */
const signs = (html: string) => html.replace(/&#(38|40|41|34|39);/g, (_, code) => String.fromCharCode(Number(code)))
/** What a report holds after its line with the times and the minutes, up to its sources. */
const bodyOf = (html: string) =>
  signs(articleOf(html))
    .replace(/^[\s\S]*? min to read<\/p>/, '')
    .replace(/<(section id="sources"|div class="beh")[\s\S]*$/, '')
/** The mark of a footnote, by its number and its place among the marks of that number. */
const cite = (nth: number, place = 1) =>
  `<button class="c" id="cite-${nth}-${place}" data-foot="${nth}-${place}" aria-haspopup="dialog" aria-expanded="false" aria-label="Source ${nth}">${nth}</button>`
const kept = (held: string) => `<span class="keep">${held}</span>`
const NOTE = [
  '> [!summary] Conclusion',
  '> Wait **twice**[^1].',
  '',
  '## What was tried',
  '',
  '1. Once[^b]',
  '2. Twice',
  '   - and longer',
  '',
  '### The numbers[^1]',
  '',
  '| Way | Time | Cost | Who | Where |',
  '|---|---|---|---|---|',
  '| once | 1 s[^b] | 2 | a shop | here |',
  '',
  'See [the page](https://www.example.com/a).',
  '',
  '#### Small',
  '',
  '## All',
  '',
  '### Limits',
  '',
  'Few.',
  '',
  '[^1]: [Tries \\[2\\] <i>](https://www.example.com/tries?a=1), mở ngày 2026-01-10',
  '[^b]: A talk, see [notes](https://example.org/n)',
].join('\n')

test('a topic opens as its report: a line with its times and the minutes, a box with the callout or what stands under the first heading, then a section for each heading with what stands under it, its lists, links and tables, each in a frame', async () => {
  const { at, hash, shown } = await reported(NOTE)
  assert.match(text(articleOf(shown())), /^Retries <i> Updated 07:30, 14 Jan · 1 min to read Conclusion Wait twice 1 \. What was tried /)
  assert.equal(
    bodyOf(shown()),
    [
      `<div class="top0"><p class="name">Conclusion</p><p>Wait <b>twice</b>${kept(`${cite(1)}.`)}</p></div>`,
      '<section><h3 id="head-1" class="s2" tabindex="-1">What was tried</h3>',
      `<div><ol><li value="1">${kept(`Once${cite(2)}`)}</li><li value="2">Twice<ul><li>and longer</li></ul></li></ol></div></section>`,
      `<section><h4 id="head-2" class="s3" tabindex="-1">The ${kept(`numbers${cite(1, 2)}`)}</h4>`,
      '<div><div class="tb" id="grid-1-shop/retries" role="region" aria-label="Table 1" tabindex="0"><table><thead><tr><th>Way</th><th>Time</th><th>Cost</th><th>Who</th><th>Where</th></tr></thead>',
      `<tbody><tr><td>once</td><td>1 ${kept(`s${cite(2, 2)}`)}</td><td>2</td><td>a shop</td><td>here</td></tr></tbody></table></div>`,
      '<p>See <a href="https://www.example.com/a">the page</a> (example.com).</p>',
      '<h5 class="s4">Small</h5></div></section>',
      // One with nothing under it takes the row alone.
      '<section><h3 id="head-3" class="s2" tabindex="-1">All</h3></section>',
      '<section><h4 id="head-4" class="s3" tabindex="-1">Limits</h4><div><p>Few.</p></div></section>',
    ].join(''),
  )
  noSkip(shown(), 'report')
  at.turn(true)
  noSkip(shown(), 'report on a phone')
  assert.match(text(at(hash)), /^Research Retries <i> shop Updated 07:30, 14 Jan · 1 min to read Conclusion /)
  // A heading stands above its text at every width: neither a query of the pane nor a grid puts it beside, and no border parts two sections.
  assert.doesNotMatch(STYLE, /@container report|\.report>section>|\.behind>section\{/)
  for (const one of [
    '.whole.report',
    '.whole.report>section',
    '.behind',
    '.behind>section',
    '.whole.report .top0',
    '.whole .src li',
    '.behind .t',
    '.behind>section>.hh',
  ])
    assert.doesNotMatch(declared(one), /max-width|border(?!-radius)|grid-template-columns:(?!30px)|position/, one)
  // A line across before a heading is not drawn there: the heading parts the two.
  assert.match(
    bodyOf((await reported('> [!a]\n> B\n\n---\n## C\nD\n\n---\nd\n\n---\n## E\nF\n\n---')).shown()),
    /B<\/p><\/div><section><h3.*<p>D<\/p><hr><p>d<\/p><\/div><\/section><section>.*<hr><\/div>/,
  )
  // Each heading of what stands behind a report is in a section of its own, right in the column, with what it heads in one element below it.
  for (const [note, part, sections] of [
    ['', '', 6],
    [NOTE, '&part=questions', 1],
    [NOTE, '&part=answers', 1],
    [NOTE, '&part=learned', 4],
  ] as const) {
    const one = await reported(note)
    one.at.go(hash + part)
    const [, middle] = /<div class="behind">([^]*?)<\/div>(?=<\/div><div class="lane"|<\/div><\/div>$)/.exec(one.shown())!
    let depth = 0
    const direct = [...middle!.matchAll(/<(\/?)(section|div)\b[^>]*>(?=(<h\d class="hh">)?)/g)].filter(([, shut, name]) => {
      const top = !shut && !depth
      depth += shut ? -1 : 1
      return top && name === 'section'
    })
    assert.equal(depth, 0)
    assert.equal(direct.length, sections, part)
    assert.ok(
      direct.every((x) => x[3]),
      part,
    )
    assert.equal(occurrences('class="hh"', middle!), sections, part)
  }
  // The text uses the whole width of its column: no rule for a report or an answer limits it.
  assert.deepEqual(
    [...STYLE.matchAll(/([^{}]*\.(?:whole|report|behind|lane|pane)\b[^{}]*)\{[^}]*max-width:([^;}]*)/g)].map(([, heads, width]) => [heads, width]),
    [],
  )
  assert.match(declared('.whole.report .tb'), /overflow:auto/)
  assert.match(declared('.whole.report .top0'), /background:var\(--side\)/)
  // A note that begins with a heading has what stands under it in the box, also below headings with nothing under them, and without a line across at its end.
  const boxed = async (note: string) =>
    /^(.*?)<div class="top0">(.*?)<\/div>(.*)$/s
      .exec(bodyOf((await reported(note)).shown()))
      ?.slice(1)
      .map(text)
  assert.deepEqual(await boxed('## Short answer\n\nTwice.\n\n- so\n\n---\n\n## Why\n\nWords'), ['', 'Short answer Twice. so', 'Why Words'])
  assert.match((await reported('## Short\nTwice.\n\n---\n\n## Why')).shown(), /<p>Twice\.<\/p><\/div>/)
  assert.deepEqual(await boxed('# All\n## Short\nTwice.\n### Why'), ['All', 'Short Twice.', 'Why'])
  assert.deepEqual(await boxed('# All\n> [!tip]-\n> Twice.\n\nWords'), ['All', 'Tip Twice.', 'Words'])
  assert.deepEqual(await boxed('Twice.\n```\n# code\n```\n## Why'), ['', 'Twice. # code', 'Why'])
  // Words without a heading are no box, nor is a note of headings, a line across or a footnote alone.
  for (const note of ['Only words', '## One\n## Two', '---\n\n## One', '[^1]: x']) assert.equal(await boxed(note), undefined, note)
  // One minute for 220 words, without the marks and the sources.
  for (const [words, minutes] of [
    [1, 1],
    [329, 1],
    [331, 2],
    [1320, 6],
  ] as const) {
    const read = text((await reported(`${'word '.repeat(words)}[^1] -\n[^1]: ${'x '.repeat(500)}`)).shown())
    assert.ok(read.includes(` · ${minutes} min to read`), `${words}`)
  }
})

test('a report says when it was written, when new results were last looked at where that was later, and when they are next where that is to come, each with day and hour', async () => {
  const updated = '2026-01-14T07:30:00Z'
  const [written, checked, coming] = ['Updated 07:30, 14 Jan', 'Checked 08:00, 15 Jan', 'Next check 08:00, 16 Jan']
  for (const [times, says] of [
    [{}, [written]],
    [{ looked: '2026-01-15T08:00:00Z', next: '2026-01-16T08:00:00Z' }, [written, checked, coming]],
    [{ looked: '2026-01-15T08:00:00Z' }, [written, checked]],
    [{ next: '2026-01-16T08:00:00Z' }, [written, coming]],
    // The same moment, and one before it that reads as later, or after it that reads as earlier.
    ...['2026-01-14T07:30Z', '2026-01-14T07:30:00.000Z', '2026-01-14T09:30:00+02:00', '2026-01-14T08:00:00+01:00'].map(
      (looked) => [{ looked }, [written]] as const,
    ),
    [{ looked: '2026-01-15T03:00:00-05:00' }, [written, checked]],
    [{ looked: '2026-01-14T02:31-05:00' }, [written, 'Checked 07:31, 14 Jan']],
    // Now, before now though it reads as later, and after now though it reads as earlier.
    ...[AT, '2026-01-15T10:59:00+02:00'].map((next) => [{ next }, [written]] as const),
    [{ next: '2026-01-15T04:01-05:00' }, [written, 'Next check 09:01, 15 Jan']],
    [{ updated: '2025-12-31T23:30:00-01:00', looked: '2025-12-31T23:59:00Z' }, ['Updated 00:30, 1 Jan']],
  ] as [object, string[]][]) {
    const { shown } = await reported('Words', 1440, (view) => Object.assign(view.learning.topics[0], { updated }, times))
    assert.equal(text(articleOf(shown())).split(' min to read')[0], `Retries <i> ${[...says, '1'].join(' · ')}`, JSON.stringify(times))
  }
})

test('the contents of a report are its headings of the levels 2 and 3, beside it from 1320 px on and else folded under the box; a press leads to a heading, and the one being read is marked', async () => {
  const { at, hash, shown } = await reported(NOTE, 1320)
  const entries = (html: string) =>
    [...html.matchAll(/<button( class="deep")? id="to-(\d)" data-head="\2">([^<]*)<\/button>/g)].map(([, deep, n, name]) => [n, name, !!deep])
  const all = [
    ['1', 'What was tried', false],
    ['2', 'The numbers', true],
    ['3', 'All', false],
    ['4', 'Limits', true],
  ]
  const right = () => shown().split('id="lane-contents-shop/retries"')[1]
  assert.deepEqual(entries(right()!), all)
  assert.deepEqual(entries(articleOf(shown())), [])
  assert.match(shown(), /<div class="cols res broad">/)
  assert.match(declared('.cols.broad'), /grid-template-columns:minmax\(260px,320px\) minmax\(0,1fr\) 260px/)
  // What scrolls, and where each heading stands in it.
  const tops: Record<number, number> = { 1: 300, 2: 700, 3: 1200, 4: 1300 }
  const pane: any = Object.assign(at.byId('lane-topic-shop/retries'), { scrollTop: 0, getBoundingClientRect: () => ({ top: 70 }) })
  const did: string[] = []
  for (const n of [1, 2, 3, 4])
    Object.assign(at.byId(`head-${n}`), {
      getBoundingClientRect: () => ({ top: 70 + tops[n]! - pane.scrollTop }),
      // The last ones cannot reach the top.
      scrollIntoView: () => void (pane.scrollTop = Math.min(tops[n]! - 26, 900)),
      focus: () => did.push(`head-${n}`),
    })
  const marked = () => [1, 2, 3, 4].filter((n) => (at.byId(`to-${n}`) as any).ariaCurrent === 'true')
  const scroll = (to: number) => {
    pane.scrollTop = to
    at.emit('scroll', {})
    return marked()
  }
  assert.deepEqual([scroll(0), scroll(290), scroll(690), scroll(1000), scroll(1190), scroll(1290)], [[], [1], [2], [2], [3], [4]])
  at.press({ head: '2' })
  assert.deepEqual([pane.scrollTop, did.splice(0), marked()], [674, ['head-2'], [2]])
  at.press({ head: '3' })
  at.emit('scroll', {})
  assert.deepEqual([pane.scrollTop, did.splice(0), marked()], [900, ['head-3'], [3]])
  assert.deepEqual(scroll(899), [2])
  // From a part behind the report a press leads back to the heading.
  at.go(`${hash}&part=answers`)
  assert.deepEqual(entries(right()!), all)
  at.press({ head: '1' })
  assert.equal(at.location.hash, hash)
  at.emit('hashchange', {})
  assert.deepEqual(did.splice(0), ['head-1'])
  // Narrower, and on a phone, they are folded under the box, and marked there too.
  for (const [phone, width] of [
    [false, 1319],
    [true, 402],
  ] as const) {
    at.turn(phone, width)
    assert.equal(right(), undefined)
    const [, fold] =
      /<\/div><nav class="toc" aria-label="Contents"><details data-note="contents shop\/retries"><summary>Contents<\/summary>(.*?)<\/details><\/nav><section><h/.exec(
        shown(),
      )!
    assert.deepEqual(entries(fold!), all)
    at.press({ head: '2' })
    assert.deepEqual([did.splice(0), marked()], [['head-2'], [2]])
  }
  // A box under a heading is the first that is read. Without a heading there are no contents, and what stands behind is at the end.
  const headed = await reported('## Short\nTwice.\n## Why')
  assert.equal((headed.at.byId('to-1') as any).ariaCurrent, 'true')
  const bare = await reported('Only words')
  assert.doesNotMatch(bare.shown(), /Contents|<section><h/)
  assert.match(articleOf(bare.shown()), /<div class="beh"/)
})

test('a mark of a footnote shows its source to a resting pointer and to a press, with all sources and the way back, and Escape or a press elsewhere closes it with the focus on the mark', async () => {
  const { at, shown } = await reported(NOTE, 1440, (view) => (view.learning.topics[1].note = 'Other[^1]\n[^1]: other'))
  const pop = at.byId('pop') as any
  const did: string[] = []
  for (const id of ['cite-1-1', 'cite-1-2', 'cite-2-1', 'cite-2-2', 'source-1', 'source-2', 'pop']) Object.assign(at.byId(id), { focus: () => did.push(id) })
  /** What a press or the pointer meets: a mark, the source that is shown, or a line of the text. */
  const on = (foot?: string, inside = false) => ({
    closest: (selector: string) =>
      foot && (selector === 'button' || selector === '[data-foot]') ? { id: `cite-${foot}`, dataset: { foot } } : inside && selector === '#pop' ? pop : null,
  })
  const state = () => [pop.hidden ? 'closed' : text(pop.innerHTML), did.splice(0)]
  const leave = () => at.emit('keydown', {}, { key: 'Escape' })
  const tries = 'Tries [2] <i> example.com, opened 10 Jan Open source All sources'
  const talk = 'A talk, see notes (example.org) All sources'
  // Before a full stop, in a heading, in a line of a list and in a cell.
  for (const [foot, says] of [
    ['1-1', tries],
    ['1-2', tries],
    ['2-1', talk],
    ['2-2', talk],
  ] as const) {
    at.emit('click', on(foot))
    assert.deepEqual(state(), [says, ['pop']])
    assert.equal((at.byId(`cite-${foot}`) as any).ariaExpanded, 'true')
    at.emit('click', on(undefined, true))
    assert.deepEqual(state(), [says, []])
    leave()
    assert.deepEqual(state(), ['closed', [`cite-${foot}`]])
    assert.equal((at.byId(`cite-${foot}`) as any).ariaExpanded, 'false')
    at.emit('click', on(foot))
    at.emit('click', on())
    assert.deepEqual(state(), ['closed', ['pop', `cite-${foot}`]])
  }
  at.emit('click', on('1-1'))
  assert.match(signs(pop.innerHTML), /<a class="go" href="https:\/\/www\.example\.com\/tries\?a=1">Open source<\/a>/)
  did.splice(0)
  // A second press closes it, and a press on something that takes the focus leaves it there.
  at.emit('click', on('1-1'))
  assert.deepEqual(state(), ['closed', ['cite-1-1']])
  at.emit('click', on('1-1'))
  at.emit('click', { closest: (selector: string) => (selector.startsWith('a,button') ? {} : null) })
  assert.deepEqual(state(), ['closed', ['pop']])
  // A mouse that rests, not one that passes nor a finger; it closes when the mouse has left the mark and the source.
  const over = (target: object, pointerType = 'mouse') => at.emit('pointerover', target, { pointerType })
  over(on('2-1'), 'touch')
  await at.later()
  assert.equal(pop.hidden, true)
  over(on('2-1'))
  over(on())
  await at.later()
  assert.equal(pop.hidden, true)
  over(on('2-1'))
  await at.later()
  assert.deepEqual(state(), [talk, []])
  over(on())
  over(on(undefined, true))
  await at.later()
  assert.equal(pop.hidden, false)
  over(on())
  await at.later()
  assert.equal(pop.hidden, true)
  // Beside the mark and inside the window, above the mark where there is no room below, and from below on a phone.
  const place = (left: number, bottom: number) => {
    Object.assign(at.byId('cite-1-1'), { getBoundingClientRect: () => ({ left, bottom, top: bottom - 15 }) })
    Object.assign(pop, { offsetHeight: 120, offsetWidth: 330, style: {} })
    at.emit('click', on('1-1'))
    leave()
    return [pop.style.left, pop.style.top]
  }
  assert.deepEqual(
    [place(500, 300), place(1400, 300), place(5, 790)],
    [
      ['480px', '310px'],
      ['1098px', '310px'],
      ['12px', '645px'],
    ],
  )
  // A source higher than the window, of 810 px, is as high as the style lets it be: it scrolls between the margins.
  const [, less] =
    /max-height:calc\(100vh - (\d+)px\);max-height:calc\(100dvh - \1px\);overflow:auto/.exec(declared('#pop')) ?? assert.fail('the style bounds no source')
  const top = (bottom: number, high: number) => {
    Object.assign(at.byId('cite-1-1'), { getBoundingClientRect: () => ({ left: 500, bottom, top: bottom - 15 }) })
    Object.assign(pop, { offsetHeight: Math.min(high, 810 - Number(less)), style: {} })
    at.emit('click', on('1-1'))
    leave()
    return Number.parseInt(pop.style.top)
  }
  for (const high of [120, 380, 700, 5000])
    for (const bottom of [-200, 15, 300, 405, 668, 680, 790, 1200]) {
      const y = top(bottom, high)
      assert.ok(y >= 12 && y + pop.offsetHeight <= 810 - 12, `${high} px at ${bottom}: ${y}`)
    }
  assert.match(STYLE.slice(STYLE.indexOf(ON_PHONE)), /@supports \(height:100dvh\)\{#pop\{max-height:calc\(100dvh - env\(safe-area-inset-top\) - 24px\)\}\}/)
  assert.match(STYLE.slice(STYLE.indexOf(ON_PHONE)), /#pop\{inset:auto 0 0!important/)
  // A read keeps it open, beside the mark that was drawn anew.
  at.press({ now: '1' })
  at.emit('click', on('1-1'))
  ;(at.byId('cite-1-1') as any).ariaExpanded = 'false'
  await at.settle()
  assert.deepEqual([pop.hidden, (at.byId('cite-1-1') as any).ariaExpanded], [false, 'true'])
  // The sources stand open below the text. "All sources" leads to the source, which leads back to the first mark in the text.
  const sources = () => /<section id="sources"[^>]*>.*?<\/section>/.exec(shown())![0]
  assert.match(sources(), /^<section id="sources" class="src"><h3 class="s2">Sources <span class="d">2<\/span><\/h3><ol><li id="source-1"/)
  assert.match(shown(), /Few\.<\/p><\/div><\/section><section id="sources"/)
  at.emit('click', on('1-2'))
  did.splice(0)
  at.emit('click', { closest: (selector: string) => (selector === 'button' ? { dataset: { sources: '1' } } : selector === '#pop' ? pop : null) })
  assert.deepEqual(state(), ['closed', ['source-1']])
  at.press({ cite: '1' })
  assert.deepEqual(did.splice(0), ['cite-1-1'])
  at.press({ now: '1' })
  await at.settle()
  assert.doesNotMatch(sources(), /<details|<summary/)
  assert.equal(text(sources()), 'Sources 2 1 Tries [2] <i> example.com, opened 10 Jan To the text 2 A talk, see notes (example.org) To the text')
  assert.match(signs(sources()), /<a href="https:\/\/www\.example\.com\/tries\?a=1">Tries \[2\] &#60;i&#62;<\/a>/)
  // Another topic closes what is shown, also one that has a mark of the same number.
  at.emit('click', on('1-1'))
  at.go(topicAt('library', 'tax'))
  assert.match(shown(), /id="cite-1-1"/)
  assert.equal(pop.hidden, true)
})

test('a footnote of another form keeps its text and its link, and a source shows the site that its link leads to', async () => {
  const listed = async (...notes: string[]) => {
    const { shown } = await reported(`Words${notes.map((_, n) => `[^${n}]`).join('')}\n${notes.map((x, n) => `[^${n}]: ${x}`).join('\n')}`)
    return [...shown().matchAll(/<li id="source-\d+" tabindex="-1"><span class="d">\d+<\/span><div>(.*?)<\/div>/g)].map(([, one]) => text(one!))
  }
  assert.deepEqual(
    await listed(
      '[A](https://example.com/a), geöffnet am 2026-01-02.',
      '[A [b] c](https://good.example@example.com:81/a_(b)), read 2025-12-29',
      '[A](https://example.com/a), opened 2026-02-30',
      '[A](https://example.com/a), 2026-01-02',
      '[A](https://example.com/a)',
      '[A](http://example.com/a), opened 2026-01-02',
      '[A](https://example.com/a) and [B](https://example.org/b), opened 2026-01-02',
      '[A](javascript:alert(1)), opened 2026-01-02',
      'Words, and [^1]',
      'First\n  and more',
    ),
    [
      'A example.com, opened 2 Jan',
      'A [b] c example.com:81, opened 29 Dec 2025',
      'A (example.com), opened 2026-02-30',
      'A (example.com), 2026-01-02',
      'A (example.com)',
      'A (example.com), opened 2026-01-02',
      'A (example.com) and B (example.org), opened 2026-01-02',
      '[A](javascript:alert(1)), opened 2026-01-02',
      'Words, and [^1]',
      'First and more',
    ],
  )
  // A browser takes what stands before a backslash for the site.
  assert.match(text(bodyOf((await reported('[A](https://evil.example\\x@good.example/)')).shown())), /^A \(evil\.example\)$/)
  // Marks are counted in the order of the footnotes. One that no mark names has no way back; a mark without a footnote, one in code and one after a backslash stay letters.
  const { shown } = await reported(
    'a[^y][^x] [^x] [^gone] `[^x]` \\[^x]\nhttps://example.com/x[^x].\n```\n[^c]: code\n```\n- ~~~\n  x\n[^c]: too\n  ~~~\n\n[^x]: one\n[^y]: two\n[^z]: three',
  )
  assert.equal(
    bodyOf(shown()),
    `<p>${kept(`a${cite(2)}${cite(1)}`)} ${kept(cite(1, 2))} [^gone] <code>[^x]</code> [^x]<br><a href="https://example.com/x">https://example.com/x</a>${kept(`${cite(1, 3)}.`)}</p><pre>[^c]: code</pre><ul><li><pre>  x\n[^c]: too</pre></li></ul>`,
  )
  assert.deepEqual(
    [...shown().matchAll(/data-cite="(\d)"/g)].map(([, n]) => n),
    ['1', '2'],
  )
  // A quotation with a mark that is not at the top begins with its title, or without one with its word, and a line with a bar and no table under it stays.
  assert.equal(
    bodyOf((await reported('Words\n\n> [!note] The <i>title\n> More\n\n> [!tip]-\n> [!note] as it is\n\n[!summary] No quotation\n\na | b\nc | d')).shown()),
    '<p>Words</p><blockquote><b>The &#60;i&#62;title</b><br>More</blockquote><blockquote><b>tip</b><br>[!note] as it is</blockquote><p>[!summary] No quotation</p><p>a | b<br>c | d</p>',
  )
  // The cells of a row beyond its head stand in its last one, and those it lacks are empty.
  assert.match(
    bodyOf((await reported('| a | b |\n|:---|---:|\n| 1 | 2 | <i> | 4 |\n| x \\| y |')).shown()),
    /<tbody><tr><td>1<\/td><td>2 \| &#60;i&#62; \| 4<\/td><\/tr><tr><td>x \| y<\/td><td><\/td><\/tr><\/tbody>/,
  )
})

type Cited = { quote: string; source?: string; state?: string; reason?: string }
/** What stands at the end of a text that the citation check read. */
const CHECKED = '\n\n---\nCitation check (citations, version 6) of step quotations, sha256 0abc: pass\n2 quotations: 2 found.\n- found: [quotations:1] Once'
/** The dialog of an answer with this text and these passages: its text up to the list, the list and its summary. */
const answering = async (source: string, citations?: Cited[], storage = new Map<string, string>(), view: unknown = made()) => {
  const all = citations?.map((x) => ({ state: 'found', ...x }))
  const at = await page(view, { storage, whole: async () => ({ body: { text: source + CHECKED, citations: all } }) })
  at('#research')
  at.press({ answer: 'w-0000000000000005' })
  await at.settle()
  const html = signs(at.byId('whole').innerHTML)
  const [said, list] = html.split('<section id="quoted"') as [string, string | undefined]
  return { at, html, said, list, line: text(/^ class="src">(<h3>.*?<\/h3><p class="(?:d|bad)">.*?<\/p>)/.exec(list ?? '')?.[1] ?? '') }
}
/** The number of a source in an answer, by its place among those of that number. */
const quoted = (nth: number, place = 1) => `<button class="c" id="quote-${nth}-${place}" data-quote="${nth}" aria-label="Source ${nth}">${nth}</button>`
/** The sources of the list of an answer: number, address, what stands below it, and whether a press leads to the text. */
const listedIn = (list = '') =>
  [...list.matchAll(/<li id="quoted-(\d+)" tabindex="-1">(.*?)<\/li>/g)].map(([, n, one]) => {
    const [head, ...rest] = one!.replace(/<button.*/, '').split(/(?=<p|<blockquote)/)
    return [Number(n), text(head!).replace(/^\d+ /, ''), rest.map(text), one!.includes(`data-unquote="${n}"`)]
  })

test('an answer shows its text without the passages, their addresses and the lines of the check, with a number for each place, and then its passages by source in an open list with one line', async () => {
  const [a, b] = ['https://www.example.com/a', 'https://www.example.com/a/b_(c)']
  const { at, said, list, line } = await answering(
    [
      '# Once',
      '',
      'Shops round **once**.',
      '',
      '> On the',
      '> *total*, once.',
      '>',
      '> | Way | `Time` |',
      '> |---|---|',
      '',
      '> Never twice.',
      '',
      `Source: ${b}).`,
      'Goes on',
      '- An item',
      '  > \\*Two\\* [words](https://example.org/x) and snake_case.',
      `  Source: [The *page*](${a}), page 3, and [more](https://example.org/_x_)`,
      '- Next',
      '',
      '> Never twice.',
      `Source: <${b}>`,
      '> On the',
      '> *total*, once.',
      '',
      `Source: ${b}`,
      '> Other.',
      `Source: ${a}, page 5`,
      '',
      '---',
      '> After a line.',
      `Source: ${a}`,
    ].join('\n'),
    [
      { quote: 'On the\n*total*, once.', source: b },
      { quote: '| Way | `Time` |\n|---|---|', source: b },
      { quote: 'Never twice.', source: b },
      { quote: '\\*Two\\* [words](https://example.org/x) and snake_case.', source: a },
      { quote: 'Never twice.', source: b },
      { quote: 'On the\n*total*, once.', source: b },
      { quote: 'Other.', source: a },
      { quote: 'After a line.', source: a },
    ],
  )
  assert.equal(
    said,
    [
      `<h3>Once</h3><p>Shops round <b>once</b>${kept(`.${quoted(1)}`)}</p><p>Goes on</p>`,
      `<ul><li>An ${kept(`item${quoted(2)}`)}</li><li>${kept(`Next${quoted(1, 2)}${quoted(2, 2)}`)}</li></ul><hr><p>${kept(quoted(2, 3))}</p>`,
    ].join(''),
  )
  // The count is of the passages below it, each once for its source.
  assert.equal(line, 'Sources 2 all 6 quoted passages found')
  assert.match(list!, /^ class="src"><h3>Sources <span class="d">2<\/span><\/h3><p class="d">all 6/)
  assert.doesNotMatch(list!, /<details|<summary/)
  assert.match(text(list!), /passages found Found says that the words are on the page, not that the claim follows from them\. 1 /)
  assert.deepEqual(listedIn(list), [
    [1, 'example.com /a/b_(c)', ['On the *total*, once.', 'Way · Time', 'Never twice.'], true],
    [
      2,
      'example.com /a',
      [
        '*Two* words ( https://example.org/x ) and snake_case.',
        `Source: The *page* ( ${a} ), page 3, and more ( https://example.org/_x_ )`,
        'Other.',
        `Source: ${a} , page 5`,
        'After a line.',
      ],
      true,
    ],
  ])
  assert.ok(list!.includes('<a href="https://example.org/_x_">'))
  assert.ok(list!.includes(`<a href="${b}"><b>example.com</b>/a/b_(c)</a>`))
  noSkip(`<h1>Research</h1>${at.dialog().innerHTML}${said}`, 'answer')
  assert.equal(
    (await answering('Words\n> One.\nSource: https://example.com', [{ quote: 'One.', source: 'https://example.com' }])).line,
    'Sources 1 the one quoted passage found',
  )
})

test('a passage in the list of an answer is drawn as the same quotation in its text, and a line of its source stands whole below it where it has words beside the address', async () => {
  const a = 'https://example.com/a'
  const link = `<a href="${a}">${a}</a>`
  const quotation = ['# Call __init__ before x**2 + y**2.', '- and `a_b`, _then_ \\*c\\*', '|d| > 0', '| __all__ | `x` |', '|---|:-:|', '| \\_1 | 2 |']
  const source = (line: string) => `Words\n${quotation.map((x) => `> ${x}`).join('\n')}\n${line}`
  const cited = [{ quote: quotation.join('\n'), source: a }]
  const below = async (line: string) => {
    const { list, said } = await answering(source(line), cited)
    assert.equal(said, `<p>${kept(`Words${quoted(1)}`)}</p>`, line)
    return /<\/a>(<blockquote>.*?<\/blockquote>)(.*?)<\/div>/.exec(list!)!.slice(1)
  }
  const [drawn, none] = await below(`Source: ${a}`)
  const inText = /<blockquote>.*<\/blockquote>/.exec((await answering(source('End'), cited)).said)![0]
  assert.match(inText, /^<blockquote># Call __init__ before x.*<br>- and <code>a_b<\/code>, _then_ \*c\*<br>\|d\| &#62; 0<br>\| __all__/)
  assert.equal(drawn, inText.replace(/\| __all__.*(?=<\/blockquote>)/, '__all__ · <code>x</code><br>_1 · 2'))
  assert.equal(none, '')
  for (const [line, stands] of [
    [`[${a}](${a})`, ''],
    [`<${a}>.`, ''],
    [`The page (${a})`, `The page (${link})`],
    [`[The page](<${a}>)`, `[The page](&#60;${link}&#62;)`],
    [`${a}, ${a}/b`, `${link}, <a href="${a}/b">${a}/b</a>`],
  ] as const)
    assert.equal((await below(`Source: ${line}`))[1], stands && `<p class="d">Source: ${stands}</p>`, line)
})

test('an answer whose check met a fault counts each kind in its line, and its list has the passages not found first, then the pages not opened, each with its reason', async () => {
  const site = (n: number) => `https://example.com/${n}`
  const passages: Cited[] = [
    { quote: 'Fine.', source: site(1) },
    { quote: 'Closed.', source: site(2), state: 'not opened', reason: 'HTTP <403>' },
    { quote: 'Shut.', source: site(2), state: 'not opened', reason: 'HTTP <403>' },
    { quote: 'Unread.', source: site(3), state: 'unchecked' },
    { quote: 'There.', source: site(4) },
    { quote: 'Lost.', source: site(4), state: 'not found' },
    // The same words once more, of which one was not found.
    { quote: '**There.**', source: site(4), state: 'not found' },
    { quote: '**Lost.**', source: site(4) },
    // A page that was read in part.
    { quote: 'Early.', source: site(5) },
    { quote: 'Late.', source: site(5), state: 'not opened', reason: 'the limit' },
  ]
  const { list, line, html } = await answering(passages.map((x) => `Words\n> ${x.quote}\nSource: ${x.source}\n`).join('\n'), passages)
  assert.equal(line, 'Sources 5 of 8 passages: 2 not found, 3 not opened, 1 not checked')
  assert.match(list!, /^ class="src"><h3>Sources <span class="d">5<\/span><\/h3><p class="bad">of 8/)
  assert.deepEqual(listedIn(list), [
    [4, 'example.com /4', ['Not found There.', 'Not found Lost.'], true],
    // Nothing of these two was read, which the source says once.
    [2, 'example.com /2', ['Not opened: HTTP <403>', 'Closed.', 'Shut.'], true],
    [3, 'example.com /3', ['Not checked', 'Unread.'], true],
    [5, 'example.com /5', ['Not opened: the limit', 'Early.', 'Not opened Late.'], true],
    [1, 'example.com /1', ['Fine.'], true],
  ])
  assert.doesNotMatch(html, /<403>|Citation check/)
})

test('what an answer quotes and its list cannot show stays in its text, and an answer without passages from the Host is drawn as it is written', async () => {
  const [a, longer] = ['https://example.com/a', 'https://example.com/a/b']
  const source = [
    'First',
    '> No address.',
    '',
    'Second',
    // The words are cited, but from an address that only begins like this one.
    '> Taken out.',
    `Source: ${longer}`,
    '',
    '> Other words.',
    `Source: ${a}`,
    '',
    '> Taken out.',
    `Source: ${a}`,
    '',
    '```',
    '> In code.',
    `Source: ${a}`,
    '```',
    '> After code.',
    `Source: ${a}`,
    '',
    'Third [^\u20661] [^1]',
  ].join('\n')
  const link = (to: string) => `<a href="${to}">${to}</a>`
  const cited = ['Taken out.', 'In code.', 'After code.'].map((quote) => ({ quote, source: a }))
  const { said, list } = await answering(source, [{ quote: 'No address.', state: 'unchecked' }, ...cited])
  const other = `<blockquote>Taken out.</blockquote><p>Source: ${link(longer)}</p><blockquote>Other words.</blockquote><p>Source: ${link(a)}</p>`
  const bare = '<p class="d">Not checked, without an address: 1 passage in the text.</p>'
  const own = (place: number) => `<p>${kept(quoted(1, place))}</p>`
  assert.equal(
    said,
    `<p>First</p><blockquote>No address.</blockquote><p>Second</p>${other}${own(1)}<pre>&#62; In code.\nSource: ${a}</pre>${own(2)}<p>Third [^1] [^1]</p>${bare}`,
  )
  assert.deepEqual(listedIn(list), [[1, 'example.com /a', ['Taken out.', 'In code.', 'After code.'], true]])
  // Of two addresses that differ in a mark at the end the text names the longer one, and of two blocks of the check the last one goes.
  const twice = [a, `${a}_`].map((source) => ({ quote: 'Same.', source }))
  assert.equal((await answering(`Words\n> Same.\nSource: ${a}_.`, twice)).said, `<p>${kept(`Words${quoted(2)}`)}</p>`)
  assert.equal(occurrences('Citation check (', (await answering(`Words${CHECKED}`, twice)).html), 1)
  // A line that ends in a backslash takes no mark: it would be read as a sign after the backslash.
  assert.equal((await answering(`Words \\\n> Same.\nSource: ${a}`, twice)).said, `<p>Words \\</p><p>${kept(quoted(1))}</p>`)
  // Without an address there is no source to list.
  const none = await answering('First\n> No address.', [{ quote: 'No address.', state: 'unchecked' }])
  assert.equal(none.html, `<p>First</p><blockquote>No address.</blockquote>${bare}`)
  const old = await answering(`Words\n> Taken out.\nSource: ${a}`)
  assert.match(old.html, /^<p>Words<\/p><blockquote>Taken out\.<\/blockquote><p>Source: .*<hr><p>Citation check \(.*\[quotations:1\] Once<\/li><\/ul>$/)
})

test('a press on a number of an answer leads to its source in the list with the focus there, and "To the text" leads back to the number', async () => {
  const a = 'https://example.com/a'
  const { at, list } = await answering(`Words\n> One.\nSource: ${a}`, [
    { quote: 'One.', source: a },
    { quote: 'Not in the text.', source: 'https://example.com/b' },
  ])
  const did: string[] = []
  for (const id of ['quoted-1', 'quote-1-1']) Object.assign(at.byId(id), { scrollIntoView: () => did.push(`${id} in view`), focus: () => did.push(id) })
  at.press({ quote: '1' })
  assert.deepEqual(did.splice(0), ['quoted-1 in view', 'quoted-1'])
  at.press({ unquote: '1' })
  assert.deepEqual(did, ['quote-1-1 in view', 'quote-1-1'])
  // A source that no number names has no way back.
  assert.deepEqual(
    listedIn(list).map(([n, , , back]) => [n, back]),
    [
      [1, true],
      [2, false],
    ],
  )
  // The marks and the sources look like those of a report, in both.
  for (const one of ['.whole .c', '.whole .src li']) assert.notEqual(declared(one), '', one)
})

test('with Hide emails on, no email stands in the passages of an answer, their addresses and reasons, and only an http or https address is a link', async () => {
  const cited = [
    { quote: 'Ask one@example.com, two\\@example.com or three**@**example.com.', source: 'https://example.com/?to=four@example.com' },
    { quote: 'Of a\u202e turn: fi\u202eve@example.com, night_desk@local', source: 'http://example.com/?to=six\\@example.com' },
    { quote: 'Seven', source: 'https://example.com/7', state: 'not opened', reason: 'no \u202eanswer to se\u2066ven@example.com or eight\\@example.com' },
    { quote: 'Nine', source: 'javascript:alert(9)' },
    { quote: '<img src=x>', source: 'https://example.com/"onclick="a()' },
  ]
  const source = cited.map((x) => `Words\n> ${x.quote}\nSource: ${x.source}, says ten@example.com, el**@**example.com\n`).join('\n')
  const view = { ...made(), accounts: [{ ...made().accounts[0]!, email: 'night_desk@local' }] }
  for (const on of ['', '1']) {
    const { at, html, list } = await answering(source, cited, new Map([['hide-emails', on]]), view)
    assert.doesNotMatch(html, /\p{Bidi_Control}/u)
    assert.doesNotMatch(at.byId('whole').innerHTML, /href="(?!https?:)|<img|<[^>]*"onclick/)
    // The four sources and, where no email was split in them, the three lines.
    assert.equal(occurrences('<a href="', list!), on ? 4 : 7)
    assert.match(text(list!), / javascript:alert\(9\) Nine/)
    // What its line said beside the address is in the list too.
    assert.equal(occurrences(on ? 'says hidden, hidden' : 'says ten@example.com, el<b>@</b>example.com', list!), 3)
    // The dialog as it is written, with its links, and the list as it is read.
    const both = `${plain(html)} ${plain(list!.replace(/<[^>]*>/g, ''))}`
    if (on) assert.doesNotMatch(both, /\w\\*@|@\w|night_desk/)
    else for (const word of ['one', 'two', 'three', 'four', 'five', 'six', 'seven']) assert.ok(both.includes(`${word}@example.com`), word)
  }
})

test('questions, answers and what was learned stand behind the report with their numbers; each opens in its place with all that belongs to it, and "Report" leads back', async () => {
  const { at, hash, shown } = await reported(NOTE)
  const behind = (html: string) =>
    [...html.split('<div class="beh"')[1]!.matchAll(/<a href="([^"]*)"( aria-current="true")?>(.*?)<\/a>/g)].map(([, to, now, name]) => [
      plain(to!),
      !!now,
      text(name!),
    ])
  const parts = (now?: string) =>
    [
      ['questions', 'Questions 1'],
      ['answers', 'Answers 1'],
      ['learned', 'Learned 3'],
    ].map(([part, name]) => [`${hash}&part=${part}`, part === now, name])
  assert.deepEqual(behind(shown()), parts())
  const middle = () => shown().split('<div class="behind">')[1]!.split('<div class="lane" id="lane-contents')[0]!
  for (const [part, says] of [
    ['questions', 'Questions Which? 11:00'],
    ['answers', 'Answers How do shops round tax? 4 h ago'],
    ['learned', 'Learned 14 Jan Use <i> twice 2 Jan Lesson 1 30 Dec 2025 Lesson 3'],
  ] as const) {
    at.go(`${hash}&part=${part}`)
    assert.equal(text(middle()), `Retries <i> Report ${says}`)
    assert.doesNotMatch(shown(), /<article/)
    assert.deepEqual(behind(shown()), parts(part))
    noSkip(shown(), part)
    at.history.back()
    assert.match(shown(), /<article/)
    at.go(`${hash}&part=${part}`)
    at.go(plain(/<a class="rep" href="([^"]*)">/.exec(shown())![1]!))
    assert.match(shown(), /<article/)
  }
  // Each opens as it does without a report: an answer to read, and why an insight holds.
  at.go(`${hash}&part=answers`)
  assert.match(text(at.press({ answer: 'w-0000000000000005' })), /^How do shops round tax\? shop, /)
  at.dialog().close()
  at.go(`${hash}&part=learned`)
  // Those of one day stand under it once, the newest day first, each with its own ID and without the day.
  const two = await reported(NOTE, 1440, (view) => (view.learning.topics[0].insights[0].since = '2026-01-14'))
  for (const [note, phone] of [
    [two, false],
    [two, true],
    [await reported('', 1440, (view) => (view.learning.topics[0].insights[0].since = '2026-01-14')), false],
  ] as const) {
    note.at.turn(phone)
    if (note === two) note.at.go(`${hash}&part=learned`)
    assert.deepEqual(
      daysOf(note.shown().split('Learned</h')[1]!).map(([day, those]) => [
        day,
        [...those!.matchAll(/<button [^>]*id="([^"]*)"[^>]*>(.*?)<\/button>/g)].map(([, id, row]) => [id, text(row!)]),
      ]),
      [
        [
          '14 Jan',
          [
            ['insight-shop/retries/0', 'Lesson 1'],
            ['insight-shop/retries/1', 'Use <i> twice'],
          ],
        ],
        ['30 Dec 2025', [['insight-shop/retries/2', 'Lesson 3']]],
      ],
    )
    noSkip(note.shown(), 'the days')
  }
  const html = at.press({ insight: 'shop/retries/1' })
  assert.equal(text(html), 'Use <i> twice Retries <i> · shop · 14 Jan Why: Reason 2 What to do: Set <i> one Source: https://example.com/2')
  assert.match(html, /<a href="https:\/\/example\.com\/2">https:\/\/example\.com\/2<\/a>/)
  assert.doesNotMatch(html, /<i>/)
  noSkip(`<h1>Research</h1>${html}`, 'insight')
  // Nothing to do is not said.
  assert.doesNotMatch(text(at.press({ insight: 'shop/retries/0' })), /What to do/)
  at.dialog().close()
  // On a phone they stand at the end of the report, and each opens on the page.
  at.turn(true)
  at.go(hash)
  assert.deepEqual(behind(articleOf(shown())), parts())
  at.go(`${hash}&part=questions`)
  assert.equal(text(shown()), 'Research Retries <i> shop Report Questions Which? 11:00')
  // A part that is not there is the report.
  at.go(`${hash}&part=gone`)
  assert.match(shown(), /<article/)
  // What is not known is not told as none: it has no number, and says so where it opens. What is none is said.
  const count = async (change: (view: any) => void) => behind((await reported(NOTE, 1440, change)).shown()).map(([, , name]) => name)
  assert.deepEqual(await count((view) => Object.assign(view, { results: [], unknown: ['research.list: no'] })), ['Questions 1', 'Answers', 'Learned 3'])
  assert.deepEqual(await count((view) => Object.assign(view, { resultsMore: true })), ['Questions 1', 'Answers 1+', 'Learned 3'])
  assert.deepEqual(await count((view) => (view.settings.turns[0].more = 5)), ['Questions 1+', 'Answers 1', 'Learned 3'])
  // Questions that were not read may be of this topic as well: those of the settings, and of a Schedule of its Project.
  const other =
    (turn: object, project = 'shop') =>
    (view: any) => {
      view.settings.entries[1].project = project
      view.settings.turns = [{ name: 'five', questions: [], refused: [], resting: 0, ...turn }]
    }
  const failed = { questions: undefined, refused: undefined, resting: undefined, failed: 'no such directory' }
  const elsewhere = { questions: [{ title: 'Else?', topic: 'else' }], more: 3 }
  for (const change of [
    (view: any) => Object.assign(view.settings, { failed: 'the settings file is not YAML', entries: [], turns: [] }, (view.schedules = [])),
    other(failed),
    other(elsewhere),
    // One that the settings do not have, of which the page reads no Question, nor its Project where it never ran.
    (view: any) => ((view.settings.turns = []), view.schedules.push({ name: 'lone', troubles: [] })),
    (view: any) => ((view.settings.turns = []), view.schedules.push({ name: 'lone', project: 'shop', troubles: [] })),
  ]) {
    const one = await reported(NOTE, 1440, change)
    assert.equal(behind(one.shown())[0]![2], 'Questions')
    for (const phone of [false, true]) {
      one.at.turn(phone)
      one.at.go(`${hash}&part=questions`)
      assert.match(text(one.shown()), / Questions Not known\./)
      assert.doesNotMatch(text(one.shown()), /No question yet/)
    }
  }
  // Beside one that is known the number is the least, and a Schedule without a Question does not speak for the others.
  const often = { name: 'often', questions: [{ title: 'Which?', topic: 'retries' }], refused: [], resting: 0 }
  assert.equal((await count((view) => (other(failed)(view), view.settings.turns.push(often))))[0], 'Questions 1+')
  const own = await reported(NOTE, 1440, (view) => {
    other(failed)(view)
    view.settings.entries[0].name = view.schedules[0].name = 'retries'
    view.settings.turns.push({ ...often, name: 'retries', questions: [] })
  })
  assert.equal(behind(own.shown())[0]![2], 'Questions')
  own.at.go(`${hash}&part=questions`)
  assert.match(text(own.shown()), / Questions Questions not known\. /)
  const unread = (view: any) => {
    view.settings.entries[0].name = view.schedules[0].name = 'retries'
    view.settings.turns = []
  }
  assert.equal((await count(unread))[0], 'Questions')
  // Those of another Project are none of this one.
  for (const turn of [failed, elsewhere]) assert.equal((await count(other(turn, 'library')))[0], 'Questions 0')
  // One that nothing asks has none of them, also where older answers are not read. A question, a Schedule of its own, an answer
  // that still runs, or questions that are not known bring them back.
  const alone = (change: (view: any) => void) => (view: any) => {
    view.results = []
    view.resultsMore = true
    view.settings.turns = [{ name: 'often', questions: [{ title: 'Else?', topic: 'else' }], refused: [], resting: 0 }]
    Object.assign(view.learning.topics[0], { insights: [], answers: [] })
    change(view)
  }
  const none = await reported(
    NOTE,
    1440,
    alone(() => {}),
  )
  for (const phone of [false, true]) {
    none.at.turn(phone, 1440)
    assert.match(none.shown(), /<article/)
    assert.doesNotMatch(none.shown(), /class="beh"|Answers|Learned/)
  }
  for (const [change, says] of [
    [(view: any) => view.settings.turns[0].questions.push({ title: 'Which?', topic: 'retries' }), ['Questions 1', 'Answers', 'Learned 0']],
    [(view: any) => (view.settings.turns[0].refused = [{ file: 'retries--x.md', topic: 'retries', why: 'no goal' }]), ['Questions 1', 'Answers', 'Learned 0']],
    // An answer that its file names and that was not read.
    [(view: any) => (view.learning.topics[0].answers = ['w-0000000000000009']), ['Questions 0', 'Answers', 'Learned 0']],
    [(view: any) => (view.results = [{ ...made().results[0]!, topic: 'retries', status: 'running' }]), ['Questions 0', 'Answers', 'Learned 0']],
    [(view: any) => (view.learning.topics[0].insights = [LEARNED(1, '2026-01-02')]), ['Questions 0', 'Answers', 'Learned 1']],
    [(view: any) => (view.settings.turns = [{ name: 'often', ...failed }]), ['Questions', 'Answers', 'Learned 0']],
    [
      (view: any) => {
        view.settings.entries[0].name = view.schedules[0].name = 'retries'
        view.settings.turns = [{ name: 'retries', questions: [], refused: [], resting: 0 }]
      },
      ['Questions 0', 'Answers', 'Learned 0'],
    ],
  ] as const)
    assert.deepEqual(await count(alone(change)), says, `${change}`)
  const empty = await reported(
    NOTE,
    1440,
    alone((view) => (view.resultsMore = undefined)),
  )
  for (const [part, says] of [
    ['questions', 'No question yet.'],
    ['answers', 'No answer yet.'],
    ['learned', 'Nothing was learned yet.'],
  ]) {
    empty.at(`${hash}&part=${part}`)
    assert.ok(text(empty.shown()).includes(` ${says} `), says)
  }
})

test('a topic without a note says so and shows its questions, answers and insights at once, and one in trouble says it in its row and above its report', async () => {
  const all = 'Questions Which? 11:00 Answers How do shops round tax? 4 h ago Learned 14 Jan Use <i> twice 2 Jan Lesson 1 30 Dec 2025 Lesson 3'
  const { at, shown } = await reported(' \n')
  assert.equal(text(paneOf(shown())), `Retries <i> No report yet. ${all}`)
  assert.deepEqual(headings(shown()), [
    '1 Research',
    '2 library',
    '2 shop',
    '2 Retries <i>',
    '3 Questions',
    '3 Answers',
    '3 Learned',
    '4 14 Jan',
    '4 2 Jan',
    '4 30 Dec 2025',
  ])
  assert.match(shown(), /<a class="it an one" id="topic-shop\/retries" href="#research\?topic=shop\/retries" title="Retries &#60;i&#62;" aria-current="true">/)
  assert.equal(occurrences('aria-current', shown()), 1)
  at.turn(true)
  assert.equal(text(shown()), `Research Retries <i> shop No report yet. ${all}`)
  assert.match(shown(), /^<p class="back"><a href="#research">/)
  assert.deepEqual(headings(shown()), ['1 Retries <i>', '2 Questions', '2 Answers', '2 Learned', '3 14 Jan', '3 2 Jan', '3 30 Dec 2025'])
  // An insight there is not cut, by the script or by the style.
  assert.equal([...shown().matchAll(/<button class="it an full" id="insight-[^>]*><span><span class="t">/g)].length, 3)
  const troubled = (note: string) =>
    reported(note, 1440, (view) => {
      view.schedules = [{ name: 'often', nextAt: AT, troubles: ['the <b>calendar is late'] }]
    })
  const one = await troubled(NOTE)
  assert.ok(groups(one.shown()).at(-1)!.includes('Retries <i> 14 Jan In trouble'))
  assert.match(text(articleOf(one.shown())), /^Retries <i> Updated 07:30, 14 Jan · 1 min to read the <b>calendar is late Conclusion /)
  assert.doesNotMatch(one.shown(), /<b>calendar/)
  assert.match(text(paneOf((await troubled('')).shown())), /^Retries <i> No report yet\. Questions the <b>calendar is late /)
})

test('a topic with a title of 40,000 characters of short parts with colons is drawn on Research', async () => {
  const held = learning('Words.')
  held.topics[0]!.title = `${'ab: '.repeat(10_000)}The end of it`
  const at = await page({ ...scheduled(), learning: held })
  // Its row has what two lines can hold, to the end of a word, so that the page does not cut 10,000 words one by one.
  const row = text(/<a class="it an one" id="topic-shop\/retries"[^>]*>([\s\S]*?)<\/a>/.exec(at('#research'))![1]!)
  assert.match(row, /^Ab(: ab){40,80}…/)
})

test('a backslash before a sign of punctuation is not shown in a note or an answer, and HTML and script addresses in them, also in a footnote, stay letters', async () => {
  const source = 'About \\$3, \\*not\\* **a\\*b**, 1\\. \\<b\\> C:\\dir `\\$` [a \\] b](https://example.com/a\\_b) https://example.com/c\\_d.'
  const link = (to: string, label = to) => `<a href="${to}">${label}</a>`
  const said = (named: string) => `<p>About $3, *not* <b>a*b</b>, 1. &#60;b&#62; C:\\dir <code>\\$</code> ${named} ${link('https://example.com/c_d')}.</p>`
  assert.equal(bodyOf((await reported(source)).shown()), said(`${link('https://example.com/a_b', 'a ] b')} (example.com)`))
  const at = await page(made(), { whole: async () => ({ body: { text: source } }) })
  at('#research')
  at.press({ answer: 'w-0000000000000005' })
  await at.settle()
  assert.equal(signs(at.byId('whole').innerHTML), said(`a ] b (${link('https://example.com/a_b')})`))
  // In a table, and before what would be a heading, an item or a quotation.
  assert.equal(text(bodyOf((await reported('| a \\| b | \\# |\n|---|---|\n\n\\# no\n\n1\\. no\n\n\\> no')).shown())), 'a | b # # no 1. no > no')
  const evil = [
    '# <img src=x onerror="a()"> [^1]',
    '',
    '<script>a()</script> [x](javascript:alert(1)) [<u>](https://example.com/"onclick="a()) \\<u\\>',
    '',
    '| <u> | b |',
    '|---|---|',
    '| [^2] | <script> |',
    '',
    '[^1]: [<img src=x> **b**](https://example.com/"onclick="a()), opened 2026-01-02',
    '[^2]: [<s>](javascript:alert(2)), opened 2026-01-02',
    '[^3]: [\\<s\\>](https://example.com/"><script>), opened 2026-01-02',
  ].join('\n')
  const { at: drawn, shown } = await reported(evil)
  drawn.press({ foot: '1-1' })
  const pop = drawn.byId('pop').innerHTML
  assert.equal(text(pop), '<img src=x> b example.com, opened 2 Jan Open source All sources')
  assert.doesNotMatch(shown() + pop, /<(img|script|u|s)\b|href="(?!https:|#)|<[^>]*"onclick/)
  for (const letters of [
    '<img src=x onerror="a()">',
    '<script>a()</script> [x](javascript:alert(1)) <u> (example.com) <u>',
    '[<s>](javascript:alert(2)), opened 2026-01-02',
    '"><script>), opened 2026-01-02',
  ])
    assert.ok(text(shown()).includes(letters), letters)
})

test('a topic has an address: it is there after a reload, back leaves it, one that is not there shows the page, and a read keeps it with its open folds and the place in the report', async () => {
  const { at, view, hash, shown } = await reported(NOTE)
  const shows = (at: Awaited<ReturnType<typeof page>>) => headings(at.byId('view').innerHTML)[0]
  // Opened by its address, as a reload does. What the page writes anew begins at its start, as in a browser.
  assert.match(text(articleOf(shown())), /^Retries <i> Updated /)
  let html = shown()
  Object.defineProperty(at.byId('view'), 'innerHTML', {
    get: () => html,
    set: (to: string) => {
      html = to
      for (const [, id] of to.matchAll(/id="((?:lane|grid)-[^"]*)"/g)) Object.assign(at.byId(id!), { id, scrollLeft: 0, scrollTop: 0 })
    },
  })
  const ids = ['lane-topics', 'lane-topic-shop/retries', 'lane-contents-shop/retries', 'grid-1-shop/retries']
  for (const [n, id] of ids.entries()) Object.assign(at.byId(id), { id, scrollLeft: n, scrollTop: 70 + n })
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(
    ids.map((id) => [(at.byId(id) as any).scrollLeft, (at.byId(id) as any).scrollTop]),
    ids.map((_, n) => [n, 70 + n]),
  )
  // On a phone the window scrolls, and a read leaves it.
  const phone = await page(view, { hash })
  assert.equal(shows(phone), '1 Retries <i>')
  phone.emit('toggle', { dataset: { note: 'contents shop/retries' }, open: true })
  const scrolled = phone.scrolls()
  assert.deepEqual(await phone.refresh({ tagName: 'SUMMARY', parentElement: { dataset: { note: 'contents shop/retries' } } }), [
    '[data-note="contents shop/retries"]>summary',
  ])
  assert.deepEqual([shows(phone), phone.scrolls()], ['1 Retries <i>', scrolled])
  assert.match(phone.byId('view').innerHTML, /<details data-note="contents shop\/retries" open>/)
  // A part behind the report has an address too, and a dialog that closes is back there.
  const part = await page(view, { hash: `${hash}&part=learned` })
  part.press({ insight: 'shop/retries/1' })
  part.dialog().close()
  assert.deepEqual(
    [part.location.hash, headings(part.byId('view').innerHTML)],
    [`${hash}&part=learned`, ['1 Retries <i>', '2 Learned', '3 14 Jan', '3 2 Jan', '3 30 Dec 2025']],
  )
  for (const gone of ['shop/gone', 'gone/retries', 'shop', '%/x', 'shop/%'])
    assert.match(text((await page(view, { hash: `#research?topic=${gone}` })).byId('view').innerHTML), /^Research What is new 6 /, gone)
  // On a phone the way back is to its row.
  const other = await page(view, { hash: '#research' })
  const did: string[] = []
  const heading = { focus: () => did.push('h1') }
  other.byId('view').querySelector = (selector: string) => (selector === 'h1' ? heading : null)
  other.go(hash)
  assert.deepEqual([shows(other), did.splice(0)], ['1 Retries <i>', ['h1']])
  Object.assign(other.byId('topic-shop/retries'), { scrollIntoView: () => did.push('seen'), focus: () => did.push('row') })
  other.history.back()
  assert.deepEqual([other.location.hash, shows(other), did.splice(0)], ['#research', '1 Research', ['seen', 'row']])
  // A topic that is a page has no bar of the Projects above it, over a read too; the list and every page of a computer have.
  const bar = () => [...other.byId('pj').innerHTML.matchAll(/ data-project="([^"]*)"/g)].map(([, name]) => name)
  const every = bar()
  assert.ok(every.includes('shop') && every.includes('library'), every.join())
  for (const open of [hash, `${hash}&part=learned`]) {
    other.go(open)
    assert.deepEqual(bar(), [], open)
    other.press({ now: '1' })
    await other.settle()
    assert.deepEqual(bar(), [], open)
    assert.match(text(other.byId('view').innerHTML), /^Research Retries <i> shop /)
    other.turn(false)
    assert.deepEqual(bar(), every)
    other.turn(false, 820)
    assert.deepEqual(bar(), [])
    other.history.back()
    assert.deepEqual(bar(), every)
  }
  did.splice(0)
  // On a computer the focus stays on the row, and the window is left where it is: only the columns scroll.
  other.turn(false)
  other.byId('view').querySelector = (selector: string) => (selector === 'h1' ? heading : { focus: () => did.push(selector) })
  other.focus({ tagName: 'A', id: 'topic-shop/retries', dataset: {}, closest: () => null })
  const before = other.scrolls()
  other.go(hash)
  assert.deepEqual([did.splice(0), other.scrolls() - before], [['row'], 0])
  assert.match(other.byId('view').innerHTML, /id="topic-shop\/retries"[^>]* aria-current/)
  other.history.back()
  assert.match(other.byId('view').innerHTML, /href="#research" aria-current/)
  assert.equal(other.scrolls() - before, 0)
  // From anywhere else, as from "What is new", it goes to the heading of what is shown.
  Object.assign(other.byId('mid'), { focus: () => did.push('mid') })
  other.focus({ tagName: 'A', id: 'insight-shop/retries/1', dataset: {}, getAttribute: () => hash, closest: () => null })
  other.go(hash)
  assert.equal(did.at(-1), 'mid')
})

test('what could not be read is said to be not known, not to be none', async () => {
  const schedules = await page(made(undefined, { host: { failed: 'no' } }))
  assert.match(text(schedules('#research')), /The schedules are not known\./)
  // What the state files tell of the next times is not said then either.
  const view = scheduled()
  const at = '2026-01-15T11:00:00.000Z'
  Object.assign(view, { schedules: [], schedulesUnknown: true })
  Object.assign(view.settings, {
    turns: [
      {
        name: 'often',
        nextAt: at,
        questions: [
          { title: 'Alpha', topic: 'often', at },
          { title: 'Beta', topic: 'often', at },
        ],
        refused: [],
        resting: 0,
      },
    ],
  })
  const untold = await page(view)
  assert.equal(
    text(untold(topicAt('shop', 'often'))),
    'Research Often shop The report is not known. Questions Next time not known Alpha Beta The schedules are not known.',
  )
  assert.doesNotMatch(text(untold('#research') + untold(topicAt('shop', 'often'))), /11:00/)
  const lists = await page(
    made((answer) => {
      answer.todo.items = []
      answer.todo.unknown = 'no'
    }),
  )
  assert.match(text(lists('#tasks')), /The task lists are not known\./)
  assert.doesNotMatch(text(lists('#tasks')), /No task here/)
  // Also beside the tasks it does show.
  const some = await page(
    made((answer) => {
      answer.todo.unknown = 'no'
    }),
  )
  assert.match(text(some('#tasks')), /The export command writes CSV .*The task lists are not known\./)
  assert.doesNotMatch(text((await page(made()))('#tasks')), /not known\./)
})

test('Tasks says how many lists of Projects are not shown, and Research that older answers are not read', async () => {
  const cut = await page(
    made((answer) => {
      answer.todo.omitted = 4
    }),
  )
  assert.match(text(cut('#tasks')), /The task lists of 4 more Projects are not shown\./)
  const older = await page(made(undefined, { research: { result: { ...researchList(), next: RUNNING } } }))
  for (const hash of ['#research', topicAt('shop', '')]) assert.match(text(older(hash)), / Older answers of research are not read\.$/, hash)
  assert.doesNotMatch(text(cut('#research')), /Older answers/)
})

const quota = (used: number, weekly = '2026-01-18T02:00:00.000Z', hours?: number) => ({
  observedAt: AT,
  windows: {
    seven_day: { percentUsed: used, resetsAt: weekly },
    ...(hours === undefined ? {} : { five_hour: { percentUsed: hours, resetsAt: '2026-01-15T11:00:00.000Z' } }),
  },
})
const accounts = () => {
  const worker = (ref: string, state: string, more: object = {}) => ({ ref, runtime: ref.split('/')[0]!, capabilities: [], state, ...more })
  const until = '2026-01-16T00:00:00.000Z'
  return {
    workers: [
      worker('claude-code/1', 'headroom', { quota: quota(38, undefined, 9) }),
      worker('codex/1', 'over', { until, quota: quota(92) }),
      worker('codex/2', 'over', { until, quota: quota(100) }),
      worker('kimi-website/1', 'blind'),
      worker('kimi-website/2', 'headroom'),
      worker('kimi-website/3', 'over', { until }),
      worker('kimi-website/4', 'resting', { until }),
      worker('kimi-website/5', 'signed-out'),
      // Neither a week that has reset nor the reading of a blind Account is a number.
      worker('muse-website/1', 'blind', { quota: quota(5) }),
      worker('muse-website/2', 'headroom', { quota: quota(5, '2026-01-15T08:00:00.000Z') }),
    ],
  } as any
}

/** What the dialog of an Account says before its running Works: its head, then each row with the width of its bar. */
const shownAccount = (at: Awaited<ReturnType<typeof page>>, ref: string) => {
  const [head, ...rows] = at
    .press({ acc: ref })
    .replace(/<h2>Running<\/h2>[\s\S]*/, '')
    .replace(/<h2>(Limit resets)<\/h2>/g, '')
    .split('<div class="use">')
  return [text(head!), ...rows.map((row) => [text(row), /data-w="(\d+)"/.exec(row)?.[1]])]
}

test('the dialog of an Account gives its state and each live window its name, reset time, bar and percent used', async () => {
  const workers = accounts()
  workers.workers[0].quota.windows.opus_week = { percentUsed: 31.6 }
  workers.workers[8].quota.windows.five_hour = { percentUsed: 6 }
  const at = await page(made(noneNamed, { workers: { result: workers } }))
  assert.deepEqual(shownAccount(at, 'claude-code/1'), [
    'Claude 1 claude-code/1 Quota',
    ['Weekly limit Resets 02:00, 18 Jan 38% used', '38'],
    ['5-hour limit Resets 11:00 9% used', '9'],
    ['Opus week 32% used', '32'],
  ])
  // The bars of a dialog have their widths too, beside those of the page.
  assert.deepEqual(at.placed('i[data-w]').slice(-3), [{ width: '38%' }, { width: '9%' }, { width: '32%' }])
  assert.deepEqual(shownAccount(at, 'codex/1'), [
    'Codex 1 codex/1 Kept in reserve until 00:00, 16 Jan Quota',
    ['Weekly limit Resets 02:00, 18 Jan 92% used', '92'],
  ])
  // Only one that is signed out has the colour of a fault: every other comes back by itself.
  assert.match(at.press({ acc: 'codex/1' }), /<p class="d">Kept in reserve/)
  assert.match(at.press({ acc: 'kimi-website/5' }), /<p class="bad">Sign-in needed/)
  assert.deepEqual(shownAccount(at, 'codex/2'), [
    'Codex 2 codex/2 Out of quota until 00:00, 16 Jan Quota',
    ['Weekly limit Resets 02:00, 18 Jan 100% used', '100'],
  ])
  // The numbers of an Account whose quota is not known say when they were read.
  assert.deepEqual(shownAccount(at, 'muse-website/1'), [
    'muse-website/1 Quota read at 09:00 Quota',
    ['Weekly limit Resets 02:00, 18 Jan, read at 09:00 5% used', '5'],
    ['5-hour limit Read at 09:00 6% used', '6'],
  ])
  // Its only window has reset, so it did give a number.
  assert.deepEqual(shownAccount(at, 'muse-website/2'), ['muse-website/2 Reset since the last reading'])
  assert.deepEqual(shownAccount(at, 'kimi-website/1'), ['kimi-website/1 Quota not known Gives no number'])
  assert.deepEqual(shownAccount(at, 'kimi-website/4'), ['kimi-website/4 Resting until 00:00, 16 Jan'])
})

/** `status` names no Account: a page has those that a test gives. */
const noneNamed = (answer: any) => {
  answer.accounts.items = []
  answer.operator.signedOut.items = []
}
const names = (entries: Record<string, Named>): Partial<Answers> => ({ names: { result: new Map(Object.entries(entries)) } })

test('a label stands for the ref in tasks, Quota and the dialog; without one the ref does', async () => {
  const shown: Answers['shown'] = [
    [
      RUNNING,
      {
        result: workShow(RUNNING, [
          [
            'implement',
            'running',
            [
              ['running', 'claude-code/1'],
              ['running', 'codex/1'],
            ],
          ],
        ]),
      },
    ],
  ]
  const change = (answer: any) => {
    answer.running.items.push({ id: SECOND, workflow: 'development', admittedAt: AT, waiting: 'an Account: claude-code/1 runs 2 of 2 Attempts' })
  }
  const at = await page(
    made(change, { shown, ...names({ 'claude-code/1': { label: 'Night work', email: 'night@example.com' }, 'codex/1': { email: 'day@example.com' } }) }),
  )
  at.turn(false)
  for (const [hash, other] of [
    ['', /Codex 1/],
    ['#tasks?task=shop/csv', /codex\/1/],
  ] as const) {
    assert.match(text(at(hash)), /Night work/, hash)
    assert.match(text(at(hash)), other, hash)
    assert.doesNotMatch(text(at(hash)), /claude-code\/1|example\.com/, hash)
  }
  at.turn(true)
  assert.match(
    text(at.press({ acc: 'claude-code/1' })),
    /^Night work claude-code\/1, night@example\.com Quota 5-hour limit .* Running The export command writes CSV Writing, began /,
  )
  assert.match(text(at.press({ acc: 'codex/1' })), /^Codex 1 codex\/1, day@example\.com Out of quota/)
})

test('a label, email or reset name is shown as text, and a ref or a Project named constructor or __proto__ changes nothing', async () => {
  const bad = '<img src=x onerror="a()">'
  const soon = '2026-01-15T10:00:00.000Z'
  const shown: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }]]
  const at = await page(made(undefined, { shown, ...names({ 'claude-code/1': { label: bad, email: bad, resets: [{ name: bad, until: soon }] } }) }))
  at.turn(false)
  // Home shows the label in its quota, and Tasks in the facts of the opened task.
  for (const html of [at(), at('#tasks?task=shop/csv'), at.press({ acc: 'claude-code/1' })]) {
    assert.ok(!html.includes('<img'), html)
    assert.ok(text(html).includes(bad), html)
  }
  const odd = { label: 'Odd', email: 'odd@example.com', resets: [{ name: 'Odd reset', until: soon }] }
  const plain = await page(made())
  const named = await page(
    made(
      undefined,
      names(
        Object.fromEntries([
          ['constructor', odd],
          ['__proto__', odd],
        ]),
      ),
    ),
  )
  for (const hash of ['', '#tasks']) assert.equal(named(hash), plain(hash), hash)
  // A Worker of such a ref has no label unless the file gives it one.
  const worker = await page(
    made(undefined, { shown: [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'constructor']]]]) }]], ...names({}) }),
  )
  worker.turn(false)
  assert.match(worker('#tasks?task=shop/csv'), /<div>constructor<\/div>/)
  const project = await page(
    made((answer) => {
      answer.todo.items = [{ project: 'constructor', list: listed([item('Lay the floor')]) }]
    }),
  )
  for (const hash of ['#project-constructor', '#tasks']) {
    assert.match(text(project(hash)), /Lay the floor/)
    assert.doesNotMatch(text(project(hash)), /function|native code|not shown/)
    // No list of this Project failed, whatever every object holds under its name.
    assert.doesNotMatch(project(hash), /class="bad"/)
  }
})

test('a limit reset stands in the dialog of its Account until it expires, and in its row of Home only within 48 hours of that, with the year of a date in another one', async () => {
  const at = await page(
    made((answer) => quiet(answer), {
      // Nothing signed out, so that only a reset could make System wait.
      workers: { result: { workers: workerList().workers.filter(({ state }) => state !== 'signed-out') } },
      ...names({
        'claude-code/1': {
          label: 'Night work',
          resets: [
            { name: 'Later', until: '2026-01-17T09:00:00.001Z' },
            { name: 'Soon', until: '2026-01-17T09:00:00.000Z' },
            { name: 'Gone', until: AT },
            { name: 'Open' },
            { name: 'Open' },
            { name: 'This', until: '2026-12-31T10:00:00.000Z' },
            { name: 'Next', until: '2027-01-02T10:00:00.000Z' },
          ],
        },
        'codex/1': { resets: [{ until: '2026-01-17T09:00:00.001Z' }] },
        'codex/9': { label: 'Nobody', resets: [{ name: 'Unknown Account', until: '2026-01-15T10:00:00.000Z' }] },
      }),
    }),
  )
  const all = text(at.press({ acc: 'claude-code/1' }))
  assert.match(
    all,
    /^Night work claude-code\/1 .*Limit resets Later expires 09:00, 17 Jan 1 available Soon expires 09:00, 17 Jan 1 available Open expiry not known 2 available This expires 10:00, 31 Dec 1 available Next expires 10:00, 2 Jan 2027 1 available/,
  )
  assert.match(text(at.press({ acc: 'codex/1' })), /Limit resets Limit reset expires 09:00, 17 Jan 1 available/)
  const home = at()
  assert.match(
    quotaRows(home).get('claude-code/1')!.html,
    /^<span class="nm"><span class="t">Night work<\/span><span class="d">Reset expires Sat 09:00<\/span><\/span>/,
  )
  assert.equal(occurrences('Reset expires', text(home)), 1)
  assert.equal(quotaRows(home).get('codex/1')!.text, 'Codex 1 Paused, back Fri 02:00')
  // That of a website Account stands in its row too.
  const web = await page(
    made((answer) => quiet(answer), {
      workers: { result: { workers: [account('kimi-website/1', 'headroom'), account('kimi-website/2', 'headroom')] } as any },
      ...names({
        'kimi-website/1': { resets: [{ until: '2026-01-17T09:00:00.000Z' }] },
        'kimi-website/2': { resets: [{ until: '2026-01-17T09:00:00.001Z' }] },
      }),
    }),
  )
  assert.match(text(web()), / Kimi Kimi 1 Reset expires Sat 09:00 Kimi 2 Hide emails$/)
  // A reset is nothing that waits for the operator.
  assert.match(text(home), /^Nothing waits for you /)
  for (const shown of [all, text(home)]) assert.doesNotMatch(shown, /Gone|Nobody|Unknown Account/)
})

test('names that could not be read leave the refs on Home, which says why where something more may wait', async () => {
  const at = await page(
    made((answer) => quiet(answer), { workers: { result: { workers: [account('claude-code/1', 'headroom')] } as any }, names: { failed: 'it is not JSON' } }),
  )
  assert.match(text(at()), /^Nothing waits for you .*Claude 1/)
  assert.doesNotMatch(text(at()), /names could not/)
  const more = await page(made((answer) => (answer.operator.asked.omitted = 1), { names: { failed: 'it is not JSON' } }))
  assert.match(text(more()), /Something more may wait The names could not be read: it is not JSON /)
})

const headings = (html: string) => [...html.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/g)].map(([, level, name]) => `${level} ${text(name!)}`)

/** No heading is more than one level under the one before it. */
const noSkip = (html: string, where: string) =>
  headings(html).reduce((above, one) => {
    assert.ok(Number(one[0]) <= above + 1, `${where}: ${headings(html).join(' | ')}`)
    return Number(one[0])
  }, 0)

test('each page and dialog has its headings by level', async () => {
  const at = await page(made(undefined, { workers: { result: accounts() } }))
  assert.deepEqual(headings(at()), ['1 3 things for you', '2 Accounts', '3 Claude', '3 Codex', '3 Kimi', '3 Muse'])
  for (const hash of ['', '#tasks', '#research']) noSkip(at(hash), hash)
  noSkip(`<h1>Home</h1>${at.press({ acc: 'claude-code/1' })}`, 'the dialog of an Account')
  at.turn(false)
  noSkip(at('#tasks'), 'the list with a task beside it')
  noSkip(at(), 'Home with what was chosen beside the list')
})

test('an Account is judged by the windows that had not reset when the page read it, and an end that has passed is not said', async () => {
  const early = '2026-01-15T08:00:00.000Z'
  const over = (read: string, until: string, hours: string, week: number) =>
    page(
      made(
        (answer) => {
          answer.at = read
          answer.accounts.items = []
          answer.operator.signedOut.items = []
        },
        { workers: { result: { workers: [account('codex/1', 'over', { five_hour: win(100, hours), seven_day: win(week) }, { until })] } as any } },
      ),
    )
  // Also read before the reset, and drawn at 09:00, after it.
  for (const [read, at] of [
    ['read after its end', await over(AT, early, '2026-01-15T11:00:00.000Z', 50)],
    ['read before the reset', await over('2026-01-15T07:00:00.000Z', early, early, 50)],
  ] as const) {
    for (const [where, html] of [
      ['Home', at()],
      ['the dialog', at.press({ acc: 'codex/1' })],
    ] as const) {
      assert.doesNotMatch(text(html), /reserve|ceiling|until|back/, `${read}, ${where}`)
      assert.match(text(html), /out of quota/i, `${read}, ${where}`)
    }
  }
  // Read after the reset: the week alone tells.
  assert.match(text((await over(AT, '2026-01-16T00:00:00.000Z', early, 92)).press({ acc: 'codex/1' })), /Kept in reserve until 00:00, 16 Jan/)
})

test('running Works that status left out are said in the dialog of an Account, and tasks on Tasks, in place of saying there are none', async () => {
  const cut = await page(
    made((answer) => {
      answer.running = { items: [], omitted: 3 }
      answer.todo.items = []
      answer.todo.omitted = 2
    }),
  )
  assert.match(text(cut.press({ acc: 'claude-code/1' })), /Running 3 running Works not shown\./)
  cut.press({ project: 'shop' })
  const tasks = text(cut('#tasks'))
  assert.match(tasks, /The task lists of 2 more Projects are not shown\./)
  assert.doesNotMatch(tasks, /No task here/)
  // Also where no running Work is known, and with a Project chosen that has none.
  assert.match(tasks, / Running 3 running Works not shown\. /)
  // Also beside the Works it does show.
  const some = await page(
    made((answer) => {
      answer.running.omitted = 3
    }),
  )
  assert.match(text(some('#tasks')), / Running 1 The export command writes CSV Running 3 running Works not shown\. /)
  // A list that was cut to nothing.
  const short = await page(
    made((answer) => {
      answer.todo.items[0].list = { items: [], omitted: 4, omittedNotDone: 4, doneEarlier: 0 }
    }),
  )
  short.press({ project: 'shop' })
  assert.equal(text(short('#tasks')).split('4 more tasks not shown.').length, 2)
  assert.doesNotMatch(text(short('#tasks')), /No task here/)
})

test('a Check on a Work that was not read one by one is not said to be waited for', async () => {
  const at = await page(
    made((answer) => {
      answer.running.items[0].waiting = 'the Check "check" on 1a2b3c4d5e6f'
    }),
  )
  assert.match(text(at('#tasks')), /The export command writes CSV At the Check /)
  assert.doesNotMatch(text(at('#tasks')), /Waiting for/)
})

test('with worker.list failed, Home says that the quota is not known, and still has the sign-in that status lists', async () => {
  const at = await page(
    made(
      (answer) => {
        answer.operator.asked.items = []
      },
      { workers: { failed: 'no' } },
    ),
  )
  const home = at()
  assert.match(text(home), /^1 thing for you Sign in Gemini 2 6 h ago Accounts Release aaaaaaa The quota is not known\.$/)
  assert.match(text(at.press({ acc: 'gemini-website/2' })), /^Gemini 2 gemini-website\/2 Signed out, seen 6 h ago The Accounts are not known\. Running/)
  // Of one that only `status` names, the others being known, and without a time.
  const only = await page(
    made((answer) => {
      quiet(answer)
      answer.operator.signedOut.items = [{ account: 'codex/9' }]
    }, noAccounts),
  )
  assert.match(text(only()), /^1 thing for you Sign in Codex 9 Accounts /)
  assert.match(text(only.press({ acc: 'codex/9' })), /^Codex 9 codex\/9 Signed out Running /)
})

test('a login refused since the page was started again is sent with the new token by the next press, in the mode that has an Origin', async () => {
  const shown = { ...made(), logins: 'first' }
  const sent: string[] = []
  const modes: unknown[] = []
  const at = await page(shown, {
    login: async ({ token }, options) => {
      sent.push(token)
      // In another mode than the default the browser may send no Origin.
      modes.push((options as { mode?: string }).mode)
      return token === shown.logins ? { status: 200, body: { said: 'Signed in.', at: AT } } : { status: 403, body: { refused: 'this page was started again' } }
    },
  })
  shown.logins = 'second'
  at.press({ acc: 'gemini-website/2' })
  for (const says of ['this page was started again', 'Signed in.']) {
    at.press({ login: 'gemini-website/2' })
    await at.settle()
    assert.equal(at.byId('lsaid').textContent, says)
  }
  assert.deepEqual(
    [sent, modes],
    [
      ['first', 'second'],
      [undefined, undefined],
    ],
  )
})

test('with Hide emails on, no email is in the text of any page or dialog, also after a reload', async () => {
  const mail = (name: string) => `${name}@example.com`
  const shown: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }]]
  const research = researchList()
  Object.assign(research.results[0]!, { title: `Ask ${mail('research')}`, conclusion: `By ${mail('answer')}.` })
  const schedules = hostStatus()
  schedules.schedules[0]!.trouble = [{ kind: 'failing', since: AT, message: mail('trouble') }]
  const view = made(
    (answer) => {
      answer.running.items[0].title = `Mail ${mail('title')}, and <${mail('second')}>`
      answer.running.items[0].project = mail('project')
      answer.todo.items = [
        {
          project: mail('project'),
          list: {
            items: [{ id: 'a', title: mail('task'), when: 'now', state: 'to do', because: `mailto:${mail('because')}` }],
            omitted: 0,
            omittedNotDone: 0,
            doneEarlier: 0,
          },
        },
        { project: mail('other'), unknown: 'TODO.yml is not YAML' },
      ]
      answer.operator.asked.items = [{ project: mail('project'), text: `- write ${mail('note')} of PR 41`, omitted: 0 }]
      // System cuts a long text, also inside an address.
      answer.operator.asked.unknown = `${mail('reason')} refused cut@example.c…`
      Object.assign(answer.host, { notMounted: { items: [`${mail('host')}, for "web desk"@example.com`], omitted: 0 } })
      answer.pullRequests.items[0].open.items[0].title = `Keep pkg@1.2.3, actions/checkout@v4, not ${mail('pull')}`
    },
    {
      shown,
      research: { result: research },
      host: { result: schedules },
      ...names({
        'claude-code/1': { label: `Of ${mail('label')}`, email: mail('night'), resets: [{ name: mail('reset'), until: '2026-01-15T10:00:00.000Z' }] },
        // Neither is found by the form of an address: an email and a label that holds one are hidden all the same.
        'codex/1': { label: '"night desk"@example.com', email: 'at example.com' },
        'gemini-website/2': { label: 'Web', email: '"web desk"@example.com' },
      }),
    },
  )
  const storage = new Map<string, string>()
  const everything = (at: Awaited<ReturnType<typeof page>>) => {
    const seen: string[] = []
    for (const width of [1280, 800]) {
      at.turn(false, width)
      for (const hash of ['', '#tasks', '#research']) {
        at(hash)
        seen.push(at.chrome())
      }
    }
    const presses: Record<string, string>[] = [
      ...waiting(at('')).flatMap(({ wait }) => (wait === undefined ? [] : [{ wait: wait as string }])),
      { acc: 'claude-code/1' },
      { acc: 'codex/1' },
      { acc: 'gemini-website/2' },
      { answer: research.results[0]!.work },
    ]
    for (const press of presses) seen.push(at.press(press))
    const html = seen.join(' ')
    return `${text(html)} ${(html.match(/(?:value|aria-label)="[^"]*"/g) ?? []).join(' ')}`
  }
  const open = await page(view, { storage })
  assert.match(open(), /<button data-hide="1" role="switch" aria-checked="false">Hide emails<\/button>/)
  assert.match(everything(open), /night@example\.com/)
  open.press({ hide: '1' })
  assert.match(open(), /aria-checked="true">Hide emails/)

  for (const at of [open, await page(view, { storage })]) {
    const all = everything(at)
    assert.doesNotMatch(all, /[\w.]+@example\.com|desk("|&#34;)@|at example\.com|cut@/)
    assert.match(all, /Keep pkg@1\.2\.3, actions\/checkout@v4, not hidden/)
    // The email of an Account, a label that holds one and a title all read "hidden".
    assert.match(text(at.press({ acc: 'claude-code/1' })), /^hidden claude-code\/1, hidden /)
    assert.match(text(at.press({ acc: 'gemini-website/2' })), /^Web gemini-website\/2, hidden /)
    // A Project is also a key, by which the page finds why its task list is not known.
    assert.match(text(at('#tasks')), /hidden: TODO\.yml is not YAML/)
  }
  // It can be turned off also while no Account is known.
  const unknown = await page(made(undefined, { workers: { failed: 'no' } }), { storage })
  assert.match(unknown(), /<button data-hide="1" role="switch" aria-checked="true">/)
  open.press({ hide: '1' })
  assert.match(text(open.press({ acc: 'claude-code/1' })), /night@example\.com/)
})

test('with Hide emails on, an address that a report or an answer writes with escapes is nowhere in the page, and with it off it is read', async () => {
  const source = [
    '# Of head\\@example.com',
    '',
    'Ask word\\@example.com, dot@example\\.com, all\\_of\\-it\\@my\\-shop\\.example\\.com, twice\\\\@example.com and `code\\@example.com`.',
    '',
    '[To label\\@example.com](https://example.com/?to=address\\@example.com) https://example.com/?to=bare\\@example.com',
    '',
    'The Account night\\_desk\\@local, a cut cut\\@example\\.c… and \\*not\\* C:\\dir\\a@example.com.',
    '',
    '```',
    'block\\@example.com',
    '```',
  ].join('\n')
  const note = `${source}\n\nA source[^1] and more[^2].\n\n| cell\\@example.com |\n|---|\n\n[^1]: [title\\@example.com](https://example.com/?to=source\\@example.com), opened 2026-01-02\n[^2]: See foot\\@example.com`
  const words = ['head', 'word', 'dot', 'it', 'label', 'address', 'bare']
  for (const on of ['', '1']) {
    const storage = new Map([['hide-emails', on]])
    const view = { ...scheduled(), learning: learning(note), accounts: [{ ...made().accounts[0]!, email: 'night_desk@local' }] }
    const report = await page(view, { storage, hash: topicAt('shop', 'retries') })
    report.turn(false, 1440)
    const reads = (at: Awaited<ReturnType<typeof page>>, id: string) => plain(at.byId(id).innerHTML)
    const drawn = reads(report, 'view')
    report.press({ foot: '1-1' })
    const pop = reads(report, 'pop')
    const at = await page(view, { storage, whole: async () => ({ body: { text: source } }) })
    at('#research')
    at.press({ answer: 'w-0000000000000005' })
    await at.settle()
    const answer = reads(at, 'whole')
    if (on) {
      for (const html of [drawn, pop, answer]) {
        assert.doesNotMatch(html, /\w\\*@|@\w/)
        assert.doesNotMatch(html, /word|all_of|night_desk|address|my-shop/)
      }
      // What is no address stays as it is written, and a link is still one.
      assert.match(answer, /<a href="https:\/\/example\.com\/hidden">.* a cut hidden and \*not\* C:\\dir\\hidden\./s)
      continue
    }
    for (const html of [drawn, answer]) {
      for (const word of words) assert.match(html, new RegExp(`\\b${word}@(?:example|my-shop\\.example)\\.com`), word)
      for (const as of ['night_desk@local', 'twice\\@example.com', 'code\\@example.com', 'block\\@example.com']) assert.ok(html.includes(as), as)
      assert.match(html, /<a href="https:\/\/example\.com\/\?to=address@example\.com">/)
    }
    assert.match(drawn, /title@example\.com.*foot@example\.com/s)
    assert.match(pop, /title@example\.com.*href="https:\/\/example\.com\/\?to=source@example\.com"/s)
  }
})

const RUNS: Answers['shown'] = [
  [RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'codex/1']]]]) }],
  [SECOND, { result: workShow(SECOND, [['implement', 'running', [['running', 'claude-code/1']]]]) }],
]
/** The second Project is another one, which nothing else names either. */
const filtered = (second = 'library') =>
  made(
    (answer) => {
      if (second !== 'library') answer.running.items = answer.operator.asked.items = []
      answer.todo.items = [
        {
          project: 'shop',
          list: listed([
            item('Cut', { state: 'in progress', because: `${RUNNING} runs` }),
            item('Bake', { state: 'in progress', when: 'after-stable', because: `${SECOND} runs` }),
            item('Ask', { state: 'waiting', because: 'a word' }),
            item('Dig', { when: 'after-stable' }),
          ]),
        },
        { project: second, list: listed([item('Sort')]) },
      ]
    },
    { shown: RUNS },
  )

test('a reason written by hand is marked, one from Works or pull requests is not, and an unknown state says it could not be checked; only the pull request the view names is a link in one', async () => {
  const at = await page(
    made((answer) => {
      answer.todo.items[0].list.items = [
        item('Ask', { state: 'waiting', because: 'a word from the operator' }),
        item('Old', { state: 'done', because: 'done on 2026-01-02, says the list; its last Work failed' }),
        item('Merged', { state: 'done', because: '#12 is merged, the last on 2026-01-02' }),
        item('Named', { because: 'item#41 and #41 wait for #41…' }),
        item('Lost', { state: 'unknown', because: 'gh is not signed in' }),
      ]
    }),
  )
  // What an opened task says of it, in sentences.
  const row = (title: string) => {
    at.go(linkOf(at('#tasks'), title))
    const { says } = standing(at.dialog().innerHTML)
    at.dialog().close()
    return says ?? ''
  }
  assert.match(row('Ask'), /A word from the operator\. Written by hand/)
  assert.match(row('Old'), /Its last Work failed\. Written by hand/)
  assert.match(row('Lost'), /Could not be checked: gh is not signed in/)
  for (const title of ['Merged', 'Lost']) assert.doesNotMatch(row(title), /Written by hand/)
  for (const title of ['Ask', 'Old', 'Merged']) assert.doesNotMatch(row(title), /Could not be checked/)
  // Not item#41, nor a number that was cut.
  at.go(linkOf(at('#tasks'), 'Named'))
  const [, reason] = /<p class="d stands">([\s\S]*?)<\/p>/.exec(at.dialog().innerHTML)!
  assert.equal(occurrences('<a href="https://example.com/shop/pull/41">', reason!), 1)
})

test('each usage meter of an Account with a ceiling under 100 has its mark there and says it', async () => {
  const windows = { five_hour: { percentUsed: 9 }, seven_day: { percentUsed: 38 } }
  const shown: any = {
    ...made(noneNamed, {
      workers: {
        result: {
          workers: [
            ...[
              ['codex/1', 50],
              ['codex/2', undefined],
              ['codex/3', 100],
            ].map(([ref, quotaCeilingPercent]) => ({
              ref,
              runtime: 'codex',
              capabilities: [],
              state: 'headroom',
              quota: { observedAt: AT, windows },
              quotaCeilingPercent,
            })),
          ],
        } as any,
      },
    }),
  }
  const at = await page(shown)
  const [half, none, whole] = [1, 2, 3].map((n) => at.press({ acc: `codex/${n}` })) as [string, string, string]
  assert.equal(half.split('<b data-c="50"></b>').length, 3)
  assert.equal(text(half).split('System stops at 50%').length, 3)
  for (const html of [none, whole]) assert.doesNotMatch(html, /data-c=|System stops/)
  at.press({ acc: 'codex/1' })
  assert.deepEqual(
    at.placed('b[data-c]'),
    Array.from({ length: 2 }, () => ({ left: '50%' })),
  )
})

test('the free resets of a reading replace those of the names file, none left included, and those not named are counted', async () => {
  const soon = '2026-01-16T09:00:00.000Z'
  const account = (ref: string, resets?: object) => ({
    ref,
    runtime: 'codex',
    capabilities: [],
    state: 'headroom',
    quota: { observedAt: AT, windows: {}, resets },
  })
  const file = { resets: [{ name: 'Of the file', until: soon }] }
  const at = await page(
    made(noneNamed, {
      workers: {
        result: {
          workers: [
            account('codex/1', { available: 5, known: [{ name: 'Weekly reset', until: soon }, { name: 'Kept' }, { name: 'Past', until: AT }] }),
            account('codex/2', { available: 0, known: [] }),
            account('codex/3'),
          ],
        } as any,
      },
      ...names({ 'codex/1': file, 'codex/2': file, 'codex/3': file }),
    }),
  )
  const [some, none, without] = [1, 2, 3].map((n) => text(at.press({ acc: `codex/${n}` }))) as [string, string, string]
  assert.match(
    some,
    /Limit resets Weekly reset expires 09:00, 16 Jan 1 available Kept does not expire 1 available Limit reset expiry not known 2 available Running/,
  )
  assert.doesNotMatch(none, /Limit reset|Of the file/)
  assert.match(without, /Limit resets Of the file expires 09:00, 16 Jan 1 available/)
})

/** The view with one list of the Project "shop", as `todo.list` gives it. */
const lists = (items: object[], more: object = {}, change?: (answer: any) => void) =>
  made(
    (answer) => {
      answer.todo.items = [{ project: 'shop', list: listed([]) }]
      change?.(answer)
    },
    { lists: [['shop', { result: { project: 'shop', doneEarlier: 0, items: items.map((one) => ({ works: [], pulls: [], ...one })) } as any }]], ...more },
  )
/** Without a running Work, which is a task of its own where no item holds it. */
const noneRuns = (answer: any) => {
  answer.running.items = []
}
const ref = (n: number) => `w-${String(n).padStart(16, '0')}`
/** The address a title of the page links to. */
const linkOf = (html: string, title: string) => new RegExp(`<a class="card" title="${title}" href="(#[^"]*\\?task=[^"]*)"[^>]*>`).exec(html)![1]!

/** A Work as the route answers it, from a `work.show` of these steps. */
const shownWork = (n: number, steps: Parameters<typeof workShow>[1], change: (work: any) => void = () => {}, title = `Title ${n}`) => {
  const work: any = workShow(ref(n), steps)
  Object.assign(work, { status: 'succeeded', updatedAt: '2026-01-15T09:05:00.000Z' })
  change(work)
  return detail(work, title)
}

/** The page with the dialog open of a task that has this Work, which its list gives this status. */
const opensTask = async (work: ReturnType<typeof detail>, status: string) => {
  const at = await page(lists([item('a', { works: [{ id: work.id, workflow: 'development', status }] })]), {
    item: async () => ({ status: 200, body: { works: [work] } }),
  })
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  return at
}

/** The groups of the list of Tasks: the heading with its number, whether it is open, and the names in it. */
const grouped = (html: string) =>
  [...html.matchAll(/<details class="g" id="col-\w+" data-note="[^"]*"( open)?><summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g)].map(
    ([, open, heading, held]) => ({
      heading: text(heading!),
      open: !!open,
      names: [...held!.matchAll(/<span data-fit="" class="t">([^<]*)<\/span>/g)].map(([, name]) => plain(name!)),
    }),
  )
/** The rows of the list of Tasks as they are read. */
const taskRows = (html: string) => [...html.matchAll(/<a class="card"[^>]*>([\s\S]*?)<\/a>/g)].map(([, row]) => text(row!))
/** The one row that is marked as chosen. */
const current = (html: string) => [...html.matchAll(/<a class="card"[^>]* aria-current="true"[^>]*>([\s\S]*?)<\/a>/g)].map(([, row]) => text(row!))
/** The rows of a task with several changes: the state that gives each its colour, its line, and whether it is open. */
const changesOf = (html: string) =>
  [...html.matchAll(/<details class="work step" data-note="work [^"]*"( open)?><summary>([\s\S]*?)<\/summary>/g)].map(([, open, line]) => [
    /<span class="st (\w*)">/.exec(line!)?.[1] ?? '',
    text(line!),
    !!open,
  ])
const oneWork = (n: number, status = 'succeeded', more: object = {}) => ({ id: ref(n), workflow: 'development', status, ...more })
const pullAt = (number: number, state = 'open') => ({ repository: 'example/shop', number, state })

test('Tasks is one list in groups, in their order and with their numbers, those that can wait folded; each shows 8 tasks and a button for the rest, and a fold stays over a read; one stalled or not known stands with a sign behind those that move, and with all merged it is said to be merged', async () => {
  const items = [
    item('Off', { when: 'after-stable' }),
    item('Lost', { state: 'unknown', pulls: [pullAt(7)] }),
    item('End', { state: 'done' }),
    item('Ask', { state: 'waiting' }),
    ...Array.from({ length: 11 }, (_, n) => item(`T${n}`)),
    item('Stop', { state: 'in progress', when: 'before-02-01', because: `the result of its last Work ${ref(3)} was not published`, works: [oneWork(6)] }),
    item('Bake', { state: 'in progress' }),
    item('Merge', { state: 'in progress', pulls: [pullAt(41)] }),
  ]
  const asks = (answer: any) => {
    answer.operator.asked.items = [{ project: 'shop', text: '- May PR 41 be merged? Recommend: yes.', omitted: 0 }]
  }
  const at = await page(lists(items, {}, asks))
  const eight = Array.from({ length: 8 }, (_, n) => `T${n}`)
  for (const phone of [false, true]) {
    at.turn(phone)
    assert.deepEqual(
      grouped(at('#tasks')).map(({ heading, open, names }) => [heading, open, names]),
      [
        ['Running 1', true, ['The export command writes CSV']],
        ['Waits for you 1', true, ['Merge']],
        ['In progress 3', true, ['Bake', 'Stop', 'Lost']],
        ['Waiting 1', false, ['Ask']],
        ['To do 11', true, eight],
        ['Later 1', false, ['Off']],
        ['Done 1', false, ['End']],
      ],
    )
  }
  // One that moves is chosen before one that is stalled, also where only the second has a Work.
  at.turn(false)
  assert.deepEqual(current(at('#tasks')), ['The export command writes CSV Running'])
  at.turn(true)
  // The sign stands before the fact of the row, which gives way as a whole where there is no room for both.
  assert.deepEqual(taskRows(at('#tasks')).slice(2, 5), ['Bake', 'Stop Stalled Before 1 Feb', 'Lost Not known PR 7'])
  const signs = [...at('#tasks').matchAll(/<span class="ends"><span class="st (\w+)">([^<]*)<\/span>/g)].map(([, kind, word]) => [kind, word])
  assert.deepEqual(signs, [
    ['failed', 'Stalled'],
    ['unknown', 'Not known'],
  ])
  assert.doesNotMatch(STYLE, /\.st\.unknown/)
  assert.match(declared('.ends'), /display:flex;flex-wrap:wrap;.*max-width:50%;height:1\.35em;overflow:hidden/)
  // What Waiting and Later mean and what Done counts is a line below their heading, so it folds with them; no other place says it.
  const lines = {
    waiting: 'Starts by hand once the thing named is there.',
    later: 'Put aside on purpose, not planned yet.',
    done: 'Listed tasks, the last 7 days.',
  }
  // It is as far from the first row as from the heading: in the wide layout, on a phone and under a finger.
  assert.equal(declared('.g>summary+.d'), 'margin-top:4px;margin:0 0 6px;margin:0 0 6px')
  for (const [k, line] of Object.entries(lines)) {
    const group = () => new RegExp(`<details class="g" id="col-${k}"[^>]*>(?:(?!</details>)[\\s\\S])*</details>`).exec(at('#tasks'))![0]
    const held = `</h2></summary><p class="d">${line}</p><a class="card"`
    assert.ok(group().includes(held), group())
    assert.doesNotMatch(group(), /^<details[^>]* open>/)
    at.emit('toggle', { dataset: { note: `group ${k}` }, open: true })
    at.press({ now: '1' })
    await at.settle()
    assert.match(group(), /^<details[^>]* open>/)
    assert.ok(group().includes(held), group())
    at.emit('toggle', { dataset: { note: `group ${k}` }, open: false })
    at.press({ now: '1' })
    await at.settle()
    assert.equal(occurrences(line, at('#tasks')), 1)
  }
  assert.match(at('#tasks'), /<button data-more="todo">Show 3 more<\/button>/)
  const open = (heading: string) => grouped(at('#tasks')).find((one) => one.heading.startsWith(heading))!.open
  at.emit('toggle', { dataset: { note: 'group todo' }, open: false })
  at.emit('toggle', { dataset: { note: 'group done' }, open: true })
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual([open('To do'), open('Done'), open('In progress'), open('Later')], [false, true, true, false])
  // The button goes with its press: the focus is on the first row that the press brought.
  const focused: string[] = []
  at.byId('view').querySelectorAll = (selector: string) => {
    const [, state] = /^#col-(\w+) /.exec(selector)!
    return titles(at.byId('view').innerHTML.split(`id="col-${state}"`)[1]!.split('</details>')[0]!).map((title) => ({
      id: title,
      focus: () => focused.push(title),
    }))
  }
  at.press({ more: 'todo' })
  assert.deepEqual(focused, ['T8'])
  assert.doesNotMatch(at('#tasks'), /data-more/)
  assert.equal(grouped(at('#tasks')).find(({ heading }) => heading === 'To do 11')!.names.length, 11)
  const whole = await page(lists(items, {}, asks))
  // A task of each state is found by its name, and its address opens it with its state.
  whole.turn(true)
  for (const [name, state] of Object.entries({
    Bake: 'In progress',
    Stop: 'Stalled',
    Lost: 'Not known',
    Ask: 'Waiting',
    T9: 'To do',
    Off: 'Later',
    End: 'Done',
  })) {
    whole('#tasks')
    whole.emit('input', { id: 'find', value: name })
    assert.deepEqual(titles(whole('#tasks')), [name])
    whole.go(linkOf(whole('#tasks'), name))
    assert.ok(text(whole.dialog().innerHTML).startsWith(`shop ${name} `), text(whole.dialog().innerHTML))
    assert.deepEqual(standing(whole.dialog().innerHTML).facts[0], state, name)
    whole.dialog().close()
  }
  // Where every pull request is merged and nothing further is linked nothing is stuck; where the last Work failed it is, or where one is not merged.
  const landed = { state: 'in progress', because: '#7 is merged; nothing further is linked' }
  const failed = `its last Work ${ref(4)} failed; #7 is merged`
  const over = await page(
    lists(
      [
        item('Landed', { ...landed, works: [oneWork(1)], pulls: [pullAt(7, 'merged')] }),
        item('Failed', { ...landed, because: failed, works: [oneWork(4, 'failed')], pulls: [pullAt(7, 'merged')] }),
        item('Closed', { ...landed, works: [oneWork(1)], pulls: [pullAt(7, 'merged'), pullAt(8, 'closed')] }),
        item('Stopped', {
          ...landed,
          because: `its last Work ${ref(5)} was cancelled; #7 is merged`,
          works: [oneWork(5, 'cancelled')],
          pulls: [pullAt(7, 'merged')],
        }),
        item('Kept', {
          ...landed,
          because: `the result of its last Work ${ref(6)} was not published; #7 is merged`,
          works: [oneWork(6)],
          pulls: [pullAt(7, 'merged')],
        }),
        // The newest is a review that failed, which the reason does not name; then one that is newer than the Work that failed.
        item('Unread', { ...landed, works: [oneWork(4, 'failed'), oneWork(1)], pulls: [pullAt(7, 'merged')] }),
        item('Read', { ...landed, because: failed, works: [oneWork(3), oneWork(4, 'failed')], pulls: [pullAt(7, 'merged')] }),
      ],
      {},
      noneRuns,
    ),
  )
  assert.deepEqual(taskRows(over('#tasks')), [
    'Landed Merged',
    'Failed Stalled Failed',
    'Closed Stalled',
    'Stopped Stalled',
    'Kept Stalled',
    'Unread Stalled Failed',
    'Read Stalled',
  ])
  assert.match(over('#tasks'), /<span class="st ">Merged<\/span>/)
  for (const [name, state, says, colour] of [
    ['Landed', 'Merged', 'The list does not say what comes next.', false],
    ['Failed', 'Stalled', 'Its last Work failed.', true],
    ['Closed', 'Stalled', 'The list does not say what comes next.', true],
    ['Stopped', 'Stalled', 'Its last Work was cancelled.', true],
    ['Kept', 'Stalled', 'The result of its last Work was not published.', true],
  ] as const) {
    over.go(linkOf(over('#tasks'), name))
    await over.settle()
    const html = over.dialog().innerHTML
    assert.deepEqual([standing(html).facts[0], standing(html).says], [state, says], name)
    assert.equal(html.includes(`<span class="bad">${state}</span>`), colour, name)
    assert.doesNotMatch(text(html + over('#tasks')), /Due now/)
    over.dialog().close()
  }
  // A group without a task is not there, and what is not shown is still said.
  const few = await page(lists([item('a')], {}, (answer) => (asks(answer), (answer.running.items = []))))
  assert.deepEqual(
    grouped(few('#tasks')).map(({ heading }) => heading),
    ['To do 1'],
  )
  const early = await page(
    made((answer) => {
      answer.todo.items = [{ project: 'shop', list: { ...listed([item('a')], 2), doneEarlier: 4 } }]
      answer.todo.omitted = 1
    }),
  )
  assert.match(text(early('#tasks')), /To do 1 A 2 more tasks not shown\. The task lists of 1 more Project are not shown\.$/)
  // How many are older is said at the end of the group Done alone, which a press unfolds.
  for (const [older, says] of [
    [1, '1 older task is not shown.'],
    [4, '4 older tasks are not shown.'],
  ] as const) {
    const gone = await page(
      made((answer) => {
        answer.todo.items = [{ project: 'shop', list: { ...listed([item('a'), item('End', { state: 'done' })]), doneEarlier: older } }]
      }),
    )
    const html = gone('#tasks')
    assert.match(html, new RegExp(`<details class="g" id="col-done" data-note="group done"><summary>.*?</summary>.*<p class="d gap">${says}</p></details>`))
    assert.equal(occurrences(' older ', text(html)), 1)
  }
  // A folded heading is a press like every other: large under a finger.
  assert.ok(STYLE.includes(':is(#view,#dlg) summary{min-height:44px}'))
})

test('the group Running comes first, with each task of which a Work runs and each running Work of no task, the newest first, each with its step; one that reads an open pull request is named after that, and those that were left out are counted there', async () => {
  const reads = (number: number) => ({ number, url: `https://example.com/shop/pull/${number}` })
  const running = (answer: any) => {
    const work = (n: number, title: string, more: object = {}) => ({
      id: ref(n),
      title,
      workflow: 'development',
      project: 'shop',
      admittedAt: `2026-01-15T08:0${n}:00.000Z`,
      ...more,
    })
    answer.running = {
      items: [
        work(1, 'Of a task'),
        work(2, 'Alone. More of it.'),
        work(3, 'Read the change', { workflow: 'review' }),
        work(4, 'Waits', { waiting: 'a free Slot' }),
        work(5, 'Of another', { project: 'library', waiting: 'the Check "check"' }),
      ],
      omitted: 2,
    }
    answer.operator.asked.items = [{ project: 'shop', text: '- May PR 41 be merged? Recommend: yes.', omitted: 0 }]
  }
  const steps: Answers['shown'] = [1, 2, 3].map((n) => [
    ref(n),
    { result: workShow(ref(n), [[n === 1 ? 'check-1' : n === 2 ? 'implement' : 'review', 'running', [['running', 'codex/1']]]]) },
  ])
  const works = { result: { works: [{ id: ref(3), status: 'running' as const, admittedAt: AT, reviews: reads(41) }] } }
  const items = [
    item('Mine', { state: 'in progress', works: [oneWork(1, 'running')] }),
    item('Asks', { state: 'in progress', works: [oneWork(4, 'running')], pulls: [pullAt(41)] }),
    item('Idle'),
  ]
  /** The rows of each group. */
  const held = (html: string) =>
    html
      .split('<details class="g" id="col-')
      .slice(1)
      .map((one) => [
        text(/<h2>[\s\S]*?<\/h2>/.exec(one)![0]),
        ...[...one.matchAll(/<(?:a|div) class="card"[^>]*>([\s\S]*?)<\/(?:a|div)>/g)].map(([, row]) => text(row!)),
      ])
  const at = await page(lists(items, { shown: steps, works }, running))
  for (const phone of [false, true]) {
    at.turn(phone)
    assert.deepEqual(held(at('#tasks')), [
      ['Running 4', 'Mine Check 2', 'Of another At the Check', 'A receipt shows the tax Review PR 41', 'Alone. More of it Writing'],
      ['Waits for you 1', 'Asks Waiting'],
      ['To do 1', 'Idle'],
    ])
  }
  assert.match(at('#tasks'), /<p class="d gap">2 running Works not shown\.<\/p><\/details><details class="g" id="col-waits"/)
  assert.match(at('#tasks'), /<a class="card" title="A receipt shows the tax" href="#tasks\?task=shop\/w-0{15}3">/)
  // One of no task is found as a task is.
  for (const [typed, row] of [
    ['mine', 'Mine Check 2'],
    ['alone', 'Alone. More of it Writing'],
  ] as const) {
    at.emit('input', { id: 'find', value: typed })
    assert.deepEqual(held(at.byId('found').innerHTML), [['Running 1', row]])
  }
  // One of no list has no place where it waits for an answer, so it says the same once it is open.
  const opened = await page(lists(items, { shown: steps, works }, running))
  opened.go(`#tasks?task=shop/${ref(3)}`)
  await opened.settle()
  assert.equal(standing(opened.dialog().innerHTML).facts[0], 'In progress')
  // With the list of `status` alone the reason of a task names its Work, which then is no row of its own.
  const older = await page(
    made(
      (answer) => {
        running(answer)
        answer.running.items.splice(2)
        answer.running.omitted = 0
        answer.todo.items = [{ project: 'shop', list: listed([item('Mine', { state: 'in progress', because: `${ref(1)} runs` })]) }]
      },
      { shown: steps },
    ),
  )
  assert.deepEqual(held(older('#tasks')), [['Running 2', 'Mine Check 2', 'Alone. More of it Writing']])
  // A press on "Show more" leads to the first row that it brought, also one of no task.
  const long = await page(
    lists([], {}, (answer) => {
      answer.running.items = Array.from({ length: 10 }, (_, n) => ({
        id: ref(n + 1),
        title: `Alone ${n}`,
        workflow: 'development',
        project: 'shop',
        admittedAt: `2026-01-15T08:0${9 - n}:00.000Z`,
      }))
    }),
  )
  long.turn(true)
  long('#tasks')
  const focused: string[] = []
  long.byId('view').querySelectorAll = () =>
    [...long.byId('view').innerHTML.matchAll(/<a class="card"[^>]* href="([^"]*)">([\s\S]*?)<\/a>/g)].map(([, href, row]) => ({
      tagName: 'A',
      dataset: {},
      getAttribute: () => href,
      focus: () => focused.push(text(row!)),
    }))
  long.press({ more: 'running' })
  assert.deepEqual(focused, ['Alone 8 Running'])
  // Where none that is known is of this Project, those that were left out may be.
  const cut = await page(
    lists([item('Idle')], {}, (answer) => {
      answer.running = { items: [], omitted: 1 }
    }),
  )
  assert.match(text(cut('#tasks')), /^Tasks Running 1 running Work not shown\. To do 1 Idle$/)
})

test('a task waits for the operator while an open pull request of it is named by a question of the same Project, and stands in no other group', async () => {
  const waits = async (question: string, pulls: object[], { project = 'shop', change = (_: any) => {}, older = false } = {}) => {
    const one = item('Merge', { state: 'in progress', because: '#41 is open' })
    const ask = (answer: any) => {
      answer.operator.asked.items = [{ project, text: `- ${question}`, omitted: 0 }]
      if (older) answer.todo.items[0].list.items = [one]
      change(answer)
    }
    const at = await page(older ? made(ask) : lists([{ ...one, pulls }], {}, ask))
    return grouped(at('#tasks'))
      .filter(({ names }) => names.includes('Merge'))
      .map(({ heading }) => heading)
  }
  const asks = 'May PR 41 be merged? Recommend: yes.'
  assert.deepEqual(await waits(asks, [pullAt(41)]), ['Waits for you 1'])
  assert.deepEqual(await waits(asks, [pullAt(7, 'merged'), pullAt(41)]), ['Waits for you 1'])
  // Without the whole list, the reason and the open pull requests tell.
  assert.deepEqual(await waits(asks, [], { older: true }), ['Waits for you 1'])
  assert.deepEqual(await waits(asks, [pullAt(41, 'merged')]), ['In progress 1'])
  assert.deepEqual(await waits(asks, [pullAt(41)], { project: 'library' }), ['In progress 1'])
  assert.deepEqual(await waits('Shall the shop close early? Recommend: no.', [pullAt(41)]), ['In progress 1'])
  // The same number of another repository is another pull request.
  const other = (answer: any) => {
    answer.pullRequests.items.push({
      repository: 'example/other',
      open: { items: [{ number: 41, title: 'Other', url: 'https://github.com/example/other/pull/41', draft: false, checks: 'passed' }], omitted: 0 },
    })
  }
  assert.deepEqual(await waits('May example/other#41 be merged? Recommend: yes.', [pullAt(41)], { change: other }), ['In progress 1'])
  assert.deepEqual(await waits('May example/shop#41 be merged? Recommend: yes.', [pullAt(41)], { change: other }), ['Waits for you 1'])
})

test('the row of a task is its dot, its name and one fact at most: the step that runs, else a failed CI, a last Work that failed, its open pull request, the day it is due', async () => {
  const all = { state: 'in progress', when: 'before-02-01' }
  const items = [
    item('CI', { ...all, works: [oneWork(4, 'failed')], pulls: [pullAt(42)] }),
    item('Mends', { ...all, works: [oneWork(1, 'running')], pulls: [pullAt(42)] }),
    item('Runs', { ...all, works: [oneWork(4, 'failed'), oneWork(1, 'running')], pulls: [pullAt(41)] }),
    item('Checks', { ...all, works: [oneWork(2, 'running')] }),
    item('Begins', { ...all, works: [oneWork(5, 'running')] }),
    item('Fails', { ...all, works: [oneWork(4, 'failed'), oneWork(6)], pulls: [pullAt(41)] }),
    item('Mended', { ...all, works: [oneWork(6), oneWork(4, 'failed')], pulls: [pullAt(7, 'merged'), pullAt(41)] }),
    item('Due', all),
    item('Now', { state: 'in progress' }),
    item('Stable', { state: 'in progress', when: 'before-stable' }),
    item('Ended', { state: 'done', when: 'before-02-01', works: [oneWork(4, 'failed')] }),
  ]
  const shown = lists(items, { shown: [[RUNNING, RUNS[0]![1]]] }, (answer) => {
    answer.running.items.push({ id: SECOND, workflow: 'development', project: 'shop', admittedAt: AT, waiting: 'the Check "check"' })
    answer.pullRequests.items[0].open.items.push({ number: 42, title: 'Red', url: 'https://github.com/example/shop/pull/42', draft: false, checks: 'failing' })
  })
  const at = await page(shown)
  for (const phone of [false, true]) {
    at.turn(phone)
    at.press({ more: 'progress' })
    assert.deepEqual(taskRows(at('#tasks')), [
      'Mends Writing',
      'Runs Writing',
      'Checks At the Check',
      'Begins Running',
      'CI CI failed',
      'Fails Failed',
      'Mended PR 41',
      'Due Before 1 Feb',
      'Now',
      'Stable',
      'Ended',
    ])
  }
  assert.ok(
    [...at('#tasks').matchAll(/<a class="card"[^>]*>([\s\S]*?)<\/a>/g)].every(([, row]) => dots(row!).length === 1 && occurrences('class="st', row!) <= 1),
  )
  // Only what failed and what runs has a colour.
  assert.deepEqual(
    [...at('#tasks').matchAll(/<span class="st (\w+)">([^<]*)<\/span>/g)].map(([, kind, word]) => `${kind}: ${word}`),
    ['runs: Writing', 'runs: Writing', 'runs: At the Check', 'runs: Running', 'failed: CI failed', 'failed: Failed', 'pull: PR 41', 'due: Before 1 Feb'],
  )
  assert.match(STYLE, /\.st:is\(\.bad,\.failed\)\{color:var\(--clay\)\}\.st\.runs\{color:var\(--blue\)\}/)
  assert.doesNotMatch(STYLE, /\.st\.(pull|due)/)
  // Without the whole list, the reason tells what runs and what failed.
  const older = await page(
    made((answer) => {
      answer.running.omitted = 2
      answer.todo.items[0].list.items = [
        item('Cut', { state: 'in progress', because: `${ref(5)}, ${ref(6)} run; the Host holds no Work ${ref(3)}` }),
        item('Ask', { state: 'waiting', because: `its last Work ${ref(8)} failed; a word` }),
        item('Old', { state: 'done', because: `done on 2026-01-02, says the list; its last Work ${ref(8)} failed` }),
      ]
    }),
  )
  assert.deepEqual(taskRows(older('#tasks')), ['Cut Running', 'The export command writes CSV Running', 'Ask Failed', 'Old'])
})

test('a running Work that no item of a list holds is a task under Running, whose row opens its steps as any other, also where its list could not be read; one that an item holds has no row of its own', async () => {
  const open = async (items: object[], change?: (answer: any) => void, more: object = {}) => {
    const work = shownWork(1, [['implement', 'running', [['running', 'codex/1']]]])
    const at = await page(lists(items, more, change), { item: async () => ({ status: 200, body: { works: [work] } }) })
    const [, running] = /id="col-running"[^>]*>([\s\S]*?)<\/details>/.exec(at('#tasks'))!
    const [link] = [...running!.matchAll(/<a class="card"[^>]* href="([^"]*)"/g)].map(([, href]) => plain(href!))
    at.go(link!)
    await at.settle()
    return [taskRows(running!), at.asked, text(at.dialog().innerHTML)] as const
  }
  const alone = [
    ['The export command writes CSV Running'],
    [`project=shop&item=${ref(1)}&works=${ref(1)}`],
    /^shop The export command writes CSV In progress .*How it went Writing running Codex 1$/,
  ] as const
  const held = [['Export Running'], [`project=shop&item=export&works=${ref(1)}`], /^shop Export In progress .*How it went Writing running Codex 1$/] as const
  for (const [given, wanted] of [
    [await open([]), alone],
    [await open([], undefined, { lists: [['shop', { failed: 'gone' }]] }), alone],
    [await open([item('export', { title: 'Export', state: 'in progress', works: [oneWork(1, 'running')] })]), held],
  ] as const) {
    assert.deepEqual(given.slice(0, 2), wanted.slice(0, 2))
    assert.match(given[2], wanted[2])
    // Its ID stands in its address alone.
    assert.doesNotMatch(given[2], /w-0/)
  }
  // One of no Project opens too.
  const [, asked, opened] = await open([], (answer) => delete answer.running.items[0].project)
  assert.deepEqual(asked, [`project=&item=${ref(1)}&works=${ref(1)}`])
  assert.match(opened, /^The export command writes CSV In progress .*Writing running Codex 1$/)
  // Once it ended, or an item of the list holds it, it is no task of its own, and says so where it is open.
  for (const next of [lists([], {}, noneRuns), lists([item('export', { state: 'in progress', works: [oneWork(1, 'running')] })])]) {
    const shown = lists([])
    const at = await page(shown, { item: async () => ({ status: 200, body: { works: [] } }) })
    at.go(`#tasks?task=shop/${ref(1)}`)
    await at.settle()
    assert.match(text(at.dialog().innerHTML), /^shop The export command writes CSV /)
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
    assert.match(text(at.dialog().innerHTML), /^Task This task is not in the list\.$/)
  }
})

/** What an opened task says between its name and its Works: its facts, in their one line, and its sentence, if it has one. */
const standing = (html: string) => ({
  facts: (/<div class="d facts">((?:<div>[\s\S]*?<\/div>)*)<\/div>/.exec(html)?.[1] ?? '').split('</div>').slice(0, -1).map(text),
  says: /<p class="d stands">([\s\S]*?)<\/p>/.exec(html)?.slice(1).map(text)[0],
})

test('an opened task says each of its facts once, in one line under its title at every width, and below them what it waits for or why it stands there, but not that its pull request is open or its Work runs', async () => {
  const items = [
    item('sell', {
      title: 'Sell',
      state: 'in progress',
      because: `${RUNNING} runs; #41 is open`,
      when: 'before-02-01',
      works: [{ ...oneWork(1, 'running'), id: RUNNING }],
      pulls: [pullAt(41)],
    }),
  ]
  const at = await page(lists(items, { shown: [[RUNNING, RUNS[0]![1]]] }))
  for (const phone of [true, false]) {
    at.turn(phone)
    at.go('#tasks')
    at.go('#tasks?task=shop/sell')
    await at.settle()
    const html = phone ? at.dialog().innerHTML : paneOf(at.byId('view').innerHTML)
    assert.deepEqual(standing(html), {
      says: undefined,
      facts: ['In progress', 'PR 41 open', 'codex/1', 'Due before 1 Feb'],
    })
    // They follow the title, and nothing else holds a part of them.
    assert.match(html, /<\/h2><div class="d facts"><div>In progress<\/div>/)
    for (const once of ['In progress', 'PR 41', 'codex/1', 'before 1 Feb']) assert.equal(occurrences(once, text(html)), 1, once)
    assert.doesNotMatch(text(html), /About this task|is open|Work runs/)
    if (phone) at.dialog().close()
  }
  const of = async (more: object, change?: (answer: any) => void) => {
    const one = await page(lists([item('a', more)], {}, change), { hash: '#tasks?task=shop/a' })
    return standing(one.dialog().innerHTML)
  }
  for (const [more, says] of [
    [{ state: 'waiting', because: 'w-00000000000000aa runs; #7 is open' }, '1 Work runs. #7 is open.'],
    [{ state: 'waiting', because: 'a word', byHand: 'waiting' }, 'A word. Written by hand.'],
    [{ state: 'unknown', because: 'gh is not signed in' }, 'Could not be checked: gh is not signed in.'],
    // Only what a fact says is left out: not an open pull request that is of another task, nor what else is said.
    [{ state: 'in progress', because: '#41 is open; #8 is open; the last look', pulls: [pullAt(41)] }, '#8 is open. The last look.'],
    [
      { state: 'in progress', because: '#41 is open; the list says it waits for: #41 is open', pulls: [pullAt(41)] },
      'The list says it waits for: #41 is open.',
    ],
    [{ state: 'in progress', because: '#41 is open', pulls: [pullAt(42)] }, '#41 is open.'],
    // All of a wait is said, also where it names an own pull request.
    [{ state: 'waiting', because: '#41 is open', pulls: [pullAt(41)] }, '#41 is open.'],
    [{ state: 'in progress', because: '#7 is merged; nothing further is linked', pulls: [pullAt(7, 'merged')] }, 'The list does not say what comes next.'],
  ] as const)
    assert.equal((await of(more)).says, says)
  // A done one says when, and no Due, nor again below that its pull requests are merged; the list has the day alone where a person wrote it.
  const merged = { state: 'done', because: '#7, #8 are merged, the last on 2026-01-02', pulls: [pullAt(7, 'merged'), pullAt(8, 'merged')] }
  for (const [doneAt, says] of [
    ['2026-01-02T11:50:00.000Z', 'Done 11:50, 2 Jan'],
    ['2026-01-02', 'Done 2 Jan'],
    [undefined, 'Done'],
  ])
    assert.deepEqual(await of({ ...merged, doneAt }), { says: undefined, facts: [says, 'PR 7 merged, PR 8 merged'] })
  // Of one that goes on the day of the last merge stands with the pull requests.
  assert.deepEqual((await of({ ...merged, state: 'in progress' })).facts, ['In progress', 'PR 7 merged, PR 8 merged, the last 2 Jan'])
  // So a merged or closed one is said once also where all of a wait is.
  assert.deepEqual(await of({ state: 'waiting', because: '#7 is closed; a word', pulls: [pullAt(7, 'closed')] }), {
    says: 'A word.',
    facts: ['Waiting', 'PR 7 closed'],
  })
  // A day alone is that day wherever the page is read.
  process.env.TZ = 'America/Los_Angeles'
  try {
    const days = lists([item('a', { ...merged, doneAt: '2026-01-02' }), item('b', { ...merged, state: 'in progress' })])
    const west = await page(days, { hash: '#tasks?task=shop/a' })
    assert.equal(standing(west.dialog().innerHTML).facts[0], 'Done 2 Jan')
    west.go('#tasks?task=shop/b')
    assert.match(standing(west.dialog().innerHTML).facts[1]!, /the last 2 Jan$/)
    assert.ok(taskRows(west('#tasks')).includes('A 2 Jan'))
  } finally {
    process.env.TZ = 'UTC'
  }
  // One that waits for the operator says its own state too.
  const asks = (answer: any) => {
    answer.operator.asked.items = [{ project: 'shop', text: '- May PR 41 be merged? Recommend: yes.', omitted: 0 }]
  }
  assert.deepEqual((await of({ state: 'in progress', because: '#41 is open', pulls: [pullAt(41)] }, asks)).facts[0], 'Waits for you, in progress')
})

test('the only change of a task stands open without a row, and of two a finished one is shut; what was opened or closed stays so over a read', async () => {
  const work = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]])
  const opens = async (works: object[]) => {
    const shown = lists([item('a', { works })])
    const at = await page(shown, { item: async () => ({ status: 200, body: { works: [work] } }), hash: '#tasks?task=shop/a' })
    await at.settle()
    return { at, shown, open: () => changesOf(at.dialog().innerHTML).map(([, , open]) => open) }
  }
  assert.deepEqual((await opens([oneWork(2), oneWork(1)])).open(), [false, false])
  const one = await opens([oneWork(1)])
  assert.deepEqual([one.open(), stepLines(one.at.dialog().innerHTML).length], [[], 1])
  // Once a second change runs that one is open, and a press on either stays.
  Object.assign(one.shown, lists([item('a', { works: [oneWork(2, 'running'), oneWork(1)] })]))
  const again = async () => {
    one.at.press({ now: '1' })
    await one.at.settle()
    return one.open()
  }
  assert.deepEqual(await again(), [true, false])
  for (const [n, open] of [
    [2, false],
    [1, true],
  ] as const)
    one.at.emit('toggle', { dataset: { note: `work ${ref(n)}` }, open })
  assert.deepEqual(await again(), [false, true])
  // An end that no step tells is said below them, and one that succeeded needs no word.
  for (const [status, says] of [
    ['succeeded', ''],
    ['failed', ' Failed.'],
    ['cancelled', ' Cancelled.'],
  ] as const) {
    const at = await page(lists([item('a', { works: [oneWork(1, status)] })]), {
      item: async () => ({ status: 200, body: { works: [{ ...work, status }] } }),
      hash: '#tasks?task=shop/a',
    })
    await at.settle()
    assert.match(text(at.dialog().innerHTML), new RegExp(` Writing – – Model – on Codex 1 · Tokens –${says}$`))
  }
})

test('an opened task with one change says without a press why it was made, what changed and how it went: each step from the first to the last over its reviews and repairs, with its words, its day and why it failed', async () => {
  const day = (n: number, time: string) => `2026-01-${n}T${time}:00.000Z`
  const began = (work: any, step: number, at: string, summary?: string) => Object.assign(work.steps[step].attempts[0], { startedAt: at, summary })
  const works = [
    withTask(
      shownWork(
        1,
        [
          ['implement', 'succeeded', [['succeeded', 'codex/1']]],
          ['check', 'succeeded', [['succeeded', 'host']]],
        ],
        (work) => {
          began(
            work,
            0,
            day(13, '05:00'),
            'The receipt shows the tax.\n\n- It stands below the sum. It has two digits.\n- A test holds it.\n\nRan the tests of the shop.',
          )
          began(work, 1, day(13, '05:40'))
          work.publication = { attempts: [], number: 41, url: 'https://example.com/shop/pull/41' }
        },
      ),
      '\nBuyers ask for the **tax**.\n\nThe rest is for the Worker.',
    ),
    shownWork(2, [['review', 'succeeded', [['succeeded', 'claude-code/1']]]], (work) => {
      work.workflow = { id: 'review', version: 1 }
      work.publication = { attempts: [], number: 41, comment: 'https://example.com/c/1' }
      began(work, 0, day(14, '07:00'), 'Reviewed PR 41 at `abcdef0`: one fault.\n\n1. The tax is rounded twice. A long receipt shows it.')
    }),
    shownWork(3, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (work) => {
      work.repairs = ref(1)
      began(work, 0, day(15, '08:20'), 'The tax is rounded once.')
    }),
    shownWork(
      4,
      [
        ['review', 'failed', [['failed', 'claude-code/1']]],
        ['repair-1', 'pending', []],
      ],
      (work) => {
        Object.assign(work, {
          workflow: { id: 'review', version: 1 },
          status: 'failed',
          reason: 'step review failed: the <b>reader</b> gave up; one finding is open',
        })
        began(work, 0, day(15, '08:30'))
        work.steps[0].attempts[0].reason = 'the <b>reader</b> gave up'
      },
    ),
    shownWork(
      5,
      [
        ['implement', 'running', [['running', 'codex/1']]],
        ['check', 'pending', []],
      ],
      (work) => {
        Object.assign(work, { status: 'running', repairs: ref(1) })
        began(work, 0, day(15, '08:50'))
      },
    ),
  ]
  const review = { workflow: 'review', reviews: ref(1) }
  const made = [
    oneWork(5, 'running', { repairs: ref(1) }),
    oneWork(4, 'failed', review),
    oneWork(3, 'succeeded', { repairs: ref(1) }),
    oneWork(2, 'succeeded', review),
  ]
  const shown = (first: object) => lists([item('a', { state: 'in progress', works: [...made, first], pulls: [pullAt(41)] })])
  const at = await page(shown(oneWork(1)), { item: async () => ({ status: 200, body: { works } }) })
  at.go('#tasks')
  for (const phone of [true, false]) {
    at.turn(phone)
    at.go('#tasks?task=shop/a')
    await at.settle()
    const html = phone ? at.dialog().innerHTML : paneOf(at.byId('view').innerHTML)
    assert.deepEqual(changesOf(html), [])
    assert.deepEqual(partsOf(html).slice(0, 2), [
      ['Why', 'Buyers ask for the tax . The rest is for the Worker.'],
      ['What changed', 'The receipt shows the tax.'],
    ])
    assert.ok(html.includes('<p>Buyers ask for the <b>tax</b>.</p>'), html)
    assert.deepEqual(
      [...html.matchAll(/<h3 class="hh">([\s\S]*?)<\/h3>/g)].map(([, name]) => text(name!)),
      ['Why', 'What changed', 'How it went 13 Jan'],
    )
    // The step that failed says why with the line of its step, and the one that never began is there only while its Work runs.
    assert.deepEqual(
      stepLines(html).map(([line, , ...more]) => [line, ...more]),
      [
        ['Writing', 'Began 05:00 · Model – on Codex 1 · Tokens –'],
        ['Check passed', 'Began 05:40 · Host'],
        ['Review', 'Began 07:00, 14 Jan · Model – on Claude 1 · Tokens –'],
        ['Repair', 'Began 08:20, 15 Jan · Model – on Codex 1 · Tokens –'],
        ['Review 2 failed', 'Began 08:30, 15 Jan · Model – on Claude 1 · Tokens –', 'The <b>reader</b> gave up. One finding is open.'],
        ['Repair 2 since 08:50, 15 Jan', 'Codex 1'],
        ['Check 2 not begun'],
      ],
    )
    // The day of the change is said once, and the rounds count over its Works, so that no two steps have one name.
    assert.equal(occurrences('13 Jan', text(html)), 1)
    const named = [...html.matchAll(/<span class="sn">([^<]*)/g)].map(([, name]) => name)
    assert.equal(new Set(named).size, named.length)
    // Why one failed is in sight.
    assert.equal(occurrences('gave up', text(html)), 1)
    assert.match(text(html.replace(/<\/summary>[\s\S]*?<\/details>/g, '')), /gave up/)
    // What each Worker said is whole behind the press of its step, and no word of it below the line.
    assert.deepEqual(
      foldsOf(html).map(([id, held]) => [id, held!.replace(/^.*?(?:Tokens –|Host|Codex 1$)/, '').trim()]),
      [
        ['implement', 'The receipt shows the tax. It stands below the sum. It has two digits. A test holds it. Ran the tests of the shop.'],
        ['check', ''],
        ['review', 'Reviewed PR 41 at abcdef0 : one fault. The tax is rounded twice. A long receipt shows it.'],
        ['implement', 'The tax is rounded once.'],
        ['review', ''],
        ['implement', ''],
      ],
    )
    assert.ok(!html.includes('<b>reader'), html)
    // The pull request stands above, and is not said again below but by a Worker in its whole report; nor is the comment there a line.
    assert.equal(occurrences('PR 41', text(html.replace(/<\/summary>[\s\S]*?<\/details>/g, ''))), 1)
    assert.doesNotMatch(html, /example\.com\/c\/1|comment/)
    if (phone) at.dialog().close()
  }
  // What was not read, or not said, has no heading: another Workflow, a Task that could not be read, a Worker without words, a goal without text.
  const headings = async (work: object, workflow = 'development') => {
    const one = await page(lists([item('a', { works: [oneWork(1, 'succeeded', { workflow })] })]), {
      item: async () => ({ status: 200, body: { works: [work] } }),
      hash: '#tasks?task=shop/a',
    })
    await one.settle()
    return partsOf(one.dialog().innerHTML).map(([name]) => name)
  }
  const bare = (summary?: string) =>
    shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => Object.assign(one.steps[0].attempts[0], { summary }))
  assert.deepEqual(await headings(bare()), ['How it went'])
  assert.deepEqual(await headings(withTask(bare(' \n'), ' \n')), ['How it went'])
  assert.deepEqual(await headings(withTask(bare(), 'Buyers ask.')), ['Why', 'How it went'])
  assert.deepEqual(await headings(bare('Done.')), ['What changed', 'How it went'])
  assert.deepEqual(await headings({ ...bare('It is so.'), workflow: 'research' }, 'research'), ['How it went'])
})

test('a step is one line, which opens to the whole of what its Worker said; under What changed its name for what it read is left out', async () => {
  const opens = async (said: string) => {
    const work = shownWork(1, [['implement', 'succeeded', [['succeeded', 'claude-code/1']]]], (one) => {
      one.steps[0].attempts[0].summary = said
    })
    const html = (await opensTask(work, 'succeeded')).dialog().innerHTML
    // Nothing stands between the line and the end of the step but what the press opens.
    assert.match(html, /<li><details data-note="step [^>]*><summary><div class="line">(?:(?!<\/div>).)*<\/div><\/summary>/)
    assert.match(html, /<\/details><\/li><\/ol>/)
    return [foldsOf(html)[0]![1]!.replace('Model – on Claude 1 · Tokens – ', ''), partsOf(html).find(([name]) => name === 'What changed')?.[1]]
  }
  for (const [said, whole, changed] of [
    ['One fault. The tax is rounded twice.\n\nRan the tests.', 'One fault. The tax is rounded twice. Ran the tests.', 'One fault. The tax is rounded twice.'],
    ['Reviewed PR 41: one fault.\n\n- The tax is rounded twice.', 'Reviewed PR 41: one fault. The tax is rounded twice.', 'One fault.'],
    ['Independent re-review of pull request #7 at `1a2b3c4d`. One fault.', 'Independent re-review of pull request #7 at 1a2b3c4d . One fault.', 'One fault.'],
    ['## Summary\n\nThe tax stands.\n\nThe end.', 'Summary The tax stands. The end.', 'The tax stands.'],
    // Words that say more than what was read stay.
    ...[
      'I could not review pull request #7: the files were missing.',
      'No review of PR 7: the files were missing.',
      'Do not merge after reading 2: the guard is gone.',
      'Two faults remain from review 2, both in the login.',
      'Review of PR #12 was not finished: the files were missing.',
      'My review of pull request #7 at 1a2b3c4d could not be completed.',
      'Review of pull request #7, which I could not check out: nothing was read.',
      'Reviewed PR 41 and cannot say that it is safe.',
      'Reviewed 3 files, and one has a fault.',
    ].map((one) => [one, one, one] as const),
    // A line that its writer broke goes on.
    ['Review of pull request #7\nwas not finished.', 'Review of pull request #7 was not finished.', 'Review of pull request #7 was not finished.'],
    ['Review of pull request #7\n\nOne fault.', 'Review of pull request #7 One fault.', 'One fault.'],
    ['Two faults:\n\n- One.\n- Two.', 'Two faults: One. Two.', 'Two faults: One. Two.'],
    ['Muse conversation ab12-cd34', 'Muse conversation ab12-cd34', undefined],
    ['Review of pull request #7 at 1a2b3c4d', 'Review of pull request #7 at 1a2b3c4d', undefined],
    ['Review of pull request #7 at 1a2b3c4d.', 'Review of pull request #7 at 1a2b3c4d.', undefined],
  ] as const)
    assert.deepEqual(await opens(said), [whole, changed], said)
  assert.match(STYLE, /summary>\.line \.sn::after\{content:' ›'/)
})

test('Why and What changed show two sentences and open to the rest, and a text that says little more stands whole; a paragraph that ends in a colon keeps the list after it', async () => {
  const more = 'This goes on for long enough that it is worth a press of the reader, who may want to know it.'
  const list = 'It adds:\n\n- One. It has a reason.\n- Two.\n- Three.'
  for (const [said, shown, opened] of [
    [`One is so. Two is so. ${more}`, 'One is so. Two is so.', more],
    [`It has e.g. The tax. Two is so. ${more}`, 'It has e.g. The tax. Two is so.', more],
    ['One is so. Two is so. Three is so.', 'One is so. Two is so. Three is so.', undefined],
    [more, more, undefined],
    [list, 'It adds: One. It has a reason. Two. Three.', undefined],
  ] as const) {
    const work = withTask(
      shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => {
        one.steps[0].attempts[0].summary = said
      }),
      said,
    )
    const html = (await opensTask(work, 'succeeded')).dialog().innerHTML
    assert.deepEqual(partsOf(html).slice(0, 2), [
      ['Why', shown],
      ['What changed', shown],
    ])
    for (const name of ['why', 'what'])
      assert.equal(text(new RegExp(`data-note="${name} [^>]*><summary>[\\s\\S]*?</summary>([\\s\\S]*?)</details>`).exec(html)?.[1] ?? ''), opened ?? '', said)
  }
  // The whole goal is there: a list with its colon, also where its first item alone has two sentences, and the next paragraph behind the press.
  const goal = withTask(
    shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]]),
    `It adds:\n\n- One. It has a reason. It has two.\n- Two.\n\n${more}`,
  )
  const html = (await opensTask(goal, 'succeeded')).dialog().innerHTML
  assert.deepEqual(partsOf(html)[0], ['Why', 'It adds: One. It has a reason. It has two. Two.'])
  assert.ok(text(html).includes(more), html)
  // A block of code is not cut in two: it stands behind the press.
  const code = withTask(
    shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]]),
    `One is so.\n\n\`\`\`\nRun it. Then stop. Then go.\n\`\`\`\n\n${more}`,
  )
  const block = (await opensTask(code, 'succeeded')).dialog().innerHTML
  assert.deepEqual(partsOf(block)[0], ['Why', 'One is so.'])
  assert.match(block, /<\/summary><div class="whole"><pre[^>]*>(?:<code>)?Run it\. Then stop\. Then go\./)
})

test('the text of a Worker and its evidence are drawn from Markdown: a list, a table of bars with its head from the words in brackets, one without, one with marks below its head, and none of two lines or items with one bar each; HTML stays text, only an https address is a link, and no email shows while they are hidden', async () => {
  const long = 'a case that is told in more than forty letters'
  const summary = [
    'Done.',
    '',
    '- One **thing**.',
    '- A [page](https://example.com/a) and a [trap](javascript:alert).',
    '',
    'Rows (rule | case | test):',
    '',
    `<img src=x> | ask night@example.com | holds`,
    `two | ${long} | [t](https://example.com/t)`,
    '',
    'No head:',
    `1 | ${long} | x`,
    `2 | ${long} | y`,
    '',
    'Pairs (way | time):',
    'once | 1 s',
    'twice | 2 s',
    '',
    'One row (rule | case | test):',
    'tax | none | holds',
    '',
    'Run `a | b` first.',
    'Then `c | d` too.',
    '',
    'Either this | or that.',
    'Or these | or those.',
    '',
    '- red | blue',
    '- green | grey',
    '',
    '| Way | Time |',
    '|---|---|',
    '| once | 1 s |',
    '',
    '```',
    'a | b | c',
    'd | e | f',
    '```',
  ].join('\n')
  const work = withTask(
    shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) =>
      Object.assign(one.steps[0].attempts[0], {
        summary,
        report: { status: 'done', reason: '', criteria: [{ id: 'tax', status: 'met', evidence: 'File | Tests | Red\nshop.ts | 4 | night@example.com' }] },
      }),
    ),
    'Asked by night@example.com, <img src=x>.',
    { tax: 'The receipt of night@example.com has <img src=x>.' },
  )
  const shown = lists([item('a', { works: [oneWork(1)] })])
  const open = async (hide: boolean) => {
    const at = await page(shown, {
      item: async () => ({ status: 200, body: { works: [work] } }),
      hash: '#tasks?task=shop/a',
      ...(hide ? { storage: new Map([['hide-emails', '1']]) } : {}),
    })
    await at.settle()
    return at.dialog().innerHTML
  }
  const html = await open(false)
  const tables = [...html.matchAll(/<div class="frame" id="([^"]*)" role="region" aria-label="[^"]*" tabindex="0"><table>([\s\S]*?)<\/table><\/div>/g)]
  assert.equal(new Set(tables.map(([, id]) => id)).size, 6)
  assert.deepEqual(
    tables.map(([, , table]) =>
      [...table!.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) => [...row!.matchAll(/<t[hd]>([\s\S]*?)<\/t[hd]>/g)].map(([, cell]) => text(cell!))),
    ),
    [
      [
        ['rule', 'case', 'test'],
        ['<img src=x>', 'ask night@example.com', 'holds'],
        ['two', long, 't ( https://example.com/t )'],
      ],
      [
        ['', '', ''],
        ['1', long, 'x'],
        ['2', long, 'y'],
      ],
      [
        ['way', 'time'],
        ['once', '1 s'],
        ['twice', '2 s'],
      ],
      [
        ['rule', 'case', 'test'],
        ['tax', 'none', 'holds'],
      ],
      [
        ['Way', 'Time'],
        ['once', '1 s'],
      ],
      [
        ['File', 'Tests', 'Red'],
        ['shop.ts', '4', 'night@example.com'],
      ],
    ],
  )
  // The words in brackets are the head and stand nowhere else, and what is code stays as it is.
  assert.equal(occurrences('rule', html), 2)
  assert.match(html, /<p>Rows:<\/p><\/div><div class="frame"/)
  assert.match(html, /<pre>a \| b \| c\nd \| e \| f<\/pre>/)
  assert.match(text(html), / Either this \| or that\. Or these \| or those\. red \| blue green \| grey /)
  assert.match(html, /<li>One <b>thing<\/b>\./)
  assert.ok(!html.includes('<img'), html)
  assert.deepEqual([...new Set([...html.matchAll(/<a href="([^"]*)"/g)].map(([, to]) => to))], ['https://example.com/a', 'https://example.com/t'])
  const hidden = await open(true)
  assert.doesNotMatch(hidden, /night@/)
  assert.match(text(hidden), /Why Asked by hidden, .* ask hidden holds .* The receipt of hidden has <img src=x>\. .* shop\.ts 4 hidden/)
})

test('in the wide layout a task stands beside the list: the first of the list until one is chosen, which the address names; its Works are read once, and an unknown one is said', async () => {
  const items = [
    item('First'),
    item('Busy', { state: 'in progress', works: [oneWork(1)] }),
    item('Plain', { state: 'in progress' }),
    item('Other', { state: 'in progress', works: [oneWork(2)] }),
  ]
  const shown = lists(items, {}, noneRuns)
  const answer = { item: async (query: URLSearchParams) => ({ status: 200, body: { works: [shownWork(query.get('item') === 'Busy' ? 1 : 2, [])] } }) }
  const at = await page(shown, answer)
  at.turn(false)
  const beside = () => /^\S+ (\S+)/.exec(text(paneOf(at.byId('view').innerHTML)))![1]
  const see = (name: string, asked: string[]) => {
    assert.deepEqual([beside(), current(at.byId('view').innerHTML)], [name, [name]])
    assert.deepEqual(
      at.asked,
      asked.map((one) => `project=shop&item=${one}&works=${ref(one === 'Busy' ? 1 : 2)}`),
    )
    assert.equal(at.dialog().open, false)
  }
  at.go('#tasks')
  await at.settle()
  see('Busy', ['Busy'])
  assert.match(at.byId('view').innerHTML, /<div class="cols two">/)
  // A task that comes before it with a read does not take its place, and nothing is read again.
  Object.assign(shown, lists([item('New', { state: 'in progress', works: [oneWork(3)] }), ...items], {}, noneRuns))
  at.press({ now: '1' })
  await at.settle()
  see('Busy', ['Busy'])
  const other = linkOf(at.byId('view').innerHTML, 'Other')
  assert.equal(other, '#tasks?task=shop/Other')
  at.go(other)
  await at.settle()
  see('Other', ['Busy', 'Other'])
  at.press({ now: '1' })
  await at.settle()
  see('Other', ['Busy', 'Other'])
  at.go(linkOf(at.byId('view').innerHTML, 'First'))
  see('First', ['Busy', 'Other'])
  assert.match(text(paneOf(at.byId('view').innerHTML)), /No Work is linked\./)
  at.history.back()
  await at.settle()
  see('Other', ['Busy', 'Other', 'Other'])
  assert.equal(at.location.hash, other)
  // A dialog that is opened and closed over it leaves the address.
  at.press({ acc: 'codex/1' })
  assert.equal(at.dialog().open, true)
  at.press({ now: '1' })
  await at.settle()
  assert.equal(at.dialog().open, true)
  at.dialog().close()
  assert.deepEqual([at.location.hash, beside()], [other, 'Other'])
  // The same task opens as a dialog where there is no second column, and goes back beside the list.
  at.turn(true)
  assert.equal(at.dialog().open, true)
  at.turn(false)
  assert.deepEqual([at.dialog().open, at.location.hash, beside()], [false, other, 'Other'])
  // Another Project does not leave it there.
  Object.assign(
    shown,
    made((all) => {
      noneRuns(all)
      all.todo.items = ['shop', 'library'].map((project) => ({ project, list: listed([item(`of-${project}`)]) }))
    }),
  )
  at.press({ now: '1' })
  await at.settle()
  assert.match(text(paneOf(at.byId('view').innerHTML)), /^Task This task is not in the list\.$/)
  at.press({ project: 'library' })
  assert.deepEqual([beside(), at.location.hash], ['Of-library', '#tasks'])
  // After a reload.
  const again = await page(lists(items, {}, noneRuns), { ...answer, hash: other })
  again.turn(false)
  await again.settle()
  assert.match(text(paneOf(again.byId('view').innerHTML)), /^shop Other /)
  const lost = await page(shown, { hash: '#tasks?task=shop/none' })
  lost.turn(false)
  assert.match(text(paneOf(lost.byId('view').innerHTML)), /^Task This task is not in the list\.$/)
  // One in progress comes before one put off; without a task there is no column for it.
  const idle = await page(lists([item('Off', { when: 'after-x' }), item('First')], {}, noneRuns))
  idle.turn(false)
  assert.match(text(paneOf(idle('#tasks'))), /^shop First /)
  const none = await page(lists([], {}, noneRuns))
  none.turn(false)
  assert.doesNotMatch(none('#tasks'), /lane pane|cols two/)
})

test('beside the list the Works that are not read say so, more of them come on a press, and one that began since can be read without choosing the task again', async () => {
  const many = Array.from({ length: 12 }, (_, n) => oneWork(50 - n))
  const shown = lists([item('a', { works: many })], {}, noneRuns)
  const held: (() => void)[] = []
  let fail = false
  const at = await page(shown, {
    item: async (query) => {
      await new Promise<void>((resolve) => held.push(resolve))
      return fail
        ? { status: 500, body: {} }
        : {
            status: 200,
            body: {
              works: query
                .get('works')!
                .split(',')
                .map((id) => shownWork(Number(id.slice(2)), [])),
            },
          }
    },
  })
  at.turn(false)
  at('#tasks')
  const pane = () => paneOf(at.byId('view').innerHTML)
  const come = async () => {
    held.shift()!()
    await at.settle()
  }
  assert.match(text(pane()), /Reading the Works…/)
  await come()
  const asked = (from: number, to: number) => `project=shop&item=a&works=${Array.from({ length: from - to + 1 }, (_, n) => ref(from - n)).join()}`
  assert.equal(changesOf(pane()).length, 10)
  assert.match(text(pane()), /Show older \(2 more\)/)
  fail = true
  at.press({ older: '1' })
  await come()
  assert.match(text(pane()), /The Works could not be read: the dashboard answered 500\. Read again/)
  fail = false
  at.press({ older: '1' })
  await come()
  assert.equal(changesOf(pane()).length, 12)
  // Only those that were not read are asked for, and again after a read that failed.
  assert.deepEqual(at.asked, [asked(50, 41), asked(40, 39), asked(40, 39)])
  assert.doesNotMatch(text(pane()), /could not be read|Show older/)
  Object.assign(shown, lists([item('a', { works: [oneWork(60), ...many] })], {}, noneRuns))
  at.press({ now: '1' })
  await at.settle()
  assert.equal(at.asked.length, 3)
  assert.match(text(pane()), /Its steps were not read\. Read again/)
  at.press({ older: 'again' })
  await come()
  // All that are shown, the new one with them, and no other.
  assert.equal(at.asked.at(-1), `project=shop&item=a&works=${ref(60)},${asked(50, 39).split('works=')[1]}`)
  assert.doesNotMatch(text(pane()), /were not read/)
  // Where reading them again failed, the button for it reads the same once more.
  const again = at.asked.at(-1)
  fail = true
  at.press({ older: 'again' })
  await come()
  assert.match(text(pane()), /could not be read: the dashboard answered 500\. Read again/)
  fail = false
  at.press({ older: '1' })
  await come()
  assert.deepEqual(at.asked.slice(-2), [again, again])
  assert.doesNotMatch(text(pane()), /could not be read/)
})

test('on a phone Tasks has no second column, and a press on a task opens the dialog', async () => {
  const at = await page(lists([item('a')]))
  at.go('#tasks')
  // Each side of the edge.
  at.turn(false, 821)
  assert.match(at.byId('view').innerHTML, /lane pane/)
  for (const turn of [() => at.turn(false, 820), () => at.turn(true)]) {
    turn()
    const html = at.byId('view').innerHTML
    assert.doesNotMatch(html, /<table|<select|lane pane|cols two/)
    assert.equal(grouped(html)[1]!.heading, 'To do 1')
    at.go(linkOf(html, 'a'))
    assert.equal(at.dialog().open, true)
    assert.match(text(at.dialog().innerHTML), /^shop A To do /)
    at.dialog().close()
    assert.equal(at.location.hash, '#tasks')
  }
})

test('"Find a task" holds back the tasks without the words typed, on a phone and in a wide window, and keeps the words, the focus and the cursor over a read', async () => {
  const at = await page(
    made((answer) => {
      noneRuns(answer)
      answer.todo.items = [
        { project: 'shop', list: listed([item('i-1', { title: 'Đặt Bánh mì' }), item('i-2', { title: 'Cut "the" bread', state: 'waiting' })]) },
        { project: 'Bakery', list: listed([item('i-3', { title: 'Sweep' })]) },
      ]
    }),
  )
  const type = (value: string) => at.emit('input', { id: 'find', value })
  for (const phone of [true, false]) {
    at.turn(phone)
    at('#tasks')
    for (const [typed, ...found] of [
      ['dat BANH', 'Đặt Bánh mì'],
      ['  bread   cut ', 'Cut "the" bread'],
      ['I-3', 'Sweep'],
      ['bakéry', 'Sweep'],
      ['shop bread', 'Cut "the" bread'],
      ['bread sweep'],
      ['i-', 'Cut "the" bread', 'Sweep', 'Đặt Bánh mì'],
    ] as [string, ...string[]][]) {
      type(typed)
      // The field itself is not written again under the fingers: only what is found and its count are.
      assert.deepEqual(titles(at.byId('found').innerHTML).sort(), found, typed)
      assert.equal(at.byId('count').textContent, `${found.length} task${found.length === 1 ? '' : 's'} found`)
      assert.deepEqual(titles(at('#tasks')).sort(), found, typed)
    }
    type('cut "the"')
    assert.match(at('#tasks'), /<input id="find" type="search" [^>]*aria-label="Find a task" placeholder="Find a task"[^>]* value="cut &#34;the&#34;">/)
    type('')
    assert.equal(titles(at('#tasks')).length, 3)
    assert.match(at('#tasks'), /<input id="find"[^>]* value="">/)
    // With a Project chosen, only its tasks are looked through.
    at.press({ project: 'shop' })
    type('i-')
    assert.deepEqual(titles(at.byId('found').innerHTML).sort(), ['Cut "the" bread', 'Đặt Bánh mì'])
    at.press({ project: 'shop' })
    type('')
    // A screen reader hears the count when it changes, and there is none where nothing is looked for.
    assert.match(at('#tasks'), /<span id="count" class="d" role="status"><\/span>/)
    type(' ')
    assert.equal(at.byId('count').textContent, '')
  }
  // A group without a match is not there, nor is a running Work that no task holds.
  type('bread')
  assert.deepEqual(
    grouped(at.byId('found').innerHTML).map(({ heading }) => heading),
    ['Waiting 1'],
  )
  type('export command')
  assert.equal(text(at.byId('found').innerHTML), 'No task here.')
  type('bread')
  const field = { id: 'find', selectionStart: 1, selectionEnd: 3, closest: () => null }
  const put: unknown[] = []
  Object.assign(at.byId('find'), { focus: () => put.push('focus'), setSelectionRange: (...range: number[]) => put.push(range) })
  at.focus(field)
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(put.slice(-2), ['focus', [1, 3]])
  assert.match(at.byId('view').innerHTML, / value="bread">/)
  // A letter that is still being put together, as an accent is on some keyboards, is not cut off by a read.
  at.byId('view').innerHTML = 'as it stands'
  at.emit('compositionstart', field)
  at.press({ project: 'shop' })
  assert.equal(at.byId('view').innerHTML, 'as it stands')
  at.emit('compositionend', field)
  assert.deepEqual(titles(at.byId('view').innerHTML), ['Cut "the" bread'])
  // A view that was held back is drawn also where the field is taken away and never says that its letter is whole.
  at.byId('view').innerHTML = 'as it stands'
  at.emit('compositionstart', field)
  at.press({ project: 'shop' })
  await at.later()
  assert.equal(at.byId('view').innerHTML, 'as it stands')
  at.focus(null as never)
  await at.later()
  assert.deepEqual(titles(at.byId('view').innerHTML), ['Cut "the" bread'])
  // A field that was replaced or left before its letter was whole, also one of a dialog, holds nothing back.
  for (const [left, next] of [
    [field, null],
    [
      { ...field, id: 'login' },
      { ...field, id: 'dh' },
    ],
  ] as const) {
    at.focus(left)
    at.emit('compositionstart', left)
    at.focus(next as never)
    at.byId('view').innerHTML = 'as it stands'
    at.press({ project: 'shop' })
    assert.deepEqual(titles(at.byId('view').innerHTML), ['Cut "the" bread'], left.id)
  }
})

test('a press on a task of the list opens its dialog with state, reason and pull requests, also with HTML in a title and with no Work', async () => {
  const at = await page(
    lists([
      item('a', {
        title: '<img src=x> Sell',
        state: 'waiting',
        because: 'a word from night@example.com',
        byHand: 'waiting',
        pulls: [
          { repository: 'example/shop', number: 41, state: 'open' },
          { repository: 'example/shop', number: 7, state: 'merged' },
          { number: 9, unknown: 'no destination' },
        ],
      }),
    ]),
  )
  at.go('#tasks')
  for (let time = 0; time < 2; time++) {
    const link = linkOf(at('#tasks'), '&#60;img src=x&#62; Sell')
    at.go(link)
    assert.equal(at.dialog().open, true)
    const html = at.dialog().innerHTML
    assert.ok(!html.includes('<img'), html)
    assert.match(
      text(html),
      /^shop <img src=x> Sell Waiting PR 41 open, PR 7 merged, PR 9 state not known: no destination A word from night@example\.com\. Written by hand\. No Work is linked\.$/,
    )
    assert.match(html, /<a href="https:\/\/example\.com\/shop\/pull\/41">PR 41<\/a>.*<a href="https:\/\/github\.com\/example\/shop\/pull\/7">PR 7<\/a>/)
    at.dialog().close()
    assert.equal(at.dialog().open, false)
  }
  assert.deepEqual(at.asked, [])
  at.press({ hide: '1' })
  at.go(linkOf(at('#tasks'), '&#60;img src=x&#62; Sell'))
  assert.match(text(at.dialog().innerHTML), /A word from hidden/)
  // Over five pull requests: those merged or closed are one fold, under those that may still be open.
  const states = ['merged', 'open', 'closed', 'merged', undefined, 'merged']
  const pulls = states.map((state, n) => ({ repository: 'example/shop', number: n + 1, ...(state ? { state } : { unknown: 'no answer' }) }))
  for (const [count, says] of [
    [6, /^shop A To do PR 2 open, PR 5 state not known: no answer 4 merged or closed PR 1 merged PR 3 closed PR 4 merged PR 6 merged .* No Work is linked\.$/],
    [5, /^shop A To do PR 1 merged, PR 2 open, PR 3 closed, PR 4 merged, PR 5 state not known: no answer .* No Work is linked\.$/],
  ] as const) {
    const many = await page(lists([item('a', { pulls: pulls.slice(0, count) })]))
    many.go(linkOf(many('#tasks'), 'a'))
    assert.match(text(many.dialog().innerHTML), says)
    assert.equal(/<details data-note="prs shop a"><summary>4 merged or closed<\/summary>/.test(many.dialog().innerHTML), count === 6)
  }
  // Without the whole list there is no saying which Works it has.
  const older = await page(
    made((answer) => {
      answer.todo.items = [{ project: 'shop', list: listed([item('a', { because: '#41 is open' })]) }]
    }),
  )
  older.go(linkOf(older('#tasks'), 'a'))
  assert.match(text(older.dialog().innerHTML), /^shop A To do PR 41 #41 is open\. The Works are not known: the Host gave no whole list of this Project\./)
})

test('each change of a task opens to its Works with the steps of each, their Workers, criteria and Checks and what they published, whatever their Workflow', async () => {
  const change = shownWork(
    1,
    [
      ['implement', 'succeeded', [['succeeded', 'codex/1']]],
      ['check', 'succeeded', [['succeeded', 'host']]],
    ],
    (work) => {
      Object.assign(work.steps[0].attempts[0], {
        model: 'gpt-x',
        usage: { durationMs: 240_000, inputTokens: 1200, outputTokens: 30 },
        report: {
          status: 'done',
          reason: '',
          criteria: [
            { id: 'first', status: 'met', evidence: '<b>proof</b>' },
            { id: 'second', status: 'unmet', evidence: 'none' },
            { id: 'third', status: 'blocked', evidence: 'no network' },
            { id: 'fourth', status: 'check', evidence: 'ran it alone' },
          ],
        },
      })
      work.check = { verdict: 'pass', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 0, timedOut: false, durationMs: 90_000 }
      work.publication = {
        attempts: [{ at: AT, outcome: 'opened', number: 41, url: 'https://example.com/shop/pull/41' }],
        number: 41,
        url: 'https://example.com/shop/pull/41',
      }
    },
  )
  const review = shownWork(2, [['review', 'succeeded', [['succeeded', 'claude-code/1']]]], (work) => {
    work.workflow = { id: 'review', version: 1 }
    work.publication = { attempts: [{ at: AT, outcome: 'opened', comment: 'https://example.com/c/1' }], comment: 'https://example.com/c/1' }
  })
  const research = shownWork(
    3,
    [
      ['reports-1.report', 'succeeded', [['succeeded', 'codex/1']]],
      ['synthesis', 'succeeded', []],
    ],
    (work) => {
      work.workflow = { id: 'research', version: 1 }
    },
  )
  const failed = shownWork(4, [['implement', 'failed', [['failed', 'codex/1']]]], (work) => {
    Object.assign(work, { status: 'failed', reason: 'a criterion was not met' })
    work.steps[0].attempts[0].reason = 'gave up, ask night@example.com'
  })
  const running = shownWork(
    5,
    [
      ['implement', 'running', [['running', 'codex/1']]],
      ['check', 'pending', []],
    ],
    (work) => {
      Object.assign(work, { status: 'running', waiting: 'a free Slot' })
    },
  )
  const works = [change, review, research, failed, running]
  // Newest first, as the list gives them.
  const made = [review, running, research, failed, change].map((one) => ({
    id: one.id,
    workflow: one.workflow,
    status: one.status,
    title: one.title,
    at: one.admittedAt,
    ...(one === review ? { reviews: change.id } : {}),
    ...(one === failed ? { repairs: change.id } : {}),
  }))
  const view = lists([item('a', { works: made.map(({ title: _, at: __, ...one }) => one) })], {
    works: { result: { works: works.map((one) => ({ id: one.id, status: one.status, title: one.title, admittedAt: one.admittedAt })) } },
    ...names({ 'codex/1': { label: 'Night' } }),
  })
  const at = await page(view, { item: async () => ({ status: 200, body: { works } }) })
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  assert.deepEqual(at.asked, [`project=shop&item=a&works=${[5, 3, 1, 4, 2].map(ref).join()}`])
  const html = at.dialog().innerHTML
  const rows = new Map(
    html
      .split(/(?=<details class="work)/)
      .slice(1)
      .map((row) => [/data-note="work (w-\d+)"/.exec(row)![1]!, row]),
  )
  // What runs first, then the newest; a review and a repair stand in their change.
  assert.deepEqual([...rows.keys()], [ref(5), ref(3), ref(1)])
  assert.deepEqual(changesOf(html), [
    ['runs', 'Title 5 Development, runs 09:00, 15 Jan', true],
    ['', 'Title 3 Research – – 09:00, 15 Jan', false],
    ['', 'Title 1 PR 41 6 min+ – 09:00, 15 Jan', false],
  ])
  assert.deepEqual(stepLines(rows.get(ref(1))!), [
    ['Writing 1 of 4 met, 1 left to the Check', '4 min | –', 'gpt-x on Night · Tokens 1.2K in, – cached, 30 out'],
    ['Check passed', '2 min | ', 'Host'],
    ['Repair failed', '– | –', 'Model – on Night · Tokens –', 'A criterion was not met.'],
    ['Review', '– | –', 'Model – on Claude 1 · Tokens –'],
  ])
  // The pull request that no line above names stands below the steps, and the comment there nowhere.
  assert.match(rows.get(ref(1))!, /<\/ol><p><a href="https:\/\/example\.com\/shop\/pull\/41">PR 41<\/a><\/p>/)
  assert.doesNotMatch(html, /example\.com\/c\/1/)
  assert.match(
    text(rows.get(ref(1))!),
    / Repair failed .* Gave up, ask night@example\.com A criterion was not met\. Review .* Evidence 1 of 4 met Not met second none Not met third no network ✓ first <b>proof<\/b> Check fourth ran it alone$/,
  )
  assert.ok(!html.includes('<b>proof'))
  assert.deepEqual(stepLines(rows.get(ref(3))!), [
    ['Report 1', '– | –', 'Model – on Night · Tokens –'],
    ['Synthesis', ' | '],
  ])
  assert.deepEqual(stepLines(rows.get(ref(5))!), [
    ['Writing running', ' | ', 'Night'],
    ['Check not begun', ' | '],
  ])
  assert.match(text(rows.get(ref(5))!), / Check not begun$/)
  // A Host still holds Works of `attest`, which no client can submit.
  const stored = shownWork(
    6,
    [
      ['attest', 'succeeded', []],
      ['citations', 'succeeded', []],
    ],
    (work) => {
      work.workflow = { id: 'attest', version: 2 }
    },
  )
  assert.match(text((await opensTask(stored, 'succeeded')).dialog().innerHTML), / Checking the claims Check of the citations$/)
  // And Works of `engineering`, which read as those of `operations`.
  for (const [id, version] of [
    ['operations', 3],
    ['engineering', 2],
  ] as const) {
    const judged = shownWork(
      7,
      [
        ...['measure', 'faults'].map((step): [string, string, [string, string][]] => [step, 'succeeded', [['succeeded', `${id}/${step}`]]]),
        ['report', 'succeeded', [['succeeded', 'codex/1']]],
        ['verdict', 'succeeded', [['succeeded', `${id}/verdict`]]],
      ],
      (work) => {
        work.workflow = { id, version }
        work.steps[2].attempts[0].usage = { costUsd: 2 }
      },
    )
    const dialog = (await opensTask(judged, 'succeeded')).dialog().innerHTML
    // The programs are the Host's: no Account, and no cost of theirs is missing.
    assert.deepEqual(stepLines(dialog), [
      ['Measuring', '– | ', `Host, ${id}/measure`],
      ['Trying faults', '– | ', `Host, ${id}/faults`],
      ['Report', '– | $2.00', 'Model – on Codex 1 · Tokens –'],
      ['Judging the limits', '– | ', `Host, ${id}/verdict`],
    ])
    assert.equal(judged.steps.filter(({ uncosted }) => uncosted).length, 0, id)
  }
  const hidden = await page(view, { storage: new Map([['hide-emails', '1']]), item: async () => ({ status: 200, body: { works } }) })
  hidden.go(linkOf(hidden('#tasks'), 'a'))
  await hidden.settle()
  assert.match(text(hidden.dialog().innerHTML), /Gave up, ask hidden/)
  assert.doesNotMatch(hidden.dialog().innerHTML, /night@example/)
  // A fold stays open over a repaint.
  at.emit('toggle', { dataset: { note: `work ${ref(1)}` }, open: true })
  at.press({ now: '1' })
  await at.settle()
  assert.match(at.dialog().innerHTML, new RegExp(`data-note="work ${ref(1)}" open>`))
})

/**
 * The lines of the steps of an opened change and of their tries: what stands in the first column, the time and the cost, then what a press
 * says first, which is when it began, who did it and its tokens, and why the step failed.
 */
const stepLines = (html: string) =>
  html
    .split(/(?=<li>(?:<details data-note="step [^>]*><summary>)?<div class="line">)/)
    .slice(1)
    .flatMap((step) => {
      const why = /<p class="bad">((?:(?!<\/p>)[\s\S])*)<\/p><\/li>/.exec(step)?.[1]
      return [...step.matchAll(/<div class="line">(<span[\s\S]*?)<\/div>(?:<\/summary>)?(?:<p class="d">([^<]*)<\/p>)?/g)].map(([, line, used], n) => {
        const [first, ...figures] = line!.split('<span class="f">')
        return [text(first!), figures.map(text).join(' | '), ...(used ? [text(used)] : []), ...(why && !n ? [text(why)] : [])]
      })
    })
/** The steps that open, and what a press adds. */
const foldsOf = (html: string) =>
  [...html.matchAll(/<details data-note="step \S+ ([^"]*)"(?: open)?><summary>[\s\S]*?<\/summary>([\s\S]*?)<\/details>/g)].map(([, id, rest]) => [
    id!,
    text(rest!),
  ])
/** The parts of an opened task by their headings, each with its text and without what a press opens. */
const partsOf = (html: string) =>
  [...html.matchAll(/<h3 class="hh">([^<]*)(?:<span[^>]*>[^<]*<\/span>)?<\/h3><div>([\s\S]*?)<\/div><\/section>/g)].map(([, name, held]) => [
    name,
    text(held!.replace(/<\/summary>[\s\S]*?<\/details>/g, '')),
  ])
/** What a Task asks, as the dashboard adds it to a Work. */
const withTask = <W extends object>(work: W, goal: string, needs: Record<string, string> = {}): W => Object.assign(work, { asked: { goal, needs } })
/** The criteria of an opened Work in their order: each line, and whether it is open. */
const criteriaOf = (html: string) =>
  [...html.matchAll(/<details data-note="crit [^"]*"( open)?><summary>([\s\S]*?)<\/summary>/g)].map(([, open, line]) => [text(line!), !!open])
const criteria = (...statuses: string[]) => ({
  status: 'done',
  reason: '',
  criteria: statuses.map((status, n) => ({ id: `c${n + 1}`, status, evidence: `proof ${n + 1} of night@example.com` })),
})

test('each step has its time and cost in its own line and opens to when it began, its model, Account and tokens, and the task has the sum of all, with one word on what a cost is', async () => {
  const work = shownWork(
    1,
    [
      ['implement', 'succeeded', [['succeeded', 'codex/1']]],
      ['check', 'succeeded', [['succeeded', 'host']]],
      ['review', 'succeeded', [['succeeded', 'claude-code/1']]],
    ],
    (one) => {
      Object.assign(one.steps[0].attempts[0], {
        model: 'claude-opus-5-6',
        startedAt: '2026-01-15T08:10:00.000Z',
        usage: { durationMs: 240_000, inputTokens: 1200, cacheReadTokens: 1100, outputTokens: 30, costUsd: 2 },
        report: criteria('met', 'met', 'met', 'met', 'met'),
      })
      Object.assign(one.steps[2].attempts[0], { model: 'claude-haiku-5-5', usage: { durationMs: 120_000, costUsd: 0.5 } })
      one.check = { verdict: 'pass', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 0, timedOut: false, durationMs: 90_000 }
      one.publication = { attempts: [], number: 41, url: 'https://example.com/shop/pull/41', comment: 'https://example.com/c/1' }
    },
    'A',
  )
  const at = await opensTask(work, 'succeeded')
  const html = at.dialog().innerHTML
  assert.deepEqual(stepLines(html), [
    ['Writing', '4 min | $2.00', 'Began 08:10 · Opus 5.6 on Codex 1 · Tokens 1.2K in, 1.1K cached, 30 out'],
    ['Check passed', '2 min | ', 'Host'],
    ['Review', '2 min | $0.50', 'Haiku 5.5 on Claude 1 · Tokens –'],
  ])
  assert.deepEqual(standing(html).facts, ['To do', '8 min, $2.50 at API prices'])
  // Only the name, what came of it, the time and the cost are in sight without a press, under no line of heads.
  assert.equal(
    text(/<ol class="steps">([\s\S]*?)<\/ol>/.exec(html)![1]!.replace(/<\/summary>[\s\S]*?<\/details>/g, '')),
    'Writing 4 min $2.00 Check passed 2 min Review 2 min $0.50',
  )
  // The ID of a Work and that of the task are nowhere.
  assert.match(text(html), / Evidence 5 of 5 met ✓ c1 .* ✓ c5 proof 5 of night@example\.com$/)
  assert.doesNotMatch(text(html), /w-0/)
  assert.equal(occurrences('API prices', html), 1)
})

test('the evidence is one press away, each criterion by its requirement with how many are met; one that is not met stands first and is open with it from the start, until a press closes it, and no email stands in one', async () => {
  const work = shownWork(1, [['implement', 'failed', [['failed', 'codex/1']]]], (one) => {
    Object.assign(one.steps[0].attempts[0], { report: criteria('met', 'unmet', 'met'), reason: 'the second is not met' })
  })
  withTask(work, 'Sell.', { c1: 'The `sum` of night@example.com is right.', c2: 'The tax stands there.' })
  const at = await opensTask(work, 'failed')
  const html = () => at.dialog().innerHTML
  const evidence = () => new RegExp(`<details data-note="crit ${ref(1)}"( open)?>`).exec(html())![1] === ' open'
  assert.deepEqual(stepLines(html()), [['Writing 2 of 3 met', '– | –', 'Model – on Codex 1 · Tokens –', 'The second is not met']])
  assert.match(html(), /<span class="st failed">2 of 3 met<\/span>/)
  assert.equal(evidence(), true)
  // Of a criterion whose requirement was not read its ID stands there.
  assert.deepEqual(criteriaOf(html()), [
    ['Evidence 2 of 3 met', true],
    ['Not met The tax stands there.', true],
    ['✓ The sum of night@example.com is right.', false],
    ['✓ c3', false],
  ])
  assert.match(text(html()), /Not met The tax stands there\. proof 2 of night@example\.com ✓ The sum /)
  at.emit('toggle', { dataset: { note: `crit ${ref(1)}` }, open: false })
  at.press({ now: '1' })
  await at.settle()
  assert.equal(evidence(), false)
  at.press({ hide: '1' })
  at.dialog().close()
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  assert.match(text(html()), /proof 2 of hidden ✓ The sum of hidden is right\./)
  assert.doesNotMatch(html(), /night@/)
  // What opened by itself stays open once all is met.
  let now = work
  const tried = await page(lists([item('a', { works: [oneWork(1)] })]), { item: async () => ({ status: 200, body: { works: [now] } }) })
  tried.turn(false)
  tried('#tasks')
  await tried.settle()
  now = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => (one.steps[0].attempts[0].report = criteria('met', 'met', 'met')))
  tried.press({ older: 'again' })
  await tried.settle()
  assert.deepEqual(criteriaOf(paneOf(tried.byId('view').innerHTML)).slice(0, 2), [
    ['Evidence 3 of 3 met', true],
    ['✓ c1', false],
  ])
  // What the newest report says of a criterion counts, over a change and its repair.
  const works = [
    shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => (one.steps[0].attempts[0].report = criteria('met', 'unmet'))),
    shownWork(2, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => (one.steps[0].attempts[0].report = criteria('unmet', 'met'))),
  ]
  const repaired = await page(lists([item('a', { works: [oneWork(2, 'succeeded', { repairs: ref(1) }), oneWork(1)] })]), {
    item: async () => ({ status: 200, body: { works } }),
    hash: '#tasks?task=shop/a',
  })
  await repaired.settle()
  assert.deepEqual(
    criteriaOf(repaired.dialog().innerHTML).map(([line]) => line),
    ['Evidence 1 of 2 met', 'Not met c1', '✓ c2'],
  )
  // What is left to the Check is neither met nor a failure, and criteria that were left out are said.
  const many = async (...statuses: string[]) => {
    const more = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => (one.steps[0].attempts[0].report = criteria(...statuses)))
    return (await opensTask(more, 'succeeded')).dialog().innerHTML
  }
  const met = (count: number) => Array<string>(count).fill('met')
  const kept = await many('check', ...met(50))
  // A step that ended well says nothing of them in its line.
  assert.deepEqual(stepLines(kept), [['Writing', '– | –', 'Model – on Codex 1 · Tokens –']])
  assert.deepEqual(criteriaOf(kept).slice(0, 2), [
    ['Evidence 49 met, 1 left to the Check, 1 not shown', false],
    ['Check c1', false],
  ])
  assert.match(text(kept), / 1 more criterion$/)
  // Then those that are shown are not told as all, also where one that was left out is not met; one that is shown is said.
  assert.match(text(await many(...met(52), 'unmet')), / 3 more criteria$/)
  assert.match(await many('unmet', ...met(52)), /<span class="st failed">49 met, 1 not met, 3 not shown<\/span>/)
  // A step that runs again says so, not what came of the try before.
  const again = shownWork(
    1,
    [
      [
        'implement',
        'running',
        [
          ['failed', 'codex/1'],
          ['running', 'codex/1'],
        ],
      ],
    ],
    (one) => {
      one.steps[0].attempts[0].report = criteria('unmet')
      one.steps[0].attempts[1].startedAt = '2026-01-15T08:14:00.000Z'
    },
  )
  const runs = (await opensTask(again, 'running')).dialog().innerHTML
  assert.match(runs, /<span class="st runs">2 tries · since 08:14<\/span>/)
})

test('a step of several tries says how many and opens to each with its hour, its reason and its own figures; what was not recorded is a dash, and a sum that lacks one ends in "+", on a phone and in a wide window', async () => {
  const worker = (ref: string, from: number, to: number, usage: object, more: object = {}) => ({
    id: `a-${from}`,
    status: 'succeeded',
    worker: ref,
    startedAt: `2026-01-15T08:${from}:00.000Z`,
    endedAt: `2026-01-15T08:${to}:00.000Z`,
    usage,
    ...more,
  })
  const opus = { model: 'claude-opus-5-6' }
  const work = shownWork(
    1,
    [
      ['implement', 'succeeded', []],
      ['check', 'succeeded', []],
      ['review', 'succeeded', []],
      ['repair-1', 'succeeded', []],
      ['check-1', 'failed', []],
      ['report', 'succeeded', []],
      ['quotations', 'succeeded', []],
    ],
    (one) => {
      const runs = [
        [
          worker(
            'claude-code/3',
            10,
            11,
            { durationMs: 60_000, costUsd: 0.1 },
            { ...opus, status: 'failed', unavailable: 'overloaded', reason: 'gave up on the shelf' },
          ),
          worker('claude-code/3', 12, 18, { durationMs: 300_000, inputTokens: 1_200_000, cacheReadTokens: 1_100_000, outputTokens: 30, costUsd: 2 }, opus),
        ],
        [worker('host', 18, 30, {}, { worker: undefined, usage: undefined })],
        [worker('claude-code/1', 30, 33, { durationMs: 180_000, costUsd: 0.6 }, { model: 'claude-haiku-5-5-20260101' })],
        [
          worker('claude-code/3', 33, 35, { durationMs: 120_000, costUsd: 0.5 }, opus),
          worker('claude-code/3', 35, 59, {}, { status: 'lost', usage: undefined }),
        ],
        [worker('host', 35, 39, {}, { worker: undefined, usage: undefined, status: 'failed', reason: 'exited with 1' })],
        [worker('gemini-website/2', 40, 44, { durationMs: 240_000 }, { model: 'auto' })],
        [worker('citations/quote', 44, 45, {}, { usage: undefined })],
      ]
      one.steps.forEach((step: any, n: number) => {
        step.attempts = runs[n]
      })
      one.check = { verdict: 'fail', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 1, timedOut: false, durationMs: 230_000 }
    },
  )
  const at = await page(
    lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'succeeded' }] })], names({ 'gemini-website/2': { label: 'Web' } })),
    { item: async () => ({ status: 200, body: { works: [work] } }) },
  )
  for (const phone of [true, false]) {
    at.turn(phone, phone ? 402 : 1470)
    at.go(linkOf(at('#tasks'), 'a'))
    await at.settle()
    const html = phone ? at.dialog().innerHTML : paneOf(at.byId('view').innerHTML)
    assert.deepEqual(stepLines(html), [
      ['Writing 2 tries', '6 min | $2.10', 'Began 08:10 · Opus 5.6 on Claude 3 · Tokens 1.2M+ in, 1.1M+ cached, 30+ out'],
      ['Try 1 Failed', '1 min | $0.10', 'Began 08:10 · Opus 5.6 on Claude 3 · Tokens –'],
      ['Try 2 Done', '5 min | $2.00', 'Began 08:12 · Opus 5.6 on Claude 3 · Tokens 1.2M in, 1.1M cached, 30 out'],
      ['Check passed', '12 min | ', 'Began 08:18 · Host'],
      ['Review', '3 min | $0.60', 'Began 08:30 · claude-haiku-5-5-20260101 on Claude 1 · Tokens –'],
      ['Repair 2 tries', '2 min+ | $0.50+', 'Began 08:33 · Model – on Claude 3 · Tokens –'],
      ['Try 1 Done', '2 min | $0.50', 'Began 08:33 · Opus 5.6 on Claude 3 · Tokens –'],
      ['Try 2 Lost, found at 08:59', '– | –', 'Began 08:35 · Model – on Claude 3 · Tokens –'],
      ['Check 2 failed', '4 min | ', 'Began 08:35 · Host', 'Exited with 1'],
      ['Report', '4 min | –', 'Began 08:40 · auto on Web · Tokens –'],
      ['Quotations', '1 min | ', 'Began 08:44 · Host, citations/quote'],
    ])
    assert.equal(standing(html).facts.at(-1), '32 min+, $3.20+ at API prices')
    assert.match(text(html), / Try 1 Failed .* The Worker could not take it: overloaded Gave up on the shelf Try 2 Done /)
    assert.equal(occurrences('at API prices', html), 1)
    at.dialog().close()
  }
  // Without any cost there is no word of prices; a step that runs says since when, and is not among what lacks a figure.
  const bare = shownWork(
    2,
    [
      ['implement', 'succeeded', []],
      ['check', 'running', []],
    ],
    (one) => {
      one.steps[0].attempts = [worker('codex/1', 10, 14, { durationMs: 240_000 })]
      one.steps[1].attempts = [{ id: 'c', status: 'running', startedAt: '2026-01-15T08:14:00.000Z' }]
    },
  )
  const other = await opensTask(bare, 'running')
  assert.deepEqual(stepLines(other.dialog().innerHTML), [
    ['Writing', '4 min | –', 'Began 08:10 · Model – on Codex 1 · Tokens –'],
    ['Check since 08:14', ' | ', 'Host'],
  ])
  assert.doesNotMatch(text(other.dialog().innerHTML), /API prices/)
  // Why a step failed or is open again: its own reason, or that its Worker was not there; and a cost below a cent is not $0.00.
  const open = workShow(ref(3), [
    ['implement', 'pending', [['failed', 'codex/1']]],
    ['reports-1.report', 'failed', []],
    ['reports-2.report', 'running', [['running', 'codex/1']]],
  ])
  Object.assign(open.steps[0]!.attempts[0]!, { unavailable: 'quota', usage: { costUsd: 0.001 } })
  open.steps[1]!.reason = 'no Worker is left'
  const odd = detail(open, 'Odd', ['reports-2.report-0'])
  const last = await opensTask(odd, 'running')
  assert.deepEqual(stepLines(last.dialog().innerHTML), [
    ['Writing not finished', '– | under $0.01', 'The Worker could not take it: quota'],
    ['Try 1 Failed', '– | under $0.01', 'Model – on Codex 1 · Tokens –'],
    ['Report 1 failed', ' | ', 'No Worker is left'],
    ['Report 2 not confirmed stopped', ' | ', 'Codex 1'],
  ])
  // One without a try whose line says its whole reason has no fold that repeats it, also where that is long.
  assert.doesNotMatch(last.dialog().innerHTML, /data-note="step [^ ]* reports-1\.report"/)
  assert.equal(occurrences('No Worker is left', last.dialog().innerHTML), 1)
  const long = `No Worker is left ${'for this shelf '.repeat(25)}today`
  open.steps[1]!.reason = long
  const cut = await opensTask(detail(open, 'Odd'), 'running')
  assert.equal(occurrences(long, cut.dialog().innerHTML), 1)
  assert.equal(occurrences('No Worker is left', cut.dialog().innerHTML), 1)
  // Nor is it said twice where the server cut it, once with the name of the step before it.
  const endless = `no Worker is left ${'for this shelf '.repeat(60)}`
  Object.assign(open, { status: 'failed', reason: `step reports-1.report failed: ${endless}` })
  open.steps[1]!.reason = endless
  const ended = await opensTask(detail(open, 'Odd'), 'failed')
  assert.equal(occurrences('No Worker is left', ended.dialog().innerHTML), 1)
})

test('an opened task shows 10 changes and 10 more on a press, asks for the Works of those that were not read, at most 50 at a time and one read at a time, and says when a read failed', async () => {
  const made = Array.from({ length: 45 }, (_, n) => ({ id: ref(100 - n), workflow: 'development', status: 'succeeded' }))
  const first = shownWork(100, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (work) => {
    work.steps[0].attempts[0].usage = { durationMs: 240_000, costUsd: 1 }
  })
  let fail = false
  const held: (() => void)[] = []
  const at = await page(lists([item('a', { works: made })]), {
    item: async (query) => {
      await new Promise<void>((resolve) => held.push(resolve))
      if (fail) return { status: 200, body: { failed: 'the read took over 60 s' } }
      return {
        status: 200,
        body: {
          works: query
            .get('works')!
            .split(',')
            .map((id) => (id === ref(100) ? first : { id, failed: 'gone' })),
        },
      }
    },
  })
  const asked = (from: number) => `project=shop&item=a&works=${Array.from({ length: 10 }, (_, n) => ref(from - n)).join()}`
  const rows = () => changesOf(at.dialog().innerHTML).length
  at.go(linkOf(at('#tasks'), 'a'))
  at.press({ older: '1' })
  assert.deepEqual(at.asked, [asked(100)])
  assert.match(text(at.dialog().innerHTML), /Reading the Works/)
  held.shift()!()
  await at.settle()
  assert.equal(rows(), 10)
  assert.match(text(at.dialog().innerHTML), /Its steps could not be read: gone\..* Show older \(35 more\)/)
  assert.match(changesOf(at.dialog().innerHTML)[1]![1] as string, / – –/)
  // What the task took is of the changes that are shown, and of nine of them it is not known.
  assert.equal(standing(at.dialog().innerHTML).facts.at(-1), 'Last 10 changes: 4 min+, $1.00+ at API prices')
  fail = true
  at.press({ older: '1' })
  held.shift()!()
  await at.settle()
  assert.equal(rows(), 20)
  assert.match(text(at.dialog().innerHTML), /The Works could not be read: the read took over 60 s\./)
  assert.match(text(at.dialog().innerHTML), /^shop A To do .*Its steps could not be read: gone/)
  fail = false
  at.press({ older: '1' })
  held.shift()!()
  await at.settle()
  assert.deepEqual(at.asked, [asked(100), asked(90), asked(90)])
  assert.equal(rows(), 20)
  assert.doesNotMatch(text(at.dialog().innerHTML), /could not be read: the read/)
  // One change of more Works than the server answers at once.
  const round = [...Array.from({ length: 60 }, (_, n) => oneWork(100 - n, 'succeeded', { reviews: ref(1) })), oneWork(1)]
  const long = await page(lists([item('a', { works: round })]), {
    item: async (query) => ({
      status: 200,
      body: {
        works: query
          .get('works')!
          .split(',')
          .map((id) => shownWork(Number(id.slice(2)), [])),
      },
    }),
    hash: '#tasks?task=shop/a',
  })
  await long.settle()
  assert.deepEqual(
    long.asked.map((query) => new URLSearchParams(query).get('works')!.split(',').length),
    [50, 11],
  )
  assert.doesNotMatch(text(long.dialog().innerHTML), /not read|could not/)
  const veiled = await page(lists([item('a', { works: made })]), { item: async () => ({ status: 200, body: { failed: 'no login for night@example.com' } }) })
  veiled.press({ hide: '1' })
  veiled.go(linkOf(veiled('#tasks'), 'a'))
  await veiled.settle()
  assert.match(text(veiled.dialog().innerHTML), /The Works could not be read: no login for hidden\./)
  const unlisted = await page(lists([item('a', { works: made })]))
  unlisted.go(linkOf(unlisted('#tasks'), 'a'))
  await unlisted.settle()
  assert.match(text(unlisted.dialog().innerHTML), /The Works could not be read: the dashboard no longer lists this task\. Read again/)
})

test('the address names the open task: it opens again after a reload, and going back or Close leaves it', async () => {
  const view = lists([item('a b', { title: 'Sell' })])
  const at = await page(view)
  at.go('#tasks')
  const link = linkOf(at.byId('view').innerHTML, 'Sell')
  assert.equal(link, '#tasks?task=shop/a%20b')
  at.byId('view').innerHTML = 'as it was'
  at.go(link)
  assert.equal(at.dialog().open, true)
  at.history.back()
  assert.deepEqual([at.dialog().open, at.location.hash], [false, '#tasks'])
  // Opening and closing a dialog leaves the page under it as it was.
  assert.equal(at.byId('view').innerHTML, 'as it was')
  at.go(link)
  at.dialog().close()
  assert.deepEqual([at.dialog().open, at.location.hash], [false, '#tasks'])
  const again = await page(view, { hash: link })
  assert.equal(again.dialog().open, true)
  assert.match(text(again.dialog().innerHTML), /^shop Sell To do Nothing is linked\. /)
  again.dialog().close()
  assert.equal(again.location.hash, '#tasks')
  // Close after a link went back to the entry before it, and added none.
  at.history.back()
  assert.equal(at.location.hash, '')
  // An address without a page is that of Home, and the dialog opens over it as it is.
  at.go('#home')
  at.byId('view').innerHTML = 'as it was'
  at.go('#?task=shop/a%20b')
  assert.deepEqual([at.dialog().open, at.byId('view').innerHTML], [true, 'as it was'])
  const bare = await page(view, { hash: '#?task=shop/a%20b' })
  assert.match(bare.byId('view').innerHTML, /<section id="quota"/)
  assert.equal(bare.dialog().open, true)
  bare.dialog().close()
  assert.equal(bare.location.hash, '#home')
  const gone = await page(view, { hash: '#tasks?task=shop/none' })
  assert.match(text(gone.dialog().innerHTML), /This task is not in the list\./)
})

test('a reason says its Works in words where the Host says them, and the dialog of a task whose Works it no longer holds says so, not that none is linked', async () => {
  const [a, b, c, d, e_] = [1, 2, 3, 4, 5].map(ref)
  const own = (number: number) => ({ repository: 'example/shop', number, state: 'merged' })
  const at = await page(
    lists([
      item('one', { state: 'in progress', because: `its last Work ${a} failed; ${b} runs; example/other#278 is open`, pulls: [own(278), own(279)] }),
      item('done', { state: 'done', because: `#1 is merged, the last on 2026-01-02; the Host holds no Work ${b}` }),
      item('listed', { state: 'done', because: `done on 2026-01-03, says the list; the Host holds no Work ${b}, ${c}` }),
      item('two', { state: 'in progress', because: `${a}, ${b} run; the Host holds no Work ${c}` }),
      item('many', { state: 'in progress', because: `${a}, ${b}, ${c} and 2 more run; the Host holds no Work ${d}, ${e_}` }),
      item('gone', { because: `the Host holds no Work ${ref(9)}` }),
      item('new'),
    ]),
  )
  /** Why each task stands there, as its dialog says it. */
  const reasons = (from: typeof at, ...ids: string[]) =>
    ids
      .map((id) => {
        from.go(`#tasks?task=shop/${id}`)
        const { says } = standing(from.dialog().innerHTML)
        from.dialog().close()
        return says
      })
      .join('\n')
  const all = reasons(at, 'one', 'done', 'listed', 'two', 'many')
  assert.match(all, /^Its last Work failed\. 1 Work runs\. example\/other#278 is open/)
  for (const [title, says] of [
    ['gone', /^shop Gone To do .* The Host no longer holds the Works this task names\./],
    ['new', /^shop New To do .* No Work is linked\./],
  ] as const) {
    at.go(linkOf(at('#tasks'), title))
    assert.match(text(at.dialog().innerHTML), says, title)
    at.dialog().close()
  }
  // Words of the list are not the Host's: an ID in them is "a Work".
  const words = await page(
    lists([
      item('words', { state: 'waiting', because: `its last Work ${a} failed; ask who saw the last Work ${b}; ${c}, ${d} and 2 more run late; ${c}, ${d} run` }),
    ]),
  )
  assert.match(reasons(words, 'words'), /^Its last Work failed\. Ask who saw the last Work a Work\. A Work, a Work and 2 more run late\. A Work, a Work run\.$/)
  assert.match(all, /the last on 2026-01-02\. The Host no longer holds a Work it names/)
  assert.match(all, /Done on 2026-01-03, says the list\. The Host no longer holds 2 Works it names/)
  assert.match(all, /2 Works run\. The Host no longer holds a Work it names/)
  assert.match(all, /5 Works run\. The Host no longer holds 2 Works it names/)
  // The day of the last merge is the one the Host says, that of UTC, also where the browser is still in the day before.
  process.env.TZ = 'America/Los_Angeles'
  try {
    assert.match(reasons(at, 'done'), /#1 is merged, the last on 2026-01-02\./)
  } finally {
    process.env.TZ = 'UTC'
  }
  assert.doesNotMatch(all, /Work a Work|a Work, a|a Work run/)
  // Each form of the Host is a whole part: with words after it, the ID is of the list.
  for (const [because, says] of [
    [`its last Work ${a} failed late`, /^Its last Work a Work failed late/],
    // Nothing after it.
    [`its last Work ${a} was cancelled`, /^Its last Work was cancelled/],
    [`the result of its last Work ${a} was not published yet`, /^The result of its last Work a Work was not published yet/],
    [`its last Work ${a} failed… or not`, /^Its last Work a Work failed… or not/],
    [`${c} runs late`, /^A Work runs late/],
    [`${c}, ${d} run… by hand`, /^A Work, a Work run… by hand/],
    // A list of missing Works that `status` cut inside.
    [`the Host holds no Work ${a}, ${b}, w-00…`, /^The Host no longer holds Works it names/],
    [`the Host holds no Work w-0…`, /^The Host no longer holds Works it names/],
    [`the Host holds no Work ${a}, ${b} and 1…`, /^The Host no longer holds Works it names/],
  ] as const) {
    const one = await page(lists([item('x', { because })]))
    assert.match(reasons(one, 'x'), says, because)
  }
})

test('each change of a task is one row with its reviews and repairs, its pull request or its kind, the time and cost of all its steps and the end of the last; what runs or has an open pull request is first, and only the first of them is open', async () => {
  const made = (n: number, day: number, more: object = {}) =>
    shownWork(n, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (work) => {
      const [step] = work.steps
      Object.assign(step.attempts[0], {
        startedAt: `2026-01-0${day}T10:00:00.000Z`,
        endedAt: `2026-01-0${day}T10:04:00.000Z`,
        usage: { durationMs: 240_000, costUsd: 1 },
      })
      Object.assign(work, { admittedAt: `2026-01-0${day}T09:00:00.000Z` }, more)
    })
  const pr = (number: number) => ({ publication: { attempts: [], number } })
  const works = [
    made(11, 1, pr(290)),
    made(12, 2, { ...pr(290), workflow: { id: 'review', version: 1 }, reviews: ref(11) }),
    made(13, 3, { ...pr(290), repairs: ref(12) }),
    made(14, 4, { ...pr(278), workflow: { id: 'review', version: 1 }, reviews: ref(20) }),
    made(5, 5, { ...pr(278), repairs: ref(20) }),
    made(6, 6, { workflow: { id: 'research', version: 1 } }),
    made(7, 1, pr(300)),
    // Two that name each other stand alone.
    made(8, 7, { workflow: { id: 'review', version: 1 }, reviews: ref(9) }),
    made(9, 7, { repairs: ref(8) }),
    made(10, 7, { status: 'running' }),
  ]
  const rows = [
    oneWork(10, 'running'),
    oneWork(9, 'succeeded', { repairs: ref(8) }),
    oneWork(8, 'succeeded', { workflow: 'review', reviews: ref(9) }),
    oneWork(6, 'succeeded', { workflow: 'research' }),
    oneWork(5, 'succeeded', { repairs: ref(20) }),
    oneWork(14, 'succeeded', { workflow: 'review', reviews: ref(20) }),
    // What became of its last Work is over once its pull request is merged.
    oneWork(13, 'failed', { repairs: ref(12) }),
    oneWork(12, 'succeeded', { workflow: 'review', reviews: ref(11) }),
    oneWork(11),
    oneWork(7),
  ]
  const pulls = [pullAt(290, 'merged'), pullAt(300)]
  const at = await page(lists([item('a', { works: rows, pulls })]), { item: async () => ({ status: 200, body: { works } }), hash: '#tasks?task=shop/a' })
  await at.settle()
  const html = at.dialog().innerHTML
  assert.deepEqual(changesOf(html), [
    ['runs', 'Title 10 Development, runs 4 min $1.00 10:04, 7 Jan', true],
    ['', 'Title 7 PR 300 open 4 min $1.00 10:04, 1 Jan', false],
    ['', 'Title 9 Repair 4 min $1.00 10:04, 7 Jan', false],
    ['', 'Title 8 Review 4 min $1.00 10:04, 7 Jan', false],
    ['', 'Title 6 Research 4 min $1.00 10:04, 6 Jan', false],
    ['', 'Title 5 PR 278 4 min $1.00 10:04, 5 Jan', false],
    ['', 'Title 14 PR 278 4 min $1.00 10:04, 4 Jan', false],
    ['', 'Title 11 PR 290 merged 12 min $3.00 10:04, 3 Jan', false],
  ])
  assert.ok(standing(html).facts.includes('40 min, $10.00 at API prices'), standing(html).facts.join())
  assert.doesNotMatch(text(html), / ago\b/)
  // One with an open pull request is among the 10 shown, and first, however old: the list tells whose it is, by its repository too.
  const old = Array.from({ length: 12 }, (_, n) => oneWork(60 - n))
  const pull = (n: number, repository: string) => ({ ...old[n], pull: { repository, number: 7 } })
  const both = await page(
    lists([
      item('a', {
        works: [pull(0, 'example/other'), ...old.slice(1, 11), pull(11, 'example/shop')],
        pulls: [{ ...pullAt(7, 'merged'), repository: 'example/other' }, pullAt(7)],
      }),
    ]),
    {
      item: async (query) => ({
        status: 200,
        body: {
          works: query
            .get('works')!
            .split(',')
            .map((id) => shownWork(Number(id.slice(2)), [])),
        },
      }),
      hash: '#tasks?task=shop/a',
    },
  )
  await both.settle()
  assert.equal(new URLSearchParams(both.asked[0]).get('works'), [ref(49), ...old.slice(0, 9).map(({ id }) => id)].join())
  assert.deepEqual(
    changesOf(both.dialog().innerHTML)
      .slice(0, 3)
      .map(([, line, open]) => [line, open]),
    [
      ['Title 49 PR 7 open 09:00, 15 Jan', true],
      ['Title 60 PR 7 merged 09:00, 15 Jan', false],
      ['Title 59 Development 09:00, 15 Jan', false],
    ],
  )
  // An address that is not https is named and not linked, of a pull request of the task and of what a Work published.
  const url = 'javascript:alert(1)'
  const bad = shownWork(1, [], (work) => {
    work.publication = { attempts: [], number: 41, url, comment: url }
  })
  const other = await page(lists([item('a', { works: [oneWork(1)], pulls: [{ repository: 'example/shop', number: 7, state: 'open', url }] })]), {
    item: async () => ({ status: 200, body: { works: [bad] } }),
  })
  other.go(linkOf(other('#tasks'), 'a'))
  await other.settle()
  const dialog = other.dialog().innerHTML
  assert.match(text(dialog), /^shop A To do PR 7 open .* PR 41$/)
  assert.ok(!dialog.includes('javascript:'), dialog)
})

test('each Check reads as it ended and the Verdict stands at its own, a result that was not published says why, and earlier Attempts are counted', async () => {
  const work = shownWork(1, [['check', 'failed', Array.from({ length: 22 }, (_, n): [string, string] => [n < 21 ? 'lost' : 'failed', 'host'])]], (one) => {
    one.check = { verdict: 'fail', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 1, timedOut: false, durationMs: 90_000 }
    one.publication = { attempts: [{ at: AT, outcome: 'failed', reason: 'no network' }] }
  })
  const at = await opensTask(work, 'succeeded')
  const shown = text(at.dialog().innerHTML)
  assert.match(shown, /Check 22 tries · failed 2 min\+ Host /)
  assert.doesNotMatch(shown, /passed/i)
  assert.match(shown, /Not published: no network/)
  assert.match(shown, /2 earlier Attempts not shown\. Try 3 Lost – Host Try 4 .* Try 22 Failed 2 min Host /)
  // A step of a later round counts from 2, though its ID counts the repairs.
  const rounds = shownWork(
    1,
    ['check', 'review', 'repair-1', 'check-1', 'review-1', 'repair-2'].map((id) => [id, 'pending', []]),
  )
  const named = await opensTask({ ...rounds, status: 'running' }, 'running')
  assert.deepEqual(
    stepLines(named.dialog().innerHTML).map(([name]) => name),
    ['Check', 'Review', 'Repair', 'Check 2', 'Review 2', 'Repair 2'].map((name) => `${name} not begun`),
  )
  // Once the Work has ended none of them is to come.
  const over = await opensTask(rounds, 'succeeded')
  assert.deepEqual(stepLines(over.dialog().innerHTML), [])
  // The Host gives the Verdict of the newest Check alone.
  const lines = async (verdict: 'pass' | 'fail', ...states: string[]) => {
    const many = shownWork(
      1,
      states.map((state, n) => [n ? `check-${n}` : 'check', state, state === 'pending' ? [] : [[state, 'host']]]),
      (one) => {
        one.check = { verdict, subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 0, timedOut: false, durationMs: 90_000 }
      },
    )
    const at = await opensTask(many, 'succeeded')
    return stepLines(at.dialog().innerHTML).map(([name, figures]) => `${name} ${figures!.split(' | ')[0]!.trim()}`.trim())
  }
  assert.deepEqual(await lines('pass', 'failed', 'succeeded', 'pending'), ['Check failed –', 'Check 2 passed 2 min'])
  assert.deepEqual(await lines('pass', 'succeeded', 'running'), ['Check passed 2 min', 'Check 2 running'])
  // One that ended without a Verdict leaves that of the Check before it.
  assert.deepEqual(await lines('pass', 'succeeded', 'failed'), ['Check passed 2 min', 'Check 2 failed –'])
  // What stopped a step is said below it without a press: as text, with its times as the page says them, cut, and with emails hidden.
  const broke = async (reason: string) => {
    const one = shownWork(2, [['implement', 'failed', [['failed', 'codex/1']]]], (one) => {
      Object.assign(one, { status: 'failed', reason, publication: { number: 8, url: 'https://example.com/shop/pull/8', attempts: [] } })
    })
    const at = await page(lists([item('a', { works: [{ id: one.id, workflow: 'development', status: 'failed' }] })]), {
      storage: new Map([['hide-emails', '1']]),
      hash: '#tasks?task=shop/a',
      item: async () => ({ status: 200, body: { works: [one] } }),
    })
    await at.settle()
    return at.dialog().innerHTML
  }
  const refused = await broke('refused <img src=x> by night@example.com at 2026-01-14T07:30:00.000Z')
  assert.match(refused, /<p class="bad">Refused &#60;img src=x&#62; by hidden at 07:30, 14 Jan\.<\/p>/)
  assert.ok(refused.includes('<a href="https://example.com/shop/pull/8">PR 8</a>'), refused)
  assert.equal(/<p class="bad">(Y*y*…)<\/p>/i.exec(await broke('y'.repeat(700)))?.[1]!.length, 601)
  const old = await opensTask({ id: ref(1), failed: 'Tool work_show not found', missing: true } as never, 'succeeded')
  assert.match(old.dialog().innerHTML, /<p class="bad">Its steps could not be read: Tool work_show not found\.<\/p>/)
})

test('a view of an older release, without `askedMore`, draws every page', async () => {
  const { askedMore: _, ...older } = scheduled()
  const at = await page(older)
  for (const width of [800, 1280]) {
    at.turn(false, width)
    assert.deepEqual(
      ['#home', '#tasks', '#research'].map((hash) => headings(at(hash))[0]),
      ['1 2 things for you', '1 Tasks', '1 Research'],
    )
  }
})

test('a text and the Works of a task that never come end with a reason after the time of the server, and can be asked for again', async () => {
  const never = () => new Promise<never>(() => {})
  let reply: () => Promise<{ status: number; body: object }> = never
  const work = shownWork(1, [['implement', 'succeeded', []]])
  const shown = lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'succeeded' }] })])
  const at = await page(shown, { item: () => reply(), whole: () => reply() })
  for (const [open, where, again, body, says] of [
    [() => at.press({ answer: 'w-0000000000000005' }), 'whole', { reanswer: 'w-0000000000000005' }, { text: 'Whole.' }, /^Whole\.$/],
    [
      () => {
        at('#tasks')
        at.go(linkOf(at('#tasks'), 'a'))
      },
      'dlg',
      { older: '1' },
      { works: [work] },
      / Writing$/,
    ],
  ] as const) {
    reply = never
    at.bounds.length = 0
    open()
    await at.settle()
    assert.ok(at.bounds.at(-1)! > 60_000, `${Object.keys(again)}: ${at.bounds.join()}`)
    await at.overdue()
    assert.ok(at.signals.at(-1)?.aborted)
    const html = at.byId(where).innerHTML
    assert.match(text(html), /could not be read: the dashboard did not answer\. (Try|Read) again/)
    assert.ok(html.includes(`data-${Object.keys(again)[0]}=`))
    reply = async () => ({ status: 200, body })
    at.press(again as never)
    await at.settle()
    assert.match(text(at.byId(where).innerHTML), says)
  }
})

test('a dialog follows the newer state of its Works, says when the list is not known, and counts one criterion as one', async () => {
  const work = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => {
    one.status = 'running'
    one.waiting = 'a free Slot'
    one.steps[0].attempts[0].summary = 'Rows:\n\n| a | b |\n| - | - |\n| 1 | 2 |'
    one.steps[0].attempts[0].report = {
      status: 'done',
      reason: '',
      criteria: Array.from({ length: 51 }, (_, n) => ({ id: `c${n}`, status: 'met', evidence: 'x' })),
    }
  })
  const shown = lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'running' }] })])
  const at = await page(shown, { item: async () => ({ status: 200, body: { works: [work] } }) })
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  assert.match(text(at.dialog().innerHTML), / Waiting for a free Slot Evidence 50 met, 1 not shown .* 1 more criterion$/)
  Object.assign(shown, lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'failed' }] })]))
  // Written again, the dialog of the stand-in is at its top and has lost the focus, so the page has to put both back.
  const dlg = at.dialog() as ReturnType<typeof at.dialog> & { scrollTop: number }
  const focused: string[] = []
  const frame = `frame-dlg-${work.id}-1`
  const table = { id: frame, scrollLeft: 0, focus: () => focused.push(frame) }
  let written = dlg.innerHTML
  Object.defineProperty(dlg, 'innerHTML', {
    get: () => written,
    set: (html: string) => {
      written = html
      dlg.scrollTop = table.scrollLeft = 0
    },
  })
  dlg.querySelector = (selector: string) => (selector === 'h2' ? { id: '', focus() {} } : { focus: () => focused.push(selector) })
  dlg.scrollTop = 240
  at.focus({ tagName: 'SUMMARY', parentElement: { dataset: { note: `crit ${work.id}` } }, closest: () => null })
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual([dlg.scrollTop, focused], [240, [`[data-note="crit ${work.id}"]>summary`]])
  at.focus({ tagName: 'BUTTON', dataset: { close: '1' }, closest: () => null })
  at.press({ now: '1' })
  await at.settle()
  assert.equal(focused.at(-1), '[data-close="1"]')
  // So has a table, which scrolls sideways.
  assert.ok(written.includes(`<div class="frame" id="${frame}"`), written)
  dlg.querySelectorAll = () => [table]
  table.scrollLeft = 90
  const { querySelector } = dlg
  dlg.querySelector = (selector: string) => (selector === `#${frame}` ? table : querySelector(selector))
  at.focus({ tagName: 'DIV', id: frame, dataset: {}, closest: () => null })
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual([table.scrollLeft, focused.at(-1)], [90, frame])
  assert.match(text(at.dialog().innerHTML), / Failed\. Its steps were read while it ran: open the task again to read its end\. /)
  assert.doesNotMatch(text(at.dialog().innerHTML), /Waiting for/)
  const unread = made((answer) => {
    answer.todo.items = []
    answer.todo.unknown = 'the lists could not be found'
  })
  const lost = await page(unread, { hash: '#tasks?task=shop/a' })
  assert.match(text(lost.dialog().innerHTML), /The task list is not known, so this task cannot be shown\./)
  const cut = await page(
    made((answer) => {
      answer.todo.items = [{ project: 'shop', list: listed([item('b')], 2) }]
    }),
    { hash: '#tasks?task=shop/a' },
  )
  assert.match(text(cut.dialog().innerHTML), /The task list is not known/)
  const all = await page(
    made((answer) => {
      answer.todo.items = [{ project: 'shop', list: listed([item('b')]) }]
    }),
    { hash: '#tasks?task=shop/a' },
  )
  assert.match(text(all.dialog().innerHTML), /This task is not in the list\./)
  // A Project that no list here is of may be among those that are not known or were left out.
  for (const [change, says] of [
    [() => {}, /This task is not in the list\./],
    [
      (answer: any) => {
        answer.todo.unknown = 'no'
      },
      /The task list is not known/,
    ],
    [
      (answer: any) => {
        answer.todo.omitted = 1
      },
      /The task list is not known/,
    ],
  ] as const) {
    const attic = await page(made(change), { hash: '#tasks?task=attic/a' })
    assert.match(text(attic.dialog().innerHTML), says)
  }
  // status cuts a long ID, so without todo.list the open task may be the one with the cut ID.
  const long = `a-${'long-'.repeat(20)}id`
  const short = made((answer) => {
    answer.todo.items = [{ project: 'shop', list: listed([item(`${long.slice(0, 37)}…`)]) }]
  })
  const open = await page(short, { hash: `#tasks?task=shop/${long}` })
  assert.match(text(open.dialog().innerHTML), /The task list is not known/)
  const other = await page(short, { hash: '#tasks?task=shop/b' })
  assert.match(text(other.dialog().innerHTML), /This task is not in the list\./)
})

const PULL = 'https://github.com/example/shop/pull/41'
const occurrences = (words: string, all: string) => all.split(words).length - 1

test('a pull request that passes the gate and waits for its merge stands in the question that names it, with its link and no button that merges it', async () => {
  const shown = made((answer) => {
    answer.pullRequests.items[0].open.items = [pullOf(41)]
    answer.operator.asked.items = [{ project: 'shop', text: '- 2026-01-15 07:00 UTC: Merge PR 41? Recommend: yes.', omitted: 0 }]
  })
  // With all that a view would give to a page that may merge.
  const at = await page({ ...shown, approve: { repository: 'example/shop', token: 'made-up', presses: [], closed: [] } })
  const link = `<a href="${PULL}">PR 41</a>`
  const [asked] = sheets(at)
  assert.ok(asked!.includes(link), asked)
  assert.deepEqual(asked!.match(/<button[^>]*>/g), ['<button class="round" data-close="1" aria-label="Close">'])
  // Nothing else of the page knows the way to a merge.
  assert.doesNotMatch(SOURCE, /approve|data-(?:review|merge)/i)
})

test('closing a dialog puts the focus on what opened it, also a link that got no focus from the press and with a new view in between, and else on the heading', async () => {
  const shown = lists([item('a')], {}, (answer) => {
    answer.operator.asked.items = [{ project: 'shop', text: '- Say when.', omitted: 0 }]
  })
  const at = await page({ ...shown, settings: scheduled().settings })
  const focused: string[] = []
  // As in Safari, a press gives nothing the focus.
  at.byId('view').querySelector = (selector: string) => ({ focus: () => focused.push(selector) })
  const close = async (selector: string) => {
    at.found.set(selector, { focus: () => focused.push(selector) })
    assert.equal(at.dialog().open, true, selector)
    at.press({ now: '1' })
    await at.settle()
    at.dialog().close()
    assert.deepEqual(focused.splice(0), [selector])
  }
  const button = (hash: string, kind: string) => {
    const [, before, value] = new RegExp(`<button ([^>]*)data-${kind}="([^"]*)"`).exec(at(hash)) ?? assert.fail(kind)
    const id = /\bid="([^"]*)"/.exec(before!)?.[1]
    focused.length = 0
    at.emit('click', { closest: (selector: string) => (selector === 'button' ? { id: id && plain(id), dataset: { [kind]: plain(value!) } } : null) })
    return id ? `#${plain(id)}` : `[data-${kind}="${plain(value!)}"]`
  }
  for (const [hash, kind] of [
    ['', 'wait'],
    ['', 'sign'],
    ['', 'acc'],
    [topicAt('shop', ''), 'answer'],
  ] as const)
    await close(button(hash, kind))
  at.go('#tasks')
  const href = linkOf(at.byId('view').innerHTML, 'a')
  focused.length = 0
  const link = { tagName: 'A', dataset: {}, getAttribute: () => href }
  at.emit('click', { closest: (selector: string) => (selector === 'a' ? link : null) })
  at.go(href)
  await close(`a[href="${href}"]`)
  // Opened by its address, nothing on the page opened it.
  const again = await page(shown, { hash: href })
  again.byId('view').querySelector = (selector: string) => ({ focus: () => focused.push(selector) })
  again.dialog().close()
  assert.deepEqual(focused, ['h1'])
})

test('what was not read is said on Home where it may hide a question or a sign-in, its operation in words with what the Host said, and else not; each other page says what it lacks', async () => {
  const gone = { failed: 'Tool <x> not found', missing: true as const }
  const missing: Partial<Answers> = {
    research: gone,
    host: gone,
    workers: gone,
    works: gone,
    shown: [[RUNNING, { failed: 'no answer' }]],
    lists: [['shop', gone]],
  }
  const home = async (change: (answer: any) => void = () => {}, more: Partial<Answers> = missing) =>
    page(
      made((answer) => {
        const { items } = answer.running
        quiet(answer)
        answer.running.items = items
        change(answer)
      }, more),
    )
  const fold = (html: string) => /<details data-note="unread"><summary>Something more may wait<\/summary>([\s\S]*?)<\/details>/.exec(html)?.[1]
  // Nothing of this can hide a question.
  const at = await home()
  assert.match(at(), /^<h1>Nothing waits for you<\/h1>/)
  assert.equal(fold(at()), undefined)
  assert.doesNotMatch(at(), /not found|no answer/)
  assert.match(text(at()), /The quota is not known\./)
  assert.match(text(at('#research')), /The schedules are not known\. The answers are not known\./)
  assert.doesNotMatch(text(at('#research')), /No topic yet/)
  // Each of these can.
  const hides: [(answer: any) => void, string][] = [
    [(answer) => void (answer.operator.asked.omitted = 1), 'The notes of 1 more Project are not shown'],
    [(answer) => void (answer.operator.asked.items = [{ project: 'garden', unknown: 'HANDOFF.md is a link' }]), 'notes of garden: HANDOFF.md is a link'],
    [(answer) => Object.assign(answer.operator.asked, { items: [], unknown: 'no Projects' }), 'notes: no Projects'],
    [(answer) => void (answer.operator.signedOut.omitted = 2), '2 more sign-ins not shown'],
  ]
  for (const [change, says] of hides)
    for (const width of [800, 1280]) {
      const one = await home(change)
      one.turn(false, width)
      assert.match(one(), /^<h1>Not known what waits<\/h1>/, says)
      const said = fold(one()) ?? assert.fail(says)
      assert.ok(text(said).includes(says), `${says}: ${said}`)
      for (const line of ['Schedules', 'Accounts', 'Answers of research', 'Lists of Works', 'Whole task lists (shop)'])
        assert.equal(occurrences(`<p class="d">${line}: Tool &#60;x&#62; not found</p>`, said), 1, `${line}: ${said}`)
      assert.ok(text(said).includes('Steps of a Work (The export command writes CSV): no answer'), said)
      assert.doesNotMatch(said, /work\.|todo\.|class="bad"/)
    }
  // With a question that is known the title counts that, and the fold still says that there may be more.
  const both = await home((answer) => Object.assign(answer.operator.asked, { items: [{ project: 'shop', text: '- Say when.', omitted: 0 }], omitted: 1 }))
  assert.match(both(), /^<h1>1 thing for you<\/h1>/)
  assert.ok(fold(both()))
})

test('a view with an error says why, over the last good view and without one', async () => {
  const good = await page({ ...made(), error: 'the <Host> is gone' })
  assert.equal(good.byId('old').hidden, false)
  assert.match(good.byId('old').textContent, /^System could not be read: the <Host> is gone\. This is from 09:00\.$/)
  const none = await page({ error: 'the <Host> is gone' })
  assert.equal(text(none.byId('view').innerHTML), 'System was not read System could not be read: the <Host> is gone. The round arrow asks again.')
})

/** A view of a Schedule of the Host, with the entries of the settings. */
const scheduled = (more: object = {}) => ({
  ...made(undefined, {
    host: {
      result: {
        ...hostStatus(),
        schedules: [{ name: 'often', nextAt: AT }],
      },
    },
  }),
  settings: {
    entries: [
      { name: 'often', project: 'shop', workflow: 'research', at: '*:5/15', reports: 4 },
      { name: 'five', project: 'shop', workflow: 'brainstorm', at: '*-*-* 2/6:00:00' },
      { name: 'morning', project: 'library', workflow: 'research', at: '*-*-* 08:00:00' },
      { name: 'odd', project: 'library', workflow: 'research', at: 'Mon *-*-* <b>:00' },
    ],
    ...more,
  },
})

test('Questions has every question that is asked now with the hour it began, then those to come under their days with hour and Topic, of the chosen Project or of all, and says what is not known: beside the list on a computer, on a page of its own on a phone', async () => {
  const running = (work: string, project: string, title: string, topic: string, admittedAt: string) => ({
    work,
    project,
    title,
    topic,
    admittedAt,
    status: 'running',
  })
  const results = [
    running(ref(21), 'shop', 'How long do shops wait?', 'retries', '2026-01-15T08:40:00.000Z'),
    running(ref(22), 'library', 'Who <i> rounds?', 'tax', '2026-01-14T23:10:00.000Z'),
    ...researchList().results,
  ]
  const turn = (name: string, ...questions: object[]) => ({ name, questions, refused: [], resting: 0 })
  const turns = () => [
    turn(
      'often',
      { title: 'Retry when?', topic: 'retries', at: '2026-01-15T09:30:00.000Z' },
      { title: 'Retry how often?', topic: 'retries', at: '2026-01-16T11:00:00.000Z' },
      // What the Host refuses before it is asked, and what follows it, does not come.
      { title: 'Retry no more?', topic: 'retries', why: 'its goal is missing' },
    ),
    turn(
      'morning',
      { title: 'Which <b>tax?', topic: 'tax', at: '2026-01-15T10:00:00.000Z' },
      { title: 'Which rate?', topic: 'tax', at: '2026-01-16T08:00:00.000Z' },
    ),
  ]
  const view = (change: (one: any) => void = () => {}, list: object = {}) => {
    const one: any = { ...scheduled(), learning: learning('# A report') }
    one.results = (made(undefined, { research: { result: { results, ...list } } as never }) as any).results
    one.resultsMore = (made(undefined, { research: { result: { results, ...list } } as never }) as any).resultsMore
    one.settings = { entries: one.settings.entries.filter(({ name }: any) => ['often', 'morning'].includes(name)), turns: turns() }
    one.schedules = one.settings.entries.map(({ name, project }: any) => ({ name, project, nextAt: '2026-01-15T10:00:00.000Z', troubles: [] }))
    change(one)
    return one
  }
  const tax = topicAt('library', 'tax')
  const retries = topicAt('shop', 'retries')
  const every = [
    ['Being asked now', ['08:40 How long do shops wait? Retries <i>', retries], ['Wed 23:10 Who <i> rounds? Tax', tax]],
    ['Today', ['09:30 Retry when? Retries <i>', retries], ['10:00 Which <b>tax? Tax', tax]],
    ['16 Jan', ['08:00 Which rate? Tax', tax], ['11:00 Retry how often? Retries <i>', retries]],
  ]
  for (const phone of [true, false]) {
    const open = async (given: any) => {
      const at = await page(given)
      at.turn(phone)
      const row = text(/<a class="it one" id="questions" href="#research\?questions"[^>]*>([\s\S]*?)<\/a>/.exec(at('#research'))![1]!)
      const shown = () => {
        const html = at.byId('view').innerHTML
        return phone ? html : paneOf(html)
      }
      at.go('#research?questions')
      return { at, row, shown }
    }
    const days = (html: string) =>
      [...html.matchAll(/<section><h[23] class="hh">([^<]*)<\/h[23]>([\s\S]*?)<\/section>/g)].map(([, day, held]) => [
        day,
        ...[...held!.matchAll(/<a class="[^"]*\bask\b[^"]*" id="[^"]*" href="([^"]*)">([\s\S]*?)<\/a>/g)].map(([, to, one]) => [text(one!), plain(to!)]),
      ])
    const { at, row, shown } = await open(view())
    assert.equal(row, 'Questions 2 now, 4 to come')
    assert.deepEqual(days(shown()), every)
    assert.match(text(shown()), / A question that fails is asked again, and those after it come later\.$/)
    assert.doesNotMatch(shown(), /Retry no more|How do shops round tax|<b>|<i>/)
    // On a phone it is a page of its own with the way back; on a computer it stands beside the list, whose row is the chosen one.
    if (phone) assert.match(shown(), /^<p class="back"><a href="#research">.*<h1>Questions<\/h1>/)
    else
      assert.deepEqual(
        [/ id="(\w+)" href="[^"]*" aria-current="true"/.exec(at.byId('view').innerHTML)?.[1], headings(shown())[0]],
        ['questions', '2 Questions'],
      )
    // It follows the chosen Project.
    at.press({ project: 'library' })
    assert.deepEqual(
      days(shown()),
      every.map(([day, ...rows]) => [day, ...rows.filter(([, to]) => to === tax)]),
    )
    // A press leads to the Topic, and on a phone the way back is to the question that was pressed.
    at.press({ project: '' })
    if (phone) {
      const did: string[] = []
      for (const id of ['questions', `asked-${ref(22)}`]) Object.assign(at.byId(id), { focus: () => did.push(id) })
      const followed = { id: `asked-${ref(22)}`, tagName: 'A', getAttribute: () => tax }
      at.emit('click', { closest: (selector: string) => (selector === 'a' ? followed : null) })
      at.go(tax)
      assert.equal(headings(shown())[0], '1 Tax')
      at.history.back()
      assert.deepEqual([at.location.hash, did.splice(0)], ['#research?questions', [`asked-${ref(22)}`]])
    }

    // What could not be read is said, never "None", and its number is the least there is.
    const says = async (change: (one: any) => void, list?: object) => {
      const one = await open(view(change, list))
      return [one.row, text(one.shown())] as const
    }
    const runs = (one: any, n: number) => one.running.push({ ...one.running[0], id: ref(n), workflow: 'research' })
    const none = (one: any) => ((one.results = []), (one.settings.turns = [turn('often'), turn('morning')]))
    const cases: [string, readonly [string, string], string, RegExp, RegExp?][] = [
      [
        'nothing asks',
        await says((one) => (none(one), (one.settings.entries = []), (one.settings.turns = []), (one.schedules = []))),
        'Questions 0 to come',
        /Being asked now None at this moment\. No question is to come\.$/,
        /not known/i,
      ],
      [
        'the files of one',
        await says((one) => (one.settings.turns[0] = { name: 'often', failed: 'EACCES' })),
        'Questions 2 now, 2+ to come',
        /Which others come is not known\. often: The questions are not shown: EACCES\./,
      ],
      ['more of one', await says((one) => (one.settings.turns[0].more = 3)), 'Questions 2 now, 4+ to come', /often: 3 more questions not read\./],
      [
        'those after the first',
        await says((one) => delete one.settings.turns[0].questions[1].at),
        'Questions 2 now, 3+ to come',
        /Which others come is not known\. often: when 1 more question comes is not known\.$/,
      ],
      [
        'when any of one comes',
        await says((one) => one.settings.turns[0].questions.forEach((q: any) => delete q.at)),
        'Questions 2 now, 2+ to come',
        /Which others come is not known\. often: Next at 10:00$/,
      ],
      [
        // Nothing comes of it, and that is known.
        'one that is paused',
        await says((one) => ((one.settings.entries[0].paused = true), one.settings.turns[0].questions.forEach((q: any) => delete q.at))),
        'Questions 2 now, 2 to come',
        /11:00|Which rate\?/,
        /not known|often/,
      ],
      ['one that is not known', await says((one) => one.settings.turns.shift()), 'Questions 2 now, 2+ to come', /often: Its questions are not known\./],
      [
        'the settings',
        await says((one) => (one.settings = { failed: 'it is not YAML', entries: [], turns: [] })),
        'Questions 2 now',
        /Which questions come is not known\. /,
        /No question is to come/,
      ],
      [
        'the Schedules',
        await says((one) => ((one.schedules = []), (one.schedulesUnknown = true))),
        'Questions 2 now',
        /Which questions come is not known\. often: Next time not known morning: Next time not known/,
        /No question is to come/,
      ],
      // Every running Work is known, so older answers that were not read hide nothing that is asked now.
      [
        'older answers',
        await says((one) => (one.results = []), { next: ref(30) }),
        'Questions 4 to come',
        /Being asked now None at this moment\./,
        /not known/i,
      ],
      ['older answers beside those asked', await says((one) => runs(one, 21), { next: ref(30) }), 'Questions 2 now, 4 to come', /08:40 How long/, /not known/i],
      [
        'the answers',
        await says((one) => ((one.results = []), one.unknown.push('research.list: gone'))),
        'Questions 4 to come',
        /Being asked now Not known\./,
        /None at/,
      ],
      [
        'running Works left out',
        await says((one) => ((one.results = []), (one.runningLeft = 1))),
        'Questions 4 to come',
        /Being asked now Not known\./,
        /None at/,
      ],
      [
        'a running research that is not among the answers',
        await says((one) => ((one.results = []), runs(one, 31)), { next: ref(30) }),
        'Questions 4 to come',
        /Being asked now Not known\./,
        /None at/,
      ],
      ['the same beside those asked', await says((one) => runs(one, 31), { next: ref(30) }), 'Questions 2+ now, 4 to come', /08:40 How long/],
    ]
    for (const [what, [line, whole], wanted, said, never] of cases) {
      assert.equal(line, wanted, what)
      assert.match(whole, said, what)
      if (never) assert.doesNotMatch(whole, never, what)
    }
  }
  const at = await page(view(undefined, { next: ref(30) }))
  at.go('#research?questions')
  assert.match(text(at.byId('view').innerHTML), / Older answers of research are not read\.$/)
})

test('a paused Schedule is shown as paused in its topic, and no page and no dialog has a control that changes a Schedule or a Question', async () => {
  const view = scheduled()
  Object.assign(view.settings.entries[0]!, { paused: true })
  Object.assign(view.settings, {
    turns: [{ name: 'often', nextAt: '2026-01-15T11:00:00.000Z', questions: [{ title: 'Which?', topic: 'often' }], refused: [], resting: 1 }],
  })
  // What went wrong before the pause is no trouble now.
  Object.assign(view.schedules.find((one) => one.name === 'often')!, { last: 'failed', reason: 'calendar', troubles: ['two failed'] })
  const at = await page(view)
  const buttons = (html: string) => [...html.matchAll(/<button [^>]*?data-(\w+)/g)].map(([, kind]) => kind)
  for (const phone of [false, true]) {
    at.turn(phone)
    const topic = at(topicAt('shop', 'often'))
    assert.match(text(topic), /Questions Paused Which\?$/)
    assert.deepEqual(buttons(topic), [])
    assert.doesNotMatch(topic, /<(input|select|textarea|form)\b/)
  }
})

test('why the settings were not read or were refused is said', async () => {
  const view = scheduled({ failed: 'the settings file is not YAML at line 3' })
  view.host.problems = ['an edit of the settings was refused: Schedule often: <why>']
  const shown = text((await page(view))('#research'))
  assert.match(shown, /the settings file is not YAML at line 3/)
  assert.match(shown, /an edit of the settings was refused: Schedule often: <why>/)
  const unknown = await page({ ...scheduled(), schedules: [], schedulesUnknown: true })
  assert.doesNotMatch(text(unknown('#research')), /Not read by the Host yet/)
})

test('the bar at the bottom and the side list hold the four pages, each with the same drawn icon and its name, and mark the present one', async () => {
  const at = await page(made())
  const pages = (html: string) =>
    [...html.matchAll(/<a href="#(\w+)"( aria-current="page")?><svg [^>]*aria-hidden="true"[^>]*>(?:<path d="[^"]+"\/>)+<\/svg><span>(\w+)<\/span><\/a>/g)].map(
      ([, to, current, name]) => [to, name, !!current],
    )
  at('#tasks')
  assert.deepEqual(pages(at.byId('tabs').innerHTML), [
    ['home', 'Home', false],
    ['research', 'Research', false],
    ['tasks', 'Tasks', true],
    ['operations', 'Operations', false],
  ])
  assert.equal(at.nav(), at.byId('tabs').innerHTML)
  for (const hash of ['#nothing', '#constructor']) {
    at(hash)
    assert.deepEqual(
      pages(at.nav()).filter(([, , current]) => current),
      [['home', 'Home', true]],
      hash,
    )
  }
  // The focus on a link of the bar stays there over a read.
  const focused: string[] = []
  at.byId('tabs').querySelector = (selector: string) => ({ focus: () => focused.push(`bar ${selector}`) })
  await at.refresh({
    tagName: 'A',
    dataset: {},
    classList: { contains: () => false },
    getAttribute: () => '#tasks',
    closest: (selector: string) => (selector === '#tabs' ? {} : null),
  })
  assert.deepEqual(focused, ['bar a[href="#tasks"]'])
})

test('the address of Health, of Accounts, of a Project and of a part that is gone opens the page that holds what it held', async () => {
  const shown = filtered()
  for (const opened of ['by a link', 'at the start']) {
    const open = async (hash: string) => {
      const at = await page(shown, opened === 'at the start' ? { hash } : {})
      if (opened === 'by a link') at.go(hash)
      return at
    }
    for (const old of ['#health', '#system', '#health?part=failed', '#system?part=pulls', '#home?part=unread']) {
      const system = await open(old)
      assert.equal(system.location.hash.split('?')[0], '#home', opened)
      assert.match(system.byId('view').innerHTML, /^<h1>[^<]*for you<\/h1><div class="cols home">/, opened)
      assert.equal(system.dialog().open, false, old)
    }
    const quota = await open('#accounts')
    assert.equal(quota.location.hash, '#home', opened)
    assert.match(quota.byId('view').innerHTML, /<section id="quota" tabindex="-1"><div class="qh"><h2>Accounts<\/h2>/, opened)
    const library = await open('#project-library')
    assert.equal(library.location.hash, '#tasks', opened)
    assert.deepEqual(titles(library.byId('view').innerHTML), ['Sort'], opened)
    const task = await open('#project-library?task=library/Sort')
    assert.deepEqual([task.location.hash, task.dialog().open], ['#tasks?task=library/Sort', true], opened)
  }
  // The part has the focus, and not the heading of its page.
  const at = await page(shown)
  const focused: string[] = []
  Object.assign(at.byId('quota'), { focus: () => focused.push('quota') })
  at.byId('view').querySelector = (selector: string) => (selector === 'h1' ? { focus: () => focused.push('h1') } : null)
  at.go('#accounts')
  assert.deepEqual(focused, ['quota'])
})

test('a view that is being read again is shown with its time, which is said only then, and asked for until the new one is in, one request at a time; a view is asked for again every 5 minutes while it is seen, and when it is seen again old', async () => {
  const shown: any = { ...made(undefined, names({ 'codex/1': { label: 'Old' } })), reading: true }
  const gate: { held?: Promise<unknown> } = {}
  const at = await page(shown, { gate })
  const sync = () => at.byId('sync').textContent
  assert.match(sync(), /^Updated \d\d:\d\d · Reading…$/)
  assert.match(SOURCE, /<button id="now" class="round" data-now="1" aria-label="Read again"[^>]*><svg [^>]*aria-hidden="true">/)
  assert.equal(at.timers.length, 1)
  // A press on the round arrow meanwhile starts no second round of asking.
  at.press({ now: '1' })
  await at.settle()
  assert.equal(at.timers.length, 1)
  at.press({ acc: 'codex/1' })
  at.dialog().innerHTML = 'as typed'
  // An answer that says nothing new does not draw the page again, so that what is read stays in its place.
  at.byId('view').innerHTML = 'as it stands'
  await at.later()
  assert.equal(at.byId('view').innerHTML, 'as it stands')
  assert.equal(at.timers.length, 1)
  // Only the first says that the page was opened.
  assert.deepEqual(at.viewed(), ['view.json?open', 'view.json?refresh', 'view.json'])
  // A window that nobody sees asks nothing, and does so when it is seen again, also where the view is young; not twice.
  at.seen(false)
  await at.later()
  assert.equal(at.timers.length, 0)
  const before = at.views()
  at.seen(true)
  at.seen(true)
  await at.settle()
  at.seen(true)
  await at.settle()
  assert.deepEqual([at.timers.length, at.views()], [1, before + 1])
  // A view that is old says so, also while System is read.
  shown.at = '2026-01-15T08:00:00.000Z'
  await at.later()
  assert.deepEqual([at.byId('old').hidden, at.byId('old').textContent, sync()], [false, 'This is 1 h old.', 'Updated 08:00 · Reading…'])
  // A request that fails says so, and not that System is being read, and is made again later, however often it fails.
  gate.held = Promise.reject(new TypeError('offline'))
  gate.held.catch(() => {})
  await at.later()
  await at.later()
  assert.match(at.byId('old').textContent, /could not be read: offline/)
  assert.doesNotMatch(sync(), /Reading/)
  assert.deepEqual([at.timers.length, at.delays.slice(-3)], [1, [3000, 15000, 15000]])
  gate.held = undefined
  delete shown.reading
  shown.labels = { 'codex/1': 'New' }
  // The new view is drawn.
  await at.later()
  assert.match(text(at.byId('view').innerHTML), /New Paused, back Fri 02:00 /)
  assert.equal(sync(), '')
  assert.equal(at.byId('old').hidden, false)
  assert.match(at.byId('old').textContent, /^This is .+ old\.$/)
  assert.deepEqual([at.dialog().open, at.dialog().innerHTML, at.timers.length], [true, 'as typed', 0])
  // With nothing being read, a window that is seen asks every 5 minutes, and one that nobody sees does not.
  shown.at = AT
  const asks = async (act: () => unknown) => {
    const before = at.views()
    await act()
    await at.settle()
    return at.views() - before
  }
  assert.deepEqual(
    at.intervals.map(({ ms }) => ms),
    [300_000],
  )
  assert.equal(await asks(at.turnOver), 1)
  at.seen(false)
  assert.equal(await asks(at.turnOver), 0)
  // Seen again at once, it asks only where its view is over 5 minutes old.
  assert.equal(await asks(() => at.seen(true)), 0)
  at.passTo('2026-01-15T09:06:00.000Z')
  at.seen(false)
  assert.equal(await asks(() => at.seen(true)), 1)
})

test('back after an hour, the page says how old its view is while the first request hangs, which ends after a time limit', async () => {
  const gate: { held?: Promise<unknown> } = {}
  const at = await page(
    made((answer) => quiet(answer), noAccounts),
    { gate },
  )
  assert.match(text(at()), /^Nothing waits for you /)
  at.seen(false)
  gate.held = new Promise(() => {})
  at.passTo('2026-01-15T10:00:00.000Z')
  at.seen(true)
  assert.equal(at.byId('sync').textContent, 'Updated 09:00 · Reading…')
  assert.deepEqual([at.byId('old').hidden, at.byId('old').textContent], [false, 'This is 1 h old.'])
  assert.match(text(at.byId('view').innerHTML), /^Not known what waits Accounts /)
  // The age goes on while nothing new comes.
  at.passTo('2026-01-15T12:00:00.000Z')
  await at.turnOver()
  assert.equal(at.byId('old').textContent, 'This is 3 h old.')
  await at.overdue()
  assert.equal(at.byId('sync').textContent, '')
  assert.equal(at.byId('old').textContent, 'System could not be read: the dashboard did not answer. This is from 09:00, 3 h old.')
  // A young view that is read again has its time from the press on.
  at.passTo('2026-01-15T09:01:00.000Z')
  at.press({ now: '1' })
  assert.equal(at.byId('sync').textContent, 'Updated 09:00 · Reading…')
})

test('opened from the home screen, a link out of the page opens outside it; in a browser it is left as it is', async () => {
  for (const standalone of [true, false]) {
    const at = await page(made(), { standalone })
    for (const [href, out] of [
      ['https://github.com/example/shop/pull/41', true],
      ['http://example.com/', true],
      ['#tasks', false],
    ] as const) {
      const link: { target?: string; rel?: string; getAttribute(): string } = { getAttribute: () => href }
      at.emit('click', { closest: (selector: string) => (selector === 'a' ? link : null) })
      assert.deepEqual([link.target, link.rel], standalone && out ? ['_blank', 'noopener'] : [undefined, undefined], `${href} ${standalone}`)
    }
  }
})

test('each file in the folder of the page is joined once, the styles into the style and the scripts into the script, and none runs into the next; phone, wide and finger come last', () => {
  const folder = join(import.meta.dirname, '..', 'src', 'page')
  // Each file has its name for text, without a line end.
  const names = readPage((file) => (file === 'page/index.html' ? '<style>\n/* style: */\n</style>\n<script>\n/* script: */\n</script>' : file)).split('\n')
  const between = (tag: string) => names.slice(names.indexOf(`<${tag}>`) + 1, names.indexOf(`</${tag}>`))
  for (const kind of ['style', 'script']) {
    const files = readdirSync(join(folder, kind))
    assert.deepEqual(between(kind).sort(), files.map((file) => `page/${kind}/${file}`).sort())
    const whole = new RegExp(`<${kind}>([\\s\\S]*?)</${kind}>`).exec(SERVED)![1]!
    for (const file of files) assert.equal(occurrences(readFileSync(join(folder, kind, file), 'utf8'), whole), 1, `${kind}/${file}`)
  }
  assert.deepEqual(
    between('style').slice(-3),
    ['phone', 'wide', 'finger'].map((name) => `page/style/${name}.css`),
  )
  assert.deepEqual(readdirSync(folder).sort(), ['index.html', 'script', 'style'])
})

test('a page whose markup has no place for the style or for the script does not start, and says which', () => {
  for (const [kind, other] of [
    ['style', 'script'],
    ['script', 'style'],
  ] as const) {
    assert.throws(() => readPage(() => `/* ${other}: */\n`), { message: `page/index.html has no line that begins with "/* ${kind}: "` })
  }
})

test('every window has either the wide layout or the list, in the style and in the script', () => {
  assert.equal(occurrences(`@media ${WIDE}{`, STYLE), 1)
  assert.equal(occurrences(`const LIST=matchMedia('${LIST}')`, SCRIPT), 1)
  assert.equal(occurrences('const wide=()=>!LIST.matches;', SCRIPT), 1)
})

test('the style holds the rules that no browser of these tests can see: for a phone and a finger, the width of a line, long words and the colours', () => {
  assert.match(SOURCE, /<meta name="viewport" content="width=device-width,viewport-fit=cover">/)
  for (const [name, content] of [
    ['theme-color', '#faf9f5" media="(prefers-color-scheme: light)'],
    ['theme-color', '#262624" media="(prefers-color-scheme: dark)'],
    ['apple-mobile-web-app-capable', 'yes'],
    ['apple-mobile-web-app-title', 'System'],
    ['apple-mobile-web-app-status-bar-style', 'default'],
  ])
    assert.ok(SOURCE.includes(`<meta name="${name}" content="${content}">`), name)
  /** The lines of the rules under one query, or under all of those that stand one in the other: these end together. */
  const under = (query: string) => {
    const head = `@media ${query}{\n`.replace('@media (', '@media(')
    const from = STYLE.indexOf(head)
    assert.ok(from >= 0, query)
    let end = from + head.length
    for (let open = 1; open && end < STYLE.length; end++) open += STYLE[end] === '{' ? 1 : STYLE[end] === '}' ? -1 : 0
    assert.match(STYLE.slice(end), new RegExp(`^(?:\\s*\\}){${occurrences('{', query)}}`), `a rule stands outside the inner query of ${query}`)
    return STYLE.slice(from, end - 1)
  }
  const phone = under(PHONE)
  for (const rule of [
    'body{display:block}',
    'aside{display:none}',
    '#tabs{display:flex;',
    'padding:0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)',
    'main{padding:calc(24px + env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) calc(48px + 32px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}',
    '#sync{top:calc(6px + env(safe-area-inset-top))}',
    '#tabs a[aria-current]{color:var(--ink);font-weight:600}',
    'html:has(dialog[open]),html:has(dialog[open]) body{overflow:hidden}',
    'dialog{--x:max(16px,env(safe-area-inset-right),env(safe-area-inset-left));margin:auto 0 0;width:100%;max-width:100%;',
    'max-height:calc(100dvh - env(safe-area-inset-top) - 24px)',
    'overscroll-behavior:contain}',
    'padding-bottom:calc(16px + env(safe-area-inset-bottom));',
    '#find{flex:1 0 100%}',
    '.bar :is(input,button){min-height:44px}',
    '#tabs a{flex:1;',
  ])
    assert.ok(phone.includes(rule), rule)
  const finger = under('(pointer:coarse)')
  for (const rule of [
    'button,.it,.q,.card,input,aside a,:is(#view,#dlg) summary{min-height:44px}',
    ':is(#view,#dlg) a[href]{display:inline-flex;align-items:center;min-height:44px;min-width:44px}',
    '.work details summary{padding:12px 0}',
    '.steps details>summary{padding-block:12px}',
  ])
    assert.ok(finger.includes(rule), rule)
  // A field is at least 16 px at every width, so that Safari does not zoom in on it.
  assert.ok(STYLE.includes(`@media${PHONE}{:root{--body:.9375rem;--field:1rem}}@media(pointer:coarse){:root{--field:1rem}}`))
  // Tasks, Research and Home take the width of the window, a row has at most two lines, and a dialog is as high as the window.
  const wideLayout = under(WIDE)
  for (const rule of [
    '.cols.two{grid-template-columns:minmax(360px,2fr) minmax(0,3fr)}',
    '\n#view .it .t{-webkit-line-clamp:2}',
    '\ndialog{margin:0 0 0 auto;',
    'height:100dvh;max-height:none;',
  ])
    assert.ok(wideLayout.includes(rule), rule)
  // The facts of a task are one line above its text at every width: no rule makes a column of them, and nothing caps the pane.
  assert.doesNotMatch(STYLE, /\.opened|\.facts[^{}]*\{[^}]*(position:sticky|flex-direction|grid-area)/)
  assert.doesNotMatch(wideLayout, /max-width:760px|\.two>\.pane>\*/)
  assert.match(declared('.facts'), /^display:flex;flex-wrap:wrap;/)
  // A table that a Worker wrote scrolls in its own frame. A step is one line at every width: what it is, its time and its cost.
  assert.match(declared('.frame'), /^overflow:auto;/)
  assert.match(declared('.steps .line'), /^display:grid;grid-template-columns:minmax\(0,1fr\) minmax\([\d.]+rem,auto\) minmax\([\d.]+rem,auto\);/)
  // An older browser drops a height in `dvh`: without the same in `vh` before it a long dialog or column would not scroll.
  const heights = [...wideLayout.matchAll(/([\w-]+:[^;{}]*\ddvh[^;{}]*)/g)].map(([, one]) => one!)
  assert.equal(heights.length, 3)
  for (const one of heights) assert.ok(wideLayout.includes(`${one.replace('dvh', 'vh')};${one}`), one)
  // An insight in the pane of Research is read whole.
  assert.ok(STYLE.includes('#view .full .t{display:block}'))
  assert.ok(wideLayout.includes('#view .full .t{display:block;flex:1}'))
  assert.match(declared('.li'), /^display:flex;flex-wrap:wrap;/)
  // Under a finger a pull request among the facts of a task is 44 px high without moving the lines apart, and stands on their line.
  assert.equal(declared(':is(#view,#dlg) .facts a[href]', finger), 'display:inline;padding:14px 6px;margin:0 -6px')
  // Home: the list and what was chosen, and below both over the whole width the Accounts, as high as they need and at most 45% of the
  // window. Each is a lane, which scrolls by itself, and no rule makes two of them scroll together or a third column.
  assert.match(declared('.lane', wideLayout), /^overflow:auto;/)
  const home = declared('.cols.home', wideLayout)
  const [, list] = /^grid-template-columns:minmax\((\d+)px,2fr\) minmax\(0,3fr\);grid-template-rows:minmax\(0,1fr\) auto$/.exec(home)!
  assert.match(declared('#lane-system', wideLayout), /^grid-column:1 \/ -1;max-height:45vh;/)
  assert.doesNotMatch(STYLE, /\.beside|#lane-(?:list|system)[^{}]*\{[^}]*overflow/)
  // The list leaves room for "Merge PR 41?" (121 px) beside "10 days ago" (75 px) and a dot.
  assert.ok(Number(list) - 40 - 20 - 24 - 75 >= 121 * 1.1, 'a question')
  // The two columns of Tasks have the class `two`, and there a long title goes on below.
  for (const one of ['.two>:first-child', '.two>:last-child']) assert.equal(declared(one), '', one)
  // The list of a phone is one column of whole rows, and neither it nor the row of the field scrolls sideways.
  for (const rule of [
    '\n#view .g .card{display:flex;',
    // A step is one line too.
    '.step>summary{display:flex;align-items:center;',
  ])
    assert.ok(STYLE.includes(rule), rule)
  assert.doesNotMatch(STYLE, /overflow-x:(auto|scroll)/)
  assert.ok(STYLE.includes('.row{display:flex;flex-wrap:wrap;'))
  assert.doesNotMatch(STYLE, /\.bar[^{}]*\{[^}]*nowrap/)
  // At every width: what must not break, the round buttons, a row of Home of at most two
  // lines, and the heading of a dialog that stays with the button that closes it.
  for (const rule of [
    '\n.keep{white-space:nowrap}',
    '\n.round{flex:none;display:inline-grid;place-items:center;width:44px;height:44px;padding:0;border-radius:50%}',
    '\n:is(.it,.card) .t{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;',
    '.it .t:not(:last-child){-webkit-line-clamp:1}',
    '.an .t:not(:last-child){-webkit-line-clamp:2}',
    '.it .d{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    ':is(#view,#dlg) a.it[href]{display:flex;',
    '\n:is(#dlg,.home) .say a[href]{display:inline;padding:14px 6px;margin:0 -6px}',
    '\ndialog[open]{display:flex;flex-direction:column}dialog>*{flex:none}',
    '\ndialog>h2:first-child{position:sticky;top:0;',
    'max-height:30dvh;overflow:auto',
    '\ndialog>.end2{order:-1;align-self:flex-end;position:sticky;top:0;height:0;',
  ])
    assert.ok(STYLE.includes(rule), rule)
  // A product has its limits and its stops beside each other by the room of its own column, two thirds and one.
  assert.equal(declared(".pane[id^='lane-product-']"), 'container-type:inline-size')
  assert.match(
    STYLE,
    /@container \(min-width:900px\)\{\s*\.halves\{display:grid;grid-template-columns:minmax\(0,2fr\) minmax\(0,1fr\);column-gap:48px;align-items:start\}/,
  )
  // Outside those queries the bar is not there.
  assert.ok(STYLE.includes('#tabs{display:none}'))
  // The content takes the window beside the rail.
  const [wide, narrow] = SOURCE.split(ON_PHONE) as [string, string]
  assert.match(wide, /body\{[^}]*grid-template-columns:86px minmax\(0,1fr\)/)
  // The menu has the rail but for 4 px at each side.
  assert.match(wide, /\}aside a\{width:78px;/)
  // No width of its own for the content.
  assert.doesNotMatch(SOURCE, /main[^{}]*\{[^}]*(max-width|margin:0 auto)|classList\.toggle\('wide'/)
  // Lists stand in as many columns as fit; one on a phone.
  assert.match(declared('.qs'), /^display:flex;flex-wrap:wrap;/)
  assert.match(declared('.nm'), /(?:^|;)overflow-wrap:anywhere(?:;|$)/)
  // The name of an Account keeps its room beside its windows, however narrow its column is.
  assert.match(declared('.q.two'), /(?:^|;)grid-template-columns:7\.5em minmax\(0,1fr\)(?:;|$)/)
  assert.deepEqual([declared('.pv'), declared('.pv.two', wide), declared('.pv.two', phone)], ['flex:1 1 110px', 'flex:3 1 330px', 'flex-basis:100%'])
  // Nothing limits the width of a text or a report: what has a widest size is the fact at the right of a row, a field and a dialog.
  assert.doesNotMatch(SOURCE, /--(?:measure|long|page)\b/)
  const rules = [...STYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, heads, held]) =>
    held!.split(';').map((one) => [heads!.trim().replace(/\s+/g, ' '), one.trim()] as const),
  )
  const having = (which: RegExp) => [...new Set(rules.filter(([, one]) => which.test(one)).map(([heads]) => heads))].sort()
  assert.deepEqual(having(/^max-width:/), ['#view .it .t+.d', '.card>.st', '.ends', '.field textarea', '.it>.st', 'dialog'])
  assert.deepEqual(having(/^(?:max-inline-size|inline-size):|^width:min\(/), ['dialog'])
  // A line stands above the Accounts of Home, and none parts the columns, the head of a page, the parts of a report, its sources or the head of a dialog: these alone have one.
  assert.deepEqual(having(/^border(?:-(?:top|right|bottom|left|width|block|inline)(?:-\w+)?)?:(?!0$)/), [
    '#lane-system',
    '#pop',
    '#pop :is(.go,button)',
    '.meter',
    '.whole blockquote',
    '.whole hr',
    '.whole tbody td',
    'aside',
    'button,input,textarea',
    'dialog',
  ])
  // A heading stands above its text: no section of a report or of a topic lays its parts out beside each other.
  for (const [heads, one] of rules)
    if (/^(?:display:(?:grid|flex)|grid-template|position:sticky|float)/.test(one))
      assert.doesNotMatch(heads, /(?:\.report|\.behind|\.whole)>section|\.hh|\.s[234]/, heads)
  // The line that says that a view is old has its room at both sides inside the window.
  assert.match(declared('#old', wideLayout), /(?:^|;)margin:20px 20px 0;.*width:0;min-width:100%;min-width:calc\(100% - 2\*20px\)$/)
  // A size follows the one that the reader chose in the browser.
  assert.doesNotMatch(wide + narrow, /font(-size)?:(?!clamp)[^;}]*\b1[3-9]px/)
  // A summary line wraps a long word, and no variable stays unused.
  assert.match(/\.sum\{[^}]*\}/.exec(SOURCE)![0], /overflow-wrap:anywhere/)
  for (const [, name] of SOURCE.matchAll(/(--[\w-]+):/g)) assert.ok(SOURCE.includes(`var(${name})`), name)
  // A field in view stands above the bar of pages.
  assert.match(phone, /\nhtml\{scroll-padding-bottom:calc\(64px \+ env\(safe-area-inset-bottom\)\)\}/)
  // The line of the outcomes stands at the end of the window, above the bar of a phone, and covers at most a third of it.
  assert.match(SOURCE, /<\/main>\n<div id="foot"><div id="told" role="status"><\/div><nav id="tabs"/)
  for (const rule of [
    '#foot{position:fixed;left:86px;right:0;bottom:0;z-index:3}',
    '#told{max-height:33dvh;overflow:auto;',
    'html:has(#told p){scroll-padding-bottom:50dvh;& main{padding-bottom:50dvh}}',
    '\n#foot{left:0}\n',
  ])
    assert.ok(SOURCE.includes(rule), rule)
})

test('without an answer the page says of no press that it was not done, also where its dialog was closed meanwhile, and reads System again', async () => {
  type Answer = () => Promise<{ status: number; body: object }>
  const none: Answer = async () => {
    throw new TypeError('lost')
  }
  let answer = none
  const send = () => answer()
  const at = await page({ ...made(), logins: 'made-up' }, { login: send })
  const unknown = (why: string) => `It is not known whether this was done: ${why}. Press Check again.`
  /** All that the page says under its dialogs, the newest first: only presses whose dialog was gone. */
  const told: string[] = []
  for (const [lost, why] of [
    [none, 'the dashboard did not answer'],
    [async () => ({ status: 502, body: {} }), 'the dashboard answered 502'],
    [async () => ({ status: 200, body: null as never }), 'the dashboard answered 200'],
  ] as [Answer, string][]) {
    answer = lost
    const name = `Sign-in of Muse 1: ${why}`
    at.press({ acc: 'muse-website/1' })
    await at.settle()
    const before = at.views()
    at.press({ login: 'muse-website/1' })
    await at.settle()
    assert.deepEqual([at.byId('lsaid').textContent, at.dialog().open, at.viewed().slice(before)], [unknown(why), true, ['view.json?refresh']], name)
    assert.deepEqual(at.line(), told, `${name}: told in the dialog alone`)
    // With the dialog closed before the answer it is said in the page.
    at.press({ login: 'muse-website/1' })
    at.dialog().close()
    await at.settle()
    told.unshift(`Sign-in of Muse 1 ${unknown(why)}`)
    assert.deepEqual(at.line(), told, `${name}: its dialog was closed`)
  }
})

test('the outcome of a press whose dialog was closed stands in a line on every page until it is put away or the same press goes through', async () => {
  const lost = 'It is not known whether this was done: the dashboard did not answer.'
  const answers = [
    [{ status: 422, body: { refused: 'no' } }, undefined],
    [undefined, lost],
  ] as const
  const presses = [
    [{ acc: 'gemini-website/1' }, { login: 'gemini-website/1' }, 'Sign-in of Gemini 1', 'no'],
    [{ acc: 'muse-website/1' }, { login: 'muse-website/1' }, 'Sign-in of Muse 1', 'no'],
  ] as const
  for (const [answer, unknown] of answers)
    for (const [open, press, what, refused] of presses) {
      const says = `${what} ${unknown ?? refused}`
      const ends: ((well?: boolean) => void)[] = []
      const post = () =>
        new Promise<{ status: number; body: object }>((resolve, reject) => {
          ends.push((well) => (well ? resolve({ status: 200, body: {} }) : answer ? resolve(answer) : reject(new TypeError('lost'))))
        })
      const workers = { result: { workers: [account('gemini-website/1', 'blind'), account('muse-website/1', 'blind')] } as any }
      const shown: any = { ...made(undefined, { workers }), logins: 'made-up' }
      const at = await page(shown, { login: post })
      const holds = (lines: string[], step: string) =>
        assert.deepEqual(
          at.line().map((x) => x.replace(/(?<=did not answer\.).*/, '')),
          lines,
          `${says}: ${step}`,
        )
      const start = async (of = open, sends: Record<string, string> = press) => {
        at('')
        at.press(of)
        await at.settle()
        at.press(sends)
      }
      await start()
      at.press({ close: '1' })
      at.press(open)
      await at.settle()
      assert.match(at.byId('lsaid').textContent, /^The press before is still being sent/, says)
      ends.shift()!()
      await at.settle()
      // The dialog opened again no longer says that the press is being sent, and says where its outcome is.
      assert.equal(at.byId('lsaid').textContent, 'What came of the press before is told on the page, under this dialog.', says)
      holds([says], 'opened again')
      at.press({ close: '1' })
      holds([says], 'Close')
      // Another press, which goes through or not, and a newer view leave it, on every page and in a window that was out of sight.
      const [another] = presses.filter((x) => x[2] !== what)
      await start(another![0], another![1])
      at.press({ close: '1' })
      ends.shift()!()
      await at.settle()
      const other = `${another![2]} ${unknown ?? another![3]}`
      holds([other, says], 'another press')
      await start(another![0], another![1])
      at.press({ close: '1' })
      ends.shift()!(true)
      await at.settle()
      holds([says], 'another press that went through')
      at.seen(false)
      at.passTo('2026-01-15T09:10:00.000Z')
      shown.at = '2026-01-15T09:10:00.000Z'
      at.seen(true)
      await at.settle()
      for (const hash of ['', '#tasks', '#research']) {
        at(hash)
        holds([says], `a newer view, ${hash}`)
      }
      // The focus goes on to the next button of the line, and from the last one to one that is always there, which leaves the page where it is.
      const focused: string[] = []
      const line = at.byId('told')
      Object.assign(line, {
        querySelector: (selector: string) =>
          line.innerHTML.includes(selector === 'button' ? '<button' : selector.slice(1, -1)) ? { focus: () => focused.push(selector) } : null,
      })
      Object.assign(at.byId('now'), { focus: (options?: { preventScroll?: boolean }) => focused.push(`now, ${options?.preventScroll ? 'still' : 'scrolled'}`) })
      at.focus({ tagName: 'BUTTON', dataset: { unsay: '1' }, closest: () => null })
      at.putAway()
      holds([], 'put away')
      assert.deepEqual(focused, ['now, still'])
      at.focus({ tagName: 'BODY', dataset: {}, closest: () => null })
      // The same press that did not go through leaves the first; the one that did takes both.
      for (const lines of [[says], [says, says], []]) {
        await start()
        at.press({ close: '1' })
        ends.shift()!(!lines.length)
        await at.settle()
        holds(lines, 'the same press')
      }
    }
})

test('a dialog opened again before the answer to a press says that it went through', async () => {
  let release!: () => void
  const login = () => new Promise<{ status: number; body: object }>((resolve) => (release = () => resolve({ status: 200, body: {} })))
  const at = await page({ ...made(), logins: 'made-up' }, { login })
  at.press({ acc: 'muse-website/1' })
  at.press({ login: 'muse-website/1' })
  at.press({ close: '1' })
  at.press({ acc: 'muse-website/1' })
  release()
  await at.settle()
  assert.equal(at.byId('lsaid').textContent, 'This went through: Sign-in of Muse 1')
  assert.deepEqual(at.line(), [])
})

test('an outcome in the line holds no email while emails are hidden, is put away alone, and keeps a focus on its button when another comes', async () => {
  const refuse = async () => ({ status: 422, body: { refused: 'a@example.com <b>' } })
  const at = await page({ ...made(), logins: 'made-up' }, { login: refuse })
  const send = async (ref: string) => {
    at.press({ acc: ref })
    at.press({ login: ref })
    at.dialog().close()
    await at.settle()
  }
  await send('gemini-website/1')
  assert.deepEqual(at.line(), ['Sign-in of Gemini 1 a@example.com <b>'])
  const focused: string[] = []
  Object.assign(at.byId('told'), { querySelector: (selector: string) => ({ focus: () => focused.push(selector) }) })
  at.focus({ tagName: 'BUTTON', dataset: { unsay: '1' }, closest: () => null })
  await send('muse-website/1')
  assert.deepEqual([at.line().length, focused.at(-1)], [2, '[data-unsay="1"]'])
  at.press({ hide: '1' })
  assert.doesNotMatch(at.byId('told').innerHTML, /example|<b>(?!S)/)
  assert.match(at.line()[1]!, /hidden/)
  // Each has its own button.
  at.putAway()
  assert.match(at.line().join(), /^Sign-in of Gemini 1 [^,]*$/)
})

test('until its answer a press is said to be sent and a second one is held off, and after the time limit its outcome is not known and presses work again', async () => {
  const sent: any[] = []
  const at = await page({ ...made(), logins: 'made-up' }, { login: (body) => (sent.push(body), new Promise<never>(() => {})) })
  const [open, press] = [{ acc: 'muse-website/1' }, { login: 'muse-website/1' }]
  at.press(open)
  const dim: string[] = []
  // Every button that sends is dimmed.
  const dimmed = /SENDS =\s*'([^']*)'/.exec(SCRIPT)?.[1] ?? /SENDS='([^']*)'/.exec(SCRIPT)![1]!
  assert.ok(dimmed.includes('[data-login]'))
  assert.match(SOURCE, /\[aria-disabled=true\]\{opacity:/)
  at.found.set(dimmed, [{ dataset: press, setAttribute: (...one: string[]) => dim.push(one.join('=')) }])
  const says = () => [at.byId('lsaid').textContent, at.byId('lsaid').className]
  at.press(press)
  assert.deepEqual([says(), dim.at(-1)], [['Sending…', 'd'], 'aria-disabled=true'])
  at.press(press)
  await at.settle()
  assert.deepEqual([says()[0], sent.length], ['The press before is still being sent. Paste the login again after its answer.', 1])
  // The dialog opened again says so as well.
  at.dialog().close()
  at.byId('lsaid').textContent = ''
  at.press(open)
  assert.equal(says()[0], 'The press before is still being sent. Press again after its answer.')
  await at.overdue()
  assert.deepEqual([dim.at(-1), at.viewed().at(-1)], ['aria-disabled=false', 'view.json?refresh'])
  assert.deepEqual(says(), ['What came of the press before is told on the page, under this dialog.', 'bad'])
  assert.match(at.line().join(), /It is not known whether this was done/)
  // In the dialog that stays open the outcome is told in it.
  at.press(press)
  await at.overdue()
  assert.match(says()[0]!, /^It is not known whether this was done: the dashboard did not answer\./)
  assert.deepEqual([says()[1], sent.length], ['bad', 2])
})

test('Tasks has every running Work of the Projects shown that no task holds, the newest first, each with its step, and those that were left out are counted; none is on Home', async () => {
  const running = [1, 2, 3, 4].map((hour) => ({
    id: hour === 1 ? RUNNING : `w-00000000000000a${hour}`,
    title: `Run \`step ${hour}\``,
    workflow: 'development',
    project: hour === 2 ? 'library' : 'shop',
    admittedAt: `2026-01-15T0${hour}:00:00.000Z`,
    ...(hour === 3 ? { waiting: 'a free Slot' } : {}),
  }))
  const at = await page(
    made(
      (answer) => {
        answer.running = { items: running, omitted: 2 }
        answer.todo.items = []
      },
      { shown: [[RUNNING, { result: workShow(RUNNING, [['reports-1.report', 'running', [['running', 'codex/1']]]]) }]] },
    ),
  )
  const runs = () => text(/<details class="g" id="col-running" data-note="group running" open>([\s\S]*?)<\/details>/.exec(at('#tasks'))![1]!)
  assert.equal(runs(), 'Running 4 Run step 4 Running Run step 3 Waiting Run step 2 Running Run step 1 Report 1 2 running Works not shown.')
  assert.doesNotMatch(text(at('#home')), /Run step|running Works|Works? running/)
  at.press({ project: 'library' })
  assert.equal(runs(), 'Running 1 Run step 2 Running 2 running Works not shown.')
})

test('Research marks each Schedule that cannot run, has troubles or whose last question failed, and its topic says why; none that is paused, and Home counts none', async () => {
  const trouble = [{ kind: 'failing' as const, since: AT, message: 'two failed' }]
  const held = await page(
    made(undefined, {
      host: {
        result: {
          ...hostStatus(),
          schedules: [
            { name: 'held', reason: '<b>no calendar</b>' },
            { name: 'troubled', trouble },
            { name: 'fine', nextAt: AT },
          ],
        },
      },
    }),
  )
  assert.doesNotMatch(text(held()), /trouble|not published/i)
  // Its topic has a sign in the list, so that it is found there.
  assert.deepEqual(groups(held('#research')).at(-1), ['No project', 'Fine', 'Held In trouble', 'Troubled In trouble'])
  assert.match(held(topicAt('', 'held')), /<p class="bad">&#60;b&#62;no calendar&#60;\/b&#62;<\/p>/)
  assert.match(held(topicAt('', 'troubled')), /<p class="bad">two failed<\/p>/)
  assert.doesNotMatch(held(topicAt('', 'fine')), /class="bad"/)
  const view = scheduled()
  view.schedules = [
    { name: 'often', nextAt: AT, troubles: [], last: 'failed' },
    { name: 'five', nextAt: AT, troubles: [], last: 'succeeded' },
  ] as never
  const at = await page(view)
  assert.ok(groups(at('#research')).some((rows) => rows.includes('Often In trouble')))
  assert.equal(at(topicAt('shop', 'often')).match(/class="bad">The last question failed</g)?.length, 1)
  // One that is paused, whatever its reason, by the settings or by what the Host says.
  view.schedules = [
    { name: 'often', reason: 'calendar', troubles: [] },
    { name: 'gone', paused: true, last: 'failed', troubles: [] },
  ] as never
  Object.assign(view.settings.entries[0]!, { paused: true })
  const quiet = await page(view)
  assert.doesNotMatch(text(quiet('#research')), /In trouble/)
  assert.doesNotMatch(quiet(topicAt('shop', 'often')), /class="bad"/)
})

test('the reason and troubles of a Schedule say times as the page does, a Work ID as "a Work" and a firing as a run', async () => {
  const work = 'w-00000000000000aa'
  const view = scheduled()
  view.schedules = [
    {
      name: 'often',
      nextAt: AT,
      reason: `Firing refused until 2026-01-14T07:30:00.000Z for ${work}`,
      troubles: [`2 consecutive Firings skipped while Work ${work} runs. Due 2026-01-15T08:00:00Z, not 2026-99-99T00:00:00Z.`],
    },
  ] as never
  const at = await page(view)
  const shown = text(at(topicAt('shop', 'often')))
  assert.match(shown, /Run refused until 07:30, 14 Jan for a Work/)
  assert.match(shown, /2 consecutive runs skipped while a Work runs\. Due 08:00, not 2026-99-99T00:00:00Z\./)
})

const quiet = (answer: any) => {
  answer.operator = { signedOut: { items: [], omitted: 0 }, asked: { items: [], omitted: 0 } }
  answer.accounts.items = []
  answer.pullRequests.items[0].open.items = []
  answer.running.items = []
  answer.ended.schedules.succeeded = 0
}
const noAccounts: Partial<Answers> = { workers: { result: { workers: [] } } }
const pullOf = (number: number, more: object = {}) => ({
  number,
  title: `Pull ${number}`,
  url: `https://github.com/example/shop/pull/${number}`,
  draft: false,
  checks: 'passed' as const,
  ...more,
})

test('Home begins with how many things wait for the operator, one row each, beside them the chosen one, then quota and the release, and nothing of what runs, failed, was merged or is ready to merge', async () => {
  const at = await page(
    made((answer) => {
      // With a Host that could tell of failed Works, a published change, a running Work and an open pull request.
      answer.ended.submitted.failed = 3
      answer.operator.asked.items = [{ project: 'shop', text: '- 2026-01-15 07:00 UTC: Merge PR 41?\n- 2026-01-15 06:00 UTC: Keep `when`?', omitted: 0 }]
      answer.pullRequests.items[0].open.items[0].title = 'A `receipt` shows the tax'
    }),
  )
  const home = at()
  assert.match(home, /^<h1>3 things for you<\/h1><div class="cols home"><div class="lane" id="lane-list" [^>]*><button class="it" id="ask /)
  const rows = waiting(home)
  assert.deepEqual(
    rows.map(({ lines }) => lines),
    [['Merge PR 41?'], ['Keep when?'], ['Sign in Gemini 2']],
  )
  // A question has the dot of its Project; an Account is of none.
  assert.deepEqual(
    rows.map(({ project }) => project),
    ['shop', 'shop', undefined],
  )
  // The rows stand on the page itself, in no box.
  assert.doesNotMatch(home, /class="box"/)
  for (const width of [800, 1280, 1400]) {
    at.turn(false, width)
    const html = at()
    const beside = width === 800 ? [] : ['What was chosen']
    assert.deepEqual(
      [...html.matchAll(/ role="region" aria-label="([^"]*)"/g)].map(([, name]) => name),
      ['What waits for you', ...beside, 'Quota and release'],
    )
    if (beside.length) assert.match(text(paneOf(html)), /^shop Merge PR 41 \? Asked 2 h ago /)
    // The running Work, the pull requests, what failed or was published, a task and an answer stand on other pages.
    assert.doesNotMatch(
      html.replace(/<div class="lane pane"[\s\S]*?(?=<div class="lane")/, ''),
      /<details|A receipt shows|How do shops round tax|The export command|<h2>(?!Accounts)|\/pull\/|<p class="bad"|failed|published|running|merged/i,
    )
    assert.match(html, /<section id="quota" tabindex="-1"><div class="qh"><h2>Accounts<\/h2><span class="d">Release aaaaaaa<\/span><\/div>/)
  }
  at.turn(false, 800)
  assert.match(text(at.press({ sign: rows[2]!.sign! as string })), /^Gemini 2 gemini-website\/2 /)
  // A Host that has a problem says it in red above the list.
  const faulty = await page(
    made((answer) => {
      answer.host.ready = false
      answer.host.sandbox = { codex: 'off' }
    }),
  )
  assert.match(faulty(), /aria-label="What waits for you"><p class="bad">The Host is not ready\.<\/p><p class="bad">The sandbox of codex is off<\/p><button/)
  for (const hash of ['#tasks', '#research']) assert.doesNotMatch(at(hash), /data-w="|% used/, hash)
  const heading = async (change: (answer: any) => void) =>
    headings(
      (
        await page(
          made((answer) => {
            quiet(answer)
            change(answer)
          }, noAccounts),
        )
      )(),
    )[0]
  assert.equal(await heading(() => {}), '1 Nothing waits for you')
  assert.equal(
    await heading((answer) => {
      answer.operator.signedOut.items = [{ account: 'codex/1', since: AT }]
    }),
    '1 1 thing for you',
  )
  assert.equal(
    await heading((answer) => {
      answer.operator.asked.items = [{ project: 'shop', text: Array.from({ length: 8 }, (_, n) => `- Say when ${n}.`).join('\n'), omitted: 0 }]
      answer.operator.signedOut.items = [{ account: 'codex/1', since: AT }]
    }),
    '1 9 things for you',
  )
})

const pullUrl = (number: number) => `https://github.com/example/shop/pull/${number}`

test('Home with three questions, a sign-in and six Accounts has at most 170 words', async () => {
  const windows = usual(45, 62)
  const until = '2026-01-17T12:39:00.000Z'
  const workers = [
    account('claude-code/1', 'headroom', windows),
    account('claude-code/2', 'headroom', windows),
    account('claude-code/3', 'over', windows, { until }),
    account('claude-code/4', 'resting', windows, { until }),
    account('codex/1', 'headroom', windows),
    account('codex/2', 'signed-out', windows),
    ...Array.from({ length: 13 }, (_, n) => account(`kimi-website/${n}`, 'headroom')),
  ]
  const at = await page(
    made(
      (answer) => {
        quiet(answer)
        answer.pullRequests.items[0].open.items = [
          pullOf(41, { title: 'Home says only what waits and what quota is left, and four pages hold each fact once' }),
        ]
        answer.operator.asked.items = [
          {
            project: 'shop',
            omitted: 0,
            text: [
              'Merge pull request 41?',
              'May the nightly export run on the second machine as well, so that both shops have their files before eight in the morning?',
              'Which of the two search engines should the library keep once the comparison of this month has ended?',
            ]
              .map((one) => `- 2026-01-15 07:00 UTC: ${one} Recommend: yes, both reviews found nothing.\n\n  ${'A long note. '.repeat(30)}`)
              .join('\n'),
          },
        ]
      },
      {
        workers: { result: { workers } as any },
      },
    ),
  )
  for (const width of [800, 1280]) {
    at.turn(false, width)
    const html = at()
    // The pane is there to be read.
    const list = html.includes(' pane"') ? html.replace(/<div class="lane pane"[\s\S]*?(?=<div class="lane")/, '') : html
    const seen = text(list).split(' ')
    assert.ok(seen.length <= 170, `${seen.length} words: ${seen.join(' ')}`)
    assert.match(seen.join(' '), /^4 things for you .* Accounts Release aaaaaaa Claude .* Kimi 12 Hide emails$/)
  }
})

/**
 * The dialogs of these questions of the notes, over the open pull requests 41, 365 and 366 of the first repository, of
 * which `cut` says more are open. `pulls` are those of the tasks of the Project, as `todo.list` gives them.
 */
const asks = async (
  questions: string[],
  {
    repositories = ['example/shop'],
    cut = {} as object,
    pulls = undefined as object[] | undefined,
    omitted = 0,
    mark = '- ',
    items = questions.map((one) => `2026-01-15 07:00 UTC: ${one}`),
  } = {},
) => {
  const lists: Answers['lists'] = pulls && [
    [
      'shop',
      {
        result: {
          project: 'shop',
          doneEarlier: 0,
          items: [{ id: 'a', title: 'a', when: 'now', state: 'to do', because: 'nothing is linked', works: [], pulls: pulls as never }],
        },
      },
    ],
  ]
  const shown = made(
    (answer) => {
      quiet(answer)
      answer.pullRequests.items = repositories.map((repository, n) => ({
        repository,
        open: { omitted: 0, items: n ? [] : [41, 365, 366].map((number) => pullOf(number)), ...(n ? {} : cut) },
      }))
      answer.operator.asked.items = [{ project: 'shop', changedAt: AT, text: items.map((one) => `${mark}${one}`).join('\n'), omitted }]
    },
    { ...noAccounts, ...(lists ? { lists } : {}) },
  )
  const at = await page(shown)
  const rows = sheets(at).join('')
  /** The pull requests of the first repository that they link, each once. */
  const links = [...new Set([...rows.matchAll(/<a href="https:\/\/github\.com\/example\/shop\/pull\/(\d+)"/gi)].map(([, number]) => Number(number)))]
  return { shown, at, rows, links }
}

test('a row is named after its question or the first sentence of its note, and only one that is nothing else than whether to merge PR 41 is named so whatever way it names that', async () => {
  const noted = async (item: string, more: object = {}) => waiting((await asks([], { items: [item], ...more })).at())[0]!.lines
  const cut = { cut: { omitted: 4 } }
  const two = { repositories: ['example/shop', 'example/garden'] }
  const address = 'https://github.com/example/shop/pull/41'
  for (const time of ['', '2026-01-15 07:00 UTC: ']) {
    for (const x of ['PR 41', 'pull request 41', 'example/shop#41', 'Example/Shop#41', address]) {
      for (const [words, name] of [
        [`Merge ${x}?`, 'Merge PR 41?'],
        [`May ${x} be merged?`, 'May PR 41 be merged?'],
        [`Merge ${x}? Recommend: yes.`, 'Merge PR 41?'],
      ] as const)
        assert.deepEqual(await noted(time + words), [name], time + words)
    }
    assert.deepEqual(await noted(`${time}Merge PR 370?`, cut), ['Merge PR 370?'])
    // Everything else has the name of its first sentence, whatever it asks.
    for (const [words, name = words] of [
      ['Merge PR 999 after PR 41?'],
      ['Merge PR 41 now?! Restart the Host.', 'Merge PR 41 now?!'],
      ['May 41 be merged? Restart the Host after it.', 'May 41 be merged?'],
      ['May PR 41 be merged? Restart the Host after it.', 'May PR 41 be merged?'],
      ['Merge PR 41? Restart the Host after it.', 'Merge PR 41?'],
      ['Merge PR 41? Recommend: yes, after the backup.', 'Merge PR 41?'],
      ['Merge PR 41? Recommend: yes. And restart the Host?', 'Merge PR 41?'],
      ['Close PR 41? Recommend: yes.', 'Close PR 41?'],
      ['May PR 41?'],
      ['Merge PR 41 be merged?'],
      ['Merge PRs 41 and 365?'],
      ['Merge PR 41 of example/other?'],
      ['Merge PR 999?'],
      ['So: Merge PR 41?'],
      ['The release waits. It needs a look. Say when.', 'The release waits'],
      // The same number of another repository.
      ['Merge example/other#41?'],
      ['May example/other#41 be merged?'],
      ['Merge https://github.com/example/other/pull/41?', 'Merge PR 41?'],
    ] as [string, string?][])
      assert.deepEqual(await noted(time + words), [name], time + words)
    // A number alone where two are listed.
    for (const [words, name = words] of [['Merge PR 41?'], ['Merge PR 41? Recommend: yes.', 'Merge PR 41?'], ['Merge example/garden#41?']] as [
      string,
      string?,
    ][])
      assert.deepEqual(await noted(time + words, two), [name], time + words)
    assert.deepEqual(await noted(`${time}Merge https://github.com/example/garden/pull/41?`, two), ['Merge PR 41?'])
  }
  // The one linked pull request has that number, and the repository that is named.
  const { shown } = await asks(['Merge example/shop#41?'], two)
  for (const [linked, line] of [
    [{ repository: 'example/shop', number: 41 }, 'Merge PR 41?'],
    [{ repository: 'example/shop', number: 365 }, 'Merge example/shop#41?'],
    [{ repository: 'example/garden', number: 41 }, 'Merge example/shop#41?'],
  ] as const) {
    assert.equal(waiting((await page({ ...shown, asked: [{ ...shown.asked[0]!, linked: [linked] }] }))())[0]!.lines[0], line)
  }
  // What follows the question is in the dialog.
  assert.deepEqual(await noted('2026-01-15 07:00 UTC: Merge PR 41?\n\n  Recommend:  yes.'), ['Merge PR 41?'])
  assert.deepEqual(await noted(`2026-01-15 07:00 UTC: Close ${address}? Recommend: yes.\n\n  - Restart  the Host\n    after it.`), ['Close PR 41?'])
  assert.deepEqual(await noted('2026-01-15 07:00 UTC: Merge PR 41?\n1. Now.\n2. After the backup.', { mark: '' }), ['Merge PR 41?'])
  // A question that the notes cut after it is whole; one that was cut in it says so.
  assert.deepEqual(await noted('2026-01-15 07:00 UTC: Merge PR 41? Recommend: ye', { omitted: 40 }), ['Merge PR 41?'])
  assert.deepEqual(await noted('2026-01-15 07:00 UTC: The release wai', { omitted: 40 }), ['The release wai…'])
  assert.deepEqual(await noted('May the nightly export run on the second machine too, so that both shops have their files? Restart the Host after it.'), [
    'May the nightly export run on the second machine too, so that both shops have their files?',
  ])
  assert.deepEqual(await noted(`${'x'.repeat(90)}?`), [`X${'x'.repeat(89)}?`])
  // Where two lines do not hold that, its last words go, and never a part of one.
  const { at } = await asks(['Raise it?'])
  const narrow = {
    textContent: 'May the nightly export run on the second machine too…',
    get scrollHeight() {
      return this.textContent.length > 30 ? 66 : 44
    },
    clientHeight: 44,
  }
  at.found.set('span[data-fit]', [narrow])
  at()
  assert.equal(narrow.textContent, 'May the nightly export run on…')
})

test('the heading of an opened question begins with a capital as its row does, beside the list and in the dialog, and an address stays as it is', async () => {
  const link = '<a href="https://example.com/a">https://example.com/a</a>'
  for (const [words, heading, row] of [
    ['all five are done. Say when.', 'All five are done.', 'All five are done'],
    ['**all five** are done', 'All five are done', 'All five are done'],
    ['*all five* are done', '*All five* are done', 'All five are done'],
    ['w-0123456789abcdef is done', 'A Work is done', 'A Work is done'],
    ['éclair or tart?', 'Éclair or tart?', 'Éclair or tart?'],
    ['`pnpm check` fails', 'Pnpm check fails', 'Pnpm check fails'],
    ['https://example.com/a is new', `${link} is new`, 'Https://example.com/a is new'],
    ['desk@example.com asks', 'Hidden asks', 'Hidden asks'],
  ] as const) {
    const { at } = await asks([words])
    if (words.includes('@')) at.press({ hide: '1' })
    for (const width of [820, 1280]) {
      at.turn(false, width)
      const [{ wait, lines }] = waiting(at()) as unknown as [{ wait: string; lines: string[] }]
      assert.equal(lines[0], row)
      const html = width === 820 ? at.press({ wait }) : paneOf(at.byId('view').innerHTML)
      assert.equal(/<h2[^>]*>(?:<span class="say">)?(.*?)(?:<\/span>)?<\/h2>/.exec(html)![1], heading, `${width}`)
      at.dialog().close()
    }
  }
})

test('an address of a pull request of a repository of the Host reads "PR 41" in the dialog and is a link; any other is a link that reads as it is', async () => {
  const other = 'https://github.com/example/other/pull/7'
  const { rows } = await asks([
    `Merge https://github.com/example/shop/pull/41? Recommend: yes, after pull request https://github.com/Example/Shop/pull/12, not ${other}.\n\n  See https://github.com/example/shop/pull/41/files and "https://github.com/example/shop/pull/365".`,
  ])
  const link = (url: string, number: number) => `<a href="https://github.com/${url}/pull/${number}">PR ${number}</a>`
  assert.ok(rows.includes(`<h2 class="ask0 say">Merge ${link('example/shop', 41)}?</h2>`), rows)
  assert.ok(rows.includes(`I recommend: yes</b>, after ${link('Example/Shop', 12)}, not <a href="${other}">${other}</a>.`), rows)
  assert.ok(
    rows.includes(
      `See <a href="https://github.com/example/shop/pull/41/files">https://github.com/example/shop/pull/41/files</a> and &#34;${link('example/shop', 365)}&#34;.`,
    ),
    rows,
  )
})

test('an address in the text of a question is a link that ends before the mark after it, beside the list and in the dialog; another scheme, a cut address and HTML stay text', async () => {
  const link = (url: string) => `<a href="${url}">${url}</a>`
  for (const [words, html] of [
    ['Read https://example.com/a. Then go on', `Read ${link('https://example.com/a')}. Then go on`],
    ['It stands there (https://example.com/a), and', `It stands there (${link('https://example.com/a')}), and`],
    ['[one](https://example.com/a).', `[one](${link('https://example.com/a')}).`],
    [
      'https://example.com/a, https://example.com/b.c; *https://example.com/d*',
      `${link('https://example.com/a')}, ${link('https://example.com/b.c')}; *${link('https://example.com/d')}*`,
    ],
    // A bracket that the address opens is its own, and so is all of a query.
    ['(https://example.com/a_(b))', `(${link('https://example.com/a_(b)')})`],
    ['https://example.com/?a=1&b=2#c!', `${link('https://example.com/?a=1&#38;b=2#c')}!`],
    ['https://example.com/?a&, b', `${link('https://example.com/?a&#38;')}, b`],
    // HTML around an address, and one in quotes.
    ['<a href="https://example.com/a">x</a>', `&#60;a href=&#34;${link('https://example.com/a')}&#34;&#62;x&#60;/a&#62;`],
    ['<https://example.com/a>', `&#60;${link('https://example.com/a')}&#62;`],
    ['http://example.com/a javascript:https://example.com/a ftp://example.com/a', undefined],
    ['http://example.com/?to=https://example.com/a and https:// and https://.', undefined],
    // The end of one that was cut is not known.
    ['https://example.com/ab…', undefined],
  ] as const) {
    const { at } = await asks([`Shall this be so? Recommend: yes.\n\n  ${words}`])
    const shown = html ?? words
    for (const width of [820, 1280]) {
      at.turn(false, width)
      const [{ wait }] = waiting(at()) as unknown as [{ wait: string }]
      const dialog = at.press({ wait })
      const seen = width === 820 ? dialog : paneOf(at.byId('view').innerHTML)
      assert.ok(seen.includes(`say">${shown}</div>`), `${words} at ${width}\n${seen}`)
      at.dialog().close()
    }
  }
  // The heading beside the list is the question, whose address can be pressed.
  const { at } = await asks(['Use https://example.com/a?'])
  at.turn(false)
  assert.ok(paneOf(at()).includes(`<h2><span class="say">Use ${link('https://example.com/a')}?</span></h2>`), at())
})

test('a question that names a pull request that a cut list does not hold, by its link, as owner/name#41 or by its number, is a link in the text', async () => {
  const cut = { omitted: 4 }
  for (const words of [
    'Merge https://github.com/example/shop/pull/370?',
    'Merge example/shop#370?',
    'Merge Example/Shop#370 (https://github.com/example/shop/pull/370)?',
  ]) {
    const one = await asks([words], { cut })
    assert.deepEqual(one.links, [370], words)
    assert.match(one.rows, /<h2[^>]*>.*<a href="https:\/\/github\.com\/example\/shop\/pull\/370">[^<]*370<\/a>.*<\/h2>/i, words)
  }
  // Also where `status` only says that there are more, could not read the list, or left the repository out.
  assert.deepEqual((await asks(['Merge example/shop#370?'], { cut: { atLeast: true } })).links, [370])
  for (const change of [
    (answer: any) => {
      answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }]
    },
    (answer: any) => {
      answer.pullRequests = { items: [], omitted: 1 }
    },
  ]) {
    const shown = made((answer) => {
      quiet(answer)
      change(answer)
      answer.operator.asked.items = [{ project: 'shop', changedAt: AT, text: 'Merge example/shop#370?' }]
    }, noAccounts)
    assert.match(sheets(await page(shown))[0]!, /<a href="https:\/\/github\.com\/example\/shop\/pull\/370">/)
  }
  // With the sole repository, a number alone too.
  assert.deepEqual((await asks(['Merge pull request 370?'], { cut })).links, [370])
  // None for a number that is cut.
  assert.doesNotMatch((await asks(['Merge example/shop#37…'], { cut })).rows, /<a /)
})

test('a question has in its dialog each pull request that it is known to name, with its title, its repository and its link, and none that it may not mean or that the page does not know', async () => {
  const cut = { cut: { omitted: 4 } }
  const several = { repositories: ['example/shop', 'example/library'] }
  const task = { pulls: [{ repository: 'example/shop', number: 12, state: 'merged' }] }
  const alone = [
    'Merge PR 365 of the library?',
    'Merge PR 365?',
    'Merge pull request 365?',
    'Merge #365?',
    'Merge PR 370?',
    'Merge pull request 370?',
    'Merge #370?',
  ]
  const capitals = ['Merge Example/Shop#365?', 'Merge https://github.com/Example/Shop/pull/365?']
  const cases: [why: string, options: Parameters<typeof asks>[1], links: number[], words: string[]][] = [
    [
      'by its link, as owner/name#41 or by a bare number',
      {},
      [41],
      [
        'Merge https://github.com/example/shop/pull/41?',
        'Merge pull request 41 (https://github.com/example/shop/pull/41)?',
        'Merge example/shop#41?',
        'Merge pull request 41?',
        'Merge PR 41?',
        'Merge #41?',
      ],
    ],
    [
      'it may be about another repository, and shows of which one the link is',
      {},
      [41],
      [
        'In cordis, merge PR 41?',
        'Merge cordis - pull request 41?',
        'Merge PR 41 (cordis)?',
        'DSH, should we merge PR 41?',
        'Take pull request 41 of example/other?',
      ],
    ],
    ['other capital letters', {}, [365], capitals],
    ['other capital letters, several repositories', several, [365], capitals],
    ['two in one question', {}, [365, 366], ['Merge pull requests 365 and 366?', 'Merge PRs 365, 366?', 'Merge pull request 365 before pull request 366?']],
    ['another repository, by its link or owner/name', {}, [], ['Merge example/other#365?', 'Merge https://github.com/example/other/pull/365?']],
    ['one the page does not know', {}, [], ['Merge pull request 999?', 'Merge PR 36…', 'Raise the limit to 365?', 'Merge example/shop#999?']],
    ['a number alone, several repositories', { ...several, ...cut }, [], alone],
    ['a number alone, several repositories, whatever its tasks have', { ...several, ...cut, ...task }, [], alone],
    ['a number alone, several repositories, each list whole', several, [], ['Merge pull request 365?']],
    [
      'a cut list, and a number not spoken as of a pull request, or of another repository',
      cut,
      [],
      [
        'Take option #1 or option #2?',
        'Close issue #12?',
        'Merge #370?',
        'Merge PR 370 of example/other?',
        'Merge pull request #370 in example/other.',
        'Merge PRs 370 and 371 of `example/other`?',
        'Merge example/other PR 370?',
        'Merge example/other#370, that is PR 370?',
        'Merge PR 370 (https://github.com/example/other/pull/370)?',
      ],
    ],
    [
      'a cut list, and a number spoken as of a pull request',
      cut,
      [370],
      ['Merge PR 370?', 'Merge PR 370 of Example/Shop?', 'Close issue #12 and merge PR 370?', 'Merge PR 370, as example/other#12 needs it?'],
    ],
  ]
  for (const [why, options, links, all] of cases)
    for (const words of all) {
      const one = await asks([words], options)
      assert.deepEqual(one.links.toSorted(), links, `${why}: ${words}`)
      if (options === several || options?.pulls || options?.repositories) assert.equal(/PR \d+<\/a>/.test(one.rows), links.length > 0, `${why}: ${words}`)
      for (const number of links)
        if (number !== 370) assert.ok(text(one.rows).includes(`Pull ${number} example/shop PR ${number} `), `${why}: ${words}: ${text(one.rows)}`)
    }
  assert.deepEqual((await asks(['Merge pull request 365?', 'Close PR 41?'])).links, [365, 41], 'one in each of two questions')
  // Its link stands after its title and its repository.
  const linked = await asks(['Merge pull request 365?'])
  assert.match(linked.rows, /Pull 365<\/p><p class="d say">example\/shop <a href="https:\/\/github\.com\/example\/shop\/pull\/365">PR 365<\/a>/)
})

const account = (ref: string, state: string, windows?: object, more: object = {}) => ({
  ref,
  runtime: ref.split('/')[0]!,
  capabilities: [],
  state,
  ...(windows ? { quota: { observedAt: AT, windows } } : {}),
  ...more,
})
const win = (percentUsed: number, resetsAt = '2026-01-18T02:00:00.000Z') => ({ percentUsed, resetsAt })
const usual = (hours: number, week: number) => ({ five_hour: win(hours, '2026-01-15T11:00:00.000Z'), seven_day: win(week) })
const quotaRows = (html: string) =>
  new Map(
    [...html.matchAll(/<button (class="q(?: two)?" id="quota-[^"]*" data-acc="([^"]*)"[^>]*)>([\s\S]*?)<\/button>/g)].map(([, tag, ref, row]) => [
      ref!,
      { tag: tag!, html: row!, text: text(row!) },
    ]),
  )

test('a page that is seen again after 15 seconds has System read anew; a refresh is asked for until its view is there; and a page names the view that it holds, which stays without a new one and goes with one', async () => {
  const made0 = (at: string) =>
    made((answer) => {
      quiet(answer)
      answer.at = at
    }, noAccounts)
  const shown: any = made0(AT)
  const at = await page(shown)
  const sync = () => at.byId('sync').textContent
  // A window that comes back: after more than 15 seconds with a new read, and before that with none.
  for (const [seconds, asked] of [
    ['10', []],
    ['16', ['view.json?open']],
  ] as const) {
    at.passTo('2026-01-15T09:02:00.000Z')
    at.seen(false)
    const before = at.views()
    at.passTo(`2026-01-15T09:02:${seconds}.000Z`)
    at.seen(true)
    await at.settle()
    assert.deepEqual(at.viewed().slice(before), asked, seconds)
  }

  // The server begins no read within 15 seconds of the last: a press on Refresh says that it reads until the new view is there.
  at.press({ now: '1' })
  await at.settle()
  assert.match(sync(), /Reading…$/)
  await at.later()
  assert.equal(at.viewed().at(-1), 'view.json?refresh')
  assert.match(sync(), /Reading…$/)
  Object.assign(shown, made0('2026-01-15T09:03:00.000Z'))
  await at.later()
  assert.deepEqual([sync(), at.timers.length], ['', 0])

  // It names the view it holds. An answer without the view leaves that as it is, and what it tells beside is new.
  const again = async () => {
    at.press({ now: '1' })
    await at.settle()
  }
  shown.tag = 'abc'
  await again()
  const held = at.byId('view').innerHTML
  shown.error = 'gone'
  await again()
  assert.equal(at.byId('old').hidden, false)
  delete shown.error
  await again()
  assert.equal(at.viewed().at(-1), 'view.json?refresh&have=abc')
  assert.deepEqual([at.byId('view').innerHTML, at.byId('old').hidden], [held, true])
  // Of another view nothing of the one it held stays.
  Object.assign(shown, { namesFailed: 'made up', askedLeft: 1 })
  shown.tag = 'def'
  await again()
  assert.match(text(at.byId('view').innerHTML), /^Not known what waits Something more may wait The names could not be read: made up /)
  Object.assign(shown, { namesFailed: undefined, askedLeft: 0 })
  shown.tag = 'ghi'
  await again()
  assert.match(text(at.byId('view').innerHTML), /^Nothing waits for you Accounts /)
})

test('an Account that a command signs in has a line for each of its two usual windows, and for another that is fuller, with its percent and when it begins again, and beside them why it does no work now; only one that is signed out has the colour of a fault', async () => {
  const until = '2026-01-17T12:39:00.000Z'
  const read = (observedAt: string) => ({ quota: { observedAt, windows: usual(1, 2) } })
  const cases: [ReturnType<typeof account>, string, ...string[]][] = [
    [account('claude-code/1', 'headroom', usual(9, 38), { quotaCeilingPercent: 90 }), 'Claude 1', '5 hours 9% 11:00', 'Week 38% Sun 02:00'],
    // One window alone is one line, whichever it is.
    [account('claude-code/11', 'headroom', { seven_day: win(38) }), 'Claude 11', 'Week 38% Sun 02:00'],
    [account('claude-code/12', 'headroom', { five_hour: win(9, '2026-01-15T11:00:00.000Z') }), 'Claude 12', '5 hours 9% 11:00'],
    // No reading, whether System asked or not.
    [account('codex/3', 'headroom'), 'Codex 3 Quota not known'],
    [account('codex/5', 'blind'), 'Codex 5 Quota not known'],
    // An old number, and one of an Account whose quota is not known, is marked. Days ago, a day of the week would be read as one to come.
    [account('codex/1', 'headroom', undefined, read('2026-01-15T07:00:00.000Z')), 'Codex 1 Read 07:00', '5 hours ~1% 11:00', 'Week ~2% Sun 02:00'],
    [account('codex/4', 'blind', undefined, read('2026-01-15T08:30:00.000Z')), 'Codex 4 Read 08:30', '5 hours ~1% 11:00', 'Week ~2% Sun 02:00'],
    [account('codex/7', 'blind', undefined, read('2026-01-08T08:30:00.000Z')), 'Codex 7 Read 8 Jan', '5 hours ~1% 11:00', 'Week ~2% Sun 02:00'],
    // At its ceiling: its lines say when it can work again.
    [account('claude-code/4', 'headroom', usual(90, 90), { quotaCeilingPercent: 90 }), 'Claude 4 At its ceiling', '5 hours 90% 11:00', 'Week 90% Sun 02:00'],
    // A window that has reset since the reading has no number.
    [
      account(
        'claude-code/8',
        'headroom',
        { five_hour: win(33, '2026-01-15T08:00:00.000Z'), seven_day: win(5) },
        { quotaCeilingPercent: rowConfig(undefined).quotaCeilingPercent },
      ),
      'Claude 8',
      '5 hours – has reset',
      'Week 5% Sun 02:00',
    ],
    // A third window has a line where it is the fullest, and none where it is not.
    [account('codex/6', 'headroom', { ...usual(10, 20), opus_week: win(96) }), 'Codex 6', '5 hours 10% 11:00', 'Week 20% Sun 02:00', 'Opus week 96% Sun 02:00'],
    [account('codex/8', 'headroom', { ...usual(10, 20), opus_week: win(19) }), 'Codex 8', '5 hours 10% 11:00', 'Week 20% Sun 02:00'],
    // One window does not say when it resets.
    [
      account('claude-code/9', 'headroom', { ...usual(90, 20), opus_week: { percentUsed: 95 } }, { quotaCeilingPercent: 90 }),
      'Claude 9 At its ceiling',
      '5 hours 90% 11:00',
      'Week 20% Sun 02:00',
      'Opus week 95%',
    ],
    // Where only a time stops it, that time is said once: here, or in the line of the window that begins again then.
    [account('claude-code/2', 'over', usual(10, 92), { until }), 'Night work Paused, back Sat 12:39', '5 hours 10% 11:00', 'Week 92% Sun 02:00'],
    [
      account('claude-code/5', 'over', usual(10, 20), { until: '2026-02-03T12:39:00.000Z' }),
      'Claude 5 Paused, back 3 Feb',
      '5 hours 10% 11:00',
      'Week 20% Sun 02:00',
    ],
    [account('claude-code/3', 'resting', usual(10, 100), { until: win(1).resetsAt }), 'Claude 3 Paused', '5 hours 10% 11:00', 'Week 100% Sun 02:00'],
    [account('claude-code/6', 'over'), 'Claude 6 Out of quota'],
    // Kept in reserve: out of use with quota left, and no ceiling and no time given.
    [account('claude-code/7', 'over', usual(10, 20)), 'Claude 7 At its ceiling', '5 hours 10% 11:00', 'Week 20% Sun 02:00'],
    [account('codex/2', 'signed-out', usual(1, 2)), 'Codex 2 Signed out', '5 hours 1% 11:00', 'Week 2% Sun 02:00'],
  ]
  const shown: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }]]
  const answers = { shown, workers: { result: { workers: cases.map(([one]) => one) } as any }, ...names({ 'claude-code/2': { label: 'Night work' } }) }
  const at = await page(made(noneNamed, answers))
  const rows = quotaRows(at())
  assert.equal(rows.size, cases.length)
  for (const [{ ref }, ...says] of cases) {
    const { html } = rows.get(ref)!
    const [name, ...windows] = html.split('<span class="w">')
    assert.deepEqual([name!, ...windows].map(text), says, ref)
    // A meter is as long as its number says, and a line without a number has none.
    for (const one of windows) assert.equal(/<i data-w="(\d+)">/.exec(one)?.[1], /(\d+)%/.exec(one)?.[1], ref)
    assert.equal(/\b(bad|failed)\b/.test(html), ref === 'codex/2', ref)
  }
  // Nor has a meter that colour for its height, in the style either.
  assert.doesNotMatch(STYLE, /\.(meter|q|nm|w)[^{}]*\{[^{}]*var\(--(clay|soft)/)
  // A press opens what the row leaves out.
  assert.match(text(at.press({ acc: 'codex/1' })), /Weekly limit Resets 02:00, 18 Jan, read at 07:00 2% used/)
  assert.match(text(at.press({ acc: 'codex/6' })), /Quota Opus week .* 96% used 5-hour limit/)
  assert.match(text(at.press({ acc: 'claude-code/2' })), /Weekly limit .* 92% used/)
  assert.match(
    text(at.press({ acc: 'claude-code/1' })),
    /^Claude 1 claude-code\/1 Quota 5-hour limit Resets 11:00 System stops at 90% 9% used .*Running The export command writes CSV/,
  )
  // Where running Works are left out, the count is no more than a least one.
  const more = await page(
    made((answer) => {
      noneNamed(answer)
      answer.running.omitted = 2
    }, answers),
  )
  assert.match(text(more.press({ acc: 'claude-code/1' })), / 2 running Works not shown\./)
})

test('the Accounts stand by Provider, each a column under its name with its Accounts in the order of their numbers: Claude, Codex, the websites, then one that the page does not know; a press on any opens it', async () => {
  const refs = ['new-lab/1', 'muse-website/1', 'codex/10', 'kimi-website/10', 'claude-code/2', 'codex/9', 'kimi-website/9', 'claude-code/1']
  const workers = refs.map((ref) =>
    ref === 'kimi-website/10'
      ? account(ref, 'resting', undefined, { until: '2026-01-17T12:39:00.000Z' })
      : account(ref, ref.startsWith('muse') ? 'signed-out' : 'headroom', /website|lab/.test(ref) ? undefined : usual(9, 38)),
  )
  const at = await page(made(quiet, { workers: { result: { workers } as any } }))
  for (const phone of [false, true]) {
    at.turn(phone)
    const html = at('')
    const columns = [...html.matchAll(/<section class="pv( two)?"><h3>([^<]*)<\/h3>([\s\S]*?)<\/section>/g)]
    assert.deepEqual(
      columns.map(([, two, name, held]) => [name, !!two, [...quotaRows(held!).keys()]]),
      [
        ['Claude', true, ['claude-code/1', 'claude-code/2']],
        ['Codex', true, ['codex/9', 'codex/10']],
        ['Kimi', false, ['kimi-website/9', 'kimi-website/10']],
        ['Muse', false, ['muse-website/1']],
        ['New lab', false, ['new-lab/1']],
      ],
    )
    // One of a website is its name, with why it does no work now at its right.
    const rows = quotaRows(html)
    assert.equal(rows.get('kimi-website/9')!.html, '<span class="nm"><span class="t">Kimi 9</span></span>')
    assert.equal(rows.get('muse-website/1')!.html, '<span class="nm"><span class="t">Muse 1</span><span class="bad">Signed out</span></span>')
    // Where only a time stops one, it says so and when it is back, since no line of a window does.
    assert.equal(rows.get('kimi-website/10')!.text, 'Kimi 10 Paused, back Sat 12:39')
    assert.equal(occurrences('class="bad"', html), 1)
    for (const ref of refs) assert.ok(text(at.press({ acc: ref })).includes(ref), ref)
    at.dialog().close()
    assert.doesNotMatch(html, /data-others|website accounts/)
  }
})

/** Each row of Home on a question or a sign-in: its words, and what stands at its right. */
const lined = (html: string) =>
  [...html.matchAll(/<button class="it" id="[^"]*" data-(?:wait|sign)=[^>]*>[\s\S]*?<\/button>/g)].map(([row]) => [
    text(row.split('<span class="st')[0]!),
    ...dots(row).map(([name]) => name!),
    ...[...row.matchAll(/<span class="st[^>]*>([^<]*)</g)].map(([, one]) => plain(one!)),
  ])

test('in the wide layout a question on Home is one line, the question alone with its Project and age at the right', async () => {
  const at = await page(
    asking(
      {
        project: 'shop',
        text: '- 2026-01-15 07:00 UTC: Raise the limit? Recommend: yes.\n\n  It is old.\n- 2026-01-12: Which?\n- The release waits. Say when.',
      },
      { project: 'attic', text: '2026-01-15 06:00 UTC: Which of these?\n1. Delete it.\n2. Keep it.' },
      { project: 'garden', text: '- 2026-01-15 05:00 UTC: Raise it? Recommend: ye', omitted: 9 },
    ),
  )
  at.turn(false)
  assert.deepEqual(lined(at()), [
    ['Raise the limit?', 'shop', '2 h ago'],
    ['Which of these?', 'attic', '3 h ago'],
    ['Raise it?', 'garden', '4 h ago'],
    ['Which?', 'shop', '3 days ago'],
    ['The release waits', 'shop', '1 h ago'],
  ])
  // What the server ended with "…" has no second one.
  for (const words of ['2026-01-15 07:00 UTC: Raise it, or lo', 'The release wai']) {
    const cut = await page(asking({ project: 'shop', text: `- ${words}`, omitted: 9 }))
    cut.turn(false)
    assert.equal(lined(cut())[0]![0], `${words.replace(/^2.*?: /, '')}…`)
  }
  // A date is only in the dialog, and one that is no day that has been gives no age.
  at.turn(false, 800)
  assert.ok(sheets(at).some((one) => text(one).startsWith('Which? shop, asked 3 days ago, on 2026-01-12')))
  const dated = await page(
    asking({ project: 'shop', text: '- 2026-01-15 07:4x UTC: Today?\n- 2026-01-14 07:4x UTC: Before?\n- 2026-01-19: Later?\n- 2026-13-40: Never?' }),
  )
  dated.turn(false)
  assert.deepEqual(lined(dated()).sort(), [
    ['Before?', 'shop', '1 day ago'],
    ['Later?', 'shop'],
    ['Never?', 'shop'],
    ['Today?', 'shop', 'today'],
  ])
  const signed = await page(
    made((answer) => {
      quiet(answer)
      answer.operator.signedOut.items = [{ account: 'codex/1', since: '2026-01-15T03:00:00.000Z' }]
    }, noAccounts),
  )
  signed.turn(false)
  assert.deepEqual(lined(signed()), [['Sign in Codex 1', '6 h ago']])
  // A narrow window has the same line.
  at.turn(false, 800)
  assert.deepEqual(lined(at())[0], ['Raise the limit?', 'shop', '2 h ago'])
  const { shown } = await asks(['Merge PR 41? Recommend: yes.'])
  const calm = await page(shown)
  calm.turn(false)
  assert.deepEqual(lined(calm()), [['Merge PR 41?', 'shop', '2 h ago']])
})

/** An entry with sentences between its question and what is recommended, so that the view gives it as a note. */
const REFUSED = 'Sign in to Muse 1 again? The site refused its login at 21:00 UTC (w-1). Recommend: yes, with Kimi 1.'

test('a question that asks only to sign in an Account again is left out, also of the count, while the row of that Account asks it, and any other question stays', async () => {
  const home = async (
    asked: string,
    { out = ['muse-website/1'], omitted = 0, hide = '0', ...more }: { out?: string[]; omitted?: number; hide?: string; [key: string]: unknown } = {},
  ) => {
    const at = await page(
      made(
        (answer) => {
          quiet(answer)
          answer.pullRequests.items[0].open.items = [pullOf(41)]
          answer.operator.signedOut.items = out.map((account) => ({ account, since: '2026-01-15T03:00:00.000Z' }))
          answer.operator.asked.items = [{ project: 'shop', text: `- 2026-01-15 07:00 UTC: ${asked}`, omitted }]
        },
        {
          workers: {
            result: {
              workers: [
                account('muse-website/1', out.includes('muse-website/1') ? 'signed-out' : 'headroom'),
                account('muse-website/2', 'headroom'),
                account('claude-code/2', 'headroom'),
              ],
            } as any,
          },
          ...more,
        },
      ),
      { storage: new Map([['hide-emails', hide]]) },
    )
    const both = [800, 1280].map((width) => {
      at.turn(false, width)
      return [waiting(at()).filter(({ wait }) => wait !== undefined).length, headings(at())[0]]
    })
    assert.deepEqual(both[0], both[1], asked)
    return both[0]!
  }
  const once = [0, '1 1 thing for you']
  const stays = [1, '1 2 things for you']
  for (const asked of [
    'Sign in to Muse 1 again?',
    'sign in to muse-website/1 again?',
    'Sign in to Muse 1 again? Recommend: yes, today.\n\n  It was signed out in the night.',
    REFUSED,
    'Sign in to Muse 1 again? the site refused its login.',
    'Sign in to Muse 1 again? Raise its limit too.',
  ])
    assert.deepEqual(await home(asked), once, asked)
  assert.deepEqual(await home('Sign in to Claude 2 again?', { out: ['claude-code/2'] }), once)
  assert.deepEqual(await home('Sign in to Web again?', names({ 'muse-website/1': { label: 'Web' } })), once)
  for (const asked of [
    'Sign in to Muse 2 again?',
    'Sign in to Muse 1 and Muse 2 again?',
    'Sign in to Muse 1 again or retire it?',
    'Sign in to Muse 1 again? And raise its limit?',
    `${REFUSED} Or retire it?`,
    'The site refused its login. Sign in to Muse 1 again?',
    'Sign in to Muse 1 again?\n\n  Or shall it go?',
    'Retire Muse 1?',
    // One that names a pull request has its Review.
    'Sign in to Muse 1 again?\n\n  See https://github.com/example/shop/pull/41.',
  ])
    assert.deepEqual(await home(asked), stays, asked)
  // What the notes were cut before may ask more.
  assert.equal((await home('Sign in to Muse 1 again? Recommend: ye', { omitted: 9 }))[0], 1)
  // Without the row the question is the only thing that asks.
  assert.deepEqual(await home('Sign in to Muse 1 again?', { out: [] }), [1, '1 1 thing for you'])
  // A name that two Accounts have may mean the one that has no row.
  assert.deepEqual(await home('Sign in to Web again?', names({ 'muse-website/1': { label: 'Web' }, 'muse-website/2': { label: 'Web' } })), stays)
  // Also while the Accounts are not read: the labels tell it.
  assert.deepEqual(
    await home('Sign in to Web again?', { workers: { failed: 'no' }, ...names({ 'muse-website/1': { label: 'Web' }, 'muse-website/2': { label: 'Web' } }) }),
    stays,
  )
  // With emails hidden too an Account is the one that the notes name, though each address reads the same.
  for (const hide of ['0', '1']) {
    const mails = { hide, ...names({ 'muse-website/1': { label: 'one@example.com' }, 'muse-website/2': { email: 'two@example.com' } }) }
    assert.deepEqual(await home('Sign in to two@example.com again?', mails), stays, hide)
    assert.deepEqual(await home('Sign in to one@example.com again?', mails), once, hide)
  }
  // An item without a date is a note too. The dialog of the Account has each entry whole, and that of another one has none.
  const told = await page(
    made(
      (answer) => {
        quiet(answer)
        answer.operator.signedOut.items = [{ account: 'muse-website/1', since: '2026-01-15T03:00:00.000Z' }]
        answer.operator.asked.items = [
          {
            project: 'shop',
            text: `- 2026-01-13 07:4x UTC: ${REFUSED}\n- Sign in to Muse 1 again? It <i>waits.\n- 2026-01-15 07:00 UTC: Sign in to Muse 1 again? Recommend: ${'yes, '.repeat(60)}today.\n\n  It was signed out in the night.`,
            omitted: 0,
          },
        ]
      },
      { workers: { result: { workers: [account('codex/1', 'headroom')] } as any } },
    ),
  )
  assert.equal(headings(told())[0], '1 1 thing for you')
  const open = (ref: string) => text(told.press({ acc: ref }))
  const entries = [
    'shop, asked 2 h ago Sign in to Muse 1 again? Recommend: ' + 'yes, '.repeat(60) + 'today. It was signed out in the night.',
    `shop, asked 2 days ago, on 2026-01-13 07:4x UTC ${REFUSED}`,
    'shop Sign in to Muse 1 again? It <i>waits.',
  ]
  for (const entry of entries) assert.ok(open('muse-website/1').includes(entry), `${entry}\n${open('muse-website/1')}`)
  assert.doesNotMatch(open('codex/1'), /again\?/)
  // One that the Accounts tell of has them too.
  const read = await page(
    made(
      (answer) => {
        quiet(answer)
        answer.operator.asked.items = [{ project: 'shop', text: `- 2026-01-15 07:00 UTC: ${REFUSED}`, omitted: 0 }]
      },
      { workers: { result: { workers: [account('muse-website/1', 'signed-out')] } as any } },
    ),
  )
  assert.ok(text(read.press({ acc: 'muse-website/1' })).includes(`shop, asked 2 h ago ${REFUSED}`))
  // Options are a choice.
  const choice = await page(
    made(
      (answer) => {
        quiet(answer)
        answer.operator.asked.items = [{ project: 'shop', text: '2026-01-15 07:00 UTC: Sign in to Muse 1 again?\n1. Now.\n2. Never.', omitted: 0 }]
      },
      { workers: { result: { workers: [account('muse-website/1', 'signed-out')] } as any } },
    ),
  )
  assert.equal(headings(choice())[0], '1 2 things for you')
})

/** The rows of a page, by the start of their tag: the whole tag, and what stands in it. */
const ROW = /<(a|button) (class="(?:it|q|acc|card|open)\b[^"]*"[^>]*)>([\s\S]*?)<\/\1>/g
const rowsOf = (html: string) => [...html.matchAll(ROW)].map(([, , tag, held]) => ({ tag: tag!, held: held! }))
/** The dots of a text of the page: the name that each says, and its colour. */
const dots = (html: string) =>
  [...html.matchAll(/<i class="dot (p\d)" role="img" aria-label="([^"]*)" title="\2"><\/i>/g)].map(([, colour, name]) => [plain(name!), colour])
/** What the style says of the elements that a selector names by itself, as one list of declarations. */
const declared = (selector: string, style = STYLE) =>
  [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, heads]) =>
      heads!
        .split(/,(?![^(]*\))/)
        .flatMap((one) => (/^\s*:is\([^)]*\)$/.test(one) ? one.trim().slice(4, -1).split(',') : [one]))
        .some((one) => one.trim() === selector),
    )
    .map(([, , set]) => set)
    .join(';')

/** A view in which three Projects have something on each of Home, Tasks and Research. */
const projects = () =>
  made(
    (answer) => {
      answer.running.items = []
      answer.operator.signedOut.items = []
      answer.operator.asked.items = ['shop', 'Bakery', 'library'].map((project) => ({
        project,
        text: `- 2026-01-15 08:00 UTC: Is the plan of ${project} good? Recommend: yes.`,
        omitted: 0,
      }))
      answer.todo.items = ['shop', 'Bakery', 'library'].map((project) => ({ project, list: listed([item(`t-${project}`, { title: `Task of ${project}` })]) }))
    },
    {
      ...noAccounts,
      lists: ['shop', 'Bakery', 'library'].map((project) => [
        project,
        { result: { project, items: [{ ...item(`t-${project}`), title: `Task of ${project}`, found: '2026-01-15', works: [], pulls: [] }] } as any },
      ]),
      research: {
        result: {
          results: ['shop', 'Bakery', 'library'].map((project, n) => ({
            ...researchList().results[0]!,
            work: `w-000000000000000${n}`,
            project,
            title: `Answer of ${project}`,
            topic: `topic-${project}`,
          })),
        } as any,
      },
    },
  )

test('a sign-in has the name of its Account that the quota shows, its label or "Muse 1", in its row and where it is open, and its reference only there', async () => {
  const all = [
    ['muse-website/1', 'Night work', 'Night work'],
    ['muse-website/2', undefined, 'Muse 2'],
    ['codex/2', undefined, 'Codex 2'],
    // Its place in the quota has no name of its own.
    ['example-website/3', undefined, 'Example website 3'],
  ] as const
  for (const known of [true, false]) {
    const at = await page(
      made(
        (answer) => {
          quiet(answer)
          answer.operator.signedOut.items = all.map(([account]) => ({ account, since: '2026-01-15T03:00:00.000Z' }))
        },
        {
          workers: { result: { workers: known ? all.map(([ref]) => account(ref, 'signed-out')) : [] } as any },
          ...names({ 'muse-website/1': { label: 'Night work' } }),
        },
      ),
    )
    for (const wide of [false, true]) {
      at.turn(!wide, wide ? 1320 : 402)
      const waits = () => at.byId('view').innerHTML.split('id="lane-list"')[1]!.split('</button></div>')[0]!
      assert.equal(text(`<i ${waits()}`), `${all.map(([, , name]) => `Sign in ${name} 6 h ago`).join(' ')}`)
      assert.deepEqual(
        [...waits().matchAll(/ title="([^"]*)"/g)].map(([, title]) => title),
        all.map(([, , name]) => `Sign in ${name}`),
      )
      for (const [ref, , name] of all) {
        pressRow(at, `signin-${ref}`)
        const open = text(wide ? paneOf(at.byId('view').innerHTML) : at.dialog().innerHTML)
        assert.ok(open.startsWith(wide ? `Sign in ${name} Signed out, seen 6 h ago ${ref} ` : `${name} ${ref} `), open)
        assert.equal(occurrences(ref, open), 1, open)
        at.dialog().close()
      }
    }
  }
})

test('the dialog of a website Account takes a pasted login in one field, which no browser keeps and each press empties, and says what became of it', async () => {
  const muse = 'muse-website/1'
  const noted = 'Sign in to Muse 1 again? It was signed out.'
  const made0 = (saved?: string) => {
    const shown = made(
      (answer) => {
        quiet(answer)
        answer.operator.signedOut.items = saved ? [] : [{ account: muse, since: '2026-01-15T03:00:00.000Z' }]
        answer.operator.asked.items = [{ project: 'shop', text: noted, omitted: 0 }]
      },
      {
        workers: {
          result: { workers: [account(muse, saved ? 'blind' : 'signed-out'), account('gemini-website/1', 'blind'), account('codex/1', 'signed-out')] } as any,
        },
      },
    )
    for (const one of shown.accounts as { ref: string; saved?: string }[]) if (saved && one.ref === muse) one.saved = saved
    return shown
  }
  const sent: any[] = []
  let answer: { status: number; body: object } = { status: 422, body: { refused: 'muse.ai refused this login.' } }
  let during = () => {}
  const shown: any = { ...made0(), logins: 'made-up' }
  const at = await page(shown, { login: async (body) => (sent.push(body), during(), answer) })
  const block = (html: string) => /<div id="lform">[\s\S]*?<\/div>/.exec(html)?.[0] ?? ''

  // Open where a sign-in is needed, a closed fold where not, and only for the three rows and with the setting.
  const open = at.press({ acc: muse })
  assert.match(open, /Sign-in needed/)
  assert.doesNotMatch(block(open), /<details/)
  assert.match(block(open), /muse\.ai/)
  const [tag] = /<textarea [^>]*>/.exec(open)!
  for (const part of ['autocomplete="off"', 'spellcheck="false"', 'data-1p-ignore', 'data-lpignore="true"']) assert.ok(tag.includes(part), part)
  assert.doesNotMatch(tag, / name=/)
  assert.equal(occurrences('<p class="d">', block(open)) <= 2, true, 'a guide of two lines')
  assert.match(block(at.press({ acc: 'gemini-website/1' })), /<details data-note="[^"]*"><summary>[\s\S]*gemini\.google\.com/)
  assert.equal(block(at.press({ acc: 'codex/1' })), '')
  assert.equal(block((await page(made0())).press({ acc: muse })), '')
  // On a computer the pane leads to that dialog.
  at.turn(false)
  pressRow(at, `signin-${muse}`)
  assert.match(paneOf(at.byId('view').innerHTML), new RegExp(`<button data-acc="${muse}">`))
  at.turn(true)

  const check = async (login: string) => {
    at.byId('login').value = login
    at.press({ login: muse })
    await at.settle()
  }
  at.press({ acc: muse })
  during = () => assert.deepEqual([(at.byId('login') as any).disabled, at.byId('login').value], [true, ''], 'dim and empty while the check runs')
  await check('hatch_sess=made-up-secret')
  assert.deepEqual(sent, [{ token: 'made-up', ref: muse, login: 'hatch_sess=made-up-secret' }])
  assert.deepEqual(
    [at.byId('lsaid').textContent, at.byId('lsaid').className, (at.byId('login') as any).disabled],
    ['muse.ai refused this login.', 'bad', false],
  )
  assert.equal(at.bounds.at(-1), 90_000, 'the page waits longer than a check may take')
  // A second paste while the first is being sent goes nowhere and stays nowhere, and the page asks for it again.
  at.byId('login').value = 'hatch_sess=made-up-secret'
  at.press({ login: muse })
  at.byId('login').value = 'hatch_sess=made-up-other'
  at.press({ login: muse })
  assert.deepEqual(
    [at.byId('login').value, at.byId('lsaid').textContent],
    ['', 'The press before is still being sent. Paste the login again after its answer.'],
  )
  await at.settle()
  assert.equal(sent.length, 2)

  answer = { status: 200, body: { said: 'Signed in. The next Work uses it.', at: AT } }
  Object.assign(shown, made0(AT))
  await check('hatch_sess=made-up-secret')
  assert.deepEqual([at.byId('lsaid').textContent, at.byId('lsaid').className], ['Signed in. The next Work uses it.', 'd'])
  const after = at.dialog().innerHTML
  assert.match(text(after), /New sign-in saved at 09:00/)
  assert.match(quotaRows(at()).get(muse)!.text, /^Muse 1 New sign-in saved at 09:00$/)
  assert.match(block(after), /<details/)
  assert.doesNotMatch(at() + after, /Sign-in needed|Sign in Muse|made-up-secret/)
  assert.match(text(at.dialog().innerHTML), /New sign-in saved at 09:00/)
  assert.match(text(at()), /^1 thing for you/)
  // The note of the Coordinator that asks for the same goes with it.
  assert.deepEqual(
    waiting(at()).map(({ sign }) => sign),
    ['codex/1'],
  )
})

test('from 821 px on the page is as high as the window, its columns scroll by themselves with a tab stop, and below that it is one column', async () => {
  const from = STYLE.indexOf(`@media ${WIDE}{`)
  assert.ok(from >= 0, 'the wide layout begins above 820 px')
  const wideLayout = STYLE.slice(from)
  for (const height of [declared('body', wideLayout), declared('main', wideLayout)]) assert.match(height, /height:100vh;height:100dvh/)
  assert.match(declared('body', wideLayout), /overflow:hidden/)
  assert.match(declared('body'), /grid-template-columns:86px minmax\(0,1fr\)/)
  assert.match(declared('main', wideLayout), /grid-template-rows:[^;]*minmax\(0,1fr\)(;|$)/)
  // Room alone parts the head and the columns.
  for (const one of ['main', 'main h1', '.cols', '.lane', '.lane+.lane', '.pane', '.beside']) assert.doesNotMatch(declared(one), /border/, one)
  // The head keeps its Projects and buttons in sight beside a column that is wider than the window.
  assert.match(declared('.cols', wideLayout), /width:0;min-width:100%/)
  assert.match(declared('.lane', wideLayout), /overflow:auto/)
  const at = await page(projects())
  const lanes = (html: string) =>
    [...html.matchAll(/<div class="lane[^"]*" id="([^"]*)" role="region" aria-label="[^"]+"( tabindex="0")?>/g)].map(([, id, stop]) => [id, !!stop])
  for (const [hash, wide] of [
    ['', 3],
    ['#tasks', 2],
    ['#research', 2],
  ] as const) {
    at.turn(false, 821)
    const many = lanes(at(hash))
    assert.equal(many.length, wide, hash)
    assert.ok(
      many.every(([, stop]) => stop),
      `${hash}: a column has no tab stop`,
    )
    at.turn(false, 820)
    const one = lanes(at(hash))
    assert.ok(one.length > 0 && one.every(([, stop]) => !stop), `${hash}: a phone has a tab stop where nothing scrolls`)
  }
})

test('a read keeps the place of each column and of a table of a report, and another page or topic begins at its top', async () => {
  const work = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => {
    one.steps[0].attempts[0].summary = 'Rows:\n\n| a | b |\n| - | - |\n| 1 | 2 |'
  })
  const wide = await page(lists([item('a', { works: [oneWork(1)] })]), { item: async () => ({ status: 200, body: { works: [work] } }) })
  wide.turn(false)
  wide.go('#tasks')
  await wide.settle()
  const id = `frame-${work.id}-1`
  const frame = wide.byId(id) as any
  Object.assign(frame, { id, scrollLeft: 90 })
  let drawn = wide.byId('view').innerHTML
  Object.defineProperty(wide.byId('view'), 'innerHTML', { get: () => drawn, set: (to: string) => ((drawn = to), (frame.scrollLeft = 0)) })
  wide.press({ now: '1' })
  await wide.settle()
  assert.equal(frame.scrollLeft, 90)
  const at = await page(projects())
  at.turn(false)
  const lanes = () => [...at.byId('view').innerHTML.matchAll(/<div class="lane[^"]*" id="([^"]*)"/g)].map(([, id]) => id!)
  // As in a browser, what the page writes anew begins at its start.
  let html = at.byId('view').innerHTML
  Object.defineProperty(at.byId('view'), 'innerHTML', {
    get: () => html,
    set: (to: string) => {
      html = to
      for (const [, id] of to.matchAll(/id="([^"]*)"/g)) Object.assign(at.byId(id!), { id, scrollLeft: 0, scrollTop: 0 })
    },
  })
  for (const hash of ['', '#tasks', '#research']) {
    at(hash)
    const ids = lanes()
    assert.ok(ids.length > 0, hash)
    assert.deepEqual(
      ids.map((id) => (at.byId(id) as any).scrollTop),
      ids.map(() => 0),
      hash,
    )
    for (const [n, id] of ids.entries()) Object.assign(at.byId(id), { scrollTop: 70 + n })
    at.press({ now: '1' })
    await at.settle()
    assert.deepEqual(
      ids.map((id) => (at.byId(id) as any).scrollTop),
      ids.map((_, n) => 70 + n),
      hash,
    )
  }
  at('#research')
  const [list, pane] = lanes() as [string, string]
  for (const id of [list, pane]) Object.assign(at.byId(id), { scrollTop: 50 })
  at(topicAt('shop', 'topic-shop'))
  assert.deepEqual(
    lanes().map((id) => (at.byId(id) as any).scrollTop),
    [50, 0],
  )
})

test('every size of text in the style is one of the three of the standard, but for fields, also in a report and an answer', () => {
  for (const [name, size] of [
    ['title', '1.125rem'],
    ['body', '.875rem'],
    ['small', '.8125rem'],
  ])
    assert.ok(STYLE.includes(`--${name}:${size}`), name)
  assert.ok(STYLE.includes(`@media${PHONE}{:root{--body:.9375rem;--field:1rem}}`))
  const other = [...STYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, heads, set]) =>
    /^(.*(input|select|textarea).*)$/.test(heads!.trim())
      ? []
      : [...set!.matchAll(/(?:^|;)font(?:-size)?:([^;]*)/g)]
          .map(([, size]) => size!)
          .filter((size) => size !== 'inherit' && !/var\(--(title|body|small)\)/.test(size))
          .map((size) => `${heads!.trim()} ${size}`),
  )
  assert.deepEqual(other, [])
  // A field is 16 px on a phone and under a finger, so that Safari does not zoom in on it.
  assert.match(declared('input'), /font:400 var\(--field\)/)
  assert.match(declared('textarea'), /font:400 var\(--field\)/)
  // Set for a finger after what the page begins with, and by nothing after that.
  assert.equal(STYLE.slice(STYLE.lastIndexOf('--field:')).split('}')[0], '--field:1rem')
  assert.ok(STYLE.includes('@media(pointer:coarse){:root{--field:1rem}}'))
})

test('the title of a page, of a dialog, of a report and of what was chosen has one rule, and no face is a serif', () => {
  const titled = [...STYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , set]) => set!.includes('var(--title)'))
  assert.deepEqual(
    titled.map(([, heads, set]) => [heads!.trim(), set]),
    [['h1,dialog>h2:first-child,.pane>:is(h2:first-child,.who+h2),.behind>h2:first-child,#mid', 'font:600 var(--title) / 1.3 var(--face);color:var(--ink)']],
  )
  assert.deepEqual(
    [...SERVED.matchAll(/--(?:face|code): ([^;]*);/g)].map(([, face]) => face),
    ['system-ui, sans-serif', 'ui-monospace, monospace'],
  )
  assert.doesNotMatch(SERVED, /(?<!sans-)serif|Georgia/)
})

/** The names of the declarations that only the standard gives a value: of text and of room. */
const TEXT = /^font(-family|-size|-weight)?$/
const ROOM = /^((margin|padding)(-\w+)*|(grid-)?((row|column)-)?gap|border(-\w+)*-radius)$/
/** Every colour that CSS has a name for, and those of the machine. */
const NAMED =
  'transparent aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgr[ae]y darkgreen darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategr[ae]y darkturquoise darkviolet deeppink deepskyblue dimgr[ae]y dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gr[ae]y green greenyellow honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgr[ae]y lightgreen lightpink lightsalmon lightseagreen lightskyblue lightslategr[ae]y lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategr[ae]y snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'
const MACHINE =
  'accentcolor accentcolortext activetext buttonborder buttonface buttontext canvas canvastext field fieldtext graytext highlight highlighttext linktext mark marktext selecteditem selecteditemtext visitedtext'
/** One of them as a word of its own: with a hyphen before or after it, it is another. */
const COLOUR = RegExp(`(?<![\\w-])(${`${NAMED} ${MACHINE}`.replaceAll(' ', '|')})(?![\\w-])`, 'i')
/** The variables that another style file sets, each a room at the side. Every other one is of the standard alone. */
const LOCAL = ['--x', '--in']
/** Whether a declaration states by itself what the standard has: a variable, a colour, a face, a size or a weight of text, or a room in px or rem. */
const states = (written: string, value: string) => {
  if (written.startsWith('--') && !LOCAL.includes(written)) return true
  // A browser reads the name of a property in any case.
  const name = written.toLowerCase()
  const own = value.replace(/var\(--[\w-]+\)/g, '').replace(/!important/i, '')
  const colour = /#[\da-f]{3,8}\b|\b(rgba?|hsla?|hwb|(ok)?lab|(ok)?lch|color(-mix)?|device-cmyk)\(/i.test(own) || COLOUR.test(own.replace(/'[^']*'/g, ''))
  // Beside the names of the standard a text has only the height of its line.
  const text = TEXT.test(name) && own.replace(/\/ ?[\d.]+/, '').trim() !== '' && own.trim() !== 'inherit'
  // 0, and 1 px on either side of it, which is the width of a line; in `rem` nothing but 0.
  const room =
    (ROOM.test(name) || name.startsWith('--')) &&
    [...own.matchAll(/([\d.]+)(px|rem)/gi)].some(([, size, unit]) => Number(size) !== 0 && !(Number(size) === 1 && unit!.toLowerCase() === 'px'))
  return colour || text || room
}
/** The declarations of a style; of a script, the colours that stand in its texts and HTML. What it sets on a style is in `SET_BY_SCRIPT`. */
const declarations = (file: string, source: string): [string, string][] => {
  if (file.endsWith('.css'))
    return [...source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?<=^|[{;\s])([\w-]+):\s*([^;{}]+)(?=[;}]|$)/g)].map(([, name, value]) => [
      name!,
      value!.trim(),
    ])
  return [
    // A text that is the name of a colour and nothing else; `field` is a word of the page too.
    ...[...source.matchAll(RegExp(`["'\`](${`${NAMED} ${MACHINE}`.replaceAll(' ', '|')})["'\`]`, 'gi'))]
      .filter(([, name]) => name !== 'field')
      .map(([, name]) => ['a text', name!] as [string, string]),
    ...[...source.matchAll(/\s(font-\w+|fill|stroke|color)=\\?["']([^"']*)/g)].map(([, name, value]) => [name!, value!] as [string, string]),
    // A colour in any other text, which is no number of a sign and no place that a link or the address names.
    ...[...source.matchAll(/(?<!\b(?:href|hash)\s*={1,3}\s*\\?)["'`:\s]#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b/gi)].map(
      ([, hex]) => ['a text', `#${hex}`] as [string, string],
    ),
  ]
}

/** What a file states of what only the standard has, each with the file. */
const stated = (file: string, source: string) =>
  declarations(file, source)
    .filter(([name, value]) => states(name, value))
    .map(([name, value]) => `${file} ${name}: ${value}`)

/** A line of a script that touches a style: the word as an attribute, a property, an element or a name in a call, and `cssText`. */
const TOUCHES = /\.style\b|(?<![\w-])style\s*[=:]|<style\b|["'`]style["'`]|[{,]\s*style\s*[,}]|cssText/i
/**
 * Every such line of the page. Each sets what the page has measured or counted: a place, or a width in per cent. A colour,
 * a size or a space is not set by a script: give the element a class that a style file describes.
 */
const SET_BY_SCRIPT = [
  "draw.js for (const i of document.querySelectorAll('i[data-w]')) i.style.width = i.dataset.w + '%'",
  "draw.js for (const i of document.querySelectorAll('b[data-c]')) i.style.left = i.dataset.c + '%'",
  "report.js p.style.left = Math.max(12, Math.min(m.left - 20, innerWidth - p.offsetWidth - 12)) + 'px'",
  "report.js p.style.top = Math.max(12, Math.min(m.bottom + 10 <= end ? m.bottom + 10 : m.top - high - 10, end)) + 'px'",
]

test('only the standard states a colour, a face, a size or a weight of text, or a space or a corner in px: the other styles take them by name, and a script touches a style only at the places listed here', () => {
  const folder = join(import.meta.dirname, '..', 'src', 'page')
  const unmet = [...SET_BY_SCRIPT]
  const found = ['style', 'script'].flatMap((kind) =>
    readdirSync(join(folder, kind))
      .filter((file) => /\.(css|js)$/.test(file) && file !== 'standard.css')
      .flatMap((file) => {
        const source = readFileSync(join(folder, kind, file), 'utf8')
        const touched = (kind === 'script' ? source.split('\n') : []).flatMap((line, at) => {
          if (!TOUCHES.test(line)) return []
          const listed = unmet.indexOf(`${file} ${line.trim()}`)
          if (listed < 0) return [`${kind}/${file}:${at + 1} ${line.trim()}`]
          unmet.splice(listed, 1)
          return []
        })
        return [...stated(`${kind}/${file}`, source), ...touched]
      }),
  )
  assert.deepEqual(found, [], 'a value outside the standard, or a style that a script touches and SET_BY_SCRIPT does not list')
  assert.deepEqual(unmet, [], 'listed in SET_BY_SCRIPT and in no script')
  // A variable would carry a size, a weight or a face past the rule, under a name of the standard or a new one.
  for (const set of ['--body: 1.125rem', '--heavy: 800', '--f: Verdana'])
    assert.deepEqual(stated('style/report.css', `.whole.report { ${set}; }`), [`style/report.css ${set}`])
})

test('"Show n more" begins where the names of the rows above it begin: after the dot of a Project, and at the edge where the rows have none', async () => {
  /** A length of the style, also one that is a sum. */
  const px = (selector: string, name: string) =>
    [...new RegExp(`(?:^|;)${name}:(?:calc\\()?(-?\\d+px(?: \\+ \\d+px)*)\\)?(?:;|$)`).exec(declared(selector))![1]!.matchAll(/-?\d+/g)].reduce(
      (sum, [one]) => sum + Number(one),
      0,
    )
  // The ground of the button reaches beyond its words, which begin at the edge of the column or `--in` after it.
  const [, back, pad] =
    /(?:^|;)margin-left:calc\(var\(--in\) - (\d+)px - 1px\);padding:6px (\d+)px/.exec(declared('[data-more]')) ??
    assert.fail('the button begins at no place of its own')
  assert.equal(back, pad, 'the room of the button, beside its line of 1 px')
  assert.equal(declared('.gap>[data-older]'), declared('[data-more]').split(';').slice(-2).join(';'))
  assert.match(declared('.gap'), /(?:^|;)--in:0px/)
  const dot = px('.dot', 'width')
  // A task has the gap of its row after the dot, where the dot has no room of its own.
  assert.equal(declared('.it>.dot'), 'margin:0')
  assert.equal(px('.card+.gap', '--in'), dot + px('#view .g .card', 'gap'))
  const tasksMany = await page(lists(Array.from({ length: 9 }, (_, n) => item(`T${n}`))))
  const more = (k: string) => `<p class="gap"><button data-more="${k}">Show`
  const list = tasksMany('#tasks')
  assert.ok(list.includes(`</a>${more('todo')}`), list)
  // A topic has no dot.
  const topics = Array.from({ length: 7 }, (_, n) => ({ ...learning().topics[0]!, topic: `t${n}`, title: `Topic ${n}`, answers: [] }))
  const research = (await page({ ...scheduled(), learning: { ...learning(), topics } }))('#research')
  assert.match(research, new RegExp(`<a class="it an one"[^>]*><span>(?:(?!<i ).)*</a></section>${more('topics shop')}`))
})

test('a row has no line, a ground under the pointer and when it is chosen, and no sign but the dot of its Project; a pane has no border and no ground', async () => {
  const at = await page(projects())
  let seen = 0
  for (const width of [820, 1280])
    for (const hash of ['', '#tasks', '#research', topicAt('shop', 'topic-shop')]) {
      at.turn(false, width)
      for (const { tag, held } of rowsOf(at(hash))) {
        seen++
        assert.doesNotMatch(held, /<svg/, `${hash} ${tag}`)
        assert.equal(occurrences('<i class="dot', held), dots(held).length, `${hash} ${tag}`)
      }
    }
  assert.ok(seen > 20, `${seen} rows`)
  for (const row of ['.it', '.it+.it', '.q', '.card', '.li', '.work', 'th', 'td', 'summary', '.steps>li', '.pane', '.g', '.step', '.empty'])
    assert.doesNotMatch(declared(row), /border(-(top|bottom|left|right|width|color))?:(?!0)|background:(?!none)|box-shadow/, row)
  for (const row of ['.it', '.q', '.card']) assert.match(declared(`${row}:hover`), /background:var\(--on\)/, row)
  assert.match(declared("[aria-current='true']".replaceAll("'", '')), /background:var\(--on\)/)
  // "Show more" and the round buttons are quiet until the pointer is on them.
  for (const quiet of ['.round', '[data-more]']) assert.match(declared(quiet), /border-color:#0000;background:none/, quiet)
  // The words of every state and page are read on each ground they stand on, in both schemes.
  const light = (hex: string) =>
    [1, 3, 5]
      .map((at) => parseInt((hex.length === 4 ? hex.replace(/\w/g, '$&$&') : hex).slice(at, at + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0)
  for (const [, set] of STYLE.matchAll(/\{color-scheme:(?:light|dark);([^}]*)\}/g)) {
    const colors = new Map(set!.split(';').map((one) => one.split(':') as [string, string]))
    for (const ink of ['--ink', '--dim', '--clay', '--blue'])
      for (const ground of ['--bg', '--on', '--side', '--card']) {
        const [a, b] = [light(colors.get(ink)!), light(colors.get(ground)!)]
        assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, `${ink} on ${ground}: ${colors.get(ink)} on ${colors.get(ground)}`)
      }
  }
})

test('a press on a Project shows only what is of it on Home, Tasks and Research, over a read and from page to page, and a second press shows all; each has its colour and its name', async () => {
  const at = await page(projects())
  const head = () =>
    [...at.byId('pj').innerHTML.matchAll(/<button data-project="([^"]*)" aria-pressed="(\w+)"><i class="dot (p\d)"><\/i>([^<]*)<\/button>/g)].map(
      ([, key, on, colour, name]) => [plain(key!), on, colour, plain(name!)],
    )
  /** The Projects whose things a page shows. */
  const shows = (hash: string) => ['Bakery', 'library', 'shop'].filter((name) => new RegExp(`(plan|Task|Answer) of ${name}|${name}</h2>`).test(at(hash)))
  for (const width of [820, 1280]) {
    at.turn(false, width)
    assert.deepEqual(head(), [
      ['Bakery', 'false', 'p1', 'Bakery'],
      ['library', 'false', 'p2', 'library'],
      ['shop', 'false', 'p3', 'shop'],
    ])
    for (const hash of ['', '#tasks', '#research']) assert.deepEqual(shows(hash), ['Bakery', 'library', 'shop'], hash)
    at.press({ project: 'library' })
    for (const hash of ['', '#tasks', '#research', '']) assert.deepEqual(shows(hash), ['library'], hash)
    at('')
    assert.deepEqual(
      head().map(([, on]) => on),
      ['false', 'true', 'false'],
    )
    assert.match(at(''), /<h1>1 thing for you/)
    at.press({ now: '1' })
    await at.settle()
    for (const hash of ['', '#tasks', '#research']) assert.deepEqual(shows(hash), ['library'], hash)
    // The colour is the one of the name, whatever is shown.
    assert.deepEqual(dots(at('#tasks')), [['library', 'p2']])
    at.press({ project: 'library' })
    for (const hash of ['', '#tasks', '#research']) assert.deepEqual(shows(hash), ['Bakery', 'library', 'shop'], hash)
    const each = [
      ['Bakery', 'p1'],
      ['library', 'p2'],
      ['shop', 'p3'],
    ]
    assert.deepEqual(dots(at('#tasks')).sort(), each)
    // On Home each has a question.
    const list = at('').split('<div class="beside"')[0]!
    assert.deepEqual(dots(list).sort(), each)
  }
  at('#project-shop')
  assert.equal(at.location.hash, '#tasks')
  for (const hash of ['#tasks', '#research', '']) assert.deepEqual(shows(hash), ['shop'], hash)
  // One that is gone at a read is not chosen when it comes back; a read that does not know the lists says of none that it is gone.
  const shown = made()
  const holds = (project: string, unknown?: string) =>
    made((answer) => {
      quiet(answer)
      answer.todo = { ...answer.todo, items: unknown ? [] : [{ project, list: listed([item(`Task of ${project}`)]) }], unknown }
    })
  Object.assign(shown, holds('garden'))
  const gone = await page(shown)
  const read = async (next: object) => {
    Object.assign(shown, next)
    gone.press({ now: '1' })
    await gone.settle()
    return /data-project="garden" aria-pressed="(\w+)"/.exec(gone.byId('pj').innerHTML)?.[1]
  }
  gone.press({ project: 'garden' })
  await read(holds('garden', 'the lists could not be found'))
  assert.equal(await read(holds('garden')), 'true')
  assert.equal(await read(holds('orchard')), undefined)
  assert.equal(await read(holds('garden')), 'false')
  // The palette has eight colours, all different, and begins again after them.
  const many = await page(
    made((answer) => {
      quiet(answer)
      answer.todo.items = Array.from({ length: 10 }, (_, n) => ({ project: `project ${n}`, list: listed([item(`t${n}`)]) }))
    }),
  )
  assert.deepEqual(
    [...many.byId('pj').innerHTML.matchAll(/class="dot (p\d)"><\/i>project \d</g)].map(([, colour]) => colour),
    ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p1', 'p2'],
  )
  for (const [, set] of STYLE.matchAll(/\{color-scheme:(?:light|dark);([^}]*)\}/g))
    assert.equal(new Set([...set!.matchAll(/--p[1-8]:(#\w+)/g)].map(([, colour]) => colour)).size, 8)
  for (let n = 1; n < 9; n++) assert.ok(STYLE.includes(`.p${n}{background:var(--p${n})}`))
})

test('a row begins with the first whole sentence of its title or question, and what its two lines do not hold ends at a word with one "…", also in a fold that opens and among the tasks that are found', async () => {
  const cases: [string, string][] = [
    // Markdown.
    ['Show `names` in **bold** and *slanted*, as [the page](https://example.com/a) says', 'Show names in bold and slanted, as the page says'],
    ['## Count 2 * 3 * 4 in `__init__`', 'Count 2 * 3 * 4 in __init__'],
    // The address of a pull request.
    ['Read https://github.com/example/shop/pull/12 again', 'Read PR 12 again'],
    // A question to merge.
    ['May PR 21 be merged?', 'May PR 21 be merged?'],
    ['May PR 22 and PR 24 be merged? Both are ready.', 'May PR 22 and PR 24 be merged?'],
    ['May PR 32, 33 and 34 be merged?', 'May PR 32, 33 and 34 be merged?'],
    ['May https://github.com/example/shop/pull/45 be merged?', 'May PR 45 be merged?'],
    // A sign-in.
    ['Sign in to Muse 1 again? It was signed out.', 'Sign in to Muse 1 again?'],
    // The mark of a commit.
    ['feat(ui): show the age', 'Show the age'],
    ['fix!: keep the order', 'Keep the order'],
    // The first sentence.
    ['Dust the shelf. Then count the books.', 'Dust the shelf'],
    ['Is v2.1 good, e.g. For the shop? Say so.', 'Is v2.1 good, e.g. For the shop?'],
    // It is whole, whatever its length and its marks.
    [
      'Sort the shelf: by the name of the author (the last one), and by the year. Soon.',
      'Sort the shelf: by the name of the author (the last one), and by the year',
    ],
    ['Dashboard: a read keeps the place of each column', 'Dashboard: a read keeps the place of each column'],
    ['x'.repeat(60), `X${'x'.repeat(59)}`],
    // Nothing is left: as it is written, also of two that are the same.
    ['fix: .', 'fix: .'],
    ['.', '.'],
    ['.', '.'],
  ]
  const view = lists(cases.map(([title], n) => item(`t${n}`, { title })))
  const alone = view.tasks.at(-1)!
  const running = cases.map(([title], n) => ({ ...view.running[0]!, id: ref(n + 1), title }))
  const at = await page({ ...view, running, tasks: [...view.tasks.slice(0, -1), ...running.map(({ id, title }) => ({ ...alone, id, title, runs: [id] }))] })
  /** The names in the rows of a part of a page. */
  const names = (html: string) => [...html.matchAll(/<span data-fit="" class="t">([^<]*)<\/span>/g)].map(([, name]) => plain(name!))
  const group = (k: string) => at('#tasks').split(`id="col-${k}"`)[1]!.split('</details>')[0]!
  for (const phone of [false, true]) {
    at.turn(phone)
    for (const k of ['running', 'todo']) at.press({ more: k })
    // A task, one of a list or a running Work of none, has its whole title, which begins with that sentence; only the mark of a commit stands there too.
    for (const k of ['running', 'todo']) {
      assert.equal(names(group(k)).length, cases.length)
      for (const [n, name] of names(group(k)).entries()) {
        const [title, first] = cases[n]!
        if (!/^(fix|feat)|https:/.test(title)) assert.ok(name.startsWith(first), `${name}: ${first}`)
      }
    }
    // The questions of Home.
    const asked = await page(
      asking({
        project: 'shop',
        text: cases
          .filter(([title]) => /^[A-Z].*\?/.test(title))
          .map(([title]) => `- 2026-01-15 07:00 UTC: ${title}`)
          .join('\n'),
      }),
    )
    asked.turn(phone)
    assert.deepEqual(names(asked('')), [
      'May PR 21 be merged?',
      'May PR 22 and PR 24 be merged?',
      'May PR 32, 33 and 34 be merged?',
      'May PR 45 be merged?',
      'Sign in to Muse 1 again?',
      'Is v2.1 good, e.g. For the shop?',
    ])
  }
  // Two lines hold 30 letters here: a text loses whole words, also one that ended in "…", and what a fold hides is cut once it is open.
  const long = () => ({
    textContent: 'May the nightly export run on the second machine too…',
    get scrollHeight() {
      return this.textContent.length > 30 ? 66 : 44
    },
    clientHeight: 44,
  })
  for (const act of [
    () => at('#tasks'),
    () => at.emit('toggle', { open: true, dataset: { note: 'group done' } }),
    () => at.emit('input', { id: 'find', value: 'may', dataset: {} }),
  ]) {
    const row = long()
    at.found.set('span[data-fit]', [row])
    act()
    assert.equal(row.textContent, 'May the nightly export run on…')
  }
  for (const part of ['display:-webkit-box', '-webkit-line-clamp:2', 'overflow:hidden']) assert.ok(declared(':is(.it,.card) .t').includes(part), part)
})

test('the whole title of a thing stands in the title of its row and is the heading where it is opened, said once', async () => {
  const long = 'Sort the shelf: by the name of the author, by the year and then by the colour'
  const question = 'Shall the shelf be sorted: by the name of the author, by the year or by the colour?'
  const running = 'feat(shop): paint the shelf: first the boards, then the sides and at the end the back of it. Then wait.'
  const heading = (html: string) => text(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(html)![1]!)
  const view = made((answer) => {
    quiet(answer)
    answer.todo.items = [
      {
        project: 'shop',
        list: listed([item('t', { title: long }), item('short', { title: 'sweep the floor.' }), item('marked', { title: '**Sweep** the `back` room' })]),
      },
    ]
    answer.operator.asked.items = [{ project: 'shop', text: `- 2026-01-15 08:00 UTC: ${question} Recommend: by the year.`, omitted: 0 }]
  })
  const run = { ...made().running[0]!, title: running }
  const alone = made().tasks.at(-1)!
  const at = await page({ ...view, running: [run], tasks: [...view.tasks, { ...alone, title: running }] })
  for (const width of [820, 1280]) {
    at.turn(false, width)
    const [asks] = rowsOf(at('')).filter(({ tag }) => tag.includes('data-wait'))
    assert.ok(asks!.tag.includes(` title="${question}"`), asks!.tag)
    assert.match(text(asks!.held), /^Shall the shelf be sorted: by the name of the author, by the year or by the colour\?( |$)/)
    const sheet = at.press({ wait: waiting(at(''))[0]!.wait as string })
    // The whole of it is the heading, in the dialog and beside the list.
    const here = (dialog = at.dialog().innerHTML) => (width === 820 ? dialog : paneOf(at.byId('view').innerHTML))
    assert.equal(heading(here(sheet)), question)
    assert.equal(occurrences(question, text(here(sheet))), 1, text(here(sheet)))
    at.dialog().close()
    // The row of a task has it whole, and that of a running Work of none.
    const cards = [...at('#tasks').matchAll(/<a class="card"([^>]*)>([\s\S]*?)<\/a>/g)].map(([, link, held]) => [
      / title="([^"]*)"/.exec(link!)![1],
      text(held!),
    ])
    assert.deepEqual(cards.slice(0, 2), [
      [running, `${running.slice(0, -1)} Running`],
      [long, long],
    ])
    at.go('#tasks?task=shop/t')
    await at.settle()
    const opened = width === 820 ? at.dialog().innerHTML : paneOf(at.byId('view').innerHTML)
    assert.ok(text(opened).startsWith(`shop ${long} To do Nothing is linked. The Works are not known`), opened)
    assert.equal(occurrences(long, text(opened)), 1)
    at.dialog().close()
    // A name that has all the words of its title, without the marks around them, is the title.
    for (const [id, name] of [
      ['short', 'Sweep the floor'],
      ['marked', 'Sweep the `back` room'],
    ] as const) {
      at.go(`#tasks?task=shop/${id}`)
      await at.settle()
      const whole = text(width === 820 ? at.dialog().innerHTML : paneOf(at.byId('view').innerHTML))
      assert.ok(whole.startsWith(`shop ${name.replaceAll('`', '')} To do Nothing is linked. `), whole)
      assert.ok(whole.includes(` Nothing is linked. The Works are not known`), whole)
      assert.equal([...whole.matchAll(/sweep the/gi)].length, 1, whole)
      at.dialog().close()
    }
  }
})

test('the ID of a Work in the text of a question or a task reads "a Work", and stays in a path and a command', async () => {
  const id = 'w-0123456789abcdef'
  const said = `the Work ${id} and \`${id}\` ended, see /tmp/${id}/log in /tmp/${id} and \`system work show --work ${id}\``
  const reads = `a Work and a Work ended, see /tmp/${id}/log in /tmp/${id} and system work show --work ${id}`
  const at = await page(
    made((answer) => {
      quiet(answer)
      answer.todo.items = [{ project: 'shop', list: listed([item('t', { title: `Look at ${id} once`, because: `${id} runs; mend what ${id} left` })]) }]
      answer.operator.asked.items = [
        { project: 'shop', text: `- 2026-01-15 08:00 UTC: Shall ${id} be repaired? Recommend: yes, ${said}.\n\n  More of it: ${said}.`, omitted: 0 },
      ]
    }),
    { whole: async () => ({ body: { text: `Of the answer ${said}.` } }) },
  )
  const [row] = waiting(at(''))
  assert.equal(row!.lines[0], 'Shall a Work be repaired?')
  const sheet = text(at.press({ wait: row!.wait as string }))
  assert.match(sheet, /^Shall a Work be repaired\?/)
  assert.equal(occurrences(`More of it: ${reads}`, sheet), 1, sheet)
  assert.equal(occurrences(reads, sheet), 2, sheet)
  assert.equal(occurrences(id, sheet), 6)
  at.dialog().close()
  assert.ok(!at('#tasks').includes(id))
  at.go('#tasks?task=shop/t')
  await at.settle()
  const task = text(at.dialog().innerHTML)
  assert.match(task, /^shop Look at a Work once To do 1 Work runs\. Mend what a Work left\. /)
  assert.ok(!task.includes(id), task)
  at.dialog().close()
  at('#research')
  at.press({ answer: 'w-0000000000000005' })
  await at.settle()
  assert.equal(text(at.byId('whole').innerHTML), `Of the answer ${reads} .`)
})

test('a press of the pointer takes the ring of focus away, and a key that moves the focus or presses brings it back; a column has a quiet line, and only after Tab', async () => {
  const at = await page(projects())
  assert.equal(at.root.has('ptr'), false)
  at.emit('pointerdown', {})
  assert.equal(at.root.has('ptr'), true)
  at.emit('keydown', {}, { key: 'Tab' })
  assert.equal(at.root.has('ptr'), false)
  assert.match(declared(':focus-visible'), /outline:2px solid/)
  assert.match(declared('html.ptr :focus-visible'), /outline:none/)
  // That of a fold stands as far from its words as that of a row, and as round; what the fold holds begins apart from its line.
  assert.match(declared('.it'), /margin:0 -12px;padding:6px 12px;.*border-radius:10px/)
  assert.match(declared(':is(#view,#dlg) summary'), /margin-inline:-12px;padding-inline:12px;border-radius:10px/)
  assert.match(declared(':is(#view,#dlg) [open]>summary'), /margin-bottom:8px/)
  // A column takes the focus from a press in it, and keeps it with a key that scrolls it.
  assert.equal(at.root.has('tab'), true)
  for (const [event, quiet, tagName] of [
    ...['Shift', 'Control', 'Alt', 'Meta', 'PrintScreen', 'ArrowDown', 'a'].map((key) => [{ key }, true] as const),
    ...['Tab', 'Enter', ' '].flatMap((key) => ['altKey', 'ctrlKey', 'metaKey'].map((held) => [{ key, [held]: true }, true] as const)),
    // In a field they write.
    [{ key: ' ' }, true, 'INPUT'],
    [{ key: 'Enter' }, true, 'TEXTAREA'],
    [{ key: ' ' }, false],
    [{ key: 'Enter' }, false],
  ] as [object, boolean, string?][]) {
    at.emit('pointerdown', {})
    at.emit('keydown', { tagName }, event)
    assert.deepEqual([at.root.has('ptr'), at.root.has('tab')], [quiet, false], JSON.stringify([event, tagName]))
  }
  at.emit('keydown', {}, { key: 'Tab', shiftKey: true })
  at.emit('keydown', {}, { key: 'ArrowDown' })
  assert.equal(at.root.has('tab'), true)
  assert.match(declared('.lane:focus-visible'), /outline:1px solid var\(--mid\);outline-offset:-1px/)
  assert.match(declared('html:not(.tab) .lane:focus-visible'), /outline:none/)
  assert.match(declared('.lane'), /scrollbar-width:thin;scrollbar-color:var\(--mid\) #0000/)
  // The line is seen against the ground of the page, in both colour schemes.
  const light = (hex: string) =>
    [1, 3, 5]
      .map((n) => Number.parseInt(hex.slice(n, n + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, n) => sum + c * [0.2126, 0.7152, 0.0722][n]!, 0.05)
  const schemes = [...STYLE.matchAll(/\{color-scheme:(?:light|dark);([^}]*)\}/g)].map(([, set]) =>
    ['bg', 'mid'].map((name) => light(new RegExp(`--${name}:(#\\w{6})`).exec(set!)![1]!)).sort((a, b) => b - a),
  )
  assert.equal(schemes.length, 2)
  for (const [more, less] of schemes) assert.ok(more! / less! >= 3, String(more! / less!))
})

/* Home with what waits, what runs, what is to check, and what was chosen beside them. */

/** Follow the link, or press the button, of this ID in what is seen of Home, as a browser does. */
const pressRow = (at: Awaited<ReturnType<typeof page>>, id: string) => {
  const html = at.byId('view').innerHTML
  const [, kind, tag] = [...html.matchAll(/<(a|button) ([^>]*)>/g)].find(([, , tag]) => tag!.includes(`id="${id}"`)) ?? assert.fail(`no row ${id}`)
  const dataset = Object.fromEntries([...tag!.matchAll(/ data-(\w+)="([^"]*)"/g)].map(([, name, value]) => [name, plain(value!)]))
  const href = / href="([^"]*)"/.exec(tag!)?.[1]
  at.emit('click', {
    closest: (selector: string) =>
      selector === kind ? { id: plain(id), tagName: kind.toUpperCase(), dataset, getAttribute: () => (href === undefined ? null : plain(href)) } : null,
  })
  if (href !== undefined) at.go(plain(href))
}
/** The IDs of the rows of Home that are marked as what stands beside them. */
const marked = (at: Awaited<ReturnType<typeof page>>) =>
  [...at.byId('view').innerHTML.matchAll(/<(?:a|button) ([^>]*)aria-current="true"/g)].map(([, tag]) => / ?id="([^"]*)"/.exec(tag!)![1]!)
/** A Home with something in each group. */
const busy = (change: (answer: any) => void = () => {}, more: Partial<Answers> = {}) =>
  made(
    (answer) => {
      answer.operator.asked.items = [
        {
          project: 'shop',
          text: '- 2026-01-15 07:00 UTC: Raise the limit of the export <b>now</b>? Recommend: yes, by half.\n\n  It was measured twice.\n- 2026-01-15 06:00 UTC: Merge PR 41? Recommend: yes.',
          omitted: 0,
        },
      ]
      answer.operator.signedOut.items = [{ account: 'codex/2', since: '2026-01-15T03:00:00.000Z' }]
      answer.todo.items = [
        { project: 'shop', list: listed([item('a', { state: 'in progress', because: 'nothing further is linked' })]) },
        { project: 'garden', unknown: 'TODO.yml is not YAML' },
      ]
      answer.pullRequests.items[0].open.items = [pullOf(41), pullOf(42)]
      change(answer)
    },
    { workers: { result: { workers: [account('claude-code/1', 'headroom', usual(9, 38)), account('codex/2', 'signed-out')] } as any }, ...more },
  )

test('Home has the questions and the sign-ins that wait, what was chosen and the quota with the release, in this order in each layout, and no running Work, failure, pull request or merged change', async () => {
  const at = await page(
    busy((answer) => {
      // A Work that failed, and one that published a change that is merged.
      answer.ended.latest.items = [
        { id: ref(8), title: 'Paint it red', project: 'shop', workflow: 'development', status: 'failed', endedAt: AT, reason: 'made up' },
        { id: ref(9), title: 'Paint it blue', project: 'shop', workflow: 'development', status: 'succeeded', endedAt: AT, pullRequest: pullUrl(9) },
      ]
    }),
  )
  await at.settle()
  /** The rows of a column: the name of each and its facts. */
  const rows = (html: string) =>
    [...html.matchAll(/<(a|button) class="(?:it|q|q two)"[\s\S]*?<\/\1>/g)].map(([row]) => [
      plain(/<span (?:data-fit="" )?class="t">([^<]*)</.exec(row)![1]!),
      ...[...row.matchAll(/<span class="st[^"]*">([^<]*)</g)].map(([, one]) => one),
    ])
  for (const width of [402, 820, 821, 1320]) {
    at.turn(width === 402, width)
    const html = at.byId('view').innerHTML
    assert.match(html, /^<h1>3 things for you<\/h1>/, `${width}`)
    // What was chosen stands between the list and the quota, and only in the wide layout. "Hide emails" is the last.
    const order = [...html.matchAll(/class="lane( pane)?" id="(lane-\w+)/g)].map(([, pane, id]) => (pane ? 'pane' : id))
    assert.deepEqual(order, width > 820 ? ['lane-list', 'pane', 'lane-system'] : ['lane-list', 'lane-system'], `${width}`)
    assert.match(html, /<button data-hide="1"[^>]*>Hide emails<\/button><\/p>(<\/div>)+$/)
    const [list, system] = [html.split('id="lane-list"')[1]!.split('<div class="')[0]!, html.split('id="lane-system"')[1]!]
    assert.deepEqual(rows(list), [
      ['Raise the limit of the export <b>now</b>?', '2 h ago'],
      ['Merge PR 41?', '3 h ago'],
      ['Sign in Codex 2', '6 h ago'],
    ])
    assert.deepEqual(rows(system), [['Claude 1', '9%', '38%'], ['Codex 2']])
    assert.equal(text(`<i ${system}`), 'Accounts Release aaaaaaa Claude Claude 1 5 hours 9% 11:00 Week 38% Sun 02:00 Codex Codex 2 Signed out Hide emails')
    assert.doesNotMatch(text(html), /The export command writes CSV|Paint it|Pull 42|PR 42|To check|Running(?! Nothing)|[Ff]ailed|Stalled|Done in/)
  }
  // Home and Refresh ask for the view alone.
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual([at.asked, at.viewed().filter((url) => !url.startsWith('view.json'))], [[], []])

  const calm = await page(
    made(
      (answer) => {
        quiet(answer)
        answer.running.items = []
        answer.todo.items = []
      },
      { ...noAccounts, host: { result: { ...hostStatus(), schedules: [] } }, works: { result: { works: [] } } },
    ),
  )
  for (const wide of [false, true]) {
    calm.turn(false, wide ? 1320 : 800)
    assert.equal(text(calm.byId('view').innerHTML), 'Nothing waits for you Accounts Release aaaaaaa No account is ready.')
  }
  assert.equal(paneOf(calm.byId('view').innerHTML).replace(/(<\/div>)+$/, ''), '')
})

test('in the wide layout the first that waits stands beside the list, and a press puts another there, marks its row and stays over a read; a question is the question, what is recommended, then the rest', async () => {
  const shown = busy()
  const at = await page(shown)
  at.turn(false, 1320)
  const pane = () => text(paneOf(at.byId('view').innerHTML))
  const ids = [...at.byId('view').innerHTML.matchAll(/<button class="it" id="([^"]*)" data-(?:wait|sign)=/g)].map(([, id]) => id!)
  const [limit, merge, sign] = ids as [string, string, string]
  const asked = /^shop Raise the limit of the export <b>now<\/b>\? Asked 2 h ago Recommended: yes, by half\. It was measured twice\. /
  assert.match(pane(), asked)
  assert.deepEqual(marked(at), [limit])
  for (const [id, says] of [
    [merge, /^shop Merge PR 41 \? Asked 3 h ago Recommended: yes\. .*Pull 41 example\/shop PR 41 You answer in your chat/],
    [sign, /^Sign in Codex 2 Signed out, seen 6 h ago codex\/2 .*Running Nothing is running/],
    [limit, asked],
  ] as const) {
    pressRow(at, id)
    await at.settle()
    for (const when of ['pressed', 'read again']) {
      assert.match(pane(), says, `${id} ${when}`)
      assert.deepEqual(marked(at), [id], `${id} ${when}`)
      assert.equal(at.dialog().open, false, `${id} ${when}`)
      at.press({ now: '1' })
      await at.settle()
    }
  }
  // Text is text there too.
  pressRow(at, limit)
  assert.ok(!paneOf(at.byId('view').innerHTML).includes('<b>now'))
  // What no longer waits leaves its place to the first that does.
  pressRow(at, sign)
  Object.assign(
    shown,
    busy((answer) => (answer.operator.signedOut.items = []), noAccounts),
  )
  at.press({ now: '1' })
  await at.settle()
  assert.match(pane(), asked)
  assert.deepEqual(marked(at), [limit])
})

test('the task beside the list of Tasks stays while Home is looked at, is read once, also where its answer comes meanwhile, and stands on Tasks alone', async () => {
  // An answer to a read comes when it is let: also after its page was left.
  const held: (() => void)[] = []
  const work = shownWork(2, [['implement', 'running', [['running', 'codex/1']]]], (one) => (one.status = 'running'), 'The other')
  const shown = lists([item('First'), item('Busy', { state: 'in progress', works: [oneWork(2, 'running')] })], {}, (answer) => {
    answer.operator.asked.items = [{ project: 'shop', text: '- 2026-01-15 07:00 UTC: Raise the limit?', omitted: 0 }]
  })
  const at = await page(shown, {
    item: async () => {
      await new Promise<void>((resolve) => held.push(resolve))
      return { status: 200, body: { works: [work] } }
    },
  })
  at.turn(false, 1320)
  const ofTask = `project=shop&item=Busy&works=${ref(2)}`
  const pane = () => text(paneOf(at.byId('view').innerHTML))
  const come = async () => {
    for (const answer of held.splice(0)) answer()
    await at.settle()
  }
  const onTasks = (read: boolean) => {
    assert.match(pane(), /^shop Busy In progress /)
    assert.match(pane(), read ? /How it went .*Writing .*Codex 1/ : /Reading the Works…/)
    assert.deepEqual(current(at.byId('view').innerHTML), ['Busy Running'])
  }
  const onHome = () => {
    assert.match(pane(), /^shop Raise the limit\?/)
    assert.doesNotMatch(at.byId('view').innerHTML, /Busy|The other/)
  }
  at.go('#tasks')
  await at.settle()
  onTasks(false)
  // The answer comes while Home is seen.
  at.go('#home')
  await come()
  onHome()
  for (let turn = 0; turn < 2; turn++) {
    // By the address of the page, then by its own.
    at.go(turn ? '#tasks?task=shop/Busy' : '#tasks')
    await at.settle()
    onTasks(true)
    at.press({ now: '1' })
    await at.settle()
    onTasks(true)
    at.go('#home')
    await at.settle()
    onHome()
  }
  assert.deepEqual(at.asked, [ofTask])
  at.go('#tasks')
  at.press({ older: 'again' })
  await come()
  assert.deepEqual(at.asked, [ofTask, ofTask])
  onTasks(true)
  // On a phone nothing stands beside the list, so no row of it is marked.
  at.turn(true)
  at.go('#tasks')
  assert.deepEqual(current(at.byId('view').innerHTML), [])
})

test('on a phone a press on a question or a sign-in opens the dialog, and nothing stands beside the list', async () => {
  const at = await page(busy())
  at.turn(true, 402)
  const [limit, , sign] = [...at.byId('view').innerHTML.matchAll(/<button class="it" id="([^"]*)" data-(?:wait|sign)=/g)].map(([, id]) => id!)
  for (const [id, says] of [
    [limit, /^Raise the limit of the export <b>now<\/b>\? shop, asked 2 h ago I recommend: yes/],
    [sign, /^Codex 2 codex\/2 /],
  ] as const) {
    pressRow(at, id!)
    await at.settle()
    assert.equal(at.dialog().open, true, id)
    assert.match(text(at.dialog().innerHTML), says)
    assert.doesNotMatch(at.byId('view').innerHTML, /lane pane|aria-current/)
    at.dialog().close()
    assert.deepEqual([at.dialog().open, at.location.hash.replace('#home', '')], [false, ''], id)
  }
})

test('the page has four pages, each at its address; #system, #health and an old address of a part open Home, #changelog stays and shows Home, also at the start, and going back leaves it', async () => {
  const shown = busy()
  const home = [402, 1320].map(async (width) => {
    const at = await page(shown)
    at.turn(width === 402, width)
    return at('#home')
  })
  /** Where the page is: its address, its page in the rail, and whether a dialog is open. */
  const where = (at: Awaited<ReturnType<typeof page>>) => {
    const [, page] = /<a href="#(\w+)" aria-current="page"/.exec(at.nav())!
    return [at.location.hash, page, at.dialog().open]
  }
  for (const width of [402, 1320])
    for (const [old, to] of [
      ['#system', '#home'],
      ['#health', '#home'],
      ['#accounts', '#home'],
      ['#changelog', '#changelog'],
      ['#home?part=failed', '#home?part=failed'],
      ['#system?part=pulls', '#home?part=pulls'],
    ] as const) {
      // By a link from another page, and back to it.
      const at = await page(shown)
      at.turn(width === 402, width)
      at.go('#tasks')
      at.go(old)
      await at.settle()
      assert.deepEqual(where(at), [to, 'home', false], `${old} at ${width}`)
      assert.equal(at.byId('view').innerHTML, await home[width === 402 ? 0 : 1], `${old} at ${width}`)
      at.history.back()
      assert.deepEqual(where(at), ['#tasks', 'tasks', false], `back from ${old} at ${width}`)
      // At the start, which is a reload too.
      const first = await page(shown, { hash: old })
      first.turn(width === 402, width)
      await first.settle()
      assert.deepEqual(where(first), [to, 'home', false], `${old} at the start at ${width}`)
    }
  const at = await page(shown)
  // Each with its heading: that of Home says what waits.
  const headings = { Home: '3 things for you', Research: 'Research', Tasks: 'Tasks', Operations: 'Operations' }
  const pages = Object.keys(headings)
  for (const bar of ['nav', 'tabs'])
    assert.deepEqual(
      [...at.byId(bar).innerHTML.matchAll(/<\/svg>(?:<span[^>]*>)?([^<]+)/g)].map(([, name]) => name),
      pages,
      bar,
    )
  for (const [name, heading] of Object.entries(headings)) {
    at(`#${name.toLowerCase()}`)
    assert.deepEqual(where(at).slice(0, 2), [`#${name.toLowerCase()}`, name.toLowerCase()])
    assert.equal(/<h1>([^<]*)<\/h1>/.exec(at.byId('view').innerHTML)![1], heading)
  }
})

test('a running Work that no task holds is on Tasks and not on Home, and no row of Home says what another says', async () => {
  const at = await page(busy((answer) => (answer.host.ready = false)))
  for (const width of [820, 1320]) {
    at.turn(false, width)
    const names = lined(at('#home')).map(([name]) => name)
    assert.deepEqual(names, [...new Set(names)])
    assert.doesNotMatch(text(at('#home')), /The export command writes CSV/)
    assert.equal(occurrences('The Host is not ready.', text(at('#home'))), 1)
    assert.equal(occurrences('The export command writes CSV', taskRows(at('#tasks')).join()), 1)
  }
})

test('a Host that is not ready or has a problem, notes that were not read and a view that is old are each said once on Home, never with "Nothing waits" where a question may be hidden; what hides none is not said', async () => {
  const none = (answer: any) => {
    quiet(answer)
    answer.running.items = []
    answer.todo.items = []
  }
  const cases: [string, object, RegExp, RegExp, RegExp?][] = [
    [
      'notes not read',
      made((answer) => (none(answer), (answer.operator.asked.omitted = 1)), noAccounts),
      /^Not known what waits/,
      /The notes of 1 more Project are not shown/,
    ],
    [
      'notes that could not be read',
      made((answer) => (none(answer), (answer.operator.asked.items = [{ project: 'shop', unknown: 'HANDOFF.md is a link' }])), noAccounts),
      /^Not known what waits/,
      /Something more may wait Notes of shop: HANDOFF\.md is a link/i,
    ],
    ['a Host not ready', made((answer) => (none(answer), (answer.host.ready = false)), noAccounts), /^Nothing waits for you/, /The Host is not ready\./],
    [
      'a problem of the Host',
      made((answer) => (none(answer), (answer.host.notMounted = { items: ['ui'], omitted: 0 })), noAccounts),
      /^Nothing waits for you/,
      /Not mounted: ui/,
    ],
    // The answers of research hide nothing that waits.
    ['answers not read', made(none, { ...noAccounts, research: { failed: 'no' } }), /^Nothing waits for you/, /Accounts/, /may wait|answers|not known/i],
    ['a read that failed', { ...made(none, noAccounts), error: 'the Host is gone' }, /^Not known what waits/, /System could not be read: the Host is gone/],
    ['an old view', { ...made(none, noAccounts), at: '2026-01-15T06:00:00.000Z' }, /^Not known what waits/, /This is 3 h old/],
  ]
  for (const [what, shown, title, once, never] of cases)
    for (const width of [402, 1320]) {
      const at = await page(shown)
      at.turn(width === 402, width)
      const html = at.byId('view').innerHTML
      const said = `${text(html)} ${at.byId('old').hidden ? '' : at.byId('old').textContent}`
      assert.match(said, title, what)
      assert.equal([...said.matchAll(new RegExp(once.source, `g${once.flags}`))].length, 1, `${what}: ${said}`)
      if (/Not known/.test(said)) assert.doesNotMatch(said, /Nothing waits/, what)
      if (never) assert.doesNotMatch(said, never, what)
    }
})

/** Go to a page by its link in the bar of pages. */
const byBar = (at: Awaited<ReturnType<typeof page>>, name: string) =>
  at.go(plain(new RegExp(`<a href="([^"]*)"[^>]*><svg[^>]*>(?:<path[^>]*>)+</svg><span>${name}<`).exec(at.nav())![1]!))

test('the chosen task and the open topic stand there again after another page of the bar, while they are in the list and until the page is loaded anew; on a phone the list stands there', async () => {
  const tasks = [item('First', { state: 'in progress', works: [oneWork(1)] }), item('Other')]
  const shown = { ...lists(tasks, {}, noneRuns), learning: learning(NOTE) }
  const storage = new Map<string, string>()
  const at = await page(shown, { storage })
  at.turn(false)
  const task = '#tasks?task=shop/Other'
  const topic = `${topicAt('library', 'tax')}&part=learned`
  const away = async (name: string) => {
    byBar(at, 'Home')
    await at.settle()
    byBar(at, name)
    await at.settle()
    return [
      at.location.hash,
      text(paneOf(at.byId('view').innerHTML))
        .split(' ')
        .slice(0, 2)
        .join(' '),
    ]
  }
  byBar(at, 'Tasks')
  assert.deepEqual(await away('Tasks'), ['#tasks', 'shop First'])
  at.go(task)
  assert.deepEqual(await away('Tasks'), [task, 'shop Other'])
  byBar(at, 'Research')
  assert.deepEqual(await away('Research'), ['#research', 'What is'])
  at.go(topic)
  assert.deepEqual(await away('Research'), [topic, 'Tax Report'])
  assert.deepEqual(await away('Tasks'), [task, 'shop Other'])
  // "What is new" is a choice too, and a Project that is shown alone has no task of another.
  byBar(at, 'Research')
  at.go('#research')
  assert.deepEqual(await away('Research'), ['#research', 'What is'])
  at.go('#research?questions')
  assert.deepEqual(await away('Research'), ['#research?questions', 'Questions Being'])
  at.go(topic)
  byBar(at, 'Home')
  at.press({ project: 'shop' })
  byBar(at, 'Research')
  assert.equal(at.location.hash, '#research')
  at.press({ project: 'library' })
  byBar(at, 'Tasks')
  assert.equal(at.location.hash, '#tasks')
  at.press({ project: 'library' })
  at.go(task)
  // On a phone the link of a page leads to its list.
  for (const [open, name] of [
    [task, 'Tasks'],
    [topic, 'Research'],
  ] as const) {
    at.go(open)
    byBar(at, 'Home')
    at.turn(true)
    byBar(at, name)
    assert.deepEqual([at.location.hash, at.dialog().open], [`#${name.toLowerCase()}`, false])
    assert.match(text(at.byId('view').innerHTML), new RegExp(`^${name} `))
    at.turn(false)
  }
  // What is gone from the list leaves its place to what stands there by itself.
  at.go(task)
  at.go(topic)
  byBar(at, 'Home')
  Object.assign(shown, lists([tasks[0]!]), { learning: { ...learning(NOTE), topics: [] } })
  at.press({ now: '1' })
  await at.settle()
  byBar(at, 'Tasks')
  assert.deepEqual([at.location.hash, current(at.byId('view').innerHTML).length], ['#tasks', 1])
  byBar(at, 'Research')
  assert.equal(at.location.hash, '#research')
  assert.equal(storage.size, 0)
})

test('the answers without the operation, and the report and the insights of a topic whose file was not read, are said to be not known on its page, with why', async () => {
  const opened = async (note: string, phone: boolean, change: (view: any) => void, part = '') => {
    const { at, hash, shown } = await reported(note, 1440, change)
    at.turn(phone)
    at.go(hash + part)
    return phone ? text(shown()) : text(shown().split(/<div class="lane pane"[^>]*>/)[1]!)
  }
  const older = (view: any) => Object.assign(view, { results: [], unknown: ['research.list: unknown operation research.list'] })
  const leftOut = (one: object) => (view: any) => {
    view.learning.topics = view.learning.topics.filter((t: any) => t.topic !== 'retries')
    Object.assign(view.learning, { refused: [], more: [] }, one)
  }
  const bad = { project: 'shop', file: 'retries.yml', why: 'title is no <b>text' }
  for (const phone of [false, true]) {
    // Its number is left out, and is not told as 0.
    assert.match(await opened(NOTE, phone, older), /Questions 1 Answers Learned 3/)
    assert.match(await opened(NOTE, phone, older, '&part=answers'), /Report Answers Not known\./)
    assert.match(await opened('', phone, older), /No report yet\. .*Answers Not known\. Learned /)
    for (const [one, why] of [
      [{ refused: [bad] }, 'shop/retries.yml is left out: title is no <b>text'],
      [{ refused: [{ project: 'shop', file: 'learning', why: 'is a link' }] }, 'shop/learning is left out: is a link'],
      [{ refused: [{ project: '', file: 'projects', why: 'could not be read (EACCES)' }] }, 'projects is left out: could not be read (EACCES)'],
      [{ more: [{ project: 'shop', count: 2 }] }, '2 files of shop/learning are not read.'],
    ] as const) {
      const says = await opened('', phone, leftOut(one))
      assert.ok(says.includes(`Retries ${phone ? 'shop ' : ''}The report is not known. ${why} Questions `), says)
      assert.match(says, / Learned Not known\./)
      assert.doesNotMatch(says, /No report yet/)
    }
    // The file of another topic, or of another Project, says nothing of this one.
    for (const other of [
      { ...bad, file: 'other.yml' },
      { ...bad, project: 'library' },
    ])
      assert.match(await opened('', phone, leftOut({ refused: [other] })), /No report yet\. (?!.*Learned Not known)/)
  }
})

test('what Home put beside the list by itself stays when a read brings a newer question, and goes when it is no longer in the list', async () => {
  const view = (asked: string[], signs = true) =>
    busy((answer) => {
      answer.operator.asked.items = [{ project: 'shop', text: asked.map((one) => `- ${one} Recommend: yes.`).join('\n'), omitted: 0 }]
      if (!signs) answer.operator.signedOut.items = []
    })
  const [newer, older] = ['2026-01-15 08:30 UTC: Paint it?', '2026-01-15 07:00 UTC: Raise the limit?']
  const shown = view([older!])
  const at = await page(shown)
  at.turn(false, 1320)
  const pane = () => text(paneOf(at.byId('view').innerHTML))
  const read = async (next: object) => {
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
    assert.equal(marked(at).length, 1)
  }
  assert.match(pane(), /^shop Raise the limit\?/)
  await read(view([newer!, older!]))
  assert.match(pane(), /^shop Raise the limit\?/)
  await read(view([newer!]))
  assert.match(pane(), /^shop Paint it\?/)
  // A sign-in too.
  await read(view([]))
  assert.match(pane(), /^Sign in Codex 2 /)
  await read(view([newer!]))
  assert.match(pane(), /^Sign in Codex 2 /)
  // One with an email too, whichever way "Hide emails" stands when it is put there.
  const mail = 'desk@example.com'
  const asks = `2026-01-15 07:00 UTC: Write to ${mail}?`
  for (const first of [false, true]) {
    const shown = view([asks])
    const at = await page(shown)
    at.turn(false, 1320)
    if (first) at.press({ hide: '1' })
    Object.assign(shown, view([newer!, asks]))
    at.press({ now: '1' })
    await at.settle()
    for (const hidden of [first, !first, first]) {
      const html = at.byId('view').innerHTML
      assert.match(html, /Paint it\?/)
      assert.ok(text(paneOf(html)).startsWith(`shop Write to ${hidden ? 'hidden' : mail}?`), text(paneOf(html)))
      assert.equal(html.includes(mail), !hidden)
      at.press({ hide: '1' })
    }
  }
})

test('what an opened task keeps of an earlier read has its emails hidden as the rest, whichever way "Hide emails" stood when it was read', async () => {
  const mail = 'desk@example.com'
  const work = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => {
    one.steps[0].attempts[0].summary = `It writes to ${mail} each night.`
  })
  for (const first of [false, true]) {
    const at = await page(lists([item('a', { title: `Write to ${mail}`, works: [oneWork(1)] })], {}, noneRuns), {
      item: async () => ({ status: 200, body: { works: [work] } }),
    })
    at.turn(false, 1320)
    if (first) at.press({ hide: '1' })
    at.go('#tasks')
    await at.settle()
    for (const hidden of [first, !first, first]) {
      const html = at.byId('view').innerHTML
      const pane = text(paneOf(html))
      for (const words of ['Write to', 'It writes to']) assert.ok(pane.includes(`${words} ${hidden ? 'hidden' : mail}`), pane)
      assert.equal(html.includes(mail), !hidden)
      at.press({ hide: '1' })
    }
    assert.equal(at.asked.length, 1)
  }
})

test('in an open topic a question and an answer stand whole over two lines at most, and so does the topic in the list', async () => {
  const long = 'Which of the `shops` round the tax: once on the total, on each line, or not at all, and which of them say so on the receipt?'
  const whole = long.replaceAll('`', '')
  const topic = 'Taxes of the shops: how they round, when they do it and what they print'
  for (const note of ['', NOTE])
    for (const phone of [false, true]) {
      const { at, hash, shown } = await reported(note, 1440, (view) => {
        view.settings.turns[0].questions = [{ title: long, topic: 'retries', at: '2026-01-15T11:00:00.000Z', why: 'is <i>late' }]
        view.results = [
          { ...view.results[0], title: long },
          { ...view.results[0], id: 'w-0000000000000006', title: long, status: 'running' },
        ]
        view.learning.topics[0].answers.push('w-0000000000000006')
        view.learning.topics[0].title = topic
      })
      at.turn(phone)
      const part = (name: string) => {
        at.go(note ? `${hash}&part=${name}` : hash)
        return shown().split('<div class="behind">')[1]!
      }
      const line = `<span data-fit="" class="t">${whole}</span>`
      assert.ok(
        part('questions').includes(`<div><span data-fit="" class="t" title="${whole}">${whole}</span><p class="bad">is &#60;i&#62;late</p></div>`),
        shown(),
      )
      const answers = part('answers')
      assert.match(answers, new RegExp(`<button class="it an" id="answer-w-0{15}5"[^>]* title="${whole.replace('?', '\\?')}"><span><span data-fit`))
      // The one that ended, and the one that still runs.
      assert.equal(occurrences(line, answers), 2)
      at.go('#research')
      assert.ok(shown().includes(`<span data-fit="" class="t">${topic}</span>`), shown())
    }
  // The style ends each after its second line, also in the wide layout.
  assert.match(declared('.behind .t'), /display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden/)
  assert.match(declared('#view .it .t', STYLE.slice(STYLE.indexOf(`@media ${WIDE}{`))), /^-webkit-line-clamp:2$/)
})

test('a topic whose file of learning was left out has the sign of a fault in the list in place of the line, which stays for a file whose name no topic has', async () => {
  const left = (project: string, file: string) => ({ project, file, why: 'title is no <b>text' })
  const list = async (phone: boolean, change: (view: any) => void) => {
    const { view } = await reported('', 1440, (view) => {
      view.learning.topics = view.learning.topics.filter((t: any) => t.topic !== 'retries')
      view.learning.refused = [left('shop', 'retries.yml')]
      change(view)
    })
    // Loaded at the list, since an open topic beyond the first six unfolds them all.
    const at = await page(view, { hash: '#research' })
    at.turn(phone)
    return at.byId('view').innerHTML.split('<div class="lane pane"')[0]!
  }
  for (const phone of [false, true]) {
    const html = await list(phone, () => {})
    assert.ok(groups(html).at(-1)!.includes('Retries Report not read'), text(html))
    assert.match(html, /<span class="st failed">Report not read<\/span>/)
    assert.doesNotMatch(text(html), /left out/)
    // The name of a file that no topic has, one of another Project, and what is not the file of one topic.
    const others = await list(phone, (view) => {
      view.learning.refused = [left('shop', 'gone.yml'), left('library', 'retries.yml'), left('shop', 'learning')]
      view.learning.more = [{ project: 'shop', count: 2 }]
    })
    assert.doesNotMatch(others, /Report not read/)
    for (const line of ['shop/gone.yml', 'library/retries.yml', 'shop/learning'])
      assert.ok(text(others).includes(`${line} is left out: title is no <b>text`), line)
    assert.match(text(others), /2 files of shop\/learning are not read\./)
    // It is in sight also behind six others, and beside another trouble.
    const many = await list(phone, (view) => {
      view.settings.turns[0].questions = [...Array(8)].map((_, n) => ({
        title: `Q${n}`,
        topic: n < 7 ? `t${n}` : 'retries',
        at: `2026-01-16T1${n}:00:00.000Z`,
      }))
    })
    assert.ok(groups(many).at(-1)!.includes('Retries Report not read'), text(many))
    assert.ok(!groups(many).at(-1)!.includes('T6'), text(many))
    const troubled = await list(phone, (view) => {
      view.schedules = [{ name: 'often', nextAt: AT, troubles: ['late'] }]
    })
    assert.ok(groups(troubled).at(-1)!.includes('Retries Report not read, in trouble'), text(troubled))
  }
})
