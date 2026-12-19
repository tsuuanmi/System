/**
 * The Host lock: an abstract Unix socket named after the canonical Host home. Whoever binds it is the Host of that home;
 * the kernel releases it when the process dies, so no lock file is left behind. Linux only.
 */
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createServer } from 'node:net'

export class HostRunning extends Error {}

/** Take the lock of `home`, which must exist. Rejects with HostRunning when another process holds it. */
export async function acquireHostLock(home: string): Promise<{ release(): Promise<void> }> {
  if (process.platform !== 'linux') throw new Error(`the Host lock needs Linux abstract Unix sockets; this is ${process.platform}`)
  const canonical = realpathSync(home)
  const server = createServer((socket) => socket.destroy())
  await new Promise<void>((bound, refuse) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      refuse(error.code === 'EADDRINUSE' ? new HostRunning(`a Host is already running on ${canonical}`) : error)
    })
    // A NUL byte first makes the name abstract: no file exists.
    server.listen({ path: `\0system-host:${createHash('sha256').update(canonical).digest('hex')}` }, bound)
  })
  return { release: () => new Promise<void>((closed) => server.close(() => closed())) }
}
