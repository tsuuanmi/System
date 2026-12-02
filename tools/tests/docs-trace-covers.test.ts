/** Item brief-1: `tools/docs.py trace <source path>` lists the docs whose `covers:` includes it. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

test('docs.py trace of a covered source path lists its covering doc; an unknown path exits 3', () => {
  const run = spawnSync('python3', ['tools/docs.py', 'trace', 'packages/cli/src/host-program.ts'], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.ok(run.stdout.split('\n').includes('docs/operations/recovery.md'))
  assert.equal(spawnSync('python3', ['tools/docs.py', 'trace', 'no/such/path.ts'], { encoding: 'utf8' }).status, 3)
})
