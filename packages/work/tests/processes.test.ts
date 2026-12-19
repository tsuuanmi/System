import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { test } from 'node:test'
import { settleAttempt } from '../src/processes.ts'

test('settling ends marked processes with TERM then KILL, leaves an unmarked process alone, and does not look at an unreadable environment', { timeout: 10_000 }, async t => {
  const code = "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"
  const mark = `test-${process.pid}`
  const marked = spawn(process.execPath, ['-e', code], { env: { PATH: process.env.PATH, SYSTEM_ATTEMPT: mark } })
  const unmarked = spawn(process.execPath, ['-e', code], { env: { PATH: process.env.PATH } })
  const markedExit = once(marked, 'exit')
  const unmarkedExit = once(unmarked, 'exit')
  t.after(async () => {
    marked.kill('SIGKILL'); unmarked.kill('SIGKILL')
    await Promise.all([markedExit, unmarkedExit])
  })
  await Promise.all([once(marked.stdout!, 'data'), once(unmarked.stdout!, 'data')])
  assert.equal(await settleAttempt(mark), true)
  assert.equal(await Promise.race([markedExit.then(() => true), new Promise(done => setTimeout(() => done(false), 500))]), true, 'the marked process has ended')
  assert.equal(unmarked.exitCode, null)
  assert.equal(unmarked.signalCode, null)
  assert.equal(await settleAttempt(mark), true)
  const unreadable = spawn('python3', ['-c', 'import ctypes, time; ctypes.CDLL(None).prctl(4, 0); print("ready", flush=True); time.sleep(30)'], { env: { PATH: process.env.PATH, SYSTEM_ATTEMPT: mark } })
  const unreadableExit = once(unreadable, 'exit')
  t.after(async () => { unreadable.kill('SIGKILL'); await unreadableExit })
  await once(unreadable.stdout!, 'data')
  assert.equal(await settleAttempt(mark), true, 'a process that hides its environment is not seen')
  assert.equal(unreadable.exitCode, null, 'and is left alone')
  assert.equal(unreadable.signalCode, null)
  assert.equal(await settleAttempt('w-none.implement.1'), true, 'an Attempt without a process is confirmed beside it')
})
