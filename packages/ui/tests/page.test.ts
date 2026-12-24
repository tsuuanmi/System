/** The script of the page, run against a stand-in DOM, on views made from made-up answers. No browser. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createContext, runInContext } from 'node:vm'
import type { Named } from '../src/names.ts'
import { view, type Answers } from '../src/view.ts'
import { AT, hostStatus, researchList, RUNNING, SECOND, status, workerList, workList, workShow } from './support/answers.ts'

process.env.TZ = 'UTC'
const SCRIPT = /<script>([\s\S]*?)<\/script>/.exec(readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8'))![1]!

const made = (statusChange?: (answer: any) => void, change: Partial<Answers> = {}) =>
  view({ status: { result: status(statusChange) }, host: { result: hostStatus() }, workers: { result: workerList() }, research: { result: researchList() }, works: { result: workList() }, shown: [], ...change })

/** Open the page on `shown` at the time of the answers; `at` goes to another of its views and gives its HTML. */
async function page(shown: unknown, { storage = new Map<string, string>(), label = async (_body: any, _options?: object): Promise<{ status: number; body: object }> => ({ status: 405, body: {} }), gate = {} as { held?: Promise<unknown> }, approve = async (_url: string, _body?: any): Promise<{ status: number; body: object }> => ({ status: 404, body: {} }) } = {}) {
  const element = () => ({ id: '', value: '', hidden: false, dataset: {} as Record<string, string>, innerHTML: '', textContent: '', classList: { toggle() {}, contains: () => false }, setAttribute() {}, querySelector: (_selector: string): object | null => null })
  const elements = new Map<string, ReturnType<typeof element>>()
  const byId = (id: string) => elements.get(id) ?? elements.set(id, element()).get(id)!
  const listeners = new Map<string, (event?: object) => void>()
  const location = { hash: '' }
  const timers: (() => void)[] = []
  const context = createContext({
    location, CSS: { escape: (s: string) => s }, document: { getElementById: byId, querySelector: (selector: string) => (selector === 'main' ? byId('main') : null), querySelectorAll: () => [], activeElement: null, title: '', visibilityState: 'visible' },
    addEventListener: (name: string, listener: (event?: object) => void) => listeners.set(name, listener),
    // An answer to GET holds what there was when it was asked for.
    fetch: async (url: string, options?: { method?: string; body?: string }) => {
      if (url.startsWith('approve')) {
        const answer = await approve(url, options?.body === undefined ? undefined : JSON.parse(options.body))
        return { ok: answer.status === 200, status: answer.status, json: async () => answer.body }
      }
      if (options?.method !== 'POST') {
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
    setTimeout: (run: () => void) => void timers.push(run),
  })
  runInContext(`Date = class extends Date { constructor(...a) { super(...(a.length ? a : ['${AT}'])) } }`, context)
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
    Object.assign(byId('dlg'), { showModal() { Object.assign(this, { open: true }) }, close() { Object.assign(this, { open: false }) }, querySelector: () => ({ focus() {} }) })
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
  const focus = (active: object) => void (context.document.activeElement = active)
  return Object.assign(at, { focus, later, timers, press, refresh, emit, settle, byId, chrome, nav: () => byId('nav').innerHTML })
}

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
    answer.operator.asked.items = [{ project, text: `${bad('intro')}\n- ${bad('note')}`, omitted: 0 }]
    answer.ended.latest.items = [{ ...answer.ended.latest.items[0], title: bad('failure'), project }]
  }, { research: { result: research } }))
  const slug = `#project-${encodeURIComponent(project)}`
  const see = (html: string, ...what: string[]) => {
    assert.ok(!html.includes('<img'), html)
    for (const one of what) assert.ok(text(html).includes(bad(one)), `${one}: ${html}`)
  }
  see(shown(), 'project', 'intro', 'note', 'work', 'waiting')
  see(shown('#tasks'), 'project', 'task')
  shown.press({ mode: 'table' })
  see(shown('#tasks'), 'task')
  see(shown('#research'), 'project')
  see(shown('#health'), 'failure')
  see(shown.press({ fail: 'w-0000000000000004' }), 'failure', 'project')
  see(shown(slug), 'project', 'intro', 'note', 'work', 'waiting', 'task')
  see(shown.nav(), 'project')
})

test('Health says how many failed and unpublished Works it does not list, and None only when there are none', async () => {
  const health = async (failed: number, notPublished: number, latest: object[] = [{ id: 'w-0000000000000006', workflow: 'development', status: 'succeeded', endedAt: AT }]) =>
    text((await page(made((answer) => {
      answer.ended.submitted = { succeeded: 1, failed: 0, notPublished }
      answer.ended.schedules = { succeeded: 0, failed, notPublished: 0 }
      answer.ended.latest.items = latest
    })))('#health'))
  assert.match(await health(2, 0), /Failed Works 2 failed Works not listed\. Most common/)
  assert.match(await health(1, 1), /Failed Works 1 failed Work and 1 unpublished Work not listed\. Most common/)
  assert.match(await health(0, 0), /Failed Works None\. Most common/)
  const listed = [{ id: 'w-0000000000000004', title: 'Broke', workflow: 'development', status: 'failed', endedAt: AT }, { id: 'w-0000000000000006', title: 'Unsent', workflow: 'development', status: 'not-published', endedAt: AT }]
  assert.match(await health(3, 1, listed), /Broke Failed .* ago Unsent Not published .* ago 2 failed Works not listed\. Most common/)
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
  }, { workers: { result: { workers: [] } } })
  assert.match(text((await page(quiet(0)))()), /^Nothing waits for you/)
  const home = text((await page(quiet(2)))())
  assert.match(home, /^Nothing known waits for you/)
  assert.match(home, /Notes of 2 more Projects are not shown\./)
})

test('a sign-in status lists is shown also when worker.list failed', async () => {
  const home = text((await page(made((answer) => { answer.operator.asked.items = [] }, { workers: { failed: 'no' } })))())
  assert.match(home, /^System waits for you 1 account needs a sign-in/)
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
  assert.match(text(whole('#health')), / 3 more open pull requests not shown\./)
  assert.doesNotMatch(text(whole('#health')), /At least|repositories/)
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
  assert.deepEqual(shown.get('muse-website/1'), ['muse-website/1', ['Weekly limit Resets 02:00, 18 Jan read at 09:00 5% used', '5']])
  // Its only window has reset.
  assert.deepEqual(shown.get('muse-website/2'), ['muse-website/2 Gives no number'])
  assert.deepEqual(shown.get('kimi-website/1'), ['kimi-website/1 Gives no number'])
  assert.deepEqual(shown.get('kimi-website/4'), ['kimi-website/4 Resting until 00:00, 16 Jan'])
  assert.match(all, /<p class="bad">Kept in reserve/)
  assert.match(all, /<button data-acc="codex\/1" aria-label="Manage codex\/1">Manage<\/button>/)
  assert.doesNotMatch(text(all), /% left|Quota left|Limit resets/)
})

test('Home has no Quota block, and keeps the line for a sign-in', async () => {
  const home = (await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, { workers: { result: accounts() } })))()
  assert.match(text(home), /^System waits for you 1 account needs a sign-in/)
  assert.doesNotMatch(text(home), /Quota|% used|% left|ready/)
  assert.doesNotMatch(home, /data-w/)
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
  const at = await page(made((answer) => { answer.operator.asked.items = []; answer.operator.signedOut.items = []; answer.accounts.items = [] }, {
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
  assert.deepEqual(headings(home), ['1 System waits for you', '2 Asked of you', '3 shop', '3 library', '2 Running'])
  assert.match(home, /<h3>shop<\/h3> <span class="d">notes changed 20 min ago<\/span>/)
  for (const hash of ['', '#tasks', '#research', '#accounts', '#health', '#project-shop']) noSkip(at(hash), hash)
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
  assert.match(text(at()), /The export command writes CSV At the Check, 19 min, shop/)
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

const read = (answer = 'ask', more: object = {}) => ({ title: 'A <img src=x onerror="a()"> receipt', head: HEAD, url: PULL, answer, reasons: ['met: <b>one</b>', 'ask: a test file', 'missing: a review'], ...more })
const is = (state: object) => ({ body: { number: 41, ...state } })

test('Review stands on each open pull request of the repository, on Health and on the asked items of Home that link one', async () => {
  const shown = made((answer) => {
    answer.pullRequests.items.push({ repository: 'example/other', open: { items: [{ number: 7, title: 'Other', url: 'https://github.com/example/other/pull/7', draft: false, checks: 'passed' }], omitted: 0 } })
    answer.operator.asked.items = [{ project: 'Shop', text: 'Look:\n- merge example/shop#41?\n- and https://example.com/shop/pull/41.\n- not example/other#7, #41, item#41, https://example.com/shop/pull/410 or example/shop#99', omitted: 0 }]
  })
  const { at } = await approving([], shown)
  const buttons = (html: string) => html.match(/<button[^>]*data-review="\d+"/g) ?? []
  assert.equal(buttons(at('#health')).length, 1)
  assert.match(at('#health'), /data-review="41" aria-label="Review PR 41">Review<\/button>/)
  assert.equal(buttons(at('')).length, 2, at(''))
  for (const hash of ['#tasks', '#research', '#accounts', '#project-Shop']) assert.deepEqual(buttons(at(hash)), [], hash)
  const none = await page(shown)
  for (const hash of ['', '#health']) assert.deepEqual(buttons(none(hash)), [], hash)
})

test('the dialog shows what the read says as text, the missing first, and has the button only for merge and ask', async () => {
  for (const [answer, words, button] of [['merge', 'Everything is there', true], ['ask', 'Yours to decide', true], ['not-yet', 'Evidence is missing', false]] as const) {
    const { at, sent, open, next } = await approving([is({}), is({ reading: true }), is({ read: read(answer) })])
    at('#health')
    assert.match(text(await open()), /Reading the pull request/)
    const html = await next()
    assert.deepEqual(sent, ['approve?number=41', { token: 'made-up', do: 'read', number: 41 }, 'approve?number=41'])
    assert.ok(!html.includes('<img') && !html.includes('<b>one'), html)
    assert.match(text(html), /A <img src=x onerror="a\(\)"> receipt PR #41 , head 0123456789ab /)
    assert.match(html, /<a href="https:\/\/github\.com\/example\/shop\/pull\/41">PR #41<\/a>/)
    assert.match(html, new RegExp(`<a href="https://github\\.com/example/shop/commit/${HEAD}"><code>0123456789ab</code></a>`))
    assert.match(text(html), new RegExp(`${words} missing: a review met: <b>one</b> ask: a test file`))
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
  assert.deepEqual(sent.at(-1), { token: 'made-up', do: 'merge', number: 41, head: HEAD })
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
    [{ ok: true, merged: true, commented: true }, /^Merged into dev\.$/],
    [{ ok: true, merged: true, reason: 'it was merged already' }, /^Merged into dev\. it was merged already$/],
    [{ ok: true, merged: true, commented: false, reason: 'no comment' }, /^Merged into dev, but the record of your approval failed\. no comment$/],
    // A signal or the time limit after its own merge, and a pull request that was merged before at another head.
    [{ ok: false, merged: true, reason: 'stopped by SIGTERM during gh pr comment' }, /^The pull request is merged\. Look at PR #41 on GitHub, where the comment that records your approval may be missing\. The command said: stopped by SIGTERM during gh pr comment$/],
    [{ ok: false, merged: true, reason: 'it was merged already, at the head <i>other</i>' }, /^The pull request is merged\. Look at PR #41 on GitHub, where the comment that records your approval may be missing\. The command said: it was merged already, at the head <i>other<\/i>$/],
    [{ ok: false, merged: false, reason: 'the gate answers <i>not-yet</i>', reasons: ['missing: a review'] }, /^Not merged\. the gate answers <i>not-yet<\/i> missing: a review$/],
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
  assert.match(await open(), /<button data-merge="[0-9a-f]{40}">Approve and merge<\/button>.*<button data-reread="1">/)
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
  const { stdout } = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'bin', 'approve.ts'), checkout], { env, input: `${JSON.stringify({ do: 'merge', number: 41, head: HEAD })}\n`, encoding: 'utf8', timeout: 60_000 })
  const { ok, merged, reason } = JSON.parse(stdout) as { ok: boolean; merged: boolean; reason: string }
  const { open } = await approving([is({ merge: { head: HEAD, url: PULL, ok, merged, reason } })])
  const said = text(await open())
  assert.doesNotMatch(said, /Merged into dev/)
  assert.match(said, /The pull request is merged\..*it was merged already, into release, not dev/)
})

test('an end of a merge names its commit and its time, and an old one makes a new read as the dialog opens', async () => {
  const end = { head: HEAD, url: PULL, ok: true, merged: true, commented: true, ended: '2026-10-01T03:04:00Z' }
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
