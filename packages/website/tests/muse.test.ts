/**
 * Muse website Worker, against a stand-in of the muse-cli command. What every row of the package shares is
 * proven in gemini.test.ts and chatgpt.test.ts; this file proves the turn: a side chat of its own, one send,
 * the side chat deleted whatever the end, the login in a private home that is removed, and the error classes.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { museWorkers } from '../src/providers/muse/index.ts'

const COOKIES = 'hatch_sess=muse-session-0123456789abcdef; datr=device-0123456789abcdef'
const FAKE = join(import.meta.dirname, 'fixtures', 'fake-muse-cli.mjs')
const request = (over: Partial<WorkerRequest> = {}): WorkerRequest => ({
  work: 'w-1', attempt: 'w-1/idea-a/1', step: 'idea-a', produces: 'text', instructions: 'Name one idea.', signal: new AbortController().signal, ...over,
})

function setup(t: TestContext, behave: string, account: { waitSeconds?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'muse-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const log = join(dir, 'calls.jsonl')
  process.env.MUSE_FAKE = behave
  process.env.MUSE_FAKE_LOG = log
  t.after(() => { delete process.env.MUSE_FAKE; delete process.env.MUSE_FAKE_LOG })
  const [worker] = museWorkers({ accounts: [{ ref: 'muse-website/1', cookiesRef: 'MUSE_WEBSITE_COOKIES_1', command: FAKE, settleSeconds: 0, ...account }] },
    { credentials: { async resolve(ref) { assert.equal(ref, 'MUSE_WEBSITE_COOKIES_1'); return { value: COOKIES } } } })
  const calls = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
  return { worker: worker!, calls }
}

test('a turn sends once in a side chat of its own, deletes it, and keeps the login in a private home that is removed', async t => {
  const { worker, calls } = setup(t, 'ok')
  const result = await worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'One idea from Muse; cookie [redacted] stays out.')
  assert.equal(result.summary, 'Muse conversation side-7')
  const seen = calls()
  assert.deepEqual(seen.map(call => call.command), ['session-start', 'send', 'history', 'session-delete'])
  const [, send, history, remove] = seen
  assert.deepEqual(history.rest, ['--thread', 'side-7', '--limit', '20', '--raw'])
  assert.match(send.rest[0], /Name one idea\./)
  assert.deepEqual(send.rest.slice(1, 3), ['--thread', 'side-7'])
  assert.deepEqual(remove.rest, ['side-7'])
  assert.equal(send.cookie.text.trim(), COOKIES)
  assert.equal(send.cookie.mode, '600')
  assert.deepEqual(send.env.filter((name: string) => !['HOME', 'PATH', 'LANG'].includes(name) && !name.startsWith('MUSE_')), [], 'muse-cli gets no other variable of the Host')
  assert.equal(existsSync(send.home), false, 'the private home is removed after the turn')
})

test('a reply that only announces the work is followed to the answer the side chat ends with, and one never finished fails the Attempt', { timeout: 20_000 }, async t => {
  const followed = setup(t, 'preamble')
  const result = await followed.worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'One idea from Muse; cookie [redacted] stays out.')
  assert.deepEqual(followed.calls().map(call => call.command), ['session-start', 'send', 'history', 'history', 'session-delete'])
  const unfinished = setup(t, 'unfinished', { waitSeconds: 10 })
  const failed = await unfinished.worker.run(request())
  assert.equal(failed.status, 'failed')
  assert.equal(failed.unavailable, 'overloaded')
  assert.match(failed.reason!, /the reply was still being written after 10 s; the message was not sent again/)
  assert.equal(unfinished.calls().filter(call => call.command === 'send').length, 1)
  assert.equal(unfinished.calls().at(-1).command, 'session-delete')
})

test('a refused login, no reply, a failed command and a refused request end the Attempt after at most one send, each in its class, and the side chat is still deleted', async t => {
  for (const [behave, expected] of [
    ['auth', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['401', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['403', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['noreply', { unavailable: 'overloaded', reason: /no reply came within 900 s; the message was not sent again/, commands: ['session-start', 'send', 'session-delete'] }],
    ['gateway', { unavailable: 'overloaded', reason: /gateway error: 503/, commands: ['session-start', 'send', 'session-delete'] }],
    ['408', { unavailable: 'overloaded', reason: /gateway status=408/, commands: ['session-start', 'send', 'session-delete'] }],
    ['409', { unavailable: 'overloaded', reason: /gateway status=409/, commands: ['session-start', 'send', 'session-delete'] }],
    ['429', { unavailable: 'quota', reason: /gateway status=429/, commands: ['session-start', 'send', 'session-delete'] }],
    ['refused', { reason: /gateway status=400/, commands: ['session-start', 'send', 'session-delete'] }],
    ['usage', { reason: /unrecognized arguments/, commands: ['session-start', 'send', 'session-delete'] }],
    ['ok', { instructions: 'x'.repeat(128 * 1024), reason: /longer than one command-line argument/, commands: [] }],
  ] as const) {
    await t.test(behave, async t => {
      const { worker, calls } = setup(t, behave)
      const result = await worker.run(request('instructions' in expected ? { instructions: expected.instructions } : {}))
      assert.equal(result.status, 'failed', behave)
      assert.equal(result.unavailable, 'unavailable' in expected ? expected.unavailable : undefined, behave)
      if ('reason' in expected) assert.match(result.reason!, expected.reason, behave)
      assert.deepEqual(calls().map(call => call.command), expected.commands, behave)
    })
  }
})

test('cancelling the Attempt stops muse-cli and still deletes the side chat', { timeout: 20_000 }, async t => {
  const { worker, calls } = setup(t, 'slow')
  const controller = new AbortController()
  const running = worker.run(request({ signal: controller.signal }))
  while (!calls().some(call => call.command === 'send')) await new Promise(resolve => setTimeout(resolve, 50))
  controller.abort()
  const result = await running
  assert.equal(result.status, 'cancelled')
  assert.deepEqual(calls().map(call => call.command), ['session-start', 'send', 'session-delete'])
})

test('a side chat still finishing its reply is deleted once muse.ai allows it', { timeout: 20_000 }, async t => {
  const { worker, calls } = setup(t, 'busy')
  const result = await worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.deepEqual(calls().map(call => call.command), ['session-start', 'send', 'history', 'session-delete', 'session-delete'])
  assert.match(result.log!, /side chat deleted: yes/)
})
