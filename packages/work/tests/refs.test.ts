/** `refs.ts`: the refs of a repository's roles are spelled once, from the configuration read once. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { exists, localRef, remoteRef, repoRef, tip } from '../src/refs.ts'

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'commit.gpgsign=false', '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { stdio: 'pipe' }).toString().trim()

test('the roles of a repository are remote-tracking refs from its configuration; tip and exists read them', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'system-refs-')))
  try {
    const repo = join(root, 'repo')
    execFileSync('git', ['init', '-q', '-b', 'trunk', repo])
    mkdirSync(join(repo, '.system'))
    writeFileSync(join(repo, '.system', 'repository.yaml'), 'integrationBranch: trunk\nreleaseBranch: stable\nbatchPrefix: b/\nremote: up\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'one')
    const commit = git(repo, 'rev-parse', 'HEAD')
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
    git(repo, 'update-ref', resolved.integrationRef(), commit)
    git(repo, 'update-ref', resolved.batchRef('x'), commit)
    assert.equal(await tip(resolved, 'integration'), commit)
    assert.equal(await tip(resolved, { batch: 'x' }), commit)
    assert.equal(await tip(resolved, 'release'), undefined)
    assert.equal(await exists(resolved, resolved.integrationRef()), true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
