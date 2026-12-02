/** `refs.ts`: the refs of a repository's roles are spelled once, from the configuration read once. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { makeRepo } from '../../testing/support/repo.ts'
import { exists, localRef, remoteRef, repoRef, tip } from '../src/refs.ts'

test('the roles of a repository are remote-tracking refs from its configuration; tip and exists read them', async () => {
  const r = makeRepo({ branch: 'trunk' })
  try {
    const repo = r.dir
    r.write('.system/repository.yaml', 'integrationBranch: trunk\nreleaseBranch: stable\nbatchPrefix: b/\nremote: up\n')
    const commit = r.commit('one')
    const sub = join(repo, '.system')
    const resolved = await repoRef(sub)
    assert.equal(resolved.top, repo)
    assert.equal(resolved.integrationRef(), 'refs/remotes/up/trunk')
    assert.equal(resolved.releaseRef(), 'refs/remotes/up/stable')
    assert.equal(resolved.batchRef('x'), 'refs/remotes/up/b/x')
    assert.equal(remoteRef({ remote: 'up' }, 'trunk'), resolved.integrationRef())
    assert.equal(localRef('trunk'), 'refs/heads/trunk')
    assert.equal(await tip(resolved, 'integration'), undefined)
    assert.equal(await exists(resolved, resolved.integrationRef()), false)
    r.git('update-ref', resolved.integrationRef(), commit)
    r.git('update-ref', resolved.batchRef('x'), commit)
    assert.equal(await tip(resolved, 'integration'), commit)
    assert.equal(await tip(resolved, { batch: 'x' }), commit)
    assert.equal(await tip(resolved, 'release'), undefined)
    assert.equal(await exists(resolved, resolved.integrationRef()), true)
  } finally {
    r.cleanup()
  }
})
