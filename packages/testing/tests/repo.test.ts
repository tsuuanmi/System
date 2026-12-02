/** The git-repository builder (packages/testing/support/repo.ts): it works, and a developer's git config (signing, identity, default branch) does not reach it. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { gitIn, makeRepo } from '../support/repo.ts'

const home = mkdtempSync(join(tmpdir(), 'system-repo-hostile-'))
after(() => rmSync(home, { recursive: true, force: true }))
const hostile = join(home, 'gitconfig')
writeFileSync(
  hostile,
  '[commit]\n\tgpgsign = true\n[tag]\n\tgpgsign = true\n[user]\n\tsigningkey = nonexistent\n\tname = hostile\n\temail = hostile@example.invalid\n[init]\n\tdefaultBranch = hostile\n[gpg]\n\tprogram = /nonexistent/gpg\n',
)

/** Runs `fn` with the process environment of a user whose own git config is `hostile`, as a developer's `~/.gitconfig` would be. */
async function underHostileConfig<T>(fn: () => T | Promise<T>): Promise<T> {
  const keys = ['GIT_CONFIG_GLOBAL', 'HOME', 'XDG_CONFIG_HOME', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM']
  const saved = keys.map((k) => [k, process.env[k]] as const)
  process.env.GIT_CONFIG_GLOBAL = hostile
  process.env.HOME = home
  process.env.XDG_CONFIG_HOME = home
  delete process.env.GIT_CONFIG_SYSTEM
  delete process.env.GIT_CONFIG_NOSYSTEM
  try {
    return await fn()
  } finally {
    for (const [k, v] of saved)
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
  }
}

test('makeRepo: files are the first commit, commit() returns the new sha, write() stays unstaged, cleanup() removes it all', () => {
  const r = makeRepo({ files: { 'a/b.txt': 'one\n' }, branch: 'dev' })
  try {
    assert.equal(r.git('branch', '--show-current'), 'dev')
    assert.equal(r.git('log', '--format=%s'), 'init')
    assert.equal(readFileSync(join(r.dir, 'a/b.txt'), 'utf8'), 'one\n')
    const sha = r.commit('two', { 'c.txt': 'c\n' })
    assert.equal(sha, r.git('rev-parse', 'HEAD'))
    assert.equal(r.git('log', '-1', '--format=%an <%ae>|%cn <%ce>'), 't <t@t>|t <t@t>')
    r.write('d.txt', 'd\n')
    assert.equal(r.git('status', '--porcelain'), '?? d.txt')
    assert.equal(r.commit('empty'), r.git('rev-parse', 'HEAD'))
  } finally {
    r.cleanup()
  }
  assert.ok(!existsSync(r.root))
})

test('makeRepo: a repository with no files has no commit; a bare one is bare', () => {
  const empty = makeRepo()
  const bare = makeRepo({ bare: true, branch: 'trunk' })
  try {
    assert.equal(empty.git('branch', '--show-current'), 'main')
    assert.throws(() => empty.git('rev-parse', '--verify', 'HEAD'))
    assert.equal(bare.git('rev-parse', '--is-bare-repository'), 'true')
    assert.equal(bare.git('symbolic-ref', 'HEAD'), 'refs/heads/trunk')
  } finally {
    empty.cleanup()
    bare.cleanup()
  }
})

test('makeRepo: a remote is a bare origin the branch is pushed to; a clone has the origin and can push back', () => {
  const r = makeRepo({ files: { 'x.txt': 'x\n' }, branch: 'dev', remote: true })
  try {
    assert.equal(r.git('rev-parse', 'origin/dev'), r.git('rev-parse', 'HEAD'))
    const c = r.clone('local')
    assert.equal(c.git('branch', '--show-current'), 'dev')
    const sha = c.commit('from the clone', { 'y.txt': 'y\n' })
    c.git('push', '-q', 'origin', 'dev')
    assert.equal(gitIn(r.origin!, ['rev-parse', 'dev']), sha)
  } finally {
    r.cleanup()
  }
})

test('the hostile config really breaks a plain git commit (the guard below proves something)', async () => {
  await underHostileConfig(() => {
    const dir = mkdtempSync(join(home, 'plain-'))
    execFileSync('git', ['-C', dir, 'init', '-q'])
    assert.throws(() => execFileSync('git', ['-C', dir, 'commit', '-q', '--allow-empty', '-m', 'x'], { stdio: 'pipe' }))
  })
})

test('makeRepo ignores the developer git config: no signing, the fixed identity, the requested branch, whatever the global config says', async () => {
  await underHostileConfig(() => {
    const r = makeRepo({ files: { 'a.txt': 'a\n' }, remote: true })
    try {
      const c = r.clone()
      const sha = c.commit('signed? no', { 'b.txt': 'b\n' })
      c.git('tag', '-a', 'v1', '-m', 'v1')
      c.git('push', '-q', 'origin', 'main')
      assert.equal(c.git('log', '-1', '--format=%an|%ae|%G?', sha), 't|t@t|N')
      assert.equal(r.git('branch', '--show-current'), 'main')
    } finally {
      r.cleanup()
    }
  })
})
