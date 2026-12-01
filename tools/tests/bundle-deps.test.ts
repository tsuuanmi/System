/** rm-2: the bundle's \`dependencies\` hold no test helper package; \`@system/fake-workers\` stays one because a DSH profile resolves plugins only from its bundle's dependencies, and the row is off unless a test patch inserts it. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('the bundle depends on no test helper package, and on fake-workers only by its new name', () => {
  const json = JSON.parse(readFileSync('packages/bundle/package.json', 'utf8')) as { dependencies: Record<string, string> }
  for (const name of ['@system/fakes', '@system/test-support']) assert.equal(json.dependencies[name], undefined, name)
  assert.equal(json.dependencies['@system/fake-workers'], 'workspace:*')
})
