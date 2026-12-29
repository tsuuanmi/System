/**
 * Kimi website Worker, against a localhost stand-in. What every website row shares is proven in
 * gemini.test.ts, and the wiring of each row in contract.test.ts; this file proves the Kimi protocol: the token refresh, the Connect
 * stream, the mode, the error classes and the clean-up.
 */
import assert from 'node:assert/strict'
import { createServer, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { kimiWorkers } from '../src/providers/kimi/index.ts'
import { envelope } from '../src/providers/kimi/protocol.ts'

const jwt = (claims: object) => `eyJhbGciOiJIUzUxMiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature-0123456789`
const REFRESH = jwt({ typ: 'refresh', aud: ['kimi.ai'] })
const ACCESS = 'kimi-access-token-0123456789abcdef'
const NEXT_REFRESH = 'kimi-next-refresh-token-0123456789'
const CHAT = 'chat-0123'
const accounts = [{ ref: 'kimi-website/1', tokenRef: 'KIMI_WEBSITE_TOKEN_1' }]
const credentials = {
  async resolve() {
    return undefined
  },
}
const request = (over: Partial<WorkerRequest> = {}): WorkerRequest => ({
  work: 'w-1',
  attempt: 'w-1/lane/1',
  step: 'lane',
  produces: 'text',
  instructions: 'Find the release notes.',
  signal: new AbortController().signal,
  ...over,
})

const REF = '<REF>cite✦tools://fetch_urls:3#0:~:text=security release</REF>'
const LOST = '<REF>cite✦tools://web_search:9#0</REF>'
// The shapes of a search turn as the website streamed it: the chat, thinking, the answer in pieces, its references.
const frames = (completed = true): unknown[] => [
  { heartbeat: {} },
  { op: 'set', chat: { id: CHAT, name: 'Untitled Chat' } },
  // The system and user messages arrive completed; only the reply's own status ends the turn.
  { op: 'set', message: { role: 'system', status: 'MESSAGE_STATUS_COMPLETED' } },
  { op: 'set', mask: 'message', message: { role: 'user', status: 'MESSAGE_STATUS_COMPLETED' } },
  { op: 'set', mask: 'message', message: { role: 'assistant', status: 'MESSAGE_STATUS_GENERATING' } },
  { op: 'set', mask: 'chat.lastRequest', chat: { id: CHAT, lastRequest: { options: { model: 'k28-instant' } } } },
  { op: 'set', mask: 'block.think', block: { id: '3', parentId: '2', think: { content: 'Thinking aloud.' } } },
  { op: 'set', mask: 'block.text', block: { id: '10', parentId: '', text: { content: 'It is a security' } } },
  { op: 'append', mask: 'block.text.content', block: { id: '10', text: { content: ` release. ${REF} Token ${ACCESS} and ${NEXT_REFRESH} stay out.${LOST}` } } },
  {
    op: 'append',
    mask: 'message.references',
    message: { references: [{ matchedText: REF, items: [{ search: { base: { url: 'https://example.org/notes' } } }] }] },
  },
  ...(completed ? [{ op: 'set', mask: 'message.status', message: { status: 'MESSAGE_STATUS_COMPLETED' } }, { done: {} }] : []),
]
const stream = (res: ServerResponse, bodies: unknown[], end: unknown = {}) => {
  res.writeHead(200, { 'Content-Type': 'application/connect+json' })
  const last = envelope(end)
  last[0] = 2
  const bytes = Buffer.concat([...bodies.map((body) => envelope(body)), last])
  // Two parts, cut inside the frame that begins the answer, if there is one. The pause keeps them two chunks.
  const at = Math.max(0, bytes.indexOf('security'))
  res.write(bytes.subarray(0, at))
  setTimeout(() => res.end(bytes.subarray(at)), 20)
}

interface Options {
  mode?: string
  token?: string
  refresh?: (res: ServerResponse) => void
  chat?: (res: ServerResponse) => void
  remove?: (res: ServerResponse) => void
}
async function setup(t: TestContext, options: Options = {}) {
  const seen: { host: string; path: string; headers: Record<string, unknown>; body: any }[] = []
  const server = createServer(async (req, res) => {
    const raw = await new Promise<Buffer>((resolve) => {
      const parts: Buffer[] = []
      req.on('data', (c) => parts.push(c))
      req.on('end', () => resolve(Buffer.concat(parts)))
    })
    const host = String(req.headers['x-host'])
    const body =
      req.headers['content-type'] === 'application/connect+json'
        ? JSON.parse(raw.subarray(5, 5 + raw.readUInt32BE(1)).toString())
        : JSON.parse(raw.toString() || 'null')
    seen.push({ host, path: req.url!, headers: req.headers, body })
    if (req.url === '/api/account.gateway.v1.AuthService/RefreshToken') {
      if (options.refresh) return options.refresh(res)
      if (body.refreshToken !== (options.token ?? REFRESH)) return res.writeHead(401).end('{"code":"unauthenticated"}')
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ accessToken: ACCESS, refreshToken: NEXT_REFRESH }))
    }
    if (req.headers.authorization !== `Bearer ${ACCESS}`) return res.writeHead(401).end('{"code":"unauthenticated"}')
    if (req.url === '/apiv2/kimi.gateway.chat.v1.ChatService/Chat') return options.chat ? options.chat(res) : stream(res, frames())
    if (req.url === '/apiv2/kimi.gateway.chat.v1.ChatService/DeleteChat') {
      if (options.remove) return options.remove(res)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ chatId: body.chatId }))
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const localFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.match(url.hostname, /^(www|auth)\.kimi\.(ai|com)$/, 'no request can reach an external network')
    return fetch(`http://127.0.0.1:${address.port}${url.pathname}`, {
      ...init,
      headers: { ...(init?.headers as Record<string, string>), 'x-host': url.hostname },
    })
  }
  const [worker] = kimiWorkers(
    { accounts: [{ ...accounts[0], models: { standard: options.mode ?? 'k28-instant:low' } }] },
    {
      fetch: localFetch,
      credentials: {
        async resolve(ref) {
          assert.equal(ref, 'KIMI_WEBSITE_TOKEN_1')
          return { value: options.token ?? REFRESH }
        },
      },
    },
  )
  return { worker: worker!, seen }
}

test('the row registers each Account and refuses an agent model, which spends monthly credits', () => {
  const [worker] = kimiWorkers({ accounts }, { credentials })
  assert.deepEqual([worker!.ref, worker!.runtime, worker!.login], ['kimi-website/1', 'kimi-website', 'KIMI_WEBSITE_TOKEN_1'])
  for (const standard of ['k3d1-agent', 'k28-agent-preview:high', 'k28-instant:hard'])
    assert.throws(() => kimiWorkers({ accounts: [{ ...accounts[0], models: { standard } }] }, { credentials }), /standard/)
})

test('a turn refreshes the token, keeps only the answer, writes citations as addresses and deletes its chat', { timeout: 300_000 }, async (t) => {
  const { worker, seen } = await setup(t)
  const result = await worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'It is a security release. (https://example.org/notes) Token [redacted] and [redacted] stay out.')
  assert.equal(result.model, 'k28-instant')
  assert.match(result.summary!, new RegExp(CHAT))
  for (const secret of [REFRESH, ACCESS, NEXT_REFRESH]) assert.ok(!result.log!.includes(secret))
  assert.deepEqual(
    seen.map((s) => `${s.host}${s.path}`),
    [
      'auth.kimi.ai/api/account.gateway.v1.AuthService/RefreshToken',
      'www.kimi.ai/apiv2/kimi.gateway.chat.v1.ChatService/Chat',
      'www.kimi.ai/apiv2/kimi.gateway.chat.v1.ChatService/DeleteChat',
    ],
  )
  const chat = seen[1]!.body
  assert.deepEqual(chat.options, { model: 'k28-instant', thinking: true, reasoningEffort: 'REASONING_EFFORT_LOW' })
  assert.deepEqual(chat.tools, [{ type: 'TOOL_TYPE_SEARCH', search: {} }])
  assert.match(chat.message.blocks[0].text.content, /Find the release notes/)
  assert.deepEqual(seen[2]!.body, { chatId: CHAT })
  await t.test('a token issued for kimi.com uses kimi.com, and no effort means no thinking', async (t) => {
    const { worker, seen } = await setup(t, { token: jwt({ typ: 'refresh', aud: ['kimi.com'] }), mode: 'k28-instant' })
    assert.equal((await worker.run(request())).status, 'succeeded')
    assert.deepEqual(
      seen.map((s) => s.host),
      ['auth.kimi.com', 'www.kimi.com', 'www.kimi.com'],
    )
    assert.deepEqual(seen[1]!.body.options, { model: 'k28-instant', thinking: false })
  })
  await t.test('an empty line parts two texts with another block between them', async (t) => {
    const text = (id: string, content: string, op = 'set') => ({ op, block: { id, text: { content } } })
    const think = (op: string) => ({ op, block: { id: '3', think: { content: 'Hm.' } } })
    // More of a block that began before the first text is not between the two, and a frame without text takes none away.
    const { worker } = await setup(t, {
      chat: (res) =>
        stream(res, [
          think('set'),
          text('4', 'I will '),
          think('append'),
          text('5', 'sea'),
          { op: 'set', block: { id: '6', tool: {} } },
          text('7', '> at most'),
          text('5', 'rch.', 'append'),
          { op: 'set', block: { id: '5' } },
          text('7', ' 20 events', 'append'),
          ...frames().slice(-2),
        ]),
    })
    assert.equal((await worker.run(request())).text, 'I will search.\n\n> at most 20 events')
  })
  await t.test('a delete that fails costs no answer', async (t) => {
    const { worker, seen } = await setup(t, {
      remove: (res) => {
        res.writeHead(500).end()
      },
    })
    // Spied on, not replaced: each limit is the real one.
    const limits = t.mock.method(AbortSignal, 'timeout')
    const result = await worker.run(request())
    assert.equal(result.status, 'succeeded', result.reason)
    assert.ok(seen.at(-1)!.path.endsWith('/DeleteChat'))
    assert.deepEqual(
      limits.mock.calls.map((call) => call.arguments[0]),
      [900_000, 10_000],
      'by default 15 minutes for the turn and 10 s for the delete',
    )
  })
})

test('a refused or cut turn is classified, never repeated, and its chat is still deleted', { timeout: 300_000 }, async (t) => {
  const cases: [string, Options, string, string | undefined, number, number?][] = [
    [
      'refresh refused',
      {
        refresh: (res) => {
          res.writeHead(401).end()
        },
      },
      'signed out',
      'signed-out',
      0,
    ],
    [
      'refresh forbidden',
      {
        refresh: (res) => {
          res.writeHead(403).end()
        },
      },
      'signed out',
      'signed-out',
      0,
    ],
    // To its own path: the login is in the body, which a 307 followed would send again.
    [
      'refresh redirect',
      {
        refresh: (res) => {
          res.writeHead(307, { Location: '/api/account.gateway.v1.AuthService/RefreshToken' }).end()
        },
      },
      'signed out',
      'signed-out',
      0,
    ],
    [
      'refresh limited',
      {
        refresh: (res) => {
          res.writeHead(429).end()
        },
      },
      'usage limit',
      'quota',
      0,
    ],
    [
      'refresh page',
      {
        refresh: (res) => {
          res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>')
        },
      },
      'signed out',
      'signed-out',
      0,
    ],
    [
      'forbidden',
      {
        chat: (res) => {
          res.writeHead(403).end()
        },
      },
      'signed out',
      'signed-out',
      0,
      1,
    ],
    [
      'redirect',
      {
        chat: (res) => {
          res.writeHead(302, { Location: '/login' }).end()
        },
      },
      'signed out',
      'signed-out',
      0,
      1,
    ],
    [
      'page',
      {
        chat: (res) => {
          res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>')
        },
      },
      'signed out',
      'signed-out',
      0,
      1,
    ],
    [
      'challenge',
      {
        chat: (res) => {
          res.writeHead(503, { 'cf-mitigated': 'challenge' }).end()
        },
      },
      'signed out',
      'signed-out',
      0,
      1,
    ],
    ['cut', { chat: (res) => stream(res, frames(false)) }, 'before the turn completed', 'overloaded', 1],
    [
      'broken',
      {
        chat: (res) => {
          res.writeHead(200, { 'Content-Type': 'application/connect+json' })
          res.write(envelope(frames()[1]), () => res.destroy())
        },
      },
      'terminated',
      'overloaded',
      1,
    ],
    [
      'no text',
      {
        chat: (res) =>
          stream(
            res,
            frames().filter((frame) => !(frame as any).block?.text),
          ),
      },
      'without text',
      'overloaded',
      1,
    ],
    [
      'server fault',
      {
        chat: (res) => {
          res.writeHead(503).end()
        },
      },
      'HTTP 503',
      'overloaded',
      0,
      1,
    ],
    [
      'too many requests',
      {
        chat: (res) => {
          res.writeHead(429).end()
        },
      },
      'usage limit',
      'quota',
      0,
      1,
    ],
    [
      'bad request',
      {
        chat: (res) => {
          res.writeHead(400).end()
        },
      },
      'HTTP 400',
      undefined,
      0,
      1,
    ],
    ...(
      [
        ['exhausted', 'resource_exhausted', 'try later', 'usage limit', 'quota'],
        ['unauthenticated', 'unauthenticated', 'no session', 'signed out', 'signed-out'],
        ['too long', 'invalid_argument', 'input is too long', 'too long', 'too-long'],
        ['another code', 'invalid_argument', 'no such model', 'HTTP 400', undefined],
      ] as const
    ).map(([name, code, message, reason, unavailable]): (typeof cases)[number] => [
      `bad request: ${name}`,
      {
        chat: (res) => {
          res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ code, message }))
        },
      },
      reason,
      unavailable,
      0,
      1,
    ]),
    [
      'invalid argument',
      { chat: (res) => stream(res, frames(false), { error: { code: 'invalid_argument', message: 'no such model' } }) },
      'invalid_argument',
      undefined,
      1,
    ],
    ['out of range', { chat: (res) => stream(res, frames(false), { error: { code: 'out_of_range', message: 'no' } }) }, 'out_of_range', undefined, 1],
    ['unimplemented', { chat: (res) => stream(res, frames(false), { error: { code: 'unimplemented', message: 'no' } }) }, 'unimplemented', undefined, 1],
    [
      'too long',
      { chat: (res) => stream(res, frames(false), { error: { code: 'invalid_argument', message: 'input is too long' } }) },
      'too long',
      'too-long',
      1,
    ],
    [
      'too large',
      {
        chat: (res) => {
          res.writeHead(413).end()
        },
      },
      'too long',
      'too-long',
      0,
      1,
    ],
    ['rate limit', { chat: (res) => stream(res, frames(false), { error: { code: 'resource_exhausted', message: 'try later' } }) }, 'usage limit', 'quota', 1],
    ['usage reason', { chat: (res) => stream(res, frames(false), { error: { code: 'unknown', message: 'TEXT_USAGE_EXCEEDED' } }) }, 'usage limit', 'quota', 1],
    ['other', { chat: (res) => stream(res, frames(false), { error: { code: 'internal', message: 'LLM_UNAVAILABLE' } }) }, 'internal', 'overloaded', 1],
    [
      'reply failed',
      { chat: (res) => stream(res, [...frames(false), { op: 'set', mask: 'message.status', message: { status: 'MESSAGE_STATUS_INTERRUPTED' } }]) },
      'MESSAGE_STATUS_INTERRUPTED',
      'overloaded',
      1,
    ],
    [
      'block error',
      { chat: (res) => stream(res, [...frames(false), { op: 'set', block: { id: '10', error: { code: 'CONTENT_FILTERED' } } }, ...frames().slice(-2)]) },
      'CONTENT_FILTERED',
      'overloaded',
      1,
    ],
  ]
  for (const [name, options, reason, unavailable, deletes, sends = deletes] of cases)
    await t.test(name, async (t) => {
      const { worker, seen } = await setup(t, options)
      const result = await worker.run(request())
      assert.equal(result.status, 'failed')
      assert.match(result.reason!, new RegExp(reason))
      assert.equal(result.unavailable, unavailable)
      assert.equal(seen.filter((s) => s.path.endsWith('/Chat')).length, sends)
      assert.equal(seen.filter((s) => s.path.endsWith('/DeleteChat')).length, deletes)
    })
  await t.test('cancelled while it answers: still deletes', async (t) => {
    const stop = new AbortController()
    const { worker, seen } = await setup(t, {
      chat: (res) => {
        res.writeHead(200, { 'Content-Type': 'application/connect+json' })
        res.write(envelope(frames()[1]))
        // Two timers, so the event loop has read the chat's ID before the cancel.
        setTimeout(() => setTimeout(() => stop.abort(), 20), 20)
      },
    })
    const result = await worker.run(request({ signal: stop.signal }))
    assert.equal(result.status, 'cancelled', result.reason)
    assert.deepEqual(
      seen.filter((s) => s.path.endsWith('/DeleteChat')).map((s) => s.body),
      [{ chatId: CHAT }],
    )
  })
})
