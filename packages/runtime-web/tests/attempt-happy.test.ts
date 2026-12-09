/**
 * The Worker's one attempt on the fake site (ADR-0026): the exchange that works, the inputs, and the failures that
 * must leave nothing sent. The browser session's own invariants are in session.test.ts; output reading in
 * attempt-outputs.test.ts; the lifecycle (cancel, launch, held profile) in attempt-lifecycle.test.ts.
 */
import assert from 'node:assert/strict'
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { realSubprocess } from '../../testing/support/process.ts'
import { CHROME } from '../../testing/support/headed.ts'
import { profileLockPid } from '../src/launch.ts'
import { webLogin } from '../src/login.ts'
import { webWorker } from '../src/worker.ts'
import { MAP } from './chatgpt-site.ts'
import { account, blocks, conversationOf, evidenceOf, memory, request, root, run, site, skip, task, text, web } from './attempt-support.ts'

const NOTE = `Notes of the review:\n${Array.from({ length: 200 }, (_, i) => `note ${i}: the quick brown fox jumps over the lazy dog`).join('\n')}`

test('one prompt is sent in a temporary chat in Chat mode, each labelled block fills its slot, a leaked token is removed, the exchange is stored with its links, and no Chrome is left', {
  skip,
  timeout: 60_000,
}, async () => {
  const answer = `${blocks('report')}\n\`\`\`sources\n<escape>{"sources": []}\n\`\`\`\n\nSee [source A](https://example.org/a) and [source B](https://example.org/b?x=1).`
  const { artifacts, result, fake, config } = await run({ answer }, ['report', 'sources'], { note: 'a short note' })
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(await text(artifacts, result.outputs.report!), 'content of report\nsecond line')
  assert.equal(await text(artifacts, result.outputs.sources!), '{"sources": []}')
  assert.equal(fake.sent.length, 1)
  assert.equal(fake.sent[0]!.temporary, true)
  assert.equal(fake.sent[0]!.mode, 'chat', 'the page started on Work: the driver switched it before anything was typed')
  assert.match(fake.sent[0]!.prompt, /a short note/)
  assert.deepEqual(result.executor, { ref: 'web/chatgpt/1', account: 'chatgpt/1', command: CHROME, version: 'fake' })
  assert.equal(result.usage, undefined, 'the web UI shows no token counts')
  assert.deepEqual(Object.keys(result.partial ?? {}).sort(), ['conversation', 'evidence'])
  const evidence = await evidenceOf(artifacts, result)
  assert.equal(evidence.schema, 'web-evidence@1')
  assert.ok(evidence.stages.length >= 8)
  assert.ok(
    evidence.stages.every((stage: { status: string }) => stage.status === 'ok'),
    'every stage ended ok',
  )
  assert.deepEqual([evidence.promptSendAttempted, evidence.promptSubmitted], [true, true])
  assert.deepEqual(evidence.stripped, { sources: ['<escape>'] })
  const { occurrences, content } = conversationOf(artifacts, result)
  assert.deepEqual(
    occurrences.map((o) => o.producer),
    [{ type: 'worker', ref: 'web/chatgpt/1' }],
  )
  assert.match(content.asserted.url!, /^http:\/\/127\.0\.0\.1:\d+\/c\/[0-9a-f-]{36}\?temporary-chat=true$/)
  assert.deepEqual(content.asserted.context, ['ui-map:2026-12-09', 'temporary-chat'])
  const links = content.parts.find((p) => p.role === 'attachment')!
  assert.deepEqual(JSON.parse(await text(artifacts, links.artifact)), ['https://example.org/a', 'https://example.org/b?x=1'])
  assert.equal(statSync(config.profileDir).mode & 0o777, 0o700)
  assert.equal(profileLockPid(config.profileDir), undefined, 'the last tab ended Chrome')
})

test('a prompt with inputs is a header and a body: the body is accepted as a chip or as text, in a temporary chat or not', {
  skip,
  timeout: 120_000,
}, async () => {
  for (const [options, outcome, chips, temporaryChat] of [
    [{ attachOver: 1000 }, 'attachment', 1, true],
    [{ attachOver: 0 }, 'text', 0, false],
  ] as const) {
    const { artifacts, result, fake } = await run(options, ['report'], { note: NOTE, config: { temporaryChat } })
    assert.equal(result.status, 'succeeded', result.reason)
    const sent = fake.sent[0]!.prompt
    assert.ok(sent.includes('note 199: the quick brown fox'), 'the inputs went with the prompt')
    assert.ok(sent.indexOf('Complete this one step') < sent.indexOf('note 0:'), 'the header comes before the body')
    assert.equal(fake.sent[0]!.temporary, temporaryChat)
    assert.deepEqual((await evidenceOf(artifacts, result)).attach, { outcome, chips })
    assert.match(conversationOf(artifacts, result).content.asserted.url!, temporaryChat ? /temporary-chat=true$/ : /\/c\/[0-9a-f-]{36}$/)
  }
})

test('a chip that is not the body fails before the send, with the page as evidence', { skip, timeout: 60_000 }, async () => {
  const { artifacts, result, fake } = await run({ attachOver: 1000, attachWrongLabel: true }, ['report'], {
    note: NOTE,
    config: { timeouts: { load: 10, answer: 20, stable: 0.5, attach: 1.5 } },
  })
  assert.equal(result.status, 'failed')
  assert.deepEqual(result.failure, { kind: 'attach' })
  assert.equal(fake.sent.length, 0)
  assert.ok(result.partial!.screenshot && result.partial!.snapshot)
  assert.equal((await evidenceOf(artifacts, result)).promptSendAttempted, false)
})

test('a sign-in wall fails the attempt as signed out, with the page as evidence and nothing sent', { skip, timeout: 60_000 }, async () => {
  const { artifacts, result, fake } = await run({ signedIn: false })
  assert.equal(result.status, 'failed')
  assert.deepEqual(result.failure, { kind: 'signed-out', cause: 'reauth_required' })
  assert.deepEqual(result.outputs, {})
  assert.equal(fake.sent.length, 0)
  assert.deepEqual([...(await artifacts.readBytes(result.partial!.screenshot!)).slice(1, 4)], [...Buffer.from('PNG')])
  const snapshot = JSON.parse(await text(artifacts, result.partial!.snapshot!))
  assert.match(snapshot.dom, /\[text:\d+\]/, 'text is kept as its length')
  assert.doesNotMatch(snapshot.dom, /Get started/)
  assert.equal((await evidenceOf(artifacts, result)).failedStage, 'auth')
})

test("the site's own error answer fails the attempt at once as a site error, and the evidence says so", { skip, timeout: 60_000 }, async () => {
  const { artifacts, result } = await run({ answer: '', loadFailure: true }, ['report'], { config: { timeouts: { load: 10, answer: 40, stable: 0.5 } } })
  assert.equal(result.status, 'failed')
  assert.equal(result.reason, 'site error: the answer did not load (retryable)')
  assert.deepEqual(result.failure, { kind: 'site', cause: 'site_error' }, 'a site error is Outside, cause site_error (ADR-0031)')
  const evidence = await evidenceOf(artifacts, result)
  assert.equal(evidence.siteError, true)
  assert.equal(evidence.waitEnded, 'site error')
})

test('login imports cookies into the profile, checks the signed-in state and never prints a value', { skip, timeout: 60_000 }, async () => {
  const fake = await site({ requireCookie: true, answer: blocks('report') })
  const config = web(fake)
  const file = JSON.stringify([{ name: 'session', value: 'valid', domain: '127.0.0.1', path: '/' }])
  const report = await webLogin(realSubprocess(), config, MAP, { cookies: file, cookieDomains: ['127.0.0.1'] })
  assert.equal(report.signedIn, true, report.detail)
  assert.doesNotMatch(JSON.stringify(report), /"valid"|session=valid/)
  assert.ok(existsSync(join(config.profileDir, 'Default')))
  const anonymous = await webLogin(realSubprocess(), web(fake), MAP, {
    cookies: JSON.stringify([{ name: 'other', value: 'z', domain: '127.0.0.1', path: '/' }]),
    cookieDomains: ['127.0.0.1'],
  })
  assert.equal(anonymous.signedIn, false)
  assert.match(anonymous.detail, /sign-in wall/)
})

test('manual login needs a display', async () => {
  const fake = await site()
  await assert.rejects(webLogin(realSubprocess(), web(fake), MAP, { display: undefined }), /no display.*--cookies/)
})
