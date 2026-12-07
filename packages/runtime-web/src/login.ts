/**
 * The sign-in of the `web` Runtime (PROP-0005): the profile is signed
 * in by importing a cookie file the operator exported from their own browser,
 * by hand in a window on a real display, or in the remote viewer
 * (remote-login.ts). The browser is always headed, on a display this owns. A
 * cookie value is never stored outside the profile or reported.
 */
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { BrowserContext, Cookie } from 'patchright-core'
import type { SignInReport as LoginReport } from '@system/work/contract'
import { clockMs, navigationMs, type WebConfig } from './config.ts'
import { startXvfb, type Display } from './display.ts'
import type { UiMap } from './driver/index.ts'
import { closeBrowser, launch, launchBounded, profileLockPid, startTimeOf } from './launch.ts'
import { authState, proceduresOf } from './turn.ts'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** How long an imported session cookie lives in the profile. */
const SESSION_COOKIE_DAYS = 30

const domainOf = (domain: string, allowed: readonly string[]) =>
  allowed.some((d) => domain.replace(/^\./, '') === d || domain.replace(/^\./, '').endsWith(`.${d}`))
/** What `context.addCookies` takes; a cookie file never has all of Playwright's fields. */
type ImportedCookie = Omit<Cookie, 'sameSite'> & { sameSite?: Cookie['sameSite'] }
const SAME_SITE: Record<string, Cookie['sameSite']> = { no_restriction: 'None', none: 'None', lax: 'Lax', strict: 'Strict' }

/** A cookie file the operator exported from their own browser: a JSON list (browser extensions) or Netscape text. Only cookies of `domains` (the UI map's `site.cookieDomains`) are kept. */
export function parseCookies(text: string, domains: readonly string[]): { cookies: ImportedCookie[]; skipped: number } {
  const all: ImportedCookie[] = []
  const trimmed = text.trim()
  if (/^[[{]/.test(trimmed)) {
    let json: unknown
    try {
      json = JSON.parse(trimmed)
    } catch {
      throw new Error('the cookie file is neither a JSON cookie export nor a Netscape cookie file')
    }
    for (const c of (Array.isArray(json) ? json : ((json as { cookies?: unknown[] })?.cookies ?? [])) as Record<string, unknown>[]) {
      if (typeof c?.name !== 'string' || typeof c.value !== 'string' || typeof c.domain !== 'string') continue
      const sameSite = SAME_SITE[String(c.sameSite).toLowerCase()]
      all.push({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: typeof c.path === 'string' ? c.path : '/',
        secure: c.secure === true,
        httpOnly: c.httpOnly === true,
        expires: c.session !== true && typeof c.expirationDate === 'number' ? Math.floor(c.expirationDate) : -1,
        ...(sameSite ? { sameSite } : {}),
      })
    }
  } else {
    for (const raw of trimmed.split('\n')) {
      const httpOnly = raw.startsWith('#HttpOnly_')
      const fields = (httpOnly ? raw.slice('#HttpOnly_'.length) : raw).replace(/\r$/, '').split('\t')
      if ((raw.startsWith('#') && !httpOnly) || fields.length < 7) continue
      const expires = Number(fields[4])
      all.push({
        name: fields[5]!,
        value: fields.slice(6).join('\t'),
        domain: fields[0]!,
        path: fields[2]!,
        secure: fields[3] === 'TRUE',
        httpOnly,
        expires: expires > 0 ? expires : -1,
      })
    }
    if (!all.length) throw new Error('the cookie file is neither a JSON cookie export nor a Netscape cookie file')
  }
  const cookies = all.filter((c) => domainOf(c.domain!, domains))
  if (!cookies.length) throw new Error(`no cookie for ${domains[0]} in the file`)
  return { cookies, skipped: all.length - cookies.length }
}

interface LoginOptions {
  /** The contents of a cookie file; read once by the caller and never stored. */
  cookies?: string
  /** The operator's own `DISPLAY`, for a manual sign-in in a window they can see; without it only cookies work (or the remote viewer). */
  display?: string
  /** Only for tests: which cookie domains to keep. */
  cookieDomains?: string[]
  /** How long a manual sign-in waits, in milliseconds; default the account's `timeouts.login`. */
  waitMs?: number
  /** Only for tests: what starts Chrome (default `launch`). */
  launcher?: typeof launch
}

/** The `Display` for a window the operator can see on their own `DISPLAY`. */
const visible = (display: string): Display => ({ display, pid: 0, env: { DISPLAY: display }, stop: async () => {} })

/** Chrome forgets a session cookie when it closes, and the next launch is a new one: give it a lifetime. Values are neither read nor reported. */
export async function keepSessionCookies(context: BrowserContext): Promise<void> {
  const lifetime = Math.floor(Date.now() / 1000) + SESSION_COOKIE_DAYS * 86400
  const session = (await context.cookies()).filter((c) => c.expires === -1)
  if (session.length) await context.addCookies(session.map((c) => ({ ...c, expires: lifetime })))
}

/** What could not be verified about closing Chrome goes into the report's detail. */
export const noted = (report: LoginReport, unverified: string | undefined): LoginReport =>
  unverified ? { ...report, detail: `${report.detail} (${unverified})` } : report

/** Open the profile headed on `display`, load the page and say whether it is signed in. Nothing is typed or clicked. */
export async function checkSignedIn(web: WebConfig, map: UiMap, display: Display): Promise<LoginReport> {
  const context = await launchBounded(launch, web, display)
  const pid = profileLockPid(web.profileDir)
  const start = pid === undefined ? undefined : startTimeOf(pid)
  let report: LoginReport
  let unverified: string | undefined
  try {
    const page = context.pages()[0] ?? (await context.newPage())
    await page.goto(web.url, { waitUntil: 'domcontentloaded', timeout: navigationMs(web) })
    const procedures = proceduresOf(page, web, map)
    try {
      report = await authState(procedures, map)
    } finally {
      procedures.dispose()
    }
  } finally {
    unverified = await closeBrowser(context, pid, clockMs(web, 'close'), start)
  }
  return noted(report, unverified)
}

/** Sign the profile in, by cookies or by hand in a visible window, then report whether it is signed in. A cookie value is never part of the report. */
export async function webLogin(subprocess: SubprocessRuntime, web: WebConfig, map: UiMap, options: LoginOptions = {}): Promise<LoginReport> {
  if (options.cookies === undefined && !options.display)
    throw new Error(
      'no display is available for a manual sign-in (DISPLAY is not set): import cookies (system workers login <account> --cookies <file>) or sign in remotely (--remote)',
    )
  const parsed = options.cookies === undefined ? undefined : parseCookies(options.cookies, options.cookieDomains ?? map.site?.cookieDomains ?? [])
  // The same headed browser as an attempt, on its own Xvfb unless the operator's display is given for a manual sign-in.
  const display = options.display ? visible(options.display) : await startXvfb(subprocess, { startMs: clockMs(web, 'launch') })
  let context: BrowserContext | undefined
  let pid: number | undefined
  let start: string | undefined
  let unverified: string | undefined
  let report: LoginReport
  try {
    context = await launchBounded(options.launcher ?? launch, web, display)
    pid = profileLockPid(web.profileDir)
    start = pid === undefined ? undefined : startTimeOf(pid)
    // Chrome forgets a session cookie when it closes, and the next attempt is a new launch: give it a lifetime.
    const lifetime = Math.floor(Date.now() / 1000) + SESSION_COOKIE_DAYS * 86400
    if (parsed) await context.addCookies(parsed.cookies.map((c) => (c.expires === -1 ? { ...c, expires: lifetime } : c)))
    const page = context.pages()[0] ?? (await context.newPage())
    await page.goto(web.url, { waitUntil: 'domcontentloaded', timeout: navigationMs(web) })
    const deadline = Date.now() + (parsed ? 0 : (options.waitMs ?? clockMs(web, 'login')))
    let closed = false
    context.on('close', () => {
      closed = true
    })
    const procedures = proceduresOf(page, web, map)
    let state = await authState(procedures, map)
    while (!parsed && !state.signedIn && !closed && Date.now() < deadline) {
      await sleep(1000)
      // Only a composer sends the page to the full check: it loads the site's home, which would pull the operator off a sign-in page.
      if (await procedures.engine.state(map.auth.signedIn).catch(() => false)) state = await authState(procedures, map).catch(() => state)
    }
    procedures.dispose()
    // Let the session reach the profile before the window closes.
    if (state.signedIn && !parsed) await sleep(3000)
    const imported = parsed ? { imported: parsed.cookies.length, skipped: parsed.skipped } : {}
    report = { ...state, ...imported }
  } finally {
    // Bounded by the close clock, and the Chrome this process started is killed when it will not exit.
    if (context) unverified = await closeBrowser(context, pid, clockMs(web, 'close'), start)
    await display.stop()
  }
  return noted(report, unverified)
}
