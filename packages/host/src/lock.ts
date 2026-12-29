/**
 * A lock of a Host home. Whoever holds `Host` is the Host of that home, whoever holds `Host update` is its one running
 * update, whoever holds `Host check` is a `host check` of that home or a start that looks for one, and whoever holds
 * `Host backup` is the one running backup of a home or into a destination, or a cleaning of that home that removes texts. The kernel releases it when the process dies. The platform chooses how it is held:
 *
 * - Linux: an abstract Unix socket named after the lock and the canonical home, so no lock file exists.
 * - macOS, which has no abstract sockets: an exclusive flock on a file in the home, one for each name. The file stays
 *   after the process and blocks nothing. Whoever deletes it by hand while the lock is held defeats the lock: the next
 *   process locks a new file.
 */
import { createHash } from 'node:crypto'
import { closeSync, openSync, realpathSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { tryLockExclusive } from '@deepseek-ai/node-addon-system/flock'

type Name = 'Host' | 'Host check' | 'Host update' | 'Host backup'

export class LockHeld extends Error {
  readonly lock: Name
  constructor(lock: Name, canonical: string) {
    super(`a ${lock} is already running on ${canonical}`)
    this.lock = lock
  }
}

interface Lock {
  release(): Promise<void>
}
/** Take the lock `name` of the canonical home; `undefined` when another holder has it. */
type Take = (canonical: string, name: Name) => Promise<Lock | undefined>

const slug = (name: Name) => name.replace(' ', '-').toLowerCase()

const abstractSocket: Take = async (canonical, name) => {
  const server = createServer((socket) => socket.destroy())
  const held = await new Promise<boolean>((bound, refuse) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') bound(false)
      else refuse(error)
    })
    // A NUL byte first makes the name abstract: no file exists.
    server.listen({ path: `\0system-${slug(name)}:${createHash('sha256').update(canonical).digest('hex')}` }, () => bound(true))
  })
  return held ? { release: () => new Promise<void>((closed) => server.close(() => closed())) } : undefined
}

const fileLock: Take = async (canonical, name) => {
  // Node opens every file close-on-exec, so no child of the holder keeps the lock.
  let fd: number | undefined = openSync(join(canonical, `${slug(name)}.lock`), 'a', 0o600)
  const close = () => {
    // Once only: the number may name another file by then.
    if (fd !== undefined) closeSync(fd)
    fd = undefined
  }
  try {
    await tryLockExclusive(fd)
  } catch (error) {
    close()
    const { code } = error as NodeJS.ErrnoException
    if (code === 'EAGAIN' || code === 'EWOULDBLOCK') return undefined
    throw error
  }
  return { release: async () => close() }
}

const TAKE: Partial<Record<NodeJS.Platform, Take>> = { linux: abstractSocket, darwin: fileLock }

/** The platform whose lock is taken when none is named. A test that lists a home reads which lock files to expect here. */
export const defaultPlatform: NodeJS.Platform = process.platform

/** Take the lock `name` of `home`, which must exist. Rejects with LockHeld when another process holds it. */
export async function acquireLock(home: string, name: Name, platform: NodeJS.Platform = defaultPlatform): Promise<Lock> {
  const take = TAKE[platform]
  if (!take) throw new Error(`the ${name} lock needs Linux or macOS; this is ${platform}`)
  const canonical = realpathSync(home)
  const lock = await take(canonical, name)
  if (!lock) throw new LockHeld(name, canonical)
  return lock
}

/**
 * Take `Host` for a Host that is to serve. A check takes `Host check` before `Host`, so while this process holds
 * `Host check`, no check has `Host`. Rejects with LockHeld, whose `lock` is `Host check` when a check is in the way.
 */
export async function acquireToServe(home: string): Promise<Lock> {
  try {
    return await acquireLock(home, 'Host')
  } catch (error) {
    if (!(error instanceof LockHeld)) throw error
  }
  const noCheck = await acquireLock(home, 'Host check')
  try {
    // The check that had it may have ended since.
    return await acquireLock(home, 'Host')
  } finally {
    await noCheck.release()
  }
}
