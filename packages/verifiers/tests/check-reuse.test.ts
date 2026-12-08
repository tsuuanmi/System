/** The reuse index reads the store once per verify, not once per check. */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Artifacts } from '@system/artifacts/contract'
import { git } from '@system/git'
import { makeRepo } from '../../testing/support/repo.ts'
import { reuseIndex } from '../src/check-reuse.ts'
import type { Checks } from '../src/checks.ts'

type Stored = { kind: string; content: unknown }

function fakeStore(items: Record<string, Stored>) {
  const reads: string[] = []
  const lists: string[] = []
  const artifacts = {
    idsByKind: (kind: string) => {
      lists.push(kind)
      return Object.keys(items).filter((id) => items[id]!.kind === kind)
    },
    get: (id: string) => {
      reads.push(id)
      return { state: 'stored', envelope: items[id] }
    },
    content: (id: string, kind: string) => {
      reads.push(id)
      return items[id]!.kind === kind ? items[id]!.content : undefined
    },
  } as unknown as Artifacts
  return { artifacts, reads, lists }
}

const run = (name: string, key: string, extra: object = {}): Stored => ({ kind: 'check-run', content: { name, key, exitCode: 0, timedOut: false, ...extra } })
const verdict = (evidence: string[], reason = 'all passed'): Stored => ({
  kind: 'verdict',
  content: { verdict: 'pass', reason, evidence, verifier: { ref: 'code.required-checks' } },
})
const checks = { name: 'repo-checks-v1', source: { repository: '/nowhere', commit: 'c', path: '.system/checks.yaml' }, checks: [] } as unknown as Checks

test('find: one pass over the verdicts and the check-runs answers every check', async () => {
  const { artifacts, reads, lists } = fakeStore({
    r1: run('lint', 'k-lint'),
    r2: run('test', 'k-test'),
    r3: run('docs', 'k-docs', { exitCode: 1 }),
    r4: run('old', 'k-old'),
    v1: verdict(['r1', 'r2', 'r3']),
  })
  const index = reuseIndex(artifacts, '/nowhere', { checks, extraNames: [], nodeVersion: 'v24' })
  assert.deepEqual(await index.find('k-lint', 'lint'), { run: 'r1', verdict: 'v1' })
  assert.deepEqual(await index.find('k-test', 'test'), { run: 'r2', verdict: 'v1' })
  assert.equal(await index.find('k-docs', 'docs'), undefined, 'a failed run is not reused')
  assert.equal(await index.find('k-old', 'old'), undefined, 'a run no pass verdict names is not reused')
  assert.equal(await index.find('k-lint', 'test'), undefined, 'the name must match too')
  assert.deepEqual(lists, ['verdict', 'check-run'])
  assert.deepEqual(reads, ['v1', 'r1', 'r2', 'r3'], 'each stored Artifact is read once, however many checks ask')
})

test('find: a verdict that ran a check is named over one that reused it; timed out or leftover runs never count', async () => {
  const { artifacts } = fakeStore({
    r1: run('lint', 'k'),
    r2: run('slow', 'k2', { timedOut: true }),
    r3: run('leaky', 'k3', { leftovers: ['Xvfb pid 1'] }),
    v1: verdict(['r1'], 'all 1 check(s) run passed; run: lint pass (reused sha256:x)'),
    v2: verdict(['r1', 'r2', 'r3']),
  })
  const index = reuseIndex(artifacts, '/nowhere', { checks, extraNames: [], nodeVersion: 'v24' })
  assert.deepEqual(await index.find('k', 'lint'), { run: 'r1', verdict: 'v2' })
  assert.equal(await index.find('k2', 'slow'), undefined)
  assert.equal(await index.find('k3', 'leaky'), undefined)
})

test('keyOf: a pass under checkWritable is not reused once the name is removed (Item sbxenv-2)', async () => {
  const { dir } = makeRepo({ tmp: mkdtempSync(join(tmpdir(), 'reuse-writable-')), files: { 'a.txt': 'x' } })
  const commit = (await git(dir, ['rev-parse', 'HEAD'])).trim()
  const one = { name: 'lint', run: 'true', timeoutSeconds: 60 } as unknown as Checks['checks'][number]
  const withChecks = { ...checks, checks: [one] } as Checks
  const key = (writable?: string[]) =>
    reuseIndex(fakeStore({}).artifacts, dir, { checks: withChecks, extraNames: ['X'], nodeVersion: 'v24', ...(writable ? { writable } : {}) }).keyOf(
      one,
      commit,
      commit,
    )
  const open = await key(['X'])
  assert.notEqual(open, await key([]), 'removing X changes the key')
  assert.equal(await key([]), await key(), 'no writable names is the key before this field')
  assert.equal(await key(['B', 'A']), await key(['A', 'B']), 'the names are sorted')
})
