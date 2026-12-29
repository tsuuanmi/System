/**
 * ChatGPT website Worker, against a localhost stand-in. No upstream program is
 * installed or executed; the proof-of-work is validated against the seed and
 * difficulty the stand-in issues. Turnstile and `so` are never computed or sent.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { chatgptWorkers, type ChatgptConfig } from '../src/providers/chatgpt/index.ts'
import { answerToken, proofConfig } from '../src/providers/chatgpt/protocol.ts'

// Short values are settings, not secrets: like the Host, the Worker redacts only values of 20 characters or more.
const COOKIE =
  'oai-did=device-0123456789abc; __Secure-next-auth.session-token=sess-secret-value-abcdefghij; cf_clearance=cf-secret-clearance-value; oai-nav-state=1; oai-hlib=true'
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/155.0.0.0'
// The login of a second Account.
const COOKIE_2 = COOKIE.replace('sess-secret-value', 'other-secret-value')
const UA_2 = UA.replace('Linux x86_64', 'Linux aarch64')
const TOKEN = 'access-secret-token-0123456789'
const RESUME = 'resume-secret-token-abcdef0123456789'
const REFRESH = 'refresh-secret-token-abcdef0123456789'
const FIELDS = Object.fromEntries(['resume_conversation_token', 'oauth2_token', 'AccessToken'].map((name) => [name, `value-of-${name}-0123456789`]))
const SEED = 'seed-xyz'
const DIFFICULTY = '0f'
const accounts = [{ ref: 'chatgpt-website/1', cookiesRef: 'CHATGPT_WEBSITE_COOKIES_1', userAgent: UA }]
const credentials = {
  async resolve() {
    return undefined
  },
}

const request = (over: Partial<WorkerRequest> = {}): WorkerRequest => ({
  work: 'w-1',
  attempt: 'w-1/idea/1',
  step: 'idea',
  produces: 'text',
  instructions: 'Suggest a small improvement.',
  stepInstructions: 'Give one idea.',
  memory: 'Keep the scope small.',
  inputs: [{ step: 'earlier', text: 'An earlier idea.' }],
  evidence: 'Pinned evidence.',
  signal: new AbortController().signal,
  ...over,
})

function validProof(header: string | undefined, prefix: string, seed: string, difficulty: string): boolean {
  if (!header?.startsWith(prefix)) return false
  const b64 = header.slice(prefix.length)
  const hash = createHash('sha3-512')
    .update(seed + b64)
    .digest('hex')
  return hash.slice(0, difficulty.length) <= difficulty
}

const assistant = (parts: string[], extra: Record<string, unknown> = {}) => ({
  message: { author: { role: 'assistant' }, content: { content_type: 'text', parts }, metadata: { model_slug: 'gpt-6' }, ...extra },
  conversation_id: 'c_test',
})
const finished = { status: 'finished_successfully' }
const writing = { status: 'in_progress' }
const complete = { metadata: { is_complete: true } }
/** The turn's stream; a string is sent as it is, such as [DONE]. */
const frames =
  (...sent: unknown[]) =>
  (res: ServerResponse) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.end(sent.map((frame) => `data: ${typeof frame === 'string' ? frame : JSON.stringify(frame)}\n\n`).join(''))
  }
// The delta encoding: a message is added, then strings and patches extend it; [DONE] ends the turn.
const add = (role: string) => ({
  p: '',
  o: 'add',
  v: { message: { author: { role }, content: { content_type: 'text', parts: [''] }, metadata: { model_slug: 'gpt-6' } }, conversation_id: 'c_test' },
})
const defaultStream = (res: ServerResponse) => {
  res.setHeader('Content-Type', 'text/event-stream')
  // The website cites with a marker whose address sits deep in the message metadata; one marker has no address, one a malformed one.
  const sources = {
    p: '/message/metadata',
    o: 'patch',
    v: {
      genui: {
        results: {
          x: {
            items: [
              { ref_id: 'turn1view0', url: 'https://example.org/page?utm_source=chatgpt.com', title: 'Page' },
              { ref_id: 'turn2view0', url: 'http://' },
            ],
          },
        },
      },
    },
  }
  const recap = {
    p: '',
    o: 'add',
    v: {
      message: {
        author: { role: 'assistant' },
        content: { content_type: 'reasoning_recap', content: 'Worked for a second' },
        metadata: { model_slug: 'gpt-6' },
      },
      conversation_id: 'c_test',
    },
  }
  const text =
    [
      recap,
      add('assistant'),
      { p: '/message/content/parts/0', o: 'append', v: 'The ' },
      { v: 'answer: 1 is true' },
      {
        p: '',
        o: 'patch',
        v: [{ p: '/message/content/parts/0', o: 'append', v: '. <Cite ref="turn1view0"/> \ue200cite\ue202turn9view9\ue201<Cite ref="turn2view0"/>' }],
      },
      sources,
      add('tool'),
      { v: 'hidden tool text' },
    ]
      .map((frame) => 'data: ' + JSON.stringify(frame) + '\n\n')
      .join('') + 'data: [DONE]\n\n'
  // Two parts, cut inside a frame of the answer. The pause keeps them two chunks.
  const at = text.indexOf('swer: 1')
  res.write(text.slice(0, at))
  setTimeout(() => res.end(text.slice(at)), 20)
}

interface Seen {
  headers: IncomingMessage['headers']
  body: any
}
interface Options {
  cookie?: string | null
  config?: ChatgptConfig
  session?: (res: ServerResponse) => void
  requirements?: (res: ServerResponse) => void
  turn?: (res: ServerResponse, seen: Seen) => void
  failTurn?: Error
  unreadable?: boolean
}
async function setup(t: TestContext, options: Options = {}) {
  const turns: Seen[] = []
  const visits: string[] = []
  let posts = 0
  const server = createServer(async (req, res) => {
    visits.push(`${req.method} ${req.url}`)
    res.setHeader('X-Large-Website-Header', 'h'.repeat(20 * 1024))
    const body = await new Promise<string>((resolve) => {
      let b = ''
      req.on('data', (c) => (b += c))
      req.on('end', () => resolve(b))
    })
    // The website binds a Cookie to the User-Agent it was given to.
    const login = [
      [COOKIE, UA, 'one@example.org'],
      [COOKIE_2, UA_2, 'two@example.org'],
    ].find(([cookie, agent]) => req.headers.cookie === cookie && req.headers['user-agent'] === agent)
    if (!login) return res.writeHead(403).end('not the login of an Account')
    if (req.method === 'GET' && req.url === '/api/auth/session') {
      if (options.session) return options.session(res)
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ accessToken: TOKEN, user: { email: login[2] } }))
    }
    if (req.method === 'POST' && req.url === '/backend-api/sentinel/chat-requirements') {
      if (options.requirements) return options.requirements(res)
      const parsed = JSON.parse(body)
      // The requirements proof carries a client-chosen seed, so the stand-in checks its shape, not its hash.
      if (req.headers.authorization !== `Bearer ${TOKEN}` || typeof parsed.p !== 'string' || !parsed.p.startsWith('gAAAAAC')) {
        return res.writeHead(400).end('bad requirements request')
      }
      res.setHeader('Content-Type', 'application/json')
      // The website asks for Turnstile and `so` too, which the Worker does not answer.
      return res.end(
        JSON.stringify({
          token: 'requirements-token',
          proofofwork: { required: true, seed: SEED, difficulty: DIFFICULTY },
          turnstile: { required: true, dx: 'a-turnstile-program' },
          so: { required: true, collector_dx: 'a-collector-program' },
        }),
      )
    }
    if (req.method === 'POST' && req.url === '/backend-api/f/conversation') {
      const seen = { headers: req.headers, body: JSON.parse(body) }
      turns.push(seen)
      // Refuse a request the website would not accept.
      if (
        req.headers.authorization !== `Bearer ${TOKEN}` ||
        req.headers['openai-sentinel-chat-requirements-token'] !== 'requirements-token' ||
        !validProof(req.headers['openai-sentinel-proof-token'] as string, 'gAAAAAB', SEED, DIFFICULTY) ||
        req.headers['oai-device-id'] !== 'device-0123456789abc'
      ) {
        return res.writeHead(403).end('sentinel rejected')
      }
      if (options.turn) return options.turn(res, seen)
      return defaultStream(res)
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections()
        server.close((e) => (e ? reject(e) : resolve()))
      }),
  )
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const localFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://chatgpt.com', 'no request can reach an external network')
    if (url.pathname === '/backend-api/f/conversation') posts++
    if (options.failTurn && url.pathname === '/backend-api/f/conversation') throw options.failTurn
    return fetch(`http://127.0.0.1:${address.port}${url.pathname}${url.search}`, init)
  }
  const cookie = options.cookie === undefined ? COOKIE : options.cookie
  const workers = chatgptWorkers(
    { accounts, ...options.config },
    {
      fetch: localFetch,
      credentials: {
        async resolve(ref) {
          if (ref === 'CHATGPT_WEBSITE_COOKIES_2') return { value: COOKIE_2 }
          assert.equal(ref, 'CHATGPT_WEBSITE_COOKIES_1')
          if (options.unreadable) throw new Error('the credentials file cannot be read')
          return cookie === null ? undefined : { value: cookie }
        },
      },
    },
  )
  return { worker: workers[0]!, workers, turns, visits, posts: () => posts }
}

test('the row offers brainstorm.idea by default, and refuses an Account without a User-Agent and a mode the website does not offer', () => {
  assert.deepEqual(chatgptWorkers({ accounts }, { credentials })[0]!.capabilities, ['brainstorm.idea', 'tier.standard'])
  for (const [config, field] of [
    [{ accounts: [{ ...accounts[0], userAgent: '' }] }, 'User-Agent'],
    [{ accounts: [{ ref: 'chatgpt-website/2', cookiesRef: 'X' }] }, 'userAgent'],
    [{ accounts: [{ ...accounts[0], models: { standard: 'gpt-6-thinking:hard' } }] }, 'standard'],
    // The website's picker never pairs an effort with `auto`.
    [{ accounts: [{ ...accounts[0], models: { standard: 'auto:extended' } }] }, 'standard'],
    // A Work-mode model (`-wm`) spends the Account's Codex quota: a website Worker uses Chat only.
    [{ accounts: [{ ...accounts[0], models: { standard: 'gpt-6-sol-wm' } }] }, 'standard'],
  ] as const)
    assert.throws(() => chatgptWorkers(config, { credentials }), new RegExp(field))
})

test('a text step answers the website prompt, returns the streamed answer, reported model and conversation ID', { timeout: 300_000 }, async (t) => {
  const { worker, turns } = await setup(t)
  const step = request()
  const before = performance.now()
  const result = await worker.run(step)
  const measured = Math.ceil(performance.now() - before)
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(
    result.text,
    'The answer: 1 is true. (https://example.org/page)',
    'a short cookie value does not redact the answer; a citation marker becomes its address or nothing',
  )
  assert.equal(result.model, 'gpt-6')
  assert.deepEqual(Object.keys(result.usage ?? {}), ['durationMs'], 'the Attempt reports how long the website took, and no token count or cost it was not told')
  assert.ok(Number.isInteger(result.usage!.durationMs) && result.usage!.durationMs! >= 0 && result.usage!.durationMs! <= measured)
  assert.match(result.summary!, /c_test/)
  assert.match(result.log!, /c_test/)
  assert.equal(turns.length, 1)
  assert.deepEqual(
    Object.keys(turns[0]!.headers)
      .filter((name) => name.startsWith('openai-sentinel-'))
      .sort(),
    ['openai-sentinel-chat-requirements-token', 'openai-sentinel-proof-token'],
    'no Turnstile or `so` token is sent',
  )
  assert.doesNotMatch(JSON.stringify(result), /one@example\.org/, 'the email of the session stays out of the record')
  assert.equal(turns[0]!.body.model, 'auto')
  assert.equal('thinking_effort' in turns[0]!.body, false, '`auto` names no effort')
  assert.equal(turns[0]!.body.conversation_mode.kind, 'primary_assistant', 'a turn is a Chat turn')
  assert.equal('conversation_execution_target' in turns[0]!.body, false, 'never a Work turn, which spends Codex quota')
  assert.equal(turns[0]!.body.history_and_training_disabled, true, 'a turn is a temporary chat, kept out of the Account history')
  assert.equal(turns[0]!.body.messages[0].content.parts[0], result.prompt)
  // The prompt is the website prompt, not a coding CLI's.
  assert.ok(result.prompt!.endsWith('Answer with the text itself, in Markdown. Do not wrap it in JSON or in a code block.'))
  assert.doesNotMatch(result.prompt!, /working directory|structured result/)
  let previous = -1
  for (const part of ['Step: idea', step.stepInstructions!, step.memory!, 'An earlier idea.', step.evidence!]) {
    const at = result.prompt!.indexOf(part)
    assert.ok(at > previous, `prompt order: ${part}`)
    previous = at
  }
  // The step's tier chooses the mode, and a step without one gets that of `standard`. A mode names a model and, after a colon, the website's thinking effort: High is `gpt-6-thinking:extended`.
  const thinking = await setup(t, { config: { accounts: [{ ...accounts[0]!, models: { standard: 'gpt-6', frontier: 'gpt-6-thinking:extended' } }] } })
  const high = await thinking.worker.run(request({ tier: 'frontier' }))
  assert.equal(high.status, 'succeeded', high.reason)
  assert.equal(thinking.turns[0]!.body.model, 'gpt-6-thinking')
  assert.equal(thinking.turns[0]!.body.thinking_effort, 'extended')
  assert.match(high.log!, /requested mode: gpt-6-thinking:extended/)
  await thinking.worker.run(request())
  assert.equal(thinking.turns[1]!.body.model, 'gpt-6')
  await thinking.worker.run(request({ tier: 'standard' }))
  assert.equal(thinking.turns[2]!.body.model, 'gpt-6')
})

test('two Accounts of one row run at once and say their email, each with its own Cookie and User-Agent', { timeout: 300_000 }, async (t) => {
  const { workers, turns } = await setup(t, {
    config: { accounts: [...accounts, { ref: 'chatgpt-website/2', cookiesRef: 'CHATGPT_WEBSITE_COOKIES_2', userAgent: UA_2 }] },
  })
  // Each has the default limit of one Attempt, so a count they shared would refuse the second.
  const results = await Promise.all(
    workers.map((worker, i) => worker.run(request({ attempt: `w-${i + 1}/idea/1`, stepInstructions: `Idea of Account ${i + 1}.` }))),
  )
  assert.deepEqual(
    results.map((result) => result.reason ?? result.status),
    ['succeeded', 'succeeded'],
  )
  const sent = results.map(({ prompt }) => turns.find((turn) => turn.body.messages[0].content.parts[0] === prompt)!.headers)
  assert.deepEqual(
    sent.map((headers) => [headers.cookie, headers['user-agent']]),
    [
      [COOKIE, UA],
      [COOKIE_2, UA_2],
    ],
  )
  assert.deepEqual(await Promise.all(workers.map((worker) => worker.account!.ask!(new AbortController().signal))), [
    { email: 'one@example.org' },
    { email: 'two@example.org' },
  ])
})

test('a failed, cut or unfinished turn is sent once and fails; a proof-of-work without a seed or a hex difficulty is never sent', {
  timeout: 300_000,
}, async (t) => {
  const half = (res: ServerResponse) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.write('data: ' + JSON.stringify(assistant(['half'])) + '\n\n')
  }
  const cut = /ended before the turn completed/
  // A message without text parts; by default it says nothing of its end.
  const textless = (content_type: string, extra: Record<string, unknown> = {}) => ({
    message: { author: { role: 'assistant' }, content: { content_type }, ...extra },
  })
  const finish = { p: '/message/status', o: 'replace', v: 'finished_successfully' }
  const partial = { p: '/message/status', o: 'replace', v: 'finished_partial_completion' }
  const completes = { p: '/message/metadata', o: 'append', v: complete.metadata }
  // Two timers, so the event loop has read what was sent before the connection breaks.
  const broken = {
    turn: (res: ServerResponse) => {
      half(res)
      setTimeout(() => setTimeout(() => res.destroy(), 20), 20)
    },
  }
  for (const [options, unavailable, reason, sent] of [
    // A failure that is not the connection's says nothing of the website.
    [{ failTurn: new Error('a fault of the Worker') }, undefined],
    [broken, 'overloaded'],
    [
      {
        turn: (res: ServerResponse) => {
          half(res)
          res.end()
        },
      },
      'overloaded',
    ],
    [
      {
        turn: (res: ServerResponse) => {
          res.setHeader('Content-Type', 'text/event-stream')
          res.end('data: [DONE]\n\n')
        },
      },
      'overloaded',
    ],
    // The last text must be finished, and so must every assistant message after it.
    [{ turn: frames(assistant(['Let me search.'], finished), assistant(['Half of the rep'])) }, 'overloaded', cut],
    [{ turn: frames(assistant(['Let me search.'], finished), assistant(['Half of the rep']), textless('reasoning_recap', finished)) }, 'overloaded', cut],
    [{ turn: frames(assistant(['Let me search.'], finished), textless('reasoning_recap')) }, 'overloaded', cut],
    [{ turn: frames(assistant(['Let me search.'], finished), textless('thoughts'), textless('reasoning_recap', finished)) }, 'overloaded', cut],
    // [DONE] does not finish a message that says it is not.
    [{ turn: frames(assistant(['Half of the rep'], writing), '[DONE]') }, 'overloaded', cut],
    [{ turn: frames(add('assistant'), { v: 'Half of the rep' }, partial, '[DONE]') }, 'overloaded', cut],
    // A status after `finished_successfully` counts, in a patch or in the message sent again under its ID.
    [{ turn: frames(assistant(['Half of the rep'], finished), partial, '[DONE]') }, 'overloaded', cut],
    [
      { turn: frames(assistant(['Half of the rep'], { id: 'm_1', ...finished }), assistant(['Half of the rep'], { id: 'm_1', status: partial.v }), '[DONE]') },
      'overloaded',
      cut,
    ],
    [{ turn: frames(assistant(['Half of the rep'], writing), textless('reasoning_recap', finished), '[DONE]') }, 'overloaded', cut],
    [{ turn: frames(assistant(['Half of the rep'], writing), assistant([''], finished), '[DONE]') }, 'overloaded', cut],
    // Nor does `is_complete` finish a message with another status, in whichever order the stream sends the two.
    ...[
      [assistant(['Half of the rep'], { status: 'finished_partial_completion', ...complete })],
      [assistant(['Half of the rep'], writing), completes],
      [add('assistant'), { v: 'Half of the rep' }, { p: '', o: 'patch', v: [partial, completes] }],
      [add('assistant'), { v: 'Half of the rep' }, completes, partial],
    ]
      .flatMap((sent) => [sent, [...sent, '[DONE]']])
      .map((sent) => [{ turn: frames(...sent) }, 'overloaded', cut, JSON.stringify(sent)] as const),
    // A string that continues a patch names no place, so what it says would be missing from the answer.
    ...[
      { p: '', o: 'patch', v: [{ p: '/message/content/parts/0', o: 'append', v: 'The' }] },
      { p: '/message/metadata', o: 'patch', v: { title: 'Release' } },
    ].map(
      (patch) =>
        [{ turn: frames(add('assistant'), { v: 'So: ' }, patch, { v: ' reply' }, finish, '[DONE]') }, 'overloaded', /a text without its place/] as const,
    ),
  ] as const) {
    const { worker, posts } = await setup(t, options)
    const result = await worker.run(request())
    assert.equal(result.status, 'failed', sent ?? JSON.stringify(options))
    assert.equal(result.unavailable, unavailable, result.reason)
    if (reason) assert.match(result.reason!, reason)
    assert.equal(posts(), 1, 'the turn reached the transport once')
    if (options === broken) {
      assert.equal(result.model, 'gpt-6', 'what the stream said before it broke is kept')
      assert.match(result.summary ?? '', /c_test/)
      assert.match(result.log!, /reported model: gpt-6\nconversation: c_test\n/)
    }
  }
  // Without [DONE] too, a turn succeeds when its last text and every assistant message after it are finished, whole or by a later patch.
  for (const sent of [
    [assistant(['Let me search.'], finished), assistant(['The reply'], finished), add('tool'), { v: 'hidden tool text' }, { type: 'title_generation' }],
    [assistant(['Let me search.'], finished), add('assistant'), { v: 'The reply' }, finish],
    [add('assistant'), { p: '', o: 'patch', v: [{ p: '/message/content/parts/0', o: 'append', v: 'The reply' }, completes] }],
    [assistant(['The reply'], complete)],
    [assistant(['The reply'], { ...finished, ...complete })],
    // The status named last counts.
    [assistant(['The reply'], writing), completes, finish],
    [assistant(['The reply'], finished), textless('reasoning_recap'), finish],
    [assistant(['The reply'], finished), textless('thoughts'), finish],
    [assistant(['The reply'], finished), textless('thoughts', finished)],
    // A streamed string belongs to the message before it, and one without text parts has no text of the answer.
    [
      assistant(['The reply'], finished),
      textless('thoughts'),
      { p: '/message/content/thoughts/0/content', o: 'append', v: 'Let me' },
      { v: ' think.' },
      { p: '', o: 'append', v: ' Hm.' },
      { p: '', o: 'patch', v: [{ p: '/message/content/parts/0', o: 'append', v: ' So.' }] },
      finish,
    ],
    [
      assistant(['The reply'], finished),
      { message: { author: { role: 'assistant' }, content: { content_type: 'multimodal_text', parts: [{ content_type: 'image' }] } } },
      { v: 'an image' },
      finish,
    ],
    [assistant([]), { v: 'The reply' }, finish],
    [textless('thoughts'), { v: 'Let me think.' }, add('assistant'), { v: 'The reply' }, finish],
    // A message sent again under its ID is the same message.
    [assistant(['The reply'], finished), textless('thoughts', { id: 'm_1' }), textless('thoughts', { id: 'm_1', ...finished })],
    // A message that names no status is ended by [DONE], whatever was left open before it.
    [textless('thoughts', writing), textless('reasoning_recap'), assistant(['The reply']), '[DONE]'],
    // A message without text, whatever its status, does not cost the finished one before it.
    [assistant(['The reply'], finished), textless('thoughts', writing), '[DONE]'],
    [assistant(['The reply'], finished), assistant([''], writing), '[DONE]'],
    // A string that continues a patch of a thinking message is no text of the answer.
    [assistant(['The reply'], finished), textless('thoughts'), { p: '', o: 'patch', v: [] }, { v: 'Let me think.' }, finish],
    // A string without a path continues the field named last, by the operation named last.
    [
      add('assistant'),
      { p: '/message/content/parts/0', o: 'append', v: 'A draft' },
      { p: '/message/content/parts/0', o: 'replace', v: 'The ' },
      { p: '/message/content/parts/0', o: 'append', v: 're' },
      { v: 'ply' },
      finish,
    ],
    [add('assistant'), { v: 'A draft' }, { p: '', o: 'patch', v: [{ p: '/message/content/parts/0', o: 'replace', v: 'The reply' }] }, finish],
    [add('assistant'), { v: 'The reply' }, { p: '/message/metadata/title', o: 'append', v: 'Release' }, { v: ' notes' }, finish],
  ]) {
    const { worker } = await setup(t, { turn: frames(...sent) })
    const result = await worker.run(request())
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, 'The reply')
  }
  // Without a seed or a hex difficulty the proof-of-work cannot be answered.
  for (const sent of [{}, { seed: SEED }, { seed: SEED, difficulty: 'zz' }]) {
    const unusable = await setup(t, {
      requirements: (res) => {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ token: 'requirements-token', proofofwork: { required: true, ...sent } }))
      },
    })
    const result = await unusable.worker.run(request())
    assert.equal(result.status, 'failed')
    assert.match(result.reason!, /without a seed or a hex difficulty/, JSON.stringify(sent))
    assert.equal(unusable.posts(), 0)
  }
})

test('where a report is asked for, a closing line does not replace a finished message with a quotation line, nor a short one any finished report', {
  timeout: 300_000,
}, async (t) => {
  const report = 'The limit is 20.\n\n> at most 20 events'
  const closing = 'That is the full report, see https://example.org/limits.'
  const asked = { stepInstructions: 'Give each quotation with its Source: address.', inputs: [] }
  const addressed = 'The limit is 20, by https://example.org/limits.'
  const short = 'That is the full report.'
  for (const [over, first, expected, last = closing] of [
    [asked, assistant([report], finished), report],
    [asked, assistant([report]), report],
    [asked, assistant([report], writing), closing],
    [{}, assistant([report], finished), closing],
    // Without a quotation line, the last text that is a report is taken; a citation marker is judged as the address it becomes.
    [asked, assistant([addressed], finished), addressed, short],
    [asked, assistant([addressed], finished), closing],
    [asked, assistant(['The limit is 20.<Cite ref="r1"/>'], finished), 'The limit is 20. (https://example.org/limits)', short],
    [asked, assistant([addressed], finished), 'It is 20. (https://example.org/limits)', 'It is 20.<Cite ref="r1"/>'],
    [{}, assistant([addressed], finished), short, short],
  ] as const) {
    const source = { type: 'sources', items: [{ ref_id: 'r1', url: 'https://example.org/limits' }] }
    const { worker } = await setup(t, { turn: frames(first, assistant([last], finished), source, '[DONE]') })
    const result = await worker.run(request(over as Partial<WorkerRequest>))
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, expected, JSON.stringify([over, first, last]))
  }
})

test('a proof-of-work search leaves the thread to other work, ends when the turn is stopped, and one without a result is a plain failure', {
  timeout: 300_000,
}, async (t) => {
  // No hash begins with this many zeros, so a search ends only when it has made all its tries or is stopped.
  const hopeless = '0'.repeat(32)
  const stop = new AbortController()
  let turns = 0
  const next = () => {
    if (++turns === 5) stop.abort()
    if (turns < 1_000 && !over) setImmediate(next)
  }
  let over = false
  setImmediate(next)
  try {
    await assert.rejects(async () => answerToken(SEED, hopeless, proofConfig(UA), stop.signal), { name: 'AbortError' })
  } finally {
    over = true
  }
  assert.ok(turns <= 7, `the search ended ${turns - 5} turns after the stop`)
  const { worker, posts } = await setup(t, {
    requirements: (res) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ token: 'requirements-token', proofofwork: { required: true, seed: SEED, difficulty: hopeless } }))
    },
  })
  const result = await worker.run(request())
  assert.equal(result.status, 'failed')
  assert.match(result.reason!, /proof-of-work .*the turn was not sent/)
  assert.equal(result.unavailable, undefined, 'as any proof-of-work a row cannot answer')
  assert.equal(posts(), 0)
})

test('the Account says which email its session belongs to, without a turn', { timeout: 300_000 }, async (t) => {
  const { worker, visits } = await setup(t)
  assert.deepEqual(await worker.account!.ask!(new AbortController().signal), { email: 'one@example.org' })
  assert.deepEqual(visits, ['GET /api/auth/session'])
  const signedOut = await setup(t, {
    session: (res) => {
      res.setHeader('Content-Type', 'application/json')
      res.end('{}')
    },
  })
  assert.deepEqual(await signedOut.worker.account!.ask!(new AbortController().signal), { signedOut: true })
  // The website goes on answering with a token past its end date, which every later call refuses.
  const part = (text: string) => Buffer.from(text).toString('base64url')
  const jwt = (payload: string) => [part('{"alg":"RS256"}'), part(payload), part('signature')].join('.')
  const holding = (accessToken: string) =>
    setup(t, {
      session: (res) => {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ accessToken, user: { email: 'one@example.org' } }))
      },
    })
  const now = Math.floor(Date.now() / 1000)
  const expired = jwt(JSON.stringify({ exp: now - 60 }))
  const ended = await holding(expired)
  assert.deepEqual(await ended.worker.account!.ask!(new AbortController().signal), { signedOut: true })
  const result = await ended.worker.run(request())
  assert.deepEqual([result.status, result.unavailable], ['failed', 'signed-out'])
  assert.deepEqual(ended.visits, ['GET /api/auth/session', 'GET /api/auth/session'], 'the turn asks for nothing after the session')
  assert.ok(!JSON.stringify(result).includes(expired), 'the token is in no recorded field')
  for (const [kind, token] of [
    ['an end date ahead', jwt(JSON.stringify({ exp: now + 3600 }))],
    ['no end date', jwt('{}')],
    ['an end date that is no number', jwt('{"exp":"1"}')],
    ['a payload that is no object', jwt('null')],
    ['a payload that is no JSON', jwt('not json')],
  ] as const)
    assert.deepEqual(await (await holding(token)).worker.account!.ask!(new AbortController().signal), { email: 'one@example.org' }, kind)
})

test('the unavailable classes are read from the website', { timeout: 300_000 }, async (t) => {
  const html = (res: ServerResponse) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<html>sign in</html>')
  }
  // A finished text before the error does not make the turn an answer.
  const reported = (error: unknown) => ({ turn: frames(assistant(['The reply'], finished), { error }, '[DONE]') })
  for (const [options, unavailable] of [
    [{ cookie: null }, 'signed-out'],
    [
      {
        session: (res: ServerResponse) => {
          res.setHeader('Content-Type', 'application/json')
          res.end('{}')
        },
      },
      'signed-out',
    ],
    [{ session: (res: ServerResponse) => res.writeHead(403).end() }, 'signed-out'],
    [{ session: (res: ServerResponse) => res.writeHead(302, { Location: '/login' }).end() }, 'signed-out'],
    [{ requirements: (res: ServerResponse) => res.writeHead(302, { Location: '/login' }).end() }, 'signed-out'],
    [{ turn: (res: ServerResponse) => res.writeHead(403, { 'cf-mitigated': 'challenge' }).end() }, 'signed-out'],
    [{ turn: html }, 'signed-out'],
    [
      {
        turn: (res: ServerResponse) => {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ detail: 'sentinel refused the turn' }))
        },
      },
      'signed-out',
    ],
    [{ turn: (res: ServerResponse) => res.writeHead(429).end('too many requests') }, 'quota'],
    [{ requirements: (res: ServerResponse) => res.writeHead(429).end() }, 'quota'],
    // An empty or cut reply says nothing of the login; a page does.
    [{ session: (res: ServerResponse) => res.end() }, 'overloaded'],
    [{ requirements: (res: ServerResponse) => res.end('{"token":') }, 'overloaded'],
    [{ requirements: (res: ServerResponse) => res.end('<html>') }, 'signed-out'],
    [
      {
        requirements: (res: ServerResponse) => {
          res.setHeader('Content-Type', 'application/json')
          res.write('{"token":', () => setTimeout(() => res.destroy(), 20))
        },
      },
      'overloaded',
    ],
    [
      {
        requirements: (res: ServerResponse) => {
          res.setHeader('Content-Type', 'application/json')
          res.end('{}')
        },
      },
      'overloaded',
    ],
    [{ turn: (res: ServerResponse) => res.writeHead(413).end() }, 'too-long'],
    [{ turn: (res: ServerResponse) => res.writeHead(400).end('{"detail":{"code":"message_length_exceeds_limit"}}') }, 'too-long'],
    [{ turn: (res: ServerResponse) => res.writeHead(403).end('Your message is too long') }, 'signed-out'],
    [{ turn: (res: ServerResponse) => res.writeHead(408).end('Request took too long') }, 'overloaded'],
    ...[
      'The request took too long. Please try again.',
      'Timeout exceeded while generating',
      'something went wrong',
      // The word "usage" alone names no limit, and neither does the name of a field or an address.
      'This content may violate our usage policies.',
      'The conversation has reached the maximum length limit.',
      { message: 'This content may violate our usage policies.', code: 'content_policy_violation' },
      { message: 'Something went wrong', rate_limit: null, doc_url: 'https://example.org/usage-limit' },
      { status: 500 },
    ].map((error) => [reported(error), 'overloaded'] as const),
    // Deeper than any call stack.
    [
      {
        turn: (res: ServerResponse) => {
          res.setHeader('Content-Type', 'text/event-stream')
          res.end(`data: ${'{"error":'.repeat(100_000)}"x"${'}'.repeat(100_000)}\n\ndata: [DONE]\n\n`)
        },
      },
      'overloaded',
    ],
    ...[
      'usage limit reached',
      'You have hit your usage cap.',
      "You've reached our limit of messages per hour.",
      'You exceeded your current quota',
      'You have exceeded the hourly limit.',
      'TEXT_USAGE_EXCEEDED',
      'Too many requests',
      'Rate limit: slow down',
      { message: 'You have reached your usage limit.' },
      { code: 'usage_limit_reached' },
      { type: 'rate_limit_exceeded', message: 'Slow down' },
      { error: { message: 'Usage limit reached' } },
      { detail: { code: 'usage_limit_reached' } },
    ].map((error) => [reported(error), 'quota'] as const),
    ...[
      'context_length_exceeded',
      { code: 'context_length_exceeded', message: 'Failed' },
      { message: 'Your message is too long.' },
      'Content is too long.',
    ].map((error) => [reported(error), 'too-long'] as const),
    [reported({ code: 'token_expired' }), 'signed-out'],
    // An error without a text before it is read the same way.
    [{ turn: frames({ error: { code: 'usage_limit_reached' } }, '[DONE]') }, 'quota'],
    [{ turn: (res: ServerResponse) => res.writeHead(400).end('{"detail":"This content may violate our usage policies."}') }, undefined],
    [{ turn: (res: ServerResponse) => res.writeHead(400).end('{"detail":{"code":"usage_limit_reached"}}') }, 'quota'],
    [{ turn: (res: ServerResponse) => res.writeHead(500).end('{"detail":"account service error, too many retries"}') }, 'overloaded'],
    [{ turn: (res: ServerResponse) => res.writeHead(502).end('<html>cf-error</html>') }, 'overloaded'],
    [{ turn: (res: ServerResponse) => res.writeHead(400).end('{"detail":"invalid model"}') }, undefined],
  ] as const) {
    const { worker, posts } = await setup(t, options)
    const result = await worker.run(request())
    assert.equal(result.status, 'failed', JSON.stringify(options))
    assert.equal(result.unavailable, unavailable, JSON.stringify(options))
    assert.equal(posts(), 'turn' in options ? 1 : 0, 'a refused turn is not sent again')
    assert.equal(result.blocked, undefined, 'none of these says that the account is blocked')
  }
  // A status that says the Account is refused is a block only where the body of the turn says so.
  for (const [status, unavailable, blocked] of [
    [401, 'signed-out', true],
    [403, 'signed-out', true],
    [429, 'quota', undefined],
    [500, 'overloaded', undefined],
  ] as const) {
    const result = await (await setup(t, { turn: (res: ServerResponse) => res.writeHead(status).end('{"detail":{"code":"account_deactivated"}}') })).worker.run(
      request(),
    )
    assert.deepEqual([result.unavailable, result.blocked], [unavailable, blocked], `${status}`)
  }
  const sentence = await (
    await setup(t, { turn: (res: ServerResponse) => res.writeHead(403).end('{"detail":"Your account has been suspended."}') })
  ).worker.run(request())
  assert.deepEqual([sentence.unavailable, sentence.blocked], ['signed-out', true])
  for (const [error, blocked] of [
    ['Your account has been deactivated.', true],
    ['Too many requests: this organization was suspended', true],
    [{ code: 'account_deactivated' }, true],
    ['this model is deactivated', undefined],
    ['unauthorized: if your account was suspended, contact support', undefined],
    ['Your ChatGPT account has been banned.', true],
    [{ message: 'Forbidden', code: 'account_deactivated' }, true],
    ['Your account has been disabled for violating our policies.', true],
    ['Your account has been temporarily suspended.', true],
    ['Your account has been permanently banned.', true],
    ['This organization is currently disabled.', true],
    ...[
      'When your account is disabled, contact your admin.',
      'Unless your account was suspended, retry.',
      'Access to this feature for your ChatGPT account is disabled.',
      'Your account is disabled from using this model.',
      '{"account_disabled":false}',
      'GitHub: your account is suspended',
      'GitHub. Your account is suspended',
      'GitHub:\nyour account is suspended',
      'npm error: Account suspended',
      'GitHub: account_suspended',
      'account_disabled: false',
      'Your account was disabled for image generation.',
      'This feature has been temporarily disabled.',
      'Your account is temporarily disabled for image generation.',
      'Your account is not suspended.',
    ].map((error) => [`unauthorized. ${error}`, undefined] as const),
    ['<html>unauthorized: this account has been suspended</html>', undefined],
    ['unauthorized: this account has been suspended</p>', undefined],
    ['<p>\nunauthorized.\nThis account has been suspended.\n</p>', undefined],
  ] as const) {
    const result = await (await setup(t, reported(error))).worker.run(request())
    assert.deepEqual([result.unavailable, result.blocked], ['signed-out', blocked], JSON.stringify(error))
  }
})

test('a challenge whose page never ends leaves no request open when the Attempt is over', { timeout: 300_000 }, async (t) => {
  for (const [status, headers] of [
    [403, { 'cf-mitigated': 'challenge' }],
    [302, { Location: '/login' }],
  ] as const) {
    let closed!: () => void
    const over = new Promise<void>((resolve) => {
      closed = resolve
    })
    const { worker } = await setup(t, {
      turn: (res) => {
        res.on('close', closed)
        res.writeHead(status, headers).write('<html>')
      },
    })
    const result = await worker.run(request())
    assert.equal(result.unavailable, 'signed-out')
    assert.equal(
      await Promise.race([over.then(() => 'closed'), new Promise((resolve) => setTimeout(resolve, 10_000, 'open').unref())]),
      'closed',
      `HTTP ${status}`,
    )
  }
})

test('no cookie value, access token or stream token appears in any recorded field, however the turn ends', { timeout: 300_000 }, async (t) => {
  for (const ending of ['completed', 'cut'] as const)
    await t.test(ending, async (t) => {
      // The log keeps the raw stream; make it echo the cookie to prove the recorded fields are redacted.
      const { worker } = await setup(t, {
        turn: (res) => {
          res.setHeader('Content-Type', 'text/event-stream')
          // The website's first event carries a token that resumes the conversation; it is credential-like.
          res.write('data: ' + JSON.stringify({ type: 'resume_conversation_token', kind: 'topic', token: RESUME, conversation_id: 'c_test' }) + '\n\n')
          res.write('data: ' + JSON.stringify({ echo: COOKIE, access: TOKEN, refresh_token: REFRESH, token: 'short-setting', ...FIELDS }) + '\n\n')
          if (ending === 'cut') return res.end('data: ' + JSON.stringify(assistant(['A partial answer'])) + '\n\n')
          res.write('data: ' + JSON.stringify(assistant(['The answer.'], { status: 'finished_successfully' })) + '\n\n')
          res.end('data: [DONE]\n\n')
        },
      })
      const result = await worker.run(request())
      assert.equal(result.status, ending === 'completed' ? 'succeeded' : 'failed', result.reason)
      assert.match(result.log!, /\[redacted\]/)
      assert.match(result.log!, /short-setting/, 'a value under 20 characters is a setting, not a credential')
      const secrets = [
        COOKIE,
        'sess-secret-value-abcdefghij',
        'cf-secret-clearance-value',
        'device-0123456789abc',
        TOKEN,
        RESUME,
        REFRESH,
        ...Object.values(FIELDS),
      ]
      const fields = JSON.stringify(result)
      for (const secret of secrets) assert.ok(!fields.includes(secret), `leaked: ${secret}`)
    })
})

test('secrets are the Cookie header and each cookie value, longest first', async (t) => {
  const { worker } = await setup(t)
  const secrets = await worker.secrets!()
  assert.ok(secrets.includes(COOKIE))
  assert.ok(secrets.includes('sess-secret-value-abcdefghij'))
  assert.ok(secrets.includes('device-0123456789abc'), 'a value of exactly 20 characters is a credential')
  assert.deepEqual(
    [...secrets].sort((a, b) => b.length - a.length),
    secrets,
  )
  const { worker: signedOut } = await setup(t, { cookie: null })
  assert.deepEqual(await signedOut.secrets!(), [])
  const { worker: unreadable } = await setup(t, { unreadable: true })
  assert.deepEqual(await unreadable.secrets!(), [], 'secrets() never throws')
})
