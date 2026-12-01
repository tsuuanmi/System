import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addWorktree, captureTree, git, removeWorktree } from '@system/git'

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
