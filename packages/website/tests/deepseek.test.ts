/**
 * DeepSeek website Worker, against a localhost stand-in. What every website row shares (config limits,
 * concurrency, cancellation, redaction) is proven in gemini.test.ts, and the wiring of each row in
 * contract.test.ts; this file proves the DeepSeek protocol: the proof-of-work, the stream, the switches, the error classes and the clean-up.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { deepseekWorkers } from '../src/providers/deepseek/index.ts'
import { LARGEST_DIFFICULTY, sha3, solveChallenge } from '../src/providers/deepseek/protocol.ts'

const TOKEN = 'deepseek-user-token-0123456789abcdef'
const SESSION = 'session-0123'
const accounts = [{ ref: 'deepseek-website/1', tokenRef: 'DEEPSEEK_WEBSITE_TOKEN_1' }]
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

// A challenge the website issued on 2026-12-21, and the nonce the website accepted for its kind.
const LIVE = {
  algorithm: 'DeepSeekHashV1',
  challenge: '4a6b19e47fd2535a1cc30175db168e41a480c0dbd6fd82ec106632051ed9a74b',
  salt: 'dd3a0e1810abfe072a03',
  difficulty: 144000,
  expire_at: 1797832003555,
  signature: 's',
  target_path: '/api/v0/chat/completion',
}

const signal = new AbortController().signal

test('DeepSeekHashV1 is SHA3-256 without its first round, and the answer is the nonce that hashes to the challenge', async () => {
  for (const text of ['', 'abc', 'x'.repeat(300)])
    assert.equal(Buffer.from(sha3(Buffer.from(text))).toString('hex'), createHash('sha3-256').update(text).digest('hex'))
  assert.equal(Buffer.from(sha3(Buffer.from(`${LIVE.salt}_${LIVE.expire_at}_138338`), 1)).toString('hex'), LIVE.challenge)
  assert.equal(await solveChallenge({ ...LIVE, algorithm: 'DeepSeekHashV2' }, signal), undefined)
  assert.equal(await solveChallenge({ ...LIVE, difficulty: 3 * LIVE.difficulty }, signal), undefined, "a difficulty well above the website's is not answered")
})

test('a solve leaves the thread to other work and ends when the turn is stopped', { timeout: 300_000 }, async () => {
  /** The turns of the event loop other work gets while `search` runs. */
  const turnsOf = async (search: Promise<unknown>, turn = (_turns: number) => {}) => {
    let [turns, over] = [0, false]
    const next = () => {
      if (!over) {
        turn(++turns)
        setImmediate(next)
      }
    }
    setImmediate(next)
    try {
      await search
    } finally {
      over = true
    }
    return turns
  }
  // No nonce hashes to this challenge, so a search ends only when it has tried them all or is stopped.
  const hopeless = { ...LIVE, challenge: '0'.repeat(64) }
  const turns = await turnsOf(solveChallenge({ ...hopeless, difficulty: 10_000 }, signal))
  assert.ok(turns >= 5, `10,000 nonces gave the thread back ${turns} times: more than 2,000 of them, about 30 ms of work, at once`)
  const stop = new AbortController()
  let last = 0
  await assert.rejects(
    turnsOf(solveChallenge({ ...hopeless, difficulty: LARGEST_DIFFICULTY }, stop.signal), (now) => {
      last = now
      if (now === 5) stop.abort()
    }),
    { name: 'AbortError' },
  )
  assert.ok(last <= 7, `the search ended ${last - 5} turns after the stop`)
})

const json = (res: ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}
const ok = (data: unknown) => ({ code: 0, msg: '', data: { biz_code: 0, biz_msg: '', biz_data: data } })
const sse = (res: ServerResponse, lines: string[]) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const text = lines.map((line) => line + '\n').join('')
  // Two parts, cut inside the frame that begins the answer, if there is one. The pause keeps them two chunks.
  const at = Math.max(0, text.indexOf('security'))
  res.write(text.slice(0, at))
  setTimeout(() => res.end(text.slice(at)), 20)
}
const data = (frame: unknown) => `data: ${JSON.stringify(frame)}`
// The shapes of a search turn as the website streamed it: thinking, a search, an opened page, then the answer. Two are
// made up: the hint that is no error, and the opened page inside a BATCH.
const searchStream = (status = 'FINISHED') => [
  'event: ready',
  data({ request_message_id: 1, response_message_id: 2, model_type: 'default' }),
  '',
  'event: hint',
  data({ type: 'info', content: 'Search is on.' }),
  '',
  data({ v: { response: { message_id: 2, status: 'WIP', fragments: [{ id: 2, type: 'THINK', content: 'Need' }] } } }),
  data({ p: 'response/fragments/-1/content', o: 'APPEND', v: ' to search.' }),
  data({
    p: 'response',
    o: 'BATCH',
    v: [
      {
        p: 'fragments',
        v: [
          { id: 2, type: 'THINK', content: 'Need to search.' },
          { id: 3, type: 'TOOL_SEARCH', results: [] },
        ],
      },
      { p: 'has_pending_fragment', v: false },
    ],
  }),
  data({
    p: 'response',
    o: 'BATCH',
    v: [{ p: 'fragments', o: 'APPEND', v: [{ id: 4, type: 'TOOL_OPEN', result: { url: 'https://example.org/notes#1', title: 'Notes' } }] }],
  }),
  data({ p: 'response/fragments', o: 'APPEND', v: [{ id: 5, type: 'RESPONSE', content: 'It is a security' }] }),
  data({ p: 'response/fragments/-1/content', o: 'APPEND', v: ' release' }),
  data({ v: `[reference:0]. The token ${TOKEN} is never kept[reference:7].` }),
  ...(status ? [data({ p: 'response/status', o: 'SET', v: status })] : []),
  'event: close',
  data({ click_behavior: 'none' }),
]

interface Options {
  user?: (res: ServerResponse) => void
  mode?: string
  completion?: (res: ServerResponse) => void
  create?: (res: ServerResponse) => void
  challenge?: object
  remove?: (res: ServerResponse) => void
}
async function setup(t: TestContext, options: Options = {}) {
  const posts: Record<string, any[]> = {}
  /** The Worker has read its challenge: it searches from the next turn of the event loop. */
  let challenged!: () => void
  const searching = new Promise<void>((resolve) => {
    challenged = resolve
  })
  const nonce = 37
  const challenge = {
    algorithm: 'DeepSeekHashV1',
    salt: 'salt',
    expire_at: 1,
    difficulty: 50,
    signature: 'sig',
    target_path: '/api/v0/chat/completion',
    challenge: Buffer.from(sha3(Buffer.from(`salt_1_${nonce}`), 1)).toString('hex'),
  }
  const server = createServer(async (req, res) => {
    const body = await new Promise<string>((resolve) => {
      let b = ''
      req.on('data', (c) => (b += c))
      req.on('end', () => resolve(b))
    })
    ;(posts[req.url!] ??= []).push({ headers: req.headers, body: JSON.parse(body || 'null') })
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, { code: 40002, msg: 'Missing Token', data: null })
    if (req.url === '/api/v0/users/current') return options.user ? options.user(res) : json(res, ok({ id: 'u', email: 'on****ne@example.org' }))
    if (req.url === '/api/v0/chat_session/create') return options.create ? options.create(res) : json(res, ok({ chat_session: { id: SESSION } }))
    if (req.url === '/api/v0/chat/create_pow_challenge') return json(res, ok({ challenge: { ...challenge, ...options.challenge } }))
    if (req.url === '/api/v0/chat_session/delete') return options.remove ? options.remove(res) : json(res, ok(null))
    if (req.url === '/api/v0/chat/completion') {
      const pow = JSON.parse(Buffer.from(String(req.headers['x-ds-pow-response']), 'base64').toString('utf8'))
      if (pow.answer !== nonce || pow.challenge !== challenge.challenge || pow.signature !== 'sig')
        return json(res, { code: 40301, msg: 'bad pow', data: null }, 400)
      return options.completion ? options.completion(res) : sse(res, searchStream())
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
    assert.equal(url.origin, 'https://chat.deepseek.com', 'no request can reach an external network')
    const response = await fetch(`http://127.0.0.1:${address.port}${url.pathname}`, init)
    if (url.pathname !== '/api/v0/chat/create_pow_challenge') return response
    const raw = await response.text()
    return Object.assign(new Response(raw, response), {
      text: async () => {
        challenged()
        return raw
      },
    })
  }
  const [worker] = deepseekWorkers(
    { accounts: [{ ...accounts[0], models: { standard: options.mode ?? 'think-search' } }] },
    {
      fetch: localFetch,
      credentials: {
        async resolve(ref) {
          assert.equal(ref, 'DEEPSEEK_WEBSITE_TOKEN_1')
          return { value: TOKEN }
        },
      },
    },
  )
  return { worker: worker!, posts, searching }
}

test('the row registers each Account and refuses a mode the website has no switches for', () => {
  const [worker] = deepseekWorkers({ accounts }, { credentials })
  assert.deepEqual(
    [worker!.ref, worker!.runtime, worker!.login, worker!.capabilities],
    ['deepseek-website/1', 'deepseek-website', 'DEEPSEEK_WEBSITE_TOKEN_1', ['brainstorm.idea', 'tier.standard']],
  )
  assert.throws(() => deepseekWorkers({ accounts: [{ ...accounts[0], models: { standard: 'expert' } }] }, { credentials }), /standard/)
  assert.throws(() => deepseekWorkers({ accounts: [{ ref: 'deepseek-website/1', cookiesRef: 'X' }] }, { credentials }), /tokenRef/)
})

test('a turn answers with the proof-of-work, keeps only the answer, writes citations as addresses and deletes its chat', { timeout: 300_000 }, async (t) => {
  const { worker, posts } = await setup(t)
  const result = await worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'It is a security release (https://example.org/notes). The token [redacted] is never kept.')
  assert.equal(result.model, 'default')
  assert.match(result.summary!, new RegExp(SESSION))
  assert.ok(!result.log!.includes(TOKEN))
  const sent = posts['/api/v0/chat/completion']![0]!.body
  assert.deepEqual([sent.chat_session_id, sent.thinking_enabled, sent.search_enabled], [SESSION, true, true])
  assert.match(sent.prompt, /Find the release notes/)
  assert.deepEqual(
    posts['/api/v0/chat_session/delete']!.map((p) => p.body),
    [{ chat_session_id: SESSION }],
  )
  for (const [mode, switches] of [
    ['chat', [false, false]],
    ['think', [true, false]],
    ['search', [false, true]],
  ] as const)
    await t.test(mode, async (t) => {
      const { worker, posts } = await setup(t, { mode })
      assert.equal((await worker.run(request({ tier: 'standard' }))).status, 'succeeded')
      const body = posts['/api/v0/chat/completion']![0]!.body
      assert.deepEqual([body.thinking_enabled, body.search_enabled], switches)
    })
  await t.test('an empty line parts two texts with another fragment between them', async (t) => {
    const text = (content: string) => ({ type: 'RESPONSE', content })
    const { worker } = await setup(t, {
      completion: (res) =>
        sse(res, [
          data({
            v: {
              response: {
                status: 'FINISHED',
                fragments: [text('I will '), text('search.'), { type: 'TOOL_SEARCH' }, { type: 'THINK', content: 'Hm.' }, text('> at most 20 events')],
              },
            },
          }),
        ]),
    })
    assert.equal((await worker.run(request())).text, 'I will search.\n\n> at most 20 events')
  })
  await t.test('a delete that fails costs no answer', async (t) => {
    const { worker, posts } = await setup(t, {
      remove: (res) => {
        res.writeHead(403).end()
      },
    })
    // Spied on, not replaced: each limit is the real one.
    const limits = t.mock.method(AbortSignal, 'timeout')
    const result = await worker.run(request())
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(posts['/api/v0/chat_session/delete']!.length, 1)
    assert.deepEqual(
      limits.mock.calls.map((call) => call.arguments[0]),
      [900_000, 10_000],
      'by default 15 minutes for the turn and 10 s for the delete',
    )
  })
})

test('the Account says which email its token belongs to, as the website masks it, without a chat', { timeout: 300_000 }, async (t) => {
  const { worker, posts } = await setup(t)
  assert.deepEqual(await worker.account!.ask!(new AbortController().signal), { email: 'on****ne@example.org' })
  assert.deepEqual(Object.keys(posts), ['/api/v0/users/current'])
  for (const user of [(res: ServerResponse) => json(res, { code: 40003, msg: 'Invalid Token', data: null }), (res: ServerResponse) => json(res, {}, 401)]) {
    const signedOut = await setup(t, { user })
    assert.deepEqual(await signedOut.worker.account!.ask!(new AbortController().signal), { signedOut: true })
  }
})

test('a usage limit that names its reset is quota with a full window ending then, read as UTC+8', { timeout: 300_000 }, async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T08:00:00Z') })
  const limit = (when: string) => [
    'event: hint',
    data({ type: 'error', content: `Usage limit reached. Your limit will reset on ${when}.`, clear_response: true, finish_reason: 'rate_limit_reached' }),
    '',
    'event: close',
    data({ click_behavior: 'none' }),
  ]
  for (const [when, resetsAt] of [
    ['Dec 24, 2026 at 01:00', '2026-12-23T17:00:00.000Z'],
    ['Jan 23, 2027 at 16:00', '2027-01-23T08:00:00.000Z'],
    // Past, more than 31 days away, no such day, another clock or a named zone: no reading, never a wrong time.
    ['Dec 23, 2026 at 15:59', undefined],
    ['Jan 24, 2027 at 01:00', undefined],
    ['Dec 32, 2026 at 01:00', undefined],
    ['Dec 24, 2026 at 24:00', undefined],
    ['Dec 24, 2026 at 01:60', undefined],
    ['Dec 24, 2026 at 01:00 PM', undefined],
    ['Dec 24, 2026 at 01:00 UTC', undefined],
    ['tomorrow', undefined],
  ] as const)
    await t.test(when, async (t) => {
      const { worker } = await setup(t, { completion: (res) => sse(res, limit(when)) })
      const result = await worker.run(request())
      assert.equal(result.unavailable, 'quota')
      assert.deepEqual(result.quota, resetsAt && { observedAt: '2026-12-23T08:00:00.000Z', windows: { limit: { percentUsed: 100, resetsAt } } })
    })
})

test('a refused or cut turn is classified, never repeated, and its chat is still deleted', { timeout: 300_000 }, async (t) => {
  const cases: [string, Options, string, string | undefined][] = [
    ['cut', { completion: (res) => sse(res, searchStream('')) }, 'ended with status WIP', 'overloaded'],
    [
      'broken',
      {
        completion: (res) => {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' })
          res.write('event: ready\n', () => res.destroy())
        },
      },
      'terminated',
      'overloaded',
    ],
    ['invalid token', { completion: (res) => json(res, { code: 40003, msg: 'Invalid Token', data: null }) }, 'signed out', 'signed-out'],
    [
      'unauthorized',
      {
        completion: (res) => {
          res.writeHead(401).end()
        },
      },
      'signed out',
      'signed-out',
    ],
    [
      'forbidden',
      {
        completion: (res) => {
          res.writeHead(403).end()
        },
      },
      'signed out',
      'signed-out',
    ],
    [
      'no text',
      {
        completion: (res) =>
          sse(
            res,
            searchStream().filter((line) => !/RESPONSE|"v":"\[reference|" release"/.test(line)),
          ),
      },
      'without text',
      'overloaded',
    ],
    [
      'limit',
      {
        completion: (res) => {
          res.writeHead(429).end()
        },
      },
      'usage limit',
      'quota',
    ],
    // The website answers a turn sent too soon with a stream that holds only this hint.
    [
      'too frequent',
      {
        completion: (res) =>
          sse(res, [
            'event: ready',
            data({ request_message_id: 1, response_message_id: 2, model_type: 'default' }),
            '',
            'event: hint',
            data({ type: 'error', content: 'Messages too frequent. Try again later.', clear_response: true, finish_reason: 'rate_limit_reached' }),
            '',
            'event: close',
            data({ click_behavior: 'retry' }),
          ]),
      },
      'Messages too frequent',
      'overloaded',
    ],
    [
      'redirect',
      {
        completion: (res) => {
          res.writeHead(302, { Location: '/sign_in' }).end()
        },
      },
      'signed out',
      'signed-out',
    ],
    [
      'page',
      {
        completion: (res) => {
          res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>')
        },
      },
      'signed out',
      'signed-out',
    ],
    [
      'challenge',
      {
        completion: (res) => {
          res.writeHead(503, { 'cf-mitigated': 'challenge' }).end()
        },
      },
      'signed out',
      'signed-out',
    ],
    ['no stream', { completion: (res) => json(res, { code: 0, msg: '', data: { biz_code: 0, biz_data: {} } }) }, 'no answer stream', 'overloaded'],
    [
      'too long',
      { completion: (res) => sse(res, ['event: hint', data({ type: 'error', content: 'Content is too long.', finish_reason: 'input_exceeds_limit' }), '']) },
      'too long',
      'too-long',
    ],
    [
      'refused as too long',
      { completion: (res) => json(res, { code: 0, msg: '', data: { biz_code: 9, biz_msg: 'content is too long' } }) },
      'too long',
      'too-long',
    ],
    ['request timeout', { completion: (res) => json(res, { code: 1, msg: 'request timeout', data: null }, 408) }, 'HTTP 408', 'overloaded'],
    ['down', { completion: (res) => json(res, { code: 40001, msg: 'busy', data: null }, 503) }, 'HTTP 503', 'overloaded'],
    [
      'too large',
      {
        completion: (res) => {
          res.writeHead(413).end()
        },
      },
      'too long',
      'too-long',
    ],
    [
      'slow',
      { completion: (res) => sse(res, ['event: hint', data({ type: 'error', content: 'The server took too long to respond.', finish_reason: 'x' }), '']) },
      'took too long',
      'overloaded',
    ],
    ['echoed token', { completion: (res) => json(res, { code: 1, msg: `${'x'.repeat(940)}${TOKEN}`, data: null }, 400) }, 'HTTP 400', undefined],
    [
      'WAF',
      {
        completion: (res) => {
          res.writeHead(202, { 'x-amzn-waf-action': 'challenge' }).end()
        },
      },
      'WAF challenge',
      undefined,
    ],
    ['busy', { completion: (res) => json(res, { code: 0, msg: '', data: { biz_code: 3, biz_msg: 'server busy' } }, 200) }, 'server busy', 'overloaded'],
    [
      'other hint',
      { completion: (res) => sse(res, ['event: hint', data({ type: 'error', content: 'Something went wrong.', finish_reason: 'server_error' }), '']) },
      'Something went wrong',
      'overloaded',
    ],
    [
      'server fault',
      {
        completion: (res) => {
          res.writeHead(503).end('unavailable')
        },
      },
      'HTTP 503',
      'overloaded',
    ],
    ['bad request', { completion: (res) => json(res, { code: 1, msg: 'invalid prompt', data: null }, 400) }, 'invalid prompt', undefined],
    // The website answers HTTP 200 with a code of its own for a proof-of-work it refuses.
    ['refused proof-of-work', { completion: (res) => json(res, { code: 40301, msg: 'INVALID_POW_RESPONSE', data: null }) }, 'INVALID_POW_RESPONSE', undefined],
  ]
  for (const [name, options, reason, unavailable] of cases)
    await t.test(name, async (t) => {
      const { worker, posts } = await setup(t, options)
      const result = await worker.run(request())
      assert.equal(result.status, 'failed')
      assert.match(result.reason!, new RegExp(reason))
      assert.ok(!result.reason!.includes(TOKEN.slice(0, 8)), 'no part of the token')
      assert.equal(result.unavailable, unavailable)
      assert.equal(posts['/api/v0/chat/completion']!.length, 1)
      assert.equal(posts['/api/v0/chat_session/delete']!.length, 1)
    })
  await t.test('cancelled while it searches: ends soon, sends no turn, still deletes', async (t) => {
    // No nonce hashes to this challenge, so only the Attempt's own signal can end the search early.
    const { worker, posts, searching } = await setup(t, { challenge: { challenge: '0'.repeat(64), difficulty: LARGEST_DIFFICULTY } })
    const stop = new AbortController()
    const running = worker.run(request({ signal: stop.signal }))
    await searching
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve))
    const before = process.cpuUsage()
    stop.abort()
    const result = await running
    const { user } = process.cpuUsage(before)
    assert.equal(result.status, 'cancelled')
    // Processor time, which other programs do not add to: the whole search takes about 4 seconds of it.
    assert.ok(user < 1_000_000, `the search ended with the Attempt, after ${user / 1000} ms of work`)
    assert.equal(posts['/api/v0/chat/completion'], undefined)
    assert.equal(posts['/api/v0/chat_session/delete']!.length, 1)
  })
  for (const [name, create, reason] of [
    ['signed out', (res: ServerResponse) => json(res, { code: 40002, msg: 'Missing Token', data: null }), 'signed out'],
    ['no session ID', (res: ServerResponse) => json(res, ok({ chat_session: {} })), 'created no chat session'],
  ] as const)
    await t.test(`${name}: no session, nothing to delete`, async (t) => {
      const { worker, posts } = await setup(t, { create })
      const result = await worker.run(request())
      assert.match(result.reason!, new RegExp(reason))
      assert.equal(result.unavailable, name === 'signed out' ? 'signed-out' : 'overloaded')
      assert.equal(posts['/api/v0/chat/create_pow_challenge'], undefined)
      assert.equal(posts['/api/v0/chat_session/delete'], undefined)
    })
})
