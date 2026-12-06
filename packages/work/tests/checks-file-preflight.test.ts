import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseChecksFile } from '../src/checks-file.ts'

test('a check may be marked preflight: true, and only with a boolean', () => {
  const ok = parseChecksFile('checks:\n  - name: a\n    run: x\n    preflight: true\n  - name: b\n    run: y\n')
  assert.ok(!('problem' in ok))
  assert.deepEqual(
    ok.checks.map((c) => c.preflight),
    [true, undefined],
  )
  assert.ok('problem' in parseChecksFile('checks:\n  - name: a\n    run: x\n    preflight: yes-please\n'))
})
