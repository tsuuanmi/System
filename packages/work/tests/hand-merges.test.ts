/** meas-2: merges on `dev` and `m/*` that no Work recorded are read from git and assist their Item. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { handMerges } from '../src/hand-merges.ts'

test('handMerges lists first-parent merges of dev and m/* in the range that no Work recorded, with the Item their commits name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hand-merges-'))
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' }
  const g = (at: string, ...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...a], { env: { ...env, GIT_COMMITTER_DATE: at, GIT_AUTHOR_DATE: at }, encoding: 'utf8' }).trim()
  const commit = (at: string, file: string, message: string) => { writeFileSync(join(dir, file), message); g(at, 'add', '-A'); g(at, 'commit', '-q', '-m', message) }
  try {
    g('2026-11-01T00:00:00Z', 'init', '-q', '-b', 'dev')
    commit('2026-11-01T00:00:00Z', 'a', 'base')
    const merge = (at: string, branch: string, file: string, message: string, into: string) => {
      g(at, 'checkout', '-q', '-b', branch, into); commit(at, file, message); g(at, 'checkout', '-q', into)
      g(at, 'merge', '--no-ff', '-q', '-m', `Merge ${branch} into ${into}`, branch)
      return g(at, 'rev-parse', 'HEAD')
    }
    const recorded = merge('2026-11-20T01:00:00Z', 'system/w1', 'b', 'wf-1: by a Work', 'dev')
    const byHand = merge('2026-11-20T02:00:00Z', 'fix/x', 'c', 'wf-2: pushed by hand', 'dev')
    merge('2026-11-01T01:00:00Z', 'old/y', 'd', 'wf-3: before the range', 'dev')
    g('2026-11-20T03:00:00Z', 'checkout', '-q', '-b', 'm/plugins', 'dev')
    const onMilestone = merge('2026-11-20T04:00:00Z', 'fix/z', 'e', 'rm-2: on a milestone branch', 'm/plugins')
    const got = await handMerges([dir], '2026-11-15T00:00:00Z', undefined, new Set([recorded]))
    assert.deepEqual(got.map((h) => [h.item, h.commit]).sort(), [['rm-2', onMilestone], ['wf-2', byHand]].sort())
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('handMerges is empty for a path that is not a repository', async () => {
  assert.deepEqual(await handMerges(['/nonexistent-repository'], '2026-11-15T00:00:00Z', undefined, new Set()), [])
})
