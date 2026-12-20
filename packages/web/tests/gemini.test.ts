/**
 * Website fixtures derived from AGX (MIT), commit 51f8b9a823f64e67af7345398c587b745d1f6dc0.
 * Source: src/agx_cli.py lines 327–433, 1631–1661, 3614–3744, 4043–4175, 4421–4536.
 * License: ../LICENSE.agx. No upstream program is installed or executed.
 */
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import type { WorkerPort, WorkerRequest } from '@system/work'
import { GraphQLStream, sessionFromPage, payload, extension, errorCode, unavailableForCode, isXsrf400, emptyAnswer, summarize } from '../src/protocol.ts'
import { apply, geminiWorkers, type GeminiConfig } from '../src/gemini.ts'

const accounts = [{ ref: 'gemini-web/1', cookiesRef: 'GEMINI_WEB_COOKIES_1' }]
const credentials = { async resolve() { return undefined } }
const COOKIE = '__Secure-1PSID=test-login; __Secure-3PSID=test-3p; __Secure-1PSIDTS=test-ts; __Secure-1PSIDCC=test-cc; SAPISID=test-signing; __Secure-1PAPISID=test-1pa; __Secure-3PAPISID=test-3pa'
const SIGNATURE = '2//testWebsiteSignature01234567890+M='
const PREFIX = '/_/BardChatUi'
const request = (over: Partial<WorkerRequest> = {}): WorkerRequest => ({
  work: 'w-1', attempt: 'w-1/idea/1', step: 'idea', produces: 'text',
  instructions: 'Suggest a small improvement.', stepInstructions: 'Give one idea.',
  memory: 'Keep the scope small.', inputs: [{ step: 'earlier', text: 'An earlier idea.' }],
  evidence: 'Pinned evidence.', signal: new AbortController().signal, ...over,
})
const frame = (phase: string, text: string, reported: string | false = 'MODE_CATEGORY_THINKING') => ({ data: { generate: {
  phase, turn: { currentTurnIdentifiers: { conversationId: 'c_standin' }, response: {
    selectedResponseId: 'chosen', modelResponses: [
      { responseId: 'other', markdownResponse: 'Do not select this answer.' },
      { responseId: 'chosen', markdownResponse: text, ...(reported ? { resolvedModeCategory: reported } : {}) },
    ],
  } },
} } })

interface Seen { headers: IncomingMessage['headers']; body: any }
async function setup(t: TestContext, answer?: (res: ServerResponse, seen: Seen, n: number) => void, cookie: string | null = COOKIE, config: GeminiConfig = {}, fetchError?: Error) {
  const sent: Seen[] = []
  const visits: string[] = []
  let tokens = 0
  const server = createServer(async (req, res) => {
    visits.push(`${req.method} ${req.url}`)
    res.setHeader('X-Large-Website-Header', 'h'.repeat(20 * 1024))
    if (req.method === 'GET' && req.url === '/agent') {
      res.setHeader('Content-Type', 'text/html')
      res.end(`<html><script>window.WIZ_global_data = ${JSON.stringify({ cfb2h: 'website-build', eptZe: PREFIX, TuX5cc: 'en-US' })}; var q={"graphqlSubscriptionChatTransportSubscription":"${SIGNATURE}"};</script></html>`)
    } else if (req.method === 'GET' && req.url === `${PREFIX}/graphql/xsrfToken`) {
      res.setHeader('Content-Type', 'text/plain')
      res.end(`token-${++tokens}`)
    } else if (req.method === 'POST' && req.url === `${PREFIX}/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription`) {
      let body = ''
      for await (const chunk of req) body += chunk
      let parsed: any
      try { parsed = JSON.parse(body) } catch { res.writeHead(400).end(); return }
      const seen = { headers: req.headers, body: parsed }
      sent.push(seen)
      // Refuse a payload the website would not accept, rather than a permissive echo.
      const turn = parsed.variables?.input
      if (req.headers.cookie !== COOKIE || parsed.querySignature !== SIGNATURE ||
          turn?.request?.clientTurnId !== turn?.clientTurnId || !turn?.request?.query?.text ||
          turn?.request?.enableTokenStreaming !== true || req.headers['x-framework-xsrf-token'] !== `token-${tokens}`) {
        res.writeHead(400).end('invalid request'); return
      }
      res.setHeader('Content-Type', 'application/json')
      if (answer) answer(res, seen, sent.length)
      else {
        res.write(")]}'\n[" + JSON.stringify(frame('RUNNING', 'A small')) + ',')
        setImmediate(() => res.end(JSON.stringify(frame('COMPLETED', 'A small improvement.')) + ']'))
      }
    } else res.writeHead(404).end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise<void>((resolve, reject) => {
    server.closeAllConnections()
    server.close(error => error ? reject(error) : resolve())
  }))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const localFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://gemini.google.com', 'no request can reach an external network')
    const response = await fetch(`http://127.0.0.1:${address.port}${url.pathname}${url.search}`, init)
    if (fetchError && init?.method === 'POST') {
      await response.body?.cancel()
      throw fetchError
    }
    return response
  }
  const [worker] = geminiWorkers({ accounts, ...config }, { fetch: localFetch, credentials: {
    async resolve(ref) {
      assert.equal(ref, 'GEMINI_WEB_COOKIES_1')
      return cookie === null ? undefined : { value: cookie }
    },
  } })
  return { worker: worker!, sent, visits, tokens: () => tokens }
}

test('the row is off without Accounts, registers each Account, and refuses invalid config by field name', async () => {
  assert.deepEqual(geminiWorkers({}, { credentials }), [])
  assert.deepEqual(geminiWorkers(undefined, { credentials }), [])
  const workers = geminiWorkers({ accounts }, { credentials })
  assert.deepEqual(workers.map(w => [w.ref, w.runtime, w.capabilities]), [
    ['gemini-web/1', 'gemini-web', ['brainstorm.idea', 'brainstorm.synthesis', 'tier.standard']],
  ])
  assert.equal(workers[0]!.quota, undefined)
  for (const [config, field] of [
    [{ typo: 1 }, 'typo'],
    [{ accounts: [{ ...accounts[0], typo: 1 }] }, 'typo'],
    [{ accounts: [{ ...accounts[0], ref: 'gemini/1' }] }, 'ref'],
    [{ accounts: [{ ...accounts[0], cookiesRef: 'not a ref' }] }, 'cookiesRef'],
    [{ accounts: [{ ...accounts[0], models: { standard: 'deep-research' } }] }, 'standard'],
    [{ timeoutMinutes: 0 }, 'timeoutMinutes'],
    [{ accounts: [...accounts, ...accounts] }, 'twice'],
  ] as const) assert.throws(() => geminiWorkers(config, { credentials }), new RegExp(field))
  const ctx = new Context()
  const registered: WorkerPort[] = []
  try {
    ctx.provide('credentials', credentials)
    ctx.provide('work', { registerWorker(worker: WorkerPort) {
      registered.push(worker)
      return () => { registered.splice(registered.indexOf(worker), 1) }
    } })
    apply(ctx, {})
    assert.equal(registered.length, 0)
    apply(ctx, { accounts: [...accounts, { ref: 'gemini-web/2', cookiesRef: 'GEMINI_WEB_COOKIES_2', capabilities: ['custom'], models: { economy: 'fast', frontier: 'ultra' } }] })
    assert.deepEqual(registered.map(w => w.ref), ['gemini-web/1', 'gemini-web/2'])
    assert.deepEqual(registered[1]!.capabilities, ['custom', 'tier.economy', 'tier.frontier'])
    assert.equal(registered[1]!.login, 'GEMINI_WEB_COOKIES_2')
  } finally { await ctx.fiber.dispose() }
  assert.deepEqual(registered, [], 'unmounting the row removes its Workers')
})

test('cancellation stops the request, the timeout bounds it, and an Account never sends concurrent turns', { timeout: 10_000 }, async t => {
  for (const kind of ['cancel', 'timeout', 'concurrent'] as const) await t.test(kind, async t => {
    const controller = new AbortController()
    t.after(() => controller.abort())
    // A backstop makes a missing Worker timer an assertion failure, and releases the stand-in.
    const backstop = setTimeout(() => controller.abort(), 2_000)
    t.after(() => clearTimeout(backstop))
    let began!: () => void
    const started = new Promise<void>(resolve => { began = resolve })
    const { worker, sent } = await setup(t, res => {
      res.write('[' + JSON.stringify(frame('RUNNING', 'Still answering')) + ',')
      began()
      if (kind === 'cancel') controller.abort()
    }, COOKIE, kind === 'timeout' ? { timeoutMinutes: 0.01 } : {})
    if (kind === 'cancel') {
      const already = await worker.run(request({ signal: AbortSignal.abort() }))
      assert.equal(already.status, 'cancelled')
      assert.equal(sent.length, 0)
    }
    const running = worker.run(request({ signal: AbortSignal.any([controller.signal, t.signal]) }))
    await started
    if (kind === 'concurrent') {
      const other = await worker.run(request({ attempt: 'w-2/idea/1' }))
      assert.equal(other.status, 'failed')
      assert.match(other.reason!, /already running/)
      controller.abort()
    }
    const result = await running
    assert.equal(result.status, kind === 'timeout' ? 'failed' : 'cancelled')
    assert.match(result.reason!, kind === 'timeout' ? /timed out/ : /cancelled/)
    assert.equal(sent.length, 1)
  })
})

test('a text step reads headers over 16 KiB and returns the streamed answer, reported mode and conversation ID', { timeout: 10_000 }, async t => {
  const { worker, sent } = await setup(t)
  const step = request()
  const result = await worker.run(step)
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'A small improvement.')
  assert.equal(result.model, 'MODE_CATEGORY_THINKING')
  assert.match(result.summary!, /c_standin/)
  assert.match(result.log!, /c_standin/)
  assert.match(result.log!, /requested.*auto/)
  assert.equal(result.usage, undefined)
  assert.equal(sent.length, 1)
  let previous = -1
  for (const part of ['Step: idea', step.stepInstructions!, step.memory!, 'Instructions:', step.instructions, 'Text of step earlier:', 'An earlier idea.', 'Evidence:', step.evidence!]) {
    const at = result.prompt!.indexOf(part)
    assert.ok(at > previous, `prompt order: ${part}`)
    previous = at
  }
  assert.ok(result.prompt!.endsWith('Answer with the text itself, in Markdown. Do not wrap it in JSON or in a code block.'))
  assert.doesNotMatch(result.prompt!, /working directory|structured result|Run each command/)
  assert.equal(sent[0]!.body.variables.input.request.query.text, result.prompt)
  assert.deepEqual(sent[0]!.body.variables.input.request.identifiers, {})
  assert.equal(await worker.settle!('previous-attempt'), true)
})

test('a requested mode must match the reported category, while auto accepts any category', { timeout: 10_000 }, async t => {
  for (const [mode, reported, succeeds] of [
    ['thinking', 'MODE_CATEGORY_FLASH_LITE', false],
    ['thinking', false, false],
    ['thinking', 'MODE_CATEGORY_THINKING', true],
    ['auto', 'MODE_CATEGORY_FAST', true],
  ] as const) await t.test(`${mode}: ${reported}`, async t => {
    const { worker, sent } = await setup(t, res => res.end(JSON.stringify([frame('COMPLETED', 'The answer.', reported)])), COOKIE,
      { accounts: [{ ...accounts[0]!, models: { standard: mode } }] })
    const result = await worker.run(request())
    assert.equal(result.status, succeeds ? 'succeeded' : 'failed')
    assert.equal(result.model, reported || mode)
    assert.equal(result.text, succeeds ? 'The answer.' : undefined)
    assert.match(result.log!, new RegExp(`requested mode: ${mode}`))
    if (!succeeds) {
      assert.match(result.reason!, /thinking/)
      assert.ok(result.reason!.includes(reported || 'unknown'))
    }
    assert.equal(sent.length, 1)
  })
})

test('a website Worker refuses change steps and repository bases without sending', { timeout: 10_000 }, async t => {
  const { worker, sent, visits } = await setup(t)
  for (const over of [
    { produces: undefined }, { produces: 'change' as const },
    { base: { repository: '/never-open-this', commit: '0123456789abcdef', tree: '0123456789abcdef' } },
  ]) {
    const result = await worker.run(request(over))
    assert.equal(result.status, 'failed')
    assert.match(result.reason!, /website Worker writes text only/)
  }
  assert.equal(sent.length, 0)
  assert.deepEqual(visits, [])
})

test('sign-out, challenges and usage limits make the Account unavailable without another send', { timeout: 10_000 }, async t => {
  for (const cookie of [null, '']) await t.test(`missing credential ${cookie === null ? 'absent' : 'empty'}`, async t => {
    const { worker, visits } = await setup(t, undefined, cookie)
    const result = await worker.run(request())
    assert.equal(result.unavailable, 'signed-out')
    assert.equal(result.status, 'failed')
    assert.deepEqual(visits, [])
  })
  for (const [label, status, body, unavailable] of [
    ['401', 401, 'not signed in', 'signed-out'],
    ['403', 403, 'forbidden', 'signed-out'],
    ['429', 429, 'limit', 'quota'],
    ['challenge', 200, '<html>A person must sign in</html>', 'signed-out'],
    ['UNAUTHENTICATED', 200, JSON.stringify([{ errors: [{ extensions: { code: 'UNAUTHENTICATED' } }] }]), 'signed-out'],
    ['RESOURCE_EXHAUSTED', 200, JSON.stringify([{ error: { status: 'RESOURCE_EXHAUSTED' } }]), 'quota'],
    ['bard limit', 200, JSON.stringify([{ data: { generate: { error: { details: [{ metadata: { bard_error_code: 1037 } }] } } } }]), 'quota'],
  ] as const) await t.test(label, async t => {
    const { worker, sent } = await setup(t, res => {
      if (label === 'challenge') res.setHeader('Content-Type', 'text/html')
      res.writeHead(status).end(body)
    })
    const result = await worker.run(request())
    assert.equal(result.unavailable, unavailable)
    assert.equal(result.status, 'failed')
    if (label === 'challenge') assert.match(result.reason!, /person.*sign in again/)
    assert.equal(sent.length, 1)
  })
})

test('a sent request is never repeated after a cut stream or 5xx; only XSRF 400 retries once', { timeout: 10_000 }, async t => {
  for (const kind of ['cut', '5xx', 'xsrf', 'xsrf-twice', 'other-400', 'stopped'] as const) await t.test(kind, async t => {
    const { worker, sent, tokens } = await setup(t, (res, _seen, n) => {
      if (kind === '5xx') res.writeHead(503).end('upstream failed after accepting the request')
      else if (kind === 'other-400') res.writeHead(400).end('invalid query')
      else if (kind === 'cut') res.end(")]}'\n[" + JSON.stringify(frame('RUNNING', 'Partial answer')) + ',{"data":')
      else if (kind === 'stopped') res.end(JSON.stringify([frame('STOPPED', 'Partial answer')]))
      else if (kind === 'xsrf-twice' || n === 1) res.writeHead(400).end(JSON.stringify({ error: { details: [{ '@type': 'type.googleapis.com/fava.request.XsrfData' }] } }))
      else res.end(JSON.stringify([frame('COMPLETED', 'After refresh', false)]))
    })
    const result = await worker.run(request())
    if (kind === 'xsrf') {
      assert.equal(result.status, 'succeeded', result.reason)
      assert.equal(result.text, 'After refresh')
      assert.equal(result.model, 'auto', 'fall back to the requested mode only when none is reported')
      assert.equal(tokens(), 2)
      assert.equal(sent[0]!.headers['x-framework-xsrf-token'], 'token-1')
      assert.equal(sent[1]!.headers['x-framework-xsrf-token'], 'token-2')
      assert.deepEqual(sent[0]!.body, sent[1]!.body, 'retry the rejected turn, not a new conversation')
    } else {
      assert.equal(result.status, 'failed')
      assert.ok(result.reason)
      if (kind === 'cut' || kind === 'stopped') assert.match(result.log!, /Partial answer/)
    }
    assert.equal(sent.length, kind.startsWith('xsrf') ? 2 : 1)
  })
})

test('cookies never enter returned text, reason, summary, log or prompt even when echoed by the website or Task', { timeout: 10_000 }, async t => {
  for (const kind of ['success', 'failure', 'cut', 'thrown'] as const) await t.test(kind, async t => {
    const { worker, sent } = await setup(t, res => {
      if (kind === 'failure') res.writeHead(500).end(`server echoed ${COOKIE}`)
      else {
        const event = frame(kind === 'cut' ? 'RUNNING' : 'COMPLETED', `Echo: ${COOKIE}; test-signing`)
        event.data.generate.turn.currentTurnIdentifiers.conversationId = `c_echo_${COOKIE}`
        if (kind === 'cut') res.end('[' + JSON.stringify(event) + ',{"data":')
        else res.end(JSON.stringify([event]))
      }
    }, COOKIE, {}, kind === 'thrown' ? new TypeError(`fetch failed: ${COOKIE}`, { cause: { code: 'UND_ERR_HEADERS_OVERFLOW' } }) : undefined)
    const result = await worker.run(request({ instructions: `Never expose ${COOKIE}` }))
    if (kind === 'thrown') assert.equal(result.reason, 'the website request failed: TypeError: fetch failed: [redacted] (UND_ERR_HEADERS_OVERFLOW); the request was not repeated')
    assert.equal(sent.length, 1)
    assert.equal(result.status, kind === 'success' ? 'succeeded' : 'failed')
    for (const secret of [COOKIE, ...COOKIE.split('; ').map(pair => pair.slice(pair.indexOf('=') + 1))]) {
      for (const field of ['text', 'reason', 'summary', 'log', 'prompt', 'model'] as const) assert.ok(!result[field]?.includes(secret), `${field} contains a cookie value`)
      assert.ok(!sent[0]!.body.variables.input.request.query.text.includes(secret), 'a credential must not enter the model prompt')
    }
  })
})

test('fixed AGX inputs preserve the query, extension bytes, synced signature and build label', () => {
  const synced = sessionFromPage(`<script>window.WIZ_global_data = {"cfb2h":"b","Im6cmf":"/_/custom","TuX5cc":"en"}; var q={"graphqlSubscriptionChatTransportSubscription":"${SIGNATURE}"}</script>`)
  assert.deepEqual(synced, { bl: 'b', signature: SIGNATURE, prefix: '/_/custom', locale: 'en', agent: true })
  assert.equal(Buffer.from(extension(synced, 'auto', 'UTC', 'id'), 'base64').toString('hex'), '08013a02656e4a08042116061013142678048001028a010269649201030a0162e20103555443')
  assert.deepEqual(payload('hello', 'auto', synced, 'turn-1'), {
    querySignature: SIGNATURE, variables: {
      input: { request: {
        query: { text: 'hello', isZeroStatePrompt: false }, enableTokenStreaming: true, disableQuiz: false,
        clientCapabilities: ['AST', 'MULTI_MODE_PICKER'], isAgentChat: true, clientTurnId: 'turn-1', identifiers: {},
        userSelectedFeatureMode: 'FEATURE_MODE_REMY', requestedModeCategory: 'MODE_CATEGORY_AUTO', requestedThinkingLevel: 'THINKING_LEVEL_EXTENDED',
      }, clientTurnId: 'turn-1' }, turnConnections: [], sidebarConnections: [], isAgentDirectMessage: false,
    },
  })
  const dynamic = payload('hello', 'fast-dynamic', synced, 'turn-2').variables.input.request
  assert.equal(dynamic.requestedModeCategory, 'MODE_CATEGORY_FAST_DYNAMIC_THINKING')
  assert.equal(dynamic.isAgentChat, false)
  assert.equal(dynamic.userSelectedFeatureMode, undefined)
  const fallback = sessionFromPage('<html lang="vi"><script>window.WIZ_global_data = {"TSDtV":"{\\"flags\\":{\\"45829880\\":false}}"};</script>')
  assert.equal(fallback.signature, '2//jkyLeqbh5nmFyM/1TSaWdaQv9jYNtCq858xN60Xi+M=')
  assert.equal(fallback.bl, 'boq_gemini-web-uiserver_20261120.16_p0')
  assert.equal(fallback.locale, 'vi')
  assert.equal(payload('hello', 'ultra', fallback, 'turn-3').variables.input.request.isAgentChat, false)
})

test('AGX decoding handles split XSSI, escaped strings, object streams, AST text and a shorter terminal snapshot', () => {
  const ast = { data: { generate: { phase: 'RUNNING', conversation: { id: 'c_ast' }, turn: { response: {
    selectedParsedResponse: { constrainedChildren: [
      { __typename: 'Ignored', id: 'not text', displayText: 'First \\"line" 🌱' },
      { contents: [{ text: { markdown: 'Second' } }], url: 'not text' },
    ] }, modelAttributionName: 'Website model',
  } } } } }
  const raw = ")]}'\n[" + JSON.stringify(ast) + ',' + JSON.stringify(frame('COMPLETED', 'Short')) + ']'
  const parser = new GraphQLStream()
  const answer = emptyAnswer()
  const emitted: Record<string, any>[] = []
  for (const char of raw) emitted.push(...parser.push(char))
  assert.equal(emitted.length, 2)
  summarize(emitted.slice(0, 1), answer)
  assert.equal(answer.text, 'First \\"line" 🌱\nSecond')
  assert.equal(answer.conversationId, 'c_ast')
  assert.equal(answer.model, 'Website model')
  summarize(emitted.slice(1), answer)
  assert.equal(answer.text, 'Short')
  assert.equal(answer.phase, 'COMPLETED')
  assert.deepEqual(new GraphQLStream().push('{"a":1},\n{"a":2}'), [{ a: 1 }, { a: 2 }])
  const boilerplate = "I'm having a hard time fulfilling your request. Can I help you with something else instead?"
  const thinking = emptyAnswer()
  summarize([frame('RUNNING', boilerplate)], thinking)
  assert.equal(thinking.text, '', 'AGX suppresses interim canned error text')
  summarize([frame('COMPLETED', `${boilerplate} The real answer.`)], thinking)
  assert.equal(thinking.text, 'The real answer.')
  const textResponse = emptyAnswer()
  summarize([{ data: { generate: { phase: 'COMPLETED', turn: { modelResponses: [{ textResponse: { text: 'Plain text' } }] } } } }], textResponse)
  assert.equal(textResponse.text, 'Plain text')
})

test('AGX error codes retain nested Bard metadata and only explicit XSRF 400 is safe to retry', () => {
  assert.equal(errorCode({ extensions: { status: { code: 8, details: [{ metadata: { bard_error_code: 1037 } }] } } }), '1037')
  assert.equal(errorCode({ code: 1061.0, details: [{ code: 8 }] }), '1061')
  assert.equal(errorCode({ extensions: { status: { status: 'UNAUTHENTICATED' } } }), 'UNAUTHENTICATED')
  assert.equal(errorCode({ details: [{ code: 1030 }] }), '1030')
  for (const code of ['1061', '7', '16', '401', '403', 'UNAUTHENTICATED', 'PERMISSION_DENIED']) assert.equal(unavailableForCode(code), 'signed-out', code)
  for (const code of ['429', '8', '1030', '1037', '1087', 'RESOURCE_EXHAUSTED']) assert.equal(unavailableForCode(code), 'quota', code)
  assert.equal(unavailableForCode('500'), undefined)
  assert.equal(errorCode({ message: 'not a code' }), 'UNKNOWN')
  assert.equal(isXsrf400(400, 'XsrfException: expired'), true)
  assert.equal(isXsrf400(400, ")]}'\n" + JSON.stringify([{ error: { details: [{ '@type': 'type.googleapis.com/fava.request.XsrfData' }] } }])), true)
  assert.equal(isXsrf400(500, 'XSRF token'), false)
  assert.equal(isXsrf400(400, '{"error":{"message":"query failed"}}'), false)
})
