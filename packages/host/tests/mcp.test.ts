/** The `mcp` row of a real Host, booted by the launcher in a home of its own: who its address answers as the settings change, and how it ends. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { call, socketPath } from '@system/api/socket'

const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
const STAND_IN = resolve(import.meta.dirname, '..', '..', 'ui', 'tests', 'support', 'tailscale.ts')
const TOKENS = { phone: 'invented-token-of-the-phone', laptop: 'invented-token-of-the-laptop' }
const sha = (token: string) => createHash('sha256').update(token).digest('hex')

async function until<T>(what: string, ready: () => T | Promise<T>, ms = 60_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const value = await ready()
    if (value) return value
  }
  throw new Error(`not in ${ms} ms: ${what}`)
}
const lives = (pid: number) => {
  try {
    return process.platform === 'linux' ? !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, 'utf8')) : process.kill(pid, 0)
  } catch {
    return false
  }
}

test('a device that writes the work list gets no email back; an entry or the row taken out is refused without a restart of the Host, the others go on, and the server ends with the Host', {
  timeout: 300_000,
}, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-host-mcp-'))
  const record = join(home, 'starts')
  const starts = () =>
    existsSync(record)
      ? readFileSync(record, 'utf8')
          .split('\n')
          .slice(0, -1)
          .map((line) => JSON.parse(line) as { pid: number; args: string[] })
      : []
  const entry = (name: keyof typeof TOKENS, mode: string) => ({ name, mode, token: `sha256:${sha(TOKENS[name])}`, until: '2999-12-31' })
  const phone = entry('phone', 'read-only')
  const laptop = entry('laptop', 'submit')
  const row = {
    id: 'mcp',
    config: { serve: { https: 8444, command: [process.execPath, STAND_IN, record, 'stay'] }, devices: [phone, laptop] } as object,
    disabled: false as boolean | undefined,
  }
  const write = () => writeFileSync(join(home, 'cordis.patch.yml'), JSON.stringify([row]))
  const { DSH_HOME: _dsh, ...rest } = process.env
  const env = { ...rest, SYSTEM_HOME: home }
  let said = ''
  const hosts: ReturnType<typeof spawn>[] = []
  t.after(async () => {
    for (const host of hosts) host.kill('SIGKILL')
    for (const { pid } of starts()) if (lives(pid)) process.kill(pid, 'SIGKILL')
    rmSync(home, { recursive: true, force: true })
  })
  const serve = async () => {
    const child = spawn(process.execPath, [launcher, 'serve'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    hosts.push(child)
    child.stderr.setEncoding('utf8').on('data', (text) => (said += text))
    await new Promise<void>((listening, failed) => {
      child.stdout.once('data', () => listening())
      child.once('exit', (code) => failed(new Error(`the Host ended with ${code}: ${said}`)))
    })
    return child
  }
  const servers = () => [...said.matchAll(/^mcp: the server runs at .*, process (\d+)$/gm)].map((match) => Number(match[1]))
  const status = () => call(socketPath(home), 'host.status', {})

  write()
  const host = await serve()
  /** Waits until the command of the start `n` runs, and gives a way to ask its address; its process too. */
  const address = async (n: number) => {
    const command = await until(`the command of start ${n} runs`, () => starts()[n])
    const server = await until('the server is said to run', () => servers()[n])
    const ask = async (name: keyof typeof TOKENS, tool: string, args: object = {}) => {
      const response = await fetch(`${command.args.at(-1)}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKENS[name]}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
      })
      return { status: response.status, text: await response.text() }
    }
    return { ask, pids: [command.pid, server] }
  }

  const first = await address(0)
  assert.match((await first.ask('phone', 'status')).text, /"isError":true|servingSince/)
  assert.match((await first.ask('laptop', 'work_list')).text, /"works":\[\]/)

  // The answers of the writes of the work list hold no email, also one that the file held before; the file keeps each.
  const list = join(home, 'projects', 'shop', 'TODO.yml')
  mkdirSync(join(home, 'projects', 'shop'), { recursive: true })
  const held =
    '  - id: held\n    title: Ask title@example.com\n    when: soon\n    waiting: waiting@example.com?\n    doing: doing@example.com\n    note: |\n      Two lines,\n      note@example.com\n'
  writeFileSync(list, `items:\n${held}`)
  const written = async (tool: string, args: object) => {
    const { text } = await first.ask('laptop', tool, { project: 'shop', ...args })
    assert.doesNotMatch(text, /@example/)
    return JSON.parse(text.replace(/^[^{]*/, '')).result.structuredContent.item
  }
  const added = { id: 'added', title: 'T', when: 'soon' }
  assert.deepEqual(await written('todo_add', { ...added, waiting: 'sent@example.com?' }), {
    ...added,
    waiting: '[email]?',
    state: 'waiting',
    because: '[email]?',
  })
  assert.deepEqual(await written('todo_change', { id: 'held', when: 'later' }), {
    id: 'held',
    title: 'Ask [email]',
    when: 'later',
    waiting: '[email]?',
    doing: '[email]',
    note: 'Two lines,\n[email]\n',
    state: 'waiting',
    because: '[email]?',
  })
  assert.equal(
    readFileSync(list, 'utf8'),
    `items:\n${held.replace('when: soon', 'when: later')}  - id: added\n    title: T\n    when: soon\n    waiting: sent@example.com?\n`,
  )

  // An entry is taken out: its token is refused, the other goes on.
  row.config = { ...row.config, devices: [phone] }
  write()
  const second = await address(1)
  assert.equal((await second.ask('laptop', 'work_list')).status, 401)
  assert.equal((await second.ask('phone', 'work_list')).status, 200)
  for (const pid of first.pids) assert.equal(lives(pid), false, 'the address before is gone')

  // The row is disabled, which a restart applies to the row; its access ends at once.
  row.disabled = true
  write()
  await until('the server and its command end', () => second.pids.every((pid) => !lives(pid)))
  await assert.rejects(second.ask('phone', 'work_list'))
  assert.deepEqual((await status()).settings?.pendingRestart, ['mcp'])
  row.disabled = false
  row.config = { ...row.config, devices: [phone, laptop] }
  write()
  const third = await address(2)
  assert.equal((await third.ask('laptop', 'work_list')).status, 200)

  // The same edit takes out an entry and changes what else the row says, which waits for a restart: the entry goes at once.
  row.disabled = undefined
  row.config = { ...row.config, devices: [phone] }
  write()
  const fourth = await address(3)
  assert.equal((await fourth.ask('laptop', 'work_list')).status, 401)
  assert.equal((await fourth.ask('phone', 'work_list')).status, 200)
  assert.deepEqual((await status()).settings?.pendingRestart, ['mcp'])

  // A config that does not fit: the reason says no value of it, and the Host goes on with the config before.
  row.config = { ...row.config, devices: [{ ...phone, [`token:${phone.token}`]: null }] }
  write()
  const reason = await until('the reason is in the status', async () => (await status()).settings?.reason)
  assert.match(reason, /the config of the mcp row is not valid/)
  assert.doesNotMatch(JSON.stringify(await status()) + said, new RegExp(`invented-token|${sha(TOKENS.phone)}|${sha(TOKENS.laptop)}`))
  for (const { args } of starts()) assert.ok(!said.includes(new URL(args.at(-1)!).pathname.slice(1)), 'the path is in no line of the log')
  assert.equal((await status()).ready, true)

  const running = await until('the server still runs', () => (fourth.pids.every(lives) ? fourth.pids : undefined))
  host.kill('SIGKILL')
  await until('the server and its command end with a killed Host', () => running.every((pid) => !lives(pid)))
})
