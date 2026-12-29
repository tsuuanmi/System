/** `host serve` keeps a Mac awake: a real Host, told it is on macOS, with a stand-in for caffeinate. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { call, socketPath } from '@system/api/socket'

const launcher = resolve(import.meta.dirname, '..', 'bin', 'host.ts')
const macos = resolve(import.meta.dirname, 'fixtures', 'macos.ts')

/** Records its pid and arguments, then, like `caffeinate -w`, lives while the process it was given does. */
const STAND_IN = `#!/bin/sh
echo "$$ $*" >> "$0.log"
[ $# = 3 ] && [ "$1" = -i ] && [ "$2" = -w ] || exit 64
while kill -0 "$3" 2>/dev/null; do sleep 0.1; done
`

/** The homes go after all tests: a test's clean-ups run in the order they were asked for, and its Host ends after this one. */
const homes: string[] = []
after(() => homes.forEach((home) => rmSync(home, { recursive: true, force: true })))

function machine(platform: string, script = STAND_IN) {
  const home = mkdtempSync(join(tmpdir(), 'system-awake-'))
  homes.push(home)
  const caffeinate = join(home, 'caffeinate')
  const log = `${caffeinate}.log`
  writeFileSync(caffeinate, script, { mode: 0o755 })
  const { SYSTEM_HOME: _system, DSH_HOME: _dsh, ...rest } = process.env
  const env = { ...rest, SYSTEM_HOME: home, FAKE_PLATFORM: platform, FAKE_CAFFEINATE: caffeinate }
  // Only whole lines: the shell creates the log before it writes the line.
  const started = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, -1) : [])
  return { home, caffeinate, log, env, started }
}

async function until(holds: () => boolean, what: string): Promise<void> {
  for (const end = Date.now() + 120_000; !holds(); await sleep(20)) assert.ok(Date.now() < end, what)
}

/** Starts a serving command and waits until it listens. */
async function serve(t: TestContext, env: NodeJS.ProcessEnv, command = ['serve']) {
  const child = spawn(process.execPath, ['--import', macos, launcher, ...command], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  const output = { stdout: '', stderr: '' }
  child.stdout.on('data', (chunk) => (output.stdout += chunk))
  child.stderr.on('data', (chunk) => (output.stderr += chunk))
  const exited = new Promise<number | null>((done) => child.once('exit', done))
  const stop = async () => {
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
    try {
      return await exited
    } finally {
      clearTimeout(timer)
    }
  }
  t.after(stop)
  await until(() => output.stdout.includes('\n') || child.exitCode !== null, 'the Host did not start')
  assert.equal(child.exitCode, null, output.stderr)
  return { pid: child.pid!, output, stop, listening: JSON.parse(output.stdout) as { home?: string } }
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

test('on macOS serve starts caffeinate once for its own pid, and none is left after the Host stops', { timeout: 300_000 }, async (t) => {
  const { env, log, started, caffeinate } = machine('darwin')
  const host = await serve(t, env)
  assert.ok(existsSync(`${caffeinate}.asked`), 'caffeinate is started before the Host says that it listens')
  await until(() => started().length > 0, 'caffeinate was not started')
  const [pid, ...args] = started()[0]!.split(' ')
  assert.deepEqual(args, ['-i', '-w', String(host.pid)])
  assert.ok(alive(Number(pid)), 'it lives while the Host does')
  assert.equal(await host.stop(), 0)
  await until(() => !alive(Number(pid)), 'caffeinate outlived the Host')
  // The whole log: a second start whose line is not finished counts too.
  assert.equal(readFileSync(log, 'utf8'), `${pid} -i -w ${host.pid}\n`)
  assert.equal(host.output.stderr, '')
})

test('a caffeinate that ends early or cannot be started is told once, and the Host serves all the same', { timeout: 300_000 }, async (t) => {
  for (const fault of ['ends early', 'cannot be started']) {
    const { home, caffeinate, env } = machine('darwin', '#!/bin/sh\nexit 1\n')
    if (fault === 'cannot be started') rmSync(caffeinate)
    const host = await serve(t, env)
    await until(() => host.output.stderr.includes('\n'), `${fault}: nothing was told`)
    await call(socketPath(home), 'host.status', {})
    assert.equal(await host.stop(), 0, fault)
    assert.match(host.output.stderr, /^host: a Mac may go to idle sleep while the Host serves: caffeinate .*\n$/, fault)
  }
})

test('nothing starts caffeinate on Linux, nor does another command than serve on macOS', { timeout: 300_000 }, async (t) => {
  const linux = machine('linux')
  assert.equal(await (await serve(t, linux.env)).stop(), 0)
  assert.equal(existsSync(linux.log), false, 'no caffeinate log on Linux')

  const mac = machine('darwin')
  for (const command of ['check', 'unit']) {
    const run = spawnSync(process.execPath, ['--import', macos, launcher, command], { env: mac.env, encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL' })
    assert.equal(run.status, 0, `${command}: ${run.stderr}`)
  }
  writeFileSync(join(mac.home, 'cordis.patch.yml'), JSON.stringify([{ id: 'codex', config: { accounts: [{ ref: 'codex/1' }] } }]))
  const scratch = await serve(t, mac.env, ['scratch', '--accounts', 'codex/1'])
  assert.equal(await scratch.stop(), 0)
  assert.equal(existsSync(mac.log), false, 'no caffeinate log for the commands other than serve')
})
