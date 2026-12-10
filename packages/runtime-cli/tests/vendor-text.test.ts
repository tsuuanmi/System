import assert from 'node:assert/strict'
import { test } from 'node:test'

import { isQuotaLimited, vendorFailure } from '../src/vendor-text.ts'

// The vendor-text exception (adapters/README.md): the one file that reads a vendor's message into failure fields.
for (const [reason, expected] of [
  ['codex/1 exit 1: Your workspace is out of credits. Add credits to continue.', true],
  ['fake: 429 Too Many Requests', true],
  ['claude usage limit reached; rate limit resets at 5pm', true],
  ['usage limit reached', true],
  ['rate limit reached', true],
  ['quota exceeded', true],
  ["claude-code/c4 exit 1: You've hit your 5-hour limit · resets 6pm (Asia/Ho_Chi_Minh)", true],
  ["You've hit your weekly limit", true],
  ['over budget', false],
  ['attempt stopped: over its time limit', false],
  ['tests red', false],
  ['no change: the working tree is the same', false],
  [undefined, false],
] as const) {
  test(`quota limit classification: ${String(reason)}`, () => {
    assert.equal(isQuotaLimited(reason), expected)
  })
}

test('vendorFailure turns a vendor message into fields: quota, signed out, toolchain, adapter; else none', () => {
  assert.deepEqual(vendorFailure('usage limit reached; resets at 2026-11-14T15:30:00Z'), { kind: 'quota', cause: 'vendor-text' })
  assert.deepEqual(vendorFailure('Your workspace is out of credits'), { kind: 'quota', cause: 'vendor-text' })
  assert.equal(vendorFailure('Invalid API key · Please run /login')?.kind, 'signed-out')
  assert.equal(vendorFailure('Verification Required')?.kind, 'signed-out')
  assert.equal(
    vendorFailure('Eligibility check failed: Your current account is not eligible for Antigravity. Verify your account to continue.')?.kind,
    'signed-out',
  )
  assert.equal(vendorFailure('Eligibility check failed: quota service unavailable'), undefined)
  assert.equal(vendorFailure('only /usr/bin/node v10.19.0 is present')?.kind, 'toolchain')
  assert.equal(vendorFailure(`the shell could not start: ${'bw' + 'rap'}: command not found`)?.kind, 'toolchain')
  assert.equal(vendorFailure('invalid model selection')?.kind, 'adapter')
  assert.equal(vendorFailure('tests failed: 3 assertions'), undefined)
  assert.equal(vendorFailure(undefined), undefined)
})

const LOCK = 'This service has been disabled in this account for violation of Terms of Service. Please submit an appeal to continue using this product.'

test("lockkind-2: the provider's lock sentence is the kind locked, before quota and signed out; a text without it is not", () => {
  const locked = { kind: 'locked', cause: 'vendor-text' }
  assert.deepEqual(vendorFailure(LOCK), locked)
  assert.deepEqual(vendorFailure(LOCK.toUpperCase()), locked)
  assert.deepEqual(vendorFailure(`rate limit reached. ${LOCK}`), locked)
  assert.deepEqual(vendorFailure(`${LOCK} Please run /login`), locked)
  assert.equal(vendorFailure('This service has been disabled for maintenance'), undefined)
  assert.equal(vendorFailure('rate limit reached')?.kind, 'quota')
})
