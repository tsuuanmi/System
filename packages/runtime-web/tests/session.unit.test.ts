/**
 * The Account's browser session (session.ts) on a stand-in Chrome: which launch a tab gets, when the browser ends, what
 * happens to pages the session did not open, the compose lock and the sign-in reservation. The same session on a real
 * Chrome is in session.test.ts.
 */
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { hostname } from 'node:os'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { BrowserContext } from 'patchright-core'
import { TIMEOUT_DEFAULTS } from '../src/config.ts'
import type { Display } from '../src/display.ts'
import { Failure } from '../src/failure.ts'
import { defaultProc, launchBounded } from '../src/launch.ts'
import { BrowserSession, sessionOf } from '../src/session.ts'
import { realSubprocess } from '../../testing/support/process.ts'

const root = mkdtempSync(join(tmpdir(), 'system-session-'))
after(() => rmSync(root, { recursive: true, force: true }))

class FakePage {
  closed = false
  private readonly context: FakeContext
  private readonly stuck: boolean
  constructor(context: FakeContext, stuck = false) {
    this.context = context
    this.stuck = stuck
  }
  /** A close that never returns: a Chrome that is alive and answers nothing. */
  hangs = false
  async close(): Promise<void> {
    if (this.hangs) await new Promise(() => {})
    if (this.stuck) throw new Error('the page does not close')
    this.closed = true
    this.context.open.delete(this)
  }
  /** How many times the page was made the window's front tab; `frozen` is a window that never answers. */
  fronted = 0
  frozen = false
  async bringToFront(): Promise<void> {
    if (this.frozen) await new Promise(() => {})
    this.fronted += 1
  }
}

class FakeContext extends EventEmitter {
  open = new Set<FakePage>()
  ended = false
  constructor(restored = 0, stuck = false) {
    super()
    for (let i = 0; i < restored; i++) this.open.add(new FakePage(this, stuck))
  }
  pages(): FakePage[] {
    return [...this.open]
  }
  /** When set, the `page` event of a page the session opens comes after `newPage()` has returned. */
  lateEvents = false
  /** How many more pages the context opens; after them `newPage()` never returns. */
  opens = Infinity
  async newPage(): Promise<FakePage> {
    if (this.opens-- <= 0) await new Promise(() => {})
    if (!this.lateEvents) return this.arrive()
    const page = new FakePage(this)
    this.open.add(page)
    setImmediate(() => this.emit('page', page))
    return page
  }
  /** A page appears: the session's own through `newPage`, or one the Site or Chrome opened. */
  arrive(stuck = false): FakePage {
    const page = new FakePage(this, stuck)
    this.open.add(page)
    this.emit('page', page)
    return page
  }
  /** When set, `close()` returns only once it resolves: a Chrome that takes its time to exit. */
  exits: Promise<void> | undefined
  async close(): Promise<void> {
    await this.exits
    this.ended = true
    this.emit('close')
  }
}

let count = 0
/** A session whose Chrome is `contexts` in turn (a function is called at launch; an Error is a launch that fails). */
function session(...contexts: Array<FakeContext | Error | (() => Promise<FakeContext>)>) {
  const state = {
    launches: 0,
    displays: 0,
    stopped: 0,
    closeSeconds: TIMEOUT_DEFAULTS.close as number,
    launchSeconds: TIMEOUT_DEFAULTS.launch as number,
    stopFails: false,
    keepChromeSeconds: 0,
    /** The pids the session's end signalled through the process seam (nothing is signalled). */
    killed: [] as number[],
  }
  const made = new BrowserSession({
    web: {
      profileDir: join(root, `profile-${count++}`),
      get keepChromeSeconds() {
        return state.keepChromeSeconds
      },
      get timeouts() {
        return { ...TIMEOUT_DEFAULTS, close: state.closeSeconds, launch: state.launchSeconds }
      },
    },
    subprocess: realSubprocess(),
    proc: {
      ...defaultProc,
      kill: (pid) => {
        state.killed.push(pid)
      },
    },
    display: async (): Promise<Display> => {
      state.displays += 1
      return {
        display: ':stand-in',
        pid: 0,
        env: {},
        stop: async () => {
          state.stopped += 1
          if (state.stopFails) throw new Error('the display did not stop')
        },
      }
    },
    launcher: async () => {
      const next = contexts[state.launches++]
      if (next instanceof Error) throw next
      return (typeof next === 'function' ? await next() : next) as unknown as BrowserContext
    },
  })
  return { session: made, state }
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

test('two tabs share one launch; the browser and its display end with the last tab, not the first', async () => {
  const chrome = new FakeContext()
  const { session: s, state } = session(chrome)
  const [a, b] = await Promise.all([s.tab(), s.tab()])
  assert.equal(state.launches, 1)
  assert.equal(state.displays, 1)
  assert.notEqual(a.page, b.page)
  assert.deepEqual([a.shared, b.shared].sort(), [false, true])
  await a.release()
  assert.equal(chrome.ended, false)
  b.check()
  await b.release()
  await b.release()
  assert.equal(chrome.ended, true)
  assert.equal(state.stopped, 1)
})

test('an Account that keeps its Chrome: it stays up after the last tab and serves the next one; dying, a sign-in, a dispose or staying idle that long ends it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const [first, second, third, fourth] = [new FakeContext(), new FakeContext(), new FakeContext(), new FakeContext()]
  const { session: s, state } = session(first, second, third, fourth)
  state.keepChromeSeconds = 60
  await (await s.tab()).release()
  assert.deepEqual([first.ended, state.stopped], [false, 0])
  const again = await s.tab()
  assert.deepEqual([state.launches, again.shared], [1, false])
  await again.release()
  // A kept Chrome that died with no tab open is replaced at the next tab.
  first.emit('close')
  await (await s.tab()).release()
  assert.deepEqual([state.launches, state.stopped, second.ended], [2, 1, false])
  // A sign-in runs its own Chrome on the profile: the kept one is ended first.
  const release = await s.reserve('a sign-in is running')
  assert.deepEqual([second.ended, state.stopped], [true, 2])
  release()
  // Idle for as long as the Account keeps it, and not before: ended, and the next tab is a new launch.
  const closed = once(third, 'close')
  await (await s.tab()).release()
  t.mock.timers.tick(59_000)
  await settle()
  assert.equal(third.ended, false)
  t.mock.timers.tick(1_000)
  await closed
  await settle()
  assert.deepEqual([state.launches, state.stopped], [3, 3])
  // A tab taken while the clock runs stops it: the browser is not ended under that tab.
  await (await s.tab()).release()
  const held = await s.tab()
  t.mock.timers.tick(60_000)
  await settle()
  held.check()
  assert.deepEqual([state.launches, fourth.ended], [4, false])
  await held.release()
  await s.dispose()
  assert.deepEqual([fourth.ended, state.stopped], [true, 4])
})

test('a launch that fails reaches every waiter and is not kept: the next tab launches again', async () => {
  const { session: s, state } = session(new Error('Chrome did not start'), new FakeContext())
  const both = await Promise.allSettled([s.tab(), s.tab()])
  assert.deepEqual(
    both.map((r) => r.status === 'rejected' && (r.reason as Error).message),
    ['Chrome did not start', 'Chrome did not start'],
  )
  assert.equal(state.launches, 1)
  assert.equal(state.stopped, 1, 'the display of the failed launch is stopped')
  const tab = await s.tab()
  assert.equal(state.launches, 2)
  await tab.release()
})

test('a caller that gives up while Chrome starts leaves no browser behind, and the launch still serves another caller', async () => {
  const chrome = new FakeContext()
  let up!: () => void
  const { session: s, state } = session(() => new Promise<FakeContext>((resolve) => (up = () => resolve(chrome))), new FakeContext())
  const stop = new AbortController()
  const gaveUp = s.tab(stop.signal)
  await settle()
  stop.abort(new Error('cancelled'))
  await assert.rejects(gaveUp, /cancelled/)
  up()
  await settle()
  await settle()
  assert.equal(chrome.ended, true, 'a Chrome nobody waits for is ended')
  assert.equal(state.stopped, 1)
  // The same, with a second caller still waiting: the launch is theirs.
  const other = new FakeContext()
  const { session: t } = session(() => new Promise<FakeContext>((resolve) => (up = () => resolve(other))))
  const again = new AbortController()
  const left = t.tab(again.signal)
  const stays = t.tab()
  await settle()
  again.abort(new Error('cancelled'))
  await assert.rejects(left, /cancelled/)
  up()
  const tab = await stays
  assert.equal(other.ended, false)
  await tab.release()
  assert.equal(other.ended, true)
})

test('a tab asked for while the browser is ending waits for its exit and gets a new one, never the one that is ending', async () => {
  const first = new FakeContext()
  let exit!: () => void
  first.exits = new Promise<void>((resolve) => (exit = resolve))
  const second = new FakeContext()
  const { session: s, state } = session(first, second)
  const closing = (await s.tab()).release()
  await settle()
  const next = s.tab()
  await settle()
  assert.equal(state.launches, 1, 'no second Chrome on the profile while the first still runs')
  exit()
  const b = await next
  await closing
  assert.equal(state.launches, 2)
  assert.equal(first.ended, true)
  assert.equal(second.ended, false)
  b.check()
  await b.release()
})

test('a tab asked for while another is still closing shares the browser, which then stays up', async () => {
  const chrome = new FakeContext()
  const { session: s, state } = session(chrome)
  const closing = (await s.tab()).release()
  const b = await s.tab()
  await closing
  assert.equal(state.launches, 1)
  assert.equal(chrome.ended, false)
  b.check()
  await b.release()
  assert.equal(chrome.ended, true)
})

test('pages the session did not open are closed: restored ones at launch, later ones as they arrive', async () => {
  const chrome = new FakeContext(3)
  const restored = chrome.pages()
  const { session: s } = session(chrome)
  const tab = await s.tab()
  assert.ok(restored.every((page) => page.closed))
  const popup = chrome.arrive()
  await settle()
  assert.equal(popup.closed, true)
  tab.check()
  assert.deepEqual(tab.facts(), { initial: 3, closedInherited: 3, closedLate: 1, closeFailed: 0 })
  assert.equal(chrome.pages().length, 2, "the session's blank page and the tab")
  await tab.release()
})

test('a page that cannot be closed fails the launch when it was restored, and the open tabs when it arrives later', async () => {
  const dirty = new FakeContext(1, true)
  const { session: s, state } = session(dirty, new FakeContext())
  await assert.rejects(s.tab(), (error: Failure) => error.code === 'browser_failed' && /could not be closed/.test(error.message))
  assert.equal(dirty.ended, true)
  assert.equal(state.stopped, 1)
  const chrome = new FakeContext()
  const { session: t } = session(chrome)
  const tab = await t.tab()
  chrome.arrive(true)
  await settle()
  assert.throws(
    () => tab.check(),
    (error: Failure) => error.code === 'browser_failed',
  )
  await tab.release()
})

test('a Chrome that is up and does not open a tab within the launch clock is ended, and the tab opens in a new one', async () => {
  const hung = new FakeContext()
  // Its blank page at launch opens; the tab after it never does.
  hung.opens = 1
  const fresh = new FakeContext()
  const { session: s, state } = session(hung, fresh)
  state.launchSeconds = 0.1
  const tab = await s.tab()
  assert.equal(hung.ended, true)
  assert.equal(state.launches, 2)
  assert.ok(fresh.pages().includes(tab.page as never))
  await tab.release()
  // Two in a row: the failure says what happened, and is the browser's.
  const [first, second] = [new FakeContext(), new FakeContext()]
  first.opens = second.opens = 1
  const twice = session(first, second)
  twice.state.launchSeconds = 0.1
  await assert.rejects(twice.session.tab(), (error: Failure) => error.code === 'browser_failed' && /did not open a tab within 0\.1 s/.test(error.message))
})

test('a restored page whose close never returns fails the launch at the close clock', async () => {
  const dirty = new FakeContext(1)
  dirty.pages()[0]!.hangs = true
  const { session: s, state } = session(dirty)
  state.closeSeconds = 0.1
  await assert.rejects(s.tab(), (error: Failure) => error.code === 'browser_failed' && /could not be closed/.test(error.message))
  assert.equal(dirty.ended, true)
})

test('a browser that ended under its tabs fails their check, and the next tab starts a new one', async () => {
  const first = new FakeContext()
  const { session: s, state } = session(first, new FakeContext())
  const [a, b] = await Promise.all([s.tab(), s.tab()])
  await first.close()
  assert.throws(
    () => a.check(),
    (error: Failure) => error.code === 'browser_failed',
  )
  assert.throws(
    () => b.check(),
    (error: Failure) => error.code === 'browser_failed',
  )
  const c = await s.tab()
  assert.equal(state.launches, 2)
  c.check()
  await Promise.all([a.release(), b.release()])
  c.check()
  await c.release()
  assert.equal(state.stopped, 2)
})

test('a tab whose setup finds the session closed after a kill ends that browser and starts a new one', async () => {
  const first = new FakeContext()
  const second = new FakeContext()
  const { session: s, state } = session(first, second)
  const [a, b] = await Promise.all([s.tab(), s.tab()])
  // Chrome was killed, its 'close' event has not arrived yet, and the next newPage() sees a closed session.
  first.newPage = async () => {
    throw new Error('Protocol error (Network.setCacheDisabled): Internal server error, session closed')
  }
  const c = await s.tab()
  assert.equal(state.launches, 2)
  assert.equal(first.ended, true)
  for (const tab of [a, b])
    assert.throws(
      () => tab.check(),
      (error: Failure) => error.code === 'browser_failed',
    )
  c.check()
  await Promise.all([a.release(), b.release(), c.release()])
  assert.equal(second.ended, true)
  assert.equal(state.stopped, 2)
})

test('a tab whose launch setup finds the session closed after a kill starts a new Chrome', async () => {
  const first = new FakeContext()
  const broken = new FakeContext()
  let calls = 0
  broken.newPage = async () => {
    calls += 1
    throw new Error('Protocol error (Network.setCacheDisabled): Internal server error, session closed')
  }
  const third = new FakeContext()
  const { session: s, state } = session(first, broken, third)
  const [a, b] = await Promise.all([s.tab(), s.tab()])
  await first.close()
  const c = await s.tab()
  assert.equal(calls, 1)
  assert.equal(state.launches, 3)
  assert.equal(broken.ended, true)
  c.check()
  await Promise.all([a.release(), b.release(), c.release()])
  assert.equal(third.ended, true)
  assert.equal(state.stopped, 3)
})

test('a tab that does not close ends the whole browser', async () => {
  const chrome = new FakeContext()
  const { session: s } = session(chrome)
  const a = await s.tab()
  const b = await s.tab()
  ;(a.page as unknown as { close: () => Promise<void> }).close = async () => {
    throw new Error('the page does not close')
  }
  assert.match((await a.release())!, /did not close/)
  assert.equal(chrome.ended, true)
  assert.throws(() => b.check())
  await b.release()
})

test('composing is one tab at a time, in the order asked, in the front tab; a waiter that is cancelled does not hold the queue', async () => {
  const { session: s } = session(new FakeContext())
  const [a, b, c] = await Promise.all([s.tab(), s.tab(), s.tab()])
  const order: string[] = []
  let endFirst!: () => void
  const first = a.compose(undefined, async () => {
    order.push('first starts')
    await new Promise<void>((resolve) => (endFirst = resolve))
    order.push('first ends')
  })
  const stop = new AbortController()
  const cancelled = b.compose(stop.signal, async () => {
    order.push('cancelled ran')
  })
  const third = c.compose(undefined, async () => {
    order.push('third starts')
  })
  await settle()
  stop.abort(new Error('cancelled'))
  await assert.rejects(cancelled, /cancelled/)
  await settle()
  assert.deepEqual(order, ['first starts'])
  endFirst()
  await Promise.all([first, third])
  assert.deepEqual(order, ['first starts', 'first ends', 'third starts'])
  const fronted = (tab: typeof a) => (tab.page as unknown as FakePage).fronted
  assert.deepEqual([fronted(a), fronted(b), fronted(c)], [1, 0, 1])
  // A composing that fails frees the lock.
  await assert.rejects(
    a.compose(undefined, async () => {
      throw new Error('the composer drifted')
    }),
  )
  await a.compose(undefined, async () => {})
  await Promise.all([a.release(), b.release(), c.release()])
})

test('a tab that cannot be brought to the front fails at the close clock and frees the compose lock', async () => {
  const { session: s, state } = session(new FakeContext())
  state.closeSeconds = 0.05
  const [a, b] = await Promise.all([s.tab(), s.tab()])
  ;(a.page as unknown as FakePage).frozen = true
  let ran = false
  await assert.rejects(
    a.compose(undefined, async () => {
      ran = true
    }),
    /timed out/,
  )
  assert.equal(ran, false)
  await b.compose(undefined, async () => {})
  await Promise.all([a.release(), b.release()])
})

test('while the browser is being ended for a tab that did not close, the other tabs no longer pass their check', async () => {
  const chrome = new FakeContext()
  let exit!: () => void
  chrome.exits = new Promise<void>((resolve) => (exit = resolve))
  const { session: s } = session(chrome)
  const [a, b] = await Promise.all([s.tab(), s.tab()])
  ;(a.page as unknown as { close: () => Promise<void> }).close = async () => {
    throw new Error('the page does not close')
  }
  const forced = a.release()
  await settle()
  assert.equal(chrome.ended, false)
  assert.throws(
    () => b.check(),
    (error: Failure) => error.code === 'browser_failed',
  )
  exit()
  await forced
  await b.release()
})

test('a page that could not be closed ends that browser: the next tab starts a clean one', async () => {
  const first = new FakeContext()
  const { session: s, state } = session(first, new FakeContext())
  const a = await s.tab()
  first.arrive(true)
  await settle()
  await settle()
  assert.equal(first.ended, true)
  const b = await s.tab()
  assert.equal(state.launches, 2)
  b.check()
  await Promise.all([a.release(), b.release()])
})

test('a caller that gives up while an ending browser exits starts no new one', async () => {
  const first = new FakeContext()
  let exit!: () => void
  first.exits = new Promise<void>((resolve) => (exit = resolve))
  const { session: s, state } = session(first, new FakeContext())
  const closing = (await s.tab()).release()
  await settle()
  const stop = new AbortController()
  const gaveUp = s.tab(stop.signal)
  await settle()
  stop.abort(new Error('cancelled'))
  await assert.rejects(gaveUp, /cancelled/)
  exit()
  await closing
  await settle()
  await settle()
  assert.equal(state.launches, 1)
})

test('a display that does not stop is reported by the release, and the session goes on', async () => {
  const { session: s, state } = session(new FakeContext(), new FakeContext())
  state.stopFails = true
  assert.match((await (await s.tab()).release())!, /display did not stop/)
  state.stopFails = false
  const release = await s.reserve('a sign-in is running')
  release()
  await (await s.tab()).release()
  assert.equal(state.launches, 2)
})

test('a page of the session’s own is never taken for a foreign one, whenever its event arrives', async () => {
  const chrome = new FakeContext()
  chrome.lateEvents = true
  const { session: s } = session(chrome)
  const [a, b] = await Promise.all([s.tab(), s.tab()])
  await settle()
  await settle()
  assert.equal((a.page as unknown as FakePage).closed, false)
  assert.equal((b.page as unknown as FakePage).closed, false)
  assert.equal(a.facts().closedLate, 0)
  await Promise.all([a.release(), b.release()])
})

test('a sign-in takes the whole browser: refused while a tab is open, and no tab is given until it ends', async () => {
  const { session: s, state } = session(new FakeContext(), new FakeContext())
  const tab = await s.tab()
  await assert.rejects(s.reserve('a sign-in is running'), /1 attempt\(s\) are running/)
  await tab.release()
  const release = await s.reserve('a sign-in is running')
  assert.equal(s.busy(), 'a sign-in is running')
  await assert.rejects(s.tab(), (error: Failure) => error.code === 'browser_failed' && /a sign-in is running/.test(error.message))
  await assert.rejects(s.reserve('another'), /already/)
  release()
  assert.equal(s.busy(), undefined)
  await (await s.tab()).release()
  assert.equal(state.launches, 2)
})

test('disposing the session ends its Chrome and display under open tabs, which then fail with browser_failed; nothing starts after it', async () => {
  const chrome = new FakeContext()
  const { session: s, state } = session(chrome, new FakeContext())
  const a = await s.tab()
  const b = await s.tab()
  await s.dispose()
  assert.equal(chrome.ended, true, 'Chrome is closed')
  assert.equal(state.stopped, 1, 'the display is stopped')
  for (const tab of [a, b])
    assert.throws(
      () => tab.check(),
      (e: Error) => e instanceof Failure && e.code === 'browser_failed',
    )
  await a.release()
  await b.release()
  assert.equal(state.stopped, 1)
  await assert.rejects(s.tab(), (e: Error) => e instanceof Failure && e.code === 'browser_failed')
  assert.equal(state.launches, 1, 'no Chrome starts after the dispose')
  assert.ok(s.busy(), 'the session says why it is not available')
})

test('disposing a session whose Chrome is still starting leaves no browser behind, and releases a sign-in reservation', async () => {
  let up!: (chrome: FakeContext) => void
  const chrome = new FakeContext()
  const { session: s, state } = session(() => new Promise<FakeContext>((resolve) => (up = resolve)))
  const tab = s.tab().then(
    () => 'tab',
    (e: Error) => e,
  )
  await settle()
  const disposing = s.dispose()
  up(chrome)
  await disposing
  assert.equal(chrome.ended, true, 'the Chrome that came up after the dispose is ended')
  assert.equal(state.stopped, 1)
  assert.notEqual(await tab, 'tab')
  const held = session()
  const release = await held.session.reserve('a sign-in is running')
  await held.session.dispose()
  release()
  assert.ok(held.session.busy(), 'a disposed session stays refused')
})

test('a dispose does not wait for a Chrome that never answers: its process is killed and the display is stopped', async () => {
  // A real child stands for Chrome: the session reads its pid from the profile's lock, and it is this process's child.
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  try {
    const chrome = new FakeContext()
    chrome.exits = new Promise(() => {})
    const { session: s, state } = session(async () => {
      const profile = join(root, `profile-${count - 1}`)
      mkdirSync(profile, { recursive: true })
      symlinkSync(`${hostname()}-${child.pid}`, join(profile, 'SingletonLock'))
      return chrome
    })
    state.closeSeconds = 0.05
    await s.tab()
    await s.dispose()
    assert.deepEqual(state.killed, [child.pid], 'the Chrome that never answered is signalled')
    assert.equal(state.stopped, 1, 'the display is stopped although Chrome never answered')
  } finally {
    child.kill('SIGKILL')
  }
})

test('sessionOf hands a session that was disposed to no one: the next one is new and has the new settings', async () => {
  const options = (name: string, close: number) => ({
    web: { profileDir: join(root, name), timeouts: { ...TIMEOUT_DEFAULTS, close } },
    subprocess: realSubprocess(),
    display: async (): Promise<Display> => ({ display: ':stand-in', pid: 0, env: {}, stop: async () => {} }),
    launcher: async () => new FakeContext() as unknown as BrowserContext,
  })
  const first = sessionOf(options('shared-profile', 7))
  assert.equal(sessionOf(options('shared-profile', 8)), first, 'a reload while attempts run keeps the session')
  await first.dispose()
  const next = sessionOf(options('shared-profile', 9))
  assert.notEqual(next, first)
  assert.equal(next.busy(), undefined)
  const tab = await next.tab()
  tab.check()
  await tab.release()
})

test('the session after a disposed one starts its Chrome only once the old Chrome has ended: a profile is one Chrome at a time', async () => {
  const old = new FakeContext()
  let exit!: () => void
  old.exits = new Promise<void>((resolve) => (exit = resolve))
  const contexts = [old, new FakeContext()]
  let launches = 0
  const options = {
    // The Account keeps its Chrome, so it is the dispose that ends it.
    web: { profileDir: join(root, 'reloaded-profile'), keepChromeSeconds: 600, timeouts: { ...TIMEOUT_DEFAULTS } },
    subprocess: realSubprocess(),
    display: async (): Promise<Display> => ({ display: ':stand-in', pid: 0, env: {}, stop: async () => {} }),
    launcher: async () => contexts[launches++] as unknown as BrowserContext,
  }
  const first = sessionOf(options)
  await (await first.tab()).release()
  // The row is reloaded: its disposer does not wait for the old Chrome, and a Work is dispatched to the new row at once.
  const disposed = first.dispose()
  const opening = sessionOf(options).tab()
  await settle()
  await settle()
  assert.equal(launches, 1, 'no second Chrome on the profile while the first one is closing')
  exit()
  await disposed
  const tab = await opening
  assert.equal(launches, 2)
  await tab.release()
})

test('a session disposed before it ever started its Chrome still stands between the old Chrome and the next session, and a sign-in waits for the old Chrome too', async () => {
  const old = new FakeContext()
  let exit!: () => void
  old.exits = new Promise<void>((resolve) => (exit = resolve))
  const contexts = [old, new FakeContext()]
  let launches = 0
  const options = {
    web: { profileDir: join(root, 'reloaded-twice-profile'), keepChromeSeconds: 600, timeouts: { ...TIMEOUT_DEFAULTS } },
    subprocess: realSubprocess(),
    display: async (): Promise<Display> => ({ display: ':stand-in', pid: 0, env: {}, stop: async () => {} }),
    launcher: async () => contexts[launches++] as unknown as BrowserContext,
  }
  const first = sessionOf(options)
  await (await first.tab()).release()
  // The row is reloaded twice in a row while the old Chrome is still closing: the session between them never had a tab.
  const disposed = first.dispose()
  void sessionOf(options).dispose()
  const third = sessionOf(options)
  // A sign-in runs its own Chrome on the profile: it is given the browser only once the old Chrome has ended.
  let reserved = false
  const reserving = third.reserve('a sign-in').then((release) => {
    reserved = true
    return release
  })
  await settle()
  await settle()
  assert.equal(reserved, false, 'no sign-in on the profile while the old Chrome is closing')
  exit()
  await disposed
  ;(await reserving)()
  const tab = await third.tab()
  assert.equal(launches, 2)
  await tab.release()
  // The same with a tab asked at once of the third session.
  const again = new FakeContext()
  let leave!: () => void
  again.exits = new Promise<void>((resolve) => (leave = resolve))
  const more = [again, new FakeContext()]
  let started = 0
  const other = {
    ...options,
    web: { ...options.web, profileDir: join(root, 'reloaded-twice-tab-profile') },
    launcher: async () => more[started++] as unknown as BrowserContext,
  }
  const one = sessionOf(other)
  await (await one.tab()).release()
  const ended = one.dispose()
  void sessionOf(other).dispose()
  const opening = sessionOf(other).tab()
  await settle()
  await settle()
  assert.equal(started, 1, 'no second Chrome on the profile while the first one is closing')
  leave()
  await ended
  await (await opening).release()
  assert.equal(started, 2)
})

test('a launch abandoned at its clock is closed when it comes up late, and a close that fails then is not an unhandled rejection', async () => {
  const unhandled: unknown[] = []
  const note = (reason: unknown) => unhandled.push(reason)
  process.on('unhandledRejection', note)
  try {
    let closes = 0
    let arrive!: () => void
    const late = new Promise<BrowserContext>((resolve) => {
      arrive = () =>
        resolve({
          close: async () => {
            closes += 1
            throw new Error('Target page, context or browser has been closed')
          },
        } as unknown as BrowserContext)
    })
    const web = { profileDir: join(root, 'late-launch'), timeouts: { ...TIMEOUT_DEFAULTS, launch: 0.05, launchGrace: 0.05 } }
    await assert.rejects(
      launchBounded(() => late, web, { display: ':stand-in', pid: 0, env: {}, stop: async () => {} }),
      /did not return within/,
    )
    arrive()
    await settle()
    await settle()
    assert.equal(closes, 1)
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', note)
  }
})

test('launchBounded: a Chrome install longer than the launch clock and its grace is not a launch timeout; the launch gets the installed Chrome', async () => {
  const events: string[] = []
  const web = { profileDir: join(root, 'slow-install'), timeouts: { ...TIMEOUT_DEFAULTS, launch: 0.2, launchGrace: 0.1 } } as never
  const chrome = new FakeContext()
  const launched = await launchBounded(
    (async (_web: unknown, _display: unknown, _proc: unknown, ensured?: { path: string }) => {
      events.push(`launch ${ensured?.path}`)
      return chrome as unknown as BrowserContext
    }) as never,
    web,
    { display: ':stand-in', pid: 0, env: {}, stop: async () => {} },
    undefined,
    (async () => {
      events.push('install')
      await new Promise((resolve) => setTimeout(resolve, 600))
      events.push('installed')
      return { path: '/stand-in/chrome', source: 'managed' }
    }) as never,
  )
  assert.equal(launched.context as unknown, chrome)
  assert.deepEqual(events, ['install', 'installed', 'launch /stand-in/chrome'])
})

test('launchBounded: a failed install ends the attempt with its own message and launches nothing', async () => {
  let launches = 0
  const web = { profileDir: join(root, 'failed-install'), timeouts: { ...TIMEOUT_DEFAULTS } } as never
  await assert.rejects(
    launchBounded(
      (async () => {
        launches += 1
        return {} as BrowserContext
      }) as never,
      web,
      { display: ':stand-in', pid: 0, env: {}, stop: async () => {} },
      undefined,
      (async () => {
        throw new Error('download of Chrome failed: no space left')
      }) as never,
    ),
    /download of Chrome failed: no space left/,
  )
  assert.equal(launches, 0)
})
