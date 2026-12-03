/**
 * hard-2: disposing the `system-host` row closes the serving Host (both sockets, the lock), as a plugin unload does.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { operatorSocketPath, socketPath } from '@system/host-protocol/socket'
import { fixture } from '../../testing/support/fixture.ts'
import * as hostProcess from '../src/index.ts'

// A socket path is limited to about 100 bytes, and tmpdir() may be longer.
const base = mkdtempSync('/tmp/sh-')
after(() => rmSync(base, { recursive: true, force: true }))

test('disposing the row closes both sockets and releases the lock', { timeout: 120_000 }, async () => {
  const home = join(base, 'home')
  mkdirSync(home)
  const root = new Context()
  root.provide('dshHomePath', ((...segments: string[]) => join(home, ...segments)) as never)
  root.provide('artifacts', {} as never)
  root.provide('capabilities', {} as never)
  root.provide('work', { startHost: (at: string, more?: object) => fixture().startHost(at, more as never) } as never)
  const fiber = (root.plugin as (plugin: unknown, config: unknown) => { dispose(): unknown })(hostProcess, {})
  await new Promise((resolve) => setImmediate(resolve))
  const exited = root.get('hostProcess')!.run()
  const deadline = Date.now() + 60_000
  while (!existsSync(operatorSocketPath(home)) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(existsSync(socketPath(home)), true, 'the Host serves')

  await fiber.dispose()
  assert.equal(await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 10_000, 'still running'))]), 0, 'run settles with the stop')
  assert.equal(existsSync(socketPath(home)), false, 'the socket file is gone')
  assert.equal(existsSync(operatorSocketPath(home)), false, 'the operator socket file is gone')
  const again = await fixture().startHost(home) // the lock is free: a second Host of the home starts
  await again.close()
})
