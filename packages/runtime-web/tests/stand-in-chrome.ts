/**
 * A stand-in for a Chrome the launcher started: a process of its own group whose command line names the profile (the
 * kernel's `/proc/<pid>/cmdline`, which is what the launcher reads) and holds the profile's lock the way Chrome's SingletonLock does (`<host>-<pid>`).
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { defaultProc } from '../src/launch.ts'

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

/**
 * Spawn `command` and return its pid once `/proc/<pid>/cmdline` holds the arguments it was spawned with: until the child has
 * exec'ed it reads as the test runner's, which `profileHolder` rightly calls stale. Polls; the test's own timeout bounds it.
 */
export async function spawnHeld(command: string, args: string[], options: SpawnOptions): Promise<number> {
  const child: ChildProcess = spawn(command, args, options)
  child.unref()
  const pid = child.pid!
  while (defaultProc.cmdline(pid)?.join('\0') !== [command, ...args].join('\0')) {
    if (child.exitCode !== null) throw new Error(`the holder exited (${child.exitCode}) before it ran its command line`)
    await delay(5)
  }
  return pid
}

/** A live process named `name` whose command line names the profile, holding its lock (written once it runs its command line) the way Chrome's SingletonLock does. */
export async function standInChrome(profileDir: string, name = 'chrome'): Promise<number> {
  const { program, args } = holderCommand(profileDir, name)
  const pid = await spawnHeld(program, args, { detached: true, stdio: 'ignore' })
  mkdirSync(profileDir, { recursive: true })
  symlinkSync(`${hostname()}-${pid}`, join(profileDir, 'SingletonLock'))
  return pid
}
