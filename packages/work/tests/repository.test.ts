/** `.system/repository.yaml` names the integration branch, release branch, Batch prefix and remote; absent, the defaults are what System always used. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readStatus } from '../src/gate.ts'
import { branchRef, parseRepositoryConfig, repositoryConfig } from '../src/repository.ts'
import { parseStatus } from '../src/status-parse.ts'

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { stdio: 'pipe' }).toString().trim()

/** A bare origin whose integration branch is `branch`, and a clone of it at that branch; `file` (if any) is committed as `.system/repository.yaml`. */
function setup(branch: string, file?: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'system-repo-config-')))
  const origin = join(root, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', '-b', branch, origin])
  const seed = join(root, 'seed')
  execFileSync('git', ['init', '-q', '-b', branch, seed])
  writeFileSync(join(seed, 'STATUS.md'), 'Aim: x\n- [ ] a-1 First\n')
  if (file !== undefined) {
    mkdirSync(join(seed, '.system'))
    writeFileSync(join(seed, '.system', 'repository.yaml'), file)
  }
  git(seed, 'add', '.')
  git(seed, 'commit', '-qm', 'one')
  git(seed, 'remote', 'add', 'origin', origin)
  git(seed, 'push', '-q', 'origin', branch)
  const local = join(root, 'local')
  execFileSync('git', ['clone', '-q', '-b', branch, origin, local])
  return { local, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

test('a repository without the file has the defaults', async () => {
  const s = setup('dev')
  try {
    assert.deepEqual(await repositoryConfig(s.local), { integrationBranch: 'dev', releaseBranch: 'main', batchPrefix: 'm/', remote: 'origin' })
    assert.equal((await readStatus(s.local)).ref, 'origin/dev')
    assert.equal(await branchRef(s.local, 'dev'), 'refs/remotes/origin/dev')
  } finally { s.cleanup() }
})

test('integrationBranch: develop reads STATUS.md from origin/develop', async () => {
  const s = setup('develop', 'integrationBranch: develop\nreleaseBranch: trunk\n')
  try {
    assert.equal((await repositoryConfig(s.local)).releaseBranch, 'trunk')
    const status = await readStatus(s.local)
    assert.equal(status.ref, 'origin/develop')
    assert.deepEqual(status.items.map((i) => i.id), ['a-1'])
    assert.deepEqual(status.problems, [])
  } finally { s.cleanup() }
})

test('unknown keys, a bad name and a prefix without a slash are refused, naming the file', () => {
  assert.throws(() => parseRepositoryConfig('integration: dev\n'), /repository\.yaml.*integration/)
  assert.throws(() => parseRepositoryConfig('integrationBranch: "a b"\n'), /integrationBranch/)
  assert.throws(() => parseRepositoryConfig('batchPrefix: batch\n'), /batchPrefix/)
  assert.deepEqual(parseRepositoryConfig(''), { integrationBranch: 'dev', releaseBranch: 'main', batchPrefix: 'm/', remote: 'origin' })
})

test('a Batch prefix of batch/ is accepted on an Item line and m/ is then refused', () => {
  const text = 'Aim: x\n- [ ] a-1 First (branch: batch/demo)\n- [ ] a-2 Second (branch: m/demo)\n'
  const parsed = parseStatus(text, { batchPrefix: 'batch/' })
  assert.equal(parsed.items[0]!.branch, 'batch/demo')
  assert.equal(parsed.problems.length, 1)
  assert.match(parsed.problems[0]!, /a-2.*batch\/<name>/)
  assert.deepEqual(parseStatus(text).problems.length, 1)
  assert.match(parseStatus(text).problems[0]!, /a-1.*m\/<name>/)
})
