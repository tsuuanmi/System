/** The `ui` row on its own: what the disposal of the row does to the page, which a Host does not show. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { apply } from '../src/row.ts'

test('the disposal of the row returns when the page has ended, also a page that does not answer SIGTERM', { timeout: 60_000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'system-ui-r-'))
  const before = process.env.SYSTEM_HOME
  process.env.SYSTEM_HOME = home
  const port = await new Promise<number>((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => done(port))
    })
  })
  let said = ''
  const write = t.mock.method(process.stderr, 'write', (text: string) => ((said += text), true))
  t.after(() => {
    write.mock.restore()
    if (before === undefined) delete process.env.SYSTEM_HOME
    else process.env.SYSTEM_HOME = before
    rmSync(home, { recursive: true, force: true })
  })

  for (const signal of [undefined, 'SIGSTOP'] as const) {
    said = ''
    let dispose!: () => Promise<void>
    apply({ effect: (run) => (dispose = run()) }, { port, allow: 'a@example.com' })
    while (!/process \d+/.test(said)) await sleep(20)
    const pid = Number(/process (\d+)/.exec(said)![1])
    // A test that fails here leaves no stopped process behind.
    let gone = false
    t.after(() => void (gone || process.kill(pid, 'SIGKILL')))
    // A stopped process takes no SIGTERM, only SIGKILL.
    if (signal) process.kill(pid, signal)
    await dispose()
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, signal ?? 'a page that runs')
    gone = true
  }
})
