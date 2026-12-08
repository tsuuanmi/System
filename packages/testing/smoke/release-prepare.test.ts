/** relbranch-1: `system release prepare` refuses while another release branch on the remote is unmerged, accepts `--allow-pending`, and accepts once merged. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { systemCli } from '../support/cli.ts'
import { git } from '../support/repo.ts'

const cli = systemCli('system-release-prepare')
const home = cli.home
let root = ''

before(async () => {
  assert.equal(cli.run(['init']).status, 0)
  await cli.start()
})

after(async () => {
  await cli.stop()
  rmSync(home, { recursive: true, force: true })
  if (root) rmSync(root, { recursive: true, force: true })
})

test('relbranch-1: system release prepare refuses an unmerged release branch, accepts --allow-pending, and accepts once merged', () => {
  root = mkdtempSync(join(tmpdir(), 'smoke-release-prepare-'))
  const bare = join(root, 'origin.git')
  const repo = join(root, 'repo')
  const other = join(root, 'other')
  git(root, 'init', '--bare', '-b', 'main', 'origin.git')
  git(root, 'clone', '-q', bare, repo)
  const commit = (dir: string, message: string, file: string) => {
    mkdirSync(join(dir, file, '..'), { recursive: true })
    writeFileSync(join(dir, file), message)
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', message)
    return git(dir, 'rev-parse', 'HEAD')
  }
  commit(repo, 'base', 'README.md')
  git(repo, 'push', '-q', 'origin', 'HEAD:main')
  git(repo, 'checkout', '-q', '-b', 'dev')
  const one = commit(repo, 'one', 'docs/a.md')
  const two = commit(repo, 'two', 'docs/b.md')
  const three = commit(repo, 'three', 'docs/c.md')
  git(repo, 'push', '-q', 'origin', 'dev')

  // Another session prepares and pushes a release branch from a separate clone, so `repo` has not fetched it yet.
  git(root, 'clone', '-q', bare, other)
  const pending = `release/${one.slice(0, 7)}`
  git(other, 'push', '-q', 'origin', `${one}:refs/heads/${pending}`)

  // Refused while `pending` is unmerged on the remote.
  const refused = cli.run(['release', 'prepare', two, '--repo', repo])
  assert.notEqual(refused.status, 0, 'must refuse while another release branch is pending')
  assert.match(refused.stderr, new RegExp(pending))
  assert.equal(git(bare, 'for-each-ref', `refs/heads/release/${two.slice(0, 7)}`), '', 'must not push its branch when refused')

  // Accepted with --allow-pending.
  const allowed = cli.run(['release', 'prepare', two, '--repo', repo, '--allow-pending'])
  assert.equal(allowed.status, 0, allowed.stderr)
  assert.match(allowed.stdout, new RegExp(`# Release ${two.slice(0, 7)}`))
  assert.equal(git(bare, 'rev-parse', `refs/heads/release/${two.slice(0, 7)}`), two)

  // Once both pending release branches are merged into main on the remote, a new release prepares without --allow-pending.
  git(other, 'fetch', '-q', 'origin')
  git(other, 'checkout', '-q', 'main')
  git(other, 'merge', '-q', '--no-ff', '-m', 'merge releases', two)
  git(other, 'push', '-q', 'origin', 'main')

  const afterMerge = cli.run(['release', 'prepare', three, '--repo', repo])
  assert.equal(afterMerge.status, 0, afterMerge.stderr)
  assert.match(afterMerge.stdout, new RegExp(`# Release ${three.slice(0, 7)}`))
  assert.equal(git(bare, 'rev-parse', `refs/heads/release/${three.slice(0, 7)}`), three)
})
