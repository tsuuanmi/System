/**
 * Which Chrome the `web` Runtime launches (PROP-0005): the configured
 * path (`chromePath`), then `CHROME_PATH`, then a system Chrome found on `PATH`, no older than the engine's
 * Chromium, then the **managed** Chrome: Google's own package of the version pinned in
 * `chrome.lock.json`, fetched, held to the lock's sha256 and unpacked under
 * `<DSH_HOME>/system/browsers` the first time it is needed. It is unpacked with `dpkg-deb`, never installed:
 * nothing outside that directory changes and no root is needed. A Chrome much older
 * than the engine's Chromium is a browser chatgpt.com's challenge treats as
 * suspect, and Playwright's calls expect the newer protocol. It is Google's Chrome and not Chrome for Testing
 * because a Site sees the difference (operator, 2026-12-06; the measurements are in PLAN.md, WW).
 */
import { execFile, execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { CLOCKS, dshHomeFromEnv } from '@system/work/contract'
import { findOnPath } from './display.ts'
import { refuseBrowser } from './no-browser.ts'

/** Google's package of the pinned Chrome for one platform: where it is, what it must hash to, and the Chrome inside it. */
interface ChromePackage {
  url: string
  sha256: string
  executable: string
}

interface ChromeLock {
  version: string
  /** By `<process.platform>-<process.arch>`. */
  packages: Record<string, ChromePackage>
}

export const CHROME_LOCK: ChromeLock = JSON.parse(readFileSync(new URL('../chrome.lock.json', import.meta.url), 'utf8')) as ChromeLock

const PLATFORM = `${process.platform}-${process.arch}`

/** The names a system Chrome has; each is looked up on `PATH`, in this order, so no install directory is assumed. */
const CHROME_NAMES = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']

/** The system Chromes on `PATH`, in the order of `CHROME_NAMES`. */
export function systemChromes(): string[] {
  return CHROME_NAMES.flatMap((name) => findOnPath([name]) ?? [])
}

/** The Chromium major that patchright-core is built against. */
export function engineChromiumMajor(): number {
  const pkg = createRequire(import.meta.url).resolve('patchright-core/package.json')
  const { browsers } = JSON.parse(readFileSync(join(dirname(pkg), 'browsers.json'), 'utf8')) as { browsers: Array<{ name: string; browserVersion: string }> }
  return Number(browsers.find((b) => b.name === 'chromium')?.browserVersion.split('.')[0])
}

/** The major version `path --version` reports, or undefined when it does not run. */
export function chromeMajor(path: string): number | undefined {
  refuseBrowser()
  try {
    const major = /(\d+)\.\d+\.\d+/.exec(execFileSync(path, ['--version'], { encoding: 'utf8', timeout: CLOCKS.toolProbeBackstopMs }))?.[1]
    return major === undefined ? undefined : Number(major)
  } catch {
    return undefined
  }
}

/** `<DSH_HOME>/system/browsers`, for a caller that has no Cordis context. */
const defaultBrowsersDir = () => join(dshHomeFromEnv(), 'system', 'browsers')

/** Where the pinned managed Chrome is unpacked. */
const managedRoot = (dir: string, lock: ChromeLock): string => join(dir, 'google-chrome', lock.version)

/** The pinned managed Chrome's path, whether or not it is installed yet. A platform the lock has no package for has none: its path is one that never exists. */
export function managedChromePath(dir: string = defaultBrowsersDir(), lock: ChromeLock = CHROME_LOCK): string {
  return join(managedRoot(dir, lock), lock.packages[PLATFORM]?.executable ?? 'chrome')
}

export interface ChromeChoice {
  path: string
  source: 'configured' | 'env' | 'system' | 'managed'
}

interface DiscoverOptions {
  standard?: readonly string[]
  managedDir?: string
}

/** The Chrome to run: never undefined, because the managed build is installed by `ensureChrome` when it is the choice and is missing. */
export function discoverChrome(configured: string | undefined, options: DiscoverOptions = {}): ChromeChoice {
  if (configured !== undefined) {
    if (!existsSync(configured)) throw new Error(`the configured Chrome path does not exist: ${configured}`)
    return { path: configured, source: 'configured' }
  }
  const env = process.env.CHROME_PATH
  if (env && existsSync(env)) return { path: env, source: 'env' }
  const minimum = engineChromiumMajor()
  for (const path of options.standard ?? systemChromes()) {
    if (existsSync(path) && (chromeMajor(path) ?? 0) >= minimum) return { path, source: 'system' }
  }
  return { path: managedChromePath(options.managedDir), source: 'managed' }
}

/** Put the package's files under `into`, which does not exist yet. */
type Installer = (pkg: ChromePackage, into: string) => Promise<void>

/**
 * Fetch the package beside `into`, hold it to its sha256 and unpack it into `into`. The fetch has no total limit: it is given up
 * on only when no byte arrives for `chromeDownloadStallMs`.
 */
async function unpackPackage(pkg: ChromePackage, into: string): Promise<void> {
  const unpacker = findOnPath(['dpkg-deb'])
  if (!unpacker) throw new Error('dpkg-deb is not on PATH, and it unpacks the package')
  const file = `${into}.deb`
  try {
    const stop = new AbortController()
    const stalled = () => stop.abort()
    let stall = setTimeout(stalled, CLOCKS.chromeDownloadStallMs)
    const hash = createHash('sha256')
    try {
      const response = await fetch(pkg.url, { signal: stop.signal })
      if (!response.ok || !response.body) throw new Error(`${pkg.url} answered ${response.status}`)
      await pipeline(
        Readable.fromWeb(response.body as never),
        async function* (chunks: AsyncIterable<Buffer>) {
          for await (const chunk of chunks) {
            clearTimeout(stall)
            stall = setTimeout(stalled, CLOCKS.chromeDownloadStallMs)
            hash.update(chunk)
            yield chunk
          }
        },
        createWriteStream(file, { mode: 0o600 }),
        { signal: stop.signal },
      )
    } catch (error) {
      if (stop.signal.aborted) throw new Error(`no byte of ${pkg.url} arrived for ${CLOCKS.chromeDownloadStallMs / 1000} s`, { cause: error })
      throw error
    } finally {
      clearTimeout(stall)
    }
    const sha256 = hash.digest('hex')
    if (sha256 !== pkg.sha256) throw new Error(`${pkg.url} has sha256 ${sha256}, and the lock says ${pkg.sha256}`)
    await promisify(execFile)(unpacker, ['--extract', file, into])
  } finally {
    rmSync(file, { force: true })
  }
}

const installing = new Map<string, Promise<string>>()

/** Install the pinned managed Chrome unless it is present; concurrent calls for one directory share one install. */
export function installManagedChrome(options: { dir?: string; lock?: ChromeLock; install?: Installer } = {}): Promise<string> {
  const dir = options.dir ?? defaultBrowsersDir()
  const lock = options.lock ?? CHROME_LOCK
  const path = managedChromePath(dir, lock)
  if (existsSync(path)) return Promise.resolve(path)
  const key = `${dir}\0${lock.version}`
  let run = installing.get(key)
  if (!run) {
    const root = managedRoot(dir, lock)
    // Unpacked beside its place and moved there whole, so a Chrome that is found is a whole one, whoever else installs it meanwhile.
    const part = `${root}.${randomUUID()}`
    run = (async () => {
      const pkg = lock.packages[PLATFORM]
      if (!pkg) throw new Error(`the lock has no package for ${PLATFORM}; install Google Chrome and name it in the Account's chromePath or in CHROME_PATH`)
      // Owner-only, whatever the process umask.
      mkdirSync(dirname(root), { recursive: true, mode: 0o700 })
      await (options.install ?? unpackPackage)(pkg, part)
      try {
        renameSync(part, root)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'ENOTEMPTY' && code !== 'EEXIST') throw error
        // Another process installed it first: a place with its executable is the answer and nothing is removed.
        if (!existsSync(path)) {
          // A place without its executable is not a Chrome (an interrupted delete, a full disk): moved aside by one rename, then replaced.
          const aside = `${root}.${randomUUID()}.old`
          renameSync(root, aside)
          renameSync(part, root)
          try {
            rmSync(aside, { recursive: true, force: true })
          } catch {
            // Leftover only; the install is done.
          }
        }
      }
      return path
    })()
      .catch((error: Error) => {
        throw new Error(`could not install Google Chrome ${lock.version} under ${dir}: ${error.message.split('\n')[0]}`, { cause: error })
      })
      .finally(() => {
        rmSync(part, { recursive: true, force: true })
        installing.delete(key)
      })
    installing.set(key, run)
  }
  return run
}

/** The executable to launch: the choice, after installing the managed build if that is the choice and it is missing. */
export async function ensureChrome(configured: string | undefined, managedDir?: string): Promise<ChromeChoice> {
  const choice = discoverChrome(configured, { ...(managedDir ? { managedDir } : {}) })
  if (choice.source === 'managed' && !existsSync(choice.path)) await installManagedChrome({ ...(managedDir ? { dir: managedDir } : {}) })
  return choice
}
