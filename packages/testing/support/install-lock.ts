/**
 * The lock directory that serialises the test processes installing the shared Chrome (headed.ts). Taking it waits while another
 * process holds it; a lock that outlives any install is stale and removed. The filesystem calls are parameters so a test can
 * make the holder release the lock between the refused take and the look at it, with no Chrome and no sleep.
 */
import { mkdirSync, rmSync, statSync } from 'node:fs'

export interface InstallLockOps {
  mkdir(path: string): void
  mtimeMs(path: string): number | undefined
  remove(path: string): void
  wait(ms: number): Promise<void>
  now(): number
}

export const realLockOps: InstallLockOps = {
  mkdir: (path) => void mkdirSync(path),
  mtimeMs: (path) => statSync(path, { throwIfNoEntry: false })?.mtimeMs,
  remove: (path) => rmSync(path, { recursive: true, force: true }),
  wait: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
}

/** Takes the lock directory `lock`; the caller releases it with `releaseInstallLock`. */
export async function takeInstallLock(lock: string, staleMs: number, ops: InstallLockOps = realLockOps): Promise<void> {
  for (;;) {
    try {
      ops.mkdir(lock)
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      // A lock that is gone by now is taken at the next try; one that outlives any install is stale.
      const mtime = ops.mtimeMs(lock)
      if (mtime === undefined) continue
      if (ops.now() - mtime > staleMs) ops.remove(lock)
      else await ops.wait(500)
    }
  }
}

export function releaseInstallLock(lock: string, ops: InstallLockOps = realLockOps): void {
  ops.remove(lock)
}
