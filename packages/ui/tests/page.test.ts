/** The script of the page, run against a stand-in DOM, on views made from made-up answers. No browser. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createContext, Script } from 'node:vm'
import { resultTakes } from '@system/research/inbox'
import { rowConfig } from '@system/work'
import { createFeedback } from '../src/feedback.ts'
import type { Named } from '../src/names.ts'
import { readPage } from '../src/page.ts'
import { lay } from '../src/runs.ts'
import { view, type Answers } from '../src/view.ts'
import { detail } from '../src/work.ts'
import { AT, hostStatus, questionOf, researchList, RUNNING, SECOND, status, workerList, workList, workShow } from './support/answers.ts'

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
    feedback = async (_body: any): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }),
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
  /** What scrolls on a phone. */
  const scroller = { scrollTop: 0 }
  // Below the wide layout; a test of that turns the window to it.
  let width = 800
  const turned: (() => void)[] = []
  /** The classes of the root element. */
  const root = new Set<string>()
  const context = createContext({
    location,
    history,
    NOW: AT,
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
      scrollingElement: scroller,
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
      if (url === 'feedback') {
        const answer = await feedback(JSON.parse(options!.body!))
        const body = JSON.stringify(answer.body)
        return { ok: answer.status === 200, status: answer.status, json: async () => JSON.parse(body) }
      }
      assert.notEqual(options?.method, 'POST', url)
      views.push(url)
      const { tag, reading, error, runsAt } = shown as any
      const then = JSON.stringify(tag && url.includes(`have=${tag}`) ? { tag, reading, error, runsAt } : shown)
      await gate.held
      return { ok: true, json: async () => JSON.parse(then) }
    },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) },
    setInterval: (run: () => void, ms: number) => void intervals.push({ run, ms }),
    scrollTo: (_: number, y: number) => {
      scrolls++
      scroller.scrollTop = y
    },
    setTimeout: (run: () => void, ms: number) => (ms === 90_000 ? (bounds.push(ms), limits.push(run)) : (delays.push(ms), timers.push(run)), run),
    clearTimeout: (run?: () => void) => {
      for (const all of [timers, limits]) if (run && all.includes(run)) all.splice(all.indexOf(run), 1)
    },
    matchMedia: (query: string) => ({
      get matches() {
        return query === '(display-mode: standalone)' ? standalone : query === LIST && (narrow || width <= 820)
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
  const dialog = () => byId('dlg') as ReturnType<typeof element> & { open: boolean; close(): void }
  return Object.assign(at, {
    root,
    turn,
    passTo,
    focus,
    seen,
    views: () => views.length,
    scrolls: () => scrolls,
    /** The reader scrolls to there, and where the page is scrolled to. */
    scrolled: (y: number) => void (scroller.scrollTop = y),
    scrolledTo: () => scroller.scrollTop,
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
/** A row of Home that waits for the operator: its ID, its whole title, its Project, its name and its word. On a phone it is a link. */
const waiting = (html: string) =>
  [
    ...html.matchAll(
      /<(?:button|a) class="it" id="([^"]*)" (?:data-open|href)="[^"]*" title="([^"]*)"(?: aria-current="true")?>(<i class="dot[^>]*><\/i>)<span><span data-fit="" class="t">([^<]*)<\/span><\/span><span class="st">([^<]*)<\/span><\/(?:button|a)>/g,
    ),
  ].map(([, id, title, dot, name, word]) => ({ id: plain(id!), title: plain(title!), project: dots(dot!)[0]?.[0], name: plain(name!), word: word! }))
/** The address of what a row of Home opens on a phone. */
const openAt = (id: string) => `#home?open=${encodeURIComponent(id)}`
/** The pages of the questions of Home on a phone, in the order of their rows. */
const sheets = (at: Awaited<ReturnType<typeof page>>) => waiting(at()).flatMap(({ id, word }) => (word === 'Question' ? [at(openAt(id))] : []))
/** The rows of the Topics that a page shows, as they stand. */
const topicRows = (html: string) => [...html.matchAll(/<a class="it" id="topic-[^>]*>([\s\S]*?)<\/a>/g)].map(([, row]) => text(row!))
/** The address of a Topic. */
const topicAt = (project: string, topic: string) => `#goals?topic=${encodeURIComponent(project)}/${encodeURIComponent(topic)}`
/** The pane of the wide layout. */
const paneOf = (html: string) => html.split(/<div class="lane pane"[^>]*>/)[1] ?? assert.fail('there is no second column')

/** An opened task with the headings that it has beside the list; on a phone each stands one level higher, below the way back. */
const taskOf = (at: Opened) => {
  const html = at.byId('view').innerHTML
  if (html.includes('<div class="lane pane"')) return paneOf(html).replace(/^<p class="way">[\s\S]*?<\/p>/, '')
  return html
    .replace(/^<p class="back">[\s\S]*?<\/p>|<div class="cols"><div class="lane"[^>]*>/g, '')
    .replace(/(<\/?h)([1-5])\b/g, (_, h, level) => h + (Number(level) + 1))
}

const text = (html: string) =>
  plain(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()

/**
 * What a page or a dialog says, a line for each heading, row and paragraph: `#` is a heading by its level, `==` a column, `>` what is
 * chosen, `!` what has the colour of a fault, `+` a shut fold and `-` an open one, and `[shop]` the dot of a Project. What a fold holds
 * is set in under it. A step is one line: its time, its name and how it came out, where that is seen; what was used for it is the next.
 */
const seen = (html: string) => {
  const lines: string[] = []
  let deep = 0
  const marked = html
    .replace(/<summary><(?:h\d|div)\b[^>]*>/g, '<summary>')
    .replace(/<i class="dot [^>]*aria-label="([^"]*)"[^>]*><\/i>/g, '[$1] ')
    .replace(/<div class="lane[^>]*aria-label="([^"]*)"[^>]*>/g, '\n== $1\n')
    .replace(/<details[^>]*?( open)?><summary>/g, (_, open) => `\n\x01${open ? '-' : '+'} `)
    .replaceAll('</details>', '\n\x02\n')
    .replace(
      /<li([^>]*)><span class="at">([^<]*)<\/span><div>(?:<p class="sn">([^<]*)<\/p><p class="how( bad| heard)?"[^>]*>([\s\S]*?)<\/p>)(<p class="used d">[^<]*<\/p>)?<\/div><\/li>/g,
      (_, of, hour, name = '', kind, how = '', used = '') =>
        `\n${of.includes('aria-current') ? '> ' : ''}${hour} ${name}${kind === ' bad' ? ' !' : ''} ${kind === ' heard' ? '' : how}\n${used}\n`,
    )
    .replace(/<h(\d)[^>]*>/g, (_, level) => `\n${'#'.repeat(level)} `)
    .replace(/<\w+ [^>]*aria-current="true"[^>]*>/g, '\n> ')
    .replace(/<(\w+) [^>]*class="[^"]*\b(?:bad|failed)\b[^"]*"[^>]*>/g, (_, tag) => `${tag === 'p' ? '\n' : ' '}! `)
    .replace(/<\/?(?:p|div|li|tr|section|summary|h\d|details|ol|ul|pre|blockquote|nav|textarea)\b[^>]*>|<(?:a|button) [^>]*class="(?:it|card|q)\b[^>]*>/g, '\n')
    .replace(/<t[dh]>/g, ' | ')
  for (const line of marked.split('\n')) {
    if (line === '\x02') deep--
    const said = text(line.replace(/[\x01\x02]/g, ''))
    if (said) lines.push('  '.repeat(deep) + said)
    if (line.startsWith('\x01')) deep++
  }
  return lines
}
/** That it says these lines and no other, and that no heading in it is more than one level under the one before it. */
const reads = (html: string, lines: string, where?: string) => {
  assert.deepEqual(seen(html), seenAs(lines), where)
  noSkip(html.startsWith('<h1') || html.includes('<h1') ? html : `<h1></h1>${html}`, where ?? '')
}
/** The lines of an expected text without the room that all of them have in front. */
const seenAs = (lines: string) => {
  const all = lines.split('\n').filter((line) => line.trim())
  const room = Math.min(...all.map((line) => line.search(/\S/)))
  return all.map((line) => line.slice(room).trimEnd())
}

test('a row of Home has the question, and opened that is the heading, with the recommendation and the whole detail below it, where an address is a link that ends before the mark after it', async () => {
  const link = (url: string, as = url) => `<a href="${url}">${as}</a>`
  const [shop, other, a] = ['https://github.com/example/shop/pull/41', 'https://github.com/example/other/pull/7', 'https://example.com/a']
  const about = [{ repository: 'example/shop', number: 41, state: 'open' }]
  for (const [note, row, heading, detail = '', rest = '', pulls] of [
    // Words name a pull request that the question is about; any other number may be of another repository.
    ['Merge PR 41?', 'Merge PR 41?', `Merge ${link(shop, 'PR 41')}?`, '', '', about],
    ['Merge PR 41 and PR 42?', 'Merge PR 41 and PR 42?', `Merge ${link(shop, 'PR 41')} and PR 42?`, '', '', about],
    ['Merge PR 41?', 'Merge PR 41?', 'Merge PR 41?'],
    // As owner/name#41 it is a link to the pull request of that repository, in any capitals.
    [
      'Merge Example/Shop#41 or example/other#41?',
      'Merge Example/Shop#41 or example/other#41?',
      `Merge ${link(shop, 'Example/Shop#41')} or example/other#41?`,
      '',
      '',
      about,
    ],
    [`Merge ${shop}?`, 'Merge PR 41?', `Merge ${link(shop, 'PR 41')}?`, 'Restart the Host.', 'Restart the Host.'],
    [`Take ${other}?`, 'Take PR 7?', `Take ${link(other)}?`],
    ['Is v2.1 good, e.g. For the shop?', 'Is v2.1 good, e.g. For the shop?', 'Is v2.1 good, e.g. For the shop?'],
    ['Is w-0123456789abcdef done?', 'Is a Work done?', 'Is a Work done?'],
    [`${'x'.repeat(90)}?`, `X${'x'.repeat(89)}?`, `X${'x'.repeat(89)}?`],
    // A line of a list begins with a dot, and marks of Markdown are left out, but not those of a path.
    ['Keep **all** of `src/**/*.ts`?', 'Keep all of src/**/*.ts?', 'Keep all of src/**/*.ts?'],
    ['Which?', 'Which?', 'Which?', 'All:\n  - now - or\n- later', 'All:\n  • now - or\n• later'],
    // The marks of a sentence and a bracket that the address did not open are not of it; what HTML holds is text.
    [`${a} or not?`, 'Https://example.com/a or not?', `${link(a)} or not?`, `It is there (${a}), and`, `It is there (${link(a)}), and`],
    ['So?', 'So?', 'So?', `(${a}_(b)) ${a}?x=1&b=2#c!`, `(${link(`${a}_(b)`)}) ${link(`${a}?x=1&#38;b=2#c`)}!`],
    ['So?', 'So?', 'So?', `<a href="${a}">x</a>`, `&#60;a href=&#34;${link(a)}&#34;&#62;x&#60;/a&#62;`],
    // Another scheme, and one that was cut, whose end is not known.
    [
      'So?',
      'So?',
      'So?',
      'http://example.com/a javascript:https://example.com/a https://example.com/ab…',
      'http://example.com/a javascript:https://example.com/a https://example.com/ab…',
    ],
  ] as [string, string, string, string?, string?, object[]?][]) {
    const at = await asks(note, { ...(detail ? { detail } : {}), ...(pulls ? { pulls } : {}) })
    for (const width of [820, 1280]) {
      at.turn(false, width)
      const [one] = waiting(at())
      assert.deepEqual([one!.name, one!.word], [row, 'Question'], note)
      pressRow(at, one!.id)
      const html = at.byId('view').innerHTML
      const level = width === 820 ? 'h1' : 'h2'
      assert.ok(html.includes(`<${level}><span class="say">${heading}</span></${level}>`), `${note} at ${width}\n${html}`)
      assert.ok(html.includes('<div class="note say"><b>Recommended:</b> Yes.</div>'), html)
      if (rest) assert.ok(html.includes(`<div class="note say">${rest}</div>`), `${note} at ${width}\n${html}`)
      assert.equal(at.dialog().open, false)
    }
  }
})

test('where a question or a sign-in may be hidden, Home does not say that nothing waits, and a fold says what was not read; what hides none is not said', async () => {
  const gone = { failed: 'Tool <x> not found', missing: true as const }
  const all: Partial<Answers> = { research: gone, host: gone, works: gone, shown: [[RUNNING, { failed: 'no answer' }]], lists: [['shop', gone]] }
  const asked = (answer: any) => (answer.operator.asked.items = [questionOf('Say when?')])
  const label = '== What waits for you, and the Accounts'
  const nothing = `# Nothing waits for you ${label}`
  const maybe = `# Not known what waits ${label} + Something more may wait `
  for (const [change, says, more = {}, view = {}] of [
    // None of these hides a question: what is of another page.
    [() => {}, nothing],
    [
      (answer) => (answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }]),
      nothing,
      { ...all, names: { failed: 'no JSON' } },
    ],
    // Each of these does, and then all that was not read is said.
    [
      (answer) => (answer.operator.asked.omitted = 1),
      `${maybe}Schedules: Tool <x> not found Answers of research: Tool <x> not found Lists of Works: Tool <x> not found Steps of a Work (w-0000000000000001): no answer Whole task lists (shop): Tool <x> not found The names could not be read: no JSON 1 more question not shown`,
      { ...all, names: { failed: 'no JSON' } },
    ],
    [(answer) => (answer.operator.signedOut.omitted = 2), `${maybe}2 more sign-ins not shown`],
    // A question that is known is counted.
    [
      (answer) => (asked(answer), (answer.operator.asked.omitted = 1)),
      `# 1 thing for you ${label} + Something more may wait 1 more question not shown [shop] Say when? Question`,
    ],
    // A view that is old or whose newer one could not be read may miss one.
    [() => {}, `# Not known what waits ${label}`, {}, { at: '2026-01-15T06:00:00.000Z' }],
    [() => {}, `# Not known what waits ${label}`, {}, { error: 'the Host is gone' }],
    // What is wrong with the Host stands on Operations.
    [
      (answer) => (Object.assign(answer.host, { ready: false, notMounted: { items: ['<b>ui'], omitted: 0 }, sandbox: { codex: 'off' } }), asked(answer)),
      `# 1 thing for you ${label} [shop] Say when? Question`,
    ],
  ] as [(answer: any) => void, string, Partial<Answers>?, object?][])
    for (const width of [402, 1320]) {
      const at = await page({
        ...made(
          (answer) => {
            quiet(answer)
            change(answer)
          },
          { ...noAccounts, ...more },
        ),
        ...view,
      })
      at.turn(width === 402, width)
      const lines = seen(at.byId('view').innerHTML)
      // Of the row that stands beside the list the mark is no matter here.
      const list = lines.slice(0, lines.indexOf('## Accounts'))
      assert.equal(
        list
          .map((line) => line.trim())
          .join(' ')
          .replace('> [', '['),
        says,
        `${change} at ${width}`,
      )
    }
})

test('no text of a Project, a task, a Worker, a person or an answer is read as HTML, wherever it stands, and only an https address is a link', async () => {
  const names =
    'title because waiting reason text note detail learned why do source conclusion email label failed goal said evidence name message project account last ask answer missing whyLevel what measure'
  const texts = new Set(names.split(' '))
  /** The same with a tag in front of every text of these names, also of each in a list. */
  const bad = (x: any, key = ''): any => {
    if (typeof x === 'string') return texts.has(key) ? `<img alt="${key}">${x}` : x
    if (Array.isArray(x)) return x.map((one) => bad(one, key))
    return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([name, one]) => [name, bad(one, name)])) : x
  }
  const view = researched()
  view.learning.research = directed()
  Object.assign(view.pulls[0], { url: 'javascript:alert(1)' })
  Object.assign(view.asked[0], { at: AT, question: '<img alt="question">Keep "all"?', recommend: '<img alt="recommend">Yes', detail: 'x' })
  view.labels = { 'codex/1': '<img alt="label">x' }
  view.accounts[0].email = 'x'
  view.tasks.push(...lists([item('a', { works: [oneWork(1, 'failed'), oneWork(2, 'running')] })]).tasks)
  const work = withTask(
    shownWork(1, [['implement', 'failed', [['failed', 'codex/1']]]], (one) => {
      Object.assign(one, { status: 'failed', reason: 'refused' })
      Object.assign(one.steps[0].attempts[0], { report: criteria('met', 'unmet'), reason: 'x', reading: reading('a', { '00000000/c1': 'met' }) })
    }),
    'Sell.',
    { c1: '<img alt="need">x' },
  )
  const runs = shownWork(2, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => {
    Object.assign(one, { status: 'running', waiting: 'a free Slot' })
    one.steps[0].attempts[0].summary = 'x'
  })
  const opened = bad({ works: [work, runs] })
  // A label has a fixed form, without which the evidence of its verdict is not shown.
  opened.works[0].steps[0].attempts[0].reading.verdicts[0].label = '00000000/c1'
  const at = await page(bad(view), {
    item: async () => ({ status: 200, body: opened }),
    whole: async () => ({ body: bad({ text: 'x' }) }),
  })
  let all = ''
  const see = (html: string, where: string) => {
    assert.doesNotMatch(html, /<img|href="(?!https:|#)/, where)
    all += html
  }
  for (const phone of [true, false]) {
    at.turn(phone)
    const linked = (hash: string, kind: string) =>
      [...at(hash).matchAll(new RegExp(`<a class="(?:it|card)"[^>]* href="(#goals\\?(?:${kind})=[^"]*)"`, 'g'))].map(([, to]) => plain(to!))
    const places = [...linked('#goals', 'direction'), '#goals?other']
    const topics = places.flatMap((to) => linked(to, 'topic')).flatMap((to) => [to, `${to}&part=learned`, `${to}&part=outline`])
    const lists = ['waiting', 'next', 'done'].map((list) => `#goals?tasks=${list}`)
    const tasks = ['#goals', ...lists]
      .flatMap((to) => linked(to, 'task'))
      .flatMap((to) => [to, `${to}&report`, `${to}&changes`, `${to}&change=${ref(1)}`, `${to}&change=${ref(1)}&report`])
    assert.ok(places.length > 1 && topics.length > 5 && tasks.length > 1)
    for (const hash of ['', '#system', '#goals', '#operations?schedule', ...lists, ...places, ...topics, ...tasks]) {
      at(hash)
      await at.settle()
      const html = at.byId('view').innerHTML
      see(html + at.byId('pj').innerHTML + at.byId('nav').innerHTML + at.dialog().innerHTML, hash)
      for (const [, kind, key] of html.matchAll(/<button [^>]*data-(open|sign|quota|answer|insight|point)="([^"]*)"/g)) {
        see(at.press({ [kind!]: plain(key!) }) + at.byId('view').innerHTML + at.byId('whole').innerHTML, `${hash} ${kind}`)
        await at.settle()
        see(at.dialog().innerHTML + at.byId('whole').innerHTML, `${hash} ${kind}`)
        at.dialog().close()
      }
    }
  }
  const shown = new Set([...plain(all).matchAll(/<img alt="(\w+)">/g)].map(([, name]) => name))
  const said =
    'title because waiting reason note learned why do conclusion label email goal said evidence project question recommend detail need text failed ask answer missing whyLevel what measure'
  assert.deepEqual(
    said.split(' ').filter((name) => !shown.has(name)),
    [],
  )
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
  const turn = (name: string, ...questions: object[]) => ({ name, questions, refused: [], resting: 0 })
  const view = (results: object[], turns: { name: string }[], topics: object[] = []) => ({
    ...made(undefined, { research: { result: { ...researchList(), results } as never } }),
    schedules: [],
    settings: { entries: turns.map(({ name }) => ({ name, project: 'shop', workflow: 'research', at: 'daily' })), turns },
    learning: { topics, refused: [], more: [] },
  })
  const turns = [turn('split', { title: 'Asked', topic: 'asked' }, { title: 'Other', topic: 'split' }), turn('whole', { title: 'More', topic: 'whole' })]
  const topics = [
    { project: 'shop', topic: 'named', title: 'Named', note: '', insights: [], answers: [ref(1), ref(11)] },
    { project: 'library', topic: 'far', title: 'Far', note: '', insights: [], answers: [ref(2), ref(11), ref(12)] },
  ]
  const places = ['shop/named', 'library/far', 'shop/asked', 'library/host', 'shop/host', 'shop/whole', 'shop/', '/', '/host', 'shop/split']
  const placed = async (view: object, places: string[]) => {
    const at = await page(view)
    return places.map((place) => {
      const [project, topic] = place.split('/') as [string, string]
      return [...at(topicAt(project, topic)).matchAll(/data-answer="w-0*(\d+)"/g)].map(([, n]) => Number(n)).sort((a, b) => a - b)
    })
  }
  assert.deepEqual(await placed(view(results, turns, topics), places), [[1, 11], [2], [3], [4], [5, 12], [7], [6, 8], [9], [10], []])
  // One that was deleted is not read: its answers stand under the topic whose file names them, else under what the Host says.
  assert.deepEqual(await placed(view(results, turns.slice(1), topics), places), [[1, 11], [2], [], [4], [3, 5, 12], [7], [8], [], [10], [6]])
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
  ]
  const cut = view(
    asked.map(({ title }, n) => one(n + 1, { title: title.slice(0, 200) })),
    [turn('split', ...asked), turn('whole', { title: long('b', '2'), topic: 'two' })],
  )
  assert.deepEqual(await placed(cut, ['shop/one', 'shop/two', 'shop/']), [[1, 5], [3, 4, 6], [2]])
})

/** A Research with every part: topics with and without a report, Schedules in trouble, questions now and to come, and what was left out. */
const researched = (change: (view: any) => void = () => {}): any => {
  const { evidence: _evidence, ...plainOne } = researchList().results[0]!
  const one = (n: number, topic: string | undefined, more: object = {}) => ({ ...plainOne, work: ref(n), topic, title: `Answer ${n}`, ...more })
  const results = [
    one(5, undefined, { title: plainOne.title }),
    one(20, 'formats', { title: 'Which `format`?', points: { found: 0, asked: 2, missing: ['a', 'b'] } }),
    one(21, 'formats', { status: 'failed', admittedAt: '2026-01-14T05:00:00.000Z' }),
    one(22, 'formats', { status: 'cancelled', admittedAt: '2026-01-08T05:00:00.000Z' }),
    ...[23, 24, 25].map((n) => one(n, 'formats', { admittedAt: `2026-01-${n - 12}T05:00:00.000Z` })),
    one(26, 'retries', { status: 'running', title: 'How long do shops wait?', admittedAt: '2026-01-15T08:40:00.000Z' }),
    one(27, 'tax', { status: 'running', title: 'Who <i> rounds?', project: 'library', admittedAt: '2026-01-14T23:10:00.000Z' }),
    one(28, 'my-shop-runs', { project: 'My Shop', admittedAt: '2026-01-15T07:05:00.000Z' }),
    one(29, undefined, { project: undefined }),
    ...['old', 'older', 'oldest', 'ancient'].map((topic, n) => one(30 + n, topic, { admittedAt: `2026-01-0${6 - n}T05:00:00.000Z` })),
  ]
  const learned = learning()
  Object.assign(learned.topics[1]!.insights[0]!, { since: '2026-01-02' })
  learned.more.push({ project: 'shop', count: 2 })
  const turn = (name: string, more: object) => ({ name, questions: [], refused: [], resting: 0, ...more })
  const view: any = {
    ...scheduled(),
    results: made(undefined, { research: { result: { results } as never } }).results,
    learning: learned,
    schedules: [
      {
        name: 'often',
        nextAt: '2026-01-15T08:50:00.000Z',
        last: 'running',
        troubles: [`2 consecutive Firings skipped while Work ${ref(9)} runs. Due 2026-01-15T08:00:00Z, not 2026-99-99T00:00:00Z.`],
      },
      { name: 'morning', nextAt: '2026-01-15T10:00:00.000Z', troubles: [] },
      { name: 'held', reason: `Firing refused until 2026-01-14T07:30:00.000Z for ${ref(9)} <b>`, troubles: [] },
      // What went wrong before the pause is no trouble now.
      { name: 'five', paused: true, last: 'failed', reason: 'calendar', troubles: ['two failed'] },
    ],
  }
  view.settings.entries[1].paused = true
  view.settings.turns = [
    turn('often', {
      questions: [
        { title: 'Retry when?', topic: 'retries', at: '2026-01-15T09:30:00.000Z' },
        { title: '<i>Gamma', topic: 'formats', at: '2026-01-15T11:00:00.000Z' },
        { file: 'formats--big.yml', topic: 'formats', why: 'is over 1 MiB', at: '2026-01-16T13:00:00.000Z' },
        // What the Host refuses before it is asked, and what follows it, does not come.
        { title: 'Delta', topic: 'formats', why: 'the Host <i>refuses it' },
      ],
      more: 5,
      refused: [{ file: 'formats--c<i>.yml', topic: 'formats', why: 'is not a YAML map' }],
      resting: 2,
    }),
    turn('five', { questions: [{ title: 'Which?', topic: 'five' }], resting: 1 }),
    turn('morning', {
      questions: [
        { title: 'Which <b>tax?', topic: 'tax', at: '2026-01-15T10:00:00.000Z' },
        { title: 'Which rate?', topic: 'tax', at: '2026-01-16T08:00:00.000Z' },
      ],
    }),
    { name: 'odd', failed: 'no <i>directory' },
  ]
  change(view)
  return view
}

/** What the list of `researched` says on a phone: no goal, so each Topic is one of the others. */
const LISTED = `
      # Work
      == Work
      ## Tasks
      [shop] The export command writes CSV Running, 19 min
      [shop] How long do shops wait? Retries <i> Asking, 20 min
      [library] Who <i> rounds? Tax Asking, 10 h
      Waiting Not known
      Next Not known
      Done Not known
      4 more tasks not shown.
      ## Research
      No goal yet.
      Other topics Asking
      ! library/bad<i>.yml is left out: is not a YAML map
      ! 2 files of shop/learning are not read.
`
const OTHERS = `
      Work
      # Other topics
      == Other topics
      [library] Tax Asking
      [library] Odd ! Questions not read
      [My Shop] Runs 07:05
      [shop] Formats ! In trouble 05:00
      [shop] Retries <i> ! In trouble Asking
      [shop] Old 06/01
      [shop] Older 05/01
      [shop] Oldest 04/01
      [shop] Ancient 03/01
      [shop] Five
      Held ! In trouble
      Other answers 05:00
      More topics may be in files that were not read.
`
test('Work says every topic, question, answer and insight in its place, and why one is missing: the list, each topic on a page of its own on a phone, and each topic without a report with all its parts', async () => {
  const at = await page(researched())
  for (const [hash, phone, lines] of [
    ['#goals', true, LISTED],
    ['#goals?other', true, OTHERS],
    [
      '#operations?schedule',
      true,
      `
      Operations
      # Schedules
      == Schedules
      ## Being asked now
      ### [shop] Retries <i>
      08:40 How long do shops wait?
      ### [library] Tax
      23:10 14/01 Who <i> rounds?
      ## Today
      ### [shop] Retries <i>
      09:30 Retry when?
      ### [library] Tax
      10:00 Which <b>tax?
      ### [shop] Formats
      11:00 <i>Gamma
      ## 16/01
      ### [library] Tax
      08:00 Which rate?
      ### [shop] Formats
      13:00 formats--big.yml: is over 1 MiB
      A question that fails is asked again, and those after it come later.
      Which others come is not known.
      often: 5 more questions not read.
      held: Its questions are not known.
      held: Next time not known
      ! odd: The questions are not shown: no <i>directory.
      odd: Not read by the Host yet
    `,
    ],
    [
      topicAt('shop', 'formats'),
      true,
      `
      Other topics
      # Formats
      == Formats
      shop
      The report is not known.
      ! 2 files of shop/learning are not read.
      ## Questions
      ! often: 2 consecutive runs skipped while a Work runs. Due 08:00, not 2026-99-99T00:00:00Z.
      often: Asking now
      often: 5 more questions not read.
      <i>Gamma
      about 11:00
      formats--big.yml
      ! is over 1 MiB
      about 13:00 16/01
      Delta
      ! the Host <i>refuses it
      ! formats--c<i>.yml is not asked: is not a YAML map
      ## Answers
      Which format? 4 h ago Found nothing
      Answer 21 28 h ago ! Failed
      Answer 25 2 days ago
      Answer 24 3 days ago
      Answer 23 4 days ago
      Show 1 more
      ## Learned
      Not known.
    `,
    ],
    [
      topicAt('shop', 'retries'),
      true,
      `
      Other topics
      # Retries <i>
      == Retries <i>
      shop
      No report yet.
      ## Questions
      ! often: 2 consecutive runs skipped while a Work runs. Due 08:00, not 2026-99-99T00:00:00Z.
      often: Asking now
      often: 5 more questions not read.
      Retry when?
      09:30
      ## Answers
      + 1 still running
        How long do shops wait?
      How do shops round tax? 4 h ago
      ## Learned
      ### 14/01
      Use <i> twice
      ### 02/01
      Lesson 1
      ### 30/12/2025
      Lesson 3
    `,
    ],
    [
      topicAt('library', 'tax'),
      true,
      `
      Other topics
      # Tax
      == Tax
      library
      1 asked now
      Updated 07:30 11/01 · 1 min to read
      Other note
      Questions 2+ Answers 0 Learned 3
      ## Asked now
      23:10 14/01 Who <i> rounds?
    `,
    ],
    [
      topicAt('library', 'odd'),
      true,
      `
      Other topics
      # Odd
      == Odd
      library
      No report yet.
      ## Questions
      Not read by the Host yet
      ! The questions are not shown: no <i>directory.
    `,
    ],
    [
      topicAt('shop', 'five'),
      true,
      `
      Other topics
      # Five
      == Five
      shop
      The report is not known.
      ! 2 files of shop/learning are not read.
      ## Questions
      Paused
      Which?
      ## Learned
      Not known.
    `,
    ],
    [
      topicAt('', 'held'),
      true,
      `
      Other topics
      # Held
      == Held
      No project
      No report yet.
      ## Questions
      ! Run refused until 07:30 14/01 for a Work <b>
      Next time not known
      Its questions are not known.
    `,
    ],
  ] as const) {
    at.turn(phone)
    const html = at(hash)
    reads(html, lines, hash)
    // Nothing here changes a Schedule or a Question.
    assert.deepEqual([...html.matchAll(/<(?:input|select|textarea|form)\b|<button (?![^>]*data-(?:more|answer|insight|point|seek)=)[^>]*>/g)].flat(), [], hash)
  }
  // What stands beside the list in a wide window is a page of its own on a phone.
  at.turn(false)
  const beside = seen(paneOf(at('#operations?schedule')))
  at.turn(true)
  const own = seen(at('#operations?schedule')).filter((line) => !line.startsWith('== '))
  assert.deepEqual(
    beside,
    own.slice(1).map((line) => line.replace(/^#/, '##')),
  )
  // The rest waits for a press. A time that has passed is no next one.
  at(topicAt('shop', 'formats'))
  at.press({ more: 'answers shop/formats' })
  assert.match(text(at.byId('view').innerHTML), / Answer 22 7 days ago Cancelled Learned /)
  at.passTo('2026-01-15T12:00:00.000Z')
  assert.match(text(at(topicAt('shop', 'formats'))), /big\.yml is over 1 MiB about 13:00 16\/01 <i>Gamma Delta /)
  at.passTo(AT)
  // The questions of the chosen Project alone.
  at('#operations?schedule')
  at.press({ project: 'library' })
  assert.match(text(at.byId('view').innerHTML), /Who <i> rounds\? .*Which <b>tax\? .*Which rate\?/)
  assert.doesNotMatch(text(at.byId('view').innerHTML), /Retry when|How long do/)
})

test('a press on an answer says what came of it and reads it whole, as text with its headings, lists and code, says while it reads, and why it could not', async () => {
  const id = 'w-0000000000000005'
  const link = (to: string, name = to) => `<a href="${to}">${name}</a>`
  const asked: (string | null)[] = []
  let reply: () => Promise<{ status?: number; body: object }> = async () => ({ body: { text: 'x' } })
  const { evidence: _evidence, ...plainOne } = researchList().results[0]!
  const opened = async (change: object) => {
    const research = { ...researchList(), results: [{ ...plainOne, ...change }] }
    const at = await page(made(undefined, { research: { result: research as never } }), { whole: (work) => (asked.push(work), reply()) })
    return at
  }
  const points = { found: 0, asked: 3, missing: ['a', 'b', 'c'] }
  for (const [change, says] of [
    [{ outcome: 'no change needed', points }, 'no change needed, 0 of 3 points found, '],
    [{ outcome: 'cannot tell' }, 'cannot tell, '],
    [{ evidence: 'partly found' }, 'evidence partly found, '],
    [{}, ''],
  ] as const)
    assert.equal(text((await opened(change)).press({ answer: id })), `How do shops round tax? shop, ${says}asked at 05:00`)
  asked.length = 0
  const at = await opened({ conclusion: 'Once,\u202e on the total.' })
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(asked, [], 'a read of the page reads no answer')
  at.press({ answer: id })
  const shown = () => at.byId('whole').innerHTML
  assert.match(text(shown()), /^Once, on the total\. Reading the whole answer…$/)
  await at.settle()
  assert.deepEqual(asked, [id])
  for (const [written, as] of [
    ['# Decision: <b>keep</b>\nOne line\nand the **next** `a<b`.', '<h3>Decision: <b>keep</b></h3><p>One line<br>and the <b>next</b> <code>a<b</code>.</p>'],
    [
      '### Findings <i>\n\n1. First\n   goes on\n   - inner <img src=x onerror="a()">\n2. Second\n\n> Quoted\n## Limits',
      '<h3>Findings <i></h3><ol><li value="1">First<br>goes on<ul><li>inner <img src=x onerror="a()"></li></ul></li><li value="2">Second</li></ol><blockquote>Quoted</blockquote><h3>Limits</h3>',
    ],
    [
      'After [the <i>page](https://example.com/a_(b)) and [bad](javascript:alert(1)), javascript:alert(2).',
      `<p>After the <i>page (${link('https://example.com/a_(b)')}) and [bad](javascript:alert(1)), javascript:alert(2).</p>`,
    ],
    [
      'See <u> http://example.com/x?a=1&b=2, (https://example.com/y) and https://example.com/"onclick="a()',
      `<p>See <u> ${link('http://example.com/x?a=1&b=2')}, (${link('https://example.com/y')}) and ${link('https://example.com/')}"onclick="a()</p>`,
    ],
    // A fence with another backtick after it is text, and a block ends only at a fence that stands alone.
    ['```a` **b** `c`\nAfter', '<p>```a` **b** `c`<br>After</p>'],
    ['~~~old~~~ new\n- ~~~ a ~b\n- c', '<p>~~~old~~~ new</p><ul><li>~~~ a ~b</li><li>c</li></ul>'],
    ['```sh\n# one\n``` two\n````\nAfter', '<pre># one\n``` two</pre><p>After</p>'],
    // A fence on the line of a list marker opens its block there, and what follows the block is no code.
    ['- ```sh\n  one\n  ```\n- two', '<ul><li><pre>  one</pre></li><li>two</li></ul>'],
    // A line right after a block of code or a quotation in a list ends the list, unless it is set in.
    ['- a\n  ```\n  b\n  ```\nAfter', '<ul><li>a<pre>  b</pre></li></ul><p>After</p>'],
    ['- a\n  > q\n  more', '<ul><li>a<blockquote>q</blockquote><p>more</p></li></ul>'],
    // A paragraph set in as far as the outer item stands there, and one that is not set in ends the lists.
    [
      '1. One\n   - inner\n\n   outer\n\n   - more\n2. Two\n\nAfter',
      '<ol><li value="1">One<ul><li>inner</li></ul><p>outer</p><ul><li>more</li></ul></li><li value="2">Two</li></ol><p>After</p>',
    ],
    // What turns the direction of writing is taken out.
    ['a\u202eb https://example.com/\u2066c\u200f a@exam\u202eple.com', `<p>ab ${link('https://example.com/c')} a@example.com</p>`],
  ] as const) {
    reply = async () => ({ body: { text: written } })
    at.press({ answer: id })
    await at.settle()
    assert.equal(plain(shown()), as)
    assert.doesNotMatch(shown(), /<(img|i|u)\b|<b>keep/)
  }
  // A very long run of backticks that is no fence does not hold the page.
  const run = `${'`'.repeat(300_000)}a\``
  reply = async () => ({ body: { text: run } })
  const began = performance.now()
  at.press({ answer: id })
  await at.settle()
  assert.equal(plain(shown()), `<p>${run}</p>`)
  assert.ok(performance.now() - began < 2_000, `it took ${Math.round(performance.now() - began)} ms`)
  for (const [answer, says] of [
    [{ body: { failed: 'the text was <removed>' } }, 'Once, on the total. The whole answer could not be read: the text was <removed>. Try again'],
    [{ body: { reason: 'no Worker <x>' } }, 'no Worker <x> It has no text.'],
    [{ status: 404, body: {} }, 'Once, on the total. The whole answer could not be read: the dashboard no longer lists this answer. Try again'],
    [{ status: 500, body: {} }, 'Once, on the total. The whole answer could not be read: the dashboard answered 500. Try again'],
  ] as const) {
    reply = async () => answer
    at.press({ reanswer: id })
    assert.match(text(shown()), /Reading the whole answer…$/)
    await at.settle()
    assert.equal(text(shown()), says)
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

/** What `research/` of the Projects holds: directions of each state, an outline with every state of a point, and results. */
const directed = (change: (research: any) => void = () => {}) => {
  const point = (ask: string, state: string, more: object = {}) => ({ ask, state, whyLevel: [], sources: [], ...more })
  const result = (what: string, state: string, more: object = {}) => ({
    project: 'shop',
    topic: 'retries',
    kind: 'insight',
    what,
    state,
    at: '2026-01-10',
    ...more,
  })
  const research: any = {
    directions: [
      {
        project: 'shop',
        direction: 'cheap',
        title: 'Cheaper runs',
        goal: 'Pay less for each run.',
        state: 'proposed',
        topics: ['shop/old'],
        feedback: [],
      },
      {
        project: 'shop',
        direction: 'orders',
        title: 'Fewer <i>lost orders',
        goal: 'Lose no order <b>.',
        state: 'approved',
        approved: '2025-12-31',
        topics: ['library/tax', 'shop/older', 'shop/old'],
        feedback: [
          { at: '2026-01-02', text: 'Keep it <u>small.' },
          { at: '2026-01-09T08:00:00Z', text: 'Good so far.' },
        ],
      },
    ],
    outlines: [
      {
        project: 'shop',
        topic: 'retries',
        title: 'Outline of retries',
        direction: 'orders',
        points: [
          point('How <i>long?', 'answered', {
            answer: 'A <b>minute.',
            level: 'low',
            whyLevel: ['One <i>source.', 'No trial.'],
            missing: 'A <u>trial.',
            // One that is no https address is not shown, whatever gave it.
            sources: ['https://example.com/a?b=1', 'javascript:alert(3)', 'https://example.org/c'],
          }),
          point('How often?', 'partly', { answer: 'Twice.', level: 'unknown' }),
          point('Who waits?', 'partly'),
          point('Why?', 'open'),
          point('What <i>else?', 'not-found', { missing: 'All.' }),
          point('And then?', 'unknown'),
        ],
        amendments: [{ at: '2026-01-08', what: 'Why? is <i>new', why: 'It was <b>asked.' }],
      },
      // Only its outline tells of this one, which names the direction itself.
      {
        project: 'shop',
        topic: 'fresh',
        title: 'Fresh start',
        direction: 'cheap',
        points: [point('First?', 'open'), point('Second?', 'open')],
        amendments: [],
      },
    ],
    results: [
      result('Was used', 'used', { at: '2026-01-13', level: 'unknown', kind: 'unknown' }),
      result('Set a <i>limit', 'proposed', { kind: 'development', why: 'It <b>holds.', measure: 'Lost <u>orders', level: 'low' }),
      result('Known later', 'unknown'),
      result('Start it', 'proposed', { topic: 'fresh', kind: 'operations' }),
    ],
    left: [],
    refused: [],
    more: [],
  }
  change(research)
  return research
}
/** The Research of `researched` with directions, and what else is changed. */
const withDirections = (change?: (research: any) => void, note = '', more: (view: any) => void = () => {}) =>
  researched((view) => {
    view.learning.research = directed(change)
    view.learning.more = []
    view.learning.topics[0].note = note
    more(view)
  })
const bareGoal = { project: 'shop', direction: 'bare', title: 'Bare', goal: '', topics: [], feedback: [] }
const directionAt = (project: string, direction: string) => `#goals?direction=${encodeURIComponent(project)}/${encodeURIComponent(direction)}`
/** The list of the page Work, without what stands beside it. */
const listLane = (html: string) => html.split('<div class="lane pane"')[0]!.split(/<div class="lane" id="lane-goals"[^>]*>/)[1]!
/** The list of the page Work with what each row of it holds, in an open fold below it: the tasks of a list, and the Topics of a goal or of none. */
const wholeList = (at: Opened) => {
  const held = (to: string) => {
    const html = at(to)
    if (to.includes('?direction=')) return /<h\d class="hh">Topics<\/h\d><div>([\s\S]*?)<\/div><\/section>/.exec(html)![1]!
    return (html.split('<div class="lane pane"')[1] ?? html.split('<div class="lane"')[1]!).replace(/^[^>]*>(?:<h2 id="mid"[^>]*>[^<]*<\/h2>)?/, '')
  }
  const whole = listLane(at('#goals')).replace(/<a class="it" id="(?:tasks-|direction-|topics-other)[^"]*" href="([^"]*)"[^>]*>[\s\S]*?<\/a>/g, (row, to) =>
    />(?:0|Not known)<\/span><\/a>$/.test(row) && to.includes('?tasks=') ? row : `${row}<details open><summary></summary>${held(plain(to))}</details>`,
  )
  at('#goals')
  return whole
}
/** What the page Work says, its tasks and then its research, with what a row holds set in below it, but not again what the page says too. */
const workLines = (at: Opened) => {
  const all = seen(wholeList(at)).filter((line) => line.trim() !== '-')
  const own = new Set(all.filter((line) => !line.startsWith(' ')))
  const lines = all.filter((line) => own.has(line) || !own.has(line.trim()))
  const from = lines.indexOf('## Research')
  return [lines.slice(0, from), lines.slice(from)] as const
}
const tasksOf = (at: Opened) => workLines(at)[0]
const researchOf = (at: Opened) => workLines(at)[1]

test('below the tasks stands the research: each goal in a row, the paused ones last, and one row for the Topics of no goal, every row at the same edge; a goal and the other Topics open to their rows, and a proposed or paused goal says so', async () => {
  const shown = withGoals((view) => view.learning.research.directions.push({ ...bareGoal, state: 'unknown' }))
  const at = await page(shown)
  const list = `
    ## Research
    [shop] Fewer <i>lost orders Asking
      [shop] Retries <i> ! In trouble Asking
      [library] Tax Asking
      [shop] Old 06/01
      [shop] Older 05/01
    [shop] Bare State not known
      No topic yet.
    [shop] Cheaper runs 0/2
      [shop] Fresh start 0/2
    [library] Lend more Paused
      No topic yet.
    Other topics Not known
      [library] Odd ! Questions not read
      [My Shop] Runs 07:05
      [shop] Formats ! In trouble 05:00
      [shop] Oldest 04/01
      [shop] Ancient 03/01
      [shop] Five
      Held ! In trouble
      Other answers 05:00
      More topics may be in files that were not read.
    ! library/bad<i>.yml is left out: is not a YAML map
  `
  for (const phone of [true, false]) {
    at.turn(phone)
    assert.deepEqual(researchOf(at), seenAs(list))
    for (const hash of ['#goals', ORDERS_AT, '#goals?other', '#goals?tasks=next']) {
      const html = at(hash)
      noSkip(html, hash)
      const ids = [...html.matchAll(/ id="([^"]*)"/g)].map(([, id]) => id)
      assert.equal(new Set(ids).size, ids.length)
    }
    // Each row is a child of the one section, as its heading is: the markup sets none in. What a style does is not read here.
    const own = at('#goals').split('<section id="research">')[1]!.split('</section>')[0]!
    assert.equal(own.replace(/<(h2|a|p)\b[^>]*>[\s\S]*?<\/\1>/g, ''), '')
    assert.match(own, /^<h2>Research<\/h2><a class="it" id="direction-shop\/orders" href="#goals\?direction=shop\/orders"/)
  }
  // Only what runs or failed has a colour.
  const colours = [...wholeList(at).matchAll(/<span class="st (\w*)">/g)].map(([, kind]) => kind)
  assert.deepEqual([...new Set(colours)].sort(), ['', 'runs'])
  // Shown alone, a Project has its goals with the Topics of others, and a Topic whose goal is not shown is one of the others.
  at.press({ project: 'shop' })
  const shop = researchOf(at)
  assert.ok(shop.includes('  [library] Tax Asking') && !shop.some((line) => /Lend more/.test(line)), shop.join('\n'))
  at.press({ project: 'library' })
  assert.deepEqual(researchOf(at).slice(0, 6), [
    '## Research',
    '[library] Lend more Paused',
    '  No topic yet.',
    'Other topics Asking',
    '  [library] Tax Asking',
    '  [library] Odd ! Questions not read',
  ])
  // Topics of a goal that were left out are counted in the list, where the goal is open beside it there alone.
  const lacking = await page(withGoals((view) => Object.assign(view.learning.research.directions[1], { left: 2 })))
  const two = '! 2 topics are left out: their IDs are not plain.'
  const rows = seen(listLane(lacking('#goals')))
  assert.equal(rows[rows.indexOf('[shop] Fewer <i>lost orders Asking') + 1], two)
  lacking.turn(false)
  assert.equal(seen(lacking(ORDERS_AT)).filter((line) => line === two).length, 1)
  assert.ok(seen(paneOf(lacking(ORDERS_AT))).includes(two))
  // Without any goal it says so.
  const none = await page(withDirections((research) => (research.directions = [])))
  assert.deepEqual(researchOf(none).slice(0, 2), ['## Research', 'No goal yet.'])
})
test('an opened goal has its state and its purpose, and in a line each how far its research is, what came of it with a way to what waits on Home, and the tasks that name it by state; a proposed one leads to Home', async () => {
  const at = await page(withGoals())
  const orders = [
    'shop · approved 31/12/2025',
    'Lose no order <b>.',
    'Research: 1 of 6 points answered, 4 topics, 2 asked now',
    'Results: 3 came of it, 1 waits for you , 1 used',
    'Tasks: 1 running, 1 waiting, 1 next, 1 done',
    '### Topics',
    '[shop] Retries <i> ! In trouble Asking',
    '[library] Tax Asking',
    '[shop] Old 06/01',
    '[shop] Older 05/01',
    // What a session told it, the newest first.
    '### Feedback',
    'Good so far.',
    '09/01',
    'Keep it <u>small.',
    '02/01',
  ]
  const cheap = [
    'shop · proposed',
    'Pay less for each run.',
    'Answer it on Home',
    'Research: 0 of 2 points answered, 1 topic, none asked now',
    'Results: 1 came of it, 1 waits for you , none used',
    '### Topics',
    '[shop] Fresh start 0/2',
  ]
  const books = [
    'library · paused',
    'Research: no points yet, no topic yet, none asked now',
    'Results: none yet',
    'Tasks: 1 next',
    '### Topics',
    'No topic yet.',
  ]
  const lost = '! library/bad<i>.yml is left out: is not a YAML map'
  for (const [hash, title, lines] of [
    [ORDERS_AT, 'Fewer <i>lost orders', orders],
    [CHEAP_AT, 'Cheaper runs', cheap],
    [directionAt('library', 'books'), 'Lend more', [...books, lost]],
  ] as const) {
    at.turn(true)
    assert.deepEqual(seen(at(hash)), ['Work', `# ${title}`, `== ${title}`, ...lines.map((line) => line.replace('###', '##'))], hash)
    assert.equal(at.byId('pj').innerHTML, '', 'it names its Project itself')
    at.turn(false)
    assert.deepEqual(seen(paneOf(at(hash))), [`## ${title}`, ...lines], hash)
    noSkip(at(hash), hash)
    // Nothing is typed or answered there.
    assert.doesNotMatch(paneOf(at(hash)), /<textarea|data-send/)
    // A reload shows it too, and so does coming back from another page.
    at.go(hash)
    byBar(at, 'Home')
    byBar(at, 'Work')
    assert.equal(at.location.hash, hash)
  }
  // Both ways to Home open the thing there.
  for (const [hash, name] of [
    [ORDERS_AT, 'Set a <i>limit'],
    [CHEAP_AT, 'Cheaper runs'],
  ] as const) {
    at.turn(true)
    const [, to] = /href="(#home[^"]*)"/.exec(at(hash))!
    assert.equal(headings(at(plain(to!)))[0], `1 ${name}`)
  }
  // What was not read is no 0, and a number that may be too low has "+".
  const unread = (file: string) => (view: any) => view.learning.research.refused.push({ project: 'shop', file, why: 'x' })
  for (const [change, hash, says] of [
    [
      unread('research/topics/lost.yml'),
      ORDERS_AT,
      /Research: 1 of 6\+ points answered, 4\+ topics, 2 asked now Results: 3\+ came of it, 1\+ wait for you , 1\+ used /,
    ],
    [unread('research/outcomes.yml'), ORDERS_AT, /1 of 6 points answered, 4 topics, 2 asked now Results: 3\+ came of it/],
    [(view) => ((view.learning.research.results = []), unread('research/outcomes.yml')(view)), ORDERS_AT, /Results: not known Tasks/],
    [
      (view) => ((view.learning.research.outlines = []), (view.learning.research.directions[1].topics = []), unread('research/topics')(view)),
      ORDERS_AT,
      /Research: points not known, topics not known, none asked now Results: not known /,
    ],
    [(view) => (view.runningLeft = 1), ORDERS_AT, /2\+ asked now/],
    [(view) => (view.runningLeft = 1), CHEAP_AT, /asked now not known/],
  ] as [(view: any) => void, string, RegExp][])
    assert.match(text((await page(withGoals(change)))(hash)), says)
  // Each way back on a phone, by its link and by the history, with the focus on the row that was pressed.
  const phone = await page(withGoals(), { hash: '#goals' })
  const did: string[] = []
  for (const [row, place, from = '#goals', name = 'Work'] of [
    ['direction-shop/orders', ORDERS_AT],
    ['topic-library/tax', topicAt('library', 'tax'), ORDERS_AT, 'Fewer &#60;i&#62;lost orders'],
    ['task-shop/own', '#goals?task=shop/own'],
    [`now-${ref(26)}`, RETRIES_AT],
  ] as [string, string, string?, string?][]) {
    phone.go(from)
    Object.assign(phone.byId(row), { focus: () => did.push(row) })
    pressRow(phone, row)
    assert.equal(phone.location.hash, place)
    const [, back, says] = /^<p class="back"><a class="rep" href="([^"]*)"><svg.*?<\/svg>(.*?)<\/a>/.exec(phone.byId('view').innerHTML)!
    assert.deepEqual([plain(back!), says], [from, name])
    did.length = 0
    phone.go(from)
    assert.deepEqual(did, [row])
  }
  // A state that is not known, a day that is not there, and a pause.
  for (const [more, says] of [
    [{ state: 'unknown' }, 'shop · state not known'],
    [{ state: 'approved' }, 'shop · approved'],
    [{ state: 'paused', approved: '2026-01-02' }, 'shop · paused'],
  ] as const) {
    const one = await page(withDirections((research) => (research.directions = [{ ...bareGoal, ...more }])))
    assert.ok(text(one(directionAt('shop', 'bare'))).startsWith(`Work Bare ${says} Research: `))
  }
  for (const gone of ['direction=shop/gone', 'direction=shop', 'direction=%/x', 'other=gone', 'other=%'])
    assert.match(text((await page(withDirections(), { hash: `#goals?${gone}` })).byId('view').innerHTML), /^Work Tasks The export /, gone)
})

test('a Topic with an outline shows each point with its state and the changes to it, before its questions and behind its report; a point with an answer opens to the answer, its evidence, what is missing and its sources', async () => {
  const hash = topicAt('shop', 'retries')
  const outline = `
      ## Outline
      How <i>long? Answered
      How often? Partly
      Who waits?
      Partly
      Why?
      Open
      What <i>else?
      Not found
      And then?
      Not known
      ### Changes
      Why? is <i>new
      It was <b>asked.
      08/01
  `
  const at = await page(withDirections(), { hash })
  const lines = seen(at(hash))
  const from = lines.indexOf('## Outline')
  assert.deepEqual(lines.slice(from, lines.indexOf('## Questions')), seenAs(outline))
  assert.ok(from > 0 && from < lines.indexOf('## Questions'))
  noSkip(at(hash), hash)
  // Only a point with an answer is pressed.
  assert.deepEqual(
    [...at(hash).matchAll(/data-point="([^"]*)"/g)].map(([, key]) => key),
    ['shop/retries/0', 'shop/retries/1'],
  )
  pressRow(at, 'point-shop/retries/0')
  reads(
    at.dialog().innerHTML,
    `
    ## How <i>long?
    Retries <i> · shop · Answered
    Answer: A <b>minute.
    Evidence: Low
    One <i>source.
    No trial.
    Missing: A <u>trial.
    Sources:
    example.com
    example.org
  `,
  )
  assert.match(at.dialog().innerHTML, /<a href="https:\/\/example\.org\/c" title="https:\/\/example\.org\/c">example\.org<\/a>/)
  assert.equal(text(at.press({ point: 'shop/retries/1' })), 'How often? Retries <i> · shop · Partly Answer: Twice. Evidence: Not known')
  at.dialog().close()
  // Behind a report it is the first part, with its number and an address.
  const report = await page(withDirections(undefined, NOTE), { hash })
  assert.match(text(report(hash).split('<div class="beh"')[1]!), /^[^>]*> Outline 6 Questions 1\+ Answers 1 Learned 3 Asked now /)
  const part = seen(report(`${hash}&part=outline`))
  assert.deepEqual(part.slice(part.indexOf('## Outline')), seenAs(outline))
  // One that has only an outline is there with its title and its points, and one without an outline has no such part.
  assert.match(
    text(at(topicAt('shop', 'fresh'))),
    /^Cheaper runs Fresh start shop No report yet\. Results Operations Start it Outline First\? Open Second\? Open$/,
  )
  assert.doesNotMatch(text(at(topicAt('shop', 'formats'))), /Outline|Results/)
  const none = await page(withDirections((research) => Object.assign(research.outlines[1], { points: [] })))
  assert.match(text(none(topicAt('shop', 'fresh'))), / Outline No points yet\.$/)
  assert.ok(topicRows(wholeList(none)).includes('Fresh start No points yet'))
})

test('what came of a report stands below it under "What came of it", and without a report in its place under "Results", first what is still proposed', async () => {
  const hash = topicAt('shop', 'retries')
  const results = `
      Development, evidence low
      Set a <i>limit
      It <b>holds.
      Lost <u>orders
      Kind not known, evidence not known
      Was used
      Used
      Insight
      Known later
      State not known
  `
  for (const phone of [true, false]) {
    const at = await page(withDirections(undefined, NOTE), { hash })
    at.turn(phone, 1440)
    const html = at(hash)
    const own = html.split(/<h[23] class="hh">What came of it<\/h[23]>/)[1]!
    assert.deepEqual(seen(own.split('<section id="sources"')[0]!), seenAs(results))
    noSkip(html, hash)
    // The measure and the kind are small and dim, and what is to be done is strong.
    for (const part of ['<p class="d">Development, evidence low</p>', '<b>Set a &#60;i&#62;limit</b>', '<p class="d">Lost &#60;u&#62;orders</p>'])
      assert.ok(html.includes(part), part)
  }
  const bare = seen((await page(withDirections()))(hash))
  assert.deepEqual(bare.slice(bare.indexOf('No report yet.'), bare.indexOf('## Outline')), ['No report yet.', '## Results', ...seenAs(results)])
})

test('what of a direction, an outline or the results was not read is told as not known, with why, on the list, on a direction and on a Topic', async () => {
  const why = 'title is no <b>text'
  const file = (name: string, project = 'shop') => ({ project, file: `research/${name}`, why })
  const [orders, retries, formats] = [directionAt('shop', 'orders'), topicAt('shop', 'retries'), topicAt('shop', 'formats')]
  const left = (name: string) => `shop/research/${name} is left out: ${why}`
  for (const [change, hash, says, never] of [
    // The Topics of a goal that was not read stand apart, and none is told as having no goal.
    [
      (research) => ((research.directions = []), research.refused.push(file('directions/orders.yml'))),
      '#goals',
      `Goals not known. Other topics `,
      'No goal yet',
    ],
    [
      (research) => ((research.directions = []), research.more.push({ project: 'shop', part: 'research/directions', count: 1 })),
      '#goals?other',
      'Goal not known Formats ',
    ],
    [(research) => research.more.push({ project: 'shop', part: 'research/directions', count: 1 }), '#goals', '1 file of shop/research/directions is not read.'],
    // An outline that was not read has the sign in the row of its Topic, and may be of any direction.
    [(research) => (research.outlines.shift(), research.refused.push(file('topics/retries.yml'))), '#goals', 'Asking', 'left out: title'],
    [(research) => (research.outlines.shift(), research.refused.push(file('topics/retries.yml'))), '#goals?other', 'Retries <i> Outline not read, in trouble'],
    [
      (research) => (research.outlines.shift(), research.refused.push(file('topics/retries.yml'))),
      retries,
      `Outline Not known. ${left('topics/retries.yml')} Questions`,
    ],
    [
      (research) => (research.outlines.shift(), research.refused.push(file('topics/retries.yml'))),
      orders,
      `Tasks: not known Topics Tax Asking Old 06/01 Older 05/01 ${left('topics/retries.yml')}`,
    ],
    // A goal says it as the list does.
    ...['topics/lost.yml', 'outcomes.yml'].flatMap((name) =>
      ['#goals', orders].map((hash) => [(research: any) => void research.refused.push(file(name)), hash, left(name)] as const),
    ),
    // A Topic whose ID is no plain one is left out of its goal, and counted.
    [(research) => Object.assign(research.directions[1], { left: 1 }), orders, '1 topic is left out: its ID is not plain.'],
    [
      (research) => (Object.assign(research, { outlines: [] }), Object.assign(research.directions[1], { topics: [] }), research.refused.push(file('topics'))),
      orders,
      `topics not known, none asked now Results: not known Tasks: not known Topics Topics not known. ${left('topics')}`,
      'no topic yet',
    ],
    [(research) => research.refused.push(file('topics')), formats, `Outline Not known. ${left('topics')}`],
    [
      (research) => research.more.push({ project: 'shop', part: 'research/topics', count: 2 }),
      formats,
      'Outline Not known. 2 files of shop/research/topics are not read.',
    ],
    [(research) => research.refused.push(file('topics', 'library')), formats, 'Formats', 'Outline'],
    // Results that were not read may be of each Topic of the Project.
    [(research) => ((research.results = []), research.refused.push(file('outcomes.yml'))), retries, `Results Not known. ${left('outcomes.yml')} Outline`],
    [(research) => research.left.push({ project: 'shop', count: 2 }), retries, 'State not known 2 results of shop/research/outcomes.yml are left out. Outline'],
    [(research) => research.left.push({ project: 'shop', count: 1 }), '#goals', '1 result of shop/research/outcomes.yml is left out.'],
    [(research) => research.left.push({ project: 'library', count: 1 }), formats, 'Formats', 'Results'],
    [
      (research) => Object.assign(research, { directions: [], outlines: [], results: [], refused: [{ project: 'shop', file: 'research', why }] }),
      '#goals',
      `shop/research is left out: ${why}`,
    ],
  ] as [(research: any) => void, string, string, string?][]) {
    const at = await page(withDirections(change))
    const shown = text(at(hash))
    assert.ok(shown.includes(says), `${says}: ${shown}`)
    if (never) assert.ok(!shown.includes(never), `${never}: ${shown}`)
  }
})

/**
 * The page on a Host home of its own, whose presses the code of the server takes, and `shown` what its view then says: directions,
 * a Topic of another Project, and results of each kind. Each press is a second after the one before.
 */
const answering = (t: TestContext) => {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-a-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const put = (path: string, value: object) => {
    mkdirSync(dirname(join(home, 'projects', path)), { recursive: true })
    writeFileSync(join(home, 'projects', path), JSON.stringify(value))
  }
  const result = (id: string, kind: string, state = 'proposed', done_at?: string) => ({
    id,
    topic: 'retries',
    kind,
    what: `Take <b>${id}`,
    state,
    at: '2026-01-10',
    done_at,
  })
  put('shop/research/directions/cheap.yml', { title: 'Cheaper <i>runs', goal: 'Pay less.', state: 'proposed' })
  put('shop/research/directions/orders.yml', {
    title: 'Fewer lost orders',
    state: 'approved',
    topics: ['library/tax'],
    feedback: [{ at: '2026-01-02', text: 'Keep it small.' }],
  })
  put('shop/research/topics/retries.yml', {
    title: 'Retries',
    direction: 'orders',
    points: [{ ask: 'How long?', state: 'open' }],
    feedback: [{ at: '2026-01-03', text: 'Shorter.' }],
  })
  put('shop/research/outcomes.yml', [
    result('O1', 'insight'),
    result('O2', 'development'),
    result('O3', 'operations'),
    result('O4', 'development', 'done'),
    result('O5', 'later'),
    result('O6', 'operations', 'done', '2026-01-02T08:00:00Z'),
    result('O7', 'operations', 'done', '2026-01-12T08:00:00Z'),
    result('O8', 'insight', 'done', '2026-01-02T08:00:00Z'),
  ])
  put('library/learning/tax.yml', { topic: 'tax', title: 'Tax' })
  mkdirSync(join(home, 'projects/library/research'))
  const clock = { now: Date.parse(AT) }
  const kept = createFeedback(home, { now: () => (clock.now += 1000) })
  const base = researched()
  delete base.learning
  const shown: any = Object.defineProperties(base, {
    learning: { enumerable: true, get: () => kept.shown().learning },
    feedback: { enumerable: true, get: () => ({ token: 'made-up', ...kept.shown().feedback }) },
  })
  const sent: any[] = []
  const feedback = async ({ token, ...body }: any): Promise<{ status: number; body: any }> => {
    sent.push(body)
    assert.equal(token, 'made-up')
    const [status, got] = await kept.press(body, async () => new Set())
    return { status, body: 'learning' in got ? { ...got, feedback: { token, ...got.feedback } } : got }
  }
  /** The program refuses all that waits, for a reason of its own. */
  const refuse = () => {
    const inbox = join(home, 'projects/shop/research/inbox')
    mkdirSync(join(inbox, 'refused'), { recursive: true })
    for (const name of readdirSync(inbox).filter((one) => one.endsWith('.json'))) {
      const taken = { at: new Date(clock.now).toISOString(), result: 'refused', why: 'made-up reason' }
      writeFileSync(join(inbox, 'refused', name), JSON.stringify({ ...JSON.parse(readFileSync(join(inbox, name), 'utf8')), taken }))
      rmSync(join(inbox, name))
    }
    clock.now += 60_000
  }
  return { home, shown, sent, feedback, refuse, put }
}
type Opened = Awaited<ReturnType<typeof page>>
/** The buttons that send, or bring those back, in their order, each with its look where it has one. */
const answerButtons = (html: string) =>
  [...html.matchAll(/<button(?: class="(\w+)")? id="[^"]*" data-(?:send|change)="[^"]*">([^<]*)</g)].map(([, look, words]) =>
    look ? `${words} ${look}` : words!,
  )
/** Type in the field of this key, as a browser tells it. */
const types = (at: Opened, draft: string, value: string) => at.emit('input', { dataset: { draft }, value })
/** What the first field of the page has as it was drawn. */
const fieldOf = (html: string) => plain(/<textarea[^>]*>\n([\s\S]*?)<\/textarea>/.exec(html)?.[1] ?? assert.fail('there is no field'))
/** One press, and the moment after it in which what came in its place takes none. */
const sends = async (at: Opened, id: string) => {
  pressRow(at, `send-${id}`)
  await at.settle()
  await at.later()
}
const [ORDERS_AT, CHEAP_AT, RETRIES_AT] = [directionAt('shop', 'orders'), directionAt('shop', 'cheap'), topicAt('shop', 'retries')]
const ASK = 'or ask the Coordinator in your chat.'
const DROP_O2 = {
  project: 'shop',
  kind: 'answer',
  outcome: 'O2',
  topic: 'retries',
  said: 'dropped',
  shown: { title: 'Take <b>O2', words: 'Drop', state: 'proposed' },
}

test('a goal is paused and approved on its page, which says so at once and after a new view, and a Topic is told there what the operator thinks of it, with a text as letters', async (t) => {
  const { home, shown, sent, feedback, refuse, put } = answering(t)
  const at = await page(shown, { hash: openAt('wait-direction-shop/cheap'), feedback })
  // A proposed one is answered on Home.
  assert.deepEqual(answerButtons(at.byId('view').innerHTML), ['Approve fill', 'Not now'])
  await sends(at, 'pause shop/cheap')
  at(CHEAP_AT)
  /** What the page says, which a page that is opened anew says too. */
  const says = async () => {
    const fresh = await page(shown, { hash: at.location.hash, feedback })
    assert.deepEqual(seen(fresh.byId('view').innerHTML), seen(at.byId('view').innerHTML), 'a new view says the same')
    return text(at.byId('view').innerHTML)
  }
  assert.match(await says(), /shop · paused Pay less\. Approve Research: /)
  assert.ok(researchOf(at).includes('[shop] Cheaper <i>runs Paused'))
  at(CHEAP_AT)
  await sends(at, 'approve shop/cheap')
  assert.match(await says(), /shop · approved 15\/01 Pay less\. Pause Research: /)
  assert.deepEqual(answerButtons(at(CHEAP_AT)), ['Pause quiet'])
  await sends(at, 'pause shop/cheap')
  assert.match(await says(), /shop · paused/)
  const title = 'Cheaper <i>runs'
  assert.deepEqual(sent, [
    { project: 'shop', kind: 'pause', direction: 'cheap', shown: { title, words: 'Not now', state: 'proposed' } },
    { project: 'shop', kind: 'approve', direction: 'cheap', shown: { title, words: 'Approve', state: 'paused' } },
    { project: 'shop', kind: 'pause', direction: 'cheap', shown: { title, words: 'Pause', state: 'approved' } },
  ])
  // Feedback stands above what was said before, and the field is empty again.
  const hash = topicAt('shop', 'retries')
  at(hash)
  types(at, 'topic shop/retries', 'Why <u>twice?')
  await sends(at, 'topic shop/retries')
  assert.match(await says(), /Feedback Send Why <u>twice\? 15\/01 Shorter\. 03\/01 Outline /)
  assert.doesNotMatch(at.byId('view').innerHTML, /<u>twice/)
  assert.equal(fieldOf(at.byId('view').innerHTML), '')
  assert.deepEqual(sent.at(-1), {
    project: 'shop',
    kind: 'feedback',
    topic: 'retries',
    text: 'Why <u>twice?',
    shown: { title: 'Retries', words: 'Send', state: '1 open' },
  })
  const report = await page({ ...withDirections(undefined, NOTE), feedback: shown.feedback })
  assert.match(text(report(hash)), / Feedback Send Why <u>twice\? 15\/01 Outline .* State not known Sources /)
  noSkip(report(hash), 'a report with feedback')
  // A Project without the folder takes none.
  assert.doesNotMatch(at(topicAt('My Shop', 'my-shop-runs')), /<textarea|data-send/)
  // What the program refused is told there, by the words that stood on the button, whatever stands there now, with the text that was said.
  await feedback({ ...DROP_O2, token: 'made-up' })
  put('shop/research/topics/limits.yml', { title: 'Limits' })
  // What was said of a goal in a session is kept too where it was refused, though the page has no field for it.
  const onGoal = {
    kind: 'feedback',
    direction: 'orders',
    text: 'More <b>detail & less',
    shown: { title: 'Fewer lost orders', words: 'Send', state: 'approved' },
  }
  await feedback({ token: 'made-up', project: 'shop', ...onGoal })
  const limits = { kind: 'feedback', topic: 'limits', text: 'Too <u>wide', shown: { title: 'Limits', words: 'Send', state: '' } }
  await feedback({ token: 'made-up', project: 'shop', ...limits })
  refuse()
  const told = await page(shown, { hash: CHEAP_AT, feedback })
  const ofCheap = openAt('wait-direction-shop/cheap')
  assert.ok(text(told(ofCheap)).includes(`“Pause” was not carried out. Press it again, ${ASK} Approve Not now`), text(told(ofCheap)))
  assert.ok(text(told(ORDERS_AT)).includes(`“Send” was not carried out. Press it again, ${ASK} More <b>detail & less Pause Research: `))
  assert.ok(text(told(hash)).includes(`Feedback “Send” was not carried out. Press it again, ${ASK} Why <u>twice? Send Shorter.`))
  assert.doesNotMatch(told(ofCheap) + told(ORDERS_AT) + told(hash), /made-up reason|<u>twice/)
  // Where the thing is gone the list tells it under the Project, once, with the text; what is still there is told at its thing alone.
  assert.doesNotMatch(text(told('#goals')), /not carried out/)
  put('shop/research/outcomes.yml', [])
  for (const path of ['directions/cheap', 'directions/orders', 'topics/limits']) rmSync(join(home, `projects/shop/research/${path}.yml`))
  told.press({ now: '1' })
  await told.settle()
  const list = text(told('#goals'))
  for (const [words, name, said] of [
    ['Pause', 'the direction “Cheap”', ''],
    ['Send', 'the direction “Orders”', ' More <b>detail & less'],
    ['Send', 'the topic “Limits”', ' Too <u>wide'],
    ['Drop', 'a result of “Retries”', ''],
  ])
    assert.equal(
      list.split(`“${words}” for ${name} was not carried out, and it is not on the page now. Ask the Coordinator in your chat.${said}`).length,
      2,
      list,
    )
  assert.doesNotMatch(told('#goals'), /made-up reason|<u>wide|twice/)
})

test('"New direction" above the goals asks for the Project and the question, and stands as a row "Starting" at once and after a new view; one that the program refused keeps its text there', async (t) => {
  const { shown, sent, feedback, refuse } = answering(t)
  const at = await page(shown, { hash: '#goals', feedback })
  assert.deepEqual(researchOf(at).slice(0, 2), ['## Research', 'New direction'])
  const dialog = at.press({ begin: '1' })
  assert.deepEqual(seen(dialog), ['## New direction', 'library shop', 'What do you want to find out?', 'Start'])
  assert.match(dialog, /<label for="goal">What do you want to find out\?<\/label><textarea id="goal"/)
  // It is not sent without a Project, and says so where the press was.
  types(at, 'start', 'Why do <i>orders\nget lost?')
  at.press({ send: 'start' })
  await at.settle()
  assert.deepEqual([sent.length, at.byId('lsaid').textContent, at.byId('lsaid').className], [0, 'Choose a Project, then press Start again.', 'bad'])
  const chosen: string[] = []
  const choices = ['library', 'shop'].map((into) => ({ dataset: { into }, setAttribute: (_: string, on: boolean) => void chosen.push(`${into} ${on}`) }))
  at.found.set('button[data-into]', choices)
  at.press({ into: 'shop' })
  assert.deepEqual(chosen, ['library false', 'shop true'])
  // Closed and opened again it has what was typed and chosen.
  at.dialog().close()
  assert.equal(fieldOf(at.press({ begin: '1' })), 'Why do <i>orders\nget lost?')
  assert.match(at.dialog().innerHTML, /data-into="shop" aria-pressed="true"/)
  at.press({ send: 'start' })
  await at.settle()
  const asked = { title: 'New direction', words: 'Start', state: '' }
  assert.deepEqual(sent, [{ project: 'shop', kind: 'direction', goal: 'Why do <i>orders\nget lost?', shown: asked }])
  assert.equal(at.dialog().open, false)
  for (const one of [at, await page(shown, { hash: '#goals', feedback })])
    assert.deepEqual(
      researchOf(one)
        .filter((line) => /orders/.test(line))
        .map((line) => line.replace(/ (?:Asking|\d+\/\d+|No points yet)$/, '')),
      ['[shop] Why do <i>orders get lost? Starting', '[shop] Fewer lost orders'],
    )
  assert.equal(fieldOf(at.press({ begin: '1' })), '', 'the field is empty for the next')
  refuse()
  const told = await page(shown, { hash: '#goals', feedback })
  const html = told('#goals')
  assert.ok(text(html).includes(`shop This direction was not started. Copy your text to start it again, ${ASK} Why do <i>orders get lost? `), text(html))
  assert.match(html, /<p class="note">Why do &#60;i&#62;orders\nget lost\?<\/p>/, 'whole, with its lines')
  assert.doesNotMatch(html, /Starting|made-up reason/)
  // With one Project chosen on the page, that is the one of the dialog, also where another was chosen there before.
  told.press({ project: 'library' })
  assert.match(told.press({ begin: '1' }), /data-into="library" aria-pressed="true"/)
  told.press({ into: 'shop' })
  told.dialog().close()
  assert.match(told.press({ begin: '1' }), /data-into="library" aria-pressed="true"[\s\S]*data-into="shop" aria-pressed="false"/)
})

test('a result that is proposed has its answers below it, of which only Approve is filled; one that was answered says so and brings them back with Change, and one that is done asks whether it was used, and counts as not used after seven days; the answers of each kind in each state are those that the Host takes', async (t) => {
  const { shown, sent, feedback, refuse, put } = answering(t)
  const hash = topicAt('shop', 'retries')
  const at = await page(shown, { hash, feedback })
  /** What stands of the result: its words, and then each button. */
  const came = (id: string, one: Opened = at) => {
    const [, from] = one(hash).split(`id="result-shop/retries/${id}">`)
    const html = from!.split('<div class="came"')[0]!.split('</section>')[0]!
    return [text(html.split('<p class="row')[0]!), ...answerButtons(html)]
  }
  const all = ['Approve fill', 'Later', 'Drop']
  assert.deepEqual(came('O1'), ['Insight Take <b>O1', 'Use', 'Drop'])
  assert.deepEqual(came('O2'), ['Development Take <b>O2', ...all])
  assert.deepEqual(came('O3'), ['Operations Take <b>O3', ...all])
  const built = ['Used', 'Not used']
  assert.deepEqual(came('O4'), ['Development Take <b>O4 Done', ...built])
  assert.deepEqual(came('O6'), ['Operations Take <b>O6 Not used', ...built])
  assert.deepEqual(came('O7'), ['Operations Take <b>O7 Done', ...built])
  assert.deepEqual(came('O8'), ['Insight Take <b>O8 Done'])
  // Of a kind that the page does not know, the answers are not known either.
  assert.deepEqual(came('O5'), ['Kind not known Take <b>O5'])
  for (const [id, kind, said, words, state, before] of [
    ['O1', 'Insight', 'used', 'Use', 'Used', 'proposed'],
    ['O1', 'Insight', 'dropped', 'Drop', 'Dropped', 'used'],
    ['O2', 'Development', 'approved', 'Approve', 'Approved', 'proposed'],
    ['O2', 'Development', 'later', 'Later', 'Later', 'approved'],
    ['O2', 'Development', 'dropped', 'Drop', 'Dropped', 'later'],
    ['O4', 'Development', 'unused', 'Not used', 'Not used', 'done'],
    ['O4', 'Development', 'used', 'Used', 'Used', 'unused'],
    ['O6', 'Operations', 'used', 'Used', 'Used', 'done'],
  ] as const) {
    if (before !== 'proposed' && before !== 'done') {
      pressRow(at, `change-shop/retries/${id}`)
      await at.later()
      assert.deepEqual(came(id).slice(1), { O1: ['Use', 'Drop'], O2: all, O4: built, O6: built }[id], 'Change brings them back')
    }
    await sends(at, `${said} shop/retries/${id}`)
    const now = [`${kind} Take <b>${id} ${state}`, 'Change quiet']
    assert.deepEqual(came(id), now)
    assert.deepEqual(came(id, await page(shown, { hash, feedback })), now, 'in a new view')
    const stood = { title: `Take <b>${id}`, words, state: before }
    assert.deepEqual(sent.at(-1), { project: 'shop', kind: 'answer', outcome: id, topic: 'retries', said, shown: stood })
  }
  refuse()
  const told = await page(shown, { hash, feedback })
  assert.ok(text(told(hash)).includes(`Take <b>O2 Approve Later Drop “Drop” was not carried out. Press it again, ${ASK}`), text(told(hash)))
  // The page draws from its own copy of the answers: each button, by its answer and its word, is one that the Host takes, and none is missing.
  const states = ['proposed', 'approved', 'later', 'dropped', 'done', 'used', 'unused', 'unknown']
  const each = ['insight', 'development', 'operations', 'unknown'].flatMap((kind) => states.map((state) => ({ id: `${kind}-${state}`, kind, state })))
  put(
    'shop/research/outcomes.yml',
    each.map((one) => ({ ...one, topic: 'retries', what: 'Known', at: '2026-01-10' })),
  )
  const drawn = await page(shown, { hash, feedback })
  for (const one of each) {
    const key = `shop/retries/${one.id}`
    const html = () => drawn(hash).split(`id="result-${key}">`)[1]!.split('<div class="came"')[0]!.split('</section>')[0]!
    if (html().includes(`id="change-${key}"`)) {
      pressRow(drawn, `change-${key}`)
      await drawn.later()
    }
    const buttons = [...html().matchAll(/ data-(?:send|change)="([^"]*)">([^<]*)</g)].map(([, press, word]) => [press, word])
    const takes = Object.entries(resultTakes(one)).map(([said, word]) => [`${said} ${key}`, word])
    assert.deepEqual(buttons, takes, one.id)
  }
})

test('the second half of a double press does nothing where another button came in the place of the pressed one, and a press a moment later does what it says', async (t) => {
  const { shown, sent, feedback, put } = answering(t)
  put('shop/research/directions/cheap.yml', { title: 'Cheaper <i>runs', goal: 'Pay less.', state: 'paused' })
  let answer: typeof feedback = feedback
  const at = await page(shown, { hash: CHEAP_AT, feedback: (body: any) => answer(body) })
  /** A press whose answer comes at once, and one on what then stands in its place. */
  const twice = async (first: string, second: string) => {
    for (const id of [first, second]) {
      pressRow(at, id)
      await at.settle()
    }
  }
  const state = () => shown.learning.research.directions.find((one: any) => one.direction === 'cheap').state
  await twice('send-approve shop/cheap', 'send-pause shop/cheap')
  assert.deepEqual([sent.length, state()], [1, 'approved'])
  assert.deepEqual(at.delays.slice(-1), [600])
  // Another thing takes a press all the while.
  at(ORDERS_AT)
  pressRow(at, 'send-pause shop/orders')
  await at.settle()
  assert.equal(sent.length, 2)
  await at.later()
  at(CHEAP_AT)
  await sends(at, 'pause shop/cheap')
  assert.deepEqual([sent.length, state()], [3, 'paused'])
  // The same where the press was kept and its answer was lost, so that the next view brings the other button.
  answer = async (body) => {
    await feedback(body)
    throw new TypeError('lost')
  }
  await twice('send-approve shop/cheap', 'send-pause shop/cheap')
  assert.deepEqual([sent.length, state()], [4, 'approved'])
  answer = feedback
  await at.later()
  // A text that was sent is not asked for again.
  at(topicAt('shop', 'retries'))
  types(at, 'topic shop/retries', 'Good.')
  await twice('send-topic shop/retries', 'send-topic shop/retries')
  assert.equal(sent.pop().text, 'Good.')
  assert.equal(sent.length, 4)
  await at.later()
  // Below a result Change comes in the place of its answers, and they in the place of Change.
  const buttons = () => answerButtons(at(topicAt('shop', 'retries')).split('id="result-shop/retries/O1">')[1]!.split('<div class="came"')[0]!)
  buttons()
  await twice('send-used shop/retries/O1', 'change-shop/retries/O1')
  assert.deepEqual([sent.length, buttons()], [5, ['Change quiet']])
  await at.later()
  await twice('change-shop/retries/O1', 'send-dropped shop/retries/O1')
  assert.deepEqual([sent.length, buttons()], [5, ['Use', 'Drop']])
  await at.later()
  await sends(at, 'dropped shop/retries/O1')
  assert.deepEqual([sent.length, sent.at(-1).said, buttons()], [6, 'dropped', ['Change quiet']])
})

/** Two Topics of a direction and one of none, with results of each kind and level, the newest first. */
const manyResults = (put: (path: string, value: object) => void) => {
  put('shop/research/topics/limits.yml', { title: 'Limits <i>of all', direction: 'orders' })
  const result = (id: string, topic: string, kind: string, level?: string) => ({
    id,
    topic,
    kind,
    what: `Take <b>${id}`,
    state: 'proposed',
    at: '2026-01-10',
    level,
  })
  put('shop/research/outcomes.yml', [
    result('I1', 'retries', 'insight', 'high'),
    result('N1', 'retries', 'development'),
    result('V1', 'limits', 'operations', 'very low'),
    result('L1', 'retries', 'development', 'low'),
    result('M1', 'limits', 'development', 'moderate'),
    result('H1', 'limits', 'operations', 'high'),
    result('A1', 'alone', 'development', 'low'),
    result('A2', 'alone', 'operations', 'high'),
    result('A3', 'alone', 'insight', 'high'),
  ])
}
/** The results that a page shows, in their order. */
const cameIds = (at: Opened) => [...at.byId('view').innerHTML.matchAll(/ id="result-[^"]*\/([^"/]*)"/g)].map(([, id]) => id)
/** The rows of Home, each with its name and its word, also those that say how many more there are. */
const homeRows = (at: Opened) => {
  const all = seen(at('#home'))
  return all.slice(all.indexOf('== What waits for you, and the Accounts') + 1, all.indexOf('## Accounts'))
}
/** How many things wait, as the heading of Home says it. */
const homeCount = (at: Opened) => Number(/^(\d+) things? for you/.exec(text(at('#home')))?.[1] ?? 0)

/** A result that was built at this time. */
const built = (id: string, topic: string, done_at?: string, more: object = {}) => ({
  ...{ id, topic, kind: 'development', what: `Built ${id}`, state: 'done', at: '2026-01-01', done_at },
  ...more,
})

test('Home has one row for each thing that waits, what stops work first and of the results those whose seven days end first, with a goal of more than three results as three and "N more", which a press opens; its number counts them all', async (t) => {
  const { home, shown, feedback, put } = answering(t)
  manyResults(put)
  const file = join(home, 'projects/shop/research/outcomes.yml')
  const proposed = JSON.parse(readFileSync(file, 'utf8'))
  const late = built('B2', 'alone', '2026-01-10T08:00:00Z')
  const soon = built('B1', 'alone', '2026-01-09T08:00:00Z', { kind: 'operations' })
  put('shop/research/outcomes.yml', [
    ...proposed,
    late,
    soon,
    built('B3', 'retries'),
    // None of these waits: its seven days are over, it has its word, it is an insight, or it is in another state.
    built('X1', 'alone', '2026-01-08T08:59:59Z'),
    built('X2', 'alone', '2026-01-10T08:00:00Z', { state: 'used' }),
    built('X3', 'alone', '2026-01-10T08:00:00Z', { kind: 'insight' }),
    built('X4', 'alone', undefined, { state: 'approved' }),
  ])
  const at = await page(shown, { feedback })
  const first = ['Gemini 2 Sign in', '[shop] Keep the old import command? Question', '[shop] Built B1 Used?', '[shop] Built B2 Used?', '[shop] Built B3 Used?']
  const direction = '[shop] Cheaper <i>runs Direction'
  const some = ['[shop] Take <b>H1 Result', '[shop] Take <b>M1 Result', '[shop] 3 more', '[shop] Take <b>A2 Result', '[shop] 1 more']
  assert.deepEqual(homeRows(at), [...first, ...some, direction])
  // Against the files: the sign-in and the question are of the Host, and the rest is counted here in what was written.
  const held = JSON.parse(readFileSync(file, 'utf8')).filter(({ id }: any) => !/^[XI]|^A3/.test(id))
  const directions = readdirSync(join(home, 'projects/shop/research/directions')).filter((name) => name === 'cheap.yml')
  assert.deepEqual([held.length, directions.length, homeCount(at)], [10, 1, 13])
  // A press on "more" opens the rest in the list, in their place.
  pressRow(at, 'rest-direction-shop/orders')
  pressRow(at, 'rest-other-shop')
  const all = ['H1', 'M1', 'L1', 'V1', 'N1', 'A2', 'A1'].map((id) => `[shop] Take <b>${id} Result`)
  assert.deepEqual([homeRows(at), homeCount(at)], [[...first, ...all, direction], 13])
  assert.equal(new Set(waiting(at('#home')).map(({ id }) => id)).size, 13, 'each has an ID of its own')
  // Exactly three have no such row.
  put(
    'shop/research/outcomes.yml',
    proposed.filter(({ id }: any) => ['H1', 'M1', 'L1'].includes(id)),
  )
  assert.deepEqual(homeRows(await page(shown, { feedback })).slice(2, -1), all.slice(0, 3))
  // Two with the same ID, which no press can name, are two rows, and each opens without a button.
  put('shop/research/outcomes.yml', [late, late])
  const twins = await page(shown, { feedback })
  const same = waiting(twins()).filter(({ word }) => word === 'Used?')
  assert.equal(new Set(same.map(({ id }) => id)).size, 2)
  for (const { id } of same) assert.match(twins(openAt(id)), /<h1>Built B2<\/h1>(?![\s\S]*data-send)/)
  // An insight alone waits for nobody. With a Project chosen only what is of it stands there.
  put('shop/research/outcomes.yml', [{ id: 'I1', topic: 'retries', kind: 'insight', what: 'Known', state: 'proposed', at: '2026-01-10' }])
  put('library/research/outcomes.yml', [built('L9', 'tax', '2026-01-10T08:00:00Z')])
  const other = await page(shown, { feedback })
  other.press({ project: 'library' })
  assert.deepEqual(homeRows(other), ['Gemini 2 Sign in', '[library] Built L9 Used?'])
  // Its goal is named, also where that is of the Project that is not shown.
  assert.match(text(other(openAt('wait-result-library/tax/L9'))), /^Home Built L9 Fewer lost orders Development/)
  // Where some were not read, Home does not say that nothing waits.
  const none = (answer: any) => {
    quiet(answer)
    answer.operator.asked.items = []
    answer.operator.signedOut.items = []
  }
  const empty = { ...made(none, noAccounts), unknown: [] }
  assert.match(text((await page(empty))()), /^Nothing waits for you/)
  put('library/research/outcomes.yml', [])
  put('shop/research/outcomes.yml', { no: 'list' })
  assert.match(
    text((await page({ ...empty, learning: { ...shown.learning, research: { ...shown.learning.research, directions: [] } } }))()),
    /^Not known what waits Something more may wait Some directions or results of research were not read/,
  )
})

test('where the presses that wait cannot be read, Home and the page of a Topic say so, and a fault of those that were taken does not concern Home', async (t) => {
  const { home, shown, feedback, put } = answering(t)
  const inbox = join(home, 'projects/shop/research/inbox')
  const says = 'Some of your answers on research were not read, and stand here as not given.'
  const hash = topicAt('shop', 'retries')
  const result = 'shop/research/inbox is left out: the directory inbox is a link to another place, or no directory'
  const told = async () => {
    const at = await page(shown, { feedback })
    const on = [at(), at(hash), at(topicAt('library', 'tax'))].map(text)
    at.press({ project: 'library' })
    return [on, text(at())] as const
  }
  await feedback({ ...DROP_O2, token: 'made-up' })
  const [before] = await told()
  assert.doesNotMatch(before.join(), /not read, and stand|left out/)
  mkdirSync(join(inbox, 'refused'))
  for (const part of ['taken', 'refused/p.json']) symlinkSync(home, join(inbox, part))
  const [[calm, topic]] = await told()
  assert.ok(!calm!.includes(says), calm)
  assert.match(topic!, /shop\/research\/inbox\/refused\/p\.json is left out: is a link or no file/)
  // One file that waits, then the whole folder.
  put('shop/research/inbox/p.json', { no: 'press' })
  assert.ok((await told())[0][0]!.includes(says))
  rmSync(inbox, { recursive: true })
  symlinkSync(home, inbox)
  const [[now, there, other], elsewhere] = await told()
  assert.match(now!, /Take <b>O2 Result/, 'the result that was answered waits again')
  assert.equal(now!.split(says).length, 2, now)
  assert.equal(there!.split(result).length, 2, there)
  assert.ok(!other!.includes('left out') && !elsewhere.includes(says), 'another Project')
})

/** A view with the research of `shown`, read anew each time, and nothing else that waits. */
const alone = (shown: any) =>
  Object.defineProperties(
    { ...made((answer) => (quiet(answer), (answer.operator.signedOut.items = [])), noAccounts), unknown: [] },
    { learning: { enumerable: true, get: () => shown.learning }, feedback: { enumerable: true, get: () => shown.feedback } },
  )

test('a result and a direction are answered beside the list of Home with their buttons: the row stays with its new word until the next read, the next thing opens, and the second half of the press does nothing there', async (t) => {
  const { shown, sent, feedback, put } = answering(t)
  put('shop/research/outcomes.yml', [
    built('B1', 'retries', '2026-01-09T08:00:00Z', { why: 'It <b>holds.', measure: 'Lost orders', level: 'low' }),
    built('B2', 'retries'),
    { id: 'P1', topic: 'retries', kind: 'operations', what: 'Set a limit. It is `low`.', state: 'proposed', at: '2026-01-10' },
  ])
  let answer: typeof feedback = feedback
  const at = await page(shown, { feedback: (body: any) => answer(body) })
  at.turn(false)
  const html = () => at.byId('view').innerHTML
  const pane = () => seen(paneOf(html()))
  const rows = (...words: string[]) => [
    'Gemini 2 Sign in',
    '[shop] Keep the old import command? Question',
    ...['Built B1', 'Built B2', 'Set a limit', 'Cheaper <i>runs'].map((name, n) => `[shop] ${name} ${words[n]}`),
  ]
  const list = () => homeRows(at).map((line) => line.replace('> ', ''))
  const open = ['Used?', 'Used?', 'Result', 'Direction']
  assert.deepEqual([list(), homeCount(at)], [rows(...open), 6])
  pressRow(at, 'wait-result-shop/retries/B1')
  const buttons = 'Used Not used'
  const says = ['[shop] Fewer lost orders', '## Built B1', 'Development, evidence low', 'It <b>holds.', 'Lost orders', 'Done', 'Open its topic', buttons]
  assert.deepEqual(pane(), [...says, 'Without an answer it counts as not used on 16/01.'])
  // The link opens its Topic with the result in view, but not where a key that is held opens it elsewhere.
  const did: string[] = []
  Object.assign(at.byId('result-shop/retries/B1'), { scrollIntoView: () => did.push('in view'), focus: () => did.push('focus') })
  pressLink(at, 'Open its topic', { ctrlKey: true })
  at.go(topicAt('shop', 'retries'))
  assert.deepEqual(did, [])
  at.history.back()
  pressLink(at, 'Open its topic')
  assert.deepEqual([at.location.hash, did], [topicAt('shop', 'retries'), ['in view', 'focus']])
  at.history.back()
  assert.deepEqual(marked(at), ['wait-result-shop/retries/B1'])
  // A press that did not go through is told there, and nothing moves.
  answer = async () => ({ status: 409, body: { refused: 'made-up refusal' } })
  await sends(at, 'used shop/retries/B1')
  assert.ok(pane().includes('! Made-up refusal'), pane().join('\n'))
  assert.deepEqual([marked(at), list(), homeCount(at)], [['wait-result-shop/retries/B1'], rows(...open), 6])
  answer = feedback
  // The answer, and the second half of a double press on what then stands in its place.
  const told = () => sent.map(({ outcome, direction, said, kind }) => [outcome ?? direction, said ?? kind])
  pressRow(at, 'send-used shop/retries/B1')
  await at.settle()
  assert.deepEqual(marked(at), ['wait-result-shop/retries/B2'])
  pressRow(at, 'send-used shop/retries/B2')
  await at.settle()
  assert.deepEqual(told(), [['B1', 'used']])
  assert.deepEqual([list(), homeCount(at)], [rows('Used', 'Used?', 'Result', 'Direction'), 5])
  assert.deepEqual(pane().slice(-2), [buttons, 'It is not known when it was done, so it waits until you answer.'])
  await at.later()
  await sends(at, 'unused shop/retries/B2')
  // Its row has the first sentence, and its title all of it.
  const limit = ['[shop] Fewer lost orders', '## Set a limit. It is low', 'Operations', 'Open its topic', 'Approve Later Drop']
  assert.deepEqual(pane(), limit)
  await sends(at, 'later shop/retries/P1')
  assert.deepEqual(pane(), ['shop', '## Cheaper <i>runs', 'Pay less.', 'Open the goal', 'Approve Not now'])
  await sends(at, 'pause shop/cheap')
  assert.deepEqual(told().slice(1), [
    ['B2', 'unused'],
    ['P1', 'later'],
    ['cheap', 'pause'],
  ])
  // After the last one the first that waits opens. What was answered opens again, and can be changed.
  const done = rows('Used', 'Not used', 'Later', 'Paused')
  assert.deepEqual([marked(at), list(), homeCount(at)], [['signin-gemini-website/2'], done, 2])
  pressRow(at, 'wait-result-shop/retries/B2')
  assert.deepEqual(pane().slice(-3), ['Not used', 'Open its topic', 'Change'])
  // Another thing that was opened before the answer came stays open.
  let give = () => {}
  const held = new Promise<void>((resolve) => (give = resolve))
  answer = async (body) => (await held, feedback(body))
  pressRow(at, 'change-shop/retries/B2')
  await at.later()
  pressRow(at, 'send-used shop/retries/B2')
  assert.match(pane().join(), /Sending…/)
  pressRow(at, 'wait-result-shop/retries/P1')
  give()
  await at.settle()
  assert.deepEqual([marked(at), list()], [['wait-result-shop/retries/P1'], rows('Used', 'Used', 'Later', 'Paused')])
  // A press that was kept and whose answer was lost says so at its thing, which stays open with its new word.
  answer = async (body) => (await feedback(body), Promise.reject(new TypeError('lost')))
  pressRow(at, 'change-shop/retries/P1')
  await at.later()
  await sends(at, 'dropped shop/retries/P1')
  put('shop/research/directions/late.yml', { title: 'Later runs', state: 'proposed' })
  at.press({ now: '1' })
  await at.settle()
  pressRow(at, 'wait-direction-shop/late')
  await sends(at, 'approve shop/late')
  assert.deepEqual([marked(at), homeRows(at).at(-1)], [['wait-direction-shop/late'], '> [shop] Later runs Approved'])
  assert.match(pane().join(), /It is not known whether this was kept: the dashboard did not answer/)
  // The focus on the title of what opened stays there over a read, which takes all of them away.
  assert.deepEqual(await at.refresh({ tagName: 'H2', dataset: {}, closest: (one: string) => (one === '.pane' ? {} : null) }), ['.pane h2'])
  await at.settle()
  assert.deepEqual([marked(at), list().length, homeCount(at)], [['signin-gemini-website/2'], 2, 2])
})

test('once the three results of a goal are answered those behind "more" open, and with nothing left the answered one stays open until the next read', async (t) => {
  const { shown, feedback, put } = answering(t)
  put('shop/research/directions/cheap.yml', { title: 'Cheaper', state: 'approved' })
  put(
    'shop/research/outcomes.yml',
    [1, 2, 3, 4].map((n) => built(`B${n}`, 'retries', `2026-01-1${n}T08:00:00Z`)),
  )
  const at = await page(alone(shown), { feedback })
  at.turn(false)
  assert.deepEqual([homeRows(at).at(-1), homeCount(at)], ['[shop] 1 more', 4])
  // The first stands open without a press. Nor does what opens after it take the second half of a double one.
  pressRow(at, 'send-used shop/retries/B1')
  await at.settle()
  await sends(at, 'used shop/retries/B2')
  assert.deepEqual([marked(at), homeCount(at)], [['wait-result-shop/retries/B2'], 3])
  for (const n of [2, 3]) await sends(at, `used shop/retries/B${n}`)
  assert.deepEqual([marked(at), homeCount(at)], [['wait-result-shop/retries/B4'], 1])
  await sends(at, 'used shop/retries/B4')
  assert.match(text(at('#home')), /^Nothing waits for you Built B1 Used /)
  assert.match(text(paneOf(at('#home'))), /Built B4 .* Used Open its topic Change$/)
  at.press({ now: '1' })
  await at.settle()
  assert.doesNotMatch(at('#home'), /lane pane|Built/)
})

test('an answered row stays, and the next thing opens, also where a read was on its way or lost before the press, or has the press before its answer comes', async (t) => {
  const arrow = async (at: Opened) => {
    at.press({ now: '1' })
    await at.settle()
  }
  const lost = Promise.reject(new TypeError('lost'))
  lost.catch(() => {})
  for (const [what, held, between] of [
    ['a read is on its way', new Promise(() => {})],
    ['a read was lost', lost],
    ['a poll has the press', undefined, (at) => at.later()],
    ['the round arrow is pressed meanwhile', undefined, arrow],
  ] as [string, Promise<unknown>?, ((at: Opened) => Promise<void>)?][])
    await t.test(what, async (t) => {
      const { shown, feedback, put } = answering(t)
      put('shop/research/outcomes.yml', [built('B1', 'retries', '2026-01-09T08:00:00Z'), built('B2', 'retries', '2026-01-10T08:00:00Z')])
      const gate: { held?: Promise<unknown> } = {}
      const at = await page(Object.assign(alone(shown), { reading: true }), {
        gate,
        feedback: async (body) => {
          const kept = await feedback(body)
          await between?.(at)
          return kept
        },
      })
      at.turn(false)
      if (held) {
        gate.held = held
        await arrow(at)
        gate.held = undefined
      }
      pressRow(at, 'send-used shop/retries/B1')
      await at.settle()
      await at.settle()
      assert.deepEqual([homeRows(at).slice(0, 2), marked(at)], [['[shop] Built B1 Used', '> [shop] Built B2 Used?'], ['wait-result-shop/retries/B2']])
      // The round arrow then takes it away.
      await arrow(at)
      assert.doesNotMatch(homeRows(at).join(), /Built B1/)
    })
})

test('a built result leaves Home at the moment from which it counts as not used, also in a view that was read before', async (t) => {
  const { shown, put } = answering(t)
  put('shop/research/outcomes.yml', [built('B1', 'retries', '2026-01-08T09:00:30Z')])
  const at = await page(shown)
  assert.match(homeRows(at).join(), /Built B1 Used\?/)
  at.passTo('2026-01-15T09:00:31.000Z')
  assert.doesNotMatch(homeRows(at).join(), /Built B1/)
  assert.match(text(at(topicAt('shop', 'retries'))), /Built B1 Not used/)
})

test('on a phone each row of Home opens a page of its own, the way back is to the same place of the list, and an answer opens the next thing there without a step in the history', async (t) => {
  const { shown, feedback, put } = answering(t)
  put('shop/research/outcomes.yml', [built('B1', 'retries', '2026-01-09T08:00:00Z'), built('B2', 'retries', '2026-01-10T08:00:00Z')])
  const at = await page(shown, { feedback, hash: '#home' })
  at.turn(true, 390)
  const [b1, b2] = ['B1', 'B2'].map((id) => `wait-result-shop/retries/${id}`) as [string, string]
  const focused: string[] = []
  at.byId(b1).focus = () => void focused.push(b1)
  at.scrolled(740)
  pressRow(at, b1)
  assert.equal(at.location.hash, openAt(b1))
  const on = (n: number, day: number) => [
    ...['Home', `# Built B${n}`, '== What was chosen', '[shop] Fewer lost orders', 'Development', 'Done', 'Open its topic', 'Used Not used'],
    `Without an answer it counts as not used on ${day}/01.`,
  ]
  assert.deepEqual([seen(at.byId('view').innerHTML), at.scrolledTo()], [on(1, 16), 0])
  at.scrolled(90)
  at.history.back()
  assert.deepEqual([at.location.hash, at.scrolledTo(), focused], ['#home', 740, [b1]])
  pressRow(at, b1)
  at.scrolled(90)
  await sends(at, 'used shop/retries/B1')
  assert.deepEqual([at.location.hash, seen(at.byId('view').innerHTML), at.scrolledTo()], [openAt(b2), on(2, 17), 0])
  // Back is the list, where the answered row stands with its word.
  at.history.back()
  assert.deepEqual([at.location.hash, at.scrolledTo()], ['#home', 740])
  assert.match(homeRows(at).join(), /Built B1 Used,\[shop\] Built B2 Used\?/)
  // An address of what is not there any more shows the list.
  for (const gone of [openAt('wait-result-shop/retries/gone'), '#home?open=%']) assert.match(at(gone), /^<h1>\d things for you/)
  // The last answer leads back to the list.
  const last = await page(alone(shown), { feedback, hash: openAt(b2) })
  await sends(last, 'used shop/retries/B2')
  assert.equal(last.location.hash, openAt('wait-direction-shop/cheap'))
  await sends(last, 'approve shop/cheap')
  assert.equal(last.location.hash, '#home')
  assert.match(text(last.byId('view').innerHTML), /^Nothing waits for you Built B2 Used Cheaper <i>runs Approved Accounts/)
})

test('the number of a goal and the rows of Home name the same results that wait, the proposed and the built without a word, and no insight; at its Topic what waits or is proposed stands first', async (t) => {
  const { shown, feedback, put } = answering(t)
  const proposed = (id: string, kind = 'development') => ({ id, topic: 'retries', kind, what: `Built ${id}`, state: 'proposed', at: '2026-01-10' })
  put('shop/research/outcomes.yml', [
    // The first two wait no more: one has its word, and the seven days of the other are over.
    built('X1', 'retries', '2026-01-10T08:00:00Z', { state: 'used', at: '2026-01-05' }),
    built('X2', 'retries', '2026-01-08T08:59:59Z', { at: '2026-01-05' }),
    built('B1', 'retries', '2026-01-09T08:00:00Z'),
    built('B2', 'retries', undefined, { kind: 'operations' }),
    proposed('P1'),
    proposed('P2', 'operations'),
    { ...proposed('X3', 'insight'), state: 'used', at: '2026-01-05' },
    { ...proposed('I1', 'insight'), at: '2026-01-12', level: 'high' },
  ])
  const at = await page(shown, { hash: ORDERS_AT, feedback })
  const results = () => /Results: (.*?) Tasks/.exec(text(at(ORDERS_AT)))?.[1]
  const ofHome = () => {
    at('#home')
    if (at.byId('view').innerHTML.includes('id="rest-direction-shop/orders"')) pressRow(at, 'rest-direction-shop/orders')
    return homeRows(at)
      .flatMap((row) => /^\[shop\] Built (\w+) (?:Used\?|Result)$/.exec(row)?.[1] ?? [])
      .sort()
  }
  assert.deepEqual([results(), ofHome()], ['8 came of it, 4 wait for you , 2 used', ['B1', 'B2', 'P1', 'P2']])
  // The link leads to the first of them in the list of Home.
  assert.equal(plain(/href="(#home[^"]*)"/.exec(at(ORDERS_AT))![1]!), openAt('wait-result-shop/retries/B1'))
  at.go(RETRIES_AT)
  assert.deepEqual(cameIds(at), ['I1', 'P1', 'P2', 'B1', 'B2', 'X1', 'X2', 'X3'])
  await sends(at, 'used shop/retries/I1')
  assert.deepEqual([results(), ofHome()], ['8 came of it, 4 wait for you , 3 used', ['B1', 'B2', 'P1', 'P2']])
  at(RETRIES_AT)
  await sends(at, 'used shop/retries/B1')
  assert.deepEqual([results(), ofHome()], ['8 came of it, 3 wait for you , 4 used', ['B2', 'P1', 'P2']])
})

test('an answered result stays where it is at its Topic, with its state and Change, also after a new view, and is sorted anew once the page was left', async (t) => {
  for (const [hash, ids, topic, later] of [
    [topicAt('shop', 'limits'), ['V1', 'M1', 'H1'], 'limits', ['M1', 'H1', 'V1']],
    [topicAt('shop', 'alone'), ['A1', 'A2', 'A3'], 'alone', ['A2', 'A3', 'A1']],
  ] as const) {
    const { shown, feedback, put } = answering(t)
    manyResults(put)
    const at = await page(shown, { hash, feedback })
    assert.deepEqual(cameIds(at), ids)
    const first = () => text(at.byId('view').innerHTML.split(`id="result-shop/${topic}/${ids[0]}"`)[1]!.split('<div class="came"')[0]!)
    // That it is sent stands where its state then comes, so that neither its buttons nor those below move when the answer comes.
    pressRow(at, `send-approved shop/${topic}/${ids[0]}`)
    assert.match(first(), /Sending… Approve Later Drop$/)
    await at.settle()
    const stays = (order: readonly string[], when: string) => {
      assert.deepEqual(cameIds(at), order, `${hash} ${when}`)
      assert.match(first(), /Approved Change$/)
    }
    stays(ids, 'at once')
    await at.turnOver()
    stays(ids, 'after a new view')
    // One that comes meanwhile stands below the others, however good its evidence is.
    const kept = shown.learning.research.results.map(({ project: _, ...one }: any) => ({ ...one, state: 'proposed' }))
    put('shop/research/outcomes.yml', [{ ...kept[0], id: 'Z1', topic, kind: 'development', level: 'high', at: '2026-01-14' }, ...kept])
    await at.turnOver()
    stays([...ids, 'Z1'], 'with one more')
    at.go('#home')
    at.go(hash)
    assert.deepEqual(cameIds(at), ['Z1', ...later], `${hash} opened again`)
  }
})

test('several results are answered one right after the other: each press goes at once, one thing takes one at a time, and no answer that comes late or is a refusal takes away what another press did', async (t) => {
  const { shown, feedback, put } = answering(t)
  const result = (id: string) => ({ id, topic: 'retries', kind: 'development', what: `Take <b>${id}`, state: 'proposed', at: '2026-01-10' })
  put('shop/research/outcomes.yml', ['H1', 'M1', 'L1', 'V1', 'N1'].map(result))
  const ends: (() => void)[] = []
  const sent: string[] = []
  // The server takes each press when it comes; its answer reaches the page when the test lets it.
  const gate: { held?: Promise<unknown> } = {}
  const at = await page(shown, {
    hash: RETRIES_AT,
    gate,
    feedback: async (body: any) => {
      sent.push(`${body.said} ${body.outcome}`)
      const answer = body.outcome === 'L1' ? { status: 409, body: { refused: 'made-up refusal.' } } : JSON.parse(JSON.stringify(await feedback(body)))
      // By then the server was started again: it has another token, and counts its answers anew.
      if (body.outcome === 'N1') Object.assign(answer.body, { feedback: { ...answer.body.feedback, token: 'another' }, order: 1 })
      await new Promise<void>((done) => ends.push(done))
      return answer
    },
  })
  const of = (id: string) =>
    text(
      at
        .byId('view')
        .innerHTML.split(`id="result-shop/retries/${id}"`)[1]!
        .split(/<div class="came"|<\/section>/)[0]!,
    )
  // A read that begins before the presses, and ends after the first answer.
  let old!: () => void
  gate.held = new Promise<void>((done) => (old = done))
  await at.turnOver()
  const views = at.views()
  assert.match(at.byId('sync').textContent, /Reading…$/)
  for (const id of ['approved shop/retries/H1', 'dropped shop/retries/H1', 'approved shop/retries/M1', 'later shop/retries/L1', 'dropped shop/retries/V1']) {
    pressRow(at, `send-${id}`)
    await at.settle()
  }
  assert.deepEqual(sent, ['approved H1', 'approved M1', 'later L1', 'dropped V1'])
  for (const one of [of('H1'), of('M1'), of('L1'), of('V1')]) assert.match(one, /Sending… Approve Later Drop$/)
  const end = async (index: number) => {
    ends[index]!()
    await at.settle()
  }
  // The answer to the last press holds all before it; that to the first, which comes later, holds only its own.
  const dim: string[] = []
  at.found.set(
    'button[data-login],button[data-send]',
    ['approved shop/retries/H1', 'approved shop/retries/N1', 'start'].map((send) => ({
      dataset: { send },
      setAttribute: (_: string, held: boolean) => held && dim.push(send),
    })),
  )
  await end(3)
  assert.match(of('V1'), /Dropped Change$/)
  // Only what is on its way is dim.
  assert.deepEqual([...new Set(dim)], ['approved shop/retries/H1'])
  // That read does not have the answer: it is left out, and the page waits for it no more.
  assert.equal(at.byId('sync').textContent, '')
  old()
  await at.settle()
  assert.match(of('V1'), /Dropped Change$/)
  await end(0)
  assert.match(of('H1'), /Approved Change$/)
  assert.match(of('V1'), /Dropped Change$/)
  // System is read again once, after the last of them.
  assert.equal(at.views(), views)
  // Each thing that came anew takes no press for a moment, not only the last one.
  for (const id of ['H1', 'V1']) pressRow(at, `change-shop/retries/${id}`)
  assert.match(of('H1') + of('V1'), /Approved Change.*Dropped Change$/)
  await end(2)
  await end(1)
  assert.match(of('M1'), /Approved Change$/)
  assert.match(of('L1'), /Approve Later Drop Made-up refusal\.$/)
  // What failed stays said while others go through.
  await at.later()
  await (pressRow(at, 'send-dropped shop/retries/N1'), at.settle())
  // The answer itself says it, before System is read again.
  gate.held = new Promise(() => {})
  await end(4)
  assert.match(of('N1'), /Dropped Change$/)
  assert.match(of('L1'), /Made-up refusal\.$/)
  assert.ok(at.views() > views)
})

test('without the setting Work has no button and no field, and still says what was said and what waits', async (t) => {
  const { shown } = answering(t)
  const at = await page({ ...shown, feedback: undefined })
  for (const hash of ['#goals', CHEAP_AT, ORDERS_AT, topicAt('shop', 'retries')]) assert.doesNotMatch(at(hash), /<textarea|data-(?:send|change|begin)=/, hash)
  assert.match(text(at(topicAt('shop', 'retries'))), /Feedback Shorter\./)
  assert.match(at(), /id="wait-direction-shop\/cheap"/)
  assert.doesNotMatch(at(openAt('wait-direction-shop/cheap')) + at(openAt('wait-result-shop/retries/O2')), /<textarea|data-(?:send|change)=/)
})

test('a press that the server refused or did not answer says so at its thing and keeps the text, what is typed stays through a new view, and a second press while one is on its way sends nothing', async (t) => {
  const { shown, feedback } = answering(t)
  let answer: (body: any) => Promise<{ status: number; body: any }> = async () => ({ status: 409, body: { refused: 'made-up <i>refusal.' } })
  const sent: any[] = []
  const at = await page(shown, { hash: RETRIES_AT, feedback: (body: any) => (sent.push(body), answer(body)) })
  const html = () => at.byId('view').innerHTML
  const typed = '\nHalf a <b>thought\n'
  types(at, 'topic shop/retries', typed)
  // A new view keeps the text, and the place in it where the operator writes.
  const places: number[][] = []
  at.focus({ id: 'say-topic shop/retries', tagName: 'TEXTAREA', dataset: {}, selectionStart: 3, selectionEnd: 5, closest: () => null })
  Object.assign(at.byId('say-topic shop/retries'), { setSelectionRange: (...one: number[]) => places.push(one) })
  await at.turnOver()
  assert.deepEqual([fieldOf(html()), places.at(-1)], [typed, [3, 5]])
  assert.ok(!html().includes('<b>thought'), 'what is typed is no HTML')
  at.focus(null as never)
  assert.equal(fieldOf(at(topicAt('library', 'tax'))), '', 'another thing has a field of its own')
  at(RETRIES_AT)
  await sends(at, 'topic shop/retries')
  assert.match(text(html()), /Send Made-up <i>refusal\. Shorter/)
  assert.match(html(), /<p class="bad" role="status">Made-up &#60;i&#62;refusal\.<\/p>/)
  assert.equal(fieldOf(html()), typed)
  answer = async () => {
    throw new TypeError('lost')
  }
  const before = at.views()
  await sends(at, 'topic shop/retries')
  assert.match(text(html()), /It is not known whether this was kept: the dashboard did not answer\. See whether it stands here before you press again\./)
  assert.deepEqual([fieldOf(html()), at.views() > before], [typed, true])
  // While one is on its way it says so, and the same press again, however often, sends nothing.
  let end!: () => void
  answer = (body) => new Promise((done) => (end = () => done(feedback(body))))
  const count = sent.length
  pressRow(at, 'send-topic shop/retries')
  assert.match(text(html()), /Send Sending… Shorter/)
  for (const id of ['send-topic shop/retries', 'send-topic shop/retries']) pressRow(at, id)
  await at.settle()
  assert.equal(sent.length, count + 1)
  // What is typed meanwhile is no part of what was sent, and stays.
  types(at, 'topic shop/retries', 'The next')
  end()
  await at.settle()
  assert.match(text(html()), /Half a <b>thought 15\/01 Shorter/)
  assert.equal(fieldOf(html()), 'The next')
  assert.doesNotMatch(text(html()), /Sending|not known whether/)
  // In the dialog of a new direction too, and where that was closed meanwhile, at the button that opens it.
  answer = async () => ({ status: 422, body: { refused: 'made-up refusal.' } })
  at('#goals')
  at.press({ begin: '1' })
  types(at, 'start', typed)
  at.press({ into: 'shop' })
  at.press({ send: 'start' })
  await at.settle()
  assert.deepEqual([at.dialog().open, at.byId('lsaid').textContent], [true, 'Made-up refusal.'])
  at.press({ send: 'start' })
  at.dialog().close()
  await at.settle()
  assert.match(text(html()), /New direction Made-up refusal\./)
  assert.equal(fieldOf(at.press({ begin: '1' })), typed)
})

test('below a direction an insight of a Topic of another Project opens while one Project is chosen', async () => {
  const at = await page(withDirections(), { hash: '#goals' })
  at.press({ project: 'shop' })
  at(ORDERS_AT)
  pressRow(at, 'topic-library/tax')
  at(`${at.location.hash}&part=learned`)
  pressRow(at, 'insight-library/tax/1')
  assert.match(text(at.dialog().innerHTML), /^Lesson 5 Tax · library · 12\/01 Why: Reason 5 /)
})

test('in the calendar under a day and "Being asked now" each topic stands once, over its questions with their hours; a press on it leads to it, and going back to the heading that was pressed, and a press on an insight says why and its source', async () => {
  const at = await page(
    researched((view) => {
      // By their hours the questions of the two topics alternate.
      view.results.push({ ...view.results.find((r: any) => r.id === ref(26)), id: ref(40), title: 'How often?', at: '2026-01-14T22:00:00.000Z' })
      view.settings.turns[0].questions[1].topic = 'retries'
    }),
  )
  const part = (hash: string, name: string) => /^<\/h2><div>([\s\S]*?)<\/div><\/section>/.exec(at(hash).split(`<h2 class="hh">${name}`)[1]!)![1]!
  const [retries, tax] = [topicAt('shop', 'retries'), topicAt('library', 'tax')]
  for (const [hash, name, lines] of [
    [
      '#operations?schedule',
      'Being asked now',
      ['### [shop] Retries <i>', '08:40 How long do shops wait?', '22:00 14/01 How often?', '### [library] Tax', '23:10 14/01 Who <i> rounds?'],
    ],
    ['#operations?schedule', 'Today', ['### [shop] Retries <i>', '09:30 Retry when?', '11:00 <i>Gamma', '### [library] Tax', '10:00 Which <b>tax?']],
  ] as const) {
    assert.deepEqual(seen(part(hash, name)), lines)
    // The heading alone is a link.
    assert.deepEqual(
      [...part(hash, name).matchAll(/<a [^>]*href="([^"]*)"/g)].map(([, to]) => plain(to!)),
      [retries, tax],
    )
  }
  const did: string[] = []
  const pressed = 'of-now-library/tax'
  for (const id of ['schedule', pressed]) Object.assign(at.byId(id), { focus: () => did.push(id) })
  at.go('#operations')
  did.length = 0
  at.go('#operations?schedule')
  assert.match(at.byId('view').innerHTML, /^<p class="back"><a class="rep" href="#operations">/)
  assert.ok(at.byId('view').innerHTML.includes(`id="${pressed}" href="${tax}"`))
  const followed = { id: pressed, tagName: 'A', getAttribute: () => tax }
  at.emit('click', { closest: (selector: string) => (selector === 'a' ? followed : null) })
  at.go(tax)
  assert.equal(headings(at.byId('view').innerHTML)[0], '1 Tax')
  at.history.back()
  assert.deepEqual([at.location.hash, did.splice(0)], ['#operations?schedule', [pressed]])
  at.history.back()
  assert.deepEqual([at.location.hash, did.splice(0)], ['#operations', ['schedule']])
  for (const phone of [true, false]) {
    at.turn(phone)
    at(tax)
    at.go(`${tax}&part=learned`)
    pressRow(at, 'insight-library/tax/1')
    reads(
      at.dialog().innerHTML,
      `
      ## Lesson 5
      Tax · library · 12/01
      Why: Reason 5
      Source: https://example.com/5
    `,
    )
    assert.match(at.dialog().innerHTML, /<a href="https:\/\/example\.com\/5"/)
    at.dialog().close()
  }
})

test('the topics of a Project stand by the time in their rows, the newest first and those without one last, and one whose Questions were not read says so', async () => {
  const alpha = { project: 'shop', topic: 'alpha', title: 'Alpha', note: '', insights: [], answers: [] }
  const five = (...questions: object[]) => ({ name: 'five', questions, refused: [], resting: 0 })
  const failing = { name: 'five', failed: 'no directory' }
  const often = { ...five({ title: 'Known', topic: 'five', at: '2026-01-15T11:30:00.000Z' }), name: 'often' }
  for (const [turns, rows] of [
    // The question that comes next moves none: no row tells it.
    [[five({ title: 'Free', topic: 'five', at: '2026-01-15T10:00:00.000Z' })], ['Alpha No schedule', 'Five Answers from 10:00']],
    [[failing], ['Alpha', 'Five Questions not read']],
    [
      [often, failing],
      ['Alpha', 'Five In trouble, questions not read Answers from 11:30'],
    ],
  ] as const) {
    const view: any = { ...scheduled(), results: [], learning: { topics: [alpha], refused: [], more: [] } }
    view.schedules = [
      { name: 'five', nextAt: '2026-01-15T12:00:00.000Z', troubles: [] },
      { name: 'often', nextAt: '2026-01-15T08:55:00.000Z', troubles: [], last: 'failed' },
    ]
    view.settings.turns = turns
    const at = await page(view)
    const listed = topicRows(at('#goals?other'))
    assert.deepEqual(
      listed.filter((row) => /^(Alpha|Five)/.test(row)),
      rows,
    )
    // Of the one whose last question failed its topic says that it did.
    assert.equal(at(topicAt('shop', 'five')).includes('often: The last question failed'), turns.length > 1)
  }
  // With a report it is the time of that, else that of the newest answer; an insight has no part in it.
  const report = (topic: string, updated: string, note = 'Words') => ({ project: 'shop', topic, title: topic, note, updated, insights: [], answers: [] })
  const answer = made().results[0]!
  const view: any = { ...scheduled(), schedules: [] }
  view.settings = { ...view.settings, entries: [], turns: [] }
  view.learning = {
    topics: [
      report('Older', '2026-01-13T08:00:00Z'),
      // Later than the next, though it reads as earlier.
      report('Newer', '2026-01-14T07:30:00-05:00'),
      report('Middle', '2026-01-14T11:00:00Z'),
      { ...report('Bare', '2026-01-15T08:00:00Z', ' '), insights: [{ since: '2026-01-15', learned: 'x', why: 'y' }] },
    ],
    refused: [],
    more: [],
  }
  view.results = [
    { ...answer, id: ref(1), project: 'shop', topic: 'answered', at: '2026-01-14T12:00:00.000Z' },
    { ...answer, id: ref(2), project: 'shop', topic: 'Older', at: '2026-01-15T08:30:00.000Z' },
  ]
  assert.deepEqual(topicRows((await page(view))('#goals?other')), ['Newer 14/01', 'Answered 14/01', 'Middle 14/01', 'Older 13/01', 'Bare New today'])
})

test('a topic whose direction holds says that it rests and why, as no fault, and the next question behind it comes at its very time', async () => {
  const question = (topic: string, hour?: number) => ({ title: `${topic}?`, topic, ...(hour ? { at: `2026-01-15T${hour}:00:00.000Z` } : {}) })
  const held = [
    { topic: 'tides', why: "3 results of its direction wait for the operator's answer" },
    { topic: 'winds', why: 'research/outcomes.yml cannot be used: is no YAML list' },
  ]
  const outline = (topic: string) => ({ project: 'shop', topic, title: topic, direction: 'sea', points: [], amendments: [] })
  const report = { project: 'shop', topic: 'tides', title: 'Tides', note: 'Words', updated: '2026-01-14T08:00:00Z', insights: [], answers: [] }
  const research = { directions: [], outlines: [outline('tides'), outline('winds')], results: [], left: [], refused: [], more: [] }
  const view: any = { ...scheduled(), results: [], learning: { topics: [{ ...report, looked: report.updated }], refused: [], more: [], research } }
  view.schedules = [{ name: 'beat', nextAt: '2026-01-15T10:00:00.000Z', troubles: [] }]
  view.settings = {
    entries: [{ name: 'beat', project: 'shop' }],
    turns: [
      {
        name: 'beat',
        nextAt: '2026-01-15T10:00:00.000Z',
        questions: [question('tides'), question('five', 10), question('winds'), question('six', 12)],
        held,
        refused: [],
        resting: 0,
      },
    ],
  }
  const at = await page(view)
  const tides = at(`${topicAt('shop', 'tides')}&part=questions`)
  assert.match(text(tides), /beat: Rests: 3 results wait for your answer/)
  assert.doesNotMatch(tides, /class="bad"|Next at/)
  assert.match(text(at(topicAt('shop', 'tides'))), / Asked now Rests\./)
  assert.match(text(at(`${topicAt('shop', 'winds')}&part=questions`)), /beat: Rests: research\/outcomes\.yml cannot be used: is no YAML list/)
  assert.match(text(at(`${topicAt('shop', 'five')}&part=questions`)), /five\? 10:00/)
  assert.doesNotMatch(text(at(`${topicAt('shop', 'five')}&part=questions`)), /about/)
  assert.match(text(at(`${topicAt('shop', 'six')}&part=questions`)), /six\? about 12:00/)
  const plan = at('#operations?schedule')
  assert.match(text(plan), /10:00 five\? .*12:00 six\? .*Tides rests: 3 results wait for your answer\. winds rests: research/)
  assert.doesNotMatch(plan, /class="bad"|not known|tides\?|winds\?/)
})

test('a topic without an outline says that nothing asks it, "Paused" or "No schedule", in its row where nothing else is to say, and else beside its report', async () => {
  const entry = (name: string, more: object = {}) => ({ name, project: 'shop', ...more })
  /** The turn of a Schedule with one Question of each topic. */
  const turn = (name: string, ...topics: string[]) => ({ name, questions: topics.map((topic) => ({ title: `${topic}?`, topic })), refused: [], resting: 0 })
  const topic = (topic: string, more: object = {}, project = 'shop') => ({ project, topic, title: topic, note: '', insights: [], answers: [], ...more })
  const report = { note: 'Words', updated: '2026-01-14T08:00:00Z' }
  const view: any = { ...scheduled(), schedules: [], results: made().results.map((one: any) => ({ ...one, project: 'shop', topic: undefined })) }
  view.settings = {
    entries: [entry('runs'), entry('rests', { paused: true }), { name: 'broken', project: 'library' }],
    turns: [turn('runs', 'asked', 'mixed'), turn('rests', 'rests', 'mixed', 'elsewhere'), { name: 'broken', failed: 'no directory' }],
  }
  view.learning = {
    topics: [topic('none'), topic('looked', { ...report, looked: '2026-01-14T09:00:00Z' }), topic('elsewhere', report), topic('far', {}, 'library')],
    refused: [],
    more: [],
  }
  const at = await page(view)
  const html = at('#goals?other')
  const rows = topicRows(html)
  assert.equal(rows.length, html.match(/id="topic-/g)!.length)
  assert.deepEqual(rows.sort(), [
    'Asked',
    // What is not known, and what has no Topic.
    'Broken Questions not read',
    'Elsewhere 14/01',
    'Far',
    'Looked 14/01',
    // One Schedule that is not paused asks it.
    'Mixed',
    'None No schedule',
    'Other answers 05:00',
    'Rests Paused',
  ])
  // Beside a report it stands in the place of what is asked now, but for one that is written elsewhere, of which nothing is known to ask it.
  assert.match(text(at(topicAt('shop', 'looked'))), / Asked now No schedule\.$/)
  // One of which there is nothing to say beside it has no row that leads there.
  const none = await page({ ...view, results: [], settings: { entries: [entry('runs')], turns: [turn('runs', 'asked')] } })
  assert.doesNotMatch(none(topicAt('shop', 'elsewhere')), /Asked now|data-seek/)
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
    .replace(/^[\s\S]*? min to read<\/span><\/p>/, '')
    .replace(/<(section id="sources"|div class="beh")[\s\S]*$/, '')
/** The mark of a footnote, by its number and its place among the marks of that number. */
const cite = (nth: number, place = 1) => `<button class="c" id="cite-${nth}-${place}" data-foot="${nth}" aria-label="Source ${nth}">${nth}</button>`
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
  const { at, hash, shown } = await reported(NOTE, 820)
  assert.match(
    text(articleOf(shown())),
    /^Updated 07:30 14\/01 · 1 min to read Conclusion Wait twice 1 \. Contents What was tried The numbers All Limits What was tried /,
  )
  assert.equal(
    bodyOf(shown()),
    [
      `<div class="top0"><p class="name">Conclusion</p><p>Wait <b>twice</b>${kept(`${cite(1)}.`)}</p></div>`,
      /<nav class="toc"[\s\S]*?<\/nav>/.exec(shown())![0],
      '<section><h2 id="head-1" class="s2" tabindex="-1">What was tried</h2>',
      `<div><ol><li value="1">${kept(`Once${cite(2)}`)}</li><li value="2">Twice<ul><li>and longer</li></ul></li></ol></div></section>`,
      `<section><h3 id="head-2" class="s3" tabindex="-1">The ${kept(`numbers${cite(1, 2)}`)}</h3>`,
      '<div><div class="tb" id="grid-1-shop/retries" role="region" aria-label="Table 1" tabindex="0"><table><thead><tr><th>Way</th><th>Time</th><th>Cost</th><th>Who</th><th>Where</th></tr></thead>',
      `<tbody><tr><td>once</td><td>1 ${kept(`s${cite(2, 2)}`)}</td><td>2</td><td>a shop</td><td>here</td></tr></tbody></table></div>`,
      '<p>See <a href="https://www.example.com/a">the page</a> (example.com).</p>',
      '<h4 class="s4">Small</h4></div></section>',
      // One with nothing under it takes the row alone.
      '<section><h2 id="head-3" class="s2" tabindex="-1">All</h2></section>',
      '<section><h3 id="head-4" class="s3" tabindex="-1">Limits</h3><div><p>Few.</p></div></section>',
    ].join(''),
  )
  at.turn(false)
  noSkip(shown(), 'report')
  at.turn(true)
  noSkip(shown(), 'report on a phone')
  assert.match(text(at(hash)), /^Other topics Retries <i> shop Results and sources Updated 07:30 14\/01 · 1 min to read Conclusion /)
  // A line across before a heading is not drawn there: the heading parts the two.
  assert.match(
    bodyOf((await reported('> [!a]\n> B\n\n---\n## C\nD\n\n---\nd\n\n---\n## E\nF\n\n---', 820)).shown()).replace(/<nav[\s\S]*?<\/nav>/, ''),
    /B<\/p><\/div><section><h2.*<p>D<\/p><hr><p>d<\/p><\/div><\/section><section>.*<hr><\/div>/,
  )
  // A note that begins with a heading has what stands under it in the box, also below headings with nothing under them, and without a line across at its end.
  const boxed = async (note: string) =>
    /^(.*?)<div class="top0">(.*?)<\/div>(.*)$/s
      .exec(bodyOf((await reported(note, 820)).shown()).replace(/<nav[\s\S]*?<\/nav>/, ''))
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
  const [written, checked, coming] = ['Updated 07:30 14/01', 'Checked 08:00 15/01', 'Next check 08:00 16/01']
  for (const [times, says] of [
    [{}, [written]],
    [{ looked: '2026-01-15T08:00:00Z', next: '2026-01-16T08:00:00Z' }, [written, checked, coming]],
    // The same moment, and one before it that reads as later, or after it that reads as earlier.
    [{ looked: '2026-01-14T07:30Z' }, [written]],
    [{ looked: '2026-01-14T08:00:00+01:00' }, [written]],
    [{ looked: '2026-01-14T02:31-05:00' }, [written, 'Checked 07:31 14/01']],
    // Now, before now though it reads as later, and after now though it reads as earlier.
    [{ next: AT }, [written]],
    [{ next: '2026-01-15T10:59:00+02:00' }, [written]],
    [{ next: '2026-01-15T04:01-05:00' }, [written, 'Next check 09:01 15/01']],
    [{ updated: '2025-12-31T23:30:00-01:00', looked: '2025-12-31T23:59:00Z' }, ['Updated 00:30 01/01']],
  ] as [object, string[]][]) {
    const { shown } = await reported('Words', 1440, (view) => Object.assign(view.learning.topics[0], { updated: '2026-01-14T07:30:00Z' }, times))
    assert.equal(text(articleOf(shown())).split(' min to read')[0], [...says, '1'].join(' · '), JSON.stringify(times))
    // The line breaks between its parts and not inside one.
    const parts = [...says, '1 min to read'].map((one) => `<span class="keep">${one}</span>`)
    assert.ok(shown().includes(`<p class="d when">${parts.join(' · ')}</p>`), shown())
  }
})

test('the contents of a report are its headings of the levels 2 and 3, folded under the box at every width; a press leads to a heading, and the one being read is marked', async () => {
  const { at, shown } = await reported(NOTE)
  const entries = (html: string) =>
    [...html.matchAll(/<button( class="deep")? id="to-(\d)" data-head="\2">([^<]*)<\/button>/g)].map(([, deep, n, name]) => [n, name, !!deep])
  const all = [
    ['1', 'What was tried', false],
    ['2', 'The numbers', true],
    ['3', 'All', false],
    ['4', 'Limits', true],
  ]
  const fold = () =>
    /<\/div><nav class="toc" aria-label="Contents"><details data-note="contents shop\/retries"><summary>Contents<\/summary>(.*?)<\/details><\/nav><section><h/.exec(
      shown(),
    )![1]!
  assert.deepEqual(entries(fold()), all)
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
  // In a narrower window and on a phone they are the same, and marked there too.
  for (const [phone, width] of [
    [false, 821],
    [true, 402],
  ] as const) {
    at.turn(phone, width)
    assert.deepEqual(entries(shown()), all)
    at.press({ head: '2' })
    assert.deepEqual([did.splice(0), marked()], [['head-2'], [2]])
  }
  // A box under a heading is the first that is read. Without a heading there are no contents, and what stands behind is at the end.
  const headed = await reported('## Short\nTwice.\n## Why')
  assert.equal((headed.at.byId('to-1') as any).ariaCurrent, 'true')
  const bare = await reported('Only words')
  assert.doesNotMatch(bare.shown(), /class="toc"|<section><h\d id/)
  assert.match(bare.shown(), /<div class="beh"/)
})

test('a press on the number of a footnote brings its source in the open list into view with the focus there, "Back to the text" leads to its first number, and nothing opens over the text', async () => {
  const { at, shown } = await reported(NOTE)
  const did: string[] = []
  for (const id of ['cite-1-1', 'cite-1-2', 'cite-2-1', 'cite-2-2', 'source-1', 'source-2'])
    Object.assign(at.byId(id), { scrollIntoView: () => did.push(`${id} in view`), focus: () => did.push(id) })
  /** Press the mark as it stands in the text. */
  const press = (id: string) => at.press({ foot: new RegExp(`<button class="c" id="${id}" data-foot="([^"]*)"`).exec(shown())![1]! })
  const before = shown()
  // Before a full stop, in a heading, in a line of a list and in a cell.
  for (const [id, nth] of [
    ['cite-1-1', 1],
    ['cite-1-2', 1],
    ['cite-2-1', 2],
    ['cite-2-2', 2],
  ] as const) {
    press(id)
    assert.deepEqual(did.splice(0), [`source-${nth} in view`, `source-${nth}`], id)
    at.press({ cite: `${nth}` })
    assert.deepEqual(did.splice(0), [`cite-${nth}-1 in view`, `cite-${nth}-1`], id)
  }
  // The page is as it was, and has no part that a press or a resting pointer could open.
  assert.equal(shown(), before)
  assert.equal(at.dialog().open, false)
  assert.doesNotMatch(SOURCE, /id="?pop|#pop|pointerover|mouseover|aria-haspopup/)
  // The sources stand open below the text.
  const sources = /<section id="sources"[^>]*>.*?<\/section>/.exec(shown())![0]
  assert.match(sources, /^<section id="sources" class="src"><h3 class="hh">Sources <span class="d">2<\/span><\/h3><ol><li id="source-1" tabindex="-1"/)
  assert.ok(shown().indexOf('id="sources"') > shown().indexOf('</article>'))
  assert.doesNotMatch(sources, /<details|<summary/)
  assert.equal(text(sources), 'Sources 2 1 Tries [2] <i> example.com, opened 10/01 To the text 2 A talk, see notes (example.org) To the text')
  assert.match(sources, /<button data-cite="1" aria-label="Back to the text of source 1">/)
  // It is seen and takes a press only at the source that is pointed at, or has the focus or holds it, and has its place in the order of
  // the keys meanwhile.
  assert.equal(declared('.whole .src li:not(:hover,:focus,:focus-within) button'), 'opacity:0;pointer-events:none')
  // Where nothing can hover, a tap makes the row :hover before it finds what it presses: there, and only there, the focus alone counts.
  const unfocused = '.whole .src li:not(:focus,:focus-within) button'
  const [, noHover = ''] = STYLE.split('@media(hover:none){')
  assert.equal(declared(unfocused, noHover.split('}}')[0] + '}'), 'opacity:0;pointer-events:none', 'a hovered source without the focus, no hover')
  assert.equal(declared(unfocused), 'opacity:0;pointer-events:none', 'the same rule where a pointer can hover')
  assert.doesNotMatch(declared('.whole .src button'), /display:none|visibility/)
  assert.match(declared('.whole .src li'), /align-items:baseline/)
  assert.match(signs(sources), /<a href="https:\/\/www\.example\.com\/tries\?a=1">Tries \[2\] &#60;i&#62;<\/a>/)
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
      'A example.com, opened 02/01',
      'A [b] c example.com:81, opened 29/12/2025',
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

test('questions, answers and what was learned stand behind the report with their numbers, each in its place with all that belongs to it, and what may be more is not told as all or as none', async () => {
  const { at, hash, shown } = await reported(NOTE)
  const behind = (html: string) =>
    [
      ...html
        .split('<div class="beh"')[1]!
        .split('</div>')[0]!
        .matchAll(/<a href="([^"]*)"[^>]*>(.*?)<\/a>/g),
    ].map(([, to, name]) => [plain(to!), text(name!)])
  const parts = [
    [`${hash}&part=questions`, 'Questions 1', 'Questions Which? 11:00'],
    [`${hash}&part=answers`, 'Answers 1', 'Answers How do shops round tax? 4 h ago'],
    [`${hash}&part=learned`, 'Learned 3', 'Learned 14/01 Use <i> twice 02/01 Lesson 1 30/12/2025 Lesson 3'],
  ] as const
  for (const phone of [false, true]) {
    at.turn(phone, 1440)
    at.go(hash)
    assert.deepEqual(
      behind(shown()),
      parts.map(([to, name]) => [to, name]),
    )
    for (const [to, , says] of parts) {
      at.go(to)
      assert.doesNotMatch(shown(), /<article/)
      assert.ok(text(shown()).includes(` Report ${says}`), text(shown()))
      noSkip(shown(), to)
      // "Report" leads back.
      at.go(plain([...shown().matchAll(/<p class="way"><a class="rep" href="([^"]*)">/g)].at(-1)![1]!))
      assert.match(shown(), /<article/)
    }
  }
  // That way back looks as the one to the goal does.
  assert.notEqual(declared('.rep'), '')
  assert.equal(declared('.rep'), declared('.back a'))
  const html = at.press({ insight: 'shop/retries/1' })
  assert.equal(text(html), 'Use <i> twice Retries <i> · shop · 14/01 Why: Reason 2 What to do: Set <i> one Source: https://example.com/2')
  assert.match(html, /<a href="https:\/\/example\.com\/2">https:\/\/example\.com\/2<\/a>/)
  noSkip(`<h1>Goals</h1>${html}`, 'insight')
  // Nothing to do is not said.
  assert.doesNotMatch(text(at.press({ insight: 'shop/retries/0' })), /What to do/)
  const failed = { questions: undefined, refused: undefined, resting: undefined, failed: 'no such directory' }
  const elsewhere = { questions: [{ title: 'Else?', topic: 'else' }], more: 3 }
  const turn = (name: string, more: object) => ({ name, questions: [], refused: [], resting: 0, ...more })
  /** Only the Schedule five, which is not of this topic, is read, and of this Project. */
  const other =
    (more: object, project = 'shop') =>
    (view: any) => {
      view.settings.entries[1].project = project
      view.settings.turns = [turn('five', more)]
    }
  /** Nothing asks the topic. */
  const alone = (change: (view: any) => void) => (view: any) => {
    Object.assign(view, { results: [], resultsMore: true })
    view.settings.turns = [turn('often', { questions: [{ title: 'Else?', topic: 'else' }] })]
    Object.assign(view.learning.topics[0], { insights: [], answers: [] })
    change(view)
  }
  const own = (view: any) => (view.settings.entries[0].name = view.schedules[0].name = 'retries')
  const unread = (view: any) => Object.assign(view.settings, { failed: 'no YAML', entries: [], turns: [] }, (view.schedules = []))
  const lone = (view: any) => ((view.settings.turns = []), view.schedules.push({ name: 'lone', troubles: [] }))
  const refused = [{ file: 'retries--x.md', topic: 'retries', why: 'no goal' }]
  for (const [change, says, held] of [
    [(view) => Object.assign(view, { results: [], unknown: ['research.list: no'] }), 'Questions 1, Answers, Learned 3', 'Answers Not known.'],
    [(view) => Object.assign(view, { resultsMore: true }), 'Questions 1, Answers 1+, Learned 3'],
    [(view) => (view.settings.turns[0].more = 5), 'Questions 1+, Answers 1, Learned 3'],
    // Questions that were not read may be of this topic as well: those of the settings, and of a Schedule of its Project.
    [unread, 'Questions, Answers 1, Learned 3', 'Questions Not known.'],
    [other(failed), 'Questions, Answers 1, Learned 3', 'Questions Not known.'],
    [other(elsewhere), 'Questions, Answers 1, Learned 3', 'Questions Not known.'],
    [lone, 'Questions, Answers 1, Learned 3'],
    // Those of another Project are none of this one.
    [other(failed, 'library'), 'Questions 0, Answers 1, Learned 3', 'Questions No question yet.'],
    // A Schedule without a Question does not speak for the others.
    [
      (view) => (other(failed)(view), own(view), view.settings.turns.push(turn('retries', {}))),
      'Questions, Answers 1, Learned 3',
      'Questions Questions not known. ',
    ],
    // One that nothing asks has none of them, until a question, a Schedule of its own or an answer brings them back.
    [alone(() => {}), ''],
    [alone((view) => view.settings.turns[0].questions.push({ title: 'Which?', topic: 'retries' })), 'Questions 1, Answers, Learned 0'],
    [alone((view) => (view.settings.turns[0].refused = refused)), 'Questions 1, Answers, Learned 0'],
    [alone((view) => (view.learning.topics[0].answers = [ref(9)])), 'Questions 0, Answers, Learned 0'],
    [alone((view) => (view.results = [{ ...made().results[0]!, topic: 'retries', status: 'running' }])), 'Questions 0, Answers, Learned 0'],
    [alone((view) => ((view.resultsMore = undefined), own(view))), 'Questions, Answers 0, Learned 0', 'Answers No answer yet.'],
    [alone((view) => (own(view), (view.settings.turns = [turn('retries', {})]))), 'Questions 0, Answers, Learned 0', 'Learned Nothing was learned yet.'],
  ] as [(view: any) => void, string, string?][]) {
    const one = await reported(NOTE, 1440, change)
    if (!says) assert.doesNotMatch(one.shown(), /class="beh"|Asked now|Answers|Learned/)
    else
      assert.equal(
        behind(one.shown())
          .map(([, name]) => name)
          .join(', '),
        says,
        `${change}`,
      )
    if (!held) continue
    one.at.go(`${hash}&part=${held.split(' ')[0]!.toLowerCase()}`)
    assert.ok(text(one.shown()).includes(` Report ${held}`), text(one.shown()))
  }
})

test('a topic with a title of 40,000 characters of short parts with colons is drawn in its row', async () => {
  const held = learning('Words.')
  held.topics[0]!.title = `${'ab: '.repeat(10_000)}The end of it`
  const at = await page({ ...scheduled(), learning: held })
  // Its row has what two lines can hold, to the end of a word, so that the page does not cut 10,000 words one by one.
  const row = text(/<a class="it" id="topic-shop\/retries"[^>]*>([\s\S]*?)<\/a>/.exec(at('#goals?other'))![1]!)
  assert.match(row, /^Ab(: ab){40,80}…/)
})

test('a backslash before a sign of punctuation is not shown in a note or an answer, and HTML and script addresses in them, also in a footnote, stay letters', async () => {
  const source = 'About \\$3, \\*not\\* **a\\*b**, 1\\. \\<b\\> C:\\dir `\\$` [a \\] b](https://example.com/a\\_b) https://example.com/c\\_d.'
  const link = (to: string, label = to) => `<a href="${to}">${label}</a>`
  const said = (named: string) => `<p>About $3, *not* <b>a*b</b>, 1. &#60;b&#62; C:\\dir <code>\\$</code> ${named} ${link('https://example.com/c_d')}.</p>`
  assert.equal(bodyOf((await reported(source)).shown()), said(`${link('https://example.com/a_b', 'a ] b')} (example.com)`))
  const at = await page(made(), { whole: async () => ({ body: { text: source } }) })
  at.press({ answer: 'w-0000000000000005' })
  await at.settle()
  assert.equal(signs(at.byId('whole').innerHTML), said(`a ] b (${link('https://example.com/a_b')})`))
  // An address of a person too, but not after a backslash that is itself escaped, nor in code.
  const people = 'Ask a\\@example.com, all\\_of\\-it\\@my\\-shop\\.example\\.com, twice\\\\@example.com and `code\\@example.com`.'
  assert.equal(text(bodyOf((await reported(people)).shown())), 'Ask a@example.com, all_of-it@my-shop.example.com, twice\\@example.com and code\\@example.com .')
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
  const { shown } = await reported(evil)
  assert.doesNotMatch(shown(), /<(img|script|u|s)\b|href="(?!https:|#)|<[^>]*"onclick/)
  for (const letters of [
    '<img src=x> b example.com, opened 02/01',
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
  assert.match(text(articleOf(shown())), /^Updated /)
  let html = shown()
  Object.defineProperty(at.byId('view'), 'innerHTML', {
    get: () => html,
    set: (to: string) => {
      html = to
      for (const [, id] of to.matchAll(/id="((?:lane|grid)-[^"]*)"/g)) Object.assign(at.byId(id!), { id, scrollLeft: 0, scrollTop: 0 })
    },
  })
  const ids = ['lane-goals', 'lane-topic-shop/retries', 'grid-1-shop/retries']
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
    [`${hash}&part=learned`, ['1 Retries <i>', '2 Learned', '3 14/01', '3 02/01', '3 30/12/2025']],
  )
  for (const gone of ['shop/gone', 'gone/retries', 'shop', '%/x', 'shop/%'])
    assert.match(text((await page(view, { hash: `#goals?topic=${gone}` })).byId('view').innerHTML), /^Work Tasks The export .* Research No goal yet\. /, gone)
  // On a phone the way back is to the row that leads to it.
  const other = await page(view, { hash: '#goals' })
  const did: string[] = []
  const heading = { focus: () => did.push('h1') }
  other.byId('view').querySelector = (selector: string) => (selector === 'h1' ? heading : null)
  other.go(hash)
  assert.deepEqual([shows(other), did.splice(0)], ['1 Retries <i>', ['h1']])
  Object.assign(other.byId('topics-other'), { scrollIntoView: () => did.push('seen'), focus: () => did.push('row') })
  other.history.back()
  assert.deepEqual([other.location.hash, shows(other), did.splice(0)], ['#goals', '1 Work', ['seen', 'row']])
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
    assert.match(text(other.byId('view').innerHTML), /^Other topics Retries <i> shop /)
    other.turn(false)
    assert.deepEqual(bar(), every)
    other.turn(false, 820)
    assert.deepEqual(bar(), [])
    other.history.back()
    assert.deepEqual(bar(), every)
  }
  did.splice(0)
  Object.assign(other.byId('topics-other'), { focus: () => did.push('topic') })
  // On a computer it stands beside the list: the focus goes to its title, and on the way back to its row.
  other.turn(false)
  Object.assign(other.byId('mid'), { focus: () => did.push('mid') })
  other.go('#goals')
  did.splice(0)
  other.go(hash)
  assert.deepEqual(did.splice(0), ['seen', 'mid'])
  other.history.back()
  assert.deepEqual([other.location.hash, did.splice(0)], ['#goals', ['seen', 'topic']])
  // What is opened beside the list takes the focus to its title, but not from the row that was pressed.
  other.byId('view').querySelector = (selector: string) => (selector === 'h1' ? heading : { focus: () => did.push(selector) })
  other.focus({ tagName: 'A', id: 'topics-other', dataset: {}, closest: () => null })
  const before = other.scrolls()
  other.go('#goals?other')
  assert.ok(!did.splice(0).includes('mid'))
  other.focus({ tagName: 'A', id: 'way', dataset: {}, closest: () => null })
  other.go(hash)
  assert.deepEqual([did.at(-1), other.scrolls() - before], ['mid', 0])
})

test('what could not be read reads "not known", never none and never 0, with why, on every page', async () => {
  const none = await page(
    made((answer) => Object.assign(answer.todo, { items: [], unknown: 'no' }), {
      host: { failed: 'no answer' },
      workers: { failed: 'no answer' },
      research: { failed: 'no answer' },
      works: { failed: 'no answer' },
    }),
  )
  none.turn(false)
  for (const [hash, lines] of [
    [
      '',
      `
      # 2 things for you
      == What waits for you, and the Accounts
      > Gemini 2 Sign in
      [shop] Keep the old import command? Question
      ## Accounts
      Release aaaaaaa
      The quota is not known.
      == What was chosen
      ## Sign in Gemini 2
      Signed out, seen 6 h ago
      gemini-website/2
      The Accounts are not known.
    `,
    ],
    [
      '#goals',
      `
      # Work
      == Work
      ## Tasks
      [shop] The export command writes CSV Running, 19 min
      Waiting Not known
      Next Not known
      Done Not known
      ! The task lists are not known.
      ## Research
      The goals are not known: this page does not read them.
      The schedules are not known.
      The answers are not known.
      == What is opened
      Press a row to open it here.
    `,
    ],
    [
      '#operations?schedule',
      `
      # Operations
      == How it runs
      Not all is known.
      ## Runs well
      Limits Not known
      Accounts Not known
      > Schedules Not known
      == Schedules
      ## Schedules
      ### Being asked now
      Not known.
      Which questions come is not known.
      The schedules are not known.
      The answers are not known.
    `,
    ],
    [
      '#system',
      `
      # 2 things for you
      == What waits for you, and the Accounts
      > Gemini 2 Sign in
      [shop] Keep the old import command? Question
      ## Accounts
      Release aaaaaaa
      The quota is not known.
      == What was chosen
      ## Sign in Gemini 2
      Signed out, seen 6 h ago
      gemini-website/2
      The Accounts are not known.
    `,
    ],
  ] as const) {
    reads(none(hash), lines, hash)
    assert.doesNotMatch(text(none(hash)), /No task here|No answer yet|No question|Nothing/, hash)
  }
  const bad = { project: 'shop', file: 'retries.yml', why: 'title is no <b>text' }
  const projects = { project: '', file: 'projects', why: 'could not be read (EACCES)' }
  const more = [{ project: 'shop', count: 2 }]
  const [asks, retries] = ['#operations?schedule', topicAt('shop', 'retries')]
  const left = (more: object) => (view: any) => {
    view.learning.topics = view.learning.topics.filter((t: any) => t.topic !== 'retries')
    Object.assign(view.learning, { refused: [], more: [] }, more)
  }
  const learnt = (more: object) => (view: any) => (view.learning = { topics: [], refused: [], more: [], ...more })
  const older = (view: any) => ((view.results = []), (view.resultsMore = true))
  const runs = (view: any) => view.running.push({ ...view.running[0], id: ref(41), workflow: 'research' })
  const untold = (view: any) => Object.assign(view, { schedules: [], schedulesUnknown: true })
  const problem = 'an edit of the settings was refused: Schedule often: <why>'
  // Each with what the list says, then what the opened page says and what it does not.
  for (const [change, row, hash, says, never] of [
    [() => {}, 'Tasks The export command', asks, 'often: 5 more questions not read.'],
    [(view) => (view.settings.turns[0] = { name: 'often', failed: 'EACCES' }), 'Tasks The export command', asks, 'Which others come is not known.'],
    [(view) => view.settings.turns.shift(), 'Tasks The export command', asks, 'often: Its questions are not known.'],
    [
      (view) => (view.settings = { failed: 'no YAML', entries: [], turns: [] }),
      'Tasks The export command',
      asks,
      'Which questions come is not known.',
      'No question',
    ],
    [untold, 'Tasks The export command', asks, 'often: Next time not known', '09:30'],
    [untold, 'Tasks The export command', '#goals', 'The schedules are not known.', 'Not read by the Host yet'],
    // Every running Work is known, so older answers that were not read hide nothing that is asked now, but a running research does.
    [older, 'Tasks The export command', asks, 'Being asked now None at this moment.', 'now Not known'],
    [
      (view) => (
        older(view),
        (view.settings.entries = [view.settings.entries[2]]),
        (view.settings.turns = [view.settings.turns[2]]),
        (view.schedules = [view.schedules[1]])
      ),
      'Tasks The export command',
      asks,
      'None at this moment.',
    ],
    [
      (view) => (older(view), (view.settings.turns[0] = { name: 'often', failed: 'EACCES' })),
      'Tasks The export command',
      asks,
      'Which others come is not known.',
    ],
    [(view) => (older(view), runs(view)), 'Tasks The export command', asks, 'Being asked now Not known.', 'None at'],
    [(view) => (older(view), (view.runningLeft = 1)), '1 running Work not shown.', asks, 'Being asked now Not known.', 'None at'],
    [(view) => ((view.results = []), view.unknown.push('research.list: gone')), 'Tasks The export command', asks, 'Being asked now Not known.', 'None at'],
    [(view) => (runs(view), (view.resultsMore = true)), 'Tasks The export command', '#goals', 'Older answers of research are not read.'],
    [(view) => (view.resultsMore = true), 'Older answers of research are not read.', topicAt('shop', ''), 'Older answers of research are not read.'],
    [(view) => delete view.learning, 'The goals are not known: this page does not read them.', retries, 'The report is not known.', 'No report'],
    // The report and the insights of a topic whose file was left out, which has a sign in its row in place of that line in the list.
    [left({ refused: [bad] }), 'Other topics Asking', retries, 'The report is not known. shop/retries.yml is left out: title is no <b>text', 'No report'],
    [left({ refused: [bad] }), 'Other topics Asking', '#goals?other', 'Retries Report not read, in trouble', 'left out'],
    [left({ refused: [projects] }), 'projects is left out', retries, 'The report is not known. projects is left out: could not be read (EACCES)', 'No report'],
    [left({ more }), '2 files of shop/learning are not read.', retries, 'Learned Not known.', 'No report'],
    [left({ refused: [{ ...bad, project: 'library' }] }), 'library/retries.yml is left out', retries, 'No report yet.', 'Learned Not known'],
    [left({ refused: [{ ...bad, file: 'gone.yml' }] }), 'shop/gone.yml is left out', retries, 'No report yet.', 'Learned Not known'],
    [
      (view) => ((view.settings.failed = 'no YAML'), (view.host.problems = [problem])),
      `no YAML ${problem}`,
      asks,
      'Schedules no YAML Being asked now',
      `${problem} Being`,
    ],
  ] as [(view: any) => void, string, string, string, string?][]) {
    const at = await page(researched(change))
    const list = `${text(at('#goals'))} ${text(at('#operations'))}`
    assert.ok(list.includes(row), `${row}: ${list}`)
    const shown = text(at(hash))
    assert.ok(shown.includes(says), `${says}: ${shown}`)
    if (never) assert.ok(!shown.includes(never), `${never}: ${shown}`)
  }
  // Of a Project that is shown alone, the files of another say nothing.
  const at = await page(researched(learnt({ refused: [bad] })))
  at.press({ project: 'library' })
  assert.doesNotMatch(text(at('#goals')), /left out/)
  // Also beside the tasks that are known, with how many lists are not shown.
  const some = text((await page(made((answer) => Object.assign(answer.todo, { unknown: 'no', omitted: 4 }))))('#goals'))
  for (const line of ['The export command writes CSV ', 'The task lists are not known.', 'The task lists of 4 more Projects are not shown.'])
    assert.ok(some.includes(line), some)
})

/** `status` names no Account: a page has those that a test gives. */
const names = (entries: Record<string, Named>): Partial<Answers> => ({ names: { result: new Map(Object.entries(entries)) } })

test('a ref or a Project named constructor or __proto__ changes nothing', async () => {
  const odd = { label: 'Odd', email: 'odd@example.com' }
  const entries = Object.fromEntries(['constructor', '__proto__'].map((name) => [name, odd]))
  const [plain, named] = [await page(made()), await page(made(undefined, names(entries)))]
  for (const hash of ['', '#goals']) assert.equal(named(hash), plain(hash), hash)
  const project = await page(
    made((answer) => {
      noneRuns(answer)
      answer.todo.items = [{ project: 'constructor', list: listed([item('Lay the floor')]) }]
    }),
  )
  for (const chosen of [false, true]) {
    if (chosen) project.press({ project: 'constructor' })
    // No list of this Project failed, whatever every object holds under its name.
    const rest = chosen
      ? []
      : ['Other topics Not known', '  ## Goal not known', '  [shop] Formats', '  [shop] Other answers 05:00', '  Library search ! In trouble']
    const all = ['## Tasks', 'Waiting 0', 'Next 1', '  [constructor] Lay the floor', 'Done 0', '## Research', ...rest]
    assert.deepEqual(workLines(project).flat(), [...all, 'The goals are not known: this page does not read them.'])
  }
})

test('the dialog of an Account has its state, each live window with its reset, percent and ceiling, and the resets that are free, which its line on Home does not have', async () => {
  const until = '2026-01-16T00:00:00.000Z'
  const known = [
    { name: 'Later', until: '2026-01-17T09:00:00.001Z' },
    { name: 'Soon', until: '2026-01-17T09:00:00.000Z' },
    { name: 'Gone', until: AT },
    { name: 'Open' },
    { name: 'Open' },
    { name: 'Next', until: '2027-01-02T10:00:00.000Z' },
  ]
  const having = (ref: string, windows: object, resets?: object, more: object = {}) => ({
    ...account(ref, 'headroom'),
    quota: { observedAt: AT, windows, resets },
    ...more,
  })
  const cases: [ReturnType<typeof account>, string][] = [
    [
      having('claude-code/1', { ...usual(9, 38), opus_week: { percentUsed: 31.6 } }, { available: 8, known }, { quotaCeilingPercent: 90 }),
      `
        ## Night work
        claude-code/1, night@example.com
        ## Quota
        5-hour limit Resets 11:00 System stops at 90% 9% used
        Weekly limit Resets 02:00 18/01 System stops at 90% 38% used
        Opus week System stops at 90% 32% used
        ## Limit resets
        Later expires 09:00 17/01 1 available
        Soon expires 09:00 17/01 1 available
        Open does not expire 2 available
        Next expires 10:00 02/01/2027 1 available
        Limit reset expiry not known 2 available
      `,
    ],
    [
      account('codex/1', 'over', { seven_day: win(92) }, { until }),
      `
      ## Codex 1
      codex/1, day@example.com
      Paused until 00:00 16/01
      ## Quota
      Weekly limit Resets 02:00 18/01 92% used
    `,
    ],
    [
      account('codex/2', 'over', { seven_day: win(100) }, { until }),
      `
      ## Codex 2
      codex/2
      Paused until 00:00 16/01
      ## Quota
      Weekly limit Resets 02:00 18/01 100% used
    `,
    ],
    // Judged by the windows that had not reset at the read; an end that has passed is not said.
    [
      account('codex/3', 'over', { five_hour: win(100, '2026-01-15T08:00:00.000Z'), seven_day: win(92) }, { until: '2026-01-15T08:00:00.000Z' }),
      `
        ## Codex 3
        codex/3
        At its ceiling
        ## Quota
        Weekly limit Resets 02:00 18/01 92% used
      `,
    ],
    [
      having('codex/4', usual(10, 96), { available: 0, known: [] }, { quotaCeilingPercent: 100 }),
      `
      ## Codex 4
      codex/4
      ## Quota
      5-hour limit Resets 11:00 10% used
      Weekly limit Resets 02:00 18/01 96% used
    `,
    ],
    // As Home says it: at its ceiling, until the last of the windows that are resets.
    [
      having('codex/5', usual(91, 96), undefined, { quotaCeilingPercent: 90 }),
      `
      ## Codex 5
      codex/5
      At its ceiling until 02:00 18/01
      ## Quota
      5-hour limit Resets 11:00 System stops at 90% 91% used
      Weekly limit Resets 02:00 18/01 System stops at 90% 96% used
    `,
    ],
    [
      account('muse-website/1', 'blind', { seven_day: win(5), five_hour: { percentUsed: 6 } }),
      `
      ## Muse 1
      muse-website/1
      Quota read at 09:00
      ## Quota
      Weekly limit Resets 02:00 18/01, read at 09:00 5% used
      5-hour limit Read at 09:00 6% used
    `,
    ],
    [
      account('muse-website/2', 'headroom', { seven_day: win(5, '2026-01-15T08:00:00.000Z') }),
      `
      ## Muse 2
      muse-website/2
      Reset since the last reading
    `,
    ],
    [
      account('kimi-website/1', 'blind'),
      `
      ## Kimi 1
      kimi-website/1
      Quota not known
    `,
    ],
    [
      account('kimi-website/4', 'headroom'),
      `
      ## Kimi 4
      kimi-website/4
      Gives no number
    `,
    ],
    [
      account('kimi-website/2', 'resting', undefined, { until }),
      `
      ## Kimi 2
      kimi-website/2
      Paused until 00:00 16/01
    `,
    ],
    [
      account('kimi-website/3', 'signed-out'),
      `
      ## Kimi 3
      kimi-website/3
      ! Signed out
    `,
    ],
  ]
  const labels = {
    'claude-code/1': { label: 'Night work', email: 'night@example.com' },
    'codex/1': { email: 'day@example.com' },
    'codex/9': { label: 'Nobody' },
  }
  const at = await page(made(quiet, { workers: { result: { workers: cases.map(([one]) => one) } as any }, ...names(labels) }))
  for (const [{ ref }, says] of cases) {
    const html = at.press({ acc: ref })
    reads(html, says, ref)
    // A bar is as long as its percent, and its mark stands at the ceiling.
    const widths = [...html.matchAll(/>(\d+)% used</g)].map(([, used]) => ({ width: `${used}%` }))
    if (widths.length) assert.deepEqual(at.placed('i[data-w]').slice(-widths.length), widths, ref)
    if (ref === 'claude-code/1') assert.deepEqual(at.placed('b[data-c]'), Array(3).fill({ left: '90%' }))
  }
  for (const [ref, says] of [
    ['muse-website/1', 'Muse 1'],
    ['kimi-website/2', 'Kimi 2 Paused, back 00:00 16/01'],
  ] as const)
    assert.ok(quotaRows(at()).get(ref)!.text.startsWith(says), quotaRows(at()).get(ref)!.text)
  assert.equal(quotaRows(at()).get('claude-code/1')!.text, 'Night work 38% 02:00 18/01')
  // An address stands only where its Account is open.
  for (const hash of ['', '#goals']) assert.doesNotMatch(at(hash), /night@|day@|Nobody/, hash)
  // One that was read before its reset and is drawn after it is told as it was read, without the end that has passed.
  const early = '2026-01-15T08:00:00.000Z'
  const over = account('codex/1', 'over', { five_hour: win(100, early), seven_day: win(50) }, { until: early })
  const before = await page(made((answer) => (quiet(answer), (answer.at = '2026-01-15T07:00:00.000Z')), { workers: { result: { workers: [over] } as any } }))
  for (const html of [before(), before.press({ acc: 'codex/1' })]) {
    assert.match(text(html), /out of quota/i)
    assert.doesNotMatch(text(html), /reserve|ceiling|until|back/)
  }
  // With the Accounts not read, one that `status` names as signed out has its dialog.
  const unread = await page(made(undefined, { workers: { failed: 'no' } }))
  reads(
    unread.press({ acc: 'gemini-website/2' }),
    `
    ## Gemini 2
    gemini-website/2
    ! Signed out, seen 6 h ago
    The Accounts are not known.
  `,
  )
})

const headings = (html: string) => [...html.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/g)].map(([, level, name]) => `${level} ${text(name!)}`)

/** No heading is more than one level under the one before it. */
const noSkip = (html: string, where: string) =>
  headings(html).reduce((above, one) => {
    assert.ok(Number(one[0]) <= above + 1, `${where}: ${headings(html).join(' | ')}`)
    return Number(one[0])
  }, 0)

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

const RUNS: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'codex/1']]]]) }]]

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
  at.go(linkOf(wholeList(at), 'a'))
  await at.settle()
  return at
}

/** What stands at an address within the task that is open, such as its report: the page goes there and back. */
const within = async (at: Opened, part: string) => {
  const from = at.location.hash
  at.go(from + part)
  await at.settle()
  const html = taskOf(at)
  at.go(from)
  return html
}
const reportOf = (at: Opened) => within(at, '&report')
/** The lines of the other changes of a task in their list: the state that gives each its colour, and its words. */
const changesOf = (html: string) =>
  [...html.matchAll(/<a class="it" id="work-[^>]*>([\s\S]*?)<\/a>/g)].map(([, line]) => [/<span class="st (\w*)">/.exec(line!)?.[1] ?? '', text(line!)])
const oneWork = (n: number, status = 'succeeded', more: object = {}) => ({ id: ref(n), workflow: 'development', status, ...more })
const pullAt = (number: number, state = 'open') => ({ repository: 'example/shop', number, state })

test('the page Work has each task once, in the group of what it does now, with its step and for how long it runs, why it failed, what it waits for or its state; what waits for anything but the operator, comes next or is done is behind a row with its number, those done with the newest first, and what was left out is counted', async () => {
  const all = { state: 'in progress', when: 'before-02-01' }
  const landed = { state: 'in progress', stalled: true, because: '#7 is merged; nothing further is linked' }
  const seven = pullAt(7, 'merged')
  const items = [
    item('Off', { when: 'after-stable' }),
    item('Lost', { state: 'unknown', pulls: [pullAt(7)] }),
    item('End', { state: 'done', doneAt: '2026-01-13', works: [oneWork(9, 'failed')] }),
    item('Undated', { state: 'done' }),
    item('Late', { state: 'done', doneAt: '2026-01-14T11:00:00.000Z' }),
    item('Early', { state: 'done', doneAt: '2026-01-14T07:00:00.000Z' }),
    item('Ask', { state: 'waiting' }),
    // What it waits for is the last part of its reason.
    item('Day', { state: 'waiting', because: 'it waits for the day 2026-02-08' }),
    item('After', { state: 'later', because: 'nothing is linked; it waits for the item Stop' }),
    item('Both', { state: 'waiting', because: 'it waits for the item Off and the day 2026-02-08' }),
    item('Nowhere', { state: 'later', because: 'the list says it waits for: the item far-away' }),
    item('Word', { state: 'waiting', because: 'the list says it waits for: a better day' }),
    item('Asked', { state: 'waiting', because: 'the operator is asked: Which way?' }),
    ...Array.from({ length: 10 }, (_, n) => item(`T${n}`)),
    item('Stop', { ...all, stalled: true, because: `the result of its last Work ${ref(9)} was not published`, works: [oneWork(9)] }),
    item('Bake', { state: 'in progress', when: 'before-stable' }),
    // Named by a question to the operator, also while a Work of it runs.
    item('Merge', { state: 'in progress', works: [oneWork(4, 'running')], pulls: [pullAt(41)] }),
    item('CI', { ...all, works: [oneWork(9, 'failed')], pulls: [pullAt(42)] }),
    item('Fails', { ...all, works: [oneWork(9, 'failed'), oneWork(8)], pulls: [pullAt(43)] }),
    item('Mended', { ...all, works: [oneWork(8), oneWork(9, 'failed')], pulls: [seven, pullAt(43)] }),
    item('Due', all),
    // Nothing is stuck where every pull request is merged and nothing further is linked, but where the last Work failed.
    item('Landed', { ...landed, works: [oneWork(8)], pulls: [seven] }),
    item('Closed', { ...landed, works: [oneWork(8)], pulls: [seven, pullAt(8, 'closed')] }),
    item('Unread', { ...landed, works: [oneWork(9, 'failed'), oneWork(8)], pulls: [seven] }),
    item('Mine', { ...all, works: [oneWork(9, 'failed'), oneWork(1, 'running')], pulls: [pullAt(42)] }),
  ]
  const shown = made(
    (answer) => {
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
      answer.pullRequests.items[0].open.items.push({ ...pullOf(42), checks: 'failing' })
      answer.operator.asked.items = [questionOf('May PR 41 be merged?', { item: 'other', pulls: [{ repository: 'example/shop', number: 41, state: 'open' }] })]
      answer.todo = { ...answer.todo, items: [{ project: 'shop', list: listed([]) }], omitted: 1 }
    },
    {
      lists: [['shop', { result: { project: 'shop', doneEarlier: 4, items: items.map((one) => ({ works: [], pulls: [], ...one })) } as any }]],
      shown: [1, 2, 3].map((n) => {
        const work: any = workShow(ref(n), [[['check-1', 'implement', 'review'][n - 1]!, 'running', [['running', 'codex/1']]]])
        // The step of the last two began later than their Work.
        if (n > 1) work.steps[0].attempts[0].startedAt = '2026-01-15T08:48:00.000Z'
        return [ref(n), { result: work }]
      }),
      works: { result: { works: [{ id: ref(3), status: 'running', admittedAt: AT, reviews: { number: 41, url: 'https://example.com/shop/pull/41' } }] } },
    },
  )
  const at = await page(shown)
  const list = `
    ## Tasks
    [shop] Merge Waiting, 56 min
    [shop] Mine Check 2, 59 min
    [library] Of another At the Check, 55 min
    [shop] A receipt shows the tax Review, PR 41, 12 min
    [shop] Alone. More of it Writing, 12 min
    [shop] Stop ! Stalled
    [shop] CI ! CI failed
    [shop] Fails ! Failed
    [shop] Closed ! Stalled
    [shop] Unread ! Failed
    [shop] Asked You
    Waiting 7+
      [shop] Ask Waiting
      [shop] Day Until 08/02
      [shop] After After Stop
      [shop] Both Until 08/02, after Off
      [shop] Nowhere After another task
      [shop] Word Waiting
      [shop] Mended PR 43
    Next 14+
      [shop] Off Later
      [shop] T0
      [shop] T1
      [shop] T2
      [shop] T3
      [shop] T4
      [shop] T5
      [shop] T6
      [shop] T7
      [shop] T8
      [shop] T9
      [shop] Bake In progress
      [shop] Due Before 01/02
      [shop] Landed Part merged
    State not known 1+
      [shop] Lost
    Done 8+
      [shop] Late 14/01
      [shop] Early 14/01
      [shop] End 13/01
      [shop] Undated
      4 older tasks are not shown.
    The task lists of 1 more Project are not shown.
    2 running Works not shown.
  `
  for (const width of [402, 820, 821, 1320]) {
    at.turn(width === 402, width)
    assert.deepEqual(tasksOf(at), seenAs(list), `${width}`)
  }
  // Only what failed and what runs has a colour.
  const colours = (html: string) => [...new Set([...html.matchAll(/<span class="st (\w*)">/g)].map(([, kind]) => kind))]
  assert.deepEqual(colours(at('#goals')), ['runs', 'failed', ''])
  for (const list of ['waiting', 'next', 'done']) assert.deepEqual(colours(paneOf(at(`#goals?tasks=${list}`))), [''], list)
})

test('without the whole list of a Project the page Work has the tasks that `status` gives, reads from the reason what runs and what failed, and says what is missing', async () => {
  const at = await page(
    made((answer) => {
      answer.running.omitted = 2
      answer.todo = { ...answer.todo, omitted: 2 }
      answer.todo.items[0].list.items = [
        item('Mine', { state: 'in progress', because: `${RUNNING} runs` }),
        item('Cut', { state: 'in progress', because: `${ref(5)}, ${ref(6)} run; the Host holds no Work ${ref(3)}` }),
        item('Ask', { state: 'waiting', because: `its last Work ${ref(8)} failed; a word` }),
        item('Old', { state: 'done', because: `done on 2026-01-02, says the list; its last Work ${ref(8)} failed` }),
      ]
    }),
  )
  assert.deepEqual(
    workLines(at).flat(),
    seenAs(`
    ## Tasks
    [shop] Mine Running, 19 min
    [shop] Cut Running
    [shop] Ask ! Failed
    Waiting Not known
    Next Not known
    Done 1+
      [shop] Old
    4 more tasks not shown.
    The task lists of 2 more Projects are not shown.
    2 running Works not shown.
    ## Research
    Other topics Not known
      ## Goal not known
      [shop] Formats
      [shop] Other answers 05:00
      Library search ! In trouble
    The goals are not known: this page does not read them.
  `),
  )
  at.go('#goals?task=shop/Old')
  reads(
    taskOf(at),
    `
    ## shop Old
    Done
    The Works are not known: the Host gave no whole list of this Project.
    Done on 02/01, says the list. Its last Work failed.
  `,
  )
})

test('a task waits for the operator while a question is asked on it, or for the merge of an open pull request of it', async () => {
  const [yes, no] = ['You, on Home', '(?:PR 41|In progress|Part merged)']
  const about = (number: number, repository = 'example/shop') => ({ item: 'other', pulls: [{ repository, number, state: 'open' }] })
  for (const [asked, pulls, state, id = 'Merge'] of [
    [{ item: 'Merge' }, [pullAt(41)], yes],
    [{ item: 'Merge' }, [], yes],
    // The names of a repository are one in any capitals.
    [about(41, 'Example/Shop'), [pullAt(41)], yes],
    // `status` cuts a long id, and a question has it whole.
    [{ item: `merge-${'x'.repeat(50)}` }, undefined, yes, `merge-${'x'.repeat(31)}…`],
    [{ item: 'Merge', project: 'library' }, [pullAt(41)], no],
    [{ item: 'other' }, [pullAt(41)], no],
    [about(41), [pullAt(7, 'merged'), pullAt(41)], yes],
    [about(41), [pullAt(41, 'merged')], no],
    [{ ...about(41), project: 'library' }, [pullAt(41)], no],
    // The same number of another repository is another pull request.
    [about(41, 'example/other'), [pullAt(41)], no],
    // Without the whole list, the reason and the open pull requests tell.
    [about(41), undefined, yes],
  ] as [object, object[] | undefined, string, string?][]) {
    const one = item(id, { title: 'Merge', state: 'in progress', because: '#41 is open' })
    const ask = (answer: any) => {
      noneRuns(answer)
      answer.operator.asked.items = [questionOf('May it be merged?', asked)]
      if (!pulls) answer.todo.items[0].list.items = [one]
    }
    const at = await page(pulls ? lists([{ ...one, pulls }], {}, ask) : made(ask))
    assert.match(wholeList(at), new RegExp(`>Merge</span><span class="st \\w*">${state}</span></a>`), JSON.stringify(asked))
  }
})

test('a running Work that no item of a list holds is a task of its own, whose row opens its steps, also where its list could not be read or it has no Project; once it ended or an item holds it, it is none', async () => {
  const work = shownWork(1, [['implement', 'running', [['running', 'codex/1']]]])
  const read = { item: async () => ({ status: 200, body: { works: [work] } }) }
  for (const [shown, project] of [
    [lists([]), 'shop'],
    [lists([], { lists: [['shop', { failed: 'gone' }]] }), 'shop'],
    [lists([], {}, (answer) => delete answer.running.items[0].project), ''],
  ] as const) {
    const at = await page(shown, read)
    at.go(linkOf(wholeList(at), 'The export command writes CSV'))
    await at.settle()
    assert.deepEqual(at.asked, [`project=${project}&item=${ref(1)}&works=${ref(1)}`])
    // Its ID stands in its address alone.
    assert.match(
      text(taskOf(at)),
      /^(shop )?The export command writes CSV In progress Codex 1 Running for 19 min How it went Writing Running (?!.*w-0).*Full report$/,
    )
  }
  for (const next of [lists([], {}, noneRuns), lists([item('export', { state: 'in progress', works: [oneWork(1, 'running')] })])]) {
    const shown = lists([])
    const at = await page(shown, { ...read, hash: `#goals?task=shop/${ref(1)}` })
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
    assert.match(text(at.byId('view').innerHTML), /^Work Tasks (Export |Waiting 0 Next 0 Done 0 Research)/)
  }
})

const factsOf = (html: string, kind: string) =>
  (RegExp(`<div class="${kind}">((?:<div[^>]*>[\\s\\S]*?</div>)*)</div>`).exec(html)?.[1] ?? '').split('</div>').slice(0, -1).map(text)
/** The rows of what runs, which come first in Tasks. */
const runs = (at: Opened) =>
  [
    ...at('#goals')
      .split('<section id="tasks">')[1]!
      .split('id="tasks-wait"')[0]!
      .matchAll(/<a class="card"[^>]*>([\s\S]*?)<\/a>/g),
  ].map(([, row]) => text(row!))

test('a question of research that is asked now stands once under what runs, with its Topic, its step and for how long; one that research does not have is a task, and one that an item holds is that item', async () => {
  const asks = (n: number, project: string) => ({
    id: ref(n),
    title: `Question ${n}?`,
    workflow: 'research',
    project,
    admittedAt: `2026-01-15T08:0${n}:00.000Z`,
  })
  const answer = (n: number, project: string) => ({ ...researchList().results[0]!, work: ref(n), title: `Question ${n}?`, project, status: 'running' })
  const view = (items: object[], running: object[], results: object[] | undefined, omitted = 0) =>
    lists(items, { research: results ? { result: { results } as any } : { failed: 'gone' } }, (one) => (one.running = { items: running, omitted }))
  const all = [asks(1, 'shop'), asks(2, 'library'), asks(3, 'shop'), asks(4, 'shop'), asks(5, 'shop')]
  const known = [answer(1, 'shop'), answer(2, 'library'), answer(3, 'shop'), answer(5, 'shop')]
  const held = item('Held', { state: 'in progress', works: [oneWork(5, 'running', { workflow: 'research' })] })
  const idle = item('Idle')
  for (const [shown, rows, asked, project] of [
    [
      view([held, idle], all, known, 1),
      ['Held Running, 55 min', 'Question 4? Running, 56 min', 'Question 2? Asking, 4 h', 'Question 1? Asking, 4 h', 'Question 3? Asking, 4 h'],
      [1, 2, 3, 5],
    ],
    [
      view([held, idle], all, known),
      ['Held Running, 55 min', 'Question 4? Running, 56 min', 'Question 1? Asking, 4 h', 'Question 3? Asking, 4 h'],
      [1, 3, 5],
      'shop',
    ],
    [view([held, idle], all, known), ['Question 2? Asking, 4 h'], [2], 'library'],
    // An answer that ended is asked no more, whatever still runs; and with the answers not read each is a row.
    [view([], [asks(1, 'shop')], [{ ...answer(1, 'shop'), status: 'succeeded' }]), ['Question 1? Running, 59 min'], []],
    [view([], all.slice(0, 2), undefined), ['Question 2? Running, 58 min', 'Question 1? Running, 59 min'], []],
  ] as [any, string[], number[], string?][]) {
    const at = await page(shown)
    if (project) at.press({ project })
    assert.deepEqual(runs(at), rows)
    const now = text(at('#operations?schedule')).split('Being asked now')[1]!
    assert.deepEqual([...now.matchAll(/Question (\d)\?/g)].map(([, n]) => Number(n)).sort(), asked)
  }
  // By its address one opens as any task does.
  const work = shownWork(1, [['ask', 'running', [['running', 'codex/1']]]], (one) => (one.status = 'running'), 'Question 1?')
  const one = await page(view([idle], [asks(1, 'shop')], known.slice(0, 1)), { item: async () => ({ status: 200, body: { works: [work] } }) })
  one.go(`#goals?task=shop/${ref(1)}`)
  await one.settle()
  assert.match(text(taskOf(one)), /^shop Question 1\? In progress .*How it went /)
})

/** What an opened task says between its name and its Works: its facts, in their one line, and its sentence, if it has one. */
const standing = (html: string) => ({
  /** The two lines of facts, each in its parts: how it stands, and what was used for the change that is shown. */
  facts: factsOf(html, 'd facts'),
  used: factsOf(html, 'd facts used'),
  says: /<p class="d stands">([\s\S]*?)<\/p>/.exec(html)?.slice(1).map(text)[0],
})

test('an opened task says each of its facts once, in one line under its title, and below its steps why it stands there in words, but not what a fact says', async () => {
  const [a, b, c, d] = [1, 2, 3, 4].map(ref)
  const all = { state: 'in progress' }
  const merged = { because: '#7, #8 are merged, the last on 2026-01-02', pulls: [pullAt(7, 'merged'), pullAt(8, 'merged')] }
  const many = ['merged', 'open', 'closed', 'merged', undefined, 'merged'].map((state, n) => ({
    repository: 'example/shop',
    number: n + 1,
    ...(state ? { state } : { unknown: 'no answer' }),
  }))
  const cases: [object, facts: string, says: string | undefined][] = [
    [{ because: 'nothing is linked' }, 'To do', 'Nothing is linked.'],
    [{ when: 'after-stable', because: 'a word' }, 'Later | Due after stable', 'A word.'],
    [{ state: 'waiting', because: `${a} runs; #7 is open` }, 'Waiting', '1 Work runs. #7 is open.'],
    [{ state: 'waiting', because: 'a word' }, 'Waiting', 'A word.'],
    [{ state: 'unknown', because: 'gh is not signed in' }, 'Not known', 'Could not be checked: gh is not signed in.'],
    // Only what a fact says is left out: not what is of another task, nor anything of a wait.
    [{ ...all, because: '#41 is open; #8 is open; the last look', pulls: [pullAt(41)] }, 'In progress | PR 41 open', '#8 is open. The last look.'],
    [{ ...all, because: '#41 is open', pulls: [pullAt(41)] }, 'In progress | PR 41 open', undefined],
    [{ state: 'waiting', because: '#41 is open', pulls: [pullAt(41)] }, 'Waiting | PR 41 open', '#41 is open.'],
    [{ state: 'waiting', because: '#7 is closed; a word', pulls: [pullAt(7, 'closed')] }, 'Waiting | PR 7 closed', 'A word.'],
    // Why nothing goes on.
    [
      { ...all, stalled: true, because: '#7 is merged; nothing further is linked', pulls: [pullAt(7, 'merged')] },
      'Merged | PR 7 merged',
      'The list does not say what comes next.',
    ],
    [
      { ...all, stalled: true, because: `its last Work ${a} failed; #7 is merged`, works: [oneWork(1, 'failed')], pulls: [pullAt(7, 'merged')] },
      'Stalled | PR 7 merged',
      'Its last Work failed.',
    ],
    [{ ...all, stalled: true, because: `its last Work ${a} was cancelled`, works: [oneWork(1, 'cancelled')] }, 'Stalled', 'Its last Work was cancelled.'],
    [
      { ...all, stalled: true, because: `the result of its last Work ${a} was not published`, works: [oneWork(1)] },
      'Stalled',
      'The result of its last Work was not published.',
    ],
    // A done one says when, whose day is that day wherever the page is read, and one that goes on the last merge.
    [{ ...merged, state: 'done', doneAt: '2026-01-02T11:50:00.000Z' }, 'Done 11:50 02/01 | PR 7 merged, PR 8 merged', undefined],
    [{ ...merged, state: 'done', doneAt: '2026-01-02' }, 'Done 02/01 | PR 7 merged, PR 8 merged', undefined],
    [{ ...merged, state: 'done' }, 'Done | PR 7 merged, PR 8 merged', undefined],
    [{ ...merged, ...all }, 'In progress | PR 7 merged, PR 8 merged, the last 02/01', undefined],
    [{ state: 'done', because: 'done on 2026-01-02, says the list; its last Work failed' }, 'Done', 'Done on 02/01, says the list. Its last Work failed.'],
    // The words of the Host for its Works; with words after them they are of the list, where an ID is "a Work".
    [{ because: `${a}, ${b} run; the Host holds no Work ${c}` }, 'To do', '2 Works run. The Host no longer holds a Work it names.'],
    [{ because: `${a}, ${b}, ${c} and 2 more run; the Host holds no Work ${c}, ${d}` }, 'To do', '5 Works run. The Host no longer holds 2 Works it names.'],
    [{ because: `the Host holds no Work ${a}, ${b}, w-00…` }, 'To do', 'The Host no longer holds Works it names.'],
    [{ because: `its last Work ${a} failed late; ${c}, ${d} run… by hand` }, 'To do', 'Its last Work a Work failed late. A Work, a Work run… by hand.'],
    // Over five pull requests those merged or closed are one link to their list.
    [{ because: 'x', pulls: many.slice(0, 5) }, 'To do | PR 1 merged, PR 2 open, PR 3 closed, PR 4 merged, PR 5 state not known: no answer', 'X.'],
    [{ because: 'x', pulls: many }, 'To do | PR 2 open, PR 5 state not known: no answer, 4 merged or closed', 'X.'],
  ]
  const at = await page(lists(cases.map(([more], n) => item(`i${n}`, more))))
  for (const zone of ['UTC', 'America/Los_Angeles'])
    try {
      process.env.TZ = zone
      for (const [n, [more, facts, says]] of cases.entries()) {
        at.go(`#goals?task=shop/i${n}`)
        const told = standing(taskOf(at))
        assert.deepEqual([told.facts.join(' | '), told.says], [zone === 'UTC' ? facts : facts.replace('11:50', '03:50'), says], JSON.stringify(more))
      }
    } finally {
      process.env.TZ = 'UTC'
    }
  assert.match(taskOf(at), /<a href="#goals\?task=[^"]*&#38;changes">4 merged or closed<\/a>/)
  assert.match(
    text(await within(at, '&changes')),
    /^Earlier changes Other pull requests PR 1 merged .*PR 2 open .*PR 5 state not known: no answer PR 6 merged$/,
  )
  // Without a Work it says that no step is recorded, or that the Host no longer holds those that were.
  const gone = await page(lists([item('new'), item('gone', { because: `the Host holds no Work ${a}` })]))
  for (const [id, says] of [
    ['new', 'No steps recorded.'],
    ['gone', 'The Host no longer holds the Works this task names.'],
  ] as const) {
    gone.go(`#goals?task=shop/${id}`)
    assert.ok(seen(taskOf(gone)).includes(says))
  }
  // One that waits for the operator says its own state too, but not the Account at work, and links its pull request.
  const busyOne = item('a', {
    ...all,
    because: `${RUNNING} runs; #41 is open`,
    works: [oneWork(1, 'running')],
    pulls: [pullAt(41), { number: 9, unknown: 'no destination' }],
  })
  const asks = lists([busyOne], { shown: RUNS }, (answer) => {
    answer.operator.asked.items = [questionOf('May PR 41 be merged?', { item: 'other', pulls: [{ repository: 'example/shop', number: 41, state: 'open' }] })]
  })
  const innerHTML = taskOf(await page(asks, { hash: '#goals?task=shop/a' }))
  assert.deepEqual(standing(innerHTML), {
    says: undefined,
    facts: ['Waits for you, in progress', 'PR 41 open, PR 9 state not known: no destination'],
    used: ['Running for 19 min'],
  })
  assert.match(innerHTML, /<a href="https:\/\/example\.com\/shop\/pull\/41">PR 41<\/a>/)
  // In a reason only the pull request that the view names is a link: not item#41, nor a number that was cut.
  const named = await page(
    made((answer) => (answer.todo.items[0].list.items = [item('Named', { because: 'item#41 and #41 wait for #41…' })])),
    { hash: '#goals?task=shop/Named' },
  )
  const [, reason] = /<p class="d stands">([\s\S]*?)<\/p>/.exec(taskOf(named))!
  assert.equal(occurrences('<a href="https://example.com/shop/pull/41">', reason!), 1)
})

test('the only change of a task has no name of its own, and of two the one that runs is shown; the one that its address names stays so over a read', async () => {
  const work = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]])
  const shown = lists([item('a', { works: [oneWork(1)] })])
  const at = await page(shown, { item: async () => ({ status: 200, body: { works: [work] } }), hash: '#goals?task=shop/a' })
  await at.settle()
  const name = async (next: object = {}) => {
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
    return [text(/<h2>([\s\S]*?)<\/h2>/.exec(taskOf(at))![1]!), ...changesOf(await within(at, '&changes')).map(([, line]) => line)]
  }
  assert.deepEqual([await name(), stepLines(taskOf(at)).length], [['shop A'], 1])
  assert.doesNotMatch(taskOf(at), /Earlier changes/)
  const both = lists([item('a', { works: [oneWork(2, 'running'), oneWork(1)] })])
  assert.deepEqual(await name(both), ['shop A', 'Title 1 Development 15/01'])
  assert.match(text(taskOf(at)), /Running .* Earlier changes 1$/)
  at.go(`#goals?task=shop/a&change=${ref(1)}`)
  at.press({ now: '1' })
  await at.settle()
  assert.match(text(taskOf(at)), /^shop Title 1 Succeeded Codex 1 How it went Writing Done /)
  assert.doesNotMatch(text(taskOf(at)), /Running|Earlier changes/)
})

test('an opened task with one change says without a press how it went, what changed and why it was made, and its report each text as a whole: each step from the first to the last over its reviews and repairs, with its words, its day and why it failed', async () => {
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
  const at = await page(lists([item('a', { state: 'in progress', works: [...made, oneWork(1)], pulls: [pullAt(41)] })]), {
    item: async () => ({ status: 200, body: { works } }),
  })
  for (const phone of [true, false]) {
    at.turn(phone)
    at.go('#goals?task=shop/a')
    await at.settle()
    reads(
      taskOf(at),
      `
      ## shop A
      In progress
      PR 41 open
      Codex 1, Claude 1
      Running for 2 days
      ### How it went
      13/01
      05:00 Writing
      05:40 Check Passed
      14/01
      07:00 Review
      15/01
      08:20 Repair
      08:30 Review 2 ! Failed
      > 08:50 Repair 2 Running
      Check 2 Not begun
      ! Review 2: The <b>reader</b> gave up. One finding is open.
      Nothing is linked.
      ### What changed as first written, 2 repairs since
      The receipt shows the tax. It stands below the sum. It has two digits. A test holds it. Ran the tests of the shop.
      ### Why
      Buyers ask for the tax. The rest is for the Worker.
      Full report
    `,
    )
    const report = await reportOf(at)
    reads(
      report,
      `
      ## Full report
      Development: Title 1
      ### Steps
      13/01
      05:00 Writing
      Codex 1
      05:40 Check Passed
      Host
      14/01
      07:00 Review
      Claude 1
      15/01
      08:20 Repair
      Codex 1
      08:30 Review 2 ! Failed
      Claude 1
      > 08:50 Repair 2 Running
      Codex 1
      Check 2 Not begun
      ### Why
      Buyers ask for the tax .
      The rest is for the Worker.
      ### What changed as first written, 2 repairs since
      The receipt shows the tax.
      It stands below the sum. It has two digits.
      A test holds it.
      Ran the tests of the shop.
      ### What each Worker said
      #### Review
      Reviewed PR 41 at abcdef0 : one fault.
      The tax is rounded twice. A long receipt shows it.
      #### Repair
      The tax is rounded once.
      #### Review 2
      ! The <b>reader</b> gave up. One finding is open.
    `,
    )
    at.dialog().close()
  }
  assert.equal(declared('.rest>.d+.whole'), 'margin-top:8px')
  // What was not said has no heading: a Worker without words, a goal without text; nor has a research, whose words are its answer.
  const bare = (summary?: string) =>
    shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => Object.assign(one.steps[0].attempts[0], { summary }))
  for (const [work, workflow, parts] of [
    [withTask(bare(' \n'), ' \n'), 'development', []],
    [withTask(bare(), 'Buyers ask.'), 'development', ['Why']],
    [{ ...bare('It is so.'), workflow: 'research' }, 'research', []],
  ] as const) {
    const one = await page(lists([item('a', { works: [oneWork(1, 'succeeded', { workflow })] })]), {
      item: async () => ({ status: 200, body: { works: [work] } }),
      hash: '#goals?task=shop/a',
    })
    await one.settle()
    const names = (html: string) => partsOf(html).map(([name]) => name)
    assert.deepEqual(names(taskOf(one)), ['How it went', ...parts])
    const report = await reportOf(one)
    assert.deepEqual(names(report), ['Steps', ...parts, ...(workflow === 'research' ? ['What each Worker said'] : [])])
    if (workflow === 'research') assert.match(report, /What each Worker said.*It is so\./)
  }
  // After a review alone it says that, and after nothing it says nothing.
  const first = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => (one.steps[0].attempts[0].summary = 'It is so.'))
  const read = shownWork(2, [['review', 'succeeded', [['succeeded', 'codex/1']]]], (one) => (one.workflow = { id: 'review', version: 1 }))
  for (const [works, says] of [
    [[first], 'What changed It is so.'],
    // A repair of a change that the list does not have stands alone.
    [[{ ...first, repairs: ref(9) }], 'What changed It is so.'],
    [[first, read], 'What changed as first written, 1 review since It is so.'],
  ] as const) {
    const one = await opensChange([...works])
    for (const html of [taskOf(one), await reportOf(one)]) assert.ok(text(html).includes(says), text(html))
  }
})

test('Why and What changed show the words of the whole text, without a name of what was read and a heading above, in at most three lines, and the report has all of it', async () => {
  const more = 'This goes on for long enough that it is worth a press of the reader, who may want to know it.'
  for (const [said, shown, whole = said] of [
    [`It has e.g. The tax. Two is so. ${more}`, `It has e.g. The tax. Two is so. ${more}`],
    [`It adds:\n\n- One. It has a reason.\n- Two.\n\n${more}`, `It adds: One. It has a reason. Two. ${more}`, `It adds: One. It has a reason. Two. ${more}`],
    ['One is so.\n\n```\nRun it. Then go.\n```', 'One is so. Run it. Then go.', 'One is so. Run it. Then go.'],
    ['## Summary\n\nThe tax stands.\n\nThe end.', 'The tax stands. The end.', 'Summary The tax stands. The end.'],
    // The name of what was read, but not words that say more than it, also over a line that its writer broke.
    [
      'Reviewed PR 41: one fault.\n\n- The tax is rounded twice.',
      'One fault. The tax is rounded twice.',
      'Reviewed PR 41: one fault. The tax is rounded twice.',
    ],
    ['Independent re-review of pull request #7 at 1a2b3c4d. One fault.', 'One fault.'],
    ['Review of pull request #7 at 1a2b3c4d.', undefined],
    ['Muse conversation ab12-cd34', undefined],
    ...[
      'I could not review pull request #7: the files were missing.',
      'Two faults remain from review 2, both in the login.',
      'Review of PR #12 was not finished: the files were missing.',
      'My review of pull request #7 at 1a2b3c4d could not be completed.',
      'Reviewed PR 41 and cannot say that it is safe.',
    ].map((one) => [one, one] as const),
    ['Review of pull request #7\nwas not finished.', 'Review of pull request #7 was not finished.', 'Review of pull request #7 was not finished.'],
  ] as [string, string | undefined, string?][]) {
    const work = withTask(
      shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => (one.steps[0].attempts[0].summary = said)),
      `Asked.\n\n${more}`,
    )
    const at = await opensTask(work, 'succeeded')
    const html = taskOf(at)
    const parts = (one: string) => new Map(partsOf(one) as [string, string][])
    assert.deepEqual([parts(html).get('What changed'), parts(html).get('Why')], [shown, `Asked. ${more}`], said)
    // Each is the one paragraph that the style cuts.
    assert.equal(occurrences('<p class="three">', html), shown ? 2 : 1)
    const report = parts(await reportOf(at))
    assert.deepEqual([report.get('What changed'), report.get('Why')], [whole, `Asked. ${more}`], said)
  }
  // The style shows three lines and a sign that there is more.
  for (const one of ['-webkit-line-clamp:3', 'overflow:hidden']) assert.ok(declared('.three').includes(one), one)
  // A criterion that is not shown has two lines on the task, as has its reason; the report, which has neither class above it, cuts none.
  for (const one of ['display:-webkit-box', '-webkit-line-clamp:2', 'overflow:hidden', 'white-space:normal'])
    assert.ok(`${declared('.proof .need')};${declared('.proof .no .need')}`.includes(one), one)
  assert.match(declared('.proof .no>.three'), /-webkit-line-clamp:2/)
  assert.deepEqual([declared('.need'), declared('.line .need'), declared('.rest .need')], ['', '', ''])
})

test('the text of a Worker and its evidence are drawn from Markdown: a list, a table of bars with its head from the words in brackets, one without, one with marks below its head, and none of two lines or items with one bar each; HTML stays text, and only an https address is a link', async () => {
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
  const at = await page(shown, { item: async () => ({ status: 200, body: { works: [work] } }), hash: '#goals?task=shop/a' })
  await at.settle()
  const glance = taskOf(at)
  const html = await reportOf(at)
  reads(
    html,
    `
      ## Full report
      Development: Title 1
      ### Steps
      Writing
      Codex 1
      ### Why
      Asked by night@example.com, <img src=x>.
      ### What changed
      Done.
      One thing .
      A page ( https://example.com/a ) and a [trap](javascript:alert).
      Rows:
      | rule | case | test
      | <img src=x> | ask night@example.com | holds
      | two | a case that is told in more than forty letters | t ( https://example.com/t )
      No head:
      | | |
      | 1 | a case that is told in more than forty letters | x
      | 2 | a case that is told in more than forty letters | y
      Pairs:
      | way | time
      | once | 1 s
      | twice | 2 s
      One row:
      | rule | case | test
      | tax | none | holds
      Run a | b first. Then c | d too.
      Either this | or that. Or these | or those.
      red | blue
      green | grey
      | Way | Time
      | once | 1 s
      a | b | c
      d | e | f
      ### Asked for its writer says 1 of 1 shown
      #### The receipt of night@example.com has <img src=x>. Writer: shown
      | File | Tests | Red
      | shop.ts | 4 | night@example.com
    `,
  )
  const frames = [...html.matchAll(/<div class="frame" id="([^"]*)" role="region" aria-label="[^"]*" tabindex="0"><table>/g)].map(([, id]) => id)
  assert.equal(new Set(frames).size, 6)
  // Each frame that the scripts write for a table scrolls sideways by itself.
  const framed = [...SCRIPT.matchAll(/<div class="([\w-]+)" id="[^"]*" role="region" aria-label="Table /g)].map(([, name]) => name!)
  assert.deepEqual(framed.sort(), ['frame', 'tb'])
  for (const name of framed) assert.match(STYLE, RegExp(`\\.${name}\\{[^}]*overflow:auto`), name)
  assert.match(declared('.frame :is(th,td)'), /min-width:110px;.*white-space:normal/)
  // At a glance its words alone stand there, in one paragraph.
  assert.match(partsOf(glance).find(([name]) => name === 'What changed')![1]!, /^Done\. One thing\. A page and a trap\. Rows /)
  assert.doesNotMatch(glance, /<table|<img|href="https:/)
  assert.ok(!html.includes('<img'), html)
  assert.deepEqual([...new Set([...html.matchAll(/<a href="([^"]*)"/g)].map(([, to]) => to))], ['https://example.com/a', 'https://example.com/t'])
})

test('a task opens beside the list, and on a phone on a page of its own with the way back to the list; the address names it, and going back and a reload keep to that; its Works are read once each time it is chosen', async () => {
  const items = [item('First'), item('Busy', { state: 'in progress', works: [oneWork(1)] }), item('Other', { state: 'in progress', works: [oneWork(2)] })]
  const shown = lists(items, {}, noneRuns)
  let steps: Parameters<typeof shownWork>[1] = []
  const answer = { item: async (query: URLSearchParams) => ({ status: 200, body: { works: [shownWork(query.get('item') === 'Busy' ? 1 : 2, steps)] } }) }
  const at = await page(shown, answer)
  at.turn(false, 821)
  const see = async (name: string, asked: string[]) => {
    await at.settle()
    const html = at.byId('view').innerHTML
    assert.match(text(taskOf(at)), new RegExp(`^shop ${name} `))
    // Beside the list the row that holds it is marked there, and the way back is to that.
    const wide = html.includes('lane pane')
    if (wide) assert.deepEqual(marked(at), ['tasks-next'])
    assert.match(html, new RegExp(`<p class="${wide ? 'way' : 'back'}"><a class="rep" href="#goals\\?tasks=next"><svg.*?</svg>Next</a></p>`))
    assert.deepEqual([at.dialog().open, at.asked.map((one) => new URLSearchParams(one).get('item'))], [false, asked])
  }
  at.go('#goals')
  at.go(linkOf(wholeList(at), 'Busy'))
  await see('Busy', ['Busy'])
  // A task that comes before it with a read does not take its place, and nothing is read again.
  Object.assign(shown, lists([item('New', { state: 'in progress', works: [oneWork(3)] }), ...items], {}, noneRuns))
  at.press({ now: '1' })
  await see('Busy', ['Busy'])
  at.history.back()
  const other = linkOf(wholeList(at), 'Other')
  assert.equal(other, '#goals?task=shop/Other')
  at.go(other)
  await see('Other', ['Busy', 'Other'])
  // The same task is a page of its own where there is no second column, says the same there, and is not read again.
  const beside = seen(taskOf(at))
  at.turn(false, 820)
  assert.doesNotMatch(at.byId('view').innerHTML, /lane pane|aria-current/)
  assert.deepEqual(seen(taskOf(at)), beside)
  noSkip(at.byId('view').innerHTML, 'on a phone')
  assert.equal(at.byId('pj').innerHTML, '')
  await see('Other', ['Busy', 'Other'])
  at.turn(false, 821)
  at.go('#goals?task=shop/First')
  await see('First', ['Busy', 'Other'])
  at.history.back()
  const reads2 = ['Busy', 'Other', 'Other']
  await see('Other', reads2)
  // Opened again from the list it is read again, so that it shows the steps of now.
  for (const width of [821, 820])
    for (const from of ['#goals?other=shop', '#goals']) {
      at.turn(false, width)
      at.go(from)
      steps = [['implement', 'succeeded', [['succeeded', `codex/${reads2.push('Other')}`]]]]
      at.go(other)
      await see('Other', reads2)
      assert.match(text(taskOf(at)), new RegExp(`Codex ${reads2.length}`), `${from} at ${width}`)
    }
  // On a phone also after another page, which leaves it there.
  at.go('#home')
  at.go(other)
  await see('Other', [...reads2, 'Other'])
  at.turn(false, 821)
  // Another Project does not take it away: it opens by its address alone.
  at.press({ project: 'library' })
  assert.match(at.byId('view').innerHTML, /^<h1>Work<\/h1>/)
  // Without any the list says so.
  const empty = await page({ ...made(quiet), tasks: [], tasksLeft: {}, results: [], schedules: [] })
  empty.turn(false)
  reads(
    empty('#goals'),
    `
    # Work
    == Work
    ## Tasks
    Waiting 0
    Next 0
    Done 0
    ## Research
    The goals are not known: this page does not read them.
    == What is opened
    Press a row to open it here.
  `,
  )

  const again = await page(shown, { ...answer, hash: other })
  assert.match(text(taskOf(again)), /^shop Other /)
  // The address of a task without a page is of no other page.
  const short = await page(shown, { ...answer, hash: '#?task=shop/Other' })
  assert.deepEqual([short.location.hash, text(taskOf(short)).startsWith('shop Other ')], [other, true])
  // One that is not in the list leads to the list, and where that is not whole it is said that this is not known.
  const unknown = '## Task\nThe task list is not known, so this task cannot be shown.'
  const cutId = `a-${'long-'.repeat(20)}id`
  for (const [change, task, says] of [
    [() => {}, 'attic/a'],
    [(answer) => (answer.todo.items = [{ project: 'shop', list: listed([item('b')]) }]), 'shop/a'],
    [(answer) => (answer.todo.items = [{ project: 'shop', list: listed([item('b')], 2) }]), 'shop/a', unknown],
    [(answer) => (answer.todo.unknown = 'no'), 'attic/a', unknown],
    [(answer) => (answer.todo.omitted = 1), 'attic/a', unknown],
    // `status` cuts a long ID, so the open task may be the one with the cut ID.
    [(answer) => (answer.todo.items = [{ project: 'shop', list: listed([item(`${cutId.slice(0, 37)}…`)]) }]), `shop/${cutId}`, unknown],
  ] as [(answer: any) => void, string, string?][]) {
    const one = await page(made(change), { hash: `#goals?task=${task}` })
    if (says) {
      reads(taskOf(one), says, task)
      // No row beside it is that of the task, so the way back stands there too.
      one.turn(false)
      assert.match(one.byId('view').innerHTML, /<p class="way"><a class="rep" href="#goals">/, task)
    } else assert.match(text(one.byId('view').innerHTML), /^Work .*Research /, task)
  }
})

test('a task of several changes has in the list of the earlier ones a line for each but the one that is shown, with its pull request or its kind and its day; what runs or has an open pull request is first, and a press shows one as the task is shown, with its reviews and repairs, the time and cost of all its steps, their Workers, what stopped them, what was published and the evidence', async () => {
  const day = (n: number, more: object = {}) => ({
    startedAt: `2026-01-0${n}T10:00:00.000Z`,
    endedAt: `2026-01-0${n}T10:04:00.000Z`,
    usage: { durationMs: 240_000, costUsd: 1, inputTokens: 1200, outputTokens: 30 },
    ...more,
  })
  const work = (n: number, steps: Parameters<typeof workShow>[1], change: object = {}, attempt: object = {}) =>
    shownWork(n, steps, (one) => {
      Object.assign(one, { admittedAt: `2026-01-0${n}T09:00:00.000Z` }, change)
      for (const step of one.steps) for (const x of step.attempts) if (step.kind !== 'check') Object.assign(x, day(n), attempt)
    })
  const pull = (number: number, more: object = {}) => ({ publication: { attempts: [], number, url: `https://example.com/shop/pull/${number}`, ...more } })
  const wrote: Parameters<typeof workShow>[1] = [['implement', 'succeeded', [['succeeded', 'codex/1']]]]
  const review = { workflow: { id: 'review', version: 1 } }
  const check = { check: { verdict: 'pass', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 0, timedOut: false, durationMs: 90_000 } }
  const report = {
    status: 'done',
    reason: '',
    criteria: [
      { id: 'first', status: 'met', evidence: '<b>proof</b>' },
      { id: 'second', status: 'unmet', evidence: 'none' },
      { id: 'third', status: 'blocked', evidence: 'no network' },
      { id: 'fourth', status: 'check', evidence: 'ran it alone' },
    ],
  }
  const works = [
    work(1, [...wrote, ['check', 'succeeded', [['succeeded', 'host']]]], { ...pull(290), ...check }, { model: 'claude-opus-5-6', report }),
    work(2, [['review', 'succeeded', [['succeeded', 'claude-code/1']]]], { ...review, ...pull(290, { comment: 'https://example.com/c/1' }) }),
    work(
      3,
      [['implement', 'failed', [['failed', 'codex/1']]]],
      {
        status: 'failed',
        reason: 'refused <img src=x> at 2026-01-14T07:30:00.000Z',
        publication: { attempts: [{ at: AT, outcome: 'failed', reason: 'no network' }] },
      },
      { reason: 'gave up' },
    ),
    work(4, wrote, pull(300)),
    work(
      5,
      [
        ['reports-1.report', 'succeeded', [['succeeded', 'codex/1']]],
        ['synthesis', 'succeeded', []],
      ],
      { workflow: { id: 'research', version: 1 } },
    ),
    work(
      6,
      [
        ['implement', 'running', [['running', 'codex/1']]],
        ['check', 'pending', []],
      ],
      { status: 'running', waiting: 'a free Slot' },
      { endedAt: undefined, usage: undefined },
    ),
    // Two that name each other stand alone.
    work(7, [['review', 'succeeded', [['succeeded', 'codex/1']]]], review),
    work(8, wrote),
  ]
  const rows = [
    oneWork(8, 'succeeded', { repairs: ref(7) }),
    oneWork(7, 'succeeded', { workflow: 'review', reviews: ref(8) }),
    oneWork(6, 'running'),
    oneWork(5, 'succeeded', { workflow: 'research' }),
    oneWork(4),
    oneWork(3, 'failed', { repairs: ref(2) }),
    oneWork(2, 'succeeded', { workflow: 'review', reviews: ref(1) }),
    oneWork(1),
  ]
  const view = lists([item('a', { works: rows, pulls: [pullAt(290, 'merged'), pullAt(300)] })], names({ 'codex/1': { label: 'Night' } }))
  const at = await page(view, { item: async () => ({ status: 200, body: { works } }), hash: '#goals?task=shop/a' })
  await at.settle()
  const html = taskOf(at)
  reads(
    html,
    `
      ## shop A
      To do
      PR 290 merged, PR 300 open
      Night
      Running for 9 days
      Change: Title 6
      ### How it went
      06/01
      > 10:00 Writing Running
      Check Not begun
      Nothing is linked.
      Full report
      Earlier changes 5
    `,
  )
  const list = await within(at, '&changes')
  reads(
    list,
    `
      ## Earlier changes
      All 6 changes: 30 min+, $7.00+ at API prices
      Title 4 PR 300 open 15/01
      Title 8 Repair 08/01
      Title 7 Review 07/01
      Title 5 Research 05/01
      Title 1 PR 290 merged 15/01
    `,
  )
  const wrote4 = 'Night · Tokens 1.2K in, 30 out · 4 min · $1.00'
  const used4 = ['Night', 'Tokens 1.2K in, 30 out', '4 min', '$1.00']
  const change = async (n: number) => {
    at.go('#goals?task=shop/a')
    at.go(plain(RegExp(`id="work-${ref(n)}" href="([^"]*)"`).exec(list)![1]!))
    await at.settle()
    return [taskOf(at), await reportOf(at)] as const
  }
  for (const [n, name, facts, day, step] of [
    [4, 'Title 4', ['Succeeded', 'PR 300 open'], '04/01', 'Writing'],
    [8, 'Title 8', ['Succeeded'], '08/01', 'Repair'],
    [7, 'Title 7', ['Succeeded'], '07/01', 'Review'],
  ] as const) {
    const [glance, whole] = (await change(n)).map(seen)
    assert.deepEqual(glance, [`## shop ${name}`, ...facts, ...used4, '### How it went', day, `10:00 ${step}`, 'Full report'])
    const kind = step === 'Writing' ? 'Development' : step
    assert.deepEqual(whole, ['## Full report', `${kind}: ${name}`, '### Steps', day, `10:00 ${step}`, wrote4, 'Costs are at API prices.'])
  }
  assert.deepEqual(seen((await change(5))[1]).slice(-5), ['05/01', '10:00 Report 1', wrote4, 'Synthesis', 'Costs are at API prices.'])
  const [glance, whole] = await change(1)
  reads(
    glance,
    `
      ## shop Title 1
      ! Failed
      PR 290 merged
      Opus 5.6, Claude 1, Night
      Tokens 3.6K in, 90 out
      14 min
      $3.00
      ### How it went
      01/01
      10:00 Writing ! Says 1 of 4 shown, 1 left to the Check
      Check Passed
      02/01
      10:00 Review
      03/01
      10:00 Repair ! Failed
      ! Repair: Refused <img src=x> at 07:30 14/01.
      ! Not published: no network
      ### Asked for its writer says 1 of 4 shown, 2 not shown, 1 left to the Check
      second ! Writer: not shown
      none
      third ! Writer: not shown
      no network
      fourth Not known
      Full report
    `,
  )
  reads(
    whole,
    `
      ## Full report
      Development: Title 1
      ### Steps
      01/01
      10:00 Writing ! Says 1 of 4 shown, 1 left to the Check
      Opus 5.6 on Night · Tokens 1.2K in, 30 out · 4 min · $1.00
      Check Passed
      Host · 2 min
      02/01
      10:00 Review
      Claude 1 · Tokens 1.2K in, 30 out · 4 min · $1.00
      03/01
      10:00 Repair ! Failed
      Night · Tokens 1.2K in, 30 out · 4 min · $1.00
      Costs are at API prices.
      ### What each Worker said
      #### Repair
      ! Refused <img src=x> at 07:30 14/01.
      Gave up
      ### Asked for its writer says 1 of 4 shown, 2 not shown, 1 left to the Check
      #### second ! Writer: not shown
      none
      #### third ! Writer: not shown
      no network
      #### first Writer: shown
      <b>proof</b>
      #### fourth Not known
      Writer: left to the Check
      ran it alone
    `,
  )
  // The pull request of a change stands below its name with its link, and the comment there nowhere.
  assert.match(taskOf(at), /<div class="d facts">[\s\S]*<a href="https:\/\/github\.com\/example\/shop\/pull\/290">PR 290<\/a> merged/)
  assert.doesNotMatch(html + list + taskOf(at) + (await reportOf(at)), /example\.com\/c\/1|<img|<b>proof/)
  // The programs of the Workflow that judges a product are the Host's: no Account, and no cost of theirs is missing.
  const judged = shownWork(
    7,
    [
      ['measure', 'succeeded', [['succeeded', 'operations/measure']]],
      ['report', 'succeeded', [['succeeded', 'codex/1']]],
    ],
    (one) => {
      one.workflow = { id: 'operations', version: 3 }
      one.steps[1].attempts[0].usage = { costUsd: 2 }
    },
  )
  assert.deepEqual(stepLines(await reportOf(await opensTask(judged, 'succeeded'))), [
    ['Measuring', 'Done', 'Host, operations/measure'],
    ['Report', 'Done', 'Codex 1 · $2.00'],
  ])
})

/**
 * The steps in the report of a change and their tries: the name, how it came out and what was used for it, which is who did it, its tokens,
 * its time and its cost; then the same of each try, as what its Workers said has it.
 */
const stepLines = (html: string) => {
  const rest = (/What each Worker said<\/h3><div><div class="rest">([\s\S]*?)<\/div><\/section>/.exec(html)?.[1] ?? '').split('<h4 class="hh">').slice(1)
  const parts = new Map(rest.map((part) => part.split('</h4>') as [string, string]))
  return [...html.matchAll(/<p class="sn">([^<]*)<\/p><p class="how[^>]*>([\s\S]*?)<\/p>(?:<p class="used d">([^<]*)<\/p>)?/g)].flatMap(
    ([, name, how, used]) => [
      [name!, text(how!), ...(used ? [text(used)] : [])],
      ...[...(parts.get(name!) ?? '').matchAll(/<p class="try">([\s\S]*?)<\/p>(?:<p class="d">([^<]*)<\/p>)?/g)].map(([, one, by]) => [
        text(one!),
        ...(by ? [text(by)] : []),
      ]),
    ],
  )
}
/** The parts of an opened task by their headings, each with its text. */
const partsOf = (html: string) =>
  [...html.matchAll(/<h3 class="hh">([^<]*)(?:<span[^>]*>[^<]*<\/span>)?<\/h3><div>([\s\S]*?)<\/div><\/section>/g)].map(([, name, held]) => [name, text(held!)])
/** What a Task asks, as the dashboard adds it to a Work. */
const withTask = <W extends object>(work: W, goal: string, needs: Record<string, string> = {}): W => Object.assign(work, { asked: { goal, needs } })
/** What was asked for: how many of each there are, then the line of each criterion that stands there, in their order. */
const criteriaOf = (html: string) => {
  const part = /<h3 class="hh">(Asked for[\s\S]*?)<\/section>/.exec(html)![1]!
  return [text(part.split('</h3>')[0]!), ...[...part.matchAll(/<(?:div|h4) class="line">([\s\S]*?)<\/(?:div|h4)>/g)].map(([, line]) => text(line!))]
}
const criteria = (...statuses: string[]) => ({
  status: 'done',
  reason: '',
  criteria: statuses.map((status, n) => ({ id: `c${n + 1}`, status, evidence: `proof ${n + 1} of night@example.com` })),
})

test('each criterion stands in a line by its requirement as the word of its writer, those that are not shown first with why, by the newest report of a change and its repairs; one that is shown stands in the report alone; what is left to the Check or left out is counted', async () => {
  const reported = (n: number, statuses: string[], state = 'succeeded') =>
    shownWork(n, [['implement', state, [[state, 'codex/1']]]], (one) =>
      Object.assign(one.steps[0].attempts[0], { report: criteria(...statuses), ...(state === 'failed' ? { reason: 'the second is not met' } : {}) }),
    )
  const work = withTask(reported(1, ['met', 'unmet', 'met'], 'failed'), 'Sell.', {
    c1: 'The `sum` of night@example.com is right.',
    c2: 'The tax stands there.',
  })
  const at = await opensTask(work, 'failed')
  reads(
    taskOf(at),
    `
      ## shop A
      To do
      Codex 1
      ### How it went
      Writing ! Says 2 of 3 shown
      ! Writing: The second is not met.
      Nothing is linked.
      ### Why
      Sell.
      ### Asked for its writer says 2 of 3 shown
      The tax stands there. ! Writer: not shown
      proof 2 of night@example.com
      Full report
    `,
  )
  reads(
    await reportOf(at),
    `
      ## Full report
      Development: Title 1
      ### Steps
      Writing ! Says 2 of 3 shown
      Codex 1
      ### Why
      Sell.
      ### What each Worker said
      #### Writing
      ! The second is not met.
      ### Asked for its writer says 2 of 3 shown
      #### The tax stands there. ! Writer: not shown
      proof 2 of night@example.com
      #### The sum of night@example.com is right. Writer: shown
      proof 1 of night@example.com
      #### c3 Writer: shown
      proof 3 of night@example.com
    `,
  )
  const works = [reported(1, ['met', 'unmet']), reported(2, ['unmet', 'met'])]
  const repaired = await page(lists([item('a', { works: [oneWork(2, 'succeeded', { repairs: ref(1) }), oneWork(1)] })]), {
    item: async () => ({ status: 200, body: { works } }),
    hash: '#goals?task=shop/a',
  })
  await repaired.settle()
  const counts = 'Asked for its writer says 1 of 2 shown'
  assert.deepEqual(criteriaOf(taskOf(repaired)), [counts, 'c1 Writer: not shown'])
  assert.deepEqual(criteriaOf(await reportOf(repaired)), [counts, 'c1 Writer: not shown', 'c2 Writer: shown'])
  // A repair may give an ID of the change to another requirement: both stand there. What it asks again in the same words has its newest report.
  const asked = [
    withTask(reported(1, ['met', 'unmet', 'unmet']), 'Sell.', { c1: 'The sum is right.', c2: 'The tax stands there.', c3: 'It is quick.' }),
    withTask(reported(2, ['met', 'met', 'met']), 'Mend.', { c1: 'The sum is right.', c2: 'The finding is closed.', c3: 'It is quick.' }),
  ]
  const other = await page(lists([item('a', { works: [oneWork(2, 'succeeded', { repairs: ref(1) }), oneWork(1)] })]), {
    item: async () => ({ status: 200, body: { works: asked } }),
    hash: '#goals?task=shop/a',
  })
  await other.settle()
  assert.deepEqual(criteriaOf(taskOf(other)), ['Asked for its writer says 3 of 4 shown', 'The tax stands there. Writer: not shown'])
  assert.deepEqual(criteriaOf(await reportOf(other)), [
    'Asked for its writer says 3 of 4 shown',
    'The tax stands there. Writer: not shown',
    'It is quick. Writer: shown',
    'The sum is right. Writer: shown',
    'The finding is closed. Writer: shown',
  ])
  // A step that runs again says so, not what came of the try before.
  const tries: [string, string][] = [
    ['failed', 'codex/1'],
    ['running', 'codex/1'],
  ]
  const again = shownWork(1, [['implement', 'running', tries]], (one) => {
    one.steps[0].attempts[0].report = criteria('unmet')
    one.steps[0].attempts[1].startedAt = '2026-01-15T08:14:00.000Z'
  })
  assert.match(taskOf(await opensTask(again, 'running')), /<p class="sn">Writing<\/p><p class="how"[^>]*>Running, 2 tries<\/p>/)
  const met = (count: number) => Array<string>(count).fill('met')
  for (const [statuses, line, end] of [
    [['check', ...met(50)], 'Asked for its writer says 49 shown, 1 left to the Check, 1 left out', '1 more criterion'],
    [['unmet', ...met(52)], 'Asked for its writer says 49 shown, 1 not shown, 3 left out', '3 more criteria'],
    // One that is not shown is not among those left out.
    [[...met(52), 'unmet'], 'Asked for its writer says 49 shown, 1 not shown, 3 left out', '3 more criteria'],
  ] as const) {
    const one = await opensTask(reported(1, [...statuses]), 'succeeded')
    for (const html of [taskOf(one), await reportOf(one)]) {
      const told = seen(html).filter((said) => said !== 'Full report')
      assert.deepEqual([criteriaOf(html)[0], told.at(-1)], [line, end])
    }
  }
})

/** The ID of a Work that its first eight digits tell from the others, as the label of a criterion needs it. */
const labelled = (n: number) => `w-0000000${n}${'0'.repeat(8)}`
/** What the reader of a commit said: the word of each label. */
const reading = (commit: string, words: Record<string, string>, important?: number) => ({
  ...(important === undefined ? {} : { important }),
  commit: commit.repeat(40),
  verdicts: Object.entries(words).map(([label, word]) => ({ label, word, evidence: `read ${commit} of night@example.com` })),
})
/** The page with the task open that has a change of these Works, each after the first a review or a repair of it. */
const opensChange = async (works: any[]) => {
  const at = await page(
    lists([
      item('a', {
        works: works
          .map(({ id, workflow }, n) => ({ id, status: 'succeeded', workflow, ...(n ? { [workflow === 'review' ? 'reviews' : 'repairs']: works[0].id } : {}) }))
          .reverse(),
      }),
    ]),
    { item: async () => ({ status: 200, body: { works } }), hash: '#goals?task=shop/a' },
  )
  await at.settle()
  return at
}
/** The lines of the part "Asked for" and of what stands below it. */
const evidenceOf = (html: string) => {
  const lines = seen(html)
  return lines.slice(lines.findIndex((line) => line.startsWith('### Asked for'))).join('\n')
}
const wroteAndRead = (n: number, statuses: string[], readings: object[] = [], ended: string[] = []) =>
  shownWork(
    n,
    [
      ['implement', 'succeeded', [['succeeded', 'codex/1']]],
      ...readings.map((_, k): any => [k ? `review-${k}` : 'review', 'succeeded', [['succeeded', 'codex/2']]]),
    ],
    (one) => {
      one.id = labelled(n)
      one.steps[0].attempts[0].report = criteria(...statuses)
      readings.forEach((reading, k) => Object.assign(one.steps[k + 1].attempts[0], { reading, endedAt: ended[k] }))
    },
  )
const readAlone = (n: number, reading: object, endedAt?: string) =>
  shownWork(n, [['review', 'succeeded', [['succeeded', 'codex/2']]]], (one) => {
    Object.assign(one, { id: labelled(n), workflow: { id: 'review', version: 1 }, reviews: { work: labelled(1) } })
    Object.assign(one.steps[0].attempts[0], { reading, endedAt })
  })

test('a criterion is shown by the word of a reader: the newest met or not-met counts, by a review step or a review Work, and the report has it with its commit above the word of the writer', async () => {
  const [c1, c2] = ['00000001/c1', '00000001/c2']
  const own = 'Asked for its writer says 1 of 1 shown'
  for (const [name, statuses, words, lines] of [
    ['no verdict', ['met'], [{}], [own, 'c1 Writer: shown']],
    ['met', ['met'], [{ [c1]: 'met' }], ['Asked for 1 of 1 shown', 'c1 Shown']],
    ['met, of what its writer left to the Check', ['check'], [{ [c1]: 'met' }], ['Asked for 1 of 1 shown', 'c1 Shown']],
    ['not met against its writer', ['met', 'met'], [{ [c1]: 'met', [c2]: 'not-met' }], ['Asked for 1 of 2 shown', 'c2 Not shown', 'c1 Shown']],
    ['one alone is read', ['met', 'met'], [{ [c2]: 'met' }], ["Asked for 1 of 2 shown, 1 only the writer's word", 'c1 Writer: shown', 'c2 Shown']],
    [
      'the rest is not met and left to the Check',
      ['met', 'unmet', 'check'],
      [{ [c1]: 'met' }],
      ['Asked for 1 of 3 shown, 1 not shown, 1 left to the Check', 'c2 Writer: not shown', 'c1 Shown', 'c3 Not known'],
    ],
    ['only unknown', ['met'], [{ [c1]: 'unknown' }], [own, 'c1 Writer: shown']],
    ['unknown after met', ['met'], [{ [c1]: 'met' }, { [c1]: 'unknown' }], ['Asked for 1 of 1 shown', 'c1 Shown']],
    ['unknown after not met', ['met'], [{ [c1]: 'not-met' }, { [c1]: 'unknown' }], ['Asked for 0 of 1 shown', 'c1 Not shown']],
    ['met after unknown', ['met'], [{ [c1]: 'unknown' }, { [c1]: 'met' }], ['Asked for 1 of 1 shown', 'c1 Shown']],
    ['met after not met', ['met'], [{ [c1]: 'not-met' }, { [c1]: 'met' }], ['Asked for 1 of 1 shown', 'c1 Shown']],
    ['not met after met', ['met'], [{ [c1]: 'met' }, { [c1]: 'not-met' }], ['Asked for 0 of 1 shown', 'c1 Not shown']],
    ['a Work that is not of the change, and an ID that is none of it', ['met'], [{ '00000009/c1': 'met', '00000001/c9': 'met' }], [own, 'c1 Writer: shown']],
  ] as [string, string[], Record<string, string>[], string[]][]) {
    const readings = words.map((one, n) => reading('ab'[n]!, one))
    const asked = Object.fromEntries(statuses.map((_, n) => [`c${n + 1}`, `c${n + 1}`]))
    for (const [where, works] of [
      ['a step', [wroteAndRead(1, statuses, readings)]],
      ['a Work', [wroteAndRead(1, statuses), ...readings.map((one, n) => readAlone(n + 2, one))]],
    ] as const) {
      withTask(works[0]!, 'Sell.', asked)
      const at = await opensChange([...works])
      assert.deepEqual(criteriaOf(await reportOf(at)), lines, `${name}, by ${where}`)
      // At a glance only what is not shown, or not known, has a line.
      assert.deepEqual(criteriaOf(taskOf(at)), [lines[0], ...lines.slice(1).filter((line) => / (?:[Nn]ot shown|Not known)$/.test(line))], name)
    }
  }
  // Of a review step and a review Work the one that ended last is the newest, whichever Work began first.
  const [early, late] = ['2026-01-15T09:10:00.000Z', '2026-01-15T09:20:00.000Z']
  for (const [step, work, line] of [
    [early, late, 'c1 Shown'],
    [late, early, 'c1 Not shown'],
  ] as const) {
    const works = [wroteAndRead(1, ['met'], [reading('a', { [c1]: 'not-met' })], [step]), readAlone(2, reading('b', { [c1]: 'met' }), work)]
    assert.equal(criteriaOf(await reportOf(await opensChange(works)))[1], line)
  }
  const opened = await opensChange([
    wroteAndRead(1, ['met', 'met', 'met'], [reading('a', { [c1]: 'met', [c2]: 'not-met', '00000001/c3': 'unknown' }), reading('b', { [c1]: 'unknown' })]),
  ])
  assert.equal(
    evidenceOf(await reportOf(opened)),
    seenAs(`
    ### Asked for 1 of 3 shown, 1 not shown, 1 only the writer's word
    #### c2 ! Not shown
    Reader: not shown, at aaaaaaa
    read a of night@example.com
    Writer: shown
    proof 2 of night@example.com
    #### c1 Shown
    Reader: shown, at aaaaaaa
    read a of night@example.com
    Writer: shown
    proof 1 of night@example.com
    #### c3 Writer: shown
    Reader: not known, at aaaaaaa
    read a of night@example.com
    Writer: shown
    proof 3 of night@example.com
  `).join('\n'),
  )
})

test('a verdict goes to the requirement of its own Work where a repair gives the ID to another, and one asked again in the same words is one line', async () => {
  const works = [
    withTask(wroteAndRead(1, ['met', 'met', 'met']), 'Sell.', { c1: 'The sum is right.', c2: 'The tax stands there.', c3: 'It is quick.' }),
    // What a review is asked itself is no criterion of the change.
    withTask(readAlone(2, reading('a', { '00000001/c1': 'not-met', '00000001/c2': 'not-met', '00000001/c3': 'met' })), 'Read.', { r1: 'Each fault is named.' }),
    withTask(wroteAndRead(3, ['met', 'met']), 'Mend.', { c1: 'The sum is right.', c2: 'The finding is closed.' }),
    readAlone(4, reading('b', { '00000001/c1': 'unknown', '00000003/c1': 'met', '00000003/c2': 'met' })),
  ]
  const html = await reportOf(await opensChange(works))
  assert.deepEqual(criteriaOf(html), [
    'Asked for 3 of 4 shown',
    'The tax stands there. Not shown',
    'The sum is right. Shown',
    'It is quick. Shown',
    'The finding is closed. Shown',
  ])
  assert.match(text(html), / The sum is right\. Shown Reader: shown, at bbbbbbb /)
})

test('below the criteria stands what the page does not have of their readers: verdicts left out, a review whose text or steps were not read; a criterion that only its reader names is shown', async () => {
  const many = (word: (n: number) => string) => Object.fromEntries(Array.from({ length: 52 }, (_, n) => [`00000001/c${n + 1}`, word(n)]))
  const met = Array<string>(52).fill('met')
  const asked = Object.fromEntries(met.map((_, n) => [`c${n + 1}`, `c${n + 1}`]))
  const lines = async (works: any[]) =>
    evidenceOf(taskOf(await opensChange(works)))
      .replace(/\nFull report$/, '')
      .split('\n')
  // The last is in no row of its writer and is not met: it has one by its reader, and is not counted as left out.
  const long = await lines([
    withTask(
      wroteAndRead(1, met, [
        {
          ...reading(
            'a',
            many((n) => (n === 51 ? 'not-met' : 'met')),
          ),
          omitted: 3,
        },
      ]),
      'Sell.',
      asked,
    ),
  ])
  assert.deepEqual(
    [long.slice(0, 3), long.slice(-3)],
    [
      ["### Asked for 49 of 52 shown, 1 not shown, 1 not known, 1 only the writer's word", 'c52 ! Not shown', 'read a of night@example.com'],
      ['read a of night@example.com', 'c51 Not known', '5 verdicts of readers are not shown.'],
    ],
  )
  // Where its reader could not tell either, it is not known, as is one that nobody spoke of.
  const untold = await lines([withTask(wroteAndRead(1, met.slice(1), [reading('a', { '00000001/c51': 'unknown' })]), 'Sell.', asked)])
  assert.deepEqual([untold[0], untold.at(-1)], ['### Asked for its writer says 50 of 52 shown, 2 not known', 'c52 Not known'])
  const gone = await lines([wroteAndRead(1, ['met'], [{ commit: 'a'.repeat(40) }])])
  assert.deepEqual([gone[0], gone.at(-1)], ['### Asked for its writer says 1 of 1 shown', 'The verdicts on aaaaaaa could not be read.'])
  const failed = await lines([wroteAndRead(1, ['met']), { id: labelled(2), workflow: 'review', failed: 'no answer' }])
  assert.deepEqual([failed[0], failed.at(-1)], ['### Asked for its writer says 1 of 1 shown', 'Not every Work was read: a verdict can be missing.'])
})

test('a step of several tries says how many, and the report has each with its hour, its reason and its own figures; what was not recorded is left out, and a sum that lacks one ends in "+", on a phone and in a wide window', async () => {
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
            { ...opus, status: 'failed', unavailable: 'overloaded', reason: 'gave up on the shelf after kimi-website/2 and src/2' },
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
    at.go(linkOf(wholeList(at), 'a'))
    await at.settle()
    reads(
      taskOf(at),
      `
      ## shop A
      To do
      Opus 5.6, claude-haiku-5-5-20260101, Claude 3, auto
      Tokens 1.2M+ in, 1.1M+ cached, 30+ out
      32 min+
      $3.20+
      ### How it went
      15/01
      08:10 Writing Done, 2 tries
      08:18 Check Passed
      08:30 Review
      08:33 Repair Done, 2 tries
      08:35 Check 2 ! Failed
      08:40 Report
      08:44 Quotations
      ! Check 2: Exited with 1.
      Nothing is linked.
      Full report
    `,
    )
    reads(
      await reportOf(at),
      `
      ## Full report
      Development: Title 1
      ### Steps
      15/01
      08:10 Writing Done, 2 tries
      Opus 5.6 on Claude 3 · Tokens 1.2M+ in, 1.1M+ cached, 30+ out · 6 min · $2.10
      08:18 Check Passed
      Host · 12 min
      08:30 Review
      claude-haiku-5-5-20260101 on Claude 1 · 3 min · $0.60
      08:33 Repair Done, 2 tries
      Claude 3 · 2 min+ · $0.50+
      08:35 Check 2 ! Failed
      Host · 4 min
      08:40 Report
      auto on Web · 4 min
      08:44 Quotations
      Host, citations/quote · 1 min
      Costs are at API prices.
      ### What each Worker said
      #### Writing
      Try 1 ! Failed
      Opus 5.6 on Claude 3 · 1 min · $0.10
      The Worker could not take it: overloaded
      Gave up on the shelf after Kimi 2 and src/2
      Try 2 Done
      Began 08:12 · Opus 5.6 on Claude 3 · Tokens 1.2M in, 1.1M cached, 30 out · 5 min · $2.00
      #### Repair
      Try 1 Done
      Opus 5.6 on Claude 3 · 2 min · $0.50
      Try 2 Lost, found at 08:59
      Began 08:35 · Claude 3
      #### Check 2
      ! Exited with 1.
    `,
    )
    at.dialog().close()
  }
  // Without any cost there is no word of prices.
  const bare = shownWork(2, [['implement', 'succeeded', []]], (one) => {
    one.steps[0].attempts = [worker('codex/1', 10, 14, { durationMs: 240_000 })]
  })
  const free = await opensTask(bare, 'succeeded')
  assert.deepEqual(standing(taskOf(free)).used, ['Codex 1', '4 min'])
  assert.doesNotMatch(await reportOf(free), /API prices/)
  // Why a step failed or is open again: its own reason, or that its Worker was not there; and a cost below a cent is not $0.00. Without
  // a try the line says the whole reason once, also where the server cut it; a step that runs says since when.
  const reason = `no Worker is left ${'for this shelf '.repeat(60)}`
  const open = workShow(ref(3), [
    ['implement', 'pending', [['failed', 'codex/1']]],
    ['reports-1.report', 'failed', []],
    ['reports-2.report', 'running', [['running', 'codex/1']]],
    ['check', 'running', [['running', 'host']]],
  ])
  Object.assign(open.steps[0]!.attempts[0]!, { unavailable: 'quota', usage: { costUsd: 0.001 } })
  Object.assign(open.steps[3]!.attempts[0]!, { startedAt: '2026-01-15T08:14:00.000Z' })
  Object.assign(open, { status: 'failed', reason: `step reports-1.report failed: ${reason}` })
  open.steps[1]!.reason = reason
  const oddly = await opensTask(detail(open, 'Odd', ['reports-2.report-0']), 'running')
  const odd = await reportOf(oddly)
  assert.deepEqual(
    stepLines(odd).map((line) => line.join(' ').replace(/for this shelf .*…/, '…')),
    [
      'Writing Not finished Codex 1 · under $0.01',
      'Try 1 Failed Codex 1 · under $0.01',
      'Report 1 Failed',
      'Report 2 Not confirmed stopped Codex 1',
      'Check Running Host',
    ],
  )
  for (const html of [taskOf(oddly), odd]) {
    assert.equal(occurrences('o Worker is left', html), 1)
    assert.match(text(html), /The Worker could not take it: quota\./)
  }
  // Below the steps the reason stands as it came.
  assert.match(taskOf(oddly), /<b>Report 1:<\/b> No Worker is left (?:for this shelf )+/)
})

test('a task shows 10 changes and 10 more on a press, asks once for the Works that were not read, at most 50 at a time, and says when a read failed or did not come and that one can be asked for again', async () => {
  const works = Array.from({ length: 12 }, (_, n) => oneWork(50 - n))
  const shown = lists([item('a', { works })], {}, noneRuns)
  const ids = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, n) => ref(from - n)).join()
  // One has a step, whose time is the sum of those shown, as far as it is known.
  const checked: Parameters<typeof workShow>[1] = [['check', 'succeeded', [['succeeded', 'host']]]]
  const lasting = (one: any) =>
    void (one.check = { verdict: 'pass', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 0, timedOut: false, durationMs: 90_000 })
  const answers = (query: URLSearchParams) => ({
    status: 200,
    body: {
      works: query
        .get('works')!
        .split(',')
        // One of them is gone.
        .map((id) => (id === ref(49) ? { id, failed: 'gone' } : shownWork(Number(id.slice(2)), id === ref(45) ? checked : [], lasting))),
    },
  })
  for (const phone of [true, false]) {
    let reply: (query: URLSearchParams) => Promise<{ status: number; body: object }> = async (query) => answers(query)
    const list = { ...shown }
    const at = await page(list, { item: (query) => reply(query) })
    at.turn(phone)
    const here = () => text(taskOf(at))
    const rows = () => changesOf(taskOf(at)).length
    const change = (n: number) => `#goals?task=shop/a&change=${ref(n)}`
    const asked: string[] = []
    /** Press this, and see what is asked for, and what the task says then. */
    const see = async (act: () => unknown, works: string | undefined, says: RegExp, not = /Reading/) => {
      act()
      if (works) {
        asked.push(works)
        assert.match(here(), /Reading the Works…/)
        // While it reads a second press asks for nothing.
        at.press({ older: '1' })
      }
      await at.settle()
      assert.deepEqual(
        at.asked.map((one) => new URLSearchParams(one).get('works')),
        asked,
      )
      assert.match(here(), says)
      assert.doesNotMatch(here(), not)
    }
    await see(() => at.go('#goals?task=shop/a&changes'), ids(50, 41), /The last 10 changes: 2 min\+ .* Show older \(2 more\)/)
    assert.equal(rows(), 9)
    at.go(change(49))
    assert.match(here(), /Its steps could not be read: gone\./)
    at.go('#goals?task=shop/a&changes')
    reply = async () => ({ status: 500, body: {} })
    await see(() => at.press({ older: '1' }), ids(40, 39), /The Works could not be read: the dashboard answered 500\. Read again/)
    reply = async () => ({ status: 200, body: { failed: 'the read took over 60 s' } })
    await see(() => at.press({ older: '1' }), ids(40, 39), /The Works could not be read: the read took over 60 s\. Read again/)
    reply = async () => ({ status: 404, body: {} })
    await see(() => at.press({ older: '1' }), ids(40, 39), /The Works could not be read: the dashboard no longer lists this task\. Read again/)
    reply = async (query) => answers(query)
    await see(() => at.press({ older: '1' }), ids(40, 39), /All 12 changes/, /could not be read: the|Show older|last \d+ changes/)
    assert.equal(rows(), 11)
    // One that began since can be read without choosing the task again: with all that are shown.
    Object.assign(list, lists([item('a', { works: [oneWork(60), ...works] })], {}, noneRuns))
    await see(() => at.press({ now: '1' }), undefined, /All 13 changes/)
    await see(() => at.go('#goals?task=shop/a'), undefined, /Its steps were not read/)
    await see(() => at.press({ older: 'again' }), `${ref(60)},${ids(50, 39)}`, /^shop A To do .*Earlier changes 12$/, /were not read/)
  }
  // One change of more Works than the server answers at once.
  const round = [...Array.from({ length: 60 }, (_, n) => oneWork(160 - n, 'succeeded', { reviews: ref(1) })), oneWork(1)]
  const long = await page(lists([item('a', { works: round })]), { item: async (query) => answers(query), hash: '#goals?task=shop/a' })
  await long.settle()
  assert.deepEqual(
    long.asked.map((query) => new URLSearchParams(query).get('works')!.split(',').length),
    [50, 11],
  )
  assert.doesNotMatch(text(taskOf(long)), /not read|could not/)
  // One with an open pull request is among the 10 shown, and the first below the newest, however old: the list tells whose it is, by its repository too.
  const old = Array.from({ length: 12 }, (_, n) => oneWork(80 - n))
  const pull = (n: number, repository: string) => ({ ...old[n], pull: { repository, number: 7 } })
  const both = lists([
    item('a', {
      works: [pull(0, 'example/other'), ...old.slice(1, 11), pull(11, 'example/shop')],
      pulls: [{ ...pullAt(7, 'merged'), repository: 'example/other' }, pullAt(7)],
    }),
  ])
  const first = await page(both, { item: async (query) => answers(query), hash: '#goals?task=shop/a' })
  await first.settle()
  assert.equal(new URLSearchParams(first.asked[0]).get('works'), `${ref(80)},${ref(69)},${ids(79, 72)}`)
  assert.deepEqual(changesOf(await within(first, '&changes')).slice(0, 2), [
    ['', 'Title 69 PR 7 open 15/01'],
    ['', 'Title 79 Development 15/01'],
  ])
  // One that is older than those that are read is read where its address is opened.
  const deep = await page(lists([item('a', { works: old })], {}, noneRuns), {
    item: async (query) => answers(query),
    hash: `#goals?task=shop/a&change=${ref(69)}`,
  })
  await deep.settle()
  assert.match(new URLSearchParams(deep.asked[0]).get('works')!, RegExp(ref(69)))
  assert.match(text(taskOf(deep)), /^shop Title 69 Succeeded /)
})

test('each Check reads as it ended and the Verdict stands at its own; a round counts from 2, a Work that ended has no step to come, and earlier tries are counted', async () => {
  const lines = async (verdict: 'pass' | 'fail', status: 'succeeded' | 'running', ...states: [id: string, state: string][]) => {
    const many = shownWork(
      1,
      states.map(([id, state]) => [id, state, state === 'pending' ? [] : [[state, 'host']]]),
      (one) => {
        one.check = { verdict, subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 0, timedOut: false, durationMs: 90_000 }
      },
    )
    const at = await opensTask({ ...many, status }, status)
    return stepLines(await reportOf(at)).map(([name, how, used]) => [name, how, / · (.*)/.exec(used ?? '')?.[1]].filter(Boolean).join(' '))
  }
  const [first, second] = ['check', 'check-1']
  // The Host gives the Verdict of the newest Check alone, and one that ended without a Verdict leaves that of the Check before it.
  for (const [verdict, states, says] of [
    [
      'pass',
      [
        [first, 'failed'],
        [second, 'succeeded'],
        ['check-2', 'pending'],
      ],
      ['Check Failed', 'Check 2 Passed 2 min'],
    ],
    [
      'pass',
      [
        [first, 'succeeded'],
        [second, 'running'],
      ],
      ['Check Passed 2 min', 'Check 2 Running'],
    ],
    [
      'pass',
      [
        [first, 'succeeded'],
        [second, 'failed'],
      ],
      ['Check Passed 2 min', 'Check 2 Failed'],
    ],
    ['fail', [[first, 'failed']], ['Check Failed 2 min']],
  ] as ['pass' | 'fail', [string, string][], string[]][])
    assert.deepEqual(await lines(verdict, 'succeeded', ...states), says)
  assert.deepEqual(
    await lines('pass', 'running', ...['check', 'review', 'repair-1', 'check-1', 'review-1', 'repair-2'].map((id): [string, string] => [id, 'pending'])),
    ['Check Not begun', 'Review Not begun', 'Repair Not begun', 'Check 2 Not begun', 'Review 2 Not begun', 'Repair 2 Not begun'],
  )
  const tried = shownWork(1, [['check', 'failed', Array.from({ length: 22 }, (_, n): [string, string] => [n < 21 ? 'lost' : 'failed', 'host'])]])
  // It began when its first try did, also where that is not shown, and where that is not known it says so.
  const first22 = tried.steps[0]!
  assert.equal(first22.attempts.length, 20)
  assert.match(text(taskOf(await opensTask({ ...tried, steps: [{ ...first22, began: undefined }] }, 'succeeded'))), /Check Failed, 22 tries\. Start not known/)
  const since = { ...tried, steps: [{ ...first22, began: '2026-01-15T07:10:00.000Z' }] }
  assert.deepEqual(timeline(taskOf(await opensTask(since, 'succeeded'))), ['15/01', '07:10 | Check | ! Failed, 22 tries'])
  assert.match(
    text(await reportOf(await opensTask(since, 'succeeded'))),
    /Check Failed, 22 tries Host What each Worker said Check 2 earlier Attempts not shown\. Try 3 Lost Host Try 4 .* Try 22 Failed Host/,
  )
  const old = await opensTask({ id: ref(1), failed: 'Tool work_show not found', missing: true } as never, 'succeeded')
  assert.match(taskOf(old), /<p class="bad">Its steps could not be read: Tool work_show not found\.<\/p>/)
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
        at.go(linkOf(wholeList(at), 'a'))
      },
      'view',
      { older: '1' },
      { works: [work] },
      / Writing Done .*Full report$/,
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

test('an opened task follows the newer state of its Works, says when the list is not known, and counts one criterion as one', async () => {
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
  const shown = lists([item('a', { works: [oneWork(1, 'running')] })])
  const at = await page(shown, { item: async () => ({ status: 200, body: { works: [work] } }) })
  at.go(linkOf(wholeList(at), 'a'))
  await at.settle()
  assert.match(text(taskOf(at)), / Waiting for a free Slot .*Asked for its writer says 50 shown, 1 left out 1 more criterion /)
  Object.assign(shown, lists([item('a', { works: [oneWork(1, 'failed')] })]))
  at.press({ now: '1' })
  await at.settle()
  assert.match(text(taskOf(at)), / The Work failed Its steps were read while it ran\. Read again /)
  assert.doesNotMatch(text(taskOf(at)), /Waiting for/)
})

const PULL = 'https://github.com/example/shop/pull/41'
const occurrences = (words: string, all: string) => all.split(words).length - 1

test('a pull request that passes the gate and waits for its merge stands in the question that names it, with its link and no button that merges it', async () => {
  const shown = made((answer) => {
    answer.pullRequests.items[0].open.items = [pullOf(41)]
    answer.operator.asked.items = [questionOf('Merge PR 41?', { pulls: [{ repository: 'example/shop', number: 41, state: 'open' }] })]
  })
  // With all that a view would give to a page that may merge.
  const at = await page({ ...shown, approve: { repository: 'example/shop', token: 'made-up', presses: [], closed: [] } })
  const link = `<a href="${PULL}">PR 41</a>`
  const [asked] = sheets(at)
  assert.ok(asked!.includes(link), asked)
  assert.equal(asked!.match(/<button[^>]*>/g), null)
  // Nothing else of the page knows the way to a merge; that a direction of research is approved is a word of its file. The file with
  // the answers of Research approves these, and knows no pull request.
  const files = (kept: (file: string) => boolean) =>
    readPage((file) => (kept(file) || !file.endsWith('.js') ? readFileSync(join(import.meta.dirname, '..', 'src', file), 'utf8') : ''))
  const answering = 'page/script/feedback.js'
  assert.doesNotMatch(
    files((file) => file !== answering),
    /approve(?!d\b)|data-(?:review|merge)/i,
  )
  assert.doesNotMatch(
    files((file) => file === answering),
    /D\.pulls|data-(?:review|merge)/i,
  )
})

test('closing a dialog puts the focus on what opened it, also with a new view in between', async () => {
  const at = await page(lists([item('a')]))
  const focused: string[] = []
  // As in Safari, a press gives nothing the focus.
  at.byId('view').querySelector = (selector: string) => ({ focus: () => focused.push(selector) })
  const close = async (selector: string) => {
    at.found.set(selector, { focus: () => focused.push(selector) })
    assert.equal(at.dialog().open, true, selector)
    at.press({ now: '1' })
    await at.settle()
    focused.length = 0
    at.dialog().close()
    assert.deepEqual(focused, [selector])
  }
  pressRow(at, 'quota-codex/1')
  await close('#quota-codex/1')
  at.go(topicAt('shop', ''))
  pressRow(at, 'answer-w-0000000000000005')
  await close('#answer-w-0000000000000005')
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

test('a view that is being read again is shown with its time, which is said only then, and asked for until the new one is in, one request at a time; a view is asked for again every 5 minutes while it is seen, and what runs every minute, and when it is seen again old', async () => {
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
  assert.match(text(at.byId('view').innerHTML), /New Paused, back 02:00 16\/01 /)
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
    [300_000, 60_000],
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

test('each minute a page that is seen asks for what runs, which begins no whole read, and shows it as it came with what was typed in its place; one that is not seen asks when it is seen again', async () => {
  const shown: any = { ...made(), tag: 'one' }
  const at = await page(shown)
  const [whole, minute] = at.intervals.map(({ run }) => run)
  const asks = async (act: () => unknown) => {
    const before = at.views()
    act()
    await at.settle()
    return at.viewed().slice(before)
  }
  const ask = 'view.json?runs&have=one'
  at('#goals')
  // Nothing new draws nothing, also where what runs was read again, and no reading is said.
  at.byId('view').innerHTML = 'as it stands'
  at.press({ acc: 'codex/1' })
  at.dialog().innerHTML = 'as typed'
  shown.runsAt = '2026-01-15T09:01:00.000Z'
  minute!()
  assert.equal(at.byId('sync').textContent, '')
  await at.settle()
  assert.deepEqual([at.viewed().at(-1), at.byId('view').innerHTML], [ask, 'as it stands'])
  // What began is drawn, and the dialog, the focus and the place in the page stay.
  Object.assign(shown, { tag: 'two' }, lay(made() as never, new Map([[SECOND, { ...workList().works[0]!, title: 'Began now', runs: {} }]])))
  at.scrolled(70)
  at.focus({ tagName: 'A', id: '', getAttribute: () => '#goals?topics', dataset: {}, closest: () => null })
  const focused: string[] = []
  at.byId('view').querySelector = (selector: string) => (selector === 'h1' ? null : ({ focus: () => focused.push(selector) } as never))
  assert.deepEqual(await asks(minute!), [ask])
  // Nothing of it runs yet.
  assert.match(text(at.byId('view').innerHTML), /Began now Waiting, /)
  assert.deepEqual(focused, ['a:not([id])[href="#goals?topics"]'])
  assert.deepEqual([at.dialog().open, at.dialog().innerHTML, at.scrolledTo()], [true, 'as typed', 70])
  // Both clocks at once are one ask, the one of the whole view.
  assert.deepEqual(await asks(() => (whole!(), minute!())), ['view.json?have=two'])

  at.passTo('2026-01-15T09:00:50.000Z')
  await asks(minute!)
  at.passTo('2026-01-15T09:01:34.000Z')
  at.seen(false)
  assert.deepEqual(await asks(minute!), [], 'nobody sees it')
  assert.deepEqual(await asks(() => at.seen(true)), [], 'seen again within the minute')
  at.seen(false)
  // The clock can be a little early after a turn that was late.
  at.passTo('2026-01-15T09:01:49.000Z')
  await asks(minute!)
  assert.deepEqual(await asks(() => at.seen(true)), ['view.json?runs&have=two'], 'a minute after its last ask')
  assert.deepEqual(await asks(() => (at.seen(false), at.seen(true))), [])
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
      ['#goals', false],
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

test('the frame: from 821 px on the page is as high as the window and each column scrolls by itself with a tab stop; below that it is one column', async () => {
  const wideLayout = STYLE.slice(STYLE.indexOf(`@media ${WIDE}{`))
  // An older browser drops a height in `dvh`: without the same in `vh` before it the columns would not scroll.
  for (const one of ['body', 'main']) assert.match(declared(one, wideLayout), /height:100vh;height:100dvh/)
  assert.match(declared('.lane', wideLayout), /^overflow:auto;/)
  // The list and what was opened, and nothing beside each other in that.
  assert.equal(declared('.cols.two', wideLayout), 'grid-template-columns:min(400px,37%) minmax(0,1fr)')
  assert.deepEqual([...new Set(STYLE.match(/\.cols[.\w]*(?=[^{}]*\{[^{}]*grid-template-columns)/g))], ['.cols.two', '.cols.home'])
  // A row lays its words side by side.
  assert.match(declared('#view .it>span:first-of-type:not(.t)', wideLayout), /^display:flex;/)
  // What stands closer than the rows of a list on a computer has 44 px on a phone and for a finger: no rule for it weighs more than those there.
  const heads = [...STYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , set]) => /min-height:26px/.test(set!)).map(([, head]) => head!.trim())
  assert.deepEqual(heads, ['.q,.near', ':where(#quota) summary'])
  const finger = STYLE.lastIndexOf('@media(pointer:coarse){')
  for (const rules of [STYLE.slice(STYLE.lastIndexOf(`@media${PHONE}{`), STYLE.indexOf(`@media ${WIDE}{`)), STYLE.slice(finger)])
    assert.match(rules, /\.it,\.q,[^{}]*summary\{min-height:44px\}/)
  const at = await page(projects())
  for (const [hash, wide] of [
    ['', 2],
    ['#goals', 2],
  ] as const)
    for (const width of [820, 821]) {
      at.turn(false, width)
      const lanes = [...at(hash).matchAll(/<div class="lane[^"]*" id="[^"]*" role="region" aria-label="[^"]+"( tabindex="0")?>/g)].map(([, stop]) => !!stop)
      assert.deepEqual(lanes, Array(width > 820 ? wide : 1).fill(width > 820), `${hash} at ${width}`)
    }
})

test('the line of Projects fades at its right end only while more is to be scrolled to there', async () => {
  assert.match(declared('#pj.cut'), /^mask-image:linear-gradient\(to right,/)
  const at = await page(projects())
  const line = at.byId('pj') as any
  let faded: boolean | undefined
  line.classList = { toggle: (name: string, on: boolean) => void (name === 'cut' && (faded = on)) }
  for (const [scrollLeft, scrollWidth, says] of [
    [0, 600, true],
    [150, 600, true],
    // At its end, also where the browser gives a part of a pixel.
    [200, 600, false],
    [199.5, 600, false],
    [0, 400, false],
  ] as const) {
    Object.assign(line, { scrollLeft, scrollWidth, clientWidth: 400 })
    for (const seen of [() => at.emit('scroll', line), () => at.emit('resize', line), () => at('#goals')]) {
      faded = undefined
      seen()
      assert.equal(faded, says, `${scrollLeft} of ${scrollWidth}`)
    }
  }
})

test('without an answer the dialog says of no press that it was not done, and System is read again, also where that dialog was closed meanwhile', async () => {
  type Answer = () => Promise<{ status: number; body: object }>
  const none: Answer = async () => {
    throw new TypeError('lost')
  }
  let answer = none
  const send = () => answer()
  const at = await page({ ...made(), logins: 'made-up' }, { login: send })
  const unknown = (why: string) => `It is not known whether this was done: ${why}. Press Check again.`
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
    const again = at.views()
    at.press({ login: 'muse-website/1' })
    at.dialog().close()
    await at.settle()
    assert.deepEqual([at.dialog().open, at.viewed().slice(again)], [false, ['view.json?refresh']], `${name}: its dialog was closed`)
  }
})

test('the dialog of an Account opened again before the answer to its press says what became of it and keeps what is typed there, and that of another Account says nothing', async () => {
  const lost = 'It is not known whether this was done: the dashboard did not answer. Press Check again.'
  for (const [answer, says] of [
    [{ status: 200, body: { said: 'Signed in.', at: AT } }, 'Signed in.'],
    [{ status: 422, body: { refused: 'muse.ai refused this login.' } }, 'muse.ai refused this login.'],
    [undefined, lost],
  ] as const)
    for (const [opened, told] of [
      ['muse-website/1', says],
      ['gemini-website/1', ''],
    ] as const) {
      let end!: () => void
      const login = () =>
        new Promise<{ status: number; body: object }>((resolve, reject) => {
          end = () => (answer ? resolve(answer) : reject(new TypeError('lost')))
        })
      const workers = { result: { workers: [account('gemini-website/1', 'blind'), account('muse-website/1', 'blind')] } as any }
      const at = await page({ ...made(undefined, { workers }), logins: 'made-up' }, { login })
      at.press({ acc: 'muse-website/1' })
      at.press({ login: 'muse-website/1' })
      at.press({ close: '1' })
      at.press({ acc: opened })
      assert.match(at.byId('lsaid').textContent, /^The press before is still being sent/)
      // Drawn anew, the dialog would lose what is typed in its field meanwhile, and the focus.
      const typed = `${at.byId('dlg').innerHTML}<!-- typed -->`
      at.byId('dlg').innerHTML = typed
      end()
      await at.settle()
      assert.equal(at.byId('lsaid').textContent, told, `${opened}: ${says}`)
      assert.equal(at.byId('dlg').innerHTML, typed, `${opened}: ${says}`)
    }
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
  assert.deepEqual(says(), ['It is not known whether this was done: the dashboard did not answer. Press Check again.', 'bad'])
  // So does the dialog that stays open.
  at.press(press)
  await at.overdue()
  assert.match(says()[0]!, /^It is not known whether this was done: the dashboard did not answer\./)
  assert.deepEqual([says()[1], sent.length], ['bad', 2])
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

test('Home with three questions, a sign-in and six Accounts has at most 190 words', async () => {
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
          'Merge pull request 41?',
          'May the nightly export run on the second machine as well, so that both shops have their files before eight in the morning?',
          'Which of the two search engines should the library keep once the comparison of this month has ended?',
        ].map((one, n) => questionOf(one, { item: `i-${n}`, recommend: 'Yes, both reviews found nothing.', detail: 'A long note. '.repeat(30) }))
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
    const seen = text(html.split('<div class="lane pane"')[0]!).split(' ')
    assert.ok(seen.length <= 190, `${seen.length} words: ${seen.join(' ')}`)
    assert.match(seen.join(' '), /^4 things for you .* Accounts Release aaaaaaa Claude .* Kimi 12$/)
  }
})

/** The page with this question. */
const asks = (question: string, more: object = {}) =>
  page(
    made((answer) => {
      quiet(answer)
      answer.operator.asked.items = [questionOf(question, more)]
    }, noAccounts),
  )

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
    [...html.matchAll(/<button (class="q(?: two)?" id="quota-[^"]*" data-quota="([^"]*)"[^>]*)>([\s\S]*?)<\/button>/g)].map(([, tag, ref, row]) => [
      ref!,
      { tag: tag!, html: row!, text: text(row!) },
    ]),
  )

/** The Accounts of Home, which stand below what waits. */
const accountsOf = (html: string) => html.split('<div id="quota">')[1]!.split('<div class="lane')[0]!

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

test('the Accounts of Home are one line each, in the order of their Providers and numbers: the week with its meter, its percent and when it begins again, or in its place why it does no work now; those of websites that work are one row with their number', async () => {
  const until = '2026-01-17T12:39:00.000Z'
  const read = (observedAt: string) => ({ quota: { observedAt, windows: usual(1, 2) } })
  const opus = (used: number) => ({ ...usual(10, 20), opus_week: win(used) })
  const ceiling = { quotaCeilingPercent: 90 }
  const workers = [
    account('new-lab/1', 'headroom'),
    account('muse-website/1', 'signed-out'),
    account('kimi-website/10', 'resting', undefined, { until }),
    account('kimi-website/9', 'headroom'),
    account('claude-code/1', 'headroom', usual(9, 38), ceiling),
    // Where only a time stops it, that time is said once: here, or in the line of the window that begins again then.
    account('claude-code/2', 'over', usual(10, 92), { until }),
    account('claude-code/3', 'resting', usual(10, 100), { until: win(1).resetsAt }),
    account('claude-code/4', 'headroom', usual(90, 90), ceiling),
    account('claude-code/5', 'over', usual(10, 20), { until: '2026-02-03T12:39:00.000Z' }),
    account('claude-code/6', 'over'),
    // Kept in reserve: out of use with quota left, and no ceiling and no time given.
    account('claude-code/7', 'over', usual(10, 20)),
    // A window that has reset since the reading has no number.
    account(
      'claude-code/8',
      'headroom',
      { five_hour: win(33, '2026-01-15T08:00:00.000Z'), seven_day: win(5) },
      { quotaCeilingPercent: rowConfig(undefined).quotaCeilingPercent },
    ),
    // Without a week it is the fullest window, and a week that has reset has no number. With none that holds nothing is known.
    account('claude-code/9', 'headroom', { five_hour: usual(7, 0).five_hour }),
    account('claude-code/10', 'headroom', { five_hour: usual(7, 0).five_hour, opus_week: win(30) }),
    account('claude-code/11', 'headroom', { seven_day: win(38) }),
    account('claude-code/12', 'headroom', { five_hour: usual(7, 0).five_hour, seven_day: win(5, '2026-01-15T08:00:00.000Z') }),
    account('claude-code/13', 'headroom', { seven_day: win(5, '2026-01-15T08:00:00.000Z') }),
    // An old number, and one of an Account whose quota is not known, is marked.
    account('codex/1', 'headroom', undefined, read('2026-01-15T07:00:00.000Z')),
    account('codex/2', 'signed-out', usual(1, 2)),
    account('codex/3', 'headroom'),
    account('codex/4', 'blind', undefined, read('2026-01-15T08:30:00.000Z')),
    account('codex/6', 'headroom', opus(96)),
    account('codex/7', 'blind', undefined, read('2026-01-08T08:30:00.000Z')),
    account('codex/8', 'headroom', opus(19)),
    account('antigravity/1', 'headroom', usual(3, 4)),
    account('example-website/1', 'headroom'),
    // One that tells windows is one that a command signs in, whatever its Provider is called.
    account('deepseek-website/1', 'headroom'),
    account('deepseek-website/2', 'headroom', usual(5, 6)),
  ]
  const at = await page(made(quiet, { workers: { result: { workers } as any }, ...names({ 'claude-code/2': { label: 'Night work' } }) }))
  for (const width of [402, 1320]) {
    at.turn(width === 402, width)
    reads(
      accountsOf(at.byId('view').innerHTML),
      `
      ## Accounts
      Release aaaaaaa
      Claude 1 38% 02:00 18/01
      Night work Paused, back 12:39 17/01
      Claude 3 Paused, back 02:00 18/01
      Claude 4 At its ceiling, back 02:00 18/01
      Claude 5 Paused, back 03/02
      Claude 6 Out of quota
      Claude 7 At its ceiling
      Claude 8 5% 02:00 18/01
      Claude 9 5 hours 7% 11:00
      Claude 10 Opus week 30% 02:00 18/01
      Claude 11 38% 02:00 18/01
      Claude 12 – has reset
      Claude 13 Quota not known
      Codex 1 ~2% 02:00 18/01
      Codex 2 ! Signed out
      Codex 3 Quota not known
      Codex 4 ~2% 02:00 18/01
      Codex 6 20% 02:00 18/01
      Codex 7 ~2% 02:00 18/01
      Codex 8 20% 02:00 18/01
      Antigravity 1 4% 02:00 18/01
      DeepSeek 2 6% 02:00 18/01
      Kimi 10 Paused, back 12:39 17/01
      Muse 1 ! Signed out
      New lab 1 Quota not known
      + Websites 3 ready
        DeepSeek 1
        Kimi 9
        Example website 1
    `,
      `${width}`,
    )
  }
  // A meter is as long as its number says, and a line without a number has none.
  for (const { html } of quotaRows(at()).values()) assert.equal(/<i data-w="(\d+)">/.exec(html)?.[1], /(\d+)%/.exec(html)?.[1], html)
  // The row of the websites opens to their names and stays so over a read. One that Home asks to sign in is none of them, whatever its Worker says.
  const asks = (answer: any) => {
    quiet(answer)
    answer.operator.signedOut.items = [{ account: 'muse-website/2' }]
  }
  const few = [1, 2, 3].map((n) => account(`muse-website/${n}`, n === 2 ? 'blind' : 'headroom'))
  const folds = await page(made(asks, { workers: { result: { workers: few } as any } }))
  for (const phone of [true, false]) {
    folds.turn(phone)
    for (const open of [false, true]) {
      folds.emit('toggle', { dataset: { note: 'ready websites' }, open })
      folds.press({ now: '1' })
      await folds.settle()
      const lines = `## Accounts\nRelease aaaaaaa\nMuse 2 ! Signed out\n${open ? '-' : '+'} Websites 2 ready\n  Muse 1\n  Muse 3`
      reads(accountsOf(folds.byId('view').innerHTML), lines, `${phone} ${open}`)
    }
  }
  pressRow(folds, 'quota-muse-website/2')
  assert.equal(text(paneOf(folds.byId('view').innerHTML)), 'Muse 2 muse-website/2 Signed out')
})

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
      answer.operator.asked.items = ['shop', 'Bakery', 'library'].map((project) => questionOf(`Is the plan of ${project} good?`, { project }))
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

test('the dialog of a website Account takes a pasted login in one field, which no browser keeps and each press empties, and says what became of it', async () => {
  const muse = 'muse-website/1'
  const made0 = (saved?: string) => {
    const shown = made(
      (answer) => {
        quiet(answer)
        answer.operator.signedOut.items = saved ? [] : [{ account: muse, since: '2026-01-15T03:00:00.000Z' }]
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
  assert.match(open, /Signed out, seen 6 h ago/)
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
  assert.doesNotMatch(at() + after, /Signed out, seen|Sign in Muse|made-up-secret/)
  assert.match(text(at.dialog().innerHTML), /New sign-in saved at 09:00/)
  assert.match(text(at()), /^1 thing for you/)
  assert.deepEqual(
    waiting(at()).map(({ id }) => id),
    ['signin-codex/1'],
  )
})

test('a read keeps the place of each column and of a table that a Worker wrote, and another page or topic begins at its top', async () => {
  const work = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => {
    one.steps[0].attempts[0].summary = 'Rows:\n\n| a | b |\n| - | - |\n| 1 | 2 |'
  })
  const shown = { ...projects(), tasks: lists([item('a', { works: [oneWork(1)] })], {}, noneRuns).tasks }
  const at = await page(shown, { item: async () => ({ status: 200, body: { works: [work] } }) })
  at.turn(false)
  // As in a browser, what the page writes anew begins at its start.
  let html = at.byId('view').innerHTML
  Object.defineProperty(at.byId('view'), 'innerHTML', {
    get: () => html,
    set: (to: string) => {
      html = to
      for (const [, id] of to.matchAll(/id="([^"]*)"/g)) Object.assign(at.byId(id!), { id, scrollLeft: 0, scrollTop: 0 })
    },
  })
  /** The place of each column from its top, and of a table from its side. */
  const scrolling = () =>
    [...html.matchAll(/<div class="(lane|frame)[^"]*" id="([^"]*)"/g)].map(
      ([, kind, id]) => [at.byId(id!), kind === 'lane' ? 'scrollTop' : 'scrollLeft'] as const,
    )
  const places = () => scrolling().map(([one, side]) => (one as any)[side])
  for (const [hash, start, put] of [
    ['#home', [0, 0], [70, 71]],
    ['#goals', [0, 0], [70, 71]],
    // The list keeps its place beside what is opened from it.
    ['#goals?task=shop/a&report', [70, 0, 0], [70, 71, 72]],
  ] as const) {
    at.go(hash)
    await at.settle()
    assert.deepEqual(places(), start, hash)
    for (const [n, [one, side]] of scrolling().entries()) Object.assign(one, { [side]: put[n] })
    at.press({ now: '1' })
    await at.settle()
    assert.deepEqual(places(), put, hash)
  }
  at.go(topicAt('shop', 'topic-shop'))
  assert.deepEqual(places(), [70, 0])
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
    /^(.*(textarea).*)$/.test(heads!.trim())
      ? []
      : [...set!.matchAll(/(?:^|;)font(?:-size)?:([^;]*)/g)]
          .map(([, size]) => size!)
          .filter((size) => size !== 'inherit' && !/var\(--(title|body|small)\)/.test(size))
          .map((size) => `${heads!.trim()} ${size}`),
  )
  assert.deepEqual(other, [])
  // A field is 16 px on a phone and under a finger, so that Safari does not zoom in on it.
  assert.match(declared('textarea'), /font:400 var\(--field\)/)
  // Set for a finger after what the page begins with, and by nothing after that.
  assert.equal(STYLE.slice(STYLE.lastIndexOf('--field:')).split('}')[0], '--field:1rem')
  assert.ok(STYLE.includes('@media(pointer:coarse){:root{--field:1rem}}'))
})

test('the title of a page, of a dialog, of a report and of what was chosen has one rule, and no face is a serif', () => {
  const titled = [...STYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , set]) => set!.includes('var(--title)'))
  assert.deepEqual(
    titled.map(([, heads, set]) => [heads!.trim(), set]),
    [['h1,:is(dialog,.pane)>:is(h2:first-child,.who+h2),.behind>h2:first-child,#mid', 'font:600 var(--title) / 1.3 var(--face);color:var(--ink)']],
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

test('no style limits the width of a text or a report, no line parts the columns, the heads or the parts and sources of a report, and a heading stands above its text; the bar of the browser has the ground of the page', () => {
  const rules = [...STYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, heads, held]) =>
    held!.split(';').map((one) => [heads!.trim().replace(/\s+/g, ' '), one.trim()] as const),
  )
  const having = (which: RegExp) => [...new Set(rules.filter(([, one]) => which.test(one)).map(([heads]) => heads))].sort()
  // What has a widest size is the fact at the right of a row, a field and a dialog.
  assert.deepEqual(having(/^max-(?:width|inline-size):/), ['#view .it .t+.d', '.card>.st', '.field textarea', '.it>.st', 'dialog'])
  assert.deepEqual(having(/^inline-size:|^width:(?:min|clamp)\(/), ['dialog'])
  assert.deepEqual(having(/^border(?:-(?:top|right|bottom|left|width|block|inline)(?:-\w+)?)?:(?!0$)/), [
    // The line between the two parts of the page Work, and the one that joins the steps of a task.
    '#research',
    '.meter',
    '.timeline>li>div',
    '.whole blockquote',
    '.whole hr',
    '.whole tbody td',
    'aside',
    'button,textarea',
    'dialog',
  ])
  // No section of a report or of a topic lays its parts out beside each other.
  for (const [heads, one] of rules)
    if (/^(?:display:(?:grid|flex)|grid-template|position:sticky|float)/.test(one))
      assert.doesNotMatch(heads, /(?:\.report|\.behind|\.whole)>section|\.hh|\.s[234]/, heads)
  for (const [scheme, ground] of [...STYLE.matchAll(/\{color-scheme:(light|dark);--bg:(#\w+)/g)].map((one) => one.slice(1)))
    assert.ok(SOURCE.includes(`<meta name="theme-color" content="${ground}" media="(prefers-color-scheme: ${scheme})">`), scheme)
})

test('the words of every state and page are read on each ground they stand on, in both schemes', () => {
  const light = (hex: string) =>
    [1, 3, 5]
      .map((at) => parseInt((hex.length === 4 ? hex.replace(/\w/g, '$&$&') : hex).slice(at, at + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0)
  const schemes = [...STYLE.matchAll(/\{color-scheme:(?:light|dark);([^}]*)\}/g)]
  assert.equal(schemes.length, 2)
  for (const [, set] of schemes) {
    const colors = new Map(set!.split(';').map((one) => one.split(':') as [string, string]))
    for (const ink of ['--ink', '--dim', '--clay', '--blue'])
      for (const ground of ['--bg', '--on', '--side', '--card']) {
        const [a, b] = [light(colors.get(ink)!), light(colors.get(ground)!)]
        assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, `${ink} on ${ground}: ${colors.get(ink)} on ${colors.get(ground)}`)
      }
  }
})

test('a press on a Project shows only what is of it on Home and Work, over a read and from page to page, and a second press shows all; each has its colour and its name', async () => {
  const every = ['Bakery', 'library', 'shop']
  const at = await page(projects())
  const head = () =>
    [...at.byId('pj').innerHTML.matchAll(/<button data-project="([^"]*)" aria-pressed="(\w+)"><i class="dot (p\d)"><\/i>([^<]*)<\/button>/g)].map((one) =>
      one.slice(1).join(' '),
    )
  /** The Projects whose things a page shows. */
  const shows = (hash: string) => every.filter((name) => new RegExp(`(plan|Task|Answer) of ${name}`).test(at(hash)))
  for (const width of [820, 1280]) {
    at.turn(false, width)
    for (const [press, shown] of [
      ['', every],
      ['library', ['library']],
      ['library', every],
    ] as const) {
      if (press) at.press({ project: press })
      for (const when of ['pressed', 'read again']) {
        // The colour is the one of the name, whatever is shown.
        assert.deepEqual(
          head(),
          every.map((name, n) => `${name} ${shown.length === 1 && name === shown[0]} p${n + 1} ${name}`),
        )
        for (const hash of ['', '#goals?tasks=next']) assert.deepEqual(shows(hash), shown, `${hash} ${when}`)
        assert.equal(headings(at(''))[0], shown.length > 1 ? '1 3 things for you' : '1 1 thing for you')
        assert.deepEqual(
          [...new Map(dots(at('#goals?tasks=next').split('<div class="lane pane"').at(-1)!).map((one) => [one[0], one])).values()].sort(),
          shown.map((name) => [name, `p${every.indexOf(name) + 1}`]),
        )
        at.press({ now: '1' })
        await at.settle()
      }
    }
  }
  // One that is gone at a read is not chosen when it comes back; a read that does not know the lists says of none that it is gone.
  const holds = (project: string, unknown?: string) =>
    made((answer) => {
      quiet(answer)
      answer.todo = { ...answer.todo, items: unknown ? [] : [{ project, list: listed([item(`Task of ${project}`)]) }], unknown }
    })
  const shown = holds('garden')
  const gone = await page(shown)
  const read = async (next: object) => {
    Object.assign(shown, next)
    gone.press({ now: '1' })
    await gone.settle()
    return /data-project="garden" aria-pressed="(\w+)"/.exec(gone.byId('pj').innerHTML)?.[1]
  }
  gone.press({ project: 'garden' })
  await read(holds('garden', 'the lists could not be found'))
  assert.deepEqual([await read(holds('garden')), await read(holds('orchard')), await read(holds('garden'))], ['true', undefined, 'false'])
  // The palette has eight colours, all different, and begins again after them.
  const many = await page(
    made((answer) => {
      quiet(answer)
      answer.todo.items = Array.from({ length: 10 }, (_, n) => ({ project: `project ${n}`, list: listed([item(`t${n}`)]) }))
    }),
  )
  assert.equal([...many.byId('pj').innerHTML.matchAll(/class="dot p(\d)"><\/i>project \d</g)].map(([, n]) => n).join(''), '1234567812')
  for (const [, set] of STYLE.matchAll(/\{color-scheme:(?:light|dark);([^}]*)\}/g))
    assert.equal(new Set([...set!.matchAll(/--p[1-8]:(#\w+)/g)].map(([, colour]) => colour)).size, 8)
})

test('the title of a task stands whole in its row and once where it is opened, without the marks of Markdown; what two lines do not hold ends at a word with one "…", also in a fold that opens', async () => {
  // Each title with its row and what stands above its facts where it is opened.
  const cases = [
    ['Show `names` in **bold** and *slanted*, as [the page](https://example.com/a) says', 'Show names in bold and slanted, as the page says'],
    ['feat(ui): show the age. Then wait.', 'feat(ui): show the age. Then wait'],
    [
      'Sort the shelf: by the name of the author (the last one), and by the year. Soon.',
      'Sort the shelf: by the name of the author (the last one), and by the year. Soon',
    ],
    ['Read https://github.com/example/shop/pull/12 again', 'Read https://github.com/example/shop/pull/12 again'],
    ['fix: .', 'fix:'],
  ] as const
  const at = await page(lists(cases.map(([title], n) => item(`t${n}`, { title }))))
  for (const [n, [title, says]] of cases.entries()) {
    const row = at('#goals?tasks=next').split('<a class="card"').slice(-cases.length)[n]!.split('</a>')[0]!
    at.go(`#goals?task=shop/t${n}`)
    reads(`<p>${row.slice(row.indexOf('>') + 1)}</p>${taskOf(at).split('<div class="d facts">')[0]}`, `[shop] ${says}\n## shop ${says}`, title)
  }
  // Two lines hold 30 letters here.
  for (const act of [() => at('#goals'), () => at.emit('toggle', { open: true, dataset: { note: 'contents x' } })]) {
    const long = {
      textContent: 'May the nightly export run on the second machine too…',
      get scrollHeight() {
        return this.textContent.length > 30 ? 66 : 44
      },
      clientHeight: 44,
    }
    at.found.set('span[data-fit]', [long])
    act()
    assert.equal(long.textContent, 'May the nightly export run on…')
  }
})

test('the ID of a Work in the text of a question, a task or an answer reads "a Work", and stays in a path and a command', async () => {
  const id = 'w-0123456789abcdef'
  const said = `the Work ${id} and \`${id}\` ended, see /tmp/${id}/log and \`system work show --work ${id}\``
  const words = `a Work and a Work ended, see /tmp/${id}/log and system work show --work ${id}`
  const at = await page(
    made((answer) => {
      quiet(answer)
      answer.todo.items = [{ project: 'shop', list: listed([item('t', { title: `Look at ${id} once`, because: `${id} runs; mend what ${id} left` })]) }]
      answer.operator.asked.items = [questionOf(`Shall ${id} be repaired?`, { recommend: `yes, ${said}.` })]
    }),
    { whole: async () => ({ body: { text: `Of the answer ${said}.` } }) },
  )
  const [sheet] = sheets(at)
  assert.ok(text(sheet!).startsWith(`Home Shall a Work be repaired? shop Asked 2 h ago Recommended: yes, ${words}. You answer`), text(sheet!))
  assert.ok(!at('#goals').includes(id))
  at.go('#goals?task=shop/t')
  assert.match(text(taskOf(at)), /^shop Look at a Work once To do The Works are not known: .* 1 Work runs\. Mend what a Work left\.$/)
  at.press({ answer: 'w-0000000000000005' })
  await at.settle()
  assert.equal(text(at.byId('whole').innerHTML), `Of the answer ${words} .`)
})

test('a press of the pointer takes the ring of focus away, and a key that moves the focus or presses brings it back; a column has its line only after Tab', async () => {
  const at = await page(projects())
  for (const [event, ring, tagName] of [
    [{ key: 'Shift' }, false],
    [{ key: 'ArrowDown' }, false],
    [{ key: 'Enter', ctrlKey: true }, false],
    // In a field they write.
    [{ key: ' ' }, false, 'TEXTAREA'],
    [{ key: ' ' }, true],
    [{ key: 'Enter' }, true],
  ] as [object, boolean, string?][]) {
    at.emit('pointerdown', {})
    assert.deepEqual([at.root.has('ptr'), at.root.has('tab')], [true, false])
    at.emit('keydown', { tagName }, event)
    assert.deepEqual([at.root.has('ptr'), at.root.has('tab')], [!ring, false], JSON.stringify([event, tagName]))
  }
  at.emit('keydown', {}, { key: 'Tab', shiftKey: true })
  assert.deepEqual([at.root.has('ptr'), at.root.has('tab')], [false, true])
})

/** The IDs of the rows of Home that wait, in their order. */
const waitingIds = (at: Awaited<ReturnType<typeof page>>) => waiting(at.byId('view').innerHTML).map(({ id }) => id)
/** Follow the link, or press the button, of this ID in what is seen of Home, as a browser does. */
const pressRow = (at: Opened, id: string) => pressTag(at, id, (tag) => plain(tag).includes(`id="${id}"`))
/** Press the link that says this and has no ID, with a key held or none. */
const pressLink = (at: Opened, words: string, held = {}) => pressTag(at, '', (_, after) => after.startsWith(`${words}</a>`), held)
const pressTag = (at: Opened, id: string, is: (tag: string, after: string) => boolean, held = {}) => {
  const html = at.byId('view').innerHTML
  const [, kind, tag] =
    [...html.matchAll(/<(a|button) ([^>]*)>/g)].find((m) => is(m[2]!, html.slice(m.index + m[0].length, m.index + m[0].length + 99))) ??
    assert.fail(`no ${id || 'link'}`)
  const dataset = Object.fromEntries([...tag!.matchAll(/ data-(\w+)="([^"]*)"/g)].map(([, name, value]) => [name, plain(value!)]))
  const href = /(?:^| )href="([^"]*)"/.exec(tag!)?.[1]
  at.emit(
    'click',
    {
      closest: (selector: string) =>
        selector === kind ? { id: plain(id), tagName: kind.toUpperCase(), dataset, getAttribute: () => (href === undefined ? null : plain(href)) } : null,
    },
    held,
  )
  if (href !== undefined && !Object.keys(held).length) at.go(plain(href))
}
/** The IDs of the rows of Home that are marked as what stands beside them. */
const marked = (at: Awaited<ReturnType<typeof page>>) =>
  [...at.byId('view').innerHTML.matchAll(/<(?:a|button) ([^>]*)aria-current="true"/g)].map(([, tag]) => / ?id="([^"]*)"/.exec(tag!)![1]!)
const CHAT = 'You answer in your chat with the Coordinator.'
/** A Home with something in each group. */
const busy = (change: (answer: any) => void = () => {}, more: Partial<Answers> = {}) =>
  made(
    (answer) => {
      answer.operator.asked.items = [
        questionOf('Merge PR 41?', { item: 'merge', askedAt: '2026-01-15T06:00:00.000Z', pulls: [{ repository: 'example/shop', number: 41, state: 'open' }] }),
        questionOf('Raise the limit of the export <b>now</b>?', { item: 'a', recommend: 'yes, by half.', detail: 'It was measured twice.' }),
      ]
      answer.operator.signedOut.items = [{ account: 'codex/2', since: '2026-01-15T03:00:00.000Z' }]
      answer.todo.items = [{ project: 'shop', list: listed([item('a', { state: 'in progress', stalled: true, because: 'nothing further is linked' })]) }]
      answer.pullRequests.items[0].open.items = [pullOf(41), pullOf(42)]
      change(answer)
    },
    { workers: { result: { workers: [account('claude-code/1', 'headroom', usual(9, 38)), account('codex/2', 'signed-out')] } as any }, ...more },
  )

test('Home has what waits and below it the Accounts with the release, in the wide layout with what was chosen beside them, each row with its Project and one fact, and nothing of what runs, failed or was merged; a press opens the whole of a row', async () => {
  const at = await page(
    busy(
      (answer) => {
        answer.ended.latest.items = [
          { id: ref(8), title: 'Paint it red', project: 'shop', workflow: 'development', status: 'failed', endedAt: AT, reason: 'made up' },
          { id: ref(9), title: 'Paint it blue', project: 'shop', workflow: 'development', status: 'succeeded', endedAt: AT, pullRequest: `${PULL}9` },
        ]
        answer.operator.asked.items.unshift(
          questionOf('Which?', {
            project: 'attic',
            askedAt: '2026-01-12T05:00:00.000Z',
            detail: '1. Delete it.\n2. Keep it.',
            pulls: [{ number: 7, unknown: 'no' }],
          }),
          questionOf('Merge the two?', {
            askedAt: '2026-01-15T05:00:00.000Z',
            pulls: [
              { repository: 'example/shop', number: 42, state: 'open' },
              { repository: 'example/shop', number: 43, state: 'merged' },
            ],
          }),
        )
        answer.operator.signedOut.items.push(...['muse-website/1', 'gemini-website/2', 'example-website/3'].map((one) => ({ account: one })))
      },
      {
        workers: {
          result: {
            workers: [account('claude-code/1', 'headroom', usual(9, 38)), account('codex/2', 'signed-out'), account('muse-website/1', 'signed-out')],
          } as any,
        },
        ...names({ 'gemini-website/2': { label: 'Night work', email: 'night@example.com' } }),
      },
    ),
  )
  const list = `
    # 8 things for you
    == What waits for you, and the Accounts
    > Codex 2 Sign in
    Muse 1 Sign in
    Night work Sign in
    Example website 3 Sign in
    [attic] Which? Question
    [shop] Merge the two? Question
    [shop] Merge PR 41? Question
    [shop] Raise the limit of the export <b>now</b>? Question
  `
  // One without a Project keeps the room of the dot, which says nothing.
  assert.equal(occurrences('"><i class="dot"></i><span>', at()), 4)
  const accounts = `
    ## Accounts
    Release aaaaaaa
    Claude 1 38% 02:00 18/01
    Codex 2 ! Signed out
    Muse 1 ! Signed out
  `
  // What each row opens: whose it is, its name, when it began, and the rest.
  const opened: [who: string, name: string, when: string, rest: string[]][] = [
    ['', 'Sign in Codex 2', 'Signed out, seen 6 h ago', ['codex/2']],
    ['', 'Sign in Muse 1', 'Signed out', ['muse-website/1']],
    ['', 'Sign in Night work', 'Signed out', ['gemini-website/2']],
    ['', 'Sign in Example website 3', 'Signed out', ['example-website/3']],
    ['attic', 'Which?', 'Asked 3 days ago', ['Recommended: Yes.', '1. Delete it.', '2. Keep it.', 'PR 7 state not known', CHAT]],
    ['shop', 'Merge the two?', 'Asked 4 h ago', ['Recommended: Yes.', 'Pull 42', 'example/shop PR 42', 'example/shop PR 43 merged', CHAT]],
    ['shop', 'Merge PR 41 ?', 'Asked 3 h ago', ['Recommended: Yes.', 'Pull 41', 'example/shop PR 41', CHAT]],
    ['shop', 'Raise the limit of the export <b>now</b>?', 'Asked 2 h ago', ['Recommended: yes, by half.', 'It was measured twice.', CHAT]],
  ]
  const ids = waitingIds(at)
  assert.equal(new Set(ids).size, opened.length)
  for (const width of [402, 820, 821, 1320]) {
    const wide = width > 820
    at.turn(width === 402, width)
    const parts = at.byId('view').innerHTML.split(/(?=<div class="lane)/)
    assert.equal(parts.length, wide ? 3 : 2, `${width}`)
    // The first that waits is the chosen one, where one is.
    reads(parts[0]! + parts[1]!, (wide ? list : list.replace('> ', '')) + accounts, `${width}`)
    for (const [n, [who, name, when, rest]] of opened.entries()) {
      pressRow(at, ids[n]!)
      await at.settle()
      assert.equal(at.dialog().open, false, `${ids[n]} at ${width}`)
      const html = at.byId('view').innerHTML
      const lines = (...all: string[]) => all.filter(Boolean).join('\n')
      // Beside the list, or a page of its own with the way back.
      if (wide) {
        assert.deepEqual(marked(at).map(plain), [ids[n]], `${ids[n]} at ${width}`)
        reads(paneOf(html), lines(who, `## ${name}`, when, ...rest), `${ids[n]} at ${width}`)
      } else {
        assert.equal(at.location.hash, openAt(ids[n]!))
        reads(html, lines('Home', `# ${name}`, '== What was chosen', who, when, ...rest), `${ids[n]} at ${width}`)
        assert.match(html, /^<p class="back"><a class="rep" href="#home">/)
        assert.equal(at.byId('pj').innerHTML, '', 'the page names its Project itself')
        at.history.back()
        reads(at.byId('view').innerHTML, list.replace('> ', '') + accounts, 'back')
      }
    }
    pressRow(at, ids[0]!)
    at.go('#home')
  }
  // Home and Refresh ask for the view alone.
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual([at.asked, at.viewed().filter((url) => !url.startsWith('view.json'))], [[], []])
  // With nothing that waits the Accounts stand alone in the same column, and say where there is none or the quota is not known.
  for (const [more, says] of [
    [noAccounts, 'No account is ready.'],
    [{ workers: { failed: 'no' } }, 'The quota is not known.'],
  ] as const) {
    const calm = await page(made((answer) => quiet(answer), more))
    calm.turn(false, 1320)
    reads(calm.byId('view').innerHTML, `# Nothing waits for you\n== What waits for you, and the Accounts\n## Accounts\nRelease aaaaaaa\n${says}`)
  }
})

test('what stands beside the list of Home stays there over a read, also where a newer question comes, and leaves its place to the first that waits once it is gone', async () => {
  const [newer, older] = [questionOf('Paint it?', { item: 'b', askedAt: '2026-01-15T08:30:00.000Z' }), questionOf('Raise the limit?')]
  const view = (asked: object[], signs = true) =>
    busy(
      (answer) => {
        answer.operator.asked.items = asked
        if (!signs) answer.operator.signedOut.items = []
      },
      signs ? {} : noAccounts,
    )
  const shown = view([older])
  const at = await page(shown)
  at.turn(false, 1320)
  const read = async (next: object, says: string) => {
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
    assert.equal(/^#+ (.*)$/m.exec(seen(paneOf(at.byId('view').innerHTML)).join('\n'))![1], says)
    assert.equal(marked(at).length, 1)
  }
  await read(view([newer], false), 'Paint it?')
  await read(view([older, newer]), 'Paint it?')
  await read(view([older]), 'Sign in Codex 2')
  // One that was pressed too.
  pressRow(at, waitingIds(at)[1]!)
  await read(view([older, newer]), 'Raise the limit?')
  await read(view([newer], false), 'Paint it?')
})

test('a press on an Account of Home opens it beside the list, with its row marked, and it stays there over a read until it is gone; also with an empty list; on a phone it opens as a dialog', async () => {
  const [muse, claude] = ['muse-website/1', 'claude-code/1']
  const quota = { ...account(claude, 'over', usual(9, 92), { until: '2026-01-17T12:39:00.000Z' }), quotaCeilingPercent: 90 }
  const view = (refs: object[], waits = true) =>
    busy((answer) => (waits || quiet(answer), (answer.operator.signedOut.items = [])), {
      workers: { result: { workers: refs } as any },
      ...names({ [claude]: { label: 'Night work', email: 'night@example.com' } }),
    })
  const both = [quota, account(muse, 'headroom')]
  const shown: any = { ...view(both), logins: 'made-up' }
  const at = await page(shown)
  const pane = () => paneOf(at.byId('view').innerHTML)
  const read = async (next: object) => {
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
  }
  const night = `
    ## Night work
    claude-code/1, night@example.com
    Paused until 12:39 17/01
    ## Quota
    5-hour limit Resets 11:00 System stops at 90% 9% used
    Weekly limit Resets 02:00 18/01 System stops at 90% 92% used
  `
  at.turn(false)
  const [first] = waitingIds(at)
  assert.deepEqual(marked(at), [first])
  pressRow(at, `quota-${claude}`)
  // A newer question does not take its place, nor does a read.
  for (const next of [{}, { asked: [...shown.asked, { ...shown.asked[0], item: 'new', question: 'Newer?', at: AT }] }]) {
    await read(next)
    reads(pane(), night)
    assert.deepEqual([marked(at), at.dialog().open], [[`quota-${claude}`], false])
  }
  // A press on the list puts that back.
  pressRow(at, first!)
  assert.deepEqual([marked(at), headings(pane())], [[first], ['2 Merge PR 41 ?']])
  // What is typed would go with a read, so the field stands in the dialog alone.
  pressRow(at, `quota-${muse}`)
  assert.equal(text(pane()), 'Muse 1 muse-website/1 Paste a new login Gives no number')
  assert.doesNotMatch(pane(), /<textarea|data-login|id="lform"/)
  const [, acc] = /<button data-acc="([^"]*)">Paste a new login</.exec(pane())!
  assert.match(at.press({ acc: acc! }), /<textarea id="login" data-ref="muse-website\/1"/)
  assert.equal(at.dialog().open, true)
  at.dialog().close()
  // Gone from the Accounts, it leaves its place to what waits.
  await read(view([quota]))
  assert.deepEqual(marked(at), [first])

  // With nothing that waits it stands in the same place.
  await read(view(both, false))
  assert.deepEqual(marked(at), [`quota-${muse}`])
  pressRow(at, `quota-${claude}`)
  reads(pane(), night)
  assert.deepEqual([marked(at), at.dialog().open], [[`quota-${claude}`], false])
  // On a phone it opens as a dialog, and nothing is marked.
  await read(view(both))
  at.turn(true)
  pressRow(at, `quota-${claude}`)
  assert.deepEqual([at.dialog().open, marked(at)], [true, []])
  reads(at.dialog().innerHTML, night)
})

test('the task beside the list of Work stays while Home is looked at and is read once, also where its answer comes meanwhile', async () => {
  const held: (() => void)[] = []
  const work = shownWork(2, [['implement', 'running', [['running', 'codex/1']]]], (one) => (one.status = 'running'), 'The other')
  const busyTask = item('Busy', { state: 'in progress', works: [oneWork(2, 'running')] })
  const at = await page(lists([item('First'), busyTask], {}, noneRuns), {
    item: async () => {
      await new Promise<void>((resolve) => held.push(resolve))
      return { status: 200, body: { works: [work] } }
    },
  })
  at.turn(false, 1320)
  const pane = () => text(paneOf(at.byId('view').innerHTML))
  at.go('#goals?task=shop/Busy')
  assert.match(pane(), /^shop Busy In progress .*Reading the Works…/)
  // The answer comes while Home is seen.
  at.go('#home')
  held.shift()!()
  await at.settle()
  assert.doesNotMatch(at.byId('view').innerHTML, /Busy|The other/)
  // By the address of the page, then by its own.
  for (const hash of ['#goals', '#goals?task=shop/Busy']) {
    at.go(hash)
    at.press({ now: '1' })
    await at.settle()
    assert.match(pane(), /^shop Busy In progress .*Codex 1 .*How it went .*Writing /)
    at.go('#home')
  }
  assert.deepEqual(at.asked, [`project=shop&item=Busy&works=${ref(2)}`])
})

test('the page has three pages, each at its address and in both bars; an address that no page has stays and shows Home, also at the start, and going back leaves it', async () => {
  const shown = busy()
  const at = await page(shown)
  /** The pages of a bar, each with its icon, the present one with ">". */
  const bar = (id: string) =>
    [
      ...at
        .byId(id)
        .innerHTML.matchAll(
          /<a href="#(\w+)"( aria-current="page")?><svg [^>]*aria-hidden="true"[^>]*>(?:<path d="[^"]+"\/>)+<\/svg><span>(\w+)<\/span><\/a>/g,
        ),
    ]
      .map(([, to, now, name]) => `${now ? '> ' : ''}${to} ${name}`)
      .join(', ')
  const all = 'home Home, goals Work, operations Operations'
  for (const [name, heading] of [
    ['home', '3 things for you'],
    ['goals', 'Work'],
    ['operations', 'Operations'],
  ] as const) {
    at.go(`#${name}`)
    assert.equal(seen(at.byId('view').innerHTML)[0], `# ${heading}`)
    for (const id of ['nav', 'tabs']) assert.equal(bar(id), all.replace(name, `> ${name}`))
  }
  const home = at('#home')
  for (const old of ['#changelog', '#accounts', '#constructor', '#home?part=failed', '#system?part=pulls']) {
    at.go('#goals')
    at.go(old)
    const first = await page(shown, { hash: old })
    for (const one of [at, first]) assert.deepEqual([one.location.hash, one.byId('view').innerHTML, one.dialog().open], [old, home, false], old)
    assert.equal(bar('nav'), all.replace('home', '> home'))
    at.history.back()
    assert.equal(at.location.hash, '#goals')
  }
})

/** Go to a page by its link in the bar of pages. */
const byBar = (at: Awaited<ReturnType<typeof page>>, name: string) =>
  at.go(plain(new RegExp(`<a href="([^"]*)"[^>]*><svg[^>]*>(?:<path[^>]*>)+</svg><span>${name}<`).exec(at.nav())![1]!))

test('the chosen task and the open topic stand there again after another page of the bar, while they are in the list; on a phone the list stands there', async () => {
  const tasks = [item('First', { state: 'in progress', works: [oneWork(1)] }), item('Other')]
  const shown = { ...lists(tasks, {}, noneRuns), learning: learning(NOTE) }
  const at = await page(shown)
  at.turn(false)
  const task = '#goals?task=shop/Other'
  const topic = `${topicAt('library', 'tax')}&part=learned`
  for (const [chosen, name, says] of [
    ['#goals', 'Work', '# Work'],
    ['#goals?other=shop', 'Work', '# Work'],
    [task, 'Work', '# Work'],
    [topic, 'Work', '# Work'],
    ['#operations?schedule', 'Operations', '# Operations'],
  ] as const) {
    at.go(chosen)
    const there = at.byId('view').innerHTML
    byBar(at, 'Home')
    byBar(at, name)
    assert.equal(at.location.hash, chosen)
    assert.equal(at.byId('view').innerHTML, there)
    assert.equal(seen(there)[0], says)
  }
  // On a phone the link of a page leads to its list.
  for (const open of [task, topic]) {
    at.go(open)
    byBar(at, 'Home')
    at.turn(true)
    byBar(at, 'Work')
    assert.equal(at.location.hash, '#goals')
    at.turn(false)
  }
  // What is gone leaves its place to what stands there by itself.
  for (const open of [task, topic]) {
    at.go(open)
    byBar(at, 'Home')
    const now = { ...shown }
    Object.assign(shown, lists([tasks[0]!]), { learning: { ...learning(NOTE), topics: [] } })
    at.press({ now: '1' })
    await at.settle()
    byBar(at, 'Work')
    assert.equal(at.location.hash, '#goals')
    Object.assign(shown, now)
    at.press({ now: '1' })
    await at.settle()
  }
})

/** What the rows of the page Work lead to, its Topics and its items, in the order of the page. */
const everyRow = (at: Opened) =>
  [...wholeList(at).matchAll(/<a class="(?:it" id="(topic)-|card"[^>]* id="(task)-)([^"]*)"/g)].map(([, a, b, key]) => `${a ?? b} ${plain(key!)}`)
/** A Research with two goals and the work lists of two Projects, whose items name a goal of their own or another Project, one that is not there, or none. */
const withGoals = (change: (view: any) => void = () => {}) =>
  withDirections(
    (research) => {
      research.directions.push({ project: 'library', direction: 'books', title: 'Lend more', goal: '', state: 'paused', topics: [], feedback: [] })
    },
    undefined,
    (view) => {
      const given = (project: string, items: object[]) =>
        [project, { result: { project, doneEarlier: 0, items: items.map((one) => ({ works: [], pulls: [], ...one })) } as any }] as [string, any]
      const { tasks, tasksWhole, tasksLeft, running, asked } = made(
        (answer) => {
          answer.todo.items = ['shop', 'library'].map((project) => ({ project, list: listed([]) }))
          answer.operator.asked.items = [questionOf('Which way?', { item: 'own' })]
        },
        {
          lists: [
            given('shop', [
              item('own', { state: 'waiting', goal: 'shop/orders' }),
              item('runs', { state: 'in progress', goal: 'shop/orders', works: [oneWork(50, 'running')] }),
              item('ended', { state: 'done', doneAt: '2026-01-14', goal: 'shop/orders' }),
              item('far', { goal: 'library/books' }),
              item('gone', { goal: 'shop/attic' }),
              item('none'),
            ]),
            given('library', [item('near', { goal: 'shop/orders' }), item('alone')]),
          ],
        },
      )
      Object.assign(view, { tasks, tasksWhole, tasksLeft, running: [...view.running, ...running], asked })
      change(view)
    },
  )

test('the page Work has every item in one group alone and every Topic once, under its goal or with the others, also where a goal went away or one Project is chosen', async () => {
  const all = (view: any) => view.tasks.map((t: any) => `task ${t.project}/${t.id}`).sort()
  // Every Topic that a file, a Schedule or an answer names.
  const topics = ['library/odd', 'library/tax', 'My Shop/my-shop-runs', '/', '/held']
    .concat(['ancient', 'five', 'formats', 'fresh', 'old', 'older', 'oldest', 'retries'].map((id) => `shop/${id}`))
    .map((key) => `topic ${key}`)
  const at = await page(withGoals())
  const left = await page(withGoals((view) => view.learning.research.directions.splice(1, 1)))
  for (const one of [at, left])
    for (const width of [402, 1280]) {
      one.turn(width === 402, width)
      assert.deepEqual(everyRow(one).sort(), [...all(withGoals()), ...topics].sort())
    }
  const ofGoal = ['topic shop/retries', 'topic library/tax', 'topic shop/old', 'topic shop/older']
  assert.deepEqual(
    everyRow(at)
      .filter((row) => row.startsWith('topic'))
      .slice(0, 4),
    ofGoal,
  )
  // With one Project chosen an item goes with its own Project, and a goal keeps the Topics of others.
  at.press({ project: 'shop' })
  const ofShop = (row: string) => row.includes(' shop/')
  assert.deepEqual(everyRow(at).sort(), [...all(withGoals()), ...topics].filter((row) => ofShop(row) || row === 'topic library/tax').sort())
  at.press({ project: 'library' })
  assert.deepEqual(everyRow(at).sort(), ['task library/alone', 'task library/near', 'topic library/odd', 'topic library/tax'])
})

test('on a computer a task, a Topic or a goal opens beside the list, which stays as it is, with its row marked or that of what holds it, which the way back leads to, also by its address', async () => {
  for (const [hash, row, says, back] of [
    ['#goals?task=library/near', 'tasks-next', /^Next library Near /, '#goals?tasks=next'],
    ['#goals?task=shop/ended', 'tasks-done', /^Done shop Ended /, '#goals?tasks=done'],
    ['#goals?task=shop/runs', 'task-shop/runs', /^shop Runs /],
    [topicAt('library', 'tax'), 'direction-shop/orders', /^Fewer <i>lost orders Tax library 1 asked now Updated /, ORDERS_AT],
    [topicAt('shop', 'formats'), 'topics-other', /^Other topics Formats shop /, '#goals?other'],
    [ORDERS_AT, 'direction-shop/orders', /^Fewer <i>lost orders shop · approved /],
  ] as [string, string, RegExp, string?][]) {
    const one = await page(withGoals(), { hash })
    const ways = () => [...one.byId('view').innerHTML.matchAll(/<p class="(?:way|back)"><a class="rep" href="([^"]*)"/g)].map(([, to]) => plain(to!))
    one.turn(false)
    await one.settle()
    assert.deepEqual(everyRow(one).sort(), everyRow(await page(withGoals())).sort(), hash)
    one.go(hash)
    for (const when of ['opened', 'read again']) {
      assert.deepEqual(marked(one).map(plain), [row], `${hash} ${when}`)
      assert.match(text(paneOf(one.byId('view').innerHTML)), says)
      assert.deepEqual(ways(), back ? [back] : [], hash)
      one.press({ now: '1' })
      await one.settle()
    }
  }
  // An address that names the other Topics of a Project opens the list of them all.
  for (const phone of [true, false]) {
    const others = await page(withGoals(), { hash: '#goals?other=shop' })
    others.turn(phone)
    assert.match(others.byId('view').innerHTML, phone ? /<h1>Other topics<\/h1>/ : /<h2 id="mid"[^>]*>Other topics<\/h2>/)
  }
  // The row of the list that a task is in is brought into view once.
  const many = lists(
    Array.from({ length: 40 }, (_, n) => item(`T${n}`)),
    {},
    noneRuns,
  )
  const far = await page(many, { hash: '#goals' })
  far.turn(false)
  let brought = 0
  Object.assign(far.byId('tasks-next'), { scrollIntoView: () => brought++ })
  far.go('#goals?task=shop/T30')
  far.press({ now: '1' })
  await far.settle()
  assert.deepEqual([marked(far), titles(far('#goals?tasks=next')).length, brought], [['tasks-next'], 40, 1])
  // A press on a row keeps the focus there.
  const at = await page(withGoals())
  at.turn(false)
  const did: string[] = []
  for (const id of ['mid', 'direction-shop/orders', 'task-shop/runs']) Object.assign(at.byId(id), { focus: () => did.push(id) })
  for (const [id, to] of [
    ['task-shop/runs', '#goals?task=shop/runs'],
    ['direction-shop/orders', ORDERS_AT],
  ] as const) {
    at.focus({ tagName: 'A', id, dataset: {}, closest: () => null })
    at.go(to)
    assert.deepEqual([...new Set(did.splice(0))], [id])
  }
  // What was not read is said once, whatever is open beside it.
  const left = await page(withDirections())
  left.turn(false)
  for (const hash of ['#goals', ORDERS_AT, topicAt('library', 'tax')])
    assert.equal(seen(left(hash)).filter((line) => line.includes('library/bad<i>.yml is left out')).length, 1, hash)
})

test('the list of Work keeps its place: a press on a row brings no other row into view where the browser does not focus it, and the row of the open task or Topic stays seen and marked over a read that moves it, but not after the reader scrolled away', async () => {
  const at = await page(withGoals())
  at.turn(false)
  const did: string[] = []
  for (const id of ['mid', 'direction-shop/orders', 'task-shop/runs', 'topics-other'])
    Object.assign(at.byId(id), { id, focus: () => did.push(id), scrollIntoView: (how?: object) => did.push(`${id} ${how ? 'nearest' : 'top'}`) })
  /** A press in Safari: a link takes the focus only from the page itself. */
  const press = (id: string, href: string) => {
    at.focus({ tagName: 'BODY', dataset: {}, closest: () => null })
    const link = { id, tagName: 'A', dataset: {}, getAttribute: () => href, closest: () => null, focus: () => at.focus(link) }
    at.emit('click', { closest: (selector: string) => (selector === 'a' ? link : null) })
    at.go(href)
  }
  for (const [open, to] of [
    ['task-shop/runs', '#goals?task=shop/runs'],
    ['topics-other', '#goals?other'],
  ] as const) {
    press(open, to)
    assert.ok(did.splice(0).every((one) => one.startsWith(open)))
    press('direction-shop/orders', ORDERS_AT)
    assert.deepEqual(
      did.splice(0).filter((one) => !one.startsWith('direction-shop/orders')),
      [],
      open,
    )
  }

  /** Forty tasks that are stalled, of which T3 is open; each read gives others, and the row of T3 then stands at `top` of a list of 500 px. */
  const all = (change: object = {}) => Array.from({ length: 40 }, (_, n) => item(`T${n}`, { state: 'in progress', stalled: true, ...(n === 3 ? change : {}) }))
  const open = async () => {
    const shown = lists(all(), {}, noneRuns)
    const one = await page(shown, { hash: '#goals' })
    one.turn(false)
    one.go('#goals?task=shop/T3')
    const row = { top: 100, height: 38 }
    const brought: unknown[] = []
    const box = (top: number, height: number) => ({ top, height, bottom: top + height })
    Object.assign(one.byId('lane-goals'), { getBoundingClientRect: () => box(0, 500) })
    for (const id of ['task-shop/T3', 'tasks-done'])
      Object.assign(one.byId(id), { getBoundingClientRect: () => box(row.top, row.height), scrollIntoView: (how: unknown) => brought.push([id, how]) })
    /** What a read gives: the row, seen from now on at `top`, and how it was brought into view. */
    const read = async (items: object[], top: number) => {
      Object.assign(shown, { tasks: lists(items, {}, noneRuns).tasks })
      // The page asks where the row is before it draws and after.
      const draws = one.byId('view')
      let html = draws.innerHTML
      Object.defineProperty(draws, 'innerHTML', { configurable: true, get: () => html, set: (to: string) => ((html = to), (row.top = top)) })
      one.press({ now: '1' })
      await one.settle()
      return brought.splice(0).length
    }
    return { one, shown, read, row, brought }
  }
  // It ends: the row of those done stands for it then, and is brought into view.
  const ends = await open()
  ends.brought.length = 0
  const ended = all({ state: 'done', stalled: undefined, doneAt: '2026-01-14' })
  assert.equal(await ends.read(ended, 900), 1)
  assert.deepEqual(marked(ends.one), ['tasks-done'])
  // It goes down the list: its row is brought into view.
  const moves = await open()
  moves.brought.length = 0
  assert.equal(
    await moves.read(
      all().sort((a: any, b: any) => +(a.id === 'T3') - +(b.id === 'T3')),
      1600,
    ),
    1,
  )
  assert.deepEqual(marked(moves.one), ['task-shop/T3'])
  // A poll that brought nothing new draws nothing.
  const pressed = await open()
  Object.assign(pressed.shown, { reading: true })
  pressed.one.press({ now: '1' })
  await pressed.one.settle()
  const [asked, before] = [pressed.one.views(), pressed.one.byId('view').innerHTML]
  await pressed.one.later()
  assert.deepEqual([pressed.one.views(), pressed.one.byId('view').innerHTML === before], [asked + 1, true])
  // A reader who scrolled away from it is left there, and so is one whose row stands where it stood.
  const away = await open()
  away.brought.length = 0
  away.row.top = -700
  assert.equal(await away.read(ended, 900), 0)
  away.row.top = 100
  assert.equal(await away.read(ended, 100), 0)
  // A Topic that a read takes from its goal stands with the others then, whose row is marked and brought into view.
  const shown = withGoals()
  const topic = await page(shown, { hash: topicAt('shop', 'old') })
  topic.turn(false)
  assert.deepEqual(marked(topic), ['direction-shop/orders'])
  let brought = 0
  const box = { getBoundingClientRect: () => ({ top: 100, height: 38, bottom: 138 }) }
  Object.assign(topic.byId('lane-goals'), { getBoundingClientRect: () => ({ top: 0, height: 500, bottom: 500 }) })
  Object.assign(topic.byId('direction-shop/orders'), box)
  Object.assign(topic.byId('topics-other'), box, { scrollIntoView: () => brought++ })
  for (const goal of shown.learning.research.directions) goal.topics = goal.topics.filter((key: string) => key !== 'shop/old')
  topic.press({ now: '1' })
  await topic.settle()
  assert.deepEqual([marked(topic), brought], [['topics-other'], 1])
  assert.match(text(paneOf(topic.byId('view').innerHTML)), /^Other topics Old /)
})

test('the focus on a link beside the list stays there over a read, also where a row of the list has the same address', async () => {
  // The answers of a goal's own page lead back to it, as its row does.
  const { at } = await reported(NOTE)
  const hash = '#goals?other'
  const html = () => at.byId('view').innerHTML
  const links = () => [...html().matchAll(/<a [^>]*>/g)].map(([tag]) => tag).filter((tag) => plain(tag).includes(`href="${hash}"`))
  assert.deepEqual(
    links().map((tag) => / id="topics-/.test(tag)),
    [true, false],
  )
  const [selector] = await at.refresh({ tagName: 'A', dataset: {}, getAttribute: () => hash })
  const [, bare, to] = /^a(:not\(\[id\]\))?\[href="(.*)"\]$/.exec(selector!)!
  assert.equal(to, hash)
  // As the browser finds it: the first that fits.
  assert.equal(
    links().find((tag) => !bare || !/ id="/.test(tag)),
    links()[1],
  )
})

test('a goal with the name of its Project says its state too', async () => {
  const at = await page(withGoals((view) => Object.assign(view.learning.research.directions[1], { title: 'shop' })))
  assert.match(text(at(ORDERS_AT)), /shop shop · approved 31\/12\/2025 Lose no order/)
})

test('an address of the pages Tasks and Research leads to the same thing on the page Work, one of what runs on Operations there too, and the calendar to Operations; one that names what is not there leads to the list', async () => {
  const shown = withGoals((view) => (view.learning.topics[0].note = NOTE))
  for (const phone of [true, false])
    for (const [old, now, says] of [
      ['#tasks', '#goals', /^Work Tasks Runs /],
      ['#tasks?task=shop/own', '#goals?task=shop/own', /shop Own Waits for you/],
      ['#research', '#goals', /^Work Tasks Runs /],
      ['#research?topic=shop/retries', '#goals?topic=shop/retries', /Retries <i> .*Conclusion Wait twice/],
      ['#research?topic=shop/retries&part=learned', '#goals?topic=shop/retries&part=learned', /Retries <i> .*Report Learned 14\/01/],
      ['#research?direction=shop/orders', '#goals?direction=shop/orders', /Fewer <i>lost orders .*approved 31\/12\/2025 Lose no order <b>\./],
      ['#research?other=shop', '#goals?other=shop', /^(?:Work|Other topics|Work .* Other topics) .*Formats /],
      ['#research?new', '#goals?new', /^Work Tasks Runs /],
      ['#operations?running', '#goals', /^Work Tasks Runs /],
      ['#research?questions', '#operations?schedule', /^Operations .*Schedules .*Being asked now /],
      ['#tasks?task=shop/gone-away', '#goals?task=shop/gone-away', /^Work Tasks Runs /],
      ['#tasks?task=%/x', '#goals?task=%/x', /^Work Tasks Runs /],
      ['#research?topic=shop/gone-away', '#goals?topic=shop/gone-away', /^Work Tasks Runs /],
      ['#research?direction=shop/gone-away', '#goals?direction=shop/gone-away', /^Work Tasks Runs /],
      ['#research?other=gone-away', '#goals?other=gone-away', /^Work Tasks Runs /],
    ] as const) {
      const at = await page(shown, { hash: old })
      at.turn(phone)
      for (const how of ['opened', 'followed']) {
        if (how === 'followed') {
          at.go('#home')
          at.go(old)
        }
        assert.equal(at.location.hash, now, `${old} ${how}`)
        assert.match(text(at.byId('view').innerHTML), says, `${old} ${how}`)
        assert.equal(at.dialog().open, false)
      }
      // Going back leaves it, and does not lead to it again.
      at.history.back()
      assert.equal(at.location.hash, '#home')
    }
})

test('what was not read of the work lists, the goals, the outlines and the answers is said where it may be missing, and nothing says that an item names no goal', async () => {
  const orders = '#goals?direction=shop/orders'
  const why = 'title is no <b>text'
  const only = (view: any) => {
    for (const t of view.tasks) if (t.project === 'shop' && !t.unlisted) for (const k of ['works', 'prs', 'goal']) delete t[k]
  }
  const noGoal = (view: any) => view.learning.research.directions.splice(1, 1)
  const noOutline = (view: any) => (
    view.learning.research.outlines.shift(), view.learning.research.refused.push({ project: 'shop', file: 'research/topics/retries.yml', why })
  )
  for (const [change, hash, says, never] of [
    // A list of which only `status` is known.
    [only, '#goals', / Own You, on Home Waiting /],
    [only, '#goals?tasks=next', / None Near Fewer <i>lost orders /],
    [only, orders, /Tasks: 1 next Topics .* The task list of shop was not read whole/],
    [(view) => (only(view), (view.tasksLeft = { shop: 3 })), '#goals', /3 more tasks not shown\./],
    [
      (view) => (only(view), (view.tasks = view.tasks.filter((t: any) => t.project === 'shop'))),
      orders,
      /Tasks: not known Topics .* The task list of shop was not read whole/,
    ],
    [(view) => Object.assign(view, { tasks: [], listsUnknown: true }), orders, /Tasks: not known Topics .* The task lists are not known\./],
    [
      (view) => Object.assign(view, { tasks: [], results: [], listsUnknown: true }),
      '#goals',
      /^Work Tasks Waiting Not known Next Not known Done Not known The task lists are not known\./,
      /No task| 0 /,
    ],
    [(view) => Object.assign(view, { tasks: [], listsLeft: 2 }), orders, /Tasks: not known Topics .* The task lists of 2 more Projects are not shown\./],
    // A goal that was not read: its Topics are not told as of none.
    [
      (view) => (noGoal(view), view.learning.research.refused.push({ project: 'shop', file: 'research/directions/orders.yml', why })),
      '#goals',
      /Lend more Paused Other topics Asking .*shop\/research\/directions\/orders\.yml is left out/,
    ],
    [
      (view) => (noGoal(view), view.learning.research.more.push({ project: 'shop', part: 'research/directions', count: 1 })),
      '#goals',
      /Other topics Asking .*1 file of shop\/research\/directions is not read/,
    ],
    [
      (view) => (
        (view.learning.research.directions = []), view.learning.research.refused.push({ project: 'shop', file: 'research/directions/orders.yml', why })
      ),
      '#goals',
      /Research Goals not known\. /,
      /No goal yet/,
    ],
    // An outline that was not read may name any goal.
    [(view) => (noGoal(view), noOutline(view)), '#goals?other', /Goal not known .*Retries <i> (?:In trouble, )?[Oo]utline not read/],
    [noOutline, orders, /Research: .*research\/topics\/retries\.yml is left out/],
    // The answers.
    [(view) => ((view.results = []), view.unknown.push('research.list: gone')), '#goals', /The answers are not known\./],
    [(view) => (view.resultsMore = true), '#goals', /Older answers of research are not read\./],
    [(view) => (view.runningLeft = 2), '#goals', /2 running Works not shown\./],
    [(view) => (view.runningLeft = 2), '#goals?direction=library/books', /Tasks: 1 next .*2 running Works not shown\./],
    // Without the setting no goal is read.
    [(view) => delete view.learning, '#goals', /The goals are not known: this page does not read them\./, /No goal yet|Goals not known/],
    // A Host without the field is no fault.
    [(view) => view.tasks.forEach((t: any) => delete t.goal), '#goals', / Own You, on Home /, /not read whole/],
  ] as [(view: any) => void, string, RegExp, RegExp?][])
    for (const phone of [true, false]) {
      const at = await page(withGoals(change), { hash })
      at.turn(phone)
      const html = at.byId('view').innerHTML
      const shown = text(hash === '#goals' ? html.split('<div class="lane pane"')[0]! : phone ? html : paneOf(html))
      assert.match(shown, says, `${change} at ${hash}`)
      assert.doesNotMatch(shown, /without a goal|no goal(?! yet)/i)
      if (never) assert.doesNotMatch(shown, never, `${change} at ${hash}`)
    }
})

test('a report is one column, beside the list or on a phone a page of its own: its title, a row that leads down to the rest, its text, then what is asked now, each point that is not answered, what came of it and its sources', async () => {
  const change = (view: any) => (view.learning.topics[0].note = NOTE)
  const at = await page(withGoals(change), { hash: '#goals?direction=shop/orders' })
  const beside = [
    '## Asked now',
    '08:40 How long do shops wait?',
    '## Still missing',
    'How often? Partly',
    'Who waits?',
    'Partly',
    'Why?',
    'Open',
    'What <i>else?',
    'Not found',
    'And then?',
    'Not known',
    '## What came of it',
    'Development, evidence low',
  ]
  for (const width of [402, 820, 821, 1280]) {
    at.turn(width === 402, width)
    at.go('#goals')
    pressRow(at, 'direction-shop/orders')
    pressRow(at, 'topic-shop/retries')
    const html = at.byId('view').innerHTML
    const [wide, h] = width > 820 ? [true, '###'] : [false, '##']
    noSkip(html, `${width}`)
    // The title, the Project, the row that leads down, and then the report.
    const lines = seen(wide ? paneOf(html) : html)
    const top = ['shop', '1 asked now, 4 missing', 'Updated 07:30 14/01 · 1 min to read']
    const way = 'Fewer <i>lost orders'
    assert.deepEqual(lines.slice(0, wide ? 5 : 6), wide ? [way, '## Retries <i>', ...top] : [way, '# Retries <i>', '== Retries <i>', ...top])
    const from = lines.indexOf(`${h} Asked now`)
    assert.deepEqual(
      lines.slice(from, from + beside.length),
      beside.map((line) => line.replace(/^##/, h)),
      `${width}`,
    )
    assert.ok(from > lines.indexOf('Few.'), 'after the text')
    assert.ok(lines.indexOf(`${h} Sources 2`) > from)
    assert.ok(lines.includes('+ Contents'))
    const lanes = [...html.matchAll(/<div class="lane[^"]*" id="lane-([\w-]+)/g)].map(([, id]) => id)
    assert.deepEqual(lanes, wide ? ['goals', 'topic-shop'] : ['topic-shop'])
  }
  at.turn(true)
  assert.match(text(at.byId('view').innerHTML), /shop 1 asked now, 4 missing Updated /)
  const did: string[] = []
  Object.assign(at.byId('below'), { scrollIntoView: () => did.push('seen'), focus: () => did.push('focus') })
  at.press({ seek: 'below' })
  assert.deepEqual(did, ['seen', 'focus'])
  // Beside a question that is asked now it is said where another may be.
  const unplaced = (view: any) => (change(view), view.running.push({ ...view.running[0], id: ref(41), workflow: 'research' }))
  for (const [made, says] of [
    [change, /How long do shops wait\? Still missing/],
    [unplaced, /How long do shops wait\? More may be asked now\. Still missing/],
  ] as const)
    assert.match(text((await page(withGoals(made), { hash: '#goals?topic=shop/retries' })).byId('view').innerHTML), says)
  // What may be asked or missing and was not read is not told as none.
  const unread = await page(
    withGoals((view) => {
      change(view)
      view.results = []
      view.unknown.push('research.list: gone')
      view.learning.research.outlines.shift()
      view.learning.research.refused.push({ project: 'shop', file: 'research/topics/retries.yml', why: 'x' })
    }),
    { hash: '#goals?topic=shop/retries' },
  )
  assert.match(
    text(unread.byId('view').innerHTML),
    /Asked now Not known\. Still missing Not known\. shop\/research\/topics\/retries\.yml is left out: x What came of it /,
  )
})

test('a row of a goal says one word alone, and a Topic in a word or two how far it is: what is asked, not read, answered, new or still to come', async () => {
  const at = await page(withGoals())
  const row = (id: string, html = at('#goals')) =>
    text(
      html
        .split(`id="${id}"`)[1]!
        .split('</a>')[0]!
        .replace(/^[^>]*>/, ''),
    )
  // A goal has one word, whatever waits or runs of it.
  assert.equal(row('direction-shop/orders'), 'Fewer <i>lost orders Asking')
  const today = (view: any) => (view.learning.topics[0].insights[0].since = '2026-01-15')
  // The Topics, without the trouble of a Schedule, which stands in the place of any other fact.
  const calm = (view: any) => view.schedules.forEach((s: any) => Object.assign(s, { troubles: [], reason: undefined }))
  const asks = withGoals().results
  const points =
    (...states: string[]) =>
    (view: any) =>
      (view.learning.research.outlines[0].points = states.map((state) => ({ ask: 'x', state, whyLevel: [], sources: [] })))
  for (const [change, fact, at = ORDERS_AT] of [
    [(view) => (view.results = asks), 'Asking'],
    [() => {}, '1+/6'],
    [points('answered', 'partly'), '1/2'],
    [points('answered', 'answered'), 'Done'],
    [points('answered', 'unknown'), '1+/2'],
    [points(), 'No points yet'],
    [(view) => (today(view), view.learning.research.outlines.shift()), 'New today', '#goals?other'],
    // What is missing does not hide that its questions were not read.
    [
      (view) => (view.schedules.push({ name: 'retries', project: 'shop', troubles: [] }), view.settings.turns.push({ name: 'retries', failed: 'EACCES' })),
      'Questions not read 1+/6',
    ],
  ] as [(view: any) => void, string, string?][])
    assert.equal(row('topic-shop/retries', (await page(withGoals((view) => ((view.results = []), calm(view), change(view)))))(at)), `Retries <i> ${fact}`)
  const asked = await page(withGoals((view) => (calm(view), (view.results = []))))
  assert.equal(row('topic-shop/formats', asked('#goals?other')), 'Formats Answers from 11:00')
})

/** The timeline of an opened task: each day, and each step as its time, its name and how it came out. `>` is the one that runs, brackets are one that has not begun, `!` is a fault, and `~` is only heard. What is said of a Work and of no step has no name. */
const timeline = (html: string) =>
  [
    ...html
      .split('<ol class="timeline')[1]!
      .split('</ol>')[0]!
      .matchAll(/<li class="day"><span class="at">([^<]*)<|<li([^>]*)><span class="at">([^<]*)<\/span><div>([\s\S]*?)<\/div><\/li>/g),
  ].map(([, day, of, hour, held]) => {
    if (day) return day
    if (!held!.includes('class="sn"')) return ` | ${text(held!)}`
    const [, name, rest] = /<p class="sn">([^<]*)<\/p>([\s\S]*)/.exec(held!)!
    const named = of!.includes('aria-current="step"') ? `> ${name}` : of!.includes('class="later"') ? `(${name})` : name
    return `${hour} | ${named} | ${/class="how bad"/.test(rest!) ? '! ' : /class="how heard"/.test(rest!) ? '~ ' : ''}${text(rest!)}`
  })

/** What one press would open: each fold with the text of its row and what it holds. None holds another. */
const openedOnce = (html: string, where: string) =>
  html
    .split(/<details\b[^>]*>/)
    .slice(1)
    .map((rest) => {
      const [line, held] = rest.split('</summary>')
      assert.ok(held?.includes('</details>'), `at ${where} "${text(line!)}" holds another part that opens`)
      const inside = held!.split('</details>')[0]!
      assert.doesNotMatch(inside, /data-(?:more|older|rest)=/, `at ${where} "${text(line!)}" holds a press for more`)
      return text(line!.replace(/<span class="(?:d|st)">[\s\S]*?<\/span>/g, ''))
    })

/** The name of a month beside a number, that of a day of the week, and a date as a file has it. */
const WORDS_OF_DAYS =
  /\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)|\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\b|\b(?:Mon|Tues?|Wed|Thu|Fri|Sat|Sun)\b|\b(?:January|February|March|April|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b|\b20\d\d-\d\d-\d\d\b/

test('on no page does a part that opens lie in another one that opens, and every date is in numbers: every address and every press from Home, Work and Operations on, in one column and in two', async () => {
  const note = '# Retries\n\nShort.\n\n## Why\n\nLong.[^1]\n\n## How\n\nSo.\n\n[^1]: [A page](https://example.com/p), Example 2026-01-02'
  const long = 'It is so. It stands there. And this goes on for long enough that it is worth a press of the reader, who may want to know it all.'
  const works = [1, 2, 3].map((n) =>
    withTask(
      shownWork(n, [['implement', n === 2 ? 'failed' : 'succeeded', Array.from({ length: n }, () => [n === 2 ? 'failed' : 'succeeded', 'codex/1'])]], (one) => {
        for (const x of one.steps[0].attempts) Object.assign(x, { summary: long, reason: n === 2 ? 'gave up' : undefined, report: criteria('met', 'unmet') })
      }),
      long,
      { c1: 'The sum is right.', c2: 'The tax stands there.', c3: 'Nobody said.' },
    ),
  )
  const shown = withGoals((view) => {
    view.learning.topics[0].note = note
    view.logins = 'made-up'
    view.askedLeft = 1
    const many = made(undefined, {
      workers: {
        result: {
          workers: [account('claude-code/1', 'headroom', usual(9, 38)), account('gemini-website/1', 'headroom'), account('codex/2', 'signed-out')],
        } as any,
      },
    })
    Object.assign(view, { accounts: many.accounts, signedOut: many.signedOut, labels: many.labels })
    const own = view.tasks.find((t: any) => t.id === 'own')
    const pulls = Array.from({ length: 7 }, (_, n) => ({ number: n + 1, state: 'merged', url: `https://github.com/example/shop/pull/${n + 1}` }))
    Object.assign(own, { works: works.map(({ id }) => ({ id, workflow: 'development', status: 'succeeded' })).reverse(), prs: pulls, pulls })
    for (let n = 0; n < 9; n++) view.tasks.push({ ...view.tasks.find((t: any) => t.id === 'ended'), id: `ended-${n}` })
    const limit = {
      unit: '',
      max: 1,
      how: 'All are counted.',
      history: [
        ['2026-01-14', 1],
        ['2026-01-15', 2],
      ],
    }
    view.operations = {
      products: [
        {
          project: 'shop',
          product: 'example',
          title: 'Example',
          updated: AT,
          measures: [2, 1, null].map((value, n) => ({ ...limit, id: `m${n}`, title: `Limit ${n}`, value })),
          stops: [],
        },
      ],
      refused: [],
      more: [],
    }
  })
  const folds = new Set<string>()
  const kinds = new Set<string>()
  let deepest = 0
  for (const phone of [true, false]) {
    const at = await page(shown, {
      item: async (query) => ({ status: 200, body: { works: works.filter(({ id }) => query.get('works')!.includes(id)) } }),
      whole: async () => ({ body: { text: '# Whole\n\nText.' } }),
    })
    at.turn(phone)
    const todo: [string, ...(readonly [string, string])[]][] = [['#home'], ['#goals'], ['#operations']]
    const seenOnes = new Set(todo.map(([hash]) => hash))
    const look = async (html: string, where: string) => {
      for (const one of openedOnce(html, where)) folds.add(one.replace(/\d+\+?/g, 'N'))
      // A date is in numbers, and a day has no name.
      assert.doesNotMatch(text(html), WORDS_OF_DAYS, where)
      for (const [, to] of html.matchAll(/<a [^>]*href="(#[^"]*)"/g)) {
        const next = plain(to!)
        if (!seenOnes.has(next)) seenOnes.add(next), todo.push([next])
      }
      return [...html.matchAll(/<button [^>]*data-(open|rest|quota|acc|insight|point|answer|begin|more|older)="([^"]*)"/g)].map(
        ([, kind, value]) => [kind!, plain(value!)] as const,
      )
    }
    // An address, and the presses from there on one after the other: what a press opened is gone into like a page.
    for (let way = todo.shift(); way; way = todo.shift()) {
      const [hash, ...presses] = way as [string, ...(readonly [string, string])[]]
      kinds.add(hash.replace(/=.*/, ''))
      for (const [, part] of hash.matchAll(/&(report|changes|change)\b/g)) kinds.add(`task ${part}`)
      if (at.dialog().open) at.dialog().close()
      at.go(hash)
      await at.settle()
      for (const [kind, value] of presses) {
        at.press({ [kind]: value })
        await at.settle()
      }
      const html = at.byId('view').innerHTML + (at.dialog().open ? at.dialog().innerHTML : '')
      // Nothing of an opened task folds.
      if (hash.startsWith('#goals?task=')) assert.doesNotMatch(taskOf(at), /<details|data-(?:more|rest|shows)=/, way.join(', '))
      for (const [kind, value] of await look(html, way.join(', '))) {
        const name = `${kind} ${value}`
        if (seenOnes.has(name)) continue
        seenOnes.add(name)
        kinds.add(kind)
        deepest = Math.max(deepest, presses.length + 1)
        todo.push([hash, ...presses, [kind, value]])
      }
    }
  }
  // A press that stands only in what another press opened was gone into too.
  assert.ok(deepest > 1)
  // Each kind of page, of thing and of fold was there.
  for (const one of [
    '#goals?task',
    '#goals?topic',
    '#goals?direction',
    'task report',
    'task changes',
    'task change',
    '#operations?limit',
    '#operations?limits',
    '#operations?product',
    '#operations?schedule',
  ])
    assert.ok(kinds.has(one), `${one} of ${[...kinds].join()}`)
  for (const one of ['quota', 'acc', 'insight', 'answer']) assert.ok(kinds.has(one), `${one} of ${[...kinds].join()}`)
  assert.deepEqual([...folds].sort(), ['Contents', 'N still running', 'Sign in again', 'Something more may wait', 'Websites'].sort())
})

test('an opened task says at a glance its state and its goal, how each step came out with why one failed, and each criterion that is not shown; the report has each text as a whole with the evidence', async () => {
  const more = 'This goes on for long enough that it is worth a press of the reader, who may want to know it.'
  const goal = { goal: 'shop/orders' }
  const work = withTask(
    shownWork(
      1,
      [
        ['implement', 'succeeded', [['succeeded', 'codex/1']]],
        ['check', 'succeeded', [['succeeded', 'host']]],
        [
          'review',
          'failed',
          [
            ['failed', 'claude-code/1'],
            ['failed', 'claude-code/1'],
          ],
        ],
      ],
      (one) => {
        Object.assign(one.steps[0].attempts[0], {
          summary: `## Summary\n\nThe tax stands. A test holds it. ${more}\n\nThe last words.`,
          model: 'claude-opus-5-6',
          usage: { durationMs: 240_000, costUsd: 1, inputTokens: 1200, outputTokens: 30 },
          report: {
            status: 'done',
            reason: '',
            criteria: [
              { id: 'c1', status: 'met', evidence: 'shop.ts has it.' },
              { id: 'c2', status: 'unmet', evidence: `No test. It was late. ${more}` },
              { id: 'c3', status: 'check', evidence: 'Ran it alone.' },
              { id: 'c4', status: 'blocked', evidence: 'No network.' },
            ],
          },
        })
        one.steps[2].attempts.forEach((x: any, n: number) => (x.reason = `gave up ${n + 1}`))
      },
    ),
    `Buyers ask. They wait. ${more}`,
    { c1: 'The sum is right.', c2: 'The tax stands.', c3: 'The Check passes.', c4: 'It is quick.', c5: 'Nobody spoke of it.' },
  )
  const shown = withGoals((view) =>
    Object.assign(
      view.tasks.find((t: any) => t.id === 'own'),
      goal,
      { works: [{ id: work.id, workflow: 'development', status: 'succeeded' }] },
    ),
  )
  const at = await page(shown, { item: async () => ({ status: 200, body: { works: [work] } }), hash: '#goals?task=shop/own' })
  for (const phone of [true, false]) {
    at.turn(phone)
    await at.settle()
    reads(
      taskOf(at),
      `
      ## shop Own
      Waits for you, waiting
      Goal: Fewer <i>lost orders
      Opus 5.6, Claude 1
      Tokens 1.2K+ in, 30+ out
      4 min+
      $1.00+
      ### How it went
      Writing ! Says 1 of 4 shown, 1 left to the Check
      Check Passed
      Review ! Failed, 2 tries
      ! Review: Gave up 2.
      You are asked: Which way?
      Nothing is linked.
      ### What changed
      The tax stands. A test holds it. This goes on for long enough that it is worth a press of the reader, who may want to know it. The last words.
      ### Why
      Buyers ask. They wait. This goes on for long enough that it is worth a press of the reader, who may want to know it.
      ### Asked for its writer says 1 of 5 shown, 2 not shown, 1 left to the Check, 1 not known
      The tax stands. ! Writer: not shown
      No test. It was late. This goes on for long enough that it is worth a press of the reader, who may want to know it.
      It is quick. ! Writer: not shown
      No network.
      The Check passes. Not known
      Nobody spoke of it. Not known
      Full report
    `,
    )
    reads(
      await reportOf(at),
      `
      ## Full report
      Development: Title 1
      ### Steps
      Writing ! Says 1 of 4 shown, 1 left to the Check
      Opus 5.6 on Codex 1 · Tokens 1.2K in, 30 out · 4 min · $1.00
      Check Passed
      Host
      Review ! Failed, 2 tries
      Claude 1
      Costs are at API prices.
      ### Why
      Buyers ask. They wait. This goes on for long enough that it is worth a press of the reader, who may want to know it.
      ### What changed
      ### Summary
      The tax stands. A test holds it. This goes on for long enough that it is worth a press of the reader, who may want to know it.
      The last words.
      ### What each Worker said
      #### Review
      ! Gave up 2.
      Try 1 ! Failed
      Claude 1
      Gave up 1
      Try 2 ! Failed
      Claude 1
      ### Asked for its writer says 1 of 5 shown, 2 not shown, 1 left to the Check, 1 not known
      #### The tax stands. ! Writer: not shown
      No test. It was late. This goes on for long enough that it is worth a press of the reader, who may want to know it.
      #### It is quick. ! Writer: not shown
      No network.
      #### The sum is right. Writer: shown
      shop.ts has it.
      #### The Check passes. Not known
      Writer: left to the Check
      Ran it alone.
      #### Nobody spoke of it. Not known
    `,
    )
  }
  const [, to] = /Goal: <a href="([^"]*)"/.exec(taskOf(at))!
  assert.equal(plain(to!), ORDERS_AT)
  // A goal that the page does not have is not known, and a task that names none says nothing of one.
  for (const [id, says] of [
    ['gone', 'Goal not known'],
    ['none', undefined],
  ] as const) {
    at.go(`#goals?task=shop/${id}`)
    assert.equal(standing(taskOf(at)).facts[1], says)
  }
})

test('an opened task has two lines of facts below its name, then its steps before any other text, the newest twelve alone; what waits for the operator and why a step failed stand whole above the other texts', async () => {
  const usage = (costUsd?: number) => ({ durationMs: 60_000, inputTokens: 1_400_000, cacheReadTokens: 1_320_000, outputTokens: 13_700, costUsd })
  /** A change of so many steps, each by one of these Accounts and with a cost where it is given. */
  const change = (count: number, by: string[], costs: (number | undefined)[], model = 'claude-sonnet-5-6') =>
    withTask(
      shownWork(
        1,
        Array.from({ length: count }, (_, n): any => [n ? `review-${n}` : 'implement', 'succeeded', [['succeeded', by[n % by.length]!]]]),
        (one) =>
          one.steps.forEach((step: any, n: number) =>
            Object.assign(step.attempts[0], {
              model,
              usage: usage(costs[n % costs.length]),
              startedAt: `2026-01-15T05:${10 + n}:00.000Z`,
              summary: 'It is so.',
            }),
          ),
      ),
      'Asked.',
    )
  const opens = async (work: any, more: object = {}, asked: object[] = []) => {
    const at = await page(
      lists(
        [item('a', { works: [oneWork(1)], pulls: [pullAt(41)], because: '#41 is open', ...more })],
        names({ 'codex/1': { label: 'Development' } }),
        (answer) => {
          noneRuns(answer)
          answer.operator.asked.items = asked
        },
      ),
      { item: async () => ({ status: 200, body: { works: [work] } }), hash: '#goals?task=shop/a' },
    )
    await at.settle()
    return at
  }
  const tokens = 'Tokens 4.2M in, 3.96M cached, 41.1K out'
  for (const [by, costs, used] of [
    [['codex/1'], [3], ['Sonnet 5.6 on Development', tokens, '3 min', '$9.00']],
    // Of two Accounts the models stand alone, and a sum that lacks a part says so.
    [
      ['codex/1', 'claude-code/2'],
      [4.9, undefined],
      ['Sonnet 5.6', tokens, '3 min', '$9.80+'],
    ],
  ] as [string[], (number | undefined)[], string[]][]) {
    const at = await opens(change(3, by, costs))
    const told = standing(taskOf(at))
    assert.deepEqual([told.facts, told.used], [['To do', 'PR 41 open'], used])
    assert.match(
      taskOf(at),
      /^<h2[^>]*>[\s\S]*?<\/h2><div class="d facts">[\s\S]*?<div class="d facts used">(?:<div>[^<]*<\/div>)+<\/div><div class="behind glance"><section><h3 class="hh">How it went/,
    )
    // No figure of them stands again on that page.
    for (const one of used) assert.equal(occurrences(one, text(taskOf(at))), 1, one)
    assert.doesNotMatch(text(taskOf(at)).split('How it went')[1]!, /\$|Tokens|Sonnet| min\b/)
  }
  // A Work that was not read lacks in each sum, and is not told as none.
  const half = await page(lists([item('a', { works: [oneWork(2, 'succeeded', { repairs: ref(1) }), oneWork(1)] })], {}, noneRuns), {
    item: async () => ({ status: 200, body: { works: [change(1, ['codex/1'], [1]), { id: ref(2), failed: 'gone' }] } }),
    hash: '#goals?task=shop/a',
  })
  await half.settle()
  assert.deepEqual(standing(taskOf(half)).used, ['Sonnet 5.6', 'Tokens 1.4M+ in, 1.32M+ cached, 13.7K+ out', '1 min+', '$1.00+'])
  // What is said of a Work and of no step is one part of its line, in which each paragraph stands below the other.
  assert.match(
    taskOf(half),
    /<li><span class="at"><\/span><div><div><p class="d">Succeeded.*?<\/p><p class="bad">Its steps could not be read: gone\.<\/p><\/div><\/div><\/li>/,
  )
  // So does a try that runs, or that is not confirmed stopped: what it used is not known yet.
  for (const state of ['running', 'not confirmed stopped']) {
    const begun = change(2, ['codex/1'], [1])
    Object.assign(begun.steps[1]!.attempts[0]!, { status: state })
    Object.assign(begun.steps[1]!, { state: 'running', ms: undefined, costUsd: undefined })
    const at = await opens(begun)
    assert.deepEqual(standing(taskOf(at)).used, ['Sonnet 5.6 on Development', 'Tokens 1.4M+ in, 1.32M+ cached, 13.7K+ out', '1 min+', '$1.00+'], state)
    // A step of which one try ended and one is open has the same in the report.
    const again = change(1, ['codex/1'], [1])
    const [only] = again.steps
    only!.attempts.push({ ...only!.attempts[0]!, status: state as never, usage: undefined } as never)
    Object.assign(only!, { state: 'running', tries: 2 })
    assert.match(text(await reportOf(await opens(again))), /Tokens 1\.4M\+ in, 1\.32M\+ cached, 13\.7K\+ out · 1 min\+ · \$1\.00\+/, state)
  }
  // Of twelve steps all stand there; of fifteen the newest twelve, and a row for the rest leads to the report, which has each.
  for (const [count, first, row] of [
    [12, 'Writing', ''],
    [15, 'Review 3', '3 earlier steps '],
  ] as const) {
    const at = await opens(change(count, ['codex/1'], [1]))
    const lines = timeline(taskOf(at))
    assert.deepEqual([lines.length, lines[1]!.split(' | ')[1]], [13, first])
    assert.ok(text(taskOf(at)).includes(`How it went ${row}15/01 `), text(taskOf(at)))
    assert.equal(/<a class="it" id="to-earlier" href="#goals\?task=shop\/a&#38;change=w-0*1&#38;report"/.test(taskOf(at)), count > 12)
    assert.equal(timeline(await reportOf(at)).length, count + 1)
  }
  // What is said of a Work before these, and of no step, stays on the task: that it was cancelled before any step, or not read.
  const long13 = await page(
    lists(
      [
        item('a', {
          works: [
            oneWork(4, 'succeeded', { repairs: ref(1) }),
            oneWork(3, 'cancelled', { repairs: ref(1) }),
            oneWork(2, 'succeeded', { repairs: ref(1) }),
            oneWork(1),
          ],
        }),
      ],
      {},
      noneRuns,
    ),
    {
      item: async () => ({
        status: 200,
        body: {
          works: [
            change(1, ['codex/1'], [1]),
            { id: ref(2), failed: 'gone' },
            shownWork(3, [], (one) => Object.assign(one, { status: 'cancelled', reason: 'a client cancelled the Work' })),
            { ...change(13, ['codex/1'], [1]), id: ref(4) },
          ],
        },
      }),
      hash: '#goals?task=shop/a',
    },
  )
  await long13.settle()
  const kept = timeline(taskOf(long13))
  assert.match(kept.slice(0, 2).join(), /Its steps could not be read: gone\., \| A client cancelled the Work/)
  assert.equal(kept.filter((line) => /^\d\d:/.test(line)).length, 12)
  assert.match(text(taskOf(long13)), /How it went 2 earlier steps /)
  // The way back from the report is to the row that led there.
  for (const id of ['to-earlier', 'to-report']) {
    const focused: string[] = []
    for (const one of ['to-earlier', 'to-report']) Object.assign(long13.byId(one), { focus: () => focused.push(one) })
    pressRow(long13, id)
    long13.go('#goals?task=shop/a')
    assert.deepEqual(focused, [id])
  }
  // A step is one line: what it has no room for ends with a sign of that, and is whole in the report.
  for (const one of ['white-space:nowrap', 'text-overflow:ellipsis', 'overflow:hidden']) assert.ok(declared('.timeline .how').includes(one), one)
  assert.match(declared('.timeline.all .how'), /white-space:normal/)
  // Why it failed and what is asked stand whole, however long, before what changed and why.
  const long = `the shelf is ${'very '.repeat(60)}full`
  const failed = change(2, ['codex/1'], [1])
  Object.assign(failed, { status: 'failed', reason: `step review-1 failed: ${long}` })
  Object.assign(failed.steps[1]!, { state: 'failed' })
  Object.assign(failed.steps[1]!.attempts[0]!, { status: 'failed', reason: long })
  const at = await opens(failed, { works: [oneWork(1, 'failed')] }, [questionOf(`Shall ${long} stay?`, { item: 'a' })])
  const html = taskOf(at)
  assert.deepEqual(
    [...html.matchAll(/<section><h3 class="hh">([^<]*)|<div class="(told)">/g)].map(([, name, told]) => name ?? told),
    ['How it went', 'told', 'What changed', 'Why'],
  )
  const told = /<div class="told">([\s\S]*?)<\/div>/.exec(html)![1]!
  assert.match(text(told), RegExp(`^Review: The${long.slice(3)}\\. You are asked: Shall ${long} stay\\?`))
  assert.doesNotMatch(told, /class="three/)
})

test('an earlier change says at its head how it ended, or that it runs, also where its pull request is merged or closed, and has the question on that pull request', async () => {
  for (const pulled of ['merged', 'closed', 'open'])
    for (const [status, says, kind] of [
      ['failed', 'Failed', 'failed'],
      ['cancelled', 'Cancelled', ''],
      ['running', 'Running', 'runs'],
      ['succeeded', 'Succeeded', ''],
    ] as const) {
      const works = [
        shownWork(1, [['implement', status === 'cancelled' ? 'pending' : status, [[status, 'codex/1']]]], (one) => (one.status = status)),
        shownWork(2, [['implement', 'running', [['running', 'codex/1']]]], (one) => (one.status = 'running')),
      ]
      const pull = { repository: 'example/shop', number: 3 }
      const at = await page(
        lists([item('a', { works: [oneWork(2, 'running'), oneWork(1, status, { pull })], pulls: [pullAt(3, pulled), pullAt(4)] })], {}, (answer) => {
          noneRuns(answer)
          answer.operator.asked.items = [3, 4].map((number) =>
            questionOf(`May PR ${number} be merged?`, { item: 'other', pulls: [{ repository: 'example/shop', number, state: 'open' }] }),
          )
        }),
        { item: async () => ({ status: 200, body: { works } }), hash: `#goals?task=shop/a&change=${ref(1)}` },
      )
      await at.settle()
      const html = taskOf(at)
      assert.match(text(html), /^shop Title 1 /)
      const where = `${status}, ${pulled}`
      assert.deepEqual(standing(html).facts, [says, `PR 3 ${pulled}`], where)
      assert.ok(html.includes(`<span class="st ${kind}">${says}</span>`), where)
      // Only what is asked on its own pull request, while that is open.
      assert.equal(/You are asked: May PR 3 be merged\?/.test(text(html)), pulled === 'open', where)
      assert.doesNotMatch(text(html), /PR 4/, where)
    }
})

test('a task with eleven changes shows the newest, or the one that runs, and each other one in a line with its pull request, its state and its day; a press shows that one as the task is shown, also after a read, and each page has the way back to what it came from', async () => {
  const works = Array.from({ length: 11 }, (_, n) =>
    shownWork(n + 1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) =>
      Object.assign(one.steps[0].attempts[0], { summary: `Change ${n + 1}.`, endedAt: `2026-01-0${1 + (n % 9)}T10:00:00.000Z` }),
    ),
  )
  const rows = Array.from({ length: 11 }, (_, n) => ({ ...oneWork(11 - n), ...(n === 10 ? {} : { pull: { repository: 'example/shop', number: 11 - n } }) }))
  const pulls = Array.from({ length: 10 }, (_, n) => pullAt(n + 2, n === 1 ? 'open' : 'merged'))
  const shown = lists([item('a', { works: rows, pulls })], {}, noneRuns)
  const at = await page(shown, {
    item: async (query) => ({ status: 200, body: { works: works.filter(({ id }) => query.get('works')!.includes(id)) } }),
    hash: '#goals?task=shop/a',
  })
  const changed = () => partsOf(taskOf(at)).find(([name]) => name === 'What changed')?.[1]
  for (const phone of [true, false]) {
    at.turn(phone)
    await at.settle()
    assert.equal(changed(), 'Change 11.')
    assert.match(text(taskOf(at)), / Full report Earlier changes 10$/)
    assert.equal(standing(taskOf(at)).used.at(-1), 'Change: Title 11')
    at.go('#goals?task=shop/a&changes')
    const others = changesOf(taskOf(at))
    // The one with an open pull request is the first of the others.
    assert.deepEqual(others.slice(0, 2), [
      ['', 'Title 3 PR 3 open 15/01'],
      ['', 'Title 10 PR 10 merged 15/01'],
    ])
    assert.equal(others.length, 9)
    assert.ok(text(taskOf(at)).endsWith('Show older (1 more)'))
    // Each page within the task has the way back to what it came from, whose row has the focus again.
    const back = () => {
      const [, to, name] = /<p class="(?:way|back)"><a class="rep" href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/.exec(at.byId('view').innerHTML)!
      return [plain(to!), text(name!)]
    }
    assert.deepEqual(back(), ['#goals?task=shop/a', 'A'])
    at.go(`#goals?task=shop/a&change=${ref(3)}`)
    await at.settle()
    assert.deepEqual([changed(), back()], ['Change 3.', ['#goals?task=shop/a&changes', 'Earlier changes']])
    assert.match(text(taskOf(at)), /^shop Title 3 Succeeded PR 3 open Codex 1 /)
    at.press({ now: '1' })
    await at.settle()
    assert.equal(changed(), 'Change 3.')
    at.go(`#goals?task=shop/a&change=${ref(3)}&report`)
    assert.deepEqual([changed(), back()], ['Change 3.', [`#goals?task=shop/a&change=${ref(3)}`, 'Title 3']])
    const focused: string[] = []
    for (const id of ['to-report', 'to-changes', `work-${ref(3)}`]) Object.assign(at.byId(id), { focus: () => focused.push(id) })
    at.go(back()[0]!)
    at.go(back()[0]!)
    at.go(back()[0]!)
    assert.deepEqual(focused, ['to-report', `work-${ref(3)}`, 'to-changes'])
    assert.equal(standing(taskOf(at)).used.at(-1), 'Change: Title 11')
    // An address of a change that is not of the task shows the task.
    at.go('#goals?task=shop/a&change=w-0')
    assert.equal(changed(), 'Change 11.')
    at.go('#goals?task=shop/a')
  }
  // The row leads to the report of the change that is shown, which one that starts meanwhile does not replace.
  const report = plain(/id="to-report" href="([^"]*)"/.exec(taskOf(at))![1]!)
  assert.equal(report, `#goals?task=shop/a&change=${ref(11)}&report`)
  at.go(report)
  works.push(shownWork(13, [['implement', 'running', [['running', 'codex/1']]]], (one) => (one.status = 'running')))
  Object.assign(shown, lists([item('a', { works: [oneWork(13, 'running'), ...rows], pulls })], {}, noneRuns))
  at.press({ now: '1' })
  await at.settle()
  assert.equal(changed(), 'Change 11.')
  assert.match(text(taskOf(at)), /^Full report Development: Title 11 /)
  at.go('#goals?task=shop/a')
  at.press({ older: 'again' })
  await at.settle()
  assert.equal(standing(taskOf(at)).used.at(-1), 'Change: Title 13')
  // The failure of the newest Work stands there without a press, also where it mends the oldest change.
  const mend = shownWork(12, [['implement', 'failed', [['failed', 'codex/1']]]], (one) =>
    Object.assign(one, { status: 'failed', repairs: ref(1), reason: 'step implement failed: no room' }),
  )
  works.push(mend)
  const late = await page(lists([item('a', { works: [{ ...oneWork(12, 'failed'), repairs: ref(1) }, ...rows], pulls })], {}, noneRuns), {
    item: async (query) => ({ status: 200, body: { works: works.filter(({ id }) => query.get('works')!.includes(id)) } }),
    hash: '#goals?task=shop/a',
  })
  await late.settle()
  assert.match(text(taskOf(late)), / Repair Failed Repair: No room\. .*What changed as first written, 1 repair since Change 1\. /)
})

test('the page Work is two parts, Tasks and Research, each flat under its heading: what runs, failed or waits for the operator has a row, the rest a row with its number that opens as a list beside it, and a goal and its Topics say "Asking", "Paused", their points or "Done"', async () => {
  const shown = withGoals((view) => {
    view.results = view.results.filter((r: any) => r.status !== 'running')
    const like = (id: string, n: number) =>
      Array.from({ length: n }, (_, k) => ({ ...view.tasks.find((t: any) => t.id === id), id: `${id}-${k}`, title: `${id} ${k}`, column: 'waiting' }))
    view.tasks.push(...like('gone', 40))
    view.learning.research.outlines[0].points.forEach((p: any, n: number) => (p.state = n ? 'open' : 'answered'))
  })
  const at = await page(shown)
  for (const phone of [true, false]) {
    at.turn(phone)
    const html = listLane(at('#goals'))
    assert.deepEqual(
      [...html.matchAll(/<h\d[^>]*>([\s\S]*?)<\/h\d>/g)].map(([, name]) => text(name!)),
      ['Tasks', 'Research'],
      `${phone}`,
    )
    assert.doesNotMatch(html, /<details|class="under"|data-more/)
    const rows = [...html.matchAll(/<a class="(?:it|card)"[^>]* id="([^"]*)"[^>]*>/g)].map(([, id]) => plain(id!))
    const first = rows.findIndex((id) => id.startsWith('tasks-'))
    assert.ok(rows.slice(0, first).every((id) => /^(task|now)-/.test(id)) && first > 0, rows.join())
    assert.deepEqual(
      rows.slice(first).map((id) => id.replace(/\/.*/, '')),
      ['tasks-wait', 'tasks-next', 'tasks-done', 'direction-shop', 'direction-shop', 'direction-library', 'topics-other'],
    )
    assert.match(text(html), /Fewer <i>lost orders 1\/\d+/)
    // The list, then a task of it, and the way back to the row that was pressed.
    at.go('#goals?tasks=waiting')
    const open = at.byId('view').innerHTML
    const pane = phone ? open : paneOf(open)
    assert.match(pane, phone ? /<h1>Waiting<\/h1>/ : /<h2[^>]*>Waiting<\/h2>/)
    assert.ok(titles(pane).length >= 40 && titles(pane).includes('gone 39'))
    if (!phone) assert.match(open, /id="tasks-wait" href="#goals\?tasks=waiting"[^>]* aria-current="true"/)
    at.go('#goals?task=shop/gone-39')
    const back = /<p class="(?:back|way)"><a class="rep" href="([^"]*)">[\s\S]*?<\/a>/.exec(at.byId('view').innerHTML)!
    assert.deepEqual([plain(back[1]!), text(back[0])], ['#goals?tasks=waiting', 'Waiting'])
    if (!phone) assert.match(at.byId('view').innerHTML, /id="tasks-wait"[^>]* aria-current="true"/)
    const focused: string[] = []
    Object.assign(at.byId('task-shop/gone-39'), { focus: () => focused.push('row') })
    at.go('#goals?tasks=waiting')
    assert.deepEqual(focused, ['row'])
    // A goal has its Topics, and a Topic the way back to it.
    at.go(ORDERS_AT)
    const goal = at.byId('view').innerHTML
    assert.match(text(phone ? goal : paneOf(goal)), /Topics .*Retries <i> In trouble 1\/\d+/)
    at.go(RETRIES_AT)
    const up = /<p class="(?:back|way)"><a class="rep" href="([^"]*)">/.exec(at.byId('view').innerHTML)!
    assert.equal(plain(up[1]!), ORDERS_AT)
  }
  // A heading is told from the rows, and what is wrong with a Topic has the colour of a fault.
  assert.match(declared('#lane-goals>section>h2'), /font-weight:600/)
  assert.doesNotMatch(declared('.sub'), /(?:^|;)color:/)
  // What was not read is not told as none.
  const unread = await page(withGoals((view) => ((view.tasks = []), (view.listsUnknown = true))))
  assert.match(text(unread('#goals')), /Waiting Not known Next Not known Done Not known/)
  assert.match(text((await page(withGoals((view) => (view.tasks = []))))('#goals')), /Waiting 0 Next 0 Done 0/)
  // The first that holds.
  const states =
    (...all: string[]) =>
    (view: any) =>
      (view.learning.research.outlines[0].points = all.map((state) => ({ ask: 'x', state, whyLevel: [], sources: [] })))
  const quietly = (view: any) => (view.results = view.results.filter((r: any) => r.status !== 'running'))
  for (const [change, goal, topic] of [
    [() => {}, 'Asking', 'Asking'],
    [(view) => (quietly(view), states('answered', 'open')(view)), '1/2', '1/2'],
    [(view) => (quietly(view), states('answered', 'unknown')(view)), '1+/2', '1+/2'],
    [(view) => (quietly(view), states('answered', 'answered')(view)), 'Done', 'Done'],
    [(view) => (quietly(view), states('answered')(view), (view.learning.research.directions[1].state = 'paused')), 'Paused', 'Paused'],
  ] as [(view: any) => void, string, string][]) {
    const one = await page(
      withGoals((view) => {
        // Of the goal there is one Topic alone.
        view.learning.research.outlines = view.learning.research.outlines.filter((o: any) => o.topic === 'retries')
        change(view)
      }),
    )
    const word = (html: string, id: string) => text(/<span class="st[^"]*">([^<]*)<\/span>/.exec(html.split(`id="${id}"`)[1]!.split('</a>')[0]!)?.[0] ?? '')
    assert.equal(word(one('#goals'), 'direction-shop/orders'), goal)
    assert.equal(word(one(ORDERS_AT), 'topic-shop/retries'), topic)
  }
})

test('the steps of a task are a timeline without a sign: at the left when each began, then its name and one line on how it came out; no time stands twice, how long and what it cost stand at the top and of each step in the report, and the day again only where it changes', async () => {
  const tried = (one: any, startedAt: string, more: object = {}) => Object.assign(one, { startedAt, endedAt: undefined, ...more })
  const used = (min: number, costUsd: number) => ({ usage: { durationMs: min * 60_000, costUsd, inputTokens: 10, outputTokens: 5 } })
  const work = (runs: boolean) =>
    shownWork(
      1,
      [
        ['implement', 'succeeded', [['succeeded', 'codex/1']]],
        ['check', 'succeeded', [['succeeded', 'host']]],
        ['review', 'succeeded', [['succeeded', 'claude-code/1']]],
        [
          'repair-1',
          'failed',
          [
            ['failed', 'codex/1'],
            ['failed', 'codex/1'],
          ],
        ],
        runs ? ['check-1', 'running', [['running', 'host']]] : ['check-1', 'succeeded', [['succeeded', 'host']]],
        ['review-1', runs ? 'pending' : 'succeeded', runs ? [] : [['succeeded', 'claude-code/1']]],
      ],
      (one) => {
        const [a, b, c, d, f, g] = one.steps.map((s: any) => s.attempts)
        tried(a[0], '2026-01-14T20:01:00.000Z', used(31, 1))
        tried(b[0], '2026-01-14T20:32:00.000Z', { usage: { durationMs: 120_000 } })
        tried(c[0], '2026-01-14T23:40:00.000Z', { ...used(7, 2), reading: reading('a', {}, 1) })
        tried(d[0], '2026-01-15T00:03:00.000Z', { ...used(11, 3), reason: 'no room' })
        tried(d[1], '2026-01-15T00:15:00.000Z', { ...used(12, 4), reason: 'no room left' })
        tried(f[0], '2026-01-15T08:21:00.000Z', runs ? {} : { usage: { durationMs: 180_000 } })
        if (g[0]) tried(g[0], '2026-01-15T08:25:00.000Z', { ...used(13, 5), reading: reading('b', {}, 0) })
        if (runs) Object.assign(one, { status: 'running', admittedAt: '2026-01-14T20:00:00.000Z' })
      },
    )
  for (const runs of [false, true]) {
    const one = work(runs)
    const at = await page(
      lists([item('a', { works: [oneWork(1, runs ? 'running' : 'succeeded')] })], {}, (answer) => {
        noneRuns(answer)
      }),
      { item: async () => ({ status: 200, body: { works: [one] } }), hash: '#goals?task=shop/a' },
    )
    for (const phone of [true, false]) {
      at.turn(phone)
      await at.settle()
      const html = taskOf(at)
      assert.deepEqual(timeline(html), [
        '14/01',
        '20:01 | Writing | ~ Done',
        '20:32 | Check | Passed',
        '23:40 | Review | ! 1 important finding',
        '15/01',
        '00:03 | Repair | ! Failed, 2 tries',
        ...(runs ? ['08:21 | > Check 2 | Running', ' | (Review 2) | Not begun'] : ['08:21 | Check 2 | Passed', '08:25 | Review 2 | No important finding']),
      ])
      const list = html.split('How it went')[1]!.split('</section>')[0]!
      assert.doesNotMatch(list, /<svg|class="dot|<i\b|[✓✗●○·]|\$|\d min|\bsince\b/)
      // No time of the day stands twice, nor a day.
      const said = text(html)
      for (const again of [/\b\d\d:\d\d\b/g, /\b\d\d\/\d\d\b/g]) {
        const all = said.match(again)!
        assert.deepEqual(all, [...new Set(all)], said)
      }
      const top = said.split('How it went')[0]!
      assert.match(top, runs ? /Tokens 40 in, 20 out Running for 13 h \$10\.00 $/ : /Tokens 50 in, 25 out 1 h 19 min \$15\.00 $/)
      // No figure of it stands again below.
      assert.doesNotMatch(said.split('How it went')[1]!, /\$| min\b|Tokens|Codex|Claude/)
      // The steps come before any other text.
      assert.match(
        html,
        /<div class="d facts used">(?:<div>[^<]*<\/div>)+<\/div><div class="behind glance"><section><h3 class="hh">How it went<\/h3><div><ol class="timeline">/,
      )
      const report = text(await reportOf(at))
      assert.match(
        report,
        /^Full report Development: Title 1 Steps 14\/01 20:01 Writing Done Codex 1 · .*31 min · \$1\.00 .* Failed, 2 tries Codex 1 .*23 min · \$7\.00 /,
      )
      assert.match(report, / What each Worker said Repair No room left\. Try 1 .*11 min · \$3\.00 No room Try 2 .*00:15 .*12 min · \$4\.00/)
    }
  }
})

test('the days and times of the steps stand in one column as wide as the widest, which the line is beside, so that a day of another year has room', async () => {
  const work = shownWork(
    1,
    [
      ['implement', 'succeeded', [['succeeded', 'codex/1']]],
      ['check', 'succeeded', [['succeeded', 'host']]],
    ],
    (one) => {
      one.steps[0].attempts[0].startedAt = '2025-12-31T20:25:00.000Z'
      one.steps[1].attempts[0].startedAt = '2026-01-01T08:25:00.000Z'
    },
  )
  const html = taskOf(await opensTask(work, 'succeeded'))
  assert.deepEqual(timeline(html), ['31/12/2025', '20:25 | Writing | ~ Done', '01/01', '08:25 | Check | Passed'])
  assert.equal(occurrences('<ol class="timeline">', html), 1)
  // The list has the columns and each step takes them over: a width of its own would be that of no other.
  assert.match(declared('.timeline'), /display:grid;grid-template-columns:minmax\([\d.]+em,max-content\) minmax\(0,1fr\)/)
  assert.match(declared('.timeline>li'), /display:grid;grid-column:1 \/ -1;grid-template-columns:subgrid/)
  assert.match(declared('.timeline .at'), /white-space:nowrap/)
  // What is only heard is taken from the sight, not from the page.
  assert.match(declared('.timeline .heard'), /clip-path:inset\(50%\)/)
  assert.doesNotMatch(declared('.timeline .heard'), /display:none|visibility/)
})

test('the steps of a change are one timeline over all its Works: how one ended that was cancelled or failed stands once, at its last step in a few words with the reason below the steps, and the head says for how long the change has run since its first step', async () => {
  const at = (day: number, hour: string) => `2026-01-${day}T${hour}:00.000Z`
  const part = (
    n: number,
    status: string,
    reason: string | undefined,
    admitted: string,
    ...steps: [id: string, state: string, status: string, startedAt: string, reason?: string][]
  ) =>
    shownWork(
      n,
      steps.map(([id, state, ended]) => [id, state, [[ended, 'codex/1']]]),
      (one) => {
        Object.assign(one, { status, reason, admittedAt: admitted, ...(n > 1 ? { repairs: ref(1) } : {}) })
        for (const [k, [, , , startedAt, why]] of steps.entries()) Object.assign(one.steps[k].attempts[0], { startedAt, reason: why })
      },
    )
  const stopped = 'cancelled; the Worker was stopped; the Work was being cancelled'
  const works = [
    part(1, 'succeeded', undefined, at(14, '20:24'), ['implement', 'succeeded', 'succeeded', at(14, '20:25')]),
    part(2, 'cancelled', 'a client cancelled the Work', at(14, '21:00'), ['implement', 'pending', 'cancelled', at(14, '21:01'), stopped]),
    part(3, 'failed', 'step implement failed: no room; the disk has 2 MB', at(14, '22:00'), ['implement', 'failed', 'failed', at(14, '22:01'), 'no room']),
    part(4, 'failed', 'no repair is left and the last review is not clean', at(14, '23:00'), ['implement', 'succeeded', 'succeeded', at(14, '23:01')]),
    part(5, 'cancelled', 'a client cancelled the Work', at(14, '23:30')),
    // A try of it had failed before: the report has why.
    part(7, 'cancelled', undefined, at(14, '23:40'), ['implement', 'pending', 'failed', at(14, '23:41'), 'no Worker is left']),
    part(6, 'running', undefined, at(15, '08:59'), ['implement', 'running', 'running', at(15, '08:59')]),
  ]
  const shown = lists(
    [item('a', { works: works.map((w, n) => oneWork(Number(w.id.slice(2)), w.status, { at: w.admittedAt, ...(n ? { repairs: ref(1) } : {}) })).reverse() })],
    {},
    noneRuns,
  )
  const opened = async (given: object[]) => {
    const one = await page(shown, { item: async () => ({ status: 200, body: { works: given } }), hash: '#goals?task=shop/a' })
    await one.settle()
    return [taskOf(one), await reportOf(one)] as const
  }
  const [html, report] = await opened(works)
  assert.deepEqual(timeline(html), [
    '14/01',
    '20:25 | Writing | ~ Done',
    '21:01 | Repair | A client cancelled the Work',
    '22:01 | Repair 2 | ! Failed',
    '23:01 | Repair 3 | ! The Work failed',
    ' | A client cancelled the Work',
    '23:41 | Repair 4 | The Work was cancelled',
    '15/01',
    '08:59 | > Repair 5 | Running',
  ])
  assert.equal(occurrences('<ol class="timeline">', html), 1)
  const said = text(html)
  // Once each, and as a whole what the line has no room for. The Work without a step has its end at the line too.
  assert.equal(occurrences('cancelled the Work', said), 2)
  for (const once of ['No room. The disk has 2 MB.', 'No repair is left and the last review is not clean.'])
    for (const all of [said, text(report)]) assert.equal(occurrences(once, all), 1, once)
  assert.equal(occurrences('No Worker is left', text(report)), 1)
  assert.doesNotMatch(said, /Not finished|being cancelled|was stopped|Cancelled/)
  assert.match(said, /Running for 13 h /)
  // Where the Works were not read the change runs since its first was admitted, and without that no time is told: not that of the newest.
  assert.match(text((await opened([]))[0]), / Running (?!for)/)
  const listed = shown.tasks.find((t) => t.id === 'a')!.works!
  for (const one of listed) Object.assign(one, { at: works.find((w) => w.id === one.id)!.admittedAt })
  assert.match(text((await opened([]))[0]), /Running for 13 h /)
})

test('a date in a reason is said as on every page, but not in a command, an address or a query string', async () => {
  const kept = [
    'gh run list --created 2026-01-02',
    'git log --since=2026-01-02 -n 3',
    'git log --since "2026-01-02" --until 2026-01-03',
    'report 2026-01-02 --force',
    'gh run list -L 5 2026-01-02',
    '`report 2026-01-02 all`',
    'https://example.com/a?since=2026-01-02&to=2026-01-03',
    'https://example.com/a?at=2026-01-02T08:00:00Z',
    '?since=2026-01-02',
    'created:>2026-01-02',
    'notes/2026-01-02.md',
  ]
  for (const one of kept) {
    const at = await page(lists([item('a', { because: `see ${one} now` })]), { hash: '#goals?task=shop/a' })
    assert.ok(text(taskOf(at)).includes(one), `${one}: ${text(taskOf(at))}`)
  }
  const prose = 'the day 2026-01-02, (2026-01-03) and 2026-01-04: with --force it ran, since 2026-01-02T08:00:00Z.'
  const at = await page(lists([item('a', { because: prose })]), { hash: '#goals?task=shop/a' })
  assert.match(text(taskOf(at)), /The day 02\/01, \(03\/01\) and 04\/01: with --force it ran, since 08:00 02\/01\./)
})

test('of several changes one that failed after the running one began is named with why without a press, and the pull request that a Work published is linked where the list has no address of it', async () => {
  const works = [
    shownWork(1, [['implement', 'running', [['running', 'codex/1']]]], (one) => Object.assign(one, { status: 'running' })),
    shownWork(2, [['implement', 'failed', [['failed', 'codex/1']]]], (one) => {
      Object.assign(one, { status: 'failed', reason: 'step implement failed: the disk is full' })
      Object.assign(one.steps[0].attempts[0], { startedAt: '2026-01-15T08:30:00.000Z', endedAt: '2026-01-15T08:40:00.000Z' })
    }),
    Object.assign(shownWork(3, [['implement', 'succeeded', [['succeeded', 'codex/1']]]]), {
      pr: 7,
      published: { number: 7, url: 'https://github.com/example/shop/pull/7' },
    }),
  ]
  const rows = [{ ...oneWork(2, 'failed') }, { ...oneWork(1, 'running') }, { ...oneWork(3), pull: { repository: 'example/shop', number: 7 } }]
  const shown: any = lists([item('a', { works: rows })], {}, noneRuns)
  const task = shown.tasks.find((t: any) => t.id === 'a')
  for (const [n, at] of ['2026-01-15T08:30:00.000Z', '2026-01-15T08:20:00.000Z', '2026-01-10T08:20:00.000Z'].entries()) task.works[n].at = at
  const at = await page(shown, { item: async () => ({ status: 200, body: { works } }), hash: '#goals?task=shop/a' })
  await at.settle()
  assert.match(text(taskOf(at)), / Title 2: The disk is full\. .*Earlier changes 2$/)
  const others = await within(at, '&changes')
  assert.match(text(others), / Title 2 .*failed.* The disk is full\. Title 3 PR 7/)
  // One that failed before the running one began is in its line alone.
  task.works[0].at = '2026-01-14T08:00:00.000Z'
  Object.assign(works[1]!.steps[0]!.attempts[0]!, { startedAt: '2026-01-14T08:00:00.000Z', endedAt: '2026-01-14T08:10:00.000Z' })
  const before = await page(shown, { item: async () => ({ status: 200, body: { works } }), hash: '#goals?task=shop/a' })
  await before.settle()
  assert.doesNotMatch(text(taskOf(before)), /disk/)
  before.go(`#goals?task=shop/a&change=${ref(3)}`)
  assert.match(taskOf(before), /<a href="https:\/\/github\.com\/example\/shop\/pull\/7">PR 7<\/a>/)
})
