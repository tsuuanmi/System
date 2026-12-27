/** The `mcp` row on its own: what its address answers, to whom, and which settings it refuses. */
import assert from 'node:assert/strict'
import { ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import crypto from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { perform, type Handlers } from '@system/api'
import { serve, socketPath } from '@system/api/socket'
import type { Beside } from '@system/ui/beside'
import { deviceOf } from '../src/http.ts'
import { apply, rowConfig } from '../src/row.ts'
import { connect } from './support/client.ts'

const STAND_IN = join(import.meta.dirname, '..', '..', 'ui', 'tests', 'support', 'tailscale.ts')
const sha = (token: string) => `sha256:${createHash('sha256').update(token).digest('hex')}`
const TOKENS = { phone: 'invented-token-of-the-phone', laptop: 'invented-token-of-the-laptop', old: 'invented-token-past-its-day' }
const device = (name: keyof typeof TOKENS, mode: string, until = '2999-12-31') => ({ name, mode, token: sha(TOKENS[name]), until })
/** The day, `days` from now, in the time zone `TZ`. */
const day = (TZ: string, days = 0) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(Date.now() + days * 86_400_000)

const base = { repository: '/repo', commit: 'a'.repeat(40), tree: 'a'.repeat(40) }
const handlers = {
  'work.submit': () => ({ work: 'work:1', status: 'running', base, key: 'k', duplicate: false }),
  'work.list': () => ({ works: [] }),
} as Partial<Handlers> as Handlers

async function until<T>(what: string, ready: () => T | Promise<T>, ms = 60_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
    const value = await ready()
    if (value) return value
  }
  throw new Error(`not in ${ms} ms: ${what}`)
}

/** A home with a Host that notes what reaches it, and the row mounted over a stand-in for `tailscale`. */
async function site(t: TestContext, devices: object[]) {
  const home = mkdtempSync(join(tmpdir(), 'system-mcp-row-'))
  const before = process.env.SYSTEM_HOME
  process.env.SYSTEM_HOME = home
  const reached: unknown[] = []
  const served = await serve(socketPath(home), (name, params, _signal, machine) => (reached.push(machine === undefined ? name : [name, machine]), perform(handlers, name, params)))
  let said = ''
  const write = t.mock.method(process.stderr, 'write', (text: string) => ((said += text), true))
  let service!: Beside
  let dispose!: () => Promise<void>
  const record = join(home, 'starts')
  t.after(async () => {
    await dispose?.()
    write.mock.restore()
    await served.close()
    if (before === undefined) delete process.env.SYSTEM_HOME
    else process.env.SYSTEM_HOME = before
    rmSync(home, { recursive: true, force: true })
  })
  // The arguments of each process that is started.
  const started: string[][] = []
  const proto = ChildProcess.prototype as unknown as { spawn(this: ChildProcess, options: { args: string[] }): unknown }
  const original = proto.spawn
  t.mock.method(proto, 'spawn', function (this: ChildProcess, options: { args: string[] }) {
    started.push(options.args)
    return original.call(this, options)
  })
  apply({ effect: (run) => (dispose = run()), provide: (_name, value) => (service = value) }, { serve: { https: 8444, command: [process.execPath, STAND_IN, record, 'stay'] }, devices })
  assert.equal(started.length, 0, 'a mount starts nothing: `host check` mounts the row too')
  service.start()
  const target = await until('the command runs', () => (existsSync(record) && readFileSync(record, 'utf8').includes('\n') ? (JSON.parse(readFileSync(record, 'utf8').split('\n')[0]!) as { args: string[] }).args.at(-1) : undefined))
  // Other users of the machine can read the arguments of the server: no hash is in them, nor the path.
  const server = started.find((args) => args[1]!.endsWith(join('bin', 'http.ts')))!.join(' ')
  assert.ok(!server.includes('sha256:') && !server.includes(new URL(target).pathname.slice(1)), 'the arguments of the server')
  return { home, reached, target, said: () => said, stop: () => dispose() }
}

/** One message to the address, as a client of the 2025 handshake sends it, and the answer to it. */
async function post(url: string, token: string | undefined, method: string, params?: unknown) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const text = await response.text()
  const line = text.split('\n').find((line) => line.startsWith('data: '))?.slice(6) ?? text
  return { status: response.status, text, message: response.ok ? JSON.parse(line) as { result?: any; error?: any } : undefined }
}
const INITIALIZE = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } }

test('a device with its token gets the tools, instructions and answers of its mode on stdio, and its Host is asked in the same way', { timeout: 300_000 }, async (t) => {
  const { home, reached, target, said } = await site(t, [device('phone', 'read-only'), device('laptop', 'submit')])
  const task = { title: 'A thing', goal: 'Do it', acceptance: [{ id: 'one', requirement: 'done' }] }
  const calls: [string, unknown][] = [['work_list', {}], ['work_submit', { task, key: 'item/1' }], ['work_publish', { work: 'work:1' }], ['account_list', {}]]
  for (const [name, args] of [['phone', ['--read-only']], ['laptop', ['--submit', 'laptop']]] as const) {
    const stdio = await connect(t, home, [...args])
    const ask = async (method: string, params?: unknown) => (await post(`${target}/mcp`, TOKENS[name], method, params)).message!
    assert.equal((await ask('initialize', INITIALIZE)).result.instructions, stdio.initialized.instructions, name)
    assert.deepEqual((await ask('tools/list')).result, (await stdio.rpc('tools/list')).result, name)
    for (const [tool, input] of calls) {
      reached.length = 0
      const over = await stdio.rpc('tools/call', { name: tool, arguments: input })
      const asked = reached.splice(0)
      const here = await ask('tools/call', { name: tool, arguments: input })
      assert.deepEqual([here.result, here.error, reached.splice(0)], [over.result, over.error, asked], `${name} ${tool}`)
      if (name === 'laptop' && tool === 'work_submit') assert.deepEqual(asked, [['work.submit', 'laptop']])
    }
  }
  assert.doesNotMatch(said(), /invented-token|sha256:/)
})

test('a request without a good token or outside the path is refused before its body is read, reaches the Host with nothing and learns no name', { timeout: 300_000 }, async (t) => {
  // A zone whose day is not that of UTC now, so that a day taken in another zone than the Host's shows.
  const zone = process.env.TZ
  const TZ = new Date().getUTCHours() >= 12 ? 'Pacific/Kiritimati' : 'Etc/GMT+12'
  process.env.TZ = TZ
  t.after(() => void (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)))
  const { reached, target, said } = await site(t, [device('phone', 'read-only', day(TZ)), device('old', 'submit', day(TZ, -1))])
  const { port, pathname } = new URL(target)
  const list = (url: string, token?: string) => post(url, token, 'tools/call', { name: 'work_list', arguments: {} })

  assert.equal((await list(`${target}/mcp`, TOKENS.phone)).status, 200, 'the last day holds')
  assert.equal((await list(target, TOKENS.phone)).status, 200)
  assert.deepEqual(reached.splice(0), ['work.list', 'work.list'])
  const root = `http://127.0.0.1:${port}`
  for (const [what, url, token, status] of [
    ['no token', `${target}/mcp`, undefined, 401],
    ['a wrong one', `${target}/mcp`, 'invented-token-of-nobody', 401],
    ['the hash in place of the token', `${target}/mcp`, sha(TOKENS.phone), 401],
    ['one past its last day', `${target}/mcp`, TOKENS.old, 401],
    ['no path', `${root}/mcp`, TOKENS.phone, 403],
    ['the path run on', `${root}${pathname}x/mcp`, TOKENS.phone, 403],
  ] as const) {
    const answer = await list(url, token)
    assert.deepEqual([answer.status, answer.text], [status, ''], what)
  }
  // The body is announced and never sent: an answer comes all the same.
  for (const [url, status] of [[`${target}/mcp`, 401], [`${root}/mcp`, 403]] as const) {
    const answered = await new Promise<number>((done, failed) => {
      const sent = request(url, { method: 'POST', headers: { 'content-length': 1000, 'content-type': 'application/json' } }, (response) => {
        done(response.statusCode!)
        sent.destroy()
      })
      sent.on('error', failed)
      sent.setTimeout(30_000, () => sent.destroy(new Error('no answer before the body')))
      sent.flushHeaders()
    })
    assert.equal(answered, status)
  }
  assert.deepEqual(reached, [])
  // Only 127.0.0.1: another address of the loopback is refused. Linux routes all of 127/8 to it.
  if (process.platform === 'linux') await assert.rejects(fetch(`http://127.0.0.2:${port}${pathname}`), (error: Error) => /ECONNREFUSED/.test(String(error.cause)))
  // The row says what the command printed, its target among it, once the command has run for two seconds.
  await until('the address is said to be served', () => /^mcp: the address is served on port 8444 /m.test(said()))
  assert.doesNotMatch(said(), /invented-token|sha256:/)
  assert.ok(!said().includes(pathname.slice(1)), 'the path is in no line of the log')
})

test('a token is compared with every entry, whichever of them it matches', (t) => {
  const real = crypto.timingSafeEqual
  const compare = t.mock.method(crypto, 'timingSafeEqual', (a: Buffer, b: Buffer) => real(a, b))
  syncBuiltinESMExports()
  t.after(() => {
    compare.mock.restore()
    syncBuiltinESMExports()
  })
  const devices = [device('phone', 'read-only'), device('laptop', 'submit'), device('old', 'submit')] as Parameters<typeof deviceOf>[0]
  for (const [token, name] of [[TOKENS.phone, 'phone'], [TOKENS.old, 'old'], ['none', undefined]] as const) {
    compare.mock.resetCalls()
    assert.equal(deviceOf(devices, `Bearer ${token}`, '2000-01-01')?.name, name)
    assert.equal(compare.mock.callCount(), devices.length, token)
  }
})

test('the row without devices starts nothing, and a config that does not fit is refused without a value of it', () => {
  const serve = { https: 8444 }
  const laptop = device('laptop', 'submit', '2027-01-26')
  for (const config of [undefined, {}, { serve }, { serve, devices: [] }, { serve, devices: null }]) assert.equal(rowConfig(config), undefined)
  assert.deepEqual(rowConfig({ serve, devices: [laptop] }), { serve: { https: 8444, command: ['tailscale'] }, devices: [laptop] })
  assert.deepEqual(rowConfig({ serve, devices: [{ ...laptop, works: 2 }] })?.devices, [{ ...laptop, works: 2 }])
  for (const [config, why] of [
    [{ serve, devices: [laptop], port: 1 }, 'it has a setting that is not serve or devices'],
    [{ devices: [laptop] }, 'devices needs serve'],
    [{ serve: { https: 0 }, devices: [laptop] }, 'serve.https is a whole number from 1 to 65535'],
    [{ serve: { ...serve, [`token:${laptop.token}`]: null }, devices: [] }, 'serve has a setting that is not https or command'],
    [{ serve, devices: laptop }, 'devices is a list'],
    [{ serve, devices: [TOKENS.laptop] }, 'devices[0] is a list of settings'],
    // A colon with no space after it makes the hash part of a key.
    [{ serve, devices: [{ ...laptop, [`token:${laptop.token}`]: null }] }, 'devices[0] has a setting that is not name, mode, token, until or works'],
    [{ serve, devices: [{ ...laptop, name: 'Lap Top' }] }, 'devices[0].name is lower-case letters and digits with single hyphens between them, at most 40 characters'],
    [{ serve, devices: [{ ...laptop, mode: 'all' }] }, 'devices[0].mode is read-only or submit'],
    [{ serve, devices: [{ ...laptop, mode: undefined }] }, 'devices[0].mode is read-only or submit'],
    [{ serve, devices: [{ ...laptop, token: TOKENS.laptop }] }, 'devices[0].token is sha256: and 64 hex digits in lower case'],
    [{ serve, devices: [{ ...laptop, until: undefined }] }, 'devices[0].until is a day, as 2027-01-26'],
    [{ serve, devices: [{ ...laptop, until: '2027-02-30' }] }, 'devices[0].until is a day, as 2027-01-26'],
    ...[0, 1.5, '2', null].map((works) => [{ serve, devices: [{ ...laptop, works }] }, 'devices[0].works is a whole number of at least 1'] as const),
    [{ serve, devices: [laptop, { ...device('phone', 'submit'), name: 'laptop' }] }, 'two devices have one name'],
    [{ serve, devices: [laptop, { ...laptop, name: 'phone' }] }, 'two devices have one token'],
  ] as const) assert.throws(() => rowConfig(config), { message: `the config of the mcp row is not valid: ${why}` })
})
