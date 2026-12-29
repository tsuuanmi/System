// The state file of the GitHub CLI stand-in: one process at a time changes it, and a reader never meets half of it.
import { linkSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** A lock whose holder no longer runs is not a lock. */
function stale(lock: string): boolean {
  try {
    return !alive(Number.parseInt(readFileSync(lock, 'utf8'), 10))
  } catch {
    return false
  }
}

/** Take the exclusive lock of the state, retrying; a stale lock is moved away at once. */
export function lockState(file: string): () => void {
  const lock = `${file}.lock`
  // Written first and then linked to the name of the lock, so that a lock never exists without its holder.
  const own = `${lock}.${process.pid}`
  writeFileSync(own, String(process.pid))
  const deadline = Date.now() + 30_000
  for (;;) {
    try {
      linkSync(own, lock)
      rmSync(own)
      return () => rmSync(lock, { force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    if (stale(lock)) {
      try {
        renameSync(lock, `${lock}.stale.${process.pid}`)
        rmSync(`${lock}.stale.${process.pid}`, { force: true })
      } catch {}
      continue
    }
    if (Date.now() > deadline) throw new Error(`the state lock ${lock} is held`)
    sleep(5)
  }
}

/** Replace the file whole by a rename: a reader sees the old content or the new one. */
export function writeState(file: string, state: unknown): void {
  const next = `${file}.${process.pid}.tmp`
  writeFileSync(next, JSON.stringify(state))
  renameSync(next, file)
}

export const readState = (file: string): any => JSON.parse(readFileSync(file, 'utf8'))

/** Change the state under the lock. */
export function updateState(file: string, update: (state: any) => void): void {
  const release = lockState(file)
  try {
    const state = readState(file)
    update(state)
    writeState(file, state)
  } finally {
    release()
  }
}
