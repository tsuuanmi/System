/** What a test in a process of its own says of how it ended. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'

test('a process that something keeps once its test has ended is ended, and the failed test says so and how the test itself ended', () => {
  // With it the file would report to the runner of this one, and not in words.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const { status, stdout } = spawnSync(process.execPath, ['--test-reporter=spec', join(import.meta.dirname, 'fixtures/kept.ts')], {
    env,
    encoding: 'utf8',
    timeout: 60_000,
  })
  assert.equal(status, 1, stdout)
  for (const [name, itself] of [
    ['kept after a fault', 'had failed: AssertionError[^\\n]*the fault of this test'],
    ['kept after a pass', 'had passed'],
    ['kept after its limit', 'had not ended'],
  ])
    assert.match(
      stdout,
      new RegExp(`solo\\.ts ended the process of "${name}": something still kept it 60 s after its test had ended \\(.*\\)\\. The test itself ${itself}`),
    )
})
