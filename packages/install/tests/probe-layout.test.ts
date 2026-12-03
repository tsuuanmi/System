import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadHostApi } from '../src/update-command.ts'

const base = mkdtempSync(join(tmpdir(), 'probe-layout-'))
after(() => rmSync(base, { recursive: true, force: true }))

/** A release's host lib as a release lays it: `index.js` plus the module that names the socket (`socket.js` since the Host reshape, `process.js` before). */
function release(name: string, socketModule: 'socket.js' | 'process.js', dir = 'host-protocol'): string {
  const lib = join(base, name, 'packages', dir, 'lib')
  mkdirSync(lib, { recursive: true })
  writeFileSync(join(lib, 'index.js'), "export const VERSION = 'code-x'\nexport const connectHello = async () => ({ close() {} })\n")
  writeFileSync(join(lib, socketModule), `export const socketPath = (home) => home + '/${socketModule}'\n`)
  return join(base, name)
}

test('a release laid with socket.js answers the probe by it', async () => {
  const api = await loadHostApi(release('new', 'socket.js'))
  assert.equal(api.socketPath('/h'), '/h/socket.js')
  assert.equal(api.VERSION, 'code-x')
})

test('a release laid before the reshape (socketPath in process.js) answers the probe too (N-1)', async () => {
  const api = await loadHostApi(release('old', 'process.js'))
  assert.equal(api.socketPath('/h'), '/h/process.js')
})

test('a release laid before the rename (the client in packages/host) answers the probe too (N-1)', async () => {
  const api = await loadHostApi(release('older', 'process.js', 'host'))
  assert.equal(api.socketPath('/h'), '/h/process.js')
})

test('a release with neither module is an error, not a silent false', async () => {
  const lib = join(base, 'none', 'packages', 'host-protocol', 'lib')
  mkdirSync(lib, { recursive: true })
  writeFileSync(join(lib, 'index.js'), 'export const VERSION = 1\n')
  await assert.rejects(loadHostApi(join(base, 'none')))
})
