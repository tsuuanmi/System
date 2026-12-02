/** The adapters' failure fields: from the CLI's machine-readable output; the vendor's words only at the vendor-text boundary. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adapterFor } from '../src/adapters/index.ts'

const claude = adapterFor('claude-code')!
const codex = adapterFor('codex')!

const result = (fields: object) => JSON.stringify({ type: 'result', is_error: true, result: 'It failed', subtype: 'success', ...fields })

test('claude-code: the result event\'s api_error_status is the field: 429 quota, 401 signed out; the message is not read for them', () => {
  assert.deepEqual(claude.parse(result({ api_error_status: 429 })).failure, { kind: 'quota', cause: 'http-429' })
  assert.deepEqual(claude.parse(result({ api_error_status: 401, result: 'reworded entirely' })).failure, { kind: 'signed-out', cause: 'http-401' })
  assert.equal(claude.parse(result({ api_error_status: 500 })).failure, undefined)
})

test('claude-code: without a status only the vendor text names the cause, and a success has no failure', () => {
  assert.equal(claude.parse(result({ result: "You've hit your 5-hour limit · resets 6pm (UTC)" })).failure?.kind, 'quota')
  assert.equal(claude.parse(result({ result: 'Invalid API key · Please run /login' })).failure?.kind, 'signed-out')
  assert.equal(claude.parse(result({ result: 'the tests failed' })).failure, undefined)
  assert.equal(claude.parse(JSON.stringify({ type: 'result', is_error: false, result: 'ok' }), { structured: false }).failure, undefined)
})

const codexEvents = (...events: object[]) => `${[{ type: 'turn.started' }, ...events].map((e) => JSON.stringify(e)).join('\n')}\n`

test('codex: a typed error is the field; a message-only error goes through the vendor-text boundary; a plain failure has none', () => {
  assert.deepEqual(codex.parse(codexEvents({ type: 'error', message: 'x', error: { message: 'x', codex_error_info: 'usage_limit_exceeded' } }), { structured: false }).failure, { kind: 'quota', cause: 'usage_limit_exceeded' })
  assert.deepEqual(codex.parse(codexEvents({ type: 'turn.failed', error: { message: 'x', status: 401 } }), { structured: false }).failure, { kind: 'signed-out', cause: 'http-401' })
  assert.equal(codex.parse(codexEvents({ type: 'turn.failed', error: { message: 'Your workspace is out of credits' } }), { structured: false }).failure?.kind, 'quota')
  assert.equal(codex.parse(codexEvents({ type: 'turn.failed', error: { message: 'the model refused' } }), { structured: false }).failure, undefined)
})

test('an invalid structured final result is the adapter\'s failure; a missing one is not', () => {
  const done = (text: string) => codexEvents({ type: 'item.completed', item: { type: 'agent_message', text } }, { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })
  assert.equal(codex.parse(done('not json')).failure?.kind, 'adapter')
  assert.equal(codex.parse(done('{"status":"maybe"}')).failure?.kind, 'adapter')
  assert.equal(codex.parse(done('')).failure, undefined)
})
