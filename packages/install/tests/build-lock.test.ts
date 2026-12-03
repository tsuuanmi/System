import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { releaseLock, takeLock } from '../bin/build-lock.mjs'

const scratch = () => mkdtempSync(join(tmpdir(), 'build-lock-'))

test('a free lock is taken, and holds the pid of its taker', async () => {
  const dir = scratch()
  const lock = join(dir, 'x.lock')
  assert.equal(await takeLock(lock, { ready: () => false, pid: 4242 }), 'mine')
  assert.equal(readFileSync(lock, 'utf8'), '4242')
  releaseLock(lock)
  assert.ok(!existsSync(lock))
  rmSync(dir, { recursive: true })
})

test('a waiter outlasts any total time while the builder lives, and returns when the build is ready', async () => {
  const dir = scratch()
  const lock = join(dir, 'x.lock')
  writeFileSync(lock, '7')
  let looks = 0
  let slept = 0
  const taken = await takeLock(lock, {
    ready: () => ++looks > 5000,
    alive: () => true,
    everyMs: 1000,
    sleep: async (ms) => {
      slept += ms
    },
  })
  assert.equal(taken, 'ready')
  assert.ok(slept >= 4999 * 1000, `${slept} ms of waiting: a builder that lives is waited for, however long`)
  rmSync(dir, { recursive: true })
})

test('a lock whose builder is gone is taken over at once', async () => {
  const dir = scratch()
  const lock = join(dir, 'x.lock')
  writeFileSync(lock, '7')
  assert.equal(
    await takeLock(lock, {
      ready: () => false,
      alive: () => false,
      pid: 9,
      sleep: async () => {
        throw new Error('it must not wait')
      },
    }),
    'mine',
  )
  assert.equal(readFileSync(lock, 'utf8'), '9')
  rmSync(dir, { recursive: true })
})

test('the lock directory of the previous release is taken over', async () => {
  const dir = scratch()
  const lock = join(dir, 'x.lock')
  mkdirSync(lock)
  assert.equal(await takeLock(lock, { ready: () => false, pid: 5 }), 'mine')
  rmSync(dir, { recursive: true })
})
