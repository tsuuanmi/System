import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addWorktree, captureTree, git, GitError, gitSync, removeWorktree } from '@system/git'

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'system-git-'))
  const sh = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
  sh('init', '-q')
  sh('config', 'user.email', 't@t')
  sh('config', 'user.name', 't')
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  sh('add', '.')
  sh('commit', '-qm', 'base')
  return { dir, base: sh('rev-parse', 'HEAD') }
}

test('git runs in a directory and names the failure', async () => {
  const { dir, base } = repo()
  try {
    assert.equal((await git(dir, ['rev-parse', 'HEAD'])).trim(), base)
    await assert.rejects(git(dir, ['rev-parse', '--verify', 'nope^{commit}']), /git rev-parse in .* failed/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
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
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(wt, { recursive: true, force: true }) }
})

test('rel-4: the Docs-Unchanged trailers of the attempt\'s own commits carry into the captured commit', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-trailer-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    writeFileSync(join(wt, 'b.txt'), 'two\n')
    const sh = (...args: string[]) => execFileSync('git', ['-C', wt, '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { encoding: 'utf8' })
    sh('add', '.')
    sh('commit', '-qm', 'mine\n\nDocs-Unchanged: docs/x.md — still true')
    const captured = await captureTree(dir, wt, base, 'subject\n\nItem: x\nWork: w')
    const trailers = (await git(dir, ['log', '-1', '--format=%(trailers:key=Docs-Unchanged,valueonly)', captured.commit])).trim()
    assert.equal(trailers, 'docs/x.md — still true')
    const plain = await captureTree(dir, wt, base, 'Item: x')
    assert.equal(plain.commit === base, false)
    await removeWorktree(dir, wt)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('sysfix-1: an attempt that only commits a Docs-Unchanged waiver is captured as a commit holding it', async () => {
  const { dir, base } = repo()
  const wt = join(dir, '..', `wt-waiver-${Date.now()}`)
  try {
    await addWorktree(dir, wt, base)
    const sh = (...args: string[]) => execFileSync('git', ['-C', wt, '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { encoding: 'utf8' })
    sh('commit', '-q', '--allow-empty', '-m', 'waive\n\nDocs-Unchanged: docs/x.md — still true')
    const captured = await captureTree(dir, wt, base, 'subject\n\nItem: x')
    assert.notEqual(captured.commit, base)
    assert.equal(captured.parent, base)
    assert.equal(captured.tree, (await git(dir, ['rev-parse', `${base}^{tree}`])).trim())
    assert.equal((await git(dir, ['log', '-1', '--format=%(trailers:key=Docs-Unchanged,valueonly)', captured.commit])).trim(), 'docs/x.md — still true')
    await removeWorktree(dir, wt)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

/** Run `body` with a `git` first on PATH that is the shell script `script`. */
async function withFakeGit<T>(script: string, body: () => Promise<T>): Promise<T> {
  const bin = mkdtempSync(join(tmpdir(), 'system-fake-git-'))
  writeFileSync(join(bin, 'git'), `#!/bin/sh\n${script}\n`)
  chmodSync(join(bin, 'git'), 0o755)
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  try { return await body() } finally { process.env.PATH = path; rmSync(bin, { recursive: true, force: true }) }
}

test('a call has no wall-clock bound; git and ssh stop a stalled transfer themselves', async () => {
  const seen = await withFakeGit('echo "$GIT_HTTP_LOW_SPEED_LIMIT $GIT_HTTP_LOW_SPEED_TIME $GIT_SSH_COMMAND"', () => git('/', ['fetch']))
  assert.equal(seen.trim(), '1000 60 ssh -o ServerAliveInterval=15 -o ServerAliveCountMax=4')
  const own = await withFakeGit('echo "$GIT_HTTP_LOW_SPEED_TIME|$GIT_SSH_COMMAND"', () => git('/', ['fetch'], { GIT_SSH_COMMAND: 'my-ssh', GIT_HTTP_LOW_SPEED_TIME: '5' }))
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
    try { await git('/', ['x'], {}, { input: 'in\n' }); return undefined } catch (e) { return e as GitError }
  })
  assert.equal(out?.exitCode, 1)
  assert.equal(out?.stdout, 'in\npartial\n')
  const sync = await withFakeGit('echo oops >&2; exit 3', async () => {
    try { gitSync('/', ['x']); return undefined } catch (e) { return e as GitError }
  })
  assert.equal(sync?.exitCode, 3)
  assert.equal(sync?.stderr, 'oops\n')
  const { dir, base } = repo()
  try { assert.equal(gitSync(dir, ['rev-parse', 'HEAD']).trim(), base) } finally { rmSync(dir, { recursive: true, force: true }) }
})
