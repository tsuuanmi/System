// ADR-0024 (release A): `packages/app/bin/system` is a forwarder to the bin-field entry, for the running release's updater (deleted in release B).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { entryOf, repo } from '../../test-support/cli.ts'
import { join } from 'node:path'

test('the old entry path runs the same code as the bin-field entry', () => {
  const run = (entry: string) => spawnSync(process.execPath, [entry, 'update', '--help'], { encoding: 'utf8', env: { ...process.env, HOME: '/nonexistent' } })
  const old = run(join(repo, 'packages', 'app', 'bin', 'system'))
  assert.equal(old.status, 0, old.stderr)
  assert.match(old.stdout, /^usage: system update/m)
  assert.equal(old.stdout, run(entryOf(repo)).stdout)
})
