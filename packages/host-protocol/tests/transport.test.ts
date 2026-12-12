import assert from 'node:assert/strict'
import { createConnection, createServer, type Socket } from 'node:net'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'
import { fixture } from '../../testing/support/fixture.ts'
import {
  MAX_FRAME,
  NotAnswering,
  NotRunning,
  PACKAGE_VERSION,
  VERSION,
  codeRoot,
  codeVersion,
  codeVersionAt,
  connect,
  connectHello,
  RpcError,
  UPGRADING,
  serve,
  type Methods,
  type Served,
} from '../src/index.ts'

const dir = mkdtempSync(join(tmpdir(), 'system-host-api-'))
// A socket path is limited to about 100 bytes, and tmpdir() may be longer.
const sockets = mkdtempSync('/tmp/sh-')
after(() => {
  rmSync(dir, { recursive: true, force: true })
  rmSync(sockets, { recursive: true, force: true })
})
let count = 0
const fresh = () => {
  const path = join(dir, `n${count++}`)
  mkdirSync(path)
  return path
}
const human = { type: 'human' as const, operatorId: 'tan' }

async function served(methods?: Methods, version?: string, grace?: number): Promise<{ path: string; server: Served }> {
  const home = fresh()
  const host = await fixture().startHost(home)
  const path = join(sockets, `${count++}.sock`)
  const server = await serve(host, { path, methods, version, grace })
  after(async () => {
    await server.close()
    await host.close()
  })
  return { path, server }
}

/** A raw connection: send lines, read the next reply lines. */
function raw(path: string): { socket: Socket; lines: () => Promise<Record<string, any>>; closed: Promise<void> } {
  const socket = createConnection(path)
  const queue: string[] = []
  let wake: (() => void) | undefined
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    buffer += chunk
    let at: number
    while ((at = buffer.indexOf('\n')) >= 0) {
      queue.push(buffer.slice(0, at))
      buffer = buffer.slice(at + 1)
    }
    wake?.()
  })
  const closed = new Promise<void>((resolve) => socket.on('close', () => resolve()))
  socket.on('error', () => {})
  after(() => socket.destroy())
  return {
    socket,
    closed,
    async lines() {
      while (!queue.length)
        await new Promise<void>((resolve) => {
          wake = resolve
        })
      return JSON.parse(queue.shift()!)
    },
  }
}

test('hello, then status reports the version, the pid and the memory of the records', async () => {
  const { path } = await served()
  const client = await connect(path)
  assert.deepEqual(await client.call('host.hello', { version: VERSION, caller: human }), { version: VERSION, packageVersion: PACKAGE_VERSION })
  assert.deepEqual(await client.call('host.status'), { version: VERSION, pid: process.pid, works: 0, recordBytes: 0 })
  client.close()
})

test('host.ping is gone: host.status is the one report', async () => {
  const { path } = await served()
  const client = await connect(path)
  await client.call('host.hello', { version: VERSION, caller: human })
  await assert.rejects(client.call('host.ping'), /unknown method host\.ping/)
  client.close()
})

test('a Host of another version refuses the hello and names the fix', async () => {
  const { path } = await served()
  const client = await connect(path)
  await assert.rejects(client.call('host.hello', { version: '9.9.9', caller: human }), /restart the Host: systemctl --user restart system/)
  await assert.rejects(client.call('host.status'), /host\.hello/)
  client.close()
})

/** A copy of two packages' built files, as `codeVersion` reads them. */
function build(): Record<string, string> {
  const copy = fresh()
  const dirs = { a: join(copy, 'a'), b: join(copy, 'b') }
  for (const dir of Object.values(dirs)) {
    mkdirSync(join(dir, 'sub'), { recursive: true })
    writeFileSync(join(dir, 'index.js'), `export const ${dir.slice(-1)} = 1\n`)
    writeFileSync(join(dir, 'sub', 'x.js'), 'export const x = 1\n')
  }
  return dirs
}

test('the code version is a short hash of the built files: equal for equal builds, different when one file differs', () => {
  const one = build()
  const two = build()
  assert.match(codeVersion(one), /^[0-9a-f]{12}$/)
  assert.equal(codeVersion(one), codeVersion(one))
  // Same content in other directories is the same build.
  const copy = fresh()
  cpSync(one.a!, join(copy, 'a'), { recursive: true })
  cpSync(one.b!, join(copy, 'b'), { recursive: true })
  assert.equal(codeVersion({ a: join(copy, 'a'), b: join(copy, 'b') }), codeVersion(one))
  writeFileSync(join(two.b!, 'sub', 'x.js'), 'export const x = 2\n')
  assert.notEqual(codeVersion(two), codeVersion(one))
  // A file that is not JavaScript is not part of the build, and the order of the directories does not matter.
  writeFileSync(join(two.b!, 'sub', 'x.js'), 'export const x = 1\n')
  writeFileSync(join(two.a!, 'index.d.ts'), 'export {}\n')
  assert.equal(codeVersion({ b: two.b!, a: two.a! }), codeVersion(one))
  assert.match(VERSION, /^[0-9a-f]{12}$/)
})

test("the code version also covers the extra files that change behaviour, such as the bundle's Cordis patch", () => {
  const dirs = build()
  const file = join(fresh(), 'cordis.patch.yml')
  writeFileSync(file, '- id: runtime-cli\n')
  const before = codeVersion(dirs, [file])
  assert.notEqual(before, codeVersion(dirs), 'the file is part of the hash')
  assert.equal(codeVersion(dirs, [file]), before)
  writeFileSync(file, '- id: runtime-cli\n  disabled: true\n')
  assert.notEqual(codeVersion(dirs, [file]), before)
})

test('the code version also covers the shipped UI maps: changing a map is an upgrade like changing code (WW6f)', () => {
  const dirs = build()
  const ui = join(fresh(), 'ui')
  mkdirSync(ui)
  writeFileSync(join(ui, 'site.ui.yaml'), 'schema: ui-map@1.7\n')
  const before = codeVersion(dirs, [], ui)
  assert.notEqual(before, codeVersion(dirs, []), 'the map is part of the hash')
  assert.equal(codeVersion(dirs, [], ui), before)
  writeFileSync(join(ui, 'site.ui.yaml'), 'schema: ui-map@1.8\n')
  assert.notEqual(codeVersion(dirs, [], ui), before)
  const shipped = new URL('../../runtime-web/ui', import.meta.url).pathname
  assert.match(readFileSync(join(shipped, 'chatgpt.ui.yaml'), 'utf8'), /^schema: ui-map@/m, 'the default directory holds the shipped map')
})

test('a Host started, then a built file changed, refuses a client built from the new code and names the fix', async () => {
  const dirs = build()
  const { path } = await served(undefined, codeVersion(dirs))
  writeFileSync(join(dirs.a!, 'index.js'), 'export const a = 2\n')
  const client = await connect(path)
  await assert.rejects(client.call('host.hello', { version: codeVersion(dirs), caller: human }), /systemctl --user restart system.*restart `system host`/)
  client.close()
})

test('a call before hello is refused, and so is a malformed hello', async () => {
  const { path } = await served()
  const client = await connect(path)
  await assert.rejects(client.call('host.status'), /host\.hello first/)
  await assert.rejects(client.call('host.hello', { version: VERSION, caller: { type: 'robot', operatorId: 'x' } }), /caller/)
  await assert.rejects(client.call('host.status'), /host\.hello first/)
  client.close()
})

test('a malformed request gets -32600 and the Host keeps serving', async () => {
  const { path } = await served()
  const c = raw(path)
  for (const bad of [
    { jsonrpc: '2.0', id: 1, method: 42 },
    { jsonrpc: '2.0', id: 2, method: 'host.status', params: 5 },
    { jsonrpc: '2.0', id: 3, method: 'host.status', params: [] },
    { jsonrpc: '2.0', id: 4, method: 'host.hello', params: null },
  ]) {
    c.socket.write(`${JSON.stringify(bad)}\n`)
    const reply = await c.lines()
    assert.equal(reply.error.code, -32600, JSON.stringify(bad))
    assert.equal(reply.id, bad.id)
  }
  c.socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'host.hello', params: { version: VERSION, caller: human } })}\n`)
  assert.equal((await c.lines()).result.version, VERSION)
  c.socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'host.status' })}\n`)
  assert.equal((await c.lines()).result.pid, process.pid)
})

test('an oversize frame gets -32600 and the connection is closed', async () => {
  const { path } = await served()
  const c = raw(path)
  c.socket.write(`{"jsonrpc":"2.0","id":1,"method":"host.hello","params":"${'x'.repeat(MAX_FRAME)}"}\n`)
  const reply = await c.lines()
  assert.equal(reply.error.code, -32600)
  assert.equal(reply.id, null)
  await c.closed
})

test('malformed JSON gets -32700 and the connection stays open', async () => {
  const { path } = await served()
  const c = raw(path)
  c.socket.write('{nope\n')
  assert.equal((await c.lines()).error.code, -32700)
  c.socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'host.hello', params: { version: VERSION, caller: human } })}\n`)
  assert.equal((await c.lines()).id, 7)
})

test('an unknown method gets -32601', async () => {
  const { path } = await served()
  const client = await connect(path)
  await client.call('host.hello', { version: VERSION, caller: human })
  await assert.rejects(client.call('nope'), (e: any) => e.code === -32601)
  client.close()
})

test('two calls are answered out of order and matched by id', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const { path } = await served({
    slow: {
      authority: 'caller',
      handler: async () => {
        await gate
        return 'slow'
      },
    },
    fast: {
      authority: 'caller',
      handler: async () => {
        release()
        return 'fast'
      },
    },
  })
  const client = await connect(path)
  await client.call('host.hello', { version: VERSION, caller: human })
  const order: string[] = []
  const slow = client.call('slow').then((r) => {
    order.push(r as string)
  })
  const fast = client.call('fast').then((r) => {
    order.push(r as string)
  })
  await Promise.all([slow, fast])
  assert.deepEqual(order, ['fast', 'slow'])
  client.close()
})

test('the caller of the connection reaches the handler', async () => {
  const { path } = await served({ who: { authority: 'caller', handler: async (_host, _params, caller) => caller } })
  const client = await connect(path)
  await client.call('host.hello', { version: VERSION, caller: { type: 'agent', operatorId: 'a1' } })
  assert.deepEqual(await client.call('who'), { type: 'agent', operatorId: 'a1' })
  client.close()
})

test('with no socket the client says the Host is not running', async () => {
  await assert.rejects(connect(join(sockets, 'none.sock')), (error) => error instanceof NotRunning && /not running/.test(error.message))
})

test('a connection the Host had not accepted when it went away says the Host is not running', async () => {
  // Closing a listening Unix socket resets the connections still in its backlog: their connect fails with ECONNRESET.
  const { createServer } = await import('node:net')
  const path = join(sockets, 'going.sock')
  const going = createServer(() => {})
  going.listen(path)
  const connecting = connect(path)
  going.close()
  await assert.rejects(connecting, (error) => error instanceof NotRunning && /not running/.test(error.message))
})

test('a call times out against a server that never answers', async () => {
  const { createServer } = await import('node:net')
  const path = join(sockets, 'silent.sock')
  const silent = createServer(() => {})
  await new Promise<void>((resolve) => silent.listen(path, resolve))
  after(() => {
    silent.close()
  })
  const client = await connect(path, { timeout: 50 })
  await assert.rejects(client.call('host.status'), (error) => error instanceof NotAnswering && /not answering/.test(error.message))
  client.close()
})

test('a call whose Host answers after 11 s gets its answer', async (t) => {
  let entered!: () => void
  const inHandler = new Promise<void>((resolve) => {
    entered = resolve
  })
  const { path } = await served({
    'workers.list': {
      authority: 'caller',
      handler: () => {
        entered()
        return new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 11_000))
      },
    },
  })
  const client = await connect(path)
  await client.call('host.hello', { version: VERSION, caller: human })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const pending = client.call('workers.list')
    await inHandler
    t.mock.timers.tick(11_000)
    assert.deepEqual(await pending, { ok: true })
  } finally {
    t.mock.timers.reset()
    client.close()
  }
})

test('a call on an open connection whose Host answers pings is not cut by the call timeout, however long the handler takes', async () => {
  const { path } = await served({ 'test.long': { authority: 'caller', handler: () => new Promise((resolve) => setTimeout(() => resolve('late'), 600)) } })
  const client = await connect(path, { timeout: 150, pingMs: 40 })
  await client.call('host.hello', { version: VERSION, caller: human })
  assert.equal(await client.call('test.long'), 'late')
  client.close()
})

test('a pinged Host that stops answering pings is cut after the call timeout, and a keepalive before hello is answered', async () => {
  const { createServer } = await import('node:net')
  const path = join(sockets, 'pings-then-silent.sock')
  const server = createServer((socket) => {
    let first = true
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        const message = JSON.parse(line)
        if (message.method === 'host.alive' && first) {
          first = false
          socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result: {} })}\n`)
        }
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(path, resolve))
  after(() => {
    server.close()
  })
  const client = await connect(path, { timeout: 200, pingMs: 50 })
  const started = Date.now()
  await assert.rejects(client.call('host.status'), (error) => error instanceof NotAnswering && /no sign of life/.test(error.message))
  assert.ok(Date.now() - started >= 200, 'the answered ping restarted the clock')
  client.close()
  const { path: real } = await served()
  const bare = raw(real)
  bare.socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.alive' })}\n`)
  assert.deepEqual(await bare.lines(), { jsonrpc: '2.0', id: 1, result: {} })
  bare.socket.destroy()
})

test('close lets an admitted call finish, then drops an idle client without waiting for it', async () => {
  let release!: () => void
  const slow = new Promise<void>((resolve) => {
    release = resolve
  })
  let admitted!: () => void
  const running = new Promise<void>((resolve) => {
    admitted = resolve
  })
  const { path, server } = await served({
    'test.slow': {
      authority: 'caller',
      handler: async () => {
        admitted()
        await slow
        return 'done'
      },
    },
  })
  const busy = await connect(path)
  const idle = await connect(path)
  await busy.call('host.hello', { version: VERSION, caller: human })
  await idle.call('host.hello', { version: VERSION, caller: human })
  const answer = busy.call('test.slow')
  await running
  const closing = server.close()
  setTimeout(release, 100)
  assert.equal(await answer, 'done')
  await closing
  await assert.rejects(idle.call('host.status'), NotRunning)
  await assert.rejects(connect(path), NotRunning)
  busy.close()
  idle.close()
})

test('close stops waiting for a call that outlasts the grace, and its client sees the connection close', async () => {
  const { path, server } = await served({ 'test.stuck': { authority: 'caller', handler: () => new Promise(() => {}) } }, undefined, 100)
  const client = await connect(path)
  await client.call('host.hello', { version: VERSION, caller: human })
  const stuck = assert.rejects(client.call('test.stuck'), NotRunning)
  const started = Date.now()
  await server.close()
  assert.equal(Date.now() - started < 60_000, true)
  await stuck
  client.close()
})

/** An install's code root as `codeVersionAt` reads it: two packages' built files and the bundle's patch. */
function root(text: string): string {
  const dir = fresh()
  for (const name of ['work', 'host']) {
    mkdirSync(join(dir, 'packages', name, 'lib'), { recursive: true })
    writeFileSync(join(dir, 'packages', name, 'package.json'), '{}\n')
    writeFileSync(join(dir, 'packages', name, 'lib', 'index.js'), `export const v = '${text}'\n`)
  }
  mkdirSync(join(dir, 'packages', 'bundle'), { recursive: true })
  writeFileSync(join(dir, 'packages', 'bundle', 'cordis.patch.yml'), '[]\n')
  return dir
}

test('the code at a root is this build for its own root, and follows a link that is switched to other code', () => {
  assert.equal(codeVersionAt(codeRoot({})), VERSION)
  const a = root('a')
  const b = root('b')
  const current = join(fresh(), 'current')
  symlinkSync(a, current)
  assert.equal(codeVersionAt(current), codeVersionAt(a))
  rmSync(current)
  symlinkSync(b, current)
  assert.equal(codeVersionAt(current), codeVersionAt(b))
  assert.notEqual(codeVersionAt(a), codeVersionAt(b))
})

test('the code version covers every workspace package, the Workflows and the bundle, but not the test stand-ins', () => {
  const dir = root('a')
  const add = (name: string) => {
    mkdirSync(join(dir, 'packages', name, 'lib'), { recursive: true })
    writeFileSync(join(dir, 'packages', name, 'package.json'), '{}\n')
    writeFileSync(join(dir, 'packages', name, 'lib', 'index.js'), 'x\n')
  }
  const before = codeVersionAt(dir)
  for (const name of ['install', 'git']) {
    add(name)
    const added = codeVersionAt(dir)
    assert.notEqual(added, before, `${name} is part of the code`)
    writeFileSync(join(dir, 'packages', name, 'lib', 'index.js'), 'y\n')
    assert.notEqual(codeVersionAt(dir), added, `a change in ${name} is an upgrade`)
  }
  const withPackages = codeVersionAt(dir)
  add('test')
  assert.equal(codeVersionAt(dir), withPackages, 'the test stand-ins are not what the Host runs')
  mkdirSync(join(dir, 'packages', 'workflows'), { recursive: true })
  writeFileSync(join(dir, 'packages', 'workflows', 'develop.yaml'), 'a: 1\n')
  const flows = codeVersionAt(dir)
  assert.notEqual(flows, withPackages, 'a Workflow file is read at run time')
  writeFileSync(join(dir, 'packages', 'workflows', 'develop.yaml'), 'a: 2\n')
  assert.notEqual(codeVersionAt(dir), flows)
  // The unbuilt scripts the Host runs too (install's service.mjs, through the pending install check).
  mkdirSync(join(dir, 'packages', 'install', 'bin'), { recursive: true })
  writeFileSync(join(dir, 'packages', 'install', 'bin', 'service.mjs'), 'a\n')
  const scripts = codeVersionAt(dir)
  writeFileSync(join(dir, 'packages', 'install', 'bin', 'service.mjs'), 'b\n')
  assert.notEqual(codeVersionAt(dir), scripts, 'a change in an unbuilt bin script is an upgrade')
})

test('two code roots that differ only in pnpm-lock.yaml have different code versions (depver-1)', () => {
  const a = root('same')
  const b = root('same')
  writeFileSync(join(a, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\npatchedDependencies:\n  pkg@1.0.0: sha256-aaa\n')
  writeFileSync(join(b, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\npatchedDependencies:\n  pkg@1.0.0: sha256-bbb\n')
  assert.notEqual(codeVersionAt(a), codeVersionAt(b), 'a dependency or patch change in pnpm-lock.yaml changes the code version')
  writeFileSync(join(b, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\npatchedDependencies:\n  pkg@1.0.0: sha256-aaa\n')
  assert.equal(codeVersionAt(a), codeVersionAt(b), 'equal pnpm-lock.yaml files give the same code version')
})

test("the code root is SYSTEM_CODE when set (an install's current link), else this checkout", () => {
  assert.equal(codeRoot({ SYSTEM_CODE: '/home/tan/.system/current' }), '/home/tan/.system/current')
  assert.equal(codeRoot({}), fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, ''))
})

/** A stand-in Host: answers the hello with `UPGRADING` until `upgradingMs` has passed, then accepts it. */
function upgradingHost(upgradingMs: number): { path: string; hellos: () => number } {
  const path = join(sockets, `${count++}.sock`)
  const until = Date.now() + upgradingMs
  let hellos = 0
  const server = createServer((socket) => {
    socket.setEncoding('utf8')
    let buffer = ''
    socket.on('error', () => {})
    socket.on('data', (chunk: string) => {
      buffer += chunk
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        const request = JSON.parse(buffer.slice(0, at))
        buffer = buffer.slice(at + 1)
        hellos++
        const reply =
          Date.now() < until
            ? { error: { code: UPGRADING, message: 'the Host is upgrading: retry in a moment' } }
            : { result: { version: VERSION, packageVersion: PACKAGE_VERSION } }
        socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, ...reply })}\n`)
      }
    })
  })
  server.listen(path)
  after(() => {
    server.close()
  })
  return { path, hellos: () => hellos }
}

test('a hello with onUpgrading goes on while the Host answers UPGRADING, longer than retry, and says so on each answer', async () => {
  const host = upgradingHost(600)
  let said = 0
  const client = await connectHello(host.path, { version: VERSION, caller: human, retry: 200, onUpgrading: () => said++ })
  client.close()
  assert.ok(said > 1)
  assert.ok(host.hellos() > 2)
})

test('connectHello restarts its retry clock while keepTrying says the Host is coming', async () => {
  const path = join(sockets, 'coming.sock')
  let asked = 0
  const started = Date.now()
  await assert.rejects(connectHello(path, { version: VERSION, caller: human, retry: 100, keepTrying: async () => ++asked < 4 }), NotRunning)
  assert.equal(asked, 4)
  assert.ok(Date.now() - started >= 300)
  asked = 0
  await assert.rejects(connectHello(path, { version: VERSION, caller: human, retry: 100, keepTrying: async () => (asked++, false) }), NotRunning)
  assert.equal(asked, 1)
})

test('a hello without onUpgrading gives the refusal once retry has passed, and a Host that is not running keeps that bound', async () => {
  const host = upgradingHost(600)
  await assert.rejects(
    connectHello(host.path, { version: VERSION, caller: human, retry: 200 }),
    (error: unknown) => error instanceof RpcError && error.code === UPGRADING,
  )
  const started = Date.now()
  await assert.rejects(connectHello(join(sockets, 'none.sock'), { version: VERSION, caller: human, retry: 200, onUpgrading: () => {} }), NotRunning)
  assert.ok(Date.now() - started < 2000)
})
