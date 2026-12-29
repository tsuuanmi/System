/** The calls of `src/ssh.ts` to another machine, through the stand-in for `ssh`. */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mock, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { callMachine } from '../src/ssh.ts'

test('a call gives ssh the home and the agent of the operator, takes no longer answer than its caller allows, ends when it is aborted, and no error holds what ssh printed', {
  timeout: 300_000,
}, async (t) => {
  const bin = mkdtempSync('/var/tmp/system-ssh-')
  const { PATH, SSH_AUTH_SOCK } = process.env
  const said = mock.method(process.stderr, 'write', () => true)
  t.after(() => {
    said.mock.restore()
    process.env.PATH = PATH
    if (SSH_AUTH_SOCK === undefined) delete process.env.SSH_AUTH_SOCK
    else process.env.SSH_AUTH_SOCK = SSH_AUTH_SOCK
    rmSync(bin, { recursive: true, force: true })
  })
  symlinkSync(join(import.meta.dirname, 'fixtures', 'ssh.mjs'), join(bin, 'ssh'))
  process.env.PATH = `${bin}:${PATH}`
  process.env.SSH_AUTH_SOCK = join(bin, 'agent')
  const log = join(bin, 'host.log')
  const machine = { name: 'other', ssh: 'checks@host', checkout: '/nowhere', node: '/nowhere/node' }
  const send = (fault: unknown, more: { answerBytes?: number; signal?: AbortSignal } = {}) => {
    rmSync(log, { force: true })
    writeFileSync(join(bin, 'host.json'), JSON.stringify({ home: bin, faults: { look: fault } }))
    const protocol = {
      label: 'a test',
      program: 'program.ts',
      version: 1,
      answers: { look: z.object({ text: z.string() }) },
      answerBytes: more.answerBytes ?? 1000,
    }
    return callMachine(machine, protocol, { request: 'look' }, { timeoutMs: 600_000, signal: more.signal })
  }
  const called = () => JSON.parse(readFileSync(log, 'utf8')) as { sent: string[] }

  const answer = JSON.stringify({ text: 'x'.repeat(500) })
  assert.deepEqual(await send({ answer }, { answerBytes: answer.length }), JSON.parse(answer))
  for (const name of ['HOME', 'SSH_AUTH_SOCK']) assert.ok(called().sent.includes(name), `ssh gets no ${name}`)
  await assert.rejects(send({ answer }, { answerBytes: answer.length - 1 }), /^Error: its answer to look was too long$/)

  // `cause` and every other property too.
  await assert.rejects(send('down'), (error: Error) => {
    assert.equal(error.message, 'it did not answer look')
    assert.doesNotMatch(JSON.stringify(error, Object.getOwnPropertyNames(error)), /connection refused/)
    return true
  })
  assert.match(String(said.mock.calls.at(-1)!.arguments[0]), /connection refused/, 'the stand-in printed it')

  const stopper = new AbortController()
  const hangs = send('hang', { signal: stopper.signal })
  const outcome = assert.rejects(hangs, /the Host stops/)
  for (const end = Date.now() + 120_000; ; await delay(50)) {
    try {
      called()
      break
    } catch (error) {
      if (Date.now() > end) throw error
    }
  }
  stopper.abort(new Error('the Host stops'))
  await Promise.race([outcome, delay(120_000, undefined, { ref: false }).then(() => assert.fail('the call goes on'))])
})
