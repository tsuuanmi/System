import assert from 'node:assert/strict'
import { test } from 'node:test'
import { awayOf } from '../src/outlook.ts'

const show = (state: string, env = 'DSH_HOME=/h/.dsh PATH=/bin', load = 'loaded') => `LoadState=${load}\nActiveState=${state}\nEnvironment=${env}\n`

test('awayOf: a unit that is active, starting, restarting or stopping is coming; stopped or failed is gone', () => {
  for (const state of ['active', 'activating', 'deactivating', 'reloading']) assert.equal(awayOf(show(state), '/h/.dsh'), 'coming', state)
  for (const state of ['inactive', 'failed']) assert.equal(awayOf(show(state), '/h/.dsh'), 'gone', state)
})

test('awayOf: no unit, another home, an unknown state or empty output is unknown', () => {
  assert.equal(awayOf(show('inactive', 'DSH_HOME=/h/.dsh', 'not-found'), '/h/.dsh'), 'unknown')
  assert.equal(awayOf(show('active'), '/other'), 'unknown')
  assert.equal(awayOf(show('active', 'PATH=/bin'), '/h/.dsh'), 'unknown')
  assert.equal(awayOf(show('maintenance'), '/h/.dsh'), 'unknown')
  assert.equal(awayOf('', '/h/.dsh'), 'unknown')
})

test('awayOf: a quoted DSH_HOME with a space is read', () => {
  assert.equal(awayOf(show('failed', 'PATH=/bin "DSH_HOME=/a b/.dsh"'), '/a b/.dsh'), 'gone')
})
