/**
 * The previous release (N-1) reads the next release's `packages/host/lib/` by path: its `system update` imports `index.js`
 * (`VERSION`, `connectHello`) and `socket.js` (`socketPath`) to wait for the new Host, and its clients (`openCurrent`) import
 * `index.js` (`connectHello`, `tableOf`) and `operations.js` (`operations`) to reconnect. Since the rename, `packages/host` is the
 * Host process and the protocol is `packages/host-protocol`, so these modules re-export it for one release.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as protocol from '@system/host-protocol'
import { operations as table } from '@system/host-protocol/operations'
import { socketPath as path } from '@system/host-protocol/socket'

test('the modules the previous release imports from packages/host answer as the protocol does', async () => {
  const index = await import('../src/index.ts')
  assert.equal(index.VERSION, protocol.VERSION)
  assert.equal(index.connectHello, protocol.connectHello)
  assert.equal(index.tableOf, protocol.tableOf)
  const { socketPath } = await import('../src/socket.ts')
  assert.equal(socketPath, path)
  const { operations } = await import('../src/operations.ts')
  assert.equal(operations, table)
})
