import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkEnvironment } from '../src/environment.ts'

test('the check environment changes with checkEnv, checkWritable, the Sandbox and the release, and not with the order of names', () => {
  const base = { checkEnv: { A: '1', B: '2' }, checkWritable: ['A'], sandboxed: true, release: 'r1' }
  const same = checkEnvironment({ ...base, checkEnv: { B: '2', A: '1' } })
  assert.equal(checkEnvironment(base), same)
  for (const other of [{ checkEnv: { A: '1', B: '3' } }, { checkWritable: [] }, { sandboxed: false }, { release: 'r2' }]) {
    assert.notEqual(checkEnvironment({ ...base, ...other }), same, JSON.stringify(other))
  }
})
