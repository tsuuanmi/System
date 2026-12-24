/** The states of the recorded pull requests, read from the GitHub CLI stand-in. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import type { WorkView } from '@system/api'
import { pullRequestStates } from '../src/pull-requests.ts'
import { readState, writeState } from './fixtures/ghstate.ts'

test('each Work gets the state of the pull request of its own repository, however old, and a call that fails leaves only its own numbers unknown', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'system-pull-requests-'))
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path; delete process.env.FAKE_GH_STATE; rmSync(dir, { recursive: true, force: true }) })
  symlinkSync(resolve(import.meta.dirname, 'fixtures/gh.mjs'), join(dir, 'gh'))
  process.env.PATH = `${dir}:${path}`
  const file = process.env.FAKE_GH_STATE = join(dir, 'github.json')
  const mergedAt = '2026-12-20T00:00:00Z'
  const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1)
  writeState(file, {
    remote: dir, calls: [], repositories: ['test/other', 'test/partly'], unreadable: { repository: 'test/partly', number: 101, after: 13 },
    prs: [...numbers(1100).map(number => ({ number, state: 'MERGED', mergedAt })), { number: 7, state: 'CLOSED', repository: 'test/other' }, ...numbers(101).map(number => ({ number, state: 'OPEN', repository: 'test/partly' }))],
  })
  const opened = (repository: string, number: number, id = `${repository}#${number}`) => ({ id, publication: { repository, number } }) as WorkView
  const states = await pullRequestStates([...numbers(1100).map(number => opened('test/project', number)), opened('test/project', 1, 'same'), opened('test/other', 7), ...numbers(101).map(number => opened('test/partly', number))])
  assert.deepEqual(Object.fromEntries(['test/project#1', 'same', 'test/other#7', 'test/partly#100', 'test/partly#101'].map(id => [id, states.get(id)])), {
    'test/project#1': { state: 'merged', mergedAt },
    same: { state: 'merged', mergedAt },
    'test/other#7': { state: 'closed' },
    'test/partly#100': { state: 'open' },
    'test/partly#101': { state: 'unknown', reason: 'HTTP 502: 502 Bad Gateway' },
  })
  assert.deepEqual(Object.entries(Object.groupBy(states.values(), ({ state }) => state)).map(([state, all]) => [state, all!.length]).sort(), [['closed', 1], ['merged', 1101], ['open', 100], ['unknown', 1]])
  const asked = readState(file).calls.map(({ args }: { args: string[] }) => args.join(' ').match(/pullRequest\(/g)?.length)
  assert.deepEqual(asked.sort((a: number, b: number) => a - b), [1, ...Array(12).fill(100)], 'at most 100 numbers in one call; the one that failed is not among these')
})
