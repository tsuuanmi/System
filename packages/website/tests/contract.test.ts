/**
 * The five website Workers under the cases every Worker passes: the HTTP rows on a localhost website that says only
 * what each protocol needs for one turn, Muse on its stand-in command; and the wiring of each row, mounted from its module. The protocols themselves are proven beside this.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Context } from '@deepseek-ai/cordis'
import type { Worker, WorkerRequest } from '@system/work'
import { Agent } from 'undici'
import { coversProfile, workerContract, type Answer, type Subject } from '../../work/tests/support/worker-contract.ts'
import { chatgptWorkers } from '../src/providers/chatgpt/index.ts'
import { deepseekWorkers } from '../src/providers/deepseek/index.ts'
import { sha3 } from '../src/providers/deepseek/protocol.ts'
import { geminiWorkers } from '../src/providers/gemini/index.ts'
import { kimiWorkers } from '../src/providers/kimi/index.ts'
import { envelope } from '../src/providers/kimi/protocol.ts'
import type { Dependencies } from '../src/row.ts'
import { museWorkers } from '../src/providers/muse/index.ts'

/** This run's own Attempt, because other test runs share the machine. */
const request = (): WorkerRequest => ({
  work: 'w-1', attempt: `contract-${randomUUID()}/a-1`, step: 'idea', produces: 'text', instructions: 'Name one idea.', signal: new AbortController().signal,
})

const json = (res: ServerResponse, body: unknown) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
const events = (res: ServerResponse, frames: unknown[]) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const frame of frames) res.write(`data: ${JSON.stringify(frame)}\n\n`)
}

/** One website: the answers that come before the turn, the request that is the turn, and how the turn goes. */
interface Website {
  workers(input: unknown, deps: Dependencies): Worker[]
  account: Record<string, unknown>
  credential: string
  before(path: string, res: ServerResponse): unknown
  turn: string
  succeeds(res: ServerResponse, text?: string): unknown
  /** Starts an answer and never ends it. */
  hangs(res: ServerResponse): unknown
  /** A refusal for want of quota; absent, HTTP 429. */
  quota?(res: ServerResponse): unknown
}

const gemini = (phase: string, text: string) => ({ data: { generate: { phase, turn: { currentTurnIdentifiers: { conversationId: 'c_standin' }, response: {
  selectedResponseId: 'chosen', modelResponses: [{ responseId: 'chosen', markdownResponse: text }],
} } } } })
const chatgpt = (text = 'A proposal.') => ({ message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: [text] }, metadata: { model_slug: 'gpt-6' } }, conversation_id: 'c_standin' })
const deepseek = (status: string, content = 'A proposal.') => [
  { v: { response: { message_id: 2, status: 'WIP', fragments: [{ id: 2, type: 'RESPONSE', content }] } } },
  ...(status ? [{ p: 'response/status', o: 'SET', v: status }] : []),
]
const solved = { algorithm: 'DeepSeekHashV1', salt: 'salt', expire_at: 1, difficulty: 50, signature: 's', target_path: '/api/v0/chat/completion', challenge: Buffer.from(sha3(Buffer.from('salt_1_37'), 1)).toString('hex') }
const ok = (data: unknown) => ({ code: 0, data: { biz_code: 0, biz_data: data } })
const kimi = (res: ServerResponse, frames: unknown[]) => {
  res.writeHead(200, { 'Content-Type': 'application/connect+json' })
  for (const frame of frames) res.write(envelope(frame))
}
const kimiAnswer = (content = 'A proposal.') => [{ op: 'set', chat: { id: 'chat-1' } }, { op: 'set', mask: 'block.text', block: { id: '10', text: { content } } }]

const websites: Record<string, Website> = {
  'gemini-website': {
    workers: geminiWorkers,
    account: { ref: 'gemini-website/1', cookiesRef: 'COOKIES' },
    credential: '__Secure-1PSID=contract-login-value-0123456789; SAPISID=contract-signing-value-0123456789',
    before: (path, res) => path === '/agent'
      ? res.writeHead(200, { 'Content-Type': 'text/html' }).end(`<script>window.WIZ_global_data = ${JSON.stringify({ cfb2h: 'build', eptZe: '/_/BardChatUi', TuX5cc: 'en-US' })}; var q={"graphqlSubscriptionChatTransportSubscription":"2//contractSignature01234567890+M="};</script>`)
      : res.writeHead(200, { 'Content-Type': 'text/plain' }).end('token-1'),
    turn: '/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription',
    succeeds: (res, text = 'A proposal.') => res.writeHead(200, { 'Content-Type': 'application/json' }).end(`)]}'\n[${JSON.stringify(gemini('COMPLETED', text))}]`),
    hangs: res => res.writeHead(200, { 'Content-Type': 'application/json' }).write(`)]}'\n[${JSON.stringify(gemini('RUNNING', 'A'))},`),
  },
  'chatgpt-website': {
    workers: chatgptWorkers,
    account: { ref: 'chatgpt-website/1', cookiesRef: 'COOKIES', userAgent: 'contract-agent' },
    credential: 'oai-did=device-0123456789abcdef; __Secure-next-auth.session-token=contract-session-value-0123456789',
    before: (path, res) => json(res, path === '/api/auth/session' ? { accessToken: 'contract-access-token-0123456789' } : { token: 'requirements', proofofwork: { required: false } }),
    turn: '/backend-api/f/conversation',
    succeeds: (res, text) => { events(res, [chatgpt(text)]); res.end('data: [DONE]\n\n') },
    hangs: res => events(res, [chatgpt()]),
  },
  'deepseek-website': {
    workers: deepseekWorkers,
    account: { ref: 'deepseek-website/1', tokenRef: 'TOKEN' },
    credential: 'contract-deepseek-token-0123456789',
    before: (path, res) => json(res, ok(path.endsWith('/create') ? { chat_session: { id: 'session-1' } } : path.endsWith('/create_pow_challenge') ? { challenge: solved } : null)),
    turn: '/api/v0/chat/completion',
    succeeds: (res, text) => { events(res, deepseek('FINISHED', text)); res.end() },
    hangs: res => events(res, deepseek('')),
    // The website names when a limit resets, which is the Quota reading.
    quota: res => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const reset = new Date(Date.now() + 32 * 60 * 60_000).toUTCString().split(' ')
      res.end(`event: hint\ndata: ${JSON.stringify({ type: 'error', content: `Usage limit reached. Your limit will reset on ${reset[2]} ${Number(reset[1])}, ${reset[3]} at ${reset[4]!.slice(0, 5)}.`, finish_reason: 'rate_limit_reached' })}\n\n`)
    },
  },
  'kimi-website': {
    workers: kimiWorkers,
    account: { ref: 'kimi-website/1', tokenRef: 'TOKEN' },
    credential: `eyJhbGciOiJIUzUxMiJ9.${Buffer.from(JSON.stringify({ aud: ['kimi.ai'] })).toString('base64url')}.contract-signature-0123456789`,
    before: (path, res) => json(res, path.endsWith('/RefreshToken') ? { accessToken: 'contract-kimi-access-token-0123456789' } : {}),
    turn: '/apiv2/kimi.gateway.chat.v1.ChatService/Chat',
    succeeds: (res, text) => {
      kimi(res, [...kimiAnswer(text), { op: 'set', mask: 'message.status', message: { status: 'MESSAGE_STATUS_COMPLETED' } }])
      res.end()
    },
    hangs: res => kimi(res, kimiAnswer()),
  },
}

async function website(t: TestContext, site: Website, answer: Answer, text?: string): Promise<Subject> {
  let began!: () => void
  const answering = new Promise<void>(resolve => { began = resolve })
  const server = createServer((req, res) => {
    req.resume().on('end', () => {
      if (req.url !== site.turn) return site.before(req.url!, res)
      if (answer === 'succeeds') return site.succeeds(res, text)
      if (answer === 'hangs') { site.hangs(res); return began() }
      if (answer === 'quota' && site.quota) return site.quota(res)
      res.writeHead(answer === 'quota' ? 429 : 500).end()
    })
  })
  const close = () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('the stand-in has no port')
  // A website that is not there: nothing listens on its port.
  if (answer === 'absent') await close()
  else t.after(close)
  const [worker] = site.workers({ accounts: [site.account] }, {
    credentials: { async resolve() { return { value: site.credential } } },
    fetch: (input, init) => {
      const url = new URL(String(input))
      return fetch(`http://127.0.0.1:${address.port}${url.pathname}${url.search}`, init)
    },
  })
  return { worker: worker!, request: request(), answering: () => answering }
}

const fakeMuse = join(import.meta.dirname, 'fixtures', 'fake-muse-cli.mjs')
const museModes = { succeeds: 'ok', hangs: 'slow', fails: 'gateway', quota: '429', absent: 'ok' } as const

async function muse(t: TestContext, answer: Answer): Promise<Subject> {
  const dir = mkdtempSync(join(tmpdir(), 'muse-contract-'))
  const log = join(dir, 'calls.jsonl')
  // The stand-in may be writing its last line: only whole lines are read.
  const calls = (): { command: string; home?: string }[] => existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line)) : []
  t.after(() => {
    const left = calls().flatMap(({ home }) => home && existsSync(home) ? [home] : [])
    for (const home of left) rmSync(home, { recursive: true, force: true })
    rmSync(dir, { recursive: true, force: true })
    assert.deepEqual(left, [], 'no private home is left, also of a Host that was killed')
  })
  const command = join(dir, 'muse-cli')
  // muse-cli is a Python script. It hands its arguments to the stand-in on the command line and, after an empty command
  // line of its own, as JSON on stdin.
  symlinkSync(fakeMuse, join(dir, 'stand-in'))
  if (answer !== 'absent') writeFileSync(command, [
    '#!/usr/bin/env python3',
    'import json, os, sys, tempfile',
    'given = tempfile.TemporaryFile()',
    "given.write(json.dumps(['', *sys.argv[1:]]).encode())",
    'given.seek(0)',
    'os.dup2(given.fileno(), 0)',
    `os.execv(${JSON.stringify(process.execPath)}, ['node', ${JSON.stringify(join(dir, 'stand-in'))}, *sys.argv[1:]])`,
  ].join('\n'), { mode: 0o755 })
  writeFileSync(join(dir, 'behave.json'), JSON.stringify({ mode: museModes[answer] }))
  const account = { ref: 'muse-website/1', cookiesRef: 'COOKIES', command, settleSeconds: 0 }
  const credential = 'hatch_sess=contract-muse-session-0123456789'
  const [worker] = museWorkers({ accounts: [account] }, { credentials: { async resolve() { return { value: credential } } } })
  const asked = request()
  return {
    worker: worker!,
    request: asked,
    // The directory is on the command line of the script and of the stand-in it becomes.
    command: dir,
    answering: async () => { while (!calls().some(call => call.command === 'send') && !t.signal.aborted) await delay(20) },
    host: [join(import.meta.dirname, 'support', 'earlier-host.ts'), JSON.stringify({ account, credential, request: asked })],
  }
}

const rows: Record<string, (t: TestContext, answer: Answer) => Promise<Subject>> = {
  ...Object.fromEntries(Object.entries(websites).map(([row, site]) => [row, (t: TestContext, answer: Answer) => website(t, site, answer)])),
  'muse-website': muse,
}

for (const [row, make] of Object.entries(rows)) workerContract(row, { produces: ['text'], make })

for (const [row, site] of [...Object.entries(websites), ['muse-website', { workers: museWorkers, account: { ref: 'muse-website/1', cookiesRef: 'COOKIES', command: '/nonexistent' }, credential: 'hatch_sess=contract-muse-session-0123456789' }]] as [string, Pick<Website, 'workers' | 'account' | 'credential'>][]) {
  test(`${row}: mounting the row registers a Worker for each Account, and unmounting it removes them`, async () => {
    const { apply } = await import(`@system/website/${row.replace('-website', '')}`) as { apply(ctx: Context, config: unknown): void }
    const ctx = new Context()
    const registered: string[] = []
    try {
      ctx.provide('credentials', { async resolve() { return undefined } })
      ctx.provide('work', { registerWorker(worker: Worker) {
        registered.push(worker.ref)
        return () => { registered.splice(registered.indexOf(worker.ref), 1) }
      } })
      apply(ctx, { accounts: [site.account, { ...site.account, ref: `${row}/2` }] })
      assert.deepEqual(registered, [`${row}/1`, `${row}/2`])
    } finally { await ctx.fiber.dispose() }
    assert.deepEqual(registered, [])
  })

  test(`${row}: a stored credential with a character that no header can hold is signed-out, without a request or the value`, async () => {
    for (const [odd, unavailable] of [['…', 'signed-out'], ['\n', 'signed-out'], ['\0', 'signed-out'], ['\x7f', 'signed-out'], ['é\t', 'overloaded']] as const) {
      let requests = 0
      const credential = site.credential.replace('contract', `contract${odd}`)
      assert.notEqual(credential, site.credential)
      const [worker] = site.workers({ accounts: [site.account] }, {
        credentials: { async resolve() { return { value: credential } } },
        fetch: async (input, init) => { requests++; new Request(input, init); throw new TypeError('fetch failed') },
      })
      const result = await worker!.run(request())
      assert.equal(result.unavailable, unavailable, result.reason)
      if (unavailable !== 'signed-out') continue
      assert.deepEqual([result.status, requests], ['failed', 0])
      assert.match(result.reason!, /credential holds a character that no request can carry; a person must sign in again/)
      assert.ok(!JSON.stringify(result).includes('0123456789'), 'no part of the value')
      if (worker!.account?.ask) assert.deepEqual([await worker!.account.ask(new AbortController().signal), requests], [{ signedOut: true }, 0])
    }
  })
}

for (const [row, site] of Object.entries(websites)) test(`${row}: a step that asks for a report fails with a short text without a quotation or an address, and takes a short report`, async t => {
  for (const [text, answers] of [
    ['I will search for the release notes first.', false],
    ['The limit:\n> at most 20 events', true],
    ['Read https://example.org/limits: the limit is 20.', true],
  ] as const) {
    const { worker, request } = await website(t, site, 'succeeds', text)
    const result = await worker.run({ ...request, stepInstructions: 'Give each quotation with its Source: address.' })
    assert.equal(result.status, answers ? 'succeeded' : 'failed', text)
    if (answers) { assert.equal(result.text, text); continue }
    assert.equal(result.unavailable, 'overloaded')
    assert.equal(result.reason, `the website gave no report, only: "${text}"; the request was not repeated`)
    assert.equal((await worker.run(request)).text, text, 'a step that asks for no report takes it')
  }
})

/** Moves the clock of the installed undici, which its two silence limits run on; undici exports it for tests. */
const undiciClock: { tick(ms: number): void } = createRequire(import.meta.url)('undici/lib/util/timers.js')

for (const [row, site] of Object.entries(websites)) for (const silent of ['before its headers', 'within its body'] as const) {
  test(`${row}: a website silent for longer than five minutes ${silent} is waited for`, { timeout: 300_000 }, async t => {
    let answer!: () => void
    const server = createServer((req, res) => {
      req.resume().on('end', () => {
        if (req.url !== site.turn && req.url !== '/control') return site.before(req.url!, res)
        // The whole answer is made now and held back; only its headers may go out.
        const { write, end } = res
        const held: Buffer[] = []
        res.write = (chunk: any) => { held.push(Buffer.from(chunk)); return true }
        res.end = (chunk?: any) => { if (chunk) held.push(Buffer.from(chunk)); return res }
        site.succeeds(res)
        if (silent === 'within its body') res.flushHeaders()
        if (req.url === '/control') return controlled()
        answer = () => { Object.assign(res, { write, end }); res.end(Buffer.concat(held)) }
        asked()
      })
    })
    let asked!: () => void
    const turned = new Promise<void>(resolve => { asked = resolve })
    let controlled!: () => void
    const controlAsked = new Promise<void>(resolve => { controlled = resolve })
    let headers!: () => void
    const begun = new Promise<void>(resolve => { headers = resolve })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) }))
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const local = `http://127.0.0.1:${address.port}`
    const [worker] = site.workers({ accounts: [site.account] }, {
      credentials: { async resolve() { return { value: site.credential } } },
      fetch: async (input, init) => {
        const { pathname } = new URL(String(input))
        const response = await fetch(`${local}${pathname}`, init)
        if (pathname === site.turn) headers()
        return response
      },
    })
    const running = worker!.run(request())
    // An Agent with undici's own limits proves that the clock moved far enough to end a silent request.
    const stock = new Agent()
    t.after(() => stock.destroy())
    const sent = fetch(`${local}/control`, { dispatcher: stock } as unknown as RequestInit)
    const control = silent === 'within its body' ? sent.then(response => response.text()) : sent
    const refused = assert.rejects(control, (error: any) => /^UND_ERR_(HEADERS|BODY)_TIMEOUT$/.test(error.cause?.code))
    await Promise.all([turned, controlAsked])
    if (silent === 'within its body') await Promise.all([begun, sent])
    // The first tick starts the limits that are waiting for one.
    undiciClock.tick(1_000)
    undiciClock.tick(310_000)
    await refused
    answer()
    const result = await running
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, 'A proposal.')
  })
}

coversProfile('@system/website', Object.keys(rows), ['@system/runtime', '@system/website'])
