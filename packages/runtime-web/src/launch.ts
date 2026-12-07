/**
 * Chrome on an Account's profile (PROP-0005): a genuine headed Chrome, never headless, on a display nobody watches,
 * without the flags that advertise automation. The profile on disk is the Account's credential; Chrome's own lock
 * (`SingletonLock`) says which process holds it.
 */
import { chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync } from 'node:fs'
import { hostname, tmpdir, userInfo } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { chromium, errors, type BrowserContext } from 'patchright-core'
import { exited, parentOf, processAlive, startOf } from '@system/attempt'
import { ensureChrome } from './chrome.ts'
import { clockMs, launchTimeoutMs, within, type LaunchConfig } from './config.ts'
import type { Display } from './display.ts'
import { refuseBrowser } from './no-browser.ts'

/** Chrome's profile lock is a socket at `$TMPDIR/org.chromium.Chromium.XXXXXX/SingletonSocket`, and a socket path may be 107 bytes at most. */
const MAX_TMPDIR = 55

/** The platform's own temporary directory, whatever `TMPDIR` says: `os.tmpdir()` with the variables it reads set aside for the call. */
function platformTmpdir(): string {
  const names = ['TMPDIR', 'TMP', 'TEMP'] as const
  const saved = names.map((name) => process.env[name])
  for (const name of names) delete process.env[name]
  try {
    return tmpdir()
  } finally {
    names.forEach((name, i) => {
      if (saved[i] !== undefined) process.env[name] = saved[i]
    })
  }
}

/**
 * The `TMPDIR` for Chrome: the usual one (`os.tmpdir()`, so `TMPDIR`), or when that is too deep (a throwaway HOME, a worktree) a
 * short owner-only directory of the user's own, under the user's runtime directory (`XDG_RUNTIME_DIR`) or the platform's.
 */
export function chromeTmpdir(): string {
  const usual = tmpdir()
  if (usual.length <= MAX_TMPDIR) return usual
  const parent = [process.env.XDG_RUNTIME_DIR, platformTmpdir()].find(
    (dir): dir is string => !!dir && join(dir, `system-chrome-${userInfo().uid}`).length <= MAX_TMPDIR,
  )
  if (!parent)
    throw new Error(`TMPDIR (${usual}) is too deep for Chrome's profile socket (${MAX_TMPDIR} characters at most); set TMPDIR to a shorter directory`)
  const short = join(parent, `system-chrome-${userInfo().uid}`)
  mkdirSync(short, { recursive: true, mode: 0o700 })
  const stat = lstatSync(short)
  if (!stat.isDirectory() || stat.uid !== userInfo().uid)
    throw new Error(`${short} is not a directory of this user; Chrome's profile socket needs a short TMPDIR`)
  chmodSync(short, 0o700)
  return short
}

/** The profile directory, owner-only, created when first needed. */
function ensureProfile(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
}

/** The host and process a profile's lock names (`SingletonLock` -> `host-pid`; a host name may hold `-`), if it names one. */
function lockOf(profileDir: string): { host: string; pid: number } | undefined {
  try {
    const target = readlinkSync(join(profileDir, 'SingletonLock'))
    const cut = target.lastIndexOf('-')
    const pid = Number(target.slice(cut + 1))
    return cut > 0 && Number.isInteger(pid) && pid > 0 ? { host: target.slice(0, cut), pid } : undefined
  } catch {
    return undefined
  }
}

/** The process that holds the profile, from Chrome's own lock (`SingletonLock` -> `host-pid`), if any. It may be a stale lock: see `profileHolder`. */
export function profileLockPid(profileDir: string): number | undefined {
  return lockOf(profileDir)?.pid
}

/** The arguments of a process (`/proc/<pid>/cmdline`: NUL-separated), or undefined when they cannot be read. */
function commandLine(pid: number): string[] | undefined {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8')
      .split('\0')
      .filter((arg) => arg !== '')
  } catch {
    return undefined
  }
}

const realOrSame = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** Whether a command line has a `--user-data-dir=` whose real path is the profile's (a relative one is the process's own working directory's). */
function namesProfile(args: string[], pid: number, profileDir: string): boolean {
  const wanted = realOrSame(resolve(profileDir))
  let cwd: string | undefined
  return args.some((arg) => {
    if (!arg.startsWith('--user-data-dir=')) return false
    const dir = arg.slice('--user-data-dir='.length)
    if (!isAbsolute(dir) && cwd === undefined) {
      try {
        cwd = readlinkSync(`/proc/${pid}/cwd`)
      } catch {
        cwd = process.cwd()
      }
    }
    return realOrSame(resolve(cwd ?? '/', dir)) === wanted
  })
}

/** A lock that holds a profile: the host and process it names. */
export type ProfileHolder = { host: string; pid: number }

/**
 * Who holds the profile, if anyone: whatever its lock names, unless the lock is stale. A lock is stale only when it names this host
 * and either no process has its pid, or that process's command line can be read and has no `--user-data-dir=` that is the profile
 * (after a reboot or a crash the pid may belong to any process). A lock of another host and a process whose command line cannot be read hold.
 */
export function profileHolder(profileDir: string): ProfileHolder | undefined {
  const lock = lockOf(profileDir)
  if (lock === undefined) return undefined
  if (lock.host !== hostname()) return lock
  if (!processAlive(lock.pid)) return undefined
  const args = commandLine(lock.pid)
  return args === undefined || namesProfile(args, lock.pid, profileDir) ? lock : undefined
}

/** What a refusal says of a holder: the process on this host, or the other host and the lock file a person can remove. */
export function holderText(profileDir: string, holder: ProfileHolder): string {
  return holder.host === hostname()
    ? `a running Chrome (pid ${holder.pid})`
    : `a lock of the host ${holder.host} (${join(profileDir, 'SingletonLock')}); remove that file if no Chrome runs there`
}

/** A lock with no live holder is removed (with Chrome's socket and cookie it points at), so Chrome starts on the profile. */
function clearStaleLock(profileDir: string): void {
  if (lockOf(profileDir) === undefined || profileHolder(profileDir) !== undefined) return
  for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) rmSync(join(profileDir, name), { force: true })
}

/**
 * Chrome's own switches, copied from System 1's browser-patchright (CHROME_ARGS): pages render and update as if in the foreground
 * on a display nobody watches. The window is a real window of the display's size, so there is no emulated viewport.
 */
export const CHROME_ARGS = [
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--window-position=0,0',
  '--window-size=1280,900',
  // An X client of the display it is given, never of a Wayland compositor the Host may have: there its window would be seen.
  '--ozone-platform=x11',
]
/** Keep the sandbox and the OS keyring; never advertise automation (System 1's IGNORED_DEFAULT_ARGS). */
export const IGNORED_DEFAULT_ARGS = ['--no-sandbox', '--password-store=basic', '--use-mock-keychain', '--enable-automation']

/**
 * Keep Chrome from reopening old tabs, before it starts (WW1; measured 2026-11-07: a profile with 17
 * restored tabs held Playwright's launch for the full 60 s, so cleaning up after launch is too late):
 * the profile's startup preference is a new tab page and its last exit is marked clean, and its tab
 * sessions (`Default/Sessions`) are removed. The preferences alone do not stop it: `--restore-last-session`
 * (below) outranks them, and Chrome keeps the profile's session-only cookies only while it restores, so
 * the flag stays and the sessions go. Cookies, Login Data, Local Storage, Session Storage and IndexedDB are
 * never touched. A profile a running Chrome holds is left alone.
 */
export async function prepareProfile(dir: string): Promise<void> {
  if (profileHolder(dir) !== undefined) return
  clearStaleLock(dir)
  const file = join(dir, 'Default', 'Preferences')
  let prefs: Record<string, Record<string, unknown>> | undefined
  try {
    prefs = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, unknown>>
  } catch {
    // None yet (a new profile), or unreadable: Chrome writes its own.
  }
  if (prefs && typeof prefs === 'object') {
    prefs.session = { ...prefs.session, restore_on_startup: 5 }
    prefs.profile = { ...prefs.profile, exit_type: 'Normal', exited_cleanly: true }
    await writeFileAtomic(file, JSON.stringify(prefs), { mode: 0o600 })
  }
  rmSync(join(dir, 'Default', 'Sessions'), { recursive: true, force: true })
}

/**
 * Chrome on the profile, headed, on `display`: a genuine browser (no user-agent override, no fingerprint spoofing,
 * no automation flags), reopening the last session so the profile's session-only cookies survive (its tabs do not:
 * `prepareProfile`). There is no headless mode: a real window is closer to the operator's own browser and is challenged less.
 */
export const launch = async (web: LaunchConfig, display: Display): Promise<BrowserContext> => {
  refuseBrowser()
  // Another live Chrome on the profile: nothing is prepared and nothing is launched (it would hand the start to that Chrome).
  const holder = profileHolder(web.profileDir)
  if (holder !== undefined) throw new Error(`the profile ${web.profileDir} is held by ${holderText(web.profileDir, holder)}; not launching on it`)
  ensureProfile(web.profileDir)
  await prepareProfile(web.profileDir)
  const chrome = await ensureChrome(web.executablePath, web.managedDir)
  return chromium.launchPersistentContext(web.profileDir, {
    executablePath: chrome.path,
    headless: false,
    env: { ...process.env, ...display.env, TMPDIR: chromeTmpdir() } as Record<string, string>,
    viewport: null,
    ignoreDefaultArgs: IGNORED_DEFAULT_ARGS,
    args: ['--restore-last-session', '--disable-background-mode', ...CHROME_ARGS],
    timeout: launchTimeoutMs(web),
  })
}

/** The start time of the process `pid` now, to tell it from a process that later gets the same pid; undefined when /proc cannot say. */
export function startTimeOf(pid: number): string | undefined {
  const start = startOf(pid)
  return start === 'gone' || start === 'unknown' ? undefined : start
}

/** Whether the process `pid` (started at `start`, when known) is gone within `ms`: another process under the pid is not it. */
export async function gone(pid: number, ms: number, start?: string): Promise<boolean> {
  for (const end = Date.now() + ms; !exited(pid, start); await new Promise((resolve) => setTimeout(resolve, 50))) if (Date.now() > end) return false
  return true
}

/** Kill the process group of the Chrome `pid` (Playwright starts it as a group of its own); the process alone when that fails. */
export function killChrome(pid: number): void {
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, 'SIGKILL')
      return
    } catch {
      // Not a group leader, or gone.
    }
  }
}

/**
 * Chrome closed within `ms` and shown to have exited, killed when it has not (`pid` is the process of the Chrome this
 * process launched, from the profile's lock; nothing else is ever killed). Never waits longer than the clocks, however Chrome hangs.
 * The result is what could not be verified, if anything.
 */
export async function closeBrowser(context: BrowserContext, pid: number | undefined, ms: number, start?: string): Promise<string | undefined> {
  await within(ms, context.close()).catch(() => undefined)
  if (pid === undefined) return 'the browser process was not identified (no profile lock holder after launch); its exit is unverified'
  if (await gone(pid, ms, start)) return undefined
  if (parentOf(pid) !== process.pid) return `the browser process ${pid} is not a child of this process; it was not killed`
  if (exited(pid, start)) return undefined
  killChrome(pid)
  await gone(pid, ms, start)
  return `the browser process ${pid} did not exit when it was closed; it was killed`
}

/**
 * One launch, ended at the launch clock plus a margin even when it neither returns nor fails. A launch that
 * fails or is abandoned must not leave Chrome running: the process that took the profile's lock since the launch began
 * is killed only when this process started it (its parent is this process): a Chrome that took the profile some other way is never ours. A context that comes up late is closed.
 */
export async function launchBounded(launcher: typeof launch, web: LaunchConfig, display: Display): Promise<BrowserContext> {
  const before = profileLockPid(web.profileDir)
  const started = launcher(web, display)
  let timer: NodeJS.Timeout | undefined
  const gaveUp = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new errors.TimeoutError(`launchPersistentContext did not return within ${launchTimeoutMs(web) / 1000} s`)),
      launchTimeoutMs(web) + clockMs(web, 'launchGrace'),
    )
  })
  try {
    return await Promise.race([started, gaveUp])
  } catch (error) {
    const pid = profileLockPid(web.profileDir)
    if (pid !== undefined && pid !== before && !exited(pid, startTimeOf(pid)) && parentOf(pid) === process.pid) killChrome(pid)
    // Nothing waits for the late context: neither its launch failing nor its close failing may reach the process.
    void started.then((late) => late.close()).catch(() => {})
    throw error
  } finally {
    clearTimeout(timer)
  }
}
