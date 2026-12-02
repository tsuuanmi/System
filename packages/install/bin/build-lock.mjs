// The lock of the rehearsal's release cache: one rehearsal builds the last release, the others wait for it. A waiter goes on while the
// builder's process lives and gives up on no total time (AGENTS.md, "No petty failures"); a lock whose builder is gone is taken over.
// Plain JS like its callers: it runs before any build.
import { linkSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { isAlive } from './records.mjs'

/**
 * Resolves `'ready'` once `ready()` holds, or `'mine'` once this process holds `lock` (a file holding its pid) and must build,
 * then call `release`. While another process holds the lock and is alive it waits `everyMs` and looks again.
 */
export async function takeLock(
  lock,
  {
    ready,
    everyMs = 1000,
    alive = isAlive,
    pid = process.pid,
    sleep = (ms) =>
      new Promise((done) => {
        setTimeout(done, ms)
      }),
  },
) {
  for (;;) {
    if (ready()) return 'ready'
    try {
      // Written whole to a file of its own, then linked: a reader never sees the lock empty.
      const mine = `${lock}.${pid}`
      writeFileSync(mine, String(pid))
      try {
        linkSync(mine, lock)
        return 'mine'
      } finally {
        rmSync(mine, { force: true })
      }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    let holder
    try {
      holder = Number(readFileSync(lock, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') continue // released between the two looks
      // A directory is the lock of the previous release (it held no pid); it is taken over. Removed with the release after this one.
      if (error.code === 'EISDIR') {
        rmSync(lock, { recursive: true, force: true })
        continue
      }
      throw error
    }
    if (!Number.isInteger(holder) || holder <= 0 || !alive(holder)) {
      rmSync(lock, { force: true })
      continue
    }
    await sleep(everyMs)
  }
}

export const releaseLock = (lock) => {
  rmSync(lock, { force: true })
}
