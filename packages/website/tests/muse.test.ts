/**
 * Muse website Worker, against a stand-in of the muse-cli command. What every row of the package shares is
 * proven in gemini.test.ts and chatgpt.test.ts; this file proves the turn: a side chat of its own, one send,
 * the side chat deleted whatever the end, the login in a private home that is removed, and the error classes.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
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
after(() => rmSync(runnersHome, { recursive: true, force: true }))
const request = (over: Partial<WorkerRequest> = {}): WorkerRequest => ({
  work: 'w-1', attempt: 'w-1/idea-a/1', step: 'idea-a', produces: 'text', instructions: 'Name one idea.', signal: new AbortController().signal, ...over,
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
function setup(t: TestContext, behave: string, account: { waitSeconds?: number; settleSeconds?: number } = {}, says: { remove?: 'refused' | 'hangs'; text?: string; later?: (string | { writing: string })[] } = {}) {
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
  const [worker] = museWorkers({ accounts: [{ ref: 'muse-website/1', cookiesRef: 'MUSE_WEBSITE_COOKIES_1', command, settleSeconds: 0, ...account }] },
    { credentials: { async resolve(ref) { assert.equal(ref, 'MUSE_WEBSITE_COOKIES_1'); return { value: COOKIES } } } })
  const calls = () => {
    const logged = existsSync(log) ? readFileSync(log, 'utf8') : ''
    assert.equal(logged.includes(RUNNERS_LOGIN), false, 'no call read the login of the runner')
    return logged.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  }
  return { worker: worker!, calls, command, dir }
}

/** Starts the cases of `t` one by one, and none once `t` was cancelled: it would run, and replace the clock, beside the next test. */
function casesOf(t: TestContext) {
  return async (name: string, run: (t: TestContext) => Promise<void>) => { if (!t.signal.aborted) await t.test(name, run) }
}

/** Replaces the clock: only a pause moves the time, and it passes at once. The first pause also sets it back by `back` seconds. Returns the pauses asked for, in seconds. */
function clock(t: TestContext, back = 0): number[] {
  const pauses: number[] = []
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'setTimeout', ((done: () => void, ms: number) => { pauses.push(ms / 1000); now += ms - back * 1000; back = 0; return setImmediate(done) }) as unknown as typeof setTimeout)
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
  await one('a message is written for over five minutes, and a report comes after it', async t => {
    const pauses = clock(t, 60)
    const { worker } = setup(t, 'says', { waitSeconds: 600 }, { text: announcement, later: [...Array(12).fill({ writing: 'I am' }), 'I am still checking.', report] })
    const result = await worker.run(request(quoting))
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, report)
    assert.deepEqual(pauses, [30, 1, ...Array(13).fill(30)], 'a clock set back leaves a pause of 1 s')
  })
  await one('the research synthesis is only announced, and comes later', async t => {
    clock(t)
    const written = 'The reports support a limit of 20.\n\n> [gemini-website.report:1]'
    const { worker } = setup(t, 'says', { settleSeconds: 5, waitSeconds: 60 }, { text: 'Synthesizing the three investigation reports…', later: [written] })
    const result = await worker.run(request(synthesis))
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(result.text, written)
  })
  await one('the research synthesis is refused', async t => {
    clock(t)
    const { worker, calls } = setup(t, 'says', { settleSeconds: 5, waitSeconds: 400 }, { text: "Sorry, I can't help you with this request at the moment." })
    const result = await worker.run(request(synthesis))
    assert.equal(result.status, 'failed', result.text)
    assert.equal(result.unavailable, 'overloaded', 'another Worker takes the step')
    assert.match(result.reason!, /had given no report, only: "Sorry, I can't help you/)
    assert.equal(calls().filter(call => call.command === 'send').length, 1)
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
  await one('another pause would pass waitSeconds', async t => {
    const pauses = clock(t)
    const settling = await setup(t, 'says', { settleSeconds: 30, waitSeconds: 12 }, { text: 'Next I check the late cases.', later: ['One idea.'] }).worker.run(request())
    assert.equal(settling.status, 'succeeded', settling.reason)
    assert.equal(settling.text, 'One idea.', 'the answer that came at the last read')
    assert.deepEqual(pauses, [5, 5], 'no shorter last pause')
  })
})

test('a short text without a quotation or an address is no report, and only a step that asks for a report is judged so', () => {
  const longest = "I have read the two release pages and the changelog, and the numbers in them do not agree with each other. Next I'll open the repository in the live browser and compare the tagged files before I write the report."
  assert.equal(longest.length, 212, 'as long as the longest seen')
  for (const text of [
    "Exact line numbers aren't recoverable from the text, so I am checking both in the live GitHub pages.",
    "Sorry, I can't help you with this request right now. Is there anything else I can help you with?",
    longest,
  ]) assert.equal(isNoReport(text), true, text)
  for (const text of ['Read https://example.org/limits: the limit is 20.', 'The limit:\n> at most 20 events']) assert.equal(isNoReport(text), false, text)
  const asking = research.filter(({ instructions, reads }) => asksReport(request({ stepInstructions: instructions, inputs: reads?.map(step => ({ step, text: 'The limit is 20.' })) })))
  assert.deepEqual(asking.map(step => step.id), ['report', 'synthesis'], 'of every step of the research Workflow')
  assert.equal(asksReport(request({ ...quoting, inputs: [{ step: 'report', text: 'The limit is 20.' }] })), false)
})

test('a refused login, no reply, a failed command and a refused request end the Attempt after at most one send, each in its class, and the side chat is still deleted', async t => {
  for (const [behave, expected] of [
    ['auth', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['401', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['403', { unavailable: 'signed-out', commands: ['session-start'] }],
    ['noreply', { unavailable: 'overloaded', reason: /no reply came within 900 s; the message was not sent again/, commands: ['session-start', 'send', 'session-delete'] }],
    ['gateway', { unavailable: 'overloaded', reason: /gateway error: 503/, commands: ['session-start', 'send', 'session-delete'] }],
    ['408', { unavailable: 'overloaded', reason: /gateway status=408/, commands: ['session-start', 'send', 'session-delete'] }],
    ['409', { unavailable: 'overloaded', reason: /gateway status=409/, commands: ['session-start', 'send', 'session-delete'] }],
    ['429', { unavailable: 'quota', reason: /gateway status=429/, commands: ['session-start', 'send', 'session-delete'] }],
    ['upgrade-429', { unavailable: 'overloaded', reason: /refused the WebSocket connection \(HTTP 429\)/, commands: ['session-start', 'send', 'session-delete'] }],
    ['upgrade-401', { unavailable: 'signed-out', commands: ['session-start', 'send', 'session-delete'] }],
    ['upgrade-403', { unavailable: 'signed-out', commands: ['session-start', 'send', 'session-delete'] }],
    ['refused', { reason: /gateway status=400/, commands: ['session-start', 'send', 'session-delete'] }],
    ['usage', { reason: /unrecognized arguments/, commands: ['session-start', 'send', 'session-delete'] }],
  ] as const) {
    await t.test(behave, async t => {
      const { worker, calls } = setup(t, behave)
      const result = await worker.run(request())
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

test('once cancelled, the delete of the side chat is given up within the 30 s a cancel may take, between two tries or in one', { timeout: 300_000 }, async t => {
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

test('settle ends a process that carries the mark of the Attempt before it answers true', { timeout: 300_000 }, async t => {
  const attempt = `muse-settle-${randomUUID()}/a-1`
  const left = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300_000)'], { env: { SYSTEM_ATTEMPT: attempt }, stdio: 'ignore' })
  t.after(() => { left.kill('SIGKILL') })
  await once(left, 'spawn')
  const { worker } = setup(t, 'ok')
  assert.deepEqual(processes({ request: { attempt } }), [left.pid], 'the case sees the marked process')
  assert.equal(await worker.settle!(attempt, { work: 'muse-settle', step: 'a', produces: 'text' }), true)
  assert.deepEqual(processes({ request: { attempt } }), [], 'no marked process is left')
})

test('a cancel in the pause between two readings of the history ends the pause', { timeout: 60_000 }, async t => {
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
