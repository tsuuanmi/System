/** The script of the page, run against a stand-in DOM, on views made from made-up answers. No browser. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createContext, runInContext } from 'node:vm'
import type { Node } from 'typescript/ast'
import { isArrayLiteralExpression, isArrowFunction, isBlock, isCallExpression, isConditionalExpression, isFunctionDeclaration, isIdentifier, isNumericLiteral, isPropertyAssignment, isStringLiteralLikeNode, isTemplateExpression, isVariableDeclaration } from 'typescript/ast/is'
import { API } from 'typescript/sync'
import type { Named } from '../src/names.ts'
import { detail, view, type Answers } from '../src/view.ts'
import { AT, hostStatus, researchList, RUNNING, SECOND, status, workerList, workList, workShow } from './support/answers.ts'

process.env.TZ = 'UTC'
const SCRIPT = /<script>([\s\S]*?)<\/script>/.exec(readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8'))![1]!

const made = (statusChange?: (answer: any) => void, change: Partial<Answers> = {}) =>
  view({ status: { result: status(statusChange) }, host: { result: hostStatus() }, workers: { result: workerList() }, research: { result: researchList() }, works: { result: workList() }, shown: [], ...change })

/** Open the page on `shown` at the time of the answers; `at` goes to another of its views and gives its HTML. */
async function page(shown: unknown, { storage = new Map<string, string>(), label = async (_body: any, _options?: object): Promise<{ status: number; body: object }> => ({ status: 405, body: {} }), gate = {} as { held?: Promise<unknown> }, approve = async (_url: string, _body?: any): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }), hash = '', item = async (_query: URLSearchParams): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }), schedule = async (_body: any): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }), questions = async (_name: string | null): Promise<object> => ({ questions: [], resting: [] }), standalone = false, wide = false, gone = new Set<string>() } = {}) {
  const element = () => ({ id: '', value: '', hidden: false, dataset: {} as Record<string, string>, innerHTML: '', textContent: '', classList: { toggle() {}, contains: () => false }, setAttribute() {}, querySelector: (_selector: string): object | null => null })
  const elements = new Map<string, ReturnType<typeof element>>()
  const listeners = new Map<string, (event?: object) => void>()
  const byId = (id: string) => {
    if (!elements.has(id)) elements.set(id, Object.assign(element(), id !== 'dlg' ? {} : {
      open: false, showModal() { this.open = true }, querySelector: () => ({ focus() {} }),
      close() { this.open = false; listeners.get('close')?.({ target: { id: 'dlg' } }) },
    }))
    return elements.get(id)!
  }
  const location = { hash }
  /** The entries of the browser's history, for links and for going back. */
  const entries: { hash: string; state: unknown }[] = [{ hash, state: null }]
  let entry = 0
  const moved = (to: string) => { location.hash = to; listeners.get('hashchange')!() }
  const history = {
    get state() { return entries[entry]!.state },
    replaceState: (state: unknown, _: string, url?: string) => {
      entries[entry] = { hash: url ?? entries[entry]!.hash, state }
      location.hash = entries[entry]!.hash
    },
    back: () => moved(entries[--entry]!.hash),
  }
  const asked: string[] = []
  const placed = new Map<string, { style: Record<string, string> }[]>()
  /** How often the view was asked for. */
  let views = 0
  const timers: (() => void)[] = []
  const delays: number[] = []
  /** Whether the window has room for two columns, and what the page does when that changes. */
  const room = { matches: wide, changed: () => {}, addEventListener(_: string, run: () => void) { this.changed = run } }
  /** What `document.querySelector` finds beside `main`. */
  const found = new Map<string, object>()
  const context = createContext({
    location, history, URLSearchParams, CSS: { escape: (s: string) => s }, document: { getElementById: (id: string) => (gone.has(id) ? null : byId(id)), querySelector: (selector: string) => (selector === 'main' ? byId('main') : found.get(selector) ?? null), querySelectorAll: (selector: string) => {
      // Only `tag[data-name]`, found in what the view holds; what the page sets on each is kept.
      const [, tag, name] = /^(\w+)\[data-(\w+)\]$/.exec(selector)!
      const found = [...byId('view').innerHTML.matchAll(new RegExp(`<${tag} data-${name}="([^"]*)"`, 'g'))].map(([, value]) => ({ dataset: { [name!]: value! }, style: {} as Record<string, string> }))
      placed.set(selector, found)
      return found
    }, activeElement: null, title: '', visibilityState: 'visible' },
    addEventListener: (name: string, listener: (event?: object) => void) => listeners.set(name, listener),
    // An answer to GET holds what there was when it was asked for.
    fetch: async (url: string, options?: { method?: string; body?: string }) => {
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
      if (url === 'schedule') {
        const answer = await schedule(JSON.parse(options!.body!))
        return { ok: answer.status === 200, status: answer.status, json: async () => answer.body }
      }
      if (options?.method !== 'POST') {
        views++
        const then = JSON.stringify(shown)
        await gate.held
        return { ok: true, json: async () => JSON.parse(then) }
      }
      assert.equal(url, 'label')
      const answer = await label(JSON.parse(options.body!), options)
      return { ok: answer.status === 200, status: answer.status, json: async () => answer.body }
    },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value) },
    setInterval: () => {}, scrollTo: () => {},
    setTimeout: (run: () => void, ms: number) => (delays.push(ms), timers.push(run), run),
    clearTimeout: (run?: () => void) => void (run && timers.includes(run) && timers.splice(timers.indexOf(run), 1)),
    matchMedia: (query: string) => (query === '(min-width:1100px)' ? room : { matches: standalone && query === '(display-mode: standalone)' }),
  })
  runInContext(`Date = class extends Date { constructor(...a) { super(...(a.length ? a : [NOW])) } }; NOW = '${AT}'`, context)
  runInContext(SCRIPT, context)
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
    listeners.get('click')!({ target: { closest: (selector: string) => (selector === 'button' ? { dataset } : null) } })
    return byId('dlg').innerHTML
  }
  /** Refresh with the focus on `active`, and give the selectors the page then focused in its view. */
  const refresh = async (active: object) => {
    const focused: string[] = []
    context.document.activeElement = { closest: () => null, ...active }
    byId('view').querySelector = (selector: string) => (selector === 'h1' ? null : { focus: () => focused.push(selector) })
    press({ now: '1' })
    await settled()
    return focused
  }
  const emit = (name: string, target: object, event: object = {}) => listeners.get(name)!({ target, ...event })
  const settle = async () => { for (let n = 0; n < 5; n++) await settled() }
  const chrome = () => ['nav', 'view', 'sync', 'old'].map((id) => byId(id).innerHTML + byId(id).textContent).join(' ') + context.document.title
  /** Let the time pass that the page waits for. */
  const later = async () => {
    for (const run of timers.splice(0)) run()
    await settle()
  }
  /** The window goes out of sight, or comes back. */
  const seen = (visible: boolean) => {
    context.document.visibilityState = visible ? 'visible' : 'hidden'
    listeners.get('visibilitychange')!()
  }
  const widen = (matches: boolean) => { room.matches = matches; room.changed() }
  const passTo = (time: string) => { (context as { NOW?: string }).NOW = time }
  const focus = (active: object) => void (context.document.activeElement = active)
  /** Follow a link of the page. */
  const go = (to: string) => {
    entries.splice(++entry, Infinity, { hash: to, state: null })
    moved(to)
  }
  const dialog = () => byId('dlg') as ReturnType<typeof element> & { open: boolean; close(): void }
  return Object.assign(at, { widen, passTo, focus, seen, views: () => views, later, timers, delays, found, go, dialog, asked, history, location, press, refresh, emit, settle, byId, chrome, placed: (selector: string) => placed.get(selector)!.map(({ style }) => style), nav: () => byId('nav').innerHTML })
}

const item = (id: string, more: object = {}) => ({ id, title: id, when: 'now', state: 'to do', because: 'nothing is linked', ...more })
const listed = (items: object[], omitted = 0) => ({ items, omitted, omittedNotDone: omitted, doneEarlier: 0 })
/** The titles of the tasks a page shows, in their order, on the table or the board. */
const titles = (html: string) => [...html.matchAll(/(?:<tr><td>|<div class="card">)([\s\S]*?)(?:<\/td>|<br>)/g)].map(([, title]) => text(title!))

const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))).replace(/\s+/g, ' ').trim()

test('what System gives is shown as text, and only an https address is a link', async () => {
  const at = await page(made((answer) => {
    answer.todo.items[0].list.items = [{ id: 'a', title: '<img src=x onerror="a()">', when: 'now', state: 'to do', because: '#41 is open' }]
    answer.pullRequests.items[0].open.items[0].url = 'javascript:alert(1)'
  }))
  const tasks = at('#tasks')
  assert.ok(!tasks.includes('<img'), tasks)
  assert.ok(text(tasks).includes('<img src=x onerror="a()">'))
  for (const html of [tasks, at('#health')]) assert.ok(!html.includes('javascript:'), html)
})

test('a waiting reason, an asked note, a title and a Project name are shown as text wherever they stand', async () => {
  const bad = (what: string) => `<img alt="${what}">`
  const project = bad('project')
  const research = researchList()
  research.results[0]!.project = project
  const shown = await page(made((answer) => {
    answer.running.items = [{ ...answer.running.items[0], title: bad('work'), project, waiting: bad('waiting') }]
    answer.todo.items = [{ project, list: { items: [{ id: 'a', title: bad('task'), when: 'now', state: 'to do', because: 'nothing is linked' }], omitted: 0, omittedNotDone: 0, doneEarlier: 0 } }, { project, unknown: 'TODO.yml is not YAML' }]
    answer.operator.asked.items = [{ project, text: `${bad('intro')}\n- ${bad('note')}\n- 2026-01-15 07:00 UTC: Keep "all"?\n\n  Look. ${bad('folded')}`, omitted: 0 }]
    answer.ended.latest.items = [{ ...answer.ended.latest.items[0], title: bad('failure'), project }]
  }, { research: { result: research }, works: { result: { works: workList().works.map((work) => ({ ...work, title: work.status === 'failed' ? bad('failure') : work.title })) } } }))
  const slug = `#project-${encodeURIComponent(project)}`
  const see = (html: string, ...what: string[]) => {
    assert.ok(!html.includes('<img'), html)
    for (const one of what) assert.ok(text(html).includes(bad(one)), `${one}: ${html}`)
  }
  // What stands before the first item is not shown.
  see(shown(), 'project', 'note', 'work', 'waiting', 'folded')
  // A quote in a question does not end the name of its fold.
  assert.match(shown(), /<details data-note="[^"]*Keep &#34;all&#34;\?">/)
  assert.doesNotMatch(text(shown()), /intro/)
  see(shown('#tasks'), 'project', 'task')
  shown.press({ mode: 'table' })
  see(shown('#tasks'), 'task')
  see(shown('#research'), 'project')
  see(shown('#health'), 'failure')
  see(shown.press({ fail: 'w-0000000000000004' }), 'failure', 'project')
  see(shown(slug), 'project', 'note', 'work', 'waiting', 'task')
  see(shown.nav(), 'project')
})

const asking = (...items: { project: string; text?: string; omitted?: number; unknown?: string }[]) => made((answer) => {
  answer.operator.signedOut.items = []
  answer.pullRequests.items[0].open.items = []
  answer.accounts.items = []
  answer.operator.asked.items = items.map((one) => ({ changedAt: '2026-01-15T08:00:00.000Z', ...one }))
}, { workers: { result: { workers: [] } } })

test('a question of the notes is its heading, with what is recommended, the Project and how long ago it was asked', async () => {
  const bad = '<img src=x onerror="a()">'
  const at = await page(asking(
    { project: 'shop', text: `- 2026-01-14 09:00 UTC: Keep ${bad}? Recommend: ${bad}.` },
    { project: 'library', text: '- 2026-01-15 07:00 UTC: Raise the limit?' },
  ))
  const home = at()
  assert.ok(!home.includes('<img'), home)
  assert.deepEqual(headings(home), ['1 2 things wait for you', '2 For you', '3 Raise the limit?', `3 Keep ${bad}?`, '2 Quota', '2 Running', '2 Done today'])
  assert.match(text(home), new RegExp(`Raise the limit\\? library, asked 2 h ago Keep .*\\? Recommended: <img .*>\\. shop, asked 24 h ago`))
  assert.doesNotMatch(home.split('<h3>')[1]!, /Recommended|<details/)
  // Where to answer is said once, over the questions, and nothing of a button that is not there.
  assert.match(text(home), /For you You answer a question in your chat with the Coordinator\. Raise the limit\?/)
  // On its Project's page the Project is not said again.
  assert.match(text(at('#project-library')), /Asked of you Raise the limit\? asked 2 h ago Running/)
})

test('a note in another form shows its first sentence and folds out the rest, which stays open over a read and says when it was cut', async () => {
  const at = await page(asking(
    { project: 'shop', text: `- The release waits. It needs a look at ${'x'.repeat(2000)}` },
    { project: 'library', text: '- 2026-01-15 07:00 UTC: Raise the limit? Recommend: ye', omitted: 1801 },
  ))
  const folds = () => at().match(/<details data-note="[^"]*"( open)?>[\s\S]*?<\/details>/g)!
  const [cut, long] = folds()
  assert.match(text(cut!), /^Show the note Recommend: ye… There is more in this Project’s notes than is shown here\.$/)
  // A cut recommendation is not shown as one.
  assert.match(at(), /<h3>Raise the limit\?<\/h3><p>The recommendation was cut; see the note\.<\/p>/)
  assert.doesNotMatch(text(at()), /Recommended/)
  assert.match(text(long!), /^Show the note It needs a look at x+$/)
  assert.match(at(), /<div class="note">The release waits\.<\/div><p class="d">shop, [^<]*<\/p><details/)
  assert.doesNotMatch(text(at()), /1801|more characters/)
  const name = /data-note="([^"]*)"/.exec(long!)![1]!
  at.emit('toggle', { dataset: { note: name }, open: true })
  assert.deepEqual(await at.refresh({ tagName: 'SUMMARY', dataset: {}, parentElement: { dataset: { note: name } }, classList: { contains: () => false } }), [`[data-note="${name}"]>summary`])
  assert.match(folds()[1]!, /^<details data-note="[^"]*" open>/)
  assert.match(folds()[0]!, /^<details data-note="[^"]*">/)
})

test('a note of one short sentence beside a question stands unfolded; a longer, listed or cut one keeps its fold', async () => {
  const note = async (rest: string, omitted = 0) => part((await page(asking({ project: 'shop', text: `- 2026-01-15 07:00 UTC: Raise the limit? Recommend: yes.\n\n  ${rest}`, omitted })))(), 'you')
  for (const short of ['It costs nothing\n  before <March>.', `${'x'.repeat(159)}.`]) {
    const html = await note(short)
    assert.doesNotMatch(html, /<details/, short)
    assert.match(html, /<p>Recommended: yes\.<\/p><div class="note">[^<]+<\/div>/, short)
  }
  for (const [long, omitted] of [['It costs nothing. It ends in March.'], [`${'x'.repeat(160)}.`], ['- one\n  - two'], ['It costs nothing\n\n  before March'], ['It costs nothing.', 9]] as const) {
    assert.match(await note(long, omitted), /<details data-note="[^"]*"><summary>Show the note<\/summary><div class="note">/, long)
  }
})

test('a Project without the heading or without notes is not on Home and leaves its title, and is no warning on Health', async () => {
  const at = await page(asking(
    { project: 'shop', text: '- Nothing.' },
    { project: 'library', unknown: 'the notes do not tell: there is no HANDOFF.md' },
    { project: 'garden', unknown: 'the notes do not tell: HANDOFF.md has no heading "## Asked of the operator"' },
  ))
  assert.match(text(at()), /^Nothing waits for you/)
  assert.doesNotMatch(text(at()), /For you|do not tell|Not known/)
  assert.doesNotMatch(text(at('#project-library')), /Asked of you|do not tell/)
  assert.doesNotMatch(text(at('#health')), /HANDOFF|library|garden/)
  // Notes that could not be listed may hold a question.
  const unlisted = await page(made((answer) => { answer.operator = { signedOut: { items: [], omitted: 0 }, asked: { items: [], omitted: 0, unknown: 'no' } }; answer.accounts.items = []; answer.pullRequests.items = [] }, { workers: { result: { workers: [] } } }))
  assert.match(text(unlisted()), /^Nothing known waits for you/)
})

test('notes that could not be read are named on Home and their Project page, and then Home does not say that nothing waits', async () => {
  const unread = { project: 'shop', unknown: 'the notes do not tell: HANDOFF.md could not be read (EACCES)' }
  const at = await page(asking(unread, { project: 'library', unknown: 'the notes do not tell: there is no HANDOFF.md' }))
  assert.match(text(at()), /^Nothing known waits for you At least 3 things need a look\. Not read: Notes of shop and 1 more part\. For you The notes of shop could not be read\. Health says why\./)
  assert.doesNotMatch(text(at()), /library could/)
  assert.match(text(at('#project-shop')), /Asked of you The notes of shop could not be read\./)
  assert.doesNotMatch(text(at('#project-library')), /Asked of you|could not be read/)
  // Beside a question, the title says that System waits.
  const asked = await page(asking(unread, { project: 'library', text: '- Say when.' }))
  assert.match(text(asked()), /^At least 1 thing waits for you .*Say when\..*The notes of shop could not be read\./)
  const named = await page(asking({ ...unread, project: '<img src=x>' }))
  assert.ok(!named().includes('<img'), named())
  assert.match(text(named()), /The notes of <img src=x> could not be read\./)
})

test('the options of a question of the notes stand under it unfolded, as text', async () => {
  const at = await page(asking({ project: 'shop', text: 'Which of these?\n1. Delete <img src=x>.\n2. Keep it.' }))
  assert.ok(!at().includes('<img'), at())
  assert.match(at(), /<h3>Which of these\?<\/h3><div class="note">1\. Delete &#60;img src=x&#62;\.\n2\. Keep it\.<\/div>/)
  assert.doesNotMatch(at().replace('<details data-note="gaps">', ''), /<details/)
})

test('an answer shows its outcome and how many points were found, or whether its evidence was, and only what it has', async () => {
  const shown = async (change: object) => {
    const research = researchList()
    const { evidence: _evidence, ...asked } = research.results[0]!
    research.results = [{ ...asked, ...change }]
    return text((await page(made(undefined, { research: { result: research } })))('#research'))
  }
  const points = { found: 0, asked: 3, missing: ['a', 'b', 'c'] }
  assert.match(await shown({ outcome: 'no change needed', points }), /Once, on the total\. shop, no change needed, 0 of 3 points found, asked at /)
  assert.match(await shown({ outcome: 'cannot tell' }), / shop, cannot tell, asked at /)
  assert.match(await shown({ points }), / shop, 0 of 3 points found, asked at /)
  assert.match(await shown({ evidence: 'partly found' }), / shop, evidence partly found, asked at /)
  assert.match(await shown({}), / shop, asked at /)
})

test('Health says how many failed and unpublished Works it does not list, and None only when there are none', async () => {
  const health = async (failed: number, notPublished: number, latest: object[] = [{ id: 'w-0000000000000006', workflow: 'development', status: 'succeeded', endedAt: AT }]) =>
    text((await page(made((answer) => {
      answer.ended.submitted = { succeeded: 1, failed: 0, notPublished }
      answer.ended.schedules = { succeeded: 0, failed, notPublished: 0 }
      answer.ended.latest.items = latest
      // Without a reason of a group, a row ends with its time.
      answer.ended.failures.items = []
    }, { works: { result: { works: [] } } })))('#health'))
  assert.match(await health(2, 0), /Failed Works 2 failed Works not listed\. Most common/)
  assert.match(await health(1, 1), /Failed Works 1 failed Work and 1 unpublished Work not listed\. Most common/)
  assert.match(await health(0, 0), /Failed Works None\. Most common/)
  const listed = [{ id: 'w-0000000000000004', title: 'Broke', workflow: 'development', status: 'failed', endedAt: AT }, { id: 'w-0000000000000006', title: 'Unsent', workflow: 'development', status: 'not-published', endedAt: AT }]
  assert.match(await health(3, 1, listed), /Broke Failed .* ago Succeeded, not published Unsent Not published .* ago 2 failed Works not listed\. Most common/)
  assert.match(await health(1, 3, listed), /ago 2 unpublished Works not listed\. Most common/)
  assert.doesNotMatch(await health(1, 1, listed), /not listed|None\. Most common/)
})

test('a Due filter that no task of the shown set has does not hide its tasks', async () => {
  const list = (when: string, title: string) => ({ items: [{ id: title, title, when, state: 'to do', because: 'nothing is linked' }], omitted: 0, omittedNotDone: 0, doneEarlier: 0 })
  const at = await page(made((answer) => { answer.todo.items = [{ project: 'shop', list: list('before-12-30', 'Sell the stock') }, { project: 'library', list: list('now', 'Sort the books') }] }))
  at.emit('change', { id: 'when', value: 'before-12-30' })
  assert.doesNotMatch(text(at('#tasks')), /Sort the books/)
  assert.match(text(at('#project-library')), /Sort the books/)
  at.emit('change', { id: 'project', value: 'library' })
  assert.match(text(at('#tasks')), /Sort the books/)
  // The filter still holds where a task has it.
  assert.match(text(at('#project-shop')), /Sell the stock/)
})

test('a Project filter whose Project is gone at a refresh does not hide the tasks of the others', async () => {
  const list = (title: string) => ({ items: [{ id: title, title, when: 'now', state: 'to do', because: 'nothing is linked' }], omitted: 0, omittedNotDone: 0, doneEarlier: 0 })
  const of = (...projects: [string, string][]) => made((answer) => {
    answer.running.items = []
    answer.operator.asked.items = []
    answer.todo.items = projects.map(([project, title]) => ({ project, list: list(title) }))
  })
  const shown = of(['shop', 'Sell the stock'], ['library', 'Sort the books'])
  const at = await page(shown)
  at('#tasks')
  at.emit('change', { id: 'project', value: 'library' })
  assert.doesNotMatch(text(at('#tasks')), /Sell the stock/)
  Object.assign(shown, of(['shop', 'Sell the stock'], ['garden', 'Cut the hedge']))
  at.press({ now: '1' })
  await at.settle()
  assert.match(text(at('#tasks')), /Sell the stock/)
  assert.match(text(at('#tasks')), /Cut the hedge/)
})

test('a Project page without Schedules says that some have no known Project', async () => {
  const unknown = await page(made())
  assert.match(text(unknown('#project-library')), /Research schedules No schedule of this Project is known\. Schedules without a known Project are on Research\./)
  assert.doesNotMatch(text(unknown('#project-library')), /No schedule yet/)
  const host = hostStatus()
  host.schedules = host.schedules.filter(({ name }) => name === 'shop-formats')
  const all = await page(made(undefined, { host: { result: host } }))
  assert.match(text(all('#project-library')), /Research schedules No schedule yet\./)
  assert.doesNotMatch(text(all('#project-library')), /without a known Project/)
})

test('what could not be read is said to be not known, not to be none', async () => {
  const schedules = await page(made(undefined, { host: { failed: 'no' } }))
  for (const hash of ['#research', '#project-shop']) {
    assert.match(text(schedules(hash)), /The schedules are not known\. Health says why\./, hash)
    assert.doesNotMatch(text(schedules(hash)), /No schedule yet/, hash)
  }
  const pulls = await page(made((answer) => { answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }] }))
  assert.match(text(pulls('#health')), /Open pull requests The open pull requests of 1 repository are not known\./)
  assert.doesNotMatch(text(pulls('#health')), /Open pull requests None/)
  const lists = await page(made((answer) => { answer.todo.items = []; answer.todo.unknown = 'no' }))
  assert.match(text(lists('#project-shop')), /Tasks The task lists are not known\. Health says why\./)
  assert.doesNotMatch(text(lists('#project-shop')), /No task list/)
  assert.match(text(lists('#tasks')), /The task lists are not known\./)
  assert.doesNotMatch(text(lists('#tasks')), /No task here/)
  // Also beside the tasks it does show.
  const some = await page(made((answer) => { answer.todo.unknown = 'no' }))
  assert.match(text(some('#tasks')), /The export command writes CSV .*Other task lists are not known\. Health says why\./)
  assert.doesNotMatch(text(some('#project-shop')), /Other task lists/)
  assert.doesNotMatch(text((await page(made()))('#tasks')), /not known\. Health/)
})

test('in a reason, only the pull request the view names is a link, not item#41 or a number that was cut', async () => {
  const at = await page(made((answer) => { answer.todo.items[0].list.items = [{ id: 'a', title: 'A', when: 'now', state: 'to do', because: 'item#41 and #41 wait for #41…' }] }))
  assert.equal(at('#tasks').split('<a href="https://example.com/shop/pull/41">').length, 2)
})

test('notes left out are counted, and then the page does not say that nothing waits', async () => {
  const quiet = (omitted: number) => made((answer) => {
    answer.operator = { signedOut: { items: [], omitted: 0 }, asked: { items: [], omitted } }
    answer.accounts.items = []
    answer.pullRequests.items = []
  }, { workers: { result: { workers: [] } } })
  assert.match(text((await page(quiet(0)))()), /^Nothing waits for you/)
  const home = text((await page(quiet(2)))())
  assert.match(home, /^Nothing known waits for you/)
  assert.match(home, /Notes of 2 more Projects are not shown\./)
})

test('a sign-in status lists is shown also when worker.list failed', async () => {
  const home = text((await page(made((answer) => { answer.operator.asked.items = []; answer.pullRequests.items = [] }, { workers: { failed: 'no' } })))())
  assert.match(home, /^1 thing waits for you At least 3 things need a look\. Not read: Accounts and 1 more part\. For you gemini-website\/2 needs a sign-in/)
})

test('Health says how many open pull requests are not shown, and Tasks how many lists of Projects', async () => {
  const cut = await page(made((answer) => {
    answer.pullRequests.items[0].open = { items: [], omitted: 3, atLeast: true }
    answer.pullRequests.omitted = 2
    answer.todo.omitted = 4
  }))
  const health = text(cut('#health'))
  assert.match(health, /Open pull requests At least 3 more open pull requests not shown\. The open pull requests of 2 more repositories are not shown\./)
  assert.match(text(cut('#tasks')), /The task lists of 4 more Projects are not shown\./)
  // A Project whose list is not there is not said to have none.
  assert.doesNotMatch(text(cut('#project-library')), /No task list/)
  const whole = await page(made((answer) => { answer.pullRequests.items[0].open.omitted = 3 }))
  assert.match(text(whole('#health')), /Open pull requests PR 41 A receipt shows the tax CI passed 3 more open pull requests not shown\.$/)
})

test('a Project named constructor shows its tasks and no text of a function', async () => {
  const at = await page(made((answer) => {
    answer.todo.items = [{ project: 'constructor', list: { items: [{ id: 'a', title: 'Lay the floor', when: 'now', state: 'to do', because: 'nothing is linked' }], omitted: 0, omittedNotDone: 0, doneEarlier: 0 } }]
  }))
  for (const hash of ['#project-constructor', '#tasks']) {
    assert.match(text(at(hash)), /Lay the floor/)
    assert.doesNotMatch(text(at(hash)), /function|native code|not shown/)
    // No list of this Project failed, whatever every object holds under its name.
    assert.doesNotMatch(at(hash), /class="bad"/)
  }
})

const quota = (used: number, weekly = '2026-01-18T02:00:00.000Z', hours?: number) => ({
  observedAt: AT, windows: { seven_day: { percentUsed: used, resetsAt: weekly }, ...(hours === undefined ? {} : { five_hour: { percentUsed: hours, resetsAt: '2026-01-15T11:00:00.000Z' } }) },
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

/** What the Accounts view shows of each Account: its heading, then each row with the width of its bar. */
const shownAccounts = (html: string) => html.split('<section class="box ac">').slice(1).map((account) => {
  // The button and the small headings are the same for every Account; the test of the headings reads them.
  const [head, ...rows] = account.replace(/<button[^>]*>Manage<\/button>|<h\d class="sub">[^<]*<\/h\d>/g, '').split('<div class="use">')
  return [text(head!.replace(/<\/details>[\s\S]*/, '')), ...rows.map((row) => [text(row.replace(/<\/details>[\s\S]*/, '').replace(/<\/section>[\s\S]*/, '')), /data-w="(\d+)"/.exec(row)?.[1]])]
})

test('the Accounts view gives each live window its name, reset time, bar and percent used', async () => {
  const workers = accounts()
  workers.workers[0].quota.windows.opus_week = { percentUsed: 31.6 }
  const at = await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, { workers: { result: workers } }))
  const all = at('#accounts')
  const shown = new Map(shownAccounts(all).map(([head, ...rows]) => [(head as string).split(' ')[0], [head, ...rows]]))
  assert.deepEqual(shown.get('claude-code/1'), ['claude-code/1',
    ['Weekly limit Resets 02:00, 18 Jan 38% used', '38'],
    ['5-hour limit Resets 11:00 9% used', '9'],
    ['Opus week 32% used', '32'],
  ])
  assert.deepEqual(shown.get('codex/1'), ['codex/1 Kept in reserve until 00:00, 16 Jan', ['Weekly limit Resets 02:00, 18 Jan 92% used', '92']])
  assert.deepEqual(shown.get('codex/2'), ['codex/2 Out of quota until 00:00, 16 Jan', ['Weekly limit Resets 02:00, 18 Jan 100% used', '100']])
  assert.deepEqual(shown.get('muse-website/1'), ['muse-website/1', ['Weekly limit Resets 02:00, 18 Jan, read at 09:00 5% used', '5']])
  // Its only window has reset, so it did give a number.
  assert.deepEqual(shown.get('muse-website/2'), ['muse-website/2 Reset since the last reading'])
  assert.deepEqual(shown.get('kimi-website/1'), ['kimi-website/1 Gives no number'])
  assert.deepEqual(shown.get('kimi-website/4'), ['kimi-website/4 Resting until 00:00, 16 Jan'])
  assert.match(all, /<p class="bad">Kept in reserve/)
  assert.match(all, /<button data-acc="codex\/1" aria-label="Manage codex\/1">Manage<\/button>/)
  assert.doesNotMatch(text(all), /% left|Quota left|Limit resets/)
})

const names = (entries: Record<string, Named>): Partial<Answers> => ({ names: { result: new Map(Object.entries(entries)) } })

test('a label stands for the ref in running Works, tasks, Accounts and the dialog; without one the ref does', async () => {
  const shown: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1'], ['running', 'codex/1']]]]) }]]
  const change = (answer: any) => { answer.running.items.push({ id: SECOND, workflow: 'development', admittedAt: AT, waiting: 'an Account: claude-code/1 runs 2 of 2 Attempts' }) }
  const at = await page(made(change, { shown, ...names({ 'claude-code/1': { label: 'Night work', email: 'night@example.com' }, 'codex/1': { email: 'day@example.com' } }) }))
  for (const hash of ['', '#tasks', '#project-shop']) {
    assert.match(text(at(hash)), /Night work/, hash)
    assert.match(text(at(hash)), /codex\/1/, hash)
    assert.doesNotMatch(text(at(hash)), /claude-code\/1|example\.com/, hash)
  }
  assert.match(text(at()), /Waiting for an Account: Night work runs 2 of 2 Attempts/)
  const heads = shownAccounts(at('#accounts')).map(([head]) => head)
  assert.ok(heads.includes('Night work claude-code/1, night@example.com 1 Work running'), String(heads))
  assert.ok(heads.includes('codex/1 day@example.com 1 Work running Out of quota until 02:00, 16 Jan'), String(heads))
  assert.match(text(at.press({ acc: 'claude-code/1' })), /^Night work claude-code\/1, night@example\.com Quota left Running .* Night work codex\/1 /)
  assert.match(text(at.press({ acc: 'codex/1' })), /^codex\/1 day@example\.com Out of quota/)
})

test('a label, email or reset name is shown as text, and a ref named constructor or __proto__ changes nothing', async () => {
  const bad = '<img src=x onerror="a()">'
  const soon = '2026-01-15T10:00:00.000Z'
  const shown: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }]]
  const at = await page(made(undefined, { shown, ...names({ 'claude-code/1': { label: bad, email: bad, resets: [{ name: bad, until: soon }] } }) }))
  // Home and Tasks show the label in the tag of a Worker.
  for (const html of [at(), at('#tasks'), at('#accounts'), at.press({ acc: 'claude-code/1' })]) {
    assert.ok(!html.includes('<img'), html)
    assert.ok(text(html).includes(bad), html)
  }
  const odd = { label: 'Odd', email: 'odd@example.com', resets: [{ name: 'Odd reset', until: soon }] }
  const plain = await page(made())
  const named = await page(made(undefined, names(Object.fromEntries([['constructor', odd], ['__proto__', odd]]))))
  for (const hash of ['', '#accounts', '#tasks', '#health']) assert.equal(named(hash), plain(hash), hash)
  // A Worker of such a ref has no label unless the file gives it one.
  const worker = await page(made(undefined, { shown: [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'constructor']]]]) }]], ...names({}) }))
  assert.match(worker(), /<span class="tag">constructor<\/span>/)
})

test('a limit reset shows in Accounts until it expires, and on Home only within 48 hours of that', async () => {
  const at = await page(made((answer) => { answer.operator.asked.items = []; answer.operator.signedOut.items = []; answer.accounts.items = []; answer.pullRequests.items = [] }, {
    // Nothing signed out, so that only a reset could make System wait.
    workers: { result: { workers: workerList().workers.filter(({ state }) => state !== 'signed-out') } },
    ...names({
      'claude-code/1': { label: 'Night work', resets: [
        { name: 'Gone', until: AT },
        { name: 'Soon', until: '2026-01-17T09:00:00.000Z' },
        { name: 'Later', until: '2026-01-17T09:00:00.001Z' },
        { name: 'Open' }, { name: 'Open' },
      ] },
      'codex/1': { resets: [{ until: '2026-01-15T10:00:00.000Z' }] },
      'codex/9': { label: 'Nobody', resets: [{ name: 'Unknown Account', until: '2026-01-15T10:00:00.000Z' }] },
    }),
  }))
  const all = at('#accounts')
  assert.match(text(all), /Night work Manage claude-code\/1 .*Limit resets Soon expires 09:00, 17 Jan 1 available Later expires 09:00, 17 Jan 1 available Open expiry not known 2 available/)
  assert.match(text(all), /codex\/1 .*Limit resets Limit reset expires 10:00 1 available/)
  const home = at()
  assert.deepEqual([...home.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, line]) => text(line!)).filter((line) => /expires/.test(line)), ['Night work: Soon expires 09:00, 17 Jan', 'codex/1: Limit reset expires 10:00'])
  // Focus comes back after a refresh by the id: by the address alone it would move to the first line of Accounts.
  assert.deepEqual([...home.matchAll(/<a id="([^"]+)" href="#accounts">/g)].map(([, id]) => id), ['reset-claude-code/1-0', 'reset-codex/1-0'])
  // A reset is nothing System waits for.
  assert.match(text(home), /^Nothing waits for you/)
  for (const html of [all, home]) assert.doesNotMatch(text(html), /Gone|Nobody|Unknown Account/)
})

test('Accounts says in one line that the names could not be read, and why; the rest has refs', async () => {
  const at = await page(made(undefined, { names: { failed: 'it is not JSON' } }))
  assert.match(text(at('#accounts')), /^Accounts The names could not be read: it is not JSON\. .*claude-code\/1/)
  assert.doesNotMatch(text(at()), /names could not/)
})

const headings = (html: string) => [...html.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/g)].map(([, level, name]) => `${level} ${text(name!)}`)

/** No heading is more than one level under the one before it. */
const noSkip = (html: string, where: string) => headings(html).reduce((above, one) => {
  assert.ok(Number(one[0]) <= above + 1, `${where}: ${headings(html).join(' | ')}`)
  return Number(one[0])
}, 0)

test('Accounts and Home have their headings by level, a section for each Account, and no page skips a level', async () => {
  const workers = { workers: [accounts().workers[0], accounts().workers[3]] }
  const at = await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, {
    workers: { result: workers }, ...names({ 'claude-code/1': { label: 'Night work', resets: [{}] } }),
  }))
  const all = at('#accounts')
  assert.deepEqual(headings(all), ['1 Accounts', '2 Claude Code', '3 Night work', '4 Usage limits', '4 Limit resets', '2 Website', '3 Kimi', '4 kimi-website/1'])
  assert.match(all, /<summary><h2>Claude Code<\/h2> <span class="d">1 account<\/span><\/summary>/)
  assert.equal(all.split('<section class="box ac">').length, 3)
  assert.match(all, /<button data-acc="claude-code\/1" aria-label="Manage Night work">Manage<\/button>/)
  assert.doesNotMatch(all, /class="tag"/)
  const home = at()
  assert.deepEqual(headings(home), ['1 1 thing waits for you', '2 For you', '2 Quota', '2 Running', '2 Done today'])
  assert.match(text(home), /For you You answer a question in your chat with the Coordinator\. keep the old import command\? shop, notes changed 20 min ago 1 pull request passed its checks PR 41 .* Running/)
  for (const hash of ['', '#tasks', '#research', '#accounts', '#health', '#project-shop']) noSkip(at(hash), hash)
  // What the style lays out in columns, and caps in a table, is marked so.
  for (const [hash, section] of [['#research', '<section>'], ['#health', '<section id="host" tabindex="-1">'], ['#project-shop', '<section>']] as const) assert.ok(at(hash).includes(`<div class="cols">${section}`), hash)
  assert.match(at(), /<div class="home"><div class="top"><section class="you">/)
  assert.match(all, /<\/summary><div class="cards"><section class="box ac">/)
  at.press({ mode: 'table' })
  assert.match(at('#tasks'), /<tr><td><span class="text">[\s\S]*?<td><span class="text">/)
})

test('a group stays opened or closed, and focus on its summary or a Manage button, after a refresh', async () => {
  const at = await page(made())
  assert.match(at('#accounts'), /<details data-group="claude-code" open>[\s\S]*<details data-group="codex">/)
  at.emit('toggle', { dataset: { group: 'claude-code' }, open: false })
  at.emit('toggle', { dataset: { group: 'codex' }, open: true })
  assert.deepEqual(await at.refresh({ tagName: 'SUMMARY', dataset: {}, parentElement: { dataset: { group: 'codex' } }, classList: { contains: () => false } }), ['[data-group="codex"]>summary'])
  assert.match(at('#accounts'), /<details data-group="claude-code">[\s\S]*<details data-group="codex" open>/)
  assert.deepEqual(await at.refresh({ tagName: 'BUTTON', dataset: { acc: 'codex/1' }, classList: { contains: () => false } }), ['[data-acc="codex/1"]'])
})

test('an Account over its quota stays out of quota when its full window resets, and an end that has passed is not said', async () => {
  const at = await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, { workers: { result: { workers: [
    { ref: 'codex/1', runtime: 'codex', capabilities: [], state: 'over', until: '2026-01-15T08:00:00.000Z', quota: quota(50, undefined, 100) },
  ] } as any } }))
  const windows = { five_hour: { percentUsed: 100, resetsAt: '2026-01-15T08:00:00.000Z' }, seven_day: { percentUsed: 50 } }
  // The read was at 07:00, before the reset at 08:00, and the page draws at 09:00.
  const reset = await page(made((answer) => { answer.at = '2026-01-15T07:00:00.000Z' }, { workers: { result: { workers: [{ ref: 'codex/1', runtime: 'codex', capabilities: [], state: 'over', until: '2026-01-15T08:00:00.000Z', quota: { observedAt: AT, windows } }] } } }))
  for (const html of [at('#accounts'), reset('#accounts'), reset.press({ acc: 'codex/1' })]) {
    assert.doesNotMatch(text(html), /Kept in reserve|kept in reserve|until/)
    assert.match(text(html), /Out of quota/)
  }
})

test('an Account is judged by the windows that had not reset when the page read it', async () => {
  // Read at 09:00; the full window had reset at 08:00.
  const windows = { five_hour: { percentUsed: 100, resetsAt: '2026-01-15T08:00:00.000Z' }, seven_day: { percentUsed: 92 } }
  const at = await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, { workers: { result: { workers: [{ ref: 'codex/1', runtime: 'codex', capabilities: [], state: 'over', until: '2026-01-16T00:00:00.000Z', quota: { observedAt: AT, windows } }] } } }))
  assert.match(text(at('#accounts')), /Kept in reserve until 00:00, 16 Jan/)
  assert.doesNotMatch(text(at('#accounts')), /Out of quota|out of quota/)
})

test('running Works and tasks that status left out are said in place of saying there are none', async () => {
  const cut = await page(made((answer) => {
    answer.running = { items: [], omitted: 3 }
    answer.todo.items = []
    answer.todo.omitted = 2
  }))
  const shop = text(cut('#project-shop'))
  assert.match(shop, /Running 3 running Works not shown\. Tasks No task of this project is shown\. The task lists of 2 more Projects are not shown\./)
  assert.doesNotMatch(shop, /Nothing is running/)
  assert.match(text(cut.press({ acc: 'claude-code/1' })), /Running 3 running Works not shown\./)
  cut.emit('change', { id: 'project', value: 'shop' })
  const tasks = text(cut('#tasks'))
  assert.match(tasks, /The task lists of 2 more Projects are not shown\./)
  assert.doesNotMatch(tasks, /No task here/)
  // Also beside the Works it does show.
  const some = await page(made((answer) => { answer.running.omitted = 3 }))
  assert.match(text(some('#project-shop')), /The export command writes CSV .*3 more running Works not shown\./)
  // A list that was cut to nothing.
  const short = await page(made((answer) => { answer.todo.items[0].list = { items: [], omitted: 4, omittedNotDone: 4, doneEarlier: 0 } }))
  short.emit('change', { id: 'project', value: 'shop' })
  for (const hash of ['#tasks', '#project-shop']) {
    assert.equal(text(short(hash)).split('4 more tasks not shown.').length, 2, hash)
    assert.doesNotMatch(text(short(hash)), /No task here/, hash)
  }
})

test('a Check on a Work that was not read one by one is not said to be waited for', async () => {
  const at = await page(made((answer) => { answer.running.items[0].waiting = 'the Check "check" on 1a2b3c4d5e6f' }))
  assert.match(text(at()), /The export command writes CSV At the Check, the Work began 19 min ago, shop/)
  assert.doesNotMatch(text(at()), /Waiting for|Running the Check/)
  // Nor whether the Host runs it now.
  assert.doesNotMatch(at(), /class="tag">Host/)
})

test('a date in another year shows its year, and one in this year does not', async () => {
  const at = await page(made(undefined, names({ 'claude-code/1': { resets: [{ name: 'This', until: '2026-12-31T10:00:00.000Z' }, { name: 'Next', until: '2027-01-02T10:00:00.000Z' }] } })))
  assert.match(text(at('#accounts')), /This expires 10:00, 31 Dec 1 available Next expires 10:00, 2 Jan 2027 1 available/)
})

test('with worker.list failed, Accounts says that the Accounts are not known', async () => {
  const at = await page(made(undefined, { workers: { failed: 'no' } }))
  assert.match(text(at('#accounts')), /^Accounts The Accounts are not known\. Health says why\.$/)
})

test('the content takes the window beside the side list, in columns, and no line of text is over the line length', () => {
  const html = readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8')
  const [wide, narrow] = html.split('@media(max-width:820px)') as [string, string]
  assert.match(wide, /body\{[^}]*grid-template-columns:240px minmax\(0,1fr\)/)
  // One margin, which grows with the window, and no width of its own for the content.
  const main = /[}\n]main\{([^}]*)\}/.exec(wide)![1]!
  assert.match(main, /padding:20px clamp\(16px,3vw,\d+px\) 64px/)
  assert.doesNotMatch(html, /main[^{}]*\{[^}]*(max-width|margin:0 auto)|classList\.toggle\('wide'/)
  // Sections stand beside each other, and lists and cards of Accounts in as many columns as fit; one on a phone.
  assert.match(wide, /\.cols\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,\d+px\),1fr\)\)/)
  assert.match(wide, /\.box:not\(\.ac\)\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,\d+px\),1fr\)\)/)
  assert.match(wide, /\.cards\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,340px\),1fr\)\)/)
  assert.match(wide, /:where\(([^)]*)\)\{max-width:var\(--measure\)\}/)
  const kept = /:where\(([^)]*)\)\{max-width:var\(--measure\)\}/.exec(wide)![1]!.split(',')
  for (const one of ['p', 'li', 'h1', 'h2', 'h3', '.li>div', '.acc>span', '.note', '.card', '.text']) assert.ok(kept.includes(one), one)
  // A line of about 80 characters, and columns that a window of a computer holds side by side.
  const measure = Number(/--measure:(\d+)em\}/.exec(wide)![1])
  assert.ok(measure >= 25 && measure <= 40, `${measure}em`)
  const least = [...wide.matchAll(/minmax\(min\(100%,(\d+)px\),1fr\)/g)].map(([, px]) => Number(px))
  assert.equal(least.length, 3)
  for (const px of least) assert.ok(px >= 280 && px <= 480, `${px}px`)
  // A width holds no inline text.
  assert.match(wide, /\.text\{display:block\}/)
  // The text grows with a very wide window, never under its size on a phone, and every size follows it.
  assert.match(wide, /html\{font-size:clamp\(16px,[^,]+,\d+px\)\}/)
  assert.doesNotMatch(wide + narrow, /font(-size)?:(?!clamp)[^;}]*\b1[3-9]px/)
})

test('a tag and a summary line wrap a long word, and no style variable stays unused', () => {
  const html = readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8')
  const rule = /\.tag\{[^}]*\}/.exec(html)![0]
  assert.doesNotMatch(rule, /nowrap/)
  assert.match(rule, /overflow-wrap:anywhere/)
  assert.match(/\.sum\{[^}]*\}/.exec(html)![0], /overflow-wrap:anywhere/)
  for (const [, name] of html.matchAll(/(--[\w-]+):/g)) assert.ok(html.includes(`var(${name})`), name)
})

test('the dialog of an Account has its label to save only where the page may write; a refusal keeps what was typed', async () => {
  assert.doesNotMatch((await page(made())).press({ acc: 'codex/1' }), /<input|data-save/)

  const sent: object[] = []
  const modes: unknown[] = []
  const answers = [{ status: 422, body: { refused: 'label is over 40 characters' } }, { status: 200, body: { label: 'Day <work>' } }, { status: 200, body: {} }]
  const gate: { held?: Promise<never> } = {}
  const shown = { ...made(undefined, names({ 'codex/1': { label: 'Night "work"' } })), write: 'made-up' }
  const at = await page(shown, { gate, label: async (body, options) => (sent.push(body), modes.push((options as { mode?: string }).mode), answers.shift()!) })
  // No later read is answered: what the page shows of a save does not wait for one.
  gate.held = new Promise<never>(() => {})
  at('#accounts')
  const dialog = at.press({ acc: 'codex/1' })
  assert.match(dialog, /<label for="label">Label<\/label> ?<input id="label"[^>]* value="Night &#34;work&#34;"/)
  assert.match(dialog, /<button data-save="codex\/1">Save<\/button>/)

  const typed = Object.assign(at.byId('label'), { value: 'x'.repeat(41) })
  at.byId('dlg').innerHTML = 'as typed'
  at.press({ save: 'codex/1' })
  await at.settle()
  assert.equal(at.byId('said').textContent, 'Not saved: label is over 40 characters.')
  assert.equal(at.byId('dlg').innerHTML, 'as typed')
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
  assert.match(text(at.byId('view').innerHTML), /Day <work> Manage codex\/1/)

  typed.value = ''
  at.press({ save: 'codex/1' })
  await at.settle()
  assert.deepEqual([at.byId('dh').textContent, at.byId('who').hidden], ['codex/1', true])
  assert.doesNotMatch(text(at.byId('view').innerHTML), /Day <work>/)
})

test('with a save under way, what is typed next stays, and the next save is sent after it and answered', async () => {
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
    at('#accounts')
    at.press({ acc: 'codex/1' })
    at.byId('dlg').innerHTML = 'as typed'
    const field = Object.assign(at.byId('label'), { id: 'label' })
    const type = (value: string) => { field.value = value; at.emit('input', field) }
    const save = async () => { at.press({ save: 'codex/1' }); await at.settle() }

    type('First')
    await save()
    type('Second')
    await save()
    type('Third')
    assert.deepEqual(sent, ['First'])
    await answer({ status: 200, body: { label: 'First' } })
    assert.deepEqual(sent, ['First', 'Second'])
    assert.deepEqual([field.value, at.byId('dh').textContent, at.byId('dlg').innerHTML], ['Third', 'First', 'as typed'])
    await answer(second)
    assert.equal(field.value, 'Third')
    assert.deepEqual([at.byId('dh').textContent, at.byId('said').textContent], second === refusal ? ['First', 'Not saved: label is over 40 characters.'] : ['Second', ''])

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
  const shown = { ...made(undefined, names({ 'codex/1': { label: 'Old' } })), write: 'first' }
  const sent: string[] = []
  const gate: { held?: Promise<unknown> } = {}
  const at = await page(shown, { gate, label: async ({ token }) => {
    sent.push(token)
    if (token !== shown.write) return { status: 403, body: { refused: 'this page was started again' } }
    shown.labels = { 'codex/1': 'New' }
    return { status: 200, body: { label: 'New' } }
  } })
  at('#accounts')
  at.press({ acc: 'codex/1' })
  Object.assign(at.byId('label'), { value: 'New' })
  let answer = () => {}
  gate.held = new Promise<void>((resolve) => (answer = resolve))
  at.press({ now: '1' })
  shown.write = 'second'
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
  answer()
  await at.settle()
  assert.deepEqual(sent, ['first', 'second'])
  assert.match(text(at.byId('view').innerHTML), /New Manage codex\/1/)
})

test('with Hide emails on, no email is in the text of any page or dialog, also after a reload', async () => {
  const mail = (name: string) => `${name}@example.com`
  const shown: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }]]
  const research = researchList()
  Object.assign(research.results[0]!, { title: `Ask ${mail('research')}`, conclusion: `By ${mail('answer')}.` })
  const schedules = hostStatus()
  schedules.schedules[0]!.trouble = [{ kind: 'failing', since: AT, message: mail('trouble') }]
  const view = made((answer) => {
    answer.running.items[0].title = `Mail ${mail('title')}, and <${mail('second')}>`
    answer.running.items[0].project = mail('project')
    answer.todo.items = [{ project: mail('project'), list: { items: [{ id: 'a', title: mail('task'), when: 'now', state: 'to do', because: `mailto:${mail('because')}` }], omitted: 0, omittedNotDone: 0, doneEarlier: 0 } }, { project: mail('other'), unknown: 'TODO.yml is not YAML' }]
    answer.operator.asked.items = [{ project: mail('project'), text: `- write ${mail('note')}`, omitted: 0 }]
    // System cuts a long text, also inside an address.
    answer.ended.failures.items[0].reason = `${mail('reason')} refused cut@example.c…`
    answer.ended.latest.items[0] = { ...answer.ended.latest.items[0], title: mail('failure'), reason: `${mail('why')}, for "web desk"@example.com` }
    answer.pullRequests.items[0].open.items[0].title = `Keep pkg@1.2.3 and actions/checkout@v4, not ${mail('pull')}`
  }, {
    shown, research: { result: research }, host: { result: schedules },
    ...names({
      'claude-code/1': { label: `Of ${mail('label')}`, email: mail('night'), resets: [{ name: mail('reset'), until: '2026-01-15T10:00:00.000Z' }] },
      // Neither is found by the form of an address: the field and a label that holds one are hidden all the same.
      'codex/1': { label: '"night desk"@example.com', email: 'at example.com' },
      'gemini-website/2': { label: 'Web', email: '"web desk"@example.com' },
    }),
  })
  const storage = new Map<string, string>()
  const everything = (at: Awaited<ReturnType<typeof page>>) => {
    const seen: string[] = []
    for (const hash of ['', '#tasks', '#research', '#accounts', '#health', '#project-hidden']) {
      at(hash)
      seen.push(at.chrome())
    }
    const presses: Record<string, string>[] = [{ acc: 'claude-code/1' }, { acc: 'codex/1' }, { acc: 'gemini-website/2' }, { sch: 'shop-formats' }, { fail: 'w-0000000000000004' }]
    for (const press of presses) seen.push(at.press(press))
    const html = seen.join(' ')
    return `${text(html)} ${(html.match(/(?:value|aria-label)="[^"]*"/g) ?? []).join(' ')}`
  }
  const label = async (body: { label: string }) => ({ status: 200, body: { label: body.label } })
  const open = await page({ ...view, write: 'made-up' }, { storage, label })
  assert.match(open('#accounts'), /<button data-hide="1" role="switch" aria-checked="false">Hide emails<\/button>/)
  assert.match(everything(open), /night@example\.com/)
  open('#accounts')
  open.press({ hide: '1' })
  assert.match(open('#accounts'), /aria-checked="true">Hide emails/)

  for (const at of [open, await page({ ...view, write: 'made-up' }, { storage, label })]) {
    const all = everything(at)
    assert.doesNotMatch(all, /[\w.]+@example\.com|desk("|&#34;)@|at example\.com|cut@/)
    assert.match(all, /Keep pkg@1\.2\.3 and actions\/checkout@v4, not hidden/)
    // The email of an Account, a label that holds one and a title all read "hidden".
    assert.match(text(at('#accounts')), /hidden Manage claude-code\/1, hidden /)
    assert.match(text(at('#accounts')), /Web Manage gemini-website\/2, hidden /)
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
  open('#accounts')
  open.press({ hide: '1' })
  assert.match(text(open('#accounts')), /night@example\.com/)
})

const RUNS: Answers['shown'] = [
  [RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'codex/1']]]]) }],
  [SECOND, { result: workShow(SECOND, [['implement', 'running', [['running', 'claude-code/1']]]]) }],
]
/** Tasks in the order of today; each column has its own order, with equal and empty values. */
const unsorted = () => made((answer) => {
  answer.todo.items = [{ project: 'shop', list: listed([
    item('Cut', { when: 'before-12-30', state: 'in progress', because: `${RUNNING} runs` }),
    item('Ask', { when: 'before-02-01', state: 'waiting', because: 'zeal' }),
    item('', { id: 'untitled', when: 'later', state: 'to do', because: 'Bees' }),
    item('Dig', { when: '', state: 'done', because: '' }),
    item('Bake', { when: 'now', state: 'in progress', because: `${SECOND} runs` }),
    item('Eat', { when: 'after-02-01', state: 'unknown', because: 'gh is not signed in' }),
  ]) }]
}, { shown: RUNS })

test('the heading of each column sorts the table by it and turns it round, with empty cells last both ways', async () => {
  const at = await page(unsorted())
  at.press({ mode: 'table' })
  const today = titles(at('#tasks'))
  assert.deepEqual(today, ['Ask', 'Cut', 'Bake', '', 'Dig', 'Eat'])
  assert.doesNotMatch(at('#tasks'), /aria-sort/)
  const sorted = (column: string) => {
    at.press({ sort: column })
    const html = at('#tasks')
    const said = [...html.matchAll(/<th( aria-sort="(\w+)")?><button data-sort="(\w+)">(\w+)<\/button>/g)]
    assert.deepEqual(said.map(([, , , key]) => key), ['task', 'status', 'why', 'worker', 'due'])
    assert.deepEqual(said.flatMap(([, , way, key]) => (way ? [[key, way]] : [])).map(([key]) => key), [column])
    return [said.find(([, , way]) => way)![2], titles(html)]
  }
  assert.deepEqual(sorted('task'), ['ascending', ['Ask', 'Bake', 'Cut', 'Dig', 'Eat', '']])
  assert.deepEqual(sorted('task'), ['descending', ['Eat', 'Dig', 'Cut', 'Bake', 'Ask', '']])
  assert.deepEqual(sorted('task'), ['ascending', ['Ask', 'Bake', 'Cut', 'Dig', 'Eat', '']])
  // The order of the columns of the board, not of their letters; Cut and Bake keep their order both ways.
  assert.deepEqual(sorted('status'), ['ascending', ['Ask', 'Cut', 'Bake', '', 'Dig', 'Eat']])
  assert.deepEqual(sorted('status'), ['descending', ['Eat', 'Dig', '', 'Cut', 'Bake', 'Ask']])
  // By what is shown: a Work is "a Work", so Cut and Bake are equal.
  assert.deepEqual(sorted('why'), ['ascending', ['Cut', 'Bake', '', 'Eat', 'Ask', 'Dig']])
  assert.deepEqual(sorted('why'), ['descending', ['Ask', 'Eat', '', 'Cut', 'Bake', 'Dig']])
  assert.deepEqual(sorted('worker'), ['ascending', ['Bake', 'Cut', 'Ask', '', 'Dig', 'Eat']])
  assert.deepEqual(sorted('worker'), ['descending', ['Cut', 'Bake', 'Ask', '', 'Dig', 'Eat']])
  // Now, then by the date, then other words. Read on 15 January, 30 December is the one just past.
  assert.deepEqual(sorted('due'), ['ascending', ['Bake', 'Cut', 'Ask', 'Eat', '', 'Dig']])
  assert.deepEqual(sorted('due'), ['descending', ['', 'Eat', 'Ask', 'Cut', 'Bake', 'Dig']])
})

test('the Worker filter lists and the Worker column sorts by the labels', async () => {
  const at = await page(made((answer) => {
    answer.todo.items[0].list.items = [item('Cut', { state: 'in progress', because: `${RUNNING} runs` }), item('Bake', { state: 'in progress', because: `${SECOND} runs` })]
  }, { shown: RUNS, ...names({ 'codex/1': { label: 'Amy' }, 'claude-code/1': { label: 'Zed' } }) }))
  at.press({ mode: 'table' })
  assert.match(at('#tasks'), /<option value="">All Workers<\/option><option value="codex\/1">Amy<\/option><option value="claude-code\/1">Zed</)
  at.press({ sort: 'worker' })
  assert.deepEqual(titles(at('#tasks')), ['Cut', 'Bake'])
})

test('the sort control of a phone sorts the table as the headings do', async () => {
  const at = await page(unsorted())
  assert.doesNotMatch(at('#tasks'), /id="sort"/)
  at.press({ mode: 'table' })
  assert.match(at('#tasks'), /<label class="sorter">Sort <select id="sort">/)
  at.emit('change', { id: 'sort', value: 'task-' })
  assert.deepEqual(titles(at('#tasks')), ['Eat', 'Dig', 'Cut', 'Bake', 'Ask', ''])
  assert.match(at('#tasks'), /<option value="task-" selected>Task, reversed</)
  assert.match(at('#tasks'), /<th aria-sort="descending"><button data-sort="task">/)
  at.emit('change', { id: 'sort', value: '' })
  assert.deepEqual(titles(at('#tasks')), ['Ask', 'Cut', 'Bake', '', 'Dig', 'Eat'])
  // A keyboard stays where it was when the page is drawn again.
  for (const dataset of [{ sort: 'why' }, { clear: '1' }]) {
    const [[key, value]] = Object.entries(dataset) as [[string, string]]
    assert.deepEqual(await at.refresh({ tagName: 'BUTTON', dataset, classList: { contains: () => false } }), [`[data-${key}="${value}"]`])
  }
  // Only a phone shows it, where the headings are not there to press or to reach by keyboard.
  const html = readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8')
  const [wide, narrow] = html.split('@media(max-width:820px)')
  assert.match(wide!, /\.sorter\{display:none\}/)
  assert.match(narrow!, /\.sorter\{display:block\}/)
  assert.match(narrow!, /\.stack thead\{display:none\}/)
  // A long label in a filter does not widen the page.
  assert.match(wide!, /\.bar select\{max-width:100%\}/)
})

const filtered = () => made((answer) => {
  answer.todo.items = [{ project: 'shop', list: listed([
    item('Cut', { state: 'in progress', because: `${RUNNING} runs` }),
    item('Bake', { state: 'in progress', when: 'later', because: `${SECOND} runs` }),
    item('Ask', { state: 'waiting', because: 'a word' }),
    item('Dig', { when: 'later' }),
  ]) }, { project: 'library', list: listed([item('Sort')]) }]
}, { shown: RUNS })

test('the filters for status, Worker and due work alone and together on the table and the board, are counted and cleared, and stay after a read', async () => {
  const shown = filtered()
  const at = await page(shown)
  const set = (id: string, value: string) => at.emit('change', { id, value })
  const options = (id: string) => [...new RegExp(`<select id="${id}"[^>]*>([\\s\\S]*?)</select>`).exec(at('#tasks'))![1]!.matchAll(/<option[^>]*>([^<]*)/g)].map(([, name]) => name)
  assert.deepEqual(options('status'), ['All statuses', 'Waiting', 'In progress', 'To do'])
  assert.deepEqual(options('worker'), ['All Workers', 'claude-code/1', 'codex/1', 'Nobody'])
  assert.deepEqual(options('when'), ['Any time', 'Now', 'Later'])
  for (const mode of ['board', 'table']) {
    at.press({ mode })
    const see = (count: number, ...names: string[]) => {
      assert.deepEqual(titles(at('#tasks')).sort(), names.sort(), mode)
      assert.match(text(at('#tasks')), new RegExp(count === 5 ? '5 tasks' : `${count} of 5 tasks shown`), mode)
    }
    see(5, 'Ask', 'Bake', 'Cut', 'Dig', 'Sort')
    set('status', 'progress')
    see(2, 'Bake', 'Cut')
    set('status', '')
    set('worker', 'codex/1')
    see(1, 'Cut')
    set('worker', '-')
    see(3, 'Ask', 'Dig', 'Sort')
    set('when', 'later')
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
    set('project', 'library')
    set('when', '')
    see(1, 'Sort')
    // A Project page clears what it shows, not the Project filter of Tasks.
    at('#project-shop')
    at.press({ clear: '1' })
    assert.deepEqual(titles(at('#tasks')), ['Sort'])
    at.press({ clear: '1' })
    see(5, 'Ask', 'Bake', 'Cut', 'Dig', 'Sort')
  }
})

test('a status or Worker filter whose value is gone at a read falls back to all', async () => {
  const shown = filtered()
  const at = await page(shown)
  at('#tasks')
  at.emit('change', { id: 'status', value: 'waiting' })
  at.emit('change', { id: 'worker', value: '-' })
  assert.deepEqual(titles(at('#tasks')), ['Ask'])
  Object.assign(shown, made((answer) => { answer.todo.items[0].list.items = [item('Cut', { state: 'in progress', because: `${RUNNING} runs` })] }, { shown: RUNS }))
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(titles(at('#tasks')), ['Cut'])
  assert.match(text(at('#tasks')), / 1 task /)
  assert.doesNotMatch(at('#tasks'), /data-clear/)
})

test('a filtered list and an empty one still say how many tasks status left out', async () => {
  const at = await page(made((answer) => {
    answer.todo.items = [{ project: 'shop', list: listed([item('Cut'), item('Ask', { state: 'waiting', when: 'later' })], 4) }]
  }))
  at.emit('change', { id: 'status', value: 'waiting' })
  assert.match(text(at('#tasks')), /1 of 2 tasks shown .*4 more tasks not shown\./)
  at.emit('change', { id: 'when', value: 'now' })
  assert.match(text(at('#tasks')), /0 of 2 tasks shown .*No task here\. 4 more tasks not shown\./)
})

test('a reason written by hand is marked, one from Works or pull requests is not, and an unknown state says it could not be checked', async () => {
  const at = await page(made((answer) => {
    answer.todo.items[0].list.items = [
      item('Ask', { state: 'waiting', because: 'a word from the operator' }),
      item('Old', { state: 'done', because: 'done on 2026-01-02, says the list; its last Work failed' }),
      item('Merged', { state: 'done', because: '#12 is merged, the last on 2026-01-02' }),
      item('Lost', { state: 'unknown', because: 'gh is not signed in' }),
    ]
  }))
  for (const mode of ['board', 'table']) {
    at.press({ mode })
    const row = (title: string) => text(at('#tasks').split(/(?=<tr><td>|<div class="card">)/).find((part) => part.includes(`>${title}<`))!.split(/<\/tr>|<\/div>|<\/section>/)[0]!)
    assert.match(row('Ask'), /a word from the operator Written by hand/, mode)
    assert.match(row('Old'), /its last Work failed Written by hand/, mode)
    assert.match(row('Lost'), /Could not be checked: gh is not signed in/, mode)
    for (const title of ['Merged', 'Lost']) assert.doesNotMatch(row(title), /Written by hand/, mode)
    for (const title of ['Ask', 'Old', 'Merged']) assert.doesNotMatch(row(title), /Could not be checked/, mode)
  }
})

test('each usage meter of an Account with a ceiling under 100 has its mark there and says it', async () => {
  const windows = { five_hour: { percentUsed: 9 }, seven_day: { percentUsed: 38 } }
  const at = await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, { workers: { result: { workers: [
    ...[['codex/1', 50], ['codex/2', undefined], ['codex/3', 100]].map(([ref, quotaCeilingPercent]) => ({ ref, runtime: 'codex', capabilities: [], state: 'headroom', quota: { observedAt: AT, windows }, quotaCeilingPercent })),
  ] } as any } }))
  const [half, none, whole] = at('#accounts').split('<section class="box ac">').slice(1) as [string, string, string]
  assert.equal(half.split('<b data-c="50"></b>').length, 3)
  assert.equal(text(half).split('System stops at 50%').length, 3)
  for (const html of [none, whole]) assert.doesNotMatch(html, /data-c|System stops/)
  assert.deepEqual(at.placed('b[data-c]'), [{ left: '50%' }, { left: '50%' }])
})

test('the free resets of a reading replace those of the names file, none left included, and those not named are counted', async () => {
  const soon = '2026-01-16T09:00:00.000Z'
  const account = (ref: string, resets?: object) => ({ ref, runtime: 'codex', capabilities: [], state: 'headroom', quota: { observedAt: AT, windows: {}, resets } })
  const file = { resets: [{ name: 'Of the file', until: soon }] }
  const at = await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, {
    workers: { result: { workers: [
      account('codex/1', { available: 5, known: [{ name: 'Weekly reset', until: soon }, { name: 'Kept' }, { name: 'Past', until: AT }] }),
      account('codex/2', { available: 0, known: [] }),
      account('codex/3'),
    ] } as any },
    ...names({ 'codex/1': file, 'codex/2': file, 'codex/3': file }),
  }))
  const [some, none, without] = at('#accounts').split('<section class="box ac">').slice(1).map(text) as [string, string, string]
  assert.match(some, /Limit resets Weekly reset expires 09:00, 16 Jan 1 available Kept does not expire 1 available Limit reset expiry not known 2 available$/)
  assert.doesNotMatch(none, /Limit reset|Of the file/)
  assert.match(without, /Limit resets Of the file expires 09:00, 16 Jan 1 available/)
  assert.deepEqual([...at().matchAll(/<a id="reset-[^>]*>([^<]*)</g)].map(([, line]) => line), ['codex/1: Weekly reset expires 09:00, 16 Jan', 'codex/3: Of the file expires 09:00, 16 Jan'])
})

test('the table breaks a word only under Task and Why; a Status, a word of a Worker and a Due stay whole', async () => {
  const at = await page(made((answer) => {
    answer.todo.items[0].list.items = [item('Cut', { state: 'in progress', because: `${RUNNING} runs` })]
  }, { shown: RUNS, ...names({ 'codex/1': { label: 'Night-shift <two>' } }) }))
  at.press({ mode: 'table' })
  // Each word of a Worker is apart, so a label breaks between words and a ref or a word with "-" or "/" never.
  assert.match(at('#tasks'), /<span class="tag"><span class="word">Night-shift<\/span> <span class="word">&#60;two&#62;<\/span><\/span>/)
  const [wide, narrow] = readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8').split('@media(max-width:820px)') as [string, string]
  // A cell that may break anywhere gives its column less than its longest word.
  assert.doesNotMatch(/[}]th,td\{[^}]*\}/.exec(wide)![0], /overflow-wrap|word-break/)
  assert.match(wide, /\.stack td:nth-child\(1\),\.stack td:nth-child\(3\)\{overflow-wrap:anywhere\}/)
  assert.match(wide, /th,\.stack td:nth-child\(2\)\{white-space:nowrap\}/)
  // A word of a Worker takes its whole width, up to one that would push the table off the page.
  assert.match(wide, /\.stack \.word\{display:inline-block;width:max-content;max-width:24em;overflow-wrap:break-word\}/)
  assert.match(wide, /\.stack td:last-child\{white-space:nowrap\}/)
  // Where the table is narrowest, a long word of a label wraps sooner, so that it does not cut Due off.
  assert.match(wide, /@media\(min-width:821px\) and \(max-width:960px\)\{\.stack \.word\{max-width:12em\}\}/)
  // A phone has no columns: there a word longer than the screen still breaks, and nothing scrolls sideways.
  assert.match(narrow, /\.stack \.word\{width:auto;overflow-wrap:anywhere\}/)
})

test('Clear filters is there only while a filter is on, and after a press the focus is on a filter', async () => {
  const at = await page(filtered())
  const bar = (hash: string) => [/data-clear/.test(at(hash)), /\d+(?: of \d+)? tasks?(?: shown)?/.exec(text(at(hash)))![0]]
  assert.deepEqual(bar('#tasks'), [false, '5 tasks'])
  assert.deepEqual(bar('#project-shop'), [false, '4 tasks'])
  for (const [id, value, count] of [['status', 'progress', 2], ['worker', '-', 3], ['when', 'later', 2], ['project', 'library', 1]] as const) {
    at.emit('change', { id, value })
    assert.deepEqual(bar('#tasks'), [true, `${count} of 5 tasks shown`], id)
    // The Project filter is of Tasks alone.
    assert.equal(bar('#project-shop')[0], id !== 'project', id)
    at('#tasks')
    const focused: string[] = []
    at.byId('view').querySelector = (selector: string) => (selector === 'h1' ? null : { focus: () => focused.push(selector) })
    at.press({ clear: '1' })
    assert.deepEqual(focused, ['.bar select'], id)
    assert.deepEqual(bar('#tasks'), [false, '5 tasks'], id)
  }
})

/** The view with one list of the Project "shop", as `todo.list` gives it. */
const lists = (items: object[], more: object = {}, change?: (answer: any) => void) => made((answer) => {
  answer.todo.items = [{ project: 'shop', list: listed([]) }]
  change?.(answer)
}, { lists: [['shop', { result: { project: 'shop', doneEarlier: 0, items: items.map((one) => ({ works: [], pulls: [], ...one })) } as any }]], ...more })
const ref = (n: number) => `w-${String(n).padStart(16, '0')}`
/** The address a title of the page links to. */
const linkOf = (html: string, title: string) => new RegExp(`href="(#[^"]*\\?task=[^"]*)">${title}<`).exec(html)![1]!

/** A Work as the route answers it, from a `work.show` of these steps. */
const shownWork = (n: number, steps: Parameters<typeof workShow>[1], change: (work: any) => void = () => {}, title = `Title ${n}`) => {
  const work: any = workShow(ref(n), steps)
  Object.assign(work, { status: 'succeeded', updatedAt: '2026-01-15T09:05:00.000Z' })
  change(work)
  return detail(work, title)
}

test('the board shows at most 30 cards of a column at first, the table every task, and what stays out is said', async () => {
  const many = Array.from({ length: 300 }, (_, n) => item(`t${n}`))
  const at = await page(lists(many, {}, (answer) => { answer.todo.items[0].list.doneEarlier = 9 }))
  at.byId('view')
  assert.equal(titles(at('#tasks')).length, 30)
  assert.match(text(at('#tasks')), /To do 300 .*Show 270 more/)
  at.press({ more: 'todo' })
  assert.equal(titles(at('#tasks')).length, 300)
  at.press({ mode: 'table' })
  assert.equal(titles(at('#tasks')).length, 300)
  const done = await page(made((answer) => { answer.todo.items = [{ project: 'shop', list: { ...listed([item('a')]), doneEarlier: 4 } }] }))
  for (const hash of ['#tasks', '#project-shop']) assert.match(text(done(hash)), /4 tasks done over 7 days ago are not shown\./, hash)
})

test('a press on a task in the board and in the table opens its dialog with state, reason and pull requests, also with HTML in a title and with no Work', async () => {
  const at = await page(lists([item('a', { title: '<img src=x> Sell', state: 'waiting', because: 'a word from night@example.com', byHand: 'waiting', pulls: [{ repository: 'example/shop', number: 41, state: 'open' }, { repository: 'example/shop', number: 7, state: 'merged' }, { number: 9, unknown: 'no destination' }] })]))
  for (const mode of ['board', 'table']) {
    at('#tasks')
    at.press({ mode })
    const link = linkOf(at('#tasks'), '&#60;img src=x&#62; Sell')
    at.go(link)
    assert.equal(at.dialog().open, true, mode)
    const html = at.dialog().innerHTML
    assert.ok(!html.includes('<img'), html)
    assert.match(text(html), /^<img src=x> Sell shop, a Waiting: a word from night@example\.com Written by hand Pull requests PR 41 open PR 7 merged PR 9 state not known: no destination Works No Work yet\. Close$/)
    assert.match(html, /<a href="https:\/\/example\.com\/shop\/pull\/41">PR 41<\/a>.*<a href="https:\/\/github\.com\/example\/shop\/pull\/7">PR 7<\/a>/)
    at.dialog().close()
    assert.equal(at.dialog().open, false)
  }
  assert.deepEqual(at.asked, [])
  at.press({ hide: '1' })
  at.go(linkOf(at('#tasks'), '&#60;img src=x&#62; Sell'))
  assert.match(text(at.dialog().innerHTML), /a word from hidden/)
  // Without the whole list there is no saying which Works it has.
  const older = await page(made((answer) => { answer.todo.items = [{ project: 'shop', list: listed([item('a', { because: '#41 is open' })]) }] }))
  older.go(linkOf(older('#tasks'), 'a'))
  assert.match(text(older.dialog().innerHTML), /Pull requests PR 41 Works The Works are not known: the Host gave no whole list of this Project\./)
})

test('a Work folds out its steps with Worker, duration, outcome, criteria, Check verdict and what it published', async () => {
  const change = shownWork(1, [['implement', 'succeeded', [['succeeded', 'codex/1']]], ['check', 'succeeded', [['succeeded', 'host']]]], (work) => {
    Object.assign(work.steps[0].attempts[0], { model: 'gpt-x', usage: { durationMs: 240_000, inputTokens: 1200, outputTokens: 30 }, report: { status: 'done', reason: '', criteria: [{ id: 'first', status: 'met', evidence: '<b>proof</b>' }, { id: 'second', status: 'unmet', evidence: 'none' }, { id: 'third', status: 'blocked', evidence: 'no network' }, { id: 'fourth', status: 'check', evidence: 'ran it alone' }] } })
    work.check = { verdict: 'pass', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 0, timedOut: false, durationMs: 90_000 }
    work.publication = { attempts: [{ at: AT, outcome: 'opened', number: 41, url: 'https://example.com/shop/pull/41' }], number: 41, url: 'https://example.com/shop/pull/41' }
  })
  const review = shownWork(2, [['review', 'succeeded', [['succeeded', 'claude-code/1']]]], (work) => {
    work.workflow = { id: 'review', version: 1 }
    work.publication = { attempts: [{ at: AT, outcome: 'opened', comment: 'https://example.com/c/1' }], comment: 'https://example.com/c/1' }
  })
  const research = shownWork(3, [['reports-1.report', 'succeeded', [['succeeded', 'codex/1']]], ['synthesis', 'succeeded', []]], (work) => { work.workflow = { id: 'research', version: 1 } })
  const failed = shownWork(4, [['implement', 'failed', [['failed', 'codex/1']]]], (work) => { Object.assign(work, { status: 'failed', reason: 'a criterion was not met' }); work.steps[0].attempts[0].reason = 'gave up, ask night@example.com' })
  const running = shownWork(5, [['implement', 'running', [['running', 'codex/1']]], ['check', 'pending', []]], (work) => { Object.assign(work, { status: 'running', waiting: 'a free Slot' }) })
  const works = [change, review, research, failed, running]
  // Newest first, as the list gives them.
  const made = [review, running, research, failed, change].map((one) => ({ id: one.id, workflow: one.workflow, status: one.status, title: one.title, at: one.admittedAt, ...(one === review ? { reviews: change.id } : {}), ...(one === failed ? { repairs: change.id } : {}) }))
  const view = lists([item('a', { works: made.map(({ title: _, at: __, ...one }) => one) })], { works: { result: { works: works.map((one) => ({ id: one.id, status: one.status, title: one.title, admittedAt: one.admittedAt })) } }, ...names({ 'codex/1': { label: 'Night' } }) })
  const at = await page(view, { item: async () => ({ status: 200, body: { works } }) })
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  assert.deepEqual(at.asked, ['project=shop&item=a&from=0'])
  const html = at.dialog().innerHTML
  const rows = new Map(html.split(/(?=<details class="work)/).slice(1).map((row) => [/data-note="work (w-\d+)"/.exec(row)![1]!, row]))
  const see = (n: number) => text(rows.get(ref(n))!.replace(/<\/details>(?![\s\S]*<\/details>)[\s\S]*/, ''))
  // The review and the repair stand under their change.
  assert.deepEqual([...rows.keys()], [ref(1), ref(2), ref(4), ref(5), ref(3)])
  assert.deepEqual([...rows.values()].map((row) => row.startsWith('<details class="work under"')), [false, true, true, false, false])
  assert.match(see(1), /Change development PR 41 Title 1 Succeeded, began 09:00, took 5 min w-0000000000000001 Writing the change : succeeded Night, gpt-x, 4 min, 1,200 tokens in, 30 out, succeeded Met first Evidence <b>proof<\/b> Unmet second Evidence none Blocked third Evidence no network Left to the Check fourth Evidence ran it alone Running the Check : succeeded host, succeeded Check passed in 2 min Published: PR 41/)
  assert.ok(!html.includes('<b>proof'))
  assert.match(see(2), /Review Title 2 Succeeded.*Review : succeeded claude-code\/1, succeeded Published: comment/)
  assert.match(see(3), /Research Title 3 .*Report, lane 1 : succeeded Night, succeeded Synthesis : succeeded/)
  assert.match(see(4), /Repair development Title 4 Failed.*a criterion was not met.*Writing the change : failed Night, failed gave up/)
  assert.match(see(5), /Change development Title 5 Running, began 09:00 w-0000000000000005 Waiting for a free Slot Writing the change : running Night, running Running the Check : not begun/)
  assert.doesNotMatch(see(5), /took|Check passed/)
  const hidden = await page(view, { storage: new Map([['hide-emails', '1']]), item: async () => ({ status: 200, body: { works } }) })
  hidden.go(linkOf(hidden('#tasks'), 'a'))
  await hidden.settle()
  assert.match(text(hidden.dialog().innerHTML), /gave up, ask hidden/)
  assert.doesNotMatch(hidden.dialog().innerHTML, /night@example/)
  // A fold stays open over a repaint.
  at.emit('toggle', { dataset: { note: `work ${ref(1)}` }, open: true })
  at.press({ now: '1' })
  await at.settle()
  assert.match(at.dialog().innerHTML, new RegExp(`data-note="work ${ref(1)}" open>`))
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
  assert.match(text(at.dialog().innerHTML), /Its steps could not be read: gone\..*Show older Works \(35 more\)/)
  fail = true
  at.press({ older: '1' })
  held.shift()!()
  await at.settle()
  assert.equal(rows(), 20)
  assert.match(text(at.dialog().innerHTML), /The Works could not be read: the read took over 60 s\./)
  assert.match(text(at.dialog().innerHTML), /^a shop, a To do: .*Its steps could not be read: gone/)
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

test('the address names the open task: it opens again after a reload, and going back or Close leaves it', async () => {
  const view = lists([item('a b', { title: 'Sell' })])
  const at = await page(view)
  at.go('#project-shop')
  const link = linkOf(at.byId('view').innerHTML, 'Sell')
  assert.equal(link, '#project-shop?task=shop/a%20b')
  at.byId('view').innerHTML = 'as it was'
  at.go(link)
  assert.equal(at.dialog().open, true)
  at.history.back()
  assert.deepEqual([at.dialog().open, at.location.hash], [false, '#project-shop'])
  // Opening and closing a dialog leaves the page under it as it was.
  assert.equal(at.byId('view').innerHTML, 'as it was')
  at.go(link)
  at.dialog().close()
  assert.deepEqual([at.dialog().open, at.location.hash], [false, '#project-shop'])
  const again = await page(view, { hash: link })
  assert.equal(again.dialog().open, true)
  assert.match(text(again.dialog().innerHTML), /^Sell shop, a b/)
  again.dialog().close()
  assert.equal(again.location.hash, '#project-shop')
  // Close after a link went back to the entry before it, and added none.
  at.history.back()
  assert.equal(at.location.hash, '')
  const gone = await page(view, { hash: '#tasks?task=shop/none' })
  assert.match(text(gone.dialog().innerHTML), /This task is not in the list\./)
})

test('a filter that fell back to all because its value was gone does not switch itself on again', async () => {
  const shown = filtered()
  const at = await page(shown)
  at('#tasks')
  at.emit('change', { id: 'status', value: 'waiting' })
  const without = made((answer) => { answer.todo.items[0].list.items = [item('Cut')] }, { shown: RUNS })
  for (const next of [without, filtered()]) {
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
  }
  assert.equal(titles(at('#tasks')).length, 5)
})

test('a sorted table has a way back to the usual order, and due dates sort across the turn of a year', async () => {
  const at = await page(made((answer) => { answer.todo.items[0].list.items = [item('Jan', { when: 'before-01-15' }), item('Dec', { when: 'before-12-30' }), item('Now')] }))
  at.press({ mode: 'table' })
  assert.doesNotMatch(at('#tasks'), /data-usual/)
  // The page reads at 15 January: 30 December is the one just past, not the one a year ahead.
  at.press({ sort: 'due' })
  assert.deepEqual(titles(at('#tasks')), ['Now', 'Dec', 'Jan'])
  assert.match(at('#tasks'), /<button class="usual" data-usual="1">Usual order<\/button>/)
  at.press({ usual: '1' })
  assert.deepEqual(titles(at('#tasks')), ['Jan', 'Dec', 'Now'])
  assert.doesNotMatch(at('#tasks'), /aria-sort|data-usual/)
})

test('Nobody is a task without a Worker, not one whose Worker is not known', async () => {
  const at = await page(lists([item('unread', { works: [{ id: RUNNING, workflow: 'development', status: 'running' }] }), item('free')]))
  at('#tasks')
  at.emit('change', { id: 'worker', value: '-' })
  assert.deepEqual(titles(at('#tasks')), ['free'])
})

test('the mark of the ceiling stays on a meter after a label is saved', async () => {
  const windows = { five_hour: { percentUsed: 9 } }
  const view = made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, { workers: { result: { workers: [{ ref: 'codex/1', runtime: 'codex', capabilities: [], state: 'headroom', quota: { observedAt: AT, windows }, quotaCeilingPercent: 50 }] } as any } })
  const shown: any = { ...view, write: 'made-up' }
  const at = await page(shown, { label: async () => (shown.labels = { 'codex/1': 'Day' }, { status: 200, body: { label: 'Day' } }) })
  at('#accounts')
  at.press({ acc: 'codex/1' })
  Object.assign(at.byId('label'), { value: 'Day' })
  at.press({ save: 'codex/1' })
  await at.settle()
  assert.match(at.byId('view').innerHTML, /Day[\s\S]*<b data-c="50"><\/b>/)
  assert.deepEqual(at.placed('b[data-c]'), [{ left: '50%' }])
})

test('a reason says its Works in words where the Host says them', async () => {
  const [a, b, c, d, e_] = [1, 2, 3, 4, 5].map(ref)
  const own = (number: number) => ({ repository: 'example/shop', number, state: 'merged' })
  const at = await page(lists([
    item('one', { state: 'in progress', because: `its last Work ${a} failed; ${b} runs; example/other#278 is open`, pulls: [own(278), own(279)] }),
    item('done', { state: 'done', because: `#1 is merged, the last on 2026-01-02; the Host holds no Work ${b}` }),
    item('listed', { state: 'done', because: `done on 2026-01-03, says the list; the Host holds no Work ${b}, ${c}` }),
    item('two', { state: 'in progress', because: `${a}, ${b} run; the Host holds no Work ${c}` }),
    item('many', { state: 'in progress', because: `${a}, ${b}, ${c} and 2 more run; the Host holds no Work ${d}, ${e_}` }),
  ]))
  const all = text(at('#tasks'))
  assert.match(all, /its last Work failed; 1 Work runs; example\/other#278 is open/)
  // Words of the list are not the Host's: an ID in them is "a Work".
  const words = await page(lists([item('words', { state: 'waiting', because: `its last Work ${a} failed; ask who saw the last Work ${b}; ${c}, ${d} and 2 more run late; ${c}, ${d} run` })]))
  assert.match(text(words('#tasks')), /its last Work failed; ask who saw the last Work a Work; a Work, a Work and 2 more run late; a Work, a Work run/)
  assert.match(all, /the last on 2026-01-02; the Host no longer holds a Work it names/)
  assert.match(all, /done on 2026-01-03, says the list; the Host no longer holds 2 Works it names/)
  assert.match(all, /2 Works run; the Host no longer holds a Work it names/)
  assert.match(all, /5 Works run; the Host no longer holds 2 Works it names/)
  assert.doesNotMatch(all, /Work a Work|a Work, a|a Work run/)
  // Each form of the Host is a whole part: with words after it, the ID is of the list.
  for (const [because, says] of [
    [`its last Work ${a} failed late`, /its last Work a Work failed late/],
    [`the result of its last Work ${a} was not published yet`, /the result of its last Work a Work was not published yet/],
    [`its last Work ${a} failed… or not`, /its last Work a Work failed… or not/],
    [`${c} runs late`, /a Work runs late/],
    [`${c}, ${d} run… by hand`, /a Work, a Work run… by hand/],
    // A list of missing Works that `status` cut inside.
    [`the Host holds no Work ${a}, ${b}, w-00…`, /the Host no longer holds Works it names/],
    [`the Host holds no Work w-0…`, /the Host no longer holds Works it names/],
    [`the Host holds no Work ${a}, ${b} and 1…`, /the Host no longer holds Works it names/],
  ] as const) assert.match(text((await page(lists([item('x', { because })])))('#tasks')), says, because)
})

test('a task whose Works the Host no longer holds says so, not that it has none yet', async () => {
  const at = await page(lists([item('gone', { because: `the Host holds no Work ${ref(9)}` }), item('new')]))
  for (const [title, says] of [['gone', /Works The Host no longer holds the Works this task names\./], ['new', /Works No Work yet\./]] as const) {
    at.go(linkOf(at('#tasks'), title))
    assert.match(text(at.dialog().innerHTML), says, title)
    at.dialog().close()
  }
})

test('a dialog names the pull request of each Work, puts a review and a repair under their change where that is shown, and shows the ID of a Workflow only where it adds', async () => {
  const pr = (n: number, number: number, workflow: string) => shownWork(n, [], (work) => {
    work.workflow = { id: workflow, version: 1 }
    work.publication = { attempts: [], number }
  })
  const works = [pr(1, 290, 'development'), pr(2, 290, 'review'), pr(3, 290, 'development'), pr(4, 278, 'review'), pr(5, 278, 'development'), shownWork(6, [], (work) => { work.workflow = { id: 'research', version: 1 } })]
  const rows = [
    { id: ref(2), workflow: 'review', reviews: ref(1) }, { id: ref(3), workflow: 'development', repairs: ref(1) }, { id: ref(1), workflow: 'development' },
    { id: ref(4), workflow: 'review', reviews: ref(8) }, { id: ref(5), workflow: 'development', repairs: ref(8) }, { id: ref(6), workflow: 'research' },
  ].map((one) => ({ status: 'succeeded', ...one }))
  const at = await page(lists([item('a', { works: rows })]), { item: async () => ({ status: 200, body: { works } }) })
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  const shown = at.dialog().innerHTML.split(/(?=<details class="work)/).slice(1)
  assert.deepEqual(shown.map((row) => text(/<summary>([\s\S]*?)<\/summary>/.exec(row)![1]!).replace(/ Title \d.*?, began \d\d:\d\d, took \d+ min/, '')), [
    'Change development PR 290', 'Review PR 290', 'Repair development PR 290', 'Review PR 278', 'Repair development PR 278', 'Research',
  ])
  assert.deepEqual(shown.map((row) => row.startsWith('<details class="work under"')), [false, true, true, false, false, false])
})

test('Health lists a result that was not published and a Schedule that cannot run, and the list marks such a Schedule', async () => {
  const at = await page(made(undefined, { host: { result: { ...hostStatus(), schedules: [{ name: 'held', reason: '<b>no calendar</b>' }, { name: 'fine', nextAt: AT }] } } }))
  assert.ok(looks(at('#health')).includes('1 result not published #failed'))
  assert.ok(looks(at('#health')).includes('1 Schedule reports a problem #research'))
  const research = at('#research')
  const row = (name: string) => research.split('<button class="acc"').find((part) => part.includes(`data-sch="${name}"`))!
  assert.match(row('held'), /<span class="bad">&#60;b&#62;no calendar&#60;\/b&#62;<\/span>/)
  assert.doesNotMatch(row('fine'), /class="bad"/)
  const none = await page(made((answer) => { answer.ended.schedules.notPublished = 0 }, { host: { result: { ...hostStatus(), schedules: [] } } }))
  assert.doesNotMatch(looks(none('#health')).join(), /not published|reports? a problem/)
})

/** The first line of a page: what stands under its heading. */
const how = (html: string) => text(/<\/h1>(?:<p>([\s\S]*?)<\/p>|<ul class="sum d"><li>([\s\S]*?)<\/li>)/.exec(html)!.slice(1).join(''))
/** The lines of Health on what needs a look, each with where it leads. */
const looks = (html: string) => [...(/<ul class="sum" id="looks">([\s\S]*?)<\/ul>/.exec(html)?.[1] ?? '').matchAll(/<li><a ([^>]*)>([\s\S]*?)<\/a><\/li>/g)].map(([, tag, line]) => `${text(line!)} #${/data-to="(\w+)"/.exec(tag!)?.[1] ?? /href="#(\w+)"/.exec(tag!)![1]}`)

test('Home and Health say first that System is well, how many things need a look, or that it is not known, and Health names each', async () => {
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
    const at = await page({ ...made((answer) => { well(answer); change(answer) }, { ...calm, ...more }), ...view })
    return { home: at(), health: at('#health'), at }
  }
  // Home names the first part that was not read, and Health how many: it names each below.
  const both = ({ home, health }: { home: string; health: string }, says: string, parts = 1) => assert.deepEqual([how(home), how(health)], [says, says.replace(/Not read: .*/, `Not read: ${parts} part${parts === 1 ? '' : 's'}.`)])

  const fine = await of()
  both(fine, 'System is well.')
  assert.deepEqual(looks(fine.health), [])
  assert.match(text(fine.health), /^Health System is well\. Since 09:00, 14 Jan: 1 succeeded, 0 failed, 0 not published\. Host/)

  const stalled = [{ project: 'shop', list: listed([item('a', { state: 'in progress', because: 'nothing further is linked' }), item('b', { state: 'in progress', because: 'nothing further is linked' })]) }]
  const three = (answer: any) => {
    answer.todo.items = stalled
    answer.ended.submitted = { succeeded: 1, failed: 0, notPublished: 1 }
    answer.host.sandbox = { codex: 'off' }
  }
  const some = await of(three)
  both(some, '3 things need a look.')
  assert.deepEqual(looks(some.health), ['The Host reports 1 problem #host', '2 tasks stalled: started, but nobody is on them #tasks', '1 result not published #failed'])
  // One line on Home, which leads to Health; and the counts after what they are about.
  assert.equal(some.home.match(/<ul class="sum d">([\s\S]*?)<\/ul>/)![1]!.split('<li>').length, 2)
  assert.match(some.home, /<li><a [^>]*href="#health">3 things need a look\.<\/a><\/li>/)
  assert.ok(some.health.indexOf('id="looks"') < some.health.indexOf('succeeded,'))
  for (const to of ['host', 'failed']) assert.ok(some.health.includes(`<section id="${to}" tabindex="-1">`), to)
  both(await of((answer) => { answer.todo.items = [{ project: 'shop', list: listed([stalled[0]!.list.items[0]!]) }] }), '1 thing needs a look.')

  // What a later success settled needs no look, failed or not published.
  const settled = [[3, 8], [2, 5]].map(([n, hour]) => ({ id: WORK(n!), status: 'succeeded' as const, title: 'Sent', workflow: 'development', project: 'shop', admittedAt: `2026-01-15T0${hour}:00:00.000Z` }))
  both(await of((answer) => { answer.ended.submitted.notPublished = 1; answer.ended.latest.items = [latestOf(2, 'Sent', 'not-published')] }, { works: { result: { works: settled } } }), 'System is well.')

  // A Host that is not ready has a line of its own, first.
  const down = await of((answer) => { three(answer); answer.host.ready = false })
  assert.match(text(down.home), /^Nothing waits for you The Host is not ready\. 3 more things need a look\. Quota/)
  assert.equal(how(down.health), 'The Host is not ready. 3 more things need a look.')
  assert.equal(looks(down.health)[0], 'The Host is not ready #host')
  both(await of((answer) => { answer.host.ready = false }), 'The Host is not ready.')

  // What was not read may hide something.
  const gone = { failed: 'no' }
  both(await of(undefined, { host: gone }), 'It is not known whether System is well. Not read: Schedules.')
  both(await of(undefined, { host: { ...gone, missing: true }, research: gone }), 'It is not known whether System is well. Not read: Answers of research and 1 more part.', 2)
  both(await of(three, { host: gone }), 'At least 3 things need a look. Not read: Schedules.')
  both(await of(undefined, {}, { error: 'the Host is gone' }), 'It is not known whether System is well. Not read: What changed since 09:00.')
  const hidden: [(answer: any) => void, string][] = [
    [(answer) => { answer.todo.omitted = 2 }, 'The task lists of 2 more Projects'],
    [(answer) => { answer.operator.asked.omitted = 1 }, 'The notes of 1 more Project'],
    [(answer) => { answer.todo.items = [{ project: 'shop', list: listed([], 3) }] }, '3 tasks of a list that was cut'],
    [(answer) => { answer.todo.items = [{ project: 'shop', list: listed([item('a', { state: 'unknown', because: 'gh did not answer' })]) }] }, 'The state of 1 task'],
    [(answer) => { answer.ended.submitted.failed = 1 }, 'What came after some failed Works'],
    [(answer) => { answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }] }, 'Pull requests of example/shop'],
    [(answer) => { answer.todo.items = [{ project: 'garden', unknown: 'TODO.yml is not YAML' }] }, 'Task list of garden'],
  ]
  for (const [change, what] of hidden) {
    const one = await of(change)
    both(one, `It is not known whether System is well. Not read: ${what}.`)
    assert.equal(occurrences(what.toLowerCase(), text(one.health).toLowerCase()), 1, `${what}: ${text(one.health)}`)
  }
  both(await of(undefined, {}, { settings: { failed: 'The settings could not be read.', entries: [], aside: [] } }), 'It is not known whether System is well. Not read: The settings of the Schedules.')
  // Health says why, as Home says that it does.
  assert.match(text((await of(hidden.at(-1)![0])).health), /not known whether System is well\. Not read: 1 part\. task list of garden: TODO\.yml is not YAML Since/)

  // An old view tells how System was: at the limit of the line "This is 3 h old.", also while it is read again.
  const old = 'This is 3 h old, and how System is now is not known.'
  for (const more of [{}, { reading: true }, { error: 'the Host is gone' }]) both(await of(undefined, {}, { at: '2026-01-15T06:00:00.000Z', ...more }), old)
  const oldThree = await of((answer) => { three(answer); answer.host.ready = false }, {}, { at: '2026-01-15T06:00:00.000Z' })
  assert.match(text(oldThree.home), /^Nothing waits for you This is 3 h old, and how System is now is not known\. The Host is not ready\. At least 3 more things need a look\. Quota/)
  assert.match(oldThree.home, /<a id="how-1" href="#health" class="bad">The Host is not ready/)
  assert.equal(how(oldThree.health), `${old} The Host is not ready. At least 3 more things need a look.`)
  both(await of(undefined, {}, { at: '2026-01-15T08:50:00.000Z' }), 'System is well.')
  // It turns old while the answers to the page stay the same.
  const { at: aging } = await of(undefined, {}, { at: '2026-01-15T08:55:00.000Z', reading: true })
  assert.equal(how(aging()), 'System is well.')
  aging.passTo('2026-01-15T09:06:00.000Z')
  await aging.later()
  assert.equal(how(aging.byId('view').innerHTML), 'This is 11 min old, and how System is now is not known.')

  // A Work that Health lists as failed and that ran when `status` was read, or began after it, or that nothing tells apart.
  const late = (admittedAt: string): Partial<Answers> => ({ works: { result: { works: [{ id: WORK(2), status: 'failed', title: 'Late', workflow: 'development', project: 'shop', admittedAt }] } } })
  const ran = await of((answer) => { answer.running.items = [{ id: WORK(2), workflow: 'development', admittedAt: AT }] }, late('2026-01-15T08:00:00.000Z'))
  for (const one of [ran, await of(undefined, late('2026-01-15T09:00:01.000Z'))]) {
    both(one, '1 thing needs a look.')
    assert.deepEqual(looks(one.health), ['1 of 1 failed Work has not succeeded since #failed'])
  }
  both(await of((answer) => { answer.running.omitted = 1 }, late('2026-01-15T08:00:00.000Z')), 'It is not known whether System is well. Not read: What came after some failed Works.')
})

test('a line of Health on what stands further down brings it into view', async () => {
  const at = await page(made())
  at('#health')
  const done: string[] = []
  Object.assign(at.byId('failed'), { scrollIntoView: () => done.push('seen'), focus: () => done.push('focus') })
  at.emit('click', { closest: (selector: string) => (selector === '[data-to]' ? { dataset: { to: 'failed' } } : null) }, { preventDefault: () => done.push('stays') })
  assert.deepEqual(done.sort(), ['focus', 'seen', 'stays'])
  // Drawn again, the page has a new section, which takes the focus only where its markup says that it can.
  at.found.set('#failed', { focus: () => { if (/<section id="failed" tabindex="-1">/.test(at.byId('view').innerHTML)) done.push('kept') } })
  await at.refresh({ tagName: 'SECTION', id: 'failed' })
  assert.ok(done.includes('kept'))
})

test('a failed Check reads as failed, a result that was not published says why, and earlier Attempts are counted', async () => {
  const work = shownWork(1, [['check', 'failed', Array.from({ length: 22 }, (): [string, string] => ['lost', 'host'])]], (one) => {
    one.check = { verdict: 'fail', subject: 'a'.repeat(40), name: 'check', run: 'x', exitCode: 1, timedOut: false, durationMs: 90_000 }
    one.publication = { attempts: [{ at: AT, outcome: 'failed', reason: 'no network' }] }
  })
  const at = await page(lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'succeeded' }] })]), { item: async () => ({ status: 200, body: { works: [work] } }) })
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  const shown = text(at.dialog().innerHTML)
  assert.match(shown, /Check failed in 2 min/)
  assert.doesNotMatch(shown, /Check passed/)
  assert.match(shown, /Not published: no network/)
  assert.match(shown, /2 earlier Attempts not shown\./)
})

test('a read that does not know the task lists does not set the filters back', async () => {
  const shown = filtered()
  const at = await page(shown)
  at('#tasks')
  at.emit('change', { id: 'status', value: 'waiting' })
  const unknown = made((answer) => { answer.todo.items = []; answer.todo.unknown = 'the lists could not be found' })
  for (const next of [unknown, filtered()]) {
    Object.assign(shown, next)
    at.press({ now: '1' })
    await at.settle()
  }
  assert.deepEqual(titles(at('#tasks')), ['Ask'])
})

test('a dialog follows the newer state of its Works, says when the list is not known, and counts one criterion as one', async () => {
  const work = shownWork(1, [['implement', 'running', [['running', 'codex/1']]]], (one) => {
    one.status = 'running'
    one.waiting = 'a free Slot'
    one.steps[0].attempts[0].report = { status: 'done', reason: '', criteria: Array.from({ length: 51 }, (_, n) => ({ id: `c${n}`, status: 'met', evidence: 'x' })) }
  })
  const shown = lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'running' }] })])
  const at = await page(shown, { item: async () => ({ status: 200, body: { works: [work] } }) })
  at.go(linkOf(at('#tasks'), 'a'))
  await at.settle()
  assert.match(text(at.dialog().innerHTML), /Change development Title 1 Running.* Waiting for a free Slot .* 1 more criterion /)
  Object.assign(shown, lists([item('a', { works: [{ id: work.id, workflow: 'development', status: 'failed' }] })]))
  at.press({ now: '1' })
  await at.settle()
  assert.match(text(at.dialog().innerHTML), /Change development Title 1 Failed/)
  assert.match(text(at.dialog().innerHTML), /Its steps were read while it ran/)
  assert.doesNotMatch(text(at.dialog().innerHTML), /Waiting for/)
  const unread = made((answer) => { answer.todo.items = []; answer.todo.unknown = 'the lists could not be found' })
  const lost = await page(unread, { hash: '#tasks?task=shop/a' })
  assert.match(text(lost.dialog().innerHTML), /The task list is not known, so this task cannot be shown\./)
  const cut = await page(made((answer) => { answer.todo.items = [{ project: 'shop', list: listed([item('b')], 2) }] }), { hash: '#tasks?task=shop/a' })
  assert.match(text(cut.dialog().innerHTML), /The task list is not known/)
  const all = await page(made((answer) => { answer.todo.items = [{ project: 'shop', list: listed([item('b')]) }] }), { hash: '#tasks?task=shop/a' })
  assert.match(text(all.dialog().innerHTML), /This task is not in the list\./)
  // A Project that no list here is of may be among those that are not known or were left out.
  for (const [change, says] of [
    [() => {}, /This task is not in the list\./],
    [(answer: any) => { answer.todo.unknown = 'no' }, /The task list is not known/],
    [(answer: any) => { answer.todo.omitted = 1 }, /The task list is not known/],
  ] as const) {
    const attic = await page(made(change), { hash: '#tasks?task=attic/a' })
    assert.match(text(attic.dialog().innerHTML), says)
  }
  // status cuts a long ID, so without todo.list the open task may be the one with the cut ID.
  const long = `a-${'long-'.repeat(20)}id`
  const short = made((answer) => { answer.todo.items = [{ project: 'shop', list: listed([item(`${long.slice(0, 37)}…`)]) }] })
  const open = await page(short, { hash: `#tasks?task=shop/${long}` })
  assert.match(text(open.dialog().innerHTML), /The task list is not known/)
  const other = await page(short, { hash: '#tasks?task=shop/b' })
  assert.match(text(other.dialog().innerHTML), /This task is not in the list\./)
})

test('a reason of a failure that was not read is not said to be none', async () => {
  const at = await page(made((answer) => { answer.ended.latest.items[0].id = 'w-00000000000000aa'; answer.ended.failures.items = [] }))
  at('#health')
  assert.match(text(at.press({ fail: 'w-00000000000000aa' })), /Why The reason was not read\./)
})

const HEAD = '0123456789ab'.padEnd(40, 'c')
const PULL = 'https://github.com/example/shop/pull/41'

/** A page that may approve in example/shop, whose dashboard answers a press or a question with the next of `replies`. */
async function approving(replies: ({ status?: number; body: object } | 'lost' | Promise<{ status?: number; body: object }>)[], shown: object = made()) {
  const sent: unknown[] = []
  const view = { ...shown, approve: { repository: 'Example/Shop', token: 'made-up' } }
  const at = await page(view, { approve: async (url, body) => {
    sent.push(body ?? url)
    const next = await replies.shift()
    if (!next) throw new Error(`nothing more to answer: ${url}`)
    if (next === 'lost') throw new TypeError('no connection')
    return { status: next.status ?? 200, body: next.body }
  } })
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

const read = (answer = 'ask', more: object = {}) => ({ shown: 'as-read', title: 'A <img src=x onerror="a()"> receipt', head: HEAD, url: PULL, answer, reasons: ['met: <b>one</b>', 'ask: a test file', 'missing: a review'], ...more })
const is = (state: object) => ({ body: { number: 41, ...state } })

// The lines of the gate, as `packages/gate/src/index.ts` and `rule.ts` print them.
const DEV = 'c3214f263763bde2a3c645318cee89016f3ebceb'
const TESTED = '7f81e622917dc21e744a17daf44310536fff7e16'
const REVIEWED_BY = 'w-9eea4a1eb5dbe233'
const behind = `missing: the head does not hold the newest dev ${DEV}`
const MISSING: [string, string][] = [
  [`missing: the check \`check\` did not run on ${HEAD}`, 'Tests have not run yet'],
  ['missing: the check `check` is in_progress', 'Tests are still running'],
  ['missing: the check `docs` ended failure', 'Tests failed'],
  ['missing: the status `ci/other` is pending', 'Tests are still running'],
  ['missing: the status `ci/other` is failure', 'Tests failed'],
  [`missing: the head conflicts with the newest dev, ${DEV}`, 'It conflicts with the newest dev'],
  [`${behind}, and no run of \`check\` that succeeded on it covers the join`, 'No tests have passed with the newest dev'],
  [`${behind}, and which dev the run of \`check\` tested cannot be told: its log names ${TESTED}, which is not a commit of dev`, 'It is not known which dev the tests ran with'],
  [`missing: the run of \`check\` tested the join with dev ${TESTED}, which is out of date: since then dev, now ${DEV}, changed pnpm-lock.yaml`, 'Tests must run again with the newest dev'],
  ['missing: a conversation is open on packages/a/b.ts', 'A conversation is open'],
  [`missing: the review Work ${REVIEWED_BY} of this head is still running`, 'A review is still running'],
  [`missing: the review Work ${REVIEWED_BY} of an earlier head is still running`, 'A review is still running'],
  [`missing: the review of Work ${REVIEWED_BY} is still running, or a repair after it`, 'Its own review and repairs still go on'],
  ['missing: no review Work that succeeded has read this pull request', 'No finished review yet'],
  [`missing: the review Work ${REVIEWED_BY} read ${TESTED}, and the commits after it are not all clean merges of dev`, 'It changed after its last review'],
  [`missing: the review Work ${REVIEWED_BY} does not end with the fixed line, so what it found is not known`, 'What a review found is not known'],
  [`missing: the review Work ${REVIEWED_BY} names 2 important finding(s)`, 'A review found an important problem'],
  [`missing: the review Attempt ${REVIEWED_BY}.review.1 (an earlier head) names 1 important finding(s)`, 'A review found an important problem'],
  ['missing: 250 lines outside tests and documents are more than 200: reviews by two Accounts are needed, and there is claude-code/1', 'It is large and needs reviews by two Accounts'],
  ['missing: reviews of this head by two Accounts are needed, and there is claude-code/1: the change touches the merge rule: packages/gate/src/rule.ts', 'It needs reviews by two Accounts'],
  [`missing: the repair Work ${REVIEWED_BY} is still running`, 'A repair is still running'],
  [`missing: the repair Work ${REVIEWED_BY} succeeded and has still to push its commit`, 'A repair is done but not yet pushed'],
  ['missing: a review of this head that names no weakened test is needed: fewer tests are in packages/a/tests/one.test.ts', 'It needs a review of its tests'],
  [`missing: a review of this head by version 8 or later of its Workflow is needed, which says what to count of a line that names a skip; not counted: the review Work ${REVIEWED_BY} is of version 7: a new line names a skip or its guard: packages/a/tests/one.test.ts`, 'It needs a review by the newer review rules'],
]
/** What the dialog shows without opening a fold. */
const unfolded = (html: string) => html.replace(/<details[\s\S]*?<\/details>/g, ' ')
const why = (html: string) => text(/<p id="why">([\s\S]*?)<\/p>/.exec(html)![1]!)
const shownOf = async (answer: string, reasons: string[]) => (await approving([is({ read: read(answer, { title: 'A receipt', reasons }) })])).open()

const occurrences = (words: string, all: string) => all.split(words).length - 1
const WAITING = 'You have nothing to do now.'
const PERHAPS = 'It may wait for you: read the list, then look at the pull request.'
const CONVERSATION = 'missing: a conversation is open on packages/a/b.ts'

test('each cause of a read stands once above the last fold, in the list and in short words, and the sentence says only who acts next', async () => {
  for (const [line, cause] of MISSING) {
    const html = await shownOf('not-yet', [line])
    // The verdict, the sentence, and the list with its one cause.
    assert.match(text(unfolded(html)), new RegExp(`Cannot be merged yet ${line === CONVERSATION ? PERHAPS : WAITING} Still waited for ${cause} (Read again)?$`), line)
    assert.ok(cause.split(' ').length <= 10 && !/\b(head|join|covers?)\b/i.test(cause), cause)
  }
  const other = [MISSING[10]![0].replace(REVIEWED_BY, 'w-a623a27dc1896a97'), 'missing: the sky is <grey>', 'missing: the sky is <grey>']
  const seen = text(unfolded(await shownOf('not-yet', [...MISSING.map(([line]) => line), ...other])))
  for (const cause of [...MISSING.map(([, cause]) => cause), 'missing: the sky is <grey>']) assert.equal(occurrences(cause, seen), 1, `${cause}: ${seen}`)
})

test('the dialog knows each `missing:` line that the source of the gate can print', async (t) => {
  const api = new API()
  t.after(() => api.close())
  using parsed = api.createSourceFileFromFile(join(import.meta.dirname, '../../gate/src/index.ts'))
  const nodes = (from: Node): Node[] => { const all = [from]; from.forEachChild((child) => { all.push(...nodes(child)) }); return all }
  const all = nodes(parsed.sourceFile)
  const declared = (name: string) => all.find((node) => (isVariableDeclaration(node) || isFunctionDeclaration(node)) && node.name?.getText() === name)
  /** The texts an expression can give, with 7 for what only a run knows. */
  const texts = (node: Node): string[] => {
    if (isStringLiteralLikeNode(node) || isNumericLiteral(node)) return [node.text]
    if (isConditionalExpression(node)) return [...texts(node.whenTrue), ...texts(node.whenFalse)]
    if (isTemplateExpression(node)) return node.templateSpans.reduce((heads, { expression, literal }) => heads.flatMap((head) => texts(expression).map((text) => head + text + literal.text)), [node.head.text])
    // What a function of one expression gives.
    const called = isCallExpression(node) ? declared(node.expression.getText()) : undefined
    if (called && isVariableDeclaration(called) && called.initializer && isArrowFunction(called.initializer) && !isBlock(called.initializer.body)) return texts(called.initializer.body)
    const found = isIdentifier(node) ? declared(node.text) : undefined
    return found && isVariableDeclaration(found) && found.initializer ? texts(found.initializer) : ['7']
  }
  const calls = (form: RegExp) => all.filter(isCallExpression).filter((node) => form.test(node.expression.getText()))
  /** The lines of the first value of `missing`; a value that is no list stands for itself. */
  const first = all.filter(isVariableDeclaration).filter((node) => node.name.getText() === 'missing').flatMap(({ initializer }) => (!initializer ? [] : isArrayLiteralExpression(initializer) ? [...initializer.elements] : [initializer]))
  const pushed = [...first, ...calls(/\bmissing\b.*\.push$/).flatMap((node) => [...node.arguments])]
  const literal = (node: Node) => isStringLiteralLikeNode(node) || isTemplateExpression(node)
  // The ways in that hold no text themselves. Another one is to be followed here too.
  assert.deepEqual([...pushed.filter((node) => !literal(node)), ...calls(/^need$/).map((node) => node.arguments[0]!)].map((node) => node.getText().replace(/\([^]*/, '')), ['...failures', 'join.missing', '...await repairsOf', 'red', 'await open'])
  const given = [...pushed, ...all.filter(isPropertyAssignment).filter((node) => node.name.getText() === 'missing').map((node) => node.initializer), ...['checked', 'open', 'repairsOf'].flatMap((name) => nodes(declared(name)!))]
  const lines = given.filter(literal).flatMap(texts).filter((text) => text.includes(' '))
  assert.ok(lines.length >= MISSING.length, lines.join('\n'))
  for (const line of lines) assert.doesNotMatch(text(unfolded(await shownOf('not-yet', [`missing: ${line}`]))), /missing:/, line)
})

test('the operator is said to have nothing to do only when each line has a cause that ends without them', async () => {
  const known = MISSING.map(([line]) => line).filter((line) => line !== CONVERSATION)
  assert.equal(why(await shownOf('not-yet', [...known, 'ask: fewer tests are in packages/a/tests/one.test.ts'])), WAITING)
  for (const line of [CONVERSATION, 'missing: the sky is <grey>', 'note: of <another> form']) assert.equal(why(await shownOf('not-yet', [known[0]!, line])), PERHAPS, line)
  assert.equal(why(await shownOf('not-yet', [])), PERHAPS)
})

test('the answers read as whether it can be merged, and a dialog that waits shows no commit but its own, no Work and no word of the gate', async () => {
  const asks = ['ask: the change touches the merge rule: packages/gate/README.md; packages/gate/bin/gate.ts', `ask: the review Work ${REVIEWED_BY} names 1 test(s) deleted, skipped, loosened or isolated`, `ask: the review Work ${REVIEWED_BY} does not end with the fixed line, so what it found is not known`]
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
})

test('what is still waited for and what is the operator\'s to decide stand apart, each only when it has something', async () => {
  const asks = [
    'ask: the change touches the merge rule: packages/gate/README.md; packages/gate/bin/gate.ts; packages/gate/src/rule.ts (a); packages/gate/src/rule.ts (b)',
    'ask: fewer tests are in packages/a/tests/one.test.ts', 'ask: fewer tests are in packages/a/tests/two.test.ts', 'ask: a test may be skipped or isolated: packages/a/tests/one.test.ts',
    'ask: a test file is removed: packages/a/tests/three.test.ts', 'ask: fewer assertions are in packages/a/tests/one.test.ts',
    'ask: pnpm-lock.yaml: adds or changes left@1.0.0', 'ask: packages/a/package.json changes its scripts, and an install script may run', 'ask: packages/a/logo.png is binary, so what changed in it cannot be read',
    'ask: the pull request goes into main, not dev', `ask: the review Work ${REVIEWED_BY} names what the operator is asked about: dependency`, 'ask: a new kind of <question>',
  ]
  const html = await shownOf('not-yet', [MISSING[10]![0], 'missing: a new kind of want', ...asks])
  const seen = text(unfolded(html))
  assert.match(seen, /Still waited for A review is still running missing: a new kind of want Yours to decide Not now: you decide when the rest is there\. The change touches the merge rule \(3 files\) Fewer tests \(2 files\) A test may be skipped or isolated \(1 file\) A test file is removed \(1 file\) Fewer assertions \(1 file\) The lock file pnpm-lock\.yaml adds or changes left@1\.0\.0 Scripts of a package change, and an install script may run \(1 file\) A binary file changed, so what changed in it cannot be read \(1 file\) It goes into main, not dev A review names what you are asked about: dependency ask: a new kind of <question> /)
  // The paths are there, folded.
  assert.match(html, /<li>packages\/gate\/bin\/gate\.ts<\/li>/)
  const waited = text(unfolded(await shownOf('not-yet', [MISSING[10]![0]])))
  assert.ok(waited.includes('Still waited for') && !waited.includes('Yours to decide'), waited)
  const yours = await shownOf('ask', [asks[0]!])
  assert.ok(!text(yours).includes('Still waited for') && !text(yours).includes('Not now'), yours)
  // Above the button, and without opening anything.
  assert.match(text(unfolded(yours)), /Yours to decide The change touches the merge rule \(3 files\) .*Approve and merge/)
})

test('two lines are one decision only when nothing but the path differs, and one on the lock file or the workspace file names that file', async () => {
  const items = async (...asks: string[]) => [...unfolded(await shownOf('ask', asks)).matchAll(/<li>([\s\S]*?)<\/li>/g)].map((one) => text(one[1]!))
  assert.deepEqual(await items('ask: pnpm-lock.yaml: moves left of packages/a from 1.0.0 to 2.0.0', 'ask: pnpm-lock.yaml: moves left of packages/b from 1.0.0 to 2.0.0', 'ask: pnpm-lock.yaml: moves left of . from 1.0.0 to 2.0.0'),
    ['The lock file pnpm-lock.yaml moves left of packages/a from 1.0.0 to 2.0.0', 'The lock file pnpm-lock.yaml moves left of packages/b from 1.0.0 to 2.0.0', 'The lock file pnpm-lock.yaml moves left of the root package from 1.0.0 to 2.0.0'])
  assert.deepEqual(await items('ask: pnpm-workspace.yaml: the catalog adds or changes left', 'ask: pnpm-workspace.yaml: allowBuilds changes'),
    ['The workspace file pnpm-workspace.yaml: the catalog adds or changes left', 'The workspace file pnpm-workspace.yaml: allowBuilds changes'])
  assert.deepEqual(await items('ask: pnpm-lock.yaml is added or removed', 'ask: pnpm-workspace.yaml is added or removed'),
    ['The lock file pnpm-lock.yaml is added or removed', 'The workspace file pnpm-workspace.yaml is added or removed'])
  assert.deepEqual(await items('ask: pnpm-lock.yaml cannot be read: not a lock file', 'ask: packages/a/package.json cannot be read: no JSON', 'ask: packages/b/package.json cannot be read: no JSON', 'ask: packages/c/package.json cannot be read: cut'),
    ['The lock file pnpm-lock.yaml cannot be read: not a lock file', 'A package file cannot be read: no JSON (2 files)', 'A package file cannot be read: cut (1 file)'])
  // Two reviews are two decisions, and a line that is printed twice is one.
  const weakened = `ask: the review Work ${REVIEWED_BY} names 1 test(s) deleted, skipped, loosened or isolated`
  assert.equal((await items(weakened, weakened, weakened.replace(REVIEWED_BY, 'w-a623a27dc1896a97'))).length, 2)
  assert.deepEqual(await items(...[weakened, `ask: the review Work ${REVIEWED_BY} names what the operator is asked about: ci`].map((line) => line.replace(REVIEWED_BY, `${REVIEWED_BY} (an earlier head)`))),
    ['An earlier review names 1 test deleted, skipped, loosened or isolated', 'An earlier review names what you are asked about: ci'])
})

test('the lines of the gate stand whole in a fold, which stays open over a new paint', async () => {
  const reasons = [MISSING[8]![0], `ask: the review Work ${REVIEWED_BY} names what the operator is asked about: check`, 'note: of <another> form']
  const state = is({ read: read('not-yet', { reasons }) })
  const { at, open } = await approving([state, state])
  let html = await open()
  const fold = /<details data-note="([^"]*)"><summary>The lines as they were given<\/summary>([\s\S]*?)<\/details>/.exec(html)!
  assert.deepEqual([...fold[2]!.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((one) => text(one[1]!)), reasons)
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
    const { at, open, next } = await approving([is({ read: read('ask', { reasons }), merge: { head: HEAD, url: PULL } }), is({ read: read('ask', { reasons }), merge: { head: HEAD, url: PULL, ok: true, merged: true } })])
    const focused: string[] = []
    await open()
    const box = at.byId('appr')
    const summary = { focus: () => focused.push('fold') }
    Object.assign(box, { contains: () => true, querySelector: (selector: string) => (there && selector === '[data-note="lines 41"]>summary' && box.innerHTML.includes('data-note="lines 41"') ? summary : null) })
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
    ['refused', { ...merge, ok: false, merged: false, reason: 'the gate answers not-yet', answer: 'not-yet', reasons: [MISSING[1]![0]] }, /Not merged\. the gate answers not-yet Still waited for Tests are still running Read again$/],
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
    assert.deepEqual(folds, [name === 'refused' ? ['The lines as they were given', MISSING[1]![0]] : ['The lines as they were given before the press', before.read.reasons[0]]], name)
  }
  // Whether the press arrived is not known.
  const lost = await approving([is(before), 'lost'])
  await lost.open()
  assert.doesNotMatch(text(unfolded(await lost.press({ merge: HEAD }))), old)
  const again = await approving([is({ ...before, merge: { ...merge, ok: false, merged: false, unshown: true, reason: 'new', answer: 'ask', reasons: before.read.reasons } }), 'lost'])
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
  const { open } = await approving([is({ read: read('not-yet', { title: 'A receipt', reasons: ['missing: the pull request is closed', MISSING[1]![0], 'missing: of no form', 'ask: fewer tests are in packages/a/tests/one.test.ts'] }) })])
  const html = await open()
  assert.match(text(unfolded(html)), /Closed It is no longer open, so there is nothing to merge\. (Read again)?$/)
  assert.doesNotMatch(html, /data-merge/)
  assert.equal(html.match(/<li>/g)!.length, 4)
})

test('the dialog says that the comment of the approval is there where the command wrote it, and else only that it may be missing', async () => {
  const end = { head: HEAD, url: PULL, ok: false, reason: 'why' }
  for (const [merge, said] of [
    [{ ...end, merged: false, recorded: true }, /Not merged\. why The pull request holds the comment that records your approval\./],
    [{ ...end, merged: true, recorded: true }, /The pull request is merged\. Look at PR #41 on GitHub, where the comment that records your approval is\. The command said: why/],
    [{ ...end, merged: false }, /Not merged\. why Read again/],
    [{ ...end, merged: true }, /where the comment that records your approval may be missing\./],
  ] as const) assert.match(text(await (await approving([is({ merge })])).open()), said)
})

test('Approve and merge alone is filled, readable in both schemes, and a field in view stands above the bar of pages', () => {
  const html = readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8')
  const [, ground, ink] = /dialog button\[data-merge\]\{background:var\((--\w+)\);border-color:var\(\1\);color:var\((--\w+)\);font-weight:600\}/.exec(html)!
  const light = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0)
  const schemes = [...html.matchAll(/\{color-scheme:(?:light|dark);([^}]*)\}/g)].map(([, set]) => new Map(set!.split(';').map((one) => one.split(':') as [string, string])))
  assert.equal(schemes.length, 3)
  for (const colors of schemes) {
    const [a, b] = [light(colors.get(ground!)!), light(colors.get(ink!)!)]
    assert.ok((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) >= 4.5, `${colors.get(ground!)} on ${colors.get(ink!)}`)
  }
  const phone = html.split('@media (max-width:820px),(max-height:500px) and (pointer:coarse){')[1]!.split('\n/* A finger')[0]!
  // The title, the verdict, the sentence and the list of the dialog stand apart, and "commit" stays with its hash.
  assert.match(html, /\n#appr>\*\+:not\(\.act\),#end>\*\+\*\{margin-top:14px\}/)
  assert.match(html, /\n\.keep\{white-space:nowrap\}/)
  assert.match(phone, /\nhtml\{scroll-padding-bottom:calc\(64px \+ env\(safe-area-inset-bottom\)\)\}/)
})

test('after a merge stopped for what was not shown, the dialog shows what the gate gives now, and a press on that merges', async () => {
  const before = read('merge', { reasons: ['met: all'], shown: 'first' })
  const after = read('ask', { reasons: ['ask: a test was removed'], shown: 'second' })
  const stopped = { head: HEAD, url: PULL, ok: false, merged: false, unshown: true, reason: 'the gate now answers ask with what was not shown: ask: a test was removed', answer: 'ask', reasons: ['ask: a test was removed'], ended: '2026-01-15T09:00:00Z' }
  const { sent, open, press, next, at } = await approving([is({ read: before }), is({ read: before, merge: { head: HEAD, url: PULL } }), is({ read: after, merge: stopped }), is({ read: after, merge: { head: HEAD, url: PULL } })])
  await open()
  await press({ merge: HEAD })
  assert.deepEqual(sent.at(-1), { token: 'made-up', do: 'merge', number: 41, head: HEAD, shown: 'first' })
  const html = await next()
  assert.match(text(html), /Can be merged if you agree .*Yours to decide ask: a test was removed .*Approve and merge .*Not merged: what is yours to decide has changed\. Read it above\./)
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

test('after any other refusal of a merge the dialog has no button to merge', async () => {
  const stopped = { head: HEAD, url: PULL, ok: false, merged: false, reason: '`check` on dev is in_progress', ended: '2026-01-15T09:00:00Z' }
  const { open } = await approving([is({ read: read(), merge: stopped })])
  assert.doesNotMatch(await open(), /data-merge/)
})

test('Review stands on each open pull request of the repository, on Health and on the asked items of Home that link one', async () => {
  const shown = made((answer) => {
    answer.pullRequests.items.push({ repository: 'example/other', open: { items: [{ number: 7, title: 'Other', url: 'https://github.com/example/other/pull/7', draft: false, checks: 'passed' }], omitted: 0 } })
    answer.operator.asked.items = [{ project: 'Shop', text: 'Look:\n- merge example/shop#41?\n- and https://example.com/shop/pull/41.\n- not example/other#7, #41, item#41, https://example.com/shop/pull/410 or example/shop#99', omitted: 0 }]
  })
  const { at } = await approving([], shown)
  const buttons = (html: string) => html.match(/<button[^>]*data-review="\d+"/g) ?? []
  assert.equal(buttons(at('#health')).length, 1)
  assert.match(at('#health'), /data-review="41" aria-label="Review PR 41">Review<\/button>/)
  // Two asked items link it, so the fold of the ready ones lists it no more.
  assert.equal(buttons(at('')).length, 2, at(''))
  for (const hash of ['#tasks', '#research', '#accounts', '#project-Shop']) assert.deepEqual(buttons(at(hash)), [], hash)
  const none = await page(shown)
  for (const hash of ['', '#health']) assert.deepEqual(buttons(none(hash)), [], hash)
})

test('the dialog shows what the read says as text, the missing first, and has the button only for merge and ask', async () => {
  for (const [answer, words, button] of [['merge', 'Can be merged', true], ['ask', 'Can be merged if you agree', true], ['not-yet', 'Cannot be merged yet', false]] as const) {
    const { at, sent, open, next } = await approving([is({}), is({ reading: true }), is({ read: read(answer) })])
    at('#health')
    assert.match(text(await open()), /Reading the pull request/)
    const html = await next()
    assert.deepEqual(sent, ['approve?number=41', { token: 'made-up', do: 'read', number: 41 }, 'approve?number=41'])
    assert.ok(!html.includes('<img') && !html.includes('<b>one'), html)
    assert.match(text(html), new RegExp(`A <img src=x onerror="a\\(\\)"> receipt PR #41 , commit 0123456789ab ${words} `))
    assert.match(html, /<a href="https:\/\/github\.com\/example\/shop\/pull\/41">PR #41<\/a>/)
    assert.match(html, new RegExp(`<a href="https://github\\.com/example/shop/commit/${HEAD}"><code>0123456789ab</code></a>`))
    assert.match(text(html), /Still waited for missing: a review Yours to decide .*ask: a test file .*The lines as they were given met: <b>one<\/b> ask: a test file missing: a review/)
    assert.equal(html.includes(`<button data-merge="${HEAD}">Approve and merge</button>`), button, answer)
    assert.equal(/merges this commit into dev/.test(text(html)), button, answer)
    // The read has ended: nothing more is asked.
    assert.equal(at.timers.length, 0)
  }
})

test('the dialog of a pull request shows where it is, asks on while it goes, and stops asking when it is closed', async () => {
  const merge = { head: HEAD, url: PULL }
  // A second opening shows the merge that is under way, and starts nothing.
  const { at, sent, open, press, next } = await approving([is({ read: read() }), is({ read: read(), merge }), is({ read: read(), merge }), 'lost', is({ merge: { ...merge, ok: true, merged: true } })])
  assert.match(await open(), /data-merge/)
  assert.equal(sent.length, 1)
  let html = await press({ merge: HEAD })
  assert.deepEqual(sent.at(-1), { token: 'made-up', do: 'merge', number: 41, head: HEAD, shown: 'as-read' })
  assert.ok(!html.includes('data-merge') && !html.includes('data-reread'), html)
  assert.match(text(html), /Merging into dev.*Closing this stops nothing/)
  at.press({ close: '1' })
  await next()
  assert.equal(sent.length, 2)
  assert.match(text(await open()), /Merging into dev/)
  assert.match(text(await next()), /The dashboard could not be asked; asking again/)
  html = await next()
  assert.match(text(html), /Merged into dev\./)
  assert.equal(at.timers.length, 0)
  assert.equal(sent.length, 5)
})

test('each end of a merge has its own sentence, none says merged or failed when that is not known, and System is read again', async () => {
  const merge = { head: HEAD, url: PULL }
  const ends: [object, RegExp][] = [
    [{ ok: true, merged: true }, /^Merged into dev\.$/],
    [{ ok: true, merged: true, reason: 'it was merged already' }, /^Merged into dev\. it was merged already$/],
    // A signal or the time limit after its own merge, and a pull request that was merged before at another head.
    [{ ok: false, merged: true, reason: 'stopped by SIGTERM during gh pr view' }, /^The pull request is merged\. Look at PR #41 on GitHub, where the comment that records your approval may be missing\. The command said: stopped by SIGTERM during gh pr view$/],
    [{ ok: false, merged: true, reason: 'it was merged already, at the head <i>other</i>' }, /^The pull request is merged\. Look at PR #41 on GitHub, where the comment that records your approval may be missing\. The command said: it was merged already, at the head <i>other<\/i>$/],
    [{ ok: false, merged: false, reason: 'the gate answers <i>not-yet</i>', reasons: ['missing: a review'] }, /^Not merged\. the gate answers <i>not-yet<\/i> Still waited for missing: a review$/],
    [{ ok: false, merged: 'unknown', reason: 'gh pr merge <i>failed</i>' }, /^The outcome is not known\. Look at PR #41 before you do anything else\. The command said: gh pr merge <i>failed<\/i>$/],
    [{ ok: false, merged: 'unknown', reason: 'the command\'s answer is not the one JSON line that was expected' }, /^The outcome is not known\./],
    [{ ok: false, merged: 'unknown', reason: 'the command ended without an answer (status 1)' }, /^The outcome is not known\./],
    [{ ok: false, merged: 'unknown', reason: 'the command did not answer within 35 min' }, /^The outcome is not known\..*did not answer within 35 min$/],
  ]
  for (const [end, sentence] of ends) {
    const { at, open } = await approving([is({ merge: { ...merge, ...end } })])
    let loaded = 0
    const fetched = at.byId('sync')
    Object.defineProperty(fetched, 'textContent', { get: () => '', set: (value: string) => void (value === 'Reading…' && loaded++) })
    const html = await open()
    assert.equal(loaded, 1, 'System is read again')
    const said = text(/<div id="end">([\s\S]*?)<\/div>/.exec(html)![1]!)
    assert.match(said, sentence)
    assert.doesNotMatch(said, /merged nothing/)
    assert.match(html, /data-reread/)
  }
})

test('a read that failed, a press that was refused and a dashboard that forgot are each said for what they are', async () => {
  const failed = await approving([is({ read: { failed: 'gh <failed>' } }), is({ reading: true })])
  assert.match(text(await failed.open()), /The pull request could not be read: gh <failed>/)
  await failed.press({ reread: '1' })
  assert.deepEqual(failed.sent.at(-1), { token: 'made-up', do: 'read', number: 41 })

  const refused = await approving([is({ read: read() }), { status: 409, body: { refused: 'another merge is under way, of pull request <i>#7</i>' } }, is({ read: read() })])
  await refused.open()
  assert.match(text(await refused.press({ merge: HEAD })), /Nothing was started: another merge is under way, of pull request <i>#7<\/i>\./)

  // An answer to an earlier question that comes after a press is dropped: it is not what the press began.
  for (const [button, began, shows] of [
    [{ merge: HEAD }, is({ merge: { head: HEAD, url: PULL } }), /Merging into dev/], [{ reread: '1' }, is({ reading: true }), /Reading the pull request/],
  ] as const) {
    let late!: (answer: ReturnType<typeof is>) => void
    const again = await approving([is({ read: read() }), { status: 409, body: { refused: 'busy' } }, { status: 500, body: {} }, new Promise((resolve) => (late = resolve)), began])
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

test('the dialog is worked by buttons, and closing it puts the focus back on the one that opened it', async () => {
  const { at, open } = await approving([is({ read: read() })])
  at('#health')
  Object.assign(at.byId('review-h-41'), { focus: () => focused.push('review-h-41') })
  const focused: string[] = []
  at.focus({ id: 'review-h-41' })
  assert.match(await open(), /<p class="gap act"><button data-merge="[0-9a-f]{40}">Approve and merge<\/button>.*<button data-reread="1">/)
  assert.match(at.byId('dlg').innerHTML, /<h2>Review pull request #41<\/h2><div id="appr" aria-live="polite">.*<button data-close="1">Close<\/button>/)
  at.emit('close', at.byId('dlg'))
  assert.deepEqual(focused, ['review-h-41'])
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
  let loaded = 0
  Object.defineProperty(stale.at.byId('sync'), 'textContent', { get: () => '', set: (value: string) => void (value === 'Reading…' && loaded++) })
  assert.match(text(await stale.press({ merge: HEAD })), /Nothing was started: this page was started again\./)
  assert.equal(loaded, 1)
})

test('with Hide emails on, the dialog of a pull request holds no email', async () => {
  const { at, open } = await approving([is({ read: read('ask', { title: 'By night@example.com', reasons: ['ask: day@example.com'] }) })])
  at.press({ hide: '1' })
  assert.doesNotMatch(await open(), /@example\.com/)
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
  Object.defineProperty(at.byId('appr'), 'innerHTML', { get: () => html.replace(/&#34;/g, '"').replace(/&#39;/g, "'"), set: (value: string) => void (written++, (html = value)) })
  Object.assign(at.byId('appr'), { contains: () => true })
  Object.assign(at.byId('dh'), { focus: () => focused++ })
  assert.match(text(await open()), /The "new" receipt's total/)
  const before = [written, focused]
  await next()
  await next()
  assert.deepEqual([written, focused], before)
})

test('of a pull request that was merged already into another branch, the page says where, and not that it is in dev', { skip: process.platform !== 'linux' && 'merging needs Linux' }, async (t) => {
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
  writeFileSync(file, JSON.stringify({ repository, pull: { number: 41, title: 'A change', url: PULL, state: 'MERGED', isDraft: false, baseRefName: 'release', headRefOid: HEAD } }))
  const { stdout } = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'approve.ts'), checkout], { env, input: `${JSON.stringify({ do: 'merge', number: 41, head: HEAD, answer: 'merge', reasons: [] })}\n`, encoding: 'utf8', timeout: 60_000 })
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

test('after a press whose answer is not known there is no button until the state is read', async () => {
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
    assert.equal(at.at.timers.length, 0)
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

const WORK = (n: number) => `w-${String(n).padStart(16, '0')}`
type Listed = [n: number, status: 'running' | 'succeeded' | 'failed', title: string, hour: number, more?: object]
/** A view whose `work.list` holds `works` and whose counts are those of the failed ones, with `status` naming none. */
const failing = (works: Listed[], change: (answer: any) => void = () => {}, answers: Partial<Answers> = {}) => made((answer) => {
  answer.ended.submitted = { succeeded: 1, failed: works.filter(([, status]) => status === 'failed').length, notPublished: 0 }
  answer.ended.schedules = { succeeded: 0, failed: 0, notPublished: 0 }
  answer.ended.latest.items = []
  answer.ended.failures.items = []
  // Its own ID is that of one of the Works here.
  answer.running.items = []
  change(answer)
}, { works: { result: { works: works.map(([n, status, title, hour, more]) => ({ id: WORK(n), status, title, workflow: 'development', project: 'shop', admittedAt: `2026-01-15T0${hour}:00:00.000Z`, ...(status === 'failed' ? { reason: `reason ${n}` } : {}), ...more })) } }, ...answers })
/** The part of Health that lists the failed Works. */
const failedPart = (html: string) => text(/<h2>Failed Works<\/h2>([\s\S]*?)<\/section>/.exec(html)![1]!)

test('Health lists each failed or unpublished Work with its reason, when it began and what became of the same work later', async () => {
  const shown = failing([
    [1, 'succeeded', 'Fixed', 8], [2, 'failed', 'Fixed', 7],
    [3, 'running', 'Retried', 8], [4, 'failed', 'Retried', 6],
    [5, 'failed', 'Twice', 5], [6, 'failed', 'Twice', 4],
    [7, 'failed', 'Alone', 3], [8, 'succeeded', 'Alone', 2],
    // The same title of another Project or Workflow is not the same work.
    [9, 'succeeded', 'Alone', 8, { project: 'library' }], [10, 'succeeded', 'Alone', 8, { workflow: 'review' }],
    [11, 'succeeded', 'Sent', 1], [12, 'failed', '<img src=x>', 1],
    // Admitted before the period, and `status` does not name it.
    [13, 'failed', 'Old', 0, { admittedAt: '2026-01-01T00:00:00.000Z' }],
  ], (answer) => {
    answer.ended.submitted = { succeeded: 1, failed: 6, notPublished: 1 }
    answer.ended.failures.items = [{ class: 'not-published', reason: 'the push was refused', count: 1, works: { items: [WORK(11)], omitted: 0 } }]
  })
  const at = await page(shown)
  const html = at('#health')
  assert.ok(!html.includes('<img'), html)
  const began = (hour: number) => `began 0${hour}:00`
  assert.equal(failedPart(html), [
    'Not succeeded since',
    `Retried Failed · shop, ${began(6)}, running again reason 4`,
    `Twice Failed 2 times · shop, ${began(5)} reason 5`,
    `Alone Failed · shop, ${began(3)} reason 7`,
    `<img src=x> Failed · shop, ${began(1)} reason 12`,
    'Succeeded, not published',
    `Sent Not published · shop, ${began(1)} the push was refused`,
    'Settled since',
    `Fixed Failed · shop, ${began(7)}, succeeded later reason 2`,
  ].join(' '))
  assert.ok(looks(html).includes('5 of 6 failed Works have not succeeded since #failed'), looks(html).join())
  // Without the list it is not known.
  const unlisted = await page(failing([[2, 'failed', 'A', 7]], (answer) => { answer.ended.latest.items = [{ id: WORK(2), title: 'A', workflow: 'development', status: 'failed', endedAt: AT }] }, { works: { failed: 'no' } }))
  assert.equal(sinceThen(unlisted), 'not known')
  assert.match(failedPart(unlisted('#health')), /^A Failed /)
  assert.doesNotMatch(failedPart(unlisted('#health')), /succeeded/i)
})

/** A Work as `latest` of `status` names it: its title may be cut, and its spaces made one. */
const latestOf = (n: number, title: string, status = 'failed') => ({ id: WORK(n), title, workflow: 'development', project: 'shop', status, endedAt: '2026-01-15T08:30:00.000Z' })
/** What the first lines of Health say of the failed Works: how many have not succeeded since, that it is not known, or nothing. */
const sinceThen = (at: (hash: string) => string) => {
  const html = at('#health')
  const line = looks(html).find((one) => /failed Work/.test(one))
  return line?.replace(/ of \d+ failed Works? (has|have) not succeeded since #failed$/, '') ?? (/What came after some failed Works|Lists of Works/.test(html) ? 'not known' : 'nothing')
}
const UNKNOWN = 'Not known whether succeeded since'

test('a title that status changed still finds the same work later, and does not join two', async () => {
  const long = 'x'.repeat(150)
  const at = await page(failing([
    [2, 'succeeded', long, 8], [1, 'failed', long, 7], [4, 'succeeded', 'Two  spaces', 8], [3, 'failed', 'Two  spaces', 6],
    [5, 'failed', `${long}a`, 5], [6, 'failed', `${long}b`, 4],
  ], (answer) => {
    answer.ended.latest.items = [latestOf(1, `${'x'.repeat(100)}…`), latestOf(3, 'Two spaces'), latestOf(5, `${'x'.repeat(100)}…`), latestOf(6, `${'x'.repeat(100)}…`)]
  }))
  const part = failedPart(at('#health'))
  assert.match(part, /^Not succeeded since x+a Failed · shop, began 05:00 reason 5 x+b Failed · shop, began 04:00 reason 6 Settled since x+ Failed · shop, began 07:00, succeeded later reason 1 Two spaces Failed · shop, began 06:00, succeeded later reason 3$/)
})

test('a success counts as later only when it is not known to be unpublished, and only when every unpublished Work is known', async () => {
  const sent: Listed[] = [[2, 'succeeded', 'Sent', 8], [1, 'failed', 'Sent', 5]]
  const counts = (answer: any) => { answer.ended.submitted = { succeeded: 0, failed: 1, notPublished: 1 } }
  const known = await page(failing(sent, (answer) => { counts(answer); answer.ended.latest.items = [latestOf(2, 'Sent', 'not-published')] }))
  assert.doesNotMatch(failedPart(known('#health')), /succeeded later|Settled since/)
  assert.equal(sinceThen(known), '1')
  // `status` counts one that it does not name: it may be this success.
  const unnamed = await page(failing(sent, counts))
  assert.equal(failedPart(unnamed('#health')), `${UNKNOWN} Sent Failed · shop, began 05:00 reason 1 1 unpublished Work not listed.`)
  assert.equal(sinceThen(unnamed), 'not known')
  // A failure with no success after it has not succeeded, whatever was published.
  const none = await page(failing([...sent, [3, 'failed', 'Other', 4]], (answer) => { answer.ended.submitted = { succeeded: 0, failed: 2, notPublished: 1 } }))
  assert.match(failedPart(none('#health')), /^Not succeeded since Other .* Not known whether succeeded since Sent /)
  assert.equal(sinceThen(none), 'At least 1')
})

test('failed and unpublished Works of the same work are two rows, each with its own count, reason and running Work', async () => {
  for (const [sent, failed, later] of [[8, 5, ''], [4, 5, ''], [4, 5, ', running again']] as const) {
    const at = await page(failing([
      [1, 'succeeded', 'Both', sent], [2, 'failed', 'Both', failed], [3, 'failed', 'Both', 3], ...(later ? [[4, 'running', 'Both', 8]] as Listed[] : []),
    ], (answer) => {
      answer.ended.submitted = { succeeded: 0, failed: 2, notPublished: 1 }
      answer.ended.failures.items = [{ class: 'not-published', reason: 'the push was refused', count: 1, works: { items: [WORK(1)], omitted: 0 } }]
    }))
    assert.equal(failedPart(at('#health')), `Not succeeded since Both Failed 2 times · shop, began 0${failed}:00${later} reason 2 Succeeded, not published Both Not published · shop, began 0${sent}:00${later} the push was refused`)
    assert.equal(sinceThen(at), '2')
  }
})

test('nothing is said of what came after a failed Work that no page holds', async () => {
  const at = await page(failing([[2, 'succeeded', 'Fixed', 8]], (answer) => {
    answer.ended.submitted = { succeeded: 1, failed: 2, notPublished: 0 }
    answer.ended.latest.items = [latestOf(20, 'Fixed'), latestOf(21, 'Fixed')]
  }))
  assert.equal(failedPart(at('#health')), `${UNKNOWN} Fixed Failed · shop, ended 30 min ago Fixed Failed · shop, ended 30 min ago`)
  assert.equal(sinceThen(at), 'not known')
})

test('Health never says that more have not succeeded than failed, and a failure after status was read hides none that is not listed', async () => {
  const two: Listed[] = [[1, 'failed', 'A', 5], [2, 'failed', 'B', 6]]
  const counts = (failed: number) => (answer: any) => { answer.ended.submitted = { succeeded: 1, failed, notPublished: 0 } }
  const ran = (answer: any) => { answer.running.items = [{ id: WORK(2), workflow: 'development', admittedAt: AT }] }
  for (const [works, running] of [[two, ran], [[two[0]!, [2, 'failed', 'B', 9, { admittedAt: '2026-01-15T09:00:01.000Z' }]] as Listed[], () => {}]] as const) {
    const one = await page(failing([...works], (answer) => { counts(1)(answer); running(answer) }))
    assert.equal(sinceThen(one), '2')
    const hidden = await page(failing([...works], (answer) => { counts(2)(answer); running(answer) }))
    assert.match(failedPart(hidden('#health')), / 1 failed Work not listed\.$/)
    assert.equal(sinceThen(hidden), 'At least 2')
  }
  // Where nothing tells which one `status` did not count, the line stays within its count.
  const untold = await page(failing(two, counts(1)))
  assert.equal(sinceThen(untold), '1')
})

test('Health says at least, or that it is not known, while some failed Works are not listed', async () => {
  const counts = (answer: any) => { answer.ended.submitted = { succeeded: 1, failed: 3, notPublished: 0 } }
  assert.equal(sinceThen((await page(failing([[1, 'failed', 'A', 5]], counts)))), 'At least 1')
  assert.equal(sinceThen((await page(failing([[2, 'succeeded', 'A', 8], [1, 'failed', 'A', 5]], counts)))), 'not known')
  assert.equal(sinceThen((await page(failing([[2, 'succeeded', 'A', 8], [1, 'failed', 'A', 5]])))), 'nothing')
  // Running Works that `status` leaves out may be failed ones of the list, which its count of failed ones then does not hold.
  const omitted = (answer: any) => { answer.running.omitted = 1 }
  assert.equal(sinceThen((await page(failing([[2, 'succeeded', 'A', 8], [1, 'failed', 'A', 5]], omitted)))), 'not known')
  assert.equal(sinceThen((await page(failing([[1, 'failed', 'A', 5]], omitted)))), 'At least 1')
})

test('a reason of a failed Work is text in its row and in the dialog, a Work without a title is its own row, and a Work that left the list is said to have', async () => {
  const shown = failing([[1, 'failed', 'A', 5, { reason: '<img src=x>', title: undefined }], [2, 'failed', 'A', 4, { reason: '<img src=y>', title: undefined }]])
  const at = await page(shown)
  const row = at('#health')
  assert.equal(row.match(/data-fail=/g)!.length, 2)
  assert.doesNotMatch(row, /<img/)
  at.press({ fail: WORK(1) })
  await at.settle()
  const html = () => at.dialog().innerHTML
  assert.match(html(), /<h2>Why<\/h2><p class="wrap">&#60;img src=x&#62;<\/p>/)
  // The dialog is drawn again from what a later read gives.
  shown.failures.rows[0]!.reason = 'a newer reason'
  await at.refresh({ dataset: {}, classList: { contains: () => false } })
  assert.match(text(html()), /Why a newer reason/)
  shown.failures.rows.splice(0, 1)
  await at.refresh({ dataset: {}, classList: { contains: () => false } })
  assert.match(text(html()), /This Work is no longer listed\./)
})

test('Health shows 20 failed Works and a button for the rest', async () => {
  const at = await page(failing(Array.from({ length: 23 }, (_, n): Listed => [n + 1, 'failed', `Work ${n + 1}`, 5])))
  const rows = () => at('#health').match(/data-fail=/g)!.length
  assert.equal(rows(), 20)
  assert.match(at('#health'), /data-more="failed">Show 3 more</)
  at.press({ more: 'failed' })
  assert.equal(rows(), 23)
  // Those without a later success are among the first 20, also when one that has it is newer; a long text is cut.
  const mixed = await page(failing([[99, 'succeeded', 'Done', 9], [98, 'failed', 'Done', 8], ...Array.from({ length: 20 }, (_, n): Listed => [n + 1, 'failed', `${'x'.repeat(1000)}${n}`, 5, { reason: 'y'.repeat(1000) }])]))
  assert.doesNotMatch(mixed('#health'), /Settled since|x{301}|y{301}/)
})

test('a press on a failed Work reads it then and shows its steps, reason and pull request, with emails hidden', async () => {
  const work = detail({ ...workShow(WORK(2), [['implement', 'failed', [['failed', 'codex/1']]]]), status: 'failed', reason: 'refused by night@example.com', publication: { number: 8, url: 'https://example.com/shop/pull/8', attempts: [] } } as never, 'Fixed')
  const shown = failing([[2, 'failed', 'Fixed', 7, { reason: 'listed reason' }]])
  const at = await page(shown, { storage: new Map([['hide-emails', '1']]), item: async () => ({ status: 200, body: { works: [work] } }) })
  at('#health')
  at.press({ fail: WORK(2) })
  await at.settle()
  assert.deepEqual(at.asked, [`work=${WORK(2)}&from=0`])
  const html = () => at.dialog().innerHTML
  assert.match(text(html()), /Why listed reason .*refused by hidden .*Writing the change : failed .*codex\/1, failed/)
  assert.ok(html().includes('<a href="https://example.com/shop/pull/8">PR 8</a>'), html())
  assert.match(html(), /<details class="work" data-note="work w-0000000000000002" open>/)
  // It stays over a read, and once closed does not come back over another dialog.
  await at.refresh({ dataset: {}, classList: { contains: () => false } })
  assert.match(text(html()), /Writing the change/)
  at.dialog().close()
  at.press({ acc: 'codex/1' })
  await at.refresh({ dataset: {}, classList: { contains: () => false } })
  assert.doesNotMatch(text(html()), /listed reason/)
  const old = await page(shown, { item: async () => ({ status: 200, body: { works: [{ id: WORK(2), failed: 'Tool work_show not found', missing: true }] } }) })
  old('#health')
  old.press({ fail: WORK(2) })
  await old.settle()
  assert.match(old.dialog().innerHTML, /<p class="d">Steps of a Work need a newer release of System than this Host runs \(aaaaaaa\)\.<\/p>/)
})

test('what an older Host lacks is said once in grey words, on Health and where the part would be; another failure stays red', async () => {
  const gone = { failed: 'Tool x not found', missing: true as const }
  const at = await page(made((answer) => { answer.todo.items[0].list = listed([], 2) }, { research: gone, host: gone, workers: gone, works: gone, lists: [['shop', gone]] }))
  const says = (what: string) => `${what} need a newer release of System than this Host runs (aaaaaaa).`
  const health = at('#health')
  assert.ok(health.includes(`<p class="d">${says('Schedules, Accounts, answers of research, lists of Works and whole task lists')}</p>`), health)
  assert.doesNotMatch(health, /class="bad">[^<]*(not found|research|todo)/)
  assert.ok(text(at('#research')).includes(says('Answers of research')))
  assert.ok(text(at('#research')).includes(says('Schedules')))
  assert.ok(text(at('#accounts')).includes(says('Accounts')))
  assert.ok(text(at('#tasks')).includes(says('Whole task lists')))
  assert.ok(text(at('#project-shop')).includes(says('Whole task lists')))
  for (const hash of ['#research', '#accounts', '#tasks']) assert.doesNotMatch(text(at(hash)), /Health says why/, hash)
  const failed = await page(made(undefined, { research: { failed: 'Tool research_list not found' } }))
  assert.match(failed('#health'), /<p class="bad">Answers of research: Tool research_list not found<\/p>/)
  assert.doesNotMatch(text(failed('#research')), /newer release/)
})

test('a view with an error says why, over the last good view and without one', async () => {
  const good = await page({ ...made(), error: 'the <Host> is gone' })
  assert.equal(good.byId('old').hidden, false)
  assert.match(good.byId('old').textContent, /^System could not be read: the <Host> is gone\. This is from 09:00\.$/)
  const none = await page({ error: 'the <Host> is gone' })
  assert.equal(text(none.byId('view').innerHTML), 'System was not read System could not be read: the <Host> is gone. Refresh asks again.')
})

/** A view of the two Schedules of the Host, with the entries of the settings and two kept aside. */
const scheduled = (more: object = {}) => ({
  ...made(undefined, { host: { result: { ...hostStatus(), schedules: [{ name: 'often', nextAt: AT }, { name: 'gone', nextAt: AT }] } } }),
  settings: {
    token: 't1',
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

test('Research shows the cadence of each Schedule, the paused ones as such and the deleted ones folded at the end', async () => {
  const at = await page(scheduled())
  const html = at('#research')
  const shown = text(html)
  for (const said of ['resting Paused since 09:00. Every hour', 'often Every 15 minutes', 'five Every 6 hours', 'morning Daily at 08:00', 'odd Expression Mon *-*-* <b>:00', 'resting Paused', 'Take up again']) assert.ok(shown.includes(said), `${said}: ${shown}`)
  assert.ok(!html.includes('<b>:'), html)
  // The one the Host still reports after it was deleted stands among the deleted alone.
  assert.equal(html.match(/data-sch="gone"/), null)
  assert.match(html, /<details data-note="deleted library"[^>]*>[\s\S]*Put back[\s\S]*<\/details><\/section>/)
  // A Project of the settings, also of one the Host has not read yet.
  assert.match(shown, /library .*morning Daily at 08:00.*Not read by the Host yet/)
  assert.match(text(at('#project-shop')), /often Every 15 minutes/)
  // An expression of the file is text in the dialog and in its field, and so is the name of an entry kept aside.
  assert.match(text(at.press({ sch: 'odd' })), /Mon \*-\*-\* <b>:00/)
  at.press({ sedit: '1' })
  assert.doesNotMatch(at.dialog().innerHTML + at.byId('sact').innerHTML, /<b>:/)
  const aside = ['paused', 'deleted'].map((as) => ({ id: as, name: `<img ${as}>`, project: 'shop', at: '<img at>', as, since: AT }))
  assert.doesNotMatch((await page(scheduled({ aside })))('#research'), /<img/)
})

test('a cadence is said in words where they are true of the expression, and else as it is written behind "Expression"', async () => {
  const entries = Object.entries({
    '*:0/20': 'Every 20 minutes', '*:0/45': 'Expression *:0/45', '*:0/40': 'Expression *:0/40', '*:20/15': 'Expression *:20/15',
    '1/6:30': 'Every 6 hours', '*-*-* 0/13:00:00': 'Every 13 hours from 00:00 to 13:00', '*-*-* 0/5:00:00': 'Every 5 hours from 00:00 to 20:00', '5/3:20': 'Every 3 hours from 05:20 to 23:20',
    '20/1:00': 'Every hour from 20:00 to 23:00', '*-*-* 8/4:00': 'Every 4 hours from 08:00 to 20:00', '6/3:00': 'Every 3 hours from 06:00 to 21:00', '0/3:00': 'Every 3 hours', '25:00': 'Expression 25:00',
    '*-*-* 00..08:20:00': 'Every hour from 00:20 to 08:20', '*-*-* 08..21:40:00': 'Every hour from 08:40 to 21:40', '*-*-* 21..08:40:00': 'Expression *-*-* 21..08:40:00', '23/5:00': 'Expression 23/5:00',
  }).map(([at, said], n) => ({ name: `s${n}`, project: 'shop', workflow: 'sort', at, said }))
  const shown = text((await page(scheduled({ entries, aside: [] })))('#project-shop'))
  for (const { name, said } of entries) assert.ok(shown.includes(`${name} ${said}. `), `${said}: ${shown}`)
  const at = await page(scheduled({ entries: [{ name: 'odd', project: 'shop', workflow: 'research', at: '*-*-* 00..08:20:00' }], aside: [] }))
  at('#research')
  // After a full stop it begins with a capital letter, after a comma not.
  assert.match(text(at.press({ sch: 'odd' })), /odd\. Every hour from 00:20 to 08:20\. /)
  assert.match(text(at.press({ ask: 'shop' })), /odd, every hour from 00:20 to 08:20/)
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
  const at = await page(scheduled(), { schedule: async (body) => {
    sent.push(body)
    if (refuse) return { status: 422, body: { refused: 'the expression never elapses <x>' } }
    return { status: 200, body: body.do === 'check' ? { times: ['2026-01-15T09:05:00.000Z', '2026-01-15T12:05:00.000Z', '2026-01-15T15:05:00.000Z'] } : {} }
  } })
  at('#research')
  at.press({ sch: 'often' })
  assert.match(at.byId('sact').innerHTML, /data-spause[\s\S]*data-sedit[\s\S]*data-sdelete/)
  const form = () => at.byId('sact').innerHTML
  at.press({ sedit: '1' })
  assert.match(form(), /<option value="m15" selected>/)
  assert.match(form(), /id="reports"[^>]*value="4"/)
  const set = (values: Record<string, string>) => { for (const [id, value] of Object.entries(values)) at.byId(id).value = value }
  set({ cad: 'h3', reports: '4' })
  at.press({ scheck: '1' })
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
  for (const [cad, expected] of [['m30', '*-*-* *:05/30:00'], ['h1', '*-*-* *:05:00'], ['h3', '*-*-* 0/3:05:00'], ['daily', '*-*-* 07:45:00'], ['custom', 'Sun 10:00'], ['m15', '*:5/15']] as const) {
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
  for (const [cad, expected] of [['h3', '*-*-* 2/3:00:00'], ['h12', '*-*-* 2/12:00:00'], ['h2', '*-*-* 0/2:00:00']] as const) {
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
  assert.match(text(at.byId('sact').innerHTML), /Questions, its state and its Works stay/)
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
  assert.match(text(at.byId('view').innerHTML), /Not done: the name has an entry again\./)
  at.press({ sch: 'often' })
  at.press({ spause: '1' })
  await at.settle()
  assert.match(text(at.byId('swhy').textContent), /Not done: the name has an entry again\./)
  assert.equal(at.dialog().open, true)

  // A check that the server refuses after it was started again: the page reads the new token by itself.
  Object.assign(view.settings, { token: 't2' })
  answer = { status: 403, body: { refused: 'this page was started again' } }
  at.press({ sedit: '1' })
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
  const read = async () => { at.press({ now: '1' }); await at.settle() }
  const press = async (data: Record<string, string>) => { at.press({ sch: 'often' }); at.press(data); await at.settle() }
  const [one] = view.schedules
  const names = (...list: string[]) => { view.schedules = list.map((name) => ({ ...one!, name })) }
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

test('the two reads after a write count from the end of the read that the write began, however long that takes', async () => {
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
  assert.deepEqual(at.delays.slice(2), [6000, 20000])
  // They read again and begin no further ones.
  const before = at.views()
  await at.later()
  assert.deepEqual([at.views(), at.timers.length], [before + 2, 0])
})

test('a "Not done" goes with the next press, in the page and in the dialog', async () => {
  const at = await page(scheduled(), { schedule: async () => ({ status: 422, body: { refused: 'the settings file changed' } }) })
  at('#research')
  at.press({ sback: 'i1' })
  await at.settle()
  assert.match(text(at.byId('view').innerHTML), /Not done/)
  at.press({ sch: 'often' })
  assert.doesNotMatch(text(at.byId('view').innerHTML), /Not done/)
  at.press({ spause: '1' })
  await at.settle()
  assert.match(at.byId('swhy').textContent, /Not done/)
  at.press({ sedit: '1' })
  assert.equal(at.byId('swhy').textContent, '')
})

test('under a finger or in a narrow window the buttons and fields of the dialog of a Schedule are large', () => {
  const style = /<style>([\s\S]*?)<\/style>/.exec(readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8'))![1]!
  // Without `:has`, which drops the whole rule in a browser that does not know it.
  assert.ok(style.includes('@media(pointer:coarse),(max-width:500px){#sact button,#sact input,#sact select,#sact~.end2 button{min-height:44px;font-size:1rem}}'))
  // And those of its Questions, and of the form of a new one.
  assert.ok(style.includes('@media(pointer:coarse),(max-width:500px){#qlist :is(button,summary),#qlist~.end2 button,#qform :is(button,input,select),#qform~.end2 button{min-height:44px;font-size:1rem}}'))
})

test('the bar at the bottom holds the five pages, each with a drawn icon and its name, and marks the present one', async () => {
  const at = await page(made())
  const bar = () => at.byId('tabs').innerHTML
  const pages = () => [...bar().matchAll(/<a href="#(\w+)"( aria-current="page")?><svg [^>]*aria-hidden="true"[^>]*>(?:<path d="[^"]+"\/>)+<\/svg><span>(\w+)<\/span><\/a>/g)].map(([, to, current, name]) => [to, name, !!current])
  at('#tasks')
  assert.deepEqual(pages(), [['home', 'Home', false], ['tasks', 'Tasks', true], ['research', 'Research', false], ['accounts', 'Accounts', false], ['health', 'Health', false]])
  at('#nothing')
  assert.deepEqual(pages().filter(([, , current]) => current), [['home', 'Home', true]])
  // A Project is none of the five; it stays in the side list, behind "Projects".
  at('#project-shop')
  assert.deepEqual(pages().filter(([, , current]) => current), [])
  assert.equal(at.byId('menu').hidden, false)
  assert.match(at.nav(), /<a class="page" href="#home">Home<\/a>[\s\S]*<a href="#project-shop" aria-current="page">shop<\/a>/)
  // "Projects" opens the side list on a Project: the pages there are not shown on a phone.
  const focused: string[] = []
  at.byId('nav').querySelector = (selector: string) => ({ focus: () => focused.push(selector) })
  let open = false
  Object.assign(at.byId('nav'), { classList: { toggle: (_: string, on: boolean) => (open = on), contains: () => open } })
  Object.assign(at.byId('menu'), { focus: () => focused.push('#menu') })
  const list = () => [open, (at.byId('view') as { inert?: boolean }).inert]
  const tap = (on?: string) => at.emit('click', { closest: (selector: string) => (selector === on ? {} : null) })
  tap('#menu')
  assert.deepEqual(focused, ['a:not(.page)'])
  // A tap on the list leaves it open. Escape closes it, and the focus goes back to its button.
  tap('aside')
  assert.deepEqual(list(), [true, true])
  at.emit('keydown', {}, { key: 'Escape' })
  assert.deepEqual([...list(), focused.splice(1)], [false, false, ['#menu']])
  // A tap outside closes it too.
  tap('#menu')
  tap()
  assert.deepEqual(list(), [false, false])
  focused.splice(1)
  // The focus on a link of the bar stays there over a read.
  at.byId('tabs').querySelector = (selector: string) => ({ focus: () => focused.push(`bar ${selector}`) })
  await at.refresh({ tagName: 'A', dataset: {}, classList: { contains: () => false }, getAttribute: () => '#tasks', closest: (selector: string) => (selector === '#tabs' ? {} : null) })
  assert.deepEqual(focused.slice(1), ['bar a[href="#tasks"]'])
  const bare = await page(made((answer) => { answer.todo.items = []; answer.operator.asked.items = []; answer.running.items = []; answer.pullRequests.items = [] }, { research: { result: { results: [] } } }))
  assert.equal(bare.byId('menu').hidden, !bare.nav().includes('#project-'))
})

test('a view that is being read again is shown with its time and asked for until the new one is in, one request at a time', async () => {
  const shown: any = { ...made(undefined, names({ 'codex/1': { label: 'Old' } })), write: 'made-up', reading: true }
  const gate: { held?: Promise<unknown> } = {}
  const at = await page(shown, { gate })
  const sync = () => at.byId('sync').textContent
  assert.match(sync(), /^Updated \d\d:\d\d · Reading…$/)
  assert.equal(at.timers.length, 1)
  // A press on Refresh meanwhile starts no second round of asking.
  at.press({ now: '1' })
  await at.settle()
  assert.equal(at.timers.length, 1)
  at('#accounts')
  at.press({ acc: 'codex/1' })
  at.dialog().innerHTML = 'as typed'
  // An answer that says nothing new does not draw the page again, so that an open list of a filter stays open.
  at.byId('view').innerHTML = 'as it stands'
  await at.later()
  assert.equal(at.byId('view').innerHTML, 'as it stands')
  assert.equal(at.timers.length, 1)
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
  // A view that is old says so once nothing reads any more.
  shown.at = '2026-01-15T08:00:00.000Z'
  await at.later()
  assert.equal(at.byId('old').hidden, true)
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
  // The new view is drawn, and the rows that scroll inside themselves stay where they were.
  const kept: string[] = []
  for (const row of ['.chips', '.bar']) {
    let reads = 0
    at.found.set(row, { get scrollLeft() { return reads++ ? 0 : 40 }, set scrollLeft(to: number) { kept.push(`${row} ${to}`) } })
  }
  await at.later()
  assert.deepEqual(kept, ['.chips 40', '.bar 40'])
  assert.match(text(at.byId('view').innerHTML), /New Manage/)
  assert.match(sync(), /^Updated \d\d:\d\d$/)
  assert.equal(at.byId('old').hidden, false)
  assert.match(at.byId('old').textContent, /^This is .+ old\.$/)
  assert.deepEqual([at.dialog().open, at.dialog().innerHTML, at.timers.length], [true, 'as typed', 0])
})

test('a column of the board without a task is marked as such', async () => {
  const at = await page(made())
  assert.match(at('#tasks'), /<section class="col none" id="col-stalled">/)
  assert.match(at('#tasks'), /<section class="col" id="col-progress">/)
})

test('on a phone the filters fold behind one button that says how many are set', async () => {
  const at = await page(made())
  const fold = () => /<button class="fold" data-filters="1" aria-expanded="(\w+)">([^<]*)<\/button>/.exec(at.byId('view').innerHTML)!.slice(1)
  at('#tasks')
  assert.deepEqual(fold(), ['false', 'Filters'])
  assert.match(at.byId('view').innerHTML, /<span class="filters"><select id="project"[\s\S]*<select id="when"[\s\S]*?<\/select><\/span>/)
  at.emit('change', { id: 'project', value: 'shop' })
  at.emit('change', { id: 'when', value: 'now' })
  assert.deepEqual(fold(), ['false', 'Filters: 2 set'])
  at.press({ filters: '1' })
  assert.deepEqual(fold(), ['true', 'Filters: 2 set'])
  assert.match(at.byId('view').innerHTML, /<span class="filters open">/)
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(fold(), ['true', 'Filters: 2 set'])
  // A filter that is folded away cannot take the focus after "Clear filters": the button does.
  const focused: string[] = []
  at.byId('view').querySelector = (selector: string) => (selector === 'h1' ? null : Object.assign({ focus: () => focused.push(selector) }, selector === '.bar select' && { offsetParent: null }))
  at.press({ clear: '1' })
  assert.deepEqual(focused, ['.bar select', '.bar .fold'])
})

test('opened from the home screen, a link out of the page opens outside it; in a browser it is left as it is', async () => {
  for (const standalone of [true, false]) {
    const at = await page(made(), { standalone })
    for (const [href, out] of [['https://github.com/example/shop/pull/41', true], ['#tasks', false]] as const) {
      const link: { target?: string; rel?: string; getAttribute(): string } = { getAttribute: () => href }
      at.emit('click', { closest: (selector: string) => (selector === 'a' ? link : null) })
      assert.deepEqual([link.target, link.rel], standalone && out ? ['_blank', 'noopener'] : [undefined, undefined], `${href} ${standalone}`)
    }
  }
})

test('the style for a phone and a finger holds its rules, which no browser of these tests can see', () => {
  const source = readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8')
  assert.match(source, /<meta name="viewport" content="width=device-width,viewport-fit=cover">/)
  for (const [name, content] of [['theme-color', '#faf9f5" media="(prefers-color-scheme: light)'], ['theme-color', '#262624" media="(prefers-color-scheme: dark)'], ['apple-mobile-web-app-capable', 'yes'], ['apple-mobile-web-app-title', 'System'], ['apple-mobile-web-app-status-bar-style', 'default']]) assert.ok(source.includes(`<meta name="${name}" content="${content}">`), name)
  const style = /<style>([\s\S]*?)<\/style>/.exec(source)![1]!
  /** The lines of the rules under one query. */
  const under = (query: string) => {
    const from = style.indexOf(`@media ${query}{\n`)
    assert.ok(from >= 0, query)
    return style.slice(from, style.indexOf('\n}', from))
  }
  const phone = under('(max-width:820px),(max-height:500px) and (pointer:coarse)')
  for (const rule of [
    'body{display:block}', 'aside{display:none;', 'aside.open{display:block}', 'aside a.page{display:none}', '#menu{display:block}',
    '#tabs{display:flex;position:fixed;', 'padding:0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)',
    'main{padding:20px max(16px,env(safe-area-inset-right)) calc(80px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}',
    'top:0;padding-top:max(12px,env(safe-area-inset-top))', '#tabs a[aria-current]{color:var(--ink);font-weight:700;box-shadow:inset 0 3px var(--clay)}',
    'html:has(dialog[open]),html:has(dialog[open]) body{overflow:hidden}', 'dialog{margin:auto 0 0;width:100%;max-width:100%;', 'max-height:calc(100dvh - env(safe-area-inset-top) - 24px)', 'overscroll-behavior:contain;overflow:hidden auto}',
    'dialog>h2:first-child{position:sticky;top:0;', 'max-height:30dvh;overflow:auto', 'dialog[open]{display:flex;flex-direction:column}', 'dialog>*{flex:none}', 'dialog>.end2{order:-1;align-self:flex-end;position:sticky;top:0;height:0;', 'padding:16px calc(80px + max(16px,env(safe-area-inset-right))) 10px max(16px,env(safe-area-inset-left))', 'calc(16px + env(safe-area-inset-bottom)) max(16px', 'dialog .act{position:sticky;bottom:calc(-16px - env(safe-area-inset-bottom));',
    '.qh,.home>.quota .q{display:grid;grid-template-columns:', '.w:not(.x) .wn,.rw{position:absolute;width:1px;height:1px;overflow:hidden;', '.fold{display:inline-block}', '.filters{display:none}', '.filters.open{display:grid;', '.bar{flex-wrap:nowrap;overflow-x:auto;', '.bar:has(.filters.open){flex-wrap:wrap}', '.bar>:not(.filters){flex:none}', '.bar>.d{order:2}', '.bar button{padding-left:10px;padding-right:10px}', '#tabs a{flex:1;', '#tabs svg{width:22px;', 'dialog .act button{width:100%}', 'padding:10px 0 calc(10px + env(safe-area-inset-bottom));max-width:none;',
  ]) assert.ok(phone.includes(rule), rule)
  const finger = under('(pointer:coarse)')
  for (const rule of [
    'button,select,input,aside a,:is(#view,#dlg) summary{min-height:44px}', '.seg button{min-height:44px}', ':is(#view,#dlg) a[href]{display:inline-flex;align-items:center;min-height:44px;min-width:44px}',
    'aside a{align-items:center}', '.work details summary{padding:10px 0}',
  ]) assert.ok(finger.includes(rule), rule)
  // A field is at least 16 px at every width, so that Safari does not zoom in on it.
  assert.ok(style.includes('select{font-size:1rem;') && style.includes('input{font:400 1rem system-ui'))
  // An empty column of the board leaves its width to the others.
  assert.ok(style.includes('@media(min-width:821px){.board{display:flex}.col{flex:1 1 0}.col.none{flex:none}.col.none .ch{white-space:nowrap}}'))
  // What must not break, and the names over the columns of Quota, which only a phone has.
  assert.ok(style.includes('\n.keep{white-space:nowrap}') && style.includes('\n.qh{display:none}'))
  // Outside those queries the folded filters are the plain row, and the bar is not there.
  assert.ok(style.includes('\n.filters{display:contents}.fold,#tabs{display:none}'))
})

test('Research has a button to ask a question for each Project, whose form sends what was typed and keeps it when refused', async () => {
  const sent: any[] = []
  let answer: { status: number; body: object } = { status: 422, body: { refused: 'goal: empty <x>' } }
  let release: (() => void) | undefined
  let held: Promise<void> | undefined
  const at = await page(scheduled(), { schedule: async (body) => {
    sent.push(body)
    await held
    return body.do === 'check' ? { status: 200, body: { times: [AT] } } : answer
  } })
  const research = at('#research')
  for (const project of ['shop', 'library']) assert.equal(research.split(`data-ask="${project}"`).length, 2, project)
  assert.match(text(research), /Ask a question/)
  const form = at.press({ ask: 'shop' })
  assert.match(text(form), /The text goes to outside websites, so put nothing private in it\./)
  // What need not be filled in stands there, and is right as it is.
  assert.match(form, /id="qevidence"[^>]*>Official documentation[^<]+<\/textarea>/)
  assert.match(form, /id="qcontext"[^>]*>This brief is complete: you have no access to any file of the asker beyond the public pages named here\.<\/textarea>/)
  assert.match(form, /id="qconstraints"[^>]*>Cite only pages you opened[\s\S]*700 words[\s\S]*<\/textarea>/)
  for (const id of ['qtitle', 'qgoal', 'qdecides']) assert.match(form, new RegExp(`id="${id}"(?:(?!>)[\\s\\S])*>(</textarea>)?<`), id)
  // The research Schedules of the Project, and a new one.
  assert.match(form, /<select id="qin"><option value="often">often[^<]*<\/option><option value="">A new Schedule<\/option><\/select>/)
  assert.match(form, /id="qnew" hidden/)
  const set = (values: Record<string, string>) => { for (const [id, value] of Object.entries(values)) at.byId(id).value = value }
  const typed = { qtitle: 'Which?', qgoal: 'Open it.', qdecides: 'That.', qevidence: 'Manuals.', qcontext: 'Alone.', qconstraints: 'Short.', qin: 'often' }
  set(typed)
  at.byId('dlg').innerHTML = 'as typed'
  at.press({ qsend: 'shop' })
  await at.settle()
  const brief = { title: 'Which?', goal: 'Open it.', decides: 'That.', evidence: 'Manuals.', context: 'Alone.', constraints: 'Short.' }
  assert.deepEqual(sent, [{ token: 't1', do: 'ask', project: 'shop', schedule: 'often', ...brief }])
  assert.equal(at.byId('swhy').textContent, 'Not done: What to look at: empty <x>.')
  assert.equal(at.byId('dlg').innerHTML, 'as typed')

  // A new Schedule, at a picked cadence; the fields of the other choice are not drawn anew.
  for (const [value, hidden] of [['often', true], ['', false]] as const) {
    at.emit('change', { id: 'qin', value, dataset: {} })
    assert.equal(at.byId('qnew').hidden, hidden, value)
  }
  set({ qin: '' })
  for (const [cad, time, expr, expected] of [['h3', '08:00', '', '*-*-* 0/3:00:00'], ['daily', '07:45', '', '*-*-* 07:45:00'], ['custom', '', ' Sun 10:00 ', 'Sun 10:00']] as const) {
    set({ qname: ' retries ', cad, time, expr })
    at.press({ qsend: 'shop' })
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
  at.press({ qsend: 'shop' })
  at.press({ qsend: 'shop' })
  release!()
  await at.settle()
  assert.equal(sent.length, before + 1)
  assert.match(text(at.dialog().innerHTML), /Question added.*Schedule <i> fires next at 09:00\. 2 Questions stand before it in its turn\./)
  assert.ok(!at.dialog().innerHTML.includes('<i>'))
  answer = { status: 200, body: { name: 'often', before: 1 } }
  at.press({ ask: 'shop' })
  at.press({ qsend: 'shop' })
  await at.settle()
  assert.match(text(at.dialog().innerHTML), /fires next at an unknown time\. 1 Question stands before it/)
  answer = { status: 200, body: { name: 'often', at: AT, before: 0 } }
  at.press({ ask: 'shop' })
  at.press({ qsend: 'shop' })
  await at.settle()
  assert.match(text(at.dialog().innerHTML), /fires next at 09:00 and asks it then, unless its last Work still runs\./)
})

test('a Project without a research Schedule is asked for a new one, and without the token nothing is asked', async () => {
  const at = await page(scheduled({ entries: [{ name: 'five', project: 'shop', workflow: 'sort', at: 'daily' }], aside: [] }))
  at('#research')
  const form = at.press({ ask: 'shop' })
  assert.match(form, /<select id="qin"><option value="">A new Schedule<\/option><\/select>/)
  assert.doesNotMatch(form, /id="qnew" hidden/)
  for (const view of [scheduled({ token: undefined }), made()]) assert.doesNotMatch((await page(view))('#research'), /data-ask/)
})

test('the dialog of a Schedule lists its Questions, rests and wakes one, and says why not', async () => {
  const sent: any[] = []
  let answer: { status: number; body: object } = { status: 200, body: {} }
  let listing: object = { questions: [{ file: 'b.yml', title: '<b>bold</b> a@example.com' }, { file: 'a.yml', title: 'second' }, { file: '<c>.yml', why: 'is not a YAML map' }], resting: [{ file: 'r.yml', title: 'rests' }, { file: 's.yml', why: 'is not a file' }], more: 3 }
  const asked: (string | null)[] = []
  const at = await page(scheduled(), { schedule: async (body) => (sent.push(body), answer), questions: async (name) => (asked.push(name), listing) })
  at('#research')
  at.press({ sch: 'often' })
  await at.settle()
  assert.deepEqual(asked, ['often'])
  const list = () => at.byId('qlist').innerHTML
  assert.match(text(list()), /<b>bold<\/b> a@example\.com Rest second Rest <c>\.yml is not a YAML map 3 more not shown\. 2 resting rests Wake s\.yml is not a file Wake/)
  assert.ok(!/<b>|<c>/.test(list()), list())
  assert.match(list(), /<details[^>]*><summary>2 resting<\/summary>/)
  assert.doesNotMatch(list(), /<details[^>]* open/)

  at.press({ qrest: 'b.yml' })
  listing = { questions: [{ file: 'a.yml', title: 'second' }], resting: [] }
  await at.settle()
  assert.deepEqual(sent, [{ token: 't1', do: 'rest', name: 'often', file: 'b.yml' }])
  assert.equal(at.dialog().open, true)
  assert.match(text(list()), /^second Rest$/)
  answer = { status: 422, body: { refused: 'the last Question of a Schedule cannot rest: pause the Schedule instead' } }
  at.press({ qrest: 'a.yml' })
  await at.settle()
  assert.equal(at.byId('swhy').textContent, 'Not done: the last Question of a Schedule cannot rest: pause the Schedule instead.')
  at.press({ qwake: 'r.yml' })
  await at.settle()
  assert.deepEqual(sent.at(-1), { token: 't1', do: 'wake', name: 'often', file: 'r.yml' })

  // With emails hidden, a title holds none; without the token there is no button.
  const hidden = await page(scheduled({ token: undefined }), { storage: new Map([['hide-emails', '1']]), questions: async () => ({ questions: [{ file: 'b.yml', title: 'ask a@example.com' }], resting: [] }) })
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

test('a refusal of a Question stands in the middle of the dialog, at the field it names, in the words of the form', async () => {
  let why = ''
  const at = await page(scheduled(), { schedule: async () => ({ status: 422, body: { refused: why } }), questions: async () => ({ questions: [{ file: 'a.yml', title: 'a' }], resting: [] }) })
  at('#research')
  at.press({ ask: 'shop' })
  const seen: string[] = []
  const stand = (id: string) => Object.assign(at.byId(id), { focus: (options: object) => seen.push(`focus ${id} ${JSON.stringify(options)}`), append: () => seen.push(`in ${id}`), before: () => seen.push(`before ${id}`) })
  Object.assign(at.byId('swhy'), { scrollIntoView: (options: object) => seen.push(`scroll ${JSON.stringify(options)}`) })
  for (const id of ['fqgoal', 'qgoal', 'qact', 'qname', 'fqname', 'expr', 'fexpr', 'time', 'ftime', 'cad', 'fcad']) stand(id)
  const refused = async (answer: string, cad = 'h3') => {
    why = answer
    at.byId('cad').value = cad
    seen.length = 0
    at.press({ qsend: 'shop' })
    await at.settle()
    return [at.byId('swhy').textContent, ...seen]
  }
  const centred = 'scroll {"block":"center"}'
  const at_ = (id: string, field = `f${id}`) => [`in ${field}`, `focus ${id} {"preventScroll":true}`, centred]
  assert.deepEqual(await refused('goal: empty; decides: empty'), ['Not done: What to look at: empty; What the answer decides: empty.', ...at_('qgoal', 'fqgoal')])
  assert.deepEqual(await refused('Schedule No Good: name must be 1 to 40'), ['Not done: Name of the new Schedule: must be 1 to 40.', ...at_('qname', 'fqname')])
  for (const [cad, word, id] of [['custom', 'Expression', 'expr'], ['daily', 'At', 'time'], ['h3', 'How often', 'cad']] as const) assert.deepEqual(await refused('at: wrong', cad), [`Not done: ${word}: wrong.`, ...at_(id)], cad)
  // One that names no field stands before the button.
  assert.deepEqual(await refused('the settings file was changed'), ['Not done: the settings file was changed.', 'before qact', centred])
  // A rest that is refused, too.
  at.press({ sch: 'often' })
  await at.settle()
  seen.length = 0
  at.press({ qrest: 'a.yml' })
  await at.settle()
  assert.ok(seen.includes(centred), seen.join())
})

test('without an answer the page does not say that a press on the Questions was not done', async () => {
  let answer: () => Promise<{ status: number; body: object }> = async () => { throw new TypeError('lost') }
  const at = await page(scheduled(), { schedule: () => answer(), questions: async () => ({ questions: [{ file: 'a.yml', title: 'a' }], resting: [] }) })
  at('#research')
  const unknown = (why: string) => `It is not known whether this was done: ${why}. Pressing again, with nothing changed, adds nothing twice.`
  at.press({ ask: 'shop' })
  for (const [lost, why] of [[answer, 'the dashboard did not answer'], [async () => ({ status: 502, body: {} }), 'the dashboard answered 502'], [async () => ({ status: 200, body: null as never }), 'the dashboard answered 200']] as const) {
    answer = lost
    at.press({ qsend: 'shop' })
    await at.settle()
    assert.equal(at.byId('swhy').textContent, unknown(why))
  }
  answer = async () => { throw new TypeError('lost') }
  at.press({ sch: 'often' })
  await at.settle()
  at.press({ qrest: 'a.yml' })
  await at.settle()
  assert.equal(at.byId('swhy').textContent, unknown('the dashboard did not answer'))
  // With the dialog closed before the answer it is said in the page, until the next press.
  at.press({ ask: 'shop' })
  at.press({ qsend: 'shop' })
  at.dialog().close()
  await at.settle()
  assert.match(at.byId('view').innerHTML, /class="bad" role="status">It is not known whether/)
  at.press({ now: '1' })
  assert.doesNotMatch(at.byId('view').innerHTML, /It is not known whether/)
})

test('one rest or wake is sent at a time, the fold stays as it was and the focus stays in the dialog', async () => {
  const sent: any[] = []
  let answer: { status: number; body: object } = { status: 200, body: {} }
  let rows = ['a.yml', 'b.yml', 'c.yml']
  let resting = ['r.yml']
  let release: (() => void) | undefined
  let held: Promise<void> | undefined
  const at = await page(scheduled(), { schedule: async (body) => (sent.push(body), answer), questions: async () => (await held, { questions: rows.map((file) => ({ file, title: file })), resting: resting.map((file) => ({ file, title: 'r' })) }) })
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
      return [...list.innerHTML.matchAll(new RegExp(`data-${name}="([^"]*)"`, 'g'))].map(([, file]) => ({ dataset: { [name]: file! }, focus: () => focused.push(file!) }))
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

test('what was typed for a Project is in the form again after it is closed, until the Question is added', async () => {
  let answer: { status: number; body: object } = { status: 422, body: { refused: 'no' } }
  let held: Promise<void> | undefined
  const at = await page(scheduled(), { schedule: async () => (await held, answer) })
  at('#research')
  at.press({ ask: 'shop' })
  const typed = { qtitle: 'A "long" <title>', qgoal: 'A long goal.', qin: '', qname: 'retries', cad: 'daily', time: '07:45', expr: 'Sun' }
  for (const [id, value] of Object.entries(typed)) at.emit('input', { id, value, dataset: {} })
  at.dialog().close()
  // Neither another Project's form nor the cadence of another dialog takes it.
  assert.doesNotMatch(at.press({ ask: 'library' }), /long|retries/)
  at.press({ ask: 'shop' })
  at.press({ sch: 'often' })
  at.emit('input', { id: 'cad', value: 'm15', dataset: {} })
  const form = at.press({ ask: 'shop' })
  for (const expected of [/id="qtitle" autocomplete="off" value="A &#34;long&#34; &#60;title&#62;"/, /id="qgoal" rows="4">A long goal\.</, /<option value="" selected>A new Schedule/, /id="qnew">/, /value="retries"/, /value="daily" selected/, /id="ftime"><label/, /value="07:45"/, /id="fexpr" hidden/, /id="expr" autocomplete="off" value="Sun"/]) assert.match(form, expected)
  at.press({ qsend: 'shop' })
  await at.settle()
  assert.match(at.press({ ask: 'shop' }), /A long goal/)
  answer = { status: 200, body: { name: 'retries', before: 0 } }
  at.press({ qsend: 'shop' })
  await at.settle()
  assert.doesNotMatch(at.press({ ask: 'shop' }), /A long goal|retries/)
  // What is typed while a Question is sent is not that Question.
  let release!: () => void
  held = new Promise<void>((resolve) => (release = resolve))
  at.press({ qsend: 'shop' })
  at.press({ ask: 'shop' })
  at.emit('input', { id: 'qgoal', value: 'The next one.', dataset: {} })
  release()
  await at.settle()
  assert.match(at.press({ ask: 'shop' }), /The next one\./)
})

test('the fields of a new Question take the width of the dialog', () => {
  const style = /<style>([\s\S]*?)<\/style>/.exec(readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8'))![1]!
  assert.match(style, /\.field\{[^}]*max-width:none/)
})

test('a running Work says its step in words and that the Work, not the step, began then, and a Project page does not name itself again', async () => {
  const research = researchList()
  const view = made((answer) => { answer.running.items[0].admittedAt = '2026-01-15T08:34:00.000Z' }, { research: { result: research }, shown: [[RUNNING, { result: workShow(RUNNING, [['reports-1.report', 'running', [['running', 'codex/1']]]]) }]] })
  const at = await page(view)
  assert.match(text(at()), /The export command writes CSV Report, lane 1, the Work began 26 min ago, shop codex\/1/)
  const own = text(at('#project-shop'))
  assert.match(own, /The export command writes CSV Report, lane 1, the Work began 26 min ago codex\/1/)
  assert.match(own, /How do shops round tax\? Once, on the total\. Evidence found, asked at /)
  assert.match(text(at('#research')), /shop, evidence found, asked at /)
})

test('the most common reasons read as words, only those that came twice, and a long one is cut at a word', async () => {
  const group = (reason: string, count: number) => ({ class: 'check-failed', reason, count, works: { items: [], omitted: 0 } })
  const health = async (...groups: object[]) => text(/<h2>Most common reasons<\/h2>([\s\S]*?)<\/section>/.exec((await page(made((answer) => { answer.ended.failures.items = groups })))('#health'))![1]!)
  assert.equal(await health(group('the Check failed on commit <commit> of <work> at <time>, exit status <number>, Work <work>, its output: <artifact>', 3), group('once only', 1)), 'the Check failed on a commit of a Work at a time, exit status N, a Work, its output: an Artifact 3 times')
  assert.equal(await health(group(`${'word '.repeat(59)}abcdefgh tail`, 2)), `${'word '.repeat(59).trim()}… The whole reason ${'word '.repeat(59)}abcdefgh tail 2 times`)
  assert.equal(await health(group('x'.repeat(400), 2)), `${'x'.repeat(300)}… The whole reason ${'x'.repeat(400)} 2 times`)
  assert.equal(await health(group('x'.repeat(300), 2)), `${'x'.repeat(300)} 2 times`)
  assert.equal(await health(group('once only', 1)), 'No reason came twice.')
})

test('Accounts says why a window is missing, and when a number was read of an Account whose quota is not known', async () => {
  const at = await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, { workers: { result: accounts() } }))
  at('#accounts')
  assert.match(text(at.press({ acc: 'muse-website/1' })), /^muse-website\/1 Quota read at 09:00 Running/)
  assert.match(text(at.press({ acc: 'kimi-website/1' })), /^kimi-website\/1 Quota not known Running/)
  assert.match(text(at('#accounts')), /kimi-website\/1 Manage Gives no number/)
  const workers = accounts()
  workers.workers.find((one: any) => one.ref === 'muse-website/1').quota = { observedAt: AT, windows: { seven_day: { percentUsed: 5 } } }
  const bare = await page(made((answer) => { answer.accounts.items = [] }, { workers: { result: workers } }))
  assert.match(text(bare('#accounts')), /Weekly limit Read at 09:00 5% used/)
})

test('a Schedule with only troubles is counted on Health, and one kept aside is not', async () => {
  const trouble = [{ kind: 'failing' as const, since: AT, message: 'two failed' }]
  const at = await page(made(undefined, { host: { result: { ...hostStatus(), schedules: [{ name: 'held', reason: 'calendar' }, { name: 'troubled', trouble }, { name: 'fine' }] } } }))
  assert.ok(looks(at('#health')).includes('2 Schedules report a problem #research'))
  const view = scheduled()
  view.schedules = [{ name: 'gone', nextAt: AT, reason: 'calendar', troubles: [] }] as never
  assert.doesNotMatch(text((await page(view))('#health')), /reports? a problem/)
})

test('a Schedule whose only red line is that the last question failed is counted on Health, and one kept aside is not', async () => {
  const view = scheduled()
  view.schedules = [{ name: 'often', nextAt: AT, troubles: [], last: 'failed' }, { name: 'five', nextAt: AT, troubles: [], last: 'succeeded' }, { name: 'gone', nextAt: AT, troubles: [], last: 'failed' }] as never
  const at = await page(view)
  assert.ok(looks(at('#health')).includes('1 Schedule reports a problem #research'))
  assert.equal(at('#research').match(/class="bad">The last question failed</g)?.length, 1)
})

test('before a paused Schedule is taken up, the page says that it asks at once when its stored time has passed, and else when', async () => {
  const paused = (name: string, due?: string) => ({ id: name, name, project: 'shop', workflow: 'research', at: 'hourly', as: 'paused', since: AT, ...(due ? { due } : {}) })
  const aside = [paused('passed', '2026-01-15T08:00:00Z'), paused('now', AT), paused('coming', '2026-01-15T10:00:00Z'), paused('unknown'), { ...paused('gone', '2026-01-15T08:00:00Z'), as: 'deleted' },
    { ...paused('pending', '2026-01-15T10:00:00Z'), pending: true }, { ...paused('overdue', '2026-01-15T08:00:00Z'), pending: true }, { ...paused('failed', '2026-01-15T10:00:00Z'), retry: true }, { ...paused('timeless'), retry: true }]
  const html = (await page(scheduled({ aside })))('#project-shop')
  const row = (name: string) => text(html.split('<div class="li">').find((part) => part.startsWith(`<div>${name}<br>`))!.split('</button>')[0]!)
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
  view.schedules = [{ name: 'often', nextAt: AT, reason: `Firing refused until 2026-01-14T07:30:00.000Z for ${work}`, troubles: [`2 consecutive Firings skipped while Work ${work} runs. Due 2026-01-15T08:00:00Z, not 2026-99-99T00:00:00Z.`] }] as never
  const at = await page(view)
  const said = [text(at('#research')), text(at.press({ sch: 'often' }))]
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

test('a time in a reason of a Work is said as the page says times', async () => {
  const at = await page(failing([[1, 'failed', 'A', 5, { reason: 'stopped at 2026-01-14T07:30:00.000Z' }]]))
  assert.match(failedPart(at('#health')), /stopped at 07:30, 14 Jan/)
  assert.match(text(at.press({ fail: WORK(1) })), /Why stopped at 07:30, 14 Jan/)
})

test('a group of Accounts says how many Works run, Delete names no file, and a line of Health names an operation in words', async () => {
  const at = await page(made(undefined, { shown: [[RUNNING, { failed: 'no answer' }]], lists: [['shop', { failed: 'late' }]], worksShort: 'late' }))
  const health = text(at('#health'))
  for (const line of ['Steps of a Work (The export command writes CSV): no answer', 'Whole task lists (shop): late', 'Lists of Works, further pages: late']) assert.ok(health.includes(line), `${line}: ${health}`)
  assert.doesNotMatch(health, /work\.|todo\./)
  const busy = await page(made(undefined, { shown: [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }]] }))
  assert.match(text(busy('#accounts')), /1 account, 1 Work running/)
  // One Work with a place on two Accounts of a group is one Work.
  const two = await page(made((answer) => { answer.accounts.items = [] }, { workers: { result: accounts() }, shown: [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'codex/1'], ['running', 'codex/2']]]]) }]] }))
  assert.match(text(two('#accounts')), /Codex 2 accounts, 1 Work running/)
  const schedules = await page(scheduled())
  schedules('#research')
  schedules.press({ sch: 'often' })
  schedules.press({ sdelete: '1' })
  assert.match(text(schedules.byId('sact').innerHTML), /^Delete this Schedule\? It is kept aside and can be put back from this page, and its Questions, its state and its Works stay\./)
})

test('the dialog of a failed Work gives 600 characters of its reason, its row 300', async () => {
  const at = await page(failing([[1, 'failed', 'A', 5, { reason: 'y'.repeat(700) }]]))
  assert.doesNotMatch(at('#health'), /y{301}/)
  const why = /<h2>Why<\/h2><p class="wrap">(y*…?)<\/p>/.exec(at.press({ fail: WORK(1) }))![1]
  assert.equal(why, `${'y'.repeat(600)}…`)
})

test('a failed Work whose task is done, or that a later repair put right, is settled: it leaves the count and stands apart', async () => {
  const works: Listed[] = [[1, 'failed', 'Done by hand', 5], [2, 'failed', 'First try', 5], [3, 'succeeded', 'Repair of it', 6], [4, 'failed', 'Open', 5], [5, 'failed', 'Early', 5], [6, 'succeeded', 'Repair before', 4]]
  const items = [
    item('done', { state: 'done', because: `done on 2026-01-16, says the list; its last Work ${WORK(1)} failed`, works: [{ id: WORK(1), workflow: 'development', status: 'failed' }] }),
    item('other', { state: 'in progress', works: [
      { id: WORK(3), workflow: 'development', status: 'succeeded', repairs: WORK(2) }, { id: WORK(2), workflow: 'development', status: 'failed' },
      { id: WORK(4), workflow: 'development', status: 'failed' }, { id: WORK(6), workflow: 'development', status: 'succeeded', repairs: WORK(5) },
    ] }),
  ]
  const change = (answer: any) => { answer.todo.items = [{ project: 'shop', list: listed([]) }] }
  const answers: Partial<Answers> = { lists: [['shop', { result: { project: 'shop', items } as never }]] }
  const ended = (answer: any) => { change(answer); answer.ended.latest.items = [latestOf(1, 'Done by hand')] }
  const at = await page(failing(works, ended, answers))
  const part = failedPart(at('#health'))
  assert.match(part, /^Not succeeded since Open Failed [^·]*· shop, began 05:00 reason 4 Early Failed · shop, began 05:00 reason 5 Settled since /)
  assert.match(part, /First try Failed · shop, began 05:00, repaired later reason 2/)
  assert.match(part, /Done by hand Failed · shop, began 05:00, its task is done reason 1/)
  assert.equal(sinceThen(at), '2')
  // With nothing open, not all of them succeeded.
  const all = await page(failing(works.slice(0, 3), ended, answers))
  assert.equal(sinceThen(all), 'nothing')
  // A repair whose publication is still open runs: the work lists and `status` say so, `work.list` does not.
  const open = [item('other', { state: 'in progress', works: [{ id: WORK(3), workflow: 'development', status: 'running', repairs: WORK(2) }] })]
  const publishing = await page(failing(works.slice(1, 3), change, { lists: [['shop', { result: { project: 'shop', items: open } as never }]] }))
  assert.doesNotMatch(failedPart(publishing('#health')), /Settled since|repaired later/)
  const told = await page(failing(works.slice(1, 3), (answer) => { change(answer); answer.running.items = [{ id: WORK(3), title: 'Repair of it', workflow: 'development', project: 'shop', admittedAt: AT }] }, answers))
  assert.doesNotMatch(failedPart(told('#health')), /Settled since|repaired later/)
  // A repair that was not published repairs nothing.
  const unsent = await page(failing(works.slice(1, 3), (answer) => { change(answer); answer.ended.submitted.notPublished = 1; answer.ended.latest.items = [latestOf(3, 'Repair of it', 'not-published')] }, answers))
  assert.doesNotMatch(failedPart(unsent('#health')), /Settled since|repaired later/)
  // While `status` counts an unpublished Work that is not here, the repair may be it.
  const unpublished = await page(failing(works.slice(1, 3), (answer) => { change(answer); answer.ended.submitted.notPublished = 1 }, answers))
  assert.doesNotMatch(failedPart(unpublished('#health')), /Settled since/)
})

test('a done task settles a failed Work only where it is known to have failed before the task was marked done', async () => {
  const works: Listed[] = [[1, 'failed', 'Last, later', 5], [2, 'failed', 'Last, same day', 5], [3, 'failed', 'Later, not last', 5], [4, 'failed', 'Same day, not last', 5], [5, 'failed', 'Ended later', 5, { admittedAt: '2026-01-13T05:00:00.000Z' }], [6, 'failed', 'Merged', 5], [7, 'failed', 'Two times', 6], [8, 'failed', 'Two times', 5], [9, 'failed', 'No end time', 5]]
  const done = (id: string, because: string, ...works: number[]) => item(id, { state: 'done', because, works: works.map((n) => ({ id: WORK(n), workflow: 'development', status: 'failed' })) })
  const failed = (day: string, n: number) => `done on 2026-01-${day}, says the list; its last Work ${WORK(n)} failed`
  const items = [done('a', failed('14', 1), 1), done('b', failed('15', 2), 2), done('c', 'done on 2026-01-14, says the list', 3), done('d', 'done on 2026-01-15, says the list', 4), done('e', 'done on 2026-01-14, says the list', 5), done('f', '#1 is merged, the last on 2026-01-15', 6), done('g', 'done on 2026-01-16, says the list', 7), done('h', 'done on 2026-01-16, says the list', 9)]
  const change = (answer: any) => {
    answer.todo.items = [{ project: 'shop', list: listed([]) }]
    // The Host gives the end of each of these, on the 15th, and of the last one none.
    answer.ended.latest.items = works.slice(0, -1).map(([n, , title]) => latestOf(n, title))
  }
  const at = await page(failing(works, change, { lists: [['shop', { result: { project: 'shop', items } as never }]] }))
  const [open, settled] = failedPart(at('#health')).split('Settled since ')
  for (const title of ['Last, later', 'Last, same day', 'Later, not last', 'Ended later', 'Two times Failed 2 times', 'No end time']) assert.ok(open!.includes(title), `${title}: ${open}`)
  for (const title of ['Same day, not last', 'Merged']) assert.ok(settled!.includes(title), `${title}: ${settled}`)
  // One of the two of a row is settled and one not: the row is not.
  assert.doesNotMatch(settled!, /Two times/)
  assert.equal(sinceThen(at), '6')
})

test('a refusal that names the chosen Schedule stands at "When", and one that comes over another dialog is said on Research', async () => {
  let why = 'Schedule often: name must be 1 to 40'
  let held: Promise<void> | undefined
  const gone = new Set<string>()
  const at = await page(scheduled(), { gone, schedule: async () => (await held, { status: 422, body: { refused: why } }) })
  at('#research')
  at.press({ ask: 'shop' })
  const seen: string[] = []
  Object.assign(at.byId('fqin'), { append: () => seen.push('at When') })
  at.byId('qin').value = 'often'
  at.press({ qsend: 'shop' })
  await at.settle()
  assert.deepEqual([at.byId('swhy').textContent, seen], ['Not done: Name of the chosen Schedule: must be 1 to 40.', ['at When']])
  at.byId('qin').value = ''
  at.byId('cad').value = 'daily'
  why = 'at: wrong'
  let release!: () => void
  held = new Promise<void>((resolve) => (release = resolve))
  at.press({ qsend: 'shop' })
  at.press({ sch: 'often' })
  gone.add('cad')
  release()
  await at.settle()
  assert.match(text(at('#research')), /Not done: At: wrong\./)
})

test('a new Schedule whose directory already holds Questions says how many it asks too', async () => {
  let there: number | undefined = 2
  const at = await page(scheduled(), { schedule: async () => ({ status: 200, body: { name: 'retries', at: AT, before: 0, ...(there ? { there } : {}) } }) })
  at('#research')
  for (const [held, says] of [[2, / still runs\. Its directory already held 2 Questions, which it asks too\./], [1, /held 1 Question, which/], [undefined, /still runs\.( Close)?$/]] as const) {
    there = held
    at.press({ ask: 'shop' })
    at.press({ qsend: 'shop' })
    await at.settle()
    assert.match(text(at.dialog().innerHTML), says)
  }
})

/** The HTML of one section of Home, by its class: what stands from it to the next one. */
const part = (html: string, name: string) => new RegExp(`<section class="${name}">([\\s\\S]*?)</section>`).exec(html)?.[1] ?? ''
const quiet = (answer: any) => {
  answer.operator = { signedOut: { items: [], omitted: 0 }, asked: { items: [], omitted: 0 } }
  answer.accounts.items = []
  answer.pullRequests.items[0].open.items = []
  answer.running.items = []
  answer.ended.schedules.succeeded = 0
}
const noAccounts: Partial<Answers> = { workers: { result: { workers: [] } } }
const pullOf = (number: number, more: object = {}) => ({ number, title: `Pull ${number}`, url: `https://github.com/example/shop/pull/${number}`, draft: false, checks: 'passed' as const, ...more })

test('For you holds the questions, the signed-out Accounts and a fold of the ready pull requests, and the heading counts what is asked', async () => {
  const shown = made((answer) => {
    answer.pullRequests.items = [{ repository: 'example/shop', open: { omitted: 0, items: [
      pullOf(1, { draft: true }), pullOf(2, { checks: 'failing' }), pullOf(3, { checks: 'pending' }), pullOf(4, { checks: 'none' }),
      pullOf(5), pullOf(6),
    ] } }]
    answer.todo.items = [{ project: 'shop', list: listed([item('a', { state: 'in progress' })]) }]
  }, {
    // PR 5 is what a running Work publishes, PR 6 is read by a review that runs.
    shown: [[RUNNING, { result: { ...workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]), publication: { number: 5, url: 'https://github.com/example/shop/pull/5', attempts: [] } } as any }]],
    lists: [['shop', { result: { project: 'shop', doneEarlier: 0, items: [{ id: 'a', title: 'a', when: 'now', state: 'in progress', because: `${RUNNING} runs; #5 is open`, works: [{ id: RUNNING, workflow: 'development', status: 'running' }], pulls: [{ repository: 'example/shop', number: 5, state: 'open' }] }] } }]],
    works: { result: { works: [{ id: SECOND, status: 'running', workflow: 'review', admittedAt: AT, reviews: { number: 6, url: 'https://github.com/example/shop/pull/6' } }] } },
  })
  const at = await page({ ...shown, approve: { repository: 'example/shop', token: 'made-up' } })
  const home = at()
  const you = part(home, 'you')
  assert.match(text(home), /^2 things wait for you /)
  // Below what is asked, one closed fold with the ready ones.
  // A question with "Review" in its row is answered in the chat all the same, and the button is not left out of it.
  assert.match(text(part((await page({ ...made((answer) => { answer.operator.asked.items[0].text = 'Merge #41?' }), approve: { repository: 'example/shop', token: 'made-up' } }))(), 'you')), /^For you You answer a question in your chat with the Coordinator\. Review opens its pull request here\. /)
  assert.doesNotMatch(text(you), /Review opens/)
  assert.match(text(you), /keep the old import command\?.*gemini-website\/2 needs a sign-in.*1 pull request passed its checks PR 1 Pull 1 example\/shop, checks passed, draft Review/)
  assert.match(you, /<details data-note="ready"><summary>1 pull request passed its checks<\/summary>/)
  for (const number of [2, 3, 4, 5, 6]) assert.doesNotMatch(you, new RegExp(`Pull ${number}`))
  assert.match(you, /<button id="review-r-1" data-review="1" aria-label="Review PR 1">Review<\/button>/)
  // Every pull request stays on Health.
  for (const number of [1, 2, 3, 4, 5, 6]) assert.match(at('#health'), new RegExp(`Pull ${number}`))
  // Where the page cannot approve, a link.
  const linked = part((await page(shown))(), 'you')
  assert.match(linked, /<a href="https:\/\/github\.com\/example\/shop\/pull\/1">PR 1<\/a>/)
  assert.doesNotMatch(linked, /data-review/)
})

test('the heading counts the questions and sign-ins alone, and says "at least" where an answer about them is cut or missing', async () => {
  const home = async (change: (answer: any) => void = () => {}) => (await page(made((answer) => { quiet(answer); change(answer) }, noAccounts)))()
  const none = await home()
  assert.match(text(none), /^Nothing waits for you/)
  assert.equal(part(none, 'you'), '')
  // Pull requests are not asked of the operator, also where they are cut or not known.
  const unknown = await home((answer) => { answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }] })
  assert.match(text(unknown), /^Nothing waits for you/)
  assert.doesNotMatch(text(unknown), /You answer/)
  assert.match(text(part(unknown, 'you')), /The open pull requests of 1 repository are not known\./)
  const cut = await home((answer) => { answer.pullRequests.items[0].open = { items: [pullOf(1)], omitted: 2 } })
  assert.match(text(cut), /^Nothing waits for you/)
  // The line on those not shown stands in the fold.
  assert.match(part(cut, 'you'), /<details data-note="ready">.*2 more open pull requests not shown\..*<\/details>/)
  // A sign-in or a question that may be left out.
  assert.match(text(await home((answer) => { answer.operator.signedOut.omitted = 1 })), /^Nothing known waits for you/)
  assert.match(text(await home((answer) => { answer.operator.asked.omitted = 3 })), /^Nothing known waits for you/)
  const longer = await home((answer) => { answer.operator.asked.items = [{ project: 'shop', text: '- Say when.\n- Say wh', omitted: 40 }] })
  assert.match(text(longer), /^At least 2 things wait for you/)
})

test('the fold of the ready pull requests holds each of them, and stays open when the page reads again', async () => {
  const at = await page({ ...made((answer) => {
    quiet(answer)
    answer.pullRequests.items[0].open.items = [1, 2, 3].map((number) => pullOf(number))
  }, noAccounts), approve: { repository: 'example/shop', token: 'made-up' } })
  const home = at()
  assert.match(text(home), /^Nothing waits for you/)
  const you = part(home, 'you')
  assert.match(you, /<details data-note="ready"><summary>3 pull requests passed their checks<\/summary>/)
  const folded = /<details data-note="ready">([\s\S]*)<\/details>/.exec(you)![1]!
  for (const number of [1, 2, 3]) assert.match(folded, new RegExp(`Pull ${number}[\\s\\S]*data-review="${number}"`))
  at.emit('toggle', { dataset: { note: 'ready' }, open: true })
  at.press({ now: '1' })
  await at.settle()
  assert.match(at.byId('view').innerHTML, /<details data-note="ready" open>/)
})

/**
 * Home with these questions of the notes, over the open pull requests 41, 365 and 366 of the first repository, of which
 * `cut` says more are open. `pulls` are those of the tasks of the Project, as `todo.list` gives them.
 */
const asks = async (questions: string[], { approve = true, repositories = ['example/shop'], cut = {} as object, pulls = undefined as object[] | undefined } = {}) => {
  const lists: Answers['lists'] = pulls && [['shop', { result: { project: 'shop', doneEarlier: 0, items: [{ id: 'a', title: 'a', when: 'now', state: 'to do', because: 'nothing is linked', works: [], pulls: pulls as never }] } }]]
  const shown = made((answer) => {
    quiet(answer)
    answer.pullRequests.items = repositories.map((repository, n) => ({ repository, open: { omitted: 0, items: n ? [] : [41, 365, 366].map((number) => pullOf(number)), ...(n ? {} : cut) } }))
    answer.operator.asked.items = [{ project: 'shop', changedAt: AT, text: questions.map((one) => `- 2026-01-15 07:00 UTC: ${one}`).join('\n') }]
  }, { ...noAccounts, ...(lists ? { lists } : {}) })
  const home = (await page(approve ? { ...shown, approve: { repository: 'example/shop', token: 'made-up' } } : shown))()
  const [rows, folded = ''] = part(home, 'you').split('<details')
  return {
    shown, home, rows: rows!,
    buttons: [...rows!.matchAll(/data-review="(\d+)"/g)].map(([, number]) => Number(number)),
    ready: [...folded.matchAll(/>PR (\d+)<\/a>/g)].map(([, number]) => Number(number)),
  }
}

test('a question that names a pull request that a cut list does not hold, by its link or as owner/name#41, has a row with "Review"', async () => {
  const cut = { omitted: 4 }
  for (const words of [
    'Merge https://github.com/example/shop/pull/370?',
    'Merge example/shop#370?',
    'Merge Example/Shop#370 (https://github.com/example/shop/pull/370)?',
  ]) {
    const one = await asks([words], { cut })
    assert.deepEqual([one.buttons, one.ready], [[370], [41, 365, 366]], words)
    assert.match(text(one.rows), /example\/shop PR 370, the Host does not list it Review$/i, words)
  }
  // Also where `status` only says that there are more, could not read the list, or left the repository out.
  assert.deepEqual((await asks(['Merge example/shop#370?'], { cut: { atLeast: true } })).buttons, [370])
  for (const change of [(answer: any) => { answer.pullRequests.items = [{ repository: 'example/shop', unknown: 'gh is not signed in' }] }, (answer: any) => { answer.pullRequests = { items: [], omitted: 1 } }]) {
    const shown = made((answer) => { quiet(answer); change(answer); answer.operator.asked.items = [{ project: 'shop', changedAt: AT, text: 'Merge example/shop#370?' }] }, noAccounts)
    assert.match((await page({ ...shown, approve: { repository: 'example/shop', token: 'made-up' } }))(), /data-review="370"/)
  }
  // With the sole repository, a number alone too.
  assert.deepEqual((await asks(['Merge pull request 370?'], { cut })).buttons, [370])
  // The button opens the dialog of that number.
  const { at, sent } = await approving([is({ reading: true })], (await asks(['Merge example/shop#370?'], { cut })).shown)
  assert.match(at.press({ review: '370' }), /Review pull request #370/)
  await at.settle()
  assert.deepEqual(sent, ['approve?number=370'])
  // No row where the page may not approve, none of another repository, and none for a number that is cut.
  for (const [words, approve] of [['Merge example/shop#370?', false], ['Merge example/other#370?', true], ['Merge https://github.com/example/other/pull/370?', true], ['Merge example/shop#37…', true]] as const) {
    const one = await asks([words], { cut, approve })
    assert.doesNotMatch(one.rows, /does not list|data-review/, words)
  }
})

test('with several repositories, a number alone gives no row, whatever the tasks of the Project have pull requests in', async () => {
  const repositories = ['example/shop', 'example/library']
  for (const pulls of [undefined, [{ repository: 'example/shop', number: 12, state: 'merged' }]]) {
    for (const words of ['Merge PR 365 of the library?', 'Merge PR 365?', 'Merge pull request 365?', 'Merge #365?', 'Merge PR 370?', 'Merge pull request 370?', 'Merge #370?']) {
      const one = await asks([words], { repositories, cut: { omitted: 4 }, pulls })
      assert.deepEqual([one.buttons, one.ready], [[], [41, 365, 366]], words)
      assert.doesNotMatch(one.rows, /does not list|PR \d+<\/a>/, words)
    }
  }
})

test('with a cut list, a number gives a row of an unlisted pull request only where it is spoken as of one and not said to be of another repository', async () => {
  const cut = { omitted: 4 }
  for (const words of ['Take option #1 or option #2?', 'Close issue #12?', 'Merge #370?', 'Merge PR 370 of example/other?', 'Merge pull request #370 in example/other.', 'Merge PRs 370 and 371 of `example/other`?', 'Merge example/other PR 370?', 'Merge example/other#370, that is PR 370?', 'Merge PR 370 (https://github.com/example/other/pull/370)?']) {
    const one = await asks([words], { cut })
    assert.deepEqual(one.buttons, [], words)
    assert.doesNotMatch(one.rows, /does not list/, words)
  }
  for (const words of ['Merge PR 370?', 'Merge PR 370 of Example/Shop?', 'Close issue #12 and merge PR 370?', 'Merge PR 370, as example/other#12 needs it?']) {
    assert.deepEqual((await asks([words], { cut })).buttons, [370], words)
  }
})

test('an owner/name or an address with other capital letters names the listed pull request', async () => {
  for (const words of ['Merge Example/Shop#365?', 'Merge https://github.com/Example/Shop/pull/365?']) {
    for (const repositories of [['example/shop'], ['example/shop', 'example/library']]) {
      const one = await asks([words], { repositories })
      assert.deepEqual([one.buttons, one.ready], [[365], [41, 366]], words)
      assert.match(text(one.rows), /example\/shop PR 365 Pull 365 Review$/, words)
    }
  }
})

test('a question that names a pull request by its link or as owner/name#41 has it in its row, and the fold lists it no more', async () => {
  for (const words of [
    'Merge https://github.com/example/shop/pull/365?',
    'Merge pull request 365 (https://github.com/example/shop/pull/365)?',
    'Merge example/shop#365?',
  ]) {
    const one = await asks([words])
    assert.deepEqual([one.buttons, one.ready], [[365], [41, 366]], words)
    assert.match(text(one.rows), /example\/shop PR 365 Pull 365 Review/, words)
  }
})

test('a question that names a pull request by a bare number has it in its row, and the fold keeps it', async () => {
  for (const words of ['Merge pull request 41?', 'Merge PR 41?', 'Merge #41?']) {
    const one = await asks([words])
    assert.deepEqual([one.buttons, one.ready], [[41], [41, 365, 366]], words)
  }
  // Where the page cannot approve, its link, after its repository and before its title.
  const linked = await asks(['Merge pull request 365?'], { approve: false })
  assert.match(linked.rows, /example\/shop <a href="https:\/\/github\.com\/example\/shop\/pull\/365">PR 365<\/a> Pull 365/)
  assert.deepEqual(linked.buttons, [])
})

test('a question that names two pull requests has both in its row', async () => {
  for (const words of ['Merge pull requests 365 and 366?', 'Merge PRs 365, 366?', 'Merge pull request 365 before pull request 366?']) {
    const two = await asks([words])
    assert.deepEqual(two.buttons, [365, 366], words)
  }
  const apart = await asks(['Merge pull request 365?', 'Close PR 41?'])
  assert.deepEqual(apart.buttons.sort(), [365, 41].sort())
})

test('a question that may be about another repository shows which pull request "Review" reads, and takes none out of the fold', async () => {
  for (const words of ['In cordis, merge PR 41?', 'Merge cordis - pull request 41?', 'Merge PR 41 (cordis)?', 'DSH, should we merge PR 41?', 'Take pull request 41 of example/other?']) {
    const one = await asks([words])
    assert.match(text(one.rows), /example\/shop PR 41 Pull 41 Review$/, words)
    assert.deepEqual(one.ready, [41, 365, 366], words)
  }
  // What names another repository's by its link or `owner/name#41` names none here, and with two repositories a number alone none.
  for (const words of ['Merge example/other#365?', 'Merge https://github.com/example/other/pull/365?']) assert.deepEqual((await asks([words])).buttons, [], words)
  assert.deepEqual((await asks(['Merge pull request 365?'], { repositories: ['example/shop', 'example/library'] })).buttons, [])
})

test('a question that names a pull request the page does not know gets none', async () => {
  for (const words of ['Merge pull request 999?', 'Merge PR 36…', 'Raise the limit to 365?', 'Merge example/shop#999?', 'Merge https://github.com/example/shop/pull/999?']) {
    const one = await asks([words])
    assert.deepEqual([one.buttons, one.ready], [[], [41, 365, 366]], words)
    assert.doesNotMatch(one.rows, /does not list/, words)
  }
})

test('on Health, where more pull requests of the repository are not shown, a number opens the dialog of that pull request', async () => {
  const cut = (change: (answer: any) => void = (answer) => { answer.pullRequests.items[0].open.omitted = 3 }) => made(change)
  const { at, sent } = await approving([is({ reading: true })], cut())
  const health = at('#health')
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
  at.focus({ id: 'num', selectionStart: 2, closest: () => null })
  at.press({ now: '1' })
  await at.settle()
  assert.deepEqual(caret, [[2, 2]])
  at.focus({ closest: () => null })
  type('370')
  assert.equal(at.byId('numwhy').textContent, '')
  assert.deepEqual(sent, [])
  at.emit('keydown', { id: 'num' }, { key: 'Enter' })
  await at.settle()
  assert.match(at.dialog().innerHTML, /Review pull request #370/)
  assert.deepEqual(sent, ['approve?number=370'])
  // The repository may be among those that `status` left out whole.
  const left = await approving([], cut((answer) => { answer.pullRequests = { items: [], omitted: 2 } }))
  assert.match(left.at('#health'), /<input id="num"/)
  // None where the list of the repository is whole and only other repositories are left out.
  const others = await approving([], cut((answer) => { answer.pullRequests.omitted = 2 }))
  assert.doesNotMatch(others.at('#health'), /id="num"/)
  // None where the list of the repository is whole, also when another is cut, and none where the page may not approve.
  const other = await approving([], cut((answer) => { answer.pullRequests.items.push({ repository: 'example/other', open: { items: [], omitted: 3 } }) }))
  assert.doesNotMatch(other.at('#health'), /id="num"/)
  assert.doesNotMatch((await page(cut()))('#health'), /id="num"/)
  assert.doesNotMatch((await approving([], cut())).at(''), /id="num"/)
})

const account = (ref: string, state: string, windows?: object, more: object = {}) => ({ ref, runtime: ref.split('/')[0]!, capabilities: [], state, ...(windows ? { quota: { observedAt: AT, windows } } : {}), ...more })
const win = (percentUsed: number, resetsAt = '2026-01-18T02:00:00.000Z') => ({ percentUsed, resetsAt })
const usual = (hours: number, week: number) => ({ five_hour: win(hours, '2026-01-15T11:00:00.000Z'), seven_day: win(week) })
const quotaRows = (html: string) => new Map([...part(html, 'quota').matchAll(/<button class="q" data-acc="([^"]*)">([\s\S]*?)<\/button>/g)].map(([, ref, row]) => [ref!, { html: row!, text: text(row!) }]))

test('Quota has a row for each command line Account with windows, with what is urgent', async () => {
  const until = '2026-01-16T00:00:00.000Z'
  const workers = [
    account('claude-code/1', 'headroom', usual(9, 38), { quotaCeilingPercent: 90 }),
    account('claude-code/2', 'over', usual(10, 92), { until }),
    account('claude-code/3', 'over', usual(10, 100), { until }),
    account('claude-code/4', 'headroom', usual(10, 91), { quotaCeilingPercent: 90 }),
    account('claude-code/5', 'headroom', { ...usual(10, 40), opus_week: win(41), sonnet_week: win(39) }),
    account('codex/1', 'headroom', usual(1, 2), { quota: { observedAt: '2026-01-15T07:00:00.000Z', windows: usual(1, 2) } }),
    account('codex/2', 'signed-out', usual(1, 2)),
    account('codex/3', 'headroom'),
    account('kimi-website/1', 'blind', { seven_day: win(5) }),
  ]
  const shown: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }]]
  const at = await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, { shown, workers: { result: { workers } as any }, ...names({ 'claude-code/2': { label: 'Night work' } }) }))
  const home = at()
  const rows = quotaRows(home)
  // Those that can work first, each group in the order of the Host.
  assert.deepEqual([...rows.keys()], ['claude-code/1', 'claude-code/5', 'codex/1', 'claude-code/2', 'claude-code/3', 'claude-code/4', 'codex/2'])
  // The two names stand once above the rows for the eye, and in each row for a screen reader; no break is inside a reset or a percent.
  assert.match(part(home, 'quota'), /<div class="qh" aria-hidden="true"><span>[^<]*<\/span><span class="qw"><span>5-hour<\/span><span>Weekly<\/span><\/span><\/div><button class="q"/)
  assert.match(rows.get('claude-code/1')!.html, /<span class="wn">5-hour<\/span> <span class="d keep">9% used<\/span>/)
  assert.match(rows.get('claude-code/1')!.html, /<span class="rw">resets <\/span><span class="keep">02:00, 18 Jan<\/span>/)
  assert.match(rows.get('claude-code/1')!.text, /^claude-code\/1 1 running 5-hour 9% used resets 11:00 Weekly 38% used resets 02:00, 18 Jan$/)
  assert.match(rows.get('claude-code/1')!.html, /data-w="9"/)
  assert.match(rows.get('claude-code/1')!.html, /<span class="nm"><span>claude-code\/1<\/span>/)
  assert.match(rows.get('claude-code/2')!.text, /^Night work At its ceiling until 00:00, 16 Jan 5-hour/)
  assert.match(rows.get('claude-code/3')!.html, /<span class="bad">Out of quota until <span class="keep">00:00, 16 Jan<\/span><\/span>/)
  assert.match(rows.get('claude-code/4')!.html, /<span class="bad">At its ceiling<\/span>/)
  assert.doesNotMatch(rows.get('claude-code/1')!.text, /ceiling/)
  // Another window only where it is fuller than the weekly one.
  assert.match(rows.get('claude-code/5')!.text, /Opus week 41% used/)
  assert.doesNotMatch(rows.get('claude-code/5')!.text, /Sonnet/)
  assert.match(rows.get('codex/1')!.html, /<span class="bad">Read at 07:00<\/span>/)
  assert.doesNotMatch(rows.get('claude-code/1')!.text, /Read at/)
  assert.match(rows.get('codex/2')!.html, /<span class="bad">Signed out<\/span>/)
  assert.match(text(at.press({ acc: 'claude-code/1' })), /^claude-code\/1 .*Running/)
  // The names of the style: a name is not broken in the middle of a word.
  assert.match(readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8'), /\.nm>span\{[^}]*white-space:nowrap/)
  const unknown = (await page(made(undefined, { workers: { failed: 'no' } })))()
  assert.match(text(part(unknown, 'quota')), /The quota is not known\. Health says why\./)
})

test('Running shows the three Works that began last, and a fold holds every other', async () => {
  const at = await page(made((answer) => {
    // `status` lists the running Works oldest first.
    answer.running.items = [1, 2, 3, 4, 5].map((hour) => ({ id: `w-00000000000000a${hour}`, title: `Work ${hour}`, workflow: 'development', admittedAt: `2026-01-15T0${hour}:00:00.000Z` }))
  }))
  const run = part(at(), 'run')
  const [shown, folded] = run.split('<details')
  assert.deepEqual([...text(shown!).matchAll(/Work (\d) /g)].map(([, n]) => n), ['5', '4', '3'])
  assert.match(folded!, /^ data-note="running"><summary>2 more<\/summary>/)
  assert.deepEqual([...text(folded!).matchAll(/Work (\d) /g)].map(([, n]) => n), ['2', '1'])
  // The fold stays open over a read.
  at.emit('toggle', { dataset: { note: 'running' }, open: true })
  assert.match(at(), /<details data-note="running" open>/)
  const few = part((await page(made()))(), 'run')
  assert.doesNotMatch(few, /<details/)
  // `status` leaves out the newest.
  const cut = part((await page(made((answer) => { answer.running.omitted = 4 })))(), 'run')
  assert.match(text(cut), /4 running Works that began after these are not shown\./)
})

const zone = async (name: string, run: () => Promise<void>) => {
  const before = process.env.TZ
  process.env.TZ = name
  try {
    await run()
  } finally {
    process.env.TZ = before
  }
}
const WID = (n: number) => `w-${String(n).padStart(16, '0')}`
const latest = (n: number, endedAt: string, more: object = {}) => ({ id: WID(n), title: `Change ${n}`, workflow: 'development', project: 'shop', status: 'succeeded', endedAt, pullRequest: `https://github.com/example/shop/pull/${n}`, ...more })
const doneItem = (id: string, because: string, more: object = {}) => ({ id, title: `Task ${id}`, when: 'now', state: 'done', because, works: [], pulls: [], ...more })
const tasksDone = (items: object[]): Partial<Answers> => ({ lists: [['shop', { result: { project: 'shop', doneEarlier: 0, items } as any }]] })
const result = (n: number, endedAt: string | undefined, more: object = {}) => ({ work: WID(n), status: 'succeeded', title: `Question ${n}`, project: 'shop', admittedAt: '2026-01-14T10:00:00.000Z', endedAt, answeredBy: [], findings: 0, citations: { found: 0, total: 0 }, ...more })
/** The rows of Done today, those folded included, in their order. */
const doneRows = (html: string) => [...part(html, 'done').matchAll(/<div class="li">([\s\S]*?)<\/div>/g)].map(([, row]) => text(row!))
const doneNames = (html: string) => doneRows(html).map((row) => /(Change \d+|Task \w+|Question \d+)/.exec(row)![1])

// The time of the answers is 16:00 of 15 January there, and midnight was at 17:00 UTC of the 14th.
test('Done today holds what ended well since midnight in the zone of the browser, and no piece of work twice', () => zone('Asia/Ho_Chi_Minh', async () => {
  const at = await page(made((answer) => {
    quiet(answer)
    answer.ended.latest.items = [
      latest(1, '2026-01-15T08:00:00.000Z'), latest(2, '2026-01-14T17:01:00.000Z'), latest(3, '2026-01-14T16:59:00.000Z'),
      latest(4, '2026-01-15T07:00:00.000Z'), latest(5, '2026-01-15T06:00:00.000Z', { pullRequest: undefined }),
      latest(6, '2026-01-15T05:00:00.000Z', { status: 'failed' }), latest(7, '2026-01-15T04:00:00.000Z', { workflow: 'review' }),
    ].map((one) => JSON.parse(JSON.stringify(one)))
  }, {
    ...noAccounts,
    ...tasksDone([
      doneItem('a', '#4 is merged, the last on 2026-01-15', { works: [{ id: WID(4), workflow: 'development', status: 'succeeded' }], pulls: [{ repository: 'example/shop', number: 4, state: 'merged' }] }),
      doneItem('b', 'done on 2026-01-15, says the list'),
      doneItem('c', 'done on 2026-01-14, says the list'),
      // Merged on a day of UTC that began before midnight here: its Work tells, or nothing does.
      doneItem('d', '#8 is merged, the last on 2026-01-14'),
      doneItem('e', '#9 is merged, the last on 2026-01-13'),
    ]),
    research: { result: { results: [result(20, '2026-01-14T17:30:00.000Z'), result(21, '2026-01-14T16:30:00.000Z')] as any } },
  }))
  const home = at()
  // Task a stands for Change 4; what tells no time of day comes last.
  assert.deepEqual(doneNames(home), ['Change 1', 'Task a', 'Question 20', 'Change 2', 'Task b'])
  assert.match(doneRows(home)[0]!, /Change 1 Change published, shop, ended 15:00 PR 1/)
  assert.match(doneRows(home)[1]!, /Task a Task done, shop/)
  assert.match(text(part(home, 'done')), /This list may be incomplete 1 task merged on 14 Jan \(UTC\) is not listed: it is not known whether that was after midnight here\./)
  // Three rows, then the rest in place.
  const [shown, folded] = part(home, 'done').split('<details')
  assert.equal((shown!.match(/class="li"/g) ?? []).length, 3)
  assert.match(folded!, /^ data-note="today"><summary>2 more<\/summary>/)
}))

test('Done today says when a list was cut or an answer is missing, and not that nothing ended', () => zone('Asia/Ho_Chi_Minh', async () => {
  const empty = (change: (answer: any) => void = () => {}, more: Partial<Answers> = {}) => page(made((answer) => { quiet(answer); answer.ended.latest.items = []; answer.todo.items = []; change(answer) }, { ...noAccounts, research: { result: { results: [] } }, ...more }))
  assert.equal(text(part((await empty())(), 'done')), 'Done today Nothing ended well since midnight.')
  const cut = (await empty((answer) => {
    answer.ended.latest = { items: [latest(1, '2026-01-15T08:00:00.000Z')], omitted: 2 }
    answer.todo = { ...answer.todo, omitted: 1, items: [{ project: 'shop', list: { items: [], omitted: 3, omittedNotDone: 0, doneEarlier: 0 } }] }
  }, { research: { failed: 'no' } }))()
  const said = text(part(cut, 'done'))
  // Every sentence of what is missing stands whole in the one fold.
  assert.match(part(cut, 'done'), /<details data-note="gaps"><summary>This list may be incomplete<\/summary>(<p class="d gap">[^<]*<\/p>){4}<\/details>$/)
  assert.match(said, /Change 1/)
  assert.match(said, /More Works ended today than the Host lists\./)
  assert.match(said, /Some done tasks of shop are not listed\./)
  assert.match(said, /The task lists of 1 more Project are not read\./)
  assert.match(said, /The results of research are not known\. Health says why\./)
  // Cut before midnight, the list of Works is whole for today.
  const whole = (await empty((answer) => { answer.ended.latest = { items: [latest(1, '2026-01-14T10:00:00.000Z')], omitted: 2 } }))()
  assert.doesNotMatch(text(part(whole, 'done')), /More Works/)
  assert.match(text(part(whole, 'done')), /Nothing ended well since midnight\./)
  const missing = (await empty((answer) => { answer.todo.unknown = 'no' }, { research: { result: { results: [result(1, undefined, { admittedAt: '2026-01-14T16:00:00.000Z' })] as any, next: WID(1) } } }))()
  assert.match(text(part(missing, 'done')), /Nothing is known to have ended well since midnight\..*The task lists are not known\..*1 result of research tells no time it ended, and is not listed\./)
}))

test('Home has its four sections in the document in the order of the eye, and the style makes the columns of a wide window', async () => {
  const home = (await page(made()))()
  const html = readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8')
  assert.deepEqual([...home.matchAll(/<section class="(\w+)">/g)].map(([, name]) => name), ['you', 'quota', 'run', 'done'])
  // On a phone Quota stands first when nothing waits, and only then; a wide window keeps the two beside each other.
  const sections = (html: string) => [...html.matchAll(/<section class="(\w+)">/g)].map(([, name]) => name).join(' ')
  const calm = (change: (answer: any) => void, wide = false) => page(made((answer) => { quiet(answer); answer.pullRequests.items[0].open.items = [pullOf(1)]; change(answer) }, noAccounts), { wide })
  const order = async (change: (answer: any) => void, wide = false) => sections((await calm(change, wide))())
  assert.equal(await order(() => {}), 'quota you run done')
  assert.equal(await order(() => {}, true), 'you quota run done')
  assert.equal(await order((answer) => { answer.operator.asked.items = [{ project: 'shop', text: '- Say when.', omitted: 0 }] }), 'you quota run done')
  assert.equal(await order((answer) => { answer.operator.asked.omitted = 1 }), 'you quota run done')
  assert.equal(await order((answer) => { answer.operator.signedOut.items = [{ account: 'codex/1', since: AT }] }), 'you quota run done')
  // A window that gets room for two columns, or loses it, is drawn anew.
  const turned = await calm(() => {})
  turned.widen(true)
  assert.equal(sections(turned.byId('view').innerHTML), 'you quota run done')
  turned.widen(false)
  assert.equal(sections(turned.byId('view').innerHTML), 'quota you run done')
  // Nothing puts them in another order than the document has.
  assert.doesNotMatch(html, /\.home[^{}]*\{[^}]*\border:/)
  const wide = /@media\(min-width:1100px\)\{(\.home\{.*)\}/.exec(html)![1]!
  assert.match(wide, /\.home\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);grid-template-rows:auto auto 1fr\}/)
  assert.match(wide, /\.home>\.top\{grid-area:1\/1\/3\}.*\.home>\.quota\{grid-area:1\/2\}.*\.home>\.run\{grid-area:3\/1\}.*\.home>\.done\{grid-area:2\/2\/4\}/)
  // On a wider one Quota has two columns of rows, and is half as high.
  const two = /@media\(min-width:1280px\)\{\n([\s\S]*?)\n\}/.exec(html)![1]!
  assert.match(two, /\.home>\.quota \.box\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);[^}]*align-items:stretch\}/)
  // There the meters of a row line up: the two Accounts share the lines of their name and their windows, the name of a
  // window has a line of its own whatever its length, and only a screen reader has the word before the time of a reset.
  assert.match(two, /\.home>\.quota \.q\{grid-row:span 2;grid-template-rows:1fr auto;grid-template-rows:subgrid\}/)
  assert.match(two, /\.wn\{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/)
  assert.match(two, /\.rw\{position:absolute;width:1px;height:1px;overflow:hidden;/)
})

test('a title on Home is shown without the backticks of its Markdown', async () => {
  const at = await page(made((answer) => {
    quiet(answer)
    answer.pullRequests.items[0].open.items = [pullOf(1, { title: 'Fix `pnpm check`' })]
    answer.running.items = [1, 2, 3, 4].map((hour) => ({ id: `w-00000000000000a${hour}`, title: `Run \`step ${hour}\``, workflow: 'development', admittedAt: `2026-01-15T0${hour}:00:00.000Z` }))
    answer.ended.latest.items = [latest(2, '2026-01-15T08:00:00.000Z', { title: 'Publish `two`' })]
  }, {
    ...noAccounts,
    ...tasksDone([doneItem('a', 'done on 2026-01-15, says the list', { title: 'Name `a` task' })]),
    research: { result: { results: [result(20, '2026-01-15T07:00:00.000Z', { title: 'Which `flag`?' })] as any } },
  }))
  const home = at()
  for (const said of ['Fix pnpm check', 'Run step 1', 'Run step 4', 'Publish two', 'Name a task', 'Which flag?']) assert.ok(text(home).includes(said), `${said}: ${text(home)}`)
  assert.doesNotMatch(home, /`/)
})

test('a task of Done today opens its dialog over Home as it stands, also from an address without a page', () => zone('UTC', async () => {
  const at = await page(made(undefined, tasksDone([doneItem('a', 'done on 2026-01-15, says the list')])))
  assert.match(part(at(''), 'done'), /href="#home\?task=shop\/a"/)
  at.location.hash = ''
  at.byId('view').innerHTML = 'as it stands'
  at.go('#home?task=shop/a')
  assert.ok(at.dialog().open)
  assert.equal(at.byId('view').innerHTML, 'as it stands')
}))

/** Home of a quiet System with these Accounts, running Works and answers. */
const homeWith = async (change: (answer: any) => void = () => {}, more: Partial<Answers> = {}) => (await page(made((answer) => { quiet(answer); change(answer) }, { ...noAccounts, research: { result: { results: [] } }, ...more })))()
const doneText = (html: string) => text(part(html, 'done'))
const failedList: Partial<Answers> = { lists: [['shop', { failed: 'no answer in time' }]] }
const statusTasks = (...items: [id: string, because: string][]) => (answer: any) => { answer.todo.items = [{ project: 'shop', list: listed(items.map(([id, because]) => item(id, { title: `Task ${id}`, state: 'done', because }))) }] }

test('with todo.list failed, a done task and the Work that may be its own are one row', () => zone('UTC', async () => {
  const home = async (because: string, ...works: object[]) => homeWith((answer) => {
    statusTasks(['a', because])(answer)
    answer.ended.latest.items = works
  }, failedList)
  const change = (n: number, more: object = {}) => latest(n, '2026-01-15T08:00:00.000Z', more)
  const unsaid = /1 done task of shop is not listed: its Works are not known, and it may be what is listed here\./
  // The number the reason names tells: the task stands for the Work.
  for (const because of ['#4 is merged, the last on 2026-01-15', 'done on 2026-01-15, says the list; example/shop#4 is merged']) {
    const one = await home(because, change(4))
    assert.deepEqual(doneNames(one), ['Task a'], because)
    assert.doesNotMatch(doneText(one), unsaid)
  }
  // Where the numbers cannot tell, one of them is listed, and that the list is not whole.
  for (const because of ['done on 2026-01-15, says the list', '#1, #2, #3 and 1 more are merged, the last on 2026-01-15', '#1, #2…; done on 2026-01-15, says the list']) {
    const one = await home(because.startsWith('#1, #2…') ? 'done on 2026-01-15, says the list; #1, #2…' : because, change(4))
    assert.deepEqual(doneNames(one), ['Change 4'], because)
    assert.match(doneText(one), unsaid, because)
  }
  // A whole list of numbers without that of the Work says it is not of this task, and a Work of another Project is not.
  assert.deepEqual(doneNames(await home('#9 is merged, the last on 2026-01-15', change(4))).sort(), ['Change 4', 'Task a'])
  assert.deepEqual(doneNames(await home('done on 2026-01-15, says the list', change(4, { project: 'garden' }))).sort(), ['Change 4', 'Task a'])
  // Nor does a task that names no pull request stand beside an answer of its Project.
  const answered = await homeWith(statusTasks(['a', 'done on 2026-01-15, says the list']), { ...failedList, research: { result: { results: [result(20, '2026-01-15T07:00:00.000Z')] as any } } })
  assert.deepEqual(doneNames(answered), ['Question 20'])
  assert.match(doneText(answered), unsaid)
}))

test('a blind Account with numbers says only when it was read, in the warning colour from an hour old', async () => {
  const row = async (observedAt: string) => quotaRows(await homeWith(undefined, { workers: { result: { workers: [account('claude-code/1', 'blind', usual(40, 50), { quota: { observedAt, windows: usual(40, 50) } })] } as any } })).get('claude-code/1')!
  const fresh = await row('2026-01-15T08:30:00.000Z')
  assert.match(fresh.html, /<br><span class="d">Read at 08:30<\/span><\/span>/)
  assert.doesNotMatch(fresh.text, /Quota not known/)
  assert.match((await row('2026-01-15T07:00:00.000Z')).html, /<br><span class="bad">Read at 07:00<\/span><\/span>/)
})

test('where running Works are left out, the counts say "at least" and the line on them stands outside the fold', async () => {
  const workers = [account('claude-code/1', 'headroom', usual(1, 2))]
  const shown: Answers['shown'] = [[RUNNING, { result: workShow(RUNNING, [['implement', 'running', [['running', 'claude-code/1']]]]) }]]
  const at = await page(made((answer) => {
    answer.running.items = [1, 2, 3, 4].map((hour) => ({ id: hour === 1 ? RUNNING : `w-00000000000000a${hour}`, title: `Work ${hour}`, workflow: 'development', admittedAt: `2026-01-15T0${hour}:00:00.000Z` }))
    answer.running.omitted = 2
  }, { shown, workers: { result: { workers } as any } }))
  const home = at()
  assert.match(quotaRows(home).get('claude-code/1')!.text, /at least 1 running/)
  const run = part(home, 'run')
  assert.match(run, /<summary>3 more<\/summary>/)
  assert.match(text(run.split('</details>')[1]!), /^2 running Works that began after these are not shown\.$/)
  assert.match(text(at('#accounts')), /1 account, at least 1 Work running.*claude-code\/1 Manage at least 1 Work running/)
})

test('the fold of the ready pull requests says "at least" where the list was cut', async () => {
  const summary = async (change: (answer: any) => void) => /<summary>([^<]*)<\/summary>/.exec(part(await homeWith((answer) => { answer.pullRequests.items[0].open.items = [pullOf(1)]; change(answer) }), 'you'))![1]
  for (const change of [(answer: any) => { answer.pullRequests.items[0].open.omitted = 2 }, (answer: any) => { answer.pullRequests.items[0].open.atLeast = true }, (answer: any) => { answer.pullRequests.omitted = 1 }]) {
    assert.equal(await summary(change), 'At least 1 pull request passed its checks')
  }
  assert.equal(await summary(() => {}), '1 pull request passed its checks')
})

test('a task with a running Work hides only the pull requests of that Work', async () => {
  const work = (n: number, more: object = {}) => ({ id: WID(n), workflow: 'development', status: 'succeeded', ...more })
  const ready = async (works: object[], { published, review }: { published?: number; review?: number } = {}) => {
    const url = (number: number) => `https://github.com/example/shop/pull/${number}`
    const html = await homeWith((answer) => {
      answer.pullRequests.items[0].open.items = [5, 7].map((number) => pullOf(number))
      answer.todo.items = [{ project: 'shop', list: listed([item('a', { state: 'in progress' })]) }]
    }, {
      lists: [['shop', { result: { project: 'shop', doneEarlier: 0, items: [{ id: 'a', title: 'a', when: 'now', state: 'in progress', because: `${WID(9)} runs`, works, pulls: [5, 7].map((number) => ({ repository: 'example/shop', number, state: 'open' })) }] } as any }]],
      shown: published === undefined ? [] : [[WID(9), { result: { ...workShow(WID(9), [['implement', 'running', []]]), publication: { number: published, url: url(published), attempts: [] } } as any }]],
      works: { result: { works: review === undefined ? [] : [{ id: WID(2), status: 'succeeded' as const, workflow: 'review', admittedAt: AT, reviews: { number: review, url: url(review) } }] } },
    })
    return [...part(html, 'you').matchAll(/>PR (\d+)<\/a>/g)].map(([, number]) => Number(number))
  }
  // A new change of the task has no pull request yet, or its own.
  const change = work(9, { status: 'running' })
  assert.deepEqual(await ready([change, work(1)]), [5, 7])
  assert.deepEqual(await ready([change, work(1)], { published: 7 }), [5])
  // A repair and a review are of the pull request of their change, which a review of it tells.
  const repair = work(9, { status: 'running', repairs: WID(1) })
  assert.deepEqual(await ready([repair, work(2, { workflow: 'review', reviews: WID(1) }), work(1)], { review: 5 }), [7])
  assert.deepEqual(await ready([work(9, { status: 'running', workflow: 'review', reviews: WID(1) }), work(2, { workflow: 'review', reviews: WID(1) }), work(1)], { review: 5 }), [7])
  // Where no answer tells which that is, both.
  assert.deepEqual(await ready([repair, work(1)]), [])
})

test('Done today says that a change of a Schedule may be missing, and not that nothing ended', () => zone('UTC', async () => {
  const home = async (works: object[], succeeded: number, omitted = 0) => doneText(await homeWith((answer) => {
    answer.ended.latest = { items: [], omitted }
    answer.ended.schedules.succeeded = succeeded
    answer.todo.items = []
  }, { works: { result: { works: works as any } } }))
  const made = (workflow: string, n = 30) => ({ id: WID(n), status: 'succeeded', workflow, admittedAt: '2026-01-15T07:00:00.000Z' })
  const said = /Nothing is known to have ended well since midnight\. This list may be incomplete A change that a Work of a Schedule published is not listed: 1 Work of Schedules that succeeded since .* may have published one\./
  assert.match(await home([made('development')], 1), said)
  // One that `work.list` does not hold may be any.
  assert.match(await home([], 1), said)
  // Those that are known to be of another Workflow published none, save that some may be ones `latest` left out.
  assert.equal(await home([made('research')], 1), 'Done today Nothing ended well since midnight.')
  assert.match(await home([made('sort')], 1, 1), said)
  assert.equal(await home([], 0), 'Done today Nothing ended well since midnight.')
}))

test('Done today says of a brainstorm that it made proposals, and not that research was answered', () => zone('UTC', async () => {
  const row = async (workflow: string | undefined, more: object = {}) => doneRows(await homeWith(undefined, {
    research: { result: { results: [result(20, '2026-01-15T07:00:00.000Z', more)] as any } },
    works: { result: { works: workflow === undefined ? [] : [{ id: WID(20), status: 'succeeded', workflow, admittedAt: AT }] } },
  }))[0]!
  assert.match(await row('brainstorm'), /Question 20 Proposals made, shop/)
  assert.match(await row('research'), /Question 20 Research answered, shop/)
  assert.match(await row(undefined, { outcome: 'cannot tell' }), /Question 20 Research answered, shop/)
  // Of one that no answer tells, neither.
  assert.match(await row(undefined), /Question 20 Answered, shop/)
}))

test('Home says why nothing is known when the directory of notes cannot be listed', async () => {
  const home = await homeWith((answer) => { answer.operator.asked.unknown = 'the notes do not tell: projects in the Host home could not be listed (EACCES)' })
  assert.match(text(home), /^Nothing known waits for you/)
  assert.match(text(part(home, 'you')), /The notes do not tell: projects in the Host home could not be listed \(EACCES\)/)
})

test('a window that has reset shows no percent, and one at exactly the ceiling says it is there', async () => {
  const workers = [account('claude-code/1', 'headroom', { five_hour: win(33, '2026-01-15T08:00:00.000Z'), seven_day: win(90, '2027-01-01T02:00:00.000Z') }, { quotaCeilingPercent: 90 })]
  const row = quotaRows(await homeWith(undefined, { workers: { result: { workers } as any } })).get('claude-code/1')!
  assert.match(row.text, /5-hour reset since the reading/)
  // The year of a reset, which is days away, is left out.
  assert.match(row.text, /resets 02:00, 1 Jan$/)
  assert.doesNotMatch(row.text, /33%/)
  assert.match(row.html, /<span class="bad">At its ceiling<\/span>/)
})

test('an Account out of quota or signed out is listed without windows', async () => {
  const workers = [account('claude-code/1', 'over'), account('codex/1', 'signed-out'), account('codex/2', 'headroom')]
  const rows = quotaRows(await homeWith((answer) => { answer.accounts.items = [] }, { workers: { result: { workers } as any } }))
  assert.deepEqual([...rows.keys()], ['claude-code/1', 'codex/1'])
})

test('"N more" of Running counts the Works that are not shown too', async () => {
  const home = await homeWith((answer) => {
    answer.running = { items: [1, 2, 3, 4].map((hour) => ({ id: WID(hour), title: `Work ${hour}`, workflow: 'development', admittedAt: `2026-01-15T0${hour}:00:00.000Z` })), omitted: 5 }
  })
  assert.match(part(home, 'run'), /<summary>6 more<\/summary>/)
})

test('a result of research of a done task is not listed again, and two Works with one pull request are one row', () => zone('UTC', async () => {
  const home = await homeWith((answer) => {
    answer.ended.latest.items = [latest(1, '2026-01-15T08:00:00.000Z'), latest(2, '2026-01-15T07:00:00.000Z', { pullRequest: 'https://github.com/example/shop/pull/1' })]
  }, {
    ...tasksDone([doneItem('a', 'done on 2026-01-15, says the list', { works: [{ id: WID(20), workflow: 'research', status: 'succeeded' }] })]),
    research: { result: { results: [result(20, '2026-01-15T06:00:00.000Z')] as any } },
  })
  assert.deepEqual(doneNames(home), ['Change 1', 'Task a'])
}))

test('Done today says since when the ended Works are known, that older research is not read, and whose list is not known', () => zone('UTC', async () => {
  const home = await homeWith((answer) => {
    answer.ended.since = '2026-01-15T03:00:00.000Z'
    answer.todo.items = [{ project: 'garden', unknown: 'TODO.yml is not YAML' }]
  }, { research: { result: { results: [result(20, '2026-01-15T07:00:00.000Z', { admittedAt: '2026-01-15T06:00:00.000Z' })] as any, next: WID(1) } } })
  const said = doneText(home)
  assert.match(said, /The Works that ended are known only since 03:00\./)
  assert.match(said, /Older results of research are not read\./)
  assert.match(said, /The task list of garden is not known\. Health says why\./)
}))
