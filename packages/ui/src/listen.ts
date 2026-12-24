/**
 * The Unix socket of the dashboard. Only its owner and root may open it, so it is made in a directory that only its owner
 * can enter: there is then no moment in which another user could open it.
 */
import { chmodSync, lstatSync, realpathSync, rmSync, statSync } from 'node:fs'
import type { Server } from 'node:http'
import { connect } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'

/** `sockaddr_un` holds 104 bytes on macOS and 108 on Linux, and a longer path would be cut to another one. */
const MOST_BYTES = 103

/** Why a connection to the socket at `path` fails; none when a server answers it. */
const refusal = (path: string) =>
  new Promise<string | undefined>((done) => {
    const socket = connect(path, () => {
      socket.destroy()
      done(undefined)
    })
    socket.on('error', ({ code }: NodeJS.ErrnoException) => done(code))
  })

/** Listen on the socket `path`. A socket that nothing listens on is replaced; nothing else at that path is touched. */
export async function listenOn(server: Server, path: string): Promise<void> {
  const full = resolve(path)
  let dir: string
  try {
    // Every link is followed now, so that none can be pointed elsewhere between the look and the bind.
    dir = realpathSync(dirname(full))
  } catch (error) {
    throw new Error(`there is no directory ${dirname(full)} (${(error as NodeJS.ErrnoException).code})`)
  }
  const stat = statSync(dir)
  if (stat.uid !== process.getuid!()) throw new Error(`the directory ${dir} belongs to another user`)
  if (stat.mode & 0o077) throw new Error(`the directory ${dir} is open to other users: give it mode 0700`)
  const at = join(dir, basename(full))
  if (Buffer.byteLength(at) > MOST_BYTES) throw new Error(`the path ${at} is too long for a Unix socket`)

  const there = lstatSync(at, { throwIfNoEntry: false })
  if (there) {
    if (!there.isSocket()) throw new Error(`${at} exists and is not a socket`)
    const code = await refusal(at)
    if (code === undefined) throw new Error(`a page already listens on ${at}`)
    if (code !== 'ECONNREFUSED' && code !== 'ENOENT') throw new Error(`whether a page listens on ${at} is not known (${code})`)
    rmSync(at, { force: true })
  }
  await new Promise<void>((done, failed) => {
    server.once('error', failed)
    server.listen(at, () => {
      server.off('error', failed)
      done()
    })
  })
  chmodSync(at, 0o600)
}
