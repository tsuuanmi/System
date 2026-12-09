/**
 * Chrome on an Account's profile (PROP-0005): a genuine headed Chrome, never headless, on a display nobody watches,
 * without the flags that advertise automation. The profile on disk is the Account's credential; Chrome's own lock
 * (`SingletonLock`) says which process holds it.
 */
import { chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync } from 'node:fs'
import { hostname, tmpdir, userInfo } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { chromium, errors, type BrowserContext } from 'patchright-core'
import { exited, parentOf, processAlive, startOf } from '@system/attempt'
import { CLOCKS } from '@system/work/contract'
import { discoverChrome, ensureChrome, type ChromeChoice } from './chrome.ts'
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

/** What the lock check reads from `/proc/<pid>`: replaced in tests when a process's entry cannot be read. */
export interface ProcReader {
  cmdline(pid: number): string[] | undefined
  cwd(pid: number): string | undefined
  exe(pid: number): string | undefined
  /** Signal the Chrome `pid` (its process group): replaced in tests by a stand-in that records. */
  kill(pid: number): void
}

/** The default `/proc` reader. */
export const defaultProc: ProcReader = {
  cmdline(pid: number): string[] | undefined {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, 'utf8')
        .split('\0')
        .filter((arg) => arg !== '')
    } catch {
      return undefined
    }
  },
  cwd(pid: number): string | undefined {
    try {
      return readlinkSync(`/proc/${pid}/cwd`)
    } catch {
      return undefined
    }
  },
  exe(pid: number): string | undefined {
    try {
      return readlinkSync(`/proc/${pid}/exe`)
    } catch {
      return undefined
    }
  },
  kill: (pid) => killChrome(pid),
}

export interface ProfileHolderOptions {
  executablePath?: string
  managedDir?: string
  proc?: ProcReader
}

/** Whether `a` and `b` are the same directory by device and inode; `onUnreadable` when either cannot be read. */
function sameDirectory(a: string, b: string, onUnreadable = true): boolean {
  try {
    const sa = statSync(a)
    const sb = statSync(b)
    return sa.dev === sb.dev && sa.ino === sb.ino
  } catch {
    return onUnreadable
  }
}

function accountChromePath(options: ProfileHolderOptions): string | undefined {
  try {
    return discoverChrome(options.executablePath, { ...(options.managedDir ? { managedDir: options.managedDir } : {}) }).path
  } catch {
    return undefined
  }
}

/**
 * Whether a live process's command line names the profile (same device and inode as `profileDir`, or `onUnreadable`
 * when the working directory or directory stat cannot be read), or (when `onUnreadable` is true, for lock safety)
 * has no `--user-data-dir=` at all while its executable (`/proc/<pid>/exe`) is the Chrome this Account would run.
 */
function namesProfile(args: string[], pid: number, profileDir: string, options: ProfileHolderOptions, proc: ProcReader, onUnreadable = true): boolean {
  const dataDirs = args.filter((arg) => arg.startsWith('--user-data-dir=')).map((arg) => arg.slice('--user-data-dir='.length))
  if (dataDirs.length === 0) {
    if (!onUnreadable) return false
    const exe = proc.exe(pid)
    if (exe === undefined) return true
    const chrome = accountChromePath(options)
    if (chrome === undefined) return false
    try {
      const a = statSync(exe)
      const b = statSync(chrome)
      return a.dev === b.dev && a.ino === b.ino
    } catch {
      return false
    }
  }
  let cwd: string | undefined
  let cwdRead = false
  return dataDirs.some((dir) => {
    if (!isAbsolute(dir)) {
      if (!cwdRead) {
        cwd = proc.cwd(pid)
        cwdRead = true
      }
      if (cwd === undefined) return onUnreadable
    }
    return sameDirectory(resolve(cwd ?? '/', dir), profileDir, onUnreadable)
  })
}

/** A lock that holds a profile: the host and process it names. */
export type ProfileHolder = { host: string; pid: number }

/**
 * Who holds the profile, if anyone: whatever its lock names, unless the lock is stale. A lock is stale only when it names this host
 * and either no process has its pid, or that process's command line can be read and names another `--user-data-dir=` (readable, with
 * readable working directory when relative), or has no `--user-data-dir=` and its executable is not this Account's Chrome.
 */
export function profileHolder(profileDir: string, options: ProfileHolderOptions = {}): ProfileHolder | undefined {
  const lock = lockOf(profileDir)
  if (lock === undefined) return undefined
  if (lock.host !== hostname()) return lock
  if (!processAlive(lock.pid)) return undefined
  const proc = options.proc ?? defaultProc
  const args = proc.cmdline(lock.pid)
  return args === undefined || namesProfile(args, lock.pid, profileDir, options, proc) ? lock : undefined
}

/** What a refusal says of a holder: the process on this host, or the other host and the lock file a person can remove. */
export function holderText(profileDir: string, holder: ProfileHolder): string {
  return holder.host === hostname()
    ? `a running Chrome (pid ${holder.pid}); the profile is free once that process ends`
    : `a lock of the host ${holder.host} (${join(profileDir, 'SingletonLock')}); remove that file if no Chrome runs there`
}

/** A lock with no live holder is removed (with Chrome's socket and cookie it points at), so Chrome starts on the profile. */
function clearStaleLock(profileDir: string, options: ProfileHolderOptions = {}): void {
  if (lockOf(profileDir) === undefined || profileHolder(profileDir, options) !== undefined) return
  for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) rmSync(join(profileDir, name), { force: true })
}

/**
 * The features patchright disables itself (its `disabledFeatures`, chromiumSwitches.ts), and the one System adds. Chrome reads only
 * the last `--disable-features`, and ours comes after patchright's, so ours holds both lists. OptimizationGuideModelExecution off
 * has the effect of the policy GenAILocalFoundationalModelSettings = 1 (no root): Chrome 155 neither downloads nor keeps its
 * on-device model (chromeai-3). The smoke test chatgpt-web.test.ts compares the patchright part with the installed package.
 */
const DISABLED_FEATURES = [
  'AvoidUnnecessaryBeforeUnloadCheckSync',
  'DestroyProfileOnBrowserClose',
  'DialMediaRouteProvider',
  'GlobalMediaControls',
  'HttpsUpgrades',
  'LensOverlay',
  'MediaRouter',
  'PaintHolding',
  'ThirdPartyStoragePartitioning',
  'BlockOriginHeaderModificationOnRedirect',
  'Translate',
  'AutoDeElevate',
  'OptimizationHints',
  'msForceBrowserSignIn',
  'msEdgeUpdateLaunchServicesPreferredVersion',
  'OptimizationGuideModelExecution',
]
const DISABLE_FEATURES = `--disable-features=${DISABLED_FEATURES.join(',')}`

/**
 * Chrome's own switches, copied from System 1's browser-patchright (CHROME_ARGS): pages render and update as if in the foreground
 * on a display nobody watches. The window is a real window of the display's size, so there is no emulated viewport.
 */
export const CHROME_ARGS = [
  DISABLE_FEATURES,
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
export async function prepareProfile(dir: string, options: ProfileHolderOptions = {}): Promise<void> {
  if (profileHolder(dir, options) !== undefined) return
  clearStaleLock(dir, options)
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
export const launch = async (web: LaunchConfig, display: Display, proc: ProcReader = defaultProc, ensured?: ChromeChoice): Promise<BrowserContext> => {
  refuseBrowser()
  // Another live Chrome on the profile: nothing is prepared and nothing is launched (it would hand the start to that Chrome).
  const holderOptions: ProfileHolderOptions = { executablePath: web.executablePath, managedDir: web.managedDir, proc }
  const holder = profileHolder(web.profileDir, holderOptions)
  if (holder !== undefined) throw new Error(`the profile ${web.profileDir} is held by ${holderText(web.profileDir, holder)}; not launching on it`)
  ensureProfile(web.profileDir)
  await prepareProfile(web.profileDir, holderOptions)
  // `ensured`: the caller installed the Chrome already, off the launch clock (`launchBounded`).
  const chrome = ensured ?? (await ensureChrome(web.executablePath, web.managedDir))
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

/** Whether the process `pid` (started at `start`) is gone within `ms`: another process under the pid is not it. */
export async function gone(pid: number, ms: number, start: string): Promise<boolean> {
  for (const end = Date.now() + ms; !exited(pid, start); await new Promise((resolve) => setTimeout(resolve, CLOCKS.processGonePollMs)))
    if (Date.now() > end) return false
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
 * process launched, from the profile's lock, with its `start` time; nothing else is ever killed, and an unreadable start
 * time is never taken for the same process). Never waits longer than the clocks, however Chrome hangs.
 * The result is what could not be verified, if anything.
 */
export async function closeBrowser(
  context: BrowserContext,
  pid: number | undefined,
  ms: number,
  start: string | undefined,
  proc: ProcReader = defaultProc,
): Promise<string | undefined> {
  await within(ms, context.close()).catch(() => undefined)
  if (pid === undefined) return 'the browser process was not identified (no profile lock holder after launch); its exit is unverified'
  if (start === undefined) return `the exit of the browser process ${pid} is unverified because its start time could not be read`
  if (await gone(pid, ms, start)) return undefined
  if (parentOf(pid) !== process.pid) return `the browser process ${pid} is not a child of this process; it was not killed`
  if (exited(pid, start)) return undefined
  proc.kill(pid)
  await gone(pid, ms, start)
  return `the browser process ${pid} did not exit when it was closed; it was killed`
}

/** A launched browser context together with the profile lock's pid and start time read at once. */
export interface LaunchedBrowser {
  context: BrowserContext
  /** Chrome's process, from the profile's lock once it is up. */
  pid: number | undefined
  /** Its start time when the pid was taken: a process with the pid and another start time is not it. */
  start: string | undefined
}

/**
 * One launch, ended at the launch clock plus a margin even when it neither returns nor fails. Returns the context
 * together with the profile lock's pid and start time read at once. A launch that fails or is abandoned must not leave
 * Chrome running: the process that took the profile's lock since the launch began is killed only when this process
 * started it (its parent is this process) and its command line names this profile. A context that comes up late is closed.
 * `ensure` installs the Chrome first, off the launch clock: the install keeps its own stall rule, a failed install
 * ends the attempt with its own message, and the clock bounds only the launch.
 */
export async function launchBounded(
  launcher: typeof launch,
  web: LaunchConfig,
  display: Display,
  proc: ProcReader = defaultProc,
  ensure?: typeof ensureChrome,
): Promise<LaunchedBrowser> {
  const chrome = await ensure?.(web.executablePath, web.managedDir)
  const before = profileLockPid(web.profileDir)
  const started = launcher(web, display, undefined, chrome)
  let timer: NodeJS.Timeout | undefined
  const gaveUp = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new errors.TimeoutError(`launchPersistentContext did not return within ${launchTimeoutMs(web) / 1000} s`)),
      launchTimeoutMs(web) + clockMs(web, 'launchGrace'),
    )
  })
  try {
    const context = await Promise.race([started, gaveUp])
    const pid = profileLockPid(web.profileDir)
    const start = pid === undefined ? undefined : startTimeOf(pid)
    return { context, pid, start }
  } catch (error) {
    const lock = lockOf(web.profileDir)
    if (lock !== undefined && lock.host === hostname() && lock.pid !== before && parentOf(lock.pid) === process.pid) {
      const args = proc.cmdline(lock.pid)
      if (
        args !== undefined &&
        namesProfile(args, lock.pid, web.profileDir, { executablePath: web.executablePath, managedDir: web.managedDir, proc }, proc, false)
      )
        proc.kill(lock.pid)
    }
    // Nothing waits for the late context: neither its launch failing nor its close failing may reach the process.
    void started.then((late) => late.close()).catch(() => {})
    throw error
  } finally {
    clearTimeout(timer)
  }
}
