import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import { exited, parentOf, processAlive, readIdentity, startOf } from '../src/index.ts'

test('this process is alive, its parent is read from /proc, and a recorded start time tells it from a reused ID', () => {
  assert.equal(processAlive(process.pid), true)
  assert.equal(parentOf(process.pid), process.ppid)
  const start = startOf(process.pid)
  assert.match(start, /^\d+$/)
  assert.equal(exited(process.pid, start), false)
  assert.equal(exited(process.pid, `${start}0`), true, 'a different start time is a different process')
})

test('a process that ended is gone, and has no parent to read', async () => {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
  const pid = child.pid!
  assert.equal(parentOf(pid), process.pid)
  await new Promise((resolve) => child.once('exit', resolve))
  assert.equal(processAlive(pid), false)
  assert.equal(exited(pid), true)
  assert.equal(parentOf(pid), undefined)
})

test('an identity needs a pid; pgid and start come only from a full stat line', () => {
  assert.equal(readIdentity('not a pid'), undefined)
  assert.deepEqual(readIdentity('42'), { pid: 42 })
  const stat = ['42', 'S', '1', '42', ...Array.from({ length: 16 }, () => '0'), '12345']
  assert.deepEqual(readIdentity(stat.join(' ')), { pid: 42, pgid: 42, start: '12345' })
})
