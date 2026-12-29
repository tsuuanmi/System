/** The script of the page, run against a stand-in DOM, on views made from made-up answers. No browser. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createContext, Script } from 'node:vm'
import type { Node } from 'typescript/ast'
import {
  isArrayLiteralExpression,
  isArrowFunction,
  isBlock,
  isCallExpression,
  isConditionalExpression,
  isFunctionDeclaration,
  isIdentifier,
  isNumericLiteral,
  isPropertyAssignment,
  isStringLiteralLikeNode,
  isTemplateExpression,
  isVariableDeclaration,
} from 'typescript/ast/is'
import { API } from 'typescript/sync'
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
const STYLE = /<style>([\s\S]*?)<\/style>/.exec(SOURCE)![1]!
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

/** What the dialog of a question says of its pull requests. */
const PART = /<div id="fates">([\s\S]*?)<\/div>/

/** Open the page on `shown` at the time of the answers; `at` goes to another of its views and gives its HTML. */
async function page(
  shown: unknown,
  {
    storage = new Map<string, string>(),
    label = async (_body: any, _options?: object): Promise<{ status: number; body: object }> => ({ status: 405, body: {} }),
    gate = {} as { held?: Promise<unknown> },
    approve = async (_url: string, _body?: any): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }),
    hash = '',
    item = async (_query: URLSearchParams): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }),
    schedule = async (_body: any): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }),
    questions = async (_name: string | null): Promise<object> => ({ questions: [], resting: [] }),
    standalone = false,
    gone = new Set<string>(),
    whole = async (_work: string | null): Promise<{ status?: number; body: object }> => ({ status: 404, body: {} }),
    changelog = async (_url: string): Promise<object | undefined> => undefined,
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
  // A part of the dialog that is written again changes the dialog.
  Object.defineProperty(byId('fates'), 'innerHTML', {
    get: () => PART.exec(byId('dlg').innerHTML)?.[1] ?? '',
    set: (html: string) => void (byId('dlg').innerHTML = byId('dlg').innerHTML.replace(PART, () => `<div id="fates">${html}</div>`)),
  })
  // As in a browser: the option marked as selected, or else the first.
  Object.defineProperty(byId('qproject'), 'value', {
    get: () => {
      const options = /<select id="qproject">([\s\S]*?)<\/select>/.exec(byId('dlg').innerHTML)![1]!
      return (/<option selected>([^<]*)/.exec(options) ?? /<option>([^<]*)/.exec(options))![1]
    },
  })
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
  /** The time limits of the requests that have no answer yet: 30 seconds, and 90 for the view. */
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
    Intl: { Collator: Intl.Collator, DateTimeFormat },
    URLSearchParams,
    AbortController,
    CSS: { escape: (s: string) => s },
    document: {
      getElementById: (id: string) => (gone.has(id) || !there(id) ? null : byId(id)),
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
      if (url.startsWith('item.json') || url.startsWith('failed.json')) {
        asked.push(url.slice(url.indexOf('?') + 1))
        const answer = await item(new URLSearchParams(url.slice(url.indexOf('?'))))
        return { ok: answer.status === 200, status: answer.status, json: async () => JSON.parse(JSON.stringify(answer.body)) }
      }
      if (url.startsWith('approve')) {
        const answer = await approve(url, options?.body === undefined ? undefined : JSON.parse(options.body))
        return { ok: answer.status === 200, status: answer.status, json: async () => answer.body }
      }
      if (url.startsWith('questions.json')) {
        const then = await questions(new URLSearchParams(url.slice(url.indexOf('?'))).get('schedule'))
        return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(then)) }
      }
      if (url.startsWith('answer.json')) {
        const { status = 200, body } = await whole(new URLSearchParams(url.slice(url.indexOf('?'))).get('work'))
        return { ok: status === 200, status, json: async () => JSON.parse(JSON.stringify(body)) }
      }
      if (url.startsWith('changelog.json')) {
        const told = JSON.stringify(await changelog(url))
        return { ok: told !== undefined, status: told === undefined ? 404 : 200, json: async () => JSON.parse(told) }
      }
      if (url === 'schedule') {
        const answer = await schedule(JSON.parse(options!.body!))
        return { ok: answer.status === 200, status: answer.status, json: async () => answer.body }
      }
      if (options?.method !== 'POST') {
        views.push(url)
        const { tag, reading, error, approve } = shown as any
        const then = JSON.stringify(tag && url.includes(`have=${tag}`) ? { tag, reading, error, approve } : shown)
        await gate.held
        return { ok: true, json: async () => JSON.parse(then) }
      }
      assert.equal(url, 'label')
      const answer = await label(JSON.parse(options.body!), options)
      return { ok: answer.status === 200, status: answer.status, json: async () => answer.body }
    },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) },
    setInterval: (run: () => void, ms: number) => void intervals.push({ run, ms }),
    scrollTo: () => void scrolls++,
    setTimeout: (run: () => void, ms: number) => (
      ms === 30_000 || ms === 90_000 ? (bounds.push(ms), limits.push(run)) : (delays.push(ms), timers.push(run)), run
    ),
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
/** The whole titles of the tasks a page shows, in their order, in the list or the table. */
const titles = (html: string) => [...html.matchAll(/<a class="(?:task|card)" title="([^"]*)"/g)].map(([, title]) => plain(title!))

/** A part of System as its address opens it, in the pane of the wide layout or in the dialog of a phone, and back to Home. */
const partOf = (at: Awaited<ReturnType<typeof page>>, key: string) => {
  at.go(`#home?part=${key}`)
  const view = at.byId('view').innerHTML
  const html = view.includes(`id="${key}-in"`) ? paneOf(view) : at.dialog().open ? at.dialog().innerHTML : ''
  at.go('#home')
  return html
}
/** Home, and after it what each part of System says that is always there or was not read. */
const systemOf = (at: Awaited<ReturnType<typeof page>>) => at('#home') + ['unread', 'pulls', 'host', 'failed'].map((key) => partOf(at, key)).join('')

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
/** The fold of the paused or of the deleted Schedules on Research: its line, and what it holds. */
const planned = (html: string, note: string) => {
  const fold = html.split(`<details data-note="${note}"`)[1]?.split('</details>')[0]
  return fold === undefined
    ? undefined
    : { open: fold.startsWith(' open'), line: fold.split('</summary>')[0]!.replace(/^[^>]*>/, ''), rows: fold.slice(fold.indexOf('</summary>')) }
}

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
        answer.ended.latest.items = [
          { ...answer.ended.latest.items[0], title: bad('failure'), project },
          { ...answer.ended.latest.items[1], title: bad('change'), project, pullRequest: 'https://github.com/example/shop/pull/9' },
        ]
      },
      {
        research: { result: research },
        works: { result: { works: workList().works.map((work) => ({ ...work, title: work.status === 'failed' ? bad('failure') : work.title })) } },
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
  see(shown(), 'work')
  see(shown.press({ run: RUNNING }), 'project', 'work', 'waiting')
  shown.dialog().close()
  see(shown('#tasks'), 'project', 'task', 'change')
  shown.turn(false)
  see(shown('#tasks'), 'project', 'task', 'change')
  shown.press({ mode: 'table' })
  see(shown('#tasks'), 'task', 'change')
  shown.turn(false, 800)
  see(shown('#research'), 'project')
  see(shown(topicAt(project, '')), 'project', 'answer')
  // The dialog of an answer: its title, and its conclusion, which stands there until the whole text is read.
  const dialog = shown.press({ answer: research.results[0]!.work })
  see(dialog + shown.byId('whole').innerHTML, 'answer', 'conclusion')
  see(systemOf(shown), 'failure', 'pull')
  see(shown.press({ work: 'w-0000000000000004' }), 'failure', 'project')
  shown.dialog().close()
  shown.turn(false)
  see(shown(), 'note', 'project')
  see(shown('#tasks'), 'project', 'task')
  see(shown(topicAt(project, '')), 'project', 'answer')
  see(systemOf(shown), 'failure', 'pull')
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
      { project: 'attic', text: 'Which of these?\n1. Delete it.\n2. Keep it.' },
    ),
  )
  const [question, cut, note, options] = sheets(at) as [string, string, string, string]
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
  assert.ok((await advised(`${whole}.`)).includes(`<b>I recommend: yes</b>${whole.slice(3)}.</p><div id="fates"></div><p class="d gap">You answer`))
  assert.ok((await advised(`${whole} end.`)).includes(`<b>I recommend: yes</b>${whole.slice(3)}…</p><div id="fates"></div><details data-note="why `))
  assert.match(await advised(`${whole}s.`), /word…<\/p><div id="fates"><\/div><details/)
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
    'Merge PR 41',
    'May PR 41 be merged?',
    'shop, asked 1 day ago, on 2026-01-14 07:4x UTC',
  ])
  assert.deepEqual(await of('2026-01-15: Merge pull request 41?'), ['Merge PR 41?', 'Merge pull request 41 ?', 'shop, asked today, on 2026-01-15'])
  assert.deepEqual(await of('2025-02-30: Say when.'), ['Say when', 'Say when.', 'shop, asked on 2025-02-30'])
})

test('a Project without the heading or without notes asks nothing and is no warning on System; text before the list of the notes is asked where it holds a question, and is else said to be there on Home and System', async () => {
  const none = await page(
    asking(
      { project: 'shop', text: '- Nothing.' },
      { project: 'library', unknown: 'the notes do not tell: there is no HANDOFF.md' },
      { project: 'garden', unknown: 'the notes do not tell: HANDOFF.md has no heading "## Asked of the operator"' },
    ),
  )
  assert.match(text(none()), /^All quiet /)
  assert.doesNotMatch(text(systemOf(none)), /HANDOFF|library(?!-search)|garden/)
  const of = (body: string) =>
    page({
      ...made((answer) => {
        quiet(answer)
        answer.operator.asked.items = [{ project: 'shop', text: body, omitted: 0 }]
      }, noAccounts),
    })
  assert.match(text((await of('May the old export go?\n\n- Nothing.'))()), /^1 thing for you .*May the old export go\?/)
  // The question is what the row and the heading begin with, however much stands before it, which is under "Why".
  const long = await of(`The shop was rewritten. ${'It took long. '.repeat(20)}\n\nMay it go?\n\n- Nothing.`)
  assert.match(waiting(long())[0]!.lines[0]!, /^May it go\?$/)
  assert.match(text(sheets(long)[0]!), /^May it go\? shop Why The shop was rewritten\./)
  const at = await of('The shop <b>waits</b> for a word.\n\n- Nothing.')
  assert.match(text(at()), /^Not known what waits /)
  assert.match(text(systemOf(at)), /Not read: Some of the notes of shop, which hold more than is shown\./)
})

test('where notes or sign-ins are left out, cut or not read, Home does not say that all is quiet or that it shows all, and System says what', async () => {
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
      /Not read: The notes of 2 more Projects\./,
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
      /Not read: 1 more sign-in\./,
    ],
  ]
  for (const [change, says] of cases) {
    const none = await quietBut(change)
    assert.match(text(none()), /^Not known what waits (?!.*Nothing waits).* To check .*Not read \d /)
    assert.ok(!systemOf(none).includes('<img'))
    assert.match(text(systemOf(none)), says)
    const one = await quietBut((answer) => {
      change(answer)
      answer.operator.asked.items.push({ project: 'shop', text: '- Say when.', omitted: 0 })
    })
    assert.match(text(one()), /^1\+ things for you /)
  }
  assert.match(
    text(
      (
        await quietBut((answer) => {
          answer.operator.asked.items = [{ project: 'shop', text: '- Say when.\n- Say wh', omitted: 40 }]
        })
      )(),
    ),
    /^2\+ things for you/,
  )
  // Nor of a view that is old or whose newer one could not be read.
  for (const view of [{ at: '2026-01-15T06:00:00.000Z' }, { error: 'the Host is gone' }])
    assert.match(text((await quietBut(() => {}, view))()), /^Not known what waits /)
  // Pull requests are not asked of the operator.
  assert.match(
    text(
      (
        await quietBut((answer) => {
          answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }]
        })
      )(),
    ),
    /^All quiet /,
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

test('System says how many failed and unpublished Works it does not list, and None only when there are none', async () => {
  const health = async (
    failed: number,
    notPublished: number,
    latest: object[] = [{ id: 'w-0000000000000006', workflow: 'development', status: 'succeeded', endedAt: AT }],
  ) =>
    text(
      systemOf(
        await page(
          made(
            (answer) => {
              answer.ended.submitted = { succeeded: 1, failed: 0, notPublished }
              answer.ended.schedules = { succeeded: 0, failed, notPublished: 0 }
              answer.ended.latest.items = latest
              // Without a reason of a group, a row ends with its time.
              answer.ended.failures.items = []
            },
            { works: { result: { works: [] } } },
          ),
        ),
      ),
    )
  assert.match(await health(2, 0), /not published\. 2 failed Works not listed\. Most common/)
  assert.match(await health(1, 1), /not published\. 1 failed Work and 1 unpublished Work not listed\. Most common/)
  assert.match(await health(0, 0), /not published\. None\. Most common/)
  const listed = [
    { id: 'w-0000000000000004', title: 'Broke', workflow: 'development', status: 'failed', endedAt: AT },
    { id: 'w-0000000000000006', title: 'Unsent', workflow: 'development', status: 'not-published', endedAt: AT },
  ]
  assert.match(await health(3, 1, listed), /Broke Failed .* ago Succeeded, not published Unsent Not published .* ago 2 failed Works not listed\. Most common/)
  assert.match(await health(1, 3, listed), /ago 2 unpublished Works not listed\. Most common/)
  assert.doesNotMatch(await health(1, 1, listed), /not listed|None\. Most common/)
})

test('a Due filter that no task of the shown set has does not hide its tasks', async () => {
  const list = (when: string, title: string) => ({
    items: [{ id: title, title, when, state: 'to do', because: 'nothing is linked' }],
    omitted: 0,
    omittedNotDone: 0,
    doneEarlier: 0,
  })
  const at = await page(
    made((answer) => {
      answer.todo.items = [
        { project: 'shop', list: list('before-12-30', 'Sell the stock') },
        { project: 'library', list: list('now', 'Sort the books') },
      ]
    }),
  )
  at.turn(false)
  at.press({ mode: 'table' })
  at.emit('change', { id: 'when', value: 'before-12-30' })
  assert.doesNotMatch(text(at('#tasks')), /Sort the books/)
  assert.match(text(at('#project-library')), /Sort the books/)
  assert.match(text(at('#tasks')), /Sort the books/)
  // The filter still holds where a task has it.
  assert.match(text(at('#project-shop')), /Sell the stock/)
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
      aside: [],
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
      ['library', 'Host 15 Jan'],
      ['shop', 'Other answers 15 Jan'],
      ['No project', 'Other answers 15 Jan'],
    ],
  )
  // One that is kept aside is not read: its answers stand under the topic whose file names them, else under what the Host says.
  const aside = [{ id: 'i', name: 'split', project: 'shop', workflow: 'research', at: 'daily', as: 'paused', since: AT }]
  const paused = await page({ ...view, settings: { entries: view.settings.entries.slice(1), aside, turns: view.settings.turns.slice(1) } })
  assert.deepEqual(placed(paused), [[1, 11], [2], [], [4], [3, 5, 12], [7], [8], [], [10], [6]])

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
    learning: { topics: [], refused: [], more: [] },
  })
  assert.equal(text(none('#research')), 'Research What is new 0 No topic yet.')
  const failed = await page(made(undefined, { research: { failed: 'no' } }))
  // Said on the page and on that of a topic, which else would seem to have no answer.
  for (const hash of ['#research', topicAt('shop', 'shop-formats')]) assert.match(text(failed(hash)), / The answers are not known\. System says why\.$/, hash)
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
  assert.match(STYLE, /dialog\{overflow-wrap:anywhere\}/)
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
    [async () => ({ body: { failed: 'x', missing: true } }), /Whole answers need a newer release of System than this Host runs \(aaaaaaa\)\.$/],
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
  at.press({ sch: 'shop-formats' })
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
    'Research Held No project The report is not known. Questions Edit <b>no calendar</b> Next time not known Its questions are not known.',
  )
  assert.doesNotMatch(bare(topicAt('', 'held')), /<b>/)
  const view = scheduled({ aside: [] })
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
    'Research Tax shop The report is not known. Questions Edit often: late often: Asking now often: 5 more questions not read. ' +
      '<i>Gamma 11:00 tax--big.yml is over 1 MiB about Fri 13:00 Delta the Host <i>refuses it tax--c<i>.yml is not asked: is not a YAML map',
  )
  assert.doesNotMatch(at(topicAt('shop', 'tax')), /<i>/)
  assert.match(text(at(topicAt('shop', 'often'))), / 5 more questions not read\. Alpha about 13:00$/)
  // A time that has passed is no next one, also before the next read.
  at.passTo('2026-01-15T12:00:00.000Z')
  assert.match(text(at(topicAt('shop', 'tax'))), / tax--big\.yml is over 1 MiB about Fri 13:00 <i>Gamma Delta /)
  assert.ok(groups(at('#research')).flat().includes('Tax In trouble'))
  at.passTo(AT)
  assert.equal(text(at(topicAt('shop', 'five'))), 'Research Five shop The report is not known. Questions Edit Was due at 08:55 Late')
  // One the Host has not read yet gives no times, and one whose Questions could not be read has the topic of its name.
  assert.equal(text(at(topicAt('library', 'tax'))), 'Research Tax library The report is not known. Questions Edit Not read by the Host yet Only')
  assert.equal(
    text(at(topicAt('library', 'odd'))),
    'Research Odd library The report is not known. Questions Edit Not read by the Host yet The questions are not shown: no <i>directory.',
  )
  // With two Schedules in one topic each button and each line has the name of its own.
  view.settings.entries[2]!.project = 'shop'
  at.press({ now: '1' })
  await at.settle()
  assert.match(
    text(at(topicAt('shop', 'tax'))),
    /^Research Tax shop The report is not known\. Questions Edit often Edit morning often: late .* morning: Not read by the Host yet <i>Gamma 11:00 .* Only tax--c/,
  )
  // "Edit" opens the dialog of the Schedule, which says how it repeats. The page does not, but of one kept aside, which has no dialog.
  assert.match(text(at.press({ sch: 'often' })), /^Beta often\. Every 15 minutes\. 2 questions resting\. Next at 11:00 .*Questions/)
  assert.doesNotMatch(text(at('#research') + at(topicAt('shop', 'tax'))), /[Ee]very|Daily/)
  // So it does how many of its Questions rest, also with those of one topic alone, and nothing where none does.
  assert.match(text(at.press({ sch: 'morning' })), /^morning Daily at 08:00\. 1 question resting\. Not read by the Host yet /)
  assert.doesNotMatch(text(at.press({ sch: 'five' })), /resting/)
  for (const hash of ['#research', ...['tax', 'often', 'five'].map((topic) => topicAt('shop', topic))])
    assert.doesNotMatch(text(at(hash)), /\d (questions? )?resting/)
  // Of the one whose last question failed the dialog and its topic say that it did, and of no other.
  view.schedules = [
    { name: 'five', nextAt: '2026-01-15T12:00:00.000Z', troubles: [] },
    { name: 'often', nextAt: '2026-01-15T08:55:00.000Z', troubles: [], last: 'failed' },
  ] as never
  const failed = await page(view)
  assert.match(text(failed(topicAt('shop', 'often'))), /often: The last question failed /)
  assert.doesNotMatch(text(failed(topicAt('shop', 'five'))), /question failed/)
  assert.match(text(failed.press({ sch: 'often' })), / The last question failed /)
  assert.doesNotMatch(text(failed.press({ sch: 'five' })), /question failed/)
  // A Schedule without a file of a Question can still be opened.
  Object.assign(view.settings, { turns: [{ name: 'five', questions: [], refused: [], resting: 0 }] })
  assert.match(text((await page(view))(topicAt('shop', 'five'))), /Questions Edit No question yet\. Next at 12:00$/)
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
      note,
      insights: [LEARNED(1, '2026-01-02'), LEARNED(2, '2026-01-14', { learned: 'Use <i> `twice`', do: 'Set <i> one' }), LEARNED(3, '2025-12-30')],
      // The one of `researchList`.
      answers: ['w-0000000000000005'],
    },
    {
      project: 'library',
      topic: 'tax',
      title: 'Tax',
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
  assert.match(text(list), /^Research What is new 6 library Tax 12 Jan /)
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
  const view = { ...scheduled({ entries: [], aside: [] }), schedules: [], results: [], learning: learning() }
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
    / What is new 6 projects is left out: could not be read \(EACCES\) attic attic\/bad<i>\.yml is left out: is not a YAML map library Tax 12 Jan 1 file of library\/learning is not read\. shop Retries <i> 14 Jan 2 files of shop\/learning are not read\.$/,
  )
  // A page that reads no file of the Host home does not say that nothing was learned, and gives no number.
  const unread = await page(made())
  assert.match(text(unread('#research')), /^Research What is new shop /)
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

test('Research has a heading for each Project by name and a row for each topic, those with a question to come first, then by the newest answer or insight, each with the day of that, and six before a button', async () => {
  const day = (n: number) => `2026-01-${n}T09:00:00.000Z`
  const research = researchList()
  const first = research.results[0]!
  research.results = [
    { ...first, work: ref(1), topic: 'old', admittedAt: day(10) },
    { ...first, work: ref(2), topic: 'new', admittedAt: day(13) },
    { ...first, work: ref(3), topic: 'retries', admittedAt: day(11) },
    // One that still runs is no answer yet.
    { ...first, work: ref(4), topic: 'my-shop-runs', project: 'My Shop', status: 'running' },
    { ...first, work: ref(6), topic: 'my-shop-runs', project: 'My Shop', admittedAt: day(13) },
  ]
  const names = ['often', 'five']
  const view = {
    ...scheduled({ aside: [], entries: names.map((name) => ({ name, project: 'shop', workflow: 'research', at: 'daily' })) }),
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
  const shop = ['Soon', 'Five', 'Later', 'Retries <i> 14 Jan', 'New 13 Jan', 'Old 10 Jan']
  const all = [
    ['library', 'Tax 12 Jan'],
    ['My Shop', 'Runs 13 Jan'],
    ['shop', ...shop],
  ]
  for (const width of [800, 1280]) {
    at.turn(false, width)
    assert.deepEqual(groups(at('#research')), all)
    assert.doesNotMatch(at('#research'), /data-more="topics/)
  }
  // A seventh waits for the button, or for its own address.
  view.learning.topics.push({ project: 'shop', topic: 'bare', title: 'Bare', note: '', insights: [], answers: [] })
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
/** What a report holds after its line with the day and the minutes, up to its sources. */
const bodyOf = (html: string) =>
  signs(articleOf(html))
    .replace(/^[\s\S]*? min to read<\/p>/, '')
    .replace(/<(details id="sources"|div class="beh")[\s\S]*$/, '')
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

test('a topic opens as its report: a line with the day and the minutes, a box with the callout or what stands under the first heading, then a section for each heading with what stands under it, its lists, links and tables, each in a frame', async () => {
  const { at, hash, shown } = await reported(NOTE)
  assert.match(text(articleOf(shown())), /^Retries <i> Updated 15 Jan, 1 min to read Conclusion Wait twice 1 \. What was tried /)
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
  assert.match(text(at(hash)), /^Research Retries <i> shop Updated 15 Jan, 1 min to read Conclusion /)
  // The text, the box and the frame of a table. Heading and text stand side by side only from a width of the pane on, never by the window.
  const [, narrow, broad] = /^([\s\S]*?)@container report \(min-width: ?860px\) ?\{([\s\S]*)$/.exec(STYLE) ?? assert.fail('no width of the pane')
  const beside = broad!.slice(0, broad!.search(/\}\s*\}/) + 1)
  assert.match(declared('.res>.pane'), /container:report \/ inline-size/)
  assert.match(declared('.whole.report', narrow), /font-size:1\.03125rem/)
  assert.doesNotMatch(declared('.whole.report', narrow), /max-width/)
  assert.equal(declared('.whole.report>section', narrow), '')
  assert.match(
    declared('.whole.report>section', beside),
    /display:grid;grid-template-columns:minmax\(0,5fr\) minmax\(0,13fr\);column-gap:clamp\(32px,4cqi,56px\);[^}]*border-top:1px/,
  )
  assert.match(declared('.whole.report>section>.s3', beside), /position:sticky/)
  // A line across before a heading is not drawn there, since the section has its own.
  assert.equal(declared('.whole.report .over', beside), 'display:none')
  assert.match(
    bodyOf((await reported('> [!a]\n> B\n\n---\n## C\nD\n\n---\nd\n\n---\n## E\nF\n\n---')).shown()),
    /<\/div><hr class="over"><section><h3.*<p>D<\/p><hr><p>d<\/p><hr class="over"><\/div><\/section><section>.*<hr><\/div>/,
  )
  assert.match(declared('.whole.report>section>.s2:only-child', beside), /grid-column:1 \/ -1/)
  // What is new and what stands behind a report have its box at each width, which no container query sets, and from that width on
  // its grid with a narrow first column, since a day or "Answers" is a word or two. The later of two rules holds, and the report keeps its columns.
  assert.equal(declared('.behind', narrow), `${/max-width:\d+px/.exec(declared('.whole.report', beside))![0]};margin:0 auto`)
  assert.equal(declared('.behind', broad), '')
  const grids = (one: string) => [...declared(one, beside).matchAll(/grid-template-columns:([^;]*)/g)].map(([, columns]) => columns)
  assert.deepEqual(grids('.whole.report>section'), ['minmax(0,5fr) minmax(0,13fr)'])
  assert.equal(grids('.behind>section').at(-1), '9rem minmax(0,1fr)')
  assert.match(declared('.behind>section', beside), /^display:grid;[^]*column-gap:clamp\(32px,4cqi,56px\);[^]*align-items:baseline/)
  assert.equal(declared('.behind>section', narrow), '')
  assert.match(declared('.behind>section>.hh:only-child', beside), /grid-column:1 \/ -1/)
  // The name of a Schedule in "Edit <name>" stays in that column, also one word that is longer.
  assert.equal(declared('.behind>section>.hq button', beside), 'max-width:100%;overflow-wrap:anywhere')
  // The heading beside the buttons starts from the width of its word: buttons that leave less than that go to the next line.
  assert.equal(declared('.hq .hh'), 'flex:1 1 auto;max-width:none;margin:0')
  // A line of a question, an answer or an insight has about 100 characters at most, at each width: 100 of 14 px are about 676 px.
  assert.deepEqual(declared('.behind .t', narrow).match(/max-width:[^;]*/g), ['max-width:680px'])
  assert.equal(declared('.behind .t', broad), '')
  // For that each of its headings stands in a section of its own, right in the column, with what it heads in one element beside it.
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
    const direct = [...middle!.matchAll(/<(\/?)(section|div)\b[^>]*>(?=(<h\d class="hh">|<div class="hq">)?)/g)].filter(([, shut, name]) => {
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
  // The text is 13 of 18 parts beside the widest gap, at most about 900 px, and the whole stays in the middle.
  const most = Number(/max-width:(\d+)px/.exec(declared('.whole.report', beside))![1])
  assert.ok(Math.abs(((most - 56) * 13) / 18 - 900) < 10, `${most}`)
  assert.match(declared('.whole.report', narrow), /margin:0 auto/)
  // The box goes over both columns, and so do its lines; the rule for them comes after the one for every line and weighs as much.
  assert.match(
    beside,
    /\.whole\.report :is\(p,ul,ol,pre,blockquote\):not\(\.src ?\*\)\{max-width:900px\}[^]*\.whole\.report \.top0 :is\(p,ul,ol,pre,blockquote\)\{max-width:1120px\}/,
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
    assert.ok(read.includes(`, ${minutes} min to read`), `${words}`)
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
      // One of level 3 stays at the top while its text scrolls, so what comes into view is its section, which does not stay.
      getBoundingClientRect: () => ({ top: Math.max(n === 2 ? 70 + 24 : -Infinity, 70 + tops[n]! - pane.scrollTop) }),
      scrollIntoView: () => assert.fail('a heading that stays in view was brought there'),
      closest: (selector: string) =>
        selector.startsWith('.report > section >')
          ? // The last ones cannot reach the top.
            { parentElement: { scrollIntoView: () => void (pane.scrollTop = Math.min(tops[n]! - 26, 900)) } }
          : null,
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
  assert.match(
    STYLE.slice(STYLE.indexOf(`@media${PHONE}{`)),
    /@supports \(height:100dvh\)\{#pop\{max-height:calc\(100dvh - env\(safe-area-inset-top\) - 24px\)\}\}/,
  )
  assert.match(STYLE.slice(STYLE.indexOf(`@media${PHONE}{`)), /#pop\{inset:auto 0 0!important/)
  // A read keeps it open, beside the mark that was drawn anew.
  at.press({ now: '1' })
  at.emit('click', on('1-1'))
  ;(at.byId('cite-1-1') as any).ariaExpanded = 'false'
  await at.settle()
  assert.deepEqual([pop.hidden, (at.byId('cite-1-1') as any).ariaExpanded], [false, 'true'])
  // "All sources" opens the fold at the source, which leads back to the first mark in the text.
  const sources = () => /<details id="sources"[^>]*>.*?<\/details>/.exec(shown())![0]
  assert.match(sources(), /^<details id="sources" class="src" data-note="sources shop\/retries"><summary>/)
  at.emit('click', on('1-2'))
  did.splice(0)
  at.emit('click', { closest: (selector: string) => (selector === 'button' ? { dataset: { sources: '1' } } : selector === '#pop' ? pop : null) })
  assert.deepEqual([state(), (at.byId('sources') as any).open], [['closed', ['source-1']], true])
  at.press({ cite: '1' })
  assert.deepEqual(did.splice(0), ['cite-1-1'])
  at.press({ now: '1' })
  await at.settle()
  assert.match(sources(), /data-note="sources shop\/retries" open>/)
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
  const [said, list] = html.split('<details id="quoted"') as [string, string | undefined]
  return { at, html, said, list, line: text(/<summary>(.*?)<\/summary>/.exec(list ?? '')?.[1] ?? '') }
}
/** The number of a source in an answer, by its place among those of that number. */
const quoted = (nth: number, place = 1) => `<button class="c" id="quote-${nth}-${place}" data-quote="${nth}" aria-label="Source ${nth}">${nth}</button>`
/** The sources of the list of an answer: number, address, what stands below it, and whether a press leads to the text. */
const listedIn = (list = '') =>
  [...list.matchAll(/<li id="quoted-(\d+)" tabindex="-1">(.*?)<\/li>/g)].map(([, n, one]) => {
    const [head, ...rest] = one!.replace(/<button.*/, '').split(/(?=<p|<blockquote)/)
    return [Number(n), text(head!).replace(/^\d+ /, ''), rest.map(text), one!.includes(`data-unquote="${n}"`)]
  })

test('an answer shows its text without the passages, their addresses and the lines of the check, with a number for each place, and then its passages by source in a closed list with one line', async () => {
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
  assert.match(list!, /^ class="src"><summary>/)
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
  // The words use the width of the dialog.
  assert.match(STYLE, /\.whole :is\(p,li,h2,h3,h4,h5,h6\)\{max-width:none\}/)
})

test('an answer whose check met a fault counts each kind in its line, and its list is open with the passages not found first, then the pages not opened, each with its reason', async () => {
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
  assert.match(list!, /^ class="src" open><summary>Sources <span class="d">5<\/span> <span class="bad">of 8/)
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

test('a press on a number of an answer opens the list at its source with the focus there, and "To the text" leads back to the number', async () => {
  const a = 'https://example.com/a'
  const { at, list } = await answering(`Words\n> One.\nSource: ${a}`, [
    { quote: 'One.', source: a },
    { quote: 'Not in the text.', source: 'https://example.com/b' },
  ])
  const did: string[] = []
  for (const id of ['quoted-1', 'quote-1-1']) Object.assign(at.byId(id), { scrollIntoView: () => did.push(`${id} in view`), focus: () => did.push(id) })
  assert.ok(!(at.byId('quoted') as any).open)
  at.press({ quote: '1' })
  assert.deepEqual([(at.byId('quoted') as any).open, did.splice(0)], [true, ['quoted-1 in view', 'quoted-1']])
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
    ['questions', 'Questions Edit Which? 11:00'],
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
  // Each opens as it does without a report: a Schedule to edit, pause or delete, an answer to read, and why an insight holds.
  at.go(`${hash}&part=questions`)
  at.press({ sch: 'often' })
  assert.match(at.byId('sact').innerHTML, /data-spause.*data-sedit.*data-sdelete/)
  at.dialog().close()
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
  assert.equal(text(shown()), 'Research Retries <i> shop Report Questions Edit Which? 11:00')
  // A part that is not there is the report.
  at.go(`${hash}&part=gone`)
  assert.match(shown(), /<article/)
  // What is not known is not told as none, and what is none is said.
  const count = async (change: (view: any) => void) => behind((await reported(NOTE, 1440, change)).shown()).map(([, , name]) => name)
  assert.deepEqual(await count((view) => Object.assign(view, { results: [], unknown: ['research.list: no'] })), [
    'Questions 1',
    'Answers not known',
    'Learned 3',
  ])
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
    (view: any) => Object.assign(view.settings, { failed: 'the settings file is not YAML', entries: [], aside: [], turns: [] }, (view.schedules = [])),
    other(failed),
    other(elsewhere),
    // One that the settings do not have, of which the page reads no Question, nor its Project where it never ran.
    (view: any) => ((view.settings.turns = []), view.schedules.push({ name: 'lone', troubles: [] })),
    (view: any) => ((view.settings.turns = []), view.schedules.push({ name: 'lone', project: 'shop', troubles: [] })),
  ]) {
    const one = await reported(NOTE, 1440, change)
    assert.equal(behind(one.shown())[0]![2], 'Questions not known')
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
  assert.equal(behind(own.shown())[0]![2], 'Questions not known')
  own.at.go(`${hash}&part=questions`)
  assert.match(text(own.shown()), / Questions Edit Questions not known\. /)
  const unread = (view: any) => {
    view.settings.entries[0].name = view.schedules[0].name = 'retries'
    view.settings.turns = []
  }
  assert.equal((await count(unread))[0], 'Questions not known')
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
    assert.doesNotMatch(none.shown(), /class="beh"|Questions|Answers|Learned/)
  }
  for (const [change, says] of [
    [(view: any) => view.settings.turns[0].questions.push({ title: 'Which?', topic: 'retries' }), ['Questions 1', 'Answers not known', 'Learned 0']],
    [
      (view: any) => (view.settings.turns[0].refused = [{ file: 'retries--x.md', topic: 'retries', why: 'no goal' }]),
      ['Questions 1', 'Answers not known', 'Learned 0'],
    ],
    // An answer that its file names and that was not read.
    [(view: any) => (view.learning.topics[0].answers = ['w-0000000000000009']), ['Questions 0', 'Answers not known', 'Learned 0']],
    [(view: any) => (view.results = [{ ...made().results[0]!, topic: 'retries', status: 'running' }]), ['Questions 0', 'Answers not known', 'Learned 0']],
    [(view: any) => (view.learning.topics[0].insights = [LEARNED(1, '2026-01-02')]), ['Questions 0', 'Answers not known', 'Learned 1']],
    [(view: any) => (view.settings.turns = [{ name: 'often', ...failed }]), ['Questions not known', 'Answers not known', 'Learned 0']],
    [
      (view: any) => {
        view.settings.entries[0].name = view.schedules[0].name = 'retries'
        view.settings.turns = [{ name: 'retries', questions: [], refused: [], resting: 0 }]
      },
      ['Questions 0', 'Answers not known', 'Learned 0'],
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
  const all = 'Questions Edit Which? 11:00 Answers How do shops round tax? 4 h ago Learned 14 Jan Use <i> twice 2 Jan Lesson 1 30 Dec 2025 Lesson 3'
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
  assert.ok(groups(one.shown()).at(-1)!.includes('Retries <i> 15 Jan In trouble'))
  assert.match(text(articleOf(one.shown())), /^Retries <i> Updated 15 Jan, 1 min to read the <b>calendar is late Conclusion /)
  assert.doesNotMatch(one.shown(), /<b>calendar/)
  assert.match(text(paneOf((await troubled('')).shown())), /^Retries <i> No report yet\. Questions Edit the <b>calendar is late /)
})

test('a topic with a title of 40,000 characters of short parts with colons is drawn on Research', async () => {
  const held = learning('Words.')
  held.topics[0]!.title = `${'ab: '.repeat(10_000)}The end of it`
  const at = await page({ ...scheduled(), learning: held })
  // The parts before a colon go until at most 48 characters are left.
  assert.match(text(at('#research')), /Ab: ab: ab: ab: ab: ab: ab: ab: The end of it/)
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
  assert.match(text(schedules('#research')), /The schedules are not known\. System says why\./)
  // What the state files tell of the next times is not said then either.
  const view = scheduled()
  const at = '2026-01-15T11:00:00.000Z'
  Object.assign(view, { schedules: [], schedulesUnknown: true })
  Object.assign(view.settings, {
    aside: [],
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
    'Research Often shop The report is not known. Questions Edit Next time not known Alpha Beta The schedules are not known. System says why.',
  )
  assert.doesNotMatch(text(untold('#research') + untold.press({ sch: 'often' })), /11:00/)
  const pulls = await page(
    made((answer) => {
      answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }]
    }),
  )
  assert.match(text(systemOf(pulls)), / Pull requests not known .* Open pull requests The open pull requests of 1 repository are not known\./)
  assert.doesNotMatch(text(systemOf(pulls)), /[Pp]ull requests (0|None)/)
  const lists = await page(
    made((answer) => {
      answer.todo.items = []
      answer.todo.unknown = 'no'
    }),
  )
  assert.match(text(lists('#tasks')), /The task lists are not known\. System says why\./)
  assert.doesNotMatch(text(lists('#tasks')), /No task here/)
  // Also beside the tasks it does show.
  const some = await page(
    made((answer) => {
      answer.todo.unknown = 'no'
    }),
  )
  assert.match(text(some('#tasks')), /The export command writes CSV .*Other task lists are not known\. System says why\./)
  assert.doesNotMatch(text((await page(made()))('#tasks')), /not known\. System/)
})

test('System says how many open pull requests are not shown, and Tasks how many lists of Projects', async () => {
  const cut = await page(
    made((answer) => {
      answer.pullRequests.items[0].open = { items: [], omitted: 3, atLeast: true }
      answer.pullRequests.omitted = 2
      answer.todo.omitted = 4
    }),
  )
  const health = text(systemOf(cut))
  assert.match(
    health,
    / Pull requests 3\+ Done .* Open pull requests At least 3 more open pull requests not shown\. The open pull requests of 2 more repositories are not shown\./,
  )
  assert.match(text(cut('#tasks')), /The task lists of 4 more Projects are not shown\./)
  const older = await page(made(undefined, { research: { result: { ...researchList(), next: RUNNING } } }))
  for (const hash of ['#research', topicAt('shop', '')]) assert.match(text(older(hash)), / Older answers of research are not read\.$/, hash)
  assert.doesNotMatch(text(cut('#research')), /Older answers/)
  const whole = await page(
    made((answer) => {
      answer.pullRequests.items[0].open.omitted = 3
    }),
  )
  assert.match(
    text(systemOf(whole)),
    / Pull requests 4 Done .* Open pull requests PR 41 A receipt shows the tax CI passed, waits for its merge 3 more open pull requests not shown\./,
  )
  // One that is not shown may have a failed CI too, whether its list was cut, left out or not read.
  for (const [hide, says] of [
    [() => {}, '1 of 1'],
    [
      (all: any) => {
        all.items[0].open.omitted = 3
      },
      '1+ of 4',
    ],
    [
      (all: any) => {
        all.omitted = 2
      },
      '1+ of 1+',
    ],
    [
      (all: any) => {
        all.items.push({ repository: 'example/other', unknown: 'no' })
      },
      '1+ of 1+',
    ],
  ] as const) {
    const at = await page(
      made((answer) => {
        answer.pullRequests.items[0].open.items[0].checks = 'failing'
        hide(answer.pullRequests)
      }),
    )
    assert.deepEqual(opened(systemOf(at), 'pulls').rows, [`Pull requests ${says} failed`])
    assert.match(partOf(at, 'pulls'), /<span class="bad">CI failed</)
  }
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
    .replace(/<h2>(Usage limits|Limit resets)<\/h2>/g, '')
    .split('<div class="use">')
  return [text(head!), ...rows.map((row) => [text(row), /data-w="(\d+)"/.exec(row)?.[1]])]
}

test('the dialog of an Account gives its state and each live window its name, reset time, bar and percent used', async () => {
  const workers = accounts()
  workers.workers[0].quota.windows.opus_week = { percentUsed: 31.6 }
  workers.workers[8].quota.windows.five_hour = { percentUsed: 6 }
  const at = await page(made(noneNamed, { workers: { result: workers } }))
  assert.deepEqual(shownAccount(at, 'claude-code/1'), [
    'Claude 1 claude-code/1 Quota left',
    ['Weekly limit Resets 02:00, 18 Jan 38% used', '38'],
    ['5-hour limit Resets 11:00 9% used', '9'],
    ['Opus week 32% used', '32'],
  ])
  // The bars of a dialog have their widths too, beside those of the page.
  assert.deepEqual(at.placed('i[data-w]').slice(-3), [{ width: '38%' }, { width: '9%' }, { width: '32%' }])
  assert.deepEqual(shownAccount(at, 'codex/1'), ['Codex 1 codex/1 Kept in reserve until 00:00, 16 Jan', ['Weekly limit Resets 02:00, 18 Jan 92% used', '92']])
  assert.match(at.press({ acc: 'codex/1' }), /<p class="bad">Kept in reserve/)
  assert.deepEqual(shownAccount(at, 'codex/2'), ['Codex 2 codex/2 Out of quota until 00:00, 16 Jan', ['Weekly limit Resets 02:00, 18 Jan 100% used', '100']])
  // The numbers of an Account whose quota is not known say when they were read.
  assert.deepEqual(shownAccount(at, 'muse-website/1'), [
    'muse-website/1 Quota read at 09:00',
    ['Weekly limit Resets 02:00, 18 Jan, read at 09:00 5% used', '5'],
    ['5-hour limit Read at 09:00 6% used', '6'],
  ])
  // Its only window has reset, so it did give a number.
  assert.deepEqual(shownAccount(at, 'muse-website/2'), ['muse-website/2 Quota left Reset since the last reading'])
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
  at.press({ mode: 'table' })
  for (const [hash, other] of [
    ['', /Codex 1/],
    ['#tasks', /codex\/1/],
  ] as const) {
    assert.match(text(at(hash)), /Night work/, hash)
    assert.match(text(at(hash)), other, hash)
    assert.doesNotMatch(text(at(hash)), /claude-code\/1|example\.com/, hash)
  }
  at.turn(true)
  assert.match(text(at.press({ run: SECOND })), /Waiting for an Account: Night work runs 2 of 2 Attempts/)
  assert.match(
    text(at.press({ acc: 'claude-code/1' })),
    /^Night work claude-code\/1, night@example\.com Quota left Usage limits .* Running The export .* Night work codex\/1 Read at 09:00\.$/,
  )
  assert.match(text(at.press({ acc: 'codex/1' })), /^Codex 1 codex\/1, day@example\.com Out of quota/)
})

test('a label, email or reset name is shown as text, and a ref or a Project named constructor or __proto__ changes nothing', async () => {
  const bad = '<img src=x onerror="a()">'
  const soon = '2026-01-15T10:00:00.000Z'
  const shown: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }]]
  const at = await page(made(undefined, { shown, ...names({ 'claude-code/1': { label: bad, email: bad, resets: [{ name: bad, until: soon }] } }) }))
  at.turn(false)
  at.press({ mode: 'table' })
  // Home shows the label in its quota, and Tasks in the filter.
  for (const html of [at(), at('#tasks'), at.press({ acc: 'claude-code/1' })]) {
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
  assert.match(worker.press({ run: RUNNING }), /<span class="tag">constructor<\/span>/)
  worker.turn(false)
  worker.press({ mode: 'table' })
  assert.match(worker('#tasks'), /<span class="tag"><span class="word">constructor<\/span><\/span>/)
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

test('a limit reset stands in the dialog of its Account until it expires, and in its row of Home or the list of the website Accounts only within 48 hours of that, with the year of a date in another one', async () => {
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
  // Below the name, so that a row without one stays one line.
  assert.match(quotaRows(home).get('claude-code/1')!.html, /^<span class="nm">Night work<br><span class="d">reset expires Sat 09:00<\/span><\/span>/)
  assert.equal(occurrences('reset expires', text(home)), 1)
  assert.match(quotaRows(home).get('codex/1')!.html, /^<span class="nm">Codex 1<\/span>/)
  // That of a website Account stands in the list of those, which its row opens.
  const web = await page(
    made((answer) => quiet(answer), {
      workers: { result: { workers: [account('kimi-website/1', 'headroom'), account('kimi-website/2', 'headroom')] } as any },
      ...names({
        'kimi-website/1': { resets: [{ until: '2026-01-17T09:00:00.000Z' }] },
        'kimi-website/2': { resets: [{ until: '2026-01-17T09:00:00.001Z' }] },
      }),
    }),
  )
  assert.match(text(web.press({ others: '1' })), /^2 website accounts Kimi kimi-website\/1 reset expires Sat 09:00 kimi-website\/2$/)
  // A reset is nothing that waits for the operator.
  assert.match(text(home), /^All quiet /)
  for (const shown of [all, text(home)]) assert.doesNotMatch(shown, /Gone|Nobody|Unknown Account/)
})

test('System says in one line that the names could not be read, and why; Home has refs', async () => {
  const at = await page(made(undefined, { names: { failed: 'it is not JSON' } }))
  assert.match(text(systemOf(at)), /The names could not be read: it is not JSON\./)
  assert.match(text(at()), /Claude 1/)
  assert.doesNotMatch(text(at()), /names could not/)
  // Home may then call an Account by a name that is not its own, so that not all is well.
  const calm = await page(
    made(
      (answer) => {
        quiet(answer)
        answer.ended.submitted = answer.ended.schedules = { succeeded: 1, failed: 0, notPublished: 0 }
        answer.ended.failures.items = answer.ended.latest.items = answer.todo.items = []
      },
      { ...noAccounts, host: { result: { ...hostStatus(), schedules: [] } }, works: { result: { works: [] } }, names: { failed: 'it is not JSON' } },
    ),
  )
  assert.deepEqual(looks(calm()), ['Not read 1 #unread'])
})

const headings = (html: string) => [...html.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/g)].map(([, level, name]) => `${level} ${text(name!)}`)

/** No heading is more than one level under the one before it. */
const noSkip = (html: string, where: string) =>
  headings(html).reduce((above, one) => {
    assert.ok(Number(one[0]) <= above + 1, `${where}: ${headings(html).join(' | ')}`)
    return Number(one[0])
  }, 0)

test('each page and dialog has its headings by level, and what the style lays out in columns is marked so', async () => {
  const at = await page(made(undefined, { workers: { result: accounts() } }))
  assert.deepEqual(headings(at()), ['1 3 things for you', '2 For you', '2 Running', '2 To check', '2 Quota used', '2 System'])
  for (const hash of ['', '#tasks', '#research']) noSkip(at(hash), hash)
  noSkip(systemOf(at), 'System')
  for (const press of [{ acc: 'claude-code/1' }, { others: '1' }] as Record<string, string>[]) noSkip(`<h1>Home</h1>${at.press(press)}`, JSON.stringify(press))
  at.turn(false)
  noSkip(at('#tasks'), 'the list with a task beside it')
  at.press({ mode: 'table' })
  assert.match(at('#tasks'), /<tr><td><span class="text">[\s\S]*?<td><span class="text">/)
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
  assert.match(text(cut()), / Running 3 running Works not shown\. /)
  assert.doesNotMatch(text(cut()), /Nothing runs/)
  // Also beside the Works it does show.
  const some = await page(
    made((answer) => {
      answer.running.omitted = 3
    }),
  )
  assert.match(text(some()), / Running The export command writes CSV 19 min 3 running Works not shown\. /)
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
  const dialog = at.press({ run: RUNNING })
  assert.match(text(dialog), /^The export command writes CSV shop, w-0{15}1 At the Check Steps /)
  assert.doesNotMatch(text(dialog), /Waiting for/)
  // Nor whether the Host runs it now.
  assert.doesNotMatch(dialog, /class="tag">Host/)
  const tagged = async (step: string) =>
    /class="tag">Host/.test(
      (await page(made(undefined, { shown: [[RUNNING, { result: workShow(RUNNING, [[step, 'running', []]]) }]] }))).press({ run: RUNNING }),
    )
  assert.deepEqual([await tagged('check'), await tagged('check-1'), await tagged('review-1')], [true, true, false])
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
  assert.match(text(home), /^1 thing for you For you Sign in Gemini 2 6 h ago Running .* Quota used The quota is not known\. System says why\. System /)
  assert.match(
    text(at.press({ acc: 'gemini-website/2' })),
    /^Gemini 2 gemini-website\/2 Signed out, seen 6 h ago The Accounts are not known\. System says why\. Running/,
  )
  // Of one that only `status` names, the others being known, and without a time.
  const only = await page(
    made((answer) => {
      quiet(answer)
      answer.operator.signedOut.items = [{ account: 'codex/9' }]
    }, noAccounts),
  )
  assert.match(text(only()), / Sign in Codex 9 Running /)
  assert.match(text(only.press({ acc: 'codex/9' })), /^Codex 9 codex\/9 Signed out Running /)
})

test('the dialog of an Account has its label to save only where the page may write; a refusal keeps what was typed', async () => {
  assert.doesNotMatch((await page(made())).press({ acc: 'codex/1' }), /<input|data-save/)

  const sent: object[] = []
  const modes: unknown[] = []
  const answers = [
    { status: 422, body: { refused: 'label is over 40 characters' } },
    { status: 200, body: { label: 'Day <work>' } },
    { status: 200, body: {} },
  ]
  const gate: { held?: Promise<never> } = {}
  const shown = { ...made(undefined, names({ 'codex/1': { label: 'Night "work"' } })), write: 'made-up' }
  const at = await page(shown, { gate, label: async (body, options) => (sent.push(body), modes.push((options as { mode?: string }).mode), answers.shift()!) })
  // No later read is answered: what the page shows of a save does not wait for one.
  gate.held = new Promise<never>(() => {})
  const dialog = at.press({ acc: 'codex/1' })
  assert.match(dialog, /<label for="label">Label<\/label> ?<input id="label"[^>]* value="Night &#34;work&#34;"/)
  assert.match(dialog, /<button data-save="codex\/1">Save<\/button>/)

  const typed = Object.assign(at.byId('label'), { value: 'x'.repeat(41) })
  at.byId('dlg').innerHTML += 'as typed'
  at.press({ save: 'codex/1' })
  await at.settle()
  assert.equal(at.byId('said').textContent, 'Not saved: label is over 40 characters.')
  assert.match(at.byId('dlg').innerHTML, /as typed$/)
  assert.equal(typed.value, 'x'.repeat(41))
  assert.deepEqual(sent, [{ token: 'made-up', ref: 'codex/1', label: 'x'.repeat(41) }])

  // In another mode than the default the browser may send no Origin.
  assert.deepEqual(modes, [undefined])

  // Enter saves too, but not the Enter that ends what an input method composes.
  typed.value = 'Day <work>'
  at.emit('keydown', { id: 'label', dataset: { ref: 'codex/1' } }, { key: 'Enter', isComposing: true })
  await at.settle()
  assert.equal(sent.length, 1)
  at.emit('keydown', { id: 'label', dataset: { ref: 'codex/1' } }, { key: 'Enter' })
  await at.settle()
  assert.deepEqual([at.byId('dh').textContent, at.byId('who').textContent, at.byId('said').textContent], ['Day <work>', 'codex/1', ''])
  assert.match(text(at.byId('view').innerHTML), /Day <work> – , back Fri 02:00/)

  typed.value = ''
  at.press({ save: 'codex/1' })
  await at.settle()
  assert.deepEqual([at.byId('dh').textContent, at.byId('who').hidden], ['Codex 1', false])
  assert.doesNotMatch(text(at.byId('view').innerHTML), /Day <work>/)
})

test('what stands below the field for the label, an outcome or the state, has the room of other lines', async () => {
  const at = await page({ ...made(noneNamed, { workers: { result: accounts() } }), write: 'made-up' })
  assert.match(at.press({ acc: 'codex/2' }), /<p id="said" class="bad" role="alert"><\/p><\/div><p class="(?:d|bad)">/)
  const [, room] = /margin-top:(\d+px)/.exec(declared('.gap'))!
  for (const line of ['#fld:not(:empty)+p', '#said:not(:empty)']) assert.equal(declared(line), `margin-top:${room}`, line)
})

test('with a save under way, what is typed next stays and a second save is held off, which is sent when it is pressed after the answer', async () => {
  const refusal = { status: 422, body: { refused: 'label is over 40 characters' } }
  for (const second of [refusal, { status: 200, body: { label: 'Second' } }]) {
    const sent: string[] = []
    const answers: ((answer: { status: number; body: object }) => void)[] = []
    const shown = { ...made(undefined, names({ 'codex/1': { label: 'Old' } })), write: 'made-up' }
    const at = await page(shown, { label: ({ label }) => (sent.push(label), new Promise((resolve) => answers.push(resolve))) })
    const answer = async (one: { status: number; body: object }) => {
      const { label } = one.body as { label?: string }
      if (label) shown.labels = { 'codex/1': label }
      answers.shift()!(one)
      await at.settle()
    }
    at.press({ acc: 'codex/1' })
    at.byId('dlg').innerHTML += 'as typed'
    const field = Object.assign(at.byId('label'), { id: 'label' })
    const type = (value: string) => {
      field.value = value
      at.emit('input', field)
    }
    const save = async () => {
      at.press({ save: 'codex/1' })
      await at.settle()
    }

    type('First')
    await save()
    type('Second')
    await save()
    type('Third')
    assert.deepEqual(sent, ['First'])
    await answer({ status: 200, body: { label: 'First' } })
    assert.deepEqual([sent, at.byId('said').textContent], [['First'], ''])
    assert.deepEqual([field.value, at.byId('dh').textContent, at.byId('dlg').innerHTML.slice(-8)], ['Third', 'First', 'as typed'])
    type('Second')
    await save()
    type('Third')
    assert.deepEqual(sent, ['First', 'Second'])
    await answer(second)
    assert.equal(field.value, 'Third')
    assert.deepEqual(
      [at.byId('dh').textContent, at.byId('said').textContent],
      second === refusal ? ['First', 'Not saved: label is over 40 characters.'] : ['Second', ''],
    )

    // A later success takes back a refusal, also with more typed since.
    at.byId('said').textContent = 'Not saved: before.'
    await save()
    type('Typed on')
    await answer({ status: 200, body: { label: 'Third' } })
    assert.deepEqual([field.value, at.byId('said').textContent], ['Typed on', ''])

    // A dialog that was opened again while a save is under way gets the label that was saved.
    type('Fourth')
    await save()
    at.press({ close: '1' })
    at.press({ acc: 'codex/1' })
    Object.assign(field, { value: 'as drawn', dataset: {} })
    await answer({ status: 200, body: { label: 'Fourth' } })
    assert.deepEqual([field.value, at.byId('dh').textContent], ['Fourth', 'Fourth'])
  }
})

test('after a save, a read asked before it changes nothing; after a restart of the page, the next save has the new token', async () => {
  const shown = { ...made(undefined, names({ 'codex/1': { label: 'Old' } })), write: 'first', tag: 'abc' }
  const sent: string[] = []
  const gate: { held?: Promise<unknown> } = {}
  const at = await page(shown, {
    gate,
    label: async ({ token }) => {
      sent.push(token)
      if (token !== shown.write) return { status: 403, body: { refused: 'this page was started again' } }
      shown.labels = { 'codex/1': 'New' }
      return { status: 200, body: { label: 'New' } }
    },
  })
  at.press({ acc: 'codex/1' })
  Object.assign(at.byId('label'), { value: 'New' })
  let answer = () => {}
  gate.held = new Promise<void>((resolve) => (answer = resolve))
  at.press({ now: '1' })
  Object.assign(shown, { write: 'second', tag: 'def' })
  at.press({ save: 'codex/1' })
  await at.settle()
  assert.equal(at.byId('said').textContent, 'Not saved: this page was started again.')
  answer()
  await at.settle()

  gate.held = new Promise<void>((resolve) => (answer = resolve))
  at.press({ now: '1' })
  gate.held = undefined
  at.press({ save: 'codex/1' })
  await at.settle()
  // What the page made of its view is not the view of that tag.
  assert.equal(at.viewed().at(-1), 'view.json')
  answer()
  await at.settle()
  assert.deepEqual(sent, ['first', 'second'])
  assert.match(text(at.byId('view').innerHTML), /New – , back Fri 02:00/)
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
      answer.operator.asked.items = [{ project: mail('project'), text: `- write ${mail('note')}`, omitted: 0 }]
      // System cuts a long text, also inside an address.
      answer.ended.failures.items[0].reason = `${mail('reason')} refused cut@example.c…`
      answer.ended.latest.items[0] = { ...answer.ended.latest.items[0], title: mail('failure'), reason: `${mail('why')}, for "web desk"@example.com` }
      answer.pullRequests.items[0].open.items[0].title = `Keep pkg@1.2.3, actions/checkout@v4, not ${mail('pull')}`
    },
    {
      shown,
      research: { result: research },
      host: { result: schedules },
      ...names({
        'claude-code/1': { label: `Of ${mail('label')}`, email: mail('night'), resets: [{ name: mail('reset'), until: '2026-01-15T10:00:00.000Z' }] },
        // Neither is found by the form of an address: the field and a label that holds one are hidden all the same.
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
      seen.push(systemOf(at))
      at('')
      at.press({ run: RUNNING })
      seen.push(at.chrome(), at.dialog().innerHTML)
      at.dialog().close()
    }
    const presses: Record<string, string>[] = [
      ...waiting(at('')).flatMap(({ wait }) => (wait === undefined ? [] : [{ wait: wait as string }])),
      { others: '1' },
      { acc: 'claude-code/1' },
      { acc: 'codex/1' },
      { acc: 'gemini-website/2' },
      { sch: 'shop-formats' },
      { work: 'w-0000000000000004' },
    ]
    for (const press of presses) seen.push(at.press(press))
    const html = seen.join(' ')
    return `${text(html)} ${(html.match(/(?:value|aria-label)="[^"]*"/g) ?? []).join(' ')}`
  }
  const label = async (body: { label: string }) => ({ status: 200, body: { label: body.label } })
  const open = await page({ ...view, write: 'made-up' }, { storage, label })
  assert.match(systemOf(open), /<button data-hide="1" role="switch" aria-checked="false">Hide emails<\/button>/)
  assert.match(everything(open), /night@example\.com/)
  open.press({ hide: '1' })
  assert.match(systemOf(open), /aria-checked="true">Hide emails/)

  for (const at of [open, await page({ ...view, write: 'made-up' }, { storage, label })]) {
    const all = everything(at)
    assert.doesNotMatch(all, /[\w.]+@example\.com|desk("|&#34;)@|at example\.com|cut@/)
    assert.match(all, /Keep pkg@1\.2\.3, actions\/checkout@v4, not hidden/)
    // The email of an Account, a label that holds one and a title all read "hidden".
    assert.match(text(at.press({ acc: 'claude-code/1' })), /^hidden claude-code\/1, hidden /)
    assert.match(text(at.press({ others: '1' })), /Web gemini-website\/2, hidden /)
    // A label that holds an email has no field: saving it as shown would write "hidden" or nothing.
    assert.doesNotMatch(at.press({ acc: 'claude-code/1' }), /<input|data-save/)
    // A Project is also a key, by which the page finds why its task list is not known.
    assert.match(text(at('#tasks')), /hidden: TODO\.yml is not YAML/)
    assert.match(at.press({ acc: 'gemini-website/2' }), /<input id="label"[^>]* value="Web"/)
  }
  // So has one that was saved with the switch on.
  open.press({ acc: 'gemini-website/2' })
  Object.assign(open.byId('label'), { value: mail('new') })
  open.press({ save: 'gemini-website/2' })
  await open.settle()
  assert.match(open.byId('fld').innerHTML, /The label holds an email/)
  // It can be turned off also while no Account is known.
  const unknown = await page(made(undefined, { workers: { failed: 'no' } }), { storage })
  assert.match(systemOf(unknown), /<button data-hide="1" role="switch" aria-checked="true">/)
  open.press({ hide: '1' })
  assert.match(text(open.press({ acc: 'claude-code/1' })), /night@example\.com/)
  const review = await approving([is({ read: read('ask', { title: `By ${mail('title')}`, reasons: [`ask: ${mail('line')}`] }) })])
  review.at.press({ hide: '1' })
  assert.doesNotMatch(await review.open(), /@example\.com/)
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
/** Tasks in the order of today; each column has its own order, with equal and empty values. */
const unsorted = () =>
  made(
    (answer) => {
      answer.todo.items = [
        {
          project: 'shop',
          list: listed([
            item('Cut', { when: 'before-12-30', state: 'in progress', because: `${RUNNING} runs` }),
            item('Ask', { when: 'before-02-01', state: 'waiting', because: 'zeal' }),
            item('', { id: 'untitled', when: 'later', state: 'to do', because: 'Bees' }),
            item('Dig', { when: '', state: 'done', because: '' }),
            item('Bake', { when: 'now', state: 'in progress', because: `${SECOND} runs` }),
            item('Eat', { when: 'after-02-01', state: 'unknown', because: 'gh is not signed in' }),
          ]),
        },
      ]
    },
    { shown: RUNS },
  )

test('the heading of each column sorts the table by it and turns it round, with empty cells last both ways, and there is a way back to the usual order', async () => {
  const at = await page(unsorted())
  at.turn(false)
  at.press({ mode: 'table' })
  const today = titles(at('#tasks'))
  assert.deepEqual(today, ['Cut', 'Bake', 'Eat', 'Ask', '', 'Dig'])
  assert.doesNotMatch(at('#tasks'), /aria-sort|data-usual/)
  const sorted = (column: string) => {
    at.press({ sort: column })
    const html = at('#tasks')
    const said = [...html.matchAll(/<th( aria-sort="(\w+)")?><button data-sort="(\w+)">(\w+)<\/button>/g)]
    assert.deepEqual(
      said.map(([, , , key]) => key),
      ['task', 'status', 'project', 'why', 'worker', 'due'],
    )
    assert.deepEqual(
      said.flatMap(([, , way, key]) => (way ? [[key, way]] : [])).map(([key]) => key),
      [column],
    )
    return [said.find(([, , way]) => way)![2], titles(html)]
  }
  assert.deepEqual(sorted('task'), ['ascending', ['Ask', 'Bake', 'Cut', 'Dig', 'Eat', '']])
  assert.deepEqual(sorted('task'), ['descending', ['Eat', 'Dig', 'Cut', 'Bake', 'Ask', '']])
  assert.deepEqual(sorted('task'), ['ascending', ['Ask', 'Bake', 'Cut', 'Dig', 'Eat', '']])
  // The order of the states, not of their letters; Cut and Bake keep their order both ways.
  assert.deepEqual(sorted('status'), ['ascending', ['Cut', 'Bake', 'Eat', 'Ask', '', 'Dig']])
  assert.deepEqual(sorted('status'), ['descending', ['Dig', '', 'Ask', 'Eat', 'Cut', 'Bake']])
  // By what is shown: a Work is "a Work", so Cut and Bake are equal.
  assert.deepEqual(sorted('why'), ['ascending', ['Cut', 'Bake', '', 'Eat', 'Ask', 'Dig']])
  assert.deepEqual(sorted('why'), ['descending', ['Ask', 'Eat', '', 'Cut', 'Bake', 'Dig']])
  assert.deepEqual(sorted('worker'), ['ascending', ['Bake', 'Cut', 'Eat', 'Ask', '', 'Dig']])
  assert.deepEqual(sorted('worker'), ['descending', ['Cut', 'Bake', 'Eat', 'Ask', '', 'Dig']])
  // Now, then by the date, then other words. Read on 15 January, 30 December is the one just past.
  assert.deepEqual(sorted('due'), ['ascending', ['Bake', 'Cut', 'Ask', 'Eat', '', 'Dig']])
  assert.deepEqual(sorted('due'), ['descending', ['', 'Eat', 'Ask', 'Cut', 'Bake', 'Dig']])
  assert.match(at('#tasks'), /<button data-usual="1">Usual order<\/button>/)
  at.press({ usual: '1' })
  assert.deepEqual(titles(at('#tasks')), today)
  assert.doesNotMatch(at('#tasks'), /aria-sort|data-usual/)
  // A keyboard stays where it was when the page is drawn again.
  for (const dataset of [{ sort: 'why' }, { clear: '1' }]) {
    const [[key, value]] = Object.entries(dataset) as [[string, string]]
    assert.deepEqual(await at.refresh({ tagName: 'BUTTON', dataset, classList: { contains: () => false } }), [`[data-${key}="${value}"]`])
  }
  // A long label in a filter does not widen the page.
  assert.match(STYLE, /\.bar select\{max-width:100%\}/)
  // On 15 January the 30 December is the one just past, not the one a year ahead, and the 15th is still to come.
  const turn = await page(
    made((answer) => {
      answer.todo.items[0].list.items = [item('Jan', { when: 'before-01-15' }), item('Dec', { when: 'before-12-30' }), item('Now')]
    }),
  )
  turn.turn(false)
  turn.press({ mode: 'table' })
  turn.press({ sort: 'due' })
  assert.deepEqual(titles(turn('#tasks')), ['Now', 'Dec', 'Jan'])
})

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

test('the filters for status, Worker and due work alone and together on the table, are counted, stay after a read, and are cleared by a button that is there only while one is on and gives the focus to a filter', async () => {
  const shown = filtered()
  const at = await page(shown)
  at.turn(false)
  at('#tasks')
  assert.doesNotMatch(at.byId('view').innerHTML, /<select/)
  at.press({ mode: 'table' })
  const set = (id: string, value: string) => at.emit('change', { id, value })
  const options = (id: string) =>
    [...new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(at('#tasks'))![1]!.matchAll(/<option[^>]*>([^<]*)/g)].map(([, name]) => name)
  assert.deepEqual(options('status'), ['All statuses', 'In progress', 'Waiting', 'To do', 'Later'])
  assert.deepEqual(options('worker'), ['All Workers', 'claude-code/1', 'codex/1', 'Nobody'])
  assert.deepEqual(options('when'), ['Any time', 'Now', 'After stable'])
  {
    const mode = 'table'
    const see = (count: number, ...names: string[]) => {
      assert.deepEqual(titles(at('#tasks')).sort(), names.sort(), mode)
      assert.match(text(at('#tasks')), new RegExp(count === 5 ? '5 tasks' : `${count} of 5 tasks shown`), mode)
    }
    see(5, 'Ask', 'Bake', 'Cut', 'Dig', 'Sort')
    set('status', 'progress')
    see(2, 'Bake', 'Cut')
    set('status', 'later')
    see(1, 'Dig')
    set('status', '')
    set('worker', 'codex/1')
    see(1, 'Cut')
    set('worker', '-')
    see(3, 'Ask', 'Dig', 'Sort')
    set('when', 'after-stable')
    see(1, 'Dig')
    set('status', 'progress')
    see(0)
    assert.match(text(at('#tasks')), /No task here\./)
    set('worker', '')
    see(1, 'Bake')
    // After a read of System they hold.
    at.press({ now: '1' })
    await at.settle()
    see(1, 'Bake')
    at.press({ project: 'library' })
    set('when', '')
    see(1, 'Sort')
    at.press({ clear: '1' })
    see(5, 'Ask', 'Bake', 'Cut', 'Dig', 'Sort')
  }
  // With each filter alone.
  const bar = (hash: string) => [/data-clear/.test(at(hash)), /\d+(?: of \d+)? tasks?(?: shown)?/.exec(text(at(hash)))![0]]
  assert.deepEqual(bar('#tasks'), [false, '5 tasks'])
  for (const [id, value, count] of [
    ['status', 'progress', 2],
    ['worker', '-', 3],
    ['when', 'after-stable', 2],
    ['project', 'library', 1],
  ] as const) {
    if (id === 'project') at.press({ project: value })
    else at.emit('change', { id, value })
    assert.deepEqual(bar('#tasks'), [true, `${count} of 5 tasks shown`], id)
    at('#tasks')
    const focused: string[] = []
    at.byId('view').querySelector = (selector: string) => (selector === 'h1' ? null : { focus: () => focused.push(selector) })
    at.press({ clear: '1' })
    assert.deepEqual(focused, ['.bar select'], id)
    assert.deepEqual(bar('#tasks'), [false, '5 tasks'], id)
  }
})

test('a filter whose value is gone at a read falls back to all and does not switch itself on again, and a read that does not know the task lists sets none back', async () => {
  const shown = filtered()
  const at = await page(shown)
  const set = (id: string, value: string) => at.emit('change', { id, value })
  const read = async (next: object) => {
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
    return titles(at('#tasks'))
  }
  at.turn(false)
  at.press({ mode: 'table' })
  at('#tasks')
  set('status', 'waiting')
  await read(
    made((answer) => {
      answer.todo.items = []
      answer.todo.unknown = 'the lists could not be found'
    }),
  )
  assert.deepEqual(await read(filtered()), ['Ask'], 'after a read that did not know the lists')
  set('worker', '-')
  assert.deepEqual(titles(at('#tasks')), ['Ask'])
  assert.deepEqual(
    await read(
      made(
        (answer) => {
          answer.todo.items[0].list.items = [item('Cut', { state: 'in progress', because: `${RUNNING} runs` })]
        },
        { shown: RUNS },
      ),
    ),
    ['Cut'],
    'the status and the Worker are gone',
  )
  assert.match(text(at('#tasks')), / 1 task /)
  assert.doesNotMatch(at('#tasks'), /data-clear/)
  assert.equal((await read(filtered())).length, 5, 'the status and the Worker are there again')
  // In progress has a task also where the only one of it is stalled.
  const stalled = () =>
    made((answer) => {
      answer.todo.items[0].list.items = [item('Stop', { state: 'in progress', because: 'nothing further is linked' }), item('Dig')]
    })
  await read(stalled())
  set('status', 'progress')
  assert.deepEqual(await read(stalled()), ['Stop'])
  assert.match(at('#tasks'), /<option value="progress" selected>In progress<\/option>/)
  at.press({ clear: '1' })
  await read(filtered())
  at.press({ project: 'library' })
  assert.deepEqual(titles(at('#tasks')), ['Sort'])
  assert.deepEqual((await read(filtered('garden'))).sort(), ['Ask', 'Bake', 'Cut', 'Dig', 'Sort'], 'the Project is gone')
})

test('a filtered list and an empty one still say how many tasks status left out', async () => {
  const at = await page(
    made((answer) => {
      answer.todo.items = [{ project: 'shop', list: listed([item('Cut'), item('Ask', { state: 'waiting', when: 'later' })], 4) }]
    }),
  )
  at.turn(false)
  at.press({ mode: 'table' })
  at.emit('change', { id: 'status', value: 'waiting' })
  assert.match(text(at('#tasks')), /1 of 2 tasks shown .*4 more tasks not shown\./)
  at.emit('change', { id: 'when', value: 'now' })
  assert.match(text(at('#tasks')), /0 of 2 tasks shown .*No task here\. 4 more tasks not shown\./)
})

test('a reason written by hand is marked, one from Works or pull requests is not, and an unknown state says it could not be checked; only the pull request the view names is a link in one', async () => {
  const at = await page(
    made((answer) => {
      answer.todo.items[0].list.items = [
        item('Ask', { state: 'waiting', because: 'a word from the operator' }),
        item('Day', { state: 'waiting', because: 'Which?; 2027-01-08 has not begun' }),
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
  assert.match(row('Day'), /2027-01-08 has not begun\./)
  for (const title of ['Day', 'Merged', 'Lost']) assert.doesNotMatch(row(title), /Written by hand/)
  for (const title of ['Ask', 'Old', 'Merged']) assert.doesNotMatch(row(title), /Could not be checked/)
  at.turn(false)
  at.press({ mode: 'table' })
  assert.match(text(at('#tasks')), /Could not be checked: gh is not signed in/)
  // Not item#41, nor a number that was cut.
  assert.equal(at('#tasks').split('<a href="https://example.com/shop/pull/41">').length, 2)
})

test('each usage meter of an Account with a ceiling under 100 has its mark there and says it, also after a label is saved', async () => {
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
    write: 'made-up',
  }
  const at = await page(shown, { label: async () => ((shown.labels = { 'codex/1': 'Day' }), { status: 200, body: { label: 'Day' } }) })
  const [half, none, whole] = [1, 2, 3].map((n) => at.press({ acc: `codex/${n}` })) as [string, string, string]
  assert.equal(half.split('<b data-c="50"></b>').length, 3)
  assert.equal(text(half).split('System stops at 50%').length, 3)
  for (const html of [none, whole]) assert.doesNotMatch(html, /data-c=|System stops/)
  at.press({ acc: 'codex/1' })
  assert.deepEqual(
    at.placed('b[data-c]'),
    Array.from({ length: 2 }, () => ({ left: '50%' })),
  )
  Object.assign(at.byId('label'), { value: 'Day' })
  at.press({ save: 'codex/1' })
  await at.settle()
  assert.match(at.byId('view').innerHTML, /<span class="nm">Day<\/span>/)
  assert.deepEqual(
    at.placed('b[data-c]'),
    Array.from({ length: 2 }, () => ({ left: '50%' })),
    'after a label was saved',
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

test('the Worker filter lists and the Worker column sorts by the labels, and the table breaks a word only under Task and Why; a Status, a word of a Worker and a Due stay whole', async () => {
  const at = await page(
    made(
      (answer) => {
        answer.todo.items[0].list.items = [
          item('Cut', { state: 'in progress', because: `${RUNNING} runs` }),
          item('Bake', { state: 'in progress', because: `${SECOND} runs` }),
        ]
      },
      { shown: RUNS, ...names({ 'codex/1': { label: 'Night-shift <two>' }, 'claude-code/1': { label: 'Zed' } }) },
    ),
  )
  at.turn(false)
  at.press({ mode: 'table' })
  assert.match(
    at('#tasks'),
    /<option value="">All Workers<\/option><option value="codex\/1">Night-shift &#60;two&#62;<\/option><option value="claude-code\/1">Zed</,
  )
  at.press({ sort: 'worker' })
  assert.deepEqual(titles(at('#tasks')), ['Cut', 'Bake'])
  // Each word of a Worker is apart, so a label breaks between words and a ref or a word with "-" or "/" never.
  assert.match(at('#tasks'), /<span class="tag"><span class="word">Night-shift<\/span> <span class="word">&#60;two&#62;<\/span><\/span>/)
  const [wide] = SOURCE.split('@media(max-width:820px)') as [string]
  // A cell that may break anywhere gives its column less than its longest word.
  assert.doesNotMatch(/[}]th,td\{[^}]*\}/.exec(wide)![0], /overflow-wrap|word-break/)
  assert.match(wide, /\.stack td:nth-child\(1\),\.stack td:nth-child\(3\)\{overflow-wrap:anywhere\}/)
  assert.match(wide, /th,\.stack td:nth-child\(2\)\{white-space:nowrap\}/)
  // A word of a Worker takes its whole width, up to one that would push the table off the page.
  assert.match(wide, /\.stack \.word\{display:inline-block;width:max-content;max-width:24em;overflow-wrap:break-word\}/)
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
const ref = (n: number) => `w-${String(n).padStart(16, '0')}`
/** The address a title of the page links to. */
const linkOf = (html: string, title: string) => new RegExp(`<a class="(?:task|card)" title="${title}" href="(#[^"]*\\?task=[^"]*)"[^>]*>`).exec(html)![1]!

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
      names: [...held!.matchAll(/<span class="t">([^<]*)<\/span>/g)].map(([, name]) => plain(name!)),
    }),
  )
/** The rows of the list of Tasks as they are read. */
const taskRows = (html: string) => [...html.matchAll(/<a class="card"[^>]*>([\s\S]*?)<\/a>/g)].map(([, row]) => text(row!))
/** The one row that is marked as chosen. */
const current = (html: string) => [...html.matchAll(/<a class="card"[^>]* aria-current="true"[^>]*>([\s\S]*?)<\/a>/g)].map(([, row]) => text(row!))
/** The steps of a task, each as its line reads, with the state that gives it a colour. */
const lineOfSteps = (html: string) =>
  [...html.matchAll(/<details class="work step( \w+)?" data-note="work [^"]*"(?: open)?><summary>([\s\S]*?)<\/summary>/g)].map(([, state = '', line]) => [
    state.trim(),
    text(line!),
  ])
const oneWork = (n: number, status = 'succeeded', more: object = {}) => ({ id: ref(n), workflow: 'development', status, ...more })
const pullAt = (number: number, state = 'open') => ({ repository: 'example/shop', number, state })

test('Tasks is one list in groups, in their order and with their numbers, those that can wait folded; each shows 8 tasks and a button for the rest, and a fold stays over a read; one stalled or not known stands with a sign behind those that move', async () => {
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
    answer.ended.latest = { items: [change(3)], omitted: 0 }
  }
  const at = await page(lists(items, {}, asks))
  const eight = Array.from({ length: 8 }, (_, n) => `T${n}`)
  for (const phone of [false, true]) {
    at.turn(phone)
    assert.deepEqual(
      grouped(at('#tasks')).map(({ heading, open, names }) => [heading, open, names]),
      [
        ['Waits for you 1', true, ['Merge']],
        ['In progress 3', true, ['Bake', 'Stop', 'Lost']],
        ['Waiting 1', false, ['Ask']],
        ['To do 11', true, eight],
        ['Later 1', false, ['Off']],
        ['Done 1', false, ['End']],
        ['Other published changes 1', false, []],
      ],
    )
  }
  // One that moves is chosen before one that is stalled, also where only the second has a Work.
  at.turn(false)
  assert.deepEqual(current(at('#tasks')), ['Merge PR 41'])
  at.turn(true)
  // The sign stands before the fact of the row, which gives way as a whole where there is no room for both.
  assert.deepEqual(taskRows(at('#tasks')).slice(1, 4), ['Bake', 'Stop Stalled Before 1 Feb', 'Lost Not known PR 7'])
  const signs = [...at('#tasks').matchAll(/<span class="ends"><span class="st (\w+)">([^<]*)<\/span>/g)].map(([, kind, word]) => [kind, word])
  assert.deepEqual(signs, [
    ['failed', 'Stalled'],
    ['unknown', 'Not known'],
  ])
  assert.doesNotMatch(STYLE, /\.st\.unknown/)
  assert.match(declared('.ends'), /display:flex;flex-wrap:wrap;.*max-width:50%;height:1\.35em;overflow:hidden/)
  // What Waiting and Later mean is a line below their heading, so it folds with them; no other place says it.
  const lines = {
    waiting: 'Starts by itself or by you once the thing named is there.',
    later: 'Put aside on purpose, not planned yet.',
  }
  // It is as far from the first row as from the heading: in the wide layout, on a phone and under a finger.
  assert.equal(declared('.g>summary+.d'), 'margin-top:3px;margin:0 0 5px;margin:0 0 5px')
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
  // The table leaves none of them for a press.
  const whole = await page(lists(items, {}, asks))
  whole.turn(false)
  whole.press({ mode: 'table' })
  assert.equal(occurrences('class="task"', whole('#tasks')), items.length)
  // It has the same groups as statuses, with the same signs, and so has its filter.
  const statuses = () => [...whole('#tasks').matchAll(/<tr><td>[\s\S]*?<\/td><td>([\s\S]*?)<\/td>/g)].map(([, status]) => text(status!))
  const all = [
    ...['In progress', 'In progress', 'In progress Stalled', 'In progress Not known', 'Waiting'],
    ...Array.from({ length: 11 }, () => 'To do'),
    ...['Later', 'Done'],
  ]
  assert.deepEqual(statuses(), all)
  whole.press({ sort: 'status' })
  assert.deepEqual(statuses(), all)
  assert.deepEqual(
    [.../<select id="status"[^>]*>([\s\S]*?)<\/select>/.exec(whole('#tasks'))![1]!.matchAll(/<option[^>]*>([^<]*)/g)].map(([, name]) => name),
    ['All statuses', 'In progress', 'Waiting', 'To do', 'Later', 'Done'],
  )
  whole.emit('change', { id: 'status', value: 'progress' })
  whole.press({ now: '1' })
  await whole.settle()
  assert.deepEqual(titles(whole('#tasks')), ['Bake', 'Merge', 'Stop', 'Lost'])
  whole.press({ clear: '1' })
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
    assert.deepEqual(standing(whole.dialog().innerHTML).facts[0], ['State', state], name)
    whole.dialog().close()
  }
  // A group without a task is not there, and what is not shown is still said.
  const few = await page(lists([item('a')], {}, (answer) => (asks(answer), (answer.ended.latest.items = []), (answer.ended.schedules.succeeded = 0))))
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
    gone.turn(false)
    gone.press({ mode: 'table' })
    assert.doesNotMatch(text(gone('#tasks')), / older /)
  }
  // A folded heading is a press like every other: large under a finger.
  assert.ok(STYLE.includes(':is(#view,#dlg) summary{min-height:44px}'))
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
  // Merged by a press of this page, before the lists tell it.
  const view = lists([item('Merge', { state: 'in progress', pulls: [pullAt(41)] })], {}, (answer) => {
    answer.operator.asked.items = [{ project: 'shop', text: `- ${asks}`, omitted: 0 }]
  })
  const pressed = { ...view, began: AT, approve: { repository: 'example/shop', presses: [], closed: [{ number: 41, merged: true, at: AT }] } }
  assert.deepEqual(grouped((await page(pressed))('#tasks')).map(({ heading }) => heading)[0], 'In progress 1')
})

test('the row of a task is its dot, its name and one fact at most: a failed CI, else the step that runs, a last Work that failed, its open pull request, the day it is due', async () => {
  const all = { state: 'in progress', when: 'before-02-01' }
  const items = [
    item('CI', { ...all, works: [oneWork(1, 'running')], pulls: [pullAt(42)] }),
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
      'CI CI failed',
      'Runs Writing the change',
      'Checks At the Check',
      'Begins Running',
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
    ['failed: CI failed', 'runs: Writing the change', 'runs: At the Check', 'runs: Running', 'failed: Failed', 'pull: PR 41', 'due: Before 1 Feb'],
  )
  assert.match(STYLE, /\.st:is\(\.bad,\.failed\)\{color:var\(--clay\)\}\.st\.runs\{color:var\(--blue\)\}/)
  assert.doesNotMatch(STYLE, /\.st\.(pull|due)/)
  // Without the whole list, the reason tells what runs and what failed.
  const older = await page(
    made((answer) => {
      answer.todo.items[0].list.items = [
        item('Cut', { state: 'in progress', because: `${ref(5)}, ${ref(6)} run; the Host holds no Work ${ref(3)}` }),
        item('Ask', { state: 'waiting', because: `its last Work ${ref(8)} failed; a word` }),
        item('Old', { state: 'done', because: `done on 2026-01-02, says the list; its last Work ${ref(8)} failed` }),
      ]
    }),
  )
  assert.deepEqual(taskRows(older('#tasks')), ['Cut Running', 'Ask Failed', 'Old'])
})

/** What an opened task says between its name and its Works: its sentence, if it has one, and its facts by their words. */
const standing = (html: string) => ({
  says: /<p class="d stands">([\s\S]*?)<\/p>/.exec(html)?.slice(1).map(text)[0],
  facts: [...html.matchAll(/<div><dt class="d">([^<]*)<\/dt><dd>([\s\S]*?)<\/dd><\/div>/g)].map(([, word, value]) => [word, text(value!)]),
})

test('an opened task says each of its facts once, and above them what it waits for or why it stands there, but not that its pull request is open or its Work runs', async () => {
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
      facts: [
        ['State', 'In progress'],
        ['Pull request', 'PR 41 open'],
        ['Worker', 'codex/1'],
        ['Due', 'Before 1 Feb'],
        ['ID', 'sell'],
      ],
    })
    for (const once of ['In progress', 'PR 41', 'codex/1', 'Before 1 Feb', 'sell']) assert.equal(occurrences(once, text(html)), 1, once)
    assert.doesNotMatch(text(html), /About this task|is open|Work runs/)
    if (phone) at.dialog().close()
  }
  const of = async (more: object, change?: (answer: any) => void) => {
    const one = await page(lists([item('a', more)], {}, change), { hash: '#tasks?task=shop/a' })
    return standing(one.dialog().innerHTML)
  }
  for (const [more, says] of [
    [{ state: 'waiting', because: 'w-00000000000000aa runs; #7 is open' }, '1 Work runs. #7 is open.'],
    [{ state: 'waiting', because: 'a word', byHand: 'waiting' }, 'A word. Written by hand'],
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
    [{ state: 'in progress', because: '#7 is merged; nothing further is linked', pulls: [pullAt(7, 'merged')] }, 'Nothing further is linked.'],
  ] as const)
    assert.equal((await of(more)).says, says)
  // The day of the last merge stands with the pull requests.
  assert.deepEqual(await of({ state: 'done', because: '#7, #8 are merged, the last on 2026-01-02', pulls: [pullAt(7, 'merged'), pullAt(8, 'merged')] }), {
    says: undefined,
    facts: [
      ['State', 'Done'],
      ['Pull requests', 'PR 7 merged, PR 8 merged, the last on 2026-01-02'],
      ['Due', 'Now'],
      ['ID', 'a'],
    ],
  })
  // One that waits for the operator says its own state too.
  const asks = (answer: any) => {
    answer.operator.asked.items = [{ project: 'shop', text: '- May PR 41 be merged? Recommend: yes.', omitted: 0 }]
  }
  assert.deepEqual((await of({ state: 'in progress', because: '#41 is open', pulls: [pullAt(41)] }, asks)).facts[0], ['State', 'Waits for you, in progress'])
})

test('the only Work of a task is open from the start, and of two none is; what was closed or opened stays so over a read', async () => {
  let work = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]])
  const opens = async (works: object[]) => {
    const shown = lists([item('a', { works })])
    const at = await page(shown, { item: async () => ({ status: 200, body: { works: [work] } }), hash: '#tasks?task=shop/a' })
    await at.settle()
    return { at, shown, open: () => [...at.dialog().innerHTML.matchAll(/<details class="work step"[^>]*?( open)?>/g)].map(([, open]) => !!open) }
  }
  assert.deepEqual((await opens([oneWork(2), oneWork(1)])).open(), [false, false])
  const one = await opens([oneWork(1)])
  assert.deepEqual(one.open(), [true])
  one.at.emit('toggle', { dataset: { note: `work ${ref(1)}` }, open: false })
  one.at.press({ now: '1' })
  await one.at.settle()
  assert.deepEqual(one.open(), [false])
  // What was open from the start stays so, also once a second Work is there.
  const more = await opens([oneWork(1)])
  Object.assign(more.shown, lists([item('a', { works: [oneWork(2), oneWork(1)] })]))
  more.at.press({ now: '1' })
  await more.at.settle()
  assert.deepEqual(more.open(), [true, false])
  // So does a step whose criteria are met by a later try.
  const step = () => / implement" open>/.test(tried.at.dialog().innerHTML)
  const judged = (...statuses: string[]) =>
    shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => (one.steps[0].attempts[0].report = criteria(...statuses)))
  work = judged('unmet')
  const tried = await opens([oneWork(1)])
  assert.equal(step(), true)
  work = judged('met')
  tried.at.turn(false)
  tried.at.press({ older: 'again' })
  await tried.at.settle()
  tried.at.turn(true)
  await tried.at.settle()
  assert.equal(step(), true)
})

test('a task shows its Works as steps from the first to the last, each with its kind, how long it took and when it began, and a press on one opens all that is said of a Work', async () => {
  const works = [
    shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (work) => {
      work.admittedAt = '2026-01-15T05:00:00.000Z'
      work.updatedAt = '2026-01-15T05:40:00.000Z'
      work.publication = { attempts: [], number: 41, url: 'https://example.com/shop/pull/41' }
      Object.assign(work.steps[0].attempts[0], { model: 'claude-opus-5-6', usage: { durationMs: 240_000, costUsd: 2 } })
    }),
    shownWork(2, [['review', 'failed', [['failed', 'claude-code/1']]]], (work) => {
      Object.assign(work, { workflow: { id: 'review', version: 1 }, status: 'failed', reason: '<b>a criterion</b> was not met' })
      work.admittedAt = '2026-01-15T07:00:00.000Z'
      work.updatedAt = '2026-01-15T07:05:00.000Z'
    }),
    shownWork(3, [['repair-1', 'running', [['running', 'codex/1']]]], (work) => {
      Object.assign(work, { status: 'running', admittedAt: '2026-01-15T08:50:00.000Z' })
    }),
  ]
  const items = [
    item('a', {
      title: 'Sell the *stock*: all that is left of it on the shelves',
      state: 'in progress',
      because: `${ref(3)} runs; #41 is open; example/other#9 is open`,
      byHand: 'doing',
      when: 'before-02-01',
      works: [oneWork(3, 'running', { repairs: ref(1) }), oneWork(2, 'failed', { workflow: 'review', reviews: ref(1) }), oneWork(1)],
      pulls: [pullAt(41), pullAt(7, 'merged')],
    }),
  ]
  const at = await page(lists(items), { item: async () => ({ status: 200, body: { works } }) })
  at.go('#tasks')
  for (const phone of [true, false]) {
    at.turn(phone)
    at.go('#tasks?task=shop/a')
    await at.settle()
    const html = () => (phone ? at.dialog().innerHTML : paneOf(at.byId('view').innerHTML))
    assert.match(
      text(html()),
      /^shop Sell the stock: all that is left of it on the shelves example\/other#9 is open\. Written by hand State In progress Pull requests PR 41 open, PR 7 merged Due Before 1 Feb ID a Change 40 min 4 h ago /,
    )
    assert.match(
      html(),
      /<a href="https:\/\/example\.com\/shop\/pull\/41">PR 41<\/a> open, <a href="https:\/\/github\.com\/example\/shop\/pull\/7">PR 7<\/a> merged/,
    )
    assert.deepEqual(lineOfSteps(html()), [
      ['', 'Change 40 min 4 h ago'],
      ['failed', 'Review failed 5 min 2 h ago'],
      ['runs', 'Repair runs 10 min ago'],
    ])
    // Each is closed at first, and holds what the dialog of a Work says.
    const held = html().split('<details class="work step').slice(1)
    assert.ok(held.every((one) => !/^[^>]* open>/.test(one)))
    assert.match(
      text(held[0]!.split('</summary>').slice(1).join(' ')),
      /^Title 1 Writing the change Done 4 min Pull request PR 41 Models, time and cost Succeeded, began 05:00, took 40 min, development w-0{15}1 All steps: 4 min · \$2\.00 .* Writing the change Opus 5\.6 Codex 1 4 min .* \$2\.00 Costs are at API prices, not what is paid\./,
    )
    assert.match(
      text(held[1]!),
      /Title 2 <b>a criterion<\/b> was not met Review Failed Models, time and cost Failed, began 07:00, took 5 min w-0{15}2 All steps: no time was recorded · no cost was recorded .* Review not recorded Claude 1 not recorded/,
    )
    assert.ok(!html().includes('<b>a criterion'))
    assert.match(html(), /<a href="https:\/\/example\.com\/shop\/pull\/41">PR 41<\/a><\/span><\/div><\/li>/)
    assert.match(text(html()), / Read at 09:00, its Works at 09:00\./)
    if (phone) at.dialog().close()
  }
  at.emit('toggle', { dataset: { note: `work ${ref(2)}` }, open: true })
  at.press({ now: '1' })
  await at.settle()
  assert.match(paneOf(at.byId('view').innerHTML), new RegExp(`<details class="work step failed" data-note="work ${ref(2)}" open>`))
  // The ring has the colour of its word, and none else.
  assert.match(
    STYLE,
    /\.step\.failed>summary>\.k\{background:var\(--clay\);border-color:var\(--clay\)\}\.step\.runs>summary>\.k\{background:var\(--blue\);border-color:var\(--blue\)\}/,
  )
})

test('in the wide layout a task stands beside the list: the first in progress that has a Work until one is chosen, which the address names; its Works are read once, and an unknown one is said', async () => {
  const items = [
    item('First'),
    item('Plain', { state: 'in progress' }),
    item('Busy', { state: 'in progress', works: [oneWork(1)] }),
    item('Other', { state: 'in progress', works: [oneWork(2)] }),
  ]
  const shown = lists(items)
  const answer = { item: async (query: URLSearchParams) => ({ status: 200, body: { works: [shownWork(query.get('item') === 'Busy' ? 1 : 2, [])] } }) }
  const at = await page(shown, answer)
  at.turn(false)
  const beside = () => /^\S+ (\S+)/.exec(text(paneOf(at.byId('view').innerHTML)))![1]
  const see = (name: string, asked: string[]) => {
    assert.deepEqual([beside(), current(at.byId('view').innerHTML)], [name, [name]])
    assert.deepEqual(
      at.asked,
      asked.map((one) => `project=shop&item=${one}&from=0`),
    )
    assert.equal(at.dialog().open, false)
  }
  at.go('#tasks')
  await at.settle()
  see('Busy', ['Busy'])
  assert.match(at.byId('view').innerHTML, /<div class="cols two">/)
  // A task that comes before it with a read does not take its place, and nothing is read again.
  Object.assign(shown, lists([item('New', { state: 'in progress', works: [oneWork(3)] }), ...items]))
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
  assert.match(text(paneOf(at.byId('view').innerHTML)), /No Work yet\./)
  at.history.back()
  await at.settle()
  see('Other', ['Busy', 'Other', 'Other'])
  assert.equal(at.location.hash, other)
  // A dialog that is opened and closed over it leaves the address.
  at.press({ work: RUNNING })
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
    made((all) => (all.todo.items = ['shop', 'library'].map((project) => ({ project, list: listed([item(`of-${project}`)]) })))),
  )
  at.press({ now: '1' })
  await at.settle()
  assert.match(text(paneOf(at.byId('view').innerHTML)), /^Task This task is not in the list\.$/)
  at.press({ project: 'library' })
  assert.deepEqual([beside(), at.location.hash], ['Of-library', '#tasks'])
  // After a reload.
  const again = await page(lists(items), { ...answer, hash: other })
  again.turn(false)
  await again.settle()
  assert.match(text(paneOf(again.byId('view').innerHTML)), /^shop Other /)
  const lost = await page(shown, { hash: '#tasks?task=shop/none' })
  lost.turn(false)
  assert.match(text(paneOf(lost.byId('view').innerHTML)), /^Task This task is not in the list\.$/)
  // Without one in progress that has a Work it is the first of the list; without a task there is no column for it.
  const idle = await page(lists([item('Off', { when: 'after-x' }), item('First')]))
  idle.turn(false)
  assert.match(text(paneOf(idle('#tasks'))), /^shop First /)
  const none = await page(lists([]))
  none.turn(false)
  assert.doesNotMatch(none('#tasks'), /lane pane|cols two/)
})

test('beside the list the Works that are not read say so, more of them come on a press, and one that began since can be read without choosing the task again', async () => {
  const many = Array.from({ length: 12 }, (_, n) => oneWork(50 - n))
  const shown = lists([item('a', { works: many })])
  const held: (() => void)[] = []
  let fail = false
  const at = await page(shown, {
    item: async (query) => {
      await new Promise<void>((resolve) => held.push(resolve))
      const from = Number(query.get('from'))
      return fail
        ? { status: 500, body: {} }
        : { status: 200, body: { works: (shown.tasks[0]!.works as any[]).slice(from, from + 10).map(({ id }) => shownWork(Number(id.slice(2)), [])) } }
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
  assert.equal(lineOfSteps(pane()).length, 10)
  assert.match(text(pane()), /Show older Works \(2 more\)/)
  fail = true
  at.press({ older: '1' })
  await come()
  assert.match(text(pane()), /The Works could not be read: the dashboard answered 500\. Read again/)
  fail = false
  at.press({ older: '1' })
  await come()
  assert.equal(lineOfSteps(pane()).length, 12)
  assert.doesNotMatch(text(pane()), /could not be read|Show older/)
  Object.assign(shown, lists([item('a', { works: [oneWork(60), ...many] })]))
  at.press({ now: '1' })
  await at.settle()
  assert.equal(at.asked.length, 3)
  assert.match(text(pane()), /Its steps were not read\. Read again/)
  at.press({ older: 'again' })
  await come()
  assert.equal(at.asked.at(-1), 'project=shop&item=a&from=0')
  assert.doesNotMatch(text(pane()), /were not read/)
})

test('on a phone Tasks has no table, no button for it and no second column, and a press on a task opens the dialog', async () => {
  const at = await page(lists([item('a')]))
  at.turn(false)
  at.go('#tasks')
  assert.match(at.byId('view').innerHTML, /<button id="mode" data-mode="table">Table<\/button>/)
  // The button that turns the page keeps the focus.
  let kept = 0
  Object.assign(at.byId('mode'), { focus: () => kept++ })
  at.focus({ id: 'mode', closest: () => null })
  at.press({ mode: 'table' })
  at.focus(null as never)
  assert.equal(kept, 1)
  assert.match(at.byId('view').innerHTML, /<button id="mode" data-mode="list">List<\/button>/)
  assert.match(at.byId('view').innerHTML, /<table class="stack">/)
  assert.doesNotMatch(at.byId('view').innerHTML, /lane pane/)
  // Over the table a task opens as a dialog too.
  at.go(linkOf(at.byId('view').innerHTML, 'a'))
  assert.equal(at.dialog().open, true)
  at.dialog().close()
  // Each side of the edge, also for a window that had the table.
  at.turn(false, 821)
  assert.match(at.byId('view').innerHTML, /<table/)
  for (const turn of [() => at.turn(false, 820), () => at.turn(true)]) {
    turn()
    const html = at.byId('view').innerHTML
    assert.doesNotMatch(html, /<table|data-mode|<select|lane pane|cols two/)
    assert.equal(grouped(html)[0]!.heading, 'To do 1')
    at.go(linkOf(html, 'a'))
    assert.equal(at.dialog().open, true)
    assert.match(text(at.dialog().innerHTML), /^shop A .*State To do /)
    at.dialog().close()
    assert.equal(at.location.hash, '#tasks')
  }
})

test('"Find a task" holds back the tasks without the words typed, in the list and the table, and keeps the words, the focus and the cursor over a read', async () => {
  const at = await page(
    made((answer) => {
      answer.todo.items = [
        { project: 'shop', list: listed([item('i-1', { title: 'Đặt Bánh mì' }), item('i-2', { title: 'Cut "the" bread', state: 'waiting' })]) },
        { project: 'Bakery', list: listed([item('i-3', { title: 'Sweep' })]) },
      ]
      answer.ended.latest = { items: [change(3)], omitted: 0 }
    }),
  )
  const type = (value: string) => at.emit('input', { id: 'find', value })
  for (const [phone, mode] of [
    [true, 'list'],
    [false, 'list'],
    [false, 'table'],
  ] as const) {
    at.turn(phone)
    at.press({ mode })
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
      // The field itself is not written again under the fingers: only what is found, its count and the button are.
      assert.deepEqual(titles(at.byId('found').innerHTML).sort(), found, `${mode} ${typed}`)
      assert.equal(at.byId('count').textContent, `${found.length} of 3 tasks shown`)
      assert.match(at.byId('unset').innerHTML, /<button data-clear="1">Clear filters<\/button>/)
      assert.deepEqual(titles(at('#tasks')).sort(), found, `${mode} ${typed}`)
    }
    type('cut "the"')
    assert.match(at('#tasks'), /<input id="find" type="search" [^>]*aria-label="Find a task" placeholder="Find a task"[^>]* value="cut &#34;the&#34;">/)
    at.press({ clear: '1' })
    assert.equal(titles(at('#tasks')).length, 3)
    assert.match(at('#tasks'), /<input id="find"[^>]* value="">/)
    // With a Project chosen, only its tasks are looked through.
    at.press({ project: 'shop' })
    type('i-')
    assert.deepEqual(titles(at.byId('found').innerHTML).sort(), ['Cut "the" bread', 'Đặt Bánh mì'], mode)
    at.press({ clear: '1' })
    // A screen reader hears the count when it changes.
    assert.match(at('#tasks'), /<span id="count" class="d" role="status">3 tasks<\/span>/)
    type(' ')
    assert.equal(at.byId('count').textContent, '3 tasks')
    assert.equal(at.byId('unset').innerHTML, '')
  }
  // A group without a match is not there, nor are the published changes, of which none has the words.
  at.press({ mode: 'list' })
  type('bread')
  assert.deepEqual(
    grouped(at.byId('found').innerHTML).map(({ heading }) => heading),
    ['Waiting 1'],
  )
  type('change 3')
  assert.deepEqual(
    grouped(at.byId('found').innerHTML).map(({ heading }) => heading),
    ['Other published changes 1'],
  )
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
  at.press({ mode: 'list' })
  assert.equal(at.byId('view').innerHTML, 'as it stands')
  at.emit('compositionend', field)
  assert.deepEqual(titles(at.byId('view').innerHTML), ['Cut "the" bread'])
  // A view that was held back is drawn also where the field is taken away and never says that its letter is whole.
  at.byId('view').innerHTML = 'as it stands'
  at.emit('compositionstart', field)
  at.press({ mode: 'list' })
  await at.later()
  assert.equal(at.byId('view').innerHTML, 'as it stands')
  at.focus(null as never)
  await at.later()
  assert.deepEqual(titles(at.byId('view').innerHTML), ['Cut "the" bread'])
  // A field that was replaced or left before its letter was whole, also one of a dialog, holds nothing back.
  for (const [left, next] of [
    [field, null],
    [
      { ...field, id: 'label' },
      { ...field, id: 'dh' },
    ],
  ] as const) {
    at.focus(left)
    at.emit('compositionstart', left)
    at.focus(next as never)
    at.byId('view').innerHTML = 'as it stands'
    at.press({ mode: 'list' })
    assert.deepEqual(titles(at.byId('view').innerHTML), ['Cut "the" bread'], left.id)
  }
  // The list has no filter to take the focus after "Clear filters": the field does.
  put.length = 0
  at.press({ clear: '1' })
  assert.deepEqual([put, titles(at.byId('view').innerHTML).length], [['focus'], 3])
})

test('a press on a task in the list of a phone and in the table opens its dialog with state, reason and pull requests, also with HTML in a title and with no Work', async () => {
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
  for (const mode of ['list', 'table']) {
    at.turn(mode === 'list')
    at.press({ mode })
    const link = linkOf(at('#tasks'), '&#60;img src=x&#62; Sell')
    at.go(link)
    assert.equal(at.dialog().open, true, mode)
    const html = at.dialog().innerHTML
    assert.ok(!html.includes('<img'), html)
    assert.match(
      text(html),
      /^shop <img src=x> Sell A word from night@example\.com\. Written by hand State Waiting Pull requests PR 41 open, PR 7 merged, PR 9 state not known: no destination Due Now ID a No Work yet\. Read at 09:00\.$/,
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
    [
      6,
      /^shop A .*State To do Pull requests PR 2 open, PR 5 state not known: no answer 4 merged or closed PR 1 merged PR 3 closed PR 4 merged PR 6 merged Due Now .* No Work yet\. Read at /,
    ],
    [5, /^shop A .*State To do Pull requests PR 1 merged, PR 2 open, PR 3 closed, PR 4 merged, PR 5 state not known: no answer Due Now .* No Work yet\. /],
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
  assert.match(
    text(older.dialog().innerHTML),
    /^shop A #41 is open\. State To do Pull request PR 41 Due Now ID a The Works are not known: the Host gave no whole list of this Project\./,
  )
})

test('a Work folds out its steps with Worker, duration, outcome, criteria, Check verdict and what it published', async () => {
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
  assert.deepEqual(at.asked, ['project=shop&item=a&from=0'])
  const html = at.dialog().innerHTML
  const rows = new Map(
    html
      .split(/(?=<details class="work)/)
      .slice(1)
      .map((row) => [/data-note="work (w-\d+)"/.exec(row)![1]!, row]),
  )
  const see = (n: number) => text(rows.get(ref(n))!.replace(/<\/details>(?![\s\S]*<\/details>)[\s\S]*/, ''))
  // The first stands first, as the list gives them the other way round.
  assert.deepEqual([...rows.keys()], [ref(1), ref(4), ref(3), ref(5), ref(2)])
  assert.match(
    see(1),
    /Change 5 min 1 min ago Title 1 Writing the change 1 of 4 met, 1 left to the Check 4 min Unmet second none Blocked third no network first <b>proof<\/b> Left to the Check fourth ran it alone Check Passed 2 min Pull request PR 41 Models, time and cost Succeeded, began 09:00, took 5 min, development w-0000000000000001 All steps: 6 min · no cost was recorded .* Writing the change gpt-x Night 4 min 1,200 not recorded 30 not recorded Check Host 2 min/,
  )
  assert.ok(!html.includes('<b>proof'))
  assert.match(
    see(2),
    /Review 5 min 1 min ago Title 2 Review Done Pull request comment Models, time and cost Succeeded.* Review not recorded Claude 1 not recorded/,
  )
  assert.match(see(3), /Research 5 min 1 min ago Title 3 Report, lane 1 Done Synthesis Done .*Report, lane 1 not recorded Night not recorded/)
  // Below "Cost" stands that none was recorded, for each try of the three.
  for (const n of [2, 3, 4])
    assert.deepEqual(
      triesOf(rows.get(ref(n))!).map((cells) => cells.at(-1)),
      ['not recorded'],
    )
  assert.match(
    see(4),
    /Repair failed 5 min 1 min ago Title 4 a criterion was not met Writing the change Failed Gave up, ask night@example\.com Models, time and cost Failed.*, development .* Night /,
  )
  assert.match(
    see(5),
    /Change runs 1 min ago Title 5 Waiting for a free Slot Writing the change Running Check Not begun Models, time and cost Running, began 09:00, development w-0000000000000005 .* Writing the change not recorded yet Night/,
  )
  assert.doesNotMatch(see(5), /took|passed|All steps/i)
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

/** The lines of the steps of the Works in a dialog: the name of each, what came of it, its time and why it failed. */
const stepRows = (html: string) =>
  [...html.matchAll(/<li>(?:<details data-note="step [^"]*"(?: open)?><summary>|<div class="line">)([\s\S]*?)<\/(?:summary|div)>/g)]
    .map(([, row]) => [...row!.matchAll(/<(?:b|span)[^>]*>([^<]+)</g)].map(([, line]) => plain(line!)))
    .filter(([name]) => name !== 'Pull request')
/** The table of an opened Work with a row for each try: its cells. */
const triesOf = (html: string) =>
  [...(/<tbody>([\s\S]*?)<\/tbody>/.exec(html)?.[1] ?? '').matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) =>
    [...row!.matchAll(/<td>([\s\S]*?)<\/td>/g)].map(([, cell]) => text(cell!)),
  )
/** The criteria of an opened Work in their order: each line, and whether it is open. */
const criteriaOf = (html: string) =>
  [...html.matchAll(/<details data-note="crit [^"]*"( open)?><summary>([\s\S]*?)<\/summary>/g)].map(([, open, line]) => [text(line!), !!open])
const criteria = (...statuses: string[]) => ({
  status: 'done',
  reason: '',
  criteria: statuses.map((status, n) => ({ id: `c${n + 1}`, status, evidence: `proof ${n + 1} of night@example.com` })),
})

test('an opened Work has a line for each step with what came of it and its time, its pull request, and one fold with its ID, Workflow, models and tokens', async () => {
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
  assert.deepEqual(stepRows(html), [
    ['Writing the change', '5 of 5 met', '4 min'],
    ['Check', 'Passed', '2 min'],
    ['Review', 'Done', '2 min'],
  ])
  // A step with nothing more to say has no fold; the title is that of the task and is not said again.
  assert.deepEqual(
    [...html.matchAll(/data-note="step [^ ]* ([^"]*)"/g)].map(([, id]) => id),
    ['implement'],
  )
  assert.match(text(html), /5 min 1 min ago Writing the change .* 2 min Pull request PR 41 , comment Models, time and cost /)
  const [above, below] = html.split(`<details data-note="figures ${ref(1)}"><summary>Models, time and cost</summary>`) as [string, string]
  assert.doesNotMatch(text(above), /w-0|Opus|Haiku|token|1,200|\$|development|began/i)
  assert.match(
    text(below),
    /^Succeeded, began 09:00, took 5 min, development w-0{15}1 All steps: 8 min · \$2\.50 .* Costs are at API prices, not what is paid\. Read at/,
  )
  assert.deepEqual(triesOf(below), [
    ['Writing the change', 'Opus 5.6', 'Codex 1', '4 min from 08:10', '1,200', '1,100', '30', '$2.00'],
    ['Check', '', 'Host', '2 min', '', '', '', ''],
    ['Review', 'Haiku 5.5', 'Claude 1', '2 min', 'not recorded', 'not recorded', 'not recorded', '$0.50'],
  ])
  assert.equal(occurrences('API prices', html), 1)
})

test('a criterion that is not met stands first and is open, with its step, until a press closes it; the others are closed, and no email stands in one', async () => {
  const work = shownWork(1, [['implement', 'failed', [['failed', 'codex/1']]]], (one) => {
    Object.assign(one.steps[0].attempts[0], { report: criteria('met', 'unmet', 'met'), reason: 'the second is not met' })
  })
  const at = await opensTask(work, 'failed')
  const html = () => at.dialog().innerHTML
  const step = () => new RegExp(`<details data-note="step ${ref(1)} implement"( open)?>`).exec(html())![1] === ' open'
  assert.deepEqual(stepRows(html()), [['Writing the change', '2 of 3 met', 'The second is not met']])
  assert.match(html(), /<span class="st failed">2 of 3 met<\/span>/)
  assert.equal(step(), true)
  assert.deepEqual(criteriaOf(html()), [
    ['Unmet c2', true],
    ['c1', false],
    ['c3', false],
  ])
  assert.match(text(html()), /Unmet c2 proof 2 of night@example\.com c1 /)
  at.emit('toggle', { dataset: { note: `step ${ref(1)} implement` }, open: false })
  at.press({ now: '1' })
  await at.settle()
  assert.equal(step(), false)
  at.press({ hide: '1' })
  at.dialog().close()
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  assert.match(text(html()), /proof 2 of hidden/)
  assert.doesNotMatch(html(), /night@/)
  // What is left to the Check is neither met nor a failure, and criteria that were left out are said.
  const many = async (...statuses: string[]) => {
    const more = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]], (one) => (one.steps[0].attempts[0].report = criteria(...statuses)))
    return (await opensTask(more, 'succeeded')).dialog().innerHTML
  }
  const met = (count: number) => Array<string>(count).fill('met')
  const kept = await many('check', ...met(50))
  assert.deepEqual(stepRows(kept), [['Writing the change', '49 met, 1 left to the Check, 1 not shown']])
  assert.match(kept, /<span class="st">49 met/)
  assert.deepEqual(criteriaOf(kept)[0], ['Left to the Check c1', false])
  // Then those that are shown are not told as all, also where one that was left out is not met; one that is shown is said.
  assert.match(await many(...met(52), 'unmet'), /<span class="st">50 met, 3 not shown<\/span>/)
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
  assert.match(runs, /<span class="st runs">2 tries · Running since 08:14<\/span>/)
})

test('a step says how many tries it took and opens to each with its reason, and the table has a row for each with its model in short, Account, time, tokens and cost below the total, on a phone and in a wide window', async () => {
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
    assert.deepEqual(stepRows(html), [
      ['Writing the change', '2 tries · Done', '6 min'],
      ['Check', 'Passed', '12 min'],
      ['Review', 'Done', '3 min'],
      ['Repair', '2 tries · Done', '2 min, 1 try without a time'],
      ['Check 2', 'Failed', '4 min', 'Exited with 1'],
      ['Report', 'Done', '4 min'],
      ['Quotations', 'Done', '1 min'],
    ])
    // The arrow of a step stands in the line of its name, whose element ends with the name, and only one with more to say has it.
    assert.ok(html.includes('<summary><b>Writing the change</b><span class="st">'), html)
    assert.deepEqual(
      [...html.matchAll(/data-note="step [^ ]* ([^"]*)"/g)].map(([, id]) => id),
      ['implement', 'repair-1'],
    )
    const [above, below] = html.split('Models, time and cost</summary>') as [string, string]
    const opened = above.split('<li><').map(text)
    assert.match(opened[1]!, /Try 1 Failed began 08:10 1 min The Worker could not take it: overloaded Gave up on the shelf Try 2 Done began 08:12 5 min$/)
    assert.match(opened[4]!, /Try 1 Done began 08:33 2 min Try 2 Lost, found at 08:59 began 08:35$/)
    assert.match(text(below), / All steps: 32 min, 1 try without a time · \$3\.20, 1 step and 1 try without a cost Step /)
    assert.equal(occurrences('Costs are at API prices, not what is paid.', html), 1)
    const none = 'not recorded'
    assert.deepEqual(triesOf(below), [
      ['Writing the change, try 1', 'Opus 5.6', 'Claude 3', '1 min from 08:10', none, none, none, '$0.10'],
      ['Writing the change, try 2', 'Opus 5.6', 'Claude 3', '5 min from 08:12', '1,200,000', '1,100,000', '30', '$2.00'],
      ['Check', '', 'Host', '12 min from 08:18', '', '', '', ''],
      ['Review', 'claude-haiku-5-5-20260101', 'Claude 1', '3 min from 08:30', none, none, none, '$0.60'],
      ['Repair, try 1', 'Opus 5.6', 'Claude 3', '2 min from 08:33', none, none, none, '$0.50'],
      ['Repair, try 2', none, 'Claude 3', 'not recorded from 08:35', none, none, none, none],
      ['Check 2', '', 'Host', '4 min from 08:35', '', '', '', ''],
      ['Report', 'auto', 'Web', '4 min from 08:40', none, none, none, none],
      ['Quotations', '', 'Host, citations/quote', '1 min from 08:44', '', '', '', ''],
    ])
    at.dialog().close()
  }
  assert.match(declared('.steps>li>details>summary>b::after'), /^content:'›';/)
  assert.equal(declared('.steps>li>details>summary::after'), 'content:none')
  assert.equal(declared('.steps>li>[open]>summary>b::after'), 'content:none')
  // Another fold in a step, as that of a criterion, keeps its own.
  assert.match(declared('summary::after'), /^content:'›';/)
  assert.equal(declared('.steps summary::after'), '')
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
  assert.deepEqual(stepRows(other.dialog().innerHTML), [
    ['Writing the change', 'Done', '4 min'],
    ['Check', 'Running since 08:14'],
  ])
  assert.match(text(other.dialog().innerHTML), /All steps: 4 min · no cost was recorded/)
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
  assert.deepEqual(stepRows(last.dialog().innerHTML), [
    ['Writing the change', 'Not finished', 'The Worker could not take it: quota'],
    ['Report, lane 1', 'Failed', 'No Worker is left'],
    ['Report, lane 2', 'Not confirmed stopped'],
  ])
  // One without a try whose line says its whole reason has no fold that repeats it, and one whose reason is cut there has the whole in it.
  assert.doesNotMatch(last.dialog().innerHTML, /data-note="step [^ ]* reports-1\.report"/)
  assert.equal(occurrences('No Worker is left', last.dialog().innerHTML), 1)
  const long = `No Worker is left ${'for this shelf '.repeat(8)}today`
  open.steps[1]!.reason = long
  const cut = await opensTask(detail(open, 'Odd'), 'running')
  assert.equal(occurrences(long, cut.dialog().innerHTML), 1)
  // The table names the Account of each try, also of the one that is not confirmed stopped.
  const none = 'not recorded'
  assert.deepEqual(triesOf(last.dialog().innerHTML), [
    ['Writing the change', none, 'Codex 1', none, none, none, none, 'under $0.01'],
    ['Report, lane 2', 'not recorded yet', 'Codex 1', '', '', '', '', ''],
  ])
})

test('a row of a running Work on Home and one of a published change on Tasks open the steps of their Work, and the change keeps its link', async () => {
  const change = {
    id: ref(3),
    title: 'Published `it`',
    workflow: 'development',
    project: 'shop',
    status: 'succeeded',
    endedAt: '2026-01-15T08:00:00.000Z',
    pullRequest: 'https://github.com/example/shop/pull/3',
  }
  const shown = lists([], {}, (answer) => {
    answer.ended.latest = { items: [change], omitted: 0 }
  })
  const at = await page(shown, {
    item: async (query) => ({
      status: 200,
      body: {
        works: [
          {
            ...shownWork(1, [['implement', 'running', [['running', 'codex/1']]]]),
            id: query.get('work'),
            status: query.get('work') === RUNNING ? 'running' : 'succeeded',
          },
        ],
      },
    }),
  })
  const html = at('#tasks')
  assert.deepEqual(
    [...html.matchAll(/<button class="open" data-work="([^"]*)">/g)].map(([, id]) => id),
    [ref(3)],
  )
  assert.deepEqual(
    [...at().matchAll(/ data-run="([^"]*)"/g)].map(([, id]) => id),
    [RUNNING],
  )
  assert.match(html, /<\/button><\/div><a href="https:\/\/github\.com\/example\/shop\/pull\/3">PR 3<\/a>/)
  for (const [id, says] of [
    [RUNNING, /^The export command writes CSV shop, w-0{15}1 Step not known Steps Change runs .* Running, began .*, development /],
    [ref(3), /^Published it shop, w-0{15}3 Steps Change .* Succeeded, began .*, development /],
  ] as const) {
    at.press({ [id === RUNNING ? 'run' : 'work']: id })
    await at.settle()
    assert.equal(at.asked.at(-1), `work=${id}&from=0`)
    assert.match(text(at.dialog().innerHTML), says)
    assert.doesNotMatch(text(at.dialog().innerHTML), /Why/)
    assert.equal(stepRows(at.dialog().innerHTML).length, 1)
    at.dialog().close()
  }
  // One that runs no more and is in no list keeps the steps that were read, and is not said to run.
  at.press({ work: RUNNING })
  await at.settle()
  shown.running = []
  await at.refresh({ dataset: {}, classList: { contains: () => false } })
  const gone = at.dialog().innerHTML
  assert.match(text(gone), /Change no longer listed .* Its steps were read while it ran\. .* No longer listed, began .*, development /)
  assert.equal(stepRows(gone).length, 1)
})

test('a Work that left the list keeps the end that was read of it, and where its steps were not read, "Read again" asks for them and says what came', async () => {
  const shown = lists([])
  const work = (status: string) => ({
    status: 200,
    body: { works: [{ ...shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]]), id: RUNNING, status }] },
  })
  let reply: { status: number; body: object } = work('succeeded')
  const at = await page(shown, { item: async () => reply })
  const { running } = shown
  const says = () => text(at.dialog().innerHTML)
  /** Open the running Work, and read a list without it. */
  const leaves = async () => {
    shown.running = running
    await at.refresh({ dataset: {}, classList: { contains: () => false } })
    at('#tasks')
    at.press({ work: RUNNING })
    await at.settle()
    shown.running = []
    await at.refresh({ dataset: {}, classList: { contains: () => false } })
  }
  for (const [status, word] of [
    ['succeeded', 'Succeeded'],
    ['failed', 'Failed'],
    ['cancelled', 'Cancelled'],
  ] as const) {
    reply = work(status)
    await leaves()
    assert.match(says(), new RegExp(`Steps Change .* ${word}, began .*, development `))
    assert.doesNotMatch(says(), /No longer listed|read while it ran/i)
    at.dialog().close()
  }
  reply = { status: 500, body: {} }
  await leaves()
  assert.match(says(), /No longer listed.* could not be read: the dashboard answered 500\. Read again/)
  const asked = at.asked.length
  reply = { status: 404, body: {} }
  at.press({ older: '1' })
  await at.settle()
  assert.equal(at.asked.length, asked + 1)
  assert.match(says(), /could not be read: the dashboard no longer lists this Work\. Read again/)
  reply = work('succeeded')
  at.press({ older: '1' })
  await at.settle()
  assert.match(says(), /Writing the change .* Succeeded, began /)
  assert.doesNotMatch(says(), /could not be read/)
})

test('a dialog shows 10 Works and asks for older ones on a press, one read at a time, and says when a read failed', async () => {
  const made = Array.from({ length: 45 }, (_, n) => ({ id: ref(100 - n), workflow: 'development', status: 'succeeded' }))
  let fail = false
  const held: (() => void)[] = []
  const at = await page(lists([item('a', { works: made })]), {
    item: async (query) => {
      await new Promise<void>((resolve) => held.push(resolve))
      if (fail) return { status: 200, body: { failed: 'the read took over 60 s' } }
      const from = Number(query.get('from'))
      return { status: 200, body: { works: [{ id: made[from]!.id, failed: 'gone' }] } }
    },
  })
  const rows = () => at.dialog().innerHTML.split('<details class="work').length - 1
  at.go(linkOf(at('#tasks'), 'a'))
  at.press({ older: '1' })
  assert.deepEqual(at.asked, ['project=shop&item=a&from=0'])
  assert.match(text(at.dialog().innerHTML), /Reading the Works/)
  held.shift()!()
  await at.settle()
  assert.equal(rows(), 10)
  assert.match(text(at.dialog().innerHTML), /Show older Works \(35 more\).*Its steps could not be read: gone\./)
  fail = true
  at.press({ older: '1' })
  held.shift()!()
  await at.settle()
  assert.equal(rows(), 20)
  assert.match(text(at.dialog().innerHTML), /The Works could not be read: the read took over 60 s\./)
  assert.match(text(at.dialog().innerHTML), /^shop A .*State To do .*Its steps could not be read: gone/)
  fail = false
  at.press({ older: '1' })
  held.shift()!()
  await at.settle()
  assert.deepEqual(at.asked, ['project=shop&item=a&from=0', 'project=shop&item=a&from=10', 'project=shop&item=a&from=10'])
  assert.equal(rows(), 20)
  assert.doesNotMatch(text(at.dialog().innerHTML), /could not be read: the read/)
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

test('the dialogs of an Account, a Schedule and a task say when what they show was read', async () => {
  const at = await page(scheduled())
  assert.match(text(at.press({ acc: 'codex/1' })), /Read at 09:00\.$/)
  at('#research')
  at.passTo('2026-01-15T09:02:00.000Z')
  // The name of a Schedule stands below a title that is another, and the time of its Questions where it is another.
  assert.match(text(at.press({ sch: 'often' })), /^often Every 15 minutes\. .*Read at 09:00\. Questions/)
  await at.settle()
  assert.equal(at.byId('qread').textContent, 'Read at 09:02.')
  at.passTo(AT)
  at.press({ sch: 'often' })
  await at.settle()
  assert.equal(at.byId('qread').textContent, '')
  const titled = scheduled()
  Object.assign(titled.schedules[0]!, { title: 'Offers of the week' })
  const other = await page(titled)
  other('#research')
  assert.match(text(other.press({ sch: 'often' })), /^Offers of the week often\. Every 15 minutes\. /)
  // The dialog of a task follows the view, and its Works are read once.
  const work = shownWork(1, [['implement', 'running', [['running', 'codex/1']]]])
  const shown = lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'running' }] })])
  // The time is that at which their read began.
  const task = await page(shown, { item: async () => (task.passTo('2026-01-15T09:03:00.000Z'), { status: 200, body: { works: [work] } }) })
  task.passTo('2026-01-15T09:01:00.000Z')
  task.go(linkOf(task('#tasks'), 'a'))
  await task.settle()
  assert.match(text(task.dialog().innerHTML), /Read at 09:00, its Works at 09:01\.$/)
  task.passTo('2026-01-15T09:05:00.000Z')
  shown.at = '2026-01-15T09:04:00.000Z'
  task.press({ now: '1' })
  await task.settle()
  assert.match(text(task.dialog().innerHTML), /Read at 09:04, its Works at 09:01\.$/)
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
  assert.match(text(again.dialog().innerHTML), /^shop Sell .* ID a b /)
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

test('Nobody is a task without a Worker, not one whose Worker is not known', async () => {
  const at = await page(lists([item('unread', { works: [{ id: RUNNING, workflow: 'development', status: 'running' }] }), item('free')]))
  at.turn(false)
  at.press({ mode: 'table' })
  at('#tasks')
  at.emit('change', { id: 'worker', value: '-' })
  assert.deepEqual(titles(at('#tasks')), ['free'])
})

test('a reason says its Works in words where the Host says them, and the dialog of a task whose Works it no longer holds says so, not that it has none yet', async () => {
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
  at.turn(false)
  at.press({ mode: 'table' })
  const all = text(at('#tasks'))
  assert.match(all, /its last Work failed; 1 Work runs; example\/other#278 is open/)
  for (const [title, says] of [
    ['gone', /^shop Gone .*State To do .* ID gone The Host no longer holds the Works this task names\./],
    ['new', /^shop New .*State To do .* ID new No Work yet\./],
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
  words.turn(false)
  words.press({ mode: 'table' })
  assert.match(text(words('#tasks')), /its last Work failed; ask who saw the last Work a Work; a Work, a Work and 2 more run late; a Work, a Work run/)
  assert.match(all, /the last on 2026-01-02; the Host no longer holds a Work it names/)
  assert.match(all, /done on 2026-01-03, says the list; the Host no longer holds 2 Works it names/)
  assert.match(all, /2 Works run; the Host no longer holds a Work it names/)
  assert.match(all, /5 Works run; the Host no longer holds 2 Works it names/)
  // The day of the last merge is the one the Host says, that of UTC, also where the browser is still in the day before.
  process.env.TZ = 'America/Los_Angeles'
  try {
    assert.match(text(at('#tasks')), /#1 is merged, the last on 2026-01-02;/)
  } finally {
    process.env.TZ = 'UTC'
  }
  assert.doesNotMatch(all, /Work a Work|a Work, a|a Work run/)
  // Each form of the Host is a whole part: with words after it, the ID is of the list.
  for (const [because, says] of [
    [`its last Work ${a} failed late`, /its last Work a Work failed late/],
    // Nothing after it.
    [`its last Work ${a} was cancelled`, /its last Work was cancelled/],
    [`the result of its last Work ${a} was not published yet`, /the result of its last Work a Work was not published yet/],
    [`its last Work ${a} failed… or not`, /its last Work a Work failed… or not/],
    [`${c} runs late`, /a Work runs late/],
    [`${c}, ${d} run… by hand`, /a Work, a Work run… by hand/],
    // A list of missing Works that `status` cut inside.
    [`the Host holds no Work ${a}, ${b}, w-00…`, /the Host no longer holds Works it names/],
    [`the Host holds no Work w-0…`, /the Host no longer holds Works it names/],
    [`the Host holds no Work ${a}, ${b} and 1…`, /the Host no longer holds Works it names/],
  ] as const) {
    const one = await page(lists([item('x', { because })]))
    one.turn(false)
    one.press({ mode: 'table' })
    assert.match(text(one('#tasks')), says, because)
  }
})

test('a dialog names the pull request of each Work, calls a review and a repair by their kind, and shows the ID of a Workflow only where it adds', async () => {
  const pr = (n: number, number: number, workflow: string) =>
    shownWork(n, [], (work) => {
      work.workflow = { id: workflow, version: 1 }
      work.publication = { attempts: [], number }
    })
  const works = [
    pr(1, 290, 'development'),
    pr(2, 290, 'review'),
    pr(3, 290, 'development'),
    pr(4, 278, 'review'),
    pr(5, 278, 'development'),
    shownWork(6, [], (work) => {
      work.workflow = { id: 'research', version: 1 }
    }),
  ]
  const rows = [
    { id: ref(2), workflow: 'review', reviews: ref(1) },
    { id: ref(3), workflow: 'development', repairs: ref(1) },
    { id: ref(1), workflow: 'development' },
    { id: ref(4), workflow: 'review', reviews: ref(8) },
    { id: ref(5), workflow: 'development', repairs: ref(8) },
    { id: ref(6), workflow: 'research' },
  ].map((one) => ({ status: 'succeeded', ...one }))
  const at = await page(lists([item('a', { works: rows })]), { item: async () => ({ status: 200, body: { works } }) })
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  const shown = at
    .dialog()
    .innerHTML.split(/(?=<details class="work)/)
    .slice(1)
  assert.deepEqual(
    shown.map((row) => {
      const [, kind] = /<span class="n">([^<]*)</.exec(row)!
      const [, workflow] = /, took \d+ min(?:, (\w+))?</.exec(row)!
      const [, pull] = /<b>Pull request<\/b><span>([^<]*)</.exec(row) ?? []
      return [kind, workflow, pull].filter(Boolean).join(', ')
    }),
    ['Research', 'Repair, development, PR 278', 'Review, PR 278', 'Change, development, PR 290', 'Repair, development, PR 290', 'Review, PR 290'],
  )
  // Each has its duration and its age in its line, its title below that, and in the fold when it began and how long it took.
  assert.deepEqual(
    shown.map((row) => /^\w+ (.*? ago) (Title \d) .*, (began [\d:]+, took \d+ min)/.exec(text(row))?.slice(1)),
    [6, 5, 4, 1, 3, 2].map((n) => ['5 min 1 min ago', `Title ${n}`, 'began 09:00, took 5 min']),
  )
  // An address that is not https is named and not linked, of a pull request of the task and of what a Work published.
  const url = 'javascript:alert(1)'
  const bad = shownWork(1, [], (work) => {
    work.publication = { attempts: [], number: 41, url, comment: url }
  })
  const other = await page(lists([item('a', { works: [rows[2]], pulls: [{ repository: 'example/shop', number: 7, state: 'open', url }] })]), {
    item: async () => ({ status: 200, body: { works: [bad] } }),
  })
  other.go(linkOf(other('#tasks'), 'a'))
  await other.settle()
  const dialog = other.dialog().innerHTML
  assert.match(text(dialog), /^shop A .*State To do Pull request PR 7 open .*Pull request PR 41 ?, comment/)
  assert.ok(!dialog.includes('javascript:'), dialog)
})

/** The rows of Home on what is to check: each is one link, with its name, its number and the part that it opens. */
const looks = (html: string) =>
  [...html.matchAll(/<a class="it" id="look-[^"]*" href="#home\?part=(\w+)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, part, row]) => `${text(row!)} #${part}`)
/** The rows of Home that open this part of System, and what the part says, of what `systemOf` gives. */
const opened = (html: string, id: string) => ({
  rows: [...html.matchAll(new RegExp(`<a class="it" id="[^"]*" href="#home\\?part=${id}"[^>]*>([\\s\\S]*?)</a>`, 'g'))].map(([, row]) => text(row!)),
  part: text(new RegExp(`<section class="in" id="${id}-in">([\\s\\S]*?)</section>`).exec(html)?.[1] ?? 'not there'),
})

test('"To check" has a row for each kind of thing that needs a look, with its number, and is not there when there is none; its rows lead to the part of System that has the whole of it', async () => {
  const well = (answer: any) => {
    quiet(answer)
    answer.ended.submitted = { succeeded: 1, failed: 0, notPublished: 0 }
    answer.ended.schedules = { succeeded: 0, failed: 0, notPublished: 0 }
    answer.ended.failures.items = []
    answer.ended.latest.items = []
    answer.todo.items = []
  }
  const calm: Partial<Answers> = { ...noAccounts, host: { result: { ...hostStatus(), schedules: [] } }, works: { result: { works: [] } } }
  const of = async (change: (answer: any) => void = () => {}, more: Partial<Answers> = {}, view: object = {}) => {
    const at = await page({
      ...made(
        (answer) => {
          well(answer)
          change(answer)
        },
        { ...calm, ...more },
      ),
      ...view,
    })
    return { at, rows: looks(at()), parts: systemOf(at) }
  }

  const fine = await of()
  assert.deepEqual(fine.rows, [])
  assert.doesNotMatch(fine.at(), /To check/)
  assert.match(text(partOf(fine.at, 'failed')), /^Works of 24 hours Since 09:00, 14 Jan: 1 succeeded, 0 failed, 0 not published\. None\. /)

  const stalled = [
    {
      project: 'shop',
      list: listed([
        item('a', { state: 'in progress', because: 'nothing further is linked' }),
        item('b', { state: 'in progress', because: 'nothing further is linked' }),
      ]),
    },
  ]
  const three = (answer: any) => {
    answer.todo.items = stalled
    answer.ended.submitted = { succeeded: 1, failed: 0, notPublished: 1 }
    answer.host.sandbox = { codex: 'off' }
  }
  const some = await of(three)
  assert.deepEqual(some.rows, ['Host problems 1 #host', 'Stalled tasks 2 #stalled', 'Not published 1 #failed'])
  // Its number has the colour of a fault, and there is no dot.
  assert.match(
    some.at(),
    /<a class="it" id="look-stalled" href="#home\?part=stalled"><span class="t">Stalled tasks<\/span> <span class="st bad">2<\/span><\/a>/,
  )
  assert.match(opened(some.parts, 'host').part, /^Ready, release aaaaaaa the sandbox of codex is off/)
  assert.match(opened(some.parts, 'failed').part, /1 result not published\./)
  assert.equal(text(partOf(some.at, 'stalled')), 'Stalled tasks Nobody works on them. A B')
  assert.match(partOf(some.at, 'stalled'), /<a class="it" title="a" id="[^"]*" href="#home\?task=shop\/a">/)

  // What a later success settled needs no look, failed or not published.
  const settled = [
    [3, 8],
    [2, 5],
  ].map(([n, hour]) => ({
    id: ref(n!),
    status: 'succeeded' as const,
    title: 'Sent',
    workflow: 'development',
    project: 'shop',
    admittedAt: `2026-01-15T0${hour}:00:00.000Z`,
  }))
  const unsent = (answer: any) => {
    answer.ended.submitted.notPublished = 1
    answer.ended.latest.items = [latestOf(2, 'Sent', 'not-published')]
  }
  assert.deepEqual((await of(unsent, { works: { result: { works: settled } } })).rows, [])
  assert.deepEqual((await of(unsent, { works: { result: { works: settled.slice(1) } } })).rows, ['Not published 1 #failed'])

  // A Host that is not ready is one row, which has the number of its problems too.
  const down = (answer: any) => {
    answer.host.ready = false
  }
  assert.deepEqual((await of(down)).rows, ['Host not ready #host'])
  assert.match(opened((await of(down)).parts, 'host').part, /^Not ready ?, release aaaaaaa/)
  assert.deepEqual(
    (
      await of((answer) => {
        three(answer)
        down(answer)
      })
    ).rows,
    ['Host not ready 1 #host', ...some.rows.slice(1)],
  )

  // What was not read may hide something.
  const gone = { failed: 'no' }
  assert.deepEqual((await of(undefined, { host: gone })).rows, ['Not read 1 #unread'])
  assert.deepEqual((await of(undefined, { host: { ...gone, missing: true }, research: gone })).rows, ['Not read 2 #unread'])
  // It is not known whether System is well only where nothing else tells that it is not.
  for (const change of [three, down]) assert.match(opened((await of(change, { host: gone })).parts, 'unread').part, /^More may need a look\. Schedules: no/)
  assert.deepEqual((await of(undefined, {}, { error: 'the Host is gone' })).rows, ['Not read 1 #unread'])
  const hidden: [(answer: any) => void, string][] = [
    [
      (answer) => {
        answer.todo.omitted = 2
      },
      'The task lists of 2 more Projects',
    ],
    [
      (answer) => {
        answer.operator.asked.omitted = 1
      },
      'The notes of 1 more Project',
    ],
    [
      (answer) => {
        answer.todo.items = [{ project: 'shop', list: listed([], 3) }]
      },
      '3 tasks of a list that was cut',
    ],
    [
      (answer) => {
        answer.todo.items = [{ project: 'shop', list: listed([item('a', { state: 'unknown', because: 'gh did not answer' })]) }]
      },
      'The state of 1 task',
    ],
    [
      (answer) => {
        answer.ended.submitted.failed = 1
      },
      'What came after some failed Works',
    ],
    [
      (answer) => {
        answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }]
      },
      'Pull requests of example/shop',
    ],
    [
      (answer) => {
        answer.todo.items = [{ project: 'garden', unknown: 'TODO.yml is not YAML' }]
      },
      'Task list of garden',
    ],
  ]
  for (const [change, what] of hidden) {
    const one = await of(change)
    assert.deepEqual(one.rows, ['Not read 1 #unread'], what)
    const part = text(partOf(one.at, 'unread'))
    assert.equal(occurrences(what.toLowerCase(), part.toLowerCase()), 1, `${what}: ${part}`)
  }
  assert.deepEqual((await of(undefined, {}, { settings: { failed: 'The settings could not be read.', entries: [], aside: [] } })).rows, ['Not read 1 #unread'])
  assert.equal(
    text(partOf((await of(hidden.at(-1)![0])).at, 'unread')),
    'Not read It is not known whether System is well. task list of garden: TODO.yml is not YAML',
  )

  // A Work that System lists as failed and that ran when `status` was read, or began after it, or that nothing tells apart.
  const late = (admittedAt: string): Partial<Answers> => ({
    works: { result: { works: [{ id: ref(2), status: 'failed', title: 'Late', workflow: 'development', project: 'shop', admittedAt }] } },
  })
  const ran = await of((answer) => {
    answer.running.items = [{ id: ref(2), workflow: 'development', admittedAt: AT }]
  }, late('2026-01-15T08:00:00.000Z'))
  for (const one of [ran, await of(undefined, late('2026-01-15T09:00:01.000Z'))]) assert.deepEqual(one.rows, ['Failed Works 1 #failed'])
  assert.deepEqual(
    (
      await of((answer) => {
        answer.running.omitted = 1
      }, late('2026-01-15T08:00:00.000Z'))
    ).rows,
    ['Not read 1 #unread'],
  )
})

test('a link to what was not read opens that part from another page, a read keeps it and the focus, and it leaves the address once all was read', async () => {
  const shown = made(undefined, { host: { failed: 'no' } })
  const at = await page(shown)
  for (const width of [820, 1280]) {
    at.turn(false, width)
    const [, to] = /The schedules are not known\. <a href="([^"]*)">System says why\.<\/a>/.exec(at('#research'))!
    at.go(to!)
    assert.equal(at.location.hash, '#home?part=unread')
    const said = () => text(width === 820 ? at.dialog().innerHTML : paneOf(at.byId('view').innerHTML))
    assert.match(said(), /^Not read More may need a look\. Schedules: no/)
    at.press({ now: '1' })
    await at.settle()
    assert.match(said(), /^Not read More may need a look\. Schedules: no/)
  }
  // The focus stays on a row over a read; of a row that a read takes away the heading has it.
  const done: string[] = []
  at.found.set('#look-unread', { focus: () => done.push('kept') })
  await at.refresh({ tagName: 'A', id: 'look-unread' })
  assert.deepEqual(done, ['kept'])
  at.found.clear()
  Object.assign(
    shown,
    made(
      (answer) => {
        quiet(answer)
        answer.todo.items = []
      },
      { ...noAccounts, works: { result: { works: [] } }, lists: [] },
    ),
  )
  Object.assign(shown.failures, { open: 0, left: { failed: 0, notPublished: 0 }, unsure: 0, rows: [] })
  at.focus({ id: 'look-unread', tagName: 'A', closest: () => null })
  at.byId('view').querySelector = (selector: string) => (selector === 'h1' ? { tagName: 'H1', focus: () => done.push('heading') } : null)
  at.press({ now: '1' })
  await at.settle()
  assert.doesNotMatch(at.byId('view').innerHTML, /look-unread/)
  assert.deepEqual([done.at(-1), at.location.hash], ['heading', '#home'])
})

test('each Check reads as it ended and the Verdict stands at its own, a result that was not published says why, and earlier Attempts are counted', async () => {
  const work = shownWork(1, [['check', 'failed', Array.from({ length: 22 }, (_, n): [string, string] => [n < 21 ? 'lost' : 'failed', 'host'])]], (one) => {
    one.check = { verdict: 'fail', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 1, timedOut: false, durationMs: 90_000 }
    one.publication = { attempts: [{ at: AT, outcome: 'failed', reason: 'no network' }] }
  })
  const at = await opensTask(work, 'succeeded')
  const shown = text(at.dialog().innerHTML)
  assert.match(shown, /Check 22 tries · Failed 2 min, 21 tries without a time .* All steps: 2 min, 21 tries without a time/)
  assert.doesNotMatch(shown, /passed/i)
  assert.match(shown, /Not published: no network/)
  assert.match(shown, /2 earlier Attempts not shown\. Try 3 Lost .* Try 22 Failed 2 min /)
  // The last try names the Host in its row of the table.
  assert.deepEqual(triesOf(at.dialog().innerHTML).at(-1)!.slice(0, 4), ['Check, try 22', '', 'Host', '2 min'])
  // A step of a later round counts from 2, though its ID counts the repairs.
  const rounds = shownWork(
    1,
    ['check', 'review', 'repair-1', 'check-1', 'review-1', 'repair-2'].map((id) => [id, 'pending', []]),
  )
  const named = await opensTask(rounds, 'succeeded')
  assert.deepEqual(
    stepRows(named.dialog().innerHTML).map(([name]) => name),
    ['Check', 'Review', 'Repair', 'Check 2', 'Review 2', 'Repair 2'],
  )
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
    return stepRows(at.dialog().innerHTML).map((row) => row.join(' '))
  }
  assert.deepEqual(await lines('pass', 'failed', 'succeeded', 'pending'), ['Check Failed', 'Check 2 Passed 2 min', 'Check 3 Not begun'])
  assert.deepEqual(await lines('pass', 'succeeded', 'running'), ['Check Passed 2 min', 'Check 2 Running'])
  // One that ended without a Verdict leaves that of the Check before it.
  assert.deepEqual(await lines('pass', 'succeeded', 'failed'), ['Check Passed 2 min', 'Check 2 Failed'])
})

test('a view of an older release, without `askedMore` and `settings.workspaces`, draws every page', async () => {
  const {
    askedMore: _,
    settings: { workspaces: __, ...settings },
    ...older
  } = scheduled()
  const at = await page({ ...older, settings })
  for (const width of [800, 1280]) {
    at.turn(false, width)
    assert.deepEqual(
      ['#home', '#tasks', '#research'].map((hash) => headings(at(hash))[0]),
      ['1 2 things for you', '1 Tasks', '1 Research'],
    )
    const parts = systemOf(at)
    for (const id of ['unread', 'pulls', 'host', 'failed']) assert.notEqual(opened(parts, id).part, 'not there', id)
  }
})

test('a text, the Works of a task and those of a failed Work that never come end with a reason after the time of the server, and can be asked for again', async () => {
  const never = () => new Promise<never>(() => {})
  let reply: () => Promise<{ status: number; body: object }> = never
  const work = shownWork(1, [['implement', 'succeeded', []]])
  const shown = lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'succeeded' }] })])
  const at = await page(shown, { item: () => reply(), whole: () => reply() })
  const failed = shown.failures.rows[0]!.id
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
      /Writing the change Done/,
    ],
    [
      () => {
        at.go('#home?part=failed')
        at.press({ work: failed })
      },
      'dlg',
      { older: '1' },
      { works: [{ ...work, id: failed }] },
      /Writing the change Done/,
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
  const work = shownWork(1, [['implement', 'running', [['running', 'codex/1']]]], (one) => {
    one.status = 'running'
    one.waiting = 'a free Slot'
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
  assert.match(
    text(at.dialog().innerHTML),
    /Change runs 1 min ago Title 1 Waiting for a free Slot .* 1 more criterion Models, time and cost Running, .* Read at 09:00, its Works at 09:00\.$/,
  )
  Object.assign(shown, lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'failed' }] })]))
  // Written again, the dialog of the stand-in is at its top and has lost the focus, so the page has to put both back.
  const dlg = at.dialog() as ReturnType<typeof at.dialog> & { scrollTop: number }
  const focused: string[] = []
  const frame = `frame-${work.id}`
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
  at.focus({ tagName: 'SUMMARY', parentElement: { dataset: { note: `work ${work.id}` } }, closest: () => null })
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual([dlg.scrollTop, focused], [240, [`[data-note="work ${work.id}"]>summary`]])
  at.focus({ tagName: 'BUTTON', dataset: { close: '1' }, closest: () => null })
  at.press({ now: '1' })
  await at.settle()
  assert.equal(focused.at(-1), '[data-close="1"]')
  // So has the table of the tries, which scrolls sideways.
  assert.ok(written.includes(`<div class="frame" id="${frame}"`), written)
  dlg.querySelectorAll = () => [table]
  table.scrollLeft = 90
  const { querySelector } = dlg
  dlg.querySelector = (selector: string) => (selector === `#${frame}` ? table : querySelector(selector))
  at.focus({ tagName: 'DIV', id: frame, dataset: {}, closest: () => null })
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual([table.scrollLeft, focused.at(-1)], [90, frame])
  assert.match(text(at.dialog().innerHTML), /Change failed 1 min ago Title 1 .* Failed, began /)
  assert.match(text(at.dialog().innerHTML), /Its steps were read while it ran/)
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

const HEAD = '0123456789ab'.padEnd(40, 'c')
const PULL = 'https://github.com/example/shop/pull/41'

/** A page that may approve in example/shop, whose dashboard answers a press or a question with the next of `replies`. */
async function approving(replies: ({ status?: number; body: object } | 'lost' | Promise<{ status?: number; body: object }>)[], shown: object = made()) {
  const sent: unknown[] = []
  const view = { ...shown, approve: { repository: 'Example/Shop', token: 'made-up' } }
  const at = await page(view, {
    approve: async (url, body) => {
      sent.push(body ?? url)
      const next = await replies.shift()
      if (!next) throw new Error(`nothing more to answer: ${url}`)
      if (next === 'lost') throw new TypeError('no connection')
      return { status: next.status ?? 200, body: next.body }
    },
  })
  const open = async () => {
    at.press({ review: '41' })
    await at.settle()
    return at.byId('appr').innerHTML
  }
  const press = async (dataset: Record<string, string>) => {
    at.press(dataset)
    await at.settle()
    return at.byId('appr').innerHTML
  }
  /** After the time the page waits, what the dialog shows. */
  const next = async () => {
    await at.later()
    return at.byId('appr').innerHTML
  }
  return { at, sent, open, press, next }
}

const read = (answer = 'ask', more: object = {}) => ({
  shown: 'as-read',
  title: 'A <img src=x onerror="a()"> receipt',
  head: HEAD,
  url: PULL,
  answer,
  reasons: ['met: <b>one</b>', 'ask: a test file', 'missing: a review'],
  ...more,
})
const is = (state: object) => ({ body: { number: 41, ...state } })

// The lines of the gate, as `packages/gate/src/index.ts` and `rule.ts` print them.
const DEV = 'c3214f263763bde2a3c645318cee89016f3ebceb'
const TESTED = '7f81e622917dc21e744a17daf44310536fff7e16'
const REVIEWED_BY = 'w-9eea4a1eb5dbe233'
const behind = `missing: the head does not hold the newest dev ${DEV}`
const PUSH_FAILED = `missing: the repair Work ${REVIEWED_BY} succeeded and its push failed; \`system work publish --work ${REVIEWED_BY}\` tries it again`
const MISSING: [string, string][] = [
  [`missing: the check \`check\` did not run on ${HEAD}`, 'Tests have not run yet'],
  ['missing: the check `check` is in_progress', 'Tests are still running'],
  ['missing: the check `docs` ended failure', 'Tests failed'],
  ['missing: the status `ci/other` is pending', 'Tests are still running'],
  ['missing: the status `ci/other` is failure', 'Tests failed'],
  [`missing: the head conflicts with the newest dev, ${DEV}`, 'It conflicts with the newest dev'],
  [`${behind}, and no run of \`check\` that succeeded on it covers the join`, 'No tests have passed with the newest dev'],
  [
    `${behind}, and which dev the run of \`check\` tested cannot be told: its log names ${TESTED}, which is not a commit of dev`,
    'It is not known which dev the tests ran with',
  ],
  ['missing: a conversation is open on packages/a/b.ts', 'A conversation is open'],
  [`missing: the review Work ${REVIEWED_BY} of this head is still running`, 'A review is still running'],
  [`missing: the review Work ${REVIEWED_BY} of an earlier head is still running`, 'A review is still running'],
  [`missing: the review of Work ${REVIEWED_BY} is still running, or a repair after it`, 'Its own review and repairs still go on'],
  ['missing: no review Work that succeeded has read this pull request', 'No finished review yet'],
  [`missing: the review Work ${REVIEWED_BY} read ${TESTED}, and the commits after it are not all clean merges of dev`, 'It changed after its last review'],
  [`missing: the review Work ${REVIEWED_BY} does not end with the fixed line, so what it found is not known`, 'What a review found is not known'],
  [`missing: the review Work ${REVIEWED_BY} names 2 important finding(s)`, 'A review found an important problem'],
  [`missing: the review Attempt ${REVIEWED_BY}.review.1 (an earlier head) names 1 important finding(s)`, 'A review found an important problem'],
  [
    'missing: 250 lines outside tests and documents are more than 200: reviews by two Accounts are needed, and there is claude-code/1',
    'It is large and needs reviews by two Accounts',
  ],
  [
    'missing: reviews of this head by two Accounts are needed, and there is claude-code/1: the change touches the merge rule: packages/gate/src/rule.ts',
    'It needs reviews by two Accounts',
  ],
  [`missing: the repair Work ${REVIEWED_BY} is still running`, 'A repair is still running'],
  [`missing: the repair Work ${REVIEWED_BY} succeeded and has still to push its commit`, 'A repair is done but not yet pushed'],
  [PUSH_FAILED, 'A repair is done, and its push failed'],
  ['missing: a review of this head that names no weakened test is needed: fewer tests are in packages/a/tests/one.test.ts', 'It needs a review of its tests'],
  [
    'missing: a review of this head is needed, whatever the size: the change touches what judges Research or Engineering, or a skill: packages/verification/src/citations.ts',
    'It needs a review, however small it is',
  ],
  [
    `missing: a review of this head by version 8 or later of its Workflow is needed, which says what to count of a line that names a skip; not counted: the review Work ${REVIEWED_BY} is of version 7: a new line names a skip or its guard: packages/a/tests/one.test.ts`,
    'It needs a review by the newer review rules',
  ],
  ['missing: the check `docs` ended startup_failure', 'Tests failed'],
  ['missing: the check `docs` ended cancelled', 'Tests were cancelled'],
  ['missing: the check `check` ended skipped', 'Tests were skipped'],
  ['missing: the check `docs` ended timed_out', 'Tests ran out of time'],
  ['missing: the check `docs` ended neutral', 'Tests ended without a result'],
  ['missing: the check `docs` ended stale', 'Tests ended without a result'],
  ['missing: the check `deploy` ended action_required', 'A check waits for a person'],
  ['missing: the check `deploy` is waiting', 'A check waits for a person'],
]
/** What the dialog shows without opening a fold. */
const unfolded = (html: string) => html.replace(/<details[\s\S]*?<\/details>/g, ' ')
const why = (html: string) => text(/<p id="why">([\s\S]*?)<\/p>/.exec(html)![1]!)
const shownOf = async (answer: string, reasons: string[]) => (await approving([is({ read: read(answer, { title: 'A receipt', reasons }) })])).open()

const occurrences = (words: string, all: string) => all.split(words).length - 1
const WAITING = 'You have nothing to do now.'
const PERHAPS = 'It may wait for you: read the list, then look at the pull request.'
/** The lines that may wait for the operator. */
const YOURS = [
  PUSH_FAILED,
  'missing: a conversation is open on packages/a/b.ts',
  'missing: the check `deploy` ended action_required',
  'missing: the check `deploy` is waiting',
]

test('each cause of a read stands once above the last fold, in the list and in short words, and the sentence says only who acts next', async () => {
  for (const [line, cause] of MISSING) {
    const html = await shownOf('not-yet', [line])
    // The verdict, the sentence, and the list with its one cause.
    assert.match(
      text(unfolded(html)),
      new RegExp(`Cannot be merged yet ${YOURS.includes(line) ? PERHAPS : WAITING} Still waited for ${cause} (Read again)?$`),
      line,
    )
    assert.ok(cause.split(' ').length <= 10 && !/\b(head|join|covers?)\b/i.test(cause), cause)
  }
  const other = [MISSING[10]![0].replace(REVIEWED_BY, 'w-a623a27dc1896a97'), 'missing: the sky is <grey>', 'missing: the sky is <grey>']
  const seen = text(unfolded(await shownOf('not-yet', [...MISSING.map(([line]) => line), ...other])))
  // While tests run, it says no more than that.
  for (const cause of [...MISSING.map(([, cause]) => cause), 'missing: the sky is <grey>'])
    assert.equal(occurrences(cause, seen), cause === 'Tests have not run yet' ? 0 : 1, `${cause}: ${seen}`)
})

test('a check that ran before the newest dev is one short line, no cause to wait for, and the button is there', async () => {
  const aged = `missing: the run of \`check\` tested the join with dev ${TESTED}, which is out of date: since then dev, now ${DEV}, changed pnpm-lock.yaml`
  const line = 'Its check ran before the newest changes of dev\\.'
  for (const [answer, more, said, button] of [
    ['merge', [], `Can be merged Nothing is missing: press Approve and merge to merge it\\. ${line} Approve and merge merges`, true],
    ['ask', ['ask: one'], `Can be merged if you agree Nothing is missing: .* ${line} Yours to decide ask: one Approve and merge merges`, true],
    ['not-yet', [MISSING[0]![0]], `Cannot be merged yet ${WAITING} ${line} Still waited for Tests have not run yet (Read again)?$`, false],
  ] as const) {
    const html = await shownOf(answer, [aged, ...more])
    assert.match(text(unfolded(html)), new RegExp(said))
    assert.equal(html.includes('data-merge'), button, answer)
  }
})

test('the dialog knows each `missing:` line that the source of the gate can print', async (t) => {
  const api = new API()
  t.after(() => api.close())
  using parsed = api.createSourceFileFromFile(join(import.meta.dirname, '../../gate/src/index.ts'))
  const nodes = (from: Node): Node[] => {
    const all = [from]
    from.forEachChild((child) => {
      all.push(...nodes(child))
    })
    return all
  }
  const all = nodes(parsed.sourceFile)
  const declared = (name: string) => all.find((node) => (isVariableDeclaration(node) || isFunctionDeclaration(node)) && node.name?.getText() === name)
  /** The texts an expression can give, with 7 for what only a run knows. */
  const texts = (node: Node): string[] => {
    if (isStringLiteralLikeNode(node) || isNumericLiteral(node)) return [node.text]
    if (isConditionalExpression(node)) return [...texts(node.whenTrue), ...texts(node.whenFalse)]
    if (isTemplateExpression(node))
      return node.templateSpans.reduce(
        (heads, { expression, literal }) => heads.flatMap((head) => texts(expression).map((text) => head + text + literal.text)),
        [node.head.text],
      )
    // What a function of one expression gives.
    const called = isCallExpression(node) ? declared(node.expression.getText()) : undefined
    if (called && isVariableDeclaration(called) && called.initializer && isArrowFunction(called.initializer) && !isBlock(called.initializer.body))
      return texts(called.initializer.body)
    const found = isIdentifier(node) ? declared(node.text) : undefined
    return found && isVariableDeclaration(found) && found.initializer ? texts(found.initializer) : ['7']
  }
  const calls = (form: RegExp) => all.filter(isCallExpression).filter((node) => form.test(node.expression.getText()))
  /** The lines of the first value of `missing`; a value that is no list stands for itself. */
  const first = all
    .filter(isVariableDeclaration)
    .filter((node) => node.name.getText() === 'missing')
    .flatMap(({ initializer }) => (!initializer ? [] : isArrayLiteralExpression(initializer) ? [...initializer.elements] : [initializer]))
  const pushed = [...first, ...calls(/\bmissing\b.*\.push$/).flatMap((node) => [...node.arguments])]
  const literal = (node: Node) => isStringLiteralLikeNode(node) || isTemplateExpression(node)
  // The ways in that hold no text themselves. Another one is to be followed here too.
  assert.deepEqual(
    [...pushed.filter((node) => !literal(node)), ...calls(/^need$/).map((node) => node.arguments[0]!)].map((node) =>
      node
        .getText()
        .replace(/^\.{3}\(/, '...')
        .replace(/\([^]*/, ''),
    ),
    ['...failures', 'join.missing', '...await repairsOf', 'red', 'await open'],
  )
  const given = [
    ...pushed,
    ...all
      .filter(isPropertyAssignment)
      .filter((node) => node.name.getText() === 'missing')
      .map((node) => node.initializer),
    ...['checked', 'open', 'repairsOf'].flatMap((name) => nodes(declared(name)!)),
  ]
  const lines = given
    .filter(literal)
    .flatMap(texts)
    .filter((text) => text.includes(' '))
  // Each line the dialog is tried with is one of these: a 7 stands for what only a run knows.
  const forms = lines.map(
    (line) =>
      new RegExp(
        `^missing: ${line
          .split('7')
          .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('.+')}$`,
      ),
  )
  assert.deepEqual(
    MISSING.map(([line]) => line).filter((line) => !forms.some((form) => form.test(line))),
    [],
    lines.join('\n'),
  )
  for (const line of lines) assert.doesNotMatch(text(unfolded(await shownOf('not-yet', [`missing: ${line}`]))), /missing:/, line)
})

test('the answers read as whether it can be merged, the operator is said to have nothing to do only when each line has a cause that ends without them, and a dialog that waits shows no commit but its own, no Work and no word of the gate', async () => {
  const asks = [
    'ask: the change touches the merge rule: packages/gate/README.md; packages/gate/bin/gate.ts',
    `ask: the review Work ${REVIEWED_BY} names 1 test(s) deleted, skipped, loosened or isolated`,
    `ask: the review Work ${REVIEWED_BY} does not end with the fixed line, so what it found is not known`,
  ]
  for (const [answer, words, sentence] of [
    ['merge', 'Can be merged', 'Nothing is missing: press Approve and merge to merge it.'],
    ['ask', 'Can be merged if you agree', 'Nothing is missing: if you agree to what is yours to decide, press Approve and merge.'],
    ['not-yet', 'Cannot be merged yet', PERHAPS],
  ] as const) {
    const html = await shownOf(answer, answer === 'merge' ? ['met: all'] : answer === 'ask' ? asks : [...MISSING.map(([line]) => line), ...asks])
    assert.ok(html.includes(`<b>${words}</b>`), html)
    assert.equal(why(html), sentence)
    const seen = text(unfolded(html))
    assert.doesNotMatch(seen.replaceAll(HEAD.slice(0, 12), ''), /[0-9a-f]{12}|w-[0-9a-f]|\b(join|gate|head)\b|packages\//i, seen)
  }
  const known = MISSING.map(([line]) => line).filter((line) => !YOURS.includes(line))
  assert.equal(why(await shownOf('not-yet', [...known, 'ask: fewer tests are in packages/a/tests/one.test.ts'])), WAITING)
  for (const line of [...YOURS, 'missing: the sky is <grey>', 'note: of <another> form'])
    assert.equal(why(await shownOf('not-yet', [known[0]!, line])), PERHAPS, line)
  assert.equal(why(await shownOf('not-yet', [])), PERHAPS)
})

test("what is still waited for and what is the operator's to decide stand apart, each only when it has something", async () => {
  const asks = [
    'ask: the change touches the merge rule: packages/gate/README.md; packages/gate/bin/gate.ts; packages/gate/src/rule.ts (a); packages/gate/src/rule.ts (b)',
    'ask: fewer tests are in packages/a/tests/one.test.ts',
    'ask: fewer tests are in packages/a/tests/two.test.ts',
    'ask: a test may be skipped or isolated: packages/a/tests/one.test.ts',
    'ask: a test file is removed: packages/a/tests/three.test.ts',
    'ask: fewer assertions are in packages/a/tests/one.test.ts',
    'ask: pnpm-lock.yaml: adds or changes left@1.0.0',
    'ask: packages/a/package.json changes its scripts, and an install script may run',
    'ask: packages/a/logo.png is binary, so what changed in it cannot be read',
    'ask: the pull request goes into main, not dev',
    `ask: the review Work ${REVIEWED_BY} names what the operator is asked about: dependency`,
    'ask: a new kind of <question>',
  ]
  const html = await shownOf('not-yet', [MISSING[10]![0], 'missing: a new kind of want', ...asks])
  const seen = text(unfolded(html))
  assert.match(
    seen,
    /Still waited for A review is still running missing: a new kind of want Yours to decide Not now: you decide when the rest is there\. The change touches the merge rule \(3 files\) Fewer tests \(2 files\) A test may be skipped or isolated \(1 file\) A test file is removed \(1 file\) Fewer assertions \(1 file\) The lock file pnpm-lock\.yaml adds or changes left@1\.0\.0 Scripts of a package change, and an install script may run \(1 file\) A binary file changed, so what changed in it cannot be read \(1 file\) It goes into main, not dev A review names what you are asked about: a dependency\. Read more in the comment on PR #41 ask: a new kind of <question> /,
  )
  // The paths are there, folded.
  assert.match(html, /<li>packages\/gate\/bin\/gate\.ts<\/li>/)
  const waited = text(unfolded(await shownOf('not-yet', [MISSING[10]![0]])))
  assert.ok(waited.includes('Still waited for') && !waited.includes('Yours to decide'), waited)
  const yours = await shownOf('ask', [asks[0]!])
  assert.ok(!text(yours).includes('Still waited for') && !text(yours).includes('Not now'), yours)
  // Above the button, and without opening anything.
  assert.match(text(unfolded(yours)), /Yours to decide The change touches the merge rule \(3 files\) .*Approve and merge/)
})

test('two lines are one decision only when nothing but the path differs; what the reviews name is said once, in the words of the lines of the gate, with where to read more, and what only an earlier review names where no review of this head does', async () => {
  const given = (kinds: string, work = REVIEWED_BY, how = '') => `ask: the review Work ${work}${how} names what the operator is asked about: ${kinds}`
  const weakened = (count: number, work = REVIEWED_BY, how = '') =>
    `ask: the review Work ${work}${how} names ${count} test(s) deleted, skipped, loosened or isolated`
  const [other, before] = ['w-a623a27dc1896a97', ' (an earlier head)']
  const more = '. Read more in the comment on PR #41'
  const items = async (...asks: string[]) => [...unfolded(await shownOf('ask', asks)).matchAll(/<li>([\s\S]*?)<\/li>/g)].map((one) => text(one[1]!))
  // One on the lock file or the workspace file names that file.
  assert.deepEqual(
    await items(
      'ask: pnpm-lock.yaml: moves left of packages/a from 1.0.0 to 2.0.0',
      'ask: pnpm-lock.yaml: moves left of packages/b from 1.0.0 to 2.0.0',
      'ask: pnpm-lock.yaml: moves left of . from 1.0.0 to 2.0.0',
    ),
    [
      'The lock file pnpm-lock.yaml moves left of packages/a from 1.0.0 to 2.0.0',
      'The lock file pnpm-lock.yaml moves left of packages/b from 1.0.0 to 2.0.0',
      'The lock file pnpm-lock.yaml moves left of the root package from 1.0.0 to 2.0.0',
    ],
  )
  assert.deepEqual(await items('ask: pnpm-workspace.yaml: the catalog adds or changes left', 'ask: pnpm-workspace.yaml: allowBuilds changes'), [
    'The workspace file pnpm-workspace.yaml: the catalog adds or changes left',
    'The workspace file pnpm-workspace.yaml: allowBuilds changes',
  ])
  assert.deepEqual(await items(...Array(2).fill('ask: pnpm-workspace.yaml: allowBuilds changes'), ...Array(2).fill('ask: a new kind of question')), [
    'The workspace file pnpm-workspace.yaml: allowBuilds changes',
    'ask: a new kind of question',
  ])
  assert.deepEqual(await items('ask: pnpm-lock.yaml is added or removed', 'ask: pnpm-workspace.yaml is added or removed'), [
    'The lock file pnpm-lock.yaml is added or removed',
    'The workspace file pnpm-workspace.yaml is added or removed',
  ])
  assert.deepEqual(
    await items(
      'ask: pnpm-lock.yaml cannot be read: not a lock file',
      'ask: packages/a/package.json cannot be read: no JSON',
      'ask: packages/b/package.json cannot be read: no JSON',
      'ask: packages/c/package.json cannot be read: cut',
    ),
    [
      'The lock file pnpm-lock.yaml cannot be read: not a lock file',
      'A package file cannot be read: no JSON (2 files)',
      'A package file cannot be read: cut (1 file)',
    ],
  )
  assert.deepEqual(
    await items(
      ...['pnpm-lock.yaml', 'pnpm-workspace.yaml', 'packages/a/logo.png'].map((path) => `ask: ${path} is binary, so what changed in it cannot be read`),
    ),
    [
      'The lock file pnpm-lock.yaml is binary, so what changed in it cannot be read',
      'The workspace file pnpm-workspace.yaml is binary, so what changed in it cannot be read',
      'A binary file changed, so what changed in it cannot be read (1 file)',
    ],
  )
  // A line of a review that is printed twice is one review.
  assert.deepEqual(await items(...Array(2).fill(`ask: the review Work ${REVIEWED_BY} names 1 test(s) deleted, skipped, loosened or isolated`)), [
    'A review names 1 test deleted, skipped, loosened or isolated. Read more in the comment on PR #41',
  ])
  assert.deepEqual(await items(given('credentials, permissions, merge-rule, check, ci, dependency, <new>')), [
    `A review names what you are asked about: logins or credentials, permissions, the merge rule, the code that runs or contains the Check, CI or what \`pnpm check\` runs, a dependency, <new>${more}`,
  ])
  const lines = [
    given('merge-rule'),
    given('merge-rule, ci', other),
    given('ci, dependency', other, before),
    given('dependency', REVIEWED_BY, before),
    weakened(1),
    weakened(1, other),
    weakened(1, other, before),
    weakened(2, REVIEWED_BY, before),
  ]
  assert.deepEqual(await items(...lines), [
    `A review names what you are asked about: the merge rule, CI or what \`pnpm check\` runs${more}`,
    `An earlier review names what you are asked about: a dependency${more}`,
    `2 reviews name tests deleted, skipped, loosened or isolated${more}`,
    `2 earlier reviews name tests deleted, skipped, loosened or isolated${more}`,
  ])
  // A like number does not say that the tests are the same.
  assert.deepEqual(await items(weakened(1), weakened(1, other, before)), [
    `A review names 1 test deleted, skipped, loosened or isolated${more}`,
    `An earlier review names 1 test deleted, skipped, loosened or isolated${more}`,
  ])
  const without = `ask: the review Work ${REVIEWED_BY} does not end with the fixed line, so what it found is not known`
  assert.deepEqual(await items(without, without.replace(REVIEWED_BY, other)), [`What a review found is not known${more}`])
  const html = await shownOf('ask', lines)
  assert.match(unfolded(html), /Read more in the comment on <a href="https:\/\/github\.com\/example\/shop\/pull\/41">PR #41<\/a><\/li>/)
  // All of them stand in the last fold.
  assert.deepEqual(
    [
      ...html
        .split('The lines as they were given</summary>')[1]!
        .split('</details>')[0]!
        .matchAll(/<li>([\s\S]*?)<\/li>/g),
    ].map((one) => text(one[1]!)),
    lines,
  )
})

test('the lines of the gate stand whole in a fold, which stays open over a new paint', async () => {
  const reasons = [MISSING[8]![0], `ask: the review Work ${REVIEWED_BY} names what the operator is asked about: check`, 'note: of <another> form']
  const state = is({ read: read('not-yet', { reasons }) })
  const { at, open } = await approving([state, state])
  let html = await open()
  const fold = /<details data-note="([^"]*)"><summary>The lines as they were given<\/summary>([\s\S]*?)<\/details>/.exec(html)!
  assert.deepEqual(
    [...fold[2]!.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((one) => text(one[1]!)),
    reasons,
  )
  // A line of a form that has no side is shown outside the fold as well.
  assert.ok(text(unfolded(html)).includes('note: of <another> form'), html)
  at.emit('toggle', { open: true, dataset: { note: fold[1]!.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))) } })
  at.press({ close: '1' })
  html = await open()
  assert.match(html, /<details data-note="[^"]*" open><summary>The lines as they were given/)
})

test('the focus goes back to the fold it was on when the dialog is painted again, and to the heading where that is gone', async () => {
  for (const there of [true, false]) {
    const reasons = ['ask: one']
    const { at, open, next } = await approving([
      is({ read: read('ask', { reasons }), merge: { head: HEAD, url: PULL } }),
      is({ read: read('ask', { reasons }), merge: { head: HEAD, url: PULL, ok: true, merged: true } }),
    ])
    const focused: string[] = []
    await open()
    const box = at.byId('appr')
    const summary = { focus: () => focused.push('fold') }
    Object.assign(box, {
      contains: () => true,
      querySelector: (selector: string) =>
        there && selector === '[data-note="lines 41"]>summary' && box.innerHTML.includes('data-note="lines 41"') ? summary : null,
    })
    Object.assign(at.byId('dh'), { focus: () => focused.push('heading') })
    at.focus({ tagName: 'SUMMARY', parentElement: { dataset: { note: 'lines 41' } }, classList: { contains: () => false } })
    await next()
    assert.deepEqual(focused, [there ? 'fold' : 'heading'])
  }
})

test('after a press the dialog says nothing of the read before it that the end contradicts', async () => {
  const before = { read: read('ask', { title: 'A receipt', reasons: ['ask: fewer tests are in packages/a/tests/one.test.ts'] }) }
  const merge = { head: HEAD, url: PULL }
  const old = /Can be merged|Cannot be merged|Nothing is missing|nothing to do|may wait for you|Fewer tests/
  const cases: [string, object, RegExp][] = [
    ['it runs', merge, /Merging into dev/],
    [
      'refused',
      { ...merge, ok: false, merged: false, reason: 'the gate answers not-yet', answer: 'not-yet', reasons: [MISSING[1]![0]] },
      /Not merged\. the gate answers not-yet Still waited for Tests are still running Read again$/,
    ],
    ['refused without lines', { ...merge, ok: false, merged: false, reason: '`check` on dev is in_progress' }, /Not merged\./],
    ['not known', { ...merge, ok: false, merged: 'unknown', reason: 'cut' }, /The outcome is not known\./],
    ['merged', { ...merge, ok: true, merged: true }, /Merged into dev\./],
  ]
  for (const [name, end, said] of cases) {
    const html = await (await approving([is({ ...before, merge: end })])).open()
    const seen = text(unfolded(html))
    assert.match(seen, said, name)
    assert.doesNotMatch(seen, old, name)
    assert.doesNotMatch(html, /data-merge/, name)
    // One fold of lines: those of the end, or else those before the press, said to be so.
    const folds = [...html.matchAll(/<summary>(The lines[^<]*)<\/summary><ul><li>([^<]*)/g)].map(([, title, line]) => [title, text(line!)])
    assert.deepEqual(
      folds,
      [name === 'refused' ? ['The lines as they were given', MISSING[1]![0]] : ['The lines as they were given before the press', before.read.reasons[0]]],
      name,
    )
  }
  // Whether the press arrived is not known.
  const lost = await approving([is(before), 'lost'])
  await lost.open()
  assert.doesNotMatch(text(unfolded(await lost.press({ merge: HEAD }))), old)
  const again = await approving([
    is({ ...before, merge: { ...merge, ok: false, merged: false, unshown: true, reason: 'new', answer: 'ask', reasons: before.read.reasons } }),
    'lost',
  ])
  assert.match(text(unfolded(await again.open())), /Can be merged if you agree .*Not merged/)
  const pressed = text(unfolded(await again.press({ merge: HEAD })))
  assert.match(pressed, /Whether anything was started is not known/)
  assert.doesNotMatch(pressed, new RegExp(`${old.source}|Not merged`))
  // The dashboard no longer knows of the merge.
  const forgot = await approving([is({ ...before, merge }), is({ ...before })])
  await forgot.open()
  const html = text(await forgot.next())
  assert.match(html, /The outcome is not known/)
  assert.doesNotMatch(html, old)
})

test('a read of a pull request that is merged or closed says so, and nothing of what a merge would need', async () => {
  const commit = 'd'.repeat(40)
  const cases: [object, RegExp][] = [
    [{ merged: true, into: 'dev', commit }, /Merged It is merged into dev, as commit dddddddddddd \./],
    [{ merged: true, into: 'release' }, /Merged It is merged into release, not dev\./],
    [{ merged: false, into: 'dev' }, /Closed It was closed without a merge, so there is nothing to merge\./],
  ]
  for (const [closed, said] of cases) {
    const { open } = await approving([is({ read: { title: 'A receipt', head: HEAD, url: PULL, closed } })])
    const html = await open()
    assert.match(text(html), said)
    assert.doesNotMatch(text(html), /Evidence|Cannot|Can be|missing|waited|decide|Approve/)
    assert.doesNotMatch(html, /data-merge/)
    // The commit and its hash stay on one line, also where a finger makes the link a box.
    if ('commit' in closed) assert.match(html, /as <span class="keep">commit <a [^>]*><code>d{12}<\/code><\/a>\.<\/span>/)
    if ('commit' in closed) assert.ok(html.includes(`<a href="https://github.com/example/shop/commit/${commit}"><code>dddddddddddd</code></a>`), html)
  }
  // A command that knows no `closed` gives the lines of the gate, with what else it finds.
  const { open } = await approving([
    is({
      read: read('not-yet', {
        title: 'A receipt',
        reasons: ['missing: the pull request is closed', MISSING[1]![0], 'missing: of no form', 'ask: fewer tests are in packages/a/tests/one.test.ts'],
      }),
    }),
  ])
  const html = await open()
  assert.match(text(unfolded(html)), /Closed It is no longer open, so there is nothing to merge\. (Read again)?$/)
  assert.doesNotMatch(html, /data-merge/)
  assert.equal(html.match(/<li>/g)!.length, 4)
})

test('after a merge stopped for what was not shown, the dialog shows what the gate gives now, and a press on that merges', async () => {
  const before = read('merge', { reasons: ['met: all'], shown: 'first' })
  const after = read('ask', { reasons: ['ask: a test was removed'], shown: 'second' })
  const stopped = {
    head: HEAD,
    url: PULL,
    ok: false,
    merged: false,
    unshown: true,
    reason: 'the gate now answers ask with what was not shown: ask: a test was removed',
    answer: 'ask',
    reasons: ['ask: a test was removed'],
    ended: '2026-01-15T09:00:00Z',
  }
  const { sent, open, press, next, at } = await approving([
    is({ read: before }),
    is({ read: before, merge: { head: HEAD, url: PULL } }),
    is({ read: after, merge: stopped }),
    is({ read: after, merge: { head: HEAD, url: PULL } }),
  ])
  await open()
  await press({ merge: HEAD })
  assert.deepEqual(sent.at(-1), { token: 'made-up', do: 'merge', number: 41, head: HEAD, shown: 'first' })
  const html = await next()
  assert.match(
    text(html),
    /Can be merged if you agree .*Yours to decide ask: a test was removed .*Approve and merge .*Not merged: what is yours to decide has changed\. Read it above\./,
  )
  // The verdict and the list are those of the refusal, and the list alone has what was not shown.
  assert.equal(occurrences('ask: a test was removed', text(unfolded(html))), 1)
  assert.doesNotMatch(text(unfolded(html)), /Nothing is missing: press/)
  assert.match(html, new RegExp(`<button data-merge="${HEAD}">Approve and merge</button>`))
  await press({ merge: HEAD })
  assert.deepEqual(sent.at(-1), { token: 'made-up', do: 'merge', number: 41, head: HEAD, shown: 'second' })
  assert.match(text(at.byId('appr').innerHTML), /Merging into dev/)
  // Once the read is over 30 minutes old it is not given, and the reasons stand with the end of the merge.
  const later = await approving([is({ merge: stopped })])
  assert.match(text(await later.open()), /Not merged: what is yours to decide has changed\. Yours to decide ask: a test was removed The lines/)
})

test('Review stands on each open pull request of the repository, on System and in the dialog of a question that links one', async () => {
  const shown = made((answer) => {
    answer.pullRequests.items.push({
      repository: 'example/other',
      open: { items: [{ number: 7, title: 'Other', url: 'https://github.com/example/other/pull/7', draft: false, checks: 'passed' }], omitted: 0 },
    })
    answer.operator.asked.items = [
      {
        project: 'Shop',
        text: 'Look:\n- merge example/shop#41?\n- and https://example.com/shop/pull/41.\n- not example/other#7, #41, item#41, https://example.com/shop/pull/410 or example/shop#99',
        omitted: 0,
      },
    ]
  })
  const { at } = await approving([], shown)
  const buttons = (html: string) => html.match(/<button[^>]*data-review="\d+"/g) ?? []
  assert.equal(buttons(systemOf(at)).length, 1)
  assert.match(systemOf(at), /data-review="41" aria-label="Review PR 41">Review<\/button>/)
  assert.deepEqual(
    sheets(at).map((html) => buttons(html).length),
    [1, 1, 0],
  )
  assert.match(sheets(at)[0]!, /<button class="main" id="review-q-41" data-review="41" aria-label="Review PR 41">Review PR 41<\/button>/)
  for (const hash of ['', '#tasks', '#research']) assert.deepEqual(buttons(at(hash)), [], hash)
  const none = await page(shown)
  for (const html of [systemOf(none), ...sheets(none)]) assert.deepEqual(buttons(html), [])
})

test('the dialog shows what the read says as text, the missing first, and has the button only for merge and ask', async () => {
  for (const [answer, words, button] of [
    ['merge', 'Can be merged', true],
    ['ask', 'Can be merged if you agree', true],
    ['not-yet', 'Cannot be merged yet', false],
  ] as const) {
    const { at, sent, open, next } = await approving([is({}), is({ reading: true }), is({ read: read(answer) })])
    at.go('#home?part=pulls')
    assert.match(text(await open()), /Reading the pull request/)
    const html = await next()
    assert.deepEqual(sent, ['approve?number=41', { token: 'made-up', do: 'read', number: 41 }, 'approve?number=41'])
    assert.ok(!html.includes('<img') && !html.includes('<b>one'), html)
    assert.match(text(html), new RegExp(`A <img src=x onerror="a\\(\\)"> receipt PR #41 , commit 0123456789ab ${words} `))
    assert.match(html, /<a href="https:\/\/github\.com\/example\/shop\/pull\/41">PR #41<\/a>/)
    assert.match(html, new RegExp(`<a href="https://github\\.com/example/shop/commit/${HEAD}"><code>0123456789ab</code></a>`))
    assert.match(
      text(html),
      /Still waited for missing: a review Yours to decide .*ask: a test file .*The lines as they were given met: <b>one<\/b> ask: a test file missing: a review/,
    )
    assert.equal(html.includes(`<button data-merge="${HEAD}">Approve and merge</button>`), button, answer)
    assert.equal(/merges this commit into dev/.test(text(html)), button, answer)
    // The read has ended: nothing more is asked of it.
    await at.later()
    assert.equal(sent.length, 3)
  }
})

test('the dialog of a pull request shows where it is, asks on while it goes, and stops asking when it is closed', async () => {
  const merge = { head: HEAD, url: PULL }
  // A second opening shows the merge that is under way, and starts nothing.
  const { at, sent, open, press, next } = await approving([
    is({ read: read() }),
    is({ read: read(), merge: { ...merge, waits: 7 } }),
    is({ read: read(), merge: { ...merge, waits: 'dev', reason: '`check` on dev ended failure' } }),
    'lost',
    is({ merge: { ...merge, ok: true, merged: true } }),
  ])
  assert.match(await open(), /data-merge/)
  assert.equal(sent.length, 1)
  let html = await press({ merge: HEAD })
  assert.deepEqual(sent.at(-1), { token: 'made-up', do: 'merge', number: 41, head: HEAD, shown: 'as-read' })
  assert.ok(!html.includes('data-merge') && !html.includes('data-reread'), html)
  assert.match(text(html), /Waiting for the merge of PR 7, then merging into dev.*Closing this stops nothing/)
  at.press({ close: '1' })
  await next()
  assert.equal(sent.length, 2)
  assert.match(
    text(await open()),
    /Waiting for a dev whose check succeeds, then merging into dev.*The approval holds until then\. Closing this stops nothing\. `check` on dev ended failure/,
  )
  assert.match(text(await next()), /The dashboard could not be asked; asking again/)
  html = await next()
  assert.match(text(html), /Merged into dev\./)
  await next()
  assert.equal(sent.length, 5)
})

test('an approval that waits says what for, and has one button that takes it back; one that runs has none', async () => {
  const merge = { head: HEAD, url: PULL }
  const button = `<button data-takeback="${HEAD}">Take the approval back</button>`
  const waits = (more: object) => is({ merge: { ...merge, ...more } })
  const gate = waits({
    waits: 'gate',
    reason: 'the gate answers not-yet',
    reasons: ['missing: no review Work that succeeded has read this pull request', 'ask: one'],
  })
  for (const [state, said] of [
    [
      gate,
      /^Waiting for what is still missing, then merging into dev the commit 0123456789ab \. The approval holds until then\. Closing this stops nothing\. Still waited for No finished review yet Take the approval back$/,
    ],
    [waits({ waits: 'again', reason: 'gh pr view failed' }), /^Waiting for the next try, then merging .* Gh pr view failed Take the approval back$/],
    [waits({ waits: 7 }), /^Waiting for the merge of PR 7, .* Take the approval back$/],
  ] as const) {
    const html = await (await approving([state])).open()
    assert.match(text(unfolded(html)), said)
    assert.equal(occurrences(button, html), 1)
  }
  const runs = await approving([is({ merge })])
  assert.doesNotMatch(await runs.open(), /data-takeback/)

  const taken = await approving([
    gate,
    is({ merge: { ...merge, ok: false, merged: false, reason: 'the approval was taken back', ended: '2026-01-15T09:00:00Z' } }),
  ])
  await taken.open()
  const html = await taken.press({ takeback: HEAD })
  assert.deepEqual(taken.sent.at(-1), { token: 'made-up', do: 'take-back', number: 41, head: HEAD })
  assert.match(text(html), /^The approval of commit 0123456789ab ended at .* Not sent\. The approval was taken back\. Read again$/)
  // Its merge began meanwhile.
  const late = await approving([gate, { status: 409, body: { refused: 'its merge runs already, so it cannot be taken back' } }, is({ merge })])
  await late.open()
  assert.match(text(await late.press({ takeback: HEAD })), /^Not taken back: its merge runs already, so it cannot be taken back\. Merging into dev/)
  const lost = await approving([gate, 'lost', gate])
  await lost.open()
  assert.match(text(await lost.press({ takeback: HEAD })), /^Whether it was taken back is not known\. Asking the dashboard for the state\./)
})

test('each end of a merge has its own sentence, none says merged or failed when that is not known, and the page asks for the view', async () => {
  const merge = { head: HEAD, url: PULL }
  const ends: [object, RegExp][] = [
    [{ ok: true, merged: true }, /^Merged into dev\.$/],
    [{ ok: true, merged: true, reason: 'it was merged already' }, /^Merged into dev\. it was merged already$/],
    // A signal or the time limit after its own merge, and a pull request that was merged before at another head.
    [
      { ok: false, merged: true, reason: 'stopped by SIGTERM during gh pr view' },
      /^The pull request is merged\. Look at PR #41 on GitHub, where the comment that records your approval may be missing\. The command said: stopped by SIGTERM during gh pr view$/,
    ],
    [
      { ok: false, merged: true, reason: 'it was merged already, at the head <i>other</i>' },
      /^The pull request is merged\. Look at PR #41 on GitHub, where the comment that records your approval may be missing\. The command said: it was merged already, at the head <i>other<\/i>$/,
    ],
    [
      { ok: false, merged: false, reason: 'the gate answers <i>not-yet</i>', reasons: ['missing: a review'] },
      /^Not merged\. the gate answers <i>not-yet<\/i> Still waited for missing: a review$/,
    ],
    [{ ok: false, merged: false, reason: 'the approval was taken back' }, /^Not sent\. The approval was taken back\.$/],
    [
      { ok: false, merged: false, reason: 'the approval was taken back', unkept: 'A start would try it <i>again</i>.' },
      /^Not sent\. The approval was taken back\. A start would try it <i>again<\/i>\.$/,
    ],
    [
      { ok: false, merged: 'unknown', reason: 'gh pr merge <i>failed</i>' },
      /^The outcome is not known\. Look at PR #41 before you do anything else\. The command said: gh pr merge <i>failed<\/i>$/,
    ],
    [{ ok: false, merged: 'unknown', reason: "the command's answer is not the one JSON line that was expected" }, /^The outcome is not known\./],
    [{ ok: false, merged: 'unknown', reason: 'the command ended without an answer (status 1)' }, /^The outcome is not known\./],
    [{ ok: false, merged: 'unknown', reason: 'the command did not answer within 35 min' }, /^The outcome is not known\..*did not answer within 35 min$/],
    // The command wrote the comment that records the approval.
    [{ ok: false, merged: false, recorded: true, reason: 'why' }, /^Not merged\. why The pull request holds the comment that records your approval\.$/],
    [
      { ok: false, merged: true, recorded: true, reason: 'why' },
      /^The pull request is merged\. Look at PR #41 on GitHub, where the comment that records your approval is\. The command said: why$/,
    ],
  ]
  for (const [end, sentence] of ends) {
    const { at, open } = await approving([is({ merge: { ...merge, ...end } })])
    const html = await open()
    // The server reads System again by itself.
    assert.deepEqual(at.viewed(), ['view.json?open', 'view.json'])
    const said = text(/<div id="end">([\s\S]*?)<\/div>/.exec(html)![1]!)
    assert.match(said, sentence, JSON.stringify(end))
    assert.doesNotMatch(said, /merged nothing/)
    assert.match(html, /data-reread/)
  }
})

test('a read that failed, a press that was refused and a dashboard that forgot are each said for what they are', async () => {
  const failed = await approving([is({ read: { failed: 'gh <failed>' } }), is({ reading: true })])
  assert.match(text(await failed.open()), /The pull request could not be read: gh <failed>/)
  await failed.press({ reread: '1' })
  assert.deepEqual(failed.sent.at(-1), { token: 'made-up', do: 'read', number: 41 })

  const refused = await approving([
    is({ read: read() }),
    { status: 409, body: { refused: 'another merge is under way, of pull request <i>#7</i>' } },
    is({ read: read() }),
  ])
  await refused.open()
  assert.match(text(await refused.press({ merge: HEAD })), /Nothing was started: another merge is under way, of pull request <i>#7<\/i>\./)

  // An answer to an earlier question that comes after a press is dropped: it is not what the press began.
  for (const [button, began, shows] of [
    [{ merge: HEAD }, is({ merge: { head: HEAD, url: PULL } }), /Merging into dev/],
    [{ reread: '1' }, is({ reading: true }), /Reading the pull request/],
  ] as const) {
    let late!: (answer: ReturnType<typeof is>) => void
    const again = await approving([
      is({ read: read() }),
      { status: 409, body: { refused: 'busy' } },
      { status: 500, body: {} },
      new Promise((resolve) => (late = resolve)),
      began,
    ])
    await again.open()
    await again.press({ merge: HEAD })
    await again.next()
    assert.match(text(await again.press(button)), shows)
    late(is({}))
    await again.at.settle()
    assert.match(text(again.at.byId('appr').innerHTML), shows)
  }

  // A proxy may fail after the server took the press: only a refusal of the server says that nothing was started.
  const proxied = await approving([is({ read: read() }), { status: 502, body: {} }, is({ read: read(), merge: { head: HEAD, url: PULL } })])
  await proxied.open()
  const unknown = text(await proxied.press({ merge: HEAD }))
  assert.match(unknown, /Whether anything was started is not known\. Asking the dashboard for the state\./)
  assert.doesNotMatch(unknown, /Nothing was started/)
  assert.match(text(await proxied.next()), /Merging into dev/)
  assert.equal(proxied.sent.at(-1), 'approve?number=41')

  // The dashboard was started again during a merge: what became of it is not known.
  const forgot = await approving([is({ read: read() }), is({ merge: { head: HEAD, url: PULL } }), is({})])
  await forgot.open()
  await forgot.press({ merge: HEAD })
  const html = await forgot.next()
  assert.match(text(html), /The dashboard no longer knows of this merge\. The outcome is not known\./)
  assert.match(html, /<a href="https:\/\/github\.com\/example\/shop\/pull\/41">/)
  assert.doesNotMatch(text(html), /Merged into|Not merged|failed/)

  // The press may not have arrived: then the page says so, and the server's state decides.
  const lost = await approving([is({ read: read() }), 'lost', is({ read: read() })])
  await lost.open()
  assert.match(text(await lost.press({ merge: HEAD })), /Whether anything was started is not known\./)
  assert.match(await lost.next(), /data-merge/)
})

test('the dialog is worked by buttons, and closing it puts the focus on what opened it, also in a new view, and else on the heading', async () => {
  const { at, open } = await approving([is({ read: read() })])
  const focused: string[] = []
  const opens = (id: string) => at.found.set(`#${id}`, { focus: () => focused.push(id) })
  at.go('#home?part=pulls')
  opens('review-h-41')
  at.focus({ id: 'review-h-41' })
  assert.match(await open(), /<p class="gap act"><button data-merge="[0-9a-f]{40}">Approve and merge<\/button>.*<button data-reread="1">/)
  assert.match(
    at.byId('dlg').innerHTML,
    /<h2>Review pull request #41<\/h2><div id="appr" aria-live="polite">.*<button class="round" data-close="1" aria-label="Close"><svg [^>]*aria-hidden="true">/,
  )
  at.dialog().close()
  assert.deepEqual(focused.splice(0), ['review-h-41'])
  // A row of Home, pressed in a browser that gives a pressed button no focus; Review in its dialog goes back to the row too.
  at.focus({ dataset: {}, closest: () => null })
  const [{ wait }] = waiting(at('')) as unknown as [{ wait: string }]
  focused.length = 0
  const id = 'the-row'
  opens(id)
  const row = () => at.emit('click', { closest: (selector: string) => (selector === 'button' ? { id, dataset: { wait } } : null) })
  row()
  at.press({ review: '41' })
  at.press({ now: '1' })
  await at.settle()
  at.dialog().close()
  assert.deepEqual(focused.splice(0), [id])
  // A question that is answered meanwhile has no row any more.
  row()
  at.found.delete(`#${id}`)
  at.byId('view').querySelector = (selector: string) => ({ focus: () => focused.push(selector) })
  at.dialog().close()
  assert.deepEqual(focused, ['h1'])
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
    ['', 'run'],
    ['', 'acc'],
    ['', 'others'],
    [topicAt('shop', 'often'), 'sch'],
    [topicAt('shop', ''), 'answer'],
    ['#research', 'ask'],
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

test('a merge gone from the state is not known also beside a new read; a first question that failed still starts the read; only https is a link', async () => {
  const merge = { head: HEAD, url: PULL }
  const gone = await approving([is({ merge }), is({ reading: true })])
  await gone.open()
  assert.match(text(await gone.next()), /no longer knows of this merge/)

  const first = await approving(['lost', is({}), is({ read: read('merge', { url: 'javascript:alert(1)' }) })])
  assert.match(text(await first.open()), /could not be asked; asking again/)
  const html = await first.next()
  assert.deepEqual(first.sent.at(-1), { token: 'made-up', do: 'read', number: 41 })
  assert.ok(html.includes('PR #41') && !html.includes('<a '), html)

  // A token of an earlier start: the view is read again, which gives the new one.
  const stale = await approving([is({ read: read() }), { status: 403, body: { refused: 'this page was started again' } }, is({})])
  await stale.open()
  const views = stale.at.views()
  assert.match(text(await stale.press({ merge: HEAD })), /Nothing was started: this page was started again\./)
  assert.equal(stale.at.views(), views + 1)
})

test('a late answer for one pull request does not reach the dialog of another', async () => {
  // The late one is the answer to a question, or to a press.
  for (const pressed of [false, true]) {
    let arrive = (_: { body: object }) => {}
    const late = new Promise<{ body: object }>((resolve) => (arrive = resolve))
    const other = is({ read: read('ask', { title: 'The other one' }) })
    const { at, open, press } = await approving(pressed ? [is({ read: read() }), late, other] : [late, other])
    await open()
    if (pressed) await press({ merge: HEAD })
    const shown = await press({ review: '42' })
    assert.match(text(shown), /The other one/)
    arrive(is({ merge: { head: HEAD, url: PULL, ok: true, merged: true } }))
    await at.settle()
    assert.equal(at.byId('appr').innerHTML, shown, String(pressed))
  }
})

test('the dialog is not written again while nothing changed, also when the browser gives its quotes back as plain signs', async () => {
  const state = is({ read: read('ask', { title: 'The "new" receipt\'s total' }), merge: { head: HEAD, url: PULL } })
  const { at, open, next } = await approving([state, state, state])
  let html = ''
  let written = 0
  let focused = 0
  // A browser writes these two as signs in the HTML of a text.
  Object.defineProperty(at.byId('appr'), 'innerHTML', {
    get: () => html.replace(/&#34;/g, '"').replace(/&#39;/g, "'"),
    set: (value: string) => void (written++, (html = value)),
  })
  Object.assign(at.byId('appr'), { contains: () => true })
  Object.assign(at.byId('dh'), { focus: () => focused++ })
  assert.match(text(await open()), /The "new" receipt's total/)
  const before = [written, focused]
  await next()
  await next()
  assert.deepEqual([written, focused], before)
})

test('of a pull request that was merged already into another branch, the page says where, and not that it is in dev', {
  skip: process.platform !== 'linux' && 'merging needs Linux',
}, async (t) => {
  // The command itself, with the stand-in `gh` of its own tests, so that the page is given what it really answers.
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-base-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [bin, checkout, file] = [join(dir, 'bin'), join(dir, 'checkout'), join(dir, 'gh.json')]
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dirname, 'support', 'approve-gh.ts')}' "$@"\n`, { mode: 0o755 })
  symlinkSync(realpathSync(execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()), join(bin, 'git'))
  const env = { HOME: dir, PATH: bin, GH_STATE: file }
  const repository = `example/shop-${randomUUID()}`
  execFileSync(join(bin, 'git'), ['init', '--quiet', checkout], { env })
  execFileSync(join(bin, 'git'), ['-C', checkout, 'remote', 'add', 'origin', `https://github.com/${repository}.git`], { env })
  writeFileSync(
    file,
    JSON.stringify({
      repository,
      pull: { number: 41, title: 'A change', url: PULL, state: 'MERGED', isDraft: false, baseRefName: 'release', headRefOid: HEAD },
    }),
  )
  const { stdout } = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'approve.ts'), checkout], {
    env,
    input: `${JSON.stringify({ do: 'merge', number: 41, head: HEAD, answer: 'merge', reasons: [] })}\n`,
    encoding: 'utf8',
    timeout: 60_000,
  })
  const { ok, merged, reason } = JSON.parse(stdout) as { ok: boolean; merged: boolean; reason: string }
  const { open } = await approving([is({ merge: { head: HEAD, url: PULL, ok, merged, reason } })])
  const said = text(await open())
  assert.doesNotMatch(said, /Merged into dev/)
  assert.match(said, /The pull request is merged\..*it was merged already, into release, not dev/)
})

test('an end of a merge names its commit and its time, and an old one makes a new read as the dialog opens', async () => {
  const end = { head: HEAD, url: PULL, ok: true, merged: true, ended: '2026-10-01T03:04:00Z' }
  const recent = await approving([is({ merge: end })])
  const html = text(await recent.open())
  assert.match(html, new RegExp(`The merge of commit ${HEAD.slice(0, 12)} ended at [^.]*\\d\\d:04`))
  assert.match(html, /Merged into dev\./)
  assert.equal(recent.sent.length, 1)

  const old = await approving([is({ merge: { ...end, old: true } }), is({ reading: true })])
  assert.match(text(await old.open()), /Reading the pull request/)
  assert.deepEqual(old.sent.at(-1), { token: 'made-up', do: 'read', number: 41 })
  // A dialog that only watches keeps an old end: nothing is read over it.
  const watched = await approving([is({ merge: { ...end, ok: undefined, merged: undefined, ended: undefined } }), is({ merge: { ...end, old: true } })])
  await watched.open()
  assert.match(text(await watched.next()), /Merged into dev\./)
  assert.equal(watched.sent.length, 2)
})

test('until its answer a press of the dialog of a pull request is said to be sent and has no button, and after the time limit, or where it was lost, its outcome is not known and there is no button until the state is read', async () => {
  const { at, open, press } = await approving([is({ read: read() }), new Promise(() => {}), is({ read: read() })])
  await open()
  const html = () => at.byId('appr').innerHTML
  await press({ merge: HEAD })
  assert.match(html(), /Sending…/)
  assert.doesNotMatch(html(), /data-merge|data-reread/)
  await at.overdue()
  assert.match(text(html()), /Whether anything was started is not known/)
  assert.doesNotMatch(html(), /Sending…/)
  await at.later()
  assert.match(html(), /data-merge/)
  // Opened again before the answer, the dialog has no button to merge either.
  let refuse = () => {}
  const twice = await approving([
    is({ read: read() }),
    new Promise((resolve) => {
      refuse = () => resolve({ status: 409, body: { refused: 'no' } })
    }),
    is({ read: read() }),
    is({ read: read() }),
  ])
  await twice.open()
  await twice.press({ merge: HEAD })
  twice.at.dialog().close()
  assert.doesNotMatch(await twice.open(), /data-merge/)
  refuse()
  await twice.at.settle()
  assert.match(twice.at.byId('appr').innerHTML, /data-merge/)
  assert.match(text(twice.at.byId('appr').innerHTML), /^Nothing was started: no\./)
  // Without an answer the reopened dialog says so, and has no button until the state is read, a read that ends after the limit too.
  const lost = await approving([is({ read: read() }), new Promise(() => {}), is({ read: read() }), new Promise(() => {}), is({ read: read() })])
  await lost.open()
  await lost.press({ merge: HEAD })
  lost.at.dialog().close()
  await lost.open()
  await lost.at.overdue()
  const unknown = () => {
    assert.match(text(lost.at.byId('appr').innerHTML), /^Whether anything was started is not known/)
    assert.doesNotMatch(lost.at.byId('appr').innerHTML, /data-merge/)
  }
  unknown()
  await lost.at.later()
  unknown()
  await lost.at.overdue()
  assert.match(text(lost.at.byId('appr').innerHTML), /^The dashboard could not be asked; asking again\./)
  assert.match(await lost.next(), /data-merge/)
  // It knows that a merge was sent, also where the state tells of none.
  const forgot = await approving([is({ read: read() }), new Promise(() => {}), is({ read: read() }), is({})])
  await forgot.open()
  await forgot.press({ merge: HEAD })
  forgot.at.dialog().close()
  await forgot.open()
  await forgot.at.overdue()
  assert.match(text(await forgot.next()), /The dashboard no longer knows of this merge\. The outcome is not known\./)
  // A refusal is said at once, while the state is still read, and there is no button until it is.
  let state = (_: { body: object }) => {}
  const slow = await approving([
    is({ read: read() }),
    { status: 409, body: { refused: 'it is no' } },
    new Promise((resolve) => {
      state = resolve
    }),
  ])
  await slow.open()
  const refused = await slow.press({ merge: HEAD })
  assert.match(text(refused), /^Nothing was started: it is no\./)
  assert.doesNotMatch(refused, /Sending…|data-merge|data-reread/)
  state(is({ read: read() }))
  await slow.at.settle()
  assert.match(slow.at.byId('appr').innerHTML, /Nothing was started: it is no\..*data-merge/)
  // Where the state could not be read there is still no button, and the refusal stands until it is.
  const deaf = await approving([is({ read: read() }), { status: 409, body: { refused: 'it is no' } }, 'lost', 'lost', is({ read: read() })])
  await deaf.open()
  for (const html of [await deaf.press({ merge: HEAD }), await deaf.next()]) {
    assert.match(text(html), /^Nothing was started: it is no\. The dashboard could not be asked; asking again\./)
    assert.doesNotMatch(html, /data-merge|data-reread/)
  }
  assert.match(await deaf.next(), /Nothing was started: it is no\.<.*data-merge/)
  // Where the answers to the press and to the next question are lost.
  for (const press of [{ merge: HEAD }, { reread: '1' }] as Record<string, string>[]) {
    const at = await approving([is({ read: read() }), 'lost', 'lost', is({ read: read() })])
    await at.open()
    assert.doesNotMatch(await at.press(press), /<button/)
    assert.doesNotMatch(await at.next(), /<button/)
    assert.match(await at.next(), /data-merge/)
  }
})

test('after a refusal in plain text the page says that the dashboard cannot approve now, and stops asking', async () => {
  // Such a refusal has no JSON to read.
  const plain = (status: number) => ({ status, body: undefined as unknown as object })
  const cannot = async (at: Awaited<ReturnType<typeof approving>>, html: string, unknown: boolean) => {
    assert.match(text(html), /The dashboard cannot approve now/)
    assert.equal(/The outcome of the merge is not known\. Look at PR #41/.test(text(html)), unknown, html)
    assert.doesNotMatch(html, /<button/)
    const asked = at.sent.length
    await at.next()
    assert.equal(at.sent.length, asked)
  }
  for (const status of [403, 404]) {
    const asked = await approving([plain(status)])
    await cannot(asked, await asked.open(), false)
  }
  for (const status of [403, 405]) {
    const pressed = await approving([is({ read: read() }), plain(status)])
    await pressed.open()
    await cannot(pressed, await pressed.press({ merge: HEAD }), false)
  }
  // While a merge was watched, or after a press that was not answered, what became of it is not known.
  const watching = await approving([is({ merge: { head: HEAD, url: PULL } }), plain(404)])
  await watching.open()
  await cannot(watching, await watching.next(), true)
  const unanswered = await approving([is({ read: read() }), 'lost', plain(404)])
  await unanswered.open()
  await unanswered.press({ merge: HEAD })
  await cannot(unanswered, await unanswered.next(), true)
  // A refusal of another press, after a read that was refused too.
  const refused = await approving([is({ read: read() }), { status: 409, body: { refused: 'busy' } }, plain(404)])
  await refused.open()
  await cannot(refused, await refused.press({ merge: HEAD }), false)
})

type Listed = [n: number, status: 'running' | 'succeeded' | 'failed', title: string, hour: number, more?: object]
/** A view whose `work.list` holds `works` and whose counts are those of the failed ones, with `status` naming none. */
const failing = (works: Listed[], change: (answer: any) => void = () => {}, answers: Partial<Answers> = {}) =>
  made(
    (answer) => {
      answer.ended.submitted = { succeeded: 1, failed: works.filter(([, status]) => status === 'failed').length, notPublished: 0 }
      answer.ended.schedules = { succeeded: 0, failed: 0, notPublished: 0 }
      answer.ended.latest.items = []
      answer.ended.failures.items = []
      // Its own ID is that of one of the Works here.
      answer.running.items = []
      change(answer)
    },
    {
      works: {
        result: {
          works: works.map(([n, status, title, hour, more]) => ({
            id: ref(n),
            status,
            title,
            workflow: 'development',
            project: 'shop',
            admittedAt: `2026-01-15T0${hour}:00:00.000Z`,
            ...(status === 'failed' ? { reason: `reason ${n}` } : {}),
            ...more,
          })),
        },
      },
      ...answers,
    },
  )
/** The part of System that lists the failed Works. */
const failedPart = (html: string) => text(/<div id="col-failed">([\s\S]*?)<h3 class="gap">Most common reasons/.exec(html)![1]!)

test('System lists each failed or unpublished Work with its reason, when it began and what became of the same work later', async () => {
  const shown = failing(
    [
      [1, 'succeeded', 'Fixed', 8],
      [2, 'failed', 'Fixed', 7],
      [3, 'running', 'Retried', 8],
      [4, 'failed', 'Retried', 6],
      [5, 'failed', 'Twice', 5],
      [6, 'failed', 'Twice', 4],
      [7, 'failed', 'Alone', 3],
      [8, 'succeeded', 'Alone', 2],
      // The same title of another Project or Workflow is not the same work.
      [9, 'succeeded', 'Alone', 8, { project: 'library' }],
      [10, 'succeeded', 'Alone', 8, { workflow: 'review' }],
      [11, 'succeeded', 'Sent', 1],
      [12, 'failed', '<img src=x>', 1],
      // Admitted before the period, and `status` does not name it.
      [13, 'failed', 'Old', 0, { admittedAt: '2026-01-01T00:00:00.000Z' }],
    ],
    (answer) => {
      answer.ended.submitted = { succeeded: 1, failed: 6, notPublished: 1 }
      answer.ended.failures.items = [{ class: 'not-published', reason: 'the push was refused', count: 1, works: { items: [ref(11)], omitted: 0 } }]
    },
  )
  const at = await page(shown)
  const html = systemOf(at)
  assert.ok(!html.includes('<img'), html)
  // Each has the dot of its Project.
  const part = partOf(at, 'failed')
  assert.equal(dots(part).length, occurrences('<button class="acc"', part))
  const began = (hour: number) => `began 0${hour}:00`
  assert.equal(
    failedPart(html),
    [
      'Not succeeded since',
      `Retried Failed · ${began(6)}, running again reason 4`,
      `Twice Failed 2 times · ${began(5)} reason 5`,
      `Alone Failed · ${began(3)} reason 7`,
      `<img src=x> Failed · ${began(1)} reason 12`,
      'Succeeded, not published',
      `Sent Not published · ${began(1)} the push was refused`,
      'Settled since',
      `Fixed Failed · ${began(7)}, succeeded later reason 2`,
    ].join(' '),
  )
  assert.ok(looks(html).includes('Failed Works 5 #failed'), looks(html).join())
  assert.match(opened(html, 'failed').part, /not published\. 5 of 6 failed Works have not succeeded since\. 1 result not published\. Not succeeded since /)
  // Without the list it is not known.
  const unlisted = await page(
    failing(
      [[2, 'failed', 'A', 7]],
      (answer) => {
        answer.ended.latest.items = [{ id: ref(2), title: 'A', workflow: 'development', status: 'failed', endedAt: AT }]
      },
      { works: { failed: 'no' } },
    ),
  )
  assert.equal(sinceThen(unlisted), 'not known')
  assert.match(failedPart(systemOf(unlisted)), /^A Failed /)
  assert.doesNotMatch(failedPart(systemOf(unlisted)), /succeeded/i)
})

/** A Work as `latest` of `status` names it: its title may be cut, and its spaces made one. */
const latestOf = (n: number, title: string, status = 'failed') => ({
  id: ref(n),
  title,
  workflow: 'development',
  project: 'shop',
  status,
  endedAt: '2026-01-15T08:30:00.000Z',
})
/** What System says of the failed Works, in its row and whole in their part: how many have not succeeded since, that it is not known, or nothing. */
const sinceThen = (at: Awaited<ReturnType<typeof page>>) => {
  const html = systemOf(at)
  const line = /((?:At least )?(\d+)) of \d+ failed Works? ha(?:s|ve) not succeeded since\./.exec(opened(html, 'failed').part)
  assert.equal(
    looks(html).find((one) => /Failed Works/.test(one)),
    line ? `Failed Works ${line[2]}${line[1] === line[2] ? '' : '+'} #failed` : undefined,
  )
  return line?.[1] ?? (/What came after some failed Works|Lists of Works/.test(html) ? 'not known' : 'nothing')
}
const UNKNOWN = 'Not known whether succeeded since'

test('a title that status changed still finds the same work later, and does not join two', async () => {
  const long = 'x'.repeat(150)
  const at = await page(
    failing(
      [
        [2, 'succeeded', long, 8],
        [1, 'failed', long, 7],
        [4, 'succeeded', 'Two  spaces', 8],
        [3, 'failed', 'Two  spaces', 6],
        [5, 'failed', `${long}a`, 5],
        [6, 'failed', `${long}b`, 4],
      ],
      (answer) => {
        answer.ended.latest.items = [
          latestOf(1, `${'x'.repeat(100)}…`),
          latestOf(3, 'Two spaces'),
          latestOf(5, `${'x'.repeat(100)}…`),
          latestOf(6, `${'x'.repeat(100)}…`),
        ]
      },
    ),
  )
  const part = failedPart(systemOf(at))
  assert.match(
    part,
    /^Not succeeded since Xx+a Failed · began 05:00 reason 5 Xx+b Failed · began 04:00 reason 6 Settled since Xx+ Failed · began 07:00, succeeded later reason 1 Two spaces Failed · began 06:00, succeeded later reason 3$/,
  )
})

test('how many failed Works have not succeeded since is said no surer than the lists tell: a later success counts only when it is known to be published', async () => {
  const [a, b]: Listed[] = [
    [1, 'failed', 'A', 5],
    [2, 'failed', 'B', 6],
  ]
  const later: Listed = [2, 'succeeded', 'A', 8]
  const sent: Listed[] = [
    [2, 'succeeded', 'Sent', 8],
    [1, 'failed', 'Sent', 5],
  ]
  const late: Listed = [2, 'failed', 'B', 9, { admittedAt: '2026-01-15T09:00:01.000Z' }]
  const counts =
    (failed: number, notPublished = 0) =>
    (answer: any) => {
      answer.ended.submitted = { succeeded: 1, failed, notPublished }
    }
  const ran = (failed: number) => (answer: any) => {
    counts(failed)(answer)
    answer.running.items = [{ id: ref(2), workflow: 'development', admittedAt: AT }]
  }
  // Running Works that `status` leaves out may be failed ones of the list, which its count of failed ones then does not hold.
  const omitted = (answer: any) => {
    answer.running.omitted = 1
  }
  const cases: [why: string, works: Listed[], change: (answer: any) => void, since: string, part?: string | RegExp][] = [
    [
      'the later success was not published',
      sent,
      (answer) => {
        counts(1, 1)(answer)
        answer.ended.latest.items = [latestOf(2, 'Sent', 'not-published')]
      },
      '1',
      /^(?![\s\S]*(succeeded later|Settled since))/,
    ],
    [
      '`status` counts an unpublished Work that it does not name: it may be this success',
      sent,
      counts(1, 1),
      'not known',
      `${UNKNOWN} Sent Failed · began 05:00 reason 1 1 unpublished Work not listed.`,
    ],
    [
      'a failure with no success after it, whatever was published',
      [...sent, [3, 'failed', 'Other', 4]],
      counts(2, 1),
      'At least 1',
      /^Not succeeded since Other .* Not known whether succeeded since Sent /,
    ],
    [
      'failed Works that no page holds',
      [[2, 'succeeded', 'Fixed', 8]],
      (answer) => {
        counts(2)(answer)
        answer.ended.latest.items = [latestOf(20, 'Fixed'), latestOf(21, 'Fixed')]
      },
      'not known',
      `${UNKNOWN} Fixed Failed · ended 30 min ago Fixed Failed · ended 30 min ago`,
    ],
    ['one ran when `status` was read', [a!, b!], ran(1), '2'],
    ['one ran when `status` was read, and one more is not listed', [a!, b!], ran(2), 'At least 2', / 1 failed Work not listed\.$/],
    ['one began after `status` was read', [a!, late], counts(1), '2'],
    ['one began after `status` was read, and one more is not listed', [a!, late], counts(2), 'At least 2', / 1 failed Work not listed\.$/],
    ['nothing tells which one `status` did not count: never more than failed', [a!, b!], counts(1), '1'],
    ['two are not listed', [a!], counts(3), 'At least 1'],
    ['two are not listed, and the one that is was settled', [later, a!], counts(3), 'not known'],
    ['the only one was settled', [later, a!], counts(1), 'nothing'],
    ['a running Work left out, and one settled', [later, a!], omitted, 'not known'],
    ['a running Work left out', [a!], omitted, 'At least 1'],
  ]
  for (const [why, works, change, since, part = /./] of cases) {
    const at = await page(failing(works, change))
    if (typeof part === 'string') assert.equal(failedPart(systemOf(at)), part, why)
    else assert.match(failedPart(systemOf(at)), part, why)
    assert.equal(sinceThen(at), since, why)
  }
})

test('failed and unpublished Works of the same work are two rows, each with its own count, reason and running Work', async () => {
  for (const [sent, failed, later] of [
    [8, 5, ''],
    [4, 5, ''],
    [4, 5, ', running again'],
  ] as const) {
    const at = await page(
      failing(
        [[1, 'succeeded', 'Both', sent], [2, 'failed', 'Both', failed], [3, 'failed', 'Both', 3], ...(later ? ([[4, 'running', 'Both', 8]] as Listed[]) : [])],
        (answer) => {
          answer.ended.submitted = { succeeded: 0, failed: 2, notPublished: 1 }
          answer.ended.failures.items = [{ class: 'not-published', reason: 'the push was refused', count: 1, works: { items: [ref(1)], omitted: 0 } }]
        },
      ),
    )
    assert.equal(
      failedPart(systemOf(at)),
      `Not succeeded since Both Failed 2 times · began 0${failed}:00${later} reason 2 Succeeded, not published Both Not published · began 0${sent}:00${later} the push was refused`,
    )
    assert.equal(sinceThen(at), '2')
  }
})

test('a reason of a failed Work is text in its row and in the dialog, cut at 300 characters there and 600 here, with its times as the page says them, and one that was not read is not said to be none; a Work without a title is its own row, and a Work that left the list is said to have', async () => {
  const shown = failing(
    [
      [1, 'failed', 'A', 5, { reason: '<img src=x>', title: undefined }],
      [2, 'failed', 'A', 4, { reason: '<img src=y>', title: undefined }],
      [3, 'failed', 'Timed', 3, { reason: 'stopped at 2026-01-14T07:30:00.000Z' }],
      [4, 'failed', 'Long', 2, { reason: 'y'.repeat(700) }],
    ],
    (answer) => {
      answer.ended.submitted.failed = 5
      answer.ended.latest.items = [latestOf(20, 'Unread')]
    },
  )
  const at = await page(shown)
  const row = systemOf(at)
  assert.equal(row.match(/data-work=/g)!.length, 5)
  assert.doesNotMatch(row, /<img|y{301}/)
  assert.match(failedPart(row), /stopped at 07:30, 14 Jan/)
  assert.match(text(at.press({ work: ref(3) })), /Why stopped at 07:30, 14 Jan/)
  assert.equal(/<h2>Why<\/h2><p class="wrap">(y*…?)<\/p>/.exec(at.press({ work: ref(4) }))![1], `${'y'.repeat(600)}…`)
  assert.match(text(at.press({ work: ref(20) })), /Why The reason was not read\./)
  at.press({ work: ref(1) })
  await at.settle()
  const html = () => at.dialog().innerHTML
  assert.match(html(), /<h2>Why<\/h2><p class="wrap">&#60;img src=x&#62;<\/p>/)
  // The dialog is drawn again from what a later read gives.
  const nth = shown.failures.rows.findIndex(({ id }) => id === ref(1))
  shown.failures.rows[nth]!.reason = 'a newer reason'
  await at.refresh({ dataset: {}, classList: { contains: () => false } })
  assert.match(text(html()), /Why a newer reason/)
  shown.failures.rows.splice(nth, 1)
  await at.refresh({ dataset: {}, classList: { contains: () => false } })
  assert.match(text(html()), /This Work is no longer listed\./)
})

test('System shows 20 failed Works and a button for the rest', async () => {
  const at = await page(failing(Array.from({ length: 23 }, (_, n): Listed => [n + 1, 'failed', `Work ${n + 1}`, 5])))
  const rows = () => systemOf(at).match(/data-work=/g)!.length
  assert.equal(rows(), 20)
  assert.match(systemOf(at), /data-more="failed">Show 3 more</)
  at.press({ more: 'failed' })
  assert.equal(rows(), 23)
  // Those without a later success are among the first 20, also when one that has it is newer; a long text is cut.
  const mixed = await page(
    failing([
      [99, 'succeeded', 'Done', 9],
      [98, 'failed', 'Done', 8],
      ...Array.from({ length: 20 }, (_, n): Listed => [n + 1, 'failed', `${'x'.repeat(1000)}${n}`, 5, { reason: 'y'.repeat(1000) }]),
    ]),
  )
  assert.doesNotMatch(systemOf(mixed), /Settled since|x{301}|y{301}/)
  // The first row that was not there has the focus, also where it stands above one that was: here a failed one above an unpublished one.
  const above = await page(
    failing([[30, 'succeeded', 'Sent', 6], ...Array.from({ length: 22 }, (_, n): Listed => [n + 1, 'failed', `Work ${n + 1}`, 5])], (answer) => {
      answer.ended.submitted = { succeeded: 0, failed: 22, notPublished: 1 }
      answer.ended.latest.items = [latestOf(30, 'Sent', 'not-published')]
    }),
  )
  const ids = () => [...partOf(above, 'failed').matchAll(/data-work="([^"]*)"/g)].map(([, id]) => id!)
  const before = ids()
  const chosen: string[] = []
  above.go('#home?part=failed')
  const shown = () => [...above.dialog().innerHTML.matchAll(/data-work="([^"]*)"/g)].map(([, id]) => id!)
  above.dialog().querySelectorAll = (selector: string) => {
    // No table of tries stands here.
    if (selector === '.frame[id]') return []
    assert.match(selector, /^#col-failed :is\(.*\.acc\)$/)
    return shown().map((work) => ({ dataset: { work }, focus: () => chosen.push(work) }))
  }
  above.press({ more: 'failed' })
  assert.deepEqual([before.length, before.at(-1)], [20, ref(30)])
  assert.deepEqual(chosen, [ids().find((id) => !before.includes(id))])
})

test('a press on a failed Work reads it then and shows its steps, reason and pull request, with emails hidden', async () => {
  const work = detail(
    {
      ...workShow(ref(2), [['implement', 'failed', [['failed', 'codex/1']]]]),
      status: 'failed',
      reason: 'refused by night@example.com',
      publication: { number: 8, url: 'https://example.com/shop/pull/8', attempts: [] },
    } as never,
    'Fixed',
  )
  const shown = failing([[2, 'failed', 'Fixed', 7, { reason: 'listed reason' }]])
  const at = await page(shown, { storage: new Map([['hide-emails', '1']]), item: async () => ({ status: 200, body: { works: [work] } }) })
  at.go('#home?part=failed')
  at.press({ work: ref(2) })
  await at.settle()
  assert.deepEqual(at.asked, [`work=${ref(2)}&from=0`])
  const html = () => at.dialog().innerHTML
  assert.match(text(html()), /Why listed reason .*refused by hidden Writing the change Failed .*Failed, .* Codex 1 /)
  assert.ok(html().includes('<a href="https://example.com/shop/pull/8">PR 8</a>'), html())
  assert.match(html(), /<details class="work step failed" data-note="work w-0000000000000002" open>/)
  // It stays over a read, and once closed does not come back over another dialog.
  await at.refresh({ dataset: {}, classList: { contains: () => false } })
  assert.match(text(html()), /Writing the change/)
  at.dialog().close()
  at.press({ acc: 'codex/1' })
  await at.refresh({ dataset: {}, classList: { contains: () => false } })
  assert.doesNotMatch(text(html()), /listed reason/)
  const old = await page(shown, { item: async () => ({ status: 200, body: { works: [{ id: ref(2), failed: 'Tool work_show not found', missing: true }] } }) })
  systemOf(old)
  old.press({ work: ref(2) })
  await old.settle()
  assert.match(old.dialog().innerHTML, /<p class="d">Steps of a Work need a newer release of System than this Host runs \(aaaaaaa\)\.<\/p>/)
})

test('what an older Host lacks is said once in grey words, on System and where the part would be; another failure stays red and names its operation in words', async () => {
  const gone = { failed: 'Tool x not found', missing: true as const }
  const at = await page(
    made(
      (answer) => {
        answer.todo.items[0].list = listed([], 2)
      },
      { research: gone, host: gone, workers: gone, works: gone, lists: [['shop', gone]] },
    ),
  )
  const says = (what: string) => `${what} need a newer release of System than this Host runs (aaaaaaa).`
  const health = systemOf(at)
  assert.ok(health.includes(`<p class="d">${says('Schedules, Accounts, answers of research, lists of Works and whole task lists')}</p>`), health)
  assert.doesNotMatch(health, /class="bad">[^<]*(not found|research|todo)/)
  assert.ok(text(at('#research')).includes(says('Schedules and answers of research')))
  assert.doesNotMatch(text(at('#research')), /No topic yet/)
  assert.ok(text(at('')).includes(says('Accounts')))
  assert.ok(text(at('#tasks')).includes(says('Whole task lists')))
  for (const hash of ['', '#research', '#tasks']) assert.doesNotMatch(text(at(hash)), /System says why/, hash)
  const failed = await page(
    made(undefined, {
      research: { failed: 'Tool research_list not found' },
      shown: [[RUNNING, { failed: 'no answer' }]],
      lists: [['shop', { failed: 'late' }]],
      worksShort: 'late',
    }),
  )
  assert.match(systemOf(failed), /<p class="bad">Answers of research: Tool research_list not found<\/p>/)
  assert.doesNotMatch(text(failed('#research')), /newer release/)
  const lines = text(systemOf(failed))
  for (const line of ['Steps of a Work (The export command writes CSV): no answer', 'Whole task lists (shop): late', 'Lists of Works, further pages: late'])
    assert.ok(lines.includes(line), `${line}: ${lines}`)
  assert.doesNotMatch(lines, /work\.|todo\./)
})

test('a view with an error says why, over the last good view and without one', async () => {
  const good = await page({ ...made(), error: 'the <Host> is gone' })
  assert.equal(good.byId('old').hidden, false)
  assert.match(good.byId('old').textContent, /^System could not be read: the <Host> is gone\. This is from 09:00\.$/)
  const none = await page({ error: 'the <Host> is gone' })
  assert.equal(text(none.byId('view').innerHTML), 'System was not read System could not be read: the <Host> is gone. The round arrow asks again.')
})

/** A view of the two Schedules of the Host, with the entries of the settings and two kept aside. */
const scheduled = (more: object = {}) => ({
  ...made(undefined, {
    host: {
      result: {
        ...hostStatus(),
        schedules: [
          { name: 'often', nextAt: AT },
          { name: 'gone', nextAt: AT },
        ],
      },
    },
  }),
  settings: {
    token: 't1',
    workspaces: ['shop', 'library'],
    entries: [
      { name: 'often', project: 'shop', workflow: 'research', at: '*:5/15', reports: 4 },
      { name: 'five', project: 'shop', workflow: 'sort', at: '*-*-* 2/6:00:00' },
      { name: 'morning', project: 'library', workflow: 'research', at: '*-*-* 08:00:00' },
      { name: 'odd', project: 'library', workflow: 'research', at: 'Mon *-*-* <b>:00' },
    ],
    aside: [
      { id: 'i1', name: 'resting', project: 'shop', workflow: 'research', at: 'hourly', as: 'paused', since: AT },
      { id: 'i2', name: 'gone', project: 'library', workflow: 'research', at: 'daily', as: 'deleted', since: AT },
    ],
    ...more,
  },
})

test('Research has the paused and the deleted Schedules folded below the Projects, each with its button', async () => {
  const at = await page(scheduled())
  for (const width of [800, 1280]) {
    at.turn(false, width)
    const html = at('#research').split('<div class="lane pane"')[0]!
    assert.equal(
      text(html.slice(html.lastIndexOf('</section>'))),
      '1 paused resting Paused since 09:00. Every hour. shop Take up again 1 deleted gone Deleted 09:00. Daily at 00:00. library Put back',
    )
    assert.match(planned(html, 'paused')!.rows, /data-sback="i1"/)
    assert.match(planned(html, 'deleted')!.rows, /data-sback="i2"/)
    // The one the Host still reports after it was deleted stands among the deleted alone.
    assert.deepEqual(
      groups(html).map(([name, ...rows]) => [name, rows.map((row) => row.split(' ')[0])]),
      [
        ['library', ['Morning', 'Odd']],
        ['shop', ['Often', 'Five', 'Other']],
      ],
    )
  }
  // An expression of the file is text in the dialog and in its field, and so is the name of an entry kept aside.
  assert.match(text(at.press({ sch: 'odd' })), /Mon \*-\*-\* <b>:00/)
  at.press({ sedit: '1' })
  assert.doesNotMatch(at.dialog().innerHTML + at.byId('sact').innerHTML, /<b>:/)
  const aside = ['paused', 'deleted'].map((as) => ({ id: as, name: `<img ${as}>`, project: 'shop', at: '<img at>', as, since: AT }))
  const kept = (await page(scheduled({ aside })))('#research')
  assert.doesNotMatch(kept, /<img/)
  for (const as of ['paused', 'deleted']) assert.match(text(planned(kept, as)!.rows), /\. Expression <img at>\. shop /)
  // With no Schedule in use the deleted ones can still be put back.
  const deleted = { ...scheduled({ entries: [], aside: scheduled().settings.aside.slice(1) }), schedules: [] }
  assert.match(text(planned((await page(deleted))('#research'), 'deleted')!.rows), /^gone Deleted .* library Put back$/)
})

test('a cadence is said in words where they are true of the expression, and else as it is written behind "Expression"', async () => {
  const entries = Object.entries({
    '*:0/20': 'Every 20 minutes',
    '*:0/45': 'Expression *:0/45',
    '*:0/40': 'Expression *:0/40',
    '*:20/15': 'Expression *:20/15',
    '1/6:30': 'Every 6 hours',
    '*-*-* 0/13:00:00': 'Every 13 hours from 00:00 to 13:00',
    '*-*-* 0/5:00:00': 'Every 5 hours from 00:00 to 20:00',
    '5/3:20': 'Every 3 hours from 05:20 to 23:20',
    '20/1:00': 'Every hour from 20:00 to 23:00',
    '*-*-* 8/4:00': 'Every 4 hours from 08:00 to 20:00',
    '6/3:00': 'Every 3 hours from 06:00 to 21:00',
    '0/3:00': 'Every 3 hours',
    '25:00': 'Expression 25:00',
    '*-*-* 00..08:20:00': 'Every hour from 00:20 to 08:20',
    '*-*-* 08..21:40:00': 'Every hour from 08:40 to 21:40',
    '*-*-* 21..08:40:00': 'Expression *-*-* 21..08:40:00',
    '23/5:00': 'Expression 23/5:00',
    // Certain days of the month or of the week.
    '*-*-01,15 03:10:00': 'On day 1 and 15, at 03:10',
    '*-*-1..5,20 0/6:00': 'On day 1 to 5 and 20, every 6 hours',
    'Mon *-*-* 08..12:20:00': 'Mondays, every hour from 08:20 to 12:20',
    'mon,Thursday 10:00': 'Mondays and Thursdays, at 10:00',
    'Mon..Fri *:0/30': 'Mondays to Fridays, every 30 minutes',
    Sun: 'Sundays, at 00:00',
    weekly: 'Mondays, at 00:00',
    monthly: 'On day 1, at 00:00',
    ...Object.fromEntries(
      [
        'Mon *-*-01 08:00',
        '*-06-01 08:00',
        '*-*-32 08:00',
        '*-*-0 08:00',
        '*-*-~1 08:00',
        'Mon 25:00',
        'Fri..Mon 08:00',
        'Moon 08:00',
        'Mon 08:00 UTC',
        'Mon 08,12:00',
        'Mon Tue',
        'Mon weekly',
        '*-*-1 Mon 08:00',
        '*-*-1..40 08:00',
        '*-*-5..32 08:00',
      ].map((at) => [at, `Expression ${at}`]),
    ),
  }).map(([at, said], n) => ({ name: `s${n}`, project: 'shop', workflow: 'sort', at, said }))
  const all = await page(scheduled({ entries, aside: [] }))
  all('#research')
  for (const { name, said } of entries) assert.ok(text(all.press({ sch: name })).startsWith(`${name} ${said}. `), `${said}: ${text(all.dialog().innerHTML)}`)
  const at = await page(scheduled({ entries: [{ name: 'odd', project: 'shop', workflow: 'research', at: '*-*-* 00..08:20:00' }], aside: [] }))
  at('#research')
  // After a full stop it begins with a capital letter, after a comma not.
  assert.match(text(at.press({ sch: 'odd' })), /^odd Every hour from 00:20 to 08:20\. /)
  assert.match(text(at.press({ ask: '' })), /odd, every hour from 00:20 to 08:20/)
})

test('without the token there is no button, and why the settings were not read or were refused is said', async () => {
  const view = scheduled({ token: undefined, failed: 'the settings file is not YAML at line 3' })
  view.host.problems = ['an edit of the settings was refused: Schedule often: <why>']
  const at = await page(view)
  const shown = text(at('#research'))
  assert.match(shown, /the settings file is not YAML at line 3/)
  assert.match(shown, /an edit of the settings was refused: Schedule often: <why>/)
  assert.doesNotMatch(shown, /Take up again|Put back/)
  assert.doesNotMatch(at.press({ sch: 'often' }) + at.byId('sact').innerHTML, /data-s(pause|edit|delete)/)
  const unknown = await page({ ...scheduled(), schedules: [], schedulesUnknown: true })
  assert.doesNotMatch(text(unknown('#research')), /Not read by the Host yet/)
  const bare = await page(made())
  bare('#research')
  assert.doesNotMatch(bare.press({ sch: 'shop-formats' }), /data-s(pause|edit|delete)/)
})

test('the dialog changes to a picked cadence at the minutes of today, after the next times were shown', async () => {
  const sent: any[] = []
  let refuse = true
  const at = await page(scheduled(), {
    schedule: async (body) => {
      sent.push(body)
      if (refuse) return { status: 422, body: { refused: 'the expression never elapses <x>' } }
      return { status: 200, body: body.do === 'check' ? { times: ['2026-01-15T09:05:00.000Z', '2026-01-15T12:05:00.000Z', '2026-01-15T15:05:00.000Z'] } : {} }
    },
  })
  at('#research')
  at.press({ sch: 'often' })
  assert.match(at.byId('sact').innerHTML, /data-spause[\s\S]*data-sedit[\s\S]*data-sdelete/)
  const form = () => at.byId('sact').innerHTML
  at.press({ sedit: '1' })
  assert.match(form(), /<option value="m15" selected>/)
  assert.match(form(), /id="reports"[^>]*min="1"[^>]*value="4"/)
  const set = (values: Record<string, string>) => {
    for (const [id, value] of Object.entries(values)) at.byId(id).value = value
  }
  set({ cad: 'h3', reports: '4' })
  at.press({ scheck: '1' })
  assert.equal(text(at.byId('next').innerHTML), 'Asking…')
  await at.settle()
  assert.match(text(at.byId('next').innerHTML), /never elapses <x>/)
  assert.doesNotMatch(at.byId('next').innerHTML, /data-ssave|<x>/)
  refuse = false
  // What a check shows is brought into sight, with its Save.
  const brought: unknown[] = []
  Object.assign(at.byId('next'), { scrollIntoView: (how: unknown) => brought.push(how) })
  at.press({ scheck: '1' })
  await at.settle()
  assert.equal(brought.length, 1)
  for (const [cad, expected] of [
    ['m30', '*-*-* *:05/30:00'],
    ['h1', '*-*-* *:05:00'],
    ['h3', '*-*-* 0/3:05:00'],
    ['daily', '*-*-* 07:45:00'],
    ['custom', 'Sun 10:00'],
    ['m15', '*:5/15'],
  ] as const) {
    set({ cad, time: '07:45', expr: ' Sun 10:00 ' })
    at.press({ scheck: '1' })
    await at.settle()
    assert.deepEqual(sent.at(-1), { token: 't1', do: 'check', at: expected }, cad)
  }
  assert.match(text(at.byId('next').innerHTML), /09:05.*12:05.*15:05.*Save/)
  // Also when the answer comes after the form was edited.
  at.press({ scheck: '1' })
  at.emit('input', { id: 'reports', dataset: {} })
  await at.settle()
  assert.equal(at.byId('next').innerHTML, '')
  at.press({ scheck: '1' })
  await at.settle()
  // What is typed after the check takes the button away, so that Save is of what was shown.
  at.emit('input', { id: 'reports', dataset: {} })
  assert.equal(at.byId('next').innerHTML, '')
  set({ reports: '' })
  at.press({ scheck: '1' })
  await at.settle()
  set({ cad: 'h12' })
  at.press({ ssave: '1' })
  await at.settle()
  assert.deepEqual(sent.at(-1), { token: 't1', do: 'change', name: 'often', at: '*:5/15', reports: null, was: { at: '*:5/15', reports: 4 } })
  assert.equal(at.dialog().open, false)
  assert.match(text(at('#research')), /Saved\. The Host takes it over within seconds\./)

  // A step of hours that begins later than midnight goes on from the same hour, as far as the new step can hold it.
  at.press({ sch: 'five' })
  at.press({ sedit: '1' })
  for (const [cad, expected] of [
    ['h3', '*-*-* 2/3:00:00'],
    ['h12', '*-*-* 2/12:00:00'],
    ['h2', '*-*-* 0/2:00:00'],
  ] as const) {
    set({ cad })
    at.press({ scheck: '1' })
    await at.settle()
    assert.equal(sent.at(-1).at, expected)
  }
  // What the browser cannot read as a number is not an empty field.
  at.press({ sch: 'often' })
  at.press({ sedit: '1' })
  const before = sent.length
  // The answer to an earlier check, which comes after, does not stand in its place.
  at.press({ scheck: '1' })
  Object.assign(at.byId('reports'), { value: '', validity: { badInput: true } })
  at.press({ scheck: '1' })
  await at.settle()
  assert.equal(sent.length, before + 1)
  assert.match(text(at.byId('next').innerHTML), /Reports is not a number/)
})

test('the dialog pauses at once and deletes after a second press; a row takes up and puts back; System is read again', async () => {
  const sent: any[] = []
  let answer = { status: 200, body: {} as object }
  const view = scheduled()
  const at = await page(view, { schedule: async (body) => (sent.push(body), answer) })
  at('#research')
  at.press({ sch: 'often' })
  at.press({ spause: '1' })
  await at.settle()
  assert.deepEqual(sent, [{ token: 't1', do: 'pause', name: 'often' }])
  assert.equal(at.dialog().open, false)
  view.host.problems = ['an edit of the settings was refused: the new reason']
  await at.later()
  assert.match(text(at.byId('view').innerHTML), /the new reason/)

  at.press({ sch: 'often' })
  at.press({ sdelete: '1' })
  assert.equal(sent.length, 1)
  // It names no file.
  assert.match(
    text(at.byId('sact').innerHTML),
    /^Delete this Schedule\? It is kept aside and can be put back from this page, and its Questions, its state and its Works stay\./,
  )
  at.press({ skeep: '1' })
  await at.settle()
  assert.equal(sent.length, 1, '"Keep it" deletes nothing')
  assert.match(at.byId('sact').innerHTML, /data-sdelete/)
  at.press({ sdelete: '1' })
  at.press({ ssure: '1' })
  await at.settle()
  assert.deepEqual(sent.at(-1), { token: 't1', do: 'delete', name: 'often' })

  at.press({ sback: 'i1' })
  await at.settle()
  assert.deepEqual(sent.at(-1), { token: 't1', do: 'restore', id: 'i1' })
  answer = { status: 422, body: { refused: 'the name has an entry again' } }
  at.press({ sback: 'i2' })
  await at.settle()
  assert.deepEqual(at.line(), ['Put back gone Not done: the name has an entry again.'])
  at.press({ sch: 'often' })
  at.press({ spause: '1' })
  await at.settle()
  assert.match(text(at.byId('swhy').textContent), /Not done: the name has an entry again\./)
  assert.equal(at.dialog().open, true)
  assert.equal(at.line().length, 1, 'what the dialog says is not said on the page too')

  // A check that the server refuses after it was started again: the page reads the new token by itself.
  Object.assign(view.settings, { token: 't2' })
  answer = { status: 403, body: { refused: 'this page was started again' } }
  at.press({ sedit: '1' })
  assert.equal(at.byId('swhy').textContent, '', '"Not done" goes with the next press')
  for (const [id, value] of Object.entries({ cad: 'm30', time: '', reports: '4' })) at.byId(id).value = value
  at.press({ scheck: '1' })
  await at.settle()
  at.press({ scheck: '1' })
  assert.equal(sent.at(-1)!.token, 't2')
})

test('the line of a saved press goes once a later read shows what the Host took over or why it refused', async () => {
  const saved = /Saved\. The Host takes it over within seconds\./
  const view = scheduled()
  const at = await page(view, { schedule: async (body) => ({ status: 200, body: body.do === 'check' ? { times: [AT] } : {} }) })
  const shown = () => text(at.byId('view').innerHTML)
  const read = async () => {
    at.press({ now: '1' })
    await at.settle()
  }
  const press = async (data: Record<string, string>) => {
    at.press({ sch: 'often' })
    at.press(data)
    await at.settle()
  }
  const [one] = view.schedules
  const names = (...list: string[]) => {
    view.schedules = list.map((name) => ({ ...one!, name }))
  }
  at('#research')
  // A pause: until the Host no longer lists the Schedule, however often it is read.
  names('often')
  await press({ spause: '1' })
  view.at = '2026-01-15T09:01:00.000Z'
  await read()
  assert.match(shown(), saved)
  names()
  await read()
  assert.doesNotMatch(shown(), saved)
  // A restore: until the Host lists it.
  at.press({ sback: 'i1' })
  await at.settle()
  await read()
  assert.match(shown(), saved)
  names('resting')
  await read()
  assert.doesNotMatch(shown(), saved)
  // A refusal that was there before the press says nothing of it; a new one does.
  view.host.problems = ['an edit of the settings was refused: an old one']
  await read()
  names('often')
  await press({ spause: '1' })
  await read()
  assert.match(shown(), saved)
  view.host.problems = ['an edit of the settings was refused: the new one']
  await read()
  assert.doesNotMatch(shown(), saved)
  assert.match(shown(), /the new one/)
  // A change shows in nothing that the Host says, so a second read of System after it, with no refusal, is the sign.
  at.press({ sch: 'often' })
  at.press({ sedit: '1' })
  for (const [id, value] of Object.entries({ cad: 'h3', time: '', reports: '4' })) at.byId(id).value = value
  at.press({ scheck: '1' })
  await at.settle()
  at.press({ ssave: '1' })
  await at.settle()
  await read()
  assert.match(shown(), saved)
  // Not a view that is given while System is read again: it can be older than the change.
  Object.assign(view, { at: '2026-01-15T09:02:00.000Z', reading: true })
  await read()
  assert.match(shown(), saved)
  Object.assign(view, { reading: undefined })
  await read()
  assert.doesNotMatch(shown(), saved)
})

test('the read after a write counts from the end of the read that the write began, however long that takes', async () => {
  const view: any = scheduled()
  const at = await page(view, { schedule: async () => ({ status: 200, body: {} }) })
  at('#research')
  view.reading = true
  at.press({ sch: 'often' })
  at.press({ spause: '1' })
  await at.settle()
  await at.later()
  assert.deepEqual(at.delays, [3000, 3000])
  delete view.reading
  await at.later()
  assert.deepEqual(at.delays.slice(2), [6000])
  // It reads again and begins no further one.
  const before = at.views()
  view.at = '2026-01-15T09:01:00.000Z'
  await at.later()
  assert.deepEqual([at.views(), at.timers.length, at.viewed().at(-1)], [before + 1, 0, 'view.json?refresh'])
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

test('the address of Health, of Accounts and of a Project opens the page that holds what it held', async () => {
  const shown = filtered()
  for (const opened of ['by a link', 'at the start']) {
    const open = async (hash: string) => {
      const at = await page(shown, opened === 'at the start' ? { hash } : {})
      if (opened === 'by a link') at.go(hash)
      return at
    }
    for (const old of ['#health', '#system']) {
      const system = await open(old)
      assert.equal(system.location.hash, '#home', opened)
      assert.match(system.byId('view').innerHTML, /<section id="system"><h2>System<\/h2>/, opened)
    }
    const quota = await open('#accounts')
    assert.equal(quota.location.hash, '#home', opened)
    assert.match(quota.byId('view').innerHTML, /<section id="quota" tabindex="-1"><h2>Quota used<\/h2>/, opened)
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
  const shown: any = { ...made(undefined, names({ 'codex/1': { label: 'Old' } })), write: 'made-up', reading: true }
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
  // An answer that says nothing new does not draw the page again, so that an open list of a filter stays open.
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
  assert.match(text(at.byId('view').innerHTML), /New – , back/)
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
  assert.match(text(at()), /^All quiet /)
  at.seen(false)
  gate.held = new Promise(() => {})
  at.passTo('2026-01-15T10:00:00.000Z')
  at.seen(true)
  assert.equal(at.byId('sync').textContent, 'Updated 09:00 · Reading…')
  assert.deepEqual([at.byId('old').hidden, at.byId('old').textContent], [false, 'This is 1 h old.'])
  assert.match(text(at.byId('view').innerHTML), /^Not known what waits To check /)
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
    'main{padding:calc(28px + env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) calc(80px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}',
    '#sync{top:calc(6px + env(safe-area-inset-top))}',
    '#tabs a[aria-current]{color:var(--ink);font-weight:600}',
    'html:has(dialog[open]),html:has(dialog[open]) body{overflow:hidden}',
    'dialog{--x:max(16px,env(safe-area-inset-right),env(safe-area-inset-left));margin:auto 0 0;width:100%;max-width:100%;',
    'max-height:calc(100dvh - env(safe-area-inset-top) - 24px)',
    'overscroll-behavior:contain}',
    'padding-bottom:calc(16px + env(safe-area-inset-bottom));',
    'dialog .act{position:sticky;bottom:calc(-16px - env(safe-area-inset-bottom));',
    '#find{flex:1 0 100%;max-width:none}',
    '.bar :is(input,select,button){min-height:44px}',
    '#tabs a{flex:1;',
    'dialog .act button{width:100%}',
    'padding:10px 0 calc(10px + env(safe-area-inset-bottom));max-width:none;',
  ])
    assert.ok(phone.includes(rule), rule)
  const finger = under('(pointer:coarse)')
  for (const rule of [
    'button,.it,.q,.acc,.card,select,input,aside a,:is(#view,#dlg) summary{min-height:44px}',
    ':is(#view,#dlg) a[href]{display:inline-flex;align-items:center;min-height:44px;min-width:44px}',
    '.work details summary{padding:10px 0}',
  ])
    assert.ok(finger.includes(rule), rule)
  // A field is at least 16 px at every width, so that Safari does not zoom in on it.
  assert.ok(phone.includes('--field:1rem}') && finger.includes('--field:1rem}'))
  // Tasks, Research and Home take the width of the window, a row is one line, and a dialog is as high as the window.
  const wideLayout = under(WIDE)
  for (const rule of [
    '.cols.two{grid-template-columns:minmax(360px,2fr) minmax(0,3fr)}',
    '\n#view .it:not(.new) .t{display:block;white-space:nowrap;text-overflow:ellipsis}',
    '\n.stack{table-layout:fixed}.stack :is(th,td){padding-right:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '\ndialog{margin:0 0 0 auto;',
    'height:100dvh;max-height:none;',
  ])
    assert.ok(wideLayout.includes(rule), rule)
  // The facts of a task stand beside its Works only where its own column has the room, whatever the window is, and nothing caps it.
  const [, beside] =
    /\.two>\.pane\{[^}]*container-type:inline-size\}[\s\S]*?@container \(min-width:(\d+)px\)\{\s*\.opened\{display:grid;grid-template-columns:minmax\(0,1fr\) 220px;/.exec(
      wideLayout,
    )!
  assert.equal(beside, '860')
  assert.match(wideLayout, /\.opened>\.facts\{grid-area:1 \/ 2;position:sticky;top:0;[^}]*border-left:1px solid var\(--line\)\}/)
  assert.doesNotMatch(wideLayout, /max-width:760px|\.two>\.pane>\*/)
  assert.match(declared('.facts'), /^display:flex;flex-wrap:wrap;/)
  assert.match(declared('.frame'), /^overflow:auto;/)
  // An older browser drops a height in `dvh`: without the same in `vh` before it a long dialog or column would not scroll.
  const heights = [...wideLayout.matchAll(/([\w-]+:[^;{}]*\ddvh[^;{}]*)/g)].map(([, one]) => one!)
  assert.equal(heights.length, 3)
  for (const one of heights) assert.ok(wideLayout.includes(`${one.replace('dvh', 'vh')};${one}`), one)
  // An insight in the pane of Research is read whole, there and in the list; a pull request and a failed Work are cut.
  assert.ok(STYLE.includes('#view .full .t{display:block}'))
  for (const rule of [
    '#view .full:not(.new)>span:first-of-type:not(.t){display:block}#view .full:not(.new) .t{white-space:normal}#view .full .t+.d{max-width:none;',
    // Only what is a block of its own is as wide as its column, so that a line of it ends in "…" there.
    '\n#pulls-in .li>div:first-child,#view .acc>span{display:block;max-width:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  ])
    assert.ok(wideLayout.includes(rule), rule)
  // In every window a pull request is its title, its state below it and the button beside both, as close as another row of two lines.
  const room = /padding:5px (?:0|12px)(?:;|$)/
  for (const row of ['#pulls-in .li', '.acc']) {
    assert.match(declared(row), room, row)
    assert.match(declared(row), /line-height:1\.35(?:;|$)/, row)
  }
  assert.match(declared('#pulls-in .li'), /^display:grid;grid-template-columns:minmax\(0,1fr\) auto;gap:0 16px;/)
  assert.match(declared('#pulls-in .li>button'), /^grid-area:1 \/ 2 \/ span 2;margin:-3px 0$/)
  // Under a finger the number is no wider than its digits, and 44 px high without moving the lines apart, also where a line is cut.
  assert.equal(declared('#pulls-in .li>div:first-child>a[href]', finger), 'display:inline;min-width:0;padding-block:14px')
  assert.equal(declared('#pulls-in .li>div:first-child', finger), 'padding-block:14px;margin-block:-14px')
  // So is that of a task among its facts, so that its value stands on the line of the others; one in a fold has a line of its own.
  assert.equal(declared(':is(#view,#dlg) .facts dd>a[href]', finger), 'display:inline;padding:14px 5px;margin:0 -5px')
  // Home: the list, what was chosen, and quota and System below that, which scroll together; from 1320 px on they are a column of their own.
  const three = wideLayout.indexOf('@media(min-width:1320px){')
  const [below, above] = [wideLayout.slice(0, three), wideLayout.slice(three)]
  const [, list] =
    /\.cols\.home\{grid-template-columns:minmax\((\d+)px,2fr\) minmax\(0,3fr\)\}\s*\.beside\{overflow:auto\}\.beside \.lane\{overflow:visible;/.exec(below)!
  const [, first, last] =
    /^[^{]*\{\s*\.cols\.home\{grid-template-columns:minmax\((\d+)px,5fr\) minmax\(0,7fr\) minmax\((\d+)px,3\.6fr\)\}\s*\.beside\{display:contents\}\.beside \.lane\{overflow:auto;border-left:1px solid var\(--line\)\}/.exec(
      above,
    )!
  const [, meter, percent] = /\n\.q\{display:grid;grid-template-columns:minmax\(0,1fr\) (\d+)px (\d+)em;/.exec(STYLE)!
  // The narrowest of these columns leaves room for the name of an Account, and for "Merge PR 41?" (121 px) beside "10 days ago" (75 px) and a dot.
  assert.ok(Number(last) - 40 - Number(meter) - Number(percent) * 13 - 24 >= 100, 'the name of an Account')
  for (const narrow of [list, first]) assert.ok(Number(narrow) - 40 - 20 - 24 - 75 >= 121 * 1.1, 'a question')
  // A title of the table is underlined under the pointer and the keyboard alone, and "Why" is dim.
  for (const rule of ['#view .stack .task:not(:hover,:focus-visible){text-decoration:none}', '.stack td:nth-child(4){color:var(--dim)}'])
    assert.ok(wideLayout.includes(rule), rule)
  // The width of each column in a window, where the others leave the rest to "Why".
  const [common, roomy] = wideLayout.split('@media(min-width:1100px){') as [string, string]
  const sizes = (wide: number) => {
    // Beside the rail, with the room at both sides of a column.
    const room = wide - 86 - 40
    const unit = { '%': room / 100, rem: 16, vw: wide / 100, px: 1 }
    const set = new Map(
      [...(wide < 1100 ? common : common + roomy).matchAll(/\.stack th:nth-child\((\d)\)\{width:(?:calc\()?([^{}]*?)\)?\}/g)].map(([, column, size]) => [
        Number(column),
        [...size!.matchAll(/(?:(-) )?([\d.]+)(%|rem|vw|px)/g)].reduce(
          (sum, [, less, n, u]) => sum + (less ? -1 : 1) * Number(n) * unit[u as keyof typeof unit],
          0,
        ),
      ]),
    )
    assert.deepEqual([...set.keys()].sort(), [1, 2, 3, 5, 6])
    set.set(
      4,
      [...set.values()].reduce((left, one) => left - one, room),
    )
    return [1, 2, 3, 4, 5, 6].map((column) => set.get(column)!)
  }
  for (const wide of [821, 1000, 1099, 1100, 1101, 1440, 1920, 2560]) {
    const [name, state, project, why, worker, due] = sizes(wide) as [number, number, number, number, number, number]
    assert.ok(why >= 150, `Why has ${why} px at ${wide}`)
    assert.ok(name > Math.max(state, project, why, worker, due), `the name has ${name} px at ${wide}: ${sizes(wide)}`)
    // "In progress" (78 px at 14 px a letter) and "Before 30 Sept" (105 px), the longest of the months, are whole in letters 10% wider too.
    assert.ok(state - 16 >= 78 * 1.1 && due - 16 >= 105 * 1.1, `${state}, ${due}`)
    // From 1100 px on so are a Project of 12 letters beside its dot and "claude-code/1" (80 px) in the ground of a tag.
    if (wide >= 1100) assert.ok(project - 16 - 16 >= 78 * 1.1 && worker - 16 - 18 >= 80 * 1.1, `${project}, ${worker}`)
  }
  // The two columns of Tasks have the class `two`, and there a long title goes on below.
  for (const one of ['.two>:first-child', '.two>:last-child']) assert.equal(declared(one), '', one)
  // The list of a phone is one column of whole rows, and neither it nor the row of the field scrolls sideways.
  for (const rule of [
    '\n#view .g .card{display:flex;',
    // A step is one line too, and the line of its ring is the grey of the other lines.
    '.step>summary{display:flex;align-items:center;',
  ])
    assert.ok(STYLE.includes(rule), rule)
  assert.doesNotMatch(STYLE, /overflow-x:(auto|scroll)/)
  assert.ok(STYLE.includes('.row{display:flex;flex-wrap:wrap;'))
  assert.doesNotMatch(STYLE, /\.bar[^{}]*\{[^}]*nowrap/)
  // At every width: what must not break, what only a screen reader has, the round buttons, a row of Home of at most two
  // lines, and the heading of a dialog that stays with the button that closes it.
  for (const rule of [
    '\n.keep{white-space:nowrap}',
    '\n.rw{position:absolute;width:1px;height:1px;overflow:hidden;',
    '\n.round{flex:none;display:inline-grid;place-items:center;width:44px;height:44px;padding:0;border-radius:50%}',
    '\n:is(.it,.card) .t{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;',
    '.it .t:not(:last-child){-webkit-line-clamp:1}',
    '.an .t:not(:last-child){-webkit-line-clamp:2}',
    '.it .d{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    ':is(#view,#dlg) a.it[href]{display:flex;',
    '\n:is(#dlg,.home) .say a[href]{display:inline;padding:14px 5px;margin:0 -5px}',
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
  const [wide, narrow] = SOURCE.split('@media(max-width:820px)') as [string, string]
  assert.match(wide, /body\{[^}]*grid-template-columns:86px minmax\(0,1fr\)/)
  // The menu has the rail but for 4 px at each side.
  assert.match(wide, /\}aside a\{width:78px;/)
  // No width of its own for the content.
  assert.doesNotMatch(SOURCE, /main[^{}]*\{[^}]*(max-width|margin:0 auto)|classList\.toggle\('wide'/)
  // Lists stand in as many columns as fit; one on a phone.
  assert.match(wide, /\.box\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,\d+px\),1fr\)\)/)
  assert.match(wide, /:where\(([^)]*)\)\{max-width:var\(--measure\)\}/)
  const kept = /:where\(([^)]*)\)\{max-width:var\(--measure\)\}/.exec(wide)![1]!.split(',')
  for (const one of ['p', 'li', 'h1', 'h2', 'h3', '.li>div', '.acc>span', '.note', '.card', '.text']) assert.ok(kept.includes(one), one)
  // A line of about 80 characters, and columns that a window of a computer holds side by side.
  const measure = Number(/--measure:(\d+)em\}/.exec(wide)![1])
  assert.ok(measure >= 25 && measure <= 40, `${measure}em`)
  const least = [...wide.matchAll(/minmax\(min\(100%,(\d+)px\),1fr\)/g)].map(([, px]) => Number(px))
  assert.equal(least.length, 1)
  for (const px of least) assert.ok(px >= 280 && px <= 480, `${px}px`)
  // A width holds no inline text.
  assert.match(wide, /\.text\{display:block\}/)
  // A size follows the one that the reader chose in the browser.
  assert.doesNotMatch(wide + narrow, /font(-size)?:(?!clamp)[^;}]*\b1[3-9]px/)
  // A tag and a summary line wrap a long word, and no variable stays unused.
  const rule = /\.tag\{[^}]*\}/.exec(SOURCE)![0]
  assert.doesNotMatch(rule, /nowrap/)
  assert.match(rule, /overflow-wrap:anywhere/)
  assert.match(/\.sum\{[^}]*\}/.exec(SOURCE)![0], /overflow-wrap:anywhere/)
  for (const [, name] of SOURCE.matchAll(/(--[\w-]+):/g)) assert.ok(SOURCE.includes(`var(${name})`), name)
  // The buttons that merge and that open Review are readable in both schemes.
  const [, ground, ink] =
    /dialog :is\(\.main,\[data-merge\]\),\.home \.main\{background:var\((--\w+)\);border-color:var\(\1\);color:var\((--\w+)\);font-weight:600\}/.exec(SOURCE)!
  const light = (hex: string) =>
    [1, 3, 5]
      .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0)
  const schemes = [...SOURCE.matchAll(/\{color-scheme:(?:light|dark);([^}]*)\}/g)].map(
    ([, set]) => new Map(set!.split(';').map((one) => one.split(':') as [string, string])),
  )
  assert.equal(schemes.length, 3)
  for (const colors of schemes) {
    const [a, b] = [light(colors.get(ground!)!), light(colors.get(ink!)!)]
    assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, `${colors.get(ground!)} on ${colors.get(ink!)}`)
  }
  // A field in view stands above the bar of pages.
  assert.match(phone, /\nhtml\{scroll-padding-bottom:calc\(64px \+ env\(safe-area-inset-bottom\)\)\}/)
  // The buttons and fields of the dialog of a Schedule are large, without `:has`, which drops the whole rule in a browser that does not know it.
  assert.ok(STYLE.includes('@media(pointer:coarse),(max-width:500px){#sact button,#sact input,#sact select,#sact~.end2 button{min-height:44px}}'))
  // And those of its Questions, and of the form of a new one.
  assert.ok(
    STYLE.includes(
      '@media(pointer:coarse),(max-width:500px){#qlist :is(button,summary),#qlist~.end2 button,#qform :is(button,summary,input,select),#qform~.end2 button{min-height:44px}}',
    ),
  )
  // The line of the outcomes stands at the end of the window, above the bar of a phone, and covers at most a third of it.
  assert.match(SOURCE, /<\/main>\n<div id="foot"><div id="told" role="status"><\/div><nav id="tabs"/)
  for (const rule of [
    '#foot{position:fixed;left:86px;right:0;bottom:0;z-index:3}',
    '#told{max-height:33dvh;overflow:auto;',
    'html:has(#told p){scroll-padding-bottom:50dvh;& main{padding-bottom:50dvh}}',
    '\n#foot{left:0}\n',
  ])
    assert.ok(SOURCE.includes(rule), rule)
  assert.match(STYLE, /\.field\{[^}]*max-width:none/, 'the fields of a new Question take the width of the dialog')
})

test('the one button of Research asks a question for the Project chosen in its form, which folds what is filled in, sends what was typed and keeps it when refused', async () => {
  const sent: any[] = []
  let answer: { status: number; body: object } = { status: 422, body: { refused: 'goal: empty <x>' } }
  let release: (() => void) | undefined
  let held: Promise<void> | undefined
  const at = await page(scheduled(), {
    schedule: async (body) => {
      sent.push(body)
      await held
      return body.do === 'check' ? { status: 200, body: { times: [AT] } } : answer
    },
  })
  const research = at('#research')
  assert.match(research, /^<div class="top"><h1>Research<\/h1><button id="plus" class="round" data-ask="" aria-label="Ask a question"/)
  assert.equal(research.split('data-ask').length, 2)
  const form = at.press({ ask: '' })
  assert.match(form, /<select id="qproject"><option selected>shop<\/option><option>library<\/option><\/select>/)
  const [open, folded] = form.split(/<details><summary[^>]*>Already filled in<\/summary>/) as [string, string]
  const fields = (html: string) => [...html.matchAll(/<(?:input|textarea|select) id="(\w+)"/g)].map(([, id]) => id)
  assert.deepEqual(fields(open), ['qproject', 'qtitle', 'qgoal', 'qdecides'])
  assert.deepEqual(fields(folded.split('</details>')[0]!), ['qevidence', 'qcontext', 'qconstraints', 'qin', 'qname', 'cad', 'time', 'expr'])
  assert.match(text(form), /The text goes to outside websites, so put nothing private in it\./)
  // What need not be filled in stands there, and is right as it is.
  assert.match(form, /id="qevidence"[^>]*>Official documentation[^<]+<\/textarea>/)
  assert.match(form, /id="qcontext"[^>]*>This brief is complete: you have no access to any file of the asker beyond the public pages named here\.<\/textarea>/)
  assert.match(form, /id="qconstraints"[^>]*>Cite only pages you opened[\s\S]*700 words[\s\S]*<\/textarea>/)
  for (const id of ['qtitle', 'qgoal', 'qdecides']) assert.match(form, new RegExp(`id="${id}"(?:(?!>)[\\s\\S])*>(</textarea>)?<`), id)
  // The research Schedules of the Project, and a new one.
  assert.match(form, /<select id="qin"><option value="often">often[^<]*<\/option><option value="">A new Schedule<\/option><\/select>/)
  assert.match(form, /id="qnew" hidden/)
  const set = (values: Record<string, string>) => {
    for (const [id, value] of Object.entries(values)) at.byId(id).value = value
  }
  const typed = { qtitle: 'Which?', qgoal: 'Open it.', qdecides: 'That.', qevidence: 'Manuals.', qcontext: 'Alone.', qconstraints: 'Short.', qin: 'often' }
  set(typed)
  at.byId('dlg').innerHTML += 'as typed'
  at.press({ qsend: '1' })
  await at.settle()
  const brief = { title: 'Which?', goal: 'Open it.', decides: 'That.', evidence: 'Manuals.', context: 'Alone.', constraints: 'Short.' }
  assert.deepEqual(sent, [{ token: 't1', do: 'ask', project: 'shop', schedule: 'often', ...brief }])
  assert.equal(at.byId('swhy').textContent, 'Not done: What to look at: empty <x>.')
  assert.match(at.byId('dlg').innerHTML, /as typed$/)

  // A new Schedule, at a picked cadence; the fields of the other choice are not drawn anew.
  for (const [value, hidden] of [
    ['often', true],
    ['', false],
  ] as const) {
    at.emit('change', { id: 'qin', value, dataset: {} })
    assert.equal(at.byId('qnew').hidden, hidden, value)
  }
  set({ qin: '' })
  for (const [cad, time, expr, expected] of [
    ['h3', '08:00', '', '*-*-* 0/3:00:00'],
    ['daily', '07:45', '', '*-*-* 07:45:00'],
    ['custom', '', ' Sun 10:00 ', 'Sun 10:00'],
  ] as const) {
    set({ qname: ' retries ', cad, time, expr })
    at.press({ qsend: '1' })
    await at.settle()
    assert.deepEqual(sent.at(-1), { token: 't1', do: 'ask', project: 'shop', added: { name: 'retries', at: expected }, ...brief }, cad)
  }
  // Editing the cadence in this form is no error without the list of times of "Change".
  at.emit('input', { id: 'cad', value: 'daily', dataset: {} })
  assert.equal(at.byId('ftime').hidden, false)

  // Two presses send one Question; the answer says when it is asked first.
  answer = { status: 200, body: { name: '<i>', at: AT, before: 2 } }
  held = new Promise<void>((resolve) => (release = resolve))
  const before = sent.length
  at.press({ qsend: '1' })
  at.press({ qsend: '1' })
  release!()
  await at.settle()
  assert.equal(sent.length, before + 1)
  assert.match(text(at.dialog().innerHTML), /Question added.*Schedule <i> fires next at 09:00\. 2 Questions stand before it in its turn\./)
  assert.ok(!at.dialog().innerHTML.includes('<i>'))
  answer = { status: 200, body: { name: 'often', before: 1 } }
  at.press({ ask: '' })
  at.press({ qsend: '1' })
  await at.settle()
  assert.match(text(at.dialog().innerHTML), /fires next at an unknown time\. 1 Question stands before it/)
  answer = { status: 200, body: { name: 'often', at: AT, before: 0 } }
  at.press({ ask: '' })
  at.press({ qsend: '1' })
  await at.settle()
  assert.match(text(at.dialog().innerHTML), /fires next at 09:00 and asks it then, unless its last Work still runs\.( Close)?$/)
  // One whose directory already holds Questions asks them too.
  for (const [there, says] of [
    [2, / still runs\. Its directory already held 2 Questions, which it asks too\./],
    [1, /held 1 Question, which/],
  ] as const) {
    answer = { status: 200, body: { name: 'retries', at: AT, before: 0, there } }
    at.press({ ask: '' })
    at.press({ qsend: '1' })
    await at.settle()
    assert.match(text(at.dialog().innerHTML), says)
  }
})

test('another Project is chosen in the form with all that was typed and in its place, a Question goes to the one the field shows, and the one last chosen is the first in the next form; one without a research Schedule is asked for a new one, and without the token nothing is asked', async () => {
  const storage = new Map<string, string>()
  const sent: any[] = []
  const view = scheduled()
  const at = await page(view, { storage, schedule: async (body) => (sent.push(body), { status: 422, body: { refused: 'no' } }) })
  at('#research')
  at.press({ ask: '' })
  at.emit('input', { id: 'qgoal', value: 'A long goal.', dataset: {} })
  // A read that comes while the form is open takes the Project out of the list.
  view.settings.workspaces = ['shop']
  view.settings.entries = view.settings.entries.filter(({ project }) => project === 'shop')
  at.press({ now: '1' })
  await at.settle()
  const focused: string[] = []
  Object.assign(at.byId('qproject'), { focus: () => focused.push('qproject') })
  at.emit('change', { id: 'qproject', value: 'library', dataset: {} })
  const projects = (html: string) => [...html.split('</select>')[0]!.matchAll(/<option( selected)?>(\w+)/g)].map(([, on, name]) => name + (on ?? ''))
  at.press({ qsend: /data-qsend="([^"]*)"/.exec(at.dialog().innerHTML)![1]! })
  await at.settle()
  assert.equal(sent[0].project, at.byId('qproject').value)
  assert.deepEqual(projects(at.dialog().innerHTML), ['shop', 'library selected'])
  assert.match(at.dialog().innerHTML, /id="qgoal" rows="4">A long goal\.</)
  assert.deepEqual(focused, ['qproject'])
  const again = await page(scheduled(), { storage })
  again('#research')
  assert.deepEqual(projects(again.press({ ask: '' })), ['library selected', 'shop'])
  // One that the settings do not name as a workspace is not there, also with a research Schedule.
  const some = await page(scheduled({ workspaces: ['shop'] }), { storage })
  some('#research')
  assert.deepEqual(projects(some.press({ ask: '' })), ['shop selected'])
  assert.doesNotMatch((await page(scheduled({ workspaces: [] })))('#research'), /data-ask/)
  const bare = await page(scheduled({ entries: [{ name: 'five', project: 'shop', workflow: 'sort', at: 'daily' }], aside: [] }))
  bare('#research')
  const form = bare.press({ ask: '' })
  // Its name is not filled in, so it is not in the fold.
  assert.ok(form.indexOf('id="qname"') < form.indexOf('<details>'), form)
  assert.match(form, /<select id="qin"><option value="">A new Schedule<\/option><\/select>/)
  assert.doesNotMatch(form, /id="qnew" hidden/)
  for (const view of [scheduled({ token: undefined }), made()]) assert.doesNotMatch((await page(view))('#research'), /data-ask/)
})

test('the dialog of a Schedule lists its Questions, rests and wakes one, and says why not', async () => {
  const sent: any[] = []
  let answer: { status: number; body: object } = { status: 200, body: {} }
  let listing: object = {
    questions: [
      { file: 'b.yml', title: '<b>bold</b> a@example.com' },
      { file: 'a.yml', title: 'second' },
      { file: '<c>.yml', why: 'is not a YAML map' },
    ],
    resting: [
      { file: 'r.yml', title: 'rests' },
      { file: 's.yml', why: 'is not a file' },
    ],
    restingMore: 4,
    more: 3,
  }
  const asked: (string | null)[] = []
  const at = await page(scheduled(), { schedule: async (body) => (sent.push(body), answer), questions: async (name) => (asked.push(name), listing) })
  at('#research')
  at.press({ sch: 'often' })
  await at.settle()
  assert.deepEqual(asked, ['often'])
  const list = () => at.byId('qlist').innerHTML
  assert.match(
    text(list()),
    /<b>bold<\/b> a@example\.com Rest second Rest <c>\.yml is not a YAML map 3 more not shown\. Resting rests Wake s\.yml is not a file Wake 4 more not shown\.$/,
  )
  assert.ok(!/<b>|<c>/.test(list()), list())
  const named = (html: string) => [...html.matchAll(/data-(?:qrest|qwake|sback)="[^"]*" aria-label="([^"]*)"/g)].map(([, name]) => plain(name!))
  assert.deepEqual(named(list()), ['Rest <b>bold</b> a@example.com', 'Rest second', 'Wake rests', 'Wake s.yml'])
  assert.deepEqual(named(at.byId('view').innerHTML), ['Take up again resting', 'Put back gone'])
  // How many rest is said once, beside the cadence, and follows the list.
  assert.match(list(), /<details[^>]*><summary>Resting<\/summary>/)
  assert.equal(at.byId('srest').textContent, '6 questions resting. ')
  assert.doesNotMatch(list(), /<details[^>]* open/)

  at.press({ qrest: 'b.yml' })
  listing = { questions: [{ file: 'a.yml', title: 'second' }], resting: [] }
  await at.settle()
  assert.deepEqual(sent, [{ token: 't1', do: 'rest', name: 'often', file: 'b.yml' }])
  assert.equal(at.dialog().open, true)
  assert.match(text(list()), /^second Rest$/)
  assert.equal(at.byId('srest').textContent, '')
  answer = { status: 422, body: { refused: 'the last Question of a Schedule cannot rest: pause the Schedule instead' } }
  at.press({ qrest: 'a.yml' })
  await at.settle()
  assert.equal(at.byId('swhy').textContent, 'Not done: the last Question of a Schedule cannot rest: pause the Schedule instead.')
  at.press({ qwake: 'r.yml' })
  await at.settle()
  assert.deepEqual(sent.at(-1), { token: 't1', do: 'wake', name: 'often', file: 'r.yml' })

  // With emails hidden, a title holds none; without the token there is no button.
  const hidden = await page(scheduled({ token: undefined }), {
    storage: new Map([['hide-emails', '1']]),
    questions: async () => ({ questions: [{ file: 'b.yml', title: 'ask a@example.com' }], resting: [] }),
  })
  hidden('#research')
  hidden.press({ sch: 'often' })
  await hidden.settle()
  assert.match(text(hidden.byId('qlist').innerHTML), /^ask hidden$/)
  const failed = await page(scheduled(), { questions: async () => ({ failed: 'the directory shop is a link <x>' }) })
  failed('#research')
  failed.press({ sch: 'often' })
  await failed.settle()
  assert.match(failed.byId('qlist').innerHTML, /class="bad">The Questions are not shown: the directory shop is a link &#60;x&#62;/)
})

test('a refusal of a Question stands in the middle of the dialog, at the field it names, in the words of the form, and on the page where another dialog came over it', async () => {
  let why = ''
  let held: Promise<void> | undefined
  const gone = new Set<string>()
  const at = await page(scheduled(), {
    gone,
    schedule: async () => (await held, { status: 422, body: { refused: why } }),
    questions: async () => ({ questions: [{ file: 'a.yml', title: 'a' }], resting: [] }),
  })
  at('#research')
  at.press({ ask: '' })
  const seen: string[] = []
  const stand = (id: string) =>
    Object.assign(at.byId(id), {
      focus: (options: object) => seen.push(`focus ${id} ${JSON.stringify(options)}`),
      append: () => seen.push(`in ${id}`),
      before: () => seen.push(`before ${id}`),
    })
  Object.assign(at.byId('swhy'), { scrollIntoView: (options: object) => seen.push(`scroll ${JSON.stringify(options)}`) })
  for (const id of ['fqgoal', 'qgoal', 'qact', 'qname', 'fqname', 'expr', 'fexpr', 'time', 'ftime', 'cad', 'fcad', 'qin', 'fqin']) stand(id)
  const refused = async (answer: string, cad = 'h3') => {
    why = answer
    at.byId('cad').value = cad
    seen.length = 0
    at.press({ qsend: '1' })
    await at.settle()
    return [at.byId('swhy').textContent, ...seen]
  }
  const centred = 'scroll {"block":"center"}'
  const at_ = (id: string, field = `f${id}`) => [`in ${field}`, `focus ${id} {"preventScroll":true}`, centred]
  assert.deepEqual(await refused('goal: empty; decides: empty'), [
    'Not done: What to look at: empty; What the answer decides: empty.',
    ...at_('qgoal', 'fqgoal'),
  ])
  assert.deepEqual(await refused('Schedule No Good: name must be 1 to 40'), ['Not done: Name of the new Schedule: must be 1 to 40.', ...at_('qname', 'fqname')])
  at.byId('qin').value = 'often'
  assert.deepEqual(await refused('Schedule often: name must be 1 to 40'), ['Not done: Name of the chosen Schedule: must be 1 to 40.', ...at_('qin', 'fqin')])
  at.byId('qin').value = ''
  for (const [cad, word, id] of [
    ['custom', 'Expression', 'expr'],
    ['daily', 'At', 'time'],
    ['h3', 'How often', 'cad'],
  ] as const)
    assert.deepEqual(await refused('at: wrong', cad), [`Not done: ${word}: wrong.`, ...at_(id)], cad)
  // A field in the fold is seen: the fold opens before it has the focus.
  const fold = { open: false }
  Object.assign(at.byId('qevidence'), {
    closest: (selector: string) => (selector === 'details' ? fold : null),
    focus: () => seen.push(`focus in a fold that is ${fold.open ? 'open' : 'closed'}`),
  })
  assert.ok((await refused('evidence: empty')).includes('focus in a fold that is open'))
  // One that names no field stands before the button.
  assert.deepEqual(await refused('the settings file was changed'), ['Not done: the settings file was changed.', 'before qact', centred])
  // What is said of the next press leaves the field that the last answer named.
  Object.assign(at.byId('swhy'), { closest: (selector: string) => (selector === '.field' ? {} : null) })
  seen.length = 0
  at.press({ qsend: '1' })
  assert.deepEqual([at.byId('swhy').textContent, ...seen], ['Sending…', 'before qact'])
  await at.settle()
  // A rest that is refused, too.
  at.press({ sch: 'often' })
  await at.settle()
  seen.length = 0
  at.press({ qrest: 'a.yml' })
  await at.settle()
  assert.ok(seen.includes(centred), seen.join())
  // The field that it names is not in the dialog that stands there then.
  at.press({ ask: '' })
  at.byId('cad').value = 'daily'
  why = 'at: wrong'
  let release!: () => void
  held = new Promise<void>((resolve) => (release = resolve))
  at.press({ qsend: '1' })
  at.press({ sch: 'often' })
  gone.add('cad')
  release()
  await at.settle()
  assert.deepEqual(at.line(), ['Ask a question Not done: At: wrong.'])
})

test('without an answer the page says of no press that it was not done, also where its dialog was closed meanwhile, and reads System again', async () => {
  type Answer = () => Promise<{ status: number; body: object }>
  const none: Answer = async () => {
    throw new TypeError('lost')
  }
  let answer = none
  const send = () => answer()
  const at = await page(
    { ...scheduled(), write: 'made-up' },
    { schedule: send, label: send, questions: async () => ({ questions: [{ file: 'a.yml', title: 'a' }], resting: [] }) },
  )
  const unknown = (why: string, then: string) => `It is not known whether this was done: ${why}. ${then}`
  const twice = 'Pressing again, with nothing changed, adds nothing twice.'
  const look = 'System is read again: look at it before you press again.'
  /** All that the page says under its dialogs, the newest first: only presses whose dialog was gone. */
  const told: string[] = []
  at('#research')
  for (const [lost, why] of [
    [none, 'the dashboard did not answer'],
    [async () => ({ status: 502, body: {} }), 'the dashboard answered 502'],
    [async () => ({ status: 200, body: null as never }), 'the dashboard answered 200'],
  ] as [Answer, string][]) {
    answer = lost
    for (const [open, press, where, then, what] of [
      [{ ask: '' }, { qsend: '1' }, 'swhy', twice, 'Ask a question'],
      [{ sch: 'often' }, { qrest: 'a.yml' }, 'swhy', twice, 'Rest a'],
      [{ sch: 'often' }, { spause: '1' }, 'swhy', look, 'Pause often'],
      [{ acc: 'codex/1' }, { save: 'codex/1' }, 'said', look, 'Label of Codex 1'],
    ] as const) {
      const name = `${what}: ${why}`
      at.press(open)
      await at.settle()
      const before = at.views()
      at.press(press)
      await at.settle()
      assert.deepEqual([at.byId(where).textContent, at.dialog().open, at.viewed().slice(before)], [unknown(why, then), true, ['view.json?refresh']], name)
      assert.deepEqual(at.line(), told, `${name}: told in the dialog alone`)
      // With the dialog closed before the answer it is said in the page.
      at.press(press)
      at.dialog().close()
      await at.settle()
      told.unshift(`${what} ${unknown(why, then)}`)
      assert.deepEqual(at.line(), told, `${name}: its dialog was closed`)
    }
    at.press({ sback: 'i1' })
    await at.settle()
    told.unshift(`Take up again resting ${unknown(why, look)}`)
    assert.deepEqual(at.line(), told, `Take up again: ${why}`)
  }
})

test('the outcome of a press whose dialog was closed stands in a line on every page until it is put away or the same press goes through', async () => {
  const lost = 'It is not known whether this was done: the dashboard did not answer.'
  const answers = [
    [{ status: 422, body: { refused: 'no' } }, undefined],
    [undefined, lost],
  ] as const
  const presses = [
    [{ sch: 'often' }, { spause: '1' }, 'Pause Offers of the week', 'swhy', 'Not done: no.'],
    [{ sch: 'often' }, { qrest: 'a.yml' }, 'Rest Which shop?', 'swhy', 'Not done: no.'],
    [{ ask: '' }, { qsend: '1' }, 'Ask a question: What next?', 'swhy', 'Not done: no.'],
    [{ acc: 'codex/1' }, { save: 'codex/1' }, 'Label of Codex 1', 'said', 'Not saved: no.'],
  ] as const
  for (const [answer, unknown] of answers)
    for (const [open, press, what, where, refused] of presses) {
      const says = `${what} ${unknown ?? refused}`
      const ends: ((well?: boolean) => void)[] = []
      const post = () =>
        new Promise<{ status: number; body: object }>((resolve, reject) => {
          ends.push((well) => (well ? resolve({ status: 200, body: {} }) : answer ? resolve(answer) : reject(new TypeError('lost'))))
        })
      const shown: any = { ...scheduled(), write: 'made-up' }
      shown.schedules.find((x: any) => x.name === 'often').title = 'Offers of the week'
      const at = await page(shown, {
        schedule: post,
        label: post,
        questions: async () => ({ questions: [{ file: 'a.yml', title: 'Which shop?' }], resting: [] }),
      })
      const holds = (lines: string[], step: string) =>
        assert.deepEqual(
          at.line().map((x) => x.replace(/(?<=did not answer\.).*/, '')),
          lines,
          `${says}: ${step}`,
        )
      const start = async () => {
        at('#research')
        at.press(open)
        await at.settle()
        at.byId('qtitle').value = 'What next?'
        at.press(press)
      }
      await start()
      at.press({ close: '1' })
      at.press(open)
      await at.settle()
      assert.match(at.byId(where).textContent, /^The press before is still being sent/)
      ends.shift()!()
      await at.settle()
      // The dialog opened again no longer says that the press is being sent, and says where its outcome is.
      assert.equal(at.byId(where).textContent, 'What came of the press before is told on the page, under this dialog.', says)
      holds([says], 'opened again')
      at.press({ close: '1' })
      holds([says], 'Close')
      // Another press, which goes through or not, and a newer view leave it, on every page and in a window that was out of sight.
      at.press({ sback: 'i2' })
      ends.shift()!()
      await at.settle()
      const other = `Put back gone ${unknown ?? 'Not done: no.'}`
      holds([other, says], 'another press')
      at.press({ sback: 'i2' })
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

test('a dialog opened again before the answer to a press says that it went through, and a list of Questions there is read again', async () => {
  for (const [open, press, what, where] of [
    [{ sch: 'often' }, { spause: '1' }, 'Pause Offers a@example.com', 'swhy'],
    [{ sch: 'often' }, { qrest: 'a.yml' }, 'Rest Which shop?', 'swhy'],
    [{ ask: '' }, { qsend: '1' }, 'Ask a question: What next?', 'swhy'],
    [{ acc: 'codex/1' }, { save: 'codex/1' }, 'Label of Codex 1', 'said'],
  ] as const) {
    let release!: () => void
    const post = () =>
      new Promise<{ status: number; body: object }>((resolve) => (release = () => resolve({ status: 200, body: { name: 'often', before: 0 } })))
    const shown: any = { ...scheduled(), write: 'made-up' }
    shown.schedules.find((x: any) => x.name === 'often').title = 'Offers a@example.com'
    const lists: ((rests: boolean) => void)[] = []
    const at = await page(shown, {
      storage: new Map([['hide-emails', '1']]),
      schedule: post,
      label: post,
      questions: () =>
        new Promise((resolve) => lists.push((rests) => resolve({ questions: rests ? [] : [{ file: 'a.yml', title: 'Which shop?' }], resting: [] }))),
    })
    at('#research')
    at.press(open)
    lists.shift()?.(false)
    await at.settle()
    at.byId('qtitle').value = 'What next?'
    at.press(press)
    at.press({ close: '1' })
    at.press(open)
    await at.settle()
    const dim = new Map<string, boolean>()
    at.found.set(
      /SENDS='([^']*)'/.exec(SCRIPT)![1]!,
      ['qrest', 'spause'].map((kind) => ({ dataset: { [kind]: '1' }, setAttribute: (_: string, on: boolean) => dim.set(kind, on) })),
    )
    release()
    await at.settle()
    assert.equal(at.byId(where).textContent, `This went through: ${what.replace('a@example.com', 'hidden')}`)
    assert.deepEqual(at.line(), [], what)
    if (!('qrest' in press)) continue
    // The list that was asked for before the answer may come after the one that was asked for then.
    assert.equal(lists.length, 2, 'the list is read again')
    // The list that stands there does not hold the press yet, so its buttons wait for the next.
    const stale = () => [dim.get('qrest'), dim.get('spause'), at.byId('qread').textContent]
    assert.deepEqual(stale(), [true, false, 'Reading the Questions… Rest and Wake wait for it.'])
    lists[1]!(true)
    await at.settle()
    assert.deepEqual([dim.get('qrest'), at.byId('qread').textContent], [false, ''])
    lists[0]!(false)
    await at.settle()
    assert.match(at.byId('qlist').innerHTML, /No Question yet/)
  }
})

test('what a press changes in a dialog opened again before its answer leaves the focus where the reader has it', async () => {
  let release!: () => void
  const post = () => new Promise<{ status: number; body: object }>((resolve) => (release = () => resolve({ status: 200, body: { name: 'often', before: 0 } })))
  const again = async (
    open: Record<string, string>,
    press: Record<string, string>,
    held: object,
    prepare: (at: Awaited<ReturnType<typeof page>>, focused: string[]) => void,
  ) => {
    let files = ['a.yml', 'b.yml', 'c.yml']
    const at = await page(scheduled(), {
      schedule: post,
      questions: async () => ({ questions: files.map((file) => ({ file, title: file })), resting: [{ file: 'r.yml', title: 'r' }] }),
    })
    at('#research')
    at.press(open)
    await at.settle()
    at.byId('qtitle').value = 'What next?'
    at.press(press)
    at.press({ close: '1' })
    at.press(open)
    await at.settle()
    const focused: string[] = []
    prepare(at, focused)
    at.focus({ closest: () => null, dataset: {}, ...held })
    files = ['b.yml', 'c.yml']
    release()
    await at.settle()
    return focused
  }
  const inList = (at: Awaited<ReturnType<typeof page>>, focused: string[]) => {
    const list = at.byId('qlist')
    Object.assign(list, {
      querySelectorAll: (selector: string) =>
        [...list.innerHTML.matchAll(new RegExp(`${selector.slice(1, -1)}="([^"]*)"`, 'g'))].map(([, file]) => ({
          dataset: { [selector.slice(6, -1)]: file! },
          focus: () => focused.push(file!),
        })),
      querySelector: (selector: string) => ({ open: true, focus: () => focused.push(selector) }),
    })
  }
  const rest = (held: object) => again({ sch: 'often' }, { qrest: 'a.yml' }, held, inList)
  assert.deepEqual(await rest({ dataset: { qrest: 'b.yml' } }), ['b.yml'])
  assert.deepEqual(await rest({ dataset: { qrest: 'a.yml' } }), ['b.yml'])
  assert.deepEqual(await rest({ dataset: { qwake: 'r.yml' } }), ['r.yml'])
  assert.deepEqual(await rest({ closest: (selector: string) => (selector === '#qlist summary' ? {} : null) }), ['summary'])
  assert.deepEqual(await rest({ dataset: { spause: '1' } }), [])
  // The form is drawn again without what was added, its fold as it was: with the focus in a field, on the fold and on the button.
  for (const what of ['field', 'fold', 'button']) {
    const folds: boolean[] = []
    const held: { id: string; tagName?: string; parentElement?: object; dataset: object } = {
      id: what === 'field' ? 'qgoal' : '',
      dataset: what === 'button' ? { qsend: '1' } : {},
    }
    const form = await again({ ask: '' }, { qsend: '1' }, held, (at, focused) => {
      if (what === 'fold')
        Object.assign(held, {
          id: /<summary(?: id="([^"]*)")?>Already filled in</.exec(at.dialog().innerHTML)![1] ?? '',
          tagName: 'SUMMARY',
          parentElement: { dataset: {} },
        })
      Object.assign(at.byId('qform'), {
        querySelector: () => ({
          get open() {
            return true
          },
          set open(open: boolean) {
            folds.push(open)
          },
        }),
      })
      const takes = (name: string, element: object) => ({
        focus: () => {
          focused.push(name)
          at.focus({ closest: () => null, dataset: {}, ...element })
        },
      })
      at.dialog().querySelector = () => takes('heading', { id: 'dh' })
      if (held.id) Object.assign(at.byId(held.id), takes(what, held))
      else at.found.set('[data-qsend="1"]', takes(what, held) as never)
    })
    assert.deepEqual([form[0], form.at(-1), folds], ['heading', what, [true]])
  }
})

test('an outcome in the line holds no email while emails are hidden, is put away alone, and keeps a focus on its button when another comes', async () => {
  const at = await page({ ...scheduled(), write: 'made-up' }, { schedule: async () => ({ status: 422, body: { refused: 'a@example.com <b>' } }) })
  at('#research')
  at.press({ sback: 'i1' })
  await at.settle()
  assert.deepEqual(at.line(), ['Take up again resting Not done: a@example.com <b>.'])
  const focused: string[] = []
  Object.assign(at.byId('told'), { querySelector: (selector: string) => ({ focus: () => focused.push(selector) }) })
  at.focus({ tagName: 'BUTTON', dataset: { unsay: '1' }, closest: () => null })
  at.press({ sback: 'i2' })
  await at.settle()
  assert.deepEqual([at.line().length, focused], [2, ['[data-unsay="1"]']])
  at.press({ hide: '1' })
  assert.doesNotMatch(at.byId('told').innerHTML, /example|<b>\./)
  assert.match(at.line()[1]!, /hidden/)
  // Each has its own button.
  at.putAway()
  assert.match(at.line().join(), /^Take up again resting Not done: [^,]*$/)
})

test('until its answer a press is said to be sent and a second one is held off, and after the time limit its outcome is not known and presses work again', async () => {
  const sent: any[] = []
  const hang = (body: any) => (sent.push(body), new Promise<never>(() => {}))
  const cases: [string, Record<string, string>, Record<string, string>, string][] = [
    ['pause', { sch: 'often' }, { spause: '1' }, 'swhy'],
    ['delete', { sch: 'often' }, { ssure: '1' }, 'swhy'],
    ['rest', { sch: 'often' }, { qrest: 'a.yml' }, 'swhy'],
    ['ask', { ask: '' }, { qsend: '1' }, 'swhy'],
    ['label', { acc: 'codex/1' }, { save: 'codex/1' }, 'said'],
  ]
  for (const [name, open, press, id] of cases) {
    sent.length = 0
    const at = await page(
      { ...scheduled(), write: 'made-up' },
      { schedule: hang, label: hang, questions: async () => ({ questions: [{ file: 'a.yml', title: 'a' }], resting: [] }) },
    )
    at('#research')
    at.press(open)
    await at.settle()
    const dim: string[] = []
    const selector = /SENDS='([^']*)'/.exec(SCRIPT)?.[1] ?? 'none'
    at.found.set(selector, [{ dataset: press, setAttribute: (...one: string[]) => dim.push(one.join('=')) }])
    const says = () => [at.byId(id).textContent, at.byId(id).className]
    at.press(press)
    assert.deepEqual([says(), dim.at(-1)], [['Sending…', 'd'], 'aria-disabled=true'], name)
    at.press(press)
    await at.settle()
    assert.deepEqual([says()[0], sent.length], ['The press before is still being sent. Press again after its answer.', 1], name)
    // Another dialog says so as well.
    at.dialog().close()
    at.byId(id).textContent = ''
    at.press(open)
    assert.equal(says()[0], 'The press before is still being sent. Press again after its answer.', name)
    at.dialog().close()
    at.press(open)
    await at.overdue()
    assert.deepEqual([dim.at(-1), at.viewed().at(-1)], ['aria-disabled=false', 'view.json?refresh'], name)
    assert.deepEqual(says(), ['What came of the press before is told on the page, under this dialog.', 'bad'], name)
    assert.match(at.line().join(), /It is not known whether this was done/, name)
    // In the dialog that stays open the outcome is told in it.
    at.press(press)
    await at.overdue()
    assert.match(says()[0]!, /^It is not known whether this was done: the dashboard did not answer\./, name)
    assert.deepEqual([says()[1], sent.length], ['bad', 2], name)
  }
  // Every button that sends is dimmed.
  const dimmed = /SENDS='([^']*)'/.exec(SCRIPT)![1]!
  for (const kind of ['save', 'spause', 'ssure', 'ssave', 'sback', 'qsend', 'qrest', 'qwake']) assert.ok(dimmed.includes(`[data-${kind}]`), kind)
  // A press on a row is told on the page.
  const at = await page(scheduled(), { schedule: hang })
  at('#research')
  sent.length = 0
  at.press({ sback: 'i1' })
  assert.match(at.byId('view').innerHTML, /<p class="d" role="status">Sending…<\/p>/)
  at.press({ sback: 'i2' })
  assert.match(at.byId('view').innerHTML, /<p class="d" role="status">The press before is still being sent\./)
  assert.equal(sent.length, 1)
  await at.overdue()
  assert.doesNotMatch(at.byId('view').innerHTML, /Sending|still being sent/)
  assert.match(at.line()[0]!, /^Take up again resting It is not known whether this was done/)
  assert.match(SOURCE, /\[aria-disabled=true\]\{opacity:/)
  // What the page said of a press held off goes with the answer, also where that is told elsewhere.
  let refuse = () => {}
  const other = await page(
    { ...scheduled(), write: 'made-up' },
    {
      label: () =>
        new Promise((resolve) => {
          refuse = () => resolve({ status: 422, body: { refused: 'no' } })
        }),
    },
  )
  other('#research')
  other.press({ acc: 'codex/1' })
  other.press({ save: 'codex/1' })
  other.dialog().close()
  other.press({ sback: 'i1' })
  assert.match(other.byId('view').innerHTML, /still being sent/)
  refuse()
  await other.settle()
  assert.doesNotMatch(other.byId('view').innerHTML, /still being sent/)
})

test('while the list is read again after a rest, what came of it stays, another rest is held off and every other press works, and that read ends after the time limit', async () => {
  for (const [answer, says] of [
    [
      async () => {
        throw new TypeError('lost')
      },
      /^It is not known whether this was done: the dashboard did not answer\./,
    ],
    [async () => ({ status: 422, body: { refused: 'it is the last' } }), /^Not done: it is the last\.$/],
  ] as const) {
    const sent: string[] = []
    let list: Promise<object> = Promise.resolve({ questions: [{ file: 'a.yml', title: 'a' }], resting: [] })
    const at = await page(scheduled(), {
      schedule: (body) => (sent.push(body.do), body.do === 'rest' ? answer() : Promise.resolve({ status: 422, body: { refused: 'no' } })),
      questions: () => list,
    })
    at('#research')
    at.press({ sch: 'often' })
    await at.settle()
    const dim = new Map<string, boolean>()
    at.found.set(
      /SENDS='([^']*)'/.exec(SCRIPT)![1]!,
      ['qrest', 'spause'].map((kind) => ({ dataset: { [kind]: '1' }, setAttribute: (_: string, on: boolean) => dim.set(kind, on) })),
    )
    list = new Promise(() => {})
    at.press({ qrest: 'a.yml' })
    await at.settle()
    assert.match(at.byId('swhy').textContent, says)
    assert.deepEqual(
      [...dim],
      [
        ['qrest', true],
        ['spause', false],
      ],
    )
    assert.equal(at.byId('qread').textContent, 'Reading the Questions… Rest and Wake wait for it.')
    at.press({ qrest: 'a.yml' })
    await at.settle()
    assert.match(at.byId('swhy').textContent, says)
    assert.deepEqual(sent, ['rest'])
    await at.overdue()
    assert.match(at.byId('swhy').textContent, says)
    assert.match(at.byId('qlist').innerHTML, /The Questions are not shown: the dashboard did not answer\./)
    assert.deepEqual([dim.get('qrest'), at.byId('qread').textContent], [false, ''])
    // Another press works after it, and also while the list is read.
    at.press({ qrest: 'a.yml' })
    await at.settle()
    at.press({ spause: '1' })
    await at.settle()
    assert.deepEqual([sent, at.byId('swhy').textContent], [['rest', 'rest', 'pause'], 'Not done: no.'])
    // A dialog opened meanwhile reads its own list, and waits for no other.
    list = Promise.resolve({ questions: [{ file: 'a.yml', title: 'a' }], resting: [] })
    at.dialog().close()
    at.press({ sch: 'often' })
    await at.settle()
    assert.equal(dim.get('qrest'), false)
    at.press({ qrest: 'a.yml' })
    await at.settle()
    assert.equal(sent.length, 4)
    // A read of a dialog that was closed does not end the wait of a newer one.
    const reads: ((list: object) => void)[] = []
    const wait = async () => {
      list = Promise.resolve({ questions: [{ file: 'a.yml', title: 'a' }], resting: [] })
      at.press({ sch: 'often' })
      await at.settle()
      list = new Promise((resolve) => reads.push(resolve))
      at.press({ qrest: 'a.yml' })
      await at.settle()
      assert.equal(dim.get('qrest'), true)
    }
    await wait()
    at.dialog().close()
    await wait()
    reads[0]!({ questions: [], resting: [] })
    await at.settle()
    at.press({ qrest: 'a.yml' })
    await at.settle()
    assert.deepEqual([dim.get('qrest'), sent.length], [true, 6])
    reads[1]!({ questions: [], resting: [] })
    await at.settle()
    assert.equal(dim.get('qrest'), false)
  }
})

test('one rest or wake is sent at a time, the fold stays as it was and the focus stays in the dialog', async () => {
  const sent: any[] = []
  let answer: { status: number; body: object } = { status: 200, body: {} }
  let rows = ['a.yml', 'b.yml', 'c.yml']
  let resting = ['r.yml']
  let release: (() => void) | undefined
  let held: Promise<void> | undefined
  const at = await page(scheduled(), {
    schedule: async (body) => (sent.push(body), answer),
    questions: async () => (await held, { questions: rows.map((file) => ({ file, title: file })), resting: resting.map((file) => ({ file, title: 'r' })) }),
  })
  at('#research')
  at.press({ sch: 'often' })
  await at.settle()
  // The buttons and the fold are read from what the list holds.
  let open = false
  const focused: string[] = []
  const list = at.byId('qlist')
  Object.assign(list, {
    querySelectorAll: (selector: string) => {
      const name = /^\[data-(\w+)\]$/.exec(selector)![1]!
      return [...list.innerHTML.matchAll(new RegExp(`data-${name}="([^"]*)"`, 'g'))].map(([, file]) => ({
        dataset: { [name]: file! },
        focus: () => focused.push(file!),
      }))
    },
    querySelector: (selector: string) => (selector === 'details' ? { open } : { focus: () => focused.push('summary') }),
  })
  held = new Promise<void>((resolve) => (release = resolve))
  rows = ['a.yml', 'c.yml']
  at.press({ qrest: 'b.yml' })
  await at.settle()
  // Answered, and the list not yet read again: the button is still there.
  at.press({ qrest: 'b.yml' })
  release!()
  await at.settle()
  assert.deepEqual([sent.length, focused], [1, ['c.yml']])
  assert.doesNotMatch(list.innerHTML, /<details open/)
  // Refused: the focus stays on the button that was pressed.
  answer = { status: 422, body: { refused: 'no' } }
  at.press({ qrest: 'a.yml' })
  await at.settle()
  assert.equal(focused.at(-1), 'a.yml')
  answer = { status: 200, body: {} }
  open = true
  at.press({ qwake: 'r.yml' })
  await at.settle()
  assert.match(list.innerHTML, /<details open/)
  assert.deepEqual([sent.length, focused.at(-1)], [3, 'r.yml'])
  // With no button of its kind left, the heading of the dialog takes the focus.
  Object.assign(at.byId('dh'), { focus: () => focused.push('heading') })
  resting = []
  at.press({ qwake: 'r.yml' })
  await at.settle()
  assert.equal(focused.at(-1), 'heading')
})

test('what was typed is in the form again after it is closed, until the Question is added', async () => {
  let answer: { status: number; body: object } = { status: 422, body: { refused: 'no' } }
  let held: Promise<void> | undefined
  const at = await page(scheduled(), { schedule: async () => (await held, answer) })
  at('#research')
  at.press({ ask: '' })
  const typed = { qtitle: 'A "long" <title>', qgoal: 'A long goal.', qin: '', qname: 'retries', cad: 'daily', time: '07:45', expr: 'Sun' }
  for (const [id, value] of Object.entries(typed)) at.emit('input', { id, value, dataset: {} })
  at.dialog().close()
  // The cadence of another dialog does not take it.
  at.press({ ask: '' })
  at.press({ sch: 'often' })
  at.press({ sedit: '1' })
  at.emit('input', { id: 'cad', value: 'm15', dataset: {} })
  const form = at.press({ ask: '' })
  for (const expected of [
    /id="qtitle" autocomplete="off" value="A &#34;long&#34; &#60;title&#62;"/,
    /id="qgoal" rows="4">A long goal\.</,
    /<option value="" selected>A new Schedule/,
    /id="qnew">/,
    /value="retries"/,
    /value="daily" selected/,
    /id="ftime"><label/,
    /value="07:45"/,
    /id="fexpr" hidden/,
    /id="expr" autocomplete="off" value="Sun"/,
  ])
    assert.match(form, expected)
  at.press({ qsend: '1' })
  await at.settle()
  assert.match(at.press({ ask: '' }), /A long goal/)
  answer = { status: 200, body: { name: 'retries', before: 0 } }
  at.press({ qsend: '1' })
  await at.settle()
  assert.doesNotMatch(at.press({ ask: '' }), /A long goal|retries/)
  // What is typed while a Question is sent is not that Question.
  let release!: () => void
  held = new Promise<void>((resolve) => (release = resolve))
  at.press({ qsend: '1' })
  at.press({ ask: '' })
  at.emit('input', { id: 'qgoal', value: 'The next one.', dataset: {} })
  release()
  await at.settle()
  assert.match(at.press({ ask: '' }), /The next one\./)
  // The form that another Project was chosen in meanwhile does not hold what was added.
  held = new Promise<void>((resolve) => (release = resolve))
  at.press({ qsend: '1' })
  at.emit('change', { id: 'qproject', value: 'library', dataset: {} })
  assert.match(at.dialog().innerHTML, /The next one\./)
  release()
  await at.settle()
  assert.match(at.dialog().innerHTML, /<option selected>library<\/option>/)
  assert.doesNotMatch(at.dialog().innerHTML, /The next one\./)
})

test('Home has every running Work of the Projects shown, the newest first, each with how long it runs, and none is on Tasks', async () => {
  const running = [1, 2, 3, 4].map((hour) => ({
    id: hour === 1 ? RUNNING : `w-00000000000000a${hour}`,
    title: `Run \`step ${hour}\``,
    workflow: 'development',
    project: hour === 2 ? 'library' : 'shop',
    admittedAt: `2026-01-15T0${hour}:00:00.000Z`,
  }))
  const at = await page(
    made(
      (answer) => {
        answer.running = { items: running, omitted: 2 }
      },
      { shown: [[RUNNING, { result: workShow(RUNNING, [['reports-1.report', 'running', [['running', 'codex/1']]]]) }]] },
    ),
  )
  const runs = () => text(/<section id="runs">([\s\S]*?)<\/section>/.exec(at())![1]!)
  assert.equal(runs(), 'Running Run step 4 5 h Run step 3 6 h Run step 2 7 h Run step 1 8 h 2 running Works not shown.')
  assert.match(text(at.press({ run: RUNNING })), /^Run step 1 shop, w-0{15}1 Report, lane 1 codex\/1 Steps /)
  assert.doesNotMatch(text(at('#tasks')), /Run step|running Works|Works? running/)
  at.press({ project: 'library' })
  assert.equal(runs(), 'Running Run step 2 7 h 2 running Works not shown.')
})

/** A published change as `latest` of `status` names it. */
const change = (n: number, more: object = {}) => ({
  id: ref(n),
  title: `Change ${n}`,
  workflow: 'development',
  project: 'shop',
  status: 'succeeded',
  endedAt: '2026-01-15T08:00:00.000Z',
  pullRequest: `https://github.com/example/shop/pull/${n}`,
  ...more,
})

test('Tasks holds in a fold the published changes that no task there names, once each, and says in one line where there may be more', async () => {
  const task = item('a', {
    state: 'done',
    works: [{ id: ref(1), workflow: 'development', status: 'succeeded' }],
    pulls: [{ repository: 'example/shop', number: 2, state: 'merged' }],
  })
  const fold = async (works: object[], { omitted = 0, scheduled = 0, p = 'shop' } = {}) => {
    const html = (
      await page(
        lists([task], { works: { result: { works: [] } }, research: { result: { results: [] } } }, (answer) => {
          answer.ended.latest = { items: works, omitted }
          answer.ended.schedules.succeeded = scheduled
          if (p !== 'shop') answer.todo.items.push({ project: p, unknown: 'no' })
        }),
      )
    )(p === 'shop' ? '#tasks' : `#project-${p}`)
    return text(/<details class="g" id="col-changes" data-note="group changes">([\s\S]*?)<\/details>/.exec(html)?.[1] ?? '')
  }
  const { project: _, ...bare } = change(7) as any
  const works = [
    change(1),
    change(2),
    change(3, { title: 'Change `3`' }),
    change(4, { pullRequest: 'https://github.com/example/shop/pull/3' }),
    change(5, { workflow: 'review' }),
    change(6, { status: 'failed' }),
    bare,
  ]
  assert.equal(await fold(works), 'Other published changes 2 Change 3 Published, ended 08:00 PR 3 Change 7 Published, no project, ended 08:00 PR 7')
  assert.match(await fold([change(3), change(4, { project: 'garden' })], { p: 'garden' }), /^Other published changes 1 .*Change 4 .* PR 4 There may be more\.$/)
  // One line for each reason and for all of them, and without a change neither the group nor the line.
  for (const why of [{ omitted: 2 }, { scheduled: 1 }, { omitted: 2, scheduled: 1 }]) {
    assert.match(await fold([change(3)], why), /^Other published changes 1 Change 3 .* PR 3 There may be more\.$/)
    for (const works of [[], [change(1)]]) assert.equal(await fold(works, why), '')
  }
  assert.equal(await fold([change(1)]), '')
})

test('with todo.list failed, it is said that a published change may belong to a task only where one of them may be its own', async () => {
  const fold = async (because: string, one: object = change(4), more: (answer: any) => void = () => {}) =>
    text(
      /<details class="g" id="col-changes" data-note="group changes">([\s\S]*?)<\/details>/.exec(
        (
          await page(
            made(
              (answer) => {
                answer.todo.items = [
                  { project: 'shop', list: listed([item('a', { state: 'done', because })]) },
                  { project: 'garden', list: listed([]) },
                ]
                answer.ended.latest = { items: [one], omitted: 0 }
                answer.ended.schedules.succeeded = 0
                more(answer)
              },
              { lists: [['shop', { failed: 'no' }]] },
            ),
          )
        )('#tasks'),
      )?.[1] ?? '',
    )
  // The number the reason names tells: the task stands for the Work.
  for (const because of ['#4 is merged, the last on 2026-01-15', 'done on 2026-01-15, says the list; example/shop#4 is merged'])
    assert.equal(await fold(because), '', because)
  // Where the numbers cannot tell, or a list is not here, the fold says that some may be a task's.
  const may = /^Other published changes 1 Change 4 .* PR 4 There may be more\.$/
  for (const because of [
    'done on 2026-01-15, says the list',
    '#1, #2, #3 and 1 more are merged, the last on 2026-01-15',
    'done on 2026-01-15, says the list; #1, #2…',
  ])
    assert.match(await fold(because), may, because)
  assert.match(
    await fold('#9 is merged', change(4), (answer) => {
      answer.todo.items[0].list.omitted = 2
    }),
    may,
  )
  assert.match(
    await fold('#9 is merged', change(4, { project: undefined }), (answer) => {
      answer.todo.omitted = 1
    }),
    may,
  )
  // A task put off that nothing is linked to is not one of them; one that waits does not tell.
  const off = (state: string, because = 'x') =>
    fold('', change(4), (answer) => {
      answer.todo.items[0].list.items = [item('a', { state, when: 'after-stable', because })]
    })
  assert.match(await off('to do'), /^Other published changes 1 Change 4 (?!.*There may)/)
  assert.match(await off('waiting'), may)
  assert.match(await off('waiting', '2027-01-08 has not begun'), may)
  // Whole numbers without that of the Work say that it is not of this task, and a Work of another Project is not.
  for (const [because, one] of [
    ['#9 is merged, the last on 2026-01-15', change(4)],
    ['done on 2026-01-15, says the list', change(4, { project: 'garden' })],
  ] as const)
    assert.match(await fold(because, one), /^Other published changes 1 Change 4 (?!.*There may)/, because)
})

test('a published change is held by the task whose own pull request it is, and not by one that waits for it', async () => {
  const until = 'nothing starts before the shop opens; #4 is open'
  const says = 'the list says it waits for: '
  const fold = async (shown: ReturnType<typeof made>) => {
    const at = await page(shown)
    const html = at('#tasks')
    return { rows: text(/<details class="g" id="col-changes" data-note="group changes">([\s\S]*?)<\/details>/.exec(html)?.[1] ?? ''), html }
  }
  const four = (answer: any) => {
    answer.ended.latest = { items: [change(4)], omitted: 0 }
    answer.ended.schedules.succeeded = 0
    answer.pullRequests.items[0].open.items = [pullOf(4)]
  }
  const none = { works: { result: { works: [] } }, research: { result: { results: [] } } } as Partial<Answers>
  const own = { repository: 'example/shop', number: 9, state: 'open' }
  const whole = (because: string, pulls: object[]) => fold(lists([item('a', { state: 'waiting', because, pulls })], none, four))
  const alone = (because: string, state = 'waiting') =>
    fold(
      made(
        (answer) => {
          four(answer)
          answer.todo.items = [{ project: 'shop', list: listed([item('a', { state, because })]) }]
        },
        { ...none, lists: [['shop', { failed: 'no' }]] },
      ),
    )
  const shows = /^Other published changes 1 Change 4 /
  assert.match((await whole('#4 is open', [own])).rows, shows)
  assert.equal((await whole('#4 is open', [{ ...own, number: 4 }])).rows, '')
  for (const because of [
    '#4 is open',
    until,
    '#4 is open; #5 is open',
    `${ref(4)} runs`,
    `its last Work ${ref(3)} failed; example/shop#4 is stuck; #4 is open`,
  ]) {
    const { rows, html } = await alone(because)
    // What such a task publishes itself it does not tell.
    assert.match(rows, /^Other published changes 1 Change 4 .* There may be more\.$/, because)
    // The reason of the task keeps its link.
    if (because === '#4 is open') assert.match(html, /<a href="https:\/\/github\.com\/example\/shop\/pull\/4">#4<\/a>|PR 4/)
  }
  // Beside a Work that runs, what stands before the wait is its own, also where `status` cut that.
  for (const wait of [`${says}#4 is open`, `${says}${until}`, `the list sa…; #4 is open`]) {
    assert.match((await alone(`${ref(3)} runs; #9 is open; ${wait}`, 'in progress')).rows, shows, wait)
    assert.equal((await alone(`${ref(3)} runs; #4 is open; ${wait}`, 'in progress')).rows, '', wait)
  }
  // Without `until` the words tell as before.
  for (const [because, state] of [
    ['#4 is open', 'in progress'],
    ['Say when #4 is to be merged', 'waiting'],
  ] as const)
    assert.equal((await alone(because, state)).rows, '', because)
})

test('the most common reasons read as words, only those that came twice, and a long one is cut at a word', async () => {
  const group = (reason: string, count: number) => ({ class: 'check-failed', reason, count, works: { items: [], omitted: 0 } })
  const health = async (...groups: object[]) =>
    text(
      /<h3 class="gap">Most common reasons<\/h3>([\s\S]*?)<\/section>/.exec(
        systemOf(
          await page(
            made((answer) => {
              answer.ended.failures.items = groups
            }),
          ),
        ),
      )![1]!,
    )
  assert.equal(
    await health(
      group('the Check failed on commit <commit> of <work> at <time>, exit status <number>, Work <work>, its output: <artifact>', 3),
      group('once only', 1),
    ),
    'the Check failed on a commit of a Work at a time, exit status N, a Work, its output: an Artifact 3 times',
  )
  assert.equal(
    await health(group(`${'word '.repeat(59)}abcdefgh tail`, 2)),
    `${'word '.repeat(59).trim()}… The whole reason ${'word '.repeat(59)}abcdefgh tail 2 times`,
  )
  assert.equal(await health(group('x'.repeat(400), 2)), `${'x'.repeat(300)}… The whole reason ${'x'.repeat(400)} 2 times`)
  assert.equal(await health(group('x'.repeat(300), 2)), `${'x'.repeat(300)} 2 times`)
  assert.equal(await health(group('once only', 1)), 'No reason came twice.')
})

test('System counts a result that was not published and each Schedule that cannot run, has troubles or whose last question failed, none kept aside, and Research marks it', async () => {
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
  assert.ok(looks(held()).includes('Schedules in trouble 2 #schedules'))
  assert.ok(looks(held()).includes('Not published 1 #failed'))
  // Its topic has a sign in the list, so that it is found there.
  assert.deepEqual(groups(held('#research')).at(-1), ['No project', 'Fine', 'Held In trouble', 'Troubled In trouble'])
  assert.match(held(topicAt('', 'held')), /<p class="bad">&#60;b&#62;no calendar&#60;\/b&#62;<\/p>/)
  assert.doesNotMatch(held(topicAt('', 'fine')), /class="bad"/)
  const none = await page(
    made(
      (answer) => {
        answer.ended.schedules.notPublished = 0
      },
      { host: { result: { ...hostStatus(), schedules: [] } } },
    ),
  )
  assert.doesNotMatch(looks(none()).join(), /Not published|in trouble/)
  // Each says when it asks next, and nothing of a time that has passed.
  const times = await page({
    ...made(),
    schedules: ['2026-01-15T15:00:00.000Z', '2026-01-15T08:00:00.000Z', '2026-01-15T12:00:00.000Z'].map((nextAt, n) => ({
      name: `s${n}`,
      nextAt,
      reason: 'calendar',
      troubles: [],
    })),
  })
  assert.equal(text(partOf(times, 'schedules')), 'Schedules in trouble s0 calendar next 15:00 s1 calendar s2 calendar next 12:00')
  const view = scheduled()
  view.schedules = [
    { name: 'often', nextAt: AT, troubles: [], last: 'failed' },
    { name: 'five', nextAt: AT, troubles: [], last: 'succeeded' },
    { name: 'gone', nextAt: AT, troubles: [], last: 'failed' },
  ] as never
  const at = await page(view)
  assert.ok(looks(at()).includes('Schedules in trouble 1 #schedules'))
  // By its own name, and Research has a sign at its topic.
  Object.assign(view.schedules[0]!, { title: 'Offers of the week' })
  at.press({ now: '1' })
  await at.settle()
  assert.match(text(partOf(at, 'schedules')), /^Schedules in trouble often The last question failed next 09:00$/)
  assert.ok(groups(at('#research')).some((rows) => rows.includes('Often In trouble')))
  assert.equal(at(topicAt('shop', 'often')).match(/class="bad">The last question failed</g)?.length, 1)
  // One kept aside, whatever its reason.
  view.schedules = [{ name: 'gone', nextAt: AT, reason: 'calendar', troubles: [] }] as never
  assert.doesNotMatch(text(systemOf(await page(view))), /Schedules? in trouble/)
})

test('before a paused Schedule is taken up, the page says that it asks at once when its stored time has passed, and else when', async () => {
  const paused = (name: string, due?: string) => ({
    id: name,
    name,
    project: 'shop',
    workflow: 'research',
    at: 'hourly',
    as: 'paused',
    since: AT,
    ...(due ? { due } : {}),
  })
  const aside = [
    paused('passed', '2026-01-15T08:00:00Z'),
    paused('now', AT),
    paused('coming', '2026-01-15T10:00:00Z'),
    paused('unknown'),
    { ...paused('gone', '2026-01-15T08:00:00Z'), as: 'deleted' },
    { ...paused('pending', '2026-01-15T10:00:00Z'), pending: true },
    { ...paused('overdue', '2026-01-15T08:00:00Z'), pending: true },
    { ...paused('failed', '2026-01-15T10:00:00Z'), retry: true },
    { ...paused('timeless'), retry: true },
  ]
  const html = (await page(scheduled({ aside })))('#research')
  const row = (name: string) =>
    text(
      html
        .split('<div class="li">')
        .find((part) => part.startsWith(`<div>${name}<br>`))!
        .split('</button>')[0]!,
    )
  for (const name of ['passed', 'now']) assert.match(row(name), /Taken up again, it asks a Question at once, unless its last Work still runs\. Take up again$/)
  assert.match(row('coming'), /Taken up again, it asks next at 10:00\. Take up again$/)
  assert.doesNotMatch(row('unknown'), /Taken up again/)
  assert.match(row('pending'), /Taken up again, it sends at once the request that was still pending, and asks next at 10:00\. Take up again$/)
  // A stored time that has passed is no next one.
  assert.match(row('overdue'), /Taken up again, it sends at once the request that was still pending\. Take up again$/)
  assert.match(row('failed'), /Taken up again, it asks next at 10:00, and at once as well if its last Work failed\. Take up again$/)
  assert.match(row('timeless'), /Taken up again, it asks at once if its last Work failed\. Take up again$/)
  assert.match(row('gone'), /Put back, it asks a Question at once, unless its last Work still runs\. Put back$/)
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
  const said = [text(at(topicAt('shop', 'often'))), text(at.press({ sch: 'often' }))]
  for (const shown of said) {
    assert.match(shown, /Run refused until 07:30, 14 Jan for a Work/)
    assert.match(shown, /2 consecutive runs skipped while a Work runs\. Due 08:00, not 2026-99-99T00:00:00Z\./)
  }
  // The dialog gives the Work, once, and the title of one that runs.
  assert.match(said[1]!, new RegExp(`Work named here: ${work} `))
  const running = scheduled()
  running.schedules = [{ name: 'often', nextAt: AT, troubles: [`Firings skipped while Work ${RUNNING} runs.`] }] as never
  const open = await page(running)
  open('#research')
  assert.match(text(open.press({ sch: 'often' })), new RegExp(`Work named here: The export command writes CSV, ${RUNNING} `))
})

test('a failed Work whose task is done, or that a later repair put right, is settled: it leaves the count and stands apart', async () => {
  const works: Listed[] = [
    [1, 'failed', 'Done by hand', 5],
    [2, 'failed', 'First try', 5],
    [3, 'succeeded', 'Repair of it', 6],
    [4, 'failed', 'Open', 5],
    [5, 'failed', 'Early', 5],
    [6, 'succeeded', 'Repair before', 4],
  ]
  const items = [
    item('done', {
      state: 'done',
      because: `done on 2026-01-16, says the list; its last Work ${ref(1)} failed`,
      works: [{ id: ref(1), workflow: 'development', status: 'failed' }],
    }),
    item('other', {
      state: 'in progress',
      works: [
        { id: ref(3), workflow: 'development', status: 'succeeded', repairs: ref(2) },
        { id: ref(2), workflow: 'development', status: 'failed' },
        { id: ref(4), workflow: 'development', status: 'failed' },
        { id: ref(6), workflow: 'development', status: 'succeeded', repairs: ref(5) },
      ],
    }),
  ]
  const change = (answer: any) => {
    answer.todo.items = [{ project: 'shop', list: listed([]) }]
  }
  const answers: Partial<Answers> = { lists: [['shop', { result: { project: 'shop', items } as never }]] }
  const ended = (answer: any) => {
    change(answer)
    answer.ended.latest.items = [latestOf(1, 'Done by hand')]
  }
  const at = await page(failing(works, ended, answers))
  const part = failedPart(systemOf(at))
  assert.match(part, /^Not succeeded since Open Failed [^·]*· began 05:00 reason 4 Early Failed · began 05:00 reason 5 Settled since /)
  assert.match(part, /First try Failed · began 05:00, repaired later reason 2/)
  assert.match(part, /Done by hand Failed · began 05:00, its task is done reason 1/)
  assert.equal(sinceThen(at), '2')
  // With nothing open, not all of them succeeded.
  const all = await page(failing(works.slice(0, 3), ended, answers))
  assert.equal(sinceThen(all), 'nothing')
  // A repair whose publication is still open runs: the work lists and `status` say so, `work.list` does not.
  const open = [item('other', { state: 'in progress', works: [{ id: ref(3), workflow: 'development', status: 'running', repairs: ref(2) }] })]
  const publishing = await page(failing(works.slice(1, 3), change, { lists: [['shop', { result: { project: 'shop', items: open } as never }]] }))
  assert.doesNotMatch(failedPart(systemOf(publishing)), /Settled since|repaired later/)
  const told = await page(
    failing(
      works.slice(1, 3),
      (answer) => {
        change(answer)
        answer.running.items = [{ id: ref(3), title: 'Repair of it', workflow: 'development', project: 'shop', admittedAt: AT }]
      },
      answers,
    ),
  )
  assert.doesNotMatch(failedPart(systemOf(told)), /Settled since|repaired later/)
  // A repair that was not published repairs nothing.
  const unsent = await page(
    failing(
      works.slice(1, 3),
      (answer) => {
        change(answer)
        answer.ended.submitted.notPublished = 1
        answer.ended.latest.items = [latestOf(3, 'Repair of it', 'not-published')]
      },
      answers,
    ),
  )
  assert.doesNotMatch(failedPart(systemOf(unsent)), /Settled since|repaired later/)
  // While `status` counts an unpublished Work that is not here, the repair may be it.
  const unpublished = await page(
    failing(
      works.slice(1, 3),
      (answer) => {
        change(answer)
        answer.ended.submitted.notPublished = 1
      },
      answers,
    ),
  )
  assert.doesNotMatch(failedPart(systemOf(unpublished)), /Settled since/)
})

test('a done task settles a failed Work only where it is known to have failed before the task was marked done', async () => {
  const works: Listed[] = [
    [1, 'failed', 'Last, later', 5],
    [2, 'failed', 'Last, same day', 5],
    [3, 'failed', 'Later, not last', 5],
    [4, 'failed', 'Same day, not last', 5],
    [5, 'failed', 'Ended later', 5, { admittedAt: '2026-01-13T05:00:00.000Z' }],
    [6, 'failed', 'Merged', 5],
    [7, 'failed', 'Two times', 6],
    [8, 'failed', 'Two times', 5],
    [9, 'failed', 'No end time', 5],
  ]
  const done = (id: string, because: string, ...works: number[]) =>
    item(id, { state: 'done', because, works: works.map((n) => ({ id: ref(n), workflow: 'development', status: 'failed' })) })
  const failed = (day: string, n: number) => `done on 2026-01-${day}, says the list; its last Work ${ref(n)} failed`
  const items = [
    done('a', failed('14', 1), 1),
    done('b', failed('15', 2), 2),
    done('c', 'done on 2026-01-14, says the list', 3),
    done('d', 'done on 2026-01-15, says the list', 4),
    done('e', 'done on 2026-01-14, says the list', 5),
    done('f', '#1 is merged, the last on 2026-01-15', 6),
    done('g', 'done on 2026-01-16, says the list', 7),
    done('h', 'done on 2026-01-16, says the list', 9),
  ]
  const change = (answer: any) => {
    answer.todo.items = [{ project: 'shop', list: listed([]) }]
    // The Host gives the end of each of these, on the 15th, and of the last one none.
    answer.ended.latest.items = works.slice(0, -1).map(([n, , title]) => latestOf(n, title))
  }
  const at = await page(failing(works, change, { lists: [['shop', { result: { project: 'shop', items } as never }]] }))
  const [open, settled] = failedPart(systemOf(at)).split('Settled since ')
  for (const title of ['Last, later', 'Last, same day', 'Later, not last', 'Ended later', 'Two times Failed 2 times', 'No end time'])
    assert.ok(open!.includes(title), `${title}: ${open}`)
  for (const title of ['Same day, not last', 'Merged']) assert.ok(settled!.includes(title), `${title}: ${settled}`)
  // One of the two of a row is settled and one not: the row is not.
  assert.doesNotMatch(settled!, /Two times/)
  assert.equal(sinceThen(at), '6')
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

test('Home begins with how many things wait for the operator, one row each, and says nothing of what was done or is ready to merge', async () => {
  const at = await page(
    made((answer) => {
      answer.operator.asked.items = [{ project: 'shop', text: '- 2026-01-15 07:00 UTC: Merge PR 41?\n- 2026-01-15 06:00 UTC: Keep `when`?', omitted: 0 }]
      answer.pullRequests.items[0].open.items[0].title = 'A `receipt` shows the tax'
    }),
  )
  const home = at()
  assert.match(home, /^<h1>3 things for you<\/h1><div class="cols home"><div class="lane"[^>]*><section id="waits"><h2>For you<\/h2>/)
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
  assert.match(text(at.press({ sign: rows[2]!.sign! as string })), /^Gemini 2 gemini-website\/2 /)
  assert.doesNotMatch(home, /<details|A receipt shows|How do shops round tax/)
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
  assert.equal(await heading(() => {}), '1 All quiet')
  assert.equal(
    await heading((answer) => {
      answer.operator.signedOut.items = [{ account: 'codex/1', since: AT }]
    }),
    '1 1 thing for you',
  )
})

/** What Home says of the faults System found in itself: its line, its rows with where each leads, and what follows them. */
const foundOn = (html: string) => {
  const part = /<div class="found">([\s\S]*?)<\/div>/.exec(html)?.[1]
  if (part === undefined) return undefined
  const [line, ...after] = [...part.matchAll(/<p class=[^>]*>([\s\S]*?)<\/p>/g)].map(([, one]) => one!)
  return {
    line: text(line!),
    rows: [...part.matchAll(/<a class="it" title="[^"]*" id="found-[^"]*" href="([^"]*)">([\s\S]*?)<\/a>/g)].map(([, to, row]) => [text(row!), plain(to!)]),
    after: after.map((one) => [text(one), /href="([^"]*)"/.exec(one)?.[1]]),
  }
}

test('Home says what System found in itself today and where each repair stands, nothing where no item was found by it, and not known where a list was not read', async () => {
  const pr = (number: number, state: string) => ({ pulls: [{ repository: 'example/shop', number, state }] })
  const ran = (status: string) => ({ works: [{ id: ref(9), workflow: 'development', status }] })
  const shown = (items: object[], more: object = {}, change: (answer: any) => void = () => {}) =>
    page({
      ...lists(items, noAccounts, (answer) => {
        quiet(answer)
        answer.pullRequests.items[0].open.items = [pullOf(41, { draft: true }), pullOf(42)]
        change(answer)
      }),
      ...more,
    })
  const home = async (...given: Parameters<typeof shown>) => foundOn(partOf(await shown(...given), 'found'))
  const today = '2026-01-15'
  const early = (id: string, more: object = {}) => item(id, { found: '2026-01-10', ...more })
  const doneAt = (at: string) => ({ state: 'done', because: 'x', doneAt: at })

  // Found today; earlier and still open; earlier and done today, by a merge or by the list; earlier and done before.
  const at = await shown([
    item('asked'),
    early('over', { ...doneAt('2026-01-14T23:59:00.000Z'), ...pr(30, 'merged') }),
    early('open', pr(42, 'open')),
    item('new', { title: 'A `cut` list <b>', found: today, ...pr(41, 'open') }),
  ])
  assert.ok(looks(at()).includes('Faults in System 2 #found'), looks(at()).join())
  assert.deepEqual(foundOn(partOf(at, 'found')), {
    line: 'System found 1 fault in itself today',
    rows: [
      ['A cut list <b> draft #41', pullUrl(41)],
      ['Open open #42', pullUrl(42)],
    ],
    after: [],
  })
  // It asks nothing.
  assert.match(at(), /^<h1>All quiet<\/h1>/)
  assert.deepEqual(
    await home([
      early('merge', { ...doneAt('2026-01-15T00:01:00.000Z'), ...pr(31, 'merged') }),
      early('hand', doneAt(today)),
      early('before', doneAt('2026-01-14')),
    ]),
    {
      line: 'Nothing found in System today',
      rows: [
        ['Merge merged', pullUrl(31)],
        ['Hand done', '#home?task=shop/hand'],
      ],
      after: [],
    },
  )

  // Where each stands.
  const stands: [object, string, string?][] = [
    [{}, 'to do'],
    [{ state: 'in progress', because: `${ref(9)} runs`, ...ran('running') }, 'being repaired'],
    [{ state: 'waiting', because: 'Which?' }, 'waiting'],
    [{ when: 'after-stable' }, 'later'],
    [{ state: 'in progress', because: `${ref(9)} succeeded without a pull request; nothing further is linked`, ...ran('succeeded') }, 'stalled'],
    [{ state: 'unknown', because: 'gh', pulls: [{ repository: 'example/shop', number: 50, unknown: 'gh' }] }, 'not known'],
    [pr(33, 'closed'), 'to do, #33 closed', pullUrl(33)],
    // Of two that were closed the last.
    [{ pulls: [...pr(33, 'closed').pulls, ...pr(34, 'closed').pulls] }, 'to do, #34 closed', pullUrl(34)],
    // The open one tells, also where a Work runs on it.
    [
      { state: 'in progress', because: `${ref(9)} runs`, ...ran('running'), pulls: [...pr(41, 'open').pulls, ...pr(33, 'closed').pulls] },
      'draft #41',
      pullUrl(41),
    ],
  ]
  for (const [more, says, leads = '#home?task=shop/x'] of stands)
    assert.deepEqual((await home([item('x', { found: today, ...more })]))!.rows, [[`X ${says}`, leads]])

  // At most three rows: what is open before what is done, the newest first; the rest is counted.
  const many = await home([
    item('done', { found: today, ...doneAt(today) }),
    early('b'),
    early('c', { found: '2026-01-11' }),
    item('d', { found: today }),
    early('e', { found: '2026-01-09' }),
  ])
  assert.deepEqual(
    [many!.line, many!.rows.map(([row]) => row), many!.after],
    ['System found 2 faults in itself today', ['D to do', 'C to do', 'B to do'], [['2 more in Tasks', '#tasks']]],
  )

  // Without such an item neither a part nor a row; one that is only open from before says so.
  for (const items of [[item('asked')], [early('before', doneAt('2026-01-14'))]]) {
    assert.equal(await home(items), undefined)
    assert.doesNotMatch((await shown(items))(), /look-found/)
  }
  assert.equal(await home([item('asked')], { error: 'the Host is gone' }), undefined)
  assert.equal((await home([early('open')]))!.line, 'Nothing found in System today')

  // A list that was not read, a read that failed and an old view hide what was found.
  const bad = (answer: any) => {
    answer.todo.items.push({ project: 'garden', unknown: 'TODO.yml is not YAML' })
  }
  const left = (answer: any) => {
    answer.todo.omitted = 1
  }
  const unsure = 'It is not known whether System found a fault in itself today.'
  for (const change of [bad, left]) {
    assert.equal((await home([early('open')], {}, change))!.line, `${unsure} System says why.`)
    // Where none is known the part of what was not read says it.
    assert.ok(looks((await shown([item('asked')], {}, change))()).some((row) => row.startsWith('Not read ')))
    assert.equal((await home([item('new', { found: today })], {}, change))!.line, 'System found at least 1 fault in itself today')
  }
  for (const more of [{ error: 'the Host is gone' }, { at: '2026-01-15T06:00:00.000Z' }]) {
    assert.equal((await home([early('open')], more))!.line, unsure)
    assert.equal((await home([item('new', { found: today })], more))!.line, 'System found at least 1 fault in itself today')
  }

  // The day is that of the times of the page: in Honolulu it is still the 14th.
  process.env.TZ = 'Pacific/Honolulu'
  try {
    assert.deepEqual(
      await home([
        item('new', { found: '2026-01-14' }),
        early('late', doneAt('2026-01-14T10:30:00.000Z')),
        early('before', doneAt('2026-01-14T09:30:00.000Z')),
      ]),
      {
        line: 'System found 1 fault in itself today',
        rows: [
          ['New to do', '#home?task=shop/new'],
          ['Late done', '#home?task=shop/late'],
        ],
        after: [],
      },
    )
  } finally {
    process.env.TZ = 'UTC'
  }
})

test('Home with three questions, a sign-in, six Accounts and a fault that System found in itself has at most 110 words, and 125 in the wide layout', async () => {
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
        lists: [
          [
            'shop',
            {
              result: {
                project: 'shop',
                items: [{ ...item('fault'), title: 'A list that was cut reads as whole', found: '2026-01-15', works: [], pulls: [] }],
              } as any,
            },
          ],
        ],
      },
    ),
  )
  // The wide layout has the Project and age of each question too, and cuts by its style what the line does not hold.
  for (const [width, most] of [
    [800, 110],
    [1280, 125],
  ] as const) {
    at.turn(false, width)
    // What only a screen reader has takes no room.
    const html = at()
    // The pane is there to be read.
    const list = html.includes(' pane"') ? html.replace(/<div class="lane pane"[\s\S]*?(?=<div class="lane")/, '') : html
    const seen = text(list.replace(/<span class="rw">[^<]*<\/span>/g, ' ')).split(' ')
    assert.ok(seen.length <= most, `${seen.length} words: ${seen.join(' ')}`)
    assert.match(seen.join(' '), /^4 things for you .* Faults in System 1 .* 13 website accounts System /)
  }
})

test('Home with four things to look at, eight open pull requests and the Changelog has at most 60 words, and their parts have the whole of each behind a press', async () => {
  const long = 'A change says in its title all that it does, so that nobody has to open it to know what became of it'
  const shown = made(
    (answer) => {
      quiet(answer)
      answer.host.sandbox = { codex: 'off' }
      answer.pullRequests.items[0].open.items = Array.from({ length: 8 }, (_, n) => pullOf(n + 1, { title: long, ...(n ? {} : { checks: 'failing' }) }))
      answer.todo.items = [
        { project: 'shop', list: listed(['a', 'b', 'c'].map((id) => item(id, { title: long, state: 'in progress', because: 'nothing further is linked' }))) },
      ]
      answer.ended.submitted.failed = 4
      answer.ended.schedules = { succeeded: 0, failed: 0, notPublished: 0 }
      answer.ended.latest.items = []
      answer.ended.failures.items = []
    },
    {
      works: {
        result: {
          works: [1, 2, 3].map((n) => ({
            id: ref(n),
            status: 'failed' as const,
            title: `${long} ${n}`,
            workflow: 'development',
            project: 'shop',
            admittedAt: `2026-01-15T0${n + 3}:00:00.000Z`,
            reason: long,
          })),
        },
      },
    },
  )
  Object.assign(shown.tasks[1]!, { works: [{ id: ref(9), status: 'succeeded', workflow: 'development', at: '2026-01-15T07:00:00.000Z' }] })
  const at = await page(shown, { changelog: async () => changelogOf() })
  await at.settle()
  const html = at.byId('view').innerHTML
  const words = text(html.replace(/<span class="rw">[^<]*<\/span>/g, ' ')).split(' ')
  assert.ok(words.length <= 60, `${words.length} words: ${words.join(' ')}`)
  assert.deepEqual(looks(html).slice(0, 4), [
    'Host problems 1 #host',
    'Stalled tasks 3 #stalled',
    'Failed Works 3+ #failed',
    'Schedules in trouble 1 #schedules',
  ])
  assert.match(text(html), / System Pull requests 1 of 8 failed Done in 24 hours \d+ Release 27( |$)/)
  assert.equal(partOf(at, 'pulls').match(/PR \d</g)!.length, 8)
  assert.match(text(partOf(at, 'pulls')), /PR 1 .* CI failed PR 2 .* CI passed, waits for its merge/)
  assert.match(text(partOf(at, 'stalled')), /^Stalled tasks Nobody works on them\. A change says .* 2 h ago A change/)
  assert.match(text(partOf(at, 'schedules')), /^Schedules in trouble library-search .+/)
  assert.match(text(partOf(at, 'failed')), /A change says .* Failed · began 06:00/)
})

test('Home says how many open pull requests have failing checks in the colour of a fault, and then not that all is quiet', async () => {
  const home = async (checks: string[], change: (answer: any) => void = () => {}) =>
    (
      await page(
        made((answer) => {
          quiet(answer)
          answer.pullRequests.items[0].open.items = checks.map((checks, n) => pullOf(n + 1, { checks }))
          change(answer)
        }, noAccounts),
      )
    )()
  const row = (html: string) => /id="at-pulls"[^>]*>(.*?)<\/a>/.exec(html)![1]
  const says = (value: string, bad = '') => `<span class="t">Pull requests</span> <span class="st${bad}">${value}</span>`
  const one = await home(['failing'])
  assert.equal(row(one), says('1 of 1 failed', ' bad'))
  assert.equal(one.slice(one.indexOf('id="system"')).split('class="st bad"').length, 2, 'only that row of System has the colour')
  assert.match(one, /^<h1>CI failed<\/h1>/)
  assert.doesNotMatch(text(one), /All quiet/)
  assert.equal(row(await home(['failing', 'passed', 'failing', 'pending'])), says('2 of 4 failed', ' bad'))
  const cut = await home(['failing'], (answer) => {
    answer.pullRequests.items[0].open.omitted = 2
    answer.pullRequests.items[0].open.atLeast = true
  })
  assert.equal(row(cut), says('1+ of 3+ failed', ' bad'))
  // Checks that go on or passed are no fault, and what waits or may wait for the operator is said first.
  const well = await home(['pending', 'passed', 'none'])
  assert.equal(row(well), says('3'))
  assert.match(well, /^<h1>All quiet<\/h1>/)
  const ask = (answer: any) => void (answer.operator.asked.items = [{ project: 'shop', text: '- Say when.', omitted: 0 }])
  assert.match(await home(['failing'], ask), /^<h1>1 thing for you<\/h1>/)
  assert.match(await home(['failing'], (answer) => void (answer.operator.asked.omitted = 1)), /^<h1>Not known what waits<\/h1>/)
})

/**
 * The dialogs of these questions of the notes, over the open pull requests 41, 365 and 366 of the first repository, of
 * which `cut` says more are open. `pulls` are those of the tasks of the Project, as `todo.list` gives them.
 */
const asks = async (
  questions: string[],
  {
    approve = true,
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
  const at = await page(approve ? { ...shown, approve: { repository: 'example/shop', token: 'made-up' } } : shown)
  const rows = sheets(at).join('')
  return { shown, at, rows, buttons: [...rows.matchAll(/data-review="(\d+)"/g)].map(([, number]) => Number(number)) }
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
        [`May ${x} be merged?`, 'Merge PR 41'],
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
      ['May PR 41 be merged? Restart the Host after it.', 'Merge PR 41'],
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
  assert.deepEqual(await noted('Merge PR 41?\n1. Now.\n2. After the backup.', { mark: '' }), ['Merge PR 41?'])
  // A question that the notes cut after it is whole; one that was cut in it says so.
  assert.deepEqual(await noted('2026-01-15 07:00 UTC: Merge PR 41? Recommend: ye', { omitted: 40 }), ['Merge PR 41?'])
  assert.deepEqual(await noted('2026-01-15 07:00 UTC: The release wai', { omitted: 40 }), ['The release wai…'])
  assert.deepEqual(await noted('May the nightly export run on the second machine too, so that both shops have their files? Restart the Host after it.'), [
    'May the nightly export run on the second machine…',
  ])
  assert.deepEqual(await noted(`${'x'.repeat(90)}?`), [`X${'x'.repeat(47)}…`])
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

test('a question that names a pull request that a cut list does not hold, by its link or as owner/name#41, has "Review" and is a link in the text', async () => {
  const cut = { omitted: 4 }
  for (const words of [
    'Merge https://github.com/example/shop/pull/370?',
    'Merge example/shop#370?',
    'Merge Example/Shop#370 (https://github.com/example/shop/pull/370)?',
  ]) {
    const one = await asks([words], { cut })
    assert.deepEqual(one.buttons, [370], words)
    assert.match(one.rows, /<h2[^>]*>.*<a href="https:\/\/github\.com\/example\/shop\/pull\/370">[^<]*370<\/a>.*<\/h2>/i, words)
    assert.match(text(one.rows), /shop, asked 2 h ago Review PR 370 You answer/, words)
  }
  // Also where `status` only says that there are more, could not read the list, or left the repository out.
  assert.deepEqual((await asks(['Merge example/shop#370?'], { cut: { atLeast: true } })).buttons, [370])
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
    assert.match(sheets(await page({ ...shown, approve: { repository: 'example/shop', token: 'made-up' } }))[0]!, /data-review="370"/)
  }
  // With the sole repository, a number alone too.
  assert.deepEqual((await asks(['Merge pull request 370?'], { cut })).buttons, [370])
  // The button opens the dialog of that number.
  const { at, sent } = await approving([is({ reading: true })], (await asks(['Merge example/shop#370?'], { cut })).shown)
  assert.match(at.press({ review: '370' }), /Review pull request #370/)
  await at.settle()
  assert.deepEqual(sent, ['approve?number=370'])
  // No row where the page may not approve, none of another repository, and none for a number that is cut.
  for (const [words, approve] of [
    ['Merge example/shop#370?', false],
    ['Merge example/other#370?', true],
    ['Merge https://github.com/example/other/pull/370?', true],
    ['Merge example/shop#37…', true],
  ] as const) {
    const one = await asks([words], { cut, approve })
    assert.doesNotMatch(one.rows, /data-review/, words)
  }
})

test('a question has in its dialog each pull request that it is known to name, with its title and its repository beside "Review", and none that it may not mean or that the page does not know', async () => {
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
  const cases: [why: string, options: Parameters<typeof asks>[1], buttons: number[], words: string[]][] = [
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
      'it may be about another repository, and shows which one "Review" reads',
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
    [
      'one the page does not know',
      {},
      [],
      ['Merge pull request 999?', 'Merge PR 36…', 'Raise the limit to 365?', 'Merge example/shop#999?', 'Merge https://github.com/example/shop/pull/999?'],
    ],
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
  for (const [why, options, buttons, all] of cases)
    for (const words of all) {
      const one = await asks([words], options)
      assert.deepEqual(one.buttons, buttons, `${why}: ${words}`)
      if (options === several || options?.pulls || options?.repositories) assert.equal(/PR \d+<\/a>/.test(one.rows), buttons.length > 0, `${why}: ${words}`)
      for (const number of buttons)
        if (number !== 370)
          assert.ok(
            text(one.rows).includes(`Pull ${number} example/shop PR ${number} ${buttons.length === 1 ? `Review PR ${number} ` : ''}`),
            `${why}: ${words}: ${text(one.rows)}`,
          )
    }
  assert.deepEqual((await asks(['Merge pull request 365?', 'Close PR 41?'])).buttons, [365, 41], 'one in each of two questions')
  // Where the page cannot approve, its link, after its title and its repository.
  const linked = await asks(['Merge pull request 365?'], { approve: false })
  assert.match(linked.rows, /Pull 365<\/p><p class="d say">example\/shop <a href="https:\/\/github\.com\/example\/shop\/pull\/365">PR 365<\/a>/)
  assert.deepEqual(linked.buttons, [])
})

test('on System, where more pull requests of the repository are not shown, a number opens the dialog of that pull request', async () => {
  const cut = (
    change: (answer: any) => void = (answer) => {
      answer.pullRequests.items[0].open.omitted = 3
    },
  ) => made(change)
  const { at, sent } = await approving([is({ reading: true })], cut())
  const health = systemOf(at)
  at.turn(false)
  at.go('#home?part=pulls')
  assert.match(health, /<label for="num">Review a pull request of Example\/Shop by its number<\/label>/)
  assert.match(health, /<input id="num" inputmode="numeric" autocomplete="off" value="">/)
  assert.match(health, /<button id="bynum" data-bynum="1">Review<\/button>/)
  const type = (value: string) => {
    at.byId('num').value = value
    at.emit('input', { id: 'num', value })
  }
  for (const value of ['', 'x', '0', '-4', '4.5', '1e3', '#41', '1234567890', '41 42']) {
    type(value)
    at.press({ bynum: '1' })
    assert.equal(at.dialog().open, false, value)
    assert.equal(at.byId('numwhy').textContent, 'Type a number of 1 to 9 digits.', value)
  }
  // What is typed, and what was said of it, stay when the page reads again.
  at.press({ now: '1' })
  await at.settle()
  assert.match(at.byId('view').innerHTML, /<input id="num" [^>]*value="41 42">.*<p id="numwhy" class="bad" role="alert">Type a number of 1 to 9 digits\.<\/p>/s)
  // The caret stays where it was, also in the field that was drawn again.
  const caret: number[][] = []
  at.found.set('#num', { focus: () => {}, setSelectionRange: (...range: number[]) => void caret.push(range) })
  at.focus({ id: 'num', selectionStart: 2, selectionEnd: 2, closest: () => null })
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(caret, [[2, 2]])
  at.focus({ dataset: {}, closest: () => null })
  type('370')
  assert.equal(at.byId('numwhy').textContent, '')
  assert.deepEqual(sent, [])
  at.emit('keydown', { id: 'num' }, { key: 'Enter' })
  await at.settle()
  assert.match(at.dialog().innerHTML, /Review pull request #370/)
  assert.deepEqual(sent, ['approve?number=370'])
  // The repository may be among those that `status` left out whole.
  const left = await approving(
    [],
    cut((answer) => {
      answer.pullRequests = { items: [], omitted: 2 }
    }),
  )
  assert.match(systemOf(left.at), /<input id="num"/)
  // None where the list of the repository is whole and only other repositories are left out.
  const others = await approving(
    [],
    cut((answer) => {
      answer.pullRequests.omitted = 2
    }),
  )
  assert.doesNotMatch(systemOf(others.at), /id="num"/)
  // None where the list of the repository is whole, also when another is cut, and none where the page may not approve.
  const other = await approving(
    [],
    cut((answer) => {
      answer.pullRequests.items.push({ repository: 'example/other', open: { items: [], omitted: 3 } })
    }),
  )
  assert.doesNotMatch(systemOf(other.at), /id="num"/)
  assert.doesNotMatch(systemOf(await page(cut())), /id="num"/)
  assert.doesNotMatch((await approving([], cut())).at(''), /id="num"/)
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
    [...html.matchAll(/<button (class="q" id="quota-[^"]*" data-acc="([^"]*)"[^>]*)>([\s\S]*?)<\/button>/g)].map(([, tag, ref, row]) => [
      ref!,
      { tag: tag!, html: row!, text: text(row!) },
    ]),
  )

/** A press as the view tells it. */
const pressOf = (number: number, state: string, more: object = {}) => ({
  number,
  head: HEAD,
  url: `https://github.com/example/shop/pull/${number}`,
  at: '2026-01-15T08:59:00.000Z',
  state,
  ...more,
})
/** The rows of Home that wait or tell of a press: their lines, and their state at the right. */
const following = (html: string) =>
  [...html.matchAll(/<button class="it[^"]*" id="[^"]*" data-wait=[\s\S]*?<\/button>/g)].map(([row]) => ({
    lines: [...row.matchAll(/<span (?:data-fit="" )?class="[td]">([\s\S]*?)<\/span>/g)].map(([, line]) => text(line!)),
    state: text(/<span class="st[^"]*">([\s\S]*?)<\/span>/.exec(row)?.[1] ?? ''),
  }))
/** Pages on one dashboard whose view and answers a test sets; its presses are those of `shown.approve`. */
async function pressing(questions: string[], open = [41, 365], { repositories = ['example/shop'], cut = {} as object } = {}) {
  const made0 = (numbers: number[], at: string) => ({
    ...made((answer) => {
      quiet(answer)
      answer.at = at
      answer.pullRequests.items = repositories.map((repository, n) => ({
        repository,
        open: { omitted: 0, items: n ? [] : numbers.map((number) => pullOf(number)), ...(n ? {} : cut) },
      }))
      answer.operator.asked.items = [{ project: 'shop', changedAt: AT, text: questions.map((one) => `- 2026-01-15 07:00 UTC: ${one}`).join('\n'), omitted: 0 }]
    }, noAccounts),
    began: at,
    approve: { repository: 'Example/Shop', token: 'made-up', presses: [] as object[], closed: [] as object[] },
  })
  const shown: any = made0(open, AT)
  /** A new view, read at `at`, in which these are open; the presses stay. */
  const next = (numbers: number[], at: string) => Object.assign(shown, made0(numbers, at), { approve: shown.approve })
  let answer: { status: number; body: object } | Promise<{ status: number; body: object }> = { status: 200, body: {} }
  let state = {}
  const sent: any[] = []
  const storage = new Map<string, string>()
  const opened = () =>
    page(shown, {
      storage,
      approve: async (url, body) => {
        sent.push(body ?? url)
        if (body?.do === 'merge') return answer
        return { status: 200, body: { number: 41, read: read('merge'), ...state } }
      },
    })
  const at = await opened()
  /** The whole way of the operator, up to the press. */
  const approve = async () => {
    at.press({ review: '41' })
    await at.settle()
    at.press({ merge: HEAD })
    await at.settle()
  }
  return {
    at,
    shown,
    next,
    sent,
    opened,
    storage,
    approve,
    answers: (to: typeof answer) => (answer = to),
    finds: (found: object) => (state = { read: found }),
    row: () => following(at.byId('view').innerHTML)[0],
  }
}

test('from the press on the rows of the pull request say what becomes of it, in every window, and end as merged, not merged and why, or not sent', async () => {
  const one = await pressing(['Merge PR 41?'])
  const { at, shown, row } = one
  assert.deepEqual(row(), { lines: ['Merge PR 41?'], state: '2 h ago' })
  let arrive = (_: { status: number; body: object }) => {}
  one.answers(new Promise((resolve) => (arrive = resolve)))
  await one.approve()
  assert.deepEqual(row(), { lines: ['Merge PR 41?'], state: 'Merging…' })
  assert.match(systemOf(at), /<button id="review-h-41" data-review="41" aria-label="Merging…, review PR 41">Merging…<\/button>/)
  at()
  // A view of before the press says nothing of it, and closing the dialog changes nothing.
  at.press({ close: '1' })
  await at.later()
  assert.equal(row()!.state, 'Merging…')
  arrive({ status: 200, body: { number: 41, merge: { head: HEAD, url: PULL } } })
  // The words by which the page tells such an end are those that the server gives.
  const taken = 'the approval was taken back'
  assert.ok(readFileSync(join(import.meta.dirname, '..', 'src', 'approve-button.ts'), 'utf8').includes(`'${taken}'`))
  const ended = '2026-01-15T09:05:00.000Z'
  at.press({ wait: (waiting(at.byId('view').innerHTML) as unknown as [{ wait: string }])[0].wait })
  for (const [press, state, why] of [
    [pressOf(41, 'runs'), 'Merging…', ''],
    [pressOf(41, 'waits', { waits: 'dev', reason: '`check` on dev ended failure' }), 'Waiting for dev', ''],
    [
      pressOf(41, 'waits', { waits: 'gate', reason: 'the gate answers not-yet', reasons: [MISSING[13]![0], MISSING[1]![0], 'ask: one'] }),
      'Waiting',
      'It changed after its last review and 1 more',
    ],
    [pressOf(41, 'waits', { waits: 'gate', reasons: [MISSING[1]![0]] }), 'Waiting', 'Tests are still running'],
    [pressOf(41, 'waits', { waits: 'again', reason: 'the gate <b>failed</b>' }), 'Trying again', 'The gate <b>failed</b>'],
    [pressOf(41, 'waits', { waits: 7 }), 'Waiting for PR 7', ''],
    [pressOf(41, 'not-merged', { ended, reason: 'the gate <b>answers</b> not-yet' }), 'Not merged', 'The gate <b>answers</b> not-yet'],
    [pressOf(41, 'not-merged', { ended, reason: taken }), 'Not sent', 'The approval was taken back'],
    [pressOf(41, 'not-known', { ended, reason: 'stopped' }), 'Not known', 'Look at the pull request on GitHub'],
    [pressOf(41, 'merged', { ended }), 'Merged', ''],
  ] as const) {
    shown.approve.presses = [press]
    await at.later()
    assert.deepEqual(row(), { lines: ['Merge PR 41?'], state })
    // Another browser, or this one after a reload.
    const other = await one.opened()
    assert.deepEqual(following(other()), [{ lines: ['Merge PR 41?'], state }])
    assert.match(systemOf(other), new RegExp(`data-review="41"[^>]*>${state}</button>`))
    // The dialog of the question has the whole of it, and changes with it while it is open.
    assert.ok(text(at.byId('fates').innerHTML).startsWith(`PR 41: ${state}${why && `. ${why}`}`), state)
    const [{ wait }] = waiting(other()) as unknown as [{ wait: string }]
    assert.ok(text(other.press({ wait })).includes(`PR 41: ${state}`), state)
  }
  assert.ok(!systemOf(at).includes('<b>answers'))
})

test('that the file of the approvals could not be read or written is said on System, and counts as a part that was not read; without a repository to approve in there is no Review', async () => {
  const { at, shown } = await pressing(['Merge PR 41?'])
  const parts = () => Number(/Not read (\d+)/.exec(text(systemOf(at)))![1])
  const before = parts()
  assert.doesNotMatch(text(systemOf(at)), /approvals/i)
  shown.approve.trouble = 'The approvals that waited could not be read: <it> is not JSON.'
  await at.later()
  assert.match(text(systemOf(at)), /The approvals that waited could not be read: <it> is not JSON\./)
  assert.equal(parts(), before + 1)
  // A page that offers no approval names no repository for them.
  assert.match(systemOf(at), /data-review=/)
  shown.approve.repository = ''
  await at.later()
  assert.doesNotMatch(systemOf(at), /data-review=|data-bynum=/)
})

test('a press that the dashboard refused, did not answer or forgot is said for what it is, and nothing is said to be merged', async () => {
  const refused = await pressing(['Merge PR 41?'])
  refused.answers({ status: 409, body: { refused: 'another read gave another answer' } })
  await refused.approve()
  assert.deepEqual(refused.row(), { lines: ['Merge PR 41?'], state: 'Not sent' })
  // It stays until the view tells of a press or an end after it, not of one from before.
  refused.shown.approve.presses = [pressOf(365, 'runs')]
  await refused.at.later()
  assert.equal(refused.row()!.state, 'Not sent')
  refused.shown.approve.presses = [pressOf(41, 'runs')]
  await refused.at.later()
  assert.equal(refused.row()!.state, 'Merging…')
  // A dashboard that was started again knows no press: the row is as before it.
  Object.assign(refused.shown.approve, { token: 'another', presses: [] })
  await refused.at.later()
  assert.deepEqual(refused.row(), { lines: ['Merge PR 41?'], state: '2 h ago' })
  // An end that the view tells later stands for what was refused before it.
  const [early, late] = ['2026-01-15T09:01:00.000Z', '2026-01-15T09:02:00.000Z']
  for (const [before, after] of [
    [{ presses: [pressOf(41, 'runs')] }, { presses: [pressOf(41, 'merged', { ended: late })] }],
    [{ closed: [{ number: 41, at: early, merged: true }] }, { closed: [{ number: 41, at: late, merged: true }] }],
  ]) {
    const one = await pressing(['Merge PR 41?'])
    one.answers({ status: 409, body: { refused: 'busy' } })
    Object.assign(one.shown.approve, before)
    await one.at.later()
    await one.approve()
    await one.at.later()
    // What the view says goes on stands before a press that was refused.
    assert.equal(one.row()!.state, 'presses' in before! ? 'Merging…' : 'Not sent')
    Object.assign(one.shown.approve, after)
    await one.at.later()
    assert.equal(one.row()!.state, 'Merged')
  }
  // So it is with a press that was taken and that the next view does not tell.
  const taken = await pressing(['Merge PR 41?'])
  taken.answers({ status: 200, body: { number: 41, merge: { head: HEAD, url: PULL } } })
  await taken.approve()
  assert.equal(taken.row()!.state, '2 h ago')

  const lost = await pressing(['Merge PR 41?'])
  const none = Promise.reject(new TypeError('no connection'))
  none.catch(() => {})
  lost.answers(none)
  await lost.approve()
  assert.equal(lost.row()!.state, 'Not known')
  lost.shown.approve.presses = [pressOf(41, 'waits', { waits: 'dev' })]
  await lost.at.later()
  assert.equal(lost.row()!.state, 'Waiting for dev')
})

test('a question is over when each pull request it names is, and leaves with the next view, while a refused press keeps its row', async () => {
  const ended = '2026-01-15T09:05:00.000Z'
  const [now, then] = ['2026-01-15T09:04:00.000Z', '2026-01-15T09:06:00.000Z']
  const merged = pressOf(41, 'merged', { ended })
  const closed = { number: 41, url: PULL, at: ended, merged: false, into: 'dev' }
  const seen = async (questions: string[], approve: object, open: number[], more: object = {}) => {
    const one = await pressing(questions, [41, 365], more)
    one.next([41, 365], now)
    Object.assign(one.shown.approve, approve)
    await one.at.later()
    const shows = () => [headings(one.at.byId('view').innerHTML)[0], following(one.at.byId('view').innerHTML).map(({ state }) => state)]
    const before = shows()
    one.next(open, then)
    await one.at.later()
    // Also in a browser that opens now.
    const after = shows()
    assert.deepEqual([headings((await one.opened())())[0], after[0]], [after[0], after[0]])
    return { ...one, before, after }
  }
  for (const [approve, state] of [
    [{ presses: [merged] }, 'Merged'],
    [{ closed: [closed] }, 'Closed'],
    [{ closed: [{ ...closed, merged: true }] }, 'Merged'],
  ] as const) {
    for (const words of [
      'Merge PR 41?',
      'Merge example/shop#41?',
      `Merge ${PULL}?`,
      `May ${PULL} be merged?`,
      `Merge ${PULL}`,
      'Merge PR 41, that is example/shop#41, #41?',
      'Close #41?',
      'May PR 41 go in, with the new rule?',
    ]) {
      const { before, after } = await seen([words], approve, [365])
      assert.deepEqual(
        [before, after],
        [
          ['1 All quiet', [state]],
          ['1 All quiet', []],
        ],
        words,
      )
    }
  }
  // One that names more stays until all are, also where the view no longer lists the first.
  const both = await seen(['Merge PRs 41 and 365?'], { presses: [merged] }, [365])
  assert.deepEqual(
    [both.before, both.after],
    [
      ['1 1 thing for you', ['1 of 2 merged']],
      ['1 1 thing for you', ['1 of 2 merged']],
    ],
  )
  both.shown.approve.presses.push(pressOf(365, 'merged', { ended: '2026-01-15T09:07:00.000Z' }))
  both.next([], '2026-01-15T09:08:00.000Z')
  await both.at.later()
  assert.match(both.at.byId('view').innerHTML, /^<h1>All quiet/)
  // One of which another number is not known to be over stays, and says what became of the first.
  for (const more of [{}, { cut: { omitted: 4 } }]) {
    for (const words of [
      'Merge PR 41 and #370?',
      'Merge example/shop#41 and #7?',
      'Merge PR 41 and 365?',
      'Merge PR 41 within 30 minutes?',
      'Merge PR 41 and no.370?',
      'Merge PR 41, after pull/370?',
      'Merge PR 41 and GH-370?',
      'Merge PR 41, that is PR-41/370?',
      'Merge PR 41, that is PR41-370?',
      'Merge PR 41, that is PR-41.370?',
      'Merge PR 41, that is pull/41/370?',
    ]) {
      const { before, after } = await seen([words], { presses: [merged] }, [365], more)
      assert.deepEqual(
        [before, after],
        [
          ['1 1 thing for you', ['Merged']],
          ['1 1 thing for you', ['Merged']],
        ],
        words,
      )
    }
  }
  const mixed = await seen(['Merge PRs 41 and 365?'], { presses: [merged], closed: [{ ...closed, number: 365 }] }, [])
  assert.deepEqual(
    [mixed.before, mixed.after],
    [
      ['1 All quiet', ['1 merged, 1 closed']],
      ['1 All quiet', []],
    ],
  )
  assert.deepEqual((await seen(['Merge PRs 41, 365 and 366?'], { presses: [merged], closed: [{ ...closed, number: 365 }] }, [366])).after, [
    '1 1 thing for you',
    ['1 merged, 1 closed of 3'],
  ])
  // One that is not open any more, whatever became of it, holds nothing back and is not counted.
  const unknown = pressOf(365, 'not-known', { ended })
  assert.deepEqual((await seen(['Merge PRs 41 and 365?'], { presses: [merged, unknown] }, [])).after, ['1 All quiet', []])
  assert.deepEqual((await seen(['Merge PRs 41 and 370?'], { presses: [merged] }, [365])).before, ['1 All quiet', ['Merged']])
  // The same number of another repository is another pull request, and so is one of a list that was cut. Beside the plain
  // forms any digit, and any github.com, may name one more.
  const several = { repositories: ['example/shop', 'example/other'] }
  const table: [words: string, more?: object][] = [
    ['Merge https://github.com/example/shop/pull/41—#370?'],
    ['Merge PR 41 and _github.com/example/far/pull/41_?'],
    ["Merge github.com/example/far's PR 41?"],
    ['Merge PR 41, not https://github.com/example/far?u=https://www.github.com/example/other/pull/41?'],
    ['Merge PR 41 of example/other?'],
    ['Merge https://github.com/example/other/pull/41?'],
    ['Merge PR 41?', several],
    ['Merge example/shop#41 and PR 7?', several],
    ['Merge PR 41 and PR 370?', { cut: { omitted: 4 } }],
    ['Merge example/shop#41 and PR 41 of example/far?'],
    ['Merge PR #41 and example/far PR #41?'],
    ['Merge PR 41 and github.com/example/far/pull/41?'],
    ['Merge PR 41 and http://github.com/example/far/pull/41?'],
    ['Merge PR 41 and https://www.github.com/example/far/pull/41?'],
    ['Merge PR 41 and GitHub.com/example/far?'],
    ['Merge PR 41 of github.com/example/far?'],
    ['Merge PR 41 of https://github.com/example/far?'],
    ['Merge PR 41 and github.com/example/far#370?'],
    [`Merge ${PULL}?w=1 now?`],
    [`Merge ${PULL}/files?`],
    ['Merge PR 41 and https://github.com/example/far/pull/37… now?'],
    [`Merge ${PULL}#370?`],
    ['Merge #41, that is PR-41?'],
    ['Merge #41#370?'],
    ['Merge PR 41, as no-2.md says?'],
    ['Merge PR 41 with utf8?'],
    ['Merge PR 41 for v1.2.3?'],
    ['Merge PR 41 and PR ٣٧٠?'],
  ]
  for (const [words, more] of table) assert.equal((await seen([words], { presses: [merged] }, [365], more)).after[0], '1 1 thing for you', words)
  const refused = await seen(['Merge PR 41?'], { presses: [pressOf(41, 'not-merged', { ended, reason: 'refused' })] }, [41, 365])
  assert.deepEqual(refused.after, ['1 1 thing for you', ['Not merged']])
  // One that was closed and is open again asks again, also while the server still tells the read that found it closed.
  const again = await seen(['Merge PR 41?'], { closed: [closed] }, [365])
  again.next([41, 365], '2026-01-15T09:09:00.000Z')
  await again.at.later()
  assert.deepEqual([headings(again.at.byId('view').innerHTML)[0], again.row()], ['1 1 thing for you', { lines: ['Merge PR 41?'], state: '2 h ago' }])
  // A read of the dialog that finds it closed asks for a new view, in which the question can leave.
  const found = await pressing(['Merge PR 41?'])
  found.finds({ ...read('not-yet'), closed: { merged: true, into: 'dev' } })
  found.at.press({ review: '41' })
  await found.at.settle()
  assert.equal(found.at.viewed().at(-1), 'view.json?refresh')
  // The server tells an end for 30 minutes. A question that the notes still hold after that is shown again.
  const old = await seen(['Merge PR 41?'], { presses: [merged] }, [365])
  old.shown.approve.presses = []
  await old.at.later()
  assert.match(old.at.byId('view').innerHTML, /^<h1>1 thing for you/)
  assert.equal(old.storage.size, 0)
})

test('the open dialog of a question follows its pull requests with each view to the end, and keeps the focus or gives it to the heading', async () => {
  const said = (one: Awaited<ReturnType<typeof pressing>>) => text(one.at.byId('fates').innerHTML)
  const open = (one: Awaited<ReturnType<typeof pressing>>) => {
    one.at.press({ wait: (waiting(one.at.byId('view').innerHTML) as unknown as [{ wait: string }])[0].wait })
    const focused: string[] = []
    for (const id of ['dh', 'review-q-41'])
      Object.assign(one.at.byId(id), { id, closest: () => null, dataset: {}, focus: () => void (focused.push(id), one.at.focus(one.at.byId(id))) })
    one.at.byId('review-q-41').focus()
    return focused
  }
  const ended = '2026-01-15T09:05:00.000Z'
  // The notes may hold the question after the end, or not any more.
  for (const held of [true, false]) {
    const one = await pressing(['Merge PR 41?'])
    const focused = open(one)
    one.shown.approve.presses = [pressOf(41, 'runs')]
    await one.at.later()
    assert.deepEqual([said(one), focused.at(-1)], ['PR 41: Merging… Review PR 41', 'review-q-41'])
    one.shown.approve.presses = [pressOf(41, 'merged', { ended })]
    one.next([365], '2026-01-15T09:06:00.000Z')
    if (!held) one.shown.asked = []
    await one.at.later()
    assert.deepEqual([said(one), focused.at(-1), one.at.timers.length], ['PR 41: Merged', 'dh', 1])
  }
  // One that is over while the view still lists it cannot be reviewed.
  const listed = await pressing(['Merge PR 41?'])
  open(listed)
  listed.shown.approve.presses = [pressOf(41, 'merged', { ended })]
  await listed.at.later()
  assert.equal(said(listed), 'PR 41: Merged')
  // One that was not open when the dialog was opened can be open in a later view.
  const later = await pressing(['Merge PR 41?'], [365])
  open(later)
  assert.equal(said(later), '')
  later.shown.approve.presses = [pressOf(41, 'not-known', { ended })]
  await later.at.later()
  assert.equal(said(later), 'PR 41: Not known. Look at the pull request on GitHub')
  later.shown.approve.presses = []
  later.next([41, 365], '2026-01-15T09:06:00.000Z')
  await later.at.settle()
  later.at.press({ now: '1' })
  await later.at.settle()
  assert.equal(said(later), 'Review PR 41')
  // Where nothing has the focus, a new view gives it to nothing.
  const nowhere = await pressing(['Merge PR 41?'])
  const focused = open(nowhere)
  nowhere.at.focus(null as never)
  focused.length = 0
  nowhere.shown.approve.presses = [pressOf(41, 'runs')]
  await nowhere.at.later()
  assert.deepEqual([said(nowhere), focused], ['PR 41: Merging… Review PR 41', []])
})

test('a page that is seen asks again within ten seconds, without saying that it reads and without losing what is open, and reads System anew when it is seen again after 15 seconds', async () => {
  const one = await pressing(['Merge PR 41?'])
  const { at, shown } = one
  const sync = () => at.byId('sync').textContent
  const waited = () => at.delays.at(-1)!
  // Also while no press is known: one of another browser shows as soon.
  assert.deepEqual([at.timers.length, waited() <= 9000, sync()], [1, true, ''])
  at.byId('view').innerHTML = 'as it stands'
  const said: string[] = []
  let words = ''
  Object.defineProperty(at.byId('sync'), 'textContent', { get: () => words, set: (value: string) => void said.push((words = value)) })
  await at.later()
  assert.deepEqual([at.byId('view').innerHTML, at.timers.length, said.join('')], ['as it stands', 1, ''])
  shown.approve.presses = [pressOf(41, 'runs')]
  await at.later()
  assert.deepEqual([one.row()!.state, at.timers.length, waited() <= 9000, sync()], ['Merging…', 1, true, ''])
  // After the end it asks on until the view that began after it is there, whatever fails meanwhile; System is read by the server.
  shown.approve.presses = [pressOf(41, 'not-merged', { ended: '2026-01-15T09:05:00.000Z', reason: 'refused' })]
  await at.later()
  assert.equal(waited(), 3000)
  Object.assign(shown, { reading: true })
  await at.later()
  assert.match(sync(), /Reading…$/)
  one.next([41], '2026-01-15T09:06:00.000Z')
  delete shown.reading
  await at.later()
  assert.equal(sync(), '')
  assert.deepEqual([[...new Set(at.viewed())], waited()], [['view.json?open', 'view.json'], 8000])

  // A window that comes back: after more than 15 seconds with a new read, and before that without.
  for (const [seconds, asks] of [
    ['10', 'view.json'],
    ['16', 'view.json?open'],
  ] as const) {
    at.passTo('2026-01-15T09:07:00.000Z')
    at.seen(false)
    await at.later()
    at.passTo(`2026-01-15T09:07:${seconds}.000Z`)
    at.seen(true)
    await at.settle()
    assert.equal(at.viewed().at(-1), asks, seconds)
  }

  // The server begins no read within 15 seconds of the last: a press on Refresh says that it reads until the new view is there.
  at.press({ now: '1' })
  await at.settle()
  assert.match(sync(), /Reading…$/)
  await at.later()
  assert.equal(at.viewed().at(-1), 'view.json?refresh')
  assert.match(sync(), /Reading…$/)
  one.next([41], '2026-01-15T09:08:00.000Z')
  await at.later()
  assert.equal(sync(), '')
  await at.later()
  assert.equal(at.viewed().at(-1), 'view.json')
  // It names the view it holds. An answer without the view leaves that as it is, and what it tells beside is new.
  shown.tag = 'abc'
  shown.error = 'gone'
  await at.later()
  delete shown.error
  shown.approve.presses = [pressOf(41, 'runs')]
  await at.later()
  assert.equal(at.viewed().at(-1), 'view.json?have=abc')
  assert.deepEqual([one.row(), at.byId('old').hidden], [{ lines: ['Merge PR 41?'], state: 'Merging…' }, true])
  at.press({ now: '1' })
  await at.settle()
  assert.equal(at.viewed().at(-1), 'view.json?refresh&have=abc')
  // Of another view nothing of the one it held stays.
  shown.namesFailed = 'made up'
  shown.tag = 'def'
  await at.later()
  assert.match(systemOf(at), /The names could not be read: made up/)
  delete shown.namesFailed
  shown.tag = 'ghi'
  await at.later()
  assert.doesNotMatch(systemOf(at), /The names could not be read/)
})

test('Quota used has one line for each Account that a command signs in, those that can work first: its name, a meter and the percent of its fullest window, in the colour of a fault where it cannot work', async () => {
  const until = '2026-01-17T12:39:00.000Z'
  const reset = '2026-01-15T08:00:00.000Z'
  const read = (observedAt: string) => ({ quota: { observedAt, windows: usual(1, 2) } })
  const workers = [
    account('claude-code/1', 'headroom', usual(9, 38), { quotaCeilingPercent: 90 }),
    account('claude-code/2', 'over', usual(10, 92), { until }),
    account('claude-code/3', 'resting', usual(10, 100), { until: '2026-01-15T12:39:00.000Z' }),
    account('claude-code/4', 'headroom', usual(10, 90), { quotaCeilingPercent: 90 }),
    account('claude-code/5', 'over', usual(10, 20), { until: '2026-02-03T12:39:00.000Z' }),
    account('claude-code/6', 'over'),
    account('claude-code/7', 'over', usual(10, 20)),
    account('claude-code/8', 'headroom', { five_hour: win(33, reset), seven_day: win(5) }, { quotaCeilingPercent: rowConfig(undefined).quotaCeilingPercent }),
    account('codex/6', 'headroom', { ...usual(10, 20), opus_week: win(96) }),
    account('codex/1', 'headroom', undefined, read('2026-01-15T07:00:00.000Z')),
    account('codex/2', 'signed-out', usual(1, 2)),
    account('codex/3', 'headroom'),
    account('codex/4', 'blind', undefined, read('2026-01-15T08:30:00.000Z')),
    account('codex/5', 'blind'),
    account('codex/7', 'blind', undefined, read('2026-01-08T08:30:00.000Z')),
    account('kimi-website/1', 'headroom'),
    account('muse-website/1', 'signed-out'),
  ]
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
              ['running', 'kimi-website/1'],
            ],
          ],
        ]),
      },
    ],
  ]
  const change = noneNamed
  const answers = { shown, workers: { result: { workers } as any }, ...names({ 'claude-code/2': { label: 'Night work' } }) }
  const at = await page(made(change, answers))
  const home = at()
  const rows = quotaRows(home)
  const works = ['claude-code/1', 'claude-code/8', 'codex/6', 'codex/1', 'codex/3', 'codex/4', 'codex/5', 'codex/7']
  assert.deepEqual(
    [...rows.keys()],
    [...works, 'claude-code/2', 'claude-code/3', 'claude-code/4', 'claude-code/5', 'claude-code/6', 'claude-code/7', 'codex/2'],
  )
  assert.match(home, /<section id="quota" tabindex="-1"><h2>Quota used<\/h2><button class="q"/)
  /** The percent of a line, whether it has the colour of a fault, and why for a screen reader and a resting pointer. */
  const says = (ref: string) => {
    const { tag, html } = rows.get(ref)!
    const [, bad, number] = /<span class="st( bad)?">([^<]*)<\/span>/.exec(html)!
    const meter = /<span class="meter( bad)?"><i data-w="(\d+)"><\/i><\/span>/.exec(html)
    assert.equal(meter?.[2], /\d+/.exec(number!)?.[0], ref)
    if (meter) assert.equal(meter[1], bad, ref)
    const why = /<span class="rw">, ([^<]*)<\/span>/.exec(html)?.[1]
    assert.equal(/ title="([^"]*)"/.exec(tag)?.[1], why, ref)
    return [text(/<span class="nm">([^<]*)</.exec(html)![1]!), number, ...(bad ? ['bad'] : []), ...(why ? [why] : [])].join(' | ')
  }
  for (const [ref, line] of [
    ['claude-code/1', 'Claude 1 | 38%'],
    // A window that has reset since the reading has no number.
    ['claude-code/8', 'Claude 8 | 5%'],
    ['codex/6', 'Codex 6 | 96%'],
    // An old number, and one of an Account whose quota is not known, is marked. Days ago, a day of the week would be read as one to come.
    ['codex/1', 'Codex 1 | ~2% | read 07:00'],
    ['codex/4', 'Codex 4 | ~2% | read 08:30'],
    ['codex/7', 'Codex 7 | ~2% | read 8 Jan'],
    ['codex/3', 'Codex 3 | – | quota not known'],
    ['codex/5', 'Codex 5 | – | quota not known'],
    ['claude-code/2', 'Night work | 92% | bad | back Sat 12:39'],
    ['claude-code/3', 'Claude 3 | 100% | bad | back 12:39'],
    ['claude-code/4', 'Claude 4 | 90% | bad | at its ceiling'],
    ['claude-code/5', 'Claude 5 | 20% | bad | back 3 Feb'],
    ['claude-code/6', 'Claude 6 | – | bad | out of quota'],
    ['claude-code/7', 'Claude 7 | 20% | bad | at its ceiling'],
    ['codex/2', 'Codex 2 | 2% | bad | signed out'],
  ] as const)
    assert.equal(says(ref), line)
  // A press opens what the row leaves out.
  assert.match(text(at.press({ acc: 'codex/1' })), /Weekly limit Resets 02:00, 18 Jan, read at 07:00 2% used/)
  assert.match(text(at.press({ acc: 'codex/6' })), /Usage limits Opus week .* 96% used 5-hour limit/)
  assert.match(text(at.press({ acc: 'claude-code/2' })), /Weekly limit .* 92% used/)
  assert.match(
    text(at.press({ acc: 'claude-code/1' })),
    /^Claude 1 claude-code\/1 Quota left Usage limits 5-hour limit Resets 11:00 System stops at 90% 9% used .*Running The export command writes CSV/,
  )

  // The others are one row, whose dialog lists them by the place where they sign in, each a button to its own dialog.
  assert.match(home, /<button class="it" id="others" data-others="1"><span class="t">2 website accounts<\/span><\/button>/)
  const others = at.press({ others: '1' })
  assert.deepEqual(headings(others), ['2 2 website accounts', '3 Kimi', '3 Muse'])
  assert.match(others, /<button class="acc" data-acc="kimi-website\/1"><span>kimi-website\/1<br><span class="d">1 Work running<\/span>/)
  assert.match(others, /<button class="acc" data-acc="muse-website\/1"><span>muse-website\/1<br><span class="bad">Sign-in needed<\/span>/)
  assert.doesNotMatch((await page(made(change, { workers: { result: { workers: workers.slice(0, 1) } as any } })))(), /data-others/)
  // Where running Works are left out, the count is no more than a least one.
  const more = await page(
    made((answer) => {
      change(answer)
      answer.running.omitted = 2
    }, answers),
  )
  assert.match(text(more.press({ acc: 'claude-code/1' })), / 2 running Works not shown\./)
})

test('System says of an open pull request that it waits for its merge when its checks passed, but not of one that a running Work is on', async () => {
  const work = (n: number, more: object = {}) => ({ id: ref(n), workflow: 'development', status: 'succeeded', ...more })
  const ready = async (
    works: object[],
    {
      published,
      review,
      reads = 'review',
      status = 'succeeded',
      unread = false,
    }: { unread?: boolean; published?: number; review?: number; reads?: string; status?: 'succeeded' | 'running' } = {},
  ) => {
    const at = await page(
      made(
        (answer) => {
          quiet(answer)
          answer.pullRequests.items[0].open.items = [pullOf(5), pullOf(7, { draft: true }), pullOf(8, { checks: 'pending' }), pullOf(9, { checks: 'failing' })]
          answer.todo.items = [{ project: 'shop', list: listed([item('a', { state: 'in progress' })]) }]
        },
        {
          ...noAccounts,
          lists: [
            [
              'shop',
              {
                result: {
                  project: 'shop',
                  doneEarlier: 0,
                  items: [
                    {
                      id: 'a',
                      title: 'a',
                      when: 'now',
                      state: 'in progress',
                      because: `${ref(9)} runs`,
                      works,
                      pulls: [5, 7].map((number) => ({ repository: 'example/shop', number, state: 'open' })),
                    },
                  ],
                } as any,
              },
            ],
          ],
          shown: unread
            ? [[ref(9), { failed: 'gone' }]]
            : published === undefined
              ? []
              : [
                  [
                    ref(9),
                    {
                      result: {
                        ...workShow(ref(9), [['implement', 'running', []]]),
                        publication: { number: published, url: pullUrl(published), attempts: [] },
                      } as any,
                    },
                  ],
                ],
          works: {
            result: {
              works: review === undefined ? [] : [{ id: ref(2), status, workflow: reads, admittedAt: AT, reviews: { number: review, url: pullUrl(review) } }],
            },
          },
        },
      ),
    )
    return partOf(at, 'pulls')
      .split('<div class="li">')
      .filter((row) => /CI passed, waits for its merge/.test(row))
      .map((row) => Number(/>PR (\d+)<\/a>/.exec(row)![1]))
  }
  assert.deepEqual(await ready([]), [5, 7])
  // A new change of the task has no pull request yet, or its own.
  const change = work(9, { status: 'running' })
  assert.deepEqual(await ready([change, work(1)]), [5, 7])
  assert.deepEqual(await ready([change, work(1)], { published: 7 }), [5])
  // A repair and a review are of the pull request of their change, which a review of it tells.
  const repair = work(9, { status: 'running', repairs: ref(1) })
  assert.deepEqual(await ready([repair, work(2, { workflow: 'review', reviews: ref(1) }), work(1)], { review: 5 }), [7])
  assert.deepEqual(
    await ready([work(9, { status: 'running', workflow: 'review', reviews: ref(1) }), work(2, { workflow: 'review', reviews: ref(1) }), work(1)], {
      review: 5,
    }),
    [7],
  )
  // A running review holds the merge; a reading of the diff does not count for it.
  assert.deepEqual(await ready([], { review: 5, status: 'running' }), [7])
  assert.deepEqual(
    await ready([work(2, { status: 'running', workflow: 'diff-review', reviews: ref(1) }), work(1)], { review: 5, reads: 'diff-review', status: 'running' }),
    [5, 7],
  )
  // Where no answer tells which that is, both; so it is where the running Work could not be read, which may have published.
  assert.deepEqual(await ready([repair, work(1)]), [])
  assert.deepEqual(await ready([change, work(1)], { unread: true }), [])
})

/** A Changelog as the dashboard tells it, of the releases `numbers`, where the Host runs the release 27. */
const changelogOf = ({ next = {} as object, numbers = [27, 26, 25], ...more }: { next?: object; numbers?: number[]; [key: string]: unknown } = {}) => ({
  repository: 'example/shop',
  at: '2026-01-15T08:58:00.000Z',
  next: {
    lines: [told(530, 'See what is new.', '2026-01-15T08:00:00.000Z'), told(528, 'Pause a whole provider.', '2026-01-14T20:15:00.000Z')],
    inside: [{ title: 'Tests name what they share', number: 531, url: pullUrl(531) }],
    ...next,
  },
  releases: numbers.map((number) => ({
    number,
    commit: number === 27 ? status().host.release : String(number).padStart(40, '0'),
    time: `2026-01-${number - 13}T07:00:00.000Z`,
    lines: [told(number * 10, `Brought by ${number}.`, '2026-01-10T07:00:00.000Z')],
    inside: [],
  })),
  older: 0,
  unread: 0,
  ...more,
})
const pullUrl = (number: number) => `https://github.com/example/shop/pull/${number}`
const told = (number: number, sentence: string, time: string) => ({ sentence, number, url: pullUrl(number), time })
/** The part of the Host with the Changelog on `answer`, beside Home; what it asked, and `next` to answer something else. */
const telling = async (answer: object | Promise<object> | undefined, { hash = '#changelog', storage = new Map<string, string>() } = {}) => {
  const urls: string[] = []
  const at = await page(made(), {
    hash,
    storage,
    changelog: async (url) => {
      urls.push(url)
      if (answer instanceof Error) throw answer
      return answer
    },
  })
  at.turn(false)
  await at.settle()
  return { at, urls, next: (to: object | undefined) => void (answer = to), html: () => paneOf(at.byId('view').innerHTML) }
}

test('the Changelog shows what comes next, then each release with its lines, and what has no line only in a fold', async () => {
  const { html } = await telling(changelogOf())
  assert.deepEqual(headings(html()), ['2 Host', '2 Changelog', '3 Coming next', '3 Release 27 07:00, 14 Jan', '3 Earlier'])
  assert.equal(
    text(html()),
    'Host Ready, release aaaaaaa Changelog Release 27 is running. Coming next See what is new. PR 530 08:00 Pause a whole provider. PR 528 20:15, 14 Jan 1 change inside System Tests name what they share PR 531 ' +
      'Release 27 07:00, 14 Jan Brought by 27. PR 270 07:00, 10 Jan Earlier Release 26 07:00, 13 Jan Brought by 26. PR 260 07:00, 10 Jan Release 25 07:00, 12 Jan Brought by 25. PR 250 07:00, 10 Jan',
  )
  // The whole row is the link, and only the folds hold the change without a line and the older releases.
  assert.match(html(), /<a class="it new" href="https:\/\/github\.com\/example\/shop\/pull\/530"><span>See what is new\.<\/span>/)
  assert.deepEqual(
    [...html().matchAll(/<details data-note="([^"]*)"( open)?><summary>/g)].map(([, key, open]) => [key, open]),
    [
      ['inside next', undefined],
      ['release 26', undefined],
      ['release 25', undefined],
    ],
  )
  assert.doesNotMatch(text(html().replace(/<details[\s\S]*?<\/details>/g, '')), /Tests name|Brought by 2[56]/)

  // A time has its day where that is not the day of its release, and for what comes next where it is not today.
  const dated = changelogOf({ numbers: [27] })
  dated.releases[0]!.lines = ['15T05', '14T06', '13T23'].map((time, at) => told(at, 'New.', `2026-01-${time}:00:00.000Z`))
  assert.deepEqual(
    [...(await telling(dated)).html().matchAll(/PR \d+<\/span> <span>([^<]*)</g)].map(([, time]) => time),
    ['08:00', '20:15, 14 Jan', '05:00, 15 Jan', '06:00', '23:00, 13 Jan'],
  )

  // Few words for a part without a line, and for no change at all.
  const inside = [
    { title: 'Tidy', number: 531, url: pullUrl(531) },
    { title: 'Tidier', number: 532, url: pullUrl(532) },
  ]
  const none = changelogOf({ next: { lines: [], inside }, numbers: [27] })
  Object.assign(none.releases[0]!, { lines: [], inside })
  assert.equal(
    text((await telling(none)).html()),
    'Host Ready, release aaaaaaa Changelog Release 27 is running. Coming next Nothing new for you. 2 changes inside System Tidy PR 531 Tidier PR 532 Release 27 07:00, 14 Jan Nothing new for you. 2 changes inside System Tidy PR 531 Tidier PR 532',
  )
  const empty = changelogOf({ next: { lines: [], inside: [] }, numbers: [27] })
  empty.releases[0]!.lines = []
  assert.match(text((await telling(empty)).html()), /Coming next Nothing waits\. Release 27 07:00, 14 Jan No change is known\.$/)
  // A commit without its pull request may be one that waits.
  assert.match(text((await telling(changelogOf({ next: { lines: [], inside: [] }, unread: 1 }))).html()), /Coming next Nothing is known to wait\. Release 27/)

  // What GitHub gives is text, and a link only to an https address; "Hide emails" hides an email in it.
  const bad = { ...told(530, '<img src=x> for a@example.com', AT), url: 'javascript:alert(1)' }
  const rude = changelogOf({ next: { lines: [bad], inside: [{ title: '<b>b@example.com</b>', number: 1, url: pullUrl(1) }] }, failed: '<i>no</i>' })
  const shown = await telling(rude)
  assert.doesNotMatch(shown.html(), /<img|<b>|<i>|javascript:/)
  assert.match(text(shown.html()), /<img src=x> for a@example\.com .*<b>b@example\.com<\/b>/)
  shown.at.press({ hide: '1' })
  assert.doesNotMatch(shown.html(), /example\.com/)
})

test('the Changelog says which release runs, or that another version does, and counts what it does not list with a link to GitHub', async () => {
  const head = (html: string) => text(/Changelog<\/h2>([\s\S]*?)<h3/.exec(html)![1]!)
  const behind = await telling(changelogOf({ numbers: [28, 27, 26] }))
  assert.equal(head(behind.html()), 'Release 27 is running.')
  assert.deepEqual(headings(behind.html()).slice(2), ['3 Coming next', '3 Release 28 07:00, not running yet', '3 Release 27 07:00, 14 Jan', '3 Earlier'])
  const { html } = await telling(changelogOf({ numbers: [26, 25], older: 24, unread: 2 }))
  assert.equal(head(html()), 'Another version is running.')
  assert.deepEqual(headings(html()).slice(2), ['3 Coming next', '3 Release 26 07:00, 13 Jan', '3 Earlier'])
  assert.match(html(), /<a href="https:\/\/github\.com\/example\/shop\/commits\/main">24 older releases<\/a>/)
  assert.match(html(), /<a href="https:\/\/github\.com\/example\/shop\/commits\/dev">2 changes not listed here<\/a>/)
  assert.doesNotMatch(behind.html(), /\/commits\//)
  // Before the first release all of it comes next.
  assert.deepEqual(headings((await telling(changelogOf({ numbers: [] }))).html()), ['2 Host', '2 Changelog', '3 Coming next'])
})

test('Home names the release that runs and asks for the Changelog while it is seen; GitHub is asked when the part of the Host opens and on Refresh, and a failure is said there alone', async () => {
  const { at, urls, next, html } = await telling(changelogOf(), { hash: '#home' })
  const row = () => text(/<a class="it" id="at-host" href="#home\?part=host">([\s\S]*?)<\/a>/.exec(at.byId('view').innerHTML)?.[1] ?? 'none')
  assert.deepEqual([row(), urls.splice(0)], ['Release 27', ['changelog.json']])
  // Neither a failure nor an answer that is not there yet is said in the list.
  next({ ...changelogOf(), failed: 'the read failed' })
  await at.later()
  assert.doesNotMatch(text(at.byId('view').innerHTML), /the read failed/)
  // While no Changelog tells the number, the commit stands there.
  next({ repository: 'example/shop', reading: true })
  await at.later()
  assert.equal(row(), 'Release aaaaaaa')
  assert.ok(at.delays.at(-1)! <= 5000, 'it asks on while GitHub is read')
  next(changelogOf({ numbers: [26] }))
  await at.later()
  assert.equal(row(), 'Release aaaaaaa')
  next(changelogOf())
  await at.later()
  assert.equal(row(), 'Release 27')
  urls.splice(0)

  at.go('#changelog')
  await at.settle()
  assert.deepEqual(urls.splice(0), ['changelog.json?read'])
  at.delays.length = 0
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(urls.splice(0), ['changelog.json?read'])
  // Over five minutes later the page that is seen asks by itself, and one that is not seen does not.
  assert.ok(
    at.delays.some((ms) => ms > 300_000),
    at.delays.join(),
  )
  next({ ...changelogOf(), failed: 'the read of the releases failed: HTTP 502' })
  await at.later()
  assert.match(
    text(html()),
    /^Host Ready, release aaaaaaa Changelog Not read again: the read of the releases failed: HTTP 502\. This is from 08:58\. Release 27/,
  )
  at.seen(false)
  await at.later()
  assert.deepEqual(urls.splice(0), ['changelog.json'])
  at.seen(true)
  await at.settle()
  assert.deepEqual(urls.splice(0), ['changelog.json'])
  // The focus stays on a fold and on a link when an answer changes the page.
  for (const [active, selector] of [
    [{ tagName: 'SUMMARY', parentElement: { dataset: { note: 'inside next' } } }, '[data-note="inside next"]>summary'],
    [{ tagName: 'A', dataset: {}, getAttribute: () => pullUrl(530) }, `a[href="${pullUrl(530)}"]`],
  ] as const) {
    const focused: string[] = []
    at.focus({ closest: () => null, ...active })
    at.byId('view').querySelector = (found: string) => ({ focus: () => focused.push(found) })
    next(changelogOf({ older: focused.length + urls.length + 1 }))
    await at.later()
    assert.ok(focused.includes(selector), focused.join())
  }
  at.focus({ dataset: {}, closest: () => null })

  // A dashboard that does not answer leaves what is shown, and is asked again soon.
  at.delays.length = 0
  next(new TypeError('no network'))
  await at.later()
  assert.match(text(html()), /^Host Ready, release aaaaaaa Changelog Not read again: the dashboard did not answer\. This is from 08:58\. Release 27/)
  assert.ok(at.delays.includes(15_000), at.delays.join())
  // So is one that never answers, once its time is over.
  next(changelogOf())
  await at.later()
  assert.doesNotMatch(text(html()), /Not read again/)
  next(new Promise<object>(() => {}))
  await at.later()
  at.delays.length = 0
  await at.overdue()
  assert.ok(at.signals.at(-1)?.aborted)
  assert.match(text(html()), /Not read again: the dashboard did not answer\./)
  assert.ok(at.delays.includes(15_000), at.delays.join())
  next(changelogOf())
  await at.later()
  assert.doesNotMatch(text(html()), /Not read again/)
  // An answer that comes after that to a later ask is not shown.
  let answered!: (old: object) => void
  next(
    new Promise<object>((resolve) => {
      answered = resolve
    }),
  )
  at.press({ now: '1' })
  await at.settle()
  next(changelogOf({ older: 7 }))
  at.press({ now: '1' })
  await at.settle()
  answered(changelogOf({ older: 5 }))
  await at.settle()
  assert.match(text(html()), / 7 older releases$/)

  // With nothing known yet, it says that it reads, or why it could not.
  assert.match(text((await telling({ repository: 'example/shop', reading: true })).html()), /^Host Ready, release aaaaaaa Changelog Reading GitHub\.$/)
  assert.match(
    text((await telling({ repository: 'example/shop', failed: 'the read failed' })).html()),
    /^Host Ready, release aaaaaaa Changelog GitHub could not be read: the read failed\.$/,
  )

  // No other page asks, and without the setting there is no Changelog and the Host alone.
  for (const hash of ['#tasks', '#research']) {
    const asks: string[] = []
    const other = await page(made(), { hash, changelog: async (url) => void asks.push(url) })
    await other.settle()
    assert.deepEqual(asks, [], hash)
  }
  const off = await telling(undefined)
  assert.equal(text(off.html()), 'Host Ready, release aaaaaaa')
  assert.doesNotMatch(off.at.byId('view').innerHTML, /[Cc]hangelog/)
})

/** Each row of Home on a question or a sign-in: its words, and what stands at its right. */
const lined = (html: string) =>
  [...html.matchAll(/<button class="it" id="[^"]*" data-(?:wait|sign)=[^>]*>[\s\S]*?<\/button>/g)].map(([row]) => [
    text(row.split('<span class="st')[0]!),
    ...dots(row).map(([name]) => name!),
    ...[...row.matchAll(/<span class="st[^>]*>([^<]*)</g)].map(([, one]) => plain(one!)),
  ])

test('in the wide layout a question on Home is one line, the question alone with its Project and age at the right, and keeps what went wrong with its pull request', async () => {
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
  const merge = await page({
    ...shown,
    approve: { repository: 'example/shop', token: 'made-up', presses: [{ number: 41, at: AT, ended: AT, state: 'not-merged', reason: 'the head moved' }] },
  })
  // It is the one fact of the row, and why stands beside it.
  merge.turn(false)
  assert.deepEqual(lined(merge()), [['Merge PR 41?', 'shop', 'Not merged']])
  assert.match(text(paneOf(merge())), /The head moved/)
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
        answer.operator.asked.items = [{ project: 'shop', text: 'Sign in to Muse 1 again?\n1. Now.\n2. Never.', omitted: 0 }]
      },
      { workers: { result: { workers: [account('muse-website/1', 'signed-out')] } as any } },
    ),
  )
  assert.equal(headings(choice())[0], '1 2 things for you')
})

test('in the wide layout the table has a Project to sort by, each with its dot, and no "Written by hand", which the dialog of the task says beside its Workers and when it is due', async () => {
  const list = (project: string, ...items: object[]) => [
    project,
    { result: { project, doneEarlier: 0, items: items.map((one) => ({ works: [], pulls: [], ...one })) } },
  ]
  const at = await page(
    made(
      (answer) => {
        answer.todo.items = ['shop', 'Bakery'].map((project) => ({ project, list: listed([]) }))
      },
      {
        shown: RUNS,
        lists: [
          list(
            'shop',
            item('Ask', { state: 'waiting', because: 'a word', byHand: 'waiting' }),
            item('Cut', { state: 'in progress', because: `${RUNNING} runs`, works: [{ id: RUNNING, workflow: 'development', status: 'running' }] }),
          ),
          list('Bakery', item('Sweep')),
        ] as any,
      },
    ),
  )
  at.press({ mode: 'table' })
  at.turn(false)
  const rows = () => [...at('#tasks').matchAll(/<tr>(<td>[\s\S]*?)<\/tr>/g)].map(([, row]) => row!.split('</td>').slice(0, -1).map(text))
  assert.deepEqual(rows(), [
    ['Cut', 'In progress', 'shop', '1 Work runs', 'codex/1', 'Now'],
    ['Ask', 'Waiting', 'shop', 'a word', '', 'Now'],
    ['Sweep', 'To do', 'Bakery', 'nothing is linked', '', 'Now'],
  ])
  assert.deepEqual(
    [...at('#tasks').matchAll(/<td><i class="dot (p\d)"><\/i>(\w+)<\/td>/g)].map(([, colour, name]) => [name, colour]),
    [
      ['shop', 'p3'],
      ['shop', 'p3'],
      ['Bakery', 'p1'],
    ],
  )
  const projects = () => {
    at.press({ sort: 'project' })
    return rows().map((row) => row[2])
  }
  assert.deepEqual(projects(), ['Bakery', 'shop', 'shop'])
  assert.deepEqual(projects(), ['shop', 'shop', 'Bakery'])
  // A phone has the list in its own order, and the table is as it was after it.
  at.turn(false, 800)
  assert.deepEqual(titles(at('#tasks')), ['Cut', 'Ask', 'Sweep'])
  assert.doesNotMatch(at('#tasks'), /data-usual/)
  at.turn(false)
  assert.match(at('#tasks'), /data-usual/)
  at.go(linkOf(at('#tasks'), 'Cut'))
  assert.match(text(at.dialog().innerHTML), /^shop Cut State In progress Worker codex\/1 Due Now ID Cut /)
  at.dialog().close()
  at.go(linkOf(at('#tasks'), 'Ask'))
  assert.match(text(at.dialog().innerHTML), /^shop Ask A word\. Written by hand State Waiting Due Now ID Ask /)
})

test('a part of System stands beside the list or in the dialog of a phone; another takes its place, a read and a window that changes keep it, and one that a read takes away leaves the first that waits', async () => {
  const shown = made(
    (answer) => {
      answer.todo.items = [{ project: 'shop', list: listed([item('a', { state: 'in progress', because: 'nothing further is linked' })]) }]
    },
    { host: { failed: 'no' } },
  )
  const at = await page(shown)
  /** The part that is seen, and whether in the pane or in the dialog. */
  const seen = () => {
    const view = at.byId('view').innerHTML
    const [, pane] = /<section class="in" id="(\w+)-in">/.exec(view) ?? []
    const [, sheet] = /<section class="in" id="(\w+)-in">/.exec(at.dialog().open ? at.dialog().innerHTML : '') ?? []
    assert.equal(occurrences('<section class="in"', view), pane ? 1 : 0)
    assert.ok(!pane || !at.dialog().open)
    // The row of what stands beside the list is marked, and no other.
    if (view.includes('lane pane')) assert.equal(occurrences('aria-current="true"', view), 1)
    return pane ? `pane ${pane}` : sheet ? `dialog ${sheet}` : ''
  }
  at.turn(false)
  assert.equal(seen(), '')
  for (const key of ['pulls', 'host', 'failed', 'unread']) {
    at.go(`#home?part=${key}`)
    assert.equal(seen(), `pane ${key}`)
  }
  at.press({ now: '1' })
  await at.settle()
  assert.equal(seen(), 'pane unread')
  at.turn(true)
  assert.equal(seen(), 'dialog unread')
  at.press({ now: '1' })
  await at.settle()
  assert.equal(seen(), 'dialog unread')
  at.turn(false)
  assert.equal(seen(), 'pane unread')
  // A name of no part opens nothing.
  at.go('#home?part=constructor')
  assert.equal(seen(), '')
  at.go('#home?part=failed')
  at.go('#home?part=stalled')
  assert.equal(seen(), 'pane stalled')
  Object.assign(
    shown,
    made((answer) => {
      quiet(answer)
      answer.operator.asked.items = [{ project: 'shop', text: '- 2026-01-15 08:00 UTC: Paint it? Recommend: yes.', omitted: 0 }]
    }, noAccounts),
  )
  at.press({ now: '1' })
  await at.settle()
  assert.equal(seen(), '')
  assert.match(text(paneOf(at.byId('view').innerHTML)), /Paint it\?/)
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
      const waits = () => /<section id="waits">([\s\S]*?)<\/section>/.exec(at.byId('view').innerHTML)![1]!
      assert.equal(text(waits()), `For you ${all.map(([, , name]) => `Sign in ${name} 6 h ago`).join(' ')}`)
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

test('the open dialog of a sign-in keeps such a name when its label is taken away', async () => {
  const shown = made(noneNamed, {
    workers: { result: { workers: [account('muse-website/1', 'signed-out')] } as any },
    ...names({ 'muse-website/1': { label: 'Night work' } }),
  })
  const at = await page({ ...shown, write: 'made-up' }, { label: async () => ({ status: 200, body: {} }) })
  at.press({ sign: 'muse-website/1' })
  at.byId('label').value = ''
  at.press({ save: 'muse-website/1' })
  await at.settle()
  assert.deepEqual([at.byId('dh').textContent, at.byId('who').textContent], ['Muse 1', 'muse-website/1'])
})

test('from 821 px on the page is as high as the window, its columns scroll by themselves with a tab stop, and below that it is one column', async () => {
  const from = STYLE.indexOf(`@media ${WIDE}{`)
  assert.ok(from >= 0, 'the wide layout begins above 820 px')
  const wideLayout = STYLE.slice(from)
  for (const height of [declared('body', wideLayout), declared('main', wideLayout)]) assert.match(height, /height:100vh;height:100dvh/)
  assert.match(declared('body', wideLayout), /overflow:hidden/)
  assert.match(declared('body'), /grid-template-columns:86px minmax\(0,1fr\)/)
  assert.match(declared('main', wideLayout), /grid-template-rows:[^;]*minmax\(0,1fr\)(;|$)/)
  assert.match(declared('.cols', wideLayout), /border-top:1px solid var\(--line\)/)
  // The head keeps its Projects and buttons in sight beside a column that is wider than the window.
  assert.match(declared('.cols', wideLayout), /width:0;min-width:100%/)
  assert.match(declared('.lane', wideLayout), /overflow:auto/)
  assert.match(declared('.lane+.lane', wideLayout), /border-left:1px solid var\(--line\)/)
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

test('a read keeps the place of each column and of the table of the tries, and another page or topic begins at its top', async () => {
  const work = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]]])
  const wide = await page(lists([item('a', { works: [oneWork(1)] })]), { item: async () => ({ status: 200, body: { works: [work] } }) })
  wide.turn(false)
  wide.go('#tasks')
  await wide.settle()
  const frame = wide.byId(`frame-${work.id}`) as any
  Object.assign(frame, { id: `frame-${work.id}`, scrollLeft: 90 })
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

test('every size of text in the style is one of the three of the scale, but for fields and what stands inside a note', () => {
  for (const [name, size] of [
    ['title', '1.5rem'],
    ['body', '.875rem'],
    ['small', '.8125rem'],
  ])
    assert.ok(STYLE.includes(`--${name}:${size}`), name)
  const phone = STYLE.slice(STYLE.indexOf(`@media${PHONE}{`))
  assert.match(phone, /^[^{]*\{\s*:root\{--body:\.9375rem;--field:1rem\}/)
  const other = [...STYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, heads, set]) =>
    /^(.*(input|select|textarea|\.whole).*)$/.test(heads!.trim())
      ? []
      : [...set!.matchAll(/(?:^|;)font(?:-size)?:([^;]*)/g)]
          .map(([, size]) => size!)
          .filter((size) => size !== 'inherit' && !/var\(--(title|body|small)\)/.test(size))
          .map((size) => `${heads!.trim()} ${size}`),
  )
  assert.deepEqual(other, [])
  // A field is 16 px on a phone and under a finger, so that Safari does not zoom in on it.
  assert.match(declared('select'), /font:400 var\(--field\)/)
  assert.match(declared('input'), /font:400 var\(--field\)/)
  assert.match(declared('textarea'), /font:400 var\(--field\)/)
  assert.ok(STYLE.slice(STYLE.lastIndexOf('@media(pointer:coarse){')).includes(':root{--field:1rem}'))
})

test('between the number and the title of an open pull request stands one space, whatever its digits', async () => {
  const at = await page(
    made((answer) => {
      quiet(answer)
      answer.pullRequests.items[0].open.items = [pullOf(41), pullOf(365)]
    }),
  )
  const between = [...partOf(at, 'pulls').matchAll(/<div class="li"><div><a href="[^"]*">PR (\d+)<\/a>([^<]*)<span title="[^"]*">/g)].map(
    ([, number, space]) => [number, space],
  )
  assert.deepEqual(between, [
    ['41', ' '],
    ['365', ' '],
  ])
})

test('"Show n more" begins where the names of the rows above it begin: after the dot of a Project, and at the edge where the rows have none', async () => {
  const px = (selector: string, name: string) => Number(new RegExp(`(?:^|;)${name}:(-?\\d+)px`).exec(declared(selector))![1])
  // The ground of the button reaches beyond its words, which begin at the edge of the column or `--in` after it.
  const [, back, pad] =
    /(?:^|;)margin-left:calc\(var\(--in\) - (\d+)px\);padding:6px (\d+)px/.exec(declared('[data-more]')) ??
    assert.fail('the button begins at no place of its own')
  assert.equal(Number(back), Number(pad) + 1, 'the room and the line of the button')
  assert.equal(declared('.gap>[data-older]'), declared('[data-more]').split(';').slice(-2).join(';'))
  assert.match(declared('.gap'), /(?:^|;)--in:0px/)
  const dot = px('.dot', 'width')
  // A task has the gap of its row after the dot, where the dot has no room of its own.
  assert.equal(declared('.it>.dot'), 'margin:0')
  assert.equal(px('.card+.gap', '--in'), dot + px('#view .g .card', 'gap'))
  // In the other rows the dot has its own room; whether they have one is told by the script, for a browser that does not know `:has`.
  assert.equal(px('.gap.dotted', '--in'), dot + px('.dot', 'margin-right'))
  const tasksMany = await page(
    lists(
      Array.from({ length: 9 }, (_, n) => item(`T${n}`)),
      {},
      (answer) => {
        answer.ended.latest = { items: Array.from({ length: 9 }, (_, n) => change(n + 1)), omitted: 0 }
      },
    ),
  )
  const more = (k: string, dotted = '') => `<p class="gap${dotted}"><button data-more="${k}">Show`
  const list = tasksMany('#tasks')
  assert.ok(list.includes(`</a>${more('todo')}`), list)
  assert.match(list, new RegExp(`<div class="li"><div><button[^>]*><i class="dot [^\\n]*</div>${more('changes', ' dotted')}`))
  const failed = await page(failing(Array.from({ length: 21 }, (_, n): Listed => [n + 1, 'failed', `Work ${n + 1}`, 5])))
  assert.match(
    partOf(failed, 'failed'),
    new RegExp(`<div class="box"><button class="acc"[^>]*><span><i class="dot .*</button></div>${more('failed', ' dotted')}`),
  )
  // Works of no Project have no dot.
  const alone = await page(failing(Array.from({ length: 21 }, (_, n): Listed => [n + 1, 'failed', `Work ${n + 1}`, 5, { project: undefined }])))
  assert.match(partOf(alone, 'failed'), new RegExp(`<div class="box"><button class="acc"[^>]*><span>Work .*</button></div>${more('failed')}`))
  // A topic has no dot.
  const topics = Array.from({ length: 7 }, (_, n) => ({ ...learning().topics[0]!, topic: `t${n}`, title: `Topic ${n}`, answers: [] }))
  const research = (await page({ ...scheduled(), learning: { ...learning(), topics } }))('#research')
  assert.match(research, new RegExp(`<a class="it an one"[^>]*><span>(?:(?!<i ).)*</a></section>${more('topics shop')}`))
})

test('a row has no line, a ground under the pointer and when it is chosen, and no sign but the dot of its Project; a pane has no border and no ground', async () => {
  const at = await page(projects())
  let seen = 0
  for (const width of [820, 1280])
    for (const hash of ['', '#tasks', '#research', topicAt('shop', 'topic-shop'), 'found', 'failed']) {
      at.turn(false, width)
      for (const { tag, held } of rowsOf(/^\w/.test(hash) ? partOf(at, hash) : at(hash))) {
        seen++
        assert.doesNotMatch(held, /<svg/, `${hash} ${tag}`)
        assert.equal(occurrences('<i class="dot', held), dots(held).length, `${hash} ${tag}`)
      }
    }
  assert.ok(seen > 20, `${seen} rows`)
  for (const row of [
    '.it',
    '.it+.it',
    '.q',
    '.acc',
    '.card',
    '.li',
    '.in',
    '.work',
    'th',
    'td',
    'summary',
    '.steps>li',
    '.box',
    '.pane',
    '.home>section',
    '.g',
    '.step',
    '.empty',
  ])
    assert.doesNotMatch(declared(row), /border(-(top|bottom|left|right|width|color))?:(?!0)|background:(?!none)|box-shadow/, row)
  for (const row of ['.it', '.q', '.acc', '.card']) assert.match(declared(`${row}:hover`), /background:var\(--on\)/, row)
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
    // On Home each has a question, and a fault that System found in itself is in the part of those.
    const list = at('').split('<div class="beside"')[0]!
    assert.deepEqual(dots(list).sort(), each)
    assert.deepEqual(dots(partOf(at, 'found')).sort(), each)
  }
  at('#project-shop')
  assert.equal(at.location.hash, '#tasks')
  for (const hash of ['#tasks', '#research', '']) assert.deepEqual(shows(hash), ['shop'], hash)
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

test('a row has a short name made from its text, and two that would have the same keep their first sentence', async () => {
  const cases: [string, string][] = [
    // Markdown.
    ['Show `names` in **bold** and *slanted*, as [the page](https://example.com/a) says', 'Show names in bold and slanted, as the page says'],
    ['## Count 2 * 3 * 4 in `__init__`', 'Count 2 * 3 * 4 in __init__'],
    // The address of a pull request.
    ['Read https://github.com/example/shop/pull/12 again', 'Read PR 12 again'],
    // A question to merge.
    ['May PR 21 be merged?', 'Merge PR 21'],
    ['May PR 22 and PR 24 be merged? Both are ready.', 'Merge PR 22 and 24'],
    ['May PR 32, 33 and 34 be merged?', 'Merge PR 32, 33 and 34'],
    ['May https://github.com/example/shop/pull/45 be merged?', 'Merge PR 45'],
    // A sign-in.
    ['Sign in to Muse 1 again? It was signed out.', 'Sign in to Muse 1'],
    // The mark of a commit.
    ['feat(ui): show the age', 'Show the age'],
    ['fix!: keep the order', 'Keep the order'],
    // The first sentence.
    ['Dust the shelf. Then count the books.', 'Dust the shelf'],
    ['Is v2.1 good, e.g. For the shop? Say so.', 'Is v2.1 good, e.g. For the shop?'],
    // Longer than 48: before the first mark that has three words before it.
    ['Sort the shelf: by the name of the author and by the year', 'Sort the shelf'],
    ['Count the books; the ones that are lent come last of all', 'Count the books'],
    ['Paint the door (the green one, which is beside the window)', 'Paint the door'],
    ['Close the shop – the last one out turns off all the lights', 'Close the shop'],
    ['Red, green and blue paint, in the order in which they dry', 'Red, green and blue paint'],
    // One or two words before a colon go.
    ['The dashboard: a press keeps the place of each column', 'A press keeps the place of each column'],
    ['Dashboard: a read keeps the place of each column (also of the board)', 'A read keeps the place of each column'],
    // What is no longer than 48 stays whole, and what is still longer is cut after a word.
    ['Shelf: twelve books', 'Shelf: twelve books'],
    ['Forty-eight letters are what a name may have here', 'Forty-eight letters are what a name may have…'],
    ['Forty-eight letters are what a name may have, you', 'Forty-eight letters are what a name may have'],
    ['Forty-eight letters are what a short name may be', 'Forty-eight letters are what a short name may be'],
    ['x'.repeat(60), `X${'x'.repeat(47)}…`],
    // Nothing is left: as it is written, also of two that are the same.
    ['fix: .', 'fix: .'],
    ['.', '.'],
    ['.', '.'],
    // Two with the same short name.
    ['Bake the bread: with seeds and with a crust that is dark', 'Bake the bread: with seeds and with a crust that is dark'],
    ['Bake the bread: without any seeds, for the ones who ask. Soon.', 'Bake the bread: without any seeds, for the ones who ask'],
  ]
  const view = made(
    (answer) => {
      quiet(answer)
      answer.todo.items = []
    },
    {
      research: {
        result: {
          results: ['Bake the bread: with seeds and with a crust that is dark', 'Bake the bread: without any seeds, for the ones who ask'].flatMap((title, n) =>
            ['running', 'succeeded'].map((status, k) => ({
              ...researchList().results[0]!,
              work: `w-000000000000000${2 * n + k}`,
              project: 'shop',
              topic: 'bread',
              title,
              status,
            })),
          ),
        } as any,
      },
    },
  )
  const running = cases.map(([title], n) => ({ ...made().running[0]!, id: ref(n + 1), title }))
  const at = await page({ ...view, running })
  at.turn(false)
  // The rows of what runs.
  const names = (html: string) => [...html.matchAll(/ data-run="[^>]*>[\s\S]*?<span data-fit="" class="t">([^<]*)<\/span>/g)].map(([, name]) => plain(name!))
  assert.deepEqual(
    names(at('')),
    cases.map(([, name]) => name),
  )
  // So in the lists of Research, those that run and those that ended.
  const bread = at(topicAt('shop', 'bread'))
  for (const [title] of cases.slice(-2)) assert.equal(occurrences(`>${title.split('. ')[0]}<`, bread), 2, title)
  // So a task in the parts of System, while its row on the page Tasks has the whole name.
  const whole = 'Sort the shelf: by the name of the author and by the year'
  const given = lists([item('sort', { title: whole, found: '2026-01-15' })])
  const task = await page({ ...given, tasks: [{ ...given.tasks[0]!, column: 'stalled' }] })
  const named = (html: string) => [...html.matchAll(/<span class="t">([^<]*shelf[^<]*)<\/span>/g)].map(([, name]) => name)
  for (const part of ['stalled', 'found']) assert.deepEqual(named(partOf(task, part)), ['Sort the shelf'], part)
  assert.deepEqual(named(task('#tasks')), [whole])
})

test('the whole title of a thing stands in the title of its row and is the heading where it is opened, said once', async () => {
  const long = 'Sort the shelf: by the name of the author, by the year and then by the colour'
  const question = 'Shall the shelf be sorted: by the name of the author, by the year or by the colour?'
  const running = 'feat(shop): paint the shelf: first the boards, then the sides and at the end the back of it'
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
  const at = await page({ ...view, running: [run] })
  for (const width of [820, 1280]) {
    at.turn(false, width)
    const [asks] = rowsOf(at('')).filter(({ tag }) => tag.includes('data-wait'))
    assert.ok(asks!.tag.includes(` title="${question}"`), asks!.tag)
    assert.match(text(asks!.held), /^Shall the shelf be sorted( |$)/)
    const sheet = at.press({ wait: waiting(at(''))[0]!.wait as string })
    // The whole of it is the heading, in the dialog and beside the list.
    const here = (dialog = at.dialog().innerHTML) => (width === 820 ? dialog : paneOf(at.byId('view').innerHTML))
    for (const [whole, html] of [
      [question, here(sheet)],
      [running, (at.dialog().close(), at.press({ run: run.id }), await at.settle(), here())],
    ] as const) {
      assert.equal(heading(html), whole)
      assert.equal(occurrences(whole, text(html)), 1, text(html))
    }
    at.dialog().close()
    for (const mode of ['list', 'table']) {
      at.press({ mode })
      const [, link, held] = /<a class="(?:card|task)"([^>]*)>([\s\S]*?)<\/a>/.exec(at('#tasks'))!
      assert.ok(link!.includes(` title="${long}"`), link)
      // The row of a task has it whole.
      assert.ok(long.length > 48 && text(held!) === long, held)
    }
    at.press({ mode: 'list' })
    at.go('#tasks?task=shop/t')
    await at.settle()
    const opened = width === 820 ? at.dialog().innerHTML : paneOf(at.byId('view').innerHTML)
    assert.ok(text(opened).startsWith(`shop ${long} Nothing is linked. State To do `), opened)
    assert.equal(occurrences(long, text(opened)), 1)
    assert.match(text(opened), / Due Now ID t The Works are not known/)
    at.dialog().close()
    // A name that has all the words of its title, without the marks around them, is the title.
    for (const [id, name] of [
      ['short', 'Sweep the floor'],
      ['marked', 'Sweep the `back` room'],
    ] as const) {
      at.go(`#tasks?task=shop/${id}`)
      await at.settle()
      const whole = text(width === 820 ? at.dialog().innerHTML : paneOf(at.byId('view').innerHTML))
      assert.ok(whole.startsWith(`shop ${name.replaceAll('`', '')} Nothing is linked. State To do `), whole)
      assert.ok(whole.includes(` Due Now ID ${id} The Works are not known`), whole)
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
  assert.match(task, /^shop Look at a Work once 1 Work runs\. Mend what a Work left\. State /)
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
  assert.match(declared('.it'), /margin:0 -12px;padding:5px 12px;.*border-radius:10px/)
  assert.match(declared(':is(#view,#dlg) summary'), /margin-inline:-12px;padding-inline:12px;border-radius:10px/)
  assert.match(declared(':is(#view,#dlg) [open]>summary'), /margin-bottom:10px/)
  assert.match(declared('.held>p:first-child'), /margin-bottom:10px/)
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
  for (const column of ['.lane', '.beside']) assert.match(declared(column), /scrollbar-width:thin;scrollbar-color:var\(--mid\) transparent/)
  // The line is seen against the ground of the page, in both colour schemes.
  const light = (hex: string) =>
    [1, 3, 5]
      .map((n) => Number.parseInt(hex.slice(n, n + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, n) => sum + c * [0.2126, 0.7152, 0.0722][n]!, 0.05)
  const schemes = [...STYLE.matchAll(/\{color-scheme:(?:light|dark);([^}]*)\}/g)].map(([, set]) =>
    ['bg', 'mid'].map((name) => light(new RegExp(`--${name}:(#\\w{6})`).exec(set!)![1]!)).sort((a, b) => b - a),
  )
  assert.equal(schemes.length, 3)
  for (const [more, less] of schemes) assert.ok(more! / less! >= 3, String(more! / less!))
})

test('each word for a screen reader is positioned inside the column that scrolls it, never against the page', async () => {
  /** The simple selectors, of a class, an ID or an element alone, whose rule says so. */
  const having = (what: RegExp) =>
    new Set(
      [...STYLE.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, , set]) => what.test(set!))
        .flatMap(([, heads]) => heads!.split(',').map((one) => one.trim()))
        .filter((one) => /^[.#]?[\w-]+$/.test(one)),
    )
  const placed = having(/(^|;)position:(relative|absolute|sticky|fixed)/).add('dialog')
  const scrolls = having(/(^|;)overflow:(auto|hidden auto|auto hidden)/)
  /** The words of a text that no element between them and what scrolls them holds. */
  const loose = (html: string) => {
    const open: string[][] = []
    const found: string[] = []
    let words = 0
    for (const [, end, tag, rest] of html.matchAll(/<(\/?)([\w-]+)((?:"[^"]*"|[^>"])*)>/g)) {
      if (end) {
        const at = open.findLastIndex(([one]) => one === tag)
        if (at >= 0) open.length = at
        continue
      }
      if (/^(br|input|hr|img|path)$/.test(tag!)) continue
      const names = [
        tag!,
        ...(/ class="([^"]*)"/
          .exec(rest!)?.[1]
          ?.split(' ')
          .map((one) => `.${one}`) ?? []),
        ...(/ id="([^"]*)"/.exec(rest!) ? [`#${/ id="([^"]*)"/.exec(rest!)![1]}`] : []),
      ]
      if (names.includes('.rw')) {
        words++
        const holder = open.findLast((one) => one.some((name) => placed.has(name) || scrolls.has(name)))
        if (!holder?.some((name) => placed.has(name))) found.push(html.slice(html.indexOf(rest!), html.indexOf(rest!) + 60))
      }
      open.push(names)
    }
    return { words, found }
  }
  let words = 0
  const halted = Array.from({ length: 8 }, (_, n) => account(`codex/${n + 1}`, 'signed-out'))
  for (const shown of [made(undefined, { workers: { result: { workers: halted } as any } }), projects()]) {
    const at = await page(shown)
    for (const width of [820, 1280])
      for (const hash of ['', '#tasks', '#research']) {
        at.turn(false, width)
        const one = loose(at(hash))
        assert.deepEqual(one.found, [], `${width} ${hash}`)
        words += one.words
      }
  }
  assert.ok(words > 10, `${words} words`)
})

/* Home with what waits, what runs, what is to check, and what was chosen beside them. */

/** The groups of Home in their order: the name of each, then its rows as "name | fact", or the line that stands in their place. */
const groupsOf = (html: string) =>
  [...html.matchAll(/<section id="(?:waits|runs|check|quota|system)"[^>]*><h2>([^<]*)<\/h2>([\s\S]*?)<\/section>/g)].map(([, name, held]) => {
    const rows = [...held!.matchAll(/<(a|button) class="(?:it|q)"[\s\S]*?<\/\1>/g)].map(([row]) =>
      [/<span (?:data-fit="" )?class="(?:t|nm)">([^<]*)</.exec(row)![1]!, /<span class="st[^"]*">([^<]*)</.exec(row)?.[1]]
        .filter((one) => one !== undefined)
        .map((one) => plain(one!))
        .join(' | '),
    )
    return [name!, ...(rows.length ? rows : [text(held!)])]
  })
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

test('Home has the groups "For you", "Running" and "To check", then the quota and System, in this order in each layout, and each row has a name and one fact', async () => {
  const at = await page({ ...busy(), approve: { repository: 'example/shop', token: 'made-up', presses: [] } }, { changelog: async () => changelogOf() })
  await at.settle()
  const all = [
    ['For you', 'Raise the limit of the export <b>now</b>? | 2 h ago', 'Merge PR 41? | 3 h ago', 'Sign in Codex 2 | 6 h ago'],
    ['Running', 'The export command writes CSV | 19 min'],
    ['To check', 'Stalled tasks | 1', 'Failed Works | 1+', 'Not published | 1', 'Schedules in trouble | 1', 'Not read | 1'],
    ['Quota used', 'Claude 1 | 38%', 'Codex 2 | –'],
    ['System', 'Pull requests | 2', 'Done in 24 hours | 37', 'Release | 27'],
  ]
  for (const width of [402, 820, 821, 1320]) {
    at.turn(width === 402, width)
    assert.deepEqual(groupsOf(at.byId('view').innerHTML), all, `${width}`)
    // What was chosen stands between the list and the quota, and only in the wide layout. "Hide emails" is the last.
    const order = [...at.byId('view').innerHTML.matchAll(/class="lane( pane)?" id="(lane-\w+)/g)].map(([, pane, id]) => (pane ? 'pane' : id))
    assert.deepEqual(order, width > 820 ? ['lane-list', 'pane', 'lane-system'] : ['lane-list', 'lane-system'], `${width}`)
    assert.match(at.byId('view').innerHTML, /<button data-hide="1"[^>]*>Hide emails<\/button><\/p>(<\/div>)+$/)
  }

  // What is empty says so in a line; what is to check is left out.
  const calm = await page(
    made(
      (answer) => {
        quiet(answer)
        answer.running.items = []
        answer.todo.items = []
        const none = { succeeded: 0, failed: 0, notPublished: 0 }
        Object.assign(answer.ended, { submitted: none, schedules: none, failures: { items: [], omitted: 0 }, latest: { items: [], omitted: 0 } })
      },
      { ...noAccounts, host: { result: { ...hostStatus(), schedules: [] } }, works: { result: { works: [] } } },
    ),
  )
  for (const wide of [false, true]) {
    calm.turn(false, wide ? 1320 : 800)
    assert.deepEqual(groupsOf(calm.byId('view').innerHTML).slice(0, 3), [
      ['For you', 'Nothing waits for you.'],
      ['Running', 'Nothing runs.'],
      ['Quota used', 'No account is ready.'],
    ])
  }
  assert.equal(paneOf(calm.byId('view').innerHTML).replace(/(<\/div>)+$/, ''), '')
})

test('in the wide layout the first that waits stands beside the list, and a press puts another there, marks its row and stays over a read; a question is the question, what is recommended, then the rest', async () => {
  const shown = { ...busy(), approve: { repository: 'example/shop', token: 'made-up', presses: [] } }
  const at = await page(shown)
  at.turn(false, 1320)
  const pane = () => text(paneOf(at.byId('view').innerHTML))
  const ids = [...at.byId('view').innerHTML.matchAll(/<button class="it" id="([^"]*)" data-(?:wait|sign|run)=/g)].map(([, id]) => id!)
  const [limit, merge, sign, run] = ids as [string, string, string, string]
  const asked = /^shop Raise the limit of the export <b>now<\/b>\? Asked 2 h ago Recommended: yes, by half\. It was measured twice\. /
  assert.match(pane(), asked)
  assert.deepEqual(marked(at), [limit])
  for (const [id, says] of [
    [merge, /^shop Merge PR 41 \? Asked 3 h ago Recommended: yes\. .*Pull 41 example\/shop PR 41 Review PR 41 You answer in your chat/],
    [sign, /^Sign in Codex 2 Signed out, seen 6 h ago codex\/2 .*Running Nothing is running/],
    [run, /^shop The export command writes CSV Began 19 min ago, w-0{15}1 .*Steps /],
    ['look-stalled', /^Stalled tasks Nobody works on it\. A$/],
    ['look-unread', /^Not read More may need a look\. /],
    ['at-pulls', /^Open pull requests PR 41 .*PR 42 /],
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
  // Its button is the one of its dialog, and opens the same dialog of the merge.
  pressRow(at, merge)
  const button = /<button class="main" id="review-[^"]*" data-review="41"[^>]*>Review PR 41<\/button>/
  assert.match(paneOf(at.byId('view').innerHTML), button)
  assert.match(text(at.press({ review: '41' })), /^Review pull request #41 /)
  at.dialog().close()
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

test('a running Work chosen on Home and the task beside the list of Tasks each stay while the other page is looked at, are read once, and stand on their own page alone', async () => {
  // An answer to a read comes when it is let: also after its page was left.
  const held: (() => void)[] = []
  const work = (n: number, title: string) => shownWork(n, [['implement', 'running', [['running', 'codex/1']]]], (one) => (one.status = 'running'), title)
  const shown = lists([item('First'), item('Busy', { state: 'in progress', works: [oneWork(2, 'running')] })], {}, (answer) => {
    answer.operator.asked.items = [{ project: 'shop', text: '- 2026-01-15 07:00 UTC: Raise the limit?', omitted: 0 }]
  })
  const at = await page(shown, {
    item: async (query) => {
      await new Promise<void>((resolve) => held.push(resolve))
      return { status: 200, body: { works: [query.get('work') ? { ...work(1, 'The export'), id: RUNNING } : work(2, 'The other')] } }
    },
  })
  at.turn(false, 1320)
  at.go('#home')
  pressRow(at, `run-${RUNNING}`)
  const ofWork = `work=${RUNNING}&from=0`
  const ofTask = 'project=shop&item=Busy&from=0'
  const come = async () => {
    for (const answer of held.splice(0)) answer()
    await at.settle()
  }
  const pane = () => text(paneOf(at.byId('view').innerHTML))
  const onHome = (read: boolean) => {
    assert.match(pane(), /^shop The export command writes CSV Began 19 min ago, w-0{15}1 /)
    assert.match(pane(), read ? /Writing the change .*Codex 1/ : /Reading the Works…/)
    assert.doesNotMatch(pane(), /Busy|The other/)
    assert.deepEqual(marked(at), [`run-${RUNNING}`])
  }
  const onTasks = (read: boolean) => {
    assert.match(pane(), /^shop Busy .*State In progress /)
    assert.match(pane(), read ? /The other .*Writing the change .*Codex 1/ : /Reading the Works…/)
    assert.doesNotMatch(pane(), /The export/)
    assert.deepEqual(current(at.byId('view').innerHTML), ['Busy Running'])
  }
  await at.settle()
  onHome(false)
  at.go('#tasks')
  await at.settle()
  onTasks(false)
  assert.deepEqual(at.asked, [ofWork, ofTask])
  // Both answers come while Tasks is seen.
  await come()
  onTasks(true)
  for (let turn = 0; turn < 2; turn++) {
    at.go('#home')
    await at.settle()
    onHome(true)
    at.press({ now: '1' })
    await at.settle()
    onHome(true)
    // The same task by its own address, then by that of the page.
    if (turn) {
      at.go('#tasks?task=shop/Busy')
      onTasks(true)
      at.go('#home')
    }
    at.go('#tasks')
    await at.settle()
    onTasks(true)
  }
  assert.deepEqual(at.asked, [ofWork, ofTask])
  // "Read again" is of what stands there.
  at.press({ older: 'again' })
  await come()
  assert.deepEqual(at.asked, [ofWork, ofTask, ofTask])
  at.go('#home')
  at.press({ older: 'again' })
  await come()
  assert.deepEqual(at.asked, [ofWork, ofTask, ofTask, ofWork])
  onHome(true)
  assert.equal(at.dialog().open, false)
  // Once it runs no more, its end is read by a button there.
  Object.assign(
    shown,
    lists([], {}, (answer) => (answer.running.items = [])),
  )
  at.press({ now: '1' })
  await at.settle()
  assert.match(paneOf(at.byId('view').innerHTML), /Its steps were read while it ran\. <button data-older="again">Read again<\/button>/)
  Object.assign(shown, lists([item('Busy', { state: 'in progress', works: [oneWork(2, 'running')] })]))
  at.press({ now: '1' })
  await at.settle()
  // On a phone nothing stands beside the list, so no row of it is marked.
  at.turn(true)
  at.go('#tasks')
  assert.deepEqual(current(at.byId('view').innerHTML), [])
})

test('on a phone a press on a question, a sign-in, a running Work, a row to check and a part of System opens the dialog, and nothing stands beside the list', async () => {
  const at = await page({ ...busy(), approve: { repository: 'example/shop', token: 'made-up', presses: [] } })
  at.turn(true, 402)
  const [limit, , sign, run] = [...at.byId('view').innerHTML.matchAll(/<button class="it" id="([^"]*)" data-(?:wait|sign|run)=/g)].map(([, id]) => id!)
  for (const [id, says] of [
    [limit, /^Raise the limit of the export <b>now<\/b>\? shop, asked 2 h ago I recommend: yes/],
    [sign, /^Codex 2 codex\/2 /],
    [run, /^The export command writes CSV shop, w-0{15}1 /],
    ['look-failed', /^Works of 24 hours Since /],
    ['at-host', /^Host Ready, release /],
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

test('the page has four pages, each at its address; #system and #health open Home, #changelog and an address of a part that part, also at the start, and going back leaves it', async () => {
  const shown = busy()
  const changelog = async () => changelogOf()
  /** Where the page is: its address, its page in the rail, and the part that is seen. */
  const where = (at: Awaited<ReturnType<typeof page>>) => {
    const [, page] = /<a href="#(\w+)" aria-current="page"/.exec(at.nav())!
    const html = at.dialog().open ? at.dialog().innerHTML : at.byId('view').innerHTML
    return [at.location.hash, page, /<section class="in" id="(\w+)-in">/.exec(html)?.[1]]
  }
  for (const width of [402, 1320])
    for (const [old, to, part] of [
      ['#system', '#home', undefined],
      ['#health', '#home', undefined],
      ['#accounts', '#home', undefined],
      ['#changelog', '#home?part=host', 'host'],
      ['#home?part=pulls', '#home?part=pulls', 'pulls'],
      ['#system?part=failed', '#home?part=failed', 'failed'],
    ] as const) {
      // By a link from another page, and back to it.
      const at = await page(shown, { changelog })
      at.turn(width === 402, width)
      at.go('#tasks')
      at.go(old)
      await at.settle()
      assert.deepEqual(where(at), [to, 'home', part], `${old} at ${width}`)
      at.history.back()
      assert.deepEqual(where(at), ['#tasks', 'tasks', undefined], `back from ${old} at ${width}`)
      // At the start, which is a reload too.
      const first = await page(shown, { changelog, hash: old })
      first.turn(width === 402, width)
      await first.settle()
      assert.deepEqual(where(first), [to, 'home', part], `${old} at the start at ${width}`)
    }
  // From Home a part is an entry of its own, which going back, and closing the dialog of a phone, leaves.
  for (const width of [402, 1320]) {
    const at = await page(shown, { changelog })
    at.turn(width === 402, width)
    at.go('#home')
    pressRow(at, 'at-pulls')
    assert.deepEqual(where(at), ['#home?part=pulls', 'home', 'pulls'])
    at.history.back()
    assert.deepEqual(where(at), ['#home', 'home', undefined])
    assert.equal(at.dialog().open, false)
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

test('each part of System is reached from a row of Home with the whole of it, and beside the list a number opens the review of a pull request', async () => {
  const at = await page({
    ...busy((answer) => {
      answer.pullRequests.omitted = 1
    }),
    approve: { repository: 'example/hidden', token: 'made-up', presses: [] },
  })
  at.turn(false, 1320)
  const seen = [...at.byId('view').innerHTML.matchAll(/<a class="it" id="([^"]*)" href="#home\?part=(\w+)"/g)].map(([, id, part]) => [id!, part!])
  assert.deepEqual(seen, [
    ['look-stalled', 'stalled'],
    ['look-failed', 'failed'],
    ['look-unsent', 'failed'],
    ['look-schedules', 'schedules'],
    ['look-unread', 'unread'],
    ['at-pulls', 'pulls'],
    ['at-works', 'failed'],
    ['at-host', 'host'],
  ])
  for (const [id, part] of seen) {
    pressRow(at, id!)
    assert.match(paneOf(at.byId('view').innerHTML), new RegExp(`<section class="in" id="${part}-in">.{20}`, 's'), id)
    assert.deepEqual(marked(at), [id])
  }
  pressRow(at, 'at-pulls')
  assert.match(paneOf(at.byId('view').innerHTML), /<label for="num">Review a pull request of example\/hidden by its number<\/label>/)
  at.byId('num').value = '77'
  at.emit('input', { id: 'num', value: '77' })
  assert.match(text(at.press({ bynum: '1' })), /^Review pull request #77 /)
})

test('a running Work is on Home and not on Tasks, and no row of Home says what another says', async () => {
  const at = await page(busy((answer) => (answer.host.ready = false)))
  for (const width of [820, 1320]) {
    at.turn(false, width)
    const list = at('#home').replace(/<div class="lane pane"[\s\S]*?(?=<div class="lane")/, '')
    assert.equal(occurrences('The export command writes CSV', text(list)), 1)
    assert.match(at('#tasks'), /A/)
    assert.doesNotMatch(at('#tasks'), /The export command writes CSV|>Running</)
    const names = groupsOf(at('#home')).flatMap(([, ...rows]) => rows.map((row) => row.split(' | ')[0]!))
    assert.deepEqual(names, [...new Set(names)])
    // The Host that is not ready is one row, which opens the part of the Host, as failed Works open that of the Works.
    assert.equal(names.filter((name) => /Host/.test(name)).join(), 'Host not ready')
  }
  for (const [id, part] of [
    ['look-problems', 'host'],
    ['look-failed', 'failed'],
  ] as const) {
    at('#home')
    pressRow(at, id)
    assert.equal(at.location.hash, `#home?part=${part}`)
  }
})

test('with a part that was not read, a Host that is not ready and a view that is old Home says each once, and never that nothing waits or runs', async () => {
  const none = (answer: any) => {
    quiet(answer)
    answer.running.items = []
    answer.todo.items = []
  }
  const cases: [string, object, RegExp, RegExp][] = [
    ['notes not read', made((answer) => (none(answer), (answer.operator.asked.omitted = 1)), noAccounts), /^Not known what waits/, /Not read/],
    ['a Host not ready', made((answer) => (none(answer), (answer.host.ready = false)), noAccounts), /^All quiet/, /Host not ready/],
    ['a read that failed', { ...made(none, noAccounts), error: 'the Host is gone' }, /^Not known what waits/, /Not read/],
    ['an old view', { ...made(none, noAccounts), at: '2026-01-15T06:00:00.000Z' }, /^Not known what waits/, /This is 3 h old/],
  ]
  for (const [what, shown, title, once] of cases)
    for (const width of [402, 1320]) {
      const at = await page(shown)
      at.turn(width === 402, width)
      const html = at.byId('view').innerHTML
      const said = `${text(html)} ${at.byId('old').hidden ? '' : at.byId('old').textContent}`
      assert.match(said, title, what)
      assert.equal([...said.matchAll(new RegExp(once, 'g'))].length, 1, `${what}: ${said}`)
      if (/Not known/.test(said)) assert.doesNotMatch(said, /Nothing waits/, what)
      if (what === 'an old view' || what === 'a read that failed') assert.doesNotMatch(said, /Nothing runs/, what)
    }
})

/** Go to a page by its link in the bar of pages. */
const byBar = (at: Awaited<ReturnType<typeof page>>, name: string) =>
  at.go(plain(new RegExp(`<a href="([^"]*)"[^>]*><svg[^>]*>(?:<path[^>]*>)+</svg><span>${name}<`).exec(at.nav())![1]!))

test('the chosen task and the open topic stand there again after another page of the bar, while they are in the list and until the page is loaded anew; on a phone the list stands there', async () => {
  const tasks = [item('First', { state: 'in progress', works: [oneWork(1)] }), item('Other')]
  const shown = { ...lists(tasks), learning: learning(NOTE) }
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
  // The table has no place beside it.
  byBar(at, 'Tasks')
  at.press({ mode: 'table' })
  at.dialog().close()
  at.go(task)
  assert.deepEqual([(byBar(at, 'Home'), byBar(at, 'Tasks'), at.location.hash), at.dialog().open], ['#tasks', false])
  at.press({ mode: 'list' })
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

test('a task that was opened from a part of Home leads back to that part, by the button, Escape and the back button, in both layouts and over a read', async () => {
  const shown = lists([item('Fault', { state: 'in progress', because: 'nothing further is linked', found: '2026-01-15' })])
  for (const phone of [false, true])
    for (const part of ['stalled', 'found'])
      for (const [way, close] of [
        ['button', (at) => void at.press({ close: '1' })],
        ['Escape', (at) => at.dialog().close()],
        ['back', (at) => at.history.back()],
      ] as [string, (at: Awaited<ReturnType<typeof page>>) => void][]) {
        const says = `${part} by ${way}${phone ? ' on a phone' : ''}`
        const at = await page(shown)
        at.turn(phone)
        at.go('#home')
        pressRow(at, `look-${part}`)
        const seen = () => (phone ? (at.dialog().open ? at.dialog().innerHTML : '') : at.byId('view').innerHTML)
        const isThere = (when: string) => {
          assert.equal(at.location.hash, `#home?part=${part}`, `${says} ${when}`)
          assert.ok(seen().includes(`id="${part}-in"`), `${says} ${when}`)
          assert.equal(at.dialog().open, phone, `${says} ${when}`)
        }
        isThere('before')
        const row = `${part}-shop-Fault`
        const href = plain(new RegExp(`id="${row}" href="([^"]*)"`).exec(seen())![1]!)
        at.emit('click', { closest: (selector: string) => (selector === 'a' ? { id: row, tagName: 'A', dataset: {}, getAttribute: () => href } : null) })
        at.go(href)
        await at.settle()
        assert.match(text(at.dialog().innerHTML), /^shop Fault .*State Stalled/, says)
        // What was pressed in the part has the focus again.
        let focused = 0
        at.found.set(`#${row}`, { focus: () => focused++ })
        close(at)
        await at.settle()
        assert.equal(focused, 1, says)
        isThere('after')
        at.press({ now: '1' })
        await at.settle()
        isThere('after a read')
        // One more step back leaves the part.
        at.history.back()
        assert.deepEqual([at.location.hash, at.dialog().open], ['#home', false], says)
      }
})

test('a press on a Schedule that was opened from Home is said to be saved on Home, also in the open part of a phone and when its answer comes late, and on no other page', async () => {
  const saved = /Saved\. The Host takes it over within seconds\./
  for (const phone of [false, true]) {
    const view = scheduled()
    Object.assign(view.schedules[0]!, { troubles: ['late'] })
    let answer = () => {}
    const at = await page(view, {
      schedule: async () => {
        await new Promise<void>((resolve) => (answer = resolve))
        return { status: 200, body: {} }
      },
    })
    at.turn(phone)
    const home = () => text(at.byId('view').innerHTML)
    const pause = async () => {
      at.go('#home')
      pressRow(at, 'look-schedules')
      at.press({ sch: 'often' })
      at.press({ spause: '1' })
      await at.settle()
    }
    await pause()
    assert.doesNotMatch(home(), saved)
    answer()
    await at.settle()
    assert.match(home(), saved)
    if (phone) assert.match(text(at.dialog().innerHTML), /^Schedules in trouble Saved\. The Host /)
    else assert.equal(at.dialog().open, false)
    at.go('#research')
    assert.doesNotMatch(home(), saved)
    // The Host took it over.
    view.schedules = []
    at.go('#home')
    at.press({ now: '1' })
    await at.settle()
    assert.doesNotMatch(home(), saved)
    // The answer comes on another page.
    view.schedules = scheduled().schedules
    Object.assign(view.schedules[0]!, { troubles: ['late'] })
    at.press({ now: '1' })
    await at.settle()
    await pause()
    at.go('#research')
    answer()
    await at.settle()
    assert.doesNotMatch(home(), saved)
    at.go('#home')
    assert.match(home(), saved)
  }
})

test('the answers without the operation, and the report and the insights of a topic whose file was not read, are said to be not known on its page, with why', async () => {
  const opened = async (note: string, phone: boolean, change: (view: any) => void, part = '') => {
    const { at, hash, shown } = await reported(note, 1440, change)
    at.turn(phone)
    at.go(hash + part)
    return phone ? text(shown()) : text(shown().split(/<div class="lane pane"[^>]*>/)[1]!)
  }
  const older = (view: any) => Object.assign(view, { results: [], missing: ['research.list'] })
  const leftOut = (one: object) => (view: any) => {
    view.learning.topics = view.learning.topics.filter((t: any) => t.topic !== 'retries')
    Object.assign(view.learning, { refused: [], more: [] }, one)
  }
  const bad = { project: 'shop', file: 'retries.yml', why: 'title is no <b>text' }
  for (const phone of [false, true]) {
    assert.match(await opened(NOTE, phone, older), /Answers not known/)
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

test('of two common reasons that differ only in an email, unfolding one leaves the other folded', async () => {
  const at = await page(
    busy((answer) => {
      answer.ended.failures.items = ['desk@example.com', 'shelf@example.com'].map((mail) => ({
        class: 'other',
        reason: `${mail} refused it ${'word '.repeat(80)}`,
        count: 2,
        works: { items: [], omitted: 0 },
      }))
    }),
  )
  const folds = () => [...partOf(at, 'failed').matchAll(/<details data-note="(reason [^"]*)"( open)?>/g)]
  at.emit('toggle', { open: true, dataset: { note: plain(folds()[0]![1]!) } })
  assert.deepEqual(
    folds().map(([, , open]) => Boolean(open)),
    [true, false],
  )
})

test('what Home keeps of an earlier read has its emails hidden as the rest: a question that is over, a Work that ended and why a press was refused', async () => {
  const mail = 'desk@example.com'
  const shown: any = busy((answer) => {
    answer.operator.asked.items[0].text = `- 2026-01-15 07:00 UTC: Raise the limit? Recommend: yes.\n- 2026-01-15 06:00 UTC: Merge PR 41? Recommend: yes, says ${mail}.`
    answer.running.items[0].title = `Write to ${mail}`
  })
  shown.approve = { repository: 'example/shop', token: 'made-up', presses: [] }
  const at = await page(shown, {
    approve: async (_, body: any) => (body?.do === 'merge' ? { status: 409, body: { refused: `${mail} holds it` } } : { status: 200, body: { read: read() } }),
  })
  at.turn(false, 1320)
  const html = () => at.byId('view').innerHTML
  const again = async (next: object) => {
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
  }
  /** What stands in the pane says the email, or "hidden" in its place, which is then nowhere on the page. */
  const says = (hidden: boolean, words: (mail: string) => string) => {
    const pane = text(paneOf(html())).toLowerCase()
    assert.ok(pane.includes(words(hidden ? 'hidden' : mail).toLowerCase()), pane)
    assert.equal(html().toLowerCase().includes(mail), !hidden)
  }
  const both = (words: (mail: string) => string) => {
    says(false, words)
    at.press({ hide: '1' })
    says(true, words)
    at.press({ hide: '1' })
    says(false, words)
  }
  const [, merge, , run] = [...html().matchAll(/<button class="it" id="([^"]*)" data-(?:wait|sign|run)=/g)].map(([, id]) => id!)
  // A press that was refused, whose reason only the page has.
  pressRow(at, merge!)
  at.press({ review: '41' })
  await at.settle()
  at.press({ merge: HEAD })
  await at.settle()
  at.dialog().close()
  both((mail) => `PR 41: Not sent. ${mail} holds it`)
  both((mail) => `Recommended: yes, says ${mail}.`)
  // The Work ended, and the question is over and in the notes no more. It is hidden also when it was chosen so.
  const { running, asked } = shown
  const over = {
    running: [],
    asked: asked.slice(0, 1),
    began: '2026-01-15T09:06:00.000Z',
    approve: { ...shown.approve, presses: [pressOf(41, 'merged', { ended: '2026-01-15T09:05:00.000Z' })] },
  }
  const before = { running, asked, began: shown.began, approve: shown.approve }
  for (const chosen of [false, true])
    for (const [id, words] of [
      [merge, (mail: string) => `Recommended: yes, says ${mail}.`],
      [run, (mail: string) => `Write to ${mail}`],
    ] as const) {
      await again(before)
      if (chosen) at.press({ hide: '1' })
      const [row] = [...html().matchAll(/<button class="it" id="([^"]*)" data-(?:wait|run)=/g)]
        .map(([, one]) => one!)
        .filter((one) => one === id!.replace(mail, 'hidden') || one === id)
      pressRow(at, row!)
      await at.settle()
      says(chosen, words)
      await again(over)
      assert.ok(!html().includes(`id="${row}"`), 'its row is gone')
      says(chosen, words)
      if (chosen) at.press({ hide: '1' })
      both(words)
    }
  // Chosen on a phone, it stands beside the list once the window is wide.
  await again(before)
  at.press({ hide: '1' })
  at.turn(true)
  pressRow(at, merge!.replace(mail, 'hidden'))
  at.dialog().close()
  await again(over)
  at.turn(false, 1320)
  at.press({ hide: '1' })
  both((mail) => `Recommended: yes, says ${mail}.`)
})

test('the dialog of a failed Work stays open over a read where another thing stands beside the list, also when that Work was chosen on Home before, and goes where it stands there itself', async () => {
  const shown = busy()
  const at = await page(shown)
  at.turn(false, 1320)
  pressRow(at, `run-${RUNNING}`)
  // It failed since.
  const [failed] = failing([[1, 'failed', 'The export command writes CSV', 7]]).failures.rows
  Object.assign(
    shown,
    busy((answer) => (answer.running.items = [])),
  )
  shown.failures.rows = [{ ...failed!, id: RUNNING, works: [{ ...failed!.works[0]!, id: RUNNING }] }]
  at.press({ now: '1' })
  await at.settle()
  at.go('#home?part=failed')
  at.press({ work: RUNNING })
  assert.equal(at.dialog().open, true)
  at.press({ now: '1' })
  await at.settle()
  assert.equal(at.dialog().open, true)
  assert.match(text(at.dialog().innerHTML), /^The export command writes CSV /)
  at.dialog().close()
  // Opened on a phone, it stands beside the list once the window is wide.
  at.turn(true)
  at.go('#home')
  at.press({ run: RUNNING })
  assert.equal(at.dialog().open, true)
  at.turn(false)
  assert.equal(at.dialog().open, false)
  assert.match(text(paneOf(at.byId('view').innerHTML)), /^shop The export command writes CSV /)
})

test('in an open topic a question and an answer stand whole over two lines at most, while the rows of the list keep their short names', async () => {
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
      assert.match(shown(), /<span data-fit="" class="t">Taxes of the shops<\/span>/)
    }
  // The style ends each after its second line, also in the wide layout, where a row of a list has one.
  assert.match(declared('.behind .t'), /display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden/)
  assert.match(declared('#view .behind .an:not(.full) .t', STYLE.slice(STYLE.indexOf(`@media ${WIDE}{`))), /display:-webkit-box;white-space:normal/)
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
