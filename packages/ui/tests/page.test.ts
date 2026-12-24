/** The script of the page, run against a stand-in DOM, on views made from made-up answers. No browser. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
async function page(shown: unknown) {
  const element = () => ({ innerHTML: '', textContent: '', classList: { toggle() {}, contains: () => false }, setAttribute() {}, querySelector: (): object | null => null })
  const elements = new Map<string, ReturnType<typeof element>>()
  const byId = (id: string) => elements.get(id) ?? elements.set(id, element()).get(id)!
  const listeners = new Map<string, (event?: object) => void>()
  const location = { hash: '' }
  const context = createContext({
    location, document: { getElementById: byId, querySelector: (selector: string) => (selector === 'main' ? byId('main') : null), querySelectorAll: () => [], activeElement: null, title: '', visibilityState: 'visible' },
    addEventListener: (name: string, listener: (event?: object) => void) => listeners.set(name, listener),
    fetch: async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(shown)) }),
    setInterval: () => {}, scrollTo: () => {},
  })
  runInContext(`Date = class extends Date { constructor(...a) { super(...(a.length ? a : ['${AT}'])) } }`, context)
  runInContext(SCRIPT, context)
  await new Promise((resolve) => setImmediate(resolve))
  const at = (hash = '') => {
    location.hash = hash
    listeners.get('hashchange')!()
    return byId('view').innerHTML
  }
  /** Press the button that carries `dataset`, and give the HTML of the dialog. */
  const press = (dataset: Record<string, string>) => {
    Object.assign(byId('dlg'), { open: false, showModal() {}, querySelector: () => ({ focus() {} }) })
    listeners.get('click')!({ target: { closest: (selector: string) => (selector === 'button' ? { dataset } : null) } })
    return byId('dlg').innerHTML
  }
  return Object.assign(at, { press })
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
const shownAccounts = (html: string) => html.split('<div class="ac">').slice(1).map((account) => {
  const [head, ...rows] = account.split('<div class="use">')
  return [text(head!.replace(/<\/details>[\s\S]*/, '')), ...rows.map((row) => [text(row.replace(/<\/details>[\s\S]*/, '').replace(/<h3>[\s\S]*/, '')), /data-w="(\d+)"/.exec(row)?.[1]])]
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
  assert.match(all, /<span class="bad">Kept in reserve/)
  assert.match(all, /<button class="who" data-acc="codex\/1">/)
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
  const at = await page(made(undefined, names({ 'claude-code/1': { label: bad, email: bad, resets: [{ name: bad, until: soon }] } })))
  for (const html of [at(), at('#accounts'), at.press({ acc: 'claude-code/1' })]) {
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
  assert.match(text(all), /Night work claude-code\/1 .*Limit resets Soon expires 09:00, 17 Jan 1 available Later expires 09:00, 17 Jan 1 available Open expiry not known 2 available/)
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
