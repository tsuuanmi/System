/**
 * One headed Chrome on one private Xvfb for a whole test file (web-3b), instead of one of each per test. `page()` is a new tab with the
 * session of the previous test gone (cookies cleared; the fake sites are on different ports, so their storage never meets); `release(page)`
 * closes it, so a site's server does not wait for it. The Chrome and the Xvfb are stopped after the file. `starts` counts what was started.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'
import { CHROME, skipHeaded } from './headed.ts'
import { TIMEOUT_DEFAULTS } from '../../runtime-web/src/config.ts'
import { launch } from '../../runtime-web/src/launch.ts'
import { realSubprocess } from './process.ts'
import { startXvfb, type Display } from '../../runtime-web/src/display.ts'

type BrowserContext = Awaited<ReturnType<typeof launch>>
type Page = Awaited<ReturnType<BrowserContext['newPage']>>

export const starts = { xvfb: 0, chrome: 0 }
const root = mkdtempSync(join(tmpdir(), 'system-shared-chrome-'))
let display: Display | undefined
let context: BrowserContext | undefined
let launching: Promise<BrowserContext> | undefined

async function shared(): Promise<BrowserContext> {
  if (context) return context
  return (launching ??= (async () => {
    display = await startXvfb(realSubprocess())
    starts.xvfb++
    context = await launch({ profileDir: join(root, 'profile'), executablePath: CHROME, timeouts: { ...TIMEOUT_DEFAULTS } }, display)
    starts.chrome++
    return context
  })())
}

/** The shared Chrome's context, for a test that closes pages itself. */
export async function sharedContext(): Promise<BrowserContext> {
  const c = await shared()
  await c.clearCookies()
  return c
}
/** A new tab of the shared Chrome. */
export async function page(): Promise<Page> {
  return (await sharedContext()).newPage()
}
/** Close `tab`; the Chrome stays. */
export const release = (tab: Page): Promise<void> => tab.close().catch(() => undefined)

after(async () => {
  await context?.close().catch(() => {})
  await display?.stop()
  rmSync(root, { recursive: true, force: true })
  if (process.env.SYSTEM_TEST_COUNT && !skipHeaded) console.error(`shared-chrome-starts xvfb=${starts.xvfb} chrome=${starts.chrome}`)
})
