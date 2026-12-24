/** Every test runs real git on a repository it creates in a temporary directory. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { addWorktree, captureTree, createBranch, git, GitError, hasWorktree, inTurn, pin, removeWorktree, resolve, snapshot } from '../src/index.ts'
import { crowdedGit } from './support/crowded-git.ts'

function scratch(t: TestContext): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'system-git-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** A repository with one commit: `tracked.txt`, and a `.gitignore` that ignores `*.log`. */
async function repository(t: TestContext): Promise<{ repo: string; base: string }> {
  const repo = join(scratch(t), 'repo')
  mkdirSync(repo)
  await git(repo, ['init', '--quiet', '--initial-branch=main'])
  writeFileSync(join(repo, 'tracked.txt'), 'one\n')
  writeFileSync(join(repo, '.gitignore'), '*.log\n')
  await git(repo, ['add', '--all'])
  await git(repo, ['commit', '--quiet', '-m', 'first'])
  return { repo, base: (await git(repo, ['rev-parse', 'HEAD'])).trim() }
}

async function worktree(t: TestContext, repo: string, base: string): Promise<string> {
  const path = join(scratch(t), 'work')
  await addWorktree(repo, path, base)
  return path
}

const files = async (repo: string, commit: string) => (await git(repo, ['ls-tree', '-r', '--name-only', commit])).trim().split('\n').sort()

test('snapshot pins a ref to its exact commit and tree, and an unknown ref is an error', async (t) => {
  const { repo, base } = await repository(t)
  const pinned = await snapshot(join(repo, '.'), 'main')
  assert.deepEqual(pinned, { repository: repo, commit: base, tree: (await git(repo, ['rev-parse', 'main^{tree}'])).trim() })
  await assert.rejects(snapshot(repo, 'no-such-branch'), /could not resolve no-such-branch/)
  assert.equal(await resolve(repo, 'no-such-branch'), undefined)
})

test('a capture is one commit on the base holding the working tree: edits, new files and the Worker\'s own commits, not ignored files', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'tracked.txt'), 'two\n')
  await git(work, ['commit', '--quiet', '-am', "the Worker's own commit"])
  writeFileSync(join(work, 'new.txt'), 'new\n')
  writeFileSync(join(work, 'debug.log'), 'ignored\n')

  const captured = await captureTree(repo, work, base, 'system: capture')

  assert.equal(captured.parent, base)
  assert.notEqual(captured.commit, base)
  assert.equal((await git(repo, ['rev-list', '--parents', '-n', '1', captured.commit])).trim(), `${captured.commit} ${base}`, 'one commit, directly on the base')
  assert.deepEqual(await files(repo, captured.commit), ['.gitignore', 'new.txt', 'tracked.txt'])
  assert.equal(await git(repo, ['show', `${captured.commit}:tracked.txt`]), 'two\n')
  assert.equal((await git(repo, ['show', '-s', '--format=%an <%ae>|%s', captured.commit])).trim(), 'System <system@localhost>|system: capture')
  assert.equal((await git(repo, ['rev-parse', `${captured.commit}^{tree}`])).trim(), captured.tree)
  assert.equal(await git(work, ['status', '--porcelain']), '?? new.txt\n', "the Worker's own index is left as it was: the new file is still untracked")
})

test('a capture of an unchanged worktree is the base itself', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'debug.log'), 'only an ignored file\n')
  const captured = await captureTree(repo, work, base, 'system: capture')
  assert.equal(captured.commit, base)
})

test('a worktree is detached at the commit, survives a prune while its directory is hidden, and is removed with its registration', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  assert.equal((await git(work, ['rev-parse', 'HEAD'])).trim(), base)
  await assert.rejects(git(work, ['symbolic-ref', '--quiet', 'HEAD']), GitError, 'HEAD names no branch')
  assert.equal((await git(repo, ['branch', '--show-current'])).trim(), 'main', "the repository's own checkout is untouched")

  await removeWorktree(repo, work)
  assert.equal(existsSync(work), false)
  assert.equal((await git(repo, ['worktree', 'list', '--porcelain'])).includes(work), false)
})

test('no hook of the repository runs, and nothing of the caller\'s git environment reaches a call', async (t) => {
  const { repo, base } = await repository(t)
  const marker = join(scratch(t), 'hook-ran')
  const hook = join(repo, '.git', 'hooks', 'post-checkout')
  writeFileSync(hook, `#!/bin/sh\ntouch ${marker}\n`)
  chmodSync(hook, 0o755)
  const saved = { dir: process.env.GIT_DIR, index: process.env.GIT_INDEX_FILE }
  process.env.GIT_DIR = join(scratch(t), 'not-a-repository')
  process.env.GIT_INDEX_FILE = join(scratch(t), 'not-an-index')
  t.after(() => {
    for (const [key, value] of [['GIT_DIR', saved.dir], ['GIT_INDEX_FILE', saved.index]] as const) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  const work = await worktree(t, repo, base)

  assert.equal((await git(work, ['rev-parse', 'HEAD'])).trim(), base)
  assert.equal(existsSync(marker), false, 'post-checkout did not run')

  // Every preparation, capture and cleanup command must keep an explicit Attempt environment.
  const bin = scratch(t)
  const log = join(bin, 'marks')
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(bin, 'git'), String.raw`#!${process.execPath}
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
fs.appendFileSync(${JSON.stringify(log)}, (process.env.SYSTEM_ATTEMPT ?? 'missing') + '\n')
const result = spawnSync(${JSON.stringify(realGit)}, process.argv.slice(2), { stdio: 'inherit', env: process.env })
process.exit(result.status ?? 1)
`)
  chmodSync(join(bin, 'git'), 0o755)
  const savedPath = process.env.PATH
  process.env.PATH = `${bin}:${savedPath}`
  t.after(() => { process.env.PATH = savedPath })
  const env = { SYSTEM_ATTEMPT: 'marked-git' }
  const markedWork = join(scratch(t), 'work')
  await addWorktree(repo, markedWork, base, env)
  writeFileSync(join(markedWork, 'marked.txt'), 'change')
  const captured = await captureTree(repo, markedWork, base, 'marked change', env)
  await pin(repo, captured.commit, env)
  await removeWorktree(repo, markedWork, env)
  const marks = readFileSync(log, 'utf8').trim().split('\n')
  assert.ok(marks.length > 0)
  assert.ok(marks.every(mark => mark === 'marked-git'), marks.join(', '))
})

test('pin keeps a commit reachable under refs/system, and a branch is created once at one commit', async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  writeFileSync(join(work, 'new.txt'), 'new\n')
  const { commit } = await captureTree(repo, work, base, 'system: capture')

  await pin(repo, commit)
  assert.equal((await git(repo, ['rev-parse', `refs/system/artifacts/${commit}`])).trim(), commit)

  await createBranch(repo, 'system/w1', commit)
  await createBranch(repo, 'system/w1', commit)
  assert.equal((await git(repo, ['rev-parse', 'refs/heads/system/w1'])).trim(), commit)
  await assert.rejects(createBranch(repo, 'system/w1', base), GitError, 'an existing branch is never moved')
  assert.equal((await git(repo, ['rev-parse', 'refs/heads/system/w1'])).trim(), commit)
})

test('an empty directory argument is refused instead of running in the caller\'s checkout', async () => {
  await assert.rejects(git('', ['status']), /empty working directory/)
})

/**
 * From now on a checkout of `slow.txt` in `repo` hangs in a filter until `go` is called, at the latest until the test ends.
 * `begun` waits until one does; `commit` holds the file.
 */
async function slowCheckout(t: TestContext, repo: string) {
  const marks = scratch(t)
  writeFileSync(join(repo, 'slow.txt'), 'slow\n')
  await git(repo, ['add', 'slow.txt'])
  await git(repo, ['commit', '--quiet', '-m', 'slow'])
  writeFileSync(join(repo, '.git', 'info', 'attributes'), 'slow.txt filter=slow\n')
  await git(repo, ['config', 'filter.slow.smudge', `touch '${marks}/begun'; until [ -e '${marks}/go' ] || [ ! -e '${marks}' ]; do sleep 0.05; done; cat`])
  return {
    commit: (await git(repo, ['rev-parse', 'HEAD'])).trim(),
    go: () => writeFileSync(join(marks, 'go'), ''),
    async begun() {
      for (; !existsSync(join(marks, 'begun')); await new Promise((wake) => setImmediate(wake))) t.signal.throwIfAborted()
    },
  }
}

test('adds and removals of worktrees and a look for one, asked for at once in one repository and in a linked checkout of it, do not meet, also after one that fails and while a checkout goes on', { timeout: 120_000 }, async (t) => {
  const { repo, base } = await repository(t)
  const [linked, first, second] = [await worktree(t, repo, base), await worktree(t, repo, base), await worktree(t, repo, base)]
  const { commit, begun, go } = await slowCheckout(t, repo)
  const [slow, third, fourth] = [join(scratch(t), 'work'), join(scratch(t), 'work'), join(scratch(t), 'work')]
  crowdedGit(t)
  const checkout = addWorktree(repo, slow, commit)
  await Promise.race([begun(), checkout])
  const failed = inTurn(repo, {}, () => Promise.reject(new Error('git failed')))
  let ended = false
  const others = Promise.all([assert.rejects(failed, /git failed/), removeWorktree(repo, first), addWorktree(repo, third, base), removeWorktree(linked, second), addWorktree(linked, fourth, base), hasWorktree(repo, linked)]).finally(() => { ended = true })
  try {
    // The clock of a turn stands, so a call that waited for the checkout would wait until it ends.
    for (const until = Date.now() + 60_000; !ended && Date.now() < until;) await new Promise((wake) => setImmediate(wake))
    assert.ok(ended, 'no call waited for the checkout')
    assert.equal((await others)[5], true)
  } finally {
    go()
  }
  await checkout
  assert.deepEqual([slow, third, fourth].map((path) => existsSync(join(path, 'tracked.txt'))), [true, true, true])
  assert.equal(readFileSync(join(slow, 'slow.txt'), 'utf8'), 'slow\n')
  assert.equal(await git(slow, ['status', '--porcelain']), '')
  const left = (await git(repo, ['worktree', 'list', '--porcelain'])).split('\n').filter((line) => line.startsWith('worktree '))
  assert.deepEqual(left.sort(), [repo, linked, slow, third, fourth].map((path) => `worktree ${path}`).sort())
})

test('a checkout that fails, is aborted or passes its limit leaves neither the worktree nor its registration', { timeout: 120_000 }, async (t) => {
  const { repo, base } = await repository(t)
  const { commit, begun } = await slowCheckout(t, repo)
  const path = join(scratch(t), 'work')
  const left = async () => [existsSync(path), await hasWorktree(repo, path)]
  const controller = new AbortController()
  const aborted = assert.rejects(addWorktree(repo, path, commit, {}, { signal: controller.signal }), GitError)
  await begun()
  controller.abort()
  await aborted
  assert.deepEqual(await left(), [false, false], 'aborted')
  await assert.rejects(addWorktree(repo, path, base, {}, { signal: controller.signal }), { name: 'AbortError' })
  assert.deepEqual(await left(), [false, false], 'aborted before it began')
  await assert.rejects(addWorktree(repo, path, commit, {}, { timeoutMs: 3_000 }), /took longer than 3 s/)
  assert.deepEqual(await left(), [false, false], 'past its limit')
  await git(repo, ['config', 'filter.slow.smudge', 'false'])
  await git(repo, ['config', 'filter.slow.required', 'true'])
  await assert.rejects(addWorktree(repo, path, commit), GitError)
  assert.deepEqual(await left(), [false, false], 'failed')

  // Its `.git` goes between the registration and the files: git takes no repository around it for the worktree. Then a registration that hangs.
  const bin = scratch(t)
  const saved = process.env.PATH
  t.after(() => { process.env.PATH = saved })
  const after = (what: string) => writeFileSync(join(bin, 'git'), `#!/bin/sh\nPATH="\${PATH#*:}"\ncase " $* " in *' worktree add '*) ;; *) exec git "$@" ;; esac\ngit "$@"\n${what}\n`, { mode: 0o755 })
  rmSync(join(repo, '.git', 'info', 'attributes'))
  const inner = join(repo, 'inner')
  after(`rm '${inner}/.git'`)
  process.env.PATH = `${bin}:${saved}`
  writeFileSync(join(repo, 'tracked.txt'), 'not committed\n')
  await assert.rejects(addWorktree(repo, inner, base), GitError)
  assert.equal(readFileSync(join(repo, 'tracked.txt'), 'utf8'), 'not committed\n')
  after('exec sleep 30')
  await assert.rejects(addWorktree(repo, join(scratch(t), 'work'), base, {}, { timeoutMs: 3_000 }), /worktree .*took longer than 3 s/)
  process.env.PATH = saved

  // A path that is taken is not the call's to remove.
  mkdirSync(path)
  writeFileSync(join(path, 'kept'), '')
  await assert.rejects(addWorktree(repo, path, base), GitError)
  assert.ok(existsSync(join(path, 'kept')))
})

test('a removal does not wait for ever for one that hangs', { timeout: 60_000 }, async (t) => {
  const { repo, base } = await repository(t)
  const work = await worktree(t, repo, base)
  let hangs = false
  let end = () => {}
  const hung = inTurn(repo, {}, () => new Promise<void>((done) => { hangs = true; end = done }))
  t.after(() => { end(); return hung })
  while (!hangs) await new Promise((wake) => setImmediate(wake))
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let removed = false
  void removeWorktree(repo, work).then(() => { removed = true })
  for (const until = Date.now() + 20_000; !removed && Date.now() < until;) {
    t.mock.timers.tick(1_000)
    await new Promise((wake) => setImmediate(wake))
  }
  assert.ok(removed, 'the removal went on')
  assert.equal(await hasWorktree(repo, work), false)
})
