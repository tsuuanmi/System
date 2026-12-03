/** The Pass lock: one Pass at a time per repository, held by the kernel (an abstract Unix socket). */
import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:net'
import { join } from 'node:path'
import { canonicalRepo } from './repository.ts'

/**
 * The abstract Unix socket name for a pass lock scoped to `$DSH_HOME/system` and one canonical
 * repository; the kernel releases it the instant the process ends (even on SIGKILL).
 */
function passLockName(home: string, canonicalRepository: string): string {
  const systemDir = canonicalRepo(join(home, 'system'))
  return `\0system-carry:${createHash('sha256').update(`${systemDir}\0${canonicalRepository}`).digest('hex')}`
}

export async function acquirePassLock(home: string, repositories: string[]): Promise<{ release(): Promise<void> } | { busy: string }> {
  if (process.platform !== 'linux') throw new Error(`the pass lock needs Linux abstract Unix sockets; this is ${process.platform}`)
  const sorted = [...new Set(repositories.map(canonicalRepo))].sort()
  const servers: Server[] = []
  const release = async () => {
    await Promise.all(
      servers.map(
        (server) =>
          new Promise<void>((done) => {
            server.close(() => done())
          }),
      ),
    )
  }
  for (const repo of sorted) {
    const server = createServer((socket) => socket.destroy())
    try {
      await new Promise<void>((bound, refuse) => {
        server.once('error', refuse)
        server.listen({ path: passLockName(home, repo) }, bound)
      })
      servers.push(server)
    } catch (error) {
      await release()
      if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') return { busy: repo }
      throw error
    }
  }
  return { release }
}
