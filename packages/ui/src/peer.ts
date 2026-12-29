/**
 * Which user made a connection to a port of this machine, on Linux. `/proc/net/tcp` has one line for each end of a
 * loopback connection; the line of the client's end has the two addresses of our socket the other way round, and names
 * the user who owns it.
 */
import { createReadStream } from 'node:fs'
import type { Socket } from 'node:net'
import { endianness } from 'node:os'

/** 127.0.0.1 as the file writes it. */
const HERE = endianness() === 'LE' ? '0100007F' : '7F000001'

const end = (port: number) => `${HERE}:${port.toString(16).toUpperCase().padStart(4, '0')}`

/**
 * The most reads one connection waits for. The kernel gives the file a piece at a time, and connections that come and go
 * meanwhile move the others: one read can miss a line that is there or give it twice, and reads that follow each other at
 * once can miss the same line again. So a connection waits before each further read: 1 ms, then twice as long each time,
 * about a second in all.
 */
const LOOKS = 11

interface Waiting {
  key: string
  looks: number
  answer(own: boolean): void
}

/**
 * Whether a connection was made by the user `uid`. Everything that cannot be told is a no: an address that is not
 * 127.0.0.1, a file that cannot be read, no line or more than one in each of `LOOKS` reads, a line of another user, and a
 * line with no socket behind it (inode 0), which the kernel gives to root whoever made it. One read of the file is under way at a time, and
 * answers every connection that was waiting when it began, so many connections cost no more reads than one. A connection
 * that waits for its next read holds up no other.
 */
export function ownConnections(
  table: string,
  uid: number,
  open = (path: string) => createReadStream(path, { encoding: 'latin1' }),
): (socket: Socket) => Promise<boolean> {
  const waiting: Waiting[] = []
  let reading = false

  async function look(batch: Waiting[]): Promise<void> {
    /** The lines found of each connection, and whether the last one is of `uid`. */
    const found = new Map(batch.map(({ key }) => [key, { lines: 0, own: false }]))
    let rest = ''
    try {
      // A chunk at a time, so that the thread is free between them.
      for await (const chunk of open(table)) {
        const lines = (rest + (chunk as string)).split('\n')
        rest = lines.pop()!
        for (const line of lines) {
          const [, local, remote, , , , , owner, , inode] = line.trim().split(/\s+/)
          const one = found.get(`${local} ${remote}`)
          if (!one) continue
          one.lines++
          one.own = owner === String(uid) && inode !== undefined && inode !== '0'
        }
      }
    } catch {
      found.clear()
    }
    for (const one of batch) {
      const { lines, own } = found.get(one.key) ?? { lines: 1, own: false }
      if (lines === 1 || ++one.looks === LOOKS) one.answer(lines === 1 && own)
      else setTimeout(queue, 2 ** (one.looks - 1), one)
    }
  }

  function queue(one: Waiting): void {
    waiting.push(one)
    if (!reading) void drain()
  }

  async function drain(): Promise<void> {
    reading = true
    while (waiting.length > 0) await look(waiting.splice(0))
    reading = false
  }

  return (socket) => {
    const { remoteAddress, remotePort, localAddress, localPort } = socket
    if (remoteAddress !== '127.0.0.1' || localAddress !== '127.0.0.1' || remotePort === undefined || localPort === undefined) return Promise.resolve(false)
    return new Promise((answer) => {
      queue({ key: `${end(remotePort)} ${end(localPort)}`, looks: 0, answer })
    })
  }
}
