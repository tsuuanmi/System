// Ported from System 1 (tsuuanmi/system @ f199a277): packages/plugins/provider-chatgpt-web/src/driver.ts. Changes: packages/runtime-web/README.md.
/**
 * The ChatGPT Web provider driver (docs/design/provider-turns.md), what is left of it after the
 * turn went to the generic Procedures (WW2-iv): the sign-in check, the opening of a chat in Chat
 * mode, the page diagnostics and the shipped map, for the login and the recheck. Every
 * element, action, and state comes from `ui/chatgpt.ui.yaml` through the UI engine
 * (ADR-0021), so a UI change is a map change. Rules that are not UI:
 * - a new conversation starts in **Chat** mode, never Work (Work spends the Codex quota);
 * - one-shot turns run in Temporary chat; persistent turns bind `/c/<id>`.
 */
import type { Page } from 'patchright-core'
import { ProviderError } from './core/errors.ts'
import { sleep } from './core/util.ts'
import { UiEngine } from './ui-ops/engine.ts'
import type { UiMap } from './ui-ops/map.ts'
import { shippedMapOf, shippedMapProblemOf } from './ui-ops/site.ts'

/** The sign-in state of a page: the composer, positive evidence of a sign-in page, or neither. */
export type AuthState = 'signed-in' | 'signed-out' | 'unknown'

/** What `open` needs of a conversation: temporary or persistent, and the persistent one to continue. */
export interface OpenOptions {
  conversation: 'temporary' | 'persistent'
  /** Persistent conversation to continue. */
  binding?: string | undefined
}

export interface DriverTimeouts {
  pollMs?: number
  /** How long a page may show nothing of the app after navigation (default: the map's `settings.readyMs`); a page still loading is waited for. */
  readyMs?: number
  /** How long a page that is still loading may go on (default: the map's `settings.loadBackstopMs`). */
  loadBackstopMs?: number
  /** How long the Chat/Work switch may take to render (default: the map's `settings.modeReadyMs`). */
  modeReadyMs?: number
  /** How long the mode the switch shows must hold (default: the map's `settings.modeSettleMs`). */
  modeSettleMs?: number
}

/** The stages `open` runs, as `onStage` reports them. */
export type TurnStage = 'open' | 'auth'
export interface StageEvent {
  stage: TurnStage
  status: 'start' | 'ok' | 'failed'
  /** The first line of the failure, for `failed`. */
  error?: string
}

/** What `diagnostics` keeps of a page: bounded, with no cookie, token, input value or text: lengths stand for text and values. */
export interface PageDiagnostics {
  url: string
  viewport: { width: number; height: number }
  uiMap: { revision: string; hash: string }
  dom: string
  truncated: boolean
}
const DIAGNOSTIC_DOM_CHARS = 20_000

export interface DriverOptions {
  /** Site origin; tests point it at a local fake (default: the map's `site.origin`). */
  origin?: string
  /** Local overlay text (`<DSH_HOME>/system/ui/chatgpt.overlay.yaml`). */
  overlay?: string
  timeouts?: DriverTimeouts
}

const MAP_URL = new URL('../../ui/chatgpt.ui.yaml', import.meta.url)

/** The shipped map, with an optional local overlay merged after it; read and validated when this package loads, never again (WW6f). */
export function shippedMap(overlay?: string): UiMap {
  return shippedMapOf(MAP_URL, overlay)
}

/** Why the shipped map did not load (one line), if it did not: the runtime-web row reports its accounts unavailable with it. */
export const shippedMapProblem = (file: URL = MAP_URL): string | undefined => shippedMapProblemOf(file)
shippedMapProblem()

/** The failures that are the site's own error page, which `open` loads once more. */
const SITE_ERROR_PAGES = new WeakSet<object>()
function siteErrorPage(): ProviderError {
  const error = new ProviderError('overloaded', 'chatgpt-web: the site shows its own error page instead of the app; nothing was sent')
  SITE_ERROR_PAGES.add(error)
  return error
}

export class ChatGptWebDriver {
  readonly map: UiMap
  /** Each stage of `open` as it starts and ends. */
  onStage: ((event: StageEvent) => void) | undefined
  private readonly origin: string
  private readonly timeouts: Required<Omit<DriverTimeouts, 'modeReadyMs' | 'modeSettleMs'>> & Pick<DriverTimeouts, 'modeReadyMs' | 'modeSettleMs'>
  /** What the map says of the site's URLs (`site`): read once, a map without them is refused. */
  private readonly urls: { conversation: RegExp; path: (id: string) => string }
  private readonly engines = new WeakMap<Page, UiEngine>()

  constructor(options: DriverOptions = {}) {
    this.map = shippedMap(options.overlay)
    const { site, settings } = this.map
    const need = <T>(value: T | undefined, name: string): T => {
      if (value === undefined) throw new ProviderError('config_error', `chatgpt-web: the UI map has no ${name}`)
      return value
    }
    this.origin = (options.origin ?? need(site?.origin, 'site.origin')).replace(/\/$/, '')
    const pattern = need(site?.conversationPath, 'site.conversationPath')
    this.urls = { conversation: new RegExp(need(site?.conversationUrl, 'site.conversationUrl')), path: (id) => pattern.replace('{id}', id) }
    this.timeouts = { pollMs: 250, readyMs: settings.readyMs, loadBackstopMs: settings.loadBackstopMs, ...options.timeouts }
  }

  /**
   * Signed in (composer present), signed out (positive evidence only), or unknown. The site's own
   * error page in place of the app is none of them: `overloaded`, a transient failure.
   */
  async checkAuth(page: Page): Promise<AuthState> {
    if (!page.url().startsWith(this.origin)) await page.goto(`${this.origin}/`, { waitUntil: 'domcontentloaded' })
    const engine = this.engine(page)
    try {
      // A page still loading is progress: `readyMs` is how long it may show nothing, with the map's wide backstop.
      const loading = (): Promise<boolean> => page.evaluate(() => document.readyState !== 'complete')
      await engine.waitFor(
        { anyOf: [{ state: 'auth.signed-in' }, { state: 'auth.signed-out' }, { state: 'auth.challenge' }, { state: 'site.error-page' }] },
        this.timeouts.readyMs,
        new Map(),
        { active: loading, backstopMs: this.timeouts.loadBackstopMs },
      )
    } catch {
      // Neither state: whatever the page shows instead is outlined as drift evidence, so it can be
      // read without opening the operator's browser.
      await engine.drift('composer.input').catch(() => undefined)
      return 'unknown'
    }
    // A challenge page is neither: only the operator can pass it, and loading again deepens it.
    if (await engine.state('auth.challenge'))
      throw new ProviderError(
        'challenge',
        'chatgpt-web: the site shows a challenge (Verify you are human); pass it in the login profile (system account login) and Save',
      )
    if (await engine.state('site.error-page')) throw siteErrorPage()
    if (!(await engine.state('auth.signed-out'))) return 'signed-in'
    if (await engine.state('auth.login-page')) return 'signed-out'
    // Only the logged-out home: a signed-in app may paint that shell before it loads its session, and
    // a false sign-out takes the operator to undo. It counts only if no composer appears meanwhile.
    if (
      await engine.waitFor({ state: 'auth.signed-in' }, this.map.settings.signedOutHoldMs).then(
        () => true,
        () => false,
      )
    )
      return 'signed-in'
    if (await engine.state('auth.signed-out')) return 'signed-out'
    await engine.drift('composer.input').catch(() => undefined)
    return 'unknown'
  }

  /** Navigate to a new or bound conversation in the requested mode. */
  async open(page: Page, options: OpenOptions): Promise<void> {
    await this.reach(page, options)
    await this.enterMode(page, this.engine(page), options)
  }

  /** Load the conversation's page and require a signed-in app on it. */
  private async reach(page: Page, options: OpenOptions): Promise<void> {
    if (options.conversation === 'temporary' && options.binding !== undefined) {
      throw new ProviderError('invalid_input', 'chatgpt-web: a temporary turn has no conversation to continue')
    }
    const url = options.binding ? `${this.origin}${this.urls.path(options.binding)}` : `${this.origin}/`
    // A kept tab already showing the conversation is checked as it is, never loaded again (ADR-0030).
    await this.staged('open', async () => {
      if (!(options.binding && (await this.showing(page, options.binding)))) await page.goto(url, { waitUntil: 'domcontentloaded' })
    })
    await this.staged('auth', async () => {
      // The site's own error page in place of the app (live, a fresh profile's first page): nothing
      // is typed yet, so it is loaded once more; a second one fails as transient.
      const auth = await this.checkAuth(page).catch(async (error: unknown) => {
        if (!SITE_ERROR_PAGES.has(error as object)) throw error
        await page.reload({ waitUntil: 'domcontentloaded' })
        return this.checkAuth(page)
      })
      if (auth === 'signed-out') throw new ProviderError('reauth_required', 'chatgpt-web: signed out')
      // Neither signed in nor signed out (outlined as drift): loading it again on this account only adds traffic.
      if (auth === 'unknown')
        throw new ProviderError(
          'ui_drift',
          'chatgpt-web: the page showed neither the composer nor a sign-in page in time (outlined as a ui.drift of composer.input)',
        )
    })
  }

  /** Chat on the home page (a temporary chat when asked), or kept in a bound conversation. */
  private async enterMode(page: Page, engine: UiEngine, options: OpenOptions): Promise<void> {
    if (!options.binding) {
      // A new conversation: Chat must be selected on the home page first, once the switch is there.
      await this.awaitModeSwitch(engine)
      await this.ensureChat(engine, 'on the home page')
      if (options.conversation === 'temporary') await engine.act('temporary.enable')
    } else if ((await engine.count('mode.group')) > 0) {
      await this.ensureChat(engine, 'in the bound conversation')
    }
    await this.requireChat(engine, 'after opening the conversation')
  }

  /**
   * Wait for the Chat/Work switch, which the site renders after the composer; a missing switch is
   * never read as Chat mode. Once shown, the mode it reads must hold for `modeSettleMs`, sampled every poll (a site that
   * restores its last mode late changes it under us); a change starts the hold again, and the whole wait ends at `modeReadyMs`. At the deadline
   * the page's state is named: a challenge, a signed-out page, or a mode unknown.
   */
  private async awaitModeSwitch(engine: UiEngine): Promise<void> {
    const readyMs = this.timeouts.modeReadyMs ?? this.map.settings.modeReadyMs
    const settleMs = this.timeouts.modeSettleMs ?? this.map.settings.modeSettleMs
    const deadline = Date.now() + readyMs
    // The mode is sampled every poll: any change (or the switch going) starts the hold again; the whole wait ends at the deadline.
    let seen: string | undefined
    let since = 0
    // Each page operation ends at the deadline too: one that hangs is a sample that never came (`undefined`). Naming the page's state afterwards gets a one-second window of its own.
    const bounded = async <T>(run: Promise<T>, until = deadline): Promise<T | undefined> => {
      let timer: NodeJS.Timeout | undefined
      try {
        return await Promise.race([
          run.catch(() => undefined),
          new Promise<undefined>((resolve) => {
            timer = setTimeout(() => resolve(undefined), Math.max(0, until - Date.now()))
          }),
        ])
      } finally {
        clearTimeout(timer)
      }
    }
    while (Date.now() < deadline) {
      const shown = ((await bounded(engine.count('mode.group'))) ?? 0) > 0
      // Only a mode that is known (pressed or not) can hold: an unreadable one is as good as no switch.
      const now = shown ? await bounded(this.pressed(engine)) : undefined
      if (now !== 'true' && now !== 'false') seen = undefined
      else if (seen === undefined || now !== seen) {
        seen = now
        since = Date.now()
      } else if (Date.now() - since >= settleMs && Date.now() <= deadline) return
      await sleep(Math.max(0, Math.min(this.timeouts.pollMs, deadline - Date.now())))
    }
    if (await bounded(engine.state('auth.challenge'), Date.now() + readyMs))
      throw new ProviderError('challenge', 'chatgpt-web: the site shows a challenge while the Chat/Work switch is awaited; nothing was sent')
    if (await bounded(engine.state('auth.signed-out'), Date.now() + readyMs))
      throw new ProviderError('reauth_required', 'chatgpt-web: signed out while the Chat/Work switch was awaited')
    throw new ProviderError(
      'ui_drift',
      `chatgpt-web: mode unknown: the Chat/Work switch did not appear within ${readyMs / 1000} s (or its mode kept changing); refusing to start a conversation in an unknown mode`,
    )
  }

  /** A stage of a turn, reported to `onStage` as it starts and ends. */
  private async staged<T>(stage: TurnStage, run: () => Promise<T>): Promise<T> {
    this.onStage?.({ stage, status: 'start' })
    try {
      const result = await run()
      this.onStage?.({ stage, status: 'ok' })
      return result
    } catch (error) {
      this.onStage?.({ stage, status: 'failed', error: (error as Error).message.split('\n')[0] ?? '' })
      throw error
    }
  }

  /**
   * What the page shows, for a failure nobody watched: its URL without query, the viewport, the UI
   * map's version, and the DOM's structure (tags, roles, aria-labels, data-testid, attribute names) with
   * scripts, styles and input values taken out and every text node and other attribute value (URLs
   * included) replaced by its length (`[text:42]`), cut to a fixed size. No cookie or storage is read.
   */
  async diagnostics(page: Page): Promise<PageDiagnostics> {
    const captured = await page.evaluate((limit) => {
      const root = document.documentElement.cloneNode(true) as HTMLElement
      root.querySelectorAll('script,style,noscript,svg,link,meta,template,iframe').forEach((el) => el.remove())
      root.querySelectorAll('input,textarea,select,[contenteditable]').forEach((el) => {
        el.textContent = ''
      })
      // Structure only: tags, attribute names, and the values of role, aria-label and data-testid; every other value and every text node is its length.
      for (const el of [root, ...root.querySelectorAll('*')]) {
        for (const attr of [...el.attributes]) {
          if (/^(on|style$|value$|checked$|srcset$)/.test(attr.name)) el.removeAttribute(attr.name)
          else if (!/^(role|aria-label|data-testid)$/.test(attr.name) && attr.value !== '') el.setAttribute(attr.name, `[text:${attr.value.length}]`)
        }
      }
      const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let node = texts.nextNode(); node; node = texts.nextNode())
        if ((node.nodeValue ?? '').trim() !== '') node.nodeValue = `[text:${node.nodeValue!.length}]`
      const html = root.outerHTML
      return { html: html.slice(0, limit), truncated: html.length > limit, width: window.innerWidth, height: window.innerHeight }
    }, DIAGNOSTIC_DOM_CHARS)
    const at = new URL(page.url(), this.origin)
    return {
      url: `${at.origin}${at.pathname}`,
      viewport: { width: captured.width, height: captured.height },
      uiMap: { revision: this.map.uiRevision, hash: this.map.hash },
      dom: captured.html,
      truncated: captured.truncated,
    }
  }

  /** The page shows `binding` already: its URL is the conversation's, and its turns are rendered. */
  private async showing(page: Page, binding: string): Promise<boolean> {
    return this.bindingOf(page) === binding && (await this.engine(page).count('turn.user')) > 0
  }

  /** Select Chat if it is not already the pressed mode, then require it. */
  private async ensureChat(engine: UiEngine, when: string): Promise<void> {
    if ((await this.pressed(engine)) !== 'true') await engine.act('mode.select-chat')
    await this.requireChat(engine, when)
  }

  private bindingOf(page: Page): string | undefined {
    const url = new URL(page.url())
    return this.urls.conversation.exec(url.pathname + url.search)?.[1]
  }

  engine(page: Page): UiEngine {
    let engine = this.engines.get(page)
    if (!engine) {
      engine = new UiEngine(page, this.map)
      this.engines.set(page, engine)
    }
    return engine
  }

  private async pressed(engine: UiEngine): Promise<string | null> {
    const chat = await engine.resolve('mode.chat', this.map.settings.resolveMs).catch(() => undefined)
    return chat ? chat.locator.getAttribute('aria-pressed') : null
  }

  /** Where the mode switch is shown, Chat must be the pressed one. */
  private async requireChat(engine: UiEngine, when: string): Promise<void> {
    if ((await engine.count('mode.group')) === 0) return
    if ((await this.pressed(engine)) !== 'true') {
      throw new ProviderError('ui_drift', `chatgpt-web: Chat mode is not selected ${when}; refusing to use Work (Codex quota)`)
    }
  }
}
