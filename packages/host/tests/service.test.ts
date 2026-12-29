/** The launchd side of the service interface, on any system: the platform, the commands and the clock are what it is given. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serviceFor, type Given } from '../src/service.ts'

type Answer = Awaited<ReturnType<Given['capture']>>
const answer = (over: Partial<Answer>): Answer => ({ code: 0, stdout: '', stderr: '', missing: false, ...over })

/** launchd answering `print` with `said` (the first `lost` of them with a failure), and a process that ends at the signal `endsAt`. */
function launchd(said: Partial<Answer>, endsAt: NodeJS.Signals | 'never' = 'SIGTERM', refuses = false, lost = 0) {
  const signals: NodeJS.Signals[] = []
  let alive = true
  let slept = 0
  const service = serviceFor('darwin', {
    capture: async (command, args) => {
      assert.deepEqual([command, ...args], ['launchctl', 'print', 'system/system-host'])
      return answer(lost-- > 0 ? { code: 1, stderr: 'no answer' } : said)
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
  assert.deepEqual(await main({ stdout: 'state = not running\n' }), { unknown: 'it printed no pid line: "state = not running"', unnamed: true })
  assert.deepEqual(await main({ stdout: '\tpid = 0\n' }), { unknown: 'it printed no pid line: "pid = 0"', unnamed: true })
  assert.deepEqual(await main({ code: 113, stdout: '\tpid = 4321\n', stderr: 'Could not find service\n' }), { unknown: 'Could not find service' })
  assert.deepEqual(await main({ code: 1 }), { unknown: 'it exited 1' })
  assert.deepEqual(await main({ code: null, missing: true, stderr: 'spawn launchctl ENOENT' }), { unknown: 'spawn launchctl ENOENT' })
})

test('a restart under launchd ends the process and returns once it is gone, killing one that outlasts 30 seconds; with no pid for 30 seconds it is unknown', async () => {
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

  const late = launchd(said, 'SIGTERM', false, 3)
  assert.equal(await late.service.restart(), true, 'it asks again until there is a pid to signal')
  assert.deepEqual(late.signals, ['SIGTERM'])

  const none = launchd({ stdout: 'state = not running\n' })
  assert.deepEqual(
    await none.service.restart(),
    { unknown: 'it printed no pid line: "state = not running"', unnamed: true },
    'no restart was made, and none is claimed',
  )
  assert.deepEqual(none.signals, [])
  assert.equal(none.slept(), 30_000)
})
