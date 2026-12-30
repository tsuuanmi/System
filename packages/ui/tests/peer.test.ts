/** The guard of a port: which connections the page answers, from the user that `/proc/net/tcp` names for each. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { endianness, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ownConnections } from '../src/peer.ts'
import { createUi, type Options } from '../src/server.ts'

const linux = { skip: process.platform !== 'linux' && "the guard of a port is Linux's", timeout: 300_000 }
const LOGIN = 'a@example.com'
const HERE = endianness() === 'LE' ? '0100007F' : '7F000001'
const end = (port: number) => `${HERE}:${port.toString(16).toUpperCase().padStart(4, '0')}`
const line = (client: number, server: number, uid: number, inode = 4711) =>
  `   1: ${end(client)} ${end(server)} 01 00000000:00000000 00:00000000 00000000 ${String(uid).padStart(5)}        0 ${inode} 1 0000000000000000 20 4 30 10 -1\n`
const HEADING = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n'

/**
 * A page on a port, with the login to allow. `table` writes the stand-in for the file, from the ports of the connection,
 * before the guard reads it; `ask` sends one request and gives its status, or `closed` when nothing came back.
 */
async function page(t: TestContext, table?: (client: number, server: number) => string | undefined, options: Partial<Options> = {}, host = '127.0.0.1') {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-p-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'tcp')
  const server = createUi({
    open: () => {
      throw new Error('no read in this test')
    },
    allow: LOGIN,
    ...(table ? { table: file } : {}),
    ...options,
  })
  // Before the guard's own listener, which reads the file only after this turn.
  server.prependListener('connection', (socket: Socket) => {
    const text = table?.(socket.remotePort!, socket.localPort!)
    if (text !== undefined) writeFileSync(file, text)
  })
  await new Promise<void>((resolve) => server.listen(0, host, resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const { port } = server.address() as AddressInfo
  const ask = (headers: Record<string, string> = { 'Tailscale-User-Login': LOGIN }) =>
    new Promise<number | 'closed'>((resolve) => {
      httpRequest({ host, port, path: '/', headers, agent: false }, (answer) => {
        answer.resume()
        resolve(answer.statusCode!)
      })
        .on('error', () => resolve('closed'))
        .end()
    })
  return { ask, port, server }
}

test('a port with a login to allow answers its own user, as the real /proc/net/tcp names it', linux, async (t) => {
  const { ask } = await page(t)
  assert.equal(await ask(), 200)
  // Many at once share reads of the file, and each is told its own user.
  assert.deepEqual(await Promise.all(Array.from({ length: 40 }, () => ask())), Array(40).fill(200))
  assert.equal(await ask({}), 403, 'its own user still needs the login')
})

test('a connection of another user, or with no one line that names its user, gets no answer, whatever it sends', linux, async (t) => {
  const uid = process.getuid!()
  const cases: [string, (client: number, server: number) => string | undefined, 200 | 'closed'][] = [
    ['the line of the own user', (c, s) => HEADING + line(c, s, uid), 200],
    ['another user', (c, s) => HEADING + line(c, s, uid + 1), 'closed'],
    ['root', (c, s) => HEADING + line(c, s, 0), uid === 0 ? 200 : 'closed'],
    ['no line', () => HEADING, 'closed'],
    ['only the line of our own end', (c, s) => HEADING + line(s, c, uid), 'closed'],
    ['two lines', (c, s) => HEADING + line(c, s, uid) + line(c, s, uid), 'closed'],
    ['two lines of two users', (c, s) => HEADING + line(c, s, uid + 1) + line(c, s, uid), 'closed'],
    ['a line with no socket behind it', (c, s) => HEADING + line(c, s, uid, 0), 'closed'],
    ['a file that is not there', () => undefined, 'closed'],
    ['a line after thousands of others', (c, s) => HEADING + line(1, 2, uid + 1).repeat(5000) + line(c, s, uid), 200],
    ['a line after a very long one', (c, s) => `${'x'.repeat(300_000)}\n${line(c, s, uid)}`, 200],
  ]
  await Promise.all(
    cases.map(async ([what, table, answer]) => {
      const { ask } = await page(t, table)
      assert.equal(await ask(), answer, what)
      if (answer === 'closed') {
        const headers = { Host: 'localhost', 'Tailscale-User-Login': LOGIN, 'X-Forwarded-Host': 'machine.example.ts.net', 'X-Forwarded-For': '127.0.0.1' }
        assert.equal(await ask(headers), 'closed', what)
      }
    }),
  )
})

test('a connection that is not from 127.0.0.1 is refused, and another system than Linux has no guard', linux, async (t) => {
  const uid = process.getuid!()
  assert.equal(await (await page(t, (c, s) => line(c, s, uid), {}, '127.0.0.2')).ask(), 'closed')
  const other = await page(t, () => HEADING, { platform: 'darwin', names: '/nowhere/names.json' })
  assert.equal(await other.ask(), 200)
  const write = await fetch(`http://127.0.0.1:${other.port}/label`, { method: 'POST', headers: { 'Tailscale-User-Login': LOGIN }, body: '{}' })
  assert.equal(write.status, 405, 'and a port without the guard writes nothing')
  assert.equal(await (await page(t, () => HEADING, { allow: undefined })).ask({}), 200, 'without a login to allow')
})

test('a read that fails, a line of another user or of no socket, and no one line in any read answer no one', linux, async () => {
  const socket = { remoteAddress: '127.0.0.1', localAddress: '127.0.0.1', remotePort: 1, localPort: 80 } as Socket
  const [mine, another] = [line(1, 80, 7), line(1, 80, 8)]
  // What the reads give, the last one from then on, and how many there are, where the answer is told before the last look.
  for (const [given, told, fails] of [
    [[mine], 1, true],
    [[another, mine], 1],
    [[line(1, 80, 7, 0), mine], 1],
    [['', another, mine], 2],
    [['']],
    [[mine + mine]],
  ] as [string[], number?, boolean?][]) {
    let reads = 0
    const own = ownConnections(
      'unused',
      7,
      () =>
        (async function* () {
          yield given[Math.min(reads++, given.length - 1)]!
          if (fails && reads === 1) throw new Error('the read fails')
        })() as never,
    )
    assert.equal(await own(socket), false, given.join())
    if (told) assert.equal(reads, told, given.join())
  }
})

test('a connection that is lost while its user is looked up does not end the page, and the server never takes it', linux, async (t) => {
  let lines = HEADING
  const { ask, server } = await page(t, (c, s) => (lines += line(c, s, process.getuid!())))
  let lost: (Socket & { parser?: unknown }) | undefined
  // After the guard, which by then reads the file. As the system reports a connection that was reset: an error on a
  // socket that the server has not taken yet.
  server.once('connection', (socket: Socket) => (lost = socket).destroy(new Error('reset')))
  assert.equal(await ask(), 'closed')
  // Answered only after the lost one was decided.
  assert.equal(await ask(), 200)
  assert.equal(lost!.parser, undefined, 'a lost connection is not given to the server, which would keep it')
})
