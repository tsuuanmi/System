/** ckt-12: the ckt-11 shim tools/gen-unit-checks.ts is deleted once the release holding ckt-11 is installed. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'

test('tools/gen-unit-checks.ts is not tracked', () => {
  assert.equal(execFileSync('git', ['ls-files', 'tools/gen-unit-checks.ts'], { encoding: 'utf8' }).trim(), '')
})
