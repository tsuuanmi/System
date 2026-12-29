/** `bin/gateway.ts` run as its own process, with a stand-in for `llama-server` on loopback: what a device gets, who gets it, and what is written. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { settingsOf } from '../src/gateway.ts'
import { INITIALIZE, post, type Form } from './support/client.ts'

const PROGRAM = join(import.meta.dirname, '..', 'bin', 'gateway.ts')
/** Lets SIGUSR2 stand for the time limit of ten minutes: no other time ends a question. */
const CLOCK = `data:text/javascript,${encodeURIComponent(`
  const real = AbortSignal.timeout
  AbortSignal.timeout = (ms) => {
    if (ms !== 600000) return real(ms)
    const limit = new AbortController()
    process.once('SIGUSR2', () => limit.abort(new DOMException('late', 'TimeoutError')))
    return limit.signal
  }
`)}`
const sha = (token: string) => `sha256:${createHash('sha256').update(token).digest('hex')}`
const TOKENS = { laptop: 'invented-token-of-the-laptop', tablet: 'invented-token-of-the-tablet', old: 'invented-token-past-its-day' }
const device = (name: keyof typeof TOKENS, until = '2999-12-31') => ({ name, tools: ['model_ask'], token: sha(TOKENS[name]), until })
const QUESTION = { system: 'invented-system', prompt: 'invented-prompt', max_tokens: 100 }

/** Starts the program on `settings`, a file's text or what it holds, and gathers what it writes. */
function start(t: TestContext, settings: unknown, env: NodeJS.ProcessEnv = {}) {
  const home = mkdtempSync(join(tmpdir(), 'system-gateway-'))
  const file = join(home, 'settings.json')
  writeFileSync(file, typeof settings === 'string' ? settings : JSON.stringify(settings))
  // A proxy that is not there: a question that would go to one fails.
  const child = spawn(process.execPath, ['--import', CLOCK, PROGRAM, file], {
    cwd: home,
    env: { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://127.0.0.1:9', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const wrote = { out: '', err: '' }
  child.stdout.setEncoding('utf8').on('data', (text) => (wrote.out += text))
  child.stderr.setEncoding('utf8').on('data', (text) => (wrote.err += text))
  const closed = once(child, 'close').then(([code]) => code as number | null)
  t.after(async () => {
    child.kill('SIGKILL')
    await closed
    rmSync(home, { recursive: true, force: true })
  })
  return { home, file, child, wrote, closed }
}

async function until<T>(what: string, ready: () => T | undefined, ms = 60_000): Promise<NonNullable<T>> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
    const value = ready()
    if (value) return value
  }
  throw new Error(`not in ${ms} ms: ${what}`)
}

type Answer = (response: ServerResponse) => void
const json =
  (status: number, body: unknown): Answer =>
  (response) =>
    void response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
/** An answer as `llama-server` gives it. */
const completion = (content: unknown, finish_reason = 'stop') => ({
  choices: [{ finish_reason, index: 0, message: { role: 'assistant', content } }],
  created: 1767225600,
  model: 'invented-model',
  system_fingerprint: 'b1-invented',
  object: 'chat.completion',
  usage: { completion_tokens: 3, prompt_tokens: 9, total_tokens: 12 },
  id: 'chatcmpl-invented',
})
const refused = (status: number, type: string) => json(status, { error: { code: status, message: 'invented-reason of invented-prompt', type } })

/** The program beside a stand-in for the model server, which answers each question with `model.answer` and notes it. */
async function site(t: TestContext, devices: object[] = [device('laptop')], env?: NodeJS.ProcessEnv) {
  const model = { answer: json(200, completion('invented-answer')) as Answer, asked: [] as { url: string; body: any; response: ServerResponse }[] }
  const llama = createServer(async (incoming: IncomingMessage, response) => {
    let body = ''
    for await (const part of incoming.setEncoding('utf8')) body += part
    model.asked.push({ url: `${incoming.method} ${incoming.url}`, body: JSON.parse(body), response })
    model.answer(response)
  })
  await once(llama.listen(0, '127.0.0.1'), 'listening')
  const stop = () => {
    llama.close()
    llama.closeAllConnections()
  }
  t.after(stop)
  const program = start(t, { listen: { address: '127.0.0.1', port: 0 }, model: `http://127.0.0.1:${(llama.address() as AddressInfo).port}`, devices }, env)
  const port = await until('the program listens', () => /^gateway: listens on port (\d+)$/m.exec(program.wrote.err)?.[1])
  const url = `http://127.0.0.1:${port}/mcp`
  const ask = async (token: string | undefined = TOKENS.laptop, question: unknown = QUESTION, signal?: AbortSignal, form?: Form) => {
    const { status, message } = await post(url, token, 'tools/call', { name: 'model_ask', arguments: question }, signal, form)
    return { status, result: message?.result }
  }
  const lines = () =>
    program.wrote.out
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  return { ...program, port, url, model, stop, ask, lines }
}

test('a device lists one tool, model_ask, and its call gives the text, the model and the finish of the model server', { timeout: 120_000 }, async (t) => {
  const { url, model, ask } = await site(t)
  assert.equal((await post(url, TOKENS.laptop, 'initialize', INITIALIZE)).status, 200)
  const { tools } = (await post(url, TOKENS.laptop, 'tools/list')).message!.result
  assert.deepEqual(
    tools.map((tool: any) => tool.name),
    ['model_ask'],
  )
  const { max_tokens } = tools[0].inputSchema.properties
  assert.deepEqual([max_tokens.type, max_tokens.minimum, max_tokens.maximum], ['integer', 1, 8192])

  for (const [text, finish] of [
    ['a whole answer, đủ', 'stop'],
    ['an answer cut', 'length'],
  ] as const) {
    model.answer = json(200, completion(text, finish))
    const { result } = await ask(TOKENS.laptop, { ...QUESTION, max_tokens: 8192 })
    const given = { text, model: 'invented-model', finish }
    assert.deepEqual(result.structuredContent, given)
    assert.deepEqual(
      result.content.map((part: any) => [part.type, JSON.parse(part.text)]),
      [['text', given]],
    )
  }
  assert.deepEqual(
    [model.asked[0]!.url, model.asked[0]!.body],
    [
      'POST /v1/chat/completions',
      {
        messages: [
          { role: 'system', content: 'invented-system' },
          { role: 'user', content: 'invented-prompt' },
        ],
        max_tokens: 8192,
        stream: false,
      },
    ],
  )
})

test('the program listens on the address of its settings and on no other of the machine', { timeout: 120_000 }, async (t) => {
  const { port } = await site(t)
  const reached = (host: string) =>
    new Promise<boolean>((done) => {
      const socket = connect({ port: Number(port), host })
      socket.once('connect', () => (socket.destroy(), done(true))).once('error', () => done(false))
    })
  assert.equal(await reached('127.0.0.1'), true)
  assert.equal(await reached('::1'), false)
  // Linux routes all of 127/8 to the loopback, also where there is no IPv6.
  if (process.platform === 'linux') assert.equal(await reached('127.0.0.2'), false)
})

test('a request without the token of an entry, or past its last day, is answered 401 before its body is read, and the model server is not asked', {
  timeout: 120_000,
}, async (t) => {
  // A zone whose day is not that of UTC now, and does not end while the test runs: the last day is one of the time zone of the program.
  const TZ = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Etc/GMT+12'
  const day = (days: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(Date.now() + days * 86_400_000)
  const { port, model, ask } = await site(t, [device('laptop', day(0)), device('old', day(-1))], { TZ })
  for (const [what, token] of [
    ['none', undefined],
    ['a wrong one', 'invented-token-of-nobody'],
    ['the hash', sha(TOKENS.laptop)],
    ['one past its last day', TOKENS.old],
  ] as const) {
    // The body is announced and never sent: an answer comes all the same.
    const sent = request({
      port,
      host: '127.0.0.1',
      path: '/mcp',
      method: 'POST',
      headers: { 'content-length': 1000, 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    })
    sent.setTimeout(30_000, () => sent.destroy(new Error('no answer before the body')))
    sent.flushHeaders()
    const [response] = (await once(sent, 'response')) as [IncomingMessage]
    sent.on('error', () => {}).destroy()
    assert.equal(response.statusCode, 401, what)
  }
  assert.deepEqual(model.asked, [])
  assert.equal((await ask()).status, 200, 'the last day holds')
  assert.equal(model.asked.length, 1)
})

test('a fault is busy, too_long or failed, in a text of its own that repeats nothing of the question or of the model server', {
  timeout: 120_000,
}, async (t) => {
  const { url, model, stop, ask, lines } = await site(t, [device('laptop'), device('tablet')])
  const fault = async (what: string, kind: string, token?: string, question?: unknown) => {
    const { result } = await ask(token, question)
    assert.equal(result.isError, true, what)
    const [{ text }, ...more] = result.content
    assert.deepEqual([text.split(':')[0], more], [kind, []], what)
    assert.doesNotMatch(JSON.stringify(result), /invented/, what)
  }
  for (const [what, kind, answer] of [
    ['it loads its model', 'busy', refused(503, 'unavailable_error')],
    ['it has too much to do', 'busy', refused(429, 'rate_limit_error')],
    ['the text does not fit', 'too_long', refused(400, 'exceed_context_size_error')],
    ['another refusal', 'failed', refused(400, 'invalid_request_error')],
    ['an error', 'failed', refused(500, 'server_error')],
    ['an error with a whole answer', 'failed', json(500, completion('invented-answer'))],
    ['no JSON', 'failed', (response) => void response.end('invented-text')],
    ['no answer in it', 'failed', json(200, { ...completion(''), choices: [] })],
    ['no text in it', 'failed', json(200, completion(null))],
    ['a longer answer than is read', 'failed', json(200, completion('x'.repeat(4 * 1024 * 1024)))],
    [
      'it goes away in the middle',
      'failed',
      (response) => (response.writeHead(200, { 'content-length': 1000 }).write('{"invented"'), setTimeout(() => response.destroy(), 50)),
    ],
    ['it sends the question elsewhere', 'failed', (response) => void response.writeHead(307, { location: '/elsewhere' }).end()],
  ] as [string, string, Answer][]) {
    model.answer = answer
    await fault(what, kind)
  }
  assert.ok(
    model.asked.every(({ url }) => url === 'POST /v1/chat/completions'),
    'no redirect is followed',
  )

  const before = model.asked.length
  for (const question of [
    {},
    { ...QUESTION, max_tokens: 8193 },
    { ...QUESTION, max_tokens: 0 },
    { ...QUESTION, prompt: 1 },
    { ...QUESTION, 'invented-field': 1 },
  ])
    await fault('it does not fit the schema', 'failed', TOKENS.laptop, question)
  // What is no call by the protocol does not reach the tool.
  const { text, message } = await post(url, TOKENS.laptop, 'tools/call', { name: 'model_ask', arguments: 'invented-prompt' })
  assert.equal(message!.error.code, -32602)
  assert.doesNotMatch(text, /invented/)
  assert.equal(model.asked.length, before)
  await until('a line for each call before it', () => lines().length >= before + 5)
  assert.equal(lines().length, before + 5)

  model.answer = () => {}
  const first = ask()
  const { response } = await until('the first question is asked', () => model.asked[before])
  await fault('it works on a question of another device', 'busy', TOKENS.tablet)
  assert.equal(model.asked.length, before + 1)
  json(200, completion('late'))(response)
  assert.equal((await first).result.structuredContent.text, 'late')

  stop()
  await fault('nothing answers at its address', 'busy')
})

test('the request to the model server ends when the client goes away and at the time limit, and the next question is answered', {
  timeout: 120_000,
}, async (t) => {
  const { child, model, ask, lines } = await site(t)
  const answers = model.answer
  // In each form of a request, held before the answer begins, and in the middle of it.
  for (const form of ['2025', '2026-07-28'] as const)
    for (const hold of [() => {}, (response: ServerResponse) => void response.writeHead(200).write('{')])
      for (const end of ['gone', 'failed']) {
        model.answer = hold
        model.asked.length = 0
        const client = new AbortController()
        const asked = ask(TOKENS.laptop, QUESTION, client.signal, form).catch(() => undefined)
        const { response } = await until('the question is asked', () => model.asked[0])
        let closed = false
        response.once('close', () => (closed = true))
        if (end === 'gone') client.abort()
        else child.kill('SIGUSR2')
        await until(`the request to the model server ends: ${form}, ${end}`, () => closed)
        const { result } = (await asked) ?? {}
        if (end === 'failed') assert.match(result.content[0].text, /^failed: /)
        model.answer = answers
        await until('the end is written', () => lines().at(-1)?.outcome === end)
        const next = (await ask(TOKENS.laptop, QUESTION, undefined, form)).result
        assert.equal(next.structuredContent?.text, 'invented-answer', `${form}, ${end}`)
        // The SDK names the server in an answer to the stateless form alone: the request was taken as what it is sent for.
        assert.equal(next._meta?.['io.modelcontextprotocol/serverInfo']?.name, form === '2025' ? undefined : 'model')
        await until('the answer is written', () => lines().at(-1)?.outcome === 'answered')
      }
})

test('the program writes a line for each question with sizes and the outcome, and no text, token or hash anywhere', { timeout: 120_000 }, async (t) => {
  const { home, file, wrote, model, ask, lines } = await site(t)
  const settings = readFileSync(file, 'utf8')
  await ask(TOKENS.laptop, { ...QUESTION, prompt: 'invented đủ 🙂' })
  await ask('invented-token-of-nobody')
  model.answer = refused(503, 'unavailable_error')
  await ask()
  model.answer = refused(500, 'server_error')
  await ask()
  await ask(TOKENS.laptop, { ...QUESTION, system: 1 })
  await until('four lines', () => lines().length >= 4)
  const sizes = { name: 'laptop', tool: 'model_ask', system: 15, prompt: 15 }
  assert.deepEqual(
    lines().map(({ time, seconds, ...rest }) => {
      assert.equal(new Date(time).toISOString(), time)
      assert.ok(typeof seconds === 'number' && seconds >= 0 && seconds < 120)
      return rest
    }),
    [
      { ...sizes, prompt: 13, answer: 15, outcome: 'answered' },
      { ...sizes, answer: 0, outcome: 'busy' },
      { ...sizes, answer: 0, outcome: 'failed' },
      { ...sizes, system: 0, answer: 0, outcome: 'failed' },
    ],
  )
  assert.match(wrote.err, /^gateway: listens on port \d+\n$/)
  assert.doesNotMatch(wrote.out, /invented|sha256|[0-9a-f]{64}/)
  assert.deepEqual([readdirSync(home), readFileSync(file, 'utf8')], [['settings.json'], settings])
})

test('the program goes on answering when what reads its lines goes away', { timeout: 120_000 }, async (t) => {
  const { child, ask } = await site(t)
  child.stdout.destroy()
  for (let asked = 0; asked < 3; asked++) assert.equal((await ask()).result.structuredContent.text, 'invented-answer')
})

test('settings that do not fit end the program with exit code 2, and an address it cannot have with 1, each with a reason without a value of them', {
  timeout: 120_000,
}, async (t) => {
  const laptop = device('laptop')
  const good = { listen: { address: '127.0.0.1', port: 0 }, model: 'http://127.0.0.1:1', devices: [laptop] }
  const everybody = 'listen.address is one IP address of this machine, not one that listens for everybody'
  const loopback = 'model is the address of a server on loopback with nothing after its port, as http://127.0.0.1:8080'
  const listen = (address: unknown) => ({ ...good, listen: { address, port: 0 } })
  // The kinds of fault, each on the program: whatever is refused ends it in one way.
  const kinds: [unknown, string][] = [
    [`{"invented": ${TOKENS.laptop}`, 'the file is not JSON'],
    [{ ...good, invented: 1 }, 'it has a setting that is not listen, model or devices'],
    [listen('0.0.0.0'), everybody],
    [{ ...good, model: 'http://192.0.2.1:1' }, loopback],
    [{ ...good, devices: [laptop, { ...device('tablet'), name: 'laptop' }] }, 'two devices have one name'],
    [{ ...good, devices: [laptop, { ...laptop, name: 'tablet' }] }, 'two devices have one token'],
  ]
  const usage = 'usage: node packages/mcp/bin/gateway.ts <settings file>'
  await Promise.all([
    ...kinds.map(async ([settings, why]) => {
      const { child, wrote, closed } = start(t, settings)
      // One that starts all the same is ended, and has no exit code.
      child.stderr.on('data', () => wrote.err.includes('listens on port') && child.kill('SIGKILL'))
      assert.deepEqual([await closed, wrote], [2, { out: '', err: `gateway: ${why}\n` }], why)
    }),
    ...(
      [
        [[], usage],
        [['a', 'b'], usage],
        [['/nonexistent/invented'], 'the file cannot be read'],
      ] as const
    ).map(async ([args, why]) => {
      const child = spawn(process.execPath, [PROGRAM, ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
      const [text, [code]] = await Promise.all([child.stderr.setEncoding('utf8').toArray(), once(child, 'close')])
      assert.deepEqual([code, text.join('')], [2, `gateway: ${why}\n`])
    }),
  ])

  assert.deepEqual(settingsOf(good), good)
  for (const model of ['http://127.0.0.2:8080', 'http://[::1]:8080/']) assert.equal(settingsOf({ ...good, model }).model, model)
  const cases: [unknown, string][] = [
    [[], 'the file holds no list of settings'],
    [{ ...good, listen: undefined }, 'listen is an address and a port'],
    [{ ...good, listen: { ...good.listen, invented: 1 } }, 'listen has a setting that is not address or port'],
    [{ ...good, listen: { address: '127.0.0.1', port: 65536 } }, 'listen.port is a whole number from 0 to 65535'],
    ...[undefined, '', '0', 'localhost', '::', '0:0::0', '::ffff:0.0.0.0', '::%lo'].map((address): [unknown, string] => [listen(address), everybody]),
    ...[
      undefined,
      '127.0.0.1:1',
      'https://127.0.0.1:1',
      'http://localhost:1',
      'http://127.0.0.1.invented.example:1',
      'http://[2001:db8::1]:1',
      'http://invented@127.0.0.1:1',
      'http://127.0.0.1:1/invented',
      'http://127.0.0.1:1/?invented',
    ].map((model): [unknown, string] => [{ ...good, model }, loopback]),
    [{ ...good, devices: undefined }, 'devices is a list'],
    [{ ...good, devices: [{ ...laptop, invented: 1 }] }, 'devices[0] has a setting that is not name, tools, token or until'],
    ...[undefined, 'model_ask', [], ['model_ask', 'invented']].map((tools): [unknown, string] => [
      { ...good, devices: [{ ...laptop, tools }] },
      'devices[0].tools is a list of model_ask and nothing else',
    ]),
    // One of the rules shared with the row, whose own test holds the rest.
    [{ ...good, devices: [{ ...laptop, token: TOKENS.laptop }] }, 'devices[0].token is sha256: and 64 hex digits in lower case'],
  ]
  for (const [settings, why] of cases) assert.throws(() => settingsOf(settings), { message: why }, JSON.stringify(settings))

  // Settings that fit, for an address that is taken: another exit code, for whoever starts it to try again.
  const { port } = await site(t)
  const second = start(t, { ...good, listen: { address: '127.0.0.1', port: Number(port) } })
  assert.deepEqual([await second.closed, second.wrote.err], [1, 'gateway: it cannot listen: EADDRINUSE\n'])
})

test('a body over 4 MiB is refused and one of 4 MiB is not', { timeout: 120_000 }, async (t) => {
  const { url, model } = await site(t)
  const send = (bytes: number) => {
    const body = (prompt: string) =>
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'model_ask', arguments: { ...QUESTION, prompt } } })
    return fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKENS.laptop}` },
      body: body('x'.repeat(bytes - body('').length)),
    })
  }
  const limit = 4 * 1024 * 1024
  assert.equal((await send(limit + 1)).status, 413)
  assert.equal(model.asked.length, 0)
  assert.match(await (await send(limit)).text(), /invented-answer/)
})
