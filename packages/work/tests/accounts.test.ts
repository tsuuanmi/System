/** `account.list`: which login each Account holds, and what the operator should be warned of. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listAccounts } from '../src/accounts.ts'
import type { Worker } from '../src/ports.ts'

type Said = { email?: string; signedOut?: boolean }
const worker = (ref: string, email?: string, said?: Said | Error, over: Partial<Worker> = {}): Worker => ({
  ref, runtime: ref.split('/')[0]!, capabilities: [], run: () => Promise.reject(new Error('listing Accounts runs no Attempt')),
  account: { ...(email === undefined ? {} : { email }), ...(said === undefined ? {} : { ask: async () => { if (said instanceof Error) throw said; return said } }) },
  ...over,
})
const list = async (...workers: Worker[]) => listAccounts(workers, new AbortController().signal)
const warnings = async (...workers: Worker[]) => Object.fromEntries((await list(...workers)).map(account => [account.ref, account.warnings]))

test('an Account shows its provider, the declared email, the one the website reports and whether it is signed in', async () => {
  const { account: _, ...cli } = worker('codex/1')
  assert.deepEqual(await list(
    cli,
    worker('gemini-website/1', 'a@example.org', { email: 'A@example.org' }),
    worker('muse-website/1', 'm@example.org'),
    worker('chatgpt-website/1', undefined, new Error('no network')),
    worker('openai-compatible/1', undefined, undefined, { provider: 'deepseek-website' }),
  ), [
    { ref: 'gemini-website/1', provider: 'gemini-website', state: 'signed-in', email: 'a@example.org', reportedEmail: 'A@example.org', warnings: [] },
    { ref: 'muse-website/1', provider: 'muse-website', state: 'unknown', email: 'm@example.org', warnings: [] },
    { ref: 'chatgpt-website/1', provider: 'chatgpt-website', state: 'unknown', warnings: [] },
    { ref: 'openai-compatible/1', provider: 'deepseek-website', state: 'unknown', warnings: [] },
  ])
})

test('two Accounts of one provider on the same login are both warned of; the same email at two providers is not', async () => {
  const same = (ref: string) => [`the same login as ${ref}: both spend one quota`]
  // What the website reports counts over what was declared, whatever its case.
  assert.deepEqual(await warnings(worker('g/1', undefined, { email: 'a@example.org' }), worker('g/2', undefined, { email: 'A@example.org' }), worker('c/1', undefined, { email: 'a@example.org' })),
    { 'g/1': same('g/2'), 'g/2': same('g/1'), 'c/1': [] })
  // Behind a gateway, the provider is the declared one; a masked email matches the whole one.
  assert.deepEqual(await warnings(worker('d/1', undefined, { email: 'ab****yz@example.org' }), worker('gateway/1', 'abcdwxyz@example.org', undefined, { provider: 'd' }), worker('d/2', 'abcdwxyq@example.org')),
    { 'd/1': same('gateway/1'), 'gateway/1': same('d/1'), 'd/2': [] })
  // One credential is one login, even when no email is known.
  assert.deepEqual(await warnings(worker('m/1', undefined, undefined, { login: 'COOKIES' }), worker('m/2', undefined, undefined, { login: 'COOKIES' })),
    { 'm/1': same('m/2'), 'm/2': same('m/1') })
})

test('an Account signed in as another email than declared, or signed out, says which email to use', async () => {
  assert.deepEqual(await warnings(worker('g/1', 'a@example.org', { email: 'b@example.org' }), worker('g/2', 'c@example.org', { signedOut: true }), worker('g/3', undefined, { signedOut: true })), {
    'g/1': ['signed in as b@example.org, declared as a@example.org: sign in as a@example.org, or correct the declared email'],
    'g/2': ['signed out: sign in again as c@example.org'],
    'g/3': ['signed out, and no email is declared: sign in with an email no other g Account uses (b@example.org, c@example.org)'],
  })
})
