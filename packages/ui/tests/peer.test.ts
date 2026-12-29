/** The guard of a port: which connections the page answers, from the user that `/proc/net/tcp` names for each. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, createReadStream, mkdtempSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'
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

test('one read of the file is under way at a time, and answers all that waited when it began', linux, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-p-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'tcp')
  const lines = (ports: number[]) => ports.map((port) => line(port, 80, 7)).join('')
  writeFileSync(file, lines([1]))
  let reads = 0
  const own = ownConnections(file, 7, (path) => (reads++, createReadStream(path, 'latin1')))
  const from = (remotePort: number) => own({ remoteAddress: '127.0.0.1', localAddress: '127.0.0.1', remotePort, localPort: 80 } as Socket)
  // The first starts a read at once. The others wait for the next one, which begins after the first has ended.
  const first = from(1).then((yes) => (writeFileSync(file, lines([2, 3])), yes))
  assert.deepEqual(await Promise.all([first, from(2), from(3)]), [true, true, true])
  assert.equal(reads, 2)
})

test('a line that a read missed or gave twice is looked for again for about a second, and one of another user is not', linux, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const mine = line(1, 80, 7)
  /** Looks one connection up where the reads give `given`, the last one from then on, and counts them and the pauses. */
  async function ask(given: readonly string[]) {
    let reads = 0
    let ms = 0
    let answer: boolean | undefined
    const own = ownConnections(
      'unused',
      7,
      () =>
        (async function* () {
          yield given[Math.min(reads++, given.length - 1)]!
        })() as never,
    )
    void own({ remoteAddress: '127.0.0.1', localAddress: '127.0.0.1', remotePort: 1, localPort: 80 } as Socket).then((yes) => {
      answer = yes
    })
    for (;;) {
      await new Promise(setImmediate)
      if (answer !== undefined || ms > 5000) return { answer, reads, ms }
      t.mock.timers.tick(1)
      ms++
    }
  }
  const five = (text: string) => Array<string>(5).fill(text)
  for (const [given, answer, reads] of [
    [['', mine], true, 2],
    [[mine + mine, mine], true, 2],
    [['', mine + mine, mine], true, 3],
    [[...five(''), mine], true, 6],
    [[...five(mine + mine), mine], true, 6],
    [['', line(1, 80, 8), mine], false, 2],
    [[line(1, 80, 8), mine], false, 1],
    [[line(1, 80, 7, 0), mine], false, 1],
  ] as const) {
    const got = await ask(given)
    assert.deepEqual([got.answer, got.reads], [answer, reads], given.join())
  }
  for (const given of ['', mine + mine]) {
    const { answer, reads, ms } = await ask([given])
    assert.equal(answer, false, 'no one line in any read')
    assert.ok(reads > 6 && ms > 800 && ms < 1300, `${reads} reads in ${ms} ms of pauses`)
  }
})

test('a connection that waits for its next look holds up no other, and those that wait together share a read', linux, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let text = ''
  let reads = 0
  const own = ownConnections(
    'unused',
    7,
    () =>
      (async function* () {
        reads++
        yield text
      })() as never,
  )
  const from = (remotePort: number) => own({ remoteAddress: '127.0.0.1', localAddress: '127.0.0.1', remotePort, localPort: 80 } as Socket)
  const turn = () => new Promise(setImmediate)
  // The first read begins with 1 alone, and the next one has 2 and 3, which came meanwhile.
  const missed = [from(1), from(2), from(3)]
  await turn()
  assert.equal(reads, 2)
  // All wait now. Another is answered without any of their pauses passing.
  text = line(4, 80, 7)
  assert.equal(await from(4), true)
  await turn()
  text = line(1, 80, 7) + line(2, 80, 7) + line(3, 80, 7)
  reads = 0
  t.mock.timers.tick(1)
  await turn()
  assert.deepEqual(await Promise.all(missed), [true, true, true])
  // The pauses end together: the first to end starts a read, and the next one has both others.
  assert.equal(reads, 2)
})

test('a read of the file that fails answers no one, also a connection whose line it had given', linux, async () => {
  const own = ownConnections(
    'unused',
    7,
    () =>
      (async function* () {
        yield line(1, 80, 7)
        throw new Error('the read fails')
      })() as never,
  )
  assert.equal(await own({ remoteAddress: '127.0.0.1', localAddress: '127.0.0.1', remotePort: 1, localPort: 80 } as Socket), false)
})

test('a connection that is lost while its user is looked up does not end the page, and the server never takes it', linux, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'system-ui-p-'))
  const table = join(dir, 'tcp')
  t.after(() => {
    // A test that failed leaves the guard waiting for a writer of the pipe, which would hold the process.
    try {
      closeSync(openSync(table, 'r+'))
    } catch {}
    rmSync(dir, { recursive: true, force: true })
  })
  // The read of a pipe waits for its writer, so the reset comes while the guard looks the user up.
  execFileSync('mkfifo', [table])
  const { port, server } = await page(t, undefined, { table })
  const taken = once(server, 'connection') as Promise<[Socket & { parser?: unknown }]>
  const client = connect(port, '127.0.0.1')
  client.on('error', () => {})
  const [[socket]] = await Promise.all([taken, once(client, 'connect')])
  const from = client.localPort!
  // As the system reports a connection that was reset: an error on a socket that the server has not taken yet.
  socket.destroy(new Error('reset'))
  // The error is heard by the next turn of the loop. A wait for `close` would not end where no one hears it.
  await new Promise(setImmediate)
  // The guard reads the pipe already, so its next read, for a second connection, gets the file put in the pipe's place.
  const pipe = await open(table, 'w')
  const second = connect(port, '127.0.0.1')
  t.after(() => void second.destroy())
  await once(second, 'connect')
  writeFileSync(`${table}.next`, HEADING + line(second.localPort!, port, process.getuid!()))
  renameSync(`${table}.next`, table)
  // Its own user made it, but there is nothing left to serve.
  await pipe.writeFile(HEADING + line(from, port, process.getuid!()))
  await pipe.close()
  // The second is answered only after the first was decided.
  second.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n')
  await once(second, 'data')
  assert.equal(socket.parser, undefined, 'a lost connection is not given to the server, which would keep it')
})
