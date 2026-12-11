/** `.system/repository.yaml` names the integration branch, release branch, Batch prefix and remote; absent, the defaults are what System always used. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeRepo } from '../../testing/support/repo.ts'
import { readStatus } from '../src/gate.ts'
import { branchRef, parseRepositoryConfig, repositoryConfig } from '../src/repository.ts'

/** An Item file's text, `.system/items/<id>.yaml`. */
const itemYaml = (id: string, title: string, branch?: string): string =>
  [
    `id: ${id}`,
    `title: ${title}`,
    `goal: Carry out ${id}`,
    'anchors: []',
    'files: []',
    'tests: []',
    'entryNone: unit only',
    'doneWhen: []',
    ...(branch ? [`branch: ${branch}`] : []),
    '',
  ].join('\n')

/** A bare origin whose integration branch is `branch`, and a clone of it at that branch; `file` (if any) is committed as `.system/repository.yaml`. */
function setup(branch: string, file?: string) {
  const seed = makeRepo({
    branch,
    remote: true,
    files: { '.system/items/a-1.yaml': itemYaml('a-1', 'First'), ...(file !== undefined ? { '.system/repository.yaml': file } : {}) },
  })
  const local = seed.clone('local').dir
  return { local, cleanup: seed.cleanup }
}

test('a repository without the file has the defaults', async () => {
  const s = setup('dev')
  try {
    assert.deepEqual(await repositoryConfig(s.local), {
      integrationBranch: 'dev',
      releaseBranch: 'main',
      batchPrefix: 'm/',
      remote: 'origin',
      entryTests: [],
      claimIdleDays: 7,
    })
    assert.equal((await readStatus(s.local)).ref, 'origin/dev')
    assert.equal(await branchRef(s.local, 'dev'), 'refs/remotes/origin/dev')
  } finally {
    s.cleanup()
  }
})

test('integrationBranch: develop reads .system/items/ from origin/develop', async () => {
  const s = setup('develop', 'integrationBranch: develop\nreleaseBranch: trunk\n')
  try {
    assert.equal((await repositoryConfig(s.local)).releaseBranch, 'trunk')
    const status = await readStatus(s.local)
    assert.equal(status.ref, 'origin/develop')
    assert.deepEqual(
      status.items.map((i) => i.id),
      ['a-1'],
    )
    assert.deepEqual(status.problems, [])
  } finally {
    s.cleanup()
  }
})

test('unknown keys, a bad name and a prefix without a slash are refused, naming the file', () => {
  assert.throws(() => parseRepositoryConfig('integration: dev\n'), /repository\.yaml.*integration/)
  assert.throws(() => parseRepositoryConfig('integrationBranch: "a b"\n'), /integrationBranch/)
  assert.throws(() => parseRepositoryConfig('batchPrefix: batch\n'), /batchPrefix/)
  assert.deepEqual(parseRepositoryConfig(''), {
    integrationBranch: 'dev',
    releaseBranch: 'main',
    batchPrefix: 'm/',
    remote: 'origin',
    entryTests: [],
    claimIdleDays: 7,
  })
})

test('a Batch prefix of batch/ is accepted on an Item file and m/ is then refused; the default prefix refuses batch/', async () => {
  const items = { '.system/items/a-1.yaml': itemYaml('a-1', 'First', 'batch/demo'), '.system/items/a-2.yaml': itemYaml('a-2', 'Second', 'm/demo') }
  const custom = makeRepo({ branch: 'dev', remote: true, files: { ...items, '.system/repository.yaml': 'batchPrefix: batch/\n' } })
  const plain = makeRepo({ branch: 'dev', remote: true, files: items })
  try {
    const parsed = await readStatus(custom.clone('local').dir)
    assert.equal(parsed.items[0]!.branch, 'batch/demo')
    assert.equal(parsed.problems.length, 1)
    assert.match(parsed.problems[0]!, /a-2.*batch\/<name>/)
    const byDefault = await readStatus(plain.clone('local').dir)
    assert.equal(byDefault.problems.length, 1)
    assert.match(byDefault.problems[0]!, /a-1.*m\/<name>/)
  } finally {
    custom.cleanup()
    plain.cleanup()
  }
})
