import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { acquireLock, acquireToServe, LockHeld } from '../src/lock.ts'

// Each lock, its file on macOS and the start of its socket name on Linux.
const names = [
  ['Host', 'host.lock', 'system-host'],
  ['Host check', 'host-check.lock', 'system-host-check'],
  ['Host update', 'host-update.lock', 'system-host-update'],
  ['Host backup', 'host-backup.lock', 'system-host-backup'],
] as const

function temporaryHome(t: TestContext): string {
  const home = mkdtempSync(join(tmpdir(), 'system-lock-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}

/** A second process that takes the flock lock `name`, starts a child of its own that goes on living, and waits. */
async function holder(t: TestContext, home: string, name: string) {
  const code = `
    import { spawn } from 'node:child_process'
    import { once } from 'node:events'
    const { acquireLock } = await import(${JSON.stringify(new URL('../src/lock.ts', import.meta.url).href)})
    await acquireLock(process.argv[1], process.argv[2], 'darwin')
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', detached: true })
    await once(child, 'spawn')
    console.log(child.pid)
    setTimeout(() => {}, 60000)
  `
  const process_ = spawn(process.execPath, ['--input-type=module', '-e', code, home, name], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => process_.kill('SIGKILL'))
  const exited = once(process_, 'exit')
  const lines = createInterface({ input: process_.stdout })
  const [line] = (await Promise.race([once(lines, 'line'), exited.then(([status]) => assert.fail(`the holder exited ${status}`))])) as [string]
  const child = Number(line)
  t.after(() => process.kill(child, 'SIGKILL'))
  return {
    child,
    kill: async () => {
      process_.kill('SIGKILL')
      await exited
    },
  }
}

test("the flock lock refuses a second process, and its holder's death by SIGKILL frees it though a child of the holder lives on", {
  timeout: 300_000,
  skip: process.platform === 'win32' && 'flock is POSIX: Linux and macOS',
}, async (t) => {
  for (const [name, file] of names) {
    const home = temporaryHome(t)
    const held = await holder(t, home, name)
    assert.equal(statSync(join(home, file)).mode & 0o777, 0o600)
    await assert.rejects(
      acquireLock(home, name, 'darwin'),
      (error: Error) => error instanceof LockHeld && error.message === `a ${name} is already running on ${realpathSync(home)}`,
    )
    // Each name is a lock of its own.
    for (const [other] of names) if (other !== name) await (await acquireLock(home, other, 'darwin')).release()

    await held.kill()
    const next = await acquireLock(home, name, 'darwin')
    process.kill(held.child, 0) // throws unless the holder's child still runs
    // A released lock can be taken again, and a second release does nothing.
    await next.release()
    await next.release()
    await (await acquireLock(home, name, 'darwin')).release()
  }
})

test('on Linux each lock is the abstract socket an older Host binds, and each refuses the other; a start looks again for a check that has just ended', {
  timeout: 300_000,
  skip: process.platform !== 'linux' && 'abstract Unix sockets are Linux only',
}, async (t) => {
  const home = temporaryHome(t)
  // A home reached by a link has the locks of the directory it leads to.
  const link = join(temporaryHome(t), 'link')
  symlinkSync(home, link)
  // The names are what Hosts of earlier releases bind, so they never change.
  for (const [name, , socket] of names) {
    const path = `\0${socket}:${createHash('sha256').update(realpathSync(home)).digest('hex')}`
    const bind = async () => {
      const server = createServer()
      server.listen({ path })
      await once(server, 'listening')
      return server
    }
    // A lock that is taken although it must not be is given back, or its socket would keep a failing test running.
    const take = () => acquireLock(link, name).then((lock) => lock.release())
    const theirs = await bind()
    t.after(() => theirs.close())
    await assert.rejects(take(), LockHeld)
    theirs.close()
    await once(theirs, 'close')

    const ours = await acquireLock(home, name)
    t.after(() => ours.release())
    await assert.rejects(
      bind().then((server) => server.close()),
      { code: 'EADDRINUSE' },
    )
    await ours.release()
  }

  // A check that ends between the two looks of a start is not taken for a serving Host. The first look is over when the call returns.
  const check = await acquireLock(home, 'Host')
  const start = acquireToServe(home)
  await check.release()
  await (await start).release()
  await (await acquireLock(home, 'Host check')).release()
})
