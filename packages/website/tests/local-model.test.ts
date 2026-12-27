/**
 * The local-model Worker, against a localhost stand-in of a server such as llama-server. What every website row shares is
 * proven in gemini.test.ts, and the wiring of each row in contract.test.ts; this file proves the streamed chat request,
 * the config, the error classes and the single send.
 */
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { localModelWorkers } from '../src/providers/local-model/index.ts'

const KEY = 'local-server-key-0123456789abcdef'
const MODEL = 'Some Model/Q4_K_M.gguf'
const account = { ref: 'local-model/1', tokenRef: 'LOCAL_MODEL_KEY_1', endpoint: 'http://127.0.0.1:8080/v1', models: { standard: MODEL } }
const request: WorkerRequest = { work: 'w-1', attempt: 'w-1/sort/1', step: 'sort', produces: 'text', instructions: 'Sort the results.', signal: new AbortController().signal }

const event = (body: unknown) => `data: ${JSON.stringify(body)}\n\n`
const delta = (delta: object, finish_reason: string | null = null) => event({ model: 'served-model', choices: [{ index: 0, delta, finish_reason }] })
const DONE = 'data: [DONE]\n\n'
const thought = delta({ role: 'assistant', content: null }) + delta({ reasoning_content: 'Thinking aloud.' })
const streamed = (...parts: (string | Buffer)[]) => (res: ServerResponse) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  // The pause keeps two parts two chunks.
  const next = () => { const part = parts.shift(); if (part === undefined) return res.end(); res.write(part); setTimeout(next, 20) }
  next()
}
const refused = (status: number, error: object) => (res: ServerResponse) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error }))

async function setup(t: TestContext, reply: (res: ServerResponse) => unknown, base = '/v1') {
  const seen: { method: string; path: string; headers: IncomingMessage['headers']; body: any }[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req.setEncoding('utf8')) body += part
    seen.push({ method: req.method!, path: req.url!, headers: req.headers, body: JSON.parse(body || 'null') })
    reply(res)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const close = () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()) })
  t.after(close)
  const { port } = server.address() as { port: number }
  const [worker] = localModelWorkers({ accounts: [{ ...account, endpoint: `http://127.0.0.1:${port}${base}` }] }, { credentials: {
    async resolve(ref) { assert.equal(ref, 'LOCAL_MODEL_KEY_1'); return { value: KEY } },
  } })
  return { worker: worker!, seen, close }
}

test('a turn is one streamed chat request with the key and the exact model name, and its text is the content without the thinking', async t => {
  const answer = Buffer.from(`${thought}: keep-alive\n\n${delta({ content: 'T/F1 đã' })}${delta({ content: ` biết, not ${KEY}.` })}${delta({}, 'stop')}${event({ choices: [], usage: { total_tokens: 9 } })}${DONE}`)
  // Cut inside a letter of two bytes and inside a line.
  const at = answer.indexOf('đ') + 1
  const { worker, seen } = await setup(t, res => {
    // Longer than Node's own `fetch` takes: the request has the limits that every row's has.
    res.setHeader('X-Long', 'x'.repeat(20_000))
    streamed(answer.subarray(0, at), answer.subarray(at))(res)
  })
  const result = await worker.run(request)
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'T/F1 đã biết, not [redacted].')
  assert.equal(result.model, 'served-model')
  assert.ok(result.log!.includes('Thinking aloud.'), 'the log keeps the stream')
  assert.ok(!JSON.stringify(result).includes(KEY), 'the key is in no recorded field')
  assert.equal(seen.length, 1)
  const { method, path, headers, body } = seen[0]!
  assert.deepEqual([method, path, headers.authorization], ['POST', '/v1/chat/completions', `Bearer ${KEY}`])
  const [{ content }] = body.messages
  assert.match(content, /Sort the results\./)
  assert.deepEqual(body, { model: MODEL, stream: true, messages: [{ role: 'user', content }] })
  await t.test('an endpoint that ends in a slash, and one without a path', async t => {
    for (const [base, path] of [['/v1/', '/v1/chat/completions'], ['', '/chat/completions']] as const) {
      const { worker, seen } = await setup(t, streamed(delta({ content: 'Known.' }, 'stop')), base)
      assert.equal((await worker.run(request)).text, 'Known.')
      assert.equal(seen[0]!.path, path)
    }
  })
})

test('a turn that fails ends the Attempt after one send, with what it says of the Account', async t => {
  const half = delta({ content: 'Half' })
  const cases: [string, (res: ServerResponse) => unknown, RegExp, string | undefined][] = [
    ['cut', streamed(half), /ended before the answer was finished; the request was not repeated/, 'overloaded'],
    ['ended without a finish', streamed(half, DONE), /ended before the answer was finished/, 'overloaded'],
    ['cut at the limit', streamed(half, delta({}, 'length'), DONE), /finish_reason length/, 'overloaded'],
    ['only thinking', streamed(thought, delta({}, 'stop'), DONE), /without text/, 'overloaded'],
    ['a damaged event', streamed(half, 'data: {"choices":[{"del\n\n', delta({}, 'stop'), DONE), /no JSON/, 'overloaded'],
    ['an error in the stream', streamed(half, event({ error: { code: 500, message: 'slot failed', type: 'server_error' } })), /reported an error on the turn: server_error/, 'overloaded'],
    ['too long, in the stream', streamed(event({ error: { code: 400, type: 'exceed_context_size_error' } })), /too long/, 'too-long'],
    ['key refused', refused(401, { code: 401, message: 'Invalid API Key', type: 'authentication_error' }), /signed out/, 'signed-out'],
    ['loading', refused(503, { code: 503, message: 'Loading model', type: 'unavailable_error' }), /HTTP 503/, 'overloaded'],
    ['too long', refused(400, { code: 400, message: 'the request exceeds the available context size', type: 'exceed_context_size_error', n_ctx: 4096 }), /too long/, 'too-long'],
    ['another 400', refused(400, { code: 400, message: 'no such field', type: 'invalid_request_error' }), /HTTP 400/, undefined],
    ['a 400 that is no JSON', res => res.writeHead(400).end('null'), /HTTP 400/, undefined],
    // To its own path: a 307 that is followed sends the text and the key again.
    ['redirect', res => res.writeHead(307, { Location: '/v1/chat/completions' }).end(), /redirect \(HTTP 307\).*`endpoint`/, undefined],
    ['not found', refused(404, { code: 404, message: 'File Not Found', type: 'not_found_error' }), /HTTP 404.*`endpoint`.*`models`/, undefined],
    ['busy', refused(429, { code: 429, message: 'too many requests' }), /busy \(HTTP 429\); the request was not repeated/, 'overloaded'],
  ]
  for (const [name, reply, reason, unavailable] of cases) await t.test(name, async t => {
    const { worker, seen } = await setup(t, reply)
    const result = await worker.run(request)
    assert.deepEqual([result.status, result.unavailable, seen.length], ['failed', unavailable, 1], result.reason)
    assert.match(result.reason!, reason)
    assert.doesNotMatch(result.reason!, new RegExp(`127\\.0\\.0\\.1|/v1|${KEY}`), 'neither the address nor the key')
    if (name === 'another 400') assert.match(result.log!, /no such field/, 'the log keeps what the server said')
  })
  await t.test('connection refused', async t => {
    const { worker, close } = await setup(t, () => {})
    await close()
    const result = await worker.run(request)
    assert.deepEqual([result.status, result.unavailable], ['failed', 'overloaded'])
    assert.match(result.reason!, /ECONNREFUSED/)
  })
})

test('the row takes an endpoint on loopback only and an Account with a model for the standard tier, and names the field', () => {
  const make = (more: object) => localModelWorkers({ accounts: [{ ...account, ...more }] }, { credentials: { async resolve() { return undefined } } })
  assert.deepEqual(make({ models: { economy: 'small', standard: MODEL } })[0]!.capabilities, ['findings.sort', 'tier.economy', 'tier.standard'])
  for (const endpoint of ['http://localhost:8080/v1', 'http://[::1]:8080/v1', 'http://127.0.0.1']) assert.equal(make({ endpoint }).length, 1, endpoint)
  for (const endpoint of [
    'https://127.0.0.1:8080/v1', 'http://192.0.2.7:8080/v1', 'http://0.0.0.0:8080/v1', 'http://localhost.example.org/v1', 'http://127.0.0.1@example.org/v1',
    'http://user@127.0.0.1:8080/v1', 'http://:word@127.0.0.1:8080/v1', 'http://127.0.0.1:8080/v1?key=1', 'http://127.0.0.1:8080/v1#a', '127.0.0.1:8080', 'no URL', '', undefined,
  ]) assert.throws(() => make({ endpoint }), /accounts\[0\]\.endpoint/, String(endpoint))
  for (const models of [undefined, {}, { economy: 'small' }, { standard: '' }, { standard: ' ' }]) assert.throws(() => make({ models }), /accounts\[0\]\.models/, JSON.stringify(models))
})
