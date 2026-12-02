import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HOLD, PENDING, installCheckPending, readHold, readInstallRecord, updateAlive, writeHold, writeInstallRecord } from '../bin/records.mjs'

const memory = (files: Record<string, string>) => ({
  read: (path: string) => files[path],
  write: (path: string, text: string) => {
    files[path] = text
  },
  remove: (path: string) => {
    delete files[path]
  },
})

test('the records keep the names and the on-disk shape of the last release', () => {
  assert.equal(HOLD, 'upgrade-hold.json')
  assert.equal(PENDING, 'pending-install-check.json')
  const files: Record<string, string> = {}
  const io = memory(files)
  writeHold(io, '/i', { commit: 'c', pid: 1, since: 's' })
  assert.equal(files['/i/upgrade-hold.json'], '{"commit":"c","pid":1,"since":"s"}')
  writeInstallRecord(io, '/i', { commit: 'c', previous: 'p' })
  assert.equal(files['/i/pending-install-check.json'], JSON.stringify({ commit: 'c', previous: 'p' }, null, 2))
})

test('a record is absent, valid or invalid; an unreadable one is reported, never taken for absent', () => {
  assert.deepEqual(readInstallRecord(memory({}), '/i'), {})
  assert.deepEqual(readHold(memory({}), '/i'), {})
  assert.deepEqual(readInstallRecord(memory({ '/i/pending-install-check.json': '{"commit":"c"}' }), '/i'), { record: { commit: 'c' } })
  for (const text of ['{not json', 'null', '[]', '{"commit":3}'])
    assert.ok(readInstallRecord(memory({ '/i/pending-install-check.json': text }), '/i').invalid, text)
  for (const text of ['{not json', '{"commit":"c"}', '{"pid":1}']) assert.ok(readHold(memory({ '/i/upgrade-hold.json': text }), '/i').invalid, text)
  const failing = {
    read: (): string => {
      throw new Error('EACCES')
    },
  }
  assert.match(readHold(failing, '/i').invalid!, /cannot be read.*EACCES/)
})

test('liveness of the writer and whether the install check waits', () => {
  assert.equal(
    updateAlive({ commit: 'c', updatePid: 5 }, (pid) => pid === 5),
    true,
  )
  assert.equal(
    updateAlive({ commit: 'c' }, () => true),
    false,
    'no pid, no writer',
  )
  assert.equal(installCheckPending({ commit: 'c', previous: 'p' }), true)
  assert.equal(installCheckPending({ commit: 'c', previous: 'p', installCheck: 'pending' }), true)
  assert.equal(installCheckPending({ commit: 'c', previous: 'p', installCheck: { work: 'w', verdict: 'failed' } }), false)
  assert.equal(installCheckPending({ commit: 'c' }), false)
})
