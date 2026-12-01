/** rm-2: packages/bundle/package.json's `dependencies` hold no test-only package (they are devDependencies of the package whose tests load them). */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

test('the bundle depends on no test-only package', () => {
  const json = JSON.parse(readFileSync('packages/bundle/package.json', 'utf8')) as { dependencies: Record<string, string> }
  for (const name of ['@system/fake-workers', '@system/fakes', '@system/test-support']) assert.equal(json.dependencies[name], undefined, name)
})

test('the root workspace links fake-workers, so a test Host resolves the plugin from packages/bundle upward', () => {
  const json = JSON.parse(readFileSync('package.json', 'utf8')) as { devDependencies: Record<string, string> }
  assert.equal(json.devDependencies['@system/fake-workers'], 'workspace:*')
})
