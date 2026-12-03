import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gatedFiles, gatesOf } from '../src/gates.ts'

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

/** Item gate-2 (ADR-0016): the committed `.system/checks.yaml` lists this repository's own Gate paths. */
test('the committed checks file gates itself, the workflows and the layer table (ADR-0025), and nothing else of the source', () => {
  const gates = gatesOf(readFileSync(join(repo, '.system', 'checks.yaml'), 'utf8'))
  assert.deepEqual(gates, ['.system/checks.yaml', '.github/workflows/**', 'scripts/tests/package-layers.test.ts'])
  assert.deepEqual(gatedFiles(['.system/checks.yaml'], gates!), ['.system/checks.yaml'])
  assert.deepEqual(gatedFiles(['.github/workflows/build.yml'], gates), ['.github/workflows/build.yml'])
  assert.deepEqual(gatedFiles(['scripts/tests/package-layers.test.ts'], gates), ['scripts/tests/package-layers.test.ts'])
  assert.deepEqual(gatedFiles(['packages/work/src/status.ts'], gates), [])
})

test('a checks file the parser refuses, or no file, yields undefined (a caller holds the merge); one it accepts yields its gates', () => {
  const checks = 'checks:\n  - name: t\n    run: "true"\n'
  assert.deepEqual(gatesOf(`gates: ["a/**", "!a/b"]\n${checks}`), ['a/**', '!a/b'])
  assert.equal(gatesOf('gates: ["a/**"]\nchecks: []\n'), undefined, 'no check: refused')
  assert.equal(gatesOf(`gates: ["a/**"]\n${checks}tip: 0\n`), undefined, 'an unknown key: refused')
  assert.equal(gatesOf('gates: ["a/**"]\n: : :\n'), undefined, 'not YAML')
  assert.equal(gatesOf(''), undefined, 'no file')
  assert.deepEqual(gatesOf(checks), [])
})
