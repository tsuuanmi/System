import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { NOT_ALLOWED, REFUSED, UPGRADING } from '@system/host-protocol'
import { probeHost } from '../src/update-command.ts'

// The release whose client code probes: this checkout, as `system update` loads the new release's.
const release = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const home = mkdtempSync(join('/tmp', 'ph-'))
after(() => rmSync(home, { recursive: true, force: true }))

/** A stand-in Host on the real socket path of `home` that answers every call with the error `code`, or with a result when `code` is undefined. */
async function standIn(code: number | undefined): Promise<Server> {
  const path = join(home, 'system', 'host.sock')
  mkdirSync(dirname(path), { recursive: true })
  rmSync(path, { force: true })
  const server = createServer((socket) => {
    socket.setEncoding('utf8')
    socket.on('error', () => {})
    socket.on('data', (chunk: string) => {
      for (const line of chunk.split('\n').filter(Boolean)) {
        const { id } = JSON.parse(line) as { id: number }
        socket.write(JSON.stringify({ jsonrpc: '2.0', id, ...(code === undefined ? { result: {} } : { error: { code, message: 'no' } }) }) + '\n')
      }
    })
  })
  await new Promise<void>((done) => server.listen(path, done))
  return server
}

async function probe(code: number | undefined): Promise<{ ok: boolean; other: boolean }> {
  const server = await standIn(code)
  try {
    let other = false
    const ok = await probeHost(home, 'op', release, () => (other = true))
    return { ok, other }
  } finally {
    server.close()
  }
}

test('updwait-2: a Host that answers UPGRADING is draining: the wait starts again', async () => {
  assert.deepEqual(await probe(UPGRADING), { ok: false, other: true })
})

for (const [name, code] of [
  ['REFUSED', REFUSED],
  ['NOT_ALLOWED', NOT_ALLOWED],
] as const) {
  test(`updwait-2: a Host that answers ${name} does not drain: the wait does not start again`, async () => {
    assert.deepEqual(await probe(code), { ok: false, other: false })
  })
}

test('updwait-2: a Host that accepts the hello is the answer', async () => {
  assert.deepEqual(await probe(undefined), { ok: true, other: false })
})

test('updwait-2: no socket is no answer and does not start the wait again', async () => {
  rmSync(join(home, 'system', 'host.sock'), { force: true })
  let other = false
  assert.equal(await probeHost(home, 'op', release, () => (other = true)), false)
  assert.equal(other, false)
})
