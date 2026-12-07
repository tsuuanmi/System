/** The browser-install lock (packages/testing/support/install-lock.ts): a lock released between the refused take and the look at it is not a crash. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { realLockOps, takeInstallLock, type InstallLockOps } from '../support/install-lock.ts'

const root = mkdtempSync(join(tmpdir(), 'system-install-lock-'))
after(() => rmSync(root, { recursive: true, force: true }))

test('a lock that vanishes between the refused take and the look is taken at the next try', async () => {
  const lock = join(root, 'vanish.lock')
  mkdirSync(lock)
  const ops: InstallLockOps = {
    ...realLockOps,
    // The holder releases the lock just before the stat of the waiter.
    mtimeMs: (path) => {
      rmSync(path, { recursive: true, force: true })
      return realLockOps.mtimeMs(path)
    },
    wait: () => assert.fail('must not wait for a lock that is gone'),
  }
  await takeInstallLock(lock, 600_000, ops)
  assert.ok(existsSync(lock))
})

test('a held lock is waited for, and taken once released', async () => {
  const lock = join(root, 'held.lock')
  mkdirSync(lock)
  let waits = 0
  await takeInstallLock(lock, 600_000, {
    ...realLockOps,
    wait: async () => {
      waits++
      rmSync(lock, { recursive: true })
    },
  })
  assert.equal(waits, 1)
  assert.ok(statSync(lock).isDirectory())
})

test('a stale lock is removed and then taken', async () => {
  const lock = join(root, 'stale.lock')
  mkdirSync(lock)
  const mtime = statSync(lock).mtimeMs
  await takeInstallLock(lock, 600_000, { ...realLockOps, now: () => mtime + 600_001, wait: () => assert.fail('must not wait for a stale lock') })
  assert.ok(existsSync(lock))
})

test('a refusal that is not EEXIST is thrown', async () => {
  await assert.rejects(takeInstallLock(join(root, 'no', 'such', 'dir.lock'), 600_000), { code: 'ENOENT' })
})
