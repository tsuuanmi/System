/** The UI engine's two pieces nothing else shows: the readback diff of a composer that changed a paste, and the map's `answer.leakedTokens`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readbackDiff } from '../src/driver/ui-ops/engine.ts'
import { loadUiMap } from '../src/driver/ui-ops/map.ts'

const MAP = `
schema: ui-map@1.0
provider: test-site
uiRevision: '2026-10-09'
locales: [en, vi]
elements:
  composer.form:
    candidates:
      - { css: 'form[data-type="composer"]' }
  composer.input:
    scope: composer.form
    candidates:
      - { testId: prompt-textarea }
      - { role: textbox }
  composer.send:
    scope: composer.form
    candidates:
      - { testId: send-button }
      - { role: button, name: { en: '^Send prompt$', vi: '^Gửi lời nhắc$' } }
  response.stop:
    candidates: [{ testId: stop-button }]
  turn.user:
    cardinality: many
    candidates: [{ css: '[data-role="user"]' }]
  turn.assistant.last:
    candidates: [{ css: '[data-role="assistant"]:last-of-type' }]
  auth.login:
    candidates: [{ testId: login-button }]
actions:
  composer.insert:
    do: insertText
    target: composer.input
    require: [editable]
    verify: { attr: { of: composer.input, name: data-filled, present: true } }
    sideEffect: none
  composer.send:
    do: click
    target: composer.send
    require: [enabled]
    fallback: { press: Enter, on: composer.input }
    verify: { anyOf: [{ network: conversation.post }, { countIncreased: turn.user }] }
    sideEffect: irreversible
    timeouts: { resolveMs: 1500, verifyMs: 3000 }
network:
  conversation.post: { method: POST, url: '/backend-api/conversation$' }
  stream.open: { url: '/backend-api/conversation$', contentType: text/event-stream, open: true }
states:
  auth.signed-out: { visible: auth.login }
  turn.running: { anyOf: [{ visible: response.stop }, { network: stream.open }] }
  turn.complete: { allOf: [{ not: { state: turn.running } }, { stableTextMs: 300, of: turn.assistant.last }] }
errors:
  - { when: { state: auth.signed-out }, kind: reauth_required }
`

test('readbackDiff says when the text was cut short', () => {
  assert.partialDeepStrictEqual(readbackDiff('one two three\nfour', 'one two'), { line: 0, offset: 7, inserted: 'space', read: 'end', truncated: true })
})

test('a UI map accepts answer.leakedTokens as a list of strings, defaults it to none, and rejects anything else', () => {
  assert.deepEqual(loadUiMap(MAP).answer.leakedTokens, [])
  assert.deepEqual(loadUiMap(MAP.replace('elements:', "answer: { leakedTokens: ['<escape>'] }\nelements:")).answer.leakedTokens, ['<escape>'])
  assert.throws(() => loadUiMap(MAP.replace('elements:', 'answer: { leakedTokens: [1] }\nelements:')), /answer\/leakedTokens\/0 must be string/)
})

test('a UI map whose element and action set `unverified: true` loads (a note for the map keeper, read by no code)', () => {
  const text = MAP.replace(
    '  auth.login:\n    candidates: [{ testId: login-button }]',
    '  auth.login:\n    unverified: true\n    candidates: [{ testId: login-button }]',
  ).replace('  composer.insert:\n', '  composer.insert:\n    unverified: true\n')
  assert.match(text, /unverified/)
  assert.doesNotThrow(() => loadUiMap(text))
})
