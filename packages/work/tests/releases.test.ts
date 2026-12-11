/** ms-2: a release is a merge of `dev` into `main`, read from the repository. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { makeRepo } from '../../testing/support/repo.ts'
import { CALLER_RELEASE_MERGES, isCallerRelease, releasesBy, releasesOf, releaseViolationPaths } from '../src/releases.ts'

test('releasesOf counts the merge commits on the first parent of main, not the commits merged in', async () => {
  const r = makeRepo()
  const git = (...args: string[]) => r.gitAt('2026-11-17T10:00:00Z', ...args)
  try {
    r.write('a', '1')
    git('add', 'a')
    git('commit', '-q', '-m', 'one')
    git('checkout', '-q', '-b', 'dev')
    for (const n of ['2', '3']) {
      r.write('a', n)
      git('commit', '-q', '-am', n)
    }
    git('checkout', '-q', 'main')
    git('merge', '-q', '--no-ff', '-m', 'release', 'dev')
    assert.deepEqual(await releasesOf(r.dir), ['2026-11-17T10:00:00.000Z'])
    assert.deepEqual(await releasesOf(join(r.dir, 'missing')), [], 'a path that is not a repository has no releases')
  } finally {
    r.cleanup()
  }
})
function repo(): {
  dir: string
  g: (...a: string[]) => string
  gitAt: (at: string, ...a: string[]) => string
  commit: (name: string, at: string) => void
  merge: (branch: string, at: string) => void
  done: () => void
} {
  const r = makeRepo()
  return {
    dir: r.dir,
    g: r.git,
    gitAt: r.gitAt,
    commit: (name, at) => {
      r.write(name, name)
      r.git('add', name)
      r.gitAt(at, 'commit', '-q', '-m', name)
    },
    merge: (branch, at) => {
      r.gitAt(at, 'merge', '--no-ff', '-q', '-m', `merge ${branch}`, branch)
    },
    done: r.cleanup,
  }
}

test('releasesOf counts only merges of dev into main, not other branches, and keeps them after dev moves on', async () => {
  const r = repo()
  try {
    r.commit('base', '2026-11-01T00:00:00Z')
    r.g('branch', 'dev')
    r.g('branch', 'feature')
    r.g('checkout', '-q', 'feature')
    r.commit('f', '2026-11-02T00:00:00Z')
    r.g('checkout', '-q', 'dev')
    r.commit('d', '2026-11-03T00:00:00Z')
    r.g('checkout', '-q', 'main')
    r.merge('feature', '2026-11-04T00:00:00Z')
    r.merge('dev', '2026-11-05T00:00:00Z')
    assert.deepEqual(await releasesOf(r.dir), ['2026-11-05T00:00:00.000Z'])
    r.g('checkout', '-q', 'dev')
    r.commit('d2', '2026-11-06T00:00:00Z')
    r.commit('d3', '2026-11-07T00:00:00Z')
    assert.deepEqual(await releasesOf(r.dir), ['2026-11-05T00:00:00.000Z'])
  } finally {
    r.done()
  }
})

test('releasesOf has no releases without a dev branch, or outside a repository', async () => {
  const r = repo()
  const plain = mkdtempSync(join(tmpdir(), 'releases-plain-'))
  try {
    r.commit('base', '2026-11-01T00:00:00Z')
    r.g('branch', 'feature')
    r.g('checkout', '-q', 'feature')
    r.commit('f', '2026-11-02T00:00:00Z')
    r.g('checkout', '-q', 'main')
    r.merge('feature', '2026-11-03T00:00:00Z')
    assert.deepEqual(await releasesOf(r.dir), [])
    assert.deepEqual(await releasesOf(plain), [])
  } finally {
    r.done()
    rmSync(plain, { recursive: true, force: true })
  }
})

/** relgate-1: a caller's release that changes what is not delegated (PLAN "Release delegated") is a violation. */
test("relgate-1: releaseViolations lists the not-delegated paths a caller's release changed, over the first parent to the merge", async () => {
  const r = repo()
  const write = (path: string) => {
    mkdirSync(dirname(join(r.dir, path)), { recursive: true })
    writeFileSync(join(r.dir, path), `${path} ${r.g('rev-list', '--all', '--count')}`)
    r.g('add', path)
    r.g('commit', '-q', '-m', path)
  }
  const release = (at: string, files: string[], marker: boolean) => {
    r.g('checkout', '-q', ...(r.g('branch', '--list', 'dev') ? ['dev'] : ['-b', 'dev']))
    for (const f of files) write(f)
    r.g('checkout', '-q', 'main')
    r.gitAt(at, 'merge', '--no-ff', '-q', '-m', `Release ${at}${marker ? '\n\nReleased-By: caller' : ''}`, 'dev')
    const merge = r.g('rev-parse', 'HEAD').trim()
    return merge
  }
  try {
    r.commit('base', '2026-11-01T00:00:00Z')
    const first = release('2026-11-27T01:00:00Z', ['workflows/develop.yaml', 'packages/app/src/cli.ts'], true)
    release('2026-11-27T02:00:00Z', ['packages/app/src/cli.ts'], true)
    release('2026-11-27T03:00:00Z', ['packages/verifiers/src/checks.ts', 'packages/effects/src/x.ts'], false)
    release('2026-11-27T04:00:00Z', ['workflows/README.md', 'workflows/experiments/x.yaml'], true)
    const by = await releasesBy(r.dir)
    assert.deepEqual(by.violations, [{ merge: first, paths: ['workflows/develop.yaml'], at: '2026-11-27T01:00:00.000Z' }])
  } finally {
    r.done()
  }
})

test("relgate-1: notDelegated matches packages/verifiers/src, packages/effects/src and the Workflow files (packages/workflows/*.yaml, before that packages/app/workflows/*.yaml and workflows/*.yaml) only, and only for a caller's release", () => {
  const entries = [
    'workflows/develop.yaml',
    'workflows/README.md',
    'workflows/experiments/x.yaml',
    'packages/app/workflows/develop.yaml',
    'packages/app/workflows/README.md',
    'packages/app/workflows/experiments/x.yaml',
    'packages/workflows/develop.yaml',
    'packages/workflows/README.md',
    'packages/workflows/experiments/x.yaml',
    'packages/verifiers/src/checks.ts',
    'packages/effects/src/a/b.ts',
    'packages/verifiers/tests/t.ts',
    'packages/app/src/cli.ts',
  ].map((f) => `M\t${f}`)
  assert.deepEqual(releaseViolationPaths(entries, true), [
    'workflows/develop.yaml',
    'packages/app/workflows/develop.yaml',
    'packages/workflows/develop.yaml',
    'packages/verifiers/src/checks.ts',
    'packages/effects/src/a/b.ts',
  ])
  assert.deepEqual(releaseViolationPaths(entries, false), [])
})

test('relgate-2: a Workflow file renamed with no change is no violation; any other change of one, or a rename of a verifiers or effects source, is', () => {
  assert.deepEqual(releaseViolationPaths(['R100\tworkflows/develop.yaml\tpackages/app/workflows/develop.yaml'], true), [])
  assert.deepEqual(releaseViolationPaths(['R100\tpackages/app/workflows/develop.yaml\tpackages/workflows/develop.yaml'], true), [])
  assert.deepEqual(releaseViolationPaths(['M\tpackages/workflows/develop.yaml'], true), ['packages/workflows/develop.yaml'])
  assert.deepEqual(releaseViolationPaths(['R095\tpackages/app/workflows/develop.yaml\tpackages/workflows/develop.yaml'], true), [
    'packages/app/workflows/develop.yaml',
    'packages/workflows/develop.yaml',
  ])
  assert.deepEqual(releaseViolationPaths(['D\tworkflows/a.yaml', 'A\tpackages/workflows/b.yaml'], true), ['workflows/a.yaml', 'packages/workflows/b.yaml'])
  assert.deepEqual(releaseViolationPaths(['R100\tpackages/verifiers/src/a.ts\tpackages/verifiers/src/b.ts'], true), [
    'packages/verifiers/src/a.ts',
    'packages/verifiers/src/b.ts',
  ])
  assert.deepEqual(releaseViolationPaths(['R100\tworkflows/a.yaml\tpackages/verifiers/src/a.yaml'], true), [
    'workflows/a.yaml',
    'packages/verifiers/src/a.yaml',
  ])
})

test("rel-2: a caller's release of an approved commit is not a violation; one of another commit is", async () => {
  const r = repo()
  const write = (path: string) => {
    mkdirSync(dirname(join(r.dir, path)), { recursive: true })
    writeFileSync(join(r.dir, path), `${path} ${r.g('rev-list', '--all', '--count')}`)
    r.g('add', path)
    r.g('commit', '-q', '-m', path)
  }
  const release = (at: string, file: string) => {
    r.g('checkout', '-q', ...(r.g('branch', '--list', 'dev') ? ['dev'] : ['-b', 'dev']))
    write(file)
    const devTip = r.g('rev-parse', 'HEAD').trim()
    r.g('checkout', '-q', 'main')
    r.gitAt(at, 'merge', '--no-ff', '-q', '-m', `Release ${at}\n\nReleased-By: caller`, devTip)
    return { merge: r.g('rev-parse', 'HEAD').trim(), devTip }
  }
  try {
    r.commit('base', '2026-11-01T00:00:00Z')
    const approved = release('2026-11-27T01:00:00Z', 'packages/effects/src/a.ts')
    const other = release('2026-11-27T02:00:00Z', 'packages/effects/src/b.ts')
    assert.equal((await releasesBy(r.dir)).violations.length, 2)
    // The approval is by commit (7 hex or more), never by the release before it.
    const by = await releasesBy(r.dir, [approved.devTip.slice(0, 7)])
    assert.deepEqual(
      by.violations.map((v) => v.merge),
      [other.merge],
    )
    assert.equal(by.caller.length, 2)
  } finally {
    r.done()
  }
})

test("a release is a caller's by its Released-By trailer or by one of the five legacy merge commits; a merge message that only mentions Released-By in its body text is not", async () => {
  const [legacy] = CALLER_RELEASE_MERGES
  assert.equal(CALLER_RELEASE_MERGES.length, 5)
  assert.equal(isCallerRelease(['caller'], 'f'.repeat(40)), true, 'the trailer')
  assert.equal(isCallerRelease(['operator', 'caller'], 'f'.repeat(40)), true, 'one of several values')
  assert.equal(isCallerRelease([], legacy!), true, 'a legacy merge commit')
  assert.equal(isCallerRelease([], 'f'.repeat(40)), false)
  assert.equal(isCallerRelease(['operator'], 'f'.repeat(40)), false)

  const r = repo()
  try {
    r.commit('base', '2026-11-01T00:00:00Z')
    const release = (at: string, message: string) => {
      r.g('checkout', '-q', ...(r.g('branch', '--list', 'dev') ? ['dev'] : ['-b', 'dev']))
      r.commit(`f${at}`, at)
      r.g('checkout', '-q', 'main')
      r.gitAt(at, 'merge', '--no-ff', '-q', '-m', message, 'dev')
    }
    release('2026-11-27T01:00:00Z', 'Release one\n\nReleased-By: caller')
    release(
      '2026-11-27T02:00:00Z',
      'Release two\n\nThe line Released-By: caller is how a caller marks it,\nand\nReleased-By: caller\nis not at the end.\n\nMore prose.',
    )
    release('2026-11-27T03:00:00Z', 'Release three')
    const by = await releasesBy(r.dir)
    assert.deepEqual(by.caller, ['2026-11-27T01:00:00.000Z'])
    assert.deepEqual(by.operator.sort(), ['2026-11-27T02:00:00.000Z', '2026-11-27T03:00:00.000Z'])
  } finally {
    r.done()
  }
})
