/**
 * Muse website Worker, against a stand-in of the muse-cli command. What every row of the package shares is
 * proven in gemini.test.ts, and the wiring of each row in contract.test.ts; this file proves the turn: a side chat
 * of its own, one send, the side chat deleted whatever the end, the login in a private home that is removed, and
 * the error classes.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { after, test, type TestContext } from 'node:test'
import type { WorkerRequest } from '@system/work'
import { workflows } from '../../work/src/workflows.ts'
import { processes } from '../../work/tests/support/worker-contract.ts'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { asksReport, isNoReport } from '../src/answer.ts'
import { museWorkers, textOnStdin } from '../src/providers/muse/index.ts'

const COOKIES = 'hatch_sess=muse-session-0123456789abcdef; datr=device-0123456789abcdef'
const FAKE = join(import.meta.dirname, 'fixtures', 'fake-muse-cli.mjs')
/** The home of whoever runs these tests is a throwaway one with a made-up login, which no call of the stand-in may read. */
const RUNNERS_LOGIN = 'hatch_sess=made-up-login-of-the-runner'
process.env.HOME = mkdtempSync(join(tmpdir(), 'muse-runner-'))
mkdirSync(join(process.env.HOME, '.config', 'muse-cli'), { recursive: true })
writeFileSync(join(process.env.HOME, '.config', 'muse-cli', 'cookies.txt'), RUNNERS_LOGIN)
const runnersHome = process.env.HOME
/** The Host home of these tests, with a name of its own for every run. */
const hostHome = mkdtempSync(join(tmpdir(), 'muse-host-home-'))
process.env.SYSTEM_HOME = hostHome
after(() => { for (const home of [runnersHome, hostHome]) rmSync(home, { recursive: true, force: true }) })
/** The end of an Attempt ends every process of the user that carries its ID, so it is of this run of the tests alone. */
const ATTEMPT = `muse-${randomUUID()}/idea-a/1`
const request = (over: Partial<WorkerRequest> = {}): WorkerRequest => ({
  work: 'w-1', attempt: ATTEMPT, step: 'idea-a', produces: 'text', instructions: 'Name one idea.', signal: new AbortController().signal, ...over,
})

/** The worker steps of the research Workflow as its file gives them, those of its pool among them. */
const research = workflows.research!.steps.flatMap(step => step.kind === 'pool' ? step.steps : step.kind === 'worker' ? [step] : [])
const instructionsOf = (id: string): string => research.find(step => step.id === id)!.instructions!

/** The report step of the research Workflow: it asks for quotations with their addresses. */
const quoting = { stepInstructions: instructionsOf('report') }

/** The synthesis of the research Workflow: it reads the reports and is told to keep their passages by their labels. */
const synthesis = {
  stepInstructions: instructionsOf('synthesis'),
  inputs: [{ step: 'gemini-website.report', text: 'The limit is 20.' }],
}

/** The stand-in reads what to do from the directory of the name it is started by, so a case that is cancelled changes nothing another one uses. */
function setup(t: TestContext, behave: string, account: { waitSeconds?: number; settleSeconds?: number } = {}, says: { remove?: 'refused' | 'gateway' | 'hangs'; unread?: string[]; locked?: boolean; text?: string; status?: string; later?: (string | { writing: string; status?: string })[] } = {}, timeoutMinutes?: number) {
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
  writeFileSync(join(installed, 'beside.py'), [
    'import json, os, subprocess, sys, tempfile',
    "sender = subprocess.check_output(['ps', '-ww', '-o', 'command=', '-p', str(os.getpid())]).decode(errors='replace')",
    'given = tempfile.TemporaryFile()',
    'given.write(json.dumps([sender, *sys.argv[1:]]).encode())',
    'given.seek(0)',
    'os.dup2(given.fileno(), 0)',
    `os.execve(${JSON.stringify(process.execPath)}, ['node', ${JSON.stringify(join(dir, 'stand-in'))}], os.environ)`,
  ].join('\n'))
  writeFileSync(join(dir, 'behave.json'), JSON.stringify({ mode: behave, ...says }))
  const [worker] = museWorkers({ timeoutMinutes, accounts: [{ ref: 'muse-website/1', cookiesRef: 'MUSE_WEBSITE_COOKIES_1', command, settleSeconds: 0, ...account }] },
    { credentials: { async resolve(ref) { assert.equal(ref, 'MUSE_WEBSITE_COOKIES_1'); return { value: COOKIES } } } })
  const calls = () => {
    const logged = existsSync(log) ? readFileSync(log, 'utf8') : ''
    assert.equal(logged.includes(RUNNERS_LOGIN), false, 'no call read the login of the runner')
    // The stand-in may be writing its last line: only whole lines are read.
    return logged.split('\n').slice(0, -1).map(line => JSON.parse(line))
  }
  return { worker: worker!, calls, command, dir }
}

/** Starts the cases of `t` one by one, and none once `t` was cancelled: it would run, and replace the clock, beside the next test. */
function casesOf(t: TestContext) {
  return async (name: string, run: (t: TestContext) => Promise<void>) => { if (!t.signal.aborted) await t.test(name, run) }
}

/** Replaces the clocks: only a pause moves the time, and it passes at once. The first pause also sets the wall clock on by `jump` seconds. Returns the pauses asked for, in seconds. */
function clock(t: TestContext, jump = 0): number[] {
  const pauses: number[] = []
  let now = 1_000
  let wall = Date.now()
  t.mock.method(performance, 'now', () => now)
  t.mock.method(Date, 'now', () => wall)
  t.mock.method(globalThis, 'setTimeout', ((done: () => void, ms: number) => { pauses.push(ms / 1000); now += ms; wall += ms + jump * 1000; jump = 0; return setImmediate(done) }) as unknown as typeof setTimeout)
  return pauses
}

test('a turn sends once in a side chat of its own, deletes it, sees no process of the machine, and keeps the login in a private home that is removed', async t => {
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
  const result = await worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'One idea from Muse; cookie [redacted] stays out.')
  assert.equal(result.summary, 'Muse conversation side-7')
  const seen = calls()
  assert.deepEqual(seen.map(call => call.command), ['session-start', 'send', 'history', 'session-delete'])
  const [, send, history, remove] = seen
  assert.deepEqual(history.rest, ['--thread', 'side-7', '--limit', '20', '--raw'])
  assert.match(send.rest[0], /Name one idea\./)
  assert.deepEqual(send.rest.slice(1, 3), ['--thread', 'side-7'])
  assert.deepEqual(remove.rest, ['side-7'])
  assert.equal(send.cookie.text.trim(), COOKIES)
  assert.equal(send.cookie.mode, '600')
  // What Python has when it is given only these three: a system may add its own to them.
  const python = spawnSync('python3', ['-c', 'import json, os; print(json.dumps(list(os.environ)))'], { env: { HOME: runnersHome, PATH: process.env.PATH, LANG: process.env.LANG }, encoding: 'utf8' })
  // On macOS the shell and the system add their own, none of them from the Host.
  const added = process.platform === 'darwin' ? ['SHLVL', '_', '__CF_USER_TEXT_ENCODING'] : []
  assert.deepEqual(send.env.filter((name: string) => !['PWD', 'SYSTEM_ATTEMPT', ...JSON.parse(python.stdout), ...added].includes(name) && !name.startsWith('MUSE_')), [], 'muse-cli gets no other variable of the Host')
  assert.equal(readFileSync(join(dir, 'mark'), 'utf8'), request().attempt, 'muse-cli carries the mark of its Attempt')
  assert.ok(send.env.includes('MUSE_OF_THE_HOST'), 'a MUSE_ variable of the Host reaches muse-cli')
  // On macOS a command sees every process, and signals none but its own.
  if (process.platform !== 'darwin') assert.deepEqual(seen.map(call => call.processes), [2, 2, 2, 2], 'muse-cli sees itself and the first process of its namespace')
  assert.equal(dirname(send.home), hostHome, 'the private home lies inside the Host home')
  assert.equal(existsSync(send.home), false, 'the private home is removed after the turn')
})

test('a reply that only announces the work is followed to the answer the side chat ends with, and one never finished fails the Attempt', { timeout: 300_000 }, async t => {
  clock(t)
  const followed = setup(t, 'preamble')
  const result = await followed.worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(result.text, 'One idea from Muse; cookie [redacted] stays out.', 'the last reply, though only the announcement has an address')
  assert.deepEqual(followed.calls().map(call => call.command), ['session-start', 'send', 'history', 'history', 'session-delete'])
  const unfinished = setup(t, 'unfinished', { settleSeconds: 3, waitSeconds: 10 })
  const failed = await unfinished.worker.run(request())
  assert.equal(failed.status, 'failed')
  assert.equal(failed.unavailable, 'overloaded')
  assert.match(failed.reason!, /the reply was still being written after 9 s; the message was not sent again/)
  assert.equal(unfinished.calls().filter(call => call.command === 'send').length, 1)
  assert.equal(unfinished.calls().at(-1).command, 'session-delete')
})

test('a reply that is no report is waited on, read less often after settleSeconds, until a report comes, the side chat was quiet for five minutes or waitSeconds ends', { timeout: 300_000 }, async t => {
  const one = casesOf(t)
  const announcement = 'Next I check the late/duplicate/no-answer cases.'
  const report = 'The limit is 20.\n\n> at most 20 events\n\nSource: https://example.org/limits'
  await one('two reports come, then a closing message and an event with neither text nor status', async t => {
    const pauses = clock(t)
    const { worker, calls } = setup(t, 'says', { settleSeconds: 5, waitSeconds: 60 }, { text: announcement, later: ['A first report, https://example.org/draft', report, 'That is the full report. Tell me if you want more detail.', { writing: '' }] })
    const result = await worker.run(request(quoting))
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, report)
    assert.deepEqual(pauses, [5, 30, 5, 5, 5, 5], 'each event restarts the quiet, and the one without text does not hold the turn')
    assert.equal(calls().filter(call => call.command === 'send').length, 1)
  })
  for (const jump of [-60, 3600]) await one(`a message is written for over five minutes, and a report comes after it, while the wall clock jumps by ${jump} s`, async t => {
    const pauses = clock(t, jump)
    const { worker } = setup(t, 'says', { waitSeconds: 600 }, { text: announcement, later: [...Array(12).fill({ writing: 'I am' }), 'I am still checking.', report] })
    const result = await worker.run(request(quoting))
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, report)
    assert.deepEqual(pauses, Array(15).fill(30))
  })
  await one('a closing message with an address comes after a report with a quotation line', async t => {
    clock(t)
    const { worker } = setup(t, 'says', { settleSeconds: 5 }, { text: announcement, later: [report, 'That is the full report, see https://example.org/limits.'] })
    const result = await worker.run(request(quoting))
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, report)
  })
  await one('the research synthesis is only announced, and comes later', async t => {
    clock(t)
    const written = 'The reports support a limit of 20.\n\n> [gemini-website.report:1]'
    const { worker } = setup(t, 'says', { settleSeconds: 5, waitSeconds: 60 }, { text: 'Synthesizing the three investigation reports…', later: [written] })
    const result = await worker.run(request(synthesis))
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, written)
  })
  await one('an Account that names no settleSeconds waits 30 s of quiet, so an announcement is not the answer', async t => {
    const pauses = clock(t)
    const { worker } = setup(t, 'says', { settleSeconds: undefined }, { text: announcement, later: ['One idea.'] })
    const result = await worker.run(request())
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, 'One idea.')
    assert.equal(pauses.reduce((sum, pause) => sum + pause, 0), 40)
  })
  for (const [waitSeconds, waited, expected] of [[400, 305, [5, ...Array(10).fill(30)]], [10, 10, [5, 5]]] as const) {
    await one(`no report comes within ${waitSeconds} s`, async t => {
      const pauses = clock(t)
      const { worker, calls } = setup(t, 'says', { settleSeconds: 5, waitSeconds }, { text: 'Xin lỗi, tôi không thể giúp bạn.\nTôi có thể giúp gì khác không?' })
      const result = await worker.run(request(quoting))
      assert.equal(result.status, 'failed')
      assert.equal(result.unavailable, 'overloaded')
      assert.equal(result.reason, `after ${waited} s Muse had given no report, only: "Xin lỗi, tôi không thể giúp bạn. Tôi có thể giúp gì khác không?"; the message was not sent again`)
      assert.deepEqual(pauses, expected)
      assert.equal(calls().filter(call => call.command === 'send').length, 1)
      assert.equal(calls().at(-1).command, 'session-delete')
    })
  }
})

test('a reply written for longer than settleSeconds is taken at the first read after its end, and read less often only while a report is waited for', { timeout: 300_000 }, async t => {
  const one = casesOf(t)
  const announcement = 'Next I check the late cases.'
  const report = 'The limit is 20.\n\n> at most 20 events\n\nSource: https://example.org/limits'
  for (const [name, over, first, last, expected, pauses, waitSeconds] of [
    ['no quotation is asked for', {}, announcement, 'One idea.', 'One idea.', [5, 5, 5, 5, 5], 900],
    ['an earlier text is read and no passage is kept by its label', { ...quoting, inputs: synthesis.inputs }, announcement, 'No claim is wrong.', 'No claim is wrong.', [5, 5, 5, 5, 5], 900],
    ['the report is there', quoting, report, 'That is the full report.', report, [5, 5, 5, 5, 5], 900],
    ['the reply is the report', quoting, announcement, report, report, [5, 5, 5, 5, 30], 50],
    ['the reply is the report, and 30 s no longer fit before waitSeconds', quoting, announcement, report, report, [5, 5, 5, 5, 5], 25],
  ] as const) {
    await one(name, async t => {
      const asked = clock(t)
      const { worker } = setup(t, 'says', { settleSeconds: 10, waitSeconds }, { text: first, later: [...Array(3).fill({ writing: 'One' }), last] })
      const result = await worker.run(request(over))
      assert.equal(result.status, 'succeeded', result.reason)
      assert.equal(result.text, expected)
      assert.deepEqual(asked, pauses)
    })
  }
  await one('the limit of the Attempt comes before waitSeconds ends, after a slow start', async t => {
    let now = 1_000
    const start = now
    const limits: { at: number; end: AbortController }[] = []
    const pauses: number[] = []
    const { worker, calls } = setup(t, 'says', { settleSeconds: 60, waitSeconds: 60 }, { text: 'One idea.' }, 1)
    let slow = 20_000
    t.mock.method(performance, 'now', () => {
      if (slow && calls().length) { now += slow; slow = 0 }
      return now
    })
    t.mock.method(AbortSignal, 'timeout', (ms: number) => { const end = new AbortController(); limits.push({ at: now + ms, end }); return end.signal })
    t.mock.method(globalThis, 'setTimeout', ((done: () => void, ms: number) => {
      pauses.push(ms / 1000)
      now += ms
      for (const { at, end } of limits) if (now >= at) end.abort()
      return setImmediate(done)
    }) as unknown as typeof setTimeout)
    const result = await worker.run(request())
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, 'One idea.')
    assert.deepEqual([pauses, now - start], [[5, 5, 5, 5, 5], 45_000], 'the last read begins 15 s before the limit')
  })
  await one('another pause would pass waitSeconds', async t => {
    const pauses = clock(t)
    const settling = await setup(t, 'says', { settleSeconds: 30, waitSeconds: 12 }, { text: 'Next I check the late cases.', later: ['One idea.'] }).worker.run(request())
    assert.equal(settling.status, 'succeeded', settling.reason)
    assert.equal(settling.text, 'One idea.', 'the answer that came at the last read')
    assert.deepEqual(pauses, [5, 5], 'no shorter last pause')
  })
})

test('in a step that asks for no report, a closing line does not replace a reply of more than 300 characters', { timeout: 300_000 }, async t => {
  const one = casesOf(t)
  const closing = 'Tell me if you want more detail.'
  const long = 'x'.repeat(301)
  for (const [name, first, later, expected, unread] of [
    ['a closing line', long, [closing, 'Anything else?'], long],
    // The read that would show the second one alone fails, so it comes with the closing line.
    ['two long replies', long, ['y'.repeat(400), closing], 'y'.repeat(400), ['ok', 'ok', '503', 'ok']],
    ['300 characters', 'x'.repeat(300), [closing], closing],
    ['a last reply with an address', long, ['See https://example.org/limits'], 'See https://example.org/limits'],
  ] as [string, string, string[], string, string[]?][]) await one(name, async t => {
    clock(t)
    const { worker } = setup(t, 'says', { settleSeconds: 10 }, { text: first, later, unread })
    const result = await worker.run(request())
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, expected)
  })
})

test('a read of the side chat that failed is made again after the next pause until the deadline, unless it says that no other can help', { timeout: 300_000 }, async t => {
  const one = casesOf(t)
  for (const failure of ['503', 'connection', 'text']) {
    await one(`${failure}, then the answer`, async t => {
      const pauses = clock(t)
      const { worker, calls } = setup(t, 'says', { settleSeconds: 5 }, { text: 'One idea.', unread: ['ok', failure, failure, 'ok'] })
      const result = await worker.run(request())
      assert.equal(result.status, 'succeeded', result.reason)
      assert.equal(result.text, 'One idea.')
      assert.deepEqual(pauses, [5, 5, 5])
      assert.deepEqual(calls().map(call => call.command), ['session-start', 'send', ...Array(4).fill('history'), 'session-delete'])
      assert.match(result.log!, /reads of the side chat that failed: 2\n/)
    })
  }
  for (const [failure, reads, unavailable, reason] of [
    ['503', 3, 'overloaded', /history failed: .*status=503/],
    ['text', 3, undefined, /history printed no JSON/],
    ['401', 1, 'signed-out', /refused the login/],
    ['429', 1, 'quota', /status=429/],
    ['400', 1, undefined, /status=400/],
  ] as const) await one(`${failure} at every read`, async t => {
    clock(t)
    const { worker, calls } = setup(t, 'says', { settleSeconds: 5, waitSeconds: 10 }, { text: 'One idea.', unread: [failure] })
    const result = await worker.run(request())
    assert.equal(result.status, 'failed')
    assert.equal(result.unavailable, unavailable)
    assert.match(result.reason!, reason)
    assert.deepEqual(calls().map(call => call.command), ['session-start', 'send', ...Array(reads).fill('history'), 'session-delete'])
    if (failure === '503') assert.equal(result.log!.match(/status=503/g)!.length, 1, 'the log keeps the last failure alone')
  })
})

test('only a completed reply is an answer: one with a failure word is none, and one with any other status is still being written', { timeout: 300_000 }, async t => {
  const one = casesOf(t)
  const half = 'The limit, by https://example.org/limits, is'
  const report = `${half} 20.`
  for (const [name, over, says, expected] of [
    ['a report still being written', quoting, { text: 'Next I check the late cases.', later: [...Array(4).fill({ writing: half, status: 'in_progress' }), report] }, report],
    ['a report that failed', quoting, { text: 'Next I check the late cases.', later: [{ writing: half, status: 'failed' }] }, /Muse had given no report, only: "Next I check the late cases\."/],
    ['the first reply still being written, by the history', {}, { text: half, status: 'in_progress' }, /the reply was still being written/],
    ['the first reply failed, by the history', {}, { text: half, status: 'failed' }, /after 10 s Muse had given no finished reply; the message was not sent again/],
  ] as const) await one(name, async t => {
    clock(t)
    const { worker } = setup(t, 'says', { settleSeconds: 10, waitSeconds: 60 }, says as Parameters<typeof setup>[3])
    const result = await worker.run(request(over))
    if (typeof expected === 'string') return assert.deepEqual([result.status, result.text], ['succeeded', expected], result.reason)
    assert.deepEqual([result.status, result.unavailable], ['failed', 'overloaded'], result.text)
    assert.match(result.reason!, expected)
  })
})

test('a private home that cannot be removed whole costs no answer, and keeps no login', async t => {
  const { worker, calls } = setup(t, 'ok', {}, { locked: true })
  const result = await worker.run(request())
  const { home } = calls()[0]
  t.after(() => { chmodSync(join(home, '.cache'), 0o700); rmSync(home, { recursive: true }) })
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(existsSync(join(home, '.cache', 'kept')), true, 'the case is one of a home that stays')
  assert.equal(existsSync(join(home, '.config', 'muse-cli', 'cookies.txt')), false)
})

test('a short text without a quotation, an address or the two lines of a synthesis is no report, and only a step that asks for a report is judged so', () => {
  const longest = "I have read the two release pages and the changelog, and the numbers in them do not agree with each other. Next I'll open the repository in the live browser and compare the tagged files before I write the report."
  assert.equal(longest.length, 212, 'as long as the longest seen')
  for (const text of [
    "Exact line numbers aren't recoverable from the text, so I am checking both in the live GitHub pages.",
    "Sorry, I can't help you with this request right now. Is there anything else I can help you with?",
    longest,
    'I will read the reports first, then write the lines Decision: cannot tell and Evidence: 0 of 3 found.',
    'Decision: I will say it once the reports are read.\n\nEvidence: 0 of 3 found so far.',
    'Decision: cannot tell\n\nI am counting the points now.',
    'Evidence: 0 of 3 found\n\nNext I write the decision.',
  ]) assert.equal(isNoReport(text), true, text)
  for (const text of [
    'Read https://example.org/limits: the limit is 20.', 'The limit:\n> at most 20 events',
    'Decision: cannot tell\n\nNo report found a figure.\n\nEvidence: 0 of 2 found; missing: the limit; its date\n\n## Findings\n\nThe answer suggests no change.',
    ...['change needed', 'no change needed'].map(outcome => `Decision: ${outcome}\n\nBoth reports agree.\n\nEvidence: 2 of 2 found`),
  ]) assert.equal(isNoReport(text), false, text)
  const asking = research.filter(({ instructions, reads }) => asksReport(request({ stepInstructions: instructions, inputs: reads?.map(step => ({ step, text: 'The limit is 20.' })) })))
  assert.deepEqual(asking.map(step => step.id), ['report', 'synthesis'], 'of every step of the research Workflow')
  const common = readFileSync(new URL('../../../.agents/shared/AGENTS.md', import.meta.url), 'utf8')
  for (const inputs of [[], [{ step: 'report', text: 'The limit is 20.' }]]) assert.equal(asksReport(request({ stepInstructions: common, inputs })), false, 'the common instructions, which stand behind those of every step, ask for none')
  assert.equal(asksReport(request({ ...quoting, inputs: [{ step: 'report', text: 'The limit is 20.' }] })), false)
})

test('a refused login, no reply, a failed command and a refused request end the Attempt after at most one send, each in its class, and the side chat is still deleted', async t => {
  for (const [behave, expected] of [
    ['auth', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['401', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['403', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['noreply', { unavailable: 'overloaded', reason: /no reply came within 900 s; the message was not sent again/, commands: ['session-start', 'send', 'session-delete'] }],
    ['gateway', { remove: 'gateway', unavailable: 'overloaded', reason: /gateway error: 503/, commands: ['session-start', 'send', 'session-delete'] }],
    ['408', { unavailable: 'overloaded', reason: /gateway status=408/, commands: ['session-start', 'send', 'session-delete'] }],
    ['409', { unavailable: 'overloaded', reason: /gateway status=409/, commands: ['session-start', 'send', 'session-delete'] }],
    ['429', { unavailable: 'quota', reason: /gateway status=429/, commands: ['session-start', 'send', 'session-delete'] }],
    ['upgrade-429', { unavailable: 'overloaded', reason: /refused the WebSocket connection \(HTTP 429\)/, commands: ['session-start', 'send', 'session-delete'] }],
    ['refused', { reason: /gateway status=400/, commands: ['session-start', 'send', 'session-delete'] }],
    ['usage', { reason: /unrecognized arguments/, commands: ['session-start', 'send', 'session-delete'] }],
  ] as const) {
    await t.test(behave, async t => {
      const { worker, calls } = setup(t, behave, {}, 'remove' in expected ? { remove: expected.remove } : {})
      // The time limit ends a delete that is repeated without end.
      const result = await worker.run(request({ signal: AbortSignal.timeout(60_000) }))
      assert.equal(result.status, 'failed', behave)
      assert.equal(result.unavailable, 'unavailable' in expected ? expected.unavailable : undefined, behave)
      if ('reason' in expected) assert.match(result.reason!, expected.reason, behave)
      assert.deepEqual(calls().map(call => call.command), expected.commands, behave)
    })
  }
})

test('a text is sent up to the limit and refused beyond it before muse-cli is started, counted in the bytes muse-cli sends', { timeout: 300_000 }, async t => {
  const LIMIT = 64_511
  // What muse-cli puts in its message: the text as Python's json.dumps writes it, where all but printable ASCII is escaped.
  const sent = (text: string) => JSON.stringify(text).replace(/[^ -~]/g, '\\u0000').length - 2
  const { worker, calls } = setup(t, 'ok')
  await worker.run(request({ instructions: '' }))
  const around = sent(calls().find(call => call.command === 'send').rest[0])
  const before = calls().length

  const fits = await worker.run(request({ instructions: 'x'.repeat(LIMIT - around) }))
  assert.equal(fits.status, 'succeeded', fits.reason)
  assert.equal(sent(calls().slice(before).find(call => call.command === 'send').rest[0]), LIMIT)

  const started = calls().length
  for (const [instructions, size] of [
    ['x'.repeat(LIMIT - around + 1), LIMIT + 1],
    // Fewer characters and fewer UTF-8 bytes than the limit: each é is 2 bytes of UTF-8 and 6 as sent.
    ['é'.repeat(11_000), around + 66_000],
  ] as const) {
    const result = await worker.run(request({ instructions }))
    assert.equal(result.status, 'failed')
    assert.equal(result.unavailable, 'too-long')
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

test('a text of several lines, quotes, non-ASCII characters and a leading dash reaches muse-cli unchanged, whether its first line names Python by its path or through env', async t => {
  const { worker, calls, command, dir } = setup(t, 'ok')
  const result = await worker.run(request({ instructions: 'Say "one", \'two\' and `three` of $HOME \\n.\n\nTiếng Việt, 中文, 🙂\ttab' }))
  assert.equal(result.status, 'succeeded', result.reason)
  assert.equal(calls().find(call => call.command === 'send').rest[0], result.prompt)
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

test('a command that cannot be given the text on stdin fails the Attempt with a reason before anything is started', async t => {
  for (const [name, content, reason] of [
    ['a shell script', '#!/bin/sh\necho started >> "$(dirname "$0")/calls.jsonl"\n', /its first line names no Python interpreter/],
    ['no script', 'ELF', /its first line names no Python interpreter/],
    ['no command', undefined, /could not be read/],
  ] as const) {
    await t.test(name, async t => {
      const { worker, calls, command } = setup(t, 'ok')
      if (content === undefined) rmSync(command)
      else writeFileSync(command, content)
      const result = await worker.run(request())
      assert.equal(result.status, 'failed')
      assert.equal(result.unavailable, 'overloaded')
      assert.match(result.reason!, reason)
      assert.match(result.reason!, /nothing was sent/)
      assert.deepEqual(calls(), [])
    })
  }
})

test('cancelling the Attempt stops muse-cli and still deletes the side chat', { timeout: 300_000 }, async t => {
  const { worker, calls, command, dir } = setup(t, 'slow')
  const controller = new AbortController()
  const instructions = `Name one idea ${process.pid}-${Date.now()}.`
  const sending = () => commandLines().some(line => line.includes(dir))
  let ended = false
  const running = worker.run(request({ instructions, signal: controller.signal })).finally(() => { ended = true })
  while (!ended && !calls().some(call => call.command === 'send')) await new Promise(resolve => setTimeout(resolve, 50))
  assert.equal(sending(), true, 'the send waits')
  // Read while the send waits, and judged after it is stopped, so a failure does not leave it waiting.
  const readable = commandLines().filter(line => line.includes(instructions.slice(-12)))
  const { sender } = calls().find(call => call.command === 'send')
  controller.abort()
  const result = await running
  assert.equal(result.status, 'cancelled')
  assert.deepEqual(readable, [], 'no user of the machine reads the text')
  assert.ok(sender.includes(command), 'the command line of the process that runs muse-cli was seen')
  assert.equal(sender.includes(instructions.slice(-12)), false, 'and it does not hold the text')
  assert.ok(calls().find(call => call.command === 'send').rest[0].includes(instructions), 'and the command has it')
  assert.equal(sending(), false, 'no process of the send is left')
  // A send that ended by itself says so here.
  assert.deepEqual(calls().map(call => call.command), ['session-start', 'send', 'session-delete'], 'the cancel ended the send')
})

test('once cancelled, the delete of the side chat is given up within the 30 s a cancel may take, between two tries or in one', { timeout: 300_000, concurrency: true }, async t => {
  const one = casesOf(t)
  // Side by side: each case waits out the real limit.
  await Promise.all(([
    // The cancel comes while `send` hangs, and muse.ai refuses every delete.
    ['refused', 'slow', 'send', 'cancelled'],
    // The cancel comes while a delete that never answers runs.
    ['hangs', 'noreply', 'session-delete', 'cancelled'],
    // The same after a complete answer: it is kept, so the text is not sent again.
    ['hangs', 'ok', 'session-delete', 'succeeded'],
  ] as const).map(([remove, behave, during, status]) => one(`${remove} ${behave}`, async t => {
    const { worker, calls } = setup(t, behave, {}, { remove })
    const controller = new AbortController()
    const running = worker.run(request({ signal: controller.signal }))
    while (!calls().some(call => call.command === during)) await new Promise(resolve => setTimeout(resolve, 50))
    const cancelledAt = performance.now()
    controller.abort()
    const result = await running
    const took = Math.round((performance.now() - cancelledAt) / 1000)
    assert.ok(took < 30, `the cancel took ${took} s`)
    assert.equal(result.status, status, result.reason)
    if (status === 'succeeded') assert.equal(result.text, 'One idea from Muse; cookie [redacted] stays out.')
    assert.match(result.log!, /side chat deleted: no/)
  })))
})

test('settle ends what carries the mark of an Attempt whose Host was killed, then removes its private home, and no other', { timeout: 300_000 }, async t => {
  // One name begins with the other, and both have what a file name cannot hold.
  const attempt = `muse-settle-${randomUUID()}/a/1`
  const ended = { work: 'muse-settle', step: 'a', produces: 'text' } as const
  const { worker, calls, command } = setup(t, 'slow')
  const homes: string[] = []
  t.after(() => { for (const home of homes) rmSync(home, { recursive: true, force: true }) })
  const killed = async (attempt: string): Promise<string> => {
    const before = calls().length
    const account = { ref: 'muse-website/1', cookiesRef: 'COOKIES', command }
    const { signal, ...asked } = request({ attempt })
    const host = spawn(process.execPath, [join(import.meta.dirname, 'support', 'earlier-host.ts'), JSON.stringify({ account, credential: COOKIES, request: asked })], { stdio: ['ignore', 'ignore', 'inherit'] })
    const exited = once(host, 'exit')
    try {
      while (host.exitCode === null && !calls().slice(before).some(call => call.command === 'send')) await new Promise(resolve => setTimeout(resolve, 50))
    } finally { host.kill('SIGKILL') }
    await exited
    const { home } = calls().slice(before).find(call => call.command === 'send')
    homes.push(home)
    assert.equal(readFileSync(join(home, '.config', 'muse-cli', 'cookies.txt'), 'utf8').trim(), COOKIES, 'the killed Host leaves the login')
    return home
  }
  const home = await killed(attempt)
  // Where an earlier release makes it.
  const old = join(tmpdir(), basename(await killed(attempt)))
  renameSync(homes.at(-1)!, old)
  homes.push(old)
  const other = await killed(`${attempt}0`)
  const link = `${home.slice(0, -6)}linked`
  symlinkSync(other, link)
  homes.push(link)
  const file = `${home.slice(0, -6)}a-file`
  writeFileSync(file, '')
  homes.push(file)
  const left = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300_000)'], { env: { SYSTEM_ATTEMPT: attempt }, stdio: 'ignore' })
  t.after(() => { left.kill('SIGKILL') })
  await once(left, 'spawn')
  // A process that has just started may not show its environment yet.
  while (!t.signal.aborted && !processes({ request: { attempt } }).includes(left.pid!)) await new Promise(resolve => setTimeout(resolve, 20))
  assert.ok(processes({ request: { attempt } }).includes(left.pid!), 'the case sees the marked process')

  const kill = t.mock.method(process, 'kill', () => { throw Object.assign(new Error('not permitted'), { code: 'EPERM' }) })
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
  const timer = t.mock.method(globalThis, 'setTimeout', ((done: () => void, ms: number) => (ms === 10_000 ? setImmediate(done) : real(done, ms))) as unknown as typeof setTimeout)
  assert.equal(await worker.settle!(`${attempt}0`, ended), true)
  const waited = existsSync(other)
  timer.mock.restore()
  assert.equal(waited, true, 'the answer came first')
  while (existsSync(other)) await new Promise(resolve => setTimeout(resolve, 20))

  const { TMPDIR } = process.env
  t.after(() => { if (TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = TMPDIR })
  process.env.TMPDIR = join(home, 'absent')
  assert.equal(await worker.settle!(attempt, ended), true, 'a temporary directory that is not there holds no home')
})

test('a cancel in the pause between two readings of the history ends the pause', { timeout: 300_000 }, async t => {
  const controller = new AbortController()
  const real = globalThis.setTimeout
  // While there is no report the pause is 30 s. Here it never passes by itself, and the cancel comes once it has begun.
  t.mock.method(globalThis, 'setTimeout', ((done: () => void, ms: number) => {
    if (ms !== 30_000) return real(done, ms)
    setImmediate(() => controller.abort())
    return real(() => {}, 0)
  }) as unknown as typeof setTimeout)
  const { worker, calls } = setup(t, 'says', {}, { text: 'Next I check the late cases.' })
  const result = await worker.run(request({ ...quoting, signal: controller.signal }))
  assert.equal(result.status, 'cancelled', result.reason)
  assert.deepEqual(calls().map(call => call.command), ['session-start', 'send', 'history', 'session-delete'])
})

test('a side chat still finishing its reply is deleted once muse.ai allows it', { timeout: 300_000 }, async t => {
  const { worker, calls } = setup(t, 'busy')
  const result = await worker.run(request())
  assert.equal(result.status, 'succeeded', result.reason)
  assert.deepEqual(calls().map(call => call.command), ['session-start', 'send', 'history', 'session-delete', 'session-delete'])
  assert.match(result.log!, /side chat deleted: yes/)
})
