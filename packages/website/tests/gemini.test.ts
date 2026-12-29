/**
 * Website fixtures derived from AGX (MIT), commit 51f8b9a823f64e67af7345398c587b745d1f6dc0.
 * Source: src/agx_cli.py lines 327–433, 1631–1661, 3614–3744, 4043–4175, 4421–4536.
 * License: ../LICENSE.agx. No upstream program is installed or executed.
 */
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import {
  GraphQLStream,
  sessionFromPage,
  payload,
  extension,
  errorCode,
  unavailableForCode,
  isWrongRequest,
  isXsrf400,
  emptyAnswer,
  summarize,
} from '../src/providers/gemini/protocol.ts'
import { geminiWorkers, type GeminiConfig } from '../src/providers/gemini/index.ts'

const accounts = [{ ref: 'gemini-website/1', cookiesRef: 'GEMINI_WEBSITE_COOKIES_1' }]
const credentials = {
  async resolve() {
    return undefined
  },
}
const COOKIE =
  '__Secure-1PSID=test-login-value-0123456789; __Secure-3PSID=test-3p-value-0123456789; __Secure-1PSIDTS=test-ts-value-0123456789; __Secure-1PSIDCC=test-cc-value-0123456789; SAPISID=test-signing-value-0123456789; __Secure-1PAPISID=test-1pa-value-0123456789; __Secure-3PAPISID=test-3pa-value-0123456789; quoted="test-quoted-value-0123456789"'
const SIGNATURE = '2//testWebsiteSignature01234567890+M='
const PREFIX = '/_/BardChatUi'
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
const RESUME = 'resume-token-value-0123456789abcdef'
const frame = (phase: string, text: string, reported: string | false = 'MODE_CATEGORY_THINKING') => ({
  data: {
    generate: {
      phase,
      turn: {
        currentTurnIdentifiers: { conversationId: 'c_standin' },
        response: {
          selectedResponseId: 'chosen',
          modelResponses: [
            { responseId: 'other', markdownResponse: 'Do not select this answer.' },
            { responseId: 'chosen', markdownResponse: text, ...(reported ? { resolvedModeCategory: reported } : {}) },
          ],
        },
      },
    },
  },
})

interface Seen {
  headers: IncomingMessage['headers']
  body: any
}
async function setup(
  t: TestContext,
  answer?: (res: ServerResponse, seen: Seen, n: number) => void,
  cookie: string | null = COOKIE,
  config: GeminiConfig = {},
  fetchError?: Error,
  email?: string,
  xsrfAnswer?: string | ((res: ServerResponse) => void),
) {
  const sent: Seen[] = []
  const visits: string[] = []
  let tokens = 0
  const server = createServer(async (req, res) => {
    visits.push(`${req.method} ${req.url}`)
    res.setHeader('X-Large-Website-Header', 'h'.repeat(20 * 1024))
    if (req.method === 'GET' && req.url === '/agent') {
      res.setHeader('Content-Type', 'text/html')
      res.end(
        `<html><script>window.WIZ_global_data = ${JSON.stringify({ cfb2h: 'website-build', eptZe: PREFIX, TuX5cc: 'en-US', ...(email === undefined ? {} : { oPEP7c: email }) })}; var q={"graphqlSubscriptionChatTransportSubscription":"${SIGNATURE}"};</script></html>`,
      )
    } else if (req.method === 'GET' && req.url === `${PREFIX}/graphql/xsrfToken`) {
      res.setHeader('Content-Type', 'text/plain')
      if (typeof xsrfAnswer === 'function') return xsrfAnswer(res)
      // Signed out, the website still serves the page, without an email, and an empty token.
      res.end(xsrfAnswer ?? (email === '' ? '' : `token-${++tokens}`))
    } else if (req.method === 'POST' && req.url === `${PREFIX}/graphql/schemas/GEMINI_WEB_GRAPHQL/executeSubscription`) {
      let body = ''
      for await (const chunk of req) body += chunk
      let parsed: any
      try {
        parsed = JSON.parse(body)
      } catch {
        res.writeHead(400).end()
        return
      }
      const seen = { headers: req.headers, body: parsed }
      sent.push(seen)
      // Refuse a payload the website would not accept, rather than a permissive echo.
      const turn = parsed.variables?.input
      if (
        req.headers.cookie !== COOKIE ||
        parsed.querySignature !== SIGNATURE ||
        turn?.request?.clientTurnId !== turn?.clientTurnId ||
        !turn?.request?.query?.text ||
        turn?.request?.enableTokenStreaming !== true ||
        turn?.request?.isTemporaryChat !== true ||
        !/^token-[1-9]/.test(String(req.headers['x-framework-xsrf-token']))
      ) {
        res.writeHead(400).end('invalid request')
        return
      }
      res.setHeader('Content-Type', 'application/json')
      if (answer) answer(res, seen, sent.length)
      else {
        // The second chunk starts with `<`, inside the answer's text: only the first text tells a page.
        const last = JSON.stringify(frame('COMPLETED', 'A <small> improvement.'))
        const at = last.indexOf('<')
        res.write(")]}'\n[" + JSON.stringify(frame('RUNNING', 'A')) + ',' + last.slice(0, at))
        setTimeout(() => res.end(last.slice(at) + ']'), 20)
      }
    } else res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections()
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  )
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
  const [worker] = geminiWorkers(
    { accounts, ...config },
    {
      fetch: localFetch,
      credentials: {
        async resolve(ref) {
          assert.equal(ref, 'GEMINI_WEBSITE_COOKIES_1')
          return cookie === null ? undefined : { value: cookie }
        },
      },
    },
  )
  return { worker: worker!, sent, visits, tokens: () => tokens }
}

test('the row is off without Accounts, gives a Worker for each Account, and refuses invalid config by field name', () => {
  assert.deepEqual(geminiWorkers({}, { credentials }), [])
  assert.deepEqual(geminiWorkers(undefined, { credentials }), [])
  const workers = geminiWorkers({ accounts }, { credentials })
  assert.deepEqual(
    workers.map((w) => [w.ref, w.runtime, w.capabilities]),
    [['gemini-website/1', 'gemini-website', ['brainstorm.idea', 'brainstorm.synthesis', 'tier.standard']]],
  )
  assert.equal(workers[0]!.quota, undefined)
  const limits = geminiWorkers(
    { maxConcurrentAttempts: 3, accounts: [accounts[0], { ...accounts[0], ref: 'gemini-website/2', maxConcurrentAttempts: 2 }] },
    { credentials },
  )
  assert.deepEqual([workers[0]!.concurrency, ...limits.map((w) => w.concurrency)], [1, 3, 2])
  assert.equal(workers[0]!.standby, undefined)
  const [standing] = geminiWorkers({ accounts: [{ ...accounts[0], capabilities: ['brainstorm.idea'], standby: ['research.synthesis'] }] }, { credentials })
  assert.deepEqual([standing!.capabilities, standing!.standby], [['brainstorm.idea', 'tier.standard'], ['research.synthesis']])
  for (const [config, field] of [
    [{ accounts: [{ ...accounts[0], standby: ['brainstorm.synthesis'] }] }, 'gemini-website/1 .*brainstorm\\.synthesis .*both'],
    [{ typo: 1 }, 'typo'],
    [{ accounts: [{ ...accounts[0], typo: 1 }] }, 'typo'],
    [{ accounts: [{ ...accounts[0], ref: 'gemini/1' }] }, 'ref'],
    [{ accounts: [{ ...accounts[0], cookiesRef: 'not a ref' }] }, 'cookiesRef'],
    [{ accounts: [{ ref: 'gemini-website/1' }] }, 'cookiesRef'],
    [{ timeoutMinutes: 0 }, 'timeoutMinutes'],
    [{ maxConcurrentAttempts: 0 }, 'maxConcurrentAttempts'],
    [{ maxConcurrentAttempts: 1.5 }, 'maxConcurrentAttempts'],
    [{ accounts: [{ ...accounts[0], maxConcurrentAttempts: 1.5 }] }, 'maxConcurrentAttempts'],
    [{ accounts: [{ ...accounts[0], maxConcurrentAttempts: 0 }] }, 'maxConcurrentAttempts'],
    [{ accounts: [...accounts, ...accounts] }, 'twice'],
  ] as const)
    assert.throws(() => geminiWorkers(config, { credentials }), new RegExp(field))
  for (const tier of ['economy', 'standard', 'frontier']) {
    for (const mode of ['fast', 'fast-dynamic', 'thinking', 'pro', 'flash-lite', 'flash-plus', 'ultra', 'deep-research']) {
      assert.throws(() => geminiWorkers({ accounts: [{ ...accounts[0], models: { [tier]: mode } }] }, { credentials }), /models/, `${tier}: ${mode}`)
    }
  }
  const [named] = geminiWorkers(
    {
      accounts: [{ ref: 'gemini-website/2', cookiesRef: 'GEMINI_WEBSITE_COOKIES_2', capabilities: ['custom'], models: { economy: 'auto', frontier: 'auto' } }],
    },
    { credentials },
  )
  assert.deepEqual([named!.capabilities, named!.login], [['custom', 'tier.economy', 'tier.frontier'], 'GEMINI_WEBSITE_COOKIES_2'])
})

test('cancellation stops the request, the timeout bounds it, and an Account never sends concurrent turns', { timeout: 300_000 }, async (t) => {
  for (const kind of ['cancel', 'timeout', 'concurrent'] as const)
    await t.test(kind, async (t) => {
      const controller = new AbortController()
      t.after(() => controller.abort())
      // A backstop makes a missing Worker timer an assertion failure, and releases the stand-in.
      const backstop = setTimeout(() => controller.abort(), 60_000)
      t.after(() => clearTimeout(backstop))
      let began!: () => void
      const started = new Promise<void>((resolve) => {
        began = resolve
      })
      const { worker, sent } = await setup(
        t,
        (res) => {
          res.write('[' + JSON.stringify(frame('RUNNING', 'Still answering')) + ',')
          began()
          if (kind === 'cancel') controller.abort()
        },
        COOKIE,
        kind === 'timeout' ? { timeoutMinutes: 0.05 } : {},
      )
      if (kind === 'cancel') {
        const already = await worker.run(request({ signal: AbortSignal.abort() }))
        assert.equal(already.status, 'cancelled')
        assert.equal(sent.length, 0)
      }
      const limits = t.mock.method(AbortSignal, 'timeout').mock
      const before = performance.now()
      const running = worker.run(request({ signal: AbortSignal.any([controller.signal, t.signal]) }))
      await started
      if (kind === 'concurrent') {
        const other = await worker.run(request({ attempt: 'w-2/idea/1' }))
        assert.equal(other.status, 'failed')
        assert.match(other.reason!, /already running/)
        controller.abort()
      }
      const result = await running
      const measured = Math.ceil(performance.now() - before)
      assert.equal(result.status, kind === 'timeout' ? 'failed' : 'cancelled')
      assert.match(result.reason!, kind === 'timeout' ? /timed out/ : /cancelled/)
      assert.equal(result.unavailable, kind === 'timeout' ? 'overloaded' : undefined, 'a timeout lets another Worker take the step')
      assert.ok(Number.isInteger(result.usage?.durationMs) && result.usage!.durationMs! <= measured, 'a stopped request still reports how long it ran')
      assert.deepEqual(
        limits.calls.map((call) => call.arguments),
        [[kind === 'timeout' ? 3_000 : 900_000]],
        'the limit of the row, in milliseconds, and by default 15 minutes',
      )
      if (kind === 'timeout')
        assert.ok(result.usage!.durationMs! >= 2_500, 'a 0.05-minute (3 s) timeout ran well over a constant; a timer may fire a little early')
      assert.equal(sent.length, 1)
    })
})

test('an Account runs as many Attempts at once as its limit allows, and frees a place however a turn ends', { timeout: 300_000 }, async (t) => {
  const controller = new AbortController()
  t.after(() => controller.abort())
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  let began = 0
  let bothBegan!: () => void
  const both = new Promise<void>((resolve) => {
    bothBegan = resolve
  })
  const { worker } = await setup(
    t,
    (res, _seen, n) => {
      if (n > 2) {
        res.end(JSON.stringify(frame('COMPLETED', 'Late answer.')) + ']')
        return
      }
      res.write(")]}'\n[" + JSON.stringify(frame('RUNNING', 'Still answering')) + ',')
      if (++began === 2) bothBegan()
      held.then(() => res.end(JSON.stringify(frame('COMPLETED', 'Held answer.')) + ']'))
    },
    COOKIE,
    { maxConcurrentAttempts: 2 },
  )
  const cancelled = new AbortController()
  const first = worker.run(request({ signal: AbortSignal.any([controller.signal, cancelled.signal]) }))
  const second = worker.run(request({ attempt: 'w-2/idea/1', signal: controller.signal }))
  await both
  const third = await worker.run(request({ attempt: 'w-3/idea/1' }))
  assert.equal(third.status, 'failed')
  assert.match(third.reason!, /already running/)
  cancelled.abort()
  assert.equal((await first).status, 'cancelled')
  const fourth = await worker.run(request({ attempt: 'w-4/idea/1' }))
  assert.equal(fourth.status, 'succeeded', fourth.reason)
  release()
  assert.equal((await second).status, 'succeeded')
})

test('a text step reads headers over 16 KiB and returns the streamed answer, reported mode and conversation ID', { timeout: 300_000 }, async (t) => {
  const { worker, sent } = await setup(t)
  const step = request()
  const before = performance.now()
  const result = await worker.run(step)
  const measured = Math.ceil(performance.now() - before)
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'A <small> improvement.')
  assert.equal(result.model, 'MODE_CATEGORY_THINKING')
  assert.deepEqual(Object.keys(result.usage ?? {}), ['durationMs'], 'the Attempt reports how long the website took, and no token count or cost it was not told')
  assert.ok(Number.isInteger(result.usage!.durationMs) && result.usage!.durationMs! >= 0 && result.usage!.durationMs! <= measured)
  assert.match(result.summary!, /c_standin/)
  assert.match(result.log!, /c_standin/)
  assert.match(result.log!, /requested.*auto/)
  assert.equal(sent.length, 1)
  let previous = -1
  for (const part of [
    'Step: idea',
    step.stepInstructions!,
    step.memory!,
    'Instructions:',
    step.instructions,
    'Text of step earlier:',
    'An earlier idea.',
    'Evidence:',
    step.evidence!,
  ]) {
    const at = result.prompt!.indexOf(part)
    assert.ok(at > previous, `prompt order: ${part}`)
    previous = at
  }
  assert.ok(result.prompt!.endsWith('Answer with the text itself, in Markdown. Do not wrap it in JSON or in a code block.'))
  assert.doesNotMatch(result.prompt!, /working directory|structured result|Run each command/)
  assert.equal(sent[0]!.body.variables.input.request.query.text, result.prompt)
  assert.deepEqual(sent[0]!.body.variables.input.request.identifiers, {})
  assert.equal(await worker.settle!('previous-attempt', { work: 'previous', step: 'idea' }), true)
})

test('a card with only a short text is no answer and lets another Account take the step; an answer that holds a card is one', {
  timeout: 300_000,
}, async (t) => {
  const card = "Before I open a browser, I want to make sure you're okay with that.\n\nhttp://googleusercontent.com/action_card_content/3"
  for (const [text, answers] of [
    [card, false],
    [`The limit is 20.\n\n> at most 20 events\n\nSource: https://example.org/limits\n\n${card}`, true],
    [`${'A long proposal. '.repeat(20)}\n\n${card}`, true],
  ] as const) {
    const { worker, sent } = await setup(t, (res) => {
      res.end(JSON.stringify([frame('COMPLETED', text)]))
    })
    const result = await worker.run(request())
    assert.equal(sent.length, 1)
    if (answers) {
      assert.equal(result.status, 'succeeded', result.reason)
      assert.equal(result.text, text)
      continue
    }
    assert.equal(result.status, 'failed')
    assert.equal(result.unavailable, 'overloaded')
    assert.match(
      result.reason!,
      /^Gemini answered only with a card with a button and a short text: "Before I open a browser, .*action_card_content\/3"; the request was not repeated$/,
    )
  }
})

test('a completed turn that holds only an error sentence of Gemini is no answer; with other text beside it, it is one', { timeout: 300_000 }, async (t) => {
  const canned = [
    "I'm having a hard time fulfilling your request. Can I help you with something else instead?",
    'I seem to be encountering an error. Can I try something else for you?',
    'I encountered an error doing what you asked. Could you try again?',
    'I’ll need your permission to turn on the Workspace app.',
  ]
  const partial = frame('RUNNING', 'Half of an ans')
  // The website can call a response final in a frame before the one that completes the turn.
  const final = frame('RUNNING', canned[1]!)
  Object.assign(final.data.generate.turn.response, { finalResponse: true })
  const quoted = `Gemini may say: "${canned[2]}"`
  for (const [frames, text] of [
    ...canned.map((sentence) => [[frame('COMPLETED', sentence)], undefined] as const),
    [[frame('COMPLETED', `${canned[0]}\n${canned[1]}\n`)], undefined],
    // The last frame says what the turn came to; the text before it was never finished.
    [[partial, frame('COMPLETED', canned[1]!)], undefined],
    [[partial, final, { data: { generate: { phase: 'COMPLETED' } } }], undefined],
    [[frame('RUNNING', canned[1]!), frame('COMPLETED', 'The answer.')], 'The answer.'],
    [[frame('RUNNING', 'The answer.'), frame('RUNNING', canned[1]!), frame('COMPLETED', '')], 'The answer.'],
    [[frame('COMPLETED', `${canned[1]}\n\nThe answer.`)], 'The answer.'],
    [[frame('COMPLETED', quoted)], quoted],
  ] as const) {
    const { worker, sent } = await setup(t, (res) => {
      res.end(JSON.stringify(frames))
    })
    const result = await worker.run(request())
    assert.equal(sent.length, 1, 'the turn is not sent again')
    assert.equal(result.text, text)
    assert.equal(result.status, text === undefined ? 'failed' : 'succeeded', JSON.stringify(frames))
    if (text === undefined) assert.equal(result.unavailable, 'overloaded')
  }
})

test('a website Worker refuses change steps and repository bases without sending', { timeout: 300_000 }, async (t) => {
  const { worker, sent, visits } = await setup(t)
  for (const over of [
    { produces: undefined },
    { produces: 'change' as const },
    { base: { repository: '/never-open-this', commit: '0123456789abcdef', tree: '0123456789abcdef' } },
  ]) {
    const result = await worker.run(request(over))
    assert.equal(result.status, 'failed')
    assert.match(result.reason!, /website Worker writes text only/)
  }
  assert.equal(sent.length, 0)
  assert.deepEqual(visits, [])
})

test('the Account says which email its cookies are signed in as, without a turn, and a page without one is signed out', { timeout: 300_000 }, async (t) => {
  const config = { accounts: [{ ...accounts[0]!, email: 'one@example.org' }] }
  const signedIn = await setup(t, undefined, COOKIE, config, undefined, 'two@example.org')
  assert.equal(signedIn.worker.account!.email, 'one@example.org')
  const limits = t.mock.method(AbortSignal, 'timeout').mock
  assert.deepEqual(await signedIn.worker.account!.ask!(new AbortController().signal), { email: 'two@example.org' })
  assert.deepEqual(
    limits.calls.map((call) => call.arguments),
    [[20_000]],
    'a silent website is not waited for longer',
  )
  assert.deepEqual(signedIn.visits, ['GET /agent'])
  const signedOut = await setup(t, undefined, COOKIE, config, undefined, '')
  assert.deepEqual(await signedOut.worker.account!.ask!(new AbortController().signal), { signedOut: true })
  assert.equal((await signedOut.worker.run(request())).unavailable, 'signed-out')
  assert.equal(signedOut.sent.length, 0)
  const missing = await setup(t, undefined, null)
  assert.deepEqual(await missing.worker.account!.ask!(new AbortController().signal), { signedOut: true })
  assert.deepEqual(await signedIn.worker.account!.ask!(AbortSignal.abort()), {}, 'a website that cannot be asked leaves the login unknown')
  assert.throws(() => geminiWorkers({ accounts: [{ ...accounts[0]!, email: 'one' }] }, { credentials }), /email/)
})

test('sign-out, challenges and usage limits make the Account unavailable without another send', { timeout: 300_000 }, async (t) => {
  for (const cookie of [null, ''])
    await t.test(`missing credential ${cookie === null ? 'absent' : 'empty'}`, async (t) => {
      const { worker, visits } = await setup(t, undefined, cookie)
      const result = await worker.run(request())
      assert.equal(result.unavailable, 'signed-out')
      assert.equal(result.status, 'failed')
      assert.deepEqual(visits, [])
    })
  // The answer may hold login data, so neither the reason nor the log may repeat it.
  for (const [label, token] of [
    ['line break', 'private-first\nprivate-second'],
    ['too long', 'private'.repeat(74)],
    [
      'redirect',
      (res: ServerResponse) => {
        res.writeHead(302, { Location: '/login' }).end()
      },
    ],
  ] as const)
    await t.test(`token answer: ${label}`, async (t) => {
      const { worker, sent } = await setup(t, undefined, COOKIE, {}, undefined, undefined, token)
      const result = await worker.run(request())
      assert.equal(result.unavailable, 'signed-out')
      assert.equal(result.status, 'failed')
      assert.doesNotMatch(`${result.reason}\n${result.log}`, /private/)
      assert.equal(sent.length, 0)
    })
  for (const [label, status, body, unavailable] of [
    ['401', 401, 'not signed in', 'signed-out'],
    ['403', 403, 'forbidden', 'signed-out'],
    ['redirect', 302, '', 'signed-out'],
    ['429', 429, 'limit', 'quota'],
    ['challenge', 200, '<html>A person must sign in</html>', 'signed-out'],
    ['UNAUTHENTICATED', 200, JSON.stringify([{ errors: [{ extensions: { code: 'UNAUTHENTICATED' } }] }]), 'signed-out'],
    ['RESOURCE_EXHAUSTED', 200, JSON.stringify([{ error: { status: 'RESOURCE_EXHAUSTED' } }]), 'quota'],
    ['bard limit', 200, JSON.stringify([{ data: { generate: { error: { details: [{ metadata: { bard_error_code: 1037 } }] } } } }]), 'quota'],
  ] as const)
    await t.test(label, async (t) => {
      const { worker, sent } = await setup(t, (res) => {
        if (label === 'challenge') res.setHeader('Content-Type', 'text/html')
        res.writeHead(status, status === 302 ? { Location: '/login' } : {}).end(body)
      })
      const result = await worker.run(request())
      assert.equal(result.unavailable, unavailable)
      assert.equal(result.status, 'failed')
      if (label === 'challenge') assert.match(result.reason!, /person.*sign in again/)
      assert.equal(sent.length, 1)
    })
  await t.test('a page that follows blank chunks and is not declared as HTML', async (t) => {
    const { worker, sent } = await setup(t, (res) => {
      res.write('\n  ')
      setTimeout(() => res.write('  \n'), 20)
      setTimeout(() => res.end('\n <html>A person must sign in</html>'), 40)
    })
    const result = await worker.run(request())
    assert.equal(result.unavailable, 'signed-out')
    assert.match(result.reason!, /person.*sign in again/)
    assert.equal(sent.length, 1)
  })
})

test('a sent request is never repeated after a cut stream or 5xx; only XSRF 400 retries once', { timeout: 300_000 }, async (t) => {
  for (const kind of ['cut', 'broken', 'no-text', 'graphql', 'invalid', 'too-long', 'too-large', '5xx', 'xsrf', 'xsrf-twice', 'other-400', 'stopped'] as const)
    await t.test(kind, async (t) => {
      const { worker, sent, tokens } = await setup(t, (res, _seen, n) => {
        if (kind === '5xx') res.writeHead(503).end('upstream failed after accepting the request')
        else if (kind === 'other-400') res.writeHead(400).end('invalid query')
        else if (kind === 'cut') res.end(")]}'\n[" + JSON.stringify(frame('RUNNING', 'Partial answer')) + ',{"data":')
        else if (kind === 'broken') res.write('[' + JSON.stringify(frame('RUNNING', 'Partial answer')) + ',', () => res.destroy())
        else if (kind === 'no-text') res.end(JSON.stringify([frame('COMPLETED', '')]))
        // A completed text before the error does not make the turn an answer.
        else if (kind === 'graphql') res.end(JSON.stringify([frame('COMPLETED', 'The reply'), { errors: [{ extensions: { code: 'INTERNAL' } }] }]))
        else if (kind === 'invalid') res.end(JSON.stringify([{ errors: [{ extensions: { code: 'INVALID_ARGUMENT' } }] }]))
        else if (kind === 'too-long') res.end(JSON.stringify([{ errors: [{ message: 'The input is too long', extensions: { code: 'INVALID_ARGUMENT' } }] }]))
        else if (kind === 'too-large') res.writeHead(413).end()
        else if (kind === 'stopped') res.end(JSON.stringify([frame('STOPPED', 'Partial answer')]))
        else if (kind === 'xsrf-twice' || n === 1)
          res.writeHead(400).end(JSON.stringify({ error: { details: [{ '@type': 'type.googleapis.com/fava.request.XsrfData' }] } }))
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
        const refused = ['invalid', 'other-400'].includes(kind)
        assert.equal(
          result.unavailable,
          kind.startsWith('too-') ? 'too-long' : refused ? undefined : 'overloaded',
          `only a refusal of the request is for good: ${result.reason}`,
        )
        if (kind === 'other-400') assert.match(result.reason!, /HTTP 400/)
        if (kind === 'cut' || kind === 'stopped') assert.match(result.log!, /Partial answer/)
      }
      assert.equal(sent.length, kind.startsWith('xsrf') ? 2 : 1)
    })
})

test('cookies never enter returned text, reason, summary, log or prompt even when echoed by the website or Task', { timeout: 300_000 }, async (t) => {
  for (const kind of ['success', 'failure', 'cut', 'thrown'] as const)
    await t.test(kind, async (t) => {
      const { worker, sent } = await setup(
        t,
        (res) => {
          if (kind === 'failure') res.writeHead(500).end(`server echoed ${COOKIE}`)
          else {
            const event = frame(kind === 'cut' ? 'RUNNING' : 'COMPLETED', `Echo: ${COOKIE}; test-signing-value-0123456789 test-quoted-value-0123456789`)
            event.data.generate.turn.currentTurnIdentifiers.conversationId = `c_echo_${COOKIE}`
            // The website's frames carry a credential-like `resumeToken`.
            Object.assign(event.data.generate.turn, { resumeToken: RESUME })
            if (kind === 'cut') res.end('[' + JSON.stringify(event) + ',{"data":')
            else res.end(JSON.stringify([event]))
          }
        },
        COOKIE,
        {},
        kind === 'thrown' ? new TypeError(`fetch failed: ${COOKIE}`, { cause: { code: 'UND_ERR_HEADERS_OVERFLOW' } }) : undefined,
      )
      const result = await worker.run(request({ instructions: `Never expose ${COOKIE}` }))
      if (kind === 'thrown')
        assert.equal(result.reason, 'the website request failed: TypeError: fetch failed: [redacted] (UND_ERR_HEADERS_OVERFLOW); the request was not repeated')
      if (kind === 'thrown') assert.equal(result.unavailable, 'overloaded', "a connection that failed is the service's")
      assert.equal(sent.length, 1)
      assert.equal(result.status, kind === 'success' ? 'succeeded' : 'failed')
      for (const secret of [COOKIE, 'test-quoted-value-0123456789', ...COOKIE.split('; ').map((pair) => pair.slice(pair.indexOf('=') + 1))]) {
        for (const field of ['text', 'reason', 'summary', 'log', 'prompt', 'model'] as const)
          assert.ok(!result[field]?.includes(secret), `${field} contains a cookie value`)
        assert.ok(!JSON.stringify(result).includes(RESUME), "no recorded field keeps the stream's resumeToken")
        assert.ok(!sent[0]!.body.variables.input.request.query.text.includes(secret), 'a credential must not enter the model prompt')
        assert.ok((await worker.secrets!()).includes(secret), 'secrets() names every cookie value')
      }
    })
})

test('fixed AGX inputs preserve the query, extension bytes, synced signature and build label', () => {
  const synced = sessionFromPage(
    `<script>window.WIZ_global_data = {"cfb2h":"b","Im6cmf":"/_/custom","TuX5cc":"en"}; var q={"graphqlSubscriptionChatTransportSubscription":"${SIGNATURE}"}</script>`,
  )
  assert.deepEqual(synced, { bl: 'b', signature: SIGNATURE, prefix: '/_/custom', locale: 'en', agent: true })
  assert.equal(
    Buffer.from(extension(synced, 'auto', 'UTC', 'id'), 'base64').toString('hex'),
    '08013a02656e4a08042116061013142678048001028a010269649201030a0162e20103555443',
  )
  assert.deepEqual(payload('hello', 'auto', synced, 'turn-1'), {
    querySignature: SIGNATURE,
    variables: {
      input: {
        request: {
          query: { text: 'hello', isZeroStatePrompt: false },
          enableTokenStreaming: true,
          disableQuiz: false,
          clientCapabilities: ['AST', 'MULTI_MODE_PICKER'],
          isAgentChat: true,
          clientTurnId: 'turn-1',
          identifiers: {},
          isTemporaryChat: true,
          userSelectedFeatureMode: 'FEATURE_MODE_REMY',
          requestedModeCategory: 'MODE_CATEGORY_AUTO',
          requestedThinkingLevel: 'THINKING_LEVEL_EXTENDED',
        },
        clientTurnId: 'turn-1',
      },
      turnConnections: [],
      sidebarConnections: [],
      isAgentDirectMessage: false,
    },
  })
  const fallback = sessionFromPage('<html lang="vi"><script>window.WIZ_global_data = {"TSDtV":"{\\"flags\\":{\\"45829880\\":false}}"};</script>')
  assert.equal(fallback.signature, '2//jkyLeqbh5nmFyM/1TSaWdaQv9jYNtCq858xN60Xi+M=')
  assert.equal(fallback.bl, 'boq_gemini-web-uiserver_20261120.16_p0')
  assert.equal(fallback.locale, 'vi')
})

test('AGX decoding handles split XSSI, escaped strings, object streams, AST text and a shorter terminal snapshot', () => {
  const ast = {
    data: {
      generate: {
        phase: 'RUNNING',
        conversation: { id: 'c_ast' },
        turn: {
          response: {
            selectedParsedResponse: {
              constrainedChildren: [
                { __typename: 'Ignored', id: 'not text', displayText: 'First \\"line" 🌱' },
                { contents: [{ text: { markdown: 'Second' } }], url: 'not text' },
              ],
            },
            modelAttributionName: 'Website model',
          },
        },
      },
    },
  }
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
  const replaced = emptyAnswer()
  for (const [phase, text, held] of [
    ['RUNNING', 'I will search for the release notes.', undefined],
    ['RUNNING', 'The limit'],
    ['RUNNING', 'The limit is 20.'],
    ['RUNNING', 'The limit', 'The limit is 20.'],
    ['COMPLETED', '', 'The limit is 20.'],
    ['COMPLETED', 'The limit'],
  ] as const) {
    summarize([frame(phase, text)], replaced)
    assert.equal(replaced.text, held ?? text, 'a later snapshot replaces the text, unless it is only its beginning and the turn goes on')
  }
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
  for (const code of ['3', '400', 'INVALID_ARGUMENT', 'BAD_USER_INPUT', 'GRAPHQL_VALIDATION_FAILED']) assert.equal(isWrongRequest(code), true, code)
  assert.equal(errorCode({ message: 'not a code' }), 'UNKNOWN')
  assert.equal(isXsrf400('XsrfException: expired'), true)
  assert.equal(isXsrf400(")]}'\n" + JSON.stringify([{ error: { details: [{ '@type': 'type.googleapis.com/fava.request.XsrfData' }] } }])), true)
  assert.equal(isXsrf400('{"error":{"message":"query failed"}}'), false)
})
