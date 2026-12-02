import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { bundledWorkflowPath, bundledWorkflowsDir, isWorkflowName } from '../src/index.ts'

test('the bundled Workflows are found beside this package, and under SYSTEM_CODE when it is set', () => {
  const own = bundledWorkflowsDir({})
  assert.ok(existsSync(join(own, 'develop.yaml')))
  assert.equal(bundledWorkflowsDir({ SYSTEM_CODE: '/i/current' }), '/i/current/packages/workflows')
  assert.equal(bundledWorkflowPath('develop'), join(bundledWorkflowsDir(), 'develop.yaml'))
})

test('a bare name is a name; a path is not', () => {
  assert.ok(isWorkflowName('develop'))
  assert.ok(!isWorkflowName('./develop.yaml'))
  assert.ok(!isWorkflowName('Develop'))
})

test('an unknown name lists the bundled ones', () => {
  assert.throws(() => bundledWorkflowPath('nope'), /the bundled Workflows are .*develop/)
})
