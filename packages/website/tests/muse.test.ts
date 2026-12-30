/**
 * Muse website Worker, against a stand-in of the muse-cli command. What every row of the package shares is
 * proven in gemini.test.ts, and the wiring of each row in contract.test.ts; this file proves the turn: a side chat
 * of its own, one send, the side chat deleted whatever the end, the login in a private home that is removed, and
 * the error classes.
 */
import assert from 'node:assert/strict'
import childProcess, { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import timers from 'node:timers/promises'
import type { WorkerRequest } from '@system/work'
import { workflows } from '../../work/src/workflows.ts'
import { processes } from '../../work/tests/support/worker-contract.ts'
import { asksReport, isNoReport } from '../src/answer.ts'
import { websitePrompt } from '../src/prompt.ts'
import { museWorkers, textOnStdin } from '../src/providers/muse/index.ts'

const COOKIES = 'hatch_sess=muse-session-0123456789abcdef; datr=device-0123456789abcdef'
const FAKE = join(import.meta.dirname, 'fixtures', 'fake-muse-cli.mjs')
/** What the stand-in does when it is started, as a function. */
const { answer } = (await import(FAKE)) as {
  answer(directory: string, given: string[], env: NodeJS.ProcessEnv): { code: number; stdout: string; stderr: string; hangs?: boolean }
}
/** The home of whoever runs these tests is a throwaway one with a made-up login, which no call of the stand-in may read. */
const RUNNERS_LOGIN = 'hatch_sess=made-up-login-of-the-runner'
const runnersHome = (process.env.HOME = mkdtempSync(join(tmpdir(), 'muse-runner-')))
mkdirSync(join(runnersHome, '.config', 'muse-cli'), { recursive: true })
writeFileSync(join(runnersHome, '.config', 'muse-cli', 'cookies.txt'), RUNNERS_LOGIN)
/** The Host home of these tests, with a name of its own for every run. */
const hostHome = (process.env.SYSTEM_HOME = mkdtempSync(join(tmpdir(), 'muse-host-home-')))
after(() => {
  for (const home of [runnersHome, hostHome]) rmSync(home, { recursive: true, force: true })
})
/** The end of an Attempt ends every process of the user that carries its ID, so it is of this run of the tests alone. */
const ATTEMPT = `muse-${randomUUID()}/idea-a/1`
const request = (over: Partial<WorkerRequest> = {}): WorkerRequest => ({
  work: 'w-1',
  attempt: ATTEMPT,
  step: 'idea-a',
  produces: 'text',
  instructions: 'Name one idea.',
  signal: new AbortController().signal,
  ...over,
})

/** The worker steps of the research Workflow as its file gives them, those of its pool among them. */
const research = workflows.research!.steps.flatMap((step) => (step.kind === 'pool' ? step.steps : step.kind === 'worker' ? [step] : []))
const instructionsOf = (id: string): string => research.find((step) => step.id === id)!.instructions!
/** The report step of the research Workflow: it asks for quotations with their addresses. */
const quoting = { stepInstructions: instructionsOf('report') }
/** The synthesis of the research Workflow: it reads the reports and is told to keep their passages by their labels. */
const synthesis = { stepInstructions: instructionsOf('synthesis'), inputs: [{ step: 'gemini-website.report', text: 'The limit is 20.' }] }

/** What the stand-in does beside its mode, as its header says. */
interface Says {
  remove?: 'refused' | 'gateway' | 'hangs'
  unread?: string[]
  locked?: boolean
  text?: string
  status?: string
  later?: (string | { writing: string; status?: string })[]
}

/** The stand-in reads what to do from the directory of the name it is started by, so a case that is cancelled changes nothing another one uses. */
function setup(t: TestContext, mode: string, says: Says = {}, account: { waitSeconds?: number; settleSeconds?: number } = {}, timeoutMinutes?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'muse-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const log = join(dir, 'calls.jsonl')
  const command = join(dir, 'muse-cli')
  // muse-cli is a Python script, so the stand-in is started as one, installed as a script may be: the command is a
  // link to it, and a module is beside the link's target. That module tells the stand-in the command line of the
  // Python process, which is gone once node replaces it.
  symlinkSync(FAKE, join(dir, 'stand-in'))
  const installed = join(dir, 'installed')
  mkdirSync(installed)
  writeFileSync(join(installed, 'muse-cli'), '#!/usr/bin/env python3\nimport beside\n', { mode: 0o755 })
  symlinkSync(join(installed, 'muse-cli'), command)
  writeFileSync(
    join(installed, 'beside.py'),
    [
      'import json, os, subprocess, sys, tempfile',
      "sender = subprocess.check_output(['ps', '-ww', '-o', 'command=', '-p', str(os.getpid())]).decode(errors='replace')",
      'given = tempfile.TemporaryFile()',
      'given.write(json.dumps([sender, *sys.argv[1:]]).encode())',
      'given.seek(0)',
      'os.dup2(given.fileno(), 0)',
      `os.execve(${JSON.stringify(process.execPath)}, ['node', ${JSON.stringify(join(dir, 'stand-in'))}], os.environ)`,
    ].join('\n'),
  )
  writeFileSync(join(dir, 'behave.json'), JSON.stringify({ mode, ...says }))
  const [worker] = museWorkers(
    { timeoutMinutes, accounts: [{ ref: 'muse-website/1', cookiesRef: 'MUSE_WEBSITE_COOKIES_1', command, settleSeconds: 0, ...account }] },
    {
      credentials: {
        async resolve(ref) {
          assert.equal(ref, 'MUSE_WEBSITE_COOKIES_1')
          return { value: COOKIES }
        },
      },
    },
  )
  const calls = () => {
    const logged = existsSync(log) ? readFileSync(log, 'utf8') : ''
    assert.equal(logged.includes(RUNNERS_LOGIN), false, 'no call read the login of the runner')
    // The stand-in may be writing its last line: only whole lines are read.
    return logged
      .split('\n')
      .slice(0, -1)
      .map((line) => JSON.parse(line))
  }
  return { worker: worker!, calls, command, dir }
}

/**
 * Answers the calls of muse-cli in this process, for a test of what a turn makes of the answers, and replaces the clocks,
 * time limits included: only a pause moves the time, and it passes at once. The first pause also sets the wall clock on by
 * `jump` seconds, and the first call takes `slow` seconds. With `onPause` a pause never passes, and that is called once it
 * has begun. Returns the pauses asked for, in seconds.
 */
function inProcess(t: TestContext, { jump = 0, slow = 0, onPause }: { jump?: number; slow?: number; onPause?: () => void } = {}): number[] {
  const pauses: number[] = []
  const limits: { at: number; end: AbortController }[] = []
  let now = 1_000
  let wall = Date.now()
  const pass = (ms: number) => {
    now += ms
    wall += ms
    for (const { at, end } of limits) if (now >= at) end.abort()
  }
  t.mock.method(performance, 'now', () => now)
  t.mock.method(Date, 'now', () => wall)
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const end = new AbortController()
    limits.push({ at: now + ms, end })
    return end.signal
  })
  t.mock.method(globalThis, 'setTimeout', ((done: () => void, ms: number) => {
    pauses.push(ms / 1000)
    if (onPause) return setImmediate(onPause)
    pass(ms)
    wall += jump * 1000
    jump = 0
    return setImmediate(done)
  }) as unknown as typeof setTimeout)
  t.mock.method(timers, 'setTimeout', (async (ms: number, _value: unknown, { signal }: { signal: AbortSignal }) => {
    signal.throwIfAborted()
    pass(ms)
  }) as unknown as typeof timers.setTimeout)
  t.mock.method(childProcess, 'execFile', ((
    _file: string,
    argv: string[],
    { env, signal }: { env: NodeJS.ProcessEnv; signal: AbortSignal },
    done: (error: Error | null, stdout: string, stderr: string) => void,
  ) => {
    const script = argv.findIndex((arg) => basename(arg) === 'muse-cli')
    const [command, ...rest] = argv.slice(script + 1)
    const end = (text?: string) =>
      setImmediate(() => {
        if (signal.aborted) return done(new Error('aborted'), '', '')
        const { code, stdout, stderr, hangs } = answer(dirname(argv[script]!), ['', command!, ...(text === undefined ? [] : [text]), ...rest], env)
        assert.ok(!hangs, 'a call that hangs is one of a real process')
        pass(slow * 1000)
        slow = 0
        done(code ? Object.assign(new Error(`exit ${code}`), { code }) : null, stdout, stderr)
      })
    return { stdin: { on() {}, end } }
  }) as unknown as typeof childProcess.execFile)
  syncBuiltinESMExports()
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
  })
  return pauses
}

test('a turn sends its text unchanged and once in a side chat of its own, deletes it, sees no process of the machine, and keeps the login in a private home that is removed', async (t) => {
  process.env.MUSE_OF_THE_HOST = 'passed on'
  const lang = process.env.LANG
  // Under LANG=C Python adds LC_CTYPE to its environment, and one of the Host would not be told from it.
  process.env.LANG = 'C.UTF-8'
  t.after(() => {
    delete process.env.MUSE_OF_THE_HOST
    if (lang === undefined) delete process.env.LANG
    else process.env.LANG = lang
  })
  const { worker, calls, dir } = setup(t, 'ok')
  const instructions = 'Say "one", \'two\' and `three` of $HOME \\n.\n\nTiếng Việt, 中文, 🙂\ttab'
  const result = await worker.run(request({ instructions }))
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'One idea from Muse; cookie [redacted] stays out.')
  assert.equal(result.summary, 'Muse conversation side-7')
  const seen = calls()
  assert.deepEqual(
    seen.map((call) => call.command),
    ['session-start', 'send', 'history', 'session-delete'],
  )
  const [, send, history, remove] = seen
  assert.deepEqual(history.rest, ['--thread', 'side-7', '--limit', '20', '--raw'])
  assert.ok(result.prompt!.includes(instructions), 'the text has the instructions')
  assert.equal(send.rest[0], result.prompt, 'several lines, quotes and non-ASCII characters reach muse-cli unchanged')
  assert.deepEqual(send.rest.slice(1, 3), ['--thread', 'side-7'])
  assert.deepEqual(remove.rest, ['side-7'])
  assert.equal(send.cookie.text.trim(), COOKIES)
  assert.equal(send.cookie.mode, '600')
  // What Python has when it is given only these three: a system may add its own to them.
  const python = spawnSync('python3', ['-c', 'import json, os; print(json.dumps(list(os.environ)))'], {
    env: { HOME: runnersHome, PATH: process.env.PATH, LANG: process.env.LANG },
    encoding: 'utf8',
  })
  // On macOS the shell and the system add their own, none of them from the Host.
  const added = process.platform === 'darwin' ? ['SHLVL', '_', '__CF_USER_TEXT_ENCODING'] : []
  assert.deepEqual(
    send.env.filter((name: string) => !['PWD', 'SYSTEM_ATTEMPT', ...JSON.parse(python.stdout), ...added].includes(name) && !name.startsWith('MUSE_')),
    [],
    'muse-cli gets no other variable of the Host',
  )
  assert.equal(readFileSync(join(dir, 'mark'), 'utf8'), request().attempt, 'muse-cli carries the mark of its Attempt')
  assert.ok(send.env.includes('MUSE_OF_THE_HOST'), 'a MUSE_ variable of the Host reaches muse-cli')
  // On macOS a command sees every process, and signals none but its own.
  if (process.platform !== 'darwin')
    assert.deepEqual(
      seen.map((call) => call.processes),
      [2, 2, 2, 2],
      'muse-cli sees itself and the first process of its namespace',
    )
  assert.equal(dirname(send.home), hostHome, 'the private home lies inside the Host home')
  assert.equal(existsSync(send.home), false, 'the private home is removed after the turn')
})

/** A turn of the mode `says`: the answers of muse.ai, and the text it ends with or the reason it fails for. */
interface Case {
  says: Says
  account?: Parameters<typeof setup>[3]
  timeoutMinutes?: number
  /** What the request has beside its defaults. */
  asks?: Partial<WorkerRequest>
  clock?: { jump?: number; slow?: number }
  text?: string
  reason?: string | RegExp
  /** Why another Worker may take the step after a failure: `overloaded` when it is not named. */
  unavailable?: string | undefined
  pauses?: number[]
  /** How often the history is read. */
  reads?: number
  log?: RegExp
}

/** One test with one case for each turn. None starts once the test was cancelled: it would run, and replace the clock, beside the next test. */
const turns = (title: string, cases: Record<string, Case>) =>
  test(title, { timeout: 300_000 }, async (t) => {
    for (const [name, { says, account, timeoutMinutes, asks, clock, text, reason, pauses, reads, log, ...rest }] of Object.entries(cases))
      if (!t.signal.aborted)
        await t.test(name, async (t) => {
          const asked = inProcess(t, clock)
          const { worker, calls } = setup(t, 'says', says, account, timeoutMinutes)
          const result = await worker.run(request(asks))
          if (reason === undefined) assert.deepEqual([result.status, result.text], ['succeeded', text], result.reason)
          else {
            assert.deepEqual(
              [result.status, result.unavailable],
              ['failed', 'unavailable' in rest ? rest.unavailable : 'overloaded'],
              result.reason ?? result.text,
            )
            if (typeof reason === 'string') assert.equal(result.reason, reason)
            else assert.match(result.reason!, reason)
          }
          if (pauses) assert.deepEqual(asked, pauses, 'the pauses between the reads')
          if (log) assert.match(result.log!, log)
          const commands = calls().map((call) => call.command)
          assert.deepEqual(
            commands,
            ['session-start', 'send', ...Array(reads ?? commands.length - 3).fill('history'), 'session-delete'],
            'one send, the reads, and the delete at the end',
          )
        })
  })

const announcement = 'Next I check the late/duplicate/no-answer cases.'
const report = 'The limit is 20.\n\n> at most 20 events\n\nSource: https://example.org/limits'
const synthesized = 'The reports support a limit of 20.\n\n> [gemini-website.report:1]'
const refusal = 'Xin lỗi, tôi không thể giúp bạn.\nTôi có thể giúp gì khác không?'
const noReport = (seconds: number) => `after ${seconds} s Muse had given no report, only: "${refusal.replace('\n', ' ')}"; the message was not sent again`

turns(
  'a reply that is no report is waited on, read less often after settleSeconds, until a report comes, the side chat was quiet for five minutes or waitSeconds ends',
  {
    // Each event restarts the quiet, and the one without text does not hold the turn.
    'two reports come, then a closing message with an address and an event with neither text nor status': {
      asks: quoting,
      account: { settleSeconds: 5, waitSeconds: 60 },
      text: report,
      pauses: [5, 30, 5, 5, 5, 5],
      says: {
        text: announcement,
        later: ['A first report, https://example.org/draft', report, 'That is the full report, see https://example.org/limits.', { writing: '' }],
      },
    },
    ...Object.fromEntries(
      [-60, 3600].map((jump) => [
        `a message is written for over five minutes, and a report comes after it, while the wall clock jumps by ${jump} s`,
        {
          asks: quoting,
          account: { waitSeconds: 600 },
          clock: { jump },
          text: report,
          pauses: Array(15).fill(30),
          says: { text: announcement, later: [...Array(12).fill({ writing: 'I am' }), 'I am still checking.', report] },
        },
      ]),
    ),
    'the research synthesis is only announced, and comes later': {
      asks: synthesis,
      account: { settleSeconds: 5, waitSeconds: 60 },
      text: synthesized,
      says: { text: 'Synthesizing the three investigation reports…', later: [synthesized] },
    },
    'an Account that names no settleSeconds waits 30 s of quiet, so an announcement is not the answer': {
      account: { settleSeconds: undefined },
      says: { text: announcement, later: ['One idea.'] },
      text: 'One idea.',
      pauses: Array(8).fill(5),
    },
    'no report comes within 400 s': {
      asks: quoting,
      account: { settleSeconds: 5, waitSeconds: 400 },
      says: { text: refusal },
      reason: noReport(305),
      pauses: [5, ...Array(10).fill(30)],
    },
    'no report comes within 10 s': {
      asks: quoting,
      account: { settleSeconds: 5, waitSeconds: 10 },
      says: { text: refusal },
      reason: noReport(10),
      pauses: [5, 5],
    },
  },
)

/** A second reply is written for longer than settleSeconds, and is `last` in the end. */
const written = (first: string, last: string, waitSeconds = 900): Pick<Case, 'says' | 'account'> => ({
  account: { settleSeconds: 10, waitSeconds },
  says: { text: first, later: [...Array(3).fill({ writing: 'One' }), last] },
})
turns('a reply written for longer than settleSeconds is taken at the first read after its end, and read less often only while a report is waited for', {
  'no quotation is asked for, and only the announcement has an address': {
    ...written('Synthesizing the reports on https://example.org…', 'One idea.'),
    text: 'One idea.',
    pauses: [5, 5, 5, 5, 5],
  },
  'an earlier text is read and no passage is kept by its label': {
    ...written(announcement, 'No claim is wrong.'),
    asks: { ...quoting, inputs: synthesis.inputs },
    text: 'No claim is wrong.',
    pauses: [5, 5, 5, 5, 5],
  },
  'the report is there': { ...written(report, 'That is the full report.'), asks: quoting, text: report, pauses: [5, 5, 5, 5, 5] },
  'the reply is the report': { ...written(announcement, report, 50), asks: quoting, text: report, pauses: [5, 5, 5, 5, 30] },
  'the reply is the report, and 30 s no longer fit before waitSeconds': {
    ...written(announcement, report, 25),
    asks: quoting,
    text: report,
    pauses: [5, 5, 5, 5, 5],
  },
  // The last read begins 15 s before the limit.
  'the limit of the Attempt comes before waitSeconds ends, after a slow start': {
    timeoutMinutes: 1,
    clock: { slow: 20 },
    account: { settleSeconds: 60, waitSeconds: 60 },
    says: { text: 'One idea.' },
    text: 'One idea.',
    pauses: [5, 5, 5, 5, 5],
  },
  // The answer that came at the last read, and no shorter last pause.
  'another pause would pass waitSeconds': {
    account: { settleSeconds: 30, waitSeconds: 12 },
    says: { text: announcement, later: ['One idea.'] },
    text: 'One idea.',
    pauses: [5, 5],
  },
})

const closing = 'Tell me if you want more detail.'
const long = 'x'.repeat(301)
turns('in a step that asks for no report, a closing line does not replace a reply of more than 300 characters', {
  'a closing line': { account: { settleSeconds: 10 }, says: { text: long, later: [closing, 'Anything else?'] }, text: long },
  // The read that would show the second one alone fails, so it comes with the closing line.
  'two long replies': {
    account: { settleSeconds: 10 },
    says: { text: long, later: ['y'.repeat(400), closing], unread: ['ok', 'ok', '503', 'ok'] },
    text: 'y'.repeat(400),
  },
  '300 characters': { account: { settleSeconds: 10 }, says: { text: 'x'.repeat(300), later: [closing] }, text: closing },
  'a last reply with an address': {
    account: { settleSeconds: 10 },
    says: { text: long, later: ['See https://example.org/limits'] },
    text: 'See https://example.org/limits',
  },
})

const unread = (failure: string): Pick<Case, 'says' | 'account'> => ({
  account: { settleSeconds: 5, waitSeconds: 10 },
  says: { text: 'One idea.', unread: [failure] },
})
turns('a read of the side chat that failed is made again after the next pause until the deadline, unless it says that no other can help', {
  'a 503, no connection and no JSON, then the answer': {
    account: { settleSeconds: 5 },
    says: { text: 'One idea.', unread: ['ok', '503', 'connection', 'text', 'auth error: hatch/token -> 503 made up', 'ok'] },
    text: 'One idea.',
    pauses: [5, 5, 5, 5, 5],
    reads: 6,
    log: /reads of the side chat that failed: 4\n/,
  },
  // The log keeps the last failure alone.
  '503 at every read': { ...unread('503'), reason: /history failed: .*status=503/, reads: 3, log: /^(?!.*status=503.*status=503).*status=503/s },
  'text at every read': { ...unread('text'), reason: /history printed no JSON/, unavailable: undefined, reads: 3 },
  '401 at every read': { ...unread('401'), reason: /refused the login/, unavailable: 'signed-out', reads: 1 },
  '429 at every read': { ...unread('429'), reason: /status=429/, unavailable: 'quota', reads: 1 },
  '400 at every read': { ...unread('400'), reason: /status=400/, unavailable: undefined, reads: 1 },
  '429 for the token at every read': { ...unread('auth error: hatch/token -> 429 made up'), reason: /token -> 429/, unavailable: 'quota', reads: 1 },
})

const half = 'The limit, by https://example.org/limits, is'
turns('only a completed reply is an answer: one with a failure word is none, and one with any other status is still being written', {
  'a report still being written': {
    asks: quoting,
    account: { settleSeconds: 10, waitSeconds: 60 },
    says: { text: announcement, later: [...Array(4).fill({ writing: half, status: 'in_progress' }), `${half} 20.`] },
    text: `${half} 20.`,
  },
  'a report that failed': {
    asks: quoting,
    account: { settleSeconds: 10, waitSeconds: 60 },
    says: { text: announcement, later: [{ writing: half, status: 'failed' }] },
    reason: /Muse had given no report, only: "Next I check the late\/duplicate\/no-answer cases\."; the message was not sent again/,
  },
  'a later reply never finished, after an announcement with an address': {
    account: { settleSeconds: 10, waitSeconds: 20 },
    says: { text: 'Synthesizing the reports on https://example.org…', later: [{ writing: 'One idea, half' }] },
    reason: /the reply was still being written after 20 s; the message was not sent again/,
  },
  'the first reply still being written, by the history': {
    account: { settleSeconds: 3, waitSeconds: 10 },
    says: { text: half, status: 'in_progress' },
    reason: /the reply was still being written after 9 s; the message was not sent again/,
  },
  'the first reply failed, by the history': {
    account: { settleSeconds: 10, waitSeconds: 60 },
    says: { text: half, status: 'failed' },
    reason: /after 10 s Muse had given no finished reply; the message was not sent again/,
  },
})

test('a private home that cannot be removed whole costs no answer, and keeps no login', { timeout: 300_000 }, async (t) => {
  inProcess(t)
  const { worker, calls } = setup(t, 'ok', { locked: true })
  const result = await worker.run(request())
  const { home } = calls()[0]
  t.after(() => {
    chmodSync(join(home, '.cache'), 0o700)
    rmSync(home, { recursive: true })
  })
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(existsSync(join(home, '.cache', 'kept')), true, 'the case is one of a home that stays')
  assert.equal(existsSync(join(home, '.config', 'muse-cli', 'cookies.txt')), false)
})

test('a short text without a quotation, an address or the two lines of a synthesis is no report, and only a step that asks for a report is judged so', () => {
  const longest =
    "I have read the two release pages and the changelog, and the numbers in them do not agree with each other. Next I'll open the repository in the live browser and compare the tagged files before I write the report."
  assert.equal(longest.length, 212, 'as long as the longest seen')
  for (const text of [
    "Exact line numbers aren't recoverable from the text, so I am checking both in the live GitHub pages.",
    "Sorry, I can't help you with this request right now. Is there anything else I can help you with?",
    longest,
    'I will read the reports first, then write the lines Decision: cannot tell and Evidence: 0 of 3 found.',
    'Decision: I will say it once the reports are read.\n\nEvidence: 0 of 3 found so far.',
    'Decision: cannot tell\n\nI am counting the points now.',
    'Evidence: 0 of 3 found\n\nNext I write the decision.',
  ])
    assert.equal(isNoReport(text), true, text)
  for (const text of [
    'Read https://example.org/limits: the limit is 20.',
    'The limit:\n> at most 20 events',
    'Decision: cannot tell\n\nNo report found a figure.\n\nEvidence: 0 of 2 found; missing: the limit; its date\n\n## Findings\n\nThe answer suggests no change.',
    ...['change needed', 'no change needed'].map((outcome) => `Decision: ${outcome}\n\nBoth reports agree.\n\nEvidence: 2 of 2 found`),
  ])
    assert.equal(isNoReport(text), false, text)
  const asking = research.filter(({ instructions, reads }) =>
    asksReport(request({ stepInstructions: instructions, inputs: reads?.map((step) => ({ step, text: 'The limit is 20.' })) })),
  )
  assert.deepEqual(
    asking.map((step) => step.id),
    ['report', 'synthesis'],
    'of every step of the research Workflow',
  )
  const common = readFileSync(new URL('../../../.agents/shared/AGENTS.md', import.meta.url), 'utf8')
  for (const inputs of [[], [{ step: 'report', text: 'The limit is 20.' }]])
    assert.equal(
      asksReport(request({ stepInstructions: common, inputs })),
      false,
      'the common instructions, which stand behind those of every step, ask for none',
    )
  assert.equal(asksReport(request({ ...quoting, inputs: [{ step: 'report', text: 'The limit is 20.' }] })), false)
})

test('a refused login, no reply, a failed command and a refused request end the Attempt after at most one send, each in its class, and the side chat is still deleted', {
  timeout: 300_000,
}, async (t) => {
  const limit = AbortSignal.timeout.bind(AbortSignal)
  inProcess(t)
  for (const [behave, expected] of [
    ['auth', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['401', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['403', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['auth error: api/session -> 401 (made up)', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['auth error: auth/check -> 403 made up', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['auth error: no cookies at /made-up/cookies.txt', { unavailable: 'signed-out', commands: ['session-start'] }],
    [
      'auth error: hatch/token -> 503 <html><body>made up: connect timed out\n</body>\n</html>',
      { unavailable: 'overloaded', reason: /hatch\/token -> 503/, commands: ['session-start'] },
    ],
    ['auth error: auth/check -> 408 made up', { unavailable: 'overloaded', reason: /auth\/check -> 408/, commands: ['session-start'] }],
    ['auth error: hatch/token -> 429 made up', { unavailable: 'quota', reason: /hatch\/token -> 429/, commands: ['session-start'] }],
    // The token is muse-cli's own request: another status says nothing against the step.
    ['auth error: auth/check -> 404 made up', { unavailable: 'overloaded', reason: /auth\/check -> 404/, commands: ['session-start'] }],
    [
      'noreply',
      {
        unavailable: 'overloaded',
        reason: /no reply came within 900 s; the message was not sent again/,
        commands: ['session-start', 'send', 'session-delete'],
      },
    ],
    ['gateway', { remove: 'gateway', unavailable: 'overloaded', reason: /gateway error: 503/, commands: ['session-start', 'send', 'session-delete'] }],
    ['408', { unavailable: 'overloaded', reason: /gateway status=408/, commands: ['session-start', 'send', 'session-delete'] }],
    ['409', { unavailable: 'overloaded', reason: /gateway status=409/, commands: ['session-start', 'send', 'session-delete'] }],
    ['429', { unavailable: 'quota', reason: /gateway status=429/, commands: ['session-start', 'send', 'session-delete'] }],
    [
      'upgrade-429',
      { unavailable: 'overloaded', reason: /refused the WebSocket connection \(HTTP 429\)/, commands: ['session-start', 'send', 'session-delete'] },
    ],
    // The login stands across the 1,000 characters that a reason has at most: cut first, a part of it would be left.
    [
      'echo',
      {
        unavailable: 'overloaded',
        reason: /^muse-cli send failed: x{940}\[redacted\]y{28}$/,
        commands: ['session-start', 'send', 'session-delete'],
      },
    ],
    ['refused', { reason: /gateway status=400/, commands: ['session-start', 'send', 'session-delete'] }],
    ['usage', { reason: /unrecognized arguments/, commands: ['session-start', 'send', 'session-delete'] }],
  ] as const) {
    const { worker, calls } = setup(t, behave, 'remove' in expected ? { remove: expected.remove } : {})
    // The time limit, of the real clock, ends a delete that is repeated without end.
    const result = await worker.run(request({ signal: limit(60_000) }))
    assert.deepEqual([result.status, result.unavailable], ['failed', 'unavailable' in expected ? expected.unavailable : undefined], behave)
    if ('reason' in expected) assert.match(result.reason!, expected.reason, behave)
    assert.deepEqual(
      calls().map((call) => call.command),
      expected.commands,
      behave,
    )
  }
})

test('a text is sent up to the limit and refused beyond it before muse-cli is started, counted in the bytes muse-cli sends', {
  timeout: 300_000,
}, async (t) => {
  const LIMIT = 64_511
  // What muse-cli puts in its message: the text as Python's json.dumps writes it, where all but printable ASCII is escaped.
  const sent = (text: string) => JSON.stringify(text).replace(/[^ -~]/g, '\\u0000').length - 2
  const { worker, calls } = setup(t, 'ok')
  const around = sent(websitePrompt(request({ instructions: '' })))
  const fits = await worker.run(request({ instructions: 'x'.repeat(LIMIT - around) }))
  assert.equal(fits.status, 'succeeded', fits.reason)
  assert.equal(sent(calls().find((call) => call.command === 'send').rest[0]), LIMIT, 'the text sent is as long as the limit')

  const started = calls().length
  for (const [instructions, size] of [
    ['x'.repeat(LIMIT - around + 1), LIMIT + 1],
    // Fewer characters and fewer UTF-8 bytes than the limit: each é is 2 bytes of UTF-8 and 6 as sent.
    ['é'.repeat(11_000), around + 66_000],
  ] as const) {
    const result = await worker.run(request({ instructions }))
    assert.deepEqual([result.status, result.unavailable], ['failed', 'too-long'], `${size} bytes`)
    assert.match(result.reason!, new RegExp(`too long for Muse: ${size} bytes .*at most ${LIMIT}; nothing was sent`))
  }
  assert.equal(calls().length, started, 'muse-cli was not started')
})

/** Every command line of the machine, as any of its users reads it, from outside the namespace. */
const commandLines = () => {
  const { status, stdout } = spawnSync('ps', ['-axww', '-o', 'command='], { encoding: 'utf8', maxBuffer: Infinity })
  assert.equal(status, 0, 'ps lists the processes')
  return stdout.split('\n')
}

test('the launcher gives muse-cli a text with a leading dash unchanged, whether its first line names Python by its path or through env', async (t) => {
  const { calls, command, dir } = setup(t, 'ok')
  // The text of a step never begins with a dash, so this one goes to the launcher itself.
  const text = '-n "quoted" \'single\'\nTiếng Việt, 中文, 🙂\n'
  const python = spawnSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).stdout.trim()
  for (const first of ['#!/usr/bin/env python3', `#!${python}`]) {
    writeFileSync(command, `${first}\nimport beside\n`)
    const [file, ...argv] = await textOnStdin(command, process.env.PATH!)
    const sent = spawnSync(file!, [...argv, 'send', '--thread', 'side-7'], { input: text, encoding: 'utf8', env: { ...process.env, HOME: dir } })
    assert.equal(sent.status, 0, sent.stderr)
    assert.deepEqual(calls().at(-1).rest, [text, '--thread', 'side-7'], first)
  }
  assert.deepEqual(await textOnStdin('muse-cli', [join(dir, 'absent'), dir].join(delimiter)), await textOnStdin(command, ''), 'a bare name is found on PATH')
})

test('a command that cannot be given the text on stdin fails the Attempt with a reason before anything is started', async (t) => {
  for (const [name, content, reason] of [
    ['a shell script', '#!/bin/sh\necho started >> "$(dirname "$0")/calls.jsonl"\n', /its first line names no Python interpreter/],
    ['no script', 'ELF', /its first line names no Python interpreter/],
    ['no command', undefined, /could not be read/],
  ] as const) {
    const { worker, calls, command } = setup(t, 'ok')
    if (content === undefined) rmSync(command)
    else writeFileSync(command, content)
    const result = await worker.run(request())
    assert.deepEqual([result.status, result.unavailable], ['failed', 'overloaded'], name)
    assert.match(result.reason!, reason, name)
    assert.match(result.reason!, /nothing was sent/, name)
    assert.deepEqual(calls(), [], name)
  }
})

test('cancelling the Attempt stops muse-cli and still deletes the side chat', { timeout: 300_000 }, async (t) => {
  const { worker, calls, command, dir } = setup(t, 'slow')
  const controller = new AbortController()
  const instructions = `Name one idea ${process.pid}-${Date.now()}.`
  const sending = () => commandLines().some((line) => line.includes(dir))
  let ended = false
  const running = worker.run(request({ instructions, signal: controller.signal })).finally(() => {
    ended = true
  })
  while (!ended && !calls().some((call) => call.command === 'send')) await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(sending(), true, 'the send waits')
  // Read while the send waits, and judged after it is stopped, so a failure does not leave it waiting.
  const readable = commandLines().filter((line) => line.includes(instructions.slice(-12)))
  const { sender } = calls().find((call) => call.command === 'send')
  controller.abort()
  const result = await running
  assert.equal(result.status, 'cancelled')
  assert.deepEqual(readable, [], 'no user of the machine reads the text')
  assert.ok(sender.includes(command), 'the command line of the process that runs muse-cli was seen')
  assert.equal(sender.includes(instructions.slice(-12)), false, 'and it does not hold the text')
  assert.ok(
    calls()
      .find((call) => call.command === 'send')
      .rest[0].includes(instructions),
    'and the command has it',
  )
  assert.equal(sending(), false, 'no process of the send is left')
  // A send that ended by itself says so here.
  assert.deepEqual(
    calls().map((call) => call.command),
    ['session-start', 'send', 'session-delete'],
    'the cancel ended the send',
  )
})

test('once cancelled, the delete of the side chat is given up within the 30 s a cancel may take, between two tries or in one', {
  timeout: 300_000,
}, async (t) => {
  for (const [remove, mode, during, status] of [
    // The cancel comes while `send` hangs, and muse.ai refuses every delete.
    ['refused', 'slow', 'send', 'cancelled'],
    // The cancel comes while a delete that never answers runs.
    ['hangs', 'noreply', 'session-delete', 'cancelled'],
    // The same after a complete answer: it is kept, so the text is not sent again.
    ['hangs', 'ok', 'session-delete', 'succeeded'],
  ] as const)
    if (!t.signal.aborted)
      await t.test(`${remove} ${mode}`, async (t) => {
        const { worker, calls } = setup(t, mode, { remove })
        // The clock is the real one and what was `passed`: a pause between two tries passes at once, and so does the time to a
        // limit while a delete hangs. A limit that comes in a pause ends it there.
        const [real, clear, now] = [globalThis.setTimeout, globalThis.clearTimeout, performance.now.bind(performance)]
        let passed = 0
        let ended = false
        const limits = new Map<unknown, { at: number; end: () => void }>()
        const pass = (ms: number, signal?: AbortSignal) => {
          const until = now() + passed + ms
          for (const [timer, { at, end }] of [...limits].sort(([, a], [, b]) => a.at - b.at))
            if (at <= until && !signal?.aborted) {
              limits.delete(timer)
              clear(timer as NodeJS.Timeout)
              passed = Math.max(passed, at - now())
              end()
            }
          if (!signal?.aborted) passed = Math.max(passed, until - now())
        }
        t.mock.method(performance, 'now', () => now() + passed)
        t.mock.method(globalThis, 'setTimeout', ((end: () => void, ms: number) => {
          const timer = real(end, ms)
          if (ms >= 1_000) limits.set(timer, { at: now() + passed + ms, end })
          return timer
        }) as unknown as typeof setTimeout)
        t.mock.method(globalThis, 'clearTimeout', (timer: NodeJS.Timeout) => {
          limits.delete(timer)
          clear(timer)
        })
        t.mock.method(timers, 'setTimeout', (async (ms: number, _value: unknown, { signal }: { signal?: AbortSignal } = {}) => {
          signal?.throwIfAborted()
          pass(ms, signal)
          signal?.throwIfAborted()
        }) as unknown as typeof timers.setTimeout)
        syncBuiltinESMExports()
        t.after(() => {
          t.mock.restoreAll()
          syncBuiltinESMExports()
        })
        const controller = new AbortController()
        const running = worker.run(request({ signal: controller.signal })).finally(() => {
          ended = true
        })
        while (!ended && !calls().some((call) => call.command === during)) await new Promise((resolve) => real(resolve, 20))
        const cancelledAt = performance.now()
        controller.abort()
        if (remove === 'hangs') for (const { at } of limits.values()) pass(at - performance.now())
        const result = await running
        const took = Math.round((performance.now() - cancelledAt) / 1000)
        assert.ok(took < 30, `the cancel took ${took} s`)
        assert.deepEqual(
          [result.status, result.text],
          [status, status === 'succeeded' ? 'One idea from Muse; cookie [redacted] stays out.' : undefined],
          result.reason,
        )
        assert.match(result.log!, /side chat deleted: no/)
        if (remove === 'refused')
          assert.ok(calls().filter((call) => call.command === 'session-delete').length > 1, 'a refused delete is tried again before the limit of all tries')
      })
})

test('settle ends what carries the mark of an Attempt whose Host was killed, then removes its private home, and no other', { timeout: 300_000 }, async (t) => {
  // One name begins with the other, and both have what a file name cannot hold.
  const attempt = `muse-settle-${randomUUID()}/a/1`
  const ended = { work: 'muse-settle', step: 'a', produces: 'text' } as const
  const { worker, calls, command } = setup(t, 'slow')
  const homes: string[] = []
  t.after(() => {
    for (const home of homes) rmSync(home, { recursive: true, force: true })
  })
  const killed = async (attempt: string): Promise<string> => {
    const before = calls().length
    const account = { ref: 'muse-website/1', cookiesRef: 'COOKIES', command }
    const { signal, ...asked } = request({ attempt })
    const host = spawn(
      process.execPath,
      [join(import.meta.dirname, 'support', 'earlier-host.ts'), JSON.stringify({ account, credential: COOKIES, request: asked })],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    )
    const exited = once(host, 'exit')
    try {
      while (
        host.exitCode === null &&
        !calls()
          .slice(before)
          .some((call) => call.command === 'send')
      )
        await new Promise((resolve) => setTimeout(resolve, 50))
    } finally {
      host.kill('SIGKILL')
    }
    await exited
    const { home } = calls()
      .slice(before)
      .find((call) => call.command === 'send')
    homes.push(home)
    assert.equal(readFileSync(join(home, '.config', 'muse-cli', 'cookies.txt'), 'utf8').trim(), COOKIES, 'the killed Host leaves the login')
    return home
  }
  const home = await killed(attempt)
  // Where an earlier release makes it.
  const old = join(tmpdir(), `${basename(home).slice(0, -6)}earlier`)
  cpSync(home, old, { recursive: true })
  homes.push(old)
  const other = await killed(`${attempt}0`)
  const link = `${home.slice(0, -6)}linked`
  symlinkSync(other, link)
  homes.push(link)
  const file = `${home.slice(0, -6)}a-file`
  writeFileSync(file, '')
  homes.push(file)
  const left = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300_000)'], { env: { SYSTEM_ATTEMPT: attempt }, stdio: 'ignore' })
  t.after(() => {
    left.kill('SIGKILL')
  })
  await once(left, 'spawn')
  // A process that has just started may not show its environment yet.
  while (!t.signal.aborted && !processes({ request: { attempt } }).includes(left.pid!)) await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(processes({ request: { attempt } }).includes(left.pid!), 'the case sees the marked process')

  const kill = t.mock.method(process, 'kill', () => {
    throw Object.assign(new Error('not permitted'), { code: 'EPERM' })
  })
  assert.equal(await worker.settle!(attempt, ended), false, 'a process that cannot be ended is left')
  kill.mock.restore()
  assert.deepEqual([home, old].map(existsSync), [true, true], 'and may still use the home')

  assert.equal(await worker.settle!(attempt, ended), true)
  assert.deepEqual(processes({ request: { attempt } }), [], 'no marked process is left')
  assert.deepEqual([home, old].map(existsSync), [false, false], 'in the Host home and in the temporary directory')
  assert.equal(lstatSync(link).isSymbolicLink(), true)
  assert.equal(existsSync(file), true)
  assert.equal(existsSync(join(other, '.config', 'muse-cli', 'cookies.txt')), true, 'the home of another Attempt, also behind a link')

  const own = process.getuid!()
  const user = t.mock.method(process as Required<NodeJS.Process>, 'getuid', () => own + 1)
  assert.equal(await worker.settle!(`${attempt}0`, ended), true)
  user.mock.restore()
  assert.equal(existsSync(other), true, 'the home of another user')

  // The time a removal may take passes at once: the answer does not wait, and the removal goes on.
  for (let i = 0; i < 500; i++) writeFileSync(join(other, `${i}`), '')
  const real = globalThis.setTimeout
  // Only that time: on macOS the look for processes has limits of its own.
  const timer = t.mock.method(globalThis, 'setTimeout', ((done: () => void, ms: number) =>
    ms === 10_000 ? setImmediate(done) : real(done, ms)) as unknown as typeof setTimeout)
  assert.equal(await worker.settle!(`${attempt}0`, ended), true)
  const waited = existsSync(other)
  timer.mock.restore()
  assert.equal(waited, true, 'the answer came first')
  while (existsSync(other)) await new Promise((resolve) => setTimeout(resolve, 20))

  const { TMPDIR } = process.env
  t.after(() => {
    if (TMPDIR === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = TMPDIR
  })
  process.env.TMPDIR = join(home, 'absent')
  assert.equal(await worker.settle!(attempt, ended), true, 'a temporary directory that is not there holds no home')
})

test('a cancel in the pause between two readings of the history ends the pause', { timeout: 300_000 }, async (t) => {
  const controller = new AbortController()
  inProcess(t, { onPause: () => controller.abort() })
  const { worker, calls } = setup(t, 'says', { text: announcement })
  const result = await worker.run(request({ ...quoting, signal: controller.signal }))
  assert.equal(result.status, 'cancelled', result.reason)
  assert.deepEqual(
    calls().map((call) => call.command),
    ['session-start', 'send', 'history', 'session-delete'],
  )
})

test('a side chat still finishing its reply is deleted once muse.ai allows it', { timeout: 300_000 }, async (t) => {
  inProcess(t)
  const { worker, calls } = setup(t, 'busy')
  const result = await worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.deepEqual(
    calls().map((call) => call.command),
    ['session-start', 'send', 'history', 'session-delete', 'session-delete'],
  )
  assert.match(result.log!, /side chat deleted: yes/)
})
