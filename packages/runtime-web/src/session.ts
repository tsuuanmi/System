/**
 * The browser of one Account (ADR-0026): one private Xvfb nobody sees and one headed Chrome on the Account's profile,
 * shared by every attempt that runs on the Account at the same time. An attempt takes a tab; the first tab starts the
 * display and Chrome, the last one to close ends them, so nothing runs between attempts, unless the Account keeps its
 * Chrome (`keepChromeSeconds`): then they end once no tab was open for that long. Chrome locks a profile, which
 * is why the attempts of one Account share one Chrome instead of starting their own.
 *
 * What the session holds for its tabs: every page it did not open itself (a restored tab, a popup) is closed, and one
 * that cannot be closed fails the open tabs; composing is one tab at a time (`compose`); a sign-in takes the whole
 * browser (`reserve`) and is refused while tabs are open.
 */
import { resolve } from 'node:path'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { BrowserContext, Page } from 'patchright-core'
import { exited } from '@system/attempt'
import { clockMs, TimedOut, within, type LaunchConfig } from './config.ts'
import { startXvfb, type Display } from './display.ts'
import { Failure } from './failure.ts'
import { ensureChrome } from './chrome.ts'
import { closeBrowser, launch, launchBounded, profileHolder, type LaunchedBrowser, type ProcReader, type ProfileHolder } from './launch.ts'
import { hostname } from 'node:os'

export interface SessionOptions {
  web: LaunchConfig
  /** The DSH subprocess service: the session's Xvfb is spawned, and ended, through it. */
  subprocess: SubprocessRuntime
  /** Only for tests: what starts Chrome (default `launch`) and what gives the display (default a private Xvfb). */
  launcher?: typeof launch
  display?: () => Promise<Display>
  /** Only for tests: what installs the Chrome before the launch clock starts (default `ensureChrome`, none when a `launcher` is given). */
  ensureChrome?: typeof ensureChrome
  /** Only for tests: the process seam the end kills a Chrome that does not exit through (default `/proc` and signals). */
  proc?: ProcReader
}

/** What the session did about pages it did not open, since its Chrome started. */
export interface PageFacts {
  /** The pages Chrome came up with. */
  initial: number
  /** How many of those were confirmed closed, and how many pages that arrived later were. */
  closedInherited: number
  closedLate: number
  /** Late pages that could not be closed. */
  closeFailed: number
}

export interface Tab {
  page: Page
  /** Whether another tab of the Account was open when this one was taken. */
  shared: boolean
  facts(): PageFacts
  /** Throws when the tab can no longer be trusted: the browser ended or is being ended, or a page the session did not open could not be closed. */
  check(): void
  /**
   * One composing at a time on the Account: `run` starts when every earlier one has ended, with this tab as the
   * window's front tab. The Site's model and mode choice may be shared between tabs, one person types in one place,
   * and clicks in a tab behind another are slow (ADR-0026).
   */
  compose<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T>
  /**
   * Close the tab; the last tab ends Chrome and the display. Safe to call twice. The result is what could not be
   * verified about the close (a browser that had to be killed, or whose process was never identified), if anything.
   */
  release(): Promise<string | undefined>
}

/** One Chrome from its launch to its exit. A tab belongs to the one it was opened in and never touches a later one. */
interface Generation {
  display: Display
  context: BrowserContext
  /** Chrome's process, from the profile's lock once it is up. */
  pid: number | undefined
  /** Its start time when the pid was taken: a process with the pid and another start time is not it. */
  start: string | undefined
  tabs: number
  facts: PageFacts
  /** The pages the session opened itself. */
  own: WeakSet<Page>
  /** The pages that arrived while the session was opening one of its own; undefined when it is not opening one. */
  opening?: Page[] | undefined
  /** The session opens one page at a time, so a page that arrives is its own or foreign, never ambiguous. */
  queue: Promise<unknown>
  /** Chrome ended on its own (a crash, or it was killed). */
  dead: boolean
  /** Set when the end begins; resolves once Chrome and the display are gone. */
  ended?: Promise<string | undefined>
  /** The clock of a kept Chrome with no tab: it ends the browser unless a tab is taken first. */
  idle?: NodeJS.Timeout
}

/** `run`, or the signal's reason as soon as it aborts; `run` itself goes on for whoever else waits for it. */
function abortable<T>(run: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return run
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason as Error)
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    run.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

function isSessionClosed(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  // Chrome's own protocol error ("Protocol error (Network.setCacheDisabled): Internal server error, session closed") from a Chrome that is ending (webflaky-1): a plain Error that patchright passes no code or name with, and the process/browser signs of `isClosed` may not hold yet.
  return error.name === 'TargetClosedError' || error.message.includes('session closed')
}

function isClosed(gen: Generation, error: unknown): boolean {
  return (
    gen.dead ||
    gen.ended !== undefined ||
    (gen.pid !== undefined && exited(gen.pid, gen.start)) ||
    gen.context.browser?.()?.isConnected() === false ||
    isSessionClosed(error)
  )
}

const DISPOSED = "the Account's browser session ended with its row (the Host stopped or the row was unloaded)"

export class BrowserSession {
  private options: SessionOptions
  private current: Generation | undefined
  private starting: Promise<Generation> | undefined
  /** Callers of `tab` that wait for the browser: a Chrome nobody waits for and nobody has a tab of is ended. */
  private pending = 0
  private composing: Promise<void> = Promise.resolve()
  private reserved: string | undefined
  /** Set by `dispose`: the row that owned the session is gone; nothing starts on it again. */
  private disposed = false
  private disposing: Promise<void> | undefined
  private readonly before: Promise<void> | undefined

  /** `before`: the end of the profile's previous session, which this one's first Chrome waits for (a profile is one Chrome at a time). */
  constructor(options: SessionOptions, before?: Promise<void>) {
    this.options = options
    this.before = before
  }

  /** The Account's settings as its row has them now; a running Chrome keeps the ones it started with. */
  configure(options: SessionOptions): void {
    this.options = options
  }

  /** Why no attempt can take a tab now (a sign-in holds the browser), if none can. */
  busy(): string | undefined {
    return this.disposed ? DISPOSED : this.reserved
  }

  isDisposed(): boolean {
    return this.disposed
  }

  /**
   * The row that owns the session is unloaded (the Host stops, or the row is reloaded). The Host does not cancel running
   * attempts at that moment, so this ends the Account's Chrome and display itself, at the `close` clock: open tabs fail
   * their next check with `browser_failed`, a launch under way is ended when it lands, and no tab or sign-in starts on
   * the session again. `sessionOf` gives the next row a new session.
   */
  dispose(): Promise<void> {
    return (this.disposing ??= (async () => {
      this.disposed = true
      this.reserved = undefined
      // A session that never started its Chrome still ends only after the one before it: the next session waits for this end.
      await this.before
      await this.starting?.catch(() => undefined)
      if (this.current) await this.end(this.current)
    })())
  }

  /** The end of a disposed session's Chrome, however it went; absent while the session lives. */
  ending(): Promise<void> | undefined {
    return this.disposing?.catch(() => undefined)
  }

  /** The Chrome that holds the profile and is not this session's own (a previous Host's, the operator's), if one is alive. */
  foreignHolder(proc?: ProcReader): ProfileHolder | undefined {
    const holder = profileHolder(this.options.web.profileDir, {
      executablePath: this.options.web.executablePath,
      managedDir: this.options.web.managedDir,
      proc,
    })
    return holder === undefined || (holder.host === hostname() && holder.pid === this.current?.pid) ? undefined : holder
  }

  /** A new tab of the Account's Chrome, which is started when it is not up. An abort ends the wait, never a launch others wait for. */
  async tab(signal?: AbortSignal): Promise<Tab> {
    for (let replaced = false; ; replaced = true) {
      if (this.disposed) throw new Failure(DISPOSED, 'browser_failed')
      if (this.reserved) throw new Failure(`${this.reserved}; no attempt starts on the Account until it ends`, 'browser_failed')
      this.pending += 1
      let gen: Generation
      try {
        gen = await abortable(this.up(signal), signal)
        gen.tabs += 1
        clearTimeout(gen.idle)
        if (this.disposed) {
          await this.leave(gen)
          throw new Failure(DISPOSED, 'browser_failed')
        }
      } catch (error) {
        if (!replaced && !this.disposed && !signal?.aborted && isSessionClosed(error)) {
          continue
        }
        throw error
      } finally {
        this.pending -= 1
        this.endIfIdle()
      }
      const shared = gen.tabs > 1
      let page: Page
      try {
        page = await this.open(gen)
      } catch (error) {
        // Only `open`'s own clock raises a Failure: that Chrome is ended like one that closed, and the tab is tried once in a new one.
        const hung = error instanceof Failure
        const closed = hung || isClosed(gen, error)
        if (closed) await this.end(gen)
        await this.leave(gen)
        if (!replaced && closed) {
          signal?.throwIfAborted()
          continue
        }
        throw !hung && gen.dead ? new Failure("the Account's browser ended before the tab opened", 'browser_failed') : error
      }
      let released: Promise<string | undefined> | undefined
      return {
        page,
        shared,
        facts: () => ({ ...gen.facts }),
        check: () => {
          if (gen.facts.closeFailed)
            throw new Failure(
              `${gen.facts.closeFailed} page(s) the session did not open could not be closed; the tab is not alone with the Site`,
              'browser_failed',
            )
          if (gen.dead || gen.ended) throw new Failure("the Account's browser ended while the tab was open", 'browser_failed')
        },
        compose: (signal, run) =>
          this.compose(signal, async () => {
            await within(clockMs(this.options.web, 'close'), page.bringToFront())
            return run()
          }),
        release: () =>
          (released ??= (async () => {
            const closed =
              gen.dead ||
              (await within(clockMs(this.options.web, 'close'), page.close()).then(
                () => true,
                () => gen.dead,
              ))
            // A tab that will not close may still hold the Site: the whole browser ends, and with it the Account's other tabs.
            const forced = closed ? undefined : await this.end(gen)
            const ended = await this.leave(gen)
            return closed ? ended : `the tab did not close, so the Account's browser was ended${forced ? `; ${forced}` : ''}`
          })()),
      }
    }
  }

  /** The Account's compose lock: `run` starts when every earlier one has ended, whatever became of it. */
  private async compose<T>(signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
    const before = this.composing
    let free!: () => void
    const held = new Promise<void>((resolve) => (free = resolve))
    this.composing = before.then(() => held)
    try {
      await abortable(before, signal)
      return await run()
    } finally {
      free()
    }
  }

  /**
   * The whole browser for a sign-in, which runs its own Chrome on the profile (on a display a person sees): refused
   * while attempts have tabs; until the returned function is called no tab is given.
   */
  async reserve(reason: string): Promise<() => void> {
    if (this.disposed) throw new Error(DISPOSED)
    if (this.reserved) throw new Error(`${this.reserved} already`)
    const running = (this.current && !this.current.ended ? this.current.tabs : 0) + this.pending
    if (running) throw new Error(`${running} attempt(s) are running in the Account's browser; sign in once they have ended, or cancel them`)
    this.reserved = reason
    try {
      await this.before
      await this.starting?.catch(() => undefined)
      if (this.current) await this.end(this.current)
    } catch (error) {
      this.reserved = undefined
      throw error
    }
    return () => {
      this.reserved = undefined
    }
  }

  /** The Chrome that is up; one that is ending, or died, is waited out and a new one started, unless the caller gave up meanwhile. */
  private async up(signal: AbortSignal | undefined): Promise<Generation> {
    for (;;) {
      if (this.disposed) throw new Failure(DISPOSED, 'browser_failed')
      const gen = this.current
      if (!gen) return (this.starting ??= this.start())
      if (!gen.ended && !gen.dead && (gen.pid === undefined || !exited(gen.pid, gen.start))) return gen
      await this.end(gen)
      signal?.throwIfAborted()
    }
  }

  /** One launch for everyone who waits; a failed one is forgotten at once, so the next caller starts anew. */
  private start(): Promise<Generation> {
    const run = this.launch()
    const settled = () => {
      if (this.starting === run) this.starting = undefined
    }
    run.then((gen) => {
      settled()
      this.current = gen
      this.endIfIdle()
    }, settled)
    return run
  }

  private async launch(): Promise<Generation> {
    const { web, subprocess } = this.options
    await this.before
    // Always a display of the session's own: an attempt never shows on the Host's `DISPLAY`.
    const display = await (this.options.display ?? (() => startXvfb(subprocess, { startMs: clockMs(web, 'launch') })))()
    let launched: LaunchedBrowser | undefined
    try {
      launched = await launchBounded(
        this.options.launcher ?? launch,
        web,
        display,
        undefined,
        this.options.ensureChrome ?? (this.options.launcher ? undefined : ensureChrome),
      )
      const { context, pid, start } = launched
      const gen: Generation = {
        display,
        context,
        pid,
        start,
        tabs: 0,
        facts: { initial: context.pages().length, closedInherited: 0, closedLate: 0, closeFailed: 0 },
        own: new WeakSet(),
        queue: Promise.resolve(),
        dead: false,
      }
      context.on('close', () => {
        gen.dead = true
      })
      context.on('page', (page) => {
        if (gen.opening) gen.opening.push(page)
        else if (!gen.own.has(page)) this.foreign(gen, page)
      })
      const inherited = context.pages()
      // A blank page of the session's own stays for the life of Chrome: closing the last page of a headed window may end the browser.
      await this.open(gen)
      const closes = await Promise.all(
        inherited.map((page) =>
          within(clockMs(web, 'close'), page.close()).then(
            () => true,
            () => false,
          ),
        ),
      )
      gen.facts.closedInherited = closes.filter(Boolean).length
      const stuck = closes.length - gen.facts.closedInherited
      if (stuck)
        throw new Failure(`${stuck} page(s) Chrome came up with could not be closed; no attempt runs beside a page the session did not open`, 'browser_failed')
      return gen
    } catch (error) {
      await this.shut(launched?.context, launched?.pid, launched?.start, display)
      throw error
    }
  }

  /** A page of the session's own. Whatever else arrives while it opens is foreign. */
  private open(gen: Generation): Promise<Page> {
    const run = gen.queue.then(async () => {
      gen.opening = []
      let page: Page | undefined
      const ms = clockMs(this.options.web, 'launch')
      try {
        page = await within(ms, gen.context.newPage())
        gen.own.add(page)
        return page
      } catch (error) {
        // A Chrome that is up and answers nothing: the caller ends it. A page that still arrives is closed as foreign.
        throw error instanceof TimedOut ? new Failure(`the Account's Chrome did not open a tab within ${ms / 1000} s; it was ended`, 'browser_failed') : error
      } finally {
        const arrived = gen.opening ?? []
        gen.opening = undefined
        for (const other of arrived) if (other !== page) this.foreign(gen, other)
      }
    })
    gen.queue = run.catch(() => undefined)
    return run
  }

  /**
   * A page the session did not open is closed. One that cannot be closed is counted and ends the browser: the open tabs
   * fail at their next check, and the next tab starts a clean Chrome.
   */
  private foreign(gen: Generation, page: Page): void {
    within(clockMs(this.options.web, 'close'), page.close()).then(
      () => {
        gen.facts.closedLate += 1
      },
      () => {
        if (gen.dead) return
        gen.facts.closeFailed += 1
        void this.end(gen)
      },
    )
  }

  private async leave(gen: Generation): Promise<string | undefined> {
    gen.tabs -= 1
    return this.unused(gen)
  }

  private endIfIdle(): void {
    if (this.current) void this.unused(this.current)
  }

  /**
   * A Chrome nobody has a tab of and nobody waits for is ended: at once, or, when the Account keeps its Chrome, once it
   * has stayed so for `keepChromeSeconds` (a page loads whole far more often in a Chrome that is up than in one that has
   * just started; PLAN.md, WW). What the end could not verify is the result only when it happens now.
   */
  private unused(gen: Generation): Promise<string | undefined> | undefined {
    if (gen.ended || gen.tabs !== 0 || this.pending !== 0) return undefined
    const keepMs = (this.options.web.keepChromeSeconds ?? 0) * 1000
    if (!keepMs || gen.dead) return this.end(gen)
    clearTimeout(gen.idle)
    gen.idle = setTimeout(() => {
      if (!gen.ended && gen.tabs === 0 && this.pending === 0) void this.end(gen)
    }, keepMs)
    // The clock alone never keeps the process alive: a row that is unloaded ends its Chrome itself (`dispose`).
    gen.idle.unref()
    return undefined
  }

  private end(gen: Generation): Promise<string | undefined> {
    clearTimeout(gen.idle)
    return (gen.ended ??= this.shut(gen.context, gen.pid, gen.start, gen.display).finally(() => {
      if (this.current === gen) this.current = undefined
    }))
  }

  /** Chrome closed and shown to have exited (killed when it has not), then the display stopped. */
  private async shut(context: BrowserContext | undefined, pid: number | undefined, start: string | undefined, display: Display): Promise<string | undefined> {
    let unverified = context ? await closeBrowser(context, pid, clockMs(this.options.web, 'close'), start, this.options.proc) : undefined
    try {
      await display.stop()
    } catch (error) {
      unverified = [unverified, `the display did not stop: ${(error as Error).message}`].filter(Boolean).join('; ')
    }
    return unverified
  }
}

const sessions = new Map<string, BrowserSession>()

/** The one session of a profile directory in this process: a row that is reloaded while attempts run keeps their browser. */
export function sessionOf(options: SessionOptions): BrowserSession {
  const profile = resolve(options.web.profileDir)
  let session = sessions.get(profile)
  // A session of a row that was unloaded is never handed on: it refuses every tab.
  if (session && !session.isDisposed()) session.configure(options)
  else sessions.set(profile, (session = new BrowserSession(options, session?.ending())))
  return session
}
