import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as contract from '../src/contract.ts'
import * as entry from '../src/index.ts'
import pkg from '../package.json' with { type: 'json' }

// ADR-0017 decision 1: what other packages import from `@system/runtime-cli` is behind `./contract`; the entry is the row alone.
test('the contract holds types only: what runs an attempt is @system/attempt', () => {
  assert.deepEqual(Object.keys(contract), [])
})

test('the entry exports the row and nothing else', () => {
  assert.deepEqual(Object.keys(entry).sort(), ['Config', 'apply', 'inject', 'name'])
})

test('package.json exports ./contract', () => {
  assert.deepEqual((pkg.exports as Record<string, string>)['./contract'], './lib/contract.js')
})

test('the contract does not import the plugin entry', async () => {
  const { readFileSync } = await import('node:fs')
  assert.doesNotMatch(readFileSync(new URL('../src/contract.ts', import.meta.url), 'utf8'), /from '\.\/index\.ts'/)
})
