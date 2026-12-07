/**
 * A stand-in for a Chrome the launcher started: a process of its own group whose command line names the profile (the
 * kernel's `/proc/<pid>/cmdline`, which is what the launcher reads) and holds the profile's lock the way Chrome's SingletonLock does (`<host>-<pid>`).
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'

const programs = new Map<string, string>()
/** `node` under another name (the kernel's `comm` is the name of the file a process was started from). */
function namedNode(name: string): string {
  let path = programs.get(name)
  if (path === undefined) {
    path = join(mkdtempSync(join(tmpdir(), 'stand-in-')), name)
    symlinkSync(realpathSync(process.execPath), path)
    programs.set(name, path)
  }
  return path
}

/** The program and arguments of a process that idles with `--user-data-dir=<profileDir>` in its command line, as a Chrome's is. */
export function holderCommand(profileDir: string, name = 'chrome'): { program: string; args: string[] } {
  return { program: namedNode(name), args: ['-e', 'setTimeout(() => {}, 300000)', '--', `--user-data-dir=${profileDir}`] }
}

/** A live process named `name` whose command line names the profile, holding its lock the way Chrome's SingletonLock does. */
export function standInChrome(profileDir: string, name = 'chrome'): number {
  const { program, args } = holderCommand(profileDir, name)
  const child = spawn(program, args, { detached: true, stdio: 'ignore' })
  child.unref()
  mkdirSync(profileDir, { recursive: true })
  symlinkSync(`${hostname()}-${child.pid}`, join(profileDir, 'SingletonLock'))
  return child.pid!
}
