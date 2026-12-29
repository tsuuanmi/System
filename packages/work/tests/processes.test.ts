import assert from 'node:assert/strict'
import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { test } from 'node:test'
import { settleAttempt } from '../src/processes.ts'

// On macOS the settlement reads the Host home, never the operator's here.
process.env.DSH_HOME = join(tmpdir(), `system-no-home-${process.pid}`)

test('settling ends marked processes with TERM then KILL, leaves an unmarked process alone, and does not look at an unreadable environment', {
  timeout: 300_000,
}, async (t) => {
  const code = "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"
  const mark = `test-${process.pid}`
  const marked = spawn(process.execPath, ['-e', code], { env: { PATH: process.env.PATH, SYSTEM_ATTEMPT: mark } })
  const unmarked = spawn(process.execPath, ['-e', code], { env: { PATH: process.env.PATH } })
  const markedExit = once(marked, 'exit')
  const unmarkedExit = once(unmarked, 'exit')
  t.after(async () => {
    marked.kill('SIGKILL')
    unmarked.kill('SIGKILL')
    await Promise.all([markedExit, unmarkedExit])
  })
  await Promise.all([once(marked.stdout!, 'data'), once(unmarked.stdout!, 'data')])
  assert.equal(await settleAttempt(mark), true)
  // Read before the event loop turns: a process that has ended has no environment left, and may still wait to be reaped.
  let environment = ''
  try {
    environment = readFileSync(`/proc/${marked.pid}/environ`, 'utf8')
  } catch {}
  assert.equal(environment, '', 'the marked process has ended when the settlement is confirmed')
  await markedExit
  assert.equal(unmarked.exitCode, null)
  assert.equal(unmarked.signalCode, null)
  assert.equal(await settleAttempt(mark), true)
  if (process.platform === 'darwin') return t.diagnostic('a process that hides its environment needs Linux')
  const unreadable = spawn('python3', ['-c', 'import ctypes, time; ctypes.CDLL(None).prctl(4, 0); print("ready", flush=True); time.sleep(300)'], {
    env: { PATH: process.env.PATH, SYSTEM_ATTEMPT: mark },
  })
  const unreadableExit = once(unreadable, 'exit')
  t.after(async () => {
    unreadable.kill('SIGKILL')
    await unreadableExit
  })
  await once(unreadable.stdout!, 'data')
  assert.equal(await settleAttempt(mark), true, 'a process that hides its environment is not seen')
  assert.equal(unreadable.exitCode, null, 'and is left alone')
  assert.equal(unreadable.signalCode, null)
  assert.equal(await settleAttempt('w-none.implement.1'), true, 'an Attempt without a process is confirmed beside it')
})

test('a process that settles its own Attempt ends the others of it and goes on', { timeout: 300_000 }, async () => {
  const mark = `test-${process.pid}-own`
  const code = `
    import { spawn } from 'node:child_process'
    import { once } from 'node:events'
    import { settleAttempt } from ${JSON.stringify(new URL('../src/processes.ts', import.meta.url).href)}
    // Not a sleep: macOS hides the environment of Apple's own programs, and with it the mark.
    const other = once(spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)']), 'exit')
    console.log(await settleAttempt(${JSON.stringify(mark)}), (await other)[1])`
  const own = spawn(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, SYSTEM_ATTEMPT: mark },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  assert.equal(await text(own.stdout), 'true SIGTERM\n')
})

test('however long a scan takes, settling sends TERM, then KILL, and looks again before it answers, and it always answers, but confirms nothing it could not list, nor an empty Attempt ID', {
  timeout: 300_000,
  skip: process.platform === 'darwin' && 'the scan it slows down is of /proc, on Linux',
}, async (t) => {
  // Only a scan moves this clock, and it lists only this test's processes: how busy the machine is changes nothing.
  let now = 0
  let scanMs = 0
  let newest = 0
  let sent: { pid: number; signal: string; at: number }[] = []
  let deliver = (_pid: number, _signal: string): void => {}
  const ending: Promise<unknown>[] = []
  const children = new Map<number, { child: ChildProcess; exit: Promise<unknown> }>()
  t.mock.method(Date, 'now', () => now)
  let unlisted = false
  t.mock.method(fs, 'readdir', async () => {
    if (unlisted) throw new Error('ENOENT: no /proc')
    await Promise.all(ending)
    now += scanMs
    newest = [...children.keys()].at(-1)!
    return [...children.keys()].map(String)
  })
  syncBuiltinESMExports()
  const kill = process.kill.bind(process)
  t.mock.method(process, 'kill', (pid: number, signal: string) => {
    sent.push({ pid, signal, at: now })
    deliver(pid, signal)
    return true
  })
  t.after(async () => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    for (const { child } of children.values()) child.kill('SIGKILL')
    await Promise.all([...children.values()].map(({ exit }) => exit))
  })
  const start = (mark: string) => {
    const child = spawn('sleep', ['60'], { env: { PATH: process.env.PATH, SYSTEM_ATTEMPT: mark } })
    children.set(child.pid!, { child, exit: once(child, 'exit') })
  }
  /** Settle one process that TERM does not end and that, when killed, leaves another one behind, `heirs` times. */
  const settle = async (name: string, heirs: number, dies = true) => {
    const mark = `test-${process.pid}-${name}`
    sent = []
    deliver = (pid, signal) => {
      if (signal !== 'SIGKILL' || !dies) return
      if (heirs-- > 0) start(mark)
      kill(pid, 'SIGKILL')
      ending.push(children.get(pid)!.exit)
    }
    start(mark)
    const began = now
    return { answer: await settleAttempt(mark), took: now - began }
  }

  for (scanMs of [100, 1_200, 3_000]) {
    assert.equal((await settle(`slow-${scanMs}`, 0)).answer, true, `a scan of ${scanMs} ms`)
    assert.deepEqual([...new Set(sent.map((one) => one.signal))], ['SIGTERM', 'SIGKILL'], `a scan of ${scanMs} ms`)
    assert.ok(sent.find((one) => one.signal === 'SIGKILL')!.at - sent[0]!.at >= 1_000, 'KILL comes after the grace period')
  }

  const stuck = await settle('stuck', 0, false)
  assert.equal(stuck.answer, false, 'a process that KILL does not end is not confirmed')
  assert.ok(now - scanMs - sent.find((one) => one.signal === 'SIGKILL')!.at >= 1_000, 'the last scan started after KILL had time to work')
  assert.ok(stuck.took <= 2_000 + 4 * scanMs, `the answer took ${stuck.took} ms`)

  assert.equal((await settle('late', 2)).answer, true, 'a process first seen late is killed and looked for again')
  assert.equal((await settle('endless', Infinity)).answer, false, 'processes that keep starting others do not hold the answer back')
  assert.ok(
    sent.some((one) => one.pid === newest && one.signal === 'SIGKILL'),
    'the newest process the last scan found is killed too',
  )

  assert.equal(await settleAttempt(''), false, 'an empty Attempt ID names no Attempt')
  unlisted = true
  assert.equal(await settleAttempt(`test-${process.pid}-unlisted`), false, 'processes that cannot be listed are not confirmed ended')
})
