import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { prepareRelease, type ReleaseHost } from '../src/release.ts'
import { git } from '../../testing/support/repo.ts'
import { mergedWork } from '../../testing/support/records.ts'

/** A Host that answers each method from its handler; an unlisted one is a test bug. */
const fakeHost = (handlers: Record<string, (params: any) => unknown>): ReleaseHost => ({
  call: (async (method: string, params: unknown) => {
    const h = handlers[method]
    if (!h) throw new Error(`unexpected ${method}`)
    return h(params)
  }) as ReleaseHost['call'],
})

/** A repository with origin, `main`, and `dev` with two Work merges after it (one touching a non-delegated path). */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'release-prepare-'))
  git(root, 'init', '--bare', '-b', 'main', 'origin.git')
  const repo = join(root, 'repo')
  git(root, 'clone', '-q', 'origin.git', 'repo')
  const commit = (message: string, file: string) => {
    mkdirSync(join(repo, file, '..'), { recursive: true })
    writeFileSync(join(repo, file), message)
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', message)
    return git(repo, 'rev-parse', 'HEAD')
  }
  commit('base', 'README.md')
  git(repo, 'push', '-q', 'origin', 'HEAD:main')
  git(repo, 'checkout', '-q', '-b', 'dev')
  const one = commit('one', 'docs/a.md')
  commit('waiver', 'docs/w.md')
  git(repo, 'commit', '-q', '--amend', '-m', 'waiver\n\nDocs-Unchanged: docs/z.md - still true')
  const two = commit('two', 'packages/effects/src/x.ts')
  const three = commit('three', 'docs/c.md')
  git(repo, 'push', '-q', 'origin', 'dev')
  const current = join(root, 'install', 'current')
  mkdirSync(join(root, 'install', 'releases', 'aaaaaaa1111'), { recursive: true })
  symlinkSync(join(root, 'install', 'releases', 'aaaaaaa1111'), current)
  return { root, repo, one, two, three, current }
}

const withEffects = (id: string, item: string | undefined, mergeCommit: string, account: string) =>
  mergedWork(id, { account, mergeCommit, ...(item ? { item: { id: item, repository: 'x' } } : {}) }) as any

test('rel-1: release prepare pushes release/<7 hex> at the commit and reports the merged Works, Items, defects, waivers and non-delegated paths', async () => {
  const f = fixture()
  const records: Record<string, any> = {
    'work:aaaaaaaa1': withEffects('work:aaaaaaaa1', 'ab-1', f.one, 'claude-a'),
    'work:bbbbbbbb2': withEffects('work:bbbbbbbb2', 'ab-2', f.two, 'codex-b'),
    'work:cccccccc3': withEffects('work:cccccccc3', 'ab-3', f.three, 'claude-a'),
  }
  const host = fakeHost({
    'work.list': () => Object.values(records).map((r) => ({ id: r.id, status: 'succeeded', specId: 's', item: r.events[0].item.id })),
    'work.show': ({ workId }) => records[workId!],
    'work.report': ({ workId }) => ({ id: workId, usage: { costUsdEstimate: workId!.endsWith('1') ? 1.5 : 2.25 } }),
    'defect.list': () => ({
      defects: [
        { id: 'sha256:d1', item: 'ab-2', foundBy: 'work:x', reason: 'broke it', date: '2026-11-28' },
        { id: 'sha256:d2', item: 'ab-1', foundBy: 'x', reason: 'withdrawn one', date: '2026-11-28' },
        { id: 'sha256:d3', item: 'ab-1', foundBy: 'work:y', reason: 'caught by test', guardrail: 'packages/install/tests/release.test.ts', date: '2026-11-28' },
      ],
      withdrawals: [{ withdraws: 'sha256:d2', reason: 'wrong', date: '2026-11-28' }],
    }),
  })
  process.env.SYSTEM_CODE = f.current
  const out = await prepareRelease(host, f.repo, f.two)
  const branch = `release/${f.two.slice(0, 7)}`
  assert.equal(git(f.repo, 'rev-parse', branch), f.two, 'the branch points at the given commit')
  assert.equal(git(join(f.root, 'origin.git'), 'rev-parse', branch), f.two, 'and is pushed')
  assert.match(out, /work:aaaaaaaa1/)
  assert.match(out, /work:bbbbbbbb2/)
  assert.doesNotMatch(out, /work:cccccccc3/, 'a Work after the commit is not in the range')
  assert.match(out, /ab-1/)
  assert.match(out, /ab-2/)
  assert.match(out, /claude-a/)
  assert.match(out, /codex-b/)
  assert.match(out, /\$1\.50/)
  assert.match(out, /packages\/effects\/src\/x\.ts/)
  assert.doesNotMatch(out, /docs\/a\.md\s*$/m, 'only non-delegated paths are listed')
  assert.match(out, /Docs-Unchanged: docs\/z\.md - still true/)
  assert.match(out, /broke it/)
  assert.match(out, /caught by test/)
  assert.doesNotMatch(out, /withdrawn one/)
  const withoutGuardrail = out.split('## Escaped defects without a Guardrail')[1]?.split('## ')[0] ?? ''
  assert.match(withoutGuardrail, /ab-2: broke it \(sha256:d1\)/)
  assert.doesNotMatch(withoutGuardrail, /caught by test/)
  assert.doesNotMatch(withoutGuardrail, /withdrawn one/)
  assert.match(out, /system update --to aaaaaaa1111/)
  assert.match(out, /How to revert/)
  assert.equal(git(f.repo, 'rev-parse', 'refs/remotes/origin/main'), git(f.repo, 'rev-list', '--max-parents=0', 'HEAD'), 'main is untouched')
})

test('rel-1: release prepare refuses a commit that is not on dev', async () => {
  const f = fixture()
  git(f.repo, 'checkout', '-q', '-b', 'other', 'origin/main')
  writeFileSync(join(f.repo, 'o.txt'), 'o')
  git(f.repo, 'add', '-A')
  git(f.repo, 'commit', '-q', '-m', 'o')
  const stray = git(f.repo, 'rev-parse', 'HEAD')
  process.env.SYSTEM_CODE = f.current
  await assert.rejects(prepareRelease(fakeHost({}), f.repo, stray), /not on dev/)
})

test('relbranch-1: release prepare refuses while other release branches are unmerged, allows its own, --allow-pending, and merged ones', async () => {
  const f = fixture()
  const bare = join(f.root, 'origin.git')
  const pendingA = `release/${f.one.slice(0, 7)}`
  const pendingB = `release/${f.three.slice(0, 7)}`
  git(bare, 'branch', pendingA, f.one)
  git(bare, 'branch', pendingB, f.three)

  const host = fakeHost({
    'work.list': () => [],
    'defect.list': () => ({ defects: [], withdrawals: [] }),
  })
  process.env.SYSTEM_CODE = f.current

  await assert.rejects(prepareRelease(host, f.repo, f.two), (err: Error) => {
    assert.match(err.message, new RegExp(pendingA))
    assert.match(err.message, new RegExp(pendingB))
    assert.match(err.message, /--allow-pending/)
    return true
  })
  assert.equal(git(bare, 'for-each-ref', `refs/heads/release/${f.two.slice(0, 7)}`), '', 'must not push when refused')

  // Re-preparing one's own existing branch is allowed when no other release branch is pending.
  git(bare, 'branch', '-D', pendingB)
  const own = await prepareRelease(host, f.repo, f.one)
  assert.match(own, new RegExp(`# Release ${f.one.slice(0, 7)}`))

  // --allow-pending lifts the refusal when another release branch is unmerged.
  const forced = await prepareRelease(host, f.repo, f.two, { allowPending: true })
  assert.match(forced, new RegExp(`# Release ${f.two.slice(0, 7)}`))
  assert.equal(git(bare, 'rev-parse', `refs/heads/release/${f.two.slice(0, 7)}`), f.two)

  // Once the pending branches are ancestors of main on the remote, prepare succeeds without --allow-pending.
  git(bare, 'branch', '-f', 'main', f.two)
  const afterMerge = await prepareRelease(host, f.repo, f.three)
  assert.match(afterMerge, new RegExp(`# Release ${f.three.slice(0, 7)}`))
  assert.equal(git(bare, 'rev-parse', `refs/heads/release/${f.three.slice(0, 7)}`), f.three)
})
