/**
 * Turns on another machine: the real program (`bin/website-machine.ts`) in another home of this machine, called through the
 * stand-in for `ssh`, against a website on localhost that is told whether the Host or the other machine asks.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, describe, test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { Worker, WorkerRequest, WorkerResult } from '@system/work'
import { processes } from '../../work/tests/support/worker-contract.ts'
import { museWorkers } from '../src/providers/muse/index.ts'
import { envelope } from '../src/providers/kimi/protocol.ts'
import { ANSWER_BYTES, PARTING_MS } from '../src/remote.ts'
import { json, websites } from './support/websites.ts'

const checkout = resolve(import.meta.dirname, '..', '..', '..')
const program = join(import.meta.dirname, '..', 'bin', 'website-machine.ts')
/** What `docs/other-machine.md` says a turn there may last once its connection has ended. */
const ENDS_MS = 15_000
/** What a loaded machine may add to the start and the end of a process. */
const SPARE_MS = 10_000
const BOUND = { timeout: 300_000 }

/** Where the stand-in for ssh is, first on the PATH of this process, with the plan of each machine beside it. */
const bin = mkdtempSync(join(tmpdir(), 'website-ssh-'))
const path = process.env.PATH
before(() => {
  symlinkSync(join(checkout, 'packages', 'work', 'tests', 'fixtures', 'ssh.mjs'), join(bin, 'ssh'))
  process.env.PATH = `${bin}:${path}`
})
after(() => {
  process.env.PATH = path
  rmSync(bin, { recursive: true, force: true })
})

const request = (more: Partial<WorkerRequest> = {}): WorkerRequest => ({
  work: 'w-1',
  attempt: `machine-${randomUUID()}/a-1`,
  step: 'idea',
  produces: 'text',
  instructions: 'Name one idea.',
  signal: new AbortController().signal,
  ...more,
})
async function until(done: () => boolean, what: string, ms = 20_000): Promise<void> {
  for (const end = performance.now() + ms; !done(); await delay(50)) if (performance.now() > end) assert.fail(`${what} did not happen within ${ms / 1000} s`)
}
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

let machines = 0
/** The website of `row`, whose turn goes as `turn` says, and its Account in the Host and on another machine. */
async function visit(
  t: TestContext,
  row: string,
  turn: (res: ServerResponse) => unknown = websites[row]!.succeeds,
  first = websites[row]!.before,
  credential = websites[row]!.credential,
) {
  const site = websites[row]!
  const asked: { path: string; from: string; ended: boolean; headers: IncomingHttpHeaders; body: string }[] = []
  const server = createServer((req: IncomingMessage, res) => {
    const { 'x-from': from, ...headers } = req.headers
    const one = { path: req.url!, from: String(from), ended: false, headers, body: '' }
    asked.push(one)
    res.on('close', () => {
      one.ended = true
    })
    req
      .setEncoding('utf8')
      .on('data', (chunk) => {
        one.body += chunk
      })
      .on('end', () => (req.url === site.turn ? turn(res) : first(req.url!, res)))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(
    () =>
      new Promise<void>((done) => {
        server.closeAllConnections()
        server.close(() => done())
      }),
  )
  const website = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const host = `studio-${++machines}`
  const home = join(bin, `${host}.home`)
  mkdirSync(home)
  const [seen, log] = [join(home, 'seen'), join(bin, `${host}.log`)]
  const lines = (file: string): any[] =>
    existsSync(file)
      ? readFileSync(file, 'utf8')
          .split('\n')
          .slice(0, -1)
          .map((line) => JSON.parse(line))
      : []
  const env = { WEBSITE: website, SEEN: seen, NODE_OPTIONS: `--import=${join(import.meta.dirname, 'fixtures', 'elsewhere.mjs')}` }
  const plan = (faults: object = {}, more: object = {}) => writeFileSync(join(bin, `${host}.json`), JSON.stringify({ home, faults, env: { ...env, ...more } }))
  plan()
  const machine = { name: 'studio', ssh: `checks@${host}`, checkout, node: process.execPath }
  const make = (more: object, config: object = {}) =>
    site.workers(
      { ...config, accounts: [{ ...site.account, ...more }] },
      {
        credentials: {
          async resolve() {
            return { value: credential }
          },
        },
        fetch: (input, init) => {
          const { pathname, search } = new URL(String(input))
          const headers = new Headers(init?.headers)
          headers.set('x-from', 'host')
          return fetch(`${website}${pathname}${search}`, { ...init, headers })
        },
      },
    )[0]!
  return {
    asked,
    plan,
    env,
    turns: () => asked.filter((one) => one.path === site.turn),
    here: (config?: object) => make({}, config),
    there: (config?: object) => make({ machine }, config),
    /** The calls of ssh, and the processes of the program. */
    calls: () => lines(log),
    programs: () => lines(seen),
    /** The program has read the ID of the chat of its turn (`fixtures/elsewhere.mjs`). */
    hasRead: () => existsSync(`${seen}.read`),
  }
}
/**
 * A request to the website without what differs between any two sends: random IDs, the time of sending, the header of
 * Gemini that holds a random ID, and the length of the body, which has a digit less when that time ends in 0.
 */
const sent = ({ headers: { 'x-goog-ext-525001261-bin': _, 'content-length': __, ...headers }, body }: { headers: IncomingHttpHeaders; body: string }) => ({
  headers,
  body: body.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, 'an ID').replace(/"create_time":[0-9.]+/g, '"create_time":0'),
})
/** A result without what differs between any two runs. */
const same = ({ usage: _, quota, ...result }: WorkerResult) => ({ ...result, ...(quota ? { quota: { ...quota, observedAt: 'then' } } : {}) })

describe('each row', { concurrency: 4 }, () => {
  for (const row of Object.keys(websites)) {
    test(`${row}: a turn on another machine gives the result of a turn in the Host`, BOUND, async (t) => {
      const site = await visit(t, row)
      const step = request({ instructions: 'Nêu một ý tưởng — 「名前」 🙂, "quoted".' })
      const here = await site.here().run(step)
      assert.equal(here.status, 'succeeded', here.reason)
      const turns = site.turns().map(sent)
      const requests = site.asked.splice(0).map(({ path }) => path)
      assert.deepEqual(same(await site.there().run(step)), same(here))
      assert.deepEqual(
        site.asked.map(({ path }) => path),
        requests,
      )
      assert.deepEqual(site.turns().map(sent), turns)
      assert.ok(
        site.asked.every(({ from }) => from === 'elsewhere'),
        'no request comes from the Host',
      )
    })

    test(`${row}: a turn that fails on another machine fails as it does in the Host`, BOUND, async (t) => {
      const { quota, hangs } = websites[row]!
      const status = (code: number) => (res: ServerResponse) => res.writeHead(code).end()
      const ends: [string, WorkerResult['unavailable'], (res: ServerResponse) => unknown][] = [
        ['signed out', 'signed-out', status(401)],
        ['a usage limit', 'quota', quota ?? status(429)],
        ['a server fault', 'overloaded', status(500)],
        ['a text too long', 'too-long', status(413)],
        ['a connection that failed', 'overloaded', (res) => res.destroy()],
        [
          'a connection that broke off',
          'overloaded',
          (res) => {
            hangs(res)
            setTimeout(() => res.destroy(), 100)
          },
        ],
        ['a request refused as wrong', undefined, status(422)],
      ]
      let end!: (res: ServerResponse) => unknown
      const site = await visit(t, row, (res) => end(res))
      for (const [what, unavailable, how] of ends) {
        end = how
        const here = await site.here().run(request())
        assert.deepEqual([here.status, here.unavailable], ['failed', unavailable], `${what}: ${here.reason}`)
        if (row === 'deepseek-website' && unavailable === 'quota') assert.ok(here.quota, 'the refusal gives a reading')
        assert.deepEqual(same(await site.there().run(request())), same(here), what)
      }
    })
  }
})

test('where a step asks for a report, a short text without a quotation ends on another machine as it does in the Host', BOUND, async (t) => {
  const message = (text: string) => ({
    message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: [text] }, status: 'finished_successfully' },
    conversation_id: 'c_standin',
  })
  let texts: string[] = []
  const site = await visit(t, 'chatgpt-website', (res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end(`${texts.map((text) => `data: ${JSON.stringify(message(text))}\n\n`).join('')}data: [DONE]\n\n`)
  })
  const step = request({ stepInstructions: 'Give each quotation with its Source: address.' })
  const report = 'The limit is 20.\n\n> at most 20 events'
  const short = 'That is the full report.'
  for (const [given, status, text] of [
    [[short], 'failed', undefined],
    [[report, short], 'succeeded', report],
  ] as const) {
    texts = [...given]
    const here = await site.here().run(step)
    assert.deepEqual([here.status, here.text], [status, text], here.reason)
    assert.deepEqual(same(await site.there().run(step)), same(here))
  }
})

test('a machine that is away, or speaks another protocol, fails the Attempt as overloaded, names the machine and sends nothing', BOUND, async (t) => {
  const site = await visit(t, 'chatgpt-website')
  for (const [fault, reason] of [
    ['down', 'the machine studio: it did not answer hello; the turn was not sent'],
    [{ patch: { protocol: 99 } }, 'the machine studio: it speaks protocol 99, and this Host 1; the turn was not sent'],
  ] as const) {
    site.plan({ hello: fault })
    const result = await site.there().run(request())
    assert.deepEqual([result.status, result.unavailable, result.reason], ['failed', 'overloaded', reason])
  }
  assert.deepEqual([site.asked, site.calls().map((call) => call.request)], [[], ['hello', 'hello']])
})

/** The deletion of the chat hangs too, so a turn that waits for it without a limit is seen. */
const stuck = (path: string, res: ServerResponse) => (path.endsWith('/DeleteChat') ? undefined : websites['kimi-website']!.before(path, res))
const lost = { status: 'failed', unavailable: 'overloaded', reason: 'the machine studio: it did not answer turn; the request was not repeated' }
const stops: [string, (worker: Worker, step: WorkerRequest, cancel: AbortController, unnamed: Worker) => unknown, object][] = [
  [
    'its connection is lost',
    (_, step) => {
      const [ssh, ...others] = processes({ request: step })
      assert.deepEqual(others, [])
      process.kill(ssh!, 'SIGKILL')
    },
    lost,
  ],
  ['another Host settles the Attempt', async (worker, step) => assert.equal(await worker.settle!(step.attempt, { work: 'w-1', step: 'idea' }), true), lost],
  [
    'another Host, whose Account names no machine, settles the Attempt',
    async (_, step, __, unnamed) => {
      assert.equal(await unnamed.settle!(step.attempt, { work: 'w-1', step: 'idea' }), true)
      assert.deepEqual(processes({ request: step }), [], 'the ssh is left')
    },
    lost,
  ],
  [
    'the Attempt is cancelled',
    (_, __, cancel) => cancel.abort(),
    { status: 'cancelled', unavailable: undefined, reason: 'cancelled; the website request was stopped' },
  ],
]
/** The program as a connection starts it, with a stdin that the test holds and a stdout that nobody reads. */
function unread(t: TestContext, env: Record<string, string>) {
  const child = spawn(process.execPath, [program], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] })
  t.after(() => {
    child.kill('SIGKILL')
    child.stdout.destroy()
  })
  child.stdin.on('error', () => {})
  return child
}

describe('the end of a turn', { concurrency: 5 }, () => {
  test('the program ends within 15 s of the limit of its turn when nobody reads its long answer', BOUND, async (t) => {
    const { credential, hangs } = websites['kimi-website']!
    // Far more than a pipe holds, so the last write never finishes.
    const site = await visit(t, 'kimi-website', (res) => {
      hangs(res)
      res.write(envelope({ op: 'append', mask: 'block.text.content', block: { id: '10', text: { content: 'A'.repeat(4 * 1024 * 1024) } } }))
    })
    const child = unread(t, site.env)
    // Longer than the program waits for a request, so one that keeps that time for the turn is seen.
    const limitMs = 31_000
    const started = performance.now()
    child.stdin.end(
      JSON.stringify({
        request: 'turn',
        row: 'kimi-website',
        account: {},
        credential,
        limitMs,
        mode: 'k28-instant',
        text: 'Name one idea.',
        asksReport: false,
      }),
    )
    await until(() => child.exitCode !== null, 'the end of the program', limitMs + PARTING_MS + SPARE_MS)
    assert.ok(performance.now() - started >= limitMs + PARTING_MS)
    assert.deepEqual([child.exitCode, site.turns().length, site.asked.at(-1)!.path.split('/').at(-1)], [1, 1, 'DeleteChat'])
  })

  test('the program ends within 30 s when its stdin is never closed', BOUND, async (t) => {
    const site = await visit(t, 'kimi-website')
    const child = unread(t, site.env)
    child.stdin.write('{"request":')
    await until(() => child.exitCode !== null, 'the end of the program', 30_000 + SPARE_MS)
    assert.deepEqual([child.exitCode, site.asked], [1, []])
  })

  for (const [how, stop, expected] of stops)
    test(`a turn on another machine ends there within the stated time once ${how}, and is not sent again`, BOUND, async (t) => {
      const site = await visit(t, 'kimi-website', websites['kimi-website']!.hangs, stuck)
      const cancel = new AbortController()
      const step = request({ signal: cancel.signal })
      const worker = site.there()
      const running = worker.run(step)
      await until(() => site.turns().length === 1, 'the turn')
      await until(site.hasRead, 'the reading of the chat to delete')
      const { pid } = site.programs().at(-1)
      const stopped = performance.now()
      await stop(worker, step, cancel, site.here())
      const { status, unavailable, reason } = await running
      assert.deepEqual({ status, unavailable, reason }, expected)
      assert.ok(alive(pid), 'the program deletes the chat it made')
      await until(() => site.turns()[0]!.ended && !alive(pid), 'the end of the turn there', ENDS_MS - (performance.now() - stopped))
      assert.deepEqual([site.turns().length, site.asked.at(-1)!.path.split('/').at(-1)], [1, 'DeleteChat'])
    })
})

test('the time limit of the row ends a turn on another machine with the result it has in the Host', BOUND, async (t) => {
  const site = await visit(t, 'kimi-website', websites['kimi-website']!.hangs)
  const config = { timeoutMinutes: 0.2 }
  const [here, there] = await Promise.all([site.here(config).run(request()), site.there(config).run(request())])
  assert.deepEqual([here.status, here.unavailable, here.reason], ['failed', 'overloaded', 'the website request timed out; the request was not repeated'])
  assert.deepEqual(same(there), same(here))
  assert.ok(there.usage!.durationMs! < 12_000 + ENDS_MS)
  assert.deepEqual(
    site
      .turns()
      .map(({ from, ended }) => `${from} ${ended}`)
      .sort(),
    ['elsewhere true', 'host true'],
  )
  await until(() => !alive(site.programs().at(-1).pid), 'the end of the program', ENDS_MS)
})

test('the login and what the turn learned stay out of every command line, environment, line on stderr and field of the result', BOUND, async (t) => {
  const { credential, succeeds } = websites['kimi-website']!
  const learned = 'contract-kimi-access-token-0123456789'
  const site = await visit(t, 'kimi-website', (res) => succeeds(res, `It says ${credential} and ${learned}.`))
  const clean = (value: unknown, what: string) => {
    for (const secret of [credential, learned]) assert.ok(!JSON.stringify(value).includes(secret), what)
  }
  const result = await site.there().run(request())
  assert.equal(result.text, 'It says [redacted] and [redacted].', result.reason)
  clean(result, 'the result')

  let printed = ''
  const { write } = process.stderr
  process.stderr.write = ((chunk: string) => {
    printed += chunk
    return true
  }) as typeof write
  try {
    site.plan({ turn: 'lost' })
    clean(await site.there().run(request()), 'the result of a lost connection')
  } finally {
    process.stderr.write = write
  }
  assert.match(printed, /^website: studio: turn: connection reset$/m)
  clean(printed, 'stderr of the Host')
  assert.deepEqual([site.calls().length, site.programs().length], [4, 4])
  clean(site.calls(), 'ssh')
  clean(site.programs(), 'the program')

  // An error outside the turn's own calls reaches no handler of them, and Node would print it with all it holds.
  // With `warn`, Node prints a rejection itself and calls no handler of an uncaught exception.
  const warn = { CRASH: 'rejection', NODE_OPTIONS: `${site.env.NODE_OPTIONS} --unhandled-rejections=warn` }
  for (const [crash, more] of [
    ['timer', { CRASH: 'timer' }],
    ['rejection', { CRASH: 'rejection' }],
    ['rejection under warn', warn],
  ] as const) {
    printed = ''
    const turns = site.turns().length
    process.stderr.write = ((chunk: string) => {
      printed += chunk
      return true
    }) as typeof write
    let crashed: WorkerResult
    try {
      site.plan({}, more)
      // A program that goes on after the crash ends with this limit, not with the test's.
      crashed = await site.there({ timeoutMinutes: 0.2 }).run(request())
    } finally {
      process.stderr.write = write
    }
    clean(printed, `stderr of the Host, ${crash}`)
    clean(crashed, `the result of a crash, ${crash}`)
    assert.equal(printed, 'website: studio: turn: no answer (1)\n', crash)
    assert.deepEqual(
      [crashed.status, crashed.unavailable, crashed.reason],
      ['failed', 'overloaded', 'the machine studio: its program ended with exit status 1 on turn; the request was not repeated'],
    )
    assert.equal(site.turns().length, turns + 1, 'the text is sent once')
  }

  // A request that was cut is no JSON, and the error of a parser quotes it.
  for (const input of [credential, JSON.stringify({ request: 'turn', credential, [credential]: 1 })]) {
    const { stdout, stderr, status } = spawnSync(process.execPath, [program], { input, encoding: 'utf8', timeout: 60_000 })
    assert.deepEqual([status, stderr], [0, ''])
    assert.match(JSON.parse(stdout).refused, /^the request is not valid: /)
    // A parser quotes the first characters only.
    assert.ok(!stdout.includes(credential.slice(0, 8)), 'a refusal')
  }
})

/** What the Host stores of a log over 256 KiB (packages/work/docs/run-an-attempt.md): its first 64 KiB, a line with the count left out, and its end. */
const [LOG_BYTES, LOG_HEAD_BYTES] = [256 * 1024, 64 * 1024]

test(
  'a turn on another machine whose stream is longer than the limit on an answer ends as its stream does, and brings the part of its log that the Host stores',
  BOUND,
  async (t) => {
    const text = `Begin. ${'A long answer. '.repeat(16_000)}End.`
    const frame = (at: number, phase: string) =>
      JSON.stringify({
        at,
        data: {
          generate: {
            phase,
            turn: {
              currentTurnIdentifiers: { conversationId: 'c_long' },
              response: {
                selectedResponseId: 'chosen',
                modelResponses: [{ responseId: 'chosen', resolvedModeCategory: 'MODE_LONG', markdownResponse: text }],
              },
            },
          },
        },
      })
    const frames = Math.ceil(ANSWER_BYTES / text.length)
    const streamed = (last: string) => `)]}'\n[${Array.from({ length: frames }, (_, at) => frame(at, at === frames - 1 ? last : 'RUNNING')).join(',')}]`
    let stream = streamed('RUNNING')
    assert.ok(stream.length > ANSWER_BYTES)
    const site = await visit(t, 'gemini-website', (res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(stream))
    const broken = await site.there().run(request())
    assert.deepEqual(
      [broken.status, broken.reason, broken.log?.length],
      ['failed', 'the answer stream ended without a completed turn; the request was not repeated', LOG_BYTES],
    )
    stream = streamed('COMPLETED')
    const there = await site.there().run(request())
    assert.equal(there.status, 'succeeded', there.reason)
    assert.ok(there.text === text, 'the whole text')
    assert.deepEqual([there.model, there.summary], ['MODE_LONG', 'Gemini conversation c_long'])
    // All that came back of the stream is in the log. It is ASCII, so a character is a byte.
    const log = there.log!
    assert.equal(log.length, LOG_BYTES)
    const whole = `requested mode: auto\nreported mode: MODE_LONG\nconversation: c_long\n${stream}`
    const [marker, omitted] = /\n\[(\d+) bytes of the log left out\]\n/.exec(log)!
    const end = log.slice(LOG_HEAD_BYTES + marker.length)
    assert.ok(log.startsWith(whole.slice(0, LOG_HEAD_BYTES) + marker), 'the start of the log')
    assert.ok(whole.endsWith(end), 'the end of the log')
    assert.equal(Number(omitted), whole.length - LOG_HEAD_BYTES - end.length)
  },
)

test(
  'no part of a login value, of a token of the stream or of one the turn learned is left where the log of a turn on another machine is cut',
  BOUND,
  async (t) => {
    // Each is far longer than the lines before the stream and the marker together, so a cut meant for its middle goes through it.
    const secret = (name: string) => Array.from({ length: 32 }, (_, at) => createHash('sha256').update(`${name} ${at}`).digest('hex')).join('')
    const [login, token, learned] = ['login', 'token', 'learned'].map(secret) as [string, string, string]
    const event = (value: object) => `data: ${JSON.stringify(value)}\n\n`
    const { before: first } = websites['chatgpt-website']!
    const answer = event({
      message: { author: { role: 'assistant' }, content: { content_type: 'text', parts: ['A proposal.'] }, status: 'finished_successfully' },
      conversation_id: 'c_standin',
    })
    let stream = ''
    const site = await visit(
      t,
      'chatgpt-website',
      (res) => res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(`${stream}${answer}data: [DONE]\n\n`),
      (path, res) => (path === '/api/auth/session' ? json(res, { accessToken: learned }) : first(path, res)),
      `__Secure-next-auth.session-token=${login}`,
    )
    const field = { [login]: 'echo', [token]: 'resume_token', [learned]: 'echo' }
    for (const [atStart, atEnd] of [
      [login, token],
      [token, learned],
      [learned, login],
    ] as const) {
      const half = login.length / 2
      const start = event({ type: 'pad', pad: 'x'.repeat(LOG_HEAD_BYTES - half - 100) }) + event({ type: 'echo', [field[atStart]!]: atStart })
      const end = event({ type: 'echo', [field[atEnd]!]: atEnd }) + event({ type: 'pad', pad: 'y'.repeat(LOG_BYTES - LOG_HEAD_BYTES - half - 400) })
      stream = start + event({ type: 'pad', pad: 'z'.repeat(LOG_BYTES) }) + end
      const { status, reason, log } = await site.there().run(request())
      assert.equal(status, 'succeeded', reason)
      assert.match(log!, /\n\[\d+ bytes of the log left out\]\n/)
      assert.ok(Buffer.byteLength(log!) <= LOG_BYTES, 'the Host stores the log as it is')
      for (const [name, value] of Object.entries({ login, token, learned })) {
        const left = Array.from({ length: value.length - 19 }, (_, at) => value.slice(at, at + 20)).filter((part) => log!.includes(part))
        assert.equal(left.length, 0, `parts of ${name} are in the log`)
      }
    }
  },
)

test('an answer as long as the limit is taken, with the longest text the Host takes, and a longer one fails saying so', BOUND, async (t) => {
  const text = 'é"'.repeat((256 * 1024) / 3)
  const site = await visit(t, 'chatgpt-website', (res) => websites['chatgpt-website']!.succeeds(res, text))
  // The stand-in pads by characters: the two bytes of each `é` of the text and the log that come back are taken off.
  const { log } = await site.there().run(request())
  const wide = [text, log!].join('').split('é').length - 1
  for (const [over, status] of [
    [0, 'succeeded'],
    [1, 'failed'],
  ] as const) {
    site.plan({ turn: { pad: ANSWER_BYTES - wide + over } })
    const result = await site.there().run(request())
    assert.equal(result.status, status, result.reason)
    if (!over) assert.equal(result.text, text)
    else
      assert.deepEqual([result.unavailable, result.reason], ['overloaded', 'the machine studio: its answer to turn was too long; the request was not repeated'])
  }
})

test('the email of an Account is asked from the machine of its turns', BOUND, async (t) => {
  let session: object = { accessToken: 'contract-access-token-0123456789', user: { email: 'one@example.org' } }
  const site = await visit(t, 'chatgpt-website', undefined, (_, res) => json(res, session))
  const ask = () => site.there().account!.ask!(new AbortController().signal)
  assert.deepEqual(await ask(), { email: 'one@example.org' })
  session = {}
  assert.deepEqual(await ask(), { signedOut: true })
  assert.deepEqual(
    site.asked.map(({ path, from }) => `${from} ${path}`),
    Array(2).fill('elsewhere /api/auth/session'),
  )
  site.plan({ hello: 'down' })
  assert.deepEqual([await ask(), site.asked.length], [{}, 2], 'a machine that is away leaves it unknown')
})

test('a row refuses a machine with a missing or unknown field and names it, and the Muse row refuses a machine', () => {
  const machine = { name: 'studio', ssh: 'system-studio', checkout: '/System', node: '/node' }
  const deps = {
    credentials: {
      async resolve() {
        return undefined
      },
    },
  }
  for (const { workers, account } of Object.values(websites)) {
    const refuses = (given: object, field: RegExp) => assert.throws(() => workers({ accounts: [{ ...account, machine: given }] }, deps), field)
    assert.equal(workers({ accounts: [{ ...account, machine }] }, deps).length, 1)
    const { node: _, ...missing } = machine
    refuses(missing, /accounts\[0\]\.machine\.node/)
    refuses({ ...machine, port: 22 }, /"port"[^]*accounts\[0\]\.machine/)
  }
  assert.throws(() => museWorkers({ accounts: [{ ref: 'muse-website/1', cookiesRef: 'COOKIES', machine }] }, deps), /"machine"/)
})
