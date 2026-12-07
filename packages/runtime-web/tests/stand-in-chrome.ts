/**
 * A stand-in for a Chrome the launcher started: a process of its own group that is named like a Chrome (the kernel's
 * `comm`, which is what the launcher reads) and holds the profile's lock the way Chrome's SingletonLock does (`<host>-<pid>`).
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

let named: string | undefined
/** `sleep` under the name `chrome`: the kernel names a process after the file it was started from. */
export function chromeNamedSleep(): string {
  if (named === undefined) {
    const sleep = (process.env.PATH ?? '')
      .split(delimiter)
      .map((dir) => join(dir, 'sleep'))
      .find((path) => existsSync(path))
    if (sleep === undefined) throw new Error('no sleep on PATH')
    named = join(mkdtempSync(join(tmpdir(), 'stand-in-chrome-')), 'chrome')
    symlinkSync(realpathSync(sleep), named)
  }
  return named
}

export function standInChrome(profileDir: string): number {
  const child = spawn(chromeNamedSleep(), ['300'], { detached: true, stdio: 'ignore' })
  child.unref()
  mkdirSync(profileDir, { recursive: true })
  symlinkSync(`${hostname()}-${child.pid}`, join(profileDir, 'SingletonLock'))
  return child.pid!
}
