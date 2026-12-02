/**
 * The private display and the remote sign-in spawn through the DSH subprocess service (`ctx.subprocess`), never `node:child_process`
 * (dsh-3): the Xvfb is spawned through it, and a stop or a cancel leaves no process of it. Needs Xvfb, not a browser.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { nodeSubprocess } from '../../testing/support/process.ts'
import { findXvfb, startXvfb } from '../src/display.ts'

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('display.ts and remote-login.ts import no node:child_process', () => {
  for (const file of ['display.ts', 'remote-login.ts']) assert.doesNotMatch(readFileSync(join(src, file), 'utf8'), /from 'node:child_process'/, file)
})

test('an Xvfb is spawned through the subprocess service, and stop leaves no process', {
  skip: findXvfb() ? false : 'Xvfb is not installed',
  timeout: 30_000,
}, async () => {
  delete process.env.SYSTEM_NO_BROWSER
  const subprocess = nodeSubprocess()
  const display = await startXvfb(subprocess as never)
  assert.equal(subprocess.spawned.length, 1)
  assert.ok(subprocess.spawned[0]!.argv.includes(findXvfb()!), 'the Xvfb is in the spawned argv')
  assert.equal(alive(display.pid), true)
  await display.stop()
  assert.equal(subprocess.terminated, 1)
  assert.equal(alive(display.pid), false, 'Xvfb is still running after stop')
})

test('stop removes the X socket and lock of an Xvfb that was killed instead of exiting (web-1)', {
  skip: findXvfb() ? false : 'Xvfb is not installed',
  timeout: 30_000,
}, async () => {
  delete process.env.SYSTEM_NO_BROWSER
  const display = await startXvfb(nodeSubprocess() as never)
  const number = display.display.slice(1)
  assert.ok(existsSync(`/tmp/.X11-unix/X${number}`))
  // A SIGKILL (the grace of a loaded Host ran out) leaves Xvfb's socket and lock behind; stop must not.
  process.kill(display.pid, 'SIGKILL')
  await display.stop()
  assert.equal(existsSync(`/tmp/.X11-unix/X${number}`), false, 'the X socket is removed')
  assert.equal(existsSync(`/tmp/.X${number}-lock`), false, 'the X lock is removed')
})

test("a spawn the service refuses is the display's failure, and nothing is left running", {
  skip: findXvfb() ? false : 'Xvfb is not installed',
  timeout: 30_000,
}, async () => {
  delete process.env.SYSTEM_NO_BROWSER
  const subprocess = nodeSubprocess()
  subprocess.state.refuse = true
  await assert.rejects(startXvfb(subprocess as never), /refuses to spawn/)
  assert.equal(subprocess.spawned.length, 0)
})
