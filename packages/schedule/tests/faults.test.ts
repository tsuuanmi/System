/** The faults command of the Schedule case, on the scratch Hosts it boots, and what it counts. */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test, type TestContext } from 'node:test'
import type { WorkView } from '@system/api'
import { workIdOf } from '@system/work'
import { exercise, lostOrTwice } from '../bin/faults.ts'

const command = resolve(import.meta.dirname, '../bin/faults.ts')
/** An empty HOME and a private TMPDIR, as the case's commands get them. */
function site(t: TestContext) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'system-ft-')))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const [home, temporary] = [join(directory, 'home'), join(directory, 'tmp')]
  mkdirSync(home)
  mkdirSync(temporary)
  const { SYSTEM_HOME: _system, DSH_HOME: _dsh, ...rest } = process.env
  return { home, temporary, env: { ...rest, HOME: home, TMPDIR: temporary } as NodeJS.ProcessEnv }
}
const lastLine = (stdout: string) => JSON.parse(stdout.trim().split('\n').at(-1)!)
/** Nothing of the command is left: no file, and no process with a path of its directory in the environment. */
function assertGone(temporary: string) {
  assert.deepEqual(readdirSync(temporary), [], 'no directory is left')
  const left = readdirSync('/proc').filter(name => /^\d+$/.test(name)).filter(name => {
    try { return readFileSync(`/proc/${name}/environ`, 'utf8').includes(join(temporary, 'system-faults-')) } catch { return false }
  })
  assert.deepEqual(left, [], 'no process is left')
}

test('the faults command kills, fails and starves scratch Hosts, gives both limits a value with its source and leaves nothing behind', { timeout: 600_000 }, t => {
  const { home, temporary, env } = site(t)
  const run = spawnSync(process.execPath, [command], { env, encoding: 'utf8', timeout: 590_000 })
  assert.equal(run.status, 0, run.stderr)
  const { recovery, 'lost-or-twice': lost } = lastLine(run.stdout)
  assert.ok(recovery.value > 0, JSON.stringify(recovery))
  assert.match(recovery.source, /longest of 3 kills .*admission pending/)
  assert.equal(lost.value, 0, `${JSON.stringify(lost)}\n${run.stderr}`)
  assert.match(run.stderr, /kill 1 of 3: .* was running and its admission pending; .* the Work succeeded after Attempts lost, succeeded/)
  assert.match(run.stderr, /kill 3 of 3: .* was running; .* the Work succeeded after Attempts lost, succeeded/)
  assert.match(run.stderr, /Firing 0 asked "Question a", failed; its retry asked "Question a", failed; the Schedule showed failing .*; Firing 1 asked "Question b"/)
  assert.match(run.stderr, /every Account was out of quota after Firing \d+; .* when quota returned/)
  assert.deepEqual(readdirSync(home), [], 'HOME is untouched')
  assertGone(temporary)
})

test('a Host killed when no Work ran gives unknown with the reason, never a value, and leaves nothing behind', { timeout: 300_000 }, async t => {
  const { temporary } = site(t)
  const result = await exercise({ under: temporary, running: { mode: 'text', text: 'Too early.' } })
  for (const limit of Object.values(result)) {
    assert.ok('unknown' in limit, JSON.stringify(limit))
    assert.match(limit.unknown, /Work w-\w+ was not running when the Host was killed/)
  }
  assertGone(temporary)
})

test('lost-or-twice counts a Firing with no Work, a step that succeeded twice, a retry of a Work that did not fail and a Work of no Firing', () => {
  const work = (key: string, status: WorkView['status'], ...attempts: string[]) =>
    ({ id: workIdOf(key), status, steps: [{ id: 'idea-a', attempts: attempts.map(one => ({ status: one })) }] }) as unknown as WorkView
  const count = (...works: WorkView[]) => lostOrTwice([{ firings: [0, 1], works }, { firings: [0], works: [work('schedule/drill/0', 'succeeded', 'lost', 'succeeded')] }]) as { value: number; source: string }
  const [first, second] = [work('schedule/drill/0', 'succeeded', 'succeeded'), work('schedule/drill/1', 'failed', 'failed')]
  assert.equal(count(first, second, work('schedule/drill/1/retry', 'succeeded', 'succeeded')).value, 0, 'a retry of a failed Work is neither')
  const both = count(work('schedule/drill/1', 'succeeded', 'succeeded', 'succeeded'))
  assert.equal(both.value, 2)
  assert.match(both.source, /3 Firings: 1 with no Work, 1 admitted or carried out twice/)
  assert.equal(count(first, second, work('schedule/drill/0/retry', 'failed', 'failed')).value, 1)
  assert.equal(count(first, second, work('another key', 'succeeded', 'succeeded')).value, 1)
})

test('the faults command refuses to run with SYSTEM_HOME set, and one that is stopped leaves nothing behind', { timeout: 120_000 }, async t => {
  const { home, temporary, env } = site(t)
  const refused = spawnSync(process.execPath, [command], { env: { ...env, SYSTEM_HOME: home }, encoding: 'utf8', timeout: 20_000 })
  assert.equal(refused.status, 2, refused.stderr)
  for (const limit of Object.values(lastLine(refused.stdout)) as { unknown: string }[]) assert.match(limit.unknown, /SYSTEM_HOME is set/)
  assert.deepEqual([readdirSync(home), readdirSync(temporary)], [[], []], 'nothing was booted')

  const child = spawn(process.execPath, [command], { env, stdio: ['ignore', 'pipe', 'ignore'] })
  t.after(() => child.kill('SIGTERM'))
  let stdout = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  // From here until the next Host settles it, the hanging Worker outlives its killed Host.
  const hanging = () => readdirSync(temporary).some(name => existsSync(join(temporary, name, 'pids')))
  while (!hanging()) {
    assert.equal(child.exitCode, null, 'a Worker of the scratch Host hangs')
    await delay(25, undefined, { signal: t.signal })
  }
  child.kill('SIGTERM')
  const [status] = await once(child, 'close', { signal: t.signal })
  assert.equal(status, 1)
  for (const limit of Object.values(lastLine(stdout)) as { unknown: string }[]) assert.match(limit.unknown, /stopped by SIGTERM/)
  assertGone(temporary)
})
