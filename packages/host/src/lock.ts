/**
 * A lock of a Host home: an abstract Unix socket named after the lock and the canonical home. Whoever binds the lock
 * `Host` is the Host of that home, whoever binds `Host update` is its one running update, and whoever binds
 * `Host backup` is the one running backup of a home or into a destination;
 * the kernel releases it when the process dies, so no lock file is left behind. Linux only.
 */
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createServer } from 'node:net'

export class LockHeld extends Error {}

/** Take the lock `name` of `home`, which must exist. Rejects with LockHeld when another process holds it. */
export async function acquireLock(home: string, name: 'Host' | 'Host update' | 'Host backup'): Promise<{ release(): Promise<void> }> {
  if (process.platform !== 'linux') throw new Error(`the ${name} lock needs Linux abstract Unix sockets; this is ${process.platform}`)
  const canonical = realpathSync(home)
  const server = createServer((socket) => socket.destroy())
  await new Promise<void>((bound, refuse) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      refuse(error.code === 'EADDRINUSE' ? new LockHeld(`a ${name} is already running on ${canonical}`) : error)
    })
    // A NUL byte first makes the name abstract: no file exists.
    server.listen({ path: `\0system-${name.replace(' ', '-').toLowerCase()}:${createHash('sha256').update(canonical).digest('hex')}` }, bound)
  })
  return { release: () => new Promise<void>((closed) => server.close(() => closed())) }
}
