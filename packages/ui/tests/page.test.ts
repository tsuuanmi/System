/** The script of the page, run against a stand-in DOM, on views made from made-up answers. No browser. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { createContext, runInContext } from 'node:vm'
import { view, type Answers } from '../src/view.ts'
import { AT, hostStatus, researchList, status, workerList, workList } from './support/answers.ts'

process.env.TZ = 'UTC'
const SCRIPT = /<script>([\s\S]*?)<\/script>/.exec(readFileSync(join(import.meta.dirname, '..', 'src', 'page.html'), 'utf8'))![1]!

const made = (statusChange?: (answer: any) => void, change: Partial<Answers> = {}) =>
  view({ status: { result: status(statusChange) }, host: { result: hostStatus() }, workers: { result: workerList() }, research: { result: researchList() }, works: { result: workList() }, shown: [], ...change })

/** Open the page on `shown` at the time of the answers; `at` goes to another of its views and gives its HTML. */
async function page(shown: unknown) {
  const element = () => ({ innerHTML: '', textContent: '', classList: { toggle() {}, contains: () => false }, setAttribute() {}, querySelector: () => null })
  const elements = new Map<string, ReturnType<typeof element>>()
  const byId = (id: string) => elements.get(id) ?? elements.set(id, element()).get(id)!
  const listeners = new Map<string, () => void>()
  const location = { hash: '' }
  const context = createContext({
    location, document: { getElementById: byId, querySelector: (selector: string) => (selector === 'main' ? byId('main') : null), querySelectorAll: () => [], activeElement: null, title: '', visibilityState: 'visible' },
    addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
    fetch: async () => ({ ok: true, json: async () => JSON.parse(JSON.stringify(shown)) }),
    setInterval: () => {}, scrollTo: () => {},
  })
  runInContext(`Date = class extends Date { constructor(...a) { super(...(a.length ? a : ['${AT}'])) } }`, context)
  runInContext(SCRIPT, context)
  await new Promise((resolve) => setImmediate(resolve))
  return (hash = '') => {
    location.hash = hash
    listeners.get('hashchange')!()
    return byId('view').innerHTML
  }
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

test('Home shows first what is left of each week, and for the other Accounts of a group how many are ready', async () => {
  const at = await page(made((answer) => { answer.accounts.items = []; answer.operator.signedOut.items = [] }, { workers: { result: accounts() } }))
  const home = at()
  assert.match(text(home), /^System waits for you .*Quota left this week Claude Code 1 .*Asked of you/)
  assert.deepEqual([...home.matchAll(/<a class="qr"[^>]*href="#accounts">([\s\S]*?)<\/a>/g)].map(([, row]) => [text(row!), /data-w="(\d+)"/.exec(row!)?.[1], row!.includes('hot'), row!.includes('bad')]), [
    ['Claude Code 1 62% Resets 02:00, 18 Jan. 5 hours: 91% left', '62', false, false],
    ['Codex 1 8% Kept in reserve until 00:00, 16 Jan', '8', true, true],
    ['Codex 2 0% Out of quota until 00:00, 16 Jan', '0', true, true],
    ['Kimi 2 of 5 ready, gives no number; 1 out until 00:00, 16 Jan; 1 resting; 1 to sign in', undefined, false, false],
    ['Muse 2 of 2 ready, gives no number', undefined, false, false],
  ])
  assert.doesNotMatch(text(home), /no account has quota/)
})

test('the Accounts view gives each window as the percent left', async () => {
  const at = await page(made(undefined, { workers: { result: accounts() } }))
  const all = at('#accounts')
  assert.match(text(all), /claude-code\/1 Quota left 7 days: 62% left 5 hours: 91% left/)
  assert.match(text(all), /codex\/1 Kept in reserve until 00:00, 16 Jan 7 days: 8% left/)
  assert.match(all, /data-w="91"/)
  assert.doesNotMatch(text(all), /used/)
})
