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

test('retired research-source is refused with the list of bundled names', () => {
  assert.throws(
    () => bundledWorkflowPath('research-source'),
    (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.match(error.message, /unknown workflow "research-source": the bundled Workflows are .*develop/)
      assert.doesNotMatch(error.message, /the bundled Workflows are .*research-source/)
      return true
    },
  )
})

test('develop.yaml and maintain.yaml tell the Worker to run the Preflight, not the hand-listed docs commands (ADR-0027 decision 4)', async () => {
  const { readFileSync } = await import('node:fs')
  const texts = [
    ['develop.yaml', readFileSync(join(bundledWorkflowsDir(), 'prompts/implement.md'), 'utf8')],
    ['maintain.yaml', readFileSync(join(bundledWorkflowsDir(), 'maintain.yaml'), 'utf8')],
  ]
  for (const [name = '', text = ''] of texts) {
    assert.match(text, /system checks preflight --base <base>/, `${name} runs the Preflight`)
    assert.doesNotMatch(text, /docs\.py (check|sync)/, `${name} no longer lists the docs commands`)
    assert.match(text, /rule against running the full suite/, `${name} keeps the rule against the full suite`)
  }
  assert.match(readFileSync(join(bundledWorkflowsDir(), 'develop.yaml'), 'utf8'), /prompts\/implement\.md/)
})

test('prompts/implement.md tells the Worker to build before writing the test and report when red was not seen', async () => {
  const { readFileSync } = await import('node:fs')
  const text = readFileSync(join(bundledWorkflowsDir(), 'prompts/implement.md'), 'utf8')
  assert.match(text, /build before\s+writing the test[\s\S]*a failure to load or to compile is not\s+that reason[\s\S]*when the red was not seen/)
})

test('plan.yaml proposes Item YAML only: Anchors, entry or entryNone, and no STATUS.md line grammar (i-28)', async () => {
  const { readFileSync } = await import('node:fs')
  const text = readFileSync(join(bundledWorkflowsDir(), 'plan.yaml'), 'utf8').replace(/\s+/g, ' ')
  assert.match(text, /`anchors` \(list of `\{path, excerpt\}`, verbatim excerpts/)
  assert.match(text, /`entry` \(a test under the entryTests of `.system\/repository.yaml`\) or `entryNone`/)
  assert.match(text, /YAML stream/)
  assert.doesNotMatch(text, /STATUS\.md|- \[ \]/)
})
