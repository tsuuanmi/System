/** The states of the recorded pull requests, read from the GitHub CLI stand-in. */
import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { WorkView } from '@system/api'
import { pullRequestStates } from '../src/pull-requests.ts'
import { readState, writeState } from './fixtures/ghstate.ts'

/** The stand-in on the PATH, its state file, and `started`, told of each process this one starts just before it runs. */
function standIn(t: TestContext, started: (child: ChildProcess) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'system-pull-requests-'))
  const path = process.env.PATH
  const children: ChildProcess[] = []
  const seen = (message: unknown) => {
    const { process: child } = message as { process: ChildProcess }
    children.push(child)
    started(child)
  }
  subscribe('child_process', seen)
  t.after(() => {
    unsubscribe('child_process', seen)
    for (const child of children) child.kill('SIGKILL')
    process.env.PATH = path
    delete process.env.FAKE_GH_STATE
    rmSync(dir, { recursive: true, force: true })
  })
  symlinkSync(resolve(import.meta.dirname, 'fixtures/gh.mjs'), join(dir, 'gh'))
  process.env.PATH = `${dir}:${path}`
  return { dir, file: (process.env.FAKE_GH_STATE = join(dir, 'github.json')) }
}

const opened = (repository: string, number: number, id = `${repository}#${number}`) => ({ id, publication: { repository, number } }) as WorkView

test('each Work gets the state of the pull request of its own repository, however old, and a call that fails leaves only its own numbers unknown, with five calls at once', async (t) => {
  let running = 0
  let most = 0
  const { dir, file } = standIn(t, (child) => {
    most = Math.max(most, ++running)
    child.once('exit', () => {
      running--
    })
  })
  const mergedAt = '2026-12-20T00:00:00Z'
  const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1)
  writeState(file, {
    remote: dir,
    calls: [],
    repositories: ['test/other', 'test/partly'],
    unreadable: { repository: 'test/partly', number: 101, after: 13 },
    prs: [
      ...numbers(1100).map((number) => ({ number, state: 'MERGED', mergedAt })),
      { number: 7, state: 'CLOSED', repository: 'test/other' },
      ...numbers(101).map((number) => ({ number, state: 'OPEN', repository: 'test/partly' })),
    ],
  })
  const states = await pullRequestStates([
    ...numbers(1100).map((number) => opened('test/project', number)),
    opened('test/project', 1, 'same'),
    opened('test/other', 7),
    ...numbers(101).map((number) => opened('test/partly', number)),
  ])
  assert.deepEqual(Object.fromEntries(['test/project#1', 'same', 'test/other#7', 'test/partly#100', 'test/partly#101'].map((id) => [id, states.get(id)])), {
    'test/project#1': { state: 'merged', mergedAt },
    same: { state: 'merged', mergedAt },
    'test/other#7': { state: 'closed' },
    'test/partly#100': { state: 'open' },
    'test/partly#101': { state: 'unknown', reason: 'HTTP 502: 502 Bad Gateway' },
  })
  assert.deepEqual(
    Object.entries(Object.groupBy(states.values(), ({ state }) => state))
      .map(([state, all]) => [state, all!.length])
      .sort(),
    [
      ['closed', 1],
      ['merged', 1101],
      ['open', 100],
      ['unknown', 1],
    ],
  )
  const asked = readState(file).calls.map(({ args }: { args: string[] }) => args.join(' ').match(/pullRequest\(/g)?.length)
  assert.deepEqual(
    asked.sort((a: number, b: number) => a - b),
    [1, ...Array(12).fill(100)],
    'at most 100 numbers in one call; the one that failed is not among these',
  )
  assert.equal(most, 5, 'the most calls at once')
})

test('a git host that hangs is given 20 seconds for all calls together: what it answered stays, and the rest is unknown', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const repositories = Array.from({ length: 12 }, (_, index) => `test/r${index}`)
  const state = { calls: [], repositories, prs: repositories.map((repository) => ({ number: 1, state: 'OPEN', repository })) }
  const second = Promise.withResolvers<void>()
  let calls = 0
  const { dir, file } = standIn(t, () => {
    calls++
    // The first five have answered when the sixth starts.
    if (calls === 6) writeState(file, { ...state, remote: dir, mode: 'hang' })
    if (calls === 10) second.resolve()
  })
  writeState(file, { ...state, remote: dir })
  const answer = pullRequestStates(repositories.map((repository) => opened(repository, 1)))
  t.mock.timers.tick(10_000)
  await second.promise
  t.mock.timers.tick(10_000)
  const states = await answer
  assert.deepEqual(
    [...states.values()],
    [...Array(5).fill({ state: 'open' }), ...Array(7).fill({ state: 'unknown', reason: 'the git host did not answer for all pull requests in 20 s' })],
  )
  assert.equal(calls, 10, 'nothing is asked after the limit')
})
