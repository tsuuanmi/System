/** Several attempts at once on one Account (ADR-0026): tabs of one Chrome, each answer to its own prompt. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { profileLockPid } from '../src/launch.ts'
import { webWorker } from '../src/worker.ts'
import { account, evidenceOf, eventually, memory, request, root, site, skip, task, text, web } from './attempt-support.ts'

const TOPICS = ['alpha', 'bravo', 'charlie']
/** The fake answers each prompt with the topic it names, after `thinkMs`. */
const echo = (prompt: string) => ['~~~~report', `about ${TOPICS.find((topic) => prompt.includes(`topic ${topic}`))}`, '~~~~'].join('\n')

test('three attempts at once on one Account share one Chrome, and each gets the answer to its own prompt', { skip }, async () => {
  const fake = await site({ answer: echo, thinkMs: 1500 })
  const { artifacts } = memory()
  const config = web(fake)
  const worker = webWorker(account(config, { maxConcurrentAttempts: 3 }), artifacts, join(root, 'attempts'))
  const pids = new Set<number>()
  const watch = setInterval(() => {
    const pid = profileLockPid(config.profileDir)
    if (pid !== undefined) pids.add(pid)
  }, 50)
  const results = await Promise.all(
    TOPICS.map(async (topic) => worker.run(request({ task: await task(artifacts, `Write about topic ${topic}.`) }, ['report']))),
  )
  clearInterval(watch)
  for (const [i, result] of results.entries()) {
    assert.equal(result.status, 'succeeded', result.reason)
    assert.equal(await text(artifacts, result.outputs.report!), `about ${TOPICS[i]}`)
  }
  assert.equal(pids.size, 1, 'one Chrome for the three attempts')
  // Each prompt reached the Site once, whole, and alone in its message.
  assert.equal(fake.sent.length, 3)
  for (const topic of TOPICS) assert.equal(fake.sent.filter((sent) => sent.prompt.includes(`topic ${topic}`)).length, 1)
  for (const sent of fake.sent) assert.equal(TOPICS.filter((topic) => sent.prompt.includes(`topic ${topic}`)).length, 1)
  const evidence = await Promise.all(results.map((result) => evidenceOf(artifacts, result)))
  assert.ok(
    evidence.some((record) => record.sharedBrowser),
    'an attempt saw another attempt’s tab',
  )
  assert.ok(evidence.every((record) => typeof record.composeWaitMs === 'number'))
  assert.equal(profileLockPid(config.profileDir), undefined, 'the last tab ended Chrome')
})

test('a cancelled attempt closes its own tab only: the other attempt of the Account still answers, then Chrome ends', { skip }, async () => {
  // The answer to the attempt that is cancelled waits for the cancel. Timed, it came first on a slow machine, where the other
  // prompt took longer to reach the page than the answer took (GitHub run 47665440993 of 2026-12-06: `succeeded`, not `cancelled`).
  const { promise: afterCancel, resolve: answerNow } = Promise.withResolvers<void>()
  const fake = await site({ answer: echo, held: (prompt) => (prompt.includes('topic alpha') ? afterCancel : undefined) })
  const { artifacts } = memory()
  const config = web(fake)
  const worker = webWorker(account(config, { maxConcurrentAttempts: 2 }), artifacts, join(root, 'attempts'))
  const stop = new AbortController()
  const cancelled = worker.run(request({ task: await task(artifacts, 'Write about topic alpha.') }, ['report'], stop.signal))
  const stays = worker.run(request({ task: await task(artifacts, 'Write about topic bravo.') }, ['report']))
  await eventually(() => fake.sent.length >= 2, 'both prompts reached the page')
  stop.abort()
  const first = await cancelled
  answerNow()
  const second = await stays
  assert.equal(first.status, 'cancelled')
  assert.equal(second.status, 'succeeded', second.reason)
  assert.equal(await text(artifacts, second.outputs.report!), 'about bravo')
  assert.equal(profileLockPid(config.profileDir), undefined)
})
