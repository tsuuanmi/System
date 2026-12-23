/** The states of the recorded pull requests, read from the GitHub CLI stand-in. */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import type { WorkView } from '@system/api'
import { pullRequestStates } from '../src/pull-requests.ts'
import { writeState } from './fixtures/ghstate.ts'

test('each Work gets the state of the pull request of its own repository, and one that cannot be read leaves only its own unknown', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'system-pull-requests-'))
  const path = process.env.PATH
  t.after(() => { process.env.PATH = path; delete process.env.FAKE_GH_STATE; rmSync(dir, { recursive: true, force: true }) })
  symlinkSync(resolve(import.meta.dirname, 'fixtures/gh.mjs'), join(dir, 'gh'))
  process.env.PATH = `${dir}:${path}`
  process.env.FAKE_GH_STATE = join(dir, 'github.json')
  writeState(process.env.FAKE_GH_STATE, {
    remote: dir, calls: [], repositories: ['test/other'], unreadable: { repository: 'test/gone', after: 2 },
    prs: [{ number: 7, state: 'MERGED' }, { number: 7, state: 'CLOSED', repository: 'test/other' }],
  })
  const opened = (id: string, repository: string) => ({ id, publication: { repository, number: 7 } }) as WorkView
  const states = await pullRequestStates([opened('merged', 'test/project'), opened('closed', 'test/other'), opened('gone', 'test/gone')])
  assert.deepEqual(Object.fromEntries(states), {
    merged: { state: 'merged', mergedAt: '2026-12-20T00:00:00Z' },
    closed: { state: 'closed' },
    gone: { state: 'unknown', reason: 'could not resolve to a Repository' },
  })
})
