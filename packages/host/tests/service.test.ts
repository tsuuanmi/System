/** The launchd side of the service interface, on any system: the platform, the commands and the clock are what it is given. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serviceFor, type Given } from '../src/service.ts'

type Answer = Awaited<ReturnType<Given['capture']>>
const answer = (over: Partial<Answer>): Answer => ({ code: 0, stdout: '', stderr: '', missing: false, ...over })

/** launchd answering `print` with `said`, and a process that ends at the signal `endsAt`. */
function launchd(said: Partial<Answer>, endsAt: NodeJS.Signals | 'never' = 'SIGTERM', refuses = false) {
  const signals: NodeJS.Signals[] = []
  let alive = true
  let slept = 0
  const service = serviceFor('darwin', {
    capture: async (command, args) => {
      assert.deepEqual([command, ...args], ['launchctl', 'print', 'system/system-host'])
      return answer(said)
    },
    run: async () => assert.fail('a restart under launchd runs no command'),
    signal: (pid, signal) => {
      assert.equal(pid, 4321)
      if (refuses) throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' })
      if (!alive) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
      if (signal === 0) return
      signals.push(signal)
      if (signal === endsAt) alive = false
    },
    sleep: async (ms) => void (slept += ms),
  })
  return { service, signals, slept: () => slept }
}

test('launchd names the main process by the pid line alone, and is unknown, never none, without it', async () => {
  const main = (said: Partial<Answer>) => launchd(said).service.main()
  assert.deepEqual(await main({ stdout: 'system/system-host = {\n\tlast exit code = 1\n\tpid = 4321\n}\n' }), { pid: 4321 })
  assert.deepEqual(await main({ stdout: 'state = not running\n' }), { unknown: 'it printed no pid line: "state = not running"' })
  assert.deepEqual(await main({ stdout: '\tpid = 0\n' }), { unknown: 'it printed no pid line: "pid = 0"' })
  assert.deepEqual(await main({ code: 113, stdout: '\tpid = 4321\n', stderr: 'Could not find service\n' }), { unknown: 'Could not find service' })
  assert.deepEqual(await main({ code: 1 }), { unknown: 'it exited 1' })
  assert.deepEqual(await main({ code: null, missing: true, stderr: 'spawn launchctl ENOENT' }), { unknown: 'spawn launchctl ENOENT' })
})

test('a restart under launchd ends the process and returns once it is gone, killing one that outlasts 30 seconds', async () => {
  const said = { stdout: '\tpid = 4321\n' }
  const ends = launchd(said)
  assert.equal(await ends.service.restart(), true)
  assert.deepEqual(ends.signals, ['SIGTERM'])

  const hangs = launchd(said, 'SIGKILL')
  assert.equal(await hangs.service.restart(), true)
  assert.deepEqual(hangs.signals, ['SIGTERM', 'SIGKILL'])
  assert.ok(hangs.slept() >= 30_000)

  assert.equal(await launchd(said, 'never').service.restart(), false, 'a process that does not end was not restarted')
  assert.equal(await launchd(said, 'never', true).service.restart(), false, 'nor one that may not be signalled')
  // With no process there is nothing to end: launchd starts the job by itself.
  const none = launchd({ stdout: 'state = not running\n' })
  assert.equal(await none.service.restart(), true)
  assert.deepEqual(none.signals, [])
})
