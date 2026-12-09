import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { git as sh, makeRepo } from '../../testing/support/repo.ts'
import {
  addWorktree,
  captureTree,
  git,
  GitError,
  gitSync,
  isAncestor,
  listRefs,
  listTree,
  readAt,
  readAtSync,
  removeWorktree,
  resolve,
  toplevel,
  toplevelSync,
} from '@system/git'

function repo() {
  const r = makeRepo({ files: { 'a.txt': 'one\n' } })
  return { dir: r.dir, base: r.git('rev-parse', 'HEAD') }
}

test('git runs in a directory and names the failure', async () => {
  const { dir, base } = repo()
  try {
    assert.equal((await git(dir, ['rev-parse', 'HEAD'])).trim(), base)
    await assert.rejects(git(dir, ['rev-parse', '--verify', 'nope^{commit}']), /git rev-parse in .* failed/)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})

test('a worktree is added, captured as an exact commit, and removed', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    const same = await captureTree(dir, wt, base, 'none')
    assert.equal(same.commit, base)
    writeFileSync(join(wt, 'b.txt'), 'two\n')
    const changed = await captureTree(dir, wt, base, 'add b')
    assert.notEqual(changed.commit, base)
    assert.equal(changed.parent, base)
    assert.equal(await git(dir, ['show', `${changed.commit}:b.txt`]), 'two\n')
    assert.equal(readFileSync(join(wt, 'b.txt'), 'utf8'), 'two\n')
    await removeWorktree(dir, wt)
    assert.equal(existsSync(wt), false)
    assert.doesNotMatch(await git(dir, ['worktree', 'list']), /wt-/)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
    rmSync(wt, { recursive: true, force: true })
  }
})

test('a worktree survives a `git worktree prune` run where its directory is hidden (a Sandbox), and is still captured and removed', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-hidden-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    writeFileSync(join(wt, 'b.txt'), 'two\n')
    // Another attempt's Sandbox hides this directory: from there, a prune of the shared git directory finds it missing.
    renameSync(wt, `${wt}.hidden`)
    await git(dir, ['worktree', 'prune'])
    renameSync(`${wt}.hidden`, wt)
    const changed = await captureTree(dir, wt, base, 'add b')
    assert.equal(await git(dir, ['show', `${changed.commit}:b.txt`]), 'two\n')
    await removeWorktree(dir, wt)
    assert.equal(existsSync(wt), false)
    assert.doesNotMatch(await git(dir, ['worktree', 'list']), /wt-hidden-/)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
    rmSync(wt, { recursive: true, force: true })
  }
})

test('removing a worktree whose directory is already gone drops its registration', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-gone-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    rmSync(wt, { recursive: true, force: true })
    await removeWorktree(dir, wt)
    assert.doesNotMatch(await git(dir, ['worktree', 'list']), /wt-gone-/)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})

test("rel-4: the Docs-Unchanged trailers of the attempt's own commits carry into the captured commit", async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-trailer-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    writeFileSync(join(wt, 'b.txt'), 'two\n')
    sh(wt, 'add', '.')
    sh(wt, 'commit', '-qm', 'mine\n\nDocs-Unchanged: docs/x.md — still true')
    const captured = await captureTree(dir, wt, base, 'subject\n\nItem: x\nWork: w')
    const trailers = (await git(dir, ['log', '-1', '--format=%(trailers:key=Docs-Unchanged,valueonly)', captured.commit])).trim()
    assert.equal(trailers, 'docs/x.md — still true')
    const plain = await captureTree(dir, wt, base, 'Item: x')
    assert.equal(plain.commit === base, false)
    await removeWorktree(dir, wt)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})

test('carrywaiver-1: the Docs-Unchanged waiver of a carried commit is recorded though the attempt made no commit of its own', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-carried-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    writeFileSync(join(wt, 'b.txt'), 'two\n')
    sh(wt, 'add', '.')
    sh(wt, 'commit', '-qm', 'earlier\n\nDocs-Unchanged: docs/x.md — still true')
    const carried = (await git(wt, ['rev-parse', 'HEAD'])).trim()
    sh(wt, 'reset', '-q', '--hard', base)
    sh(wt, 'cherry-pick', '--no-commit', carried)
    const captured = await captureTree(dir, wt, base, 'subject\n\nItem: x', carried)
    assert.equal((await git(dir, ['log', '-1', '--format=%(trailers:key=Docs-Unchanged,valueonly)', captured.commit])).trim(), 'docs/x.md — still true')
    await removeWorktree(dir, wt)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})

test('sysfix-1: an attempt that only commits a Docs-Unchanged waiver is captured as a commit holding it', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-waiver-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    sh(wt, 'commit', '-q', '--allow-empty', '-m', 'waive\n\nDocs-Unchanged: docs/x.md — still true')
    const captured = await captureTree(dir, wt, base, 'subject\n\nItem: x')
    assert.notEqual(captured.commit, base)
    assert.equal(captured.parent, base)
    assert.equal(captured.tree, (await git(dir, ['rev-parse', `${base}^{tree}`])).trim())
    assert.equal((await git(dir, ['log', '-1', '--format=%(trailers:key=Docs-Unchanged,valueonly)', captured.commit])).trim(), 'docs/x.md — still true')
    await removeWorktree(dir, wt)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})

test('waiver-2: a Docs-Unchanged line outside the last paragraph of a commit message is still a waiver', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-waiver2-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    const same = await captureTree(dir, wt, base, 'subject\n\nItem: x')
    assert.equal(same.commit, base)
    sh(wt, 'commit', '-q', '--allow-empty', '-m', 'waive\n\nDocs-Unchanged: docs/x.md — still true\n\nCo-Authored-By: A <a@example.com>')
    const captured = await captureTree(dir, wt, base, 'subject\n\nItem: x')
    assert.notEqual(captured.commit, base)
    assert.equal((await git(dir, ['log', '-1', '--format=%(trailers:key=Docs-Unchanged,valueonly)', captured.commit])).trim(), 'docs/x.md — still true')
    await removeWorktree(dir, wt)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})

test('waiver-3: a docs-unchanged line is read as git reads a trailer: any key case, indented continuation lines joined', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-waiver3-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    sh(wt, 'commit', '-q', '--allow-empty', '-m', 'waive\n\ndocs-unchanged: docs/x.md — a reason\n  that continues here\n\nCo-Authored-By: A <a@example.com>')
    const captured = await captureTree(dir, wt, base, 'subject\n\nItem: x')
    assert.equal(
      (await git(dir, ['log', '-1', '--format=%(trailers:key=Docs-Unchanged,valueonly,unfold)', captured.commit])).trim(),
      'docs/x.md — a reason that continues here',
    )
    await removeWorktree(dir, wt)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})

/** Run `body` with a `git` first on PATH that is the shell script `script`. */
async function withFakeGit<T>(script: string, body: () => Promise<T>): Promise<T> {
  const bin = mkdtempSync(join(tmpdir(), 'system-fake-git-'))
  writeFileSync(join(bin, 'git'), `#!/bin/sh\n${script}\n`)
  chmodSync(join(bin, 'git'), 0o755)
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  try {
    return await body()
  } finally {
    process.env.PATH = path
    rmSync(bin, { recursive: true, force: true })
  }
}

test('a call has no wall-clock bound; git and ssh stop a stalled transfer themselves', async () => {
  const seen = await withFakeGit('echo "$GIT_HTTP_LOW_SPEED_LIMIT $GIT_HTTP_LOW_SPEED_TIME $GIT_SSH_COMMAND"', () => git('/', ['fetch']))
  assert.equal(seen.trim(), '1000 60 ssh -o ServerAliveInterval=15 -o ServerAliveCountMax=4')
  const own = await withFakeGit('echo "$GIT_HTTP_LOW_SPEED_TIME|$GIT_SSH_COMMAND"', () =>
    git('/', ['fetch'], { GIT_SSH_COMMAND: 'my-ssh', GIT_HTTP_LOW_SPEED_TIME: '5' }),
  )
  assert.equal(own.trim(), '5|my-ssh')
  const sshProgram = await withFakeGit('echo "[$GIT_SSH_COMMAND]"', () => git('/', ['fetch'], { GIT_SSH: '/bin/my-ssh' }))
  assert.equal(sshProgram.trim(), '[]')
})

test('a caller may give a backstop; it is only a backstop', async () => {
  await withFakeGit('sleep 30', async () => {
    await assert.rejects(git('/', ['fetch'], {}, { timeoutMs: 100 }), (e) => e instanceof GitError && e.message.startsWith('git fetch in / failed'))
  })
  assert.equal((await withFakeGit('echo done', () => git('/', ['fetch'], {}, { timeoutMs: 60_000 }))).trim(), 'done')
})

test('a failure carries its exit status and output as fields; input reaches stdin', async () => {
  const out = await withFakeGit('cat; echo partial; exit 1', async () => {
    try {
      await git('/', ['x'], {}, { input: 'in\n' })
      return undefined
    } catch (e) {
      return e as GitError
    }
  })
  assert.equal(out?.exitCode, 1)
  assert.equal(out?.stdout, 'in\npartial\n')
  const sync = await withFakeGit('echo oops >&2; exit 3', async () => {
    try {
      gitSync('/', ['x'])
      return undefined
    } catch (e) {
      return e as GitError
    }
  })
  assert.equal(sync?.exitCode, 3)
  assert.equal(sync?.stderr, 'oops\n')
  const { dir, base } = repo()
  try {
    assert.equal(gitSync(dir, ['rev-parse', 'HEAD']).trim(), base)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})

const rm = (...dirs: string[]) => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
}

test('readAt tells an absent path or rev from a failure', async () => {
  const { dir, base } = repo()
  const outside = mkdtempSync(join(tmpdir(), 'system-notrepo-'))
  try {
    assert.equal(await readAt(dir, base, 'a.txt'), 'one\n')
    assert.equal(readAtSync(dir, 'HEAD', 'a.txt'), 'one\n')
    assert.equal(await readAt(dir, base, 'nope.txt'), undefined)
    assert.equal(readAtSync(dir, base, 'nope.txt'), undefined)
    assert.equal(await readAt(dir, 'no-such-rev', 'a.txt'), undefined)
    mkdirSync(join(dir, 'sub'))
    writeFileSync(join(dir, 'sub', 'b.txt'), 'two\n')
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'sub')
    assert.equal(await readAt(dir, 'HEAD', 'sub'), undefined, 'a directory is absent')
    assert.equal(await readAt(dir, 'HEAD', 'sub/'), undefined, 'a directory with a closing slash is absent')
    assert.equal(readAtSync(dir, 'HEAD', 'sub'), undefined)
    await assert.rejects(readAt(outside, 'HEAD', 'a.txt'), GitError)
    assert.throws(() => readAtSync(outside, 'HEAD', 'a.txt'), GitError)
  } finally {
    rm(dirname(dir), outside)
  }
})

test('listTree lists every file of a rev, paths with odd characters intact', async () => {
  const { dir, base } = repo()
  try {
    mkdirSync(join(dir, 'sub dir'))
    writeFileSync(join(dir, 'sub dir', 'é\tx.txt'), 'two\n')
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'two')
    const tree = await listTree(dir, 'HEAD')
    assert.deepEqual(
      tree.map((e) => e.path),
      ['a.txt', 'sub dir/é\tx.txt'],
    )
    assert.equal(tree[0]!.mode, '100644')
    assert.equal(tree[0]!.type, 'blob')
    assert.equal(tree[0]!.oid, sh(dir, 'rev-parse', `${base}:a.txt`))
    await assert.rejects(listTree(dir, 'no-such-rev'), GitError)
  } finally {
    rm(dirname(dir))
  }
})

test('resolve gives an id or undefined, and throws on a real failure', async () => {
  const { dir, base } = repo()
  const outside = mkdtempSync(join(tmpdir(), 'system-notrepo-'))
  try {
    assert.equal(await resolve(dir, 'HEAD'), base)
    assert.equal(await resolve(dir, 'nope'), undefined)
    assert.equal(await resolve(dir, 'HEAD', 'tree'), sh(dir, 'rev-parse', 'HEAD^{tree}'))
    await assert.rejects(resolve(outside, 'HEAD'), GitError)
  } finally {
    rm(dirname(dir), outside)
  }
})

test('toplevel is the realpath of the repository top; outside one it throws', async () => {
  const { dir } = repo()
  const link = `${dir}-link`
  const outside = mkdtempSync(join(tmpdir(), 'system-notrepo-'))
  try {
    mkdirSync(join(dir, 'deep'))
    symlinkSync(dir, link)
    assert.equal(await toplevel(join(link, 'deep')), realpathSync(dir))
    assert.equal(toplevelSync(join(link, 'deep')), realpathSync(dir))
    await assert.rejects(toplevel(outside), GitError)
  } finally {
    rm(dirname(dir), link, outside)
  }
})

test('isAncestor is exit 0, 1, and a throw for anything else', async () => {
  const { dir, base } = repo()
  const outside = mkdtempSync(join(tmpdir(), 'system-notrepo-'))
  try {
    sh(dir, 'commit', '-q', '--allow-empty', '-m', 'next')
    const next = sh(dir, 'rev-parse', 'HEAD')
    assert.equal(await isAncestor(dir, base, next), true)
    assert.equal(await isAncestor(dir, base, base), true)
    assert.equal(await isAncestor(dir, next, base), false)
    await assert.rejects(isAncestor(dir, 'no-such-rev', next), GitError)
    await assert.rejects(isAncestor(outside, base, next), GitError)
  } finally {
    rm(dirname(dir), outside)
  }
})

test('listRefs lists refs under a prefix with their object ids and throws outside a repository', async () => {
  const { dir, base } = repo()
  const outside = mkdtempSync(join(tmpdir(), 'system-notrepo-'))
  try {
    sh(dir, 'branch', 'release/aaaaaaa', base)
    sh(dir, 'commit', '-q', '--allow-empty', '-m', 'next')
    const next = sh(dir, 'rev-parse', 'HEAD')
    sh(dir, 'branch', 'release/bbbbbbb', next)
    assert.deepEqual(await listRefs(dir, 'refs/heads/release/'), [
      { ref: 'refs/heads/release/aaaaaaa', oid: base },
      { ref: 'refs/heads/release/bbbbbbb', oid: next },
    ])
    assert.deepEqual(await listRefs(dir, 'refs/heads/missing/'), [])
    await assert.rejects(listRefs(outside, 'refs/heads/'), GitError)
  } finally {
    rm(dirname(dir), outside)
  }
})

test('git runs hardened and never inherits a repository selector from the process', async () => {
  const { dir, base } = repo()
  const other = repo()
  const saved = { ...process.env }
  try {
    Object.assign(process.env, {
      GIT_DIR: join(other.dir, '.git'),
      GIT_WORK_TREE: other.dir,
      GIT_INDEX_FILE: join(other.dir, 'nope-index'),
      GIT_OBJECT_DIRECTORY: join(other.dir, 'objects'),
      GIT_NAMESPACE: 'ns',
      GIT_CEILING_DIRECTORIES: '/',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.bare',
      GIT_CONFIG_VALUE_0: 'true',
      GIT_OPTIONAL_LOCKS: '1',
    })
    assert.equal((await git(dir, ['rev-parse', 'HEAD'])).trim(), base)
    const env = Object.fromEntries(
      (await git(dir, ['-c', 'alias.e=!env', 'e']))
        .split('\n')
        .filter(Boolean)
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    )
    for (const name of [
      'GIT_WORK_TREE',
      'GIT_INDEX_FILE',
      'GIT_OBJECT_DIRECTORY',
      'GIT_NAMESPACE',
      'GIT_CEILING_DIRECTORIES',
      'GIT_CONFIG_COUNT',
      'GIT_CONFIG_KEY_0',
    ])
      assert.equal(env[name], undefined, name)
    assert.equal(env.GIT_OPTIONAL_LOCKS, '0')
    assert.equal(env.GIT_NO_LAZY_FETCH, '1')
    assert.equal(env.GIT_LFS_SKIP_SMUDGE, '1')
    assert.equal(env.GIT_TERMINAL_PROMPT, '0')
    // only an explicit env argument selects a repository
    assert.equal((await git(dir, ['rev-parse', 'HEAD'], { GIT_DIR: join(other.dir, '.git') })).trim(), other.base)
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
    rm(dirname(dir), dirname(other.dir))
  }
})

test('batch-1: a worktree with MERGE_HEAD is captured as a commit whose parents are the base and the merged commit', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-merge-${Date.now()}`)
  try {
    sh(dir, 'switch', '-q', '-c', 'm/x')
    writeFileSync(join(dir, 'b.txt'), 'two\n')
    sh(dir, 'add', '.')
    sh(dir, 'commit', '-qm', 'branch work')
    const branch = sh(dir, 'rev-parse', 'HEAD')
    sh(dir, 'switch', '-q', '--detach', base)
    await addWorktree(dir, wt, base)
    sh(wt, 'merge', '--no-commit', '--no-ff', 'm/x')
    const captured = await captureTree(dir, wt, base, 'integrate\n\nItem: x')
    assert.equal(captured.parent, base)
    assert.deepEqual((await git(dir, ['rev-list', '--parents', '-n1', captured.commit])).trim().split(' ').slice(1), [base, branch])
    assert.equal(await git(dir, ['show', `${captured.commit}:b.txt`]), 'two\n')
    assert.equal(await isAncestor(dir, branch, captured.commit), true)
    await removeWorktree(dir, wt)
  } finally {
    rmSync(dirname(dir), { recursive: true, force: true })
  }
})
