/**
 * OpenAI-compatible Worker, against a localhost stand-in of a gateway such as OmniRoute. What every row of
 * the package shares is proven in gemini.test.ts and chatgpt.test.ts; this file proves the streamed chat
 * request, the Account's endpoint, provider and connection, the error classes and the single send.
 */
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { openaiCompatibleWorkers } from '../src/providers/openai-compatible/index.ts'

const KEY = 'sk-gateway-key-0123456789abcdef'
const request = (over: Partial<WorkerRequest> = {}): WorkerRequest => ({
  work: 'w-1', attempt: 'w-1/idea-a/1', step: 'idea-a', produces: 'text', instructions: 'Name one idea.', signal: new AbortController().signal, ...over,
})
const chunk = (body: object) => `data: ${JSON.stringify(body)}\n\n`
const answer = (res: ServerResponse, done = true) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.write(chunk({ model: 'kimi-web/k28-instant', choices: [{ index: 0, delta: { role: 'assistant', content: 'One idea' } }] }))
  res.write(': keep-alive\n\n')
  res.write(chunk({ model: 'kimi-web/k28-instant', choices: [{ index: 0, delta: { content: `, without ${KEY}.` } }] }))
  if (!done) return res.end()
  res.write(chunk({ model: 'kimi-web/k28-instant', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }))
  res.end('data: [DONE]\n\n')
}

interface Seen { path: string; headers: IncomingMessage['headers']; body: any }
async function setup(t: TestContext, reply: (res: ServerResponse) => void = answer, account: Record<string, unknown> = {}) {
  const seen: Seen[] = []
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part as Buffer)
    seen.push({ path: req.url!, headers: req.headers, body: JSON.parse(Buffer.concat(parts).toString() || 'null') })
    if (req.headers.authorization !== `Bearer ${KEY}`) return res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":{"message":"invalid key"}}')
    reply(res)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) }))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const [worker] = openaiCompatibleWorkers({ accounts: [{
    ref: 'openai-compatible/1', tokenRef: 'OMNIROUTE_KEY_1', endpoint: `http://127.0.0.1:${address.port}/v1`,
    provider: 'kimi-website', connection: 'conn-7', models: { standard: 'kimi-web/k28-instant' }, ...account,
  }] }, { credentials: { async resolve(ref) { assert.equal(ref, 'OMNIROUTE_KEY_1'); return { value: KEY } } } })
  return { worker: worker!, seen }
}

test('a turn is one streamed chat request to the Account endpoint, pinned to its connection, with logging, caching and memory refused', async t => {
  const { worker, seen } = await setup(t)
  assert.equal(worker.provider, 'kimi-website', 'the Worker declares the provider its Account names')
  const result = await worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'One idea, without [redacted].')
  assert.equal(result.model, 'kimi-web/k28-instant')
  assert.match(result.log!, /reported model: kimi-web\/k28-instant/)
  assert.equal(seen.length, 1)
  const [sent] = seen
  assert.equal(sent!.path, '/v1/chat/completions')
  assert.equal(sent!.body.model, 'kimi-web/k28-instant')
  assert.equal(sent!.body.stream, true)
  assert.equal(sent!.body.messages.length, 1)
  assert.equal(sent!.body.messages[0].role, 'user')
  assert.match(sent!.body.messages[0].content, /Name one idea\./)
  assert.equal(sent!.headers['x-omniroute-connection'], 'conn-7')
  for (const header of ['x-omniroute-no-log', 'x-omniroute-no-cache', 'x-omniroute-no-memory']) assert.equal(sent!.headers[header], 'true', header)
})

test('a stream cut before it finished, a refused key, a reported quota and a server fault each end the Attempt after one send, a fault as overloaded', async t => {
  const cases: [string, (res: ServerResponse) => void, Record<string, unknown>, Partial<{ reason: RegExp; unavailable: string }>][] = [
    ['cut', res => answer(res, false), {}, { reason: /ended before the answer finished; the request was not repeated/ }],
    ['key', res => res.writeHead(401).end(), {}, { unavailable: 'signed-out' }],
    ['quota', res => res.writeHead(429, { 'Content-Type': 'application/json' }).end('{"error":{"code":"insufficient_quota","message":"quota"}}'), {}, { unavailable: 'quota' }],
    ['rate', res => res.writeHead(429, { 'Content-Type': 'application/json' }).end('{"error":{"code":"rate_limit_exceeded"}}'), {}, { reason: /HTTP 429/ }],
    ['fault', res => res.writeHead(502).end('upstream'), {}, { reason: /HTTP 502/, unavailable: 'overloaded' }],
  ]
  for (const [name, reply, account, expected] of cases) {
    const { worker, seen } = await setup(t, reply, account)
    const result = await worker.run(request())
    assert.equal(result.status, 'failed', name)
    assert.equal(seen.length, 1, `${name}: sent once`)
    assert.equal(result.unavailable, expected.unavailable, name)
    if (expected.reason) assert.match(result.reason!, expected.reason, name)
  }
})

test('cancelling the Attempt stops the stream it is reading', { timeout: 10_000 }, async t => {
  let opened = () => {}
  const open = new Promise<void>(resolve => { opened = resolve })
  const { worker } = await setup(t, res => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(chunk({ choices: [{ delta: { content: 'Half' } }] })); opened() })
  const controller = new AbortController()
  const running = worker.run(request({ signal: controller.signal }))
  await open
  controller.abort()
  const result = await running
  assert.equal(result.status, 'cancelled')
})

test('an Account names its provider and an endpoint that is https, or http on this machine only', () => {
  const base = { ref: 'openai-compatible/1', tokenRef: 'OMNIROUTE_KEY_1', provider: 'deepseek-website', models: { standard: 'deepseek-web/chat' } }
  const credentials = { async resolve() { return undefined } }
  assert.equal(openaiCompatibleWorkers({ accounts: [{ ...base, endpoint: 'https://api.example.org/v1' }] }, { credentials }).length, 1)
  assert.equal(openaiCompatibleWorkers({ accounts: [{ ...base, endpoint: 'http://localhost:20128/v1' }] }, { credentials }).length, 1)
  assert.throws(() => openaiCompatibleWorkers({ accounts: [{ ...base, endpoint: 'http://gateway.lan:20128/v1' }] }, { credentials }), /https, or http on this machine/)
  const { provider: _, ...unnamed } = base
  assert.throws(() => openaiCompatibleWorkers({ accounts: [{ ...unnamed, endpoint: 'https://api.example.org/v1' }] }, { credentials }), /provider/)
})
