/**
 * A Host that accepts the connection but gives no sign of life in time is busy (unknown), never "no Host": `system doctor` must not tell an
 * operator to start a Host that is already running.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { socketPath } from '@system/host-protocol/socket'
import { probeHost } from '../src/row.ts'

// A socket path is limited to about 100 bytes.
const home = mkdtempSync('/tmp/sp-')
after(() => rmSync(home, { recursive: true, force: true }))

test('a Host that connects but stays silent is busy, not absent; no socket at all is not running', async () => {
  const missing = await probeHost(home)
  assert.equal(missing.answering, false)
  assert.equal(missing.busy, undefined)
  assert.match(missing.detail, /not running/)

  mkdirSync(join(home, 'system'), { recursive: true })
  const silent = createServer(() => {})
  await new Promise<void>((resolve) => silent.listen(socketPath(home), resolve))
  after(() => {
    silent.close()
  })
  const busy = await probeHost(home)
  assert.equal(busy.answering, false)
  assert.equal(busy.busy, true)
  assert.match(busy.detail, /running and busy/)
})
